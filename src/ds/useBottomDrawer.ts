import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react'
import {
  applyPanelDragHeight,
  resolvePanelDetent,
  tryReleasePointerCapture,
  trySetPointerCapture,
  type PanelDetent,
  type PanelDetents,
} from './gestures'
import { animateSpring, prefersReducedMotion, SPRING_PRESETS } from './motion'

export type DrawerDragSource = 'bar' | 'body'

export const DRAWER_HALF_RATIO = 0.55
export const DRAWER_FULL_RATIO = 0.85

export function computeDrawerDetents(hostHeight: number, collapsedHeight: number): PanelDetents {
  const safeHost = hostHeight > 0 ? hostHeight : 600
  return {
    collapsed: collapsedHeight,
    half: Math.max(collapsedHeight + 24, collapsedHeight + safeHost * DRAWER_HALF_RATIO),
    full: Math.max(collapsedHeight + 40, collapsedHeight + safeHost * DRAWER_FULL_RATIO),
  }
}

export function computeDrawerBackdropProgress(
  liveHeight: number | null,
  expanded: boolean,
  detents: PanelDetents,
): number {
  if (liveHeight === null) return expanded ? 1 : 0
  const span = Math.max(1, detents.half - detents.collapsed)
  return Math.max(0, Math.min(1, (liveHeight - detents.collapsed) / span))
}

export interface UseBottomDrawerOptions {
  collapsedHeight: number
  defaultExpandedHeight?: number
  minExpandedHeight?: number
  controlledExpanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
  getHostHeight: () => number
  bodyRef: RefObject<HTMLElement | null>
  scrollRef: RefObject<HTMLElement | null>
  /** 'lazy' (ReadyPanel): activates on dy >= 6 before capture; 'immediate' (MonthView): captures bar on pointerdown and requires moved >= 6 */
  barActivationMode?: 'lazy' | 'immediate'
  bodyPullDownSlop?: number
  bodyHorizontalSlop?: number
  velocityPreviousWeight?: number
  cancelFallbackMode?: 'half-or-collapsed' | 'current-detent'
  clampSpringUpdates?: boolean
  skipReducedMotionSpring?: boolean
  clampExpandedHeight?: (value: number, max: number) => number
}

export function useBottomDrawer({
  collapsedHeight,
  defaultExpandedHeight = 260,
  controlledExpanded,
  onExpandedChange,
  getHostHeight,
  bodyRef,
  scrollRef,
  barActivationMode = 'lazy',
  bodyPullDownSlop = 8,
  bodyHorizontalSlop = 8,
  velocityPreviousWeight = 0.35,
  cancelFallbackMode = 'half-or-collapsed',
  clampSpringUpdates = true,
  skipReducedMotionSpring = true,
  clampExpandedHeight,
}: UseBottomDrawerOptions) {
  const isControlled = controlledExpanded !== undefined
  const [internalExpanded, setInternalExpanded] = useState(Boolean(controlledExpanded))
  const expanded = isControlled ? controlledExpanded : internalExpanded

  const [detent, setDetent] = useState<PanelDetent>(controlledExpanded ? 'half' : 'collapsed')
  const [height, setHeight] = useState(defaultExpandedHeight)
  const [liveHeight, setLiveHeight] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)

  const springCancelRef = useRef<(() => void) | null>(null)
  const suppressToggleClickRef = useRef(false)
  const lastDragEndedAtRef = useRef(0)
  const liveHeightRef = useRef<number | null>(null)
  liveHeightRef.current = liveHeight
  const prevControlledExpandedRef = useRef(controlledExpanded)

  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    lastY: number
    lastTime: number
    velocityUp: number
    startHeight: number
    liveHeight: number
    detents: PanelDetents
    source: DrawerDragSource
    active: boolean
    moved: boolean
    capturedEl: HTMLElement | null
  } | null>(null)

  const getHostHeightRef = useRef(getHostHeight)
  getHostHeightRef.current = getHostHeight
  const onExpandedChangeRef = useRef(onExpandedChange)
  onExpandedChangeRef.current = onExpandedChange
  const expandedRef = useRef(expanded)
  expandedRef.current = expanded
  const detentRef = useRef(detent)
  detentRef.current = detent
  const heightRef = useRef(height)
  heightRef.current = height

  const setExpandedState = useCallback(
    (next: boolean) => {
      if (!isControlled) setInternalExpanded(next)
      onExpandedChangeRef.current?.(next)
    },
    [isControlled],
  )

  const readDetents = useCallback(
    (): PanelDetents => computeDrawerDetents(getHostHeightRef.current(), collapsedHeight),
    [collapsedHeight],
  )

  const cancelSpring = useCallback(() => {
    if (springCancelRef.current) {
      springCancelRef.current()
      springCancelRef.current = null
    }
  }, [])

  useEffect(() => () => cancelSpring(), [cancelSpring])

  // Sync only when the external controlledExpanded prop itself transitions
  useEffect(() => {
    if (!isControlled) return
    const prev = prevControlledExpandedRef.current
    prevControlledExpandedRef.current = controlledExpanded
    if (prev === controlledExpanded || dragging) return
    if (!controlledExpanded && detentRef.current !== 'collapsed') {
      cancelSpring()
      setDetent('collapsed')
      setLiveHeight(null)
    } else if (controlledExpanded && detentRef.current === 'collapsed') {
      cancelSpring()
      setDetent('half')
      setLiveHeight(null)
    }
  }, [isControlled, controlledExpanded, dragging, cancelSpring])

  const measureCurrentHeight = useCallback(
    (detents: PanelDetents): number => {
      if (liveHeightRef.current !== null) return liveHeightRef.current
      if (bodyRef.current && bodyRef.current.offsetHeight > 0) {
        return collapsedHeight + bodyRef.current.offsetHeight
      }
      if (!isControlled) {
        return expandedRef.current ? detents[detentRef.current === 'collapsed' ? 'half' : detentRef.current] : collapsedHeight
      }
      return detents[detentRef.current]
    },
    [bodyRef, collapsedHeight, isControlled],
  )

  const springToDetent = useCallback(
    (fromHeight: number, targetDetent: PanelDetent, velocityUpPxPerMs = 0) => {
      cancelSpring()
      const detents = readDetents()
      const targetHeight = detents[targetDetent]
      setDetent(targetDetent)
      if (targetDetent !== 'collapsed') {
        setExpandedState(true)
        setHeight(targetHeight)
      }

      if (skipReducedMotionSpring && (prefersReducedMotion() || Math.abs(targetHeight - fromHeight) < 1)) {
        setLiveHeight(null)
        if (targetDetent === 'collapsed') {
          setExpandedState(false)
        }
        return
      }

      setLiveHeight(clampSpringUpdates ? Math.max(collapsedHeight, fromHeight) : fromHeight)

      springCancelRef.current = animateSpring({
        from: fromHeight,
        to: targetHeight,
        velocity: velocityUpPxPerMs * 1000,
        config: SPRING_PRESETS.sheet,
        onUpdate: value => setLiveHeight(clampSpringUpdates ? Math.max(collapsedHeight, value) : value),
        onComplete: () => {
          springCancelRef.current = null
          setLiveHeight(null)
          if (targetDetent === 'collapsed') {
            setExpandedState(false)
          } else {
            setExpandedState(true)
            setHeight(targetHeight)
          }
        },
      })
    },
    [
      cancelSpring,
      clampSpringUpdates,
      collapsedHeight,
      isControlled,
      readDetents,
      setExpandedState,
      skipReducedMotionSpring,
    ],
  )

  const snapTo = useCallback(
    (targetDetent: PanelDetent, velocityUpPxPerMs = 0) => {
      const detents = readDetents()
      const fromHeight = measureCurrentHeight(detents)
      springToDetent(fromHeight, targetDetent, velocityUpPxPerMs)
    },
    [measureCurrentHeight, readDetents, springToDetent],
  )

  const close = useCallback(() => {
    if (!expandedRef.current && liveHeightRef.current === null && detentRef.current === 'collapsed') return
    snapTo('collapsed', 0)
  }, [snapTo])

  const toggle = useCallback(() => {
    const isCurrentlyOpen =
      expandedRef.current || detentRef.current !== 'collapsed' || (liveHeightRef.current !== null && liveHeightRef.current > collapsedHeight + 1)
    snapTo(isCurrentlyOpen ? 'collapsed' : 'half', 0)
  }, [collapsedHeight, snapTo])

  const forceCollapse = useCallback(() => {
    cancelSpring()
    dragRef.current = null
    setDragging(false)
    setLiveHeight(null)
    setExpandedState(false)
    setDetent('collapsed')
  }, [cancelSpring, setExpandedState])

  const resize = useCallback(
    (value: number) => {
      cancelSpring()
      const detents = readDetents()
      const next = clampExpandedHeight ? clampExpandedHeight(value, detents.full) : value
      setDetent(next >= (detents.half + detents.full) / 2 ? 'full' : 'half')
      setHeight(next)
      setLiveHeight(null)
    },
    [cancelSpring, clampExpandedHeight, readDetents],
  )

  const startDrag = useCallback(
    (e: ReactPointerEvent<HTMLElement>, source: DrawerDragSource) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return
      if (source === 'body') {
        const scrollEl = scrollRef.current
        if (barActivationMode === 'immediate') {
          if (!scrollEl || scrollEl.scrollTop > 0) return
        } else {
          if (scrollEl && scrollEl.scrollTop > 0) return
        }
      }
      // Always reset stale click suppression on a fresh pointer interaction
      suppressToggleClickRef.current = false
      const detents = readDetents()
      const measuredH = measureCurrentHeight(detents)
      const currentH =
        barActivationMode === 'immediate'
          ? (liveHeightRef.current ?? measuredH)
          : expandedRef.current
            ? (liveHeightRef.current ?? measuredH)
            : collapsedHeight

      const immediateBar = barActivationMode === 'immediate' && source === 'bar'
      const capturedEl = immediateBar && trySetPointerCapture(e.currentTarget, e.pointerId) ? e.currentTarget : null
      dragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        lastY: e.clientY,
        lastTime: performance.now(),
        velocityUp: 0,
        startHeight: currentH,
        liveHeight: currentH,
        detents,
        source,
        active: immediateBar,
        moved: false,
        capturedEl,
      }
    },
    [barActivationMode, collapsedHeight, measureCurrentHeight, readDetents, scrollRef],
  )

  const moveDrag = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      const drag = dragRef.current
      if (!drag || drag.pointerId !== e.pointerId) return
      const dx = e.clientX - drag.startX
      const dy = e.clientY - drag.startY

      if (!drag.active) {
        if (drag.source === 'body') {
          const scrollEl = scrollRef.current
          if (barActivationMode === 'immediate') {
            if (!scrollEl || scrollEl.scrollTop > 0 || dy < -6) {
              dragRef.current = null
              return
            }
          } else {
            if (scrollEl && scrollEl.scrollTop > 0) {
              dragRef.current = null
              return
            }
          }
          if (Math.abs(dx) > bodyHorizontalSlop && Math.abs(dx) >= Math.abs(dy)) {
            dragRef.current = null
            return
          }
          if (dy < -6) {
            dragRef.current = null
            return
          }
          if (dy > bodyPullDownSlop && (barActivationMode === 'immediate' || dy > Math.abs(dx))) {
            drag.active = true
            drag.moved = true
            drag.startY = e.clientY
            drag.lastY = e.clientY
            drag.lastTime = performance.now()
            setDragging(true)
            if (trySetPointerCapture(e.currentTarget, e.pointerId)) {
              drag.capturedEl = e.currentTarget
            }
          } else {
            return
          }
        } else {
          if (Math.abs(dy) >= 6 && Math.abs(dy) >= Math.abs(dx)) {
            drag.active = true
            drag.moved = true
            suppressToggleClickRef.current = true
            setDragging(true)
            if (!expandedRef.current && dy < 0) setExpandedState(true)
            if (trySetPointerCapture(e.currentTarget, e.pointerId)) {
              drag.capturedEl = e.currentTarget
            }
          } else {
            return
          }
        }
      }

      if (barActivationMode === 'immediate') {
        if (!drag.moved && Math.abs(dy) >= 6) {
          drag.moved = true
          suppressToggleClickRef.current = true
          setDragging(true)
        }
        if (!drag.moved) return
        if (e.cancelable) e.preventDefault()
      }

      // A tap inside the moving panel must not stop the spring mid-flight.
      if (springCancelRef.current) {
        cancelSpring()
        drag.startHeight = liveHeightRef.current ?? drag.startHeight
      }
      const now = performance.now()
      const dt = Math.max(1, now - drag.lastTime)
      const instantUp = (drag.lastY - e.clientY) / dt
      const prevWeight = velocityPreviousWeight
      drag.velocityUp = drag.velocityUp * prevWeight + instantUp * (1 - prevWeight)
      drag.lastY = e.clientY
      drag.lastTime = now

      const rawHeight = drag.startHeight + (drag.startY - e.clientY)
      const nextHeight = applyPanelDragHeight(rawHeight, drag.detents)
      drag.liveHeight = nextHeight
      if (barActivationMode === 'lazy' && nextHeight > collapsedHeight + 2 && !expandedRef.current) {
        setExpandedState(true)
      }
      setLiveHeight(nextHeight)
    },
    [
      barActivationMode,
      bodyHorizontalSlop,
      bodyPullDownSlop,
      cancelSpring,
      collapsedHeight,
      scrollRef,
      setExpandedState,
      velocityPreviousWeight,
    ],
  )

  const endDrag = useCallback(
    (e: ReactPointerEvent<HTMLElement>, cancelled = false) => {
      const drag = dragRef.current
      if (!drag || drag.pointerId !== e.pointerId) return
      if (drag.capturedEl) {
        tryReleasePointerCapture(drag.capturedEl, drag.pointerId)
      }
      dragRef.current = null
      setDragging(false)

      if (drag.moved) {
        lastDragEndedAtRef.current = performance.now()
      }

      if (barActivationMode === 'immediate') {
        if (!drag.moved) return
        if (cancelled) {
          snapTo(detentRef.current, 0)
          return
        }
        const currentHeight = liveHeightRef.current ?? drag.startHeight
        const target = resolvePanelDetent(currentHeight, drag.velocityUp, drag.detents)
        snapTo(target, drag.velocityUp)
        return
      }

      if (!drag.active) return
      if (cancelled) {
        const fallback: PanelDetent =
          cancelFallbackMode === 'current-detent'
            ? detentRef.current
            : expandedRef.current
              ? 'half'
              : 'collapsed'
        springToDetent(drag.liveHeight, fallback, 0)
        return
      }
      const targetDetent = resolvePanelDetent(drag.liveHeight, drag.velocityUp, drag.detents)
      springToDetent(drag.liveHeight, targetDetent, drag.velocityUp)
    },
    [barActivationMode, cancelFallbackMode, snapTo, springToDetent],
  )

  const cancelDrag = useCallback(() => {
    const drag = dragRef.current
    if (!drag) return
    if (drag.capturedEl) {
      tryReleasePointerCapture(drag.capturedEl, drag.pointerId)
    }
    dragRef.current = null
    setDragging(false)
    snapTo(detentRef.current, 0)
  }, [snapTo])

  const consumeSuppressedClick = useCallback(() => {
    if (suppressToggleClickRef.current) {
      suppressToggleClickRef.current = false
      return true
    }
    // Guard against delayed synthetic/ghost clicks right after a completed drag on iOS Safari
    if (lastDragEndedAtRef.current > 0 && performance.now() - lastDragEndedAtRef.current < 320) {
      return true
    }
    return false
  }, [])

  const backdropProgress = computeDrawerBackdropProgress(liveHeight, expanded, readDetents())

  return {
    expanded,
    detent,
    height,
    liveHeight,
    dragging,
    backdropProgress,
    readDetents,
    springToDetent,
    snapTo,
    close,
    toggle,
    forceCollapse,
    resize,
    startDrag,
    moveDrag,
    endDrag,
    cancelDrag,
    consumeSuppressedClick,
  }
}
