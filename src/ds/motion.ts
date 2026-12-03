/**
 * Unified Motion System tokens & spring physics for native iPhone feel.
 * Only transform and opacity (plus grid-template-rows for row collapse) should animate.
 */

export const MOTION = {
  sheet: {
    ease: 'cubic-bezier(0.22, 1, 0.36, 1)',
    openMs: 260,
    closeMs: 220,
  },
  small: {
    ease: 'cubic-bezier(0.2, 0, 0, 1)',
    openMs: 180,
    closeMs: 135, // 75% of openMs
  },
  pop: {
    ease: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
    ms: 240,
  },
  pressMs: 80,
  pressReleaseMs: 150,
  tabFadeMs: 120,
  checkPopMs: 120,
  rowMotionMs: 220,
  rowSlideMs: 200,
  progressMs: 400,
  scoreColorMs: 300,
  monthOpenMs: 260,
  monthCloseMs: 200,
  dayPulseMs: 160,
  reducedFadeMs: 120,
} as const

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function resolveMotionDuration(
  kind: 'sheet' | 'small',
  phase: 'open' | 'close',
  reduced = prefersReducedMotion(),
): number {
  if (reduced) return MOTION.reducedFadeMs
  return phase === 'open' ? MOTION[kind].openMs : MOTION[kind].closeMs
}

export interface SpringConfig {
  stiffness: number
  damping: number
  mass?: number
  precision?: number
}

export interface SpringState {
  value: number
  velocity: number
}

export const SPRING_PRESETS = {
  sheet: { stiffness: 380, damping: 36, mass: 1, precision: 0.5 },
  snap: { stiffness: 460, damping: 38, mass: 1, precision: 0.4 },
} as const satisfies Record<string, SpringConfig>

/**
 * Pure semi-implicit Euler spring integrator (sub-stepped for frame stability).
 */
export function stepSpring(
  state: SpringState,
  target: number,
  dtSeconds: number,
  config: SpringConfig = SPRING_PRESETS.snap,
): { value: number; velocity: number; settled: boolean } {
  const mass = config.mass ?? 1
  const precision = config.precision ?? 0.5
  const clampedDt = Math.min(0.064, Math.max(0.001, dtSeconds))
  const subSteps = clampedDt > 0.02 ? 2 : 1
  const h = clampedDt / subSteps

  let x = state.value
  let v = state.velocity

  for (let i = 0; i < subSteps; i++) {
    const force = -config.stiffness * (x - target) - config.damping * v
    const accel = force / mass
    v += accel * h
    x += v * h
  }

  const settled = Math.abs(target - x) <= precision && Math.abs(v) <= precision * 4
  if (settled) {
    return { value: target, velocity: 0, settled: true }
  }
  return { value: x, velocity: v, settled: false }
}

export function animateSpring(options: {
  from: number
  to: number
  velocity?: number
  config?: SpringConfig
  onUpdate: (value: number) => void
  onComplete?: () => void
}): () => void {
  const { from, to, velocity = 0, config = SPRING_PRESETS.snap, onUpdate, onComplete } = options

  if (
    prefersReducedMotion() ||
    typeof requestAnimationFrame !== 'function' ||
    (Math.abs(to - from) <= (config.precision ?? 0.5) && Math.abs(velocity) < 5)
  ) {
    onUpdate(to)
    onComplete?.()
    return () => {}
  }

  let cancelled = false
  let frame = 0
  let last = performance.now()
  let state: SpringState = { value: from, velocity }

  const tick = (now: number) => {
    if (cancelled) return
    const dtSeconds = Math.min(0.064, Math.max(0.001, (now - last) / 1000))
    last = now
    const next = stepSpring(state, to, dtSeconds, config)
    state = { value: next.value, velocity: next.velocity }
    onUpdate(next.value)
    if (next.settled) {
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

