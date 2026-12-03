export type PanelDetent = 'collapsed' | 'half' | 'full'

export interface PanelDetents {
  collapsed: number
  half: number
  full: number
}

export const SWIPE_WIDTH_RATIO = 0.4
export const SWIPE_MIN_THRESHOLD_PX = 88
export const SWIPE_LOCK_SLOP_PX = 10
export const LONG_PRESS_MS = 450
export const DRAG_LONG_PRESS_MS = 250
export const LONG_PRESS_MOVE_SLOP = 10

export const SHEET_CLOSE_RATIO = 0.3
export const SHEET_VELOCITY_THRESHOLD = 0.5

/**
 * Smooth iOS-like rubber-band resistance past a boundary.
 */
export function rubberBand(offset: number, limit = 120, coefficient = 0.55): number {
  if (offset === 0 || limit <= 0) return 0
  const abs = Math.abs(offset)
  const damped = (abs * limit * coefficient) / (limit + abs * coefficient)
  return Math.sign(offset) * damped
}


/**
 * Computes the 40% row-width swipe threshold for triggering an action.
 */
export function swipeThresholdForWidth(rowWidth: number): number {
  if (!Number.isFinite(rowWidth) || rowWidth <= 0) return SWIPE_MIN_THRESHOLD_PX
  return Math.max(SWIPE_MIN_THRESHOLD_PX, Math.round(rowWidth * SWIPE_WIDTH_RATIO))
}


/**
 * Dismisses a bottom sheet when dragged > 30% of its height or downward velocity > 0.5 px/ms.
 */
export function shouldCloseSheetByGesture(
  dy: number,
  velocityPxPerMs: number,
  sheetHeight: number,
): boolean {
  if (dy <= 0) return false
  const effectiveHeight = Math.max(120, sheetHeight)
  return dy > effectiveHeight * SHEET_CLOSE_RATIO || velocityPxPerMs > SHEET_VELOCITY_THRESHOLD
}

/**
 * Proportional backdrop dimming multiplier (1 at resting position, 0 when dragged off-screen).
 */
export function sheetBackdropProgress(dragY: number, sheetHeight: number): number {
  if (dragY <= 0) return 1
  const effectiveHeight = Math.max(120, sheetHeight)
  return Math.max(0, Math.min(1, 1 - dragY / effectiveHeight))
}

/**
 * Applies 1:1 height tracking inside [collapsed, full] and rubber-band resistance above full.
 */
export function applyPanelDragHeight(rawHeight: number, detents: PanelDetents): number {
  if (rawHeight < detents.collapsed) return detents.collapsed
  if (rawHeight > detents.full) {
    return detents.full + rubberBand(rawHeight - detents.full, 84)
  }
  return rawHeight
}

/**
 * Resolves the target 3-detent stop (collapsed / half / full) from current height & upward velocity.
 */
export function resolvePanelDetent(
  currentHeight: number,
  velocityUpPxPerMs: number,
  detents: PanelDetents,
  velocityThreshold = SHEET_VELOCITY_THRESHOLD,
): PanelDetent {
  if (velocityUpPxPerMs > velocityThreshold) {
    return currentHeight < detents.half - 16 ? 'half' : 'full'
  }
  if (velocityUpPxPerMs < -velocityThreshold) {
    return currentHeight > detents.half + 16 ? 'half' : 'collapsed'
  }
  const dCollapsed = Math.abs(currentHeight - detents.collapsed)
  const dHalf = Math.abs(currentHeight - detents.half)
  const dFull = Math.abs(currentHeight - detents.full)
  if (dCollapsed <= dHalf && dCollapsed <= dFull) return 'collapsed'
  if (dHalf <= dFull) return 'half'
  return 'full'
}

export function trySetPointerCapture(el: Element | null | undefined, pointerId: number): boolean {
  if (!el || typeof el.setPointerCapture !== 'function') return false
  try {
    el.setPointerCapture(pointerId)
    return true
  } catch {
    return false
  }
}

export function tryReleasePointerCapture(el: Element | null | undefined, pointerId: number): void {
  if (!el || typeof el.releasePointerCapture !== 'function') return
  try {
    if (typeof el.hasPointerCapture !== 'function' || el.hasPointerCapture(pointerId)) {
      el.releasePointerCapture(pointerId)
    }
  } catch {
    // Element detached or pointer already released
  }
}
