import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import { usePlannerCommands } from '../data/queries'
import type { BlockerRef, MissionRef, MissionState } from '../domain/mission-graph'
import type { Task } from '../domain/types'
import { DsButton, DsChip, DsSelect } from '../ds/components'
import { t, useLocale } from '../i18n'
import { PrerequisitePicker, prerequisiteOptions } from './MissionFields'
import { blockerTitle } from './projectHelpers'

export function TaskDependencies({ db, task, mission, onOpenRef }: {
  db: PlannerDatabase
  task: Task
  mission: MissionState
  onOpenRef?: (ref: MissionRef) => void | boolean
}) {
  const locale = useLocale()
  const commands = usePlannerCommands(db)
  const [editing, setEditing] = useState(false)
  const [selected, setSelected] = useState<MissionRef | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const choices = useLiveQuery(() => {
    if (!editing) return Promise.resolve(null)
    return attempt(() => db.transaction('r', ['tasks', 'projects', 'stages', 'wishes'], async () => {
      const [tasks, projects, stages, wishes] = await Promise.all([
        db.entity('tasks').toArray(), db.entity('projects').toArray(), db.entity('stages').toArray(), db.entity('wishes').toArray(),
      ])
      return { tasks, projects, stages, wishes }
    }))
  }, [db, editing])

  function openReference(ref: MissionRef) {
    if (onOpenRef && onOpenRef(ref) !== false) return
    setSelected(ref)
  }

  async function save(values: { dependsOnTaskIds?: string[]; blockedByWishId?: string | null }) {
    if (busy) return
    setBusy(true)
    setError('')
    const result = await attempt(() => commands.editTask(task.id, values))
    setBusy(false)
    if (!result.ok) setError(result.error.message)
  }

  const refChip = (ref: BlockerRef, key: string) => 'id' in ref
    ? <DsChip key={key} onClick={() => openReference(ref)}>{ref.title}</DsChip>
    : <span className="mission-ref-text" key={key}>{blockerTitle(ref)}</span>

  return (
    <div className="mission-task-dependencies ds-stack-2">
      <section className="ds-stack-2" aria-label={t('projects.mission.waitsFor', undefined, locale)}>
        <div className="mission-dependencies-header">
          <h3 className="ds-t-meta">{t('projects.mission.waitsFor', undefined, locale)}</h3>
          {!task.completedAt && <DsChip active={editing} aria-expanded={editing} onClick={() => { setEditing(value => !value); setError('') }}>{t('projects.mission.addDependency', undefined, locale)}</DsChip>}
        </div>
        {mission.blockedBy.length ? (
          <div className="mission-ref-list">{mission.blockedBy.map((ref, index) => refChip(ref, `${ref.kind}-${index}`))}</div>
        ) : <p className="ds-t-meta">{t('projects.mission.noPrerequisites', undefined, locale)}</p>}
        {editing && choices?.ok && (
          <div className="ds-stack-2">
            <PrerequisitePicker label={t('projects.mission.taskDependencies', undefined, locale)} options={prerequisiteOptions(choices.value, 'tasks', task.id)} value={task.dependsOnTaskIds ?? []} disabled={busy} onChange={dependsOnTaskIds => void save({ dependsOnTaskIds })} />
            <DsSelect label={t('projects.mission.wishDependency', undefined, locale)} value={task.blockedByWishId ?? ''} disabled={busy} options={[
              { value: '', label: t('projects.mission.noWish', undefined, locale) }, ...choices.value.wishes.map(wish => ({ value: wish.id, label: wish.title })),
            ]} onChange={id => void save({ blockedByWishId: id || null })} />
          </div>
        )}
        {editing && choices && !choices.ok && <p role="alert" className="ds-field-error">{choices.error.message}</p>}
        {error && <p role="alert" className="ds-field-error">{error}</p>}
      </section>
      {mission.unlocks.length > 0 && (
        <section className="ds-stack-2" aria-label={t('projects.mission.unlocks', undefined, locale)}>
          <h3 className="ds-t-meta">{t('projects.mission.unlocks', undefined, locale)}</h3>
          <div className="mission-ref-list">{mission.unlocks.map(ref => refChip(ref, ref.id))}</div>
        </section>
      )}
      {selected && (
        <div className="mission-dependency-preview" aria-live="polite">
          <strong>{selected.title}</strong>
          <DsButton variant="secondary" onClick={() => setSelected(null)}>{t('common.close', undefined, locale)}</DsButton>
        </div>
      )}
    </div>
  )
}
