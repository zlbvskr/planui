import { useId, useRef, useState } from 'react'
import { commands } from '../data/client'
import { attempt } from '../data/errors'
import type { ProjectItem } from '../domain/project-tree'
import { TaskSubtasksEditor } from '../ready/TaskSubtasksEditor'
import { collectSubtasks, subtasksEqual } from '../domain/subtasks'
import type { Dataset, Measure, TaskSubtask } from '../domain/types'
import { formatProjectsCountUk, formatStagesCountUk, formatTasksCountUk } from '../domain/ukrainian'
import {
  DsBottomSheet,
  DsButton,
  DsChip,
  DsColorDots,
  DsDateField,
  DsFormGroup,
  DsFormRow,
  DsPrimaryButton,
  DsSelect,
  DsSwitch,
} from '../ds/components'
import { DS_ACCENTS } from '../ds/tokens'
import { isCurrencyMeasureUnit, t, useLocale } from '../i18n'
import { CURRENCY_META, useCurrency } from '../settings/preferences'

import { MoveDestinationPicker } from './MoveDestinationPicker'
import { defaultProjectStatusFields, ProjectStatusFields } from './ProjectStatusFields'
import { ProjectMissionFields, projectMissionValues, StageMissionFields, stageMissionValues, TaskMissionFields, taskMissionValues } from './MissionFields'

type MeasureChipKey = 'none' | 'currency' | 'pcs' | '%' | 'boolean' | 'custom'

export function ProjectEditSheet({
  data,
  item,
  initialAction,
  onDeleted,
  onClose,
}: {
  data: Dataset
  item: ProjectItem
  initialAction: 'edit' | 'delete'
  onDeleted: () => void
  onClose: () => void
}) {
  const locale = useLocale()
  const formId = useId()
  const dismissRef = useRef<() => void>(null)
  const currency = useCurrency()
  const row = data[item.kind].find(r => r.id === item.id)
  const folderRow = item.kind === 'folders' ? data.folders.find(f => f.id === item.id) ?? null : null
  const isSyncedActiveSphereFolder = Boolean(
    folderRow?.sphereId && data.spheres.some(s => s.id === folderRow.sphereId && !s.archivedAt),
  )
  const task = item.kind === 'tasks' ? data.tasks.find(t => t.id === item.id) ?? null : null
  const projectRow = item.kind === 'projects' ? data.projects.find(p => p.id === item.id) ?? null : null
  const stageRow = item.kind === 'stages' ? data.stages.find(stage => stage.id === item.id) : undefined

  const initialTitle = row?.title ?? item.title
  const initialDeadline = row?.deadline ?? ''
  const initialNumber = row && 'number' in row && row.number !== null ? String(row.number) : ''
  const initialColor = row && 'color' in row ? row.color : DS_ACCENTS[0]!.hex

  const initialMeasure = row?.measure ?? null
  const initialCustomUnit =
    initialMeasure?.kind === 'numeric' &&
    !isCurrencyMeasureUnit(initialMeasure.unit) &&
    initialMeasure.unit !== 'од.' &&
    initialMeasure.unit !== 'pcs' &&
    initialMeasure.unit !== '%'
      ? initialMeasure.unit
      : null

  const initialMeasureKey: MeasureChipKey = !initialMeasure
    ? 'none'
    : initialMeasure.kind === 'boolean'
      ? 'boolean'
      : isCurrencyMeasureUnit(initialMeasure.unit)
        ? 'currency'
        : initialMeasure.unit === 'од.' || initialMeasure.unit === 'pcs'
          ? 'pcs'
          : initialMeasure.unit === '%'
            ? '%'
            : 'custom'

  const initialMeasureCurrent = initialMeasure?.kind === 'numeric' ? String(initialMeasure.current) : '0'
  const initialMeasureTarget =
    initialMeasure?.kind === 'numeric' && initialMeasure.target !== null ? String(initialMeasure.target) : ''
  const initialMeasureBool = Boolean(initialMeasure?.kind === 'boolean' && initialMeasure.current)

  const initialStatusFields = projectRow ? {
    startDate: projectRow.startDate,
    priority: projectRow.priority,
    blocker: projectRow.blocker,
    blockerRef: projectRow.blockerRef ?? null,
  } : defaultProjectStatusFields
  const initialSubtasks: TaskSubtask[] = task?.subtasks ?? []
  const [statusFields, setStatusFields] = useState(initialStatusFields)
  const [budgetGoalId, setBudgetGoalId] = useState(projectRow?.budgetGoalId ?? '')
  const [projectMission, setProjectMission] = useState(() => projectMissionValues(projectRow ?? undefined))
  const [stageMission, setStageMission] = useState(() => stageMissionValues(stageRow))
  const [taskMission, setTaskMission] = useState(() => taskMissionValues(task ?? undefined))
  const [newSubtask, setNewSubtask] = useState('')
  const [subtasks, setSubtasks] = useState<TaskSubtask[]>(initialSubtasks)
  const [action, setAction] = useState<'edit' | 'move' | 'delete'>(initialAction)
  const [title, setTitle] = useState(initialTitle)
  const [deadline, setDeadline] = useState(initialDeadline)
  const [number, setNumber] = useState(initialNumber)
  const [color, setColor] = useState(initialColor)

  const [measureKey, setMeasureKey] = useState<MeasureChipKey>(initialMeasureKey)
  const [measureCurrent, setMeasureCurrent] = useState<string>(initialMeasureCurrent)
  const [measureTarget, setMeasureTarget] = useState<string>(initialMeasureTarget)
  const [measureBool, setMeasureBool] = useState<boolean>(initialMeasureBool)

  const [destination, setDestination] = useState('')
  const [withContent, setWithContent] = useState(false)
  const [eraseHistory, setEraseHistory] = useState(false)
  const [dissolve, setDissolve] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!row) return null

  const statusChanged =
    statusFields.startDate !== initialStatusFields.startDate ||
    statusFields.priority !== initialStatusFields.priority ||
    statusFields.blocker !== initialStatusFields.blocker ||
    statusFields.blockerRef?.kind !== initialStatusFields.blockerRef?.kind ||
    statusFields.blockerRef?.id !== initialStatusFields.blockerRef?.id

  const isDirty =
    action === 'edit' &&
    (title !== initialTitle ||
      deadline !== initialDeadline ||
      JSON.stringify(projectMission) !== JSON.stringify(projectMissionValues(projectRow ?? undefined)) ||
      JSON.stringify(stageMission) !== JSON.stringify(stageMissionValues(stageRow)) ||
      JSON.stringify(taskMission) !== JSON.stringify(taskMissionValues(task ?? undefined)) ||
      (task ? Boolean(newSubtask.trim()) || !subtasksEqual(subtasks, initialSubtasks) : false) ||
      number !== initialNumber ||
      color !== initialColor ||
      measureKey !== initialMeasureKey ||
      measureCurrent !== initialMeasureCurrent ||
      measureTarget !== initialMeasureTarget ||
      measureBool !== initialMeasureBool ||
      budgetGoalId !== (projectRow?.budgetGoalId ?? '') ||
      statusChanged)

  async function run(operation: () => Promise<unknown>, deleted = false) {
    setBusy(true)
    setError('')
    const r = await attempt(operation)
    setBusy(false)
    if (r.ok) {
      if (deleted) onDeleted()
      dismissRef.current?.()
    } else {
      setError(r.error.message)
    }
  }

  function buildNextMeasure(): Measure | null {
    if (measureKey === 'none') return null
    if (measureKey === 'boolean') return { kind: 'boolean', current: measureBool }
    const unit = measureKey === 'custom' ? initialCustomUnit ?? 'pcs' : measureKey
    const currentVal = measureCurrent.trim() === '' ? 0 : Number(measureCurrent.replace(',', '.'))
    const targetVal = measureTarget.trim() === '' ? null : Number(measureTarget.replace(',', '.'))
    if (Number.isNaN(currentVal) || (targetVal !== null && (Number.isNaN(targetVal) || targetVal <= 0))) {
      throw new Error(t('projects.measureNumbersError', undefined, locale))
    }
    return { kind: 'numeric', unit, current: currentVal, target: targetVal }
  }

  function handleSave() {
    let nextMeasure: Measure | null
    try {
      nextMeasure = buildNextMeasure()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('projects.measureError', undefined, locale))
      return
    }
    const nextProgressMode: 'none' | 'tasks' | 'measure' = nextMeasure ? 'measure' : 'tasks'

    void run(async () => {
      if (item.kind === 'tasks') {
        return commands.editTask(item.id, {
          title,
          deadline: deadline || null,
          measure: nextMeasure,
          ...taskMission,
          subtasks: collectSubtasks(subtasks, newSubtask),
        })
      }
      if (item.kind === 'folders') {
        return commands.edit('folders', item.id, { title, color, deadline: deadline || null, measure: nextMeasure })
      }
      if (item.kind === 'projects') {
        return commands.edit('projects', item.id, {
          ...statusFields,
          ...projectMission,
          budgetGoalId: budgetGoalId || null,
          title,
          progressMode: nextProgressMode,
          deadline: deadline || null,
          measure: nextMeasure,
        })
      }
      return commands.edit('stages', item.id, {
        ...stageMission,
        title,
        number: number.trim() === '' ? null : Number(number),
        progressMode: nextProgressMode,
        deadline: deadline || null,
        measure: nextMeasure,
      })
    })
  }

  const budgetOptions = [
    { value: '', label: t('projects.noBudget', undefined, locale) },
    ...data.goals.filter(goal => goal.finance).map(goal => ({ value: goal.id, label: goal.title })),
  ]

  const childProjects = item.kind === 'folders' ? data.projects.filter(p => p.folderId === item.id) : []
  const childStages = data.stages.filter(s =>
    item.kind === 'projects'
      ? s.projectId === item.id
      : item.kind === 'folders'
        ? childProjects.some(p => p.id === s.projectId)
        : false,
  )
  const affectedTasks = data.tasks.filter(t =>
    item.kind === 'stages'
      ? t.stageId === item.id
      : item.kind === 'projects'
        ? t.projectId === item.id
        : item.kind === 'folders'
          ? data.projects.some(p => p.folderId === item.id && p.id === t.projectId)
          : t.id === item.id,
  )
  const taskHasHistory = Boolean(task && (task.completedAt || task.completionHistory?.length))

  const sheetTitle =
    action === 'edit'
      ? t('common.edit', undefined, locale)
      : action === 'move'
        ? t('common.move', undefined, locale)
        : t('common.deleting', undefined, locale)

  return (
    <DsBottomSheet
      dismissRef={dismissRef}
      open
      title={sheetTitle}
      dirty={isDirty}
      onClose={() => {
        if (!busy) onClose()
      }}
      footer={
        action === 'edit' ? (
          <DsPrimaryButton type="submit" form={formId} disabled={busy || !title.trim()}>
            {busy ? t('common.saving', undefined, locale) : t('common.save', undefined, locale)}
          </DsPrimaryButton>
        ) : undefined
      }
    >
      {action === 'edit' && (
        <form
          id={formId}
          className="ds-stack-3"
          onSubmit={e => {
            e.preventDefault()
            handleSave()
          }}
        >
          <input
            type="text"
            className="ds-quick-input"
            aria-label={t('common.name', undefined, locale)}
            placeholder={t('common.name', undefined, locale)}
            required
            maxLength={1000}
            disabled={busy}
            value={title}
            onChange={e => {
              setTitle(e.target.value)
              setError('')
            }}
          />

          <DsFormGroup>
            {item.kind === 'stages' && (
              <DsFormRow label={t('common.number', undefined, locale)}>
                <input
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  className="ds-form-row-inline-num"
                  placeholder="1"
                  disabled={busy}
                  value={number}
                  onChange={e => setNumber(e.target.value)}
                />
              </DsFormRow>
            )}

            <DsDateField
              label={t('common.deadline', undefined, locale)}
              placeholder={t('common.noDeadline', undefined, locale)}
              allowClear
              value={deadline}
              onChange={setDeadline}
            />

            {projectRow && (
              <DsDateField
                label={t('projects.startDate', undefined, locale)}
                value={statusFields.startDate ?? ''}
                allowClear
                onChange={startDate => setStatusFields(prev => ({ ...prev, startDate: startDate || null }))}
              />
            )}
          </DsFormGroup>

          {projectRow && (
            <>
              <ProjectStatusFields
                value={statusFields}
                onChange={setStatusFields}
                data={data}
                currentProjectId={projectRow.id}
                disabled={busy}
              />
              <ProjectMissionFields data={data} projectId={projectRow.id} value={projectMission} onChange={setProjectMission} disabled={busy} />
              <DsSelect
                label={t('projects.budget', undefined, locale)}
                value={budgetGoalId}
                options={budgetOptions}
                disabled={busy}
                onChange={setBudgetGoalId}
              />
            </>
          )}

          <div className="ds-field">
            <span className="ds-field-label">{t('common.measure', undefined, locale)}</span>
            <div className="ds-chip-row-scroll" role="group" aria-label={t('common.measure', undefined, locale)}>
              <DsChip active={measureKey === 'none'} onClick={() => setMeasureKey('none')}>
                {t('common.noMeasure', undefined, locale)}
              </DsChip>
              <DsChip active={measureKey === 'currency'} onClick={() => setMeasureKey('currency')}>
                {CURRENCY_META[currency].label}
              </DsChip>
              <DsChip active={measureKey === 'pcs'} onClick={() => setMeasureKey('pcs')}>
                {t('unit.pcs', undefined, locale)}
              </DsChip>
              <DsChip active={measureKey === '%'} onClick={() => setMeasureKey('%')}>
                %
              </DsChip>
              <DsChip active={measureKey === 'boolean'} onClick={() => setMeasureKey('boolean')}>
                {t('unit.boolean', undefined, locale)}
              </DsChip>
              {initialCustomUnit && (
                <DsChip active={measureKey === 'custom'} onClick={() => setMeasureKey('custom')}>
                  {initialCustomUnit}
                </DsChip>
              )}
            </div>
          </div>

          {measureKey === 'boolean' && (
            <DsFormGroup>
              <DsFormRow label={t('common.completedState', undefined, locale)}>
                <DsSwitch
                  checked={measureBool}
                  disabled={busy}
                  ariaLabel={t('projects.measureStateAria', undefined, locale)}
                  onChange={setMeasureBool}
                />
              </DsFormRow>
            </DsFormGroup>
          )}

          {measureKey !== 'none' && measureKey !== 'boolean' && (
            <DsFormGroup>
              <DsFormRow label={t('common.current', undefined, locale)}>
                <input
                  type="text"
                  inputMode="decimal"
                  className="ds-form-row-inline-num"
                  placeholder="0"
                  disabled={busy}
                  value={measureCurrent}
                  onChange={e => setMeasureCurrent(e.target.value)}
                />
              </DsFormRow>
              <DsFormRow label={t('common.target', undefined, locale)}>
                <input
                  type="text"
                  inputMode="decimal"
                  className="ds-form-row-inline-num"
                  placeholder="100"
                  disabled={busy}
                  value={measureTarget}
                  onChange={e => setMeasureTarget(e.target.value)}
                />
              </DsFormRow>
            </DsFormGroup>
          )}

          {item.kind === 'folders' && (
            <div className="ds-field">
              <span className="ds-field-label">{t('common.color', undefined, locale)}</span>
              <DsColorDots
                value={color}
                onChange={setColor}
                ariaLabel={t('projects.folderColorAria', undefined, locale)}
              />
              {isSyncedActiveSphereFolder && (
                <p className="ds-t-meta">{t('roadmap.syncedWithBalance', undefined, locale)}</p>
              )}
            </div>
          )}

          {task && <TaskSubtasksEditor value={subtasks} onChange={setSubtasks} draft={newSubtask} setDraft={setNewSubtask} disabled={busy} />}
          {stageRow && <StageMissionFields data={data} stageId={stageRow.id} value={stageMission} onChange={setStageMission} disabled={busy} />}
          {task && <TaskMissionFields data={data} taskId={task.id} value={taskMission} onChange={setTaskMission} disabled={busy} />}

          {error && (
            <p role="alert" className="ds-field-error">
              {error}
            </p>
          )}

          <div className="ds-stack-1">
            {item.kind !== 'folders' && (
              <DsButton
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setDestination(
                    item.kind === 'projects'
                      ? 'folderId' in row
                        ? row.folderId ?? ''
                        : ''
                      : task
                        ? task.stageId ?? task.projectId ?? ''
                        : 'projectId' in row
                          ? row.projectId ?? ''
                          : '',
                  )
                  setAction('move')
                }}
              >
                {t('common.move', undefined, locale)}
              </DsButton>
            )}

            {!isSyncedActiveSphereFolder && (
              <DsButton variant="danger" disabled={busy} onClick={() => setAction('delete')}>
                {t('common.delete', undefined, locale)}
              </DsButton>
            )}
          </div>
        </form>
      )}

      {action === 'move' && item.kind !== 'folders' && (
        <div className="ds-stack-3">
          <MoveDestinationPicker
            data={data}
            kind={item.kind}
            itemId={item.id}
            value={destination}
            onChange={setDestination}
            disabled={busy}
          />

          {error && (
            <p role="alert" className="ds-field-error">
              {error}
            </p>
          )}

          <div className="ds-stack-1">
            <DsPrimaryButton
              disabled={busy || (item.kind === 'stages' && !destination)}
              onClick={() => {
                void run(async () => {
                  if (item.kind === 'projects') {
                    return commands.edit('projects', item.id, { folderId: destination || null })
                  }
                  if (item.kind === 'stages') {
                    return commands.moveStage(item.id, destination)
                  }
                  const stage = data.stages.find(s => s.id === destination)
                  return commands.moveTask(item.id, stage?.projectId ?? (destination || null), stage?.id ?? null)
                })
              }}
            >
              {t('common.move', undefined, locale)}
            </DsPrimaryButton>

            <DsButton variant="secondary" disabled={busy} onClick={() => setAction('edit')}>
              {t('common.back', undefined, locale)}
            </DsButton>
          </div>
        </div>
      )}

      {action === 'delete' && (
        <div className="ds-stack-3">
          <p className="ds-t-body">
            {item.kind === 'projects'
              ? t('projects.deleteProjectConfirm', undefined, locale)
              : item.kind === 'folders'
                ? t('projects.deleteFolderHint', undefined, locale)
                : item.kind === 'stages'
                  ? t('projects.deleteStageHint', undefined, locale)
                  : t('projects.deleteTaskHint', undefined, locale)}
          </p>

          {item.kind !== 'tasks' && (
            <p className="ds-t-meta ds-num">
              {formatProjectsCountUk(childProjects.length)} · {formatStagesCountUk(childStages.length)} · {formatTasksCountUk(affectedTasks.length)}
            </p>
          )}

          {(item.kind === 'projects' || (item.kind !== 'tasks' && !dissolve) || withContent || taskHasHistory) && (
            <DsFormGroup>
              {item.kind === 'projects' && (
                <DsFormRow label={t('projects.dissolveProjectOption', undefined, locale)}>
                  <DsSwitch
                    checked={dissolve}
                    disabled={busy}
                    ariaLabel={t('projects.dissolveProjectOption', undefined, locale)}
                    onChange={checked => {
                      setDissolve(checked)
                      setWithContent(false)
                    }}
                  />
                </DsFormRow>
              )}

              {item.kind !== 'tasks' && !dissolve && (
                <DsFormRow label={t('projects.deleteWithContentOption', undefined, locale)}>
                  <DsSwitch
                    checked={withContent}
                    disabled={busy}
                    ariaLabel={t('projects.deleteWithContentOption', undefined, locale)}
                    onChange={setWithContent}
                  />
                </DsFormRow>
              )}

              {(withContent || taskHasHistory) && (
                <DsFormRow label={t('projects.eraseHistoryOption', undefined, locale)}>
                  <DsSwitch
                    checked={eraseHistory}
                    disabled={busy}
                    ariaLabel={t('projects.eraseHistoryOption', undefined, locale)}
                    onChange={setEraseHistory}
                  />
                </DsFormRow>
              )}
            </DsFormGroup>
          )}

          {error && (
            <p role="alert" className="ds-field-error">
              {error}
            </p>
          )}

          <div className="ds-stack-1">
            <DsButton
              variant="danger"
              disabled={busy || (taskHasHistory && !eraseHistory) || (item.kind === 'projects' && !withContent && !dissolve)}
              onClick={() => {
                void run(async () => {
                  if (item.kind === 'tasks') return commands.deleteTask(item.id, 'delete-task', eraseHistory)
                  if (item.kind === 'projects' && dissolve) return commands.dissolveProject(item.id, 'dissolve-project')
                  if (withContent) return commands.deleteProjectContent(item.kind, item.id, 'delete-content', eraseHistory)
                  return commands.removeContainer(item.kind, item.id)
                }, true)
              }}
            >
              {t('common.confirmDelete', undefined, locale)}
            </DsButton>

            <DsButton variant="secondary" disabled={busy} onClick={() => setAction('edit')}>
              {t('common.cancel', undefined, locale)}
            </DsButton>
          </div>
        </div>
      )}
    </DsBottomSheet>
  )
}
