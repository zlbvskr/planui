import type { Task, TaskPlacement } from './types'
import { instantCompare } from '../time/intervals'
export const readyTasks = (tasks: readonly Task[], placements: readonly TaskPlacement[]) => {
  const scheduled = new Set(placements.filter(p => p.endedAt === null).map(p => p.taskId))
  return tasks.filter(t => t.completedAt === null && t.isReady && !scheduled.has(t.id)).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
}
export const completedTasks = (tasks: readonly Task[]) => tasks.filter(t => t.completedAt !== null).sort((a, b) => instantCompare(b.completedAt!, a.completedAt!))
