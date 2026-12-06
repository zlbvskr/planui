/**
 * Coordinates browser History API (`pushState` / `popstate`) for drill-down levels
 * and bottom sheets so iOS left-edge swipe-back closes the topmost sheet or level
 * instead of exiting the PWA, while suppressing duplicate CSS animations when iOS
 * already draws its native swipe-back transition.
 */

export type HistoryEntryKind = 'level' | 'sheet'

export interface HistoryPopInfo {
  readonly fromSystemSwipe: boolean
}

export interface HistoryEntry {
  readonly id: string
  readonly kind: HistoryEntryKind
  onPop: (info: HistoryPopInfo) => void
}

export interface HistoryLike {
  readonly state: unknown
  pushState(data: unknown, unused: string, url?: string | URL | null): void
  replaceState(data: unknown, unused: string, url?: string | URL | null): void
  go(delta?: number): void
}

export interface HistoryEventTargetLike {
  addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions): void
}

const EDGE_TOUCH_MAX_X = 44
const EDGE_SWIPE_WINDOW_MS = 2200
const EDGE_CANCEL_WINDOW_MS = 3200

export function detectIosTouchDevice(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  if (/iPhone|iPad|iPod/i.test(ua)) return true
  if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return true
  return false
}

export class HistoryStackController {
  private readonly stack: HistoryEntry[] = []
  private readonly historyApi: HistoryLike | null
  private readonly target: HistoryEventTargetLike | null
  private readonly now: () => number
  private readonly isIosDevice: () => boolean
  private readonly scheduleFlush: (fn: () => void) => void

  private queuedBacks = 0
  private flushScheduled = false
  private pendingProgrammaticPopstates = 0
  private readonly programmaticPopListeners = new Set<() => void>()
  private lastEdgeTouchAt = -Infinity
  private lastEdgeCancelAt = -Infinity
  private edgeTouchActive = false
  private disposed = false

  private readonly onPopStateBound: EventListener
  private readonly onTouchStartBound: EventListener
  private readonly onTouchCancelBound: EventListener
  private readonly onTouchEndBound: EventListener

  constructor(options?: {
    history?: HistoryLike | null
    target?: HistoryEventTargetLike | null
    now?: () => number
    isIosDevice?: () => boolean
    scheduleFlush?: (fn: () => void) => void
  }) {
    this.historyApi =
      options && 'history' in options
        ? options.history ?? null
        : typeof window !== 'undefined'
          ? window.history
          : null
    this.target =
      options && 'target' in options
        ? options.target ?? null
        : typeof window !== 'undefined'
          ? window
          : null
    this.now = options?.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()))
    this.isIosDevice = options?.isIosDevice ?? detectIosTouchDevice
    this.scheduleFlush =
      options?.scheduleFlush ??
      (fn => {
        if (typeof queueMicrotask === 'function') queueMicrotask(fn)
        else Promise.resolve().then(fn)
      })

    this.onPopStateBound = () => this.handlePopState()
    this.onTouchStartBound = (event: Event) => this.handleTouchStart(event as TouchEvent)
    this.onTouchCancelBound = () => this.handleTouchCancel()
    this.onTouchEndBound = () => {
      this.edgeTouchActive = false
    }

    if (this.target) {
      this.target.addEventListener('popstate', this.onPopStateBound)
      this.target.addEventListener('touchstart', this.onTouchStartBound, { passive: true, capture: true })
      this.target.addEventListener('touchcancel', this.onTouchCancelBound, { passive: true, capture: true })
      this.target.addEventListener('touchend', this.onTouchEndBound, { passive: true, capture: true })
    }
  }

  get size(): number {
    return this.stack.length
  }

  has(id: string): boolean {
    return this.stack.some(entry => entry.id === id)
  }

  peek(): HistoryEntry | null {
    return this.stack.length > 0 ? this.stack[this.stack.length - 1]! : null
  }

  subscribeProgrammaticPop(listener: () => void): () => void {
    this.programmaticPopListeners.add(listener)
    return () => { this.programmaticPopListeners.delete(listener) }
  }

  push(id: string, kind: HistoryEntryKind, onPop: (info: HistoryPopInfo) => void): void {
    if (this.disposed) return
    const existing = this.stack.find(entry => entry.id === id)
    if (existing) {
      existing.onPop = onPop
      return
    }

    this.stack.push({ id, kind, onPop })
    const nextState = this.buildStatePayload(id, kind, this.stack.length)

    if (this.historyApi) {
      try {
        if (this.queuedBacks > 0) {
          // Coalesce a close + immediate open into replaceState to prevent async popstate races
          this.queuedBacks -= 1
          this.historyApi.replaceState(nextState, '')
        } else {
          this.historyApi.pushState(nextState, '')
        }
      } catch {
        // Ignore restricted history environments
      }
    }
  }

  adoptLevels(entries: readonly HistoryEntry[]): boolean {
    if (this.disposed || this.stack.length || this.queuedBacks || this.pendingProgrammaticPopstates || !entries.length) return false
    const state = this.historyApi?.state as { __planuiHistoryId?: string; __planuiHistoryDepth?: number; __planuiHistoryKind?: string } | null
    if (state?.__planuiHistoryId !== entries.at(-1)?.id ||
        state?.__planuiHistoryDepth !== entries.length || state.__planuiHistoryKind !== 'level') return false
    this.stack.push(...entries)
    return true
  }

  remove(id: string): void {
    const idx = this.stack.findIndex(entry => entry.id === id)
    if (idx === -1) return
    this.stack.splice(idx, 1)
    this.enqueueProgrammaticBack(1)
  }

  removeMany(ids: readonly string[]): void {
    let removed = 0
    for (const id of ids) {
      const idx = this.stack.findIndex(entry => entry.id === id)
      if (idx !== -1) {
        this.stack.splice(idx, 1)
        removed += 1
      }
    }
    if (removed > 0) {
      this.enqueueProgrammaticBack(removed)
    }
  }

  private enqueueProgrammaticBack(count: number): void {
    if (!this.historyApi || count <= 0) return
    this.queuedBacks += count
    if (this.flushScheduled) return
    this.flushScheduled = true
    this.scheduleFlush(() => {
      this.flushScheduled = false
      if (this.disposed) return
      const delta = this.queuedBacks
      this.queuedBacks = 0
      if (delta <= 0 || !this.historyApi) return
      this.pendingProgrammaticPopstates += 1
      try {
        this.historyApi.go(-delta)
      } catch {
        this.pendingProgrammaticPopstates = Math.max(0, this.pendingProgrammaticPopstates - 1)
      }
    })
  }

  private buildStatePayload(id: string, kind: HistoryEntryKind, depth: number): Record<string, unknown> {
    const current = this.historyApi?.state
    const base = current && typeof current === 'object' ? { ...(current as Record<string, unknown>) } : {}
    return {
      ...base,
      __planuiHistoryId: id,
      __planuiHistoryKind: kind,
      __planuiHistoryDepth: depth,
    }
  }

  private handleTouchStart(event: TouchEvent): void {
    const touch = event.touches?.[0]
    if (!touch) return
    if (touch.clientX <= EDGE_TOUCH_MAX_X) {
      this.edgeTouchActive = true
      this.lastEdgeTouchAt = this.now()
    } else {
      this.edgeTouchActive = false
    }
  }

  private handleTouchCancel(): void {
    if (this.edgeTouchActive) {
      this.lastEdgeCancelAt = this.now()
      this.edgeTouchActive = false
    }
  }

  isSystemSwipePop(): boolean {
    const ts = this.now()
    if (ts - this.lastEdgeCancelAt <= EDGE_CANCEL_WINDOW_MS) return true
    if (ts - this.lastEdgeTouchAt <= EDGE_SWIPE_WINDOW_MS) return true
    // In iOS Safari / standalone PWA, system bezel swipes starting at x=0..10px can trigger
    // popstate directly without delivering touchstart to the page.
    return this.isIosDevice()
  }

  private handlePopState(): void {
    if (this.disposed) return
    if (this.pendingProgrammaticPopstates > 0) {
      this.pendingProgrammaticPopstates -= 1
      for (const listener of this.programmaticPopListeners) listener()
      return
    }
    const top = this.stack.pop()
    if (!top) return
    const fromSystemSwipe = this.isSystemSwipePop()
    this.lastEdgeTouchAt = -Infinity
    this.lastEdgeCancelAt = -Infinity
    this.edgeTouchActive = false
    top.onPop({ fromSystemSwipe })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.stack.length = 0
    this.queuedBacks = 0
    this.pendingProgrammaticPopstates = 0
    this.programmaticPopListeners.clear()
    if (this.target) {
      this.target.removeEventListener('popstate', this.onPopStateBound)
      this.target.removeEventListener('touchstart', this.onTouchStartBound, true)
      this.target.removeEventListener('touchcancel', this.onTouchCancelBound, true)
      this.target.removeEventListener('touchend', this.onTouchEndBound, true)
    }
  }
}

export const historyStack = new HistoryStackController()
