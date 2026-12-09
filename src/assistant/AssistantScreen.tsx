import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react'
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
import { runAssistantTurn, scheduleIdleSummarization } from './gemini'
import { MAX_ATTACHMENTS_PER_MESSAGE } from './limits'
import { AssistantPermissionCard } from './AssistantPermissionCard'
import { applyPendingPlan, formatPlanExecutionError, type PendingPlan } from './plan-executor'
import {
  getLastActiveThreadId,
  setLastActiveThreadId,
  useAssistantSettings,
} from './settings'
import './assistant.css'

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

  const threads = useLiveQuery(() => listThreads(database), []) ?? []
  const [activeThreadId, setActiveThreadId] = useState<string | null>(() => getLastActiveThreadId())
  const [threadsSheetOpen, setThreadsSheetOpen] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [composerText, setComposerText] = useState('')
  const [pendingAttachments, setPendingAttachments] = useState<PreparedAttachment[]>([])
  const [lightboxImage, setLightboxImage] = useState<LightboxImageState | null>(null)
  const [isDraggingFiles, setIsDraggingFiles] = useState(false)
  const [previewRevision, setPreviewRevision] = useState(0)
  const [sending, setSending] = useState(false)
  const [applyingPlan, setApplyingPlan] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [planApplyError, setPlanApplyError] = useState<string | null>(null)
  const [pendingPlan, setPendingPlan] = useState<PendingPlan | null>(null)
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  )
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null)

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const dragDepthRef = useRef(0)
  const copyTimerRef = useRef<number | null>(null)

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

  // Keep activeThreadId aligned with persisted threads; open the most recent thread by default.
  useEffect(() => {
    if (threads.length === 0) {
      if (activeThreadId !== null) {
        setActiveThreadId(null)
        setLastActiveThreadId(null)
      }
      return
    }
    const found = activeThreadId ? threads.find(th => th.id === activeThreadId) : undefined
    const target = found ?? threads[0]!
    if (target.id !== activeThreadId) {
      setActiveThreadId(target.id)
      setLastActiveThreadId(target.id)
    }
  }, [threads, activeThreadId])

  const activeThread = threads.find(th => th.id === activeThreadId) ?? null
  const messages = useLiveQuery(
    () => (activeThreadId ? listThreadMessages(database, activeThreadId) : Promise.resolve([])),
    [activeThreadId],
  ) ?? []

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
    if (!open) return
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [open, messages.length, pendingPlan, sending])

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

  const needsSetup = !settings.enabled || !settings.apiKey
  const canAttach = !needsSetup && online && !sending && pendingAttachments.length < MAX_ATTACHMENTS_PER_MESSAGE
  const canSend =
    !needsSetup &&
    online &&
    !sending &&
    (composerText.trim().length > 0 || pendingAttachments.length > 0)

  async function handleAddFiles(fileList: FileList | readonly File[] | null) {
    if (!fileList || fileList.length === 0 || needsSetup || sending || !online) return
    const files = Array.from(fileList)
    const { accepted, errors } = await prepareFilesForAssistant(files, pendingAttachments, locale)
    if (accepted.length > 0) {
      setPendingAttachments(prev => [...prev, ...accepted])
    }
    if (errors.length > 0) {
      setErrorMsg(errors.join(' '))
    } else if (accepted.length > 0) {
      setErrorMsg(null)
    }
  }

  function handleRemoveAttachment(id: string) {
    setPendingAttachments(prev => prev.filter(item => item.id !== id))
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

  async function ensureThread(): Promise<string> {
    if (activeThreadId) return activeThreadId
    const created = await createThread(database)
    setActiveThreadId(created.id)
    setLastActiveThreadId(created.id)
    return created.id
  }

  async function handleNewThread() {
    setErrorMsg(null)
    setPlanApplyError(null)
    setPendingPlan(null)
    setPendingAttachments([])
    const created = await createThread(database)
    setActiveThreadId(created.id)
    setLastActiveThreadId(created.id)
    setThreadsSheetOpen(false)
  }

  async function handleDeleteThread(id: string) {
    if (activeThreadId === id) {
      setPendingPlan(null)
      setPlanApplyError(null)
    }
    await deleteThread(database, id)
    if (renamingId === id) setRenamingId(null)
  }

  async function handleSaveRename(id: string) {
    await renameThread(database, id, renameDraft)
    setRenamingId(null)
    setRenameDraft('')
  }

  async function handleSend() {
    const text = composerText.trim()
    const attachmentsToSend = pendingAttachments
    if ((!text && attachmentsToSend.length === 0) || sending || needsSetup || !online) return

    setSending(true)
    setErrorMsg(null)
    setPlanApplyError(null)
    setPendingPlan(null)

    try {
      const threadId = await ensureThread()
      const attachmentMeta = attachmentsToSend.map(toMessageAttachment)
      const attachmentPreviews = attachmentsToSend
        .filter((item): item is PreparedAttachment & { previewDataUrl: string } => Boolean(item.previewDataUrl))
        .map(item => ({
          id: item.id,
          mimeType: item.mimeType,
          previewDataUrl: item.previewDataUrl,
        }))

      const savedUserMsg = await appendMessage(database, {
        threadId,
        role: 'user',
        text,
        ...(attachmentMeta.length > 0 ? { attachments: attachmentMeta } : {}),
        ...(attachmentPreviews.length > 0 ? { attachmentPreviews } : {}),
      })
      if (attachmentPreviews.length > 0) {
        setMediaPreviews(prev => {
          const next = { ...prev }
          for (const entry of attachmentPreviews) {
            next[entry.id] = entry.previewDataUrl
          }
          return next
        })
        setPreviewRevision(prev => prev + 1)
      }
      setComposerText('')
      setPendingAttachments([])

      const today = Temporal.Now.plainDateISO(timeZone).toString()
      const result = await runAssistantTurn({
        db: database,
        threadId,
        userText: text,
        userMessageId: savedUserMsg.id,
        attachments: attachmentsToSend,
        apiKey: settings.apiKey,
        model: settings.model,
        today,
        timeZone,
        locale,
      })

      await appendMessage(database, {
        threadId,
        role: 'assistant',
        text: result.text,
      })

      if (result.pendingPlan) {
        setPendingPlan(result.pendingPlan)
      }

      scheduleIdleSummarization({
        db: database,
        threadId,
        apiKey: settings.apiKey,
        model: settings.model,
        locale,
      })
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : String(error))
    } finally {
      setSending(false)
    }
  }

  async function handleApplyPlan(approvedPlan: PendingPlan) {
    if (!approvedPlan || applyingPlan || approvedPlan.validationErrors.length > 0) return
    if (approvedPlan.items.length === 0) return
    setApplyingPlan(true)
    setErrorMsg(null)
    setPlanApplyError(null)
    try {
      const res = await applyPendingPlan({
        db: database,
        commands,
        plan: approvedPlan,
        locale,
        defaultTimeZone: timeZone,
      })
      if (!res.ok) {
        setPlanApplyError(res.errors.join(' '))
        return
      }
      if (activeThreadId && res.planSummary) {
        await appendMessage(database, {
          threadId: activeThreadId,
          role: 'assistant',
          text: t('assistant.planAppliedUndo', { count: res.appliedWrites + res.memoryChanges.added.length + res.memoryChanges.removed.length }, locale),
          planSummary: res.planSummary,
        })
      }
      setPendingPlan(null)
      setPlanApplyError(null)
      commands.syncGeneration()
    } catch (error) {
      setPlanApplyError(formatPlanExecutionError(error, null, locale))
    } finally {
      setApplyingPlan(false)
    }
  }

  async function handleFixPlanWithAi() {
    if (!pendingPlan || sending || applyingPlan || needsSetup || !online) return
    const failedPlan = pendingPlan
    const repairErrors = [
      ...failedPlan.validationErrors,
      ...(planApplyError && !failedPlan.validationErrors.includes(planApplyError) ? [planApplyError] : []),
    ]
    if (repairErrors.length === 0) return

    setSending(true)
    setErrorMsg(null)
    setPlanApplyError(null)
    setPendingPlan(null)

    try {
      const threadId = await ensureThread()
      const repairPrompt = t('assistant.permission.fixWithAiPrompt', undefined, locale)
      const savedUserMsg = await appendMessage(database, {
        threadId,
        role: 'user',
        text: repairPrompt,
      })
      const today = Temporal.Now.plainDateISO(timeZone).toString()
      const result = await runAssistantTurn({
        db: database,
        threadId,
        userText: repairPrompt,
        userMessageId: savedUserMsg.id,
        repairContext: {
          failedWrites: failedPlan.writes,
          errors: repairErrors,
        },
        apiKey: settings.apiKey,
        model: settings.model,
        today,
        timeZone,
        locale,
      })
      await appendMessage(database, {
        threadId,
        role: 'assistant',
        text: result.text,
      })
      if (result.pendingPlan) {
        setPendingPlan(result.pendingPlan)
      }
      scheduleIdleSummarization({
        db: database,
        threadId,
        apiKey: settings.apiKey,
        model: settings.model,
        locale,
      })
    } catch (error) {
      setPendingPlan(failedPlan)
      setErrorMsg(error instanceof Error ? error.message : String(error))
    } finally {
      setSending(false)
    }
  }

  async function handleDeclinePlan() {
    if (!pendingPlan || applyingPlan || sending) return
    setPendingPlan(null)
    setPlanApplyError(null)
    setErrorMsg(null)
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

        {messages.length === 0 && !needsSetup ? (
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
            applying={applyingPlan}
            fixing={sending}
            applyError={planApplyError}
            locale={locale}
            onApprove={approved => { void handleApplyPlan(approved) }}
            onDecline={() => { void handleDeclinePlan() }}
            onFixWithAi={!needsSetup && online ? () => { void handleFixPlanWithAi() } : undefined}
          />
        )}

        {errorMsg && (
          <p className="ds-field-error assistant-error-banner" role="alert">
            {errorMsg}
          </p>
        )}

        <div ref={messagesEndRef} />
      </div>

      <form
        className="assistant-composer"
        onSubmit={e => {
          e.preventDefault()
          void handleSend()
        }}
      >
        <ComposerAttachmentsTray
          attachments={pendingAttachments}
          disabled={sending}
          locale={locale}
          onRemove={handleRemoveAttachment}
          onPreviewImage={setLightboxImage}
        />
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
            className="ds-input assistant-composer-input"
            rows={1}
            value={composerText}
            placeholder={t('assistant.composerPlaceholder', undefined, locale)}
            disabled={needsSetup || sending || !online}
            onChange={e => setComposerText(e.target.value)}
            onPaste={handleComposerPaste}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void handleSend()
              }
            }}
          />
          <DsButton
            type="submit"
            variant="circle-primary"
            className="assistant-send-btn"
            aria-label={sending ? t('assistant.sending', undefined, locale) : t('assistant.send', undefined, locale)}
            disabled={!canSend}
          >
            <DsIcon name="send" size={18} />
          </DsButton>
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
          <DsButton variant="primary" onClick={() => { void handleNewThread() }}>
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
                      onClick={() => {
                        setActiveThreadId(thread.id)
                        setLastActiveThreadId(thread.id)
                        setPendingPlan(null)
                        setPlanApplyError(null)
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
