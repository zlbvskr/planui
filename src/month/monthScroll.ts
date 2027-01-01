import { Temporal } from '@js-temporal/polyfill'
import type { MonthData } from '../data/month'
import { clipToDay } from '../time/timeline'
import { localDate } from '../time/intervals'
import {
  formatDateIntl,
  getFirstDayOfWeek,
  getLocale,
  getMonthName,
  weekStartForDate,
  type Locale,
} from '../i18n'
import {
  formatClockTime,
  formatShiftEndpointCompact,
  getTimeFormatPreference,
  getWeekStartPreference,
  type TimeFormatPreference,
  type WeekStartPreference,
} from '../settings/preferences'

export function monthKey(date: Temporal.PlainDate): string {
  return `${date.year}-${String(date.month).padStart(2, '0')}`
}

export function fullMonthName(date: Temporal.PlainDate, locale: Locale = getLocale()): string {
  return getMonthName(date.month, 'long', locale)
}

export type MonthDayEntry = {
  id: string
  key: string
  kind: 'allDay' | 'shift' | 'dayMark' | 'event'
  title: string
  hoursLabel?: string
  startTimeLabel?: string
  color: string
  sortKey: string
  preview?: boolean
}

export function formatShiftHoursCompact(
  startInstant: string,
  endInstant: string,
  zone: string,
  timeFormat: TimeFormatPreference = getTimeFormatPreference(),
): string {
  const start = Temporal.Instant.from(startInstant).toZonedDateTimeISO(zone)
  const end = Temporal.Instant.from(endInstant).toZonedDateTimeISO(zone)
  const wholeHours = start.minute === 0 && end.minute === 0
  return `${formatShiftEndpointCompact(start.hour, start.minute, wholeHours, timeFormat)}-${formatShiftEndpointCompact(end.hour, end.minute, wholeHours, timeFormat)}`
}

export function splitMonthDayEntries(entries: readonly MonthDayEntry[]): {
  shifts: MonthDayEntry[]
  dayMarks: MonthDayEntry[]
  events: MonthDayEntry[]
} {
  const shifts: MonthDayEntry[] = []
  const dayMarks: MonthDayEntry[] = []
  const events: MonthDayEntry[] = []
  for (const entry of entries) {
    if (entry.kind === 'shift') shifts.push(entry)
    else if (entry.kind === 'dayMark') dayMarks.push(entry)
    else events.push(entry)
  }
  return { shifts, dayMarks, events }
}

/**
 * Selects how many event title chips fit cleanly inside an 84px month cell
 * alongside any shift hour labels without clipping.
 */
export function selectMonthCellEvents(
  events: readonly MonthDayEntry[],
  shiftCount: number,
): { visible: MonthDayEntry[]; overflowCount: number } {
  if (events.length === 0) return { visible: [], overflowCount: 0 }
  const maxSlots = shiftCount >= 2 ? 1 : shiftCount === 1 ? 2 : 3
  if (events.length <= maxSlots) {
    return { visible: [...events], overflowCount: 0 }
  }
  const visibleCount = Math.max(1, maxSlots - 1)
  return {
    visible: events.slice(0, visibleCount),
    overflowCount: events.length - visibleCount,
  }
}

export function buildMonthDayEntries(
  data: MonthData,
  firstDate: string,
  lastDate: string,
  zone: string,
  timeFormat: TimeFormatPreference = getTimeFormatPreference(),
): Map<string, MonthDayEntry[]> {
  const byDate = new Map<string, MonthDayEntry[]>()
  const push = (date: string, entry: MonthDayEntry) => {
    let list = byDate.get(date)
    if (!list) {
      list = []
      byDate.set(date, list)
    }
    list.push(entry)
  }

  for (const event of data.allDay) {
    if (event.date < firstDate || event.date > lastDate) continue
    push(event.date, {
      id: event.id,
      key: `allDay:${event.id}`,
      kind: 'allDay',
      title: event.title,
      color: event.color,
      sortKey: `1:${event.id}`,
    })
  }

  for (const item of data.timed) {
    if (item.kind === 'dayMark') {
      if (item.startDate && item.startDate >= firstDate && item.startDate <= lastDate) {
        push(item.startDate, {
          id: item.id,
          key: `${item.id}:mark`,
          kind: 'dayMark',
          title: item.title,
          color: item.color,
          sortKey: `0:${item.startDate}:${item.id}`,
          preview: item.preview,
        })
      }
      continue
    }
    const startLocal = localDate(item.startInstant, zone)
    const endMinus1ns = Temporal.Instant.from(item.endInstant).subtract({ nanoseconds: 1 }).toString()
    const endLocal = localDate(endMinus1ns, zone)
    const clampedStart = startLocal < firstDate ? firstDate : startLocal
    const clampedEnd = endLocal > lastDate ? lastDate : endLocal
    if (clampedStart > clampedEnd) continue

    let cursor = Temporal.PlainDate.from(clampedStart)
    const limit = Temporal.PlainDate.from(clampedEnd)
    let partIndex = 0
    while (Temporal.PlainDate.compare(cursor, limit) <= 0) {
      const iso = cursor.toString()
      const clipped = clipToDay(item, iso, zone)
      if (clipped) {
        const startKey = Temporal.Instant.from(clipped.startInstant).toString({ fractionalSecondDigits: 9 })
        const group = item.kind === 'shift' ? '0' : '2'
        const startZ = item.kind === 'event'
          ? Temporal.Instant.from(clipped.startInstant).toZonedDateTimeISO(zone)
          : null
        push(iso, {
          id: item.eventId ?? item.id,
          key: `${item.id}:${partIndex++}`,
          kind: item.kind,
          title: item.title,
          ...(item.kind === 'shift'
            ? { hoursLabel: formatShiftHoursCompact(clipped.startInstant, clipped.endInstant, zone, timeFormat) }
            : {}),
          ...(startZ
            ? { startTimeLabel: formatClockTime(startZ.hour, startZ.minute, timeFormat) }
            : {}),
          color: item.color,
          sortKey: `${group}:${startKey}:${item.id}`,
          preview: item.preview,
        })
      }
      cursor = cursor.add({ days: 1 })
    }
  }

  for (const list of byDate.values()) {
    list.sort((a, b) => a.sortKey.localeCompare(b.sortKey))
  }

  return byDate
}

export type MonthCellEventBar = {
  id: string
  key: string
  startRatio: number
  endRatio: number
  color: string
  lane: number
}

export type MonthCellShiftBar = {
  id: string
  key: string
  startRatio: number
  endRatio: number
  color: string
  preview?: boolean
}

export type MonthCellVisuals = {
  shiftBars: MonthCellShiftBar[]
  timedBars: MonthCellEventBar[]
  allDayColors: string[]
}

export function formatUpcomingEventWhen(
  event: {
    date: string
    timeZone: string
    timing: { kind: 'allDay' } | { kind: 'timed'; startInstant: string; endInstant: string }
  },
  locale: Locale = getLocale(),
  timeFormat: TimeFormatPreference = getTimeFormatPreference(),
): string {
  const dayMonth = formatDateIntl(event.date, { day: 'numeric', month: 'long' }, locale)
  if (event.timing.kind === 'allDay') return dayMonth
  const start = Temporal.Instant.from(event.timing.startInstant).toZonedDateTimeISO(event.timeZone)
  const time = formatClockTime(start.hour, start.minute, timeFormat)
  return `${dayMonth} · ${time}`
}

/**
 * Builds visual-only left-edge vertical bars for shifts proportional to hours
 * of the civil day (00:00-24:00), including overnight continuations across midnight.
 */
export function buildMonthCellShiftVisuals(
  data: MonthData,
  date: string,
  zone: string,
): MonthCellShiftBar[] {
  return data.timed
    .filter(i => i.kind === 'shift')
    .flatMap(item => {
      const clipped = clipToDay(item, date, zone)
      if (!clipped) return []
      const startZ = Temporal.Instant.from(clipped.startInstant).toZonedDateTimeISO(zone)
      const endZ = Temporal.Instant.from(clipped.endInstant).toZonedDateTimeISO(zone)
      const startMin = startZ.hour * 60 + startZ.minute
      const endDateStr = endZ.toPlainDate().toString()
      const endMin = endDateStr !== date ? 1440 : endZ.hour * 60 + endZ.minute
      const startRatio = Math.max(0, Math.min(1, startMin / 1440))
      const endRatio = Math.max(startRatio + 0.04, Math.min(1, endMin / 1440))
      return [{ id: item.id, key: `${item.id}:${date}`, startRatio, endRatio, color: item.color, preview: item.preview }]
    })
    .sort((a, b) => a.startRatio - b.startRatio || a.key.localeCompare(b.key))
}

/**
 * Builds visual-only left-edge shift bars, right-edge vertical bars for timed
 * events, and top-right dots for all-day events on a given date.
 */
export function buildMonthCellEventVisuals(
  data: MonthData,
  date: string,
  zone: string,
): MonthCellVisuals {
  const shiftBars = buildMonthCellShiftVisuals(data, date, zone)
  const allDayColors = data.allDay.filter(e => e.date === date).map(e => e.color)
  const timedOnly: MonthData = {
    allDay: [],
    timed: data.timed.filter(i => i.kind === 'event'),
  }
  const pieces = timedOnly.timed
    .flatMap(item => {
      const clipped = clipToDay(item, date, zone)
      if (!clipped) return []
      const startZ = Temporal.Instant.from(clipped.startInstant).toZonedDateTimeISO(zone)
      const endZ = Temporal.Instant.from(clipped.endInstant).toZonedDateTimeISO(zone)
      const startMin = startZ.hour * 60 + startZ.minute
      const endDateStr = endZ.toPlainDate().toString()
      const endMin = endDateStr !== date ? 1440 : endZ.hour * 60 + endZ.minute
      const startRatio = Math.max(0, Math.min(1, startMin / 1440))
      const endRatio = Math.max(startRatio + 0.04, Math.min(1, endMin / 1440))
      return [{ id: item.id, key: `${item.id}:${date}`, startRatio, endRatio, color: item.color }]
    })
    .sort((a, b) => a.startRatio - b.startRatio || a.key.localeCompare(b.key))

  const ends: number[] = []
  const timedBars: MonthCellEventBar[] = pieces.map(piece => {
    let lane = ends.findIndex(end => end <= piece.startRatio + 1e-6)
    if (lane < 0) lane = ends.length
    ends[lane] = piece.endRatio
    return { ...piece, lane }
  })

  return { shiftBars, timedBars, allDayColors }
}

export const MONTH_WEEK_HEIGHT = 84
export const MONTH_WEEK_RADIUS = 260
export const MONTH_TOTAL_WEEKS = MONTH_WEEK_RADIUS * 2 + 1
export const MONTH_VIRTUAL_OVERSCAN = 8
export const MONTH_TOTAL_HEIGHT = MONTH_TOTAL_WEEKS * MONTH_WEEK_HEIGHT

export function isWeekendColumn(
  columnIndex: number,
  locale: Locale = getLocale(),
  weekStart: WeekStartPreference = getWeekStartPreference(),
): boolean {
  const isoDow = ((getFirstDayOfWeek(locale, weekStart) - 1 + columnIndex) % 7) + 1
  return isoDow === 6 || isoDow === 7
}

export function mondayOfWeek(
  date: Temporal.PlainDate,
  locale: Locale = getLocale(),
  weekStart: WeekStartPreference = getWeekStartPreference(),
): Temporal.PlainDate {
  return weekStartForDate(date, locale, weekStart)
}

export function baseMondayForToday(
  today: Temporal.PlainDate,
  locale: Locale = getLocale(),
  weekStart: WeekStartPreference = getWeekStartPreference(),
): Temporal.PlainDate {
  return mondayOfWeek(today, locale, weekStart).subtract({ weeks: MONTH_WEEK_RADIUS })
}

export function weekStartForIndex(baseMonday: Temporal.PlainDate, index: number): Temporal.PlainDate {
  return baseMonday.add({ weeks: index })
}

export function weekDaysForIndex(baseMonday: Temporal.PlainDate, index: number): Temporal.PlainDate[] {
  const start = weekStartForIndex(baseMonday, index)
  return Array.from({ length: 7 }, (_, dayOffset) => start.add({ days: dayOffset }))
}

export function weekIndexForDate(
  baseMonday: Temporal.PlainDate,
  date: Temporal.PlainDate,
  locale: Locale = getLocale(),
  weekStart: WeekStartPreference = getWeekStartPreference(),
): number {
  const targetStart = mondayOfWeek(date, locale, weekStart)
  const diffDays = baseMonday.until(targetStart, { largestUnit: 'days' }).days
  const raw = Math.trunc(diffDays / 7)
  return Math.max(0, Math.min(MONTH_TOTAL_WEEKS - 1, raw))
}

// A week can straddle two months. When opening a date or jumping to today,
// keep its month in the header while that week is at the top of the grid.
export function headerMonthForScrollTop(
  baseMonday: Temporal.PlainDate,
  scrollTop: number,
  selected: Temporal.PlainDate,
): Temporal.PlainDate {
  const index = Math.max(0, Math.min(MONTH_TOTAL_WEEKS - 1, Math.round(scrollTop / MONTH_WEEK_HEIGHT)))
  const start = weekStartForIndex(baseMonday, index)
  const offset = start.until(selected, { largestUnit: 'days' }).days
  const anchor = offset >= 0 && offset < 7 ? selected : start.add({ days: 3 })
  return anchor.with({ day: 1 })
}

export function visibleWeekRange(
  scrollTop: number,
  viewportHeight: number,
  overscan = MONTH_VIRTUAL_OVERSCAN,
): { start: number; end: number } {
  const safeTop = Math.max(0, scrollTop)
  const safeHeight = Math.max(MONTH_WEEK_HEIGHT, viewportHeight)
  const firstVisible = Math.floor(safeTop / MONTH_WEEK_HEIGHT)
  const lastVisible = Math.ceil((safeTop + safeHeight) / MONTH_WEEK_HEIGHT)
  return {
    start: Math.max(0, firstVisible - overscan),
    end: Math.min(MONTH_TOTAL_WEEKS - 1, lastVisible + overscan),
  }
}

export function firstDayShortMonth(date: Temporal.PlainDate, locale: Locale = getLocale()): string | null {
  if (date.day !== 1) return null
  return getMonthName(date.month, 'short', locale)
}

export function monthBoundaryEdges(
  date: Temporal.PlainDate,
  locale: Locale = getLocale(),
  weekStart: WeekStartPreference = getWeekStartPreference(),
): { top: boolean; left: boolean } {
  return {
    top: date.day <= 7,
    left: date.day === 1 && date.dayOfWeek !== getFirstDayOfWeek(locale, weekStart),
  }
}
