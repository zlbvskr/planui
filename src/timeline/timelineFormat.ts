import { Temporal } from '@js-temporal/polyfill'
import { localDate } from '../time/intervals'
import type { Interval } from '../time/intervals'
import { clipToDay, PIXELS_PER_MINUTE, timeToY } from '../time/timeline'
import { formatShiftHoursCompact } from '../month/monthScroll'
import {
  formatClockTime,
  getTimeFormatPreference,
  type TimeFormatPreference,
} from '../settings/preferences'

export const NOW_TICK_COLLISION_MINUTES = 15
export const NOW_TICK_COLLISION_PX = NOW_TICK_COLLISION_MINUTES * PIXELS_PER_MINUTE
export const COMPACT_TIMELINE_MAX_MINUTES = 45

export type CurrentTimeMarker = {
  date: string
  y: number
  label: string
}

export function formatCompactRange(
  startInstant: string,
  endInstant: string,
  zone: string,
  timeFormat: TimeFormatPreference = getTimeFormatPreference(),
): string {
  const start = Temporal.Instant.from(startInstant).toZonedDateTimeISO(zone)
  const end = Temporal.Instant.from(endInstant).toZonedDateTimeISO(zone)
  const from = formatClockTime(start.hour, start.minute, timeFormat)
  const to = formatClockTime(end.hour, end.minute, timeFormat)
  return `${from}–${to}`
}

export function isCompactTimelineBlock(durationMin: number): boolean {
  return durationMin <= COMPACT_TIMELINE_MAX_MINUTES
}

export function currentTimeMarker(
  nowInstant: string,
  zone: string,
  timeFormat: TimeFormatPreference = getTimeFormatPreference(),
): CurrentTimeMarker {
  const zoned = Temporal.Instant.from(nowInstant).toZonedDateTimeISO(zone)
  const date = localDate(nowInstant, zone)
  return {
    date,
    y: timeToY(date, nowInstant, zone),
    label: formatClockTime(zoned.hour, zoned.minute, timeFormat),
  }
}

export function shouldHideTickNearNow(tickY: number, nowY: number | null, isMidnight: boolean): boolean {
  if (nowY === null || isMidnight) return false
  return Math.abs(tickY - nowY) < NOW_TICK_COLLISION_PX
}

export function partitionTimelineItems<T extends { kind: 'task' | 'shift' | 'event' }>(
  items: readonly T[],
): { shifts: T[]; foreground: T[] } {
  const shifts: T[] = []
  const foreground: T[] = []
  for (const item of items) {
    if (item.kind === 'shift') shifts.push(item)
    else foreground.push(item)
  }
  return { shifts, foreground }
}

export type WeekShiftSegment = {
  label: string
  color: string
  kind?: 'shift' | 'dayMark'
}

export type WeekShiftLabel = {
  label: string
  color: string
  dayMarkColor?: string
  segments: WeekShiftSegment[]
}

/**
 * Computes compact shift hours per day in a 7-day week strip, splitting overnight
 * shifts across midnight (e.g. 22-00 on start day and 00-06 on the next day)
 * so the week strip matches Month view identically.
 */
export function buildWeekShiftLabels(
  shifts: readonly (Interval & { color: string; kind?: 'shift' | 'dayMark'; startDate?: string; label?: string })[],
  weekDays: readonly Temporal.PlainDate[],
  zone: string,
  timeFormat: TimeFormatPreference = getTimeFormatPreference(),
): Map<string, WeekShiftLabel> {
  const map = new Map<string, WeekShiftLabel>()
  for (const day of weekDays) {
    const iso = day.toString()
    const parts: { start: string; label: string; color: string; kind?: 'dayMark' }[] = []
    let dayMarkColor: string | undefined
    for (const shift of shifts) {
      if (shift.kind === 'dayMark') {
        const markDate = shift.startDate ?? localDate(shift.startInstant, zone)
        if (markDate !== iso) continue
        dayMarkColor = shift.color
        parts.push({
          start: '',
          label: shift.label ?? '',
          color: shift.color,
          kind: 'dayMark',
        })
        continue
      }
      const clipped = clipToDay(shift, iso, zone)
      if (!clipped) continue
      parts.push({
        start: clipped.startInstant,
        label: formatShiftHoursCompact(clipped.startInstant, clipped.endInstant, zone, timeFormat),
        color: shift.color,
      })
    }
    if (parts.length > 0) {
      parts.sort((a, b) => a.start.localeCompare(b.start))
      const first = parts[0]!
      map.set(iso, {
        label: parts.map(p => p.label).join(', '),
        color: first.color,
        ...(dayMarkColor ? { dayMarkColor } : {}),
        segments: parts.map(p => ({
          label: p.label,
          color: p.color,
          ...(p.kind === 'dayMark' ? { kind: 'dayMark' as const } : {}),
        })),
      })
    }
  }
  return map
}
