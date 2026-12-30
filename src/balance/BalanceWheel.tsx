import { useMemo, useRef, useState } from 'react'
import type { BalanceAssessment, LifeArea } from '../domain/types'
import {
  averageBalanceScore,
  buildWheelSectors,
  fullRingPath,
  ringSectorPath,
  scoreRadius,
} from '../domain/balance'

type WheelSectorLayout = ReturnType<typeof buildWheelSectors>[number]
import { gsap, useGSAP, GSAP_EASE, isReducedMotion } from '../ds/gsap'
import {
  hasWheelIntroPlayed,
  interpolateHexColor,
  markWheelIntroPlayed,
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

  const svgRef = useRef<SVGSVGElement>(null)
  const pathRefs = useRef(new Map<string, SVGPathElement>())
  const renderedVisualsRef = useRef<Record<string, SectorVisual>>({})
  const lastSignatureRef = useRef<string | null>(null)
  const avgTextRef = useRef<SVGTextElement>(null)
  const lastAvgRef = useRef(averageLabel)

  const buildSectorPath = (sector: WheelSectorLayout, radius: number): string => {
    if (radius <= innerRadius + 0.25) return ''
    return sector.isFullCircle
      ? fullRingPath(cx, cy, innerRadius, radius)
      : ringSectorPath(cx, cy, innerRadius, radius, sector.startAngle, sector.endAngle)
  }

  // Sector outward staggered intro (once per session, <=700ms) & rating update via direct SVG DOM mutation
  useGSAP(
    () => {
      if (sectors.length === 0) return
      // A remount can interrupt the intro before the SVG paths have been drawn.
      // The hook already tracks targetSignature and must restore those paths on setup.
      const isInitial = lastSignatureRef.current === null
      lastSignatureRef.current = targetSignature
      const reduced = isReducedMotion()

      const applyImmediate = (sector: WheelSectorLayout, target: SectorVisual) => {
        const path = pathRefs.current.get(sector.sphere.id)
        renderedVisualsRef.current[sector.sphere.id] = target
        if (!path) return
        path.setAttribute('d', buildSectorPath(sector, target.radius))
        path.setAttribute('fill', target.color)
        gsap.set(path, { opacity: 1 })
      }

      // Prune deleted spheres from visual snapshot
      const activeIds = new Set(sectors.map(s => s.sphere.id))
      for (const id of Object.keys(renderedVisualsRef.current)) {
        if (!activeIds.has(id)) delete renderedVisualsRef.current[id]
      }

      if (reduced) {
        markWheelIntroPlayed()
        for (const sector of sectors) {
          applyImmediate(sector, targetVisuals[sector.sphere.id]!)
        }
        if (avgTextRef.current) {
          gsap.set(avgTextRef.current, { opacity: 1, scale: 1 })
        }
        return
      }

      if (isInitial) {
        if (!hasWheelIntroPlayed()) {
          markWheelIntroPlayed()
          const stagger = Math.min(0.032, 0.22 / Math.max(1, sectors.length))
          sectors.forEach((sector, i) => {
            const target = targetVisuals[sector.sphere.id]!
            const path = pathRefs.current.get(sector.sphere.id)
            if (!path || target.radius <= innerRadius + 0.25) {
              applyImmediate(sector, target)
              return
            }
            path.setAttribute('d', '')
            path.setAttribute('fill', target.color)
            renderedVisualsRef.current[sector.sphere.id] = { radius: innerRadius, color: target.color }

            const proxy = { r: innerRadius }
            gsap.to(proxy, {
              r: target.radius,
              duration: 0.38,
              delay: i * stagger,
              ease: GSAP_EASE.out,
              overwrite: 'auto',
              onUpdate: () => {
                path.setAttribute('d', buildSectorPath(sector, proxy.r))
                renderedVisualsRef.current[sector.sphere.id] = { radius: proxy.r, color: target.color }
              },
              onComplete: () => {
                path.setAttribute('d', buildSectorPath(sector, target.radius))
                renderedVisualsRef.current[sector.sphere.id] = target
              },
            })
            gsap.fromTo(
              path,
              { opacity: 0 },
              { opacity: 1, duration: 0.26, delay: i * stagger, ease: GSAP_EASE.out, overwrite: false },
            )
          })

          if (avgTextRef.current) {
            gsap.fromTo(
              avgTextRef.current,
              { opacity: 0, scale: 0.9, svgOrigin: `${cx} ${cy}` },
              { opacity: 1, scale: 1, duration: 0.38, ease: GSAP_EASE.out, overwrite: 'auto' },
            )
          }
          return
        }

        for (const sector of sectors) {
          applyImmediate(sector, targetVisuals[sector.sphere.id]!)
        }
        return
      }

      // Subsequent rating or color change: smoothly interpolate changed sectors over 320ms
      for (const sector of sectors) {
        const target = targetVisuals[sector.sphere.id]!
        const prev = renderedVisualsRef.current[sector.sphere.id] ?? {
          radius: innerRadius,
          color: target.color,
        }
        const path = pathRefs.current.get(sector.sphere.id)
        if (!path) {
          renderedVisualsRef.current[sector.sphere.id] = target
          continue
        }
        if (Math.abs(prev.radius - target.radius) <= 0.25 && prev.color === target.color) {
          applyImmediate(sector, target)
          continue
        }

        gsap.set(path, { opacity: 1 })
        const proxy = { p: 0 }
        gsap.to(proxy, {
          p: 1,
          duration: 0.32,
          ease: GSAP_EASE.out,
          overwrite: 'auto',
          onUpdate: () => {
            const radius = prev.radius + (target.radius - prev.radius) * proxy.p
            const color = interpolateHexColor(prev.color, target.color, proxy.p)
            path.setAttribute('d', buildSectorPath(sector, radius))
            path.setAttribute('fill', color)
            renderedVisualsRef.current[sector.sphere.id] = { radius, color }
          },
          onComplete: () => {
            path.setAttribute('d', buildSectorPath(sector, target.radius))
            path.setAttribute('fill', target.color)
            renderedVisualsRef.current[sector.sphere.id] = target
          },
        })
      }
    },
    { dependencies: [targetSignature], scope: svgRef },
  )

  // Center average pulse only when average readout changes
  useGSAP(
    () => {
      const el = avgTextRef.current
      if (lastAvgRef.current === averageLabel) return
      lastAvgRef.current = averageLabel
      if (!el || isReducedMotion()) return

      gsap.fromTo(
        el,
        { opacity: 0.45, scale: 0.92, svgOrigin: `${cx} ${cy}` },
        { opacity: 1, scale: 1, duration: 0.24, ease: GSAP_EASE.out, overwrite: 'auto' },
      )
    },
    { dependencies: [averageLabel], scope: svgRef },
  )

  const [previewId, setPreviewId] = useState<string | null>(null)
  const preview = sectors.find(sector => sector.sphere.id === (selectedSphereId ?? previewId))

  function openSphere(id: string) {
    setPreviewId(null)
    onSelect(id)
  }

  return (
    <div className="balance-wheel-wrap">
      <svg
        ref={svgRef}
        className="balance-wheel-svg"
        viewBox="0 0 340 340"
        role="group"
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
          const isSelected = sector.sphere.id === preview?.sphere.id
          const isUnrated = sector.score === null
          const label = `${sector.index}. ${sector.sphere.name}, ${
            sector.score !== null ? t('balance.scoreOutOfTen', { score: sector.score }) : t('balance.unassessed')
          }`

          return (
            <g
              key={sector.sphere.id}
              className="balance-sector-hit"
              role="button"
              tabIndex={0}
              aria-label={label}
              data-sphere-id={sector.sphere.id}
              data-score={sector.score === null ? 'unassessed' : String(sector.score)}
              aria-haspopup="dialog"
              onPointerMove={event => {
                if (!selectedSphereId && event.pointerType === 'mouse') setPreviewId(sector.sphere.id)
              }}
              onPointerLeave={() => setPreviewId(null)}
              onFocus={event => {
                if (event.currentTarget.matches(':focus-visible')) setPreviewId(sector.sphere.id)
              }}
              onBlur={() => setPreviewId(null)}
              onClick={() => openSphere(sector.sphere.id)}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  openSphere(sector.sphere.id)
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

              {/* Score-scaled colored sector (GSAP-driven radius + color) */}
              <path
                ref={node => {
                  if (node) pathRefs.current.set(sector.sphere.id, node)
                  else pathRefs.current.delete(sector.sphere.id)
                }}
                fillOpacity={0.92}
                stroke={isSelected ? 'var(--ds-text)' : 'var(--ds-bg)'}
                strokeWidth={isSelected ? 1.5 : 1.25}
              />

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
        <text
          ref={avgTextRef}
          x={cx}
          y={cy}
          textAnchor="middle"
          dominantBaseline="central"
          fill="var(--ds-text)"
          fontSize="20"
          fontWeight="500"
          style={{ fontFamily: 'var(--ds-font-display)' }}
          className="ds-num ds-t-editorial"
          pointerEvents="none"
        >
          {averageLabel}
        </text>
      </svg>
      <p className="balance-wheel-caption ds-t-meta">
        {preview ? <>
          <span className="data-dot" style={{ background: preview.sphere.color }} />
          <strong>№ {preview.index} · {preview.sphere.name}</strong>
          <span className="ds-num">{preview.score === null ? t('balance.unassessed') : t('balance.scoreOutOfTen', { score: preview.score })}</span>
        </> : t('balance.selectSector')}
      </p>
    </div>
  )
}
