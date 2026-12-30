import { useRef, type CSSProperties, type MutableRefObject } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import type { Event, ShiftAssignment } from '../domain/types'
import type { TimelineItem } from '../data/timeline'
import { daySlashLabel, headerDateLabel } from '../calendar'
import { DsCheckCircle } from '../ds/components'
import { gsap, useGSAP, GSAP_EASE, isReducedMotion } from '../ds/gsap'
import { DRAG_LONG_PRESS_MS } from '../ds/gestures'
import type { TaskDrag } from '../drag/useTaskDrag'
import { durationMinutes } from '../time/intervals'
import {
  hourTicks,
  layoutTimed,
  PIXELS_PER_MINUTE,
  yToTime,
  type DayLayout,
} from '../time/timeline'
import {
  formatCompactRange,
  isCompactTimelineBlock,
  shouldHideTickNearNow,
  type CurrentTimeMarker,
} from './timelineFormat'
import { formatNumericDate, t, useLocale } from '../i18n'
import { formatClockTime, useTimeFormat, type TimeFormatPreference } from '../settings/preferences'

const TASK_LONG_PRESS_MS = DRAG_LONG_PRESS_MS
const TASK_LONG_PRESS_SLOP = 8

const formatTime = (instant: string, zone: string, timeFormat: TimeFormatPreference) => {
  const time = Temporal.Instant.from(instant).toZonedDateTimeISO(zone)
  return `${formatNumericDate(time.toPlainDate())} · ${formatClockTime(time.hour, time.minute, timeFormat)}`
}

export type TimelineViewDay = DayLayout & {
  ticks: ReturnType<typeof hourTicks>
  shifts: ReturnType<typeof layoutTimed<TimelineItem>>
  items: ReturnType<typeof layoutTimed<TimelineItem>>
  allDay: Event[]
  dayMark?: ShiftAssignment
}

export type TaskHoldState = {
  pointerId: number
  startX: number
  startY: number
  timer: number
  triggered: boolean
}

export function TimelineDaySection({
  day,
  focusTaskId,
  zone,
  nowMarker,
  timedItems,
  completingIds,
  tapRef,
  taskHoldRef,
  suppressTaskClickRef,
  clearTaskHold,
  taskDrag,
  hasCompleteTask,
  onEmpty,
  onAgenda,
  onCheckTask,
  onOpenItem,
}: {
  day: TimelineViewDay
  focusTaskId?: string
  zone: string
  nowMarker: CurrentTimeMarker
  timedItems: TimelineItem[]
  completingIds: Record<string, boolean>
  tapRef: MutableRefObject<{ x: number; y: number } | null>
  taskHoldRef: MutableRefObject<TaskHoldState | null>
  suppressTaskClickRef: MutableRefObject<boolean>
  clearTaskHold: () => void
  taskDrag?: TaskDrag
  hasCompleteTask: boolean
  onEmpty?: (instant: string) => void
  onAgenda: (date: string) => void
  onCheckTask: (taskId: string) => void
  onOpenItem: (item: TimelineItem) => void
}) {
  const locale = useLocale()
  const timeFormat = useTimeFormat()
  const plainDate = Temporal.PlainDate.from(day.date)
  const daySlash = daySlashLabel(plainDate, locale)
  const dayHeader = headerDateLabel(plainDate, locale)
  const dayHours = day.timeHeight / (PIXELS_PER_MINUTE * 60)
  const dayHeightRem = `${dayHours * 4}rem`
  const pct = (y: number) => `${(y / day.timeHeight) * 100}%`
  const dayNowY =
    day.date === nowMarker.date && nowMarker.y >= 0 && nowMarker.y <= day.timeHeight
      ? nowMarker.y
      : null
  const hasNow = dayNowY !== null
  const nowRef = useRef<HTMLDivElement>(null)
  const prevHasNowRef = useRef(false)
  const prevNowLabelRef = useRef(nowMarker.label)

  useGSAP(
    () => {
      if (!hasNow || !nowRef.current) {
        prevHasNowRef.current = false
        return
      }
      if (prevHasNowRef.current) return
      prevHasNowRef.current = true
      if (isReducedMotion()) {
        gsap.set('.timeline-now-halo', { scale: 1, opacity: 0.22 })
        return
      }
      gsap.fromTo(
        '.timeline-now-line',
        { scaleX: 0, transformOrigin: 'left center' },
        { scaleX: 1, duration: 0.45, ease: GSAP_EASE.draw, overwrite: 'auto' },
      )
      gsap.fromTo(
        '.timeline-now-badge',
        { opacity: 0, scale: 0.92 },
        { opacity: 1, scale: 1, duration: 0.24, ease: GSAP_EASE.out, overwrite: 'auto' },
      )
      gsap.fromTo(
        '.timeline-now-halo',
        { scale: 1, opacity: 0.42 },
        { scale: 2.2, opacity: 0, duration: 0.65, ease: GSAP_EASE.out, overwrite: 'auto' },
      )
    },
    { dependencies: [hasNow], scope: nowRef },
  )

  useGSAP(
    () => {
      if (!hasNow || !nowRef.current || prevNowLabelRef.current === nowMarker.label) return
      prevNowLabelRef.current = nowMarker.label
      if (isReducedMotion()) return
      gsap.fromTo(
        '.timeline-now-halo',
        { scale: 1, opacity: 0.38 },
        { scale: 2.15, opacity: 0, duration: 0.58, ease: GSAP_EASE.out, overwrite: 'auto' },
      )
    },
    { dependencies: [hasNow, nowMarker.label], scope: nowRef },
  )

  return (
    <section
      className="timeline-day"
      data-date={day.date}
      data-day-mark={day.dayMark ? 'true' : undefined}
      data-time-height={day.timeHeight}
      style={
        day.dayMark
          ? ({ height: dayHeightRem, '--day-mark-color': day.dayMark.color } as CSSProperties)
          : { height: dayHeightRem }
      }
      aria-label={dayHeader}
    >
      <div
        className="day-time-grid"
        style={{ height: '100%' }}
        onPointerDown={e => {
          tapRef.current = { x: e.clientX, y: e.clientY }
        }}
        onPointerCancel={() => {
          tapRef.current = null
        }}
        onClick={e => {
          const point = tapRef.current
          tapRef.current = null
          if (
            !onEmpty ||
            !point ||
            (e.target as HTMLElement).closest('button') ||
            Math.hypot(point.x - e.clientX, point.y - e.clientY) > 8
          ) {
            return
          }
          const rect = e.currentTarget.getBoundingClientRect()
          if (rect.height <= 0) return
          const y = ((e.clientY - rect.top) / rect.height) * day.timeHeight
          if (y >= 0 && y < day.timeHeight) onEmpty(yToTime(day.date, y, zone))
        }}
      >
        {day.ticks.map((tick, index) => {
          const tickTop = pct(tick.y)
          return index === 0 ? (
            <div className="time-tick time-tick-midnight" key={tick.instant} style={{ top: tickTop }}>
              <div className="time-tick-label time-tick-date-label">
                <button
                  type="button"
                  className="timeline-day-trigger"
                  aria-label={t('timeline.entriesForDayAria', { day: dayHeader }, locale)}
                  onClick={() => onAgenda(day.date)}
                >
                  <strong>{daySlash}</strong>
                  {(day.allDay.length > 0 || Boolean(day.dayMark)) && (
                    <em className="timeline-day-dots" aria-hidden="true">
                      {day.dayMark && (
                        <b key={`mark:${day.dayMark.id}`} className="data-dot" style={{ background: day.dayMark.color }} />
                      )}
                      {day.allDay.slice(0, day.dayMark ? 2 : 3).map(ev => (
                        <b key={ev.id} className="data-dot" style={{ background: ev.color }} />
                      ))}
                    </em>
                  )}
                </button>
              </div>
              <i className="time-tick-line" />
              {day.dayMark && (
                <span className="timeline-day-mark-caption" aria-hidden="true">{day.dayMark.label}</span>
              )}
            </div>
          ) : (() => {
            const hideLabel = shouldHideTickNearNow(tick.y, dayNowY, false)
            return (
              <div className="time-tick" key={tick.instant} style={{ top: tickTop }}>
                <span
                  className={`time-tick-label ${hideLabel ? 'time-tick-label-hidden' : ''}`}
                  aria-hidden={hideLabel || undefined}
                >
                  {hideLabel ? '' : tick.label}
                </span>
                <i className="time-tick-line" />
              </div>
            )
          })()
        })}

        {day.shifts.length > 0 && (
          <div className="timeline-shift-backdrop" aria-hidden="true">
            {day.shifts.map(shift => (
              <div
                key={shift.id}
                className="shift-bg-band"
                data-shift-id={shift.id}
                style={
                  {
                    '--item-color': shift.color ?? '#8FB89A',
                    top: pct(shift.top),
                    height: pct(shift.height),
                  } as CSSProperties
                }
              >
                {shift.height >= 28 && <span className="shift-bg-caption">{shift.title}</span>}
              </div>
            ))}
          </div>
        )}

        <div className="timeline-lanes">
          {day.items.map(item => {
            const durationMin = durationMinutes(item)
            const compact = isCompactTimelineBlock(durationMin)
            const timeRange = formatCompactRange(item.startInstant, item.endInstant, zone, timeFormat)
            const isTask = item.kind === 'task' && Boolean(item.taskId)
            const folderColor = isTask ? item.color : null
            const blockColor = item.color ?? '#8FA8C8'
            const laneStyle = {
              left: `${(item.lane / item.lanes) * 100}%`,
              width: `${100 / item.lanes}%`,
            }
            const showContext = !compact && item.height >= 80 && Boolean(item.context)
            const titleLines = item.height >= (compact ? 40 : 60) ? 2 : 1
            // Keep very short entries legible inside their allocated hit area, even at 23:59.
            const paintHeight = Math.max(20, item.height)
            const paintTop = Math.min(item.top, item.hitTop + item.hitHeight - paintHeight)

            return (
              <div
                key={item.id}
                className="timed-slot"
                data-lanes={item.lanes}
                data-kind={item.kind}
                style={
                  {
                    '--item-color': blockColor,
                    ...(folderColor ? { '--folder-color': folderColor } : {}),
                    ...laneStyle,
                  } as CSSProperties
                }
              >
                <div
                  className={`timed-paint ${isTask ? 'timed-paint-task' : 'timed-paint-event'} ${item.height < 20 ? 'timed-paint-short' : ''}`}
                  data-has-folder={folderColor ? 'true' : undefined}
                  data-record-id={item.id}
                  data-highlighted={isTask && item.taskId === focusTaskId || undefined}
                  aria-hidden="true"
                  style={{ top: pct(paintTop), height: pct(paintHeight) }}
                />

                {isTask && hasCompleteTask && (
                  <button
                    type="button"
                    className="timed-task-check"
                    aria-label={t('timeline.completeTaskAria', { title: item.title }, locale)}
                    aria-pressed={Boolean(completingIds[item.taskId!])}
                    style={{ top: pct(item.hitTop), height: pct(item.hitHeight) }}
                    onClick={e => {
                      e.stopPropagation()
                      onCheckTask(item.taskId!)
                    }}
                  >
                    <span className="timed-check-position"
                      style={{ top: `${((paintTop - item.hitTop + paintHeight / 2) / item.hitHeight) * 100}%` }}>
                      <DsCheckCircle checked={Boolean(completingIds[item.taskId!])} />
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  className={`timed-hit ${isTask ? 'timed-hit-task' : 'timed-hit-event'}`}
                  data-id={item.id}
                  data-compact={compact ? 'true' : undefined}
                  title={`${item.title} · ${timeRange}`}
                  style={{ top: pct(item.hitTop), height: pct(item.hitHeight) }}
                  aria-label={`${item.title}, ${formatTime(item.startInstant, zone, timeFormat)}`}
                  onPointerDown={
                    isTask && taskDrag
                      ? e => {
                          if (e.button !== 0 && e.pointerType === 'mouse') return
                          suppressTaskClickRef.current = false
                          clearTaskHold()
                          const nativeEvent = e.nativeEvent
                          const original = timedItems.find(t => t.id === item.id)
                          if (!original) return
                          const timer = window.setTimeout(() => {
                            if (!taskHoldRef.current) return
                            taskHoldRef.current.triggered = true
                            suppressTaskClickRef.current = true
                            tapRef.current = null
                            taskDrag.start(nativeEvent, {
                              taskId: item.taskId!,
                              title: original.title,
                              minutes: durationMinutes(original),
                              placementId: item.id,
                              originalStart: original.startInstant,
                              originalEnd: original.endInstant,
                            })
                          }, TASK_LONG_PRESS_MS)
                          taskHoldRef.current = {
                            pointerId: e.pointerId,
                            startX: e.clientX,
                            startY: e.clientY,
                            timer,
                            triggered: false,
                          }
                        }
                      : undefined
                  }
                  onPointerMove={
                    isTask && taskDrag
                      ? e => {
                          const state = taskHoldRef.current
                          if (!state || state.pointerId !== e.pointerId) return
                          if (Math.hypot(e.clientX - state.startX, e.clientY - state.startY) > TASK_LONG_PRESS_SLOP) {
                            clearTaskHold()
                          }
                        }
                      : undefined
                  }
                  onPointerUp={clearTaskHold}
                  onPointerCancel={clearTaskHold}
                  onClick={() => {
                    if (suppressTaskClickRef.current) {
                      suppressTaskClickRef.current = false
                      return
                    }
                    const original = timedItems.find(t => t.id === item.id)
                    if (original) onOpenItem(original)
                  }}
                >
                  <span
                    className={`timed-label ${compact ? 'timed-label-inline' : ''} ${item.height < 22 ? 'timed-label-tiny' : ''}`}
                    data-lines={titleLines}
                    style={
                      {
                        top: `${((paintTop - item.hitTop) / item.hitHeight) * 100}%`,
                        height: `${(paintHeight / item.hitHeight) * 100}%`,
                        '--title-lines': String(titleLines),
                      } as CSSProperties
                    }
                  >
                    <strong>{item.title}</strong>
                    <span className="timed-time">{compact ? `· ${timeRange}` : timeRange}</span>
                    {showContext && <small>{item.context}</small>}
                  </span>
                </button>
              </div>
            )
          })}
        </div>

        <div className="timeline-gutter-mask" aria-hidden="true" />
        {dayNowY !== null && (
          <div ref={nowRef} className="timeline-now" data-testid="timeline-now" data-time-format={timeFormat} style={{ top: pct(dayNowY) }} aria-hidden="true">
            <div className="timeline-now-gutter">
              <span className="timeline-now-badge">{nowMarker.label}</span>
            </div>
            <span className="timeline-now-dot-wrap">
              <span className="timeline-now-halo" />
              <span className="timeline-now-dot" />
            </span>
            <div className="timeline-now-line" />
          </div>
        )}
      </div>
    </section>
  )
}
