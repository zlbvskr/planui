import { useRef } from 'react'
import { gsap, useGSAP, GSAP_EASE, isReducedMotion } from './gsap'

interface ParsedMetric {
  value: number
  decimals: number
  separator: '.' | ','
  suffix: string
}

function parseMetric(raw: string): ParsedMetric | null {
  const match = raw.match(/^(-?\d+(?:([.,])\d+)?)(%?)$/)
  if (!match) return null
  const numPart = match[1]!
  const separator = (match[2] as '.' | ',' | undefined) ?? '.'
  const suffix = match[3] ?? ''
  const dotIdx = numPart.indexOf(separator)
  const decimals = dotIdx >= 0 ? numPart.length - dotIdx - 1 : 0
  const parsed = Number(separator === ',' ? numPart.replace(',', '.') : numPart)
  if (!Number.isFinite(parsed)) return null
  return { value: parsed, decimals, separator, suffix }
}

function formatMetric(value: number, spec: ParsedMetric): string {
  const fixed = value.toFixed(spec.decimals)
  const localized = spec.separator === ',' ? fixed.replace('.', ',') : fixed
  return `${localized}${spec.suffix}`
}

/**
 * Counts up or interpolates numeric counters, percentages, and scores cleanly via GSAP without layout shift.
 */
export function DsAnimatedNumber({
  value,
  className = '',
  animateOnMount = false,
}: {
  value: string | number
  className?: string
  charStepPx?: number
  animateOnMount?: boolean
}) {
  const formatted = String(value)
  const textRef = useRef<HTMLSpanElement>(null)
  const didMountRef = useRef(false)
  const prevFormattedRef = useRef(formatted)

  useGSAP(
    () => {
      const el = textRef.current
      if (!el) return

      const reduced = isReducedMotion()
      const nextParsed = parseMetric(formatted)

      if (!didMountRef.current) {
        didMountRef.current = true
        prevFormattedRef.current = formatted
        if (!reduced && animateOnMount && nextParsed && nextParsed.value !== 0) {
          const counter = { val: 0 }
          el.textContent = formatMetric(0, nextParsed)
          gsap.to(counter, {
            val: nextParsed.value,
            duration: 0.48,
            ease: GSAP_EASE.out,
            overwrite: 'auto',
            onUpdate: () => {
              el.textContent = formatMetric(counter.val, nextParsed)
            },
            onComplete: () => {
              el.textContent = formatted
            },
          })
          return
        }
        el.textContent = formatted
        return
      }

      if (prevFormattedRef.current === formatted) {
        return
      }

      const prevFormatted = prevFormattedRef.current
      prevFormattedRef.current = formatted

      if (reduced) {
        el.textContent = formatted
        return
      }

      const prevParsed = parseMetric(prevFormatted)
      if (prevParsed && nextParsed) {
        const counter = { val: prevParsed.value }
        el.textContent = prevFormatted
        gsap.to(counter, {
          val: nextParsed.value,
          duration: 0.42,
          ease: GSAP_EASE.out,
          overwrite: 'auto',
          onUpdate: () => {
            el.textContent = formatMetric(counter.val, nextParsed)
          },
          onComplete: () => {
            el.textContent = formatted
          },
        })
        return
      }

      el.textContent = formatted
      gsap.fromTo(
        el,
        { opacity: 0, y: 4 },
        { opacity: 1, y: 0, duration: 0.16, ease: GSAP_EASE.out, overwrite: 'auto' },
      )
    },
    { dependencies: [formatted, animateOnMount] },
  )

  return (
    <span ref={textRef} className={`ds-num ${className}`.trim()}>
      {formatted}
    </span>
  )
}
