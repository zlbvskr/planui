import { easeSheetCurve } from '../balance/wheelAnimation'

export type TimelineJumpPlan =
  | { readonly kind: 'instant' }
  | { readonly kind: 'smooth-in-window'; readonly fromTop: number; readonly toTop: number; readonly durationMs: number }
  | { readonly kind: 'smooth-cross-window'; readonly approachOffsetPx: number; readonly durationMs: number }

/**
 * Decides how ContinuousTimeline should transition to a jump target.
 * - Initial mount, Month->Day open, or prefers-reduced-motion: instant snap.
 * - Day-to-Day switch inside current 7-day window: smooth eased scroll to exact targetTop.
 * - Day-to-Day switch outside current 7-day window (e.g. week swipe): recenter + smooth directional glide.
 */
export function planTimelineJump(input: {
  targetDate: string
  currentCenterDate: string
  windowDates: readonly string[]
  currentScrollTop: number
  targetTop: number | null
  smooth: boolean
  reducedMotion: boolean
}): TimelineJumpPlan {
  if (!input.smooth || input.reducedMotion) {
    return { kind: 'instant' }
  }

  if (input.windowDates.includes(input.targetDate) && input.targetTop !== null) {
    const distance = Math.abs(input.targetTop - input.currentScrollTop)
    if (distance < 2) return { kind: 'instant' }
    const durationMs = Math.round(Math.max(260, Math.min(360, 240 + distance * 0.04)))
    return {
      kind: 'smooth-in-window',
      fromTop: input.currentScrollTop,
      toTop: input.targetTop,
      durationMs,
    }
  }

  const direction = input.targetDate >= input.currentCenterDate ? -1 : 1
  return {
    kind: 'smooth-cross-window',
    approachOffsetPx: direction * 220,
    durationMs: 280,
  }
}

/**
 * Smoothly animates an element's `scrollTop` using the Block B sheet easing curve.
 * Returns a cancellation function that stops the animation immediately.
 */
export function animateScrollTop(options: {
  element: HTMLElement
  from: number
  to: number
  durationMs: number
  onFrame?: (currentTop: number) => void
  onComplete?: () => void
}): () => void {
  const { element, from, to, durationMs, onFrame, onComplete } = options
  if (typeof requestAnimationFrame !== 'function' || durationMs <= 0 || Math.abs(to - from) < 1) {
    element.scrollTop = to
    onFrame?.(to)
    onComplete?.()
    return () => {}
  }

  let cancelled = false
  let frame = 0
  const start = performance.now()

  const tick = (now: number) => {
    if (cancelled) return
    const rawT = Math.min(1, Math.max(0, (now - start) / durationMs))
    const eased = easeSheetCurve(rawT)
    const nextTop = from + (to - from) * eased
    element.scrollTop = nextTop
    onFrame?.(nextTop)
    if (rawT >= 1) {
      element.scrollTop = to
      onComplete?.()
      return
    }
    frame = requestAnimationFrame(tick)
  }

  frame = requestAnimationFrame(tick)

  return () => {
    cancelled = true
    if (frame) cancelAnimationFrame(frame)
  }
}
