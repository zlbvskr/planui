import { TASK_ENERGIES } from '../domain/schemas'
import type { Task } from '../domain/types'
import { DsSegmented } from '../ds/components'
import { t, useLocale } from '../i18n'

type EnergyValue = '' | NonNullable<Task['energy']>

export function TaskEnergyField({
  value,
  onChange,
  disabled = false,
}: {
  value: Task['energy']
  onChange: (value: Task['energy']) => void
  disabled?: boolean
}) {
  const locale = useLocale()
  const options: readonly { value: EnergyValue; label: string }[] = [
    { value: '', label: t('task.energy.none', undefined, locale) },
    ...TASK_ENERGIES.map(energy => ({
      value: energy as EnergyValue,
      label: t(`task.energy.${energy}`, undefined, locale),
    })),
  ]

  return (
    <div className="ds-field">
      <span className="ds-field-label">{t('task.energy', undefined, locale)}</span>
      <DsSegmented<EnergyValue>
        ariaLabel={t('task.energy', undefined, locale)}
        options={options}
        value={(value ?? '') as EnergyValue}
        disabled={disabled}
        onChange={next => onChange((next || null) as Task['energy'])}
      />
    </div>
  )
}
