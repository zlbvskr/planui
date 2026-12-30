import { Temporal } from '@js-temporal/polyfill'
import { scoreColor } from '../domain/balance'
import { formatDateIntl, formatNumber, formatPlural, formatShortDate, getLocale, getMonthName, t, type Locale } from '../i18n'
import type { Goal, Measure } from '../domain/types'

export function goalRateLabel(goal: Pick<Goal, 'startDate' | 'deadline' | 'completedAt' | 'horizon'>,
  measure: Measure | null, today: string, locale = getLocale()): string | null {
  if (goal.completedAt || !goal.deadline ||
    measure?.kind !== 'numeric' || measure.target == null || measure.current >= measure.target) return null
  const remaining = measure.target - measure.current
  const start = goal.startDate > today ? goal.startDate : today
  const days = Temporal.PlainDate.from(start).until(goal.deadline).days
  if (days <= 0 || !Number.isFinite(remaining)) return null
  const amount = formatNumber(remaining, { maximumSignificantDigits: 10 }, locale)
  const date = formatDateIntl(goal.deadline, {
    day: 'numeric', month: 'long', year: days >= 365 ? 'numeric' : undefined,
  }, locale)
  const perDay = remaining / days
  const pace = Number.isInteger(remaining) && days >= remaining * 2
    ? t('goals.perPeriod', { days: formatPlural(Math.round(days / remaining), 'days', locale) }, locale)
    : t('goals.perDay', { amount: formatNumber(perDay, { maximumSignificantDigits: 3 }, locale) }, locale)
  return t('goals.remainingBy', { amount, date }, locale) + ' · ' + pace
}

export const GOAL_DAY_PX = 4
export const GOAL_MIN_DAY_PX = 1
export const GOAL_MAX_DAY_PX = 14
export const MIN_GOAL_BAR_PX = 20
export const GOAL_WINDOW_PAST_MONTHS = 9
export const GOAL_WINDOW_FUTURE_MONTHS = 9

export function clampGoalDayPx(value: number): number {
  if (!Number.isFinite(value)) return GOAL_DAY_PX
  const clamped = Math.max(GOAL_MIN_DAY_PX, Math.min(GOAL_MAX_DAY_PX, value))
  return Math.round(clamped * 100) / 100
}


export type GoalTick = {
  monthKey: string
  date: string
  label: string
  left: number
  width: number
}

export type GoalTimelineWindow = {
  windowStart: string
  windowEndExclusive: string
  totalWidth: number
  ticks: GoalTick[]
}

export function goalTimelineWindow(
  centerDate: Temporal.PlainDate,
  dayPx = GOAL_DAY_PX,
  locale: Locale = getLocale(),
): GoalTimelineWindow {
  const safeDayPx = clampGoalDayPx(dayPx)
  const anchorMonth = centerDate.with({ day: 1 })
  const firstMonth = anchorMonth.subtract({ months: GOAL_WINDOW_PAST_MONTHS })
  const endMonthExclusive = anchorMonth.add({ months: GOAL_WINDOW_FUTURE_MONTHS + 1 })
  const windowStart = firstMonth.toString()
  const windowEndExclusive = endMonthExclusive.toString()
  const ticks: GoalTick[] = []
  let cursor = firstMonth
  while (Temporal.PlainDate.compare(cursor, endMonthExclusive) < 0) {
    const next = cursor.add({ months: 1 })
    const left = firstMonth.until(cursor).days * safeDayPx
    const width = cursor.until(next).days * safeDayPx
    const shortMonth = getMonthName(cursor.month, 'short', locale)
    const showYear = cursor.month === 1 || ticks.length === 0
    const compactLabel =
      safeDayPx <= 1.35
        ? cursor.month === 1
          ? `'${String(cursor.year).slice(2)}`
          : shortMonth.slice(0, 2)
        : safeDayPx <= 2.1
          ? showYear
            ? `${shortMonth} '${String(cursor.year).slice(2)}`
            : shortMonth
          : showYear
            ? `${shortMonth} ${cursor.year}`
            : shortMonth
    ticks.push({
      monthKey: `${cursor.year}-${String(cursor.month).padStart(2, '0')}`,
      date: cursor.toString(),
      label: compactLabel,
      left,
      width,
    })
    cursor = next
  }
  const totalWidth = firstMonth.until(endMonthExclusive).days * safeDayPx
  return { windowStart, windowEndExclusive, totalWidth, ticks }
}

export type GoalBarGeometry = {
  side: 'before' | 'visible' | 'after'
  left: number
  width: number
  fillWidth: number
  clippedStart: boolean
  clippedEnd: boolean
}

export function goalBarGeometry(
  goal: { startDate: string; deadline: string },
  progress: number | null,
  windowStart: string,
  windowEndExclusive: string,
  dayPx = GOAL_DAY_PX,
): GoalBarGeometry {
  const winStart = Temporal.PlainDate.from(windowStart)
  const winEnd = Temporal.PlainDate.from(windowEndExclusive)
  const totalWidth = winStart.until(winEnd).days * dayPx
  const start = Temporal.PlainDate.from(goal.startDate)
  const endExclusive = Temporal.PlainDate.from(goal.deadline).add({ days: 1 })

  const rawLeft = winStart.until(start).days * dayPx
  const rawRight = winStart.until(endExclusive).days * dayPx
  const rawWidth = Math.max(MIN_GOAL_BAR_PX, rawRight - rawLeft)
  const rawSpanRight = rawLeft + rawWidth

  if (rawSpanRight <= 0) {
    return { side: 'before', left: 0, width: 0, fillWidth: 0, clippedStart: true, clippedEnd: false }
  }
  if (rawLeft >= totalWidth) {
    return { side: 'after', left: totalWidth, width: 0, fillWidth: 0, clippedStart: false, clippedEnd: true }
  }

  const clippedStart = rawLeft < 0
  const clippedEnd = rawSpanRight > totalWidth
  const left = Math.max(0, rawLeft)
  const right = Math.min(totalWidth, rawSpanRight)
  const width = Math.max(Math.min(MIN_GOAL_BAR_PX, totalWidth - left), right - left)

  let fillWidth = 0
  if (progress !== null) {
    const clamped = Math.max(0, Math.min(1, progress))
    const rawFillEnd = rawLeft + clamped * rawWidth
    fillWidth = Math.max(0, Math.min(rawFillEnd, left + width) - left)
  }

  return { side: 'visible', left, width, fillWidth, clippedStart, clippedEnd }
}


export function todayMarkerX(
  today: string,
  windowStart: string,
  windowEndExclusive: string,
  dayPx = GOAL_DAY_PX,
): { visible: boolean; x: number } {
  const winStart = Temporal.PlainDate.from(windowStart)
  const winEnd = Temporal.PlainDate.from(windowEndExclusive)
  const target = Temporal.PlainDate.from(today)
  const totalWidth = winStart.until(winEnd).days * dayPx
  const x = winStart.until(target).days * dayPx
  return { visible: x >= 0 && x <= totalWidth, x }
}


export function isTodayMarkerInView(
  todayMarker: { visible: boolean; x: number },
  scrollLeft: number,
  viewportWidth: number,
  marginPx = 24,
): boolean {
  if (!todayMarker.visible || viewportWidth <= 0) return false
  const minX = scrollLeft + marginPx
  const maxX = scrollLeft + viewportWidth - marginPx
  return todayMarker.x >= minX && todayMarker.x <= maxX
}

export type GoalPace = {
  kind: 'on-track' | 'ahead' | 'behind'
  label: string
  color: string
}

export function goalPace(
  goal: Pick<Goal, 'startDate' | 'deadline' | 'completedAt' | 'horizon'>,
  progress: number | null,
  today: string,
  locale: Locale = getLocale(),
): GoalPace | null {
  if (goal.horizon === 'vector' || !goal.deadline || progress === null || goal.completedAt !== null) return null
  const start = Temporal.PlainDate.from(goal.startDate)
  const end = Temporal.PlainDate.from(goal.deadline)
  const now = Temporal.PlainDate.from(today)
  const totalDays = start.until(end).days
  const expected =
    totalDays <= 0
      ? Temporal.PlainDate.compare(now, end) >= 0
        ? 1
        : 0
      : Math.max(0, Math.min(1, start.until(now).days / totalDays))
  const actual = Math.max(0, Math.min(1, progress))
  const diffPct = (actual - expected) * 100

  if (Math.abs(diffPct) <= 5 + 1e-9) {
    return { kind: 'on-track', label: t('goals.paceOnTrack', undefined, locale), color: '#8A8A90' }
  }
  if (diffPct > 5) {
    return { kind: 'ahead', label: t('goals.paceAhead', undefined, locale), color: scoreColor(9) }
  }
  return {
    kind: 'behind',
    label: t('goals.paceBehind', { pct: Math.max(1, Math.round(Math.abs(diffPct))) }, locale),
    color: scoreColor(3),
  }
}

export function formatShortUkrainianDate(isoDate: string, locale: Locale = getLocale()): string {
  return formatShortDate(isoDate, locale)
}

export type GoalCardMetaParts = {
  deadlineText: string | null
  overdue: boolean
  folderText: string | null
}

export function buildGoalCardMetaParts(
  goal: Pick<Goal, 'deadline' | 'completedAt' | 'horizon'>,
  folderTitle: string | null,
  today: string,
  timeZone: string,
  locale: Locale = getLocale(),
): GoalCardMetaParts {
  let deadlineText: string | null = null
  let overdue = false
  if (goal.completedAt) {
    const completedDate = Temporal.Instant.from(goal.completedAt)
      .toZonedDateTimeISO(timeZone)
      .toPlainDate()
      .toString()
    deadlineText = t('goals.completedOn', { date: formatShortDate(completedDate, locale) }, locale)
  } else if (goal.deadline) {
    const datePart = t('format.until', { date: formatShortDate(goal.deadline, locale) }, locale)
    if (goal.horizon === 'vector') {
      deadlineText = datePart
    } else {
      const remaining = Temporal.PlainDate.from(today).until(Temporal.PlainDate.from(goal.deadline)).days
      if (remaining > 0) deadlineText = t('goals.daysLeft', { datePart, days: remaining }, locale)
      else if (remaining === 0) deadlineText = t('goals.dueToday', { datePart }, locale)
      else {
        overdue = true
        deadlineText = t('goals.overdueDays', { datePart, days: Math.abs(remaining) }, locale)
      }
    }
  }
  const folderText = folderTitle ? t('goals.folderPrefix', { title: folderTitle }, locale) : null
  return { deadlineText, overdue, folderText }
}


