import { useEffect, useState } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import type { TaskView } from '../data/task-board'
import { DsIcon, DsIconButton } from '../ds/components'
import { t, useLocale } from '../i18n'
import { formatClockTime, useTimeFormat } from '../settings/preferences'
import { actionsForDay } from './action-queue'

export function ActionQueue({ date, zone, items, busy, openTask, complete, returnToNow }: {
  date: string
  zone: string
  items: readonly TaskView[]
  busy: boolean
  returnToNow?: () => void
  openTask: (id: string) => void
  complete: (id: string) => void
}) {
  const locale = useLocale()
  const timeFormat = useTimeFormat()
  const [now, setNow] = useState(() => Temporal.Now.instant().toString())
  useEffect(() => {
    const refresh = () => setNow(Temporal.Now.instant().toString())
    const timer = window.setInterval(refresh, 30_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  const { current, next } = actionsForDay(items, date, zone, now)
  const queue = current ? [current, ...next] : next
  if (queue.length === 0 && !returnToNow) return null
  return (
    <section className="action-queue" aria-label={t('ready.actionQueue', undefined, locale)}>
      <h2 className="sr-only">{t('ready.actionQueue', undefined, locale)}</h2>
      {returnToNow && (
        <button type="button" className="action-queue-now" onClick={returnToNow}>
          <DsIcon name="clock" size={16} />{t('ready.currentAction')}
        </button>
      )}
      <ul>
        {queue.map(({ task, placement, mission }) => {
          const start = Temporal.Instant.from(placement.startInstant).toZonedDateTimeISO(zone)
          const currentAction = task.id === current?.task.id
          const label = currentAction ? t('ready.currentAction', undefined, locale) : formatClockTime(start.hour, start.minute, timeFormat)
          return (
            <li key={task.id} className="action-queue-item" data-current={currentAction || undefined}>
              <button type="button" className="action-queue-task" onClick={() => openTask(task.id)}>
                <span className="ds-t-meta ds-num">{label}</span>
                <span>{task.title}</span>
              </button>
              <DsIconButton
                className="action-queue-check"
                aria-label={mission.state === 'available' ? t('timeline.completeTaskAria', { title: task.title }, locale) : t('ready.reviewBlocked', { title: task.title }, locale)}
                variant="ghost"
                disabled={busy}
                onClick={() => mission.state === 'available' ? complete(task.id) : openTask(task.id)}
              >
                <DsIcon name={mission.state === 'available' ? 'check' : 'lock'} size={16} />
              </DsIconButton>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
