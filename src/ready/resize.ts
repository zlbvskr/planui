export const READY_COLLAPSED_HEIGHT = 66
export const READY_MIN_HEIGHT = 100
export const READY_CLOSE_THRESHOLD = 88
export const READY_DEFAULT_HEIGHT = 260

export function clampReadyExpandedHeight(value: number, maximum: number): number {
  return Math.max(READY_MIN_HEIGHT, Math.min(maximum, value))
}
