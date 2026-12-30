import { useEffect, useRef, useState } from 'react'

export interface VisualViewportBounds {
  active: boolean
  top: number
  height: number
  keyboardOpen: boolean
}

const INACTIVE_BOUNDS: VisualViewportBounds = {
  active: false,
  top: 0,
  height: 0,
  keyboardOpen: false,
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'submit',
  'reset',
  'checkbox',
  'radio',
  'range',
  'file',
  'hidden',
])

export function isTextEntryElement(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false
  if (el.tagName === 'TEXTAREA') return true
  if (el.tagName !== 'INPUT') return false
  const type = ((el as HTMLInputElement).type || 'text').toLowerCase()
  return !NON_TEXT_INPUT_TYPES.has(type)
}

export function blurActiveTextInput(): void {
  if (typeof document === 'undefined') return
  const active = document.activeElement
  if (isTextEntryElement(active) && typeof active.blur === 'function') {
    active.blur()
  }
}

export function shouldAutoFocusOnOpen(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches
}

export function computeVisualViewportBounds(input: {
  isMobile: boolean
  innerHeight: number
  vvHeight: number
  vvOffsetTop: number
  baselineHeight: number
  textFocused: boolean
}): VisualViewportBounds {
  if (!input.isMobile) return INACTIVE_BOUNDS
  const height = Math.max(180, Math.round(input.vvHeight))
  const top = Math.max(0, Math.round(input.vvOffsetTop))
  const keyboardOpen =
    input.innerHeight - height > 90 ||
    (input.textFocused && input.baselineHeight - height > 100) ||
    input.baselineHeight - height > 140
  return {
    active: true,
    top,
    height,
    keyboardOpen,
  }
}

function readIsMobileViewport(): boolean {
  if (typeof window === 'undefined') return false
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(max-width: 899px)').matches
  }
  return window.innerWidth < 900
}

function readCurrentBounds(
  baselineHeightRef: { current: number },
  lastWidthRef: { current: number },
): VisualViewportBounds {
  const isMobile = readIsMobileViewport()
  if (!isMobile) return INACTIVE_BOUNDS
  const width = window.innerWidth || 0
  const vv = window.visualViewport
  const innerHeight = window.innerHeight || 0
  const vvHeight = vv?.height ?? innerHeight
  const vvOffsetTop = vv?.offsetTop ?? 0
  const textFocused = isTextEntryElement(document.activeElement)

  if (Math.abs(width - lastWidthRef.current) > 40) {
    lastWidthRef.current = width
    baselineHeightRef.current = Math.max(innerHeight, vvHeight)
  } else if (!textFocused) {
    baselineHeightRef.current = Math.max(baselineHeightRef.current, innerHeight, vvHeight)
  }

  return computeVisualViewportBounds({
    isMobile,
    innerHeight,
    vvHeight,
    vvOffsetTop,
    baselineHeight: baselineHeightRef.current,
    textFocused,
  })
}

export function useVisualViewport(enabled: boolean): VisualViewportBounds {
  const baselineHeightRef = useRef(0)
  const lastWidthRef = useRef(0)
  const [bounds, setBounds] = useState<VisualViewportBounds>(() => {
    if (!enabled || typeof window === 'undefined') return INACTIVE_BOUNDS
    lastWidthRef.current = window.innerWidth || 0
    baselineHeightRef.current = Math.max(window.innerHeight || 0, window.visualViewport?.height ?? 0)
    return readCurrentBounds(baselineHeightRef, lastWidthRef)
  })

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      setBounds(prev => (prev.active ? INACTIVE_BOUNDS : prev))
      return
    }

    const timers = new Set<number>()

    const update = () => {
      const next = readCurrentBounds(baselineHeightRef, lastWidthRef)
      setBounds(prev =>
        prev.active === next.active &&
        prev.top === next.top &&
        prev.height === next.height &&
        prev.keyboardOpen === next.keyboardOpen
          ? prev
          : next,
      )
    }

    const scheduleDelayedUpdates = () => {
      update()
      for (const delay of [150, 320]) {
        const timer = window.setTimeout(() => {
          timers.delete(timer)
          update()
        }, delay)
        timers.add(timer)
      }
    }

    if (baselineHeightRef.current === 0) {
      lastWidthRef.current = window.innerWidth || 0
      baselineHeightRef.current = Math.max(window.innerHeight || 0, window.visualViewport?.height ?? 0)
    }
    update()

    const vv = window.visualViewport
    vv?.addEventListener('resize', update)
    vv?.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    window.addEventListener('orientationchange', scheduleDelayedUpdates)
    document.addEventListener('focusin', scheduleDelayedUpdates)
    document.addEventListener('focusout', scheduleDelayedUpdates)

    return () => {
      vv?.removeEventListener('resize', update)
      vv?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
      window.removeEventListener('orientationchange', scheduleDelayedUpdates)
      document.removeEventListener('focusin', scheduleDelayedUpdates)
      document.removeEventListener('focusout', scheduleDelayedUpdates)
      for (const timer of timers) window.clearTimeout(timer)
      timers.clear()
    }
  }, [enabled])

  return enabled ? bounds : INACTIVE_BOUNDS
}
