import { Temporal } from '@js-temporal/polyfill'
import type { TimelineData } from '../data/timeline'
import { dayBounds, localDate, type Interval } from './intervals'

export function scheduleRange({ startInstant, endInstant, timeZone }: Interval) {
  // The end is exclusive, including when a task finishes exactly at midnight.
  return {
    first: localDate(startInstant, timeZone),
    last: localDate(Temporal.Instant.from(endInstant).subtract({ nanoseconds: 1 }).toString(), timeZone),
  }
}

export function scheduleOverlaps(interval: Interval, timeline: Pick<TimelineData, 'timed' | 'allDay'>, placementId?: string) {
  const millis = (value: string) => Temporal.Instant.from(value).epochMilliseconds
  const start = millis(interval.startInstant)
  const end = millis(interval.endInstant)
  const busy = [
    ...timeline.timed.filter(item => item.kind !== 'task' || item.id !== placementId),
    ...timeline.allDay.map(item => ({
      id: item.occurrenceId, title: item.title, ...dayBounds(item.date, interval.timeZone),
    })),
  ]
  return busy.flatMap(({ id, title, startInstant, endInstant }) => {
    const from = Math.max(start, millis(startInstant))
    const to = Math.min(end, millis(endInstant))
    return to > from ? [{ id, title, from, to, minutes: Math.ceil((to - from) / 60_000) }] : []
  }).sort((a, b) => a.from - b.from || a.id.localeCompare(b.id))
}
