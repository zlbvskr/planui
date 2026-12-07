import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  LONG_PRESS_MOVE_SLOP,
  LONG_PRESS_MS,
  SWIPE_LOCK_SLOP_PX,
  rubberBand,
  swipeThresholdForWidth,
  trySetPointerCapture,
} from './gestures'
import { haptic } from './haptic'
import { animateSpring, prefersReducedMotion, SPRING_PRESETS } from './motion'
import { rowSwipeCoordinator } from './swipe-coordinator'

export const SWIPE_SLIDE_OUT_MS = 200
export const SWIPE_COLLAPSE_MS = 200

export interface UseSwipeRowOptions {
  allowLeft: boolean
  allowRight: boolean
  previewOffset?: number
  collapseOnLeft?: boolean
  collapseOnRight?: boolean
  rightHaptic?: 'success' | 'tick'
  longPressMs?: number
  ignoreTargetSelector?: string
  onSwipeLeft?: () => void
  onSwipeRight?: () => void
  onLongPress?: (event: PointerEvent) => void
}

export interface SwipeRowResult {
  offsetX: number
  dragging: boolean
  slidingOut: 'left' | 'right' | null
  collapsing: boolean
  thresholdSide: 'left' | 'right' | null
  swipeState: 'idle' | 'delete' | 'complete'
  suppressClickRef: React.MutableRefObject<boolean>
  triggerCollapse: (afterMs: number, commit: () => void) => void
  cancelTimers: () => void
  surfaceProps: {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => void
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => void
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => void
    onPointerCancel: () => void
  }
}

export function useSwipeRow(options: UseSwipeRowOptions): SwipeRowResult {
  const {
    allowLeft,
    allowRight,
    previewOffset = 0,
    collapseOnLeft = false,
    collapseOnRight = false,
    rightHaptic = 'success',
    longPressMs = LONG_PRESS_MS,
    ignoreTargetSelector,
    onSwipeLeft,
    onSwipeRight,
    onLongPress,
  } = options

  const rowId = useId()
  const [offsetX, setOffsetX] = useState(previewOffset)
  const [dragging, setDragging] = useState(false)
  const [slidingOut, setSlidingOut] = useState<'left' | 'right' | null>(null)
  const [collapsing, setCollapsing] = useState(false)
  const [thresholdSide, setThresholdSide] = useState<'left' | 'right' | null>(null)

  const offsetRef = useRef(previewOffset)
  offsetRef.current = offsetX
  const suppressClickRef = useRef(false)
  const springCancelRef = useRef<(() => void) | null>(null)
  const actionTimersRef = useRef<number[]>([])
  const pointerRef = useRef<{
    id: number
    startX: number
    startY: number
    lastX: number
    lastTime: number
    velocityX: number
    baseX: number
    rowWidth: number
    locked: 'none' | 'x' | 'y'
    longPressed: boolean
    crossed: 'none' | 'left' | 'right'
    timer: number | null
  } | null>(null)

  const clearLongPress = () => {
    if (pointerRef.current?.timer !== null && pointerRef.current?.timer !== undefined) {
      window.clearTimeout(pointerRef.current.timer)
      pointerRef.current.timer = null
    }
  }

  const cancelSpring = useCallback(() => {
    if (springCancelRef.current) {
      springCancelRef.current()
      springCancelRef.current = null
    }
  }, [])

  const cancelActionTimers = useCallback(() => {
    for (const t of actionTimersRef.current) window.clearTimeout(t)
    actionTimersRef.current = []
  }, [])

  const springToRest = useCallback(
    (fromX: number, velocityPxPerMs = 0) => {
      cancelSpring()
      setDragging(false)
      setThresholdSide(null)
      if (Math.abs(fromX - previewOffset) < 0.5) {
        setOffsetX(previewOffset)
        rowSwipeCoordinator.release(rowId)
        return
      }
      springCancelRef.current = animateSpring({
        from: fromX,
        to: previewOffset,
        velocity: velocityPxPerMs * 1000,
        config: SPRING_PRESETS.snap,
        onUpdate: val => setOffsetX(val),
        onComplete: () => {
          springCancelRef.current = null
          setOffsetX(previewOffset)
          rowSwipeCoordinator.release(rowId)
        },
      })
    },
    [cancelSpring, previewOffset, rowId],
  )

  useEffect(() => {
    setOffsetX(previewOffset)
  }, [previewOffset])

  useEffect(
    () => () => {
      clearLongPress()
      cancelSpring()
      cancelActionTimers()
      rowSwipeCoordinator.release(rowId)
    },
    [cancelSpring, cancelActionTimers, rowId],
  )

  const triggerCollapse = useCallback(
    (delayMs: number, commit: () => void) => {
      cancelActionTimers()
      const reduced = prefersReducedMotion()
      const collapseDuration = reduced ? 120 : SWIPE_COLLAPSE_MS
      const t1 = window.setTimeout(() => {
        setCollapsing(true)
        const t2 = window.setTimeout(() => {
          commit()
        }, collapseDuration)
        actionTimersRef.current.push(t2)
      }, delayMs)
      actionTimersRef.current.push(t1)
    },
    [cancelActionTimers],
  )

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (slidingOut || collapsing) return
    if (e.button !== 0 && e.pointerType === 'mouse') return
    if (ignoreTargetSelector && (e.target as HTMLElement).closest(ignoreTargetSelector)) return

    cancelSpring()
    suppressClickRef.current = false
    const nativeEvent = e.nativeEvent
    const rowWidth = e.currentTarget.getBoundingClientRect().width || 320
    const timer = onLongPress
      ? window.setTimeout(() => {
          if (pointerRef.current && pointerRef.current.locked === 'none') {
            pointerRef.current.longPressed = true
            suppressClickRef.current = true
            onLongPress(nativeEvent)
          }
        }, longPressMs)
      : null

    pointerRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastTime: performance.now(),
      velocityX: 0,
      baseX: offsetRef.current,
      rowWidth,
      locked: 'none',
      longPressed: false,
      crossed: 'none',
      timer,
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const state = pointerRef.current
    if (!state || state.id !== e.pointerId) return
    const dx = e.clientX - state.startX
    const dy = e.clientY - state.startY

    if (Math.hypot(dx, dy) > LONG_PRESS_MOVE_SLOP) {
      clearLongPress()
    }
    if (state.longPressed) return

    if (state.locked === 'none') {
      if (Math.abs(dy) > SWIPE_LOCK_SLOP_PX && Math.abs(dy) >= Math.abs(dx)) {
        state.locked = 'y'
        return
      }
      if (Math.abs(dx) > SWIPE_LOCK_SLOP_PX && Math.abs(dx) > Math.abs(dy)) {
        const total = state.baseX + dx
        if ((total < 0 && !allowLeft) || (total > 0 && !allowRight)) return
        state.locked = 'x'
        setDragging(true)
        rowSwipeCoordinator.claim(rowId, () => {
          springToRest(offsetRef.current, 0)
        })
        trySetPointerCapture(e.currentTarget, e.pointerId)
      }
    }

    if (state.locked === 'x') {
      suppressClickRef.current = true
      const now = performance.now()
      const dt = Math.max(1, now - state.lastTime)
      const instantV = (e.clientX - state.lastX) / dt
      state.velocityX = state.velocityX * 0.4 + instantV * 0.6
      state.lastX = e.clientX
      state.lastTime = now

      let raw = state.baseX + dx
      if (raw < 0 && !allowLeft) raw = 0
      if (raw > 0 && !allowRight) raw = 0

      const softLimit = state.rowWidth * 0.65
      const tracked =
        Math.abs(raw) <= softLimit
          ? raw
          : Math.sign(raw) * (softLimit + rubberBand(Math.abs(raw) - softLimit, 64))

      setOffsetX(tracked)

      const threshold = swipeThresholdForWidth(state.rowWidth)
      if (tracked <= -threshold && allowLeft) {
        if (state.crossed !== 'left') {
          state.crossed = 'left'
          setThresholdSide('left')
          haptic('tick')
        }
      } else if (tracked >= threshold && allowRight) {
        if (state.crossed !== 'right') {
          state.crossed = 'right'
          setThresholdSide('right')
          haptic('tick')
        }
      } else if (state.crossed !== 'none' && Math.abs(tracked) < threshold * 0.9) {
        state.crossed = 'none'
        setThresholdSide(null)
      }
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLElement>) => {
    const state = pointerRef.current
    if (!state || state.id !== e.pointerId) return
    clearLongPress()
    pointerRef.current = null

    if (state.locked !== 'x') return

    const finalX = offsetRef.current
    const threshold = swipeThresholdForWidth(state.rowWidth)
    const reduced = prefersReducedMotion()
    const slideMs = reduced ? 120 : SWIPE_SLIDE_OUT_MS
    const collapseMs = reduced ? 120 : SWIPE_COLLAPSE_MS

    if (finalX <= -threshold && allowLeft && onSwipeLeft) {
      haptic('warning')
      setDragging(false)
      setSlidingOut('left')
      setOffsetX(-state.rowWidth)
      rowSwipeCoordinator.release(rowId)
      const t1 = window.setTimeout(() => {
        if (collapseOnLeft) {
          setCollapsing(true)
          const t2 = window.setTimeout(() => {
            onSwipeLeft()
          }, collapseMs)
          actionTimersRef.current.push(t2)
        } else {
          onSwipeLeft()
          setSlidingOut(null)
          setThresholdSide(null)
          setOffsetX(previewOffset)
        }
      }, slideMs)
      actionTimersRef.current.push(t1)
      return
    }

    if (finalX >= threshold && allowRight && onSwipeRight) {
      haptic(rightHaptic)
      setDragging(false)
      setSlidingOut('right')
      setOffsetX(state.rowWidth)
      rowSwipeCoordinator.release(rowId)
      const t1 = window.setTimeout(() => {
        if (collapseOnRight) {
          setCollapsing(true)
          const t2 = window.setTimeout(() => {
            onSwipeRight()
          }, collapseMs)
          actionTimersRef.current.push(t2)
        } else {
          onSwipeRight()
          setSlidingOut(null)
          setThresholdSide(null)
          setOffsetX(previewOffset)
        }
      }, slideMs)
      actionTimersRef.current.push(t1)
      return
    }

    springToRest(finalX, state.velocityX)
  }

  const onPointerCancel = () => {
    clearLongPress()
    const wasLockedX = pointerRef.current?.locked === 'x'
    pointerRef.current = null
    if (wasLockedX) {
      springToRest(offsetRef.current, 0)
    } else {
      setDragging(false)
      setThresholdSide(null)
    }
  }

  const swipeState: 'idle' | 'delete' | 'complete' =
    offsetX < -12 ? 'delete' : offsetX > 12 ? 'complete' : 'idle'

  return {
    offsetX,
    dragging,
    slidingOut,
    collapsing,
    thresholdSide,
    swipeState,
    suppressClickRef,
    triggerCollapse,
    cancelTimers: cancelActionTimers,
    surfaceProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
    },
  }
}
