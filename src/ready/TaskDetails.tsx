import type { TaskSubtask } from '../domain/types'
import { collectSubtasks, subtasksEqual } from '../domain/subtasks'
import { TaskSubtasksEditor } from './TaskSubtasksEditor'
import { registerTaskBack, TaskNavigation } from './task-navigation'
import { historyStack } from '../ui/history-stack'
import { useContext, useEffect, useImperativeHandle, useState, type Ref } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import type { PlannerDatabase } from '../data/database'
import { usePlannerCommands, useTaskBoard } from '../data/queries'
import { attempt } from '../data/errors'
import { DsBottomSheet, DsButton, DsDateField, DsField, DsFormGroup, DsIcon, DsIconButton, DsTextArea } from '../ds/components'
import { formatNumericDate, t, useLocale } from '../i18n'
import { formatClockTime, useTimeFormat, type TimeFormatPreference } from '../settings/preferences'
import { TaskFocusFields, type TaskFocus } from './TaskFocusFields'
import { TaskDependencies } from '../projects/TaskDependencies'
import { showMissionUnlocks } from './mission-feedback'
import type { MissionRef } from '../domain/mission-graph'
import { useToday } from '../useToday'

type WaitDraft = { waitingOn: string; unlockAt: string; followUpAt: string }

function formatTaskInterval(
  startInstant: string,
  endInstant: string,
  zone: string,
  timeFormat: TimeFormatPreference,
): string {
  const start = Temporal.Instant.from(startInstant).toZonedDateTimeISO(zone)
  const end = Temporal.Instant.from(endInstant).toZonedDateTimeISO(zone)
  const startDate = formatNumericDate(start.toPlainDate())
  const startTime = formatClockTime(start.hour, start.minute, timeFormat)
  const endTime = formatClockTime(end.hour, end.minute, timeFormat)
  if (start.toPlainDate().equals(end.toPlainDate())) {
    return `${startDate} · ${startTime}–${endTime}`
  }
  const endDate = formatNumericDate(end.toPlainDate())
  return `${startDate} ${startTime} – ${endDate} ${endTime}`
}

export function TaskDetails({
  db,
  id,
  zone,
  close,
  schedule,
  showOnSchedule,
  openMissionRef,
  inline = false,
  guardRef,
}: {
  db: PlannerDatabase
  id: string
  zone: string
  close: () => void
  showOnSchedule?: (id: string, instant: string) => void
  schedule: (id: string) => void
  openMissionRef?: (ref: MissionRef) => boolean | void
  inline?: boolean
  guardRef?: Ref<(action: () => void) => void>
}) {
  const locale = useLocale()
  const timeFormat = useTimeFormat()
  const date = useToday(zone).toString()
  const result = useTaskBoard(db, date)
  const view = result?.ok ? result.value.all.find(v => v.task.id === id) : null
  const [draft, setDraft] = useState<string | null>(null)
  const [draftSubtasks, setDraftSubtasks] = useState<TaskSubtask[]>()
  const [newSubtask, setNewSubtask] = useState('')
  const [draftFocus, setDraftFocus] = useState<TaskFocus>()
  const [draftWait, setDraftWait] = useState<WaitDraft>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<'none' | 'normal' | 'history'>('none')
  const [confirmEarly, setConfirmEarly] = useState(false)
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null)
  const commands = usePlannerCommands(db)

  async function run(fn: () => Promise<unknown>, finish = false) {
    setBusy(true)
    setError('')
    const r = await attempt(fn)
    setBusy(false)
    if (!r.ok) setError(r.error.message)
    else if (finish) close()
    else {
      setDraft(null)
      setDraftFocus(undefined)
      setDraftWait(undefined)
      setDraftSubtasks(undefined)
      setNewSubtask('')
    }
    return r.ok
  }

  const currentTitle = draft ?? view?.task.title ?? ''
  const originalFocus: TaskFocus = { context: view?.task.context ?? '', stepSize: view?.task.stepSize ?? null }
  const originalWait: WaitDraft = { waitingOn: view?.task.waitingOn ?? '', unlockAt: view?.task.unlockAt ?? '', followUpAt: view?.task.followUpAt ?? '' }
  const focus = draftFocus ?? originalFocus
  const wait = draftWait ?? originalWait
  const subtasks = draftSubtasks ?? view?.task.subtasks ?? []
  const subtasksChanged = Boolean(newSubtask.trim()) || !subtasksEqual(subtasks, view?.task.subtasks ?? [])
  const dirty = subtasksChanged || (draft !== null && draft.trim() !== view?.task.title) || focus.context.trim() !== originalFocus.context ||
    focus.stepSize !== originalFocus.stepSize || wait.waitingOn.trim() !== originalWait.waitingOn ||
    wait.unlockAt !== originalWait.unlockAt || wait.followUpAt !== originalWait.followUpAt
  const needsOverride = view?.mission.state === 'locked' || view?.mission.state === 'waiting'

  function requestAction(action: () => void) {
    if (busy) return
    if (dirty) setPendingAction(() => action)
    else action()
  }

  const navigation = useContext(TaskNavigation)
  useImperativeHandle(guardRef, () => requestAction)
  useImperativeHandle(inline ? navigation : null, () => (proceed: () => void) => requestAction(() => {
    close()
    proceed()
  }))

  useEffect(() => {
    if (!inline || !navigation) return
    return registerTaskBack(historyStack, id, proceed => navigation.current?.(proceed))
  }, [id, inline, navigation])

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function saveDraft() {
    return run(() => commands.editTask(id, {
      title: currentTitle,
      ...(subtasksChanged ? { subtasks: collectSubtasks(subtasks, newSubtask) } : {}),
      context: focus.context.trim() || null,
      stepSize: focus.stepSize,
      waitingOn: wait.waitingOn.trim() || null,
      unlockAt: wait.unlockAt || null,
      followUpAt: wait.followUpAt || null,
    }))
  }

  async function continueAction(save: boolean) {
    if (!pendingAction || busy) return
    if (save && !(await saveDraft())) return
    setPendingAction(null)
    pendingAction()
  }

  function completeTask(confirmed: boolean) {
    requestAction(() => void run(async () => {
      const completed = await commands.completeTask(id, confirmed)
      showMissionUnlocks(completed.newlyUnlocked, schedule)
    }, true))
  }

  const formId = `task-details-${id}`
  const saveButton = dirty && view ? (
    <DsButton type="submit" form={formId} variant="primary" disabled={busy || !currentTitle.trim()}>
      {busy ? t('common.saving', undefined, locale) : t('common.save', undefined, locale)}
    </DsButton>
  ) : null

  const bodyContent = (
    <>
      {result && !result.ok ? (
        <p className="ds-field-error" role="alert">{result.error.message}</p>
      ) : !view ? (
        <p className="ds-t-meta">
          {result ? t('schedule.taskUnavailable', undefined, locale) : t('common.loadingAlt', undefined, locale)}
        </p>
      ) : (
        <div className="ds-stack-3">
          {(view.context || view.placement) && (
            <p className="ds-t-meta ds-num">
              {[
                view.context,
                view.placement ? formatTaskInterval(view.placement.startInstant, view.placement.endInstant, zone, timeFormat) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          {view.placement && showOnSchedule && (
            <DsButton variant="secondary" disabled={busy} onClick={() => requestAction(() => {
              close()
              showOnSchedule(id, view.placement!.startInstant)
            })}>
              {t('timeline.showTask')}
            </DsButton>
          )}

          <form
            id={formId}
            className="ds-stack-3"
            onSubmit={e => {
              e.preventDefault()
              void saveDraft()
            }}
          >
            <DsTextArea
              label={t('common.name', undefined, locale)}
              rows={2}
              required
              maxLength={1000}
              disabled={busy}
              value={currentTitle}
              onChange={e => setDraft(e.target.value)}
            />
            <TaskFocusFields value={focus} onChange={setDraftFocus} disabled={busy} />
            <details className="planning-settings">
              <summary className="ds-t-meta">{t('ready.waitFields', undefined, locale)}</summary>
              <div className="ds-stack-2">
                <DsField
                  label={t('mission.waitingOn', undefined, locale)}
                  value={wait.waitingOn}
                  maxLength={280}
                  disabled={busy}
                  onChange={event => setDraftWait({ ...wait, waitingOn: event.target.value })}
                />
                <DsFormGroup>
                  <DsDateField label={t('mission.unlockAt', undefined, locale)} value={wait.unlockAt} allowClear onChange={unlockAt => setDraftWait({ ...wait, unlockAt })} />
                  <DsDateField label={t('mission.followUpAt', undefined, locale)} value={wait.followUpAt} allowClear onChange={followUpAt => setDraftWait({ ...wait, followUpAt })} />
                </DsFormGroup>
              </div>
            </details>
          </form>

          <TaskDependencies db={db} task={view.task} mission={view.mission} onOpenRef={openMissionRef} />

          <TaskSubtasksEditor
            value={subtasks}
            onChange={setDraftSubtasks}
            draft={newSubtask}
            setDraft={setNewSubtask}
            disabled={busy}
          />

          {error && <p className="ds-field-error" role="alert">{error}</p>}

          {!view.task.completedAt && (
            <div className="ds-stack-1">
              {needsOverride && confirmEarly ? (
                <div className="ds-stack-1">
                  <p className="ds-t-meta">{t('ready.completeEarlyConfirm', undefined, locale)}</p>
                  <DsButton variant="primary" disabled={busy} onClick={() => completeTask(true)}>{t('ready.completeEarly', undefined, locale)}</DsButton>
                  <DsButton variant="secondary" disabled={busy} onClick={() => setConfirmEarly(false)}>{t('common.cancel', undefined, locale)}</DsButton>
                </div>
              ) : (
                <DsButton variant="primary" disabled={busy} onClick={() => needsOverride ? setConfirmEarly(true) : completeTask(false)}>
                  {t(needsOverride ? 'ready.completeEarly' : 'common.completeAction', undefined, locale)}
                </DsButton>
              )}
              {(!needsOverride || view.placement) && (
                <DsButton variant="secondary" disabled={busy} onClick={() => requestAction(() => {
                  if (inline && navigation) navigation.current = null
                  close()
                  schedule(id)
                })}>
                  {t(view.placement ? 'schedule.changeTime' : 'schedule.plan', undefined, locale)}
                </DsButton>
              )}
              {view.placement && (
                <DsButton
                  variant="secondary"
                  disabled={busy}
                  onClick={() => requestAction(() => void run(() => commands.unscheduleTask(id), true))}
                >
                  {t('task.unschedule', undefined, locale)}
                </DsButton>
              )}
            </div>
          )}

          {view.task.completedAt && <DsButton onClick={() => requestAction(() => void run(() => commands.restoreTask(id), true))} disabled={busy}>{t('common.returnToActive')}</DsButton>}

          {!view.task.completedAt && view.task.listOrder == null && (
            <DsButton disabled={busy} onClick={() => requestAction(() => void run(() => commands.addToPersonalList(id), true))}>
              {t('personal.addToList')}
            </DsButton>
          )}
          {confirmDelete === 'none' ? (
            <DsButton
              variant="danger"
              disabled={busy}
              onClick={() =>
                setConfirmDelete(
                  view.task.completedAt || view.task.completionHistory?.length ? 'history' : 'normal',
                )
              }
            >
              {t('common.delete', undefined, locale)}
            </DsButton>
          ) : (
            <div className="ds-stack-1">
              <p className="ds-t-meta">
                {confirmDelete === 'history'
                  ? t('task.deleteWithHistoryConfirm', { title: view.task.title }, locale)
                  : t('task.deleteConfirm', { title: view.task.title }, locale)}
              </p>
              <DsButton
                variant="danger"
                disabled={busy}
                onClick={() => {
                  void run(
                    () => commands.deleteTask(id, 'delete-task', confirmDelete === 'history'),
                    true,
                  )
                }}
              >
                {t('common.confirmDelete', undefined, locale)}
              </DsButton>
              <DsButton variant="secondary" disabled={busy} onClick={() => setConfirmDelete('none')}>
                {t('common.cancel', undefined, locale)}
              </DsButton>
            </div>
          )}
        </div>
      )}
    </>
  )

  const editor = inline ? (
    <section
      className="bento-inspector-details"
      aria-label={t('common.edit', undefined, locale)}
      data-unsaved-changes={dirty || undefined}
    >
      <div className="bento-inspector-head">
        <h2 className="ds-t-card">{t('common.edit', undefined, locale)}</h2>
        <DsIconButton
          variant="subtle"
          aria-label={t('common.close', undefined, locale)}
          onClick={() => requestAction(close)}
        >
          <DsIcon name="close" size={16} />
        </DsIconButton>
      </div>
      <div className="bento-inspector-details-body">
        {bodyContent}
        {saveButton}
      </div>
    </section>
  ) : (
    <DsBottomSheet
      open
      title={t('common.edit', undefined, locale)}
      dirty={dirty}
      onClose={() => { if (!busy) close() }}
      footer={saveButton}
    >
      {bodyContent}
    </DsBottomSheet>
  )

  return (
    <>
      {editor}
      {pendingAction && (
        <DsBottomSheet open title={t('task.saveChanges')} onClose={() => setPendingAction(null)}>
          <div className="ds-stack-2">
            {error && <p className="ds-field-error" role="alert">{error}</p>}
            <DsButton variant="primary" disabled={busy || !currentTitle.trim()} onClick={() => void continueAction(true)}>
              {t(busy ? 'common.saving' : 'common.save')}
            </DsButton>
            <DsButton variant="secondary" disabled={busy} onClick={() => void continueAction(false)}>
              {t('task.continueWithoutSaving')}
            </DsButton>
            <DsButton disabled={busy} onClick={() => setPendingAction(null)}>{t('common.keepEditing')}</DsButton>
          </div>
        </DsBottomSheet>
      )}
    </>
  )
}
