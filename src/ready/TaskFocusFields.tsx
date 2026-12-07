import type { Task } from '../domain/types'
import { TASK_STEP_SIZES } from '../domain/schemas'
import { DsChip, DsField, DsIcon, DsSelect } from '../ds/components'
import { t, useLocale, type Locale } from '../i18n'

const contexts = ['pc', 'phone', 'outside', 'people'] as const
export type StepSize = NonNullable<Task['stepSize']>
export type TaskFocus = { context: string; stepSize: StepSize | null }

export function taskContextLabel(context: string, locale: Locale) {
  if (context === 'pc' || context === 'phone' || context === 'outside' || context === 'people') {
    return t(`ready.context.${context}`, undefined, locale)
  }
  return context
}

export function TaskFocusFields({ value, onChange, disabled }: {
  value: TaskFocus
  onChange: (value: TaskFocus) => void
  disabled?: boolean
}) {
  const locale = useLocale()
  return (
    <details className="planning-settings">
      <summary className="ds-t-meta ds-disclosure-summary">
        <span className="ds-disclosure-chevron" aria-hidden="true">
          <DsIcon name="chevronRight" size={14} />
        </span>
        <span>{t('ready.focusFields', undefined, locale)}</span>
      </summary>
      <div className="ds-stack-2">
        <DsField
          label={t('mission.context', undefined, locale)}
          value={value.context}
          maxLength={64}
          disabled={disabled}
          onChange={event => onChange({ ...value, context: event.target.value })}
        />
        <div className="ds-chip-row" aria-label={t('mission.context', undefined, locale)} role="group">
          {contexts.map(context => (
            <DsChip
              key={context}
              active={value.context === context}
              disabled={disabled}
              onClick={() => onChange({ ...value, context: value.context === context ? '' : context })}
            >{taskContextLabel(context, locale)}</DsChip>
          ))}
        </div>
        <DsSelect<'' | StepSize>
          label={t('mission.stepSize', undefined, locale)}
          disabled={disabled}
          value={value.stepSize ?? ''}
          onChange={stepSize => onChange({ ...value, stepSize: stepSize || null })}
          options={[
            { value: '', label: t('ready.unsetStepSize', undefined, locale) },
            ...TASK_STEP_SIZES.map(value => ({ value, label: t(`mission.stepSize.${value}`, undefined, locale) })),
          ]}
        />
      </div>
    </details>
  )
}
