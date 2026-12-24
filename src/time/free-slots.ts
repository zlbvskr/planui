import { Temporal } from '@js-temporal/polyfill'
import { dayBounds, type Interval } from './intervals'

type Bounds = Pick<Interval, 'startInstant' | 'endInstant'>
const minuteMs = 60_000

export function findFreeSlots({ date, zone, notBefore, duration, step, busy, preferred, limit = 3 }: {
  date: string
  zone: string
  notBefore: string
  preferred?: string
  duration: number
  step: number
  busy: readonly Bounds[]
  limit?: number
}): Interval[] {
  if (limit <= 0 || !Number.isSafeInteger(duration) || duration <= 0 || !Number.isSafeInteger(step) || step <= 0) return []
  const bounds = dayBounds(date, zone)
  const millis = (value: string) => Temporal.Instant.from(value).epochMilliseconds
  const dayStart = millis(bounds.startInstant)
  const dayEnd = millis(bounds.endInstant)
  const stepMs = step * minuteMs
  const length = duration * minuteMs
  const ceilSlot = (ms: number) => dayStart + Math.ceil((ms - dayStart) / stepMs) * stepMs
  const blocks = busy.map(item => ({ start: millis(item.startInstant), end: millis(item.endInstant) }))
    .filter(item => item.start < dayEnd && item.end > dayStart && item.start < item.end)
    .sort((a, b) => a.start - b.start)
  blocks.push({ start: dayEnd, end: dayEnd })
  const slots: Interval[] = []
  const earliest = ceilSlot(Math.max(dayStart, millis(notBefore)))
  const target = preferred ? millis(preferred) : earliest
  const slot = (ms: number): Interval => ({
    startInstant: Temporal.Instant.fromEpochMilliseconds(ms).toString(),
    endInstant: Temporal.Instant.fromEpochMilliseconds(ms + length).toString(),
    timeZone: zone,
  })
  let previous: number | undefined
  let gapStart = earliest
  for (const block of blocks) {
    // The last aligned start in each free gap is the nearest candidate before the target.
    const last = Math.min(block.start - length, target - 1)
    const before = dayStart + Math.floor((last - dayStart) / stepMs) * stepMs
    if (before >= gapStart) previous = before
    let next = Math.max(gapStart, ceilSlot(target))
    while (next + length <= block.start && slots.length < limit) {
      slots.push(slot(next))
      next = ceilSlot(next + length)
    }
    if (slots.length >= limit) break
    gapStart = Math.max(gapStart, ceilSlot(block.end))
  }
  if (previous !== undefined && (limit > 1 || !slots[0] || target - previous < millis(slots[0].startInstant) - target)) {
    slots.unshift(slot(previous))
  }
  return slots.slice(0, limit)
}
