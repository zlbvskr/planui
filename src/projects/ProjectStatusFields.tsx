import type { Dataset, Project } from '../domain/types'
import { DsSegmented } from '../ds/components'
import { t, useLocale } from '../i18n'
import { ProjectBlockerField } from './ProjectBlockerField'

export type ProjectStatusFieldsValue = Pick<Project, 'startDate' | 'priority' | 'blocker' | 'blockerRef'>

export const defaultProjectStatusFields: ProjectStatusFieldsValue = {
  startDate: null,
  priority: 2,
  blocker: null,
  blockerRef: null,
}

type PriorityValue = '1' | '2' | '3'

const PRIORITY_OPTIONS: readonly { value: PriorityValue; label: string }[] = [
  { value: '1', label: '1' },
  { value: '2', label: '2' },
  { value: '3', label: '3' },
]

export function ProjectStatusFields({
  value,
  onChange,
  data,
  currentProjectId,
  disabled = false,
}: {
  value: ProjectStatusFieldsValue
  onChange: (value: ProjectStatusFieldsValue) => void
  data: Dataset
  currentProjectId?: string
  disabled?: boolean
}) {
  const locale = useLocale()
  return (
    <div className="ds-stack-3">
      <div className="ds-field">
        <span className="ds-field-label">{t('projects.priority', undefined, locale)}</span>
        <DsSegmented<PriorityValue>
          ariaLabel={t('projects.priority', undefined, locale)}
          options={PRIORITY_OPTIONS}
          value={String(value.priority) as PriorityValue}
          disabled={disabled}
          onChange={priority =>
            onChange({ ...value, priority: Number(priority) as Project['priority'] })
          }
        />
      </div>

      {(value.blocker || value.blockerRef) && (
        <ProjectBlockerField
          data={data}
          currentProjectId={currentProjectId}
          blockerText={value.blocker}
          blockerRef={value.blockerRef}
          disabled={disabled}
          onChange={({ blocker, blockerRef }) => onChange({ ...value, blocker, blockerRef })}
        />
      )}
    </div>
  )
}
