import { Temporal } from '@js-temporal/polyfill'
import { dayBounds, durationMinutes, instantCompare } from './intervals'
import type { Interval } from './intervals'
import { t } from '../i18n'
import { formatHourTick, getTimeFormatPreference, type TimeFormatPreference } from '../settings/preferences'

export const PIXELS_PER_MINUTE = 64 / 60
export const WINDOW_SIZE = 7
export const TIME_GUTTER = 60
export const MIN_LANE_WIDTH = 96
export const lanesMinWidth = (lanes: number) => TIME_GUTTER + MIN_LANE_WIDTH * lanes
const elapsed = (a: string, b: string) => durationMinutes({ startInstant: a, endInstant: b, timeZone: 'UTC' })
export function timeToY(date: string, instant: string, zone: string) {
  return elapsed(dayBounds(date, zone).startInstant, instant) * PIXELS_PER_MINUTE
}
/** Boundary y=day height maps to the next midnight. No local-time ambiguity in an instant. */
export function yToTime(date: string, y: number, zone: string) {
  if (!Number.isFinite(y)) throw new RangeError(t('time.invalidCoordinate'))
  return Temporal.Instant.from(dayBounds(date, zone).startInstant).add({ nanoseconds: Math.round(y / PIXELS_PER_MINUTE * 60e9) }).toString()
}
export const intervalHeight = (interval: Interval) => durationMinutes(interval) * PIXELS_PER_MINUTE
export function clipToDay<T extends Interval>(item: T, date: string, zone: string): T | null {
  return clipToBounds(item, dayBounds(date,zone))
}
function clipToBounds<T extends Interval>(item:T,bounds:Interval): T|null {
  const startInstant = instantCompare(item.startInstant, bounds.startInstant) < 0 ? bounds.startInstant : item.startInstant
  const endInstant = instantCompare(item.endInstant, bounds.endInstant) > 0 ? bounds.endInstant : item.endInstant
  return instantCompare(startInstant, endInstant) < 0 ? { ...item, startInstant, endInstant } : null
}
export function hourTicks(
  date: string,
  zone: string,
  timeFormat: TimeFormatPreference = getTimeFormatPreference(),
) {
  const bounds = dayBounds(date, zone)
  const ticks: { instant: string; y: number; label: string; offset: string }[] = []
  for (let at = Temporal.Instant.from(bounds.startInstant); Temporal.Instant.compare(at, bounds.endInstant) < 0; at = at.add({ minutes: 60 })) {
    const local = at.toZonedDateTimeISO(zone)
    ticks.push({
      instant: at.toString(),
      y: elapsed(bounds.startInstant, at.toString()) * PIXELS_PER_MINUTE,
      label: formatHourTick(local.hour, local.minute, timeFormat),
      offset: local.offset,
    })
  }
  const counts = new Map<string, number>()
  ticks.forEach(t => counts.set(t.label, (counts.get(t.label) ?? 0) + 1))
  return ticks.map(t => ({ ...t, label: counts.get(t.label)! > 1 ? `${t.label} (${t.offset})` : t.label }))
}
/** Render, preview and future drop use the same clipping and elapsed-time coordinates.
 * Hit bounds are independent; lane packing includes these bounds so short buttons never cover each other. */
export function layoutTimed<T extends Interval & { id: string }>(items: readonly T[], date: string, zone: string) {
  const bounds = dayBounds(date,zone)
  const dayHeight = intervalHeight(bounds)
  const pieces = items.flatMap(item => {
    const clipped = clipToBounds(item,bounds)
    if (!clipped) return []
    const top = elapsed(bounds.startInstant,clipped.startInstant) * PIXELS_PER_MINUTE, height = intervalHeight(clipped)
    const hitHeight = Math.max(44, height), hitTop = Math.min(top, dayHeight - hitHeight)
    return [{ ...clipped, top, height, hitTop, hitHeight }]
  }).sort((a,b) => a.hitTop-b.hitTop || a.id.localeCompare(b.id))
  type Positioned = (typeof pieces)[number] & { lane: number }
  const out: ((typeof pieces)[number] & { lane: number; lanes: number })[] = []
  let cluster: Positioned[] = []
  let ends: number[] = []
  let clusterEnd = -1
  const flush = () => {
    if (!cluster.length) return
    const lanes = ends.length
    for (const entry of cluster) out.push({ ...entry, lanes })
    cluster = []
    ends = []
    clusterEnd = -1
  }
  for (const item of pieces) {
    if (cluster.length && item.hitTop >= clusterEnd) flush()
    let lane = ends.findIndex(end => end <= item.hitTop)
    if (lane < 0) lane = ends.length
    const itemEnd = item.hitTop + item.hitHeight
    ends[lane] = itemEnd
    clusterEnd = Math.max(clusterEnd, itemEnd)
    cluster.push({ ...item, lane })
  }
  flush()
  return out
}
export const windowDays = (center: string) => Array.from({ length: WINDOW_SIZE }, (_, i) => Temporal.PlainDate.from(center).add({ days: i - 3 }).toString())
export type DayLayout = { date: string; top: number; headerHeight: number; timeHeight: number; height: number }
export type ScrollAnchor = { date: string; offset: number; inHeader: boolean }
export function layoutDays(dates: readonly string[], zone: string, _allDayCount: (date: string) => number = () => 0): DayLayout[] {
  let top = 0
  return dates.map(date => {
    const headerHeight = 0
    const timeHeight = intervalHeight(dayBounds(date, zone))
    const day = { date, top, headerHeight, timeHeight, height: timeHeight }
    top += day.height
    return day
  })
}
export function locateY(days: readonly DayLayout[], y: number): ScrollAnchor {
  const day = days.find(d => y < d.top + d.height) ?? days.at(-1)
  if (!day) throw new RangeError(t('time.emptyWindow'))
  const relative = Math.max(0, y - day.top)
  return { date: day.date, inHeader: relative < day.headerHeight, offset: relative < day.headerHeight ? relative : relative - day.headerHeight }
}
export function anchorY(days: readonly DayLayout[], anchor: ScrollAnchor) {
  const day = days.find(d => d.date === anchor.date)
  if (!day) throw new RangeError(t('time.anchorOutsideWindow'))
  return day.top + (anchor.inHeader ? Math.min(anchor.offset, day.headerHeight) : day.headerHeight + anchor.offset)
}

// Use one whole-pixel offset in both directions so scroll rounding at midnight
// cannot move the active date back a day.
export const timelineFocalOffset = (height: number) => Math.round(Math.max(0, height) / 3)

/**
 * Resolves which calendar day is active for the current scroll position by sampling
 * at the upper-third focal line (where "now" is placed on open/Today).
 * Ensures Header, WeekStrip, and Timeline always agree even near 00:00–03:00.
 */
export function resolveActiveDateForScroll(
  days: readonly DayLayout[],
  scrollTop: number,
  viewportHeight: number,
): string {
  const totalHeight = (days.at(-1)?.top ?? 0) + (days.at(-1)?.height ?? 0)
  const focalOffset = timelineFocalOffset(viewportHeight)
  const sampleY = Math.max(0, Math.min(Math.max(0, totalHeight - 1), scrollTop + focalOffset))
  return locateY(days, sampleY).date
}

/** Start with the day's first scheduled item. Shifts are a fallback for empty agendas. */
export function agendaStartOffset(
  date: string,
  zone: string,
  items: readonly { top: number }[],
  shifts: readonly { top: number }[],
): number {
  const entries = items.length ? items : shifts
  if (entries.length) return Math.min(...entries.map(entry => entry.top))
  const morning = Temporal.PlainDate.from(date).toZonedDateTime({ timeZone: zone, plainTime: '08:00' })
  return timeToY(date, morning.toInstant().toString(), zone)
}

/**
 * Computes scrollTop that places `targetInstant` on `date` at ~1/3 from the top
 * of the viewport across the full continuous multi-day surface (without clamping
 * to midnight when early in the morning).
 */
export function upperThirdScrollTop(
  days: readonly DayLayout[],
  date: string,
  offsetWithinDay: number,
  viewportHeight: number,
): number | null {
  const day = days.find(d => d.date === date)
  if (!day) return null
  const totalHeight = (days.at(-1)?.top ?? 0) + (days.at(-1)?.height ?? 0)
  const maxScroll = Math.max(0, totalHeight - Math.max(0, viewportHeight))
  const desired = day.top + day.headerHeight + offsetWithinDay - timelineFocalOffset(viewportHeight)
  return Math.max(0, Math.min(maxScroll, desired))
}

/** Shared pointer conversion for preview/drop: coordinate includes scrollTop, header zones have no time. */
export function coordinateToTime(days: readonly DayLayout[], contentY: number, zone: string) {
  if (!Number.isFinite(contentY) || contentY < 0 || contentY >= (days.at(-1)?.top ?? 0) + (days.at(-1)?.height ?? 0)) return null
  const anchor = locateY(days, contentY)
  return anchor.inHeader ? null : yToTime(anchor.date, anchor.offset, zone)
}
