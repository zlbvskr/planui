import type { TaskView } from '../data/task-board'
import { dayBounds, instantCompare } from '../time/intervals'

export type ScheduledAction = TaskView & { placement: NonNullable<TaskView['placement']> }

function scheduledForDay(items: readonly TaskView[], day: ReturnType<typeof dayBounds>) {
  return items.filter((view): view is ScheduledAction => Boolean(view.placement && !view.task.completedAt))
    .filter(({ placement }) => instantCompare(placement.startInstant, day.endInstant) < 0 && instantCompare(placement.endInstant, day.startInstant) > 0)
}

export function countDayTasks(board: { ready: readonly TaskView[]; all: readonly TaskView[] }, date: string, zone: string) {
  return board.ready.length + scheduledForDay(board.all, dayBounds(date, zone)).length
}

export function actionsForDay(items: readonly TaskView[], date: string, zone: string, now: string) {
  const day = dayBounds(date, zone)
  const scheduled = scheduledForDay(items, day)
    .sort((a, b) => instantCompare(a.placement.startInstant, b.placement.startInstant) || a.task.id.localeCompare(b.task.id))
  const nowInDay = instantCompare(now, day.startInstant) >= 0 && instantCompare(now, day.endInstant) < 0
  const current = nowInDay ? scheduled.find(({ placement }) =>
    instantCompare(placement.startInstant, now) <= 0 && instantCompare(placement.endInstant, now) > 0,
  ) : undefined
  const next = scheduled.filter(({ placement }) => instantCompare(placement.startInstant, now) > 0).slice(0, 3)
  return { current, next }
}
