import { PROJECT_STATUSES } from '../domain/schemas'
import type { Project } from '../domain/types'
import { DsDateField, DsFormGroup, DsSegmented, DsSelect, DsTextArea } from '../ds/components'
import { t, useLocale } from '../i18n'

export type ProjectStatusFieldsValue = Pick<Project, 'status' | 'startDate' | 'priority' | 'blocker'>

export const defaultProjectStatusFields: ProjectStatusFieldsValue = {
  status: 'active',
  startDate: null,
  priority: 2,
  blocker: null,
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
  includeStartDate = true,
  disabled = false,
}: {
  value: ProjectStatusFieldsValue
  onChange: (value: ProjectStatusFieldsValue) => void
  includeStartDate?: boolean
  disabled?: boolean
}) {
  const locale = useLocale()
  const statusOptions = PROJECT_STATUSES.map(status => ({
    value: status,
    label: t(`projects.status.${status}`, undefined, locale),
  }))

  return (
    <div className="ds-stack-3">
      {includeStartDate && (
        <DsFormGroup>
          <DsDateField
            label={t('projects.startDate', undefined, locale)}
            value={value.startDate ?? ''}
            allowClear
            onChange={startDate => onChange({ ...value, startDate: startDate || null })}
          />
        </DsFormGroup>
      )}

      <DsSelect<Project['status']>
        label={t('projects.status', undefined, locale)}
        value={value.status}
        options={statusOptions}
        disabled={disabled}
        onChange={status => onChange({ ...value, status })}
      />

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

      <DsTextArea
        label={t('projects.blocker', undefined, locale)}
        rows={2}
        maxLength={280}
        disabled={disabled}
        value={value.blocker ?? ''}
        onChange={event => onChange({ ...value, blocker: event.target.value || null })}
      />
    </div>
  )
}
