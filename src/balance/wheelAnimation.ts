/**
 * Pure animation math for the Balance Wheel:
 * - First appearance per session: sectors grow outward from center with 40ms stagger.
 * - Score updates: smooth 300ms interpolation of both sector radius and color.
 */

import { interpolateHexColor } from '../ds/color'
import { migrateSessionItem, writeSessionItem } from '../data/web-storage'

export { interpolateHexColor }

export const WHEEL_SECTOR_STAGGER_MS = 40
export const WHEEL_INTRO_DURATION_MS = 320
export const WHEEL_UPDATE_DURATION_MS = 300

const SESSION_INTRO_KEY = 'planui:balance-wheel-intro-played'
let memoryIntroPlayed = false

/**
 * Exact cubic-bezier(0.32, 0.72, 0, 1) easing matching --motion-sheet-ease.
 */
export function easeSheetCurve(t: number): number {
  const x = Math.max(0, Math.min(1, t))
  if (x === 0 || x === 1) return x
  const x1 = 0.32
  const y1 = 0.72
  const x2 = 0
  const y2 = 1

  // Newton-Raphson solve for parametric u where bezierX(u) = x
  let u = x
  for (let i = 0; i < 6; i++) {
    const inv = 1 - u
    const bx = 3 * inv * inv * u * x1 + 3 * inv * u * u * x2 + u * u * u
    const dbx = 3 * inv * inv * x1 + 6 * inv * u * (x2 - x1) + 3 * u * u * (1 - x2)
    if (Math.abs(dbx) < 1e-6) break
    u = Math.max(0, Math.min(1, u - (bx - x) / dbx))
  }
  const inv = 1 - u
  return 3 * inv * inv * u * y1 + 3 * inv * u * u * y2 + u * u * u
}

export function evaluateSectorIntroProgress(
  elapsedMs: number,
  index: number,
  staggerMs = WHEEL_SECTOR_STAGGER_MS,
  durationMs = WHEEL_INTRO_DURATION_MS,
): number {
  const local = elapsedMs - index * staggerMs
  if (local <= 0) return 0
  if (durationMs <= 0 || local >= durationMs) return 1
  return easeSheetCurve(local / durationMs)
}

export function interpolateNumber(from: number, to: number, t: number): number {
  const clamped = Math.max(0, Math.min(1, t))
  return from + (to - from) * clamped
}

export function hasWheelIntroPlayed(): boolean {
  if (memoryIntroPlayed) return true
  return migrateSessionItem(SESSION_INTRO_KEY, ['planner:balance-wheel-intro-played']) === '1'
}

export function markWheelIntroPlayed(): void {
  memoryIntroPlayed = true
  writeSessionItem(SESSION_INTRO_KEY, '1')
}
