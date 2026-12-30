// Dismiss the on-screen keyboard after a single-line entry.
function isSingleLineTextInput(target: EventTarget | null): target is HTMLInputElement {
  if (!target || typeof target !== 'object') return false
  const el = target as Partial<HTMLInputElement>
  if (el.tagName !== 'INPUT') return false
  const nonKeyboardTypes = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'file', 'hidden'])
  return !nonKeyboardTypes.has((el.type ?? 'text').toLowerCase())
}

export function installNativeInputGuards(target: EventTarget = document): () => void {
  // Safari can ignore viewport scale limits for pinch gestures.
  const preventPageZoom = (event: Event) => event.preventDefault()

  const handleEnterDismiss = (event: Event) => {
    const keyEvent = event as KeyboardEvent
    if (keyEvent.key !== 'Enter') return
    if (!isSingleLineTextInput(event.target)) return
    const input = event.target
    if (typeof input.blur === 'function') {
      input.blur()
    }
  }

  const handleSubmitDismiss = () => {
    if (typeof document === 'undefined') return
    const active = document.activeElement
    if (isSingleLineTextInput(active) && typeof active.blur === 'function') {
      active.blur()
    }
  }

  target.addEventListener('gesturestart', preventPageZoom, { passive: false })
  target.addEventListener('keyup', handleEnterDismiss)
  target.addEventListener('submit', handleSubmitDismiss)

  return () => {
    target.removeEventListener('gesturestart', preventPageZoom)
    target.removeEventListener('keyup', handleEnterDismiss)
    target.removeEventListener('submit', handleSubmitDismiss)
  }
}
