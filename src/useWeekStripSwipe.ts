import { useEffect, useRef, useState } from 'react'
import type { DragEventHandler, MouseEventHandler } from 'react'
import {
  WEEK_WHEEL_COOLDOWN_MS,
  clampWeekSwipeOffset,
  classifyWeekSwipeMove,
  resolveWeekSwipeDelta,
  resolveWeekWheelDelta,
  type WeekSwipeAxis,
} from './weekSwipe'

export function useWeekStripSwipe({
  enabled,
  taskDragActive,
  onShiftWeek,
}: {
  enabled: boolean
  taskDragActive: boolean
  onShiftWeek: (delta: -1 | 1) => void
}) {
  const weekStripRef = useRef<HTMLDivElement>(null)
  const [weekSwipeOffset, setWeekSwipeOffset] = useState(0)
  const [weekSwipeDragging, setWeekSwipeDragging] = useState(false)
  const suppressWeekClickRef = useRef(false)
  const suppressTimerRef = useRef<number | null>(null)
  const shiftWeekRef = useRef(onShiftWeek)
  shiftWeekRef.current = onShiftWeek
  const taskDragActiveRef = useRef(taskDragActive)
  taskDragActiveRef.current = taskDragActive

  useEffect(() => {
    if (!enabled) return
    const el = weekStripRef.current
    if (!el) return

    let activeTouchId: number | null = null
    let activeMouse = false
    let startX = 0
    let startY = 0
    let lastX = 0
    let startTime = 0
    let axis: WeekSwipeAxis = 'pending'
    let lastTouchAt = 0
    let wheelAccum = 0
    let wheelLastAt = 0
    let wheelCooldownUntil = 0

    const armSuppressClick = () => {
      suppressWeekClickRef.current = true
      if (suppressTimerRef.current !== null) window.clearTimeout(suppressTimerRef.current)
      suppressTimerRef.current = window.setTimeout(() => {
        suppressWeekClickRef.current = false
        suppressTimerRef.current = null
      }, 260)
    }

    const clearGesture = () => {
      activeTouchId = null
      activeMouse = false
      axis = 'pending'
      setWeekSwipeDragging(false)
      setWeekSwipeOffset(0)
    }

    const finishHorizontal = (endX: number, nowTs: number) => {
      const dx = endX - startX
      const duration = nowTs - startTime
      clearGesture()
      armSuppressClick()
      const delta = resolveWeekSwipeDelta(dx, duration)
      if (delta !== 0) shiftWeekRef.current(delta)
    }

    const onTouchStart = (e: TouchEvent) => {
      if (taskDragActiveRef.current) return
      if (e.touches.length !== 1) {
        clearGesture()
        return
      }
      const t = e.touches[0]!
      lastTouchAt = performance.now()
      activeTouchId = t.identifier
      activeMouse = false
      startX = t.clientX
      startY = t.clientY
      lastX = t.clientX
      startTime = e.timeStamp || lastTouchAt
      axis = 'pending'
    }

    const onTouchMove = (e: TouchEvent) => {
      if (activeTouchId === null) return
      let touch: Touch | undefined
      for (let i = 0; i < e.touches.length; i++) {
        if (e.touches[i]!.identifier === activeTouchId) {
          touch = e.touches[i]
          break
        }
      }
      if (!touch) return
      const dx = touch.clientX - startX
      const dy = touch.clientY - startY
      lastX = touch.clientX
      if (axis === 'pending') {
        const nextAxis = classifyWeekSwipeMove(dx, dy)
        if (nextAxis === 'pending') return
        if (nextAxis === 'vertical') {
          clearGesture()
          return
        }
        axis = 'horizontal'
        setWeekSwipeDragging(true)
      }
      if (axis === 'horizontal') {
        if (e.cancelable) e.preventDefault()
        setWeekSwipeOffset(clampWeekSwipeOffset(dx))
      }
    }

    const onTouchEnd = (e: TouchEvent) => {
      if (activeTouchId === null) return
      let touch: Touch | undefined
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i]!.identifier === activeTouchId) {
          touch = e.changedTouches[i]
          break
        }
      }
      if (!touch) return
      const wasHorizontal = axis === 'horizontal'
      const endX = touch.clientX
      if (!wasHorizontal) {
        clearGesture()
        return
      }
      if (e.cancelable) e.preventDefault()
      finishHorizontal(endX, e.timeStamp || performance.now())
    }

    const onTouchCancel = () => {
      if (activeTouchId === null) return
      if (axis === 'horizontal') finishHorizontal(lastX, performance.now())
      else clearGesture()
    }

    const onMouseMove = (e: MouseEvent) => {
      if (!activeMouse) return
      const dx = e.clientX - startX
      const dy = e.clientY - startY
      lastX = e.clientX
      if (axis === 'pending') {
        const nextAxis = classifyWeekSwipeMove(dx, dy)
        if (nextAxis === 'pending') return
        if (nextAxis === 'vertical') {
          clearGesture()
          window.removeEventListener('mousemove', onMouseMove)
          window.removeEventListener('mouseup', onMouseUp)
          return
        }
        axis = 'horizontal'
        setWeekSwipeDragging(true)
      }
      if (axis === 'horizontal') {
        e.preventDefault()
        setWeekSwipeOffset(clampWeekSwipeOffset(dx))
      }
    }

    const onMouseUp = (e: MouseEvent) => {
      if (!activeMouse) return
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
      const wasHorizontal = axis === 'horizontal'
      if (!wasHorizontal) {
        clearGesture()
        return
      }
      finishHorizontal(e.clientX, e.timeStamp || performance.now())
    }

    const onMouseDown = (e: MouseEvent) => {
      if (taskDragActiveRef.current) return
      if (e.button !== 0) return
      if (performance.now() - lastTouchAt < 500) return
      activeMouse = true
      activeTouchId = null
      startX = e.clientX
      startY = e.clientY
      lastX = e.clientX
      startTime = e.timeStamp || performance.now()
      axis = 'pending'
      window.addEventListener('mousemove', onMouseMove)
      window.addEventListener('mouseup', onMouseUp)
    }

    const onWheel = (e: WheelEvent) => {
      if (taskDragActiveRef.current) return
      const nowTs = performance.now()
      if (nowTs - wheelLastAt > 200) wheelAccum = 0
      wheelLastAt = nowTs
      const res = resolveWeekWheelDelta(wheelAccum, e.deltaX, e.deltaY)
      if (!res.horizontal) return
      if (e.cancelable) e.preventDefault()
      if (nowTs < wheelCooldownUntil) {
        wheelAccum = 0
        return
      }
      wheelAccum = res.nextAccumulated
      if (res.delta !== 0) {
        wheelCooldownUntil = nowTs + WEEK_WHEEL_COOLDOWN_MS
        shiftWeekRef.current(res.delta)
      }
    }

    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd, { passive: false })
    el.addEventListener('touchcancel', onTouchCancel, { passive: true })
    el.addEventListener('mousedown', onMouseDown)
    el.addEventListener('wheel', onWheel, { passive: false })

    return () => {
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchCancel)
      el.removeEventListener('mousedown', onMouseDown)
      el.removeEventListener('wheel', onWheel)
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current)
        suppressTimerRef.current = null
      }
    }
  }, [enabled])

  const handleDragStart: DragEventHandler<HTMLDivElement> = e => e.preventDefault()

  const handleClickCapture: MouseEventHandler<HTMLDivElement> = e => {
    if (suppressWeekClickRef.current) {
      suppressWeekClickRef.current = false
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current)
        suppressTimerRef.current = null
      }
      e.preventDefault()
      e.stopPropagation()
    }
  }

  return {
    weekStripRef,
    weekSwipeOffset,
    weekSwipeDragging,
    handleDragStart,
    handleClickCapture,
  }
}
