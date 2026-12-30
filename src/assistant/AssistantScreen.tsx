import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ClipboardEvent, type DragEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  appendMessage,
  listMemoryNotes,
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
import { useVisualViewport } from '../ds/useVisualViewport'
import { useOverlayPresence } from '../ds/useOverlayPresence'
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
} from './attachments'
import { MAX_ATTACHMENTS_PER_MESSAGE } from './limits'
import { AssistantMemorySheet } from './AssistantMemorySheet'
import { AssistantPermissionCard } from './AssistantPermissionCard'
import {
  EMPTY_CHAT_STATE,
  createAssistantThread,
  deleteAssistantThread,
  pruneRemovedAssistantThreads,
  runAssistantChatTurn,
  setAssistantActiveThread,
  stopAssistantThreadJob,
  updateAssistantChat,
  useAssistantChatStore,
  type ChatState,
  type ChatTurn,
} from './chat-store'
import { applyPendingPlan, formatPlanExecutionError, refreshPendingPlan, type ApplyPlanResult, type PendingPlan } from './plan-executor'
import { useAssistantSettings } from './settings'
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

  const loadedThreads = useLiveQuery(() => listThreads(database), [])
  const vp = useVisualViewport(open && !docked)
  const threads = loadedThreads ?? []
  const memoryNotesCount = useLiveQuery(() => listMemoryNotes(database).then(n => n.length), []) ?? 0
  const { activeThreadId, chats, creating, previewRevision } = useAssistantChatStore()
  const [threadsSheetOpen, setThreadsSheetOpen] = useState(false)
  const [memorySheetOpen, setMemorySheetOpen] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const chat = chats.get(activeThreadId) ?? EMPTY_CHAT_STATE
  const { composerText, pendingAttachments, preparingFiles, request, retry, errorMsg, pendingPlan, applyingPlan, planApplyError } = chat
  const sending = request !== null
  const needsSetup = !settings.enabled || !settings.apiKey
  const [lightboxImage, setLightboxImage] = useState<LightboxImageState | null>(null)
  const [isDraggingFiles, setIsDraggingFiles] = useState(false)
  const showDropzone = useOverlayPresence(isDraggingFiles || null)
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
    updateAssistantChat(changes, id, expectedRequest)
  }

  // A thread can disappear through sync or a wipe while a reply is in flight.
  useEffect(() => {
    if (!loadedThreads) return
    pruneRemovedAssistantThreads(loadedThreads.map(th => th.id))
  }, [loadedThreads])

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
      if (event.key !== 'Escape' || event.defaultPrevented || threadsSheetOpen || memorySheetOpen || lightboxImage) return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, threadsSheetOpen, memorySheetOpen, lightboxImage, onClose])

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
    const createdId = await createAssistantThread(database, locale)
    if (createdId) setThreadsSheetOpen(false)
  }

  async function handleDeleteThread(id: string) {
    await deleteAssistantThread(database, id)
    if (renamingId === id) setRenamingId(null)
  }

  async function handleSaveRename(id: string) {
    await renameThread(database, id, renameDraft)
    setRenamingId(null)
    setRenameDraft('')
  }

  function runTurn(turn: ChatTurn) {
    if (!canRequest) return
    void runAssistantChatTurn({
      db: database,
      threadId: activeThreadId,
      turn,
      apiKey: settings.apiKey,
      model: settings.model,
      timeZone,
      locale,
    })
  }

  function handleSend() {
    if (!canSend) return
    void runTurn({ text: composerText.trim(), attachments: pendingAttachments })
  }

  async function handleApplyPlan(approvedPlan: PendingPlan) {
    if (busy || approvedPlan.validationErrors.length || !approvedPlan.items.length) return
    updateChat({ applyingPlan: true, errorMsg: null, planApplyError: null, retry: null })
    let res: ApplyPlanResult
    try {
      res = await applyPendingPlan({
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
    } catch (error) {
      updateChat({ planApplyError: formatPlanExecutionError(error, null, locale) })
      return
    } finally {
      updateChat({ applyingPlan: false })
    }

    updateChat({ pendingPlan: null, selectedKeys: new Set() })
    commands.syncGeneration()
    if (!activeThreadId || !res.planSummary) return
    const count = res.appliedWrites + res.memoryChanges.added.length + res.memoryChanges.removed.length
    try {
      await appendMessage(database, {
        threadId: activeThreadId,
        role: 'assistant',
        text: t('assistant.planAppliedUndo', { count }, locale),
        planSummary: res.planSummary,
      })
    } catch {
      updateChat({ errorMsg: t('assistant.planConfirmationFailed', { count }, locale) })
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
      data-keyboard-open={!docked && vp.keyboardOpen ? 'true' : undefined}
      style={!docked && vp.active ? ({ top: `${vp.top}px`, height: `${vp.height}px`, bottom: 'auto', '--vv-offset-top': `${vp.top}px` } as CSSProperties) : undefined}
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
            className="assistant-memory-trigger"
            aria-label={t('assistant.settings.memoryBtn', { count: memoryNotesCount }, locale)}
            title={t('assistant.settings.memoryBtn', { count: memoryNotesCount }, locale)}
            onClick={() => setMemorySheetOpen(true)}
          >
            <DsIcon name="bookmark" size={18} />
            {memoryNotesCount > 0 && (
              <span className="assistant-memory-count ds-num" aria-hidden="true">
                {memoryNotesCount}
              </span>
            )}
          </DsIconButton>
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
            <div className="ds-empty-icon" aria-hidden="true">
              <DsIcon name="assistant" size={24} />
            </div>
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
            title={t('assistant.emptyTitle', undefined, locale)}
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
                  <span className="assistant-thinking-dots" aria-hidden="true"><i /><i /><i /></span>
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
              onClick={() => stopAssistantThreadJob(activeThreadId)}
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

      {showDropzone && (
        <div className="assistant-dropzone-overlay ds-overlay-fade" data-state={isDraggingFiles ? 'open' : 'closing'} role="status" aria-live="polite">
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

      <AssistantMemorySheet
        open={memorySheetOpen}
        onClose={() => setMemorySheetOpen(false)}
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
                        setAssistantActiveThread(thread.id)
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
