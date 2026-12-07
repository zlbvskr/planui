import { useId, useState } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import { resolveLocal } from '../time/intervals'
import type { DSTChoice } from '../time/intervals'
import {
  DsBottomSheet,
  DsButton,
  DsChip,
  DsDateField,
  DsFormGroup,
  DsTimeField,
} from '../ds/components'
import { t, useLocale } from '../i18n'

export function TimeJump({
  date: initial,
  zone,
  close,
  jump,
}: {
  date: string
  zone: string
  close: () => void
  jump: (instant: string) => void
}) {
  const locale = useLocale()
  const formId = useId()
  const [date, setDate] = useState(initial)
  const [time, setTime] = useState('08:00')
  const [choice, setChoice] = useState<DSTChoice>('reject')
  const [error, setError] = useState('')

  let offsets: string[] = []
  try {
    const early = resolveLocal(date, time, zone, 'earlier')
    const late = resolveLocal(date, time, zone, 'later')
    if (early !== late) {
      offsets = [early, late].map(i => Temporal.Instant.from(i).toZonedDateTimeISO(zone).offset)
    }
  } catch {
    /* Submit reports invalid or nonexistent time without shifting it. */
  }

  return (
    <DsBottomSheet
      open
      title={t('timeline.jumpTitle', undefined, locale)}
      onClose={close}
      footer={
        <DsButton type="submit" form={formId} variant="primary">
          {t('timeline.jumpAction', undefined, locale)}
        </DsButton>
      }
    >
      <form
        id={formId}
        className="ds-stack-2"
        onSubmit={e => {
          e.preventDefault()
          try {
            const instant = resolveLocal(date, time, zone, choice)
            jump(instant)
            close()
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : t('timeline.jumpCheckDateTime', undefined, locale))
          }
        }}
      >
        <DsFormGroup>
          <DsDateField
            label={t('common.date', undefined, locale)}
            value={date}
            defaultOpen
            onChange={iso => {
              setDate(iso)
              setChoice('reject')
              setError('')
            }}
          />
          <DsTimeField
            label={t('common.time', undefined, locale)}
            value={time}
            onChange={hhmm => {
              setTime(hhmm)
              setChoice('reject')
              setError('')
            }}
          />
        </DsFormGroup>

        {offsets.length > 0 && (
          <div className="ds-field">
            <span className="ds-field-label">{t('common.timeOccurrence', undefined, locale)}</span>
            <div className="ds-chip-row" role="group" aria-label={t('common.timeOccurrence', undefined, locale)}>
              <DsChip active={choice === 'earlier'} onClick={() => setChoice('earlier')}>
                {t('common.firstOccurrence', { offset: offsets[0]! }, locale)}
              </DsChip>
              <DsChip active={choice === 'later'} onClick={() => setChoice('later')}>
                {t('common.secondOccurrence', { offset: offsets[1]! }, locale)}
              </DsChip>
            </div>
          </div>
        )}

        {error && (
          <p className="ds-field-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </DsBottomSheet>
  )
}
