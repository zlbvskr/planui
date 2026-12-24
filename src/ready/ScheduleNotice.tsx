import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Temporal } from '@js-temporal/polyfill'
import type { PlannerDatabase } from '../data/database'
import { attempt, StorageError } from '../data/errors'
import { readTimeline } from '../data/timeline'
import { blocksDay, scheduleOverlaps, scheduleRange } from '../time/overlaps'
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
  const [clock, setClock] = useState(now)
  useEffect(() => {
    const refresh = () => setClock(now())
    const timer = window.setInterval(refresh, 30_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  const suggestions = interval && timeline && !timeline.allDay.some(event => blocksDay(event, date))
    ? findFreeSlots({
      date, zone: interval.timeZone, duration: durationMinutes(interval), step,
      notBefore: !overlaps.length && instantCompare(interval.startInstant, clock) > 0 ? interval.startInstant : clock,
      preferred: interval.startInstant,
      busy: timeline.timed.filter(item => item.kind !== 'task' || item.id !== placementId),
    }) : []

  async function verify(next: Interval, requireFree = false) {
    const range = scheduleRange(next)
    const live = await readTimeline(db, range.first, range.last, next.timeZone)
    const conflicts = scheduleOverlaps(next, live, placementId)
    if (requireFree && (conflicts.length || instantCompare(next.startInstant, now()) < 0 || range.first !== range.last)) throw new StorageError('conflict', t('ready.slotChanged'))
    if (conflicts.length && JSON.stringify(conflicts) !== JSON.stringify(overlaps)) {
      throw new StorageError('conflict', t('schedule.overlapChanged'))
    }
  }

  return { overlaps, pending, failed: result?.ok === false, suggestions, verify, zone }
}

export function ScheduleNotice({ review, select, disabled }: {
  review: ReturnType<typeof useScheduleReview>
  select?: (slot: Interval) => void
  disabled: boolean
}) {
  const locale = useLocale()
  const format = useTimeFormat()
  const { overlaps, suggestions, zone } = review
  if (review.failed) return <p className="ds-field-error" role="alert">{t('schedule.unchecked', undefined, locale)}</p>
  if (!overlaps.length || !zone) return null
  const clockTime = (instant: string) => {
    const time = Temporal.Instant.from(instant).toZonedDateTimeISO(zone)
    return formatClockTime(time.hour, time.minute, format)
  }
  const renderConflict = (item: typeof overlaps[number]) => (
    <li key={item.id}>
      <span className="ds-num">{item.allDay ? t('event.allDay') : clockTime(item.startInstant) + '–' + clockTime(item.endInstant)}</span>
      <span>{item.title} · {t('schedule.minutesConflict', { minutes: item.minutes }, locale)}</span>
    </li>
  )
  return (
    <div className="schedule-notice">
      <div role="status">
        <ul>{overlaps.slice(0, 2).map(renderConflict)}</ul>
        {overlaps.length > 2 && <details>
          <summary>{t('schedule.extra', { count: overlaps.length - 2 }, locale)}</summary>
          <ul>{overlaps.slice(2).map(renderConflict)}</ul>
        </details>}
      </div>
      {select && suggestions.length > 0 && <div className="ds-chip-row" role="group" aria-label={t('ready.freeSlots')}>
        <span>{t('schedule.moveTo', undefined, locale)}</span>
        {suggestions.slice(0, 2).map(slot => {
          const time = clockTime(slot.startInstant)
          return (
            <DsChip key={slot.startInstant} disabled={disabled} onClick={() => select(slot)}
              aria-label={t('schedule.alternative', { time }, locale)}>
              {time}
            </DsChip>
          )
        })}
      </div>}
    </div>
  )
}
