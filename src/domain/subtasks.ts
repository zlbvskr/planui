import type { TaskSubtask } from './types'

export function countSubtasks(subtasks: readonly TaskSubtask[] | undefined): { done: number; total: number } {
  if (!subtasks || subtasks.length === 0) return { done: 0, total: 0 }
  let done = 0
  for (const item of subtasks) {
    if (item.done) done += 1
  }
  return { done, total: subtasks.length }
}

export function addSubtaskItem(
  subtasks: readonly TaskSubtask[],
  rawTitle: string,
  id: string = crypto.randomUUID(),
): TaskSubtask[] {
  const title = rawTitle.trim()
  if (!title) return [...subtasks]
  return [...subtasks, { id, title, done: false }]
}

export function toggleSubtaskItem(subtasks: readonly TaskSubtask[], id: string): TaskSubtask[] {
  return subtasks.map(item => (item.id === id ? { ...item, done: !item.done } : item))
}

// The last input belongs to the same draft even if the user skips the + button.
export function collectSubtasks(items: readonly TaskSubtask[], pending: string): TaskSubtask[] {
  const rows = items.map(item => ({ ...item, title: item.title.trim() })).filter(item => item.title)
  return pending.trim() ? addSubtaskItem(rows, pending) : rows
}

export function removeSubtaskItem(subtasks: readonly TaskSubtask[], id: string): TaskSubtask[] {
  return subtasks.filter(item => item.id !== id)
}

export function subtasksEqual(a: readonly TaskSubtask[], b: readonly TaskSubtask[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!
    const right = b[i]!
    if (left.id !== right.id || left.title !== right.title || left.done !== right.done) {
      return false
    }
  }
  return true
}
