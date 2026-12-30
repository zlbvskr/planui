import { useEffect, useRef } from 'react'
import type { PointerEvent } from 'react'
import { LONG_PRESS_MOVE_SLOP, LONG_PRESS_MS } from './gestures'

export function useLongPressAction({
  onTap,
  onLongPress,
  delayMs = LONG_PRESS_MS,
  moveSlop = LONG_PRESS_MOVE_SLOP,
}: {
  onTap: () => void
  onLongPress?: () => void
  delayMs?: number
  moveSlop?: number
}) {
  const timerRef = useRef<number | null>(null)
  const suppressedRef = useRef(false)
  const startRef = useRef<{ x: number; y: number } | null>(null)

  const clear = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  useEffect(() => () => clear(), [])

  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (!onLongPress) return
      suppressedRef.current = false
      startRef.current = { x: e.clientX, y: e.clientY }
      timerRef.current = window.setTimeout(() => {
        suppressedRef.current = true
        onLongPress()
      }, delayMs)
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (!startRef.current) return
      if (Math.hypot(e.clientX - startRef.current.x, e.clientY - startRef.current.y) > moveSlop) {
        clear()
      }
    },
    onPointerUp: clear,
    onPointerCancel: clear,
    onClick: () => {
      if (suppressedRef.current) {
        suppressedRef.current = false
        return
      }
      onTap()
    },
  }
}
