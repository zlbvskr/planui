import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { haptic } from '../ds/haptic'
import { animateSpring, prefersReducedMotion, SPRING_PRESETS } from '../ds/motion'
import { edgeSpeed } from './geometry'

export type DragReorderAxis = 'x' | 'y'

export interface DragReorderStepResult {
  nextOffset: number
  nextOrderIds: string[]
  nextMaxTravel: number
  swapped: boolean
}

export function stepDragReorder(params: {
  draggedId: string
  offset: number
  deltaOffset: number
  orderIds: readonly string[]
  startPos: number
  maxTravel: number
  nextClientPos?: number
  siblingGap: number
  fallbackSize: number
  swapRatio: number
  measureNeighborSize: (neighborId: string) => number | null
  onBeforeSwap?: () => void
}): DragReorderStepResult | null {
  const currentIdx = params.orderIds.indexOf(params.draggedId)
  if (currentIdx === -1) return null

  let nextOffset = params.offset + params.deltaOffset
  const nextOrderIds = [...params.orderIds]
  const nextMaxTravel =
    params.nextClientPos !== undefined
      ? Math.max(params.maxTravel, Math.abs(params.nextClientPos - params.startPos))
      : params.maxTravel
  let swapped = false

  if (currentIdx > 0 && nextOffset < 0) {
    const measured = params.measureNeighborSize(nextOrderIds[currentIdx - 1]!)
    const size = measured !== null ? measured + params.siblingGap : params.fallbackSize
    if (nextOffset <= -size * params.swapRatio) {
      params.onBeforeSwap?.()
      const [moved] = nextOrderIds.splice(currentIdx, 1)
      nextOrderIds.splice(currentIdx - 1, 0, moved!)
      nextOffset += size
      swapped = true
    }
  } else if (currentIdx < nextOrderIds.length - 1 && nextOffset > 0) {
    const measured = params.measureNeighborSize(nextOrderIds[currentIdx + 1]!)
    const size = measured !== null ? measured + params.siblingGap : params.fallbackSize
    if (nextOffset >= size * params.swapRatio) {
      params.onBeforeSwap?.()
      const [moved] = nextOrderIds.splice(currentIdx, 1)
      nextOrderIds.splice(currentIdx + 1, 0, moved!)
      nextOffset -= size
      swapped = true
    }
  }

  return {
    nextOffset,
    nextOrderIds,
    nextMaxTravel,
    swapped,
  }
}

export interface DragReorderSession<Meta = undefined> {
  id: string
  pointerId: number
  startPos: number
  lastClientPos: number
  maxTravel: number
  offset: number
  orderIds: string[]
  initialIds: string[]
  settling: boolean
  meta: Meta
}

export interface UseDragReorderOptions<Meta = undefined> {
  axis: DragReorderAxis
  scrollerRef: RefObject<HTMLElement | null>
  siblingGap: number
  fallbackSize: number
  swapRatio: number
  minSettleMs?: number
  commitOnRelease?: boolean
  onCommit: (finalOrderIds: string[], meta: Meta) => void
  onUnchangedRelease?: (info: { id: string; maxTravel: number; meta: Meta }) => void
}

export function useDragReorder<Meta = undefined, TEl extends HTMLElement = HTMLElement>({
  axis,
  scrollerRef,
  siblingGap,
  fallbackSize,
  swapRatio,
  minSettleMs = 180,
  commitOnRelease = false,
  onCommit,
  onUnchangedRelease,
}: UseDragReorderOptions<Meta>) {
  const [dragState, setDragState] = useState<DragReorderSession<Meta> | null>(null)
  const elsRef = useRef<Map<string, TEl>>(new Map())
  const flipRectsRef = useRef<Map<string, number>>(new Map())
  const dragStateRef = useRef<DragReorderSession<Meta> | null>(null)
  dragStateRef.current = dragState
  const settleCancelRef = useRef<(() => void) | null>(null)

  const onCommitRef = useRef(onCommit)
  onCommitRef.current = onCommit
  const onUnchangedReleaseRef = useRef(onUnchangedRelease)
  onUnchangedReleaseRef.current = onUnchangedRelease

  useEffect(() => {
    return () => {
      settleCancelRef.current?.()
      settleCancelRef.current = null
    }
  }, [])

  const registerEl = useCallback((id: string, el: TEl | null) => {
    if (el) elsRef.current.set(id, el)
    else elsRef.current.delete(id)
  }, [])

  const captureSiblingStarts = useCallback(
    (draggedId: string) => {
      const rects = new Map<string, number>()
      for (const [id, el] of elsRef.current) {
        if (id === draggedId) continue
        const box = el.getBoundingClientRect()
        rects.set(id, axis === 'x' ? box.left : box.top)
      }
      flipRectsRef.current = rects
    },
    [axis],
  )

  const orderKey = dragState ? dragState.orderIds.join(',') : ''
  useLayoutEffect(() => {
    if (flipRectsRef.current.size === 0) return
    const prevRects = flipRectsRef.current
    flipRectsRef.current = new Map()
    if (prefersReducedMotion()) return

    const draggedId = dragStateRef.current?.id
    const animated: TEl[] = []
    for (const [id, prevStart] of prevRects) {
      if (id === draggedId) continue
      const el = elsRef.current.get(id)
      if (!el) continue
      const box = el.getBoundingClientRect()
      const nextStart = axis === 'x' ? box.left : box.top
      const delta = prevStart - nextStart
      if (Math.abs(delta) < 0.5) continue
      el.style.transition = 'none'
      el.style.transform =
        axis === 'x' ? `translate3d(${delta}px, 0, 0)` : `translate3d(0, ${delta}px, 0)`
      animated.push(el)
    }
    if (animated.length === 0) return
    void animated[0]!.getBoundingClientRect()
    const raf = requestAnimationFrame(() => {
      for (const el of animated) {
        el.style.transition = 'transform var(--motion-small-open) var(--motion-small-ease)'
        el.style.transform = ''
      }
    })
    const timer = window.setTimeout(() => {
      for (const el of animated) {
        el.style.transition = ''
        el.style.transform = ''
      }
    }, 210)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
    }
  }, [orderKey, axis])

  const applyDelta = useCallback(
    (pointerId: number, deltaOffset: number, nextClientPos?: number) => {
      setDragState(prev => {
        if (!prev || prev.pointerId !== pointerId || prev.settling) return prev
        const step = stepDragReorder({
          draggedId: prev.id,
          offset: prev.offset,
          deltaOffset,
          orderIds: prev.orderIds,
          startPos: prev.startPos,
          maxTravel: prev.maxTravel,
          nextClientPos,
          siblingGap,
          fallbackSize,
          swapRatio,
          measureNeighborSize: neighborId => {
            const el = elsRef.current.get(neighborId)
            if (!el) return null
            const box = el.getBoundingClientRect()
            return axis === 'x' ? box.width : box.height
          },
          onBeforeSwap: () => captureSiblingStarts(prev.id),
        })
        if (!step) return prev
        if (step.swapped) haptic('tick')
        return {
          ...prev,
          lastClientPos: nextClientPos ?? prev.lastClientPos,
          maxTravel: step.nextMaxTravel,
          offset: step.nextOffset,
          orderIds: step.nextOrderIds,
        }
      })
    },
    [axis, captureSiblingStarts, fallbackSize, siblingGap, swapRatio],
  )

  const isDragging = Boolean(dragState && !dragState.settling)
  useEffect(() => {
    if (!isDragging) return
    let raf = 0
    let lastTime = performance.now()
    let edgeHold = 0

    const tick = (now: number) => {
      const current = dragStateRef.current
      if (!current || current.settling) return
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000))
      lastTime = now
      const scroller = scrollerRef.current
      if (scroller) {
        const rect = scroller.getBoundingClientRect()
        const speed =
          axis === 'x'
            ? edgeSpeed(current.lastClientPos, rect.left, rect.right, edgeHold)
            : edgeSpeed(current.lastClientPos, rect.top, rect.bottom, edgeHold)
        if (speed !== 0) {
          edgeHold = Math.min(2, edgeHold + dt)
          if (axis === 'x') {
            const before = scroller.scrollLeft
            scroller.scrollLeft += speed * dt
            const scrolled = scroller.scrollLeft - before
            if (Math.abs(scrolled) > 0.1) {
              applyDelta(current.pointerId, scrolled)
            }
          } else {
            const before = scroller.scrollTop
            scroller.scrollTop += speed * dt
            const scrolled = scroller.scrollTop - before
            if (Math.abs(scrolled) > 0.1) {
              applyDelta(current.pointerId, scrolled)
            }
          }
        } else {
          edgeHold = 0
        }
      }
      raf = requestAnimationFrame(tick)
    }

    raf = requestAnimationFrame(tick)
    return () => {
      if (raf) cancelAnimationFrame(raf)
    }
  }, [isDragging, axis, scrollerRef, applyDelta])

  const start = useCallback(
    (args: {
      id: string
      pointerId: number
      clientPos: number
      initialIds: string[]
      meta: Meta
    }) => {
      settleCancelRef.current?.()
      settleCancelRef.current = null
      haptic('tick')
      setDragState({
        id: args.id,
        pointerId: args.pointerId,
        startPos: args.clientPos,
        lastClientPos: args.clientPos,
        maxTravel: 0,
        offset: 0,
        orderIds: args.initialIds,
        initialIds: args.initialIds,
        settling: false,
        meta: args.meta,
      })
    },
    [],
  )

  const move = useCallback(
    (pointerId: number, clientPos: number) => {
      const current = dragStateRef.current
      if (!current || current.pointerId !== pointerId || current.settling) return
      applyDelta(pointerId, clientPos - current.lastClientPos, clientPos)
    },
    [applyDelta],
  )

  const end = useCallback(
    (pointerId: number) => {
      const current = dragStateRef.current
      if (!current || current.pointerId !== pointerId || current.settling) return
      const finalOrderIds = [...current.orderIds]
      const changed = finalOrderIds.some((id, idx) => id !== current.initialIds[idx])

      setDragState(prev => (prev ? { ...prev, settling: true } : null))
      settleCancelRef.current?.()
      if (changed && commitOnRelease) onCommitRef.current(finalOrderIds, current.meta)

      const finish = () => {
        settleCancelRef.current = null
        setDragState(null)
        if (!changed) {
          onUnchangedReleaseRef.current?.({
            id: current.id,
            maxTravel: current.maxTravel,
            meta: current.meta,
          })
        } else if (!commitOnRelease) {
          onCommitRef.current(finalOrderIds, current.meta)
        }
      }

      if (prefersReducedMotion()) {
        finish()
        return
      }

      let springDone = false
      let timerDone = false
      const tryFinish = () => {
        if (springDone && timerDone) finish()
      }
      const minTimer = window.setTimeout(() => {
        timerDone = true
        tryFinish()
      }, minSettleMs)
      const cancelSpring = animateSpring({
        from: current.offset,
        to: 0,
        config: SPRING_PRESETS.snap,
        onUpdate: val => {
          setDragState(prev => (prev ? { ...prev, offset: val } : null))
        },
        onComplete: () => {
          springDone = true
          tryFinish()
        },
      })
      settleCancelRef.current = () => {
        window.clearTimeout(minTimer)
        cancelSpring()
      }
    },
    [commitOnRelease, minSettleMs],
  )

  const cancel = useCallback((pointerId: number) => {
    settleCancelRef.current?.()
    settleCancelRef.current = null
    setDragState(prev => (prev && prev.pointerId === pointerId ? null : prev))
  }, [])

  const reset = useCallback(() => {
    settleCancelRef.current?.()
    settleCancelRef.current = null
    setDragState(null)
  }, [])

  return {
    dragState,
    dragStateRef,
    registerEl,
    start,
    move,
    end,
    cancel,
    reset,
  }
}
