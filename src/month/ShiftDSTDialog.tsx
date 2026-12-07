import { useState } from 'react'
import type { DSTChoice } from '../time/intervals'
import type { AmbiguousShiftDate } from '../time/shifts'
import { DsBottomSheet, DsButton, DsCard, DsChip } from '../ds/components'
import { formatNumericDate, t, useLocale } from '../i18n'

export type ShiftChoiceMap = Record<string, { start?: DSTChoice; end?: DSTChoice }>

export function ShiftDSTDialog({
  label,
  ambiguous,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  label: string
  ambiguous: AmbiguousShiftDate[]
  busy: boolean
  error: string
  onConfirm: (choices: ShiftChoiceMap) => void
  onCancel: () => void
}) {
  const locale = useLocale()
  const [choices, setChoices] = useState<ShiftChoiceMap>(() => ({}))

  const setChoice = (date: string, side: 'start' | 'end', value: DSTChoice) => {
    setChoices(current => ({
      ...current,
      [date]: { ...current[date], [side]: value },
    }))
  }

  const ready = ambiguous.every(item => {
    const picked = choices[item.date]
    const startOk = !item.startOffsets.length || picked?.start === 'earlier' || picked?.start === 'later'
    const endOk = !item.endOffsets.length || picked?.end === 'earlier' || picked?.end === 'later'
    return startOk && endOk
  })

  return (
    <DsBottomSheet open title={t('shiftDst.title', undefined, locale)} onClose={() => { if (!busy) onCancel() }}>
      <form
        className="ds-stack-2"
        onSubmit={e => {
          e.preventDefault()
          if (ready) onConfirm(choices)
        }}
      >
        <p className="ds-t-meta">{t('shiftDst.prompt', { label }, locale)}</p>
        {ambiguous.map(item => {
          const displayDate = formatNumericDate(item.date, { withYear: true })
          const displayEndDate = formatNumericDate(item.endDate, { withYear: true })
          return (
          <DsCard key={item.date} className="ds-stack-1">
            <span className="ds-t-body ds-num">{displayDate}</span>
            {item.startOffsets.length > 0 && (
              <div className="ds-field">
                <span className="ds-field-label">{t('shiftDst.startLabel', { date: displayDate }, locale)}</span>
                <div className="ds-chip-row" role="group" aria-label={t('shiftDst.startAria', { date: displayDate }, locale)}>
                  <DsChip
                    active={choices[item.date]?.start === 'earlier'}
                    onClick={() => setChoice(item.date, 'start', 'earlier')}
                  >
                    {t('common.firstOccurrence', { offset: item.startOffsets[0]! }, locale)}
                  </DsChip>
                  <DsChip
                    active={choices[item.date]?.start === 'later'}
                    onClick={() => setChoice(item.date, 'start', 'later')}
                  >
                    {t('common.secondOccurrence', { offset: item.startOffsets[1]! }, locale)}
                  </DsChip>
                </div>
              </div>
            )}
            {item.endOffsets.length > 0 && (
              <div className="ds-field">
                <span className="ds-field-label">{t('shiftDst.endLabel', { date: displayEndDate }, locale)}</span>
                <div className="ds-chip-row" role="group" aria-label={t('shiftDst.endAria', { date: displayEndDate }, locale)}>
                  <DsChip
                    active={choices[item.date]?.end === 'earlier'}
                    onClick={() => setChoice(item.date, 'end', 'earlier')}
                  >
                    {t('common.firstOccurrence', { offset: item.endOffsets[0]! }, locale)}
                  </DsChip>
                  <DsChip
                    active={choices[item.date]?.end === 'later'}
                    onClick={() => setChoice(item.date, 'end', 'later')}
                  >
                    {t('common.secondOccurrence', { offset: item.endOffsets[1]! }, locale)}
                  </DsChip>
                </div>
              </div>
            )}
          </DsCard>
          )
        })}
        {error && <p className="ds-field-error" role="alert">{error}</p>}
        <DsButton type="submit" variant="primary" disabled={busy || !ready}>
          {busy ? t('common.applying', undefined, locale) : t('common.apply', undefined, locale)}
        </DsButton>
        <DsButton variant="secondary" disabled={busy} onClick={onCancel}>
          {t('common.cancel', undefined, locale)}
        </DsButton>
      </form>
    </DsBottomSheet>
  )
}
