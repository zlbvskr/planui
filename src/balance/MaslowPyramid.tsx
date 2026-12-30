import { useId, useMemo, useRef, useState } from 'react'
import type { PlannerCommands } from '../data/commands'
import { attempt } from '../data/errors'
import { MASLOW_LEVELS } from '../domain/schemas'
import type { MaslowLevel, MaslowScores } from '../domain/types'
import { contrastInkColor } from '../ds/color'
import { DsBottomSheet, DsButton, DsPrimaryButton, DsScoreSlider } from '../ds/components'
import { gsap, useGSAP, GSAP_EASE, isReducedMotion } from '../ds/gsap'
import { formatNumber, t, useLocale } from '../i18n'
import {
  MASLOW_VIEWBOX,
  averageMaslowScore,
  buildMaslowEdgeFill,
  buildMaslowTiers,
  hasMaslowIntroPlayed,
  markMaslowIntroPlayed,
  type MaslowTierGeometry,
} from './maslowGeometry'

const MASLOW_TIERS = buildMaslowTiers()

interface TierElements {
  leftPath: SVGPathElement | null
  rightPath: SVGPathElement | null
  fullRect: SVGRectElement | null
  leftFrontier: SVGLineElement | null
  rightFrontier: SVGLineElement | null
}

function setFrontierAttrs(el: SVGLineElement | null, line: { x1: number; y1: number; x2: number; y2: number } | null, opacity: number) {
  if (!el) return
  if (!line || opacity <= 0.001) {
    el.setAttribute('opacity', '0')
    return
  }
  el.setAttribute('x1', line.x1.toFixed(2))
  el.setAttribute('y1', line.y1.toFixed(2))
  el.setAttribute('x2', line.x2.toFixed(2))
  el.setAttribute('y2', line.y2.toFixed(2))
  el.setAttribute('opacity', opacity.toFixed(3))
}

function applyTierFill(els: TierElements | undefined, tier: MaslowTierGeometry, progress: number) {
  if (!els) return
  const fill = buildMaslowEdgeFill(tier, progress)

  if (fill.mode === 'empty') {
    els.leftPath?.setAttribute('d', '')
    els.rightPath?.setAttribute('d', '')
    els.fullRect?.setAttribute('opacity', '0')
    setFrontierAttrs(els.leftFrontier, null, 0)
    setFrontierAttrs(els.rightFrontier, null, 0)
    return
  }

  if (fill.mode === 'full') {
    els.leftPath?.setAttribute('d', '')
    els.rightPath?.setAttribute('d', '')
    els.fullRect?.setAttribute('opacity', '1')
    setFrontierAttrs(els.leftFrontier, null, 0)
    setFrontierAttrs(els.rightFrontier, null, 0)
    return
  }

  els.fullRect?.setAttribute('opacity', '0')
  els.leftPath?.setAttribute('d', fill.leftPath)
  els.rightPath?.setAttribute('d', fill.rightPath)
  setFrontierAttrs(els.leftFrontier, fill.leftFrontier, fill.frontierOpacity)
  setFrontierAttrs(els.rightFrontier, fill.rightFrontier, fill.frontierOpacity)
}

function MaslowRatingSheet({
  level,
  score,
  commands,
  onClose,
}: {
  level: MaslowLevel
  score: number | undefined
  commands: PlannerCommands
  onClose: () => void
}) {
  const [draft, setDraft] = useState(score ?? 5)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(value: number | null) {
    setBusy(true)
    setError('')
    const result = await attempt(() => commands.assessMaslow(level, value))
    if (result.ok) onClose()
    else {
      setError(result.error.message)
      setBusy(false)
    }
  }

  return (
    <DsBottomSheet
      open
      title={t(`balance.maslow.${level}`)}
      dirty={draft !== (score ?? 5)}
      onClose={() => { if (!busy) onClose() }}
      footer={
        <DsPrimaryButton disabled={busy} onClick={() => void save(draft)}>
          {t(busy ? 'common.saving' : 'common.save')}
        </DsPrimaryButton>
      }
    >
      <div className="balance-sheet-form">
        <p className="ds-t-body">{t(`balance.maslow.prompt.${level}`)}</p>
        <DsScoreSlider label={t('balance.maslow.rating')} value={draft} onChange={setDraft} />
        {score !== undefined && (
          <DsButton variant="secondary" disabled={busy} onClick={() => void save(null)}>
            {t('balance.maslow.clear')}
          </DsButton>
        )}
        {error && <p className="ds-field-error" role="alert">{error}</p>}
      </div>
    </DsBottomSheet>
  )
}

export function MaslowPyramid({
  commands,
  scores,
}: {
  commands: PlannerCommands
  scores: MaslowScores
}) {
  const locale = useLocale()
  const titleId = useId()
  const idPrefix = useId()
  const svgRef = useRef<SVGSVGElement>(null)
  const tierRefs = useRef<Partial<Record<MaslowLevel, TierElements>>>({})
  const renderedProgressRef = useRef<Partial<Record<MaslowLevel, number>>>({})
  const lastSignatureRef = useRef<string | null>(null)
  const [selected, setSelected] = useState<MaslowLevel | null>(null)
  const [activeLevel, setActiveLevel] = useState<MaslowLevel | null>(null)

  const average = useMemo(() => averageMaslowScore(scores), [scores])
  const averageLabel =
    average !== null
      ? formatNumber(average, { minimumFractionDigits: 1, maximumFractionDigits: 1 }, locale)
      : ''

  const targetSignature = useMemo(
    () => MASLOW_LEVELS.map(level => `${level}:${scores[level] ?? 'x'}`).join('|'),
    [scores],
  )

  const getTierElements = (level: MaslowLevel): TierElements => {
    let entry = tierRefs.current[level]
    if (!entry) {
      entry = { leftPath: null, rightPath: null, fullRect: null, leftFrontier: null, rightFrontier: null }
      tierRefs.current[level] = entry
    }
    return entry
  }

  useGSAP(
    () => {
      const isInitial = lastSignatureRef.current === null
      lastSignatureRef.current = targetSignature
      const reduced = isReducedMotion()

      const setImmediate = (tier: MaslowTierGeometry, target: number) => {
        renderedProgressRef.current[tier.level] = target
        applyTierFill(tierRefs.current[tier.level], tier, target)
      }

      if (reduced) {
        markMaslowIntroPlayed()
        for (const tier of MASLOW_TIERS) {
          setImmediate(tier, (scores[tier.level] ?? 0) / 10)
        }
        return
      }

      if (isInitial) {
        if (!hasMaslowIntroPlayed()) {
          markMaslowIntroPlayed()
          for (const tier of MASLOW_TIERS) {
            const target = (scores[tier.level] ?? 0) / 10
            if (target <= 0.001) {
              setImmediate(tier, 0)
              continue
            }
            renderedProgressRef.current[tier.level] = 0
            applyTierFill(tierRefs.current[tier.level], tier, 0)

            const proxy = { p: 0 }
            gsap.to(proxy, {
              p: target,
              duration: 0.42,
              delay: (MASLOW_TIERS.length - 1 - tier.index) * 0.045,
              ease: GSAP_EASE.out,
              overwrite: 'auto',
              onUpdate: () => {
                renderedProgressRef.current[tier.level] = proxy.p
                applyTierFill(tierRefs.current[tier.level], tier, proxy.p)
              },
              onComplete: () => {
                setImmediate(tier, target)
              },
            })
          }
          return
        }

        for (const tier of MASLOW_TIERS) {
          setImmediate(tier, (scores[tier.level] ?? 0) / 10)
        }
        return
      }

      for (const tier of MASLOW_TIERS) {
        const target = (scores[tier.level] ?? 0) / 10
        const prev = renderedProgressRef.current[tier.level] ?? 0
        if (Math.abs(prev - target) <= 0.001) {
          setImmediate(tier, target)
          continue
        }

        const proxy = { p: prev }
        gsap.to(proxy, {
          p: target,
          duration: 0.34,
          ease: GSAP_EASE.out,
          overwrite: 'auto',
          onUpdate: () => {
            renderedProgressRef.current[tier.level] = proxy.p
            applyTierFill(tierRefs.current[tier.level], tier, proxy.p)
          },
          onComplete: () => {
            setImmediate(tier, target)
          },
        })
      }
    },
    { dependencies: [targetSignature], scope: svgRef },
  )

  const { width, height, cx, apexY, baseY, baseHalfWidth } = MASLOW_VIEWBOX
  const sheenId = `${idPrefix}-sheen`

  return (
    <section className="ds-card balance-pyramid" aria-labelledby={titleId}>
      <div className="maslow-head">
        <h2 className="ds-t-editorial maslow-title" id={titleId}>{t('balance.maslow.title')}</h2>
        {average !== null && (
          <span
            className="maslow-average ds-t-editorial ds-num"
            aria-label={t('balance.scoreOutOfTen', { score: averageLabel })}
          >
            {averageLabel}
            <span className="maslow-average-denom" aria-hidden="true">/10</span>
          </span>
        )}
      </div>

      <div className="maslow-body">
        <div className="maslow-figure">
          <svg
            ref={svgRef}
            className="maslow-svg"
            viewBox={`0 0 ${width} ${height}`}
            aria-hidden="true"
          >
            <defs>
              {MASLOW_TIERS.map(tier => {
                const clipId = `${idPrefix}-clip-${tier.level}`
                const gradId = `${idPrefix}-grad-${tier.level}`
                return (
                  <g key={tier.level}>
                    <clipPath id={clipId}>
                      <path d={tier.outerPath} />
                    </clipPath>
                    <linearGradient
                      id={gradId}
                      data-level={tier.level}
                      gradientUnits="userSpaceOnUse"
                      x1={tier.cx - tier.halfBot}
                      y1="0"
                      x2={tier.cx + tier.halfBot}
                      y2="0"
                    >
                      <stop offset="0%" className="maslow-stop-edge" />
                      <stop offset="42%" className="maslow-stop-inner" />
                      <stop offset="58%" className="maslow-stop-inner" />
                      <stop offset="100%" className="maslow-stop-edge" />
                    </linearGradient>
                  </g>
                )
              })}
              <linearGradient id={sheenId} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" className="maslow-sheen-top" />
                <stop offset="38%" stopColor="transparent" stopOpacity="0" />
                <stop offset="100%" className="maslow-sheen-bot" />
              </linearGradient>
            </defs>

            {/* Archival drafting axis and foundation rule */}
            <line
              x1={cx}
              y1={apexY - 7}
              x2={cx}
              y2={baseY + 7}
              className="maslow-axis"
              pointerEvents="none"
            />
            <g className="maslow-baseline" pointerEvents="none">
              <line x1={cx - baseHalfWidth} y1={baseY + 6} x2={cx + baseHalfWidth} y2={baseY + 6} />
              <line x1={cx - baseHalfWidth} y1={baseY + 4} x2={cx - baseHalfWidth} y2={baseY + 8} />
              <line x1={cx} y1={baseY + 4} x2={cx} y2={baseY + 8} />
              <line x1={cx + baseHalfWidth} y1={baseY + 4} x2={cx + baseHalfWidth} y2={baseY + 8} />
            </g>

            {MASLOW_TIERS.map(tier => {
              const score = scores[tier.level]
              const clipId = `${idPrefix}-clip-${tier.level}`
              const gradId = `${idPrefix}-grad-${tier.level}`
              const pillW = tier.index === 0 ? 25 : 28
              const pillH = tier.index === 0 ? 17 : 18
              const isActive = activeLevel === tier.level

              return (
                <g
                  key={tier.level}
                  className="maslow-tier"
                  data-level={tier.level}
                  data-rated={score !== undefined ? 'true' : undefined}
                  data-active={isActive ? 'true' : undefined}
                  onPointerEnter={() => setActiveLevel(tier.level)}
                  onPointerLeave={() => setActiveLevel(curr => (curr === tier.level ? null : curr))}
                  onClick={() => setSelected(tier.level)}
                >
                  <path d={tier.outerPath} className="maslow-tier-chamber" />
                  <g clipPath={`url(#${clipId})`} pointerEvents="none">
                    <path
                      ref={node => { getTierElements(tier.level).leftPath = node }}
                      className="maslow-tier-fill"
                      fill={`url(#${gradId})`}
                    />
                    <path
                      ref={node => { getTierElements(tier.level).rightPath = node }}
                      className="maslow-tier-fill"
                      fill={`url(#${gradId})`}
                    />
                    <rect
                      ref={node => { getTierElements(tier.level).fullRect = node }}
                      x={tier.cx - tier.halfBot - 2}
                      y={tier.yTop - 1}
                      width={tier.halfBot * 2 + 4}
                      height={tier.height + 2}
                      className="maslow-tier-fill"
                      fill={`url(#${gradId})`}
                      opacity={0}
                    />
                    <rect
                      x={tier.cx - tier.halfBot - 2}
                      y={tier.yTop - 1}
                      width={tier.halfBot * 2 + 4}
                      height={tier.height + 2}
                      fill={`url(#${sheenId})`}
                    />
                    <line
                      ref={node => { getTierElements(tier.level).leftFrontier = node }}
                      className="maslow-tier-frontier"
                      opacity={0}
                    />
                    <line
                      ref={node => { getTierElements(tier.level).rightFrontier = node }}
                      className="maslow-tier-frontier"
                      opacity={0}
                    />
                  </g>
                  <path d={tier.outerPath} className="maslow-tier-rim" fill="none" pointerEvents="none" />
                  <g className="maslow-tier-badge" pointerEvents="none">
                    <rect
                      x={tier.cx - pillW / 2}
                      y={tier.labelY - pillH / 2}
                      width={pillW}
                      height={pillH}
                      rx={pillH / 2}
                      className="maslow-tier-medallion"
                    />
                    <text
                      x={tier.cx}
                      y={tier.labelY}
                      textAnchor="middle"
                      dominantBaseline="central"
                      className="maslow-tier-medallion-text ds-num"
                    >
                      {score ?? '–'}
                    </text>
                  </g>
                </g>
              )
            })}
          </svg>
        </div>

        <ol className="maslow-list" role="list">
          {MASLOW_TIERS.map(tier => {
            const score = scores[tier.level]
            const label = t(`balance.maslow.${tier.level}`)
            const rating =
              score === undefined
                ? t('balance.unassessed')
                : t('balance.scoreOutOfTen', { score })
            const isActive = activeLevel === tier.level

            return (
              <li key={tier.level} className="maslow-list-item">
                <button
                  type="button"
                  className="maslow-row"
                  data-level={tier.level}
                  data-active={isActive ? 'true' : undefined}
                  aria-label={`${label}, ${rating}`}
                  aria-haspopup="dialog"
                  onPointerEnter={() => setActiveLevel(tier.level)}
                  onPointerLeave={() => setActiveLevel(curr => (curr === tier.level ? null : curr))}
                  onFocus={() => setActiveLevel(tier.level)}
                  onBlur={() => setActiveLevel(curr => (curr === tier.level ? null : curr))}
                  onClick={() => setSelected(tier.level)}
                >
                  <span className="maslow-row-main">
                    <span
                      className="maslow-row-dot"
                      style={{ background: tier.tone }}
                      aria-hidden="true"
                    />
                    <span className="maslow-row-label">{label}</span>
                  </span>
                  {score !== undefined ? (
                    <span
                      className="maslow-row-pill ds-num"
                      style={{
                        background: tier.tone,
                        color: contrastInkColor(tier.tone),
                      }}
                    >
                      {score}/10
                    </span>
                  ) : (
                    <span className="maslow-row-pill maslow-row-pill-empty ds-num">–</span>
                  )}
                </button>
              </li>
            )
          })}
        </ol>
      </div>

      <p className="ds-t-meta maslow-hint">{t('balance.maslow.hint')}</p>

      {selected && (
        <MaslowRatingSheet
          level={selected}
          score={scores[selected]}
          commands={commands}
          onClose={() => setSelected(null)}
        />
      )}
    </section>
  )
}
