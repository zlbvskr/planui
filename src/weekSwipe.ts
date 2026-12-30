export type WeekSwipeAxis = 'pending' | 'horizontal' | 'vertical'

export const WEEK_SWIPE_ACTIVATE_PX = 8
export const WEEK_SWIPE_COMMIT_PX = 28
export const WEEK_SWIPE_FLICK_PX = 18
export const WEEK_SWIPE_FLICK_MS = 280
export const WEEK_SWIPE_MAX_OFFSET_PX = 56
export const WEEK_WHEEL_THRESHOLD_PX = 32
export const WEEK_WHEEL_COOLDOWN_MS = 420

export function classifyWeekSwipeMove(dx: number, dy: number): WeekSwipeAxis {
  const absX = Math.abs(dx)
  const absY = Math.abs(dy)
  if (absX < WEEK_SWIPE_ACTIVATE_PX && absY < WEEK_SWIPE_ACTIVATE_PX) {
    return 'pending'
  }
  if (absX >= WEEK_SWIPE_ACTIVATE_PX && absX >= absY * 1.15) {
    return 'horizontal'
  }
  return 'vertical'
}

export function resolveWeekSwipeDelta(dx: number, durationMs: number): -1 | 0 | 1 {
  const absX = Math.abs(dx)
  const committed =
    absX >= WEEK_SWIPE_COMMIT_PX ||
    (absX >= WEEK_SWIPE_FLICK_PX && durationMs >= 0 && durationMs <= WEEK_SWIPE_FLICK_MS)
  if (!committed) return 0
  return dx < 0 ? 1 : -1
}

export function resolveWeekWheelDelta(
  accumulatedDx: number,
  deltaX: number,
  deltaY: number,
): { nextAccumulated: number; delta: -1 | 0 | 1; horizontal: boolean } {
  const absX = Math.abs(deltaX)
  const absY = Math.abs(deltaY)
  if (absX <= 1 || absX < absY * 1.2) {
    return { nextAccumulated: accumulatedDx, delta: 0, horizontal: false }
  }
  const next = accumulatedDx + deltaX
  if (Math.abs(next) >= WEEK_WHEEL_THRESHOLD_PX) {
    return { nextAccumulated: 0, delta: next > 0 ? 1 : -1, horizontal: true }
  }
  return { nextAccumulated: next, delta: 0, horizontal: true }
}

export function clampWeekSwipeOffset(dx: number): number {
  if (dx === 0) return 0
  const sign = dx < 0 ? -1 : 1
  const damped = Math.abs(dx) * 0.55
  return sign * Math.min(WEEK_SWIPE_MAX_OFFSET_PX, Math.round(damped))
}
