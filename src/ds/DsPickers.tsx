import { useEffect, useMemo, useState } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import { DsCollapsible } from './DsPrimitives'
import { DsIcon } from './DsIcon'
import { haptic } from './haptic'
import {
  buildCalendarMonthGrid,
  formatMonthYearTitle,
  formatTimeForDisplay,
  formatTimeHHMM,
  getWeekdayHeaders,
  parseTimeHHMM,
  shiftMonth,
  stepHour,
  stepMinute,
  to12Hour,
  to24Hour,
} from './pickerMath'
import { formatNumericDate, useTimeFormat, useWeekStart } from '../settings/preferences'
import { t, useLocale } from '../i18n'
import { today } from '../calendar'

const MINUTE_PRESETS = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55] as const

/* Inline mini-calendar date picker respecting app locale and weekStart */
export function DsDatePicker({
  value,
  onChange,
  allowClear = false,
  onClear,
}: {
  value: string // YYYY-MM-DD or ''
  onChange: (isoDate: string) => void
  allowClear?: boolean
  onClear?: () => void
}) {
  const locale = useLocale()
  const weekStart = useWeekStart()
  const todayIso = today().toString()

  const initialAnchor = useMemo(() => {
    try {
      const parsed = value ? Temporal.PlainDate.from(value) : today()
      return { year: parsed.year, month: parsed.month }
    } catch {
      const now = today()
      return { year: now.year, month: now.month }
    }
  }, [value])

  const [viewMonth, setViewMonth] = useState(initialAnchor)

  useEffect(() => {
    if (!value) return
    try {
      const parsed = Temporal.PlainDate.from(value)
      setViewMonth({ year: parsed.year, month: parsed.month })
    } catch {
      // ignore invalid partial string
    }
  }, [value])

  const weekdays = useMemo(() => getWeekdayHeaders(locale, weekStart), [locale, weekStart])
  const cells = useMemo(
    () => buildCalendarMonthGrid(viewMonth.year, viewMonth.month, weekStart),
    [viewMonth.year, viewMonth.month, weekStart],
  )
  const monthTitle = useMemo(
    () => formatMonthYearTitle(viewMonth.year, viewMonth.month, locale),
    [viewMonth.year, viewMonth.month, locale],
  )

  return (
    <div className="ds-cal-picker" data-testid="ds-date-picker">
      <div className="ds-cal-head">
        <button
          type="button"
          className="ds-cal-nav"
          aria-label={t('common.prevMonth', undefined, locale)}
          onClick={() => setViewMonth(prev => shiftMonth(prev.year, prev.month, -1))}
        >
          <DsIcon name="chevronLeft" size={18} />
        </button>
        <span className="ds-cal-title">{monthTitle}</span>
        <button
          type="button"
          className="ds-cal-nav"
          aria-label={t('common.nextMonth', undefined, locale)}
          onClick={() => setViewMonth(prev => shiftMonth(prev.year, prev.month, 1))}
        >
          <DsIcon name="chevronRight" size={18} />
        </button>
      </div>

      <div className="ds-cal-weekdays" aria-hidden="true">
        {weekdays.map((day, idx) => (
          <span key={idx} className="ds-cal-weekday">
            {day}
          </span>
        ))}
      </div>

      <div className="ds-cal-grid" role="grid" aria-label={monthTitle}>
        {cells.map(cell => {
          const isSelected = value === cell.iso
          const isToday = cell.iso === todayIso
          return (
            <button
              key={cell.iso}
              type="button"
              className={`ds-cal-cell ${cell.inMonth ? '' : 'is-outside'} ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}`.trim()}
              aria-pressed={isSelected}
              aria-label={formatNumericDate(cell.date, { withYear: true })}
              onClick={() => {
                haptic('tick')
                onChange(cell.iso)
              }}
            >
              <span className="ds-cal-day ds-num">{cell.date.day}</span>
            </button>
          )
        })}
      </div>

      <div className="ds-cal-footer">
        <button
          type="button"
          className="ds-cal-action"
          onClick={() => {
            const tday = today()
            haptic('tick')
            setViewMonth({ year: tday.year, month: tday.month })
            onChange(tday.toString())
          }}
        >
          {t('common.today', undefined, locale)}
        </button>
        {allowClear && value && (
          <button
            type="button"
            className="ds-cal-action ds-cal-action-muted"
            onClick={() => {
              haptic('tick')
              if (onClear) onClear()
              else onChange('')
            }}
          >
            {t('common.clear', undefined, locale)}
          </button>
        )}
      </div>
    </div>
  )
}

/* iOS Settings-style expandable Date row (dd.mm.yyyy + calendar icon + optional clear) */
export function DsDateField({
  label,
  value,
  onChange,
  placeholder,
  allowClear = false,
  defaultOpen = false,
  testId,
}: {
  label: string
  value: string
  onChange: (isoDate: string) => void
  placeholder?: string
  allowClear?: boolean
  defaultOpen?: boolean
  testId?: string
}) {
  const locale = useLocale()
  const [open, setOpen] = useState(defaultOpen)
  const display = value
    ? formatNumericDate(value, { withYear: true })
    : (placeholder ?? t('common.selectDate', undefined, locale))

  return (
    <div className="ds-picker-row-wrap" data-testid={testId}>
      <div className="ds-form-row ds-form-row-interactive">
        <button
          type="button"
          className="ds-form-row-trigger"
          aria-expanded={open}
          onClick={() => {
            haptic('tick')
            setOpen(v => !v)
          }}
        >
          <span className="ds-form-row-label">
            <DsIcon name="calendar" size={18} />
            <span>{label}</span>
          </span>
          <span className={`ds-form-row-value ds-num ${value ? '' : 'is-placeholder'}`.trim()}>
            {display}
          </span>
        </button>
        {allowClear && value && (
          <button
            type="button"
            className="ds-form-row-clear"
            aria-label={t('common.clear', undefined, locale)}
            onClick={e => {
              e.stopPropagation()
              haptic('tick')
              onChange('')
            }}
          >
            <DsIcon name="close" size={14} />
          </button>
        )}
      </div>
      <DsCollapsible open={open}>
        <div className="ds-picker-panel-inset">
          <DsDatePicker
            value={value}
            allowClear={allowClear}
            onChange={iso => {
              onChange(iso)
              setOpen(false)
            }}
            onClear={() => {
              onChange('')
              setOpen(false)
            }}
          />
        </div>
      </DsCollapsible>
    </div>
  )
}

/* Custom time picker respecting app 24h / 12h AM-PM setting */
export function DsTimePicker({
  value,
  onChange,
}: {
  value: string // canonical HH:MM
  onChange: (hhmm: string) => void
}) {
  const locale = useLocale()
  const timeFormat = useTimeFormat()
  const { hour, minute } = useMemo(() => parseTimeHHMM(value), [value])
  const { hour12, period } = useMemo(() => to12Hour(hour), [hour])
  const [minuteMode, setMinuteMode] = useState<'hour' | 'minute'>('hour')

  const hoursList = useMemo(
    () => (timeFormat === '12h' ? [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : Array.from({ length: 24 }, (_, i) => i)),
    [timeFormat],
  )

  const commit = (h: number, m: number) => {
    haptic('tick')
    onChange(formatTimeHHMM(h, m))
  }

  return (
    <div className="ds-time-picker" data-testid="ds-time-picker">
      <div className="ds-time-readout">
        <div className="ds-time-stepper">
          <button
            type="button"
            className="ds-time-step-btn"
            aria-label={`${t('common.hours', undefined, locale)} −1`}
            onClick={() => commit(stepHour(hour, -1), minute)}
          >
            −
          </button>
          <button
            type="button"
            className={`ds-time-unit-btn ds-num ${minuteMode === 'hour' ? 'is-active' : ''}`.trim()}
            onClick={() => setMinuteMode('hour')}
          >
            {timeFormat === '12h' ? String(hour12) : String(hour).padStart(2, '0')}
          </button>
          <button
            type="button"
            className="ds-time-step-btn"
            aria-label={`${t('common.hours', undefined, locale)} +1`}
            onClick={() => commit(stepHour(hour, 1), minute)}
          >
            +
          </button>
        </div>

        <span className="ds-time-colon" aria-hidden="true">:</span>

        <div className="ds-time-stepper">
          <button
            type="button"
            className="ds-time-step-btn"
            aria-label={`${t('common.minutes', undefined, locale)} −5`}
            onClick={() => commit(hour, stepMinute(minute, -5))}
          >
            −
          </button>
          <button
            type="button"
            className={`ds-time-unit-btn ds-num ${minuteMode === 'minute' ? 'is-active' : ''}`.trim()}
            onClick={() => setMinuteMode('minute')}
          >
            {String(minute).padStart(2, '0')}
          </button>
          <button
            type="button"
            className="ds-time-step-btn"
            aria-label={`${t('common.minutes', undefined, locale)} +5`}
            onClick={() => commit(hour, stepMinute(minute, 5))}
          >
            +
          </button>
        </div>

        {timeFormat === '12h' && (
          <div className="ds-time-ampm" role="group" aria-label="AM / PM">
            {(['AM', 'PM'] as const).map(p => (
              <button
                key={p}
                type="button"
                className="ds-time-ampm-btn"
                aria-pressed={period === p}
                onClick={() => commit(to24Hour(hour12, p), minute)}
              >
                {p}
              </button>
            ))}
          </div>
        )}
      </div>

      {minuteMode === 'hour' ? (
        <div
          className={`ds-time-grid ${timeFormat === '12h' ? 'ds-time-grid-12' : 'ds-time-grid-24'}`}
          role="group"
          aria-label={t('common.hours', undefined, locale)}
        >
          {hoursList.map(hVal => {
            const active = timeFormat === '12h' ? hour12 === hVal : hour === hVal
            return (
              <button
                key={hVal}
                type="button"
                className="ds-time-cell ds-num"
                aria-pressed={active}
                onClick={() => {
                  const nextHour = timeFormat === '12h' ? to24Hour(hVal, period) : hVal
                  commit(nextHour, minute)
                  setMinuteMode('minute')
                }}
              >
                {timeFormat === '12h' ? hVal : String(hVal).padStart(2, '0')}
              </button>
            )
          })}
        </div>
      ) : (
        <div className="ds-time-grid ds-time-grid-12" role="group" aria-label={t('common.minutes', undefined, locale)}>
          {MINUTE_PRESETS.map(mVal => (
            <button
              key={mVal}
              type="button"
              className="ds-time-cell ds-num"
              aria-pressed={minute === mVal}
              onClick={() => commit(hour, mVal)}
            >
              :{String(mVal).padStart(2, '0')}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/* iOS Settings-style expandable Time row respecting 24h / 12h setting */
export function DsTimeField({
  label,
  value,
  onChange,
  defaultOpen = false,
  testId,
}: {
  label: string
  value: string
  onChange: (hhmm: string) => void
  defaultOpen?: boolean
  testId?: string
}) {
  const timeFormat = useTimeFormat()
  const [open, setOpen] = useState(defaultOpen)
  const display = formatTimeForDisplay(value, timeFormat)

  return (
    <div className="ds-picker-row-wrap" data-testid={testId}>
      <div className="ds-form-row ds-form-row-interactive">
        <button
          type="button"
          className="ds-form-row-trigger"
          aria-expanded={open}
          onClick={() => {
            haptic('tick')
            setOpen(v => !v)
          }}
        >
          <span className="ds-form-row-label">
            <DsIcon name="clock" size={18} />
            <span>{label}</span>
          </span>
          <span className="ds-form-row-value ds-num">{display}</span>
        </button>
      </div>
      <DsCollapsible open={open}>
        <div className="ds-picker-panel-inset">
          <DsTimePicker value={value} onChange={onChange} />
        </div>
      </DsCollapsible>
    </div>
  )
}
