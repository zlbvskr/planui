/**
 * Native iPhone PWA shell guards:
 * - Prevents Safari pinch/double-tap page zoom (gesturestart, gesturechange, dblclick)
 *   without interfering with GoalsTimeline's own touch-based pinch zoom.
 * - Prevents browser contextmenu on non-input UI elements.
 * - Closes the iOS keyboard on Enter for single-line inputs after form submit / on keyup so native form submission still fires.
 */

function isTextInputTarget(target: EventTarget | null): target is HTMLInputElement | HTMLTextAreaElement {
  if (!target || typeof target !== 'object') return false
  const tag = (target as { tagName?: unknown }).tagName
  return tag === 'INPUT' || tag === 'TEXTAREA'
}

function isSingleLineTextInput(target: EventTarget | null): target is HTMLInputElement {
  if (!target || typeof target !== 'object') return false
  const el = target as Partial<HTMLInputElement>
  if (el.tagName !== 'INPUT') return false
  const nonKeyboardTypes = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'file', 'hidden'])
  return !nonKeyboardTypes.has((el.type ?? 'text').toLowerCase())
}

export function installNativeZoomGuards(target: EventTarget = document): () => void {
  const preventGesture = (event: Event) => {
    event.preventDefault()
  }

  const preventDoubleClick = (event: Event) => {
    event.preventDefault()
  }

  const preventContextMenu = (event: Event) => {
    if (isTextInputTarget(event.target)) return
    event.preventDefault()
  }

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

  const opts: AddEventListenerOptions = { passive: false }
  target.addEventListener('gesturestart', preventGesture, opts)
  target.addEventListener('gesturechange', preventGesture, opts)
  target.addEventListener('dblclick', preventDoubleClick, opts)
  target.addEventListener('contextmenu', preventContextMenu, opts)
  target.addEventListener('keyup', handleEnterDismiss)
  target.addEventListener('submit', handleSubmitDismiss)

  return () => {
    target.removeEventListener('gesturestart', preventGesture, opts)
    target.removeEventListener('gesturechange', preventGesture, opts)
    target.removeEventListener('dblclick', preventDoubleClick, opts)
    target.removeEventListener('contextmenu', preventContextMenu, opts)
    target.removeEventListener('keyup', handleEnterDismiss)
    target.removeEventListener('submit', handleSubmitDismiss)
  }
}
