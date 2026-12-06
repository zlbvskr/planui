import { useEffect, useRef, useState } from 'react'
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
import { runAssistantTurn, scheduleIdleSummarization } from './gemini'
import { applyPendingPlan, type PendingPlan } from './plan-executor'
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
  const [sending, setSending] = useState(false)
  const [applyingPlan, setApplyingPlan] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [pendingPlan, setPendingPlan] = useState<PendingPlan | null>(null)
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  )

  const messagesEndRef = useRef<HTMLDivElement>(null)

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

  useEffect(() => {
    if (!open) return
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [open, messages.length, pendingPlan])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || threadsSheetOpen) return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, threadsSheetOpen, onClose])

  if (!open) return null

  const needsSetup = !settings.enabled || !settings.apiKey
  const canSend = !needsSetup && online && !sending && composerText.trim().length > 0

  async function ensureThread(): Promise<string> {
    if (activeThreadId) return activeThreadId
    const created = await createThread(database)
    setActiveThreadId(created.id)
    setLastActiveThreadId(created.id)
    return created.id
  }

  async function handleNewThread() {
    setErrorMsg(null)
    setPendingPlan(null)
    const created = await createThread(database)
    setActiveThreadId(created.id)
    setLastActiveThreadId(created.id)
    setThreadsSheetOpen(false)
  }

  async function handleDeleteThread(id: string) {
    if (activeThreadId === id) {
      setPendingPlan(null)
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
    if (!text || sending || needsSetup || !online) return

    setSending(true)
    setErrorMsg(null)
    setPendingPlan(null)

    try {
      const threadId = await ensureThread()
      await appendMessage(database, { threadId, role: 'user', text })
      setComposerText('')

      const today = Temporal.Now.plainDateISO(timeZone).toString()
      const result = await runAssistantTurn({
        db: database,
        threadId,
        userText: text,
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

  async function handleApplyPlan() {
    if (!pendingPlan || applyingPlan || pendingPlan.validationErrors.length > 0) return
    setApplyingPlan(true)
    setErrorMsg(null)
    try {
      const res = await applyPendingPlan({
        db: database,
        commands,
        plan: pendingPlan,
        locale,
      })
      if (!res.ok) {
        setErrorMsg(res.errors.join(' '))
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
      commands.syncGeneration()
    } finally {
      setApplyingPlan(false)
    }
  }

  return (
    <div
      className="assistant-screen"
      data-docked={docked ? 'true' : undefined}
      role={docked ? 'region' : 'dialog'}
      aria-modal={docked ? undefined : true}
      aria-label={t('assistant.title', undefined, locale)}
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
            {messages.map(msg => (
              <div
                key={msg.id}
                className={`assistant-bubble-row ${msg.role === 'user' ? 'assistant-bubble-row-user' : 'assistant-bubble-row-model'}`}
              >
                <div className={`assistant-bubble ${msg.role === 'user' ? 'assistant-bubble-user' : 'assistant-bubble-model'}`}>
                  <p className="ds-t-body assistant-bubble-text">{msg.text}</p>
                  {msg.planSummary && (
                    <p className="ds-t-tertiary assistant-plan-summary-chip">{msg.planSummary}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {pendingPlan && (
          <div className="ds-panel-inset ds-stack-2 assistant-plan-card" role="region" aria-label={t('assistant.planTitle', undefined, locale)}>
            <h3 className="ds-t-card">{t('assistant.planTitle', undefined, locale)}</h3>
            <ul className="assistant-plan-list">
              {pendingPlan.items.map(item => (
                <li key={item.key} className={`assistant-plan-item assistant-plan-item-${item.kind}`}>
                  <span className="assistant-plan-dot" aria-hidden="true" />
                  <span className="ds-t-body">{item.label}</span>
                </li>
              ))}
            </ul>
            {pendingPlan.validationErrors.length > 0 && (
              <div className="ds-stack-1" role="alert">
                {pendingPlan.validationErrors.map((err, idx) => (
                  <p key={idx} className="ds-field-error">{err}</p>
                ))}
              </div>
            )}
            <div className="ds-data-actions-grid">
              <DsButton
                variant="secondary"
                disabled={applyingPlan}
                onClick={() => setPendingPlan(null)}
              >
                {t('assistant.cancelPlan', undefined, locale)}
              </DsButton>
              <DsButton
                variant="primary"
                disabled={applyingPlan || pendingPlan.validationErrors.length > 0}
                onClick={() => { void handleApplyPlan() }}
              >
                {t('assistant.applyPlan', undefined, locale)}
              </DsButton>
            </div>
          </div>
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
        <textarea
          className="ds-input assistant-composer-input"
          rows={1}
          value={composerText}
          placeholder={t('assistant.composerPlaceholder', undefined, locale)}
          disabled={needsSetup || sending || !online}
          onChange={e => setComposerText(e.target.value)}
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
      </form>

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
