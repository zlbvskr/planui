import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'
import { Temporal, fullDateLabel } from '../calendar'
import type { MissionCalendarMarker, MonthData } from '../data/month'
import type { Result } from '../data/errors'
import type { PaintTool } from '../time/shifts'
import { prefersReducedMotion } from '../ds/motion'
import { DsIcon } from '../ds/DsIcon'
import type { PaintPhase } from './paint'
import {
  MONTH_TOTAL_HEIGHT,
  MONTH_WEEK_HEIGHT,
  firstDayShortMonth,
  monthBoundaryEdges,
  selectMonthCellEvents,
  splitMonthDayEntries,
} from './monthScroll'
import type { MonthCellVisuals, MonthDayEntry } from './monthScroll'
import { t, useLocale } from '../i18n'
import { useWeekStart } from '../settings/preferences'

export function MonthGrid({
  scrollerRef,
  canvasRef,
  onScroll,
  effectiveData,
  recoveryDates,
  shiftsOpen,
  tool,
  paintPhase,
  topSpacerHeight,
  bottomSpacerHeight,
  renderedWeeks,
  today,
  selected,
  previewSet,
  entriesByDate,
  visualsByDate,
  missionMarkers,
  onPreviewDay,
  chooseDate,
  onCommitSingleDate,
}: {
  scrollerRef: RefObject<HTMLDivElement | null>
  canvasRef: RefObject<HTMLDivElement | null>
  onScroll: () => void
  effectiveData: Result<MonthData> | undefined
  recoveryDates: ReadonlySet<string>
  shiftsOpen: boolean
  tool: PaintTool | null
  paintPhase: PaintPhase
  topSpacerHeight: number
  bottomSpacerHeight: number
  renderedWeeks: { index: number; days: Temporal.PlainDate[] }[]
  today: string
  selected: Temporal.PlainDate
  previewSet: ReadonlySet<string>
  entriesByDate: ReadonlyMap<string, MonthDayEntry[]>
  visualsByDate: ReadonlyMap<string, MonthCellVisuals>
  missionMarkers?: ReadonlyMap<string, readonly MissionCalendarMarker[]>
  onPreviewDay?: (date: Temporal.PlainDate) => void
  chooseDate: (date: Temporal.PlainDate) => void
  onCommitSingleDate: (iso: string) => void
}) {
  const locale = useLocale()
  const weekStart = useWeekStart()
  const [pulsingDate, setPulsingDate] = useState<string | null>(null)
  const pulseTimerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current)
        pulseTimerRef.current = null
      }
    },
    [],
  )

  return (
    <div
      ref={scrollerRef}
      className="month-scroll"
      onScroll={onScroll}
    >
      <div
        ref={canvasRef}
        className="month-virtual-canvas"
        role="group"
        aria-label={t('month.calendarAria', undefined, locale)}
        aria-busy={!effectiveData}
        data-paint-mode={shiftsOpen && tool ? tool.kind : 'off'}
        data-paint-phase={paintPhase}
        style={{
          minHeight: MONTH_TOTAL_HEIGHT,
          paddingTop: topSpacerHeight,
          paddingBottom: bottomSpacerHeight,
        }}
      >
        {renderedWeeks.map(week => (
          <div
            key={week.index}
            className="month-week-row"
            data-week-index={week.index}
            style={{ height: MONTH_WEEK_HEIGHT }}
          >
            {week.days.map(date => {
              const iso = date.toString()
              const isToday = iso === today
              const isPast = iso < today
              const isSelected = date.equals(selected)
              const targeted = previewSet.has(iso)
              const entries = entriesByDate.get(iso) ?? []
              const { shifts: dayShifts, dayMarks, events: dayEvents } = splitMonthDayEntries(entries)
              const shiftRowCount = dayShifts.length + dayMarks.length
              const { visible: visibleEvents, overflowCount } = selectMonthCellEvents(dayEvents, shiftRowCount)
              const primaryDayMark = dayMarks[0]
              const primaryShift = dayShifts[0]
              const cellColor = primaryDayMark?.color ?? primaryShift?.color
              const visuals = visualsByDate.get(iso)
              const hasShiftBars = Boolean(visuals && visuals.shiftBars.length > 0)
              const firstShort = firstDayShortMonth(date, locale)
              const edges = monthBoundaryEdges(date, locale, weekStart)
              const recovery = recoveryDates.has(iso)
              const markers = missionMarkers?.get(iso) ?? []
              const markerLabels = markers.map(marker => t(marker.kind === 'unlock' ? 'month.missionUnlock' : 'month.missionFollowUp', { title: marker.title }, locale))
              const eventAriaLabels = dayEvents.map(ev => (ev.startTimeLabel ? `${ev.startTimeLabel} ${ev.title}` : ev.title))
              const dayMarkLabels = dayMarks.map(m => m.title)
              const preview = dayEvents.length || markers.length ? onPreviewDay : undefined

              return (
                <button
                  type="button"
                  key={iso}
                  data-date={iso}
                  data-past={isPast ? 'true' : undefined}
                  data-workday={primaryShift ? 'true' : undefined}
                  data-day-mark={primaryDayMark ? 'true' : undefined}
                  data-has-shift-bars={hasShiftBars ? 'true' : undefined}
                  data-has-events={dayEvents.length > 0 ? 'true' : undefined}
                  data-month-top={edges.top ? 'true' : undefined}
                  data-month-left={edges.left ? 'true' : undefined}
                  data-paint-target={targeted && tool?.kind === 'template' ? 'true' : undefined}
                  data-erase-target={targeted && tool?.kind === 'eraser' ? 'true' : undefined}
                  data-pulsing={pulsingDate === iso ? 'true' : undefined}
                  className={`month-day ${isSelected ? 'selected' : ''} ${isToday ? 'is-today' : ''}`}
                  style={
                    cellColor
                      ? ({ '--ds-shift-color': cellColor } as CSSProperties)
                      : undefined
                  }
                  data-recovery={recovery || undefined}
                  aria-label={[
                    dayShifts.length
                      ? t('month.shiftDayAria', {
                          date: fullDateLabel(date, locale),
                          shifts: dayShifts.map(s => s.hoursLabel ?? s.title).join(', '),
                        }, locale)
                      : primaryDayMark
                        ? t('month.dayMarkAria', {
                            date: fullDateLabel(date, locale),
                            label: dayMarkLabels.join(', '),
                          }, locale)
                        : fullDateLabel(date, locale),
                    dayShifts.length && dayMarkLabels.length ? dayMarkLabels.join(', ') : null,
                    ...eventAriaLabels,
                    recovery ? t('month.nightRecovery') : null,
                    ...markerLabels,
                  ].filter(Boolean).join(' · ')}
                  aria-current={isToday ? 'date' : undefined}
                  aria-haspopup={preview && !shiftsOpen ? 'dialog' : undefined}
                  onClick={e => {
                    if (shiftsOpen && tool) {
                      if (e.detail === 0) {
                        onCommitSingleDate(iso)
                      }
                      return
                    }
                    if (preview) {
                      if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current)
                      setPulsingDate(null)
                      preview(date)
                      return
                    }
                    if (prefersReducedMotion()) {
                      chooseDate(date)
                      return
                    }
                    if (pulseTimerRef.current !== null) {
                      window.clearTimeout(pulseTimerRef.current)
                    }
                    setPulsingDate(iso)
                    pulseTimerRef.current = window.setTimeout(() => {
                      pulseTimerRef.current = null
                      setPulsingDate(null)
                      chooseDate(date)
                    }, 160)
                  }}
                >
                  {visuals && visuals.shiftBars.length > 0 && (
                    <span className="month-shift-bars" aria-hidden="true">
                      <span className="month-shift-rail" />
                      {visuals.shiftBars.map(bar => {
                        const topPct = Math.max(0, Math.min(92, bar.startRatio * 100))
                        const heightPct = Math.max(
                          8,
                          Math.min(100 - topPct, (bar.endRatio - bar.startRatio) * 100),
                        )
                        return (
                          <span
                            key={bar.key}
                            className={`month-shift-bar ${bar.preview ? 'month-shift-bar-preview' : ''}`}
                            data-record-id={bar.id}
                            style={
                              {
                                top: `${topPct}%`,
                                height: `${heightPct}%`,
                                '--ds-shift-bar-color': bar.color,
                              } as CSSProperties
                            }
                          />
                        )
                      })}
                    </span>
                  )}

                  <span className="month-day-head">
                    <span className="month-number" data-today={isToday ? 'true' : undefined}>
                      {date.day}
                    </span>
                    {firstShort && <span className="month-first-short">{firstShort}</span>}
                  </span>

                  {recovery && <span className="month-recovery-marker" title={t('month.nightRecovery')} aria-hidden="true">☾</span>}
                  {markers.length > 0 && (
                    <span className="month-mission-marker" title={markerLabels.join('\n')} aria-hidden="true">
                      <DsIcon name="clock" size={12} />
                      {markers.length > 1 && <span className="ds-num">{markers.length}</span>}
                    </span>
                  )}

                  {(dayShifts.length > 0 || dayMarks.length > 0) && (
                    <span className="month-shift-stack" aria-hidden="true">
                      {dayShifts.map(shift => (
                        <span
                          key={shift.key}
                          className={`month-shift-label ${shift.preview ? 'month-shift-label-preview' : ''}`}
                          data-record-id={shift.id}
                          data-kind="shift"
                          data-preview={shift.preview ? 'true' : undefined}
                        >
                          {shift.hoursLabel ?? shift.title}
                        </span>
                      ))}
                      {dayMarks.map(mark => (
                        <span
                          key={mark.key}
                          className={`month-day-mark-label ${mark.preview ? 'month-shift-label-preview' : ''}`}
                          data-record-id={mark.id}
                          data-kind="dayMark"
                          data-preview={mark.preview ? 'true' : undefined}
                          style={{ '--ds-day-mark-color': mark.color } as CSSProperties}
                        >
                          {mark.title}
                        </span>
                      ))}
                    </span>
                  )}

                  {visibleEvents.length > 0 && (
                    <span className="month-event-stack" aria-hidden="true">
                      {visibleEvents.map((ev, evIdx) => {
                        const inlineOverflow =
                          shiftRowCount >= 2 && overflowCount > 0 && evIdx === visibleEvents.length - 1
                        return (
                          <span
                            key={ev.key}
                            className="month-event-chip"
                            data-kind={ev.kind}
                            data-record-id={ev.id}
                            title={ev.startTimeLabel ? `${ev.startTimeLabel} ${ev.title}` : ev.title}
                            style={{ '--ds-event-color': ev.color } as CSSProperties}
                          >
                            {ev.kind === 'event' && ev.startTimeLabel && (
                              <span className="month-event-chip-time ds-num">{ev.startTimeLabel}</span>
                            )}
                            <span className="month-event-chip-title">{ev.title}</span>
                            {inlineOverflow && (
                              <span className="month-event-chip-plus ds-num">+{overflowCount}</span>
                            )}
                          </span>
                        )
                      })}
                      {overflowCount > 0 && shiftRowCount < 2 && (
                        <span className="month-event-more ds-num">+{overflowCount}</span>
                      )}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
