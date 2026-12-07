export type RgbTuple = readonly [number, number, number]

const FALLBACK_RGB: RgbTuple = [18, 18, 20]

export function parseHexRgb(hex: string): RgbTuple {
  const clean = hex.trim().replace(/^#/, '')
  if (clean.length === 3) {
    const r = parseInt(clean[0]! + clean[0]!, 16)
    const g = parseInt(clean[1]! + clean[1]!, 16)
    const b = parseInt(clean[2]! + clean[2]!, 16)
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return [r, g, b]
    }
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16)
    const g = parseInt(clean.slice(2, 4), 16)
    const b = parseInt(clean.slice(4, 6), 16)
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return [r, g, b]
    }
  }
  return FALLBACK_RGB
}

function toHexByte(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0')
    .toUpperCase()
}

export function rgbToHex(r: number, g: number, b: number): string {
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`
}

export function lerpRgbToHex(a: RgbTuple, b: RgbTuple, t: number): string {
  const clamped = Math.max(0, Math.min(1, t))
  return rgbToHex(
    a[0] + (b[0] - a[0]) * clamped,
    a[1] + (b[1] - a[1]) * clamped,
    a[2] + (b[2] - a[2]) * clamped,
  )
}

export function interpolateHexColor(fromHex: string, toHex: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t))
  if (clamped <= 0) return fromHex
  if (clamped >= 1) return toHex
  return lerpRgbToHex(parseHexRgb(fromHex), parseHexRgb(toHex), clamped)
}

function srgbToLinear(channel: number): number {
  const s = channel / 255
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}

function relativeLuminance([r, g, b]: RgbTuple): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b)
}

function contrastRatio(l1: number, l2: number): number {
  const hi = Math.max(l1, l2)
  const lo = Math.min(l1, l2)
  return (hi + 0.05) / (lo + 0.05)
}

const DARK_INK_HEX = '#0A0A0C'
const LIGHT_INK_HEX = '#FFFFFF'
const DARK_INK_LUM = relativeLuminance(parseHexRgb(DARK_INK_HEX))
const LIGHT_INK_LUM = relativeLuminance(parseHexRgb(LIGHT_INK_HEX))

/** Returns high-contrast dark or light ink for a given hex background color (maximizing WCAG ratio). */
export function contrastInkColor(bgHex: string): string {
  const lum = relativeLuminance(parseHexRgb(bgHex))
  return contrastRatio(lum, DARK_INK_LUM) >= contrastRatio(lum, LIGHT_INK_LUM)
    ? DARK_INK_HEX
    : LIGHT_INK_HEX
}
