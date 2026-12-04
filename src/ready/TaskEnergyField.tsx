import { TASK_ENERGIES } from '../domain/schemas'
import type { Task } from '../domain/types'
import { t } from '../i18n'

export function TaskEnergyField({ value, onChange }: { value: Task['energy']; onChange: (value: Task['energy']) => void }) {
  return <label className="ds-field">
    <span className="ds-field-label">{t('task.energy')}</span>
    <select className="ds-input" aria-label={t('task.energy')} value={value ?? ''} onChange={event => onChange((event.target.value || null) as Task['energy'])}>
      <option value="">{t('task.energy.none')}</option>
      {TASK_ENERGIES.map(energy => <option key={energy} value={energy}>{t(`task.energy.${energy}`)}</option>)}
    </select>
  </label>
}
