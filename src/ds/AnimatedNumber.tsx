import { useEffect, useRef, useState } from 'react'
import { MOTION, prefersReducedMotion } from './motion'

/**
 * Crossfades numeric counters, percentages, and scores on value change without layout shift.
 */
export function DsAnimatedNumber({
  value,
  className = '',
}: {
  value: string | number
  className?: string
  charStepPx?: number
}) {
  const formatted = String(value)
  const [previous, setPrevious] = useState<string | null>(null)
  const [changeKey, setChangeKey] = useState(0)
  const lastRef = useRef(formatted)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    if (formatted === lastRef.current) return
    const prevValue = lastRef.current
    lastRef.current = formatted

    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }

    if (prefersReducedMotion()) {
      setPrevious(null)
      return
    }

    setPrevious(prevValue)
    setChangeKey(k => k + 1)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      setPrevious(null)
    }, MOTION.small.openMs + 20)
  }, [formatted])

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [])

  return (
    <span className={`ds-num-crossfade ds-num ${className}`.trim()}>
      {previous !== null && (
        <span
          key={`prev-${changeKey}`}
          className="ds-num-layer ds-num-out"
          aria-hidden="true"
        >
          {previous}
        </span>
      )}
      <span
        key={`cur-${changeKey}`}
        className={`ds-num-layer ${previous !== null ? 'ds-num-in' : ''}`.trim()}
      >
        {formatted}
      </span>
    </span>
  )
}
