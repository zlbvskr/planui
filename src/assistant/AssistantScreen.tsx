import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Temporal } from '@js-temporal/polyfill'
import {
  appendMessage,
  createThread,
  deleteThread,
  listThreadMessages,
  listThreads,
  renameThread,
} from '../data/assistant'
import { listThreadAttachmentPreviews } from '../data/assistant-media'
import { database } from '../data/client'
import { usePlannerCommands } from '../data/queries'
import {
  DsBottomSheet,
  DsButton,
  DsEmptyState,
  DsIcon,
  DsIconButton,
} from '../ds/components'
import { t, useLocale } from '../i18n'
import {
  AttachmentLightbox,
  ComposerAttachmentsTray,
  MessageAttachmentsList,
  type LightboxImageState,
} from './AssistantAttachments'
import {
  ASSISTANT_FILE_INPUT_ACCEPT,
  prepareFilesForAssistant,
  toMessageAttachment,
  type PreparedAttachment,
} from './attachments'
import type { PlanRepairContext } from './gemini'
import { MAX_ATTACHMENTS_PER_MESSAGE } from './limits'
import { AssistantPermissionCard } from './AssistantPermissionCard'
import { applyPendingPlan, formatPlanExecutionError, refreshPendingPlan, type PendingPlan } from './plan-executor'
import {
  getLastActiveThreadId,
  setLastActiveThreadId,
  useAssistantSettings,
} from './settings'
import './assistant.css'

interface ChatTurn {
  text: string
  attachments: PreparedAttachment[]
  messageId?: string
  repairContext?: PlanRepairContext
}

interface ChatState {
  composerText: string
  pendingAttachments: PreparedAttachment[]
  preparingFiles: boolean
  request: AbortController | null
  retry: ChatTurn | null
  errorMsg: string | null
  pendingPlan: PendingPlan | null
  selectedKeys: ReadonlySet<string>
  applyingPlan: boolean
  planApplyError: string | null
}

const emptyChat: ChatState = {
  composerText: '',
  pendingAttachments: [],
  preparingFiles: false,
  request: null,
  retry: null,
  errorMsg: null,
  pendingPlan: null,
  selectedKeys: new Set(),
  applyingPlan: false,
  planApplyError: null,
}

export function AssistantScreen({
  open,
  docked = false,
  timeZone,
  onClose,
  onOpenSettings,
}: {
  open: boolean
  docked?: boolean
  timeZone: string
  onClose: () => void
  onOpenSettings: () => void
}) {
  const locale = useLocale()
  const commands = usePlannerCommands(database)
  const settings = useAssistantSettings()

  const loadedThreads = useLiveQuery(() => listThreads(database), [])
  const threads = loadedThreads ?? []
  const [activeThreadId, setActiveThreadId] = useState<string | null>(() => getLastActiveThreadId())
  const [threadsSheetOpen, setThreadsSheetOpen] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [chats, setChats] = useState(new Map<string | null, ChatState>())
  const [creating, setCreating] = useState(false)
  const chat = chats.get(activeThreadId) ?? emptyChat
  const { composerText, pendingAttachments, preparingFiles, request, retry, errorMsg, pendingPlan, applyingPlan, planApplyError } = chat
  const sending = request !== null
  const needsSetup = !settings.enabled || !settings.apiKey
  const jobs = useRef(new Map<string | null, () => void>())
  const [lightboxImage, setLightboxImage] = useState<LightboxImageState | null>(null)
  const [isDraggingFiles, setIsDraggingFiles] = useState(false)
  const [previewRevision, setPreviewRevision] = useState(0)
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  )
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null)

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const dragDepthRef = useRef(0)
  const copyTimerRef = useRef<number | null>(null)

  function updateChat(changes: Partial<ChatState>, id = activeThreadId, expectedRequest?: AbortController) {
    setChats(previous => {
      const current = previous.get(id)
      if (expectedRequest && current?.request !== expectedRequest) return previous
      const next = new Map(previous)
      next.set(id, { ...(current ?? emptyChat), ...changes })
      return next
    })
  }

  // A thread can disappear through sync or a wipe while a reply is in flight.
  const previousThreads = useRef<string[]>([])
  useEffect(() => {
    if (!loadedThreads) return
    const ids = new Set(loadedThreads.map(th => th.id))
    setActiveThreadId(current => current && ids.has(current) ? current : loadedThreads[0]?.id ?? null)
    const removed = previousThreads.current.filter(id => !ids.has(id))
    previousThreads.current = [...ids]
    if (!removed.length) return
    for (const id of removed) {
      jobs.current.get(id)?.()
      jobs.current.delete(id)
    }
    setChats(previous => {
      const next = new Map(previous)
      for (const id of removed) next.delete(id)
      return next
    })
  }, [loadedThreads])

  useEffect(() => {
    const running = jobs.current
    return () => {
      for (const stop of running.values()) stop()
      running.clear()
    }
  }, [open, settings.apiKey, settings.enabled])

  useLayoutEffect(() => {
    const input = composerRef.current
    if (!input) return
    const resize = () => {
      input.style.height = 'auto'
      input.style.height = `${input.scrollHeight + 2}px`
    }
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [open, composerText])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    const onOnline = () => setOnline(true)
    const onOffline = () => setOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  useEffect(() => {
    setLastActiveThreadId(activeThreadId)
    setLightboxImage(null)
  }, [activeThreadId])

  const activeThread = threads.find(th => th.id === activeThreadId) ?? null
  const threadMessages = useLiveQuery(
    async () => ({
      id: activeThreadId,
      messages: activeThreadId ? await listThreadMessages(database, activeThreadId) : [],
    }),
    [activeThreadId],
  )
  const messagesLoaded = threadMessages?.id === activeThreadId
  const messages = messagesLoaded ? threadMessages.messages : []

  const [mediaPreviews, setMediaPreviews] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open || !activeThreadId) {
      setMediaPreviews({})
      return
    }
    let cancelled = false
    void listThreadAttachmentPreviews(database.name, activeThreadId).then(map => {
      if (!cancelled) setMediaPreviews(map)
    })
    return () => {
      cancelled = true
    }
  }, [open, activeThreadId, messages.length, previewRevision])

  useEffect(() => {
    if (!open || needsSetup) return
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [open, needsSetup, activeThreadId, messages.length, pendingPlan, sending, errorMsg])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || threadsSheetOpen || lightboxImage) return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, threadsSheetOpen, lightboxImage, onClose])

  if (!open) return null

  const busy = !loadedThreads || creating || sending || applyingPlan || preparingFiles
  const canRequest = !needsSetup && online && !busy
  const canAttach = canRequest && pendingAttachments.length < MAX_ATTACHMENTS_PER_MESSAGE
  const canSend = canRequest && (composerText.trim().length > 0 || pendingAttachments.length > 0)

  async function handleAddFiles(fileList: FileList | readonly File[] | null) {
    if (!fileList || fileList.length === 0 || !canRequest) return
    const files = Array.from(fileList)
    updateChat({ preparingFiles: true })
    try {
      const { accepted, errors } = await prepareFilesForAssistant(files, pendingAttachments, locale)
      updateChat({
        pendingAttachments: [...pendingAttachments, ...accepted],
        errorMsg: errors.join(' ') || (retry ? errorMsg : null),
      })
    } finally {
      updateChat({ preparingFiles: false })
    }
  }

  function handleRemoveAttachment(id: string) {
    updateChat({ pendingAttachments: pendingAttachments.filter(item => item.id !== id) })
  }

  async function handleCopyMessage(messageId: string, text: string) {
    const trimmed = text.trim()
    if (!trimmed) return
    let copied = false
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text)
        copied = true
      } catch {
        copied = false
      }
    }
    if (!copied && typeof document !== 'undefined') {
      const textarea = document.createElement('textarea')
      textarea.value = text
      textarea.setAttribute('readonly', '')
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      textarea.style.pointerEvents = 'none'
      document.body.appendChild(textarea)
      textarea.select()
      try {
        copied = document.execCommand('copy')
      } catch {
        copied = false
      } finally {
        document.body.removeChild(textarea)
      }
    }
    if (!copied) return
    setCopiedMessageId(messageId)
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedMessageId(prev => (prev === messageId ? null : prev))
      copyTimerRef.current = null
    }, 1800)
  }

  function hasDraggedFiles(event: DragEvent): boolean {
    const types = event.dataTransfer?.types
    return Boolean(types && Array.from(types).includes('Files'))
  }

  function handleDragEnter(event: DragEvent) {
    if (!hasDraggedFiles(event) || needsSetup || !online || sending) return
    event.preventDefault()
    dragDepthRef.current += 1
    setIsDraggingFiles(true)
  }

  function handleDragOver(event: DragEvent) {
    if (!hasDraggedFiles(event) || needsSetup || !online || sending) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }

  function handleDragLeave(event: DragEvent) {
    if (!isDraggingFiles) return
    event.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false)
    }
  }

  function handleDrop(event: DragEvent) {
    if (!hasDraggedFiles(event)) return
    event.preventDefault()
    dragDepthRef.current = 0
    setIsDraggingFiles(false)
    if (needsSetup || !online || sending) return
    void handleAddFiles(event.dataTransfer.files)
  }

  function handleComposerPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = event.clipboardData?.files
    if (!files || files.length === 0) return
    event.preventDefault()
    void handleAddFiles(files)
  }

  async function handleNewThread() {
    if (creating) return
    setCreating(true)
    try {
      const created = await createThread(database)
      setActiveThreadId(created.id)
      setThreadsSheetOpen(false)
    } catch (error) {
      updateChat({ errorMsg: formatPlanExecutionError(error, null, locale) })
    } finally {
      setCreating(false)
    }
  }

  async function handleDeleteThread(id: string) {
    jobs.current.get(id)?.()
    await deleteThread(database, id)
    if (renamingId === id) setRenamingId(null)
  }

  async function handleSaveRename(id: string) {
    await renameThread(database, id, renameDraft)
    setRenamingId(null)
    setRenameDraft('')
  }

  async function runTurn(turn: ChatTurn) {
    if (!canRequest) return
    const controller = new AbortController()
    const stop = () => controller.abort()
    let threadId = activeThreadId
    let messageId = turn.messageId
    const { text, attachments, repairContext } = turn
    const starting = { request: controller, errorMsg: null, retry: null }
    updateChat(starting)
    jobs.current.get(threadId)?.()
    jobs.current.set(threadId, stop)
    try {
      if (!threadId) {
        setCreating(true)
        const created = await createThread(database)
        jobs.current.delete(null)
        threadId = created.id
        jobs.current.set(threadId, stop)
        setActiveThreadId(threadId)
        setChats(previous => {
          const next = new Map(previous)
          next.set(created.id, { ...chat, ...starting })
          next.delete(null)
          return next
        })
        setCreating(false)
      }

      controller.signal.throwIfAborted()
      // Retry the saved user message with its original files. Never append it twice.
      if (!messageId) {
        const previews = attachments.flatMap(item => item.previewDataUrl
          ? [{ id: item.id, mimeType: item.mimeType, previewDataUrl: item.previewDataUrl }]
          : [])
        const saved = await appendMessage(database, {
          threadId,
          role: 'user',
          text,
          ...(attachments.length ? { attachments: attachments.map(toMessageAttachment) } : {}),
          ...(previews.length ? { attachmentPreviews: previews } : {}),
        })
        messageId = saved.id
        if (previews.length) setPreviewRevision(prev => prev + 1)
        if (!repairContext) updateChat({ composerText: '', pendingAttachments: [] }, threadId, controller)
      }

      controller.signal.throwIfAborted()
      const { runAssistantTurn, scheduleIdleSummarization } = await import('./gemini')
      controller.signal.throwIfAborted()
      const result = await runAssistantTurn({
        db: database,
        threadId,
        userText: text,
        userMessageId: messageId,
        attachments,
        repairContext,
        signal: controller.signal,
        apiKey: settings.apiKey,
        model: settings.model,
        today: Temporal.Now.plainDateISO(timeZone).toString(),
        timeZone,
        locale,
      })
      controller.signal.throwIfAborted()
      await appendMessage(database, { threadId, role: 'assistant', text: result.text })
      updateChat({
        pendingPlan: result.pendingPlan,
        selectedKeys: new Set(result.pendingPlan?.items.map(item => item.key)),
        planApplyError: null,
      }, threadId, controller)
      if (!controller.signal.aborted) {
        jobs.current.set(threadId, scheduleIdleSummarization({
          db: database,
          threadId,
          apiKey: settings.apiKey,
          model: settings.model,
          locale,
        }))
      }
    } catch (error) {
      updateChat({
        retry: messageId ? { ...turn, messageId } : null,
        errorMsg: controller.signal.aborted
          ? t('assistant.stopped', undefined, locale)
          : formatPlanExecutionError(error, null, locale),
      }, threadId, controller)
    } finally {
      if (!threadId) setCreating(false)
      if (jobs.current.get(threadId) === stop) jobs.current.delete(threadId)
      updateChat({ request: null }, threadId, controller)
    }
  }

  function handleSend() {
    if (!canSend) return
    void runTurn({ text: composerText.trim(), attachments: pendingAttachments })
  }

  async function handleApplyPlan(approvedPlan: PendingPlan) {
    if (busy || approvedPlan.validationErrors.length || !approvedPlan.items.length) return
    updateChat({ applyingPlan: true, errorMsg: null, planApplyError: null, retry: null })
    try {
      const res = await applyPendingPlan({
        db: database,
        commands,
        plan: approvedPlan,
        locale,
        defaultTimeZone: timeZone,
      })
      if (!res.ok) {
        if (res.stalePreview && pendingPlan) {
          const refreshed = await refreshPendingPlan(database, pendingPlan, locale, timeZone)
          updateChat({
            pendingPlan: refreshed,
            selectedKeys: new Set(refreshed.items.length === 1 ? [refreshed.items[0]!.key] : []),
            planApplyError: t('assistant.planRefreshed', undefined, locale),
          })
        } else updateChat({ planApplyError: res.errors.join(' ') })
        return
      }
      // The changes are committed even if the chat confirmation fails.
      updateChat({ pendingPlan: null })
      commands.syncGeneration()
      if (activeThreadId && res.planSummary) {
        const count = res.appliedWrites + res.memoryChanges.added.length + res.memoryChanges.removed.length
        try {
          await appendMessage(database, {
            threadId: activeThreadId,
            role: 'assistant',
            text: t('assistant.planAppliedUndo', { count }, locale),
            planSummary: res.planSummary,
          })
        } catch (error) {
          updateChat({ errorMsg: formatPlanExecutionError(error, null, locale) })
        }
      }
    } catch (error) {
      updateChat({ planApplyError: formatPlanExecutionError(error, null, locale) })
    } finally {
      updateChat({ applyingPlan: false })
    }
  }

  function handleFixPlanWithAi() {
    if (!pendingPlan || !canRequest) return
    if (retry?.repairContext) {
      void runTurn(retry)
      return
    }
    const errors = [
      ...pendingPlan.validationErrors,
      ...(planApplyError && !pendingPlan.validationErrors.includes(planApplyError) ? [planApplyError] : []),
    ]
    if (!errors.length) return
    void runTurn({
      text: t('assistant.permission.fixWithAiPrompt', undefined, locale),
      attachments: [],
      repairContext: { failedWrites: pendingPlan.writes, errors },
    })
  }

  async function handleDeclinePlan() {
    if (!pendingPlan || busy) return
    updateChat({ pendingPlan: null, planApplyError: null, errorMsg: null, retry: null })
    if (activeThreadId) {
      await appendMessage(database, {
        threadId: activeThreadId,
        role: 'assistant',
        text: t('assistant.permission.declinedMessage', undefined, locale),
      })
    }
  }

  return (
    <div
      className="assistant-screen"
      data-docked={docked ? 'true' : undefined}
      role={docked ? 'region' : 'dialog'}
      aria-modal={docked ? undefined : true}
      aria-label={t('assistant.title', undefined, locale)}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <header className="assistant-header">
        <DsIconButton
          variant="ghost"
          aria-label={docked ? t('common.close', undefined, locale) : t('common.back', undefined, locale)}
          onClick={onClose}
        >
          <DsIcon name={docked ? 'close' : 'arrowLeft'} size={20} />
        </DsIconButton>

        <button
          type="button"
          className="assistant-thread-trigger"
          disabled={creating}
          onClick={() => setThreadsSheetOpen(true)}
        >
          <span className="assistant-thread-trigger-title">
            {activeThread?.title.trim() || t('assistant.untitledThread', undefined, locale)}
          </span>
          <DsIcon name="chevronDown" size={16} />
        </button>

        <div className="assistant-header-actions">
          <DsIconButton
            variant="ghost"
            aria-label={t('assistant.newThread', undefined, locale)}
            disabled={creating}
            onClick={() => { void handleNewThread() }}
          >
            <DsIcon name="plus" size={20} />
          </DsIconButton>
          <DsIconButton
            variant="ghost"
            aria-label={t('header.settingsAndData', undefined, locale)}
            onClick={onOpenSettings}
          >
            <DsIcon name="gear" size={19} />
          </DsIconButton>
        </div>
      </header>

      <div className="assistant-messages-scroll">
        {needsSetup && (
          <div className="ds-panel-inset ds-stack-2 assistant-setup-card">
            <div className="ds-stack-1">
              <h2 className="ds-t-card">{t('assistant.setupRequiredTitle', undefined, locale)}</h2>
              <p className="ds-t-meta">{t('assistant.setupRequiredBody', undefined, locale)}</p>
            </div>
            <DsButton variant="primary" onClick={onOpenSettings}>
              {t('assistant.openSettings', undefined, locale)}
            </DsButton>
          </div>
        )}

        {!online && (
          <div className="assistant-offline-banner" role="status">
            <DsIcon name="cloudOff" size={16} />
            <span className="ds-t-meta">{t('assistant.offlineNotice', undefined, locale)}</span>
          </div>
        )}

        {!loadedThreads || !messagesLoaded ? (
          <p className="ds-t-meta" role="status">{t('common.loading', undefined, locale)}</p>
        ) : messages.length === 0 && !needsSetup && !sending ? (
          <DsEmptyState
            icon="assistant"
            message={t('assistant.emptyHint', undefined, locale)}
          />
        ) : (
          <div className="assistant-messages-list">
            {messages.map(msg => {
              const isUser = msg.role === 'user'
              const hasAttachments = Boolean(msg.attachments && msg.attachments.length > 0)
              const hasText = msg.text.trim().length > 0
              const isCopied = copiedMessageId === msg.id
              return (
                <div
                  key={msg.id}
                  className={`assistant-bubble-row ${isUser ? 'assistant-bubble-row-user' : 'assistant-bubble-row-model'}`}
                >
                  <div className={`assistant-bubble-stack ${isUser ? 'assistant-bubble-stack-user' : 'assistant-bubble-stack-model'}`}>
                    <div className={`assistant-bubble ${isUser ? 'assistant-bubble-user' : 'assistant-bubble-model'}`}>
                      {hasAttachments && (
                        <MessageAttachmentsList
                          attachments={msg.attachments!}
                          previewsById={mediaPreviews}
                          isUser={isUser}
                          locale={locale}
                          onPreviewImage={setLightboxImage}
                        />
                      )}
                      {hasText && (
                        <p className={`ds-t-body assistant-bubble-text ${hasAttachments ? 'assistant-bubble-text-after-media' : ''}`}>
                          {msg.text}
                        </p>
                      )}
                      {msg.planSummary && (
                        <p className="ds-t-tertiary assistant-plan-summary-chip">{msg.planSummary}</p>
                      )}
                    </div>
                    {hasText && (
                      <button
                        type="button"
                        className={`assistant-copy-btn ${isCopied ? 'assistant-copy-btn-copied' : ''}`}
                        aria-label={t(isCopied ? 'assistant.copied' : 'assistant.copyMessage', undefined, locale)}
                        onClick={() => { void handleCopyMessage(msg.id, msg.text) }}
                      >
                        <DsIcon name={isCopied ? 'check' : 'copy'} size={13} />
                        <span>{t(isCopied ? 'assistant.copied' : 'assistant.copyMessage', undefined, locale)}</span>
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
            {sending && (
              <div className="assistant-bubble-row assistant-bubble-row-model" role="status" aria-live="polite">
                <div className="assistant-bubble assistant-bubble-model assistant-bubble-thinking">
                  <span className="ds-t-meta">{t('assistant.sending', undefined, locale)}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {pendingPlan && (
          <AssistantPermissionCard
            plan={pendingPlan}
            selectedKeys={chat.selectedKeys}
            onSelectionChange={selectedKeys => updateChat({ selectedKeys })}
            applying={applyingPlan || preparingFiles || creating}
            fixing={sending}
            applyError={planApplyError}
            locale={locale}
            onApprove={approved => { void handleApplyPlan(approved) }}
            onDecline={() => { void handleDeclinePlan() }}
            onFixWithAi={!needsSetup && online ? () => { void handleFixPlanWithAi() } : undefined}
          />
        )}

        {errorMsg && (
          <div className="assistant-error-banner" role="alert">
            <p className="ds-field-error">{errorMsg}</p>
            {retry && !retry.repairContext && (
              <DsButton variant="secondary" disabled={!canRequest} onClick={() => { void runTurn(retry) }}>
                {t('assistant.retry', undefined, locale)}
              </DsButton>
            )}
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      <form
        className="assistant-composer"
        onSubmit={e => {
          e.preventDefault()
          handleSend()
        }}
      >
        <ComposerAttachmentsTray
          attachments={pendingAttachments}
          disabled={busy}
          locale={locale}
          onRemove={handleRemoveAttachment}
          onPreviewImage={setLightboxImage}
        />
        {preparingFiles && (
          <span className="ds-t-meta" role="status">{t('assistant.preparingFiles', undefined, locale)}</span>
        )}
        <div className="assistant-composer-row">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ASSISTANT_FILE_INPUT_ACCEPT}
            className="assistant-file-input"
            tabIndex={-1}
            aria-hidden="true"
            onChange={e => {
              const files = e.target.files
              void handleAddFiles(files)
              e.target.value = ''
            }}
          />
          <DsIconButton
            variant="subtle"
            className="assistant-attach-btn"
            aria-label={t('assistant.attachFiles', undefined, locale)}
            disabled={!canAttach}
            onClick={() => fileInputRef.current?.click()}
          >
            <DsIcon name="paperclip" size={18} />
          </DsIconButton>
          <textarea
            ref={composerRef}
            className="ds-input assistant-composer-input"
            rows={1}
            enterKeyHint={docked ? 'send' : 'enter'}
            aria-label={t('assistant.composerPlaceholder', undefined, locale)}
            value={composerText}
            placeholder={t('assistant.composerPlaceholder', undefined, locale)}
            disabled={!loadedThreads || needsSetup || creating || sending}
            onChange={e => updateChat({ composerText: e.target.value })}
            onPaste={handleComposerPaste}
            onKeyDown={e => {
              if (docked && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                handleSend()
              }
            }}
          />
          {request ? (
            <DsButton
              type="button"
              variant="circle-primary"
              className="assistant-send-btn"
              aria-label={t('assistant.stop', undefined, locale)}
              title={t('assistant.stop', undefined, locale)}
              onClick={() => request.abort()}
            >
              <span className="assistant-stop-icon" aria-hidden="true" />
            </DsButton>
          ) : (
            <DsButton
              type="submit"
              variant="circle-primary"
              className="assistant-send-btn"
              aria-label={t('assistant.send', undefined, locale)}
              disabled={!canSend}
            >
              <DsIcon name="send" size={18} />
            </DsButton>
          )}
        </div>
      </form>

      {isDraggingFiles && (
        <div className="assistant-dropzone-overlay" role="status" aria-live="polite">
          <div className="assistant-dropzone-card">
            <DsIcon name="paperclip" size={26} />
            <p className="ds-t-card">{t('assistant.dropHint', undefined, locale)}</p>
            <p className="ds-t-tertiary">
              {t('assistant.dropSubhint', { max: MAX_ATTACHMENTS_PER_MESSAGE }, locale)}
            </p>
          </div>
        </div>
      )}

      <AttachmentLightbox
        image={lightboxImage}
        locale={locale}
        onClose={() => setLightboxImage(null)}
      />

      <DsBottomSheet
        open={threadsSheetOpen}
        title={t('assistant.threadsTitle', undefined, locale)}
        onClose={() => {
          setThreadsSheetOpen(false)
          setRenamingId(null)
        }}
      >
        <div className="ds-stack-2">
          <DsButton variant="primary" disabled={creating} onClick={() => { void handleNewThread() }}>
            <DsIcon name="plus" size={18} />
            <span>{t('assistant.newThread', undefined, locale)}</span>
          </DsButton>

          <div className="ds-stack-1">
            {threads.map(thread => (
              <div
                key={thread.id}
                className={`assistant-thread-row ${thread.id === activeThreadId ? 'assistant-thread-row-active' : ''}`}
              >
                {renamingId === thread.id ? (
                  <form
                    className="assistant-thread-rename-form"
                    onSubmit={e => {
                      e.preventDefault()
                      void handleSaveRename(thread.id)
                    }}
                  >
                    <input
                      className="ds-input assistant-thread-rename-input"
                      value={renameDraft}
                      placeholder={t('assistant.threadNamePlaceholder', undefined, locale)}
                      autoFocus
                      onChange={e => setRenameDraft(e.target.value)}
                    />
                    <DsIconButton type="submit" variant="subtle" aria-label={t('common.save', undefined, locale)}>
                      <DsIcon name="check" size={16} />
                    </DsIconButton>
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      className="assistant-thread-select"
                      disabled={creating}
                      onClick={() => {
                        setActiveThreadId(thread.id)
                        setThreadsSheetOpen(false)
                      }}
                    >
                      <span className="ds-t-body assistant-thread-name">
                        {thread.title.trim() || t('assistant.untitledThread', undefined, locale)}
                      </span>
                    </button>
                    <div className="assistant-thread-actions">
                      <DsIconButton
                        variant="ghost"
                        aria-label={t('assistant.renameThread', undefined, locale)}
                        onClick={() => {
                          setRenamingId(thread.id)
                          setRenameDraft(thread.title)
                        }}
                      >
                        <DsIcon name="edit" size={16} />
                      </DsIconButton>
                      <DsIconButton
                        variant="ghost"
                        aria-label={t('assistant.deleteThread', undefined, locale)}
                        disabled={creating || chats.get(thread.id)?.applyingPlan}
                        onClick={() => { void handleDeleteThread(thread.id) }}
                      >
                        <DsIcon name="trash" size={16} />
                      </DsIconButton>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      </DsBottomSheet>
    </div>
  )
}
