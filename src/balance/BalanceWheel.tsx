import { useEffect, useMemo, useRef, useState } from 'react'
import type { BalanceAssessment, LifeArea } from '../domain/types'
import {
  averageBalanceScore,
  buildWheelSectors,
  fullRingPath,
  ringSectorPath,
  scoreRadius,
} from '../domain/balance'
import { MOTION, prefersReducedMotion } from '../ds/motion'
import {
  easeSheetCurve,
  evaluateSectorIntroProgress,
  hasWheelIntroPlayed,
  interpolateHexColor,
  interpolateNumber,
  markWheelIntroPlayed,
  WHEEL_INTRO_DURATION_MS,
  WHEEL_SECTOR_STAGGER_MS,
  WHEEL_UPDATE_DURATION_MS,
} from './wheelAnimation'
import { formatNumber, t, useLocale } from '../i18n'

interface SectorVisual {
  readonly radius: number
  readonly color: string
}

export function BalanceWheel({
  spheres,
  latestBySphere,
  selectedSphereId,
  onSelect,
}: {
  spheres: readonly LifeArea[]
  latestBySphere: ReadonlyMap<string, BalanceAssessment>
  selectedSphereId: string | null
  onSelect: (sphereId: string) => void
}) {
  const locale = useLocale()
  const cx = 170
  const cy = 170
  const innerRadius = 32
  const outerRadius = 132

  const sectors = useMemo(
    () => buildWheelSectors(spheres, latestBySphere, cx, cy, innerRadius, outerRadius),
    [spheres, latestBySphere],
  )
  const average = useMemo(
    () => averageBalanceScore(spheres, latestBySphere),
    [spheres, latestBySphere],
  )
  const averageLabel = average !== null
    ? formatNumber(average, { minimumFractionDigits: 1, maximumFractionDigits: 1 }, locale)
    : '–'

  const targetVisuals = useMemo(() => {
    const map: Record<string, SectorVisual> = {}
    for (const s of sectors) {
      map[s.sphere.id] = {
        radius: s.score !== null ? scoreRadius(s.score, innerRadius, outerRadius) : innerRadius,
        color: s.sphere.color,
      }
    }
    return map
  }, [sectors])

  const targetSignature = useMemo(
    () =>
      sectors
        .map(s => `${s.sphere.id}:${s.score ?? 'x'}:${s.sphere.color}`)
        .join('|'),
    [sectors],
  )

  const [renderedVisuals, setRenderedVisuals] = useState<Record<string, SectorVisual>>(() => {
    if (!hasWheelIntroPlayed() && !prefersReducedMotion() && sectors.length > 0) {
      const initial: Record<string, SectorVisual> = {}
      for (const s of sectors) {
        initial[s.sphere.id] = { radius: innerRadius, color: s.sphere.color }
      }
      return initial
    }
    return targetVisuals
  })

  const renderedRef = useRef<Record<string, SectorVisual>>(renderedVisuals)
  renderedRef.current = renderedVisuals
  const rafRef = useRef(0)
  const didInitRef = useRef(false)

  // Center average score crossfade
  const [prevAverageLabel, setPrevAverageLabel] = useState<string | null>(null)
  const [avgKey, setAvgKey] = useState(0)
  const lastAvgRef = useRef(averageLabel)
  const avgTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (averageLabel === lastAvgRef.current) return
    const prev = lastAvgRef.current
    lastAvgRef.current = averageLabel
    if (avgTimerRef.current !== null) {
      window.clearTimeout(avgTimerRef.current)
      avgTimerRef.current = null
    }
    if (prefersReducedMotion()) {
      setPrevAverageLabel(null)
      return
    }
    setPrevAverageLabel(prev)
    setAvgKey(k => k + 1)
    avgTimerRef.current = window.setTimeout(() => {
      avgTimerRef.current = null
      setPrevAverageLabel(null)
    }, MOTION.small.openMs + 20)
  }, [averageLabel])

  useEffect(() => {
    return () => {
      if (avgTimerRef.current !== null) {
        window.clearTimeout(avgTimerRef.current)
        avgTimerRef.current = null
      }
    }
  }, [])

  // Sector outward staggered intro (once per session) & 300ms radius+color update animation
  useEffect(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }

    if (sectors.length === 0) return

    if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
      didInitRef.current = true
      markWheelIntroPlayed()
      setRenderedVisuals(targetVisuals)
      return
    }

    if (!didInitRef.current) {
      didInitRef.current = true
      if (!hasWheelIntroPlayed()) {
        markWheelIntroPlayed()
        const start = performance.now()
        const totalDuration =
          (sectors.length - 1) * WHEEL_SECTOR_STAGGER_MS + WHEEL_INTRO_DURATION_MS

        const tickIntro = (now: number) => {
          const elapsed = now - start
          const next: Record<string, SectorVisual> = {}
          for (let i = 0; i < sectors.length; i++) {
            const s = sectors[i]!
            const target = targetVisuals[s.sphere.id]!
            const p = evaluateSectorIntroProgress(
              elapsed,
              i,
              WHEEL_SECTOR_STAGGER_MS,
              WHEEL_INTRO_DURATION_MS,
            )
            next[s.sphere.id] = {
              radius: interpolateNumber(innerRadius, target.radius, p),
              color: target.color,
            }
          }
          setRenderedVisuals(next)
          if (elapsed < totalDuration) {
            rafRef.current = requestAnimationFrame(tickIntro)
          } else {
            rafRef.current = 0
            setRenderedVisuals(targetVisuals)
          }
        }

        rafRef.current = requestAnimationFrame(tickIntro)
        return () => {
          if (rafRef.current) {
            cancelAnimationFrame(rafRef.current)
            rafRef.current = 0
          }
        }
      }
      setRenderedVisuals(targetVisuals)
      return
    }

    // Subsequent update: smoothly interpolate changed sectors' radius and color over 300ms
    const fromSnapshot: Record<string, SectorVisual> = {}
    let hasDelta = false
    for (const s of sectors) {
      const target = targetVisuals[s.sphere.id]!
      const prev = renderedRef.current[s.sphere.id] ?? {
        radius: innerRadius,
        color: target.color,
      }
      fromSnapshot[s.sphere.id] = prev
      if (Math.abs(prev.radius - target.radius) > 0.25 || prev.color !== target.color) {
        hasDelta = true
      }
    }

    if (!hasDelta) {
      setRenderedVisuals(targetVisuals)
      return
    }

    const start = performance.now()
    const tickUpdate = (now: number) => {
      const rawT = Math.min(1, Math.max(0, (now - start) / WHEEL_UPDATE_DURATION_MS))
      const eased = easeSheetCurve(rawT)
      const next: Record<string, SectorVisual> = {}
      for (const s of sectors) {
        const from = fromSnapshot[s.sphere.id]!
        const target = targetVisuals[s.sphere.id]!
        next[s.sphere.id] = {
          radius: interpolateNumber(from.radius, target.radius, eased),
          color: interpolateHexColor(from.color, target.color, eased),
        }
      }
      setRenderedVisuals(next)
      if (rawT < 1) {
        rafRef.current = requestAnimationFrame(tickUpdate)
      } else {
        rafRef.current = 0
        setRenderedVisuals(targetVisuals)
      }
    }

    rafRef.current = requestAnimationFrame(tickUpdate)
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
    }
  }, [targetSignature])

  return (
    <div className="balance-wheel-wrap">
      <svg
        className="balance-wheel-svg"
        viewBox="0 0 340 340"
        role="img"
        aria-label={
          average !== null
            ? t('balance.wheelAriaWithAvg', { count: spheres.length, avg: averageLabel })
            : t('balance.wheelAria', { count: spheres.length })
        }
      >
        {/* Archival compass guide circles at 2.5, 5, 7.5, and 10 */}
        <circle
          cx={cx}
          cy={cy}
          r={scoreRadius(2.5, innerRadius, outerRadius)}
          fill="none"
          stroke="var(--ds-line)"
          strokeOpacity={0.38}
          strokeWidth={0.75}
          strokeDasharray="2 4"
          pointerEvents="none"
        />
        <circle
          cx={cx}
          cy={cy}
          r={scoreRadius(5, innerRadius, outerRadius)}
          fill="none"
          stroke="var(--ds-line)"
          strokeOpacity={0.7}
          strokeWidth={1}
          pointerEvents="none"
        />
        <circle
          cx={cx}
          cy={cy}
          r={scoreRadius(7.5, innerRadius, outerRadius)}
          fill="none"
          stroke="var(--ds-line)"
          strokeOpacity={0.38}
          strokeWidth={0.75}
          strokeDasharray="2 4"
          pointerEvents="none"
        />
        <circle
          cx={cx}
          cy={cy}
          r={outerRadius}
          fill="none"
          stroke="var(--ds-line-strong)"
          strokeOpacity={0.5}
          strokeWidth={1}
          pointerEvents="none"
        />

        {sectors.map(sector => {
          const isSelected = sector.sphere.id === selectedSphereId
          const isUnrated = sector.score === null
          const label = `${sector.index}. ${sector.sphere.name}, ${
            sector.score !== null ? t('balance.scoreOutOfTen', { score: sector.score }) : t('balance.unassessed')
          }`
          const visual = renderedVisuals[sector.sphere.id] ?? targetVisuals[sector.sphere.id]
          const currentRadius = visual ? visual.radius : innerRadius
          const currentColor = visual ? visual.color : sector.sphere.color
          const animatedPath =
            currentRadius > innerRadius + 0.25
              ? sector.isFullCircle
                ? fullRingPath(cx, cy, innerRadius, currentRadius)
                : ringSectorPath(cx, cy, innerRadius, currentRadius, sector.startAngle, sector.endAngle)
              : ''

          return (
            <g
              key={sector.sphere.id}
              className="balance-sector-hit"
              role="button"
              tabIndex={0}
              aria-label={label}
              data-sphere-id={sector.sphere.id}
              data-score={sector.score === null ? 'unassessed' : String(sector.score)}
              onClick={() => onSelect(sector.sphere.id)}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onSelect(sector.sphere.id)
                }
              }}
            >
              {/* Full-sector hit target with thin solid border */}
              <path
                d={sector.outerPath}
                fill={isUnrated ? 'var(--ds-unassessed-fill)' : 'transparent'}
                fillOpacity={isUnrated ? 0.5 : 0}
                stroke={
                  isSelected
                    ? 'var(--ds-text)'
                    : 'var(--ds-line)'
                }
                strokeOpacity={isSelected ? 0.9 : 0.65}
                strokeWidth={isSelected ? 1.5 : 1}
              />

              {/* Score-scaled colored sector (animated outward on first session mount & 300ms on score change) */}
              {animatedPath && (
                <path
                  d={animatedPath}
                  fill={currentColor}
                  fillOpacity={0.92}
                  stroke={isSelected ? 'var(--ds-text)' : 'var(--ds-bg)'}
                  strokeWidth={isSelected ? 1.5 : 1.25}
                />
              )}

              {/* Sphere number around the outer edge */}
              <text
                x={sector.labelX}
                y={sector.labelY}
                textAnchor="middle"
                dominantBaseline="central"
                fill={isSelected ? 'var(--ds-text)' : 'var(--ds-meta)'}
                fontSize={spheres.length > 13 ? '12' : '13'}
                fontWeight="400"
                className="ds-num"
              >
                {sector.index}
              </text>
            </g>
          )
        })}

        {/* Center circle with average score */}
        <circle
          cx={cx}
          cy={cy}
          r={innerRadius}
          fill="var(--ds-card)"
          stroke="var(--ds-line-strong)"
          strokeWidth={1}
          pointerEvents="none"
        />
        <circle
          cx={cx}
          cy={cy}
          r={innerRadius - 3}
          fill="none"
          stroke="var(--ds-line)"
          strokeOpacity={0.55}
          strokeWidth={0.75}
          pointerEvents="none"
        />
        {prevAverageLabel !== null && (
          <text
            key={`avg-out-${avgKey}`}
            x={cx}
            y={cy}
            textAnchor="middle"
            dominantBaseline="central"
            fill="var(--ds-text)"
            fontSize="20"
            fontWeight="500"
            style={{ fontFamily: 'var(--ds-font-display)' }}
            className="ds-num ds-t-editorial balance-wheel-avg-out"
            pointerEvents="none"
            aria-hidden="true"
          >
            {prevAverageLabel}
          </text>
        )}
        <text
          key={`avg-in-${avgKey}`}
          x={cx}
          y={cy}
          textAnchor="middle"
          dominantBaseline="central"
          fill="var(--ds-text)"
          fontSize="20"
          fontWeight="500"
          style={{ fontFamily: 'var(--ds-font-display)' }}
          className={`ds-num ds-t-editorial ${prevAverageLabel !== null ? 'balance-wheel-avg-in' : ''}`.trim()}
          pointerEvents="none"
        >
          {averageLabel}
        </text>
      </svg>
    </div>
  )
}
