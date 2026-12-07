import { Temporal } from '@js-temporal/polyfill'
import { dayBounds, type Interval } from './intervals'

type Bounds = Pick<Interval, 'startInstant' | 'endInstant'>
const minuteMs = 60_000

export function findFreeSlots({ date, zone, notBefore, duration, step, busy, limit = 3 }: {
  date: string
  zone: string
  notBefore: string
  duration: number
  step: number
  busy: readonly Bounds[]
  limit?: number
}): Interval[] {
  if (!Number.isSafeInteger(duration) || duration <= 0 || !Number.isSafeInteger(step) || step <= 0) return []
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
  let next = ceilSlot(Math.max(dayStart, millis(notBefore)))
  for (const block of blocks) {
    while (next + length <= block.start && slots.length < limit) {
      slots.push({
        startInstant: Temporal.Instant.fromEpochMilliseconds(next).toString(),
        endInstant: Temporal.Instant.fromEpochMilliseconds(next + length).toString(),
        timeZone: zone,
      })
      next = ceilSlot(next + length)
    }
    if (slots.length >= limit) break
    next = Math.max(next, ceilSlot(block.end))
  }
  return slots
}
