import { useId, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import { usePlannerCommands } from '../data/queries'
import { readRoutines } from '../data/routines'
import type { Routine } from '../domain/types'
import { DsBottomSheet, DsButton, DsField, DsIcon } from '../ds/components'
import { t, useLocale } from '../i18n'
import type { WeekStartPreference } from '../settings/preferences'
import { showUndoToast } from '../ui/undo-toast'

export function RoutinesPanel({ db, date, weekStart }: {
  db: PlannerDatabase
  date: string
  weekStart: WeekStartPreference
}) {
  useLocale()
  const commands = usePlannerCommands(db)
  const result = useLiveQuery(() => attempt(() => readRoutines(db, date, weekStart)), [db, date, weekStart])
  const [editor, setEditor] = useState<{ routine?: Routine } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function mark(id: string, markId?: string) {
    if (busy) return
    setBusy(true)
    setError('')
    const result = await attempt(async () => markId ? commands.undoRoutineMark(markId) : commands.recordRoutine(id, date))
    setBusy(false)
    if (!result.ok) setError(result.error.message)
  }

  return (
    <section className="day-routines" aria-label={t('routines.title')}>
      <details>
        <summary>{t('routines.title')}</summary>
        <div className="ds-stack-1 day-routines-list">
          {result?.ok && result.value.map(({ routine, todayMarks, weekCount }) => {
            const latest = todayMarks.at(-1)
            return <div className="day-routine-row" key={routine.id}>
              <button type="button" className="day-routine-title" onClick={() => setEditor({ routine })}>
                {routine.title}
                {routine.kind === 'weekly' && <span className="ds-t-meta ds-num">
                  {t('routines.weekProgress', { count: weekCount, target: routine.weeklyTarget! })}
                </span>}
              </button>
              {routine.kind === 'daily' ? (
                <label className="day-routine-check">
                  <input type="checkbox" checked={Boolean(latest)} disabled={busy}
                    aria-label={t('routines.markTitle', { title: routine.title })} onChange={() => void mark(routine.id, latest?.id)} />
                </label>
              ) : (
                <div className="day-routine-actions">
                  <button type="button" className="ds-btn" aria-label={t('routines.undoTitle', { title: routine.title })}
                    disabled={busy || !latest} onClick={() => void mark(routine.id, latest?.id)}>−</button>
                  <output aria-label={t('routines.dayCount')}>{todayMarks.length}</output>
                  <button type="button" className="ds-btn" aria-label={t('routines.markTitle', { title: routine.title })}
                    disabled={busy} onClick={() => void mark(routine.id)}>+</button>
                </div>
              )}
            </div>
          })}
          <DsButton onClick={() => setEditor({})}><DsIcon name="plus" size={16} />{t('routines.add')}</DsButton>
          {error && <p className="ds-field-error" role="alert">{error}</p>}
          {result && !result.ok && <p className="ds-field-error" role="alert">{result.error.message}</p>}
        </div>
      </details>
      {editor && <RoutineEditor db={db} routine={editor.routine} close={() => setEditor(null)} onError={setError} />}
    </section>
  )
}

function RoutineEditor({ db, routine, close, onError }: {
  db: PlannerDatabase
  routine?: Routine
  close: () => void
  onError: (message: string) => void
}) {
  const commands = usePlannerCommands(db)
  const formId = useId()
  const [title, setTitle] = useState(routine?.title ?? '')
  const [kind, setKind] = useState<Routine['kind']>(routine?.kind ?? 'daily')
  const [target, setTarget] = useState(String(routine?.weeklyTarget ?? 3))
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState('')
  const weeklyTarget = kind === 'weekly' ? Number(target) : null

  async function save() {
    if (busy || !title.trim()) return
    setBusy(true)
    const result = await attempt(async () => routine
      ? commands.edit('routines', routine.id, { title, weeklyTarget })
      : commands.create('routines', { title, kind, weeklyTarget }))
    setBusy(false)
    if (result.ok) close()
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
    close()
    showUndoToast({
      message: t('common.deletedToast', { title: routine.title }),
      onUndo: async () => {
        const restored = await attempt(() => commands.restoreRecords(result.value))
        if (!restored.ok) onError(restored.error.message)
      },
    })
  }

  return (
    <DsBottomSheet open title={t(confirmDelete ? 'common.deleting' : routine ? 'common.edit' : 'routines.add')}
      onClose={() => { if (!busy) close() }}
      dirty={!confirmDelete && (title !== (routine?.title ?? '') || kind !== (routine?.kind ?? 'daily') || weeklyTarget !== (routine?.weeklyTarget ?? null))}
      footer={!confirmDelete && <DsButton variant="primary" type="submit" form={formId} disabled={busy || !title.trim()}>
        {t(routine ? 'common.save' : 'common.create')}
      </DsButton>}>
      {confirmDelete ? (
        <div className="ds-stack-2">
          <p className="ds-t-body">{t('routines.confirmDelete', { title })}</p>
          <DsButton variant="danger" disabled={busy} onClick={() => void remove()}>{t('common.confirmDelete')}</DsButton>
          <DsButton disabled={busy} onClick={() => setConfirmDelete(false)}>{t('common.cancel')}</DsButton>
        </div>
      ) : (
        <form id={formId} className="ds-stack-2" onSubmit={event => { event.preventDefault(); void save() }}>
          <DsField label={t('common.name')} value={title} onChange={event => setTitle(event.target.value)} required maxLength={1000} />
          <label className="ds-field">
            <span className="ds-field-label">{t('common.type')}</span>
            <select className="ds-input" aria-label={t('common.type')} value={kind} disabled={Boolean(routine) || busy}
              onChange={event => setKind(event.target.value as Routine['kind'])}>
              <option value="daily">{t('routines.daily')}</option>
              <option value="weekly">{t('routines.weekly')}</option>
            </select>
          </label>
          {kind === 'weekly' && <DsField label={t('routines.weeklyTarget')} type="number" min={1} step={1}
            value={target} required onChange={event => setTarget(event.target.value)} />}
          {routine && <DsButton variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>{t('common.delete')}</DsButton>}
        </form>
      )}
      {error && <p className="ds-field-error" role="alert">{error}</p>}
    </DsBottomSheet>
  )
}
