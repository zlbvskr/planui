/**
 * Instant delegated pressed-state feedback on pointerdown.
 * - Buttons & chips: scale(0.96) + 8% lightened background
 * - Rows: #1A1A1D background
 * - Cancels immediately if finger moves > 8px or scrolling starts.
 * - Return transition is handled in CSS (150ms).
 */

export const PRESS_CANCEL_SLOP_PX = 8

const ROW_SELECTOR = [
  '.ds-row-surface',
  '.balance-sphere-surface',
  '.proj-card-btn',
  '.proj-stage-header',
  '.goal-card-surface',
  '.month-upcoming-row',
].join(', ')

const CONTROL_SELECTOR = [
  '.ds-btn',
  '.ds-chip',
  '.ds-segment',
  '.ds-nav-item',
  '.ds-back-row',
  '.ds-filter-option',
  '.ds-color-dot-btn',
  '.week-day',
  '.month-trigger',
  '.balance-focus-chip',
  '.all-day-chip',
  '.ready-toggle',
  '.month-upcoming-handle',
  '.goal-jump-chip',
  '.app-header-back',
  '.header-date-jump',
  '.month-day',
].join(', ')

export function shouldCancelPress(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
  slop = PRESS_CANCEL_SLOP_PX,
): boolean {
  return Math.hypot(currentX - startX, currentY - startY) > slop
}

function isDisabled(el: HTMLElement): boolean {
  if ('disabled' in el && (el as HTMLButtonElement).disabled) return true
  if (el.getAttribute('aria-disabled') === 'true') return true
  return false
}

function resolvePressTarget(target: EventTarget | null): { el: HTMLElement; kind: 'control' | 'row' } | null {
  if (!(target instanceof HTMLElement)) return null
  if (target.closest('.ds-row-check, .timed-task-check, input, textarea')) return null

  const control = target.closest<HTMLElement>(CONTROL_SELECTOR)
  const row = target.closest<HTMLElement>(ROW_SELECTOR)

  if (control && (!row || row.contains(control))) {
    if (isDisabled(control)) return null
    return { el: control, kind: 'control' }
  }
  if (row) {
    if (isDisabled(row)) return null
    return { el: row, kind: 'row' }
  }
  return null
}

let installed = false

export function installPressFeedback(): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined' || installed) {
    return () => {}
  }
  installed = true

  let active: { el: HTMLElement; pointerId: number; startX: number; startY: number } | null = null

  const clear = () => {
    if (!active) return
    delete active.el.dataset.pressed
    delete active.el.dataset.pressKind
    active = null
  }

  const onPointerDown = (e: PointerEvent) => {
    if (!e.isPrimary) {
      clear()
      return
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return
    clear()
    const match = resolvePressTarget(e.target)
    if (!match) return
    match.el.dataset.pressed = 'true'
    match.el.dataset.pressKind = match.kind
    active = {
      el: match.el,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
    }
  }

  const onPointerMove = (e: PointerEvent) => {
    if (!active || active.pointerId !== e.pointerId) return
    if (shouldCancelPress(active.startX, active.startY, e.clientX, e.clientY)) {
      clear()
    }
  }

  const onPointerEnd = (e: PointerEvent) => {
    if (!active || active.pointerId !== e.pointerId) return
    clear()
  }

  const onScroll = () => {
    if (active) clear()
  }

  document.addEventListener('pointerdown', onPointerDown, true)
  document.addEventListener('pointermove', onPointerMove, true)
  document.addEventListener('pointerup', onPointerEnd, true)
  document.addEventListener('pointercancel', onPointerEnd, true)
  window.addEventListener('scroll', onScroll, true)
  window.addEventListener('blur', clear)

  return () => {
    clear()
    installed = false
    document.removeEventListener('pointerdown', onPointerDown, true)
    document.removeEventListener('pointermove', onPointerMove, true)
    document.removeEventListener('pointerup', onPointerEnd, true)
    document.removeEventListener('pointercancel', onPointerEnd, true)
    window.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('blur', clear)
  }
}
