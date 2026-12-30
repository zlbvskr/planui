import { Temporal } from '@js-temporal/polyfill'
import { formatClockTime, weekStartToIsoDay, type TimeFormatPreference, type WeekStartPreference } from '../settings/preferences'
import type { Locale } from '../i18n/types'

export interface CalendarCell {
  iso: string
  date: Temporal.PlainDate
  inMonth: boolean
}

export interface MonthYear {
  year: number
  month: number // 1..12
}

/**
 * Shifts (year, month) by `deltaMonths` cleanly across year boundaries.
 */
export function shiftMonth(year: number, month: number, deltaMonths: number): MonthYear {
  const base = Temporal.PlainYearMonth.from({ year, month }).add({ months: deltaMonths })
  return { year: base.year, month: base.month }
}

/**
 * Builds a complete week-aligned calendar grid (5 or 6 rows × 7 columns)
 * starting on the user's configured first day of week (`monday` | `sunday` | `saturday`).
 */
export function buildCalendarMonthGrid(
  year: number,
  month: number,
  weekStart: WeekStartPreference,
): CalendarCell[] {
  const firstOfMonth = Temporal.PlainDate.from({ year, month, day: 1 })
  const firstIsoDay = weekStartToIsoDay(weekStart)
  const leadingOffset = (firstOfMonth.dayOfWeek - firstIsoDay + 7) % 7
  const gridStart = firstOfMonth.subtract({ days: leadingOffset })
  const totalDays = leadingOffset + firstOfMonth.daysInMonth
  const cellCount = totalDays <= 35 ? 35 : 42

  const cells: CalendarCell[] = []
  for (let i = 0; i < cellCount; i++) {
    const date = gridStart.add({ days: i })
    cells.push({
      iso: date.toString(),
      date,
      inMonth: date.year === year && date.month === month,
    })
  }
  return cells
}

/**
 * Returns 7 short localized weekday headers ordered according to `weekStart`.
 */
export function getWeekdayHeaders(locale: Locale, weekStart: WeekStartPreference): string[] {
  const intlLocale = locale === 'uk' ? 'uk-UA' : 'en-US'
  // 2024-01-01 is a Monday (ISO dayOfWeek = 1)
  const monday = Temporal.PlainDate.from('2024-01-01')
  const firstIsoDay = weekStartToIsoDay(weekStart)
  const startOffset = (firstIsoDay - 1 + 7) % 7
  const fmt = new Intl.DateTimeFormat(intlLocale, { weekday: 'short', timeZone: 'UTC' })
  return Array.from({ length: 7 }, (_, i) => {
    const d = monday.add({ days: (startOffset + i) % 7 })
    const raw = fmt.format(new Date(Date.UTC(d.year, d.month - 1, d.day)))
    return raw.replace(/\.$/, '')
  })
}

export function formatMonthYearTitle(year: number, month: number, locale: Locale): string {
  const intlLocale = locale === 'uk' ? 'uk-UA' : 'en-US'
  const raw = new Intl.DateTimeFormat(intlLocale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 1)))
  return raw.charAt(0).toUpperCase() + raw.slice(1)
}

export interface ParsedTime {
  hour: number // 0..23
  minute: number // 0..59
}

export function parseTimeHHMM(value: string, fallback: ParsedTime = { hour: 9, minute: 0 }): ParsedTime {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!match) return fallback
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return fallback
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return fallback
  return { hour, minute }
}

export function formatTimeHHMM(hour: number, minute: number): string {
  const h = ((Math.trunc(hour) % 24) + 24) % 24
  const m = ((Math.trunc(minute) % 60) + 60) % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export function to12Hour(hour24: number): { hour12: number; period: 'AM' | 'PM' } {
  const h = ((Math.trunc(hour24) % 24) + 24) % 24
  const period: 'AM' | 'PM' = h < 12 ? 'AM' : 'PM'
  const hour12 = h % 12 === 0 ? 12 : h % 12
  return { hour12, period }
}

export function to24Hour(hour12: number, period: 'AM' | 'PM'): number {
  const normalized = ((Math.trunc(hour12) - 1) % 12 + 12) % 12 + 1
  if (period === 'AM') return normalized === 12 ? 0 : normalized
  return normalized === 12 ? 12 : normalized + 12
}

export function stepHour(hour: number, delta: number): number {
  return ((Math.trunc(hour) + Math.trunc(delta)) % 24 + 24) % 24
}

export function stepMinute(minute: number, delta: number): number {
  return ((Math.trunc(minute) + Math.trunc(delta)) % 60 + 60) % 60
}

export function formatTimeForDisplay(hhmm: string, timeFormat: TimeFormatPreference): string {
  const { hour, minute } = parseTimeHHMM(hhmm)
  return formatClockTime(hour, minute, timeFormat)
}
