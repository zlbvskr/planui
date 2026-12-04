import { TaskEnergyField } from './TaskEnergyField'
import { TaskSubtasksEditor } from './TaskSubtasksEditor'
import type { Task } from '../domain/types'
import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Temporal } from '@js-temporal/polyfill'
import type { PlannerDatabase } from '../data/database'
import { readTaskBoard } from '../data/task-board'
import { usePlannerCommands } from '../data/queries'
import { attempt } from '../data/errors'
import { DsBottomSheet, DsButton, DsTextArea } from '../ds/components'
import { formatNumericDate, t, useLocale } from '../i18n'
import { formatClockTime, useTimeFormat, type TimeFormatPreference } from '../settings/preferences'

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
}: {
  db: PlannerDatabase
  id: string
  zone: string
  close: () => void
  schedule: (id: string) => void
}) {
  const locale = useLocale()
  const timeFormat = useTimeFormat()
  const result = useLiveQuery(() => attempt(() => readTaskBoard(db)), [db])
  const view = result?.ok ? result.value.all.find(v => v.task.id === id) : null
  const [draft, setDraft] = useState<string | null>(null)
  const [draftEnergy, setDraftEnergy] = useState<Task['energy'] | undefined>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<'none' | 'normal' | 'history'>('none')
  const commands = usePlannerCommands(db)

  async function run(fn: () => Promise<unknown>, finish = false) {
    setBusy(true)
    setError('')
    const r = await attempt(fn)
    setBusy(false)
    if (!r.ok) setError(r.error.message)
    else if (finish) close()
    else { setDraft(null); setDraftEnergy(undefined) }
  }

  const currentTitle = draft ?? view?.task.title ?? ''
  const energy = draftEnergy === undefined ? view?.task.energy ?? null : draftEnergy
  const dirty = (draft !== null && draft.trim() !== view?.task.title) || energy !== (view?.task.energy ?? null)

  const formId = `task-details-${id}`

  return (
    <DsBottomSheet
      open
      title={t('common.edit', undefined, locale)}
      dirty={dirty}
      onClose={() => { if (!busy) close() }}
      footer={
        dirty && view ? (
          <DsButton type="submit" form={formId} variant="primary" disabled={busy || !currentTitle.trim()}>
            {busy ? t('common.saving', undefined, locale) : t('common.save', undefined, locale)}
          </DsButton>
        ) : undefined
      }
    >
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

          <form
            id={formId}
            className="ds-stack-3"
            onSubmit={e => {
              e.preventDefault()
              void run(() => commands.editTask(id, { title: currentTitle, energy }))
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
            <TaskEnergyField value={energy} onChange={setDraftEnergy} disabled={busy} />
          </form>

          <TaskSubtasksEditor
            value={view.task.subtasks ?? []}
            disabled={busy}
            onChange={next => {
              const cleaned = next
                .map(item => ({ ...item, title: item.title.trim() }))
                .filter(item => item.title.length > 0)
              void (async () => {
                setError('')
                const r = await attempt(() => commands.editTask(id, { subtasks: cleaned }))
                if (!r.ok) setError(r.error.message)
              })()
            }}
          />

          {error && <p className="ds-field-error" role="alert">{error}</p>}

          {!view.task.completedAt && (
            <div className="ds-stack-1">
              <DsButton
                variant="primary"
                disabled={busy}
                onClick={() => { void run(() => commands.completeTask(id), true) }}
              >
                {t('common.completeAction', undefined, locale)}
              </DsButton>
              <DsButton
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  close()
                  schedule(id)
                }}
              >
                {view.placement
                  ? t('schedule.changeTime', undefined, locale)
                  : t('schedule.plan', undefined, locale)}
              </DsButton>
              {view.placement && (
                <DsButton
                  variant="secondary"
                  disabled={busy}
                  onClick={() => { void run(() => commands.unscheduleTask(id), true) }}
                >
                  {t('task.unschedule', undefined, locale)}
                </DsButton>
              )}
            </div>
          )}

          {view.task.completedAt && <DsButton onClick={() => void run(() => commands.restoreTask(id), true)} disabled={busy}>{t('common.returnToActive')}</DsButton>}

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
    </DsBottomSheet>
  )
}
