import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { MOTION, prefersReducedMotion } from './motion'

export type StackDirection = 'push' | 'pop'

interface TransitionSnapshot {
  readonly key: string
  readonly direction: StackDirection
  readonly node: ReactNode
}

/**
 * Two-layer iOS-style push/pop transition container (320ms, --motion-sheet-ease).
 * Push: new screen slides in from right (100% -> 0), old screen shifts to -30% and dims.
 * Pop: current screen slides out to right (0 -> 100%), previous screen returns from -30% and brightens.
 * When `suppressAnimation` is true (e.g., iOS popstate system swipe) or reduced motion is enabled,
 * swaps immediately without duplicating the OS transition.
 */
export function DsStackTransition({
  navKey,
  depth,
  suppressAnimation = false,
  className = '',
  children,
}: {
  navKey: string
  depth: number
  suppressAnimation?: boolean
  className?: string
  children: ReactNode
}) {
  const prevRef = useRef<{ key: string; depth: number; node: ReactNode }>({
    key: navKey,
    depth,
    node: children,
  })
  const [exiting, setExiting] = useState<TransitionSnapshot | null>(null)
  const [activeDirection, setActiveDirection] = useState<StackDirection | null>(null)
  const timerRef = useRef<number | null>(null)

  useLayoutEffect(() => {
    const prev = prevRef.current
    if (prev.key === navKey) {
      prevRef.current = { key: navKey, depth, node: children }
      return
    }

    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }

    const direction: StackDirection = depth >= prev.depth ? 'push' : 'pop'
    const shouldAnimate = !suppressAnimation && !prefersReducedMotion()

    if (shouldAnimate) {
      setExiting({
        key: prev.key,
        direction,
        node: prev.node,
      })
      setActiveDirection(direction)
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null
        setExiting(null)
        setActiveDirection(null)
      }, MOTION.sheet.openMs + 20)
    } else {
      setExiting(null)
      setActiveDirection(null)
    }

    prevRef.current = { key: navKey, depth, node: children }
  }, [navKey, depth, suppressAnimation, children])

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [])

  const isTransitioning = exiting !== null && activeDirection !== null

  return (
    <div
      className={`ds-stack-stage ${className}`.trim()}
      data-transitioning={isTransitioning ? activeDirection : undefined}
    >
      {exiting && (
        <div
          key={`exit-${exiting.key}`}
          className={`ds-stack-layer ds-stack-exit-${exiting.direction}`}
          aria-hidden="true"
          inert
          onAnimationEnd={e => {
            if (e.target !== e.currentTarget) return
            if (timerRef.current !== null) {
              window.clearTimeout(timerRef.current)
              timerRef.current = null
            }
            setExiting(null)
            setActiveDirection(null)
          }}
        >
          {exiting.node}
          {exiting.direction === 'push' && <div className="ds-stack-scrim ds-stack-scrim-in" />}
        </div>
      )}

      <div
        key={`active-${navKey}`}
        className={`ds-stack-layer ds-stack-active ${
          activeDirection ? `ds-stack-enter-${activeDirection}` : ''
        }`.trim()}
      >
        {children}
        {activeDirection === 'pop' && <div className="ds-stack-scrim ds-stack-scrim-out" aria-hidden="true" />}
      </div>
    </div>
  )
}
