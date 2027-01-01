import { useEffect, useId, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import { usePlannerCommands } from '../data/queries'
import { readRoutines } from '../data/routines'
import type { Routine } from '../domain/types'
import {
  DsBottomSheet,
  DsButton,
  DsCheckCircle,
  DsCollapsible,
  DsField,
  DsIcon,
  DsIconButton,
  DsPrimaryButton,
  DsSegmented,
} from '../ds/components'
import { formatNumber, t, useLocale } from '../i18n'
import { shouldAutoFocusOnOpen } from '../ds/useVisualViewport'
import type { WeekStartPreference } from '../settings/preferences'
import { showUndoToast } from '../ui/undo-toast'

export function RoutinesPanel({ db, date, weekStart, compact = false, onExpand, onOpenLearningTrack }: {
  db: PlannerDatabase
  date: string
  weekStart: WeekStartPreference
  compact?: boolean
  onExpand?: () => void
  onOpenLearningTrack?: (trackId: string, levelId?: string) => void
}) {
  const locale = useLocale()
  const commands = usePlannerCommands(db)
  const result = useLiveQuery(() => attempt(() => readRoutines(db, date, weekStart)), [db, date, weekStart])
  const [open, setOpen] = useState(false)
  const [editor, setEditor] = useState<{ routine?: Routine } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const contentId = useId()

  useEffect(() => {
    if (compact) setOpen(false)
  }, [compact])

  async function mark(id: string, markId?: string) {
    if (busy) return
    setBusy(true)
    setError('')
    const res = await attempt(async () => markId ? commands.undoRoutineMark(markId) : commands.recordRoutine(id, date))
    setBusy(false)
    if (!res.ok) setError(res.error.message)
  }

  const items = result?.ok ? result.value : []
  const totalCount = items.length
  const doneCount = items.reduce((acc, { routine, todayMarks, weekCount }) => {
    if (routine.kind === 'daily') return acc + (todayMarks.length > 0 ? 1 : 0)
    return acc + (weekCount >= (routine.weeklyTarget ?? 1) ? 1 : 0)
  }, 0)

  return (
    <section className="day-routines" aria-label={t('routines.title', undefined, locale)}>
      <div className="day-routines-card" data-open={open ? 'true' : undefined}>
        <div className="day-routines-head">
          <button
            type="button"
            className="day-routines-toggle"
            aria-expanded={open}
            aria-controls={contentId}
            onClick={() => {
              if (!open) onExpand?.()
              setOpen(v => !v)
            }}
          >
            <span className="day-routines-toggle-left">
              <DsIcon name="repeat" size={18} />
              <span className="day-routines-toggle-title">{t('routines.title', undefined, locale)}</span>
            </span>
            <span className="day-routines-toggle-right">
              {totalCount > 0 && (
                <span
                  className="day-routines-progress ds-num"
                  data-complete={doneCount === totalCount ? 'true' : undefined}
                >
                  <progress className="day-routines-meter" value={doneCount} max={totalCount} aria-hidden="true" />
                  {formatNumber(doneCount, undefined, locale)}/{formatNumber(totalCount, undefined, locale)}
                </span>
              )}
              <span className="day-routines-chevron" aria-hidden="true">
                <DsIcon name="chevronDown" size={18} />
              </span>
            </span>
          </button>
          <DsIconButton
            variant="subtle"
            aria-label={t('routines.add', undefined, locale)}
            title={t('routines.add', undefined, locale)}
            aria-haspopup="dialog"
            onClick={() => setEditor({})}
          >
            <DsIcon name="plus" size={18} />
          </DsIconButton>
        </div>

        <DsCollapsible open={open}>
          <div id={contentId} className="day-routines-body">
            {!result ? (
              <p className="ds-t-meta" role="status">{t('common.loading', undefined, locale)}</p>
            ) : !result.ok ? (
              <p className="ds-field-error" role="alert">{result.error.message}</p>
            ) : totalCount === 0 ? (
              <p className="ds-t-meta">{t('routines.empty', undefined, locale)}</p>
            ) : (
              <div className="day-routines-list">
                {items.map(({ routine, todayMarks, weekCount, linkedTracks }) => {
                  const latest = todayMarks.at(-1)
                  const isDone = routine.kind === 'daily' ? Boolean(latest) : weekCount >= (routine.weeklyTarget ?? 1)
                  const primaryTrack = linkedTracks[0]
                  return (
                    <div className="day-routine-row" key={routine.id} data-done={isDone ? 'true' : undefined}>
                      {routine.kind === 'daily' && (
                        <button
                          type="button"
                          className="day-routine-check-btn"
                          role="checkbox"
                          aria-checked={Boolean(latest)}
                          aria-label={t('routines.markTitle', { title: routine.title }, locale)}
                          disabled={busy}
                          onClick={() => void mark(routine.id, latest?.id)}
                        >
                          <DsCheckCircle checked={Boolean(latest)} />
                        </button>
                      )}
                      <button
                        type="button"
                        className={`day-routine-title ${isDone ? 'is-done' : ''}`}
                        onClick={() => setEditor({ routine })}
                      >
                        <span className="day-routine-name">{routine.title}</span>
                        {routine.kind === 'weekly' && (
                          <span className="ds-t-meta ds-num">
                            {t(
                              'routines.weekProgress',
                              {
                                count: formatNumber(weekCount, undefined, locale),
                                target: formatNumber(routine.weeklyTarget!, undefined, locale),
                              },
                              locale,
                            )}
                          </span>
                        )}
                      </button>
                      {primaryTrack && onOpenLearningTrack && (
                        <button
                          type="button"
                          className="day-routine-course-btn"
                          aria-label={t('learning.openLinkedCourse', { title: primaryTrack.title }, locale)}
                          title={primaryTrack.title}
                          onClick={() => onOpenLearningTrack(primaryTrack.trackId, primaryTrack.activeLevelId)}
                        >
                          <DsIcon name="learning" size={14} />
                          <span>{primaryTrack.activeLevelCode || t('nav.learning', undefined, locale)}</span>
                        </button>
                      )}
                      {routine.kind === 'weekly' && (
                        <div className="day-routine-actions">
                          <button
                            type="button"
                            className="day-routine-step-btn"
                            aria-label={t('routines.undoTitle', { title: routine.title }, locale)}
                            disabled={busy || !latest}
                            onClick={() => void mark(routine.id, latest?.id)}
                          >
                            −
                          </button>
                          <output className="day-routine-count ds-num" aria-label={t('routines.dayCount', undefined, locale)}>
                            {formatNumber(todayMarks.length, undefined, locale)}
                          </output>
                          <button
                            type="button"
                            className="day-routine-step-btn"
                            aria-label={t('routines.markTitle', { title: routine.title }, locale)}
                            disabled={busy}
                            onClick={() => void mark(routine.id)}
                          >
                            +
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
            {error && <p className="ds-field-error" role="alert">{error}</p>}
          </div>
        </DsCollapsible>
      </div>
      {editor && <RoutineEditor db={db} routine={editor.routine} close={() => setEditor(null)} onError={setError} />}
    </section>
  )
}

export function RoutineEditor({ db, routine, close, onError }: {
  db: PlannerDatabase
  routine?: Routine
  close: () => void
  onError: (message: string) => void
}) {
  const locale = useLocale()
  const commands = usePlannerCommands(db)
  const [title, setTitle] = useState(routine?.title ?? '')
  const dismissRef = useRef<() => void>(null)
  const [kind, setKind] = useState<Routine['kind']>(routine?.kind ?? 'daily')
  const [target, setTarget] = useState(String(routine?.weeklyTarget ?? 3))
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState('')
  const weeklyTarget = kind === 'weekly' ? Number(target) : null

  const kindOptions: readonly { value: Routine['kind']; label: string }[] = [
    { value: 'daily', label: t('routines.daily', undefined, locale) },
    { value: 'weekly', label: t('routines.weekly', undefined, locale) },
  ]

  async function save() {
    if (busy || !title.trim()) return
    setBusy(true)
    const result = await attempt(async () => routine
      ? commands.edit('routines', routine.id, { title, weeklyTarget })
      : commands.create('routines', { title, kind, weeklyTarget }))
    setBusy(false)
    if (result.ok) dismissRef.current?.()
    else setError(result.error.message)
  }

  async function remove() {
    if (!routine || busy) return
    setBusy(true)
    const result = await attempt(() => commands.deleteRoutine(routine.id))
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    dismissRef.current?.()
    showUndoToast({
      message: t('common.deletedToast', { title: routine.title }, locale),
      onUndo: async () => {
        const restored = await attempt(() => commands.restoreRecords(result.value))
        if (!restored.ok) onError(restored.error.message)
      },
    })
  }

  return (
    <DsBottomSheet
      dismissRef={dismissRef}
      open
      title={t(confirmDelete ? 'common.deleting' : routine ? 'common.edit' : 'routines.add', undefined, locale)}
      onClose={() => { if (!busy) close() }}
      dirty={!confirmDelete && (title !== (routine?.title ?? '') || kind !== (routine?.kind ?? 'daily') || weeklyTarget !== (routine?.weeklyTarget ?? null))}
    >
      {confirmDelete ? (
        <div className="ds-stack-3">
          <p className="ds-t-body">{t('routines.confirmDelete', { title }, locale)}</p>
          <div className="ds-stack-1">
            <DsButton variant="danger" disabled={busy} onClick={() => void remove()}>
              {t('common.confirmDelete', undefined, locale)}
            </DsButton>
            <DsButton variant="secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>
              {t('common.cancel', undefined, locale)}
            </DsButton>
          </div>
        </div>
      ) : (
        <form className="routine-editor" onSubmit={event => { event.preventDefault(); void save() }}>
          <input
            type="text"
            className="ds-input"
            aria-label={t('common.name', undefined, locale)}
            placeholder={t('common.name', undefined, locale)}
            value={title}
            autoFocus={!routine && shouldAutoFocusOnOpen()}
            disabled={busy}
            onChange={event => setTitle(event.target.value)}
            required
            maxLength={1000}
          />
          <DsPrimaryButton
            type="submit"
            disabled={busy || !title.trim()}
            title={t(routine ? 'common.save' : 'common.create', undefined, locale)}
            aria-label={t(routine ? 'common.save' : 'common.create', undefined, locale)}
          >
            <DsIcon name="check" size={20} />
          </DsPrimaryButton>
          {!routine && (
            <DsSegmented<Routine['kind']>
              ariaLabel={t('common.type', undefined, locale)}
              options={kindOptions}
              value={kind}
              disabled={busy}
              onChange={setKind}
            />
          )}
          {kind === 'weekly' && (
            <DsField
              label={t('routines.weeklyTarget', undefined, locale)}
              type="number"
              min={1}
              step={1}
              disabled={busy}
              value={target}
              required
              onChange={event => setTarget(event.target.value)}
            />
          )}
          {routine && (
            <DsButton variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
              {t('common.delete', undefined, locale)}
            </DsButton>
          )}
        </form>
      )}
      {error && <p className="ds-field-error" role="alert">{error}</p>}
    </DsBottomSheet>
  )
}
