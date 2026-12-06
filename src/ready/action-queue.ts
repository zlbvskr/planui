import type { TaskView } from '../data/task-board'
import { dayBounds, instantCompare } from '../time/intervals'

export type ScheduledAction = TaskView & { placement: NonNullable<TaskView['placement']> }

export function actionsForDay(items: readonly TaskView[], date: string, zone: string, now: string) {
  const day = dayBounds(date, zone)
  const scheduled = items.filter((view): view is ScheduledAction => Boolean(view.placement && !view.task.completedAt))
    .filter(({ placement }) => instantCompare(placement.startInstant, day.endInstant) < 0 && instantCompare(placement.endInstant, day.startInstant) > 0)
    .sort((a, b) => instantCompare(a.placement.startInstant, b.placement.startInstant) || a.task.id.localeCompare(b.task.id))
  const nowInDay = instantCompare(now, day.startInstant) >= 0 && instantCompare(now, day.endInstant) < 0
  const current = nowInDay ? scheduled.find(({ placement }) =>
    instantCompare(placement.startInstant, now) <= 0 && instantCompare(placement.endInstant, now) > 0,
  ) : undefined
  const next = scheduled.filter(({ placement }) => instantCompare(placement.startInstant, now) > 0).slice(0, 3)
  return { current, next }
}
