/**
 * Tactile feedback for iOS 17.4+ via hidden <input type="checkbox" switch> + label.click().
 * Invoked synchronously inside user gestures. Silently no-ops where unsupported.
 */

export type HapticKind = 'tick' | 'success' | 'warning'

export const HAPTIC_MIN_INTERVAL_MS = 40
export const HAPTIC_PATTERN_GAP_MS = 55

const PULSE_COUNT: Record<HapticKind, number> = {
  tick: 1,
  success: 2,
  warning: 3,
}

export interface HapticController {
  trigger: (kind: HapticKind) => boolean
  reset: () => void
}

export function createHapticController(deps: {
  pulse: () => void
  now?: () => number
  schedule?: (fn: () => void, delayMs: number) => unknown
  minIntervalMs?: number
  patternGapMs?: number
}): HapticController {
  const getNow = deps.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()))
  const schedule =
    deps.schedule ??
    ((fn: () => void, delayMs: number) => {
      if (typeof window !== 'undefined') return window.setTimeout(fn, delayMs)
      return setTimeout(fn, delayMs)
    })
  const minInterval = deps.minIntervalMs ?? HAPTIC_MIN_INTERVAL_MS
  const patternGap = Math.max(minInterval, deps.patternGapMs ?? HAPTIC_PATTERN_GAP_MS)

  let lastPulseAt = -Infinity

  const safePulse = () => {
    try {
      deps.pulse()
    } catch {
      // Silently ignore unsupported environments
    }
  }

  return {
    trigger(kind: HapticKind): boolean {
      const current = getNow()
      if (current - lastPulseAt < minInterval) return false

      const count = PULSE_COUNT[kind]
      lastPulseAt = current
      safePulse()

      for (let i = 1; i < count; i++) {
        schedule(() => {
          const ts = getNow()
          if (ts - lastPulseAt < minInterval - 1) return
          lastPulseAt = ts
          safePulse()
        }, patternGap * i)
      }
      return true
    },
    reset() {
      lastPulseAt = -Infinity
    },
  }
}

let cachedLabel: HTMLLabelElement | null = null

function ensureSwitchLabel(): HTMLLabelElement | null {
  if (typeof document === 'undefined' || !document.body) return null
  if (cachedLabel && cachedLabel.isConnected) return cachedLabel

  try {
    const label = document.createElement('label')
    const input = document.createElement('input')
    const id = 'ds-haptic-switch'
    input.type = 'checkbox'
    input.id = id
    input.setAttribute('switch', '')
    input.setAttribute('aria-hidden', 'true')
    input.tabIndex = -1

    label.htmlFor = id
    label.setAttribute('aria-hidden', 'true')
    label.dataset.hapticProxy = 'true'
    label.style.cssText =
      'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden;clip-path:inset(50%);'
    label.appendChild(input)
    document.body.appendChild(label)
    cachedLabel = label
    return label
  } catch {
    return null
  }
}

function triggerDomSwitchPulse(): void {
  const label = ensureSwitchLabel()
  if (!label) return
  try {
    label.click()
  } catch {
    // Silent no-op on restricted contexts
  }
}

const defaultHaptic = createHapticController({
  pulse: triggerDomSwitchPulse,
})

export function haptic(kind: HapticKind): void {
  defaultHaptic.trigger(kind)
}
