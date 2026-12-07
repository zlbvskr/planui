import { lerpRgbToHex, parseHexRgb } from './color'
import type { TranslationKey } from '../i18n'

export interface DsAccent {
  readonly hex: string
  readonly nameKey: TranslationKey
}

export const DS_ACCENTS = [
  { hex: '#C4B48A', nameKey: 'accent.sand' },
  { hex: '#8FA8C8', nameKey: 'accent.steel' },
  { hex: '#9A86C0', nameKey: 'accent.lavender' },
  { hex: '#C79AA0', nameKey: 'accent.rose' },
  { hex: '#C98A72', nameKey: 'accent.terracotta' },
  { hex: '#7FB0B0', nameKey: 'accent.teal' },
  { hex: '#8FB89A', nameKey: 'accent.sage' },
  { hex: '#A8A8AE', nameKey: 'accent.graphite' },
] as const satisfies readonly DsAccent[]

export const DS_SHIFT_COLORS = {
  day: '#8FB89A',
  evening: '#8FA8C8',
  night: '#9A86C0',
} as const

export const DS_ACCENT_HEXES: readonly string[] = DS_ACCENTS.map(a => a.hex)

export const DS_SCORE_STOPS = ['#D96B5F', '#D6B65A', '#6FBF73'] as const

const STOP_LOW = parseHexRgb(DS_SCORE_STOPS[0])
const STOP_MID = parseHexRgb(DS_SCORE_STOPS[1])
const STOP_HIGH = parseHexRgb(DS_SCORE_STOPS[2])

/**
 * Smooth muted gradient for balance scores 1..10:
 * #D96B5F (1) -> #D6B65A (5.5) -> #6FBF73 (10)
 */
export function interpolateScoreColor(score: number): string {
  const clamped = Math.max(1, Math.min(10, score))
  const t = (clamped - 1) / 9
  if (t <= 0.5) {
    return lerpRgbToHex(STOP_LOW, STOP_MID, t * 2)
  }
  return lerpRgbToHex(STOP_MID, STOP_HIGH, (t - 0.5) * 2)
}

export const DS_SCORE_SCALE: readonly string[] = Array.from({ length: 10 }, (_, idx) =>
  interpolateScoreColor(idx + 1),
)
