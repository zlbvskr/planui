import { useLiveQuery } from 'dexie-react-hooks'
import { Temporal } from '@js-temporal/polyfill'
import type { PlannerDatabase } from '../data/database'
import { attempt, StorageError } from '../data/errors'
import { readTimeline } from '../data/timeline'
import { scheduleOverlaps, scheduleRange } from '../time/overlaps'
import { findFreeSlots } from '../time/free-slots'
import { durationMinutes, instantCompare, now, type Interval, type DSTChoice } from '../time/intervals'
import { planningInterval } from '../time/planning'
import { DsChip } from '../ds/components'
import { formatClockTime, useTimeFormat } from '../settings/preferences'
import { t, useLocale } from '../i18n'

export function useScheduleReview(db: PlannerDatabase, date: string, time: string, duration: number,
  zone: string | undefined, step: number, placementId?: string, choice?: DSTChoice) {
  let interval: Interval | undefined
  let last = date
  if (date && zone) {
    try {
      interval = planningInterval(date, time, duration, zone, choice)
      last = scheduleRange(interval).last
    } catch {
      // The form reports invalid times and DST choices on submission.
    }
  }
  const result = useLiveQuery(() => date && zone ? attempt(() => readTimeline(db, date, last, zone)) : null,
    [db, date, last, zone])
  const timeline = result?.ok && result.value.first === date && result.value.last === last ? result.value : undefined
  const overlaps = interval && timeline ? scheduleOverlaps(interval, timeline, placementId) : []
  const pending = Boolean(interval && !timeline && result?.ok !== false)
  const clock = now()
  const alternative = interval && timeline && overlaps.length && !timeline.allDay.some(event => event.date === date)
    ? findFreeSlots({
      date, zone: interval.timeZone, duration: durationMinutes(interval), step, limit: 1,
      notBefore: instantCompare(interval.startInstant, clock) > 0 ? interval.startInstant : clock,
      busy: timeline.timed.filter(item => item.kind !== 'task' || item.id !== placementId),
    })[0] : undefined

  async function verify(next: Interval, requireFree = false) {
    const range = scheduleRange(next)
    const live = await readTimeline(db, range.first, range.last, next.timeZone)
    const conflicts = scheduleOverlaps(next, live, placementId)
    if (requireFree && conflicts.length) throw new StorageError('conflict', t('ready.slotChanged'))
    if (conflicts.length && JSON.stringify(conflicts) !== JSON.stringify(overlaps)) {
      throw new StorageError('conflict', t('schedule.overlapChanged'))
    }
  }

  return { timeline, overlaps, pending, failed: result?.ok === false, alternative, verify }
}

export function ScheduleNotice({ review, select, disabled }: {
  review: ReturnType<typeof useScheduleReview>
  select: (slot: Interval) => void
  disabled: boolean
}) {
  const locale = useLocale()
  const format = useTimeFormat()
  const { overlaps, alternative } = review
  if (review.failed) return <p className="ds-field-error" role="alert">{t('schedule.unchecked', undefined, locale)}</p>
  const first = overlaps[0]
  if (!first) return null
  const start = alternative && Temporal.Instant.from(alternative.startInstant).toZonedDateTimeISO(alternative.timeZone)
  return (
    <div className="schedule-notice" role="status">
      <p>{t('schedule.overlap', { minutes: first.minutes, title: first.title }, locale)}
        {overlaps.length > 1 && ' · ' + t('schedule.extra', { count: overlaps.length - 1 }, locale)}</p>
      {start && alternative && <DsChip disabled={disabled} onClick={() => select(alternative)}>
        {t('schedule.alternative', { time: formatClockTime(start.hour, start.minute, format) }, locale)}
      </DsChip>}
    </div>
  )
}
