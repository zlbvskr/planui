import { MASLOW_LEVELS } from '../domain/schemas'
import type { MaslowLevel, MaslowScores } from '../domain/types'
import { migrateSessionItem, writeSessionItem } from '../data/web-storage'

export const MASLOW_VIEWBOX = {
  width: 360,
  height: 272,
  cx: 180,
  apexY: 12,
  baseY: 260,
  baseHalfWidth: 166,
  tierGap: 5,
  apexHeight: 52,
  tierHeight: 44,
  cornerRadius: 9,
} as const

export const MASLOW_TONES: Record<MaslowLevel, string> = {
  selfActualization: '#9A86C0',
  esteem: '#8FA8C8',
  belonging: '#7FB0B0',
  safety: '#8FB89A',
  physiological: '#C4B48A',
}

export type Point = {
  readonly x: number
  readonly y: number
}

export type MaslowTierGeometry = {
  readonly level: MaslowLevel
  readonly index: number
  readonly tone: string
  readonly cx: number
  readonly yTop: number
  readonly yBot: number
  readonly height: number
  readonly halfTop: number
  readonly halfBot: number
  readonly labelY: number
  readonly outerPoints: readonly Point[]
  readonly outerPath: string
  readonly area: number
}

export type MaslowFrontierLine = {
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
}

export type MaslowEdgeFill = {
  readonly mode: 'empty' | 'split' | 'full'
  readonly progress: number
  readonly leftPolygon: readonly Point[]
  readonly rightPolygon: readonly Point[]
  readonly leftPath: string
  readonly rightPath: string
  readonly leftFrontier: MaslowFrontierLine | null
  readonly rightFrontier: MaslowFrontierLine | null
  readonly frontierOpacity: number
}

const OUTER_PAD = 2
const SESSION_INTRO_KEY = 'planui:maslow-pyramid-intro-played'
let memoryIntroPlayed = false

function fmt(value: number): string {
  return value.toFixed(2)
}

function halfWidthAt(y: number): number {
  const span = MASLOW_VIEWBOX.baseY - MASLOW_VIEWBOX.apexY
  const ratio = Math.max(0, Math.min(1, (y - MASLOW_VIEWBOX.apexY) / span))
  return MASLOW_VIEWBOX.baseHalfWidth * ratio
}

export function roundedPolygonPath(points: readonly Point[], radius: number): string {
  const n = points.length
  if (n < 3) return ''
  const commands: string[] = []

  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n]!
    const curr = points[i]!
    const next = points[(i + 1) % n]!

    const ux = prev.x - curr.x
    const uy = prev.y - curr.y
    const lu = Math.hypot(ux, uy)

    const vx = next.x - curr.x
    const vy = next.y - curr.y
    const lv = Math.hypot(vx, vy)

    const d = Math.min(radius, lu * 0.35, lv * 0.35)
    const ax = curr.x + (lu > 0 ? (ux / lu) * d : 0)
    const ay = curr.y + (lu > 0 ? (uy / lu) * d : 0)
    const bx = curr.x + (lv > 0 ? (vx / lv) * d : 0)
    const by = curr.y + (lv > 0 ? (vy / lv) * d : 0)

    commands.push(i === 0 ? `M ${fmt(ax)} ${fmt(ay)}` : `L ${fmt(ax)} ${fmt(ay)}`)
    commands.push(`Q ${fmt(curr.x)} ${fmt(curr.y)} ${fmt(bx)} ${fmt(by)}`)
  }

  commands.push('Z')
  return commands.join(' ')
}

export function buildMaslowTiers(): readonly MaslowTierGeometry[] {
  const { cx, apexY, tierGap, apexHeight, tierHeight, cornerRadius } = MASLOW_VIEWBOX
  let yCursor = apexY

  return MASLOW_LEVELS.map((level, index) => {
    const height = index === 0 ? apexHeight : tierHeight
    const yTop = yCursor
    const yBot = yTop + height
    yCursor = yBot + tierGap

    const halfTop = index === 0 ? 0 : halfWidthAt(yTop)
    const halfBot = halfWidthAt(yBot)

    const outerPoints: readonly Point[] =
      index === 0
        ? [
            { x: cx, y: yTop },
            { x: cx + halfBot, y: yBot },
            { x: cx - halfBot, y: yBot },
          ]
        : [
            { x: cx - halfTop, y: yTop },
            { x: cx + halfTop, y: yTop },
            { x: cx + halfBot, y: yBot },
            { x: cx - halfBot, y: yBot },
          ]

    return {
      level,
      index,
      tone: MASLOW_TONES[level],
      cx,
      yTop,
      yBot,
      height,
      halfTop,
      halfBot,
      labelY: index === 0 ? 47 : (yTop + yBot) / 2,
      outerPoints,
      outerPath: roundedPolygonPath(outerPoints, cornerRadius),
      area: (halfTop + halfBot) * height,
    }
  })
}

export function buildMaslowEdgeFill(tier: MaslowTierGeometry, rawProgress: number): MaslowEdgeFill {
  const progress = Math.max(0, Math.min(1, Number.isFinite(rawProgress) ? rawProgress : 0))

  if (progress <= 0.001) {
    return {
      mode: 'empty',
      progress: 0,
      leftPolygon: [],
      rightPolygon: [],
      leftPath: '',
      rightPath: '',
      leftFrontier: null,
      rightFrontier: null,
      frontierOpacity: 0,
    }
  }

  if (progress >= 0.999) {
    return {
      mode: 'full',
      progress: 1,
      leftPolygon: [],
      rightPolygon: [],
      leftPath: '',
      rightPath: '',
      leftFrontier: null,
      rightFrontier: null,
      frontierOpacity: 0,
    }
  }

  const remaining = 1 - progress
  const xInTopL = tier.cx - tier.halfTop * remaining
  const xInBotL = tier.cx - tier.halfBot * remaining
  const xInTopR = tier.cx + tier.halfTop * remaining
  const xInBotR = tier.cx + tier.halfBot * remaining

  const isApex = tier.halfTop === 0

  const leftPolygon: readonly Point[] = isApex
    ? [
        { x: tier.cx, y: tier.yTop },
        { x: xInBotL, y: tier.yBot },
        { x: tier.cx - tier.halfBot, y: tier.yBot },
      ]
    : [
        { x: tier.cx - tier.halfTop, y: tier.yTop },
        { x: xInTopL, y: tier.yTop },
        { x: xInBotL, y: tier.yBot },
        { x: tier.cx - tier.halfBot, y: tier.yBot },
      ]

  const rightPolygon: readonly Point[] = isApex
    ? [
        { x: tier.cx, y: tier.yTop },
        { x: tier.cx + tier.halfBot, y: tier.yBot },
        { x: xInBotR, y: tier.yBot },
      ]
    : [
        { x: xInTopR, y: tier.yTop },
        { x: tier.cx + tier.halfTop, y: tier.yTop },
        { x: tier.cx + tier.halfBot, y: tier.yBot },
        { x: xInBotR, y: tier.yBot },
      ]

  const leftPath = isApex
    ? `M ${fmt(tier.cx)} ${fmt(tier.yTop)} L ${fmt(xInBotL)} ${fmt(tier.yBot)} L ${fmt(tier.cx - tier.halfBot - OUTER_PAD)} ${fmt(tier.yBot)} Z`
    : `M ${fmt(tier.cx - tier.halfTop - OUTER_PAD)} ${fmt(tier.yTop)} L ${fmt(xInTopL)} ${fmt(tier.yTop)} L ${fmt(xInBotL)} ${fmt(tier.yBot)} L ${fmt(tier.cx - tier.halfBot - OUTER_PAD)} ${fmt(tier.yBot)} Z`

  const rightPath = isApex
    ? `M ${fmt(tier.cx)} ${fmt(tier.yTop)} L ${fmt(tier.cx + tier.halfBot + OUTER_PAD)} ${fmt(tier.yBot)} L ${fmt(xInBotR)} ${fmt(tier.yBot)} Z`
    : `M ${fmt(xInTopR)} ${fmt(tier.yTop)} L ${fmt(tier.cx + tier.halfTop + OUTER_PAD)} ${fmt(tier.yTop)} L ${fmt(tier.cx + tier.halfBot + OUTER_PAD)} ${fmt(tier.yBot)} L ${fmt(xInBotR)} ${fmt(tier.yBot)} Z`

  const frontierOpacity = Math.min(1, progress * 10, remaining * 10) * 0.9

  return {
    mode: 'split',
    progress,
    leftPolygon,
    rightPolygon,
    leftPath,
    rightPath,
    leftFrontier: { x1: xInTopL, y1: tier.yTop, x2: xInBotL, y2: tier.yBot },
    rightFrontier: { x1: xInTopR, y1: tier.yTop, x2: xInBotR, y2: tier.yBot },
    frontierOpacity,
  }
}

export function averageMaslowScore(scores: MaslowScores): number | null {
  let sum = 0
  let count = 0
  for (const level of MASLOW_LEVELS) {
    const value = scores[level]
    if (typeof value === 'number' && Number.isFinite(value)) {
      sum += value
      count += 1
    }
  }
  if (count === 0) return null
  return Math.round((sum / count) * 10) / 10
}

export function hasMaslowIntroPlayed(): boolean {
  if (memoryIntroPlayed) return true
  return migrateSessionItem(SESSION_INTRO_KEY, []) === '1'
}

export function markMaslowIntroPlayed(): void {
  memoryIntroPlayed = true
  writeSessionItem(SESSION_INTRO_KEY, '1')
}
