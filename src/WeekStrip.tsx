import type { CSSProperties, DragEventHandler, MouseEventHandler, RefObject } from 'react'
import { fullDateLabel, type Temporal } from './calendar'
import { DsIcon } from './ds/components'
import type { WeekShiftLabel } from './timeline/timelineFormat'
import { getWeekdayLabels, t, useLocale } from './i18n'
import { useWeekStart } from './settings/preferences'

export function WeekStrip({
  week,
  current,
  selected,
  weekShiftLabels,
  weekStripRef,
  weekSwipeDragging,
  weekSwipeOffset,
  onDragStart,
  onClickCapture,
  onSelectDate,
  onOpenMonth,
}: {
  week: Temporal.PlainDate[]
  current: Temporal.PlainDate
  selected: Temporal.PlainDate
  weekShiftLabels: Map<string, WeekShiftLabel>
  weekStripRef: RefObject<HTMLDivElement | null>
  weekSwipeDragging: boolean
  weekSwipeOffset: number
  onDragStart: DragEventHandler<HTMLDivElement>
  onClickCapture: MouseEventHandler<HTMLDivElement>
  onSelectDate: (date: Temporal.PlainDate) => void
  onOpenMonth: () => void
}) {
  const locale = useLocale()
  const weekStart = useWeekStart()
  const weekdayLabels = getWeekdayLabels(locale, weekStart)

  return (
    <div className="week-row">
      <div
        ref={weekStripRef}
        className={`week-days ${weekSwipeDragging ? 'week-days-dragging' : ''}`}
        role="group"
        aria-label={t('weekStrip.weekdaysAria', undefined, locale)}
        onDragStart={onDragStart}
        onClickCapture={onClickCapture}
      >
        <div
          className="week-days-track"
          style={
            weekSwipeOffset !== 0
              ? ({ transform: `translate3d(${weekSwipeOffset}px, 0, 0)` } as CSSProperties)
              : undefined
          }
        >
          {week.map((date, index) => {
            const iso = date.toString()
            const shift = weekShiftLabels.get(iso)
            const isToday = date.equals(current)
            const isSelected = date.equals(selected)
            return (
              <button
                type="button"
                className={`week-day ${isSelected ? 'selected' : ''} ${isToday ? 'is-today' : ''}`}
                key={iso}
                aria-label={`${fullDateLabel(date, locale)}${shift ? `, ${shift.label}` : ''}`}
                aria-pressed={isSelected}
                aria-current={isToday ? 'date' : undefined}
                onClick={() => onSelectDate(date)}
              >
                <span className="week-day-letter">{weekdayLabels[index]}</span>
                <strong className="week-day-num">{date.day}</strong>
                <span
                  className="week-shift"
                  style={shift ? ({ '--shift-color': shift.color } as CSSProperties) : undefined}
                >
                  {shift?.label ?? ''}
                </span>
              </button>
            )
          })}
        </div>
      </div>
      <button
        className="month-trigger"
        type="button"
        onClick={onOpenMonth}
      >
        <DsIcon name="day" />
        <span>{t('day.month', undefined, locale)}</span>
      </button>
    </div>
  )
}
