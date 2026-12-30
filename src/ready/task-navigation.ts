import { createContext, type RefObject } from 'react'
import type { HistoryStackController } from '../ui/history-stack'

export type LeaveTask = (proceed: () => void) => void
// Only a visible inline editor registers here. Sheets handle their own dismissal.
export const TaskNavigation = createContext<RefObject<LeaveTask | null> | null>(null)

export function registerTaskBack(stack: HistoryStackController, id: string, leave: LeaveTask) {
  const key = 'task-editor:' + id
  function onBack() {
    let leaving = false
    leave(() => { leaving = true })
    // Back consumes the entry. A confirmation may still be open or cancelled.
    if (!leaving) stack.push(key, 'sheet', onBack)
  }
  stack.push(key, 'sheet', onBack)
  return () => stack.remove(key)
}
