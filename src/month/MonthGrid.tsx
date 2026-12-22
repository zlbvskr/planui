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
          >
            {week.days.map(date => {
              const iso = date.toString()
              const isToday = iso === today
              const isPast = iso < today
              const isSelected = date.equals(selected)
              const targeted = previewSet.has(iso)
              const entries = entriesByDate.get(iso) ?? []
              const { shifts: dayShifts, events: dayEvents } = splitMonthDayEntries(entries)
              const { visible: visibleEvents, overflowCount } = selectMonthCellEvents(dayEvents, dayShifts.length)
              const primaryShift = dayShifts[0]
              const isWorkDay = Boolean(primaryShift)
              const visuals = visualsByDate.get(iso)
              const firstShort = firstDayShortMonth(date, locale)
              const edges = monthBoundaryEdges(date, locale, weekStart)
              const recovery = recoveryDates.has(iso)
              const markers = missionMarkers?.get(iso) ?? []
              const markerLabels = markers.map(marker => t(marker.kind === 'unlock' ? 'month.missionUnlock' : 'month.missionFollowUp', { title: marker.title }, locale))
              const eventAriaLabels = dayEvents.map(ev => (ev.startTimeLabel ? `${ev.startTimeLabel} ${ev.title}` : ev.title))
              const preview = dayEvents.length || markers.length ? onPreviewDay : undefined

              return (
                <button
                  type="button"
                  key={iso}
                  data-date={iso}
                  data-past={isPast ? 'true' : undefined}
                  data-workday={isWorkDay ? 'true' : undefined}
                  data-has-events={dayEvents.length > 0 ? 'true' : undefined}
                  data-month-top={edges.top ? 'true' : undefined}
                  data-month-left={edges.left ? 'true' : undefined}
                  data-paint-target={targeted && tool?.kind === 'template' ? 'true' : undefined}
                  data-erase-target={targeted && tool?.kind === 'eraser' ? 'true' : undefined}
                  data-pulsing={pulsingDate === iso ? 'true' : undefined}
                  className={`month-day ${isSelected ? 'selected' : ''} ${isToday ? 'is-today' : ''}`}
                  style={
                    primaryShift
                      ? ({ '--ds-shift-color': primaryShift.color } as CSSProperties)
                      : undefined
                  }
                  data-recovery={recovery || undefined}
                  aria-label={[
                    dayShifts.length
                      ? t('month.shiftDayAria', {
                          date: fullDateLabel(date, locale),
                          shifts: dayShifts.map(s => s.hoursLabel ?? s.title).join(', '),
                        }, locale)
                      : fullDateLabel(date, locale),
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

                  {dayShifts.length > 0 && (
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
                    </span>
                  )}

                  {onPreviewDay && dayEvents.length > 0 && (
                    <span className="month-event-markers" aria-hidden="true">
                      {dayEvents.slice(0, 3).map(ev => (
                        <span key={ev.key} className="data-dot" style={{ background: ev.color }} />
                      ))}
                      {dayEvents.length > 3 && <span>+{dayEvents.length - 3}</span>}
                    </span>
                  )}
                  {!onPreviewDay && visibleEvents.length > 0 && (
                    <span className="month-event-stack" aria-hidden="true">
                      {visibleEvents.map((ev, evIdx) => {
                        const inlineOverflow =
                          dayShifts.length >= 2 && overflowCount > 0 && evIdx === visibleEvents.length - 1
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
                      {overflowCount > 0 && dayShifts.length < 2 && (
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
