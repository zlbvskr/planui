import { useEffect } from 'react'
import type { RefObject } from 'react'

const EDGE_START_MAX_X = 28
const EDGE_SWIPE_THRESHOLD_X = 56

/**
 * Enables iOS-style left-edge swipe right gesture to navigate back.
 */
export function useEdgeSwipeBack(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
  onBack: () => void,
) {
  useEffect(() => {
    if (!enabled) return
    const el = ref.current
    if (!el) return

    let activeTouchId: number | null = null
    let startX = 0
    let startY = 0
    let tracking = false

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return
      const t = e.touches[0]!
      const rect = el.getBoundingClientRect()
      const localX = t.clientX - rect.left
      if (localX > EDGE_START_MAX_X) return
      activeTouchId = t.identifier
      startX = t.clientX
      startY = t.clientY
      tracking = true
    }

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking || activeTouchId === null) return
      let touch: Touch | undefined
      for (let i = 0; i < e.touches.length; i++) {
        if (e.touches[i]!.identifier === activeTouchId) {
          touch = e.touches[i]
          break
        }
      }
      if (!touch) return
      const dx = touch.clientX - startX
      const dy = Math.abs(touch.clientY - startY)
      if (dy > 36 && dy > dx) {
        tracking = false
        activeTouchId = null
      }
    }

    const onTouchEnd = (e: TouchEvent) => {
      if (!tracking || activeTouchId === null) return
      let touch: Touch | undefined
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i]!.identifier === activeTouchId) {
          touch = e.changedTouches[i]
          break
        }
      }
      tracking = false
      activeTouchId = null
      if (!touch) return
      const dx = touch.clientX - startX
      const dy = Math.abs(touch.clientY - startY)
      if (dx >= EDGE_SWIPE_THRESHOLD_X && dx > dy * 1.35) {
        onBack()
      }
    }

    const onTouchCancel = () => {
      tracking = false
      activeTouchId = null
    }

    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: true })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    el.addEventListener('touchcancel', onTouchCancel, { passive: true })
    return () => {
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchCancel)
    }
  }, [ref, enabled, onBack])
}
