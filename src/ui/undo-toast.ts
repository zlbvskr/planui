import { t } from '../i18n'

export interface UndoToastItem {
  id: number
  message: string
  actionLabel: string
  onUndo?: () => Promise<void> | void
  multiline?: boolean
}

type Listener = (item: UndoToastItem | null) => void

export const UNDO_TOAST_DURATION_MS = 5000

let currentToast: UndoToastItem | null = null
let nextToastId = 1
let dismissTimer: number | null = null
const listeners = new Set<Listener>()

function notify() {
  for (const listener of listeners) listener(currentToast)
}

function clearTimer() {
  if (dismissTimer !== null) {
    window.clearTimeout(dismissTimer)
    dismissTimer = null
  }
}

export function getUndoToast(): UndoToastItem | null {
  return currentToast
}

export function subscribeUndoToast(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function dismissUndoToast(id?: number): void {
  if (id !== undefined && currentToast?.id !== id) return
  clearTimer()
  if (currentToast !== null) {
    currentToast = null
    notify()
  }
}

export function showUndoToast(options: {
  message: string
  actionLabel?: string
  durationMs?: number
  onUndo?: () => Promise<void> | void
  multiline?: boolean
}): number {
  clearTimer()
  const id = nextToastId++
  currentToast = {
    id,
    message: options.message,
    actionLabel: options.actionLabel ?? t('common.cancel'),
    onUndo: options.onUndo,
    multiline: options.multiline,
  }
  notify()
  const duration = options.durationMs ?? UNDO_TOAST_DURATION_MS
  if (typeof window !== 'undefined' && duration > 0) {
    dismissTimer = window.setTimeout(() => {
      dismissUndoToast(id)
    }, duration)
  }
  return id
}
