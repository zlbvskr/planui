import type { BalanceAssessment, LifeArea } from './types'
import { instantCompare } from '../time/intervals'
import { DS_SCORE_SCALE } from '../ds/tokens'
import { getIntlLocale } from '../i18n'

export const SCORE_COLOR_SCALE = DS_SCORE_SCALE

export const UNASSESSED_SECTOR_FILL = '#121214'
export const UNASSESSED_SECTOR_STROKE = '#34343A'

export function scoreColor(score: number | null): string {
  if (score === null) return UNASSESSED_SECTOR_FILL
  const index = Math.max(1, Math.min(10, Math.round(score))) - 1
  return SCORE_COLOR_SCALE[index]!
}

export function scoreInkColor(score: number | null): string {
  if (score === null) return '#8A8A90'
  return '#0A0A0C'
}

export function activeSpheresSorted(spheres: readonly LifeArea[]): LifeArea[] {
  return spheres
    .filter(s => !s.archivedAt)
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
}

export function archivedSpheresSorted(spheres: readonly LifeArea[]): LifeArea[] {
  return spheres
    .filter(s => Boolean(s.archivedAt))
    .sort((a, b) => instantCompare(b.archivedAt!, a.archivedAt!) || a.name.localeCompare(b.name, getIntlLocale()) || a.id.localeCompare(b.id))
}

export function latestAssessmentsBySphere(entries: readonly BalanceAssessment[]): Map<string, BalanceAssessment> {
  const latest = new Map<string, BalanceAssessment>()
  for (const entry of entries) {
    const prev = latest.get(entry.sphereId)
    if (!prev) {
      latest.set(entry.sphereId, entry)
      continue
    }
    const cmp = instantCompare(entry.assessedAt, prev.assessedAt)
    if (cmp > 0 || (cmp === 0 && entry.id.localeCompare(prev.id) > 0)) {
      latest.set(entry.sphereId, entry)
    }
  }
  return latest
}

export function sphereAssessmentHistory(
  sphereId: string,
  entries: readonly BalanceAssessment[],
): BalanceAssessment[] {
  return entries
    .filter(e => e.sphereId === sphereId)
    .sort((a, b) => instantCompare(b.assessedAt, a.assessedAt) || b.id.localeCompare(a.id))
}

export function averageBalanceScore(
  spheres: readonly LifeArea[],
  latest: ReadonlyMap<string, BalanceAssessment>,
): number | null {
  let sum = 0
  let count = 0
  for (const sphere of spheres) {
    const entry = latest.get(sphere.id)
    if (entry) {
      sum += entry.score
      count += 1
    }
  }
  if (count === 0) return null
  return Math.round((sum / count) * 10) / 10
}

export type BalanceFocusItem = {
  sphere: LifeArea
  index: number
  score: number
  assessedAt: string
}

/**
 * Picks up to `limit` lowest-scored spheres (boost) and up to `limit` highest-scored spheres (keep).
 * Equal scores are tie-broken by older `assessedAt` first (rated longer ago surfaces first), then sphere order.
 * Avoids placing the same sphere in both rows when total rated spheres < limit * 2.
 */
export function balanceFocusLists(
  spheres: readonly LifeArea[],
  latest: ReadonlyMap<string, BalanceAssessment>,
  limit = 3,
): { boost: BalanceFocusItem[]; keep: BalanceFocusItem[] } {
  const rated: BalanceFocusItem[] = []
  spheres.forEach((sphere, idx) => {
    const entry = latest.get(sphere.id)
    if (entry) {
      rated.push({
        sphere,
        index: idx + 1,
        score: entry.score,
        assessedAt: entry.assessedAt,
      })
    }
  })

  if (rated.length === 0) return { boost: [], keep: [] }
  if (rated.length === 1) {
    return rated[0]!.score <= 5
      ? { boost: [rated[0]!], keep: [] }
      : { boost: [], keep: [rated[0]!] }
  }

  const byBoost = [...rated].sort(
    (a, b) => a.score - b.score || instantCompare(a.assessedAt, b.assessedAt) || a.index - b.index,
  )
  const byKeep = [...rated].sort(
    (a, b) => b.score - a.score || instantCompare(a.assessedAt, b.assessedAt) || a.index - b.index,
  )

  if (rated.length >= limit * 2) {
    return {
      boost: byBoost.slice(0, limit),
      keep: byKeep.slice(0, limit),
    }
  }

  const keepCount = Math.min(limit, Math.floor(rated.length / 2))
  const keep = byKeep.slice(0, keepCount)
  const keepIds = new Set(keep.map(item => item.sphere.id))
  const boost = byBoost.filter(item => !keepIds.has(item.sphere.id)).slice(0, limit)
  return { boost, keep }
}

/**
 * Marks which history entries (ordered newest-first) introduced a changed "10" description
 * compared to the chronologically previous entry.
 */
export function historyWithChangedTenDescriptions(
  historyDescending: readonly BalanceAssessment[],
): Array<{ entry: BalanceAssessment; showTenDescription: boolean }> {
  return historyDescending.map((entry, idx) => {
    const current = entry.tenDescriptionSnapshot.trim()
    if (!current) return { entry, showTenDescription: false }
    const prev = historyDescending[idx + 1]
    if (!prev) return { entry, showTenDescription: true }
    return {
      entry,
      showTenDescription: current !== prev.tenDescriptionSnapshot.trim(),
    }
  })
}

export type WheelSectorGeometry = {
  sphere: LifeArea
  index: number
  score: number | null
  assessment: BalanceAssessment | null
  fillColor: string
  inkColor: string
  startAngle: number
  endAngle: number
  midAngle: number
  isFullCircle: boolean
  outerPath: string
  valuePath: string
  labelX: number
  labelY: number
  scoreX: number
  scoreY: number
}

function polarToCartesian(cx: number, cy: number, radius: number, angleRad: number): [number, number] {
  return [cx + radius * Math.cos(angleRad), cy + radius * Math.sin(angleRad)]
}

export function ringSectorPath(
  cx: number,
  cy: number,
  innerRadius: number,
  outerRadius: number,
  startAngle: number,
  endAngle: number,
): string {
  // Trim both arcs and the radial edges, also while the sector grows from zero.
  const span = endAngle - startAngle
  const corner = Math.min(6, (outerRadius - innerRadius) * 0.45)
  const outerTrim = Math.min(corner, outerRadius * span * 0.24)
  const innerTrim = Math.min(corner, innerRadius * span * 0.24)
  const outerAngle = outerTrim / outerRadius
  const innerAngle = innerTrim / innerRadius
  const point = (radius: number, angle: number) => {
    const [x, y] = polarToCartesian(cx, cy, radius, angle)
    return `${x.toFixed(2)} ${y.toFixed(2)}`
  }
  return [
    `M ${point(outerRadius - outerTrim, startAngle)}`,
    `Q ${point(outerRadius, startAngle)} ${point(outerRadius, startAngle + outerAngle)}`,
    `A ${outerRadius} ${outerRadius} 0 ${span - 2 * outerAngle > Math.PI ? 1 : 0} 1 ${point(outerRadius, endAngle - outerAngle)}`,
    `Q ${point(outerRadius, endAngle)} ${point(outerRadius - outerTrim, endAngle)}`,
    `L ${point(innerRadius + innerTrim, endAngle)}`,
    `Q ${point(innerRadius, endAngle)} ${point(innerRadius, endAngle - innerAngle)}`,
    `A ${innerRadius} ${innerRadius} 0 ${span - 2 * innerAngle > Math.PI ? 1 : 0} 0 ${point(innerRadius, startAngle + innerAngle)}`,
    `Q ${point(innerRadius, startAngle)} ${point(innerRadius + innerTrim, startAngle)}`,
    'Z',
  ].join(' ')
}

export function fullRingPath(cx: number, cy: number, innerRadius: number, outerRadius: number): string {
  return [
    `M ${(cx + outerRadius).toFixed(2)} ${cy.toFixed(2)}`,
    `A ${outerRadius.toFixed(2)} ${outerRadius.toFixed(2)} 0 1 0 ${(cx - outerRadius).toFixed(2)} ${cy.toFixed(2)}`,
    `A ${outerRadius.toFixed(2)} ${outerRadius.toFixed(2)} 0 1 0 ${(cx + outerRadius).toFixed(2)} ${cy.toFixed(2)}`,
    `M ${(cx + innerRadius).toFixed(2)} ${cy.toFixed(2)}`,
    `A ${innerRadius.toFixed(2)} ${innerRadius.toFixed(2)} 0 1 1 ${(cx - innerRadius).toFixed(2)} ${cy.toFixed(2)}`,
    `A ${innerRadius.toFixed(2)} ${innerRadius.toFixed(2)} 0 1 1 ${(cx + innerRadius).toFixed(2)} ${cy.toFixed(2)}`,
  ].join(' ')
}

export function scoreRadius(score: number, innerRadius: number, outerRadius: number): number {
  const clamped = Math.max(1, Math.min(10, score))
  const span = outerRadius - innerRadius
  return innerRadius + span * (0.14 + 0.086 * clamped)
}

export function buildWheelSectors(
  spheres: readonly LifeArea[],
  latest: ReadonlyMap<string, BalanceAssessment>,
  cx = 170,
  cy = 170,
  innerRadius = 32,
  outerRadius = 132,
): WheelSectorGeometry[] {
  const count = spheres.length
  if (count === 0) return []
  const step = (Math.PI * 2) / count
  const gapRad = count > 1 ? Math.min(0.024, step * 0.06) : 0
  const labelRing = outerRadius + 18
  const scoreRing = innerRadius + (outerRadius - innerRadius) * 0.56

  return spheres.map((sphere, idx) => {
    const assessment = latest.get(sphere.id) ?? null
    const score = assessment?.score ?? null
    const rawStart = -Math.PI / 2 + idx * step
    const rawEnd = rawStart + step
    const startAngle = rawStart + gapRad / 2
    const endAngle = rawEnd - gapRad / 2
    const midAngle = (startAngle + endAngle) / 2
    const isFullCircle = count === 1
    const outerPath = isFullCircle
      ? fullRingPath(cx, cy, innerRadius, outerRadius)
      : ringSectorPath(cx, cy, innerRadius, outerRadius, startAngle, endAngle)
    const valueOuter = score !== null ? scoreRadius(score, innerRadius, outerRadius) : innerRadius
    const valuePath =
      score === null
        ? ''
        : isFullCircle
          ? fullRingPath(cx, cy, innerRadius, valueOuter)
          : ringSectorPath(cx, cy, innerRadius, valueOuter, startAngle, endAngle)
    const [labelX, labelY] = polarToCartesian(cx, cy, labelRing, isFullCircle ? -Math.PI / 2 : midAngle)
    const [scoreX, scoreY] = polarToCartesian(cx, cy, scoreRing, isFullCircle ? -Math.PI / 4 : midAngle)

    return {
      sphere,
      index: idx + 1,
      score,
      assessment,
      fillColor: scoreColor(score),
      inkColor: scoreInkColor(score),
      startAngle,
      endAngle,
      midAngle,
      isFullCircle,
      outerPath,
      valuePath,
      labelX,
      labelY,
      scoreX,
      scoreY,
    }
  })
}
