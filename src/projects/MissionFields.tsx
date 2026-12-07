import { PROJECT_LIFECYCLES, TASK_STEP_SIZES } from '../domain/schemas'
import { getProjectLifecycle } from '../domain/mission-graph'
import type { Dataset, Project, Stage, Task } from '../domain/types'
import { DsChip, DsDateField, DsField, DsFormGroup, DsSegmented, DsSelect, DsTextArea } from '../ds/components'
import type { DsSelectOption } from '../ds/components'
import { t, useLocale } from '../i18n'

export { PROJECT_LIFECYCLES }

export type ProjectMissionValues = Required<Pick<Project, 'lifecycle' | 'dependsOnProjectIds' | 'dependsOnStageIds' | 'unlockAt' | 'waitingOn' | 'gateLabel'>>
export type StageMissionValues = Required<Pick<Stage, 'executionMode' | 'dependsOnStageIds' | 'unlockAt' | 'waitingOn'>>
export type TaskMissionValues = Required<Pick<Task, 'dependsOnTaskIds' | 'unlockAt' | 'waitingOn' | 'followUpAt' | 'blockedByWishId' | 'context' | 'stepSize'>>

export function projectMissionValues(project?: Project): ProjectMissionValues {
  return {
    lifecycle: project ? getProjectLifecycle(project) : 'active', dependsOnProjectIds: project?.dependsOnProjectIds ?? [],
    dependsOnStageIds: project?.dependsOnStageIds ?? [], unlockAt: project?.unlockAt ?? null,
    waitingOn: project?.waitingOn ?? null, gateLabel: project?.gateLabel ?? null,
  }
}

export function stageMissionValues(stage?: Stage): StageMissionValues {
  return {
    executionMode: stage?.executionMode ?? 'parallel', dependsOnStageIds: stage?.dependsOnStageIds ?? [],
    unlockAt: stage?.unlockAt ?? null, waitingOn: stage?.waitingOn ?? null,
  }
}

export function taskMissionValues(task?: Task): TaskMissionValues {
  return {
    dependsOnTaskIds: task?.dependsOnTaskIds ?? [], unlockAt: task?.unlockAt ?? null, waitingOn: task?.waitingOn ?? null,
    followUpAt: task?.followUpAt ?? null, blockedByWishId: task?.blockedByWishId ?? null,
    context: task?.context ?? null, stepSize: task?.stepSize ?? null,
  }
}

export function prerequisiteOptions(data: Pick<Dataset, 'projects' | 'stages' | 'tasks'>, kind: 'projects' | 'stages' | 'tasks', excludeId?: string): DsSelectOption[] {
  const projectTitles = new Map(data.projects.map(project => [project.id, project.title]))
  const stageTitles = new Map(data.stages.map(stage => [stage.id, stage.title]))
  return data[kind].filter(row => row.id !== excludeId).map(row => {
    const project = 'projectId' in row && row.projectId ? projectTitles.get(row.projectId) : null
    const stage = 'stageId' in row && row.stageId ? stageTitles.get(row.stageId) : null
    return { value: row.id, label: [row.title, project, stage].filter(Boolean).join(' · ') }
  }).sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value))
}

export function PrerequisitePicker({ label, options, value, disabled, onChange }: {
  label: string
  options: readonly DsSelectOption[]
  value: readonly string[]
  disabled?: boolean
  onChange: (next: string[]) => void
}) {
  const locale = useLocale()
  const selected = new Set(value)
  const remaining = options.filter(option => !selected.has(option.value))
  const names = new Map(options.map(option => [option.value, option.label]))
  return (
    <div className="ds-stack-1">
      {value.length > 0 && (
        <div className="mission-ref-list">
          {value.map(id => {
            const title = names.get(id) ?? id
            return <DsChip key={id} type="button" active disabled={disabled} onClear={() => onChange(value.filter(other => other !== id))} clearLabel={t('projects.mission.removeDependency', { title }, locale)}>{title}</DsChip>
          })}
        </div>
      )}
      <DsSelect
        label={label}
        value=""
        options={remaining}
        placeholder={t('projects.mission.addDependency', undefined, locale)}
        disabled={disabled || !remaining.length}
        onChange={id => onChange([...value, id])}
      />
    </div>
  )
}

function GateFields<T extends { unlockAt: string | null; waitingOn: string | null }>({ value, disabled, onChange }: {
  value: T; disabled?: boolean; onChange: (next: T) => void
}) {
  const locale = useLocale()
  return (
    <>
      <fieldset disabled={disabled}>
        <DsFormGroup>
          <DsDateField label={t('mission.unlockAt', undefined, locale)} value={value.unlockAt ?? ''} allowClear onChange={date => onChange({ ...value, unlockAt: date || null })} />
        </DsFormGroup>
      </fieldset>
      <DsTextArea label={t('mission.waitingOn', undefined, locale)} rows={2} maxLength={280} disabled={disabled} value={value.waitingOn ?? ''} onChange={event => onChange({ ...value, waitingOn: event.target.value || null })} />
    </>
  )
}

export function StageModeControl({ value, onChange, disabled }: {
  value: StageMissionValues['executionMode']; onChange: (mode: StageMissionValues['executionMode']) => void; disabled?: boolean
}) {
  const locale = useLocale()
  return <DsSegmented
    ariaLabel={t('projects.mission.executionMode', undefined, locale)}
    value={value}
    options={([
      { value: 'parallel', label: t('projects.mission.parallel', undefined, locale) },
      { value: 'sequential', label: t('projects.mission.sequential', undefined, locale) },
    ] as const)}
    disabled={disabled}
    onChange={onChange}
  />
}

export function ProjectMissionFields({ data, projectId, value, onChange, disabled }: {
  data: Dataset; projectId?: string; value: ProjectMissionValues; onChange: (next: ProjectMissionValues) => void; disabled?: boolean
}) {
  const locale = useLocale()
  return (
    <div className="ds-stack-2">
      <DsSelect
        label={t('projects.mission.lifecycle', undefined, locale)}
        value={value.lifecycle}
        options={PROJECT_LIFECYCLES.map(lifecycle => ({ value: lifecycle, label: t(`mission.lifecycle.${lifecycle}`, undefined, locale) }))}
        disabled={disabled}
        onChange={lifecycle => onChange({ ...value, lifecycle })}
      />
      <details className="mission-editor-gates">
        <summary>{t('projects.mission.waitsFor', undefined, locale)}</summary>
        <div className="ds-stack-2">
          <PrerequisitePicker label={t('projects.mission.projectDependencies', undefined, locale)} options={prerequisiteOptions(data, 'projects', projectId)} value={value.dependsOnProjectIds} disabled={disabled} onChange={dependsOnProjectIds => onChange({ ...value, dependsOnProjectIds })} />
          <PrerequisitePicker label={t('projects.mission.stageDependencies', undefined, locale)} options={prerequisiteOptions(data, 'stages')} value={value.dependsOnStageIds} disabled={disabled} onChange={dependsOnStageIds => onChange({ ...value, dependsOnStageIds })} />
          <GateFields value={value} onChange={onChange} disabled={disabled} />
          <DsField label={t('projects.mission.gateLabel', undefined, locale)} maxLength={280} disabled={disabled} value={value.gateLabel ?? ''} onChange={event => onChange({ ...value, gateLabel: event.target.value || null })} />
        </div>
      </details>
    </div>
  )
}

export function StageMissionFields({ data, stageId, value, onChange, disabled }: {
  data: Dataset; stageId?: string; value: StageMissionValues; onChange: (next: StageMissionValues) => void; disabled?: boolean
}) {
  const locale = useLocale()
  return (
    <div className="ds-stack-2">
      <StageModeControl value={value.executionMode} onChange={executionMode => onChange({ ...value, executionMode })} disabled={disabled} />
      <details className="mission-editor-gates">
        <summary>{t('projects.mission.waitsFor', undefined, locale)}</summary>
        <div className="ds-stack-2">
          <PrerequisitePicker label={t('projects.mission.stageDependencies', undefined, locale)} options={prerequisiteOptions(data, 'stages', stageId)} value={value.dependsOnStageIds} disabled={disabled} onChange={dependsOnStageIds => onChange({ ...value, dependsOnStageIds })} />
          <GateFields value={value} onChange={onChange} disabled={disabled} />
        </div>
      </details>
    </div>
  )
}

export function TaskMissionFields({ data, taskId, value, onChange, disabled }: {
  data: Dataset; taskId?: string; value: TaskMissionValues; onChange: (next: TaskMissionValues) => void; disabled?: boolean
}) {
  const locale = useLocale()
  return (
    <div className="ds-stack-2">
      <DsField label={t('mission.context', undefined, locale)} maxLength={40} disabled={disabled} value={value.context ?? ''} onChange={event => onChange({ ...value, context: event.target.value || null })} />
      <DsSelect
        label={t('mission.stepSize', undefined, locale)}
        value={value.stepSize ?? ''}
        options={[{ value: '', label: t('projects.mission.anyStepSize', undefined, locale) }, ...TASK_STEP_SIZES.map(step => ({ value: step, label: t(`mission.stepSize.${step}`, undefined, locale) }))]}
        disabled={disabled}
        onChange={stepSize => onChange({ ...value, stepSize: stepSize || null })}
      />
      <details className="mission-editor-gates">
        <summary>{t('projects.mission.waitsFor', undefined, locale)}</summary>
        <div className="ds-stack-2">
          <PrerequisitePicker label={t('projects.mission.taskDependencies', undefined, locale)} options={prerequisiteOptions(data, 'tasks', taskId)} value={value.dependsOnTaskIds} disabled={disabled} onChange={dependsOnTaskIds => onChange({ ...value, dependsOnTaskIds })} />
          <DsSelect label={t('projects.mission.wishDependency', undefined, locale)} value={value.blockedByWishId ?? ''} disabled={disabled} options={[
            { value: '', label: t('projects.mission.noWish', undefined, locale) }, ...data.wishes.map(wish => ({ value: wish.id, label: wish.title })),
          ]} onChange={id => onChange({ ...value, blockedByWishId: id || null })} />
          <GateFields value={value} onChange={onChange} disabled={disabled} />
          <fieldset disabled={disabled}>
            <DsFormGroup>
              <DsDateField label={t('mission.followUpAt', undefined, locale)} value={value.followUpAt ?? ''} allowClear onChange={date => onChange({ ...value, followUpAt: date || null })} />
            </DsFormGroup>
          </fieldset>
        </div>
      </details>
    </div>
  )
}
