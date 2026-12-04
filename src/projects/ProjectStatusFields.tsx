import { PROJECT_STATUSES } from '../domain/schemas'
import type { Project } from '../domain/types'
import { DsDateField, DsFormGroup } from '../ds/components'
import { t, useLocale } from '../i18n'

export type ProjectStatusFieldsValue = Pick<Project, 'status' | 'startDate' | 'priority' | 'blocker'>

export const defaultProjectStatusFields: ProjectStatusFieldsValue = {
  status: 'active', startDate: null, priority: 2, blocker: null,
}

export function ProjectStatusFields({ value, onChange }: {
  value: ProjectStatusFieldsValue
  onChange: (value: ProjectStatusFieldsValue) => void
}) {
  useLocale()
  return (
    <DsFormGroup>
      <label className="ds-field">
        <span>{t('projects.status')}</span>
        <select className="ds-input" aria-label={t('projects.status')} value={value.status} onChange={event => onChange({ ...value, status: event.target.value as Project['status'] })}>
          {PROJECT_STATUSES.map(status => <option key={status} value={status}>{t(`projects.status.${status}`)}</option>)}
        </select>
      </label>
      <DsDateField label={t('projects.startDate')} value={value.startDate ?? ''} allowClear
        onChange={startDate => onChange({ ...value, startDate: startDate || null })} />
      <label className="ds-field">
        <span>{t('projects.priority')}</span>
        <select className="ds-input" aria-label={t('projects.priority')} value={value.priority} onChange={event => onChange({ ...value, priority: Number(event.target.value) as Project['priority'] })}>
          {[1, 2, 3].map(priority => <option key={priority} value={priority}>{priority}</option>)}
        </select>
      </label>
      <label className="ds-field">
        <span>{t('projects.blocker')}</span>
        <input className="ds-input" value={value.blocker ?? ''} maxLength={280} onChange={event => onChange({ ...value, blocker: event.target.value || null })} />
      </label>
    </DsFormGroup>
  )
}
