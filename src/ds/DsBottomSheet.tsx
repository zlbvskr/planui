import { useEffect, useId, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  rubberBand,
  sheetBackdropProgress,
  shouldCloseSheetByGesture,
  trySetPointerCapture,
} from './gestures'
import { animateSpring, resolveMotionDuration, SPRING_PRESETS } from './motion'
import { DsIcon } from './DsIcon'
import { DsIconButton } from './DsPrimitives'
import { historyStack } from '../ui/history-stack'
import { t, useLocale } from '../i18n'

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function isTopmostDialog(el: HTMLElement | null): boolean {
  if (!el || typeof document === 'undefined') return false
  const openDialogs = document.querySelectorAll<HTMLElement>(
    '[role="dialog"][aria-modal="true"]:not([data-state="closing"]):not([data-state="closed"])',
  )
  return openDialogs.length > 0 && openDialogs[openDialogs.length - 1] === el
}

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(el => {
    if (el.tabIndex < 0) return false
    if (el.classList.contains('sr-only')) return false
    if (el.closest('[inert], [aria-hidden="true"]')) return false
    if (el.getClientRects().length === 0) return false
    const style = window.getComputedStyle(el)
    return style.visibility !== 'hidden' && style.display !== 'none'
  })
}

export function trapDialogTab(event: KeyboardEvent, container: HTMLElement): void {
  if (event.key !== 'Tab') return
  const focusables = getFocusableElements(container)
  if (focusables.length === 0) {
    event.preventDefault()
    container.focus({ preventScroll: true })
    return
  }
  const first = focusables[0]!
  const last = focusables[focusables.length - 1]!
  const active = document.activeElement
  if (!container.contains(active)) {
    event.preventDefault()
    ;(event.shiftKey ? last : first).focus()
    return
  }
  if (event.shiftKey && (active === first || active === container)) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && active === last) {
    event.preventDefault()
    first.focus()
  }
}

/* Unified Bottom Sheet — grab handle, title, close button, dirty discard guard, sticky footer, iOS visualViewport keyboard lift */
export function DsBottomSheet({
  open,
  title,
  ariaLabel,
  dirty = false,
  variant = 'sheet',
  footer,
  onClose,
  children,
}: {
  open: boolean
  title?: string
  ariaLabel?: string
  dirty?: boolean
  variant?: 'sheet' | 'drawer'
  footer?: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  const locale = useLocale()
  const titleId = useId()
  const [phase, setPhase] = useState<'closed' | 'opening' | 'open' | 'closing'>(() =>
    open ? 'opening' : 'closed',
  )
  const [dragY, setDragY] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [springing, setSpringing] = useState(false)
  const [closingFromDrag, setClosingFromDrag] = useState(false)
  const [closingHidden, setClosingHidden] = useState(false)
  const [confirmingDiscard, setConfirmingDiscard] = useState(false)
  const [viewportMetrics, setViewportMetrics] = useState<{ insetBottom: number; availableHeight: number | null }>({
    insetBottom: 0,
    availableHeight: null,
  })

  const sheetRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const dragYRef = useRef(0)
  dragYRef.current = dragY
  const springCancelRef = useRef<(() => void) | null>(null)
  const dragRef = useRef<{
    id: number
    startX: number
    startY: number
    lastY: number
    lastTime: number
    velocityY: number
    fromBody: boolean
    active: boolean
    sheetHeight: number
  } | null>(null)
  const phaseTimerRef = useRef<number | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty

  const cancelSpring = () => {
    if (springCancelRef.current) {
      springCancelRef.current()
      springCancelRef.current = null
    }
    setSpringing(false)
  }

  const historyEntryId = `sheet:${titleId}`
  const closedInstantlyRef = useRef(false)

  const closeImmediately = () => {
    cancelSpring()
    if (phaseTimerRef.current !== null) {
      window.clearTimeout(phaseTimerRef.current)
      phaseTimerRef.current = null
    }
    closedInstantlyRef.current = true
    setConfirmingDiscard(false)
    setPhase('closed')
    setDragY(0)
    setDragging(false)
    setClosingFromDrag(false)
    onCloseRef.current()
  }

  const performClose = (fromDrag = false) => {
    if (phaseRef.current === 'closing' || phaseRef.current === 'closed') return
    cancelSpring()
    if (phaseTimerRef.current !== null) {
      window.clearTimeout(phaseTimerRef.current)
      phaseTimerRef.current = null
    }
    setConfirmingDiscard(false)
    if (fromDrag) setClosingFromDrag(true)
    setPhase('closing')
    const closeDuration = resolveMotionDuration('sheet', 'close')
    phaseTimerRef.current = window.setTimeout(() => {
      phaseTimerRef.current = null
      setPhase('closed')
      setDragY(0)
      setDragging(false)
      setClosingFromDrag(false)
      onCloseRef.current()
    }, closeDuration)
  }

  const springBackToRest = (fromY: number, velocityPxPerMs = 0) => {
    setSpringing(true)
    springCancelRef.current = animateSpring({
      from: fromY,
      to: 0,
      velocity: velocityPxPerMs * 1000,
      config: SPRING_PRESETS.sheet,
      onUpdate: val => setDragY(val),
      onComplete: () => {
        springCancelRef.current = null
        setSpringing(false)
        setDragY(0)
      },
    })
  }

  const requestClose = (fromDrag = false, fromDragY = 0, fromVelocity = 0) => {
    if (phaseRef.current === 'closing' || phaseRef.current === 'closed') return
    if (dirtyRef.current) {
      setConfirmingDiscard(true)
      if (fromDrag && fromDragY !== 0) {
        springBackToRest(fromDragY, fromVelocity)
      }
      return
    }
    performClose(fromDrag)
  }

  // Clear discard prompt automatically if dirty resets to false
  useEffect(() => {
    if (!dirty && confirmingDiscard) setConfirmingDiscard(false)
  }, [dirty, confirmingDiscard])

  // Topmost modal keyboard handling (Escape close + Tab focus trap)
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopmostDialog(sheetRef.current)) return
      if (event.key === 'Escape') {
        if (event.defaultPrevented) return
        event.preventDefault()
        requestClose(false)
        return
      }
      if (event.key === 'Tab' && sheetRef.current) {
        trapDialogTab(event, sheetRef.current)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  // Move initial focus inside open modal sheet and restore trigger focus on close
  useEffect(() => {
    if (open) {
      if (!previousFocusRef.current && document.activeElement instanceof HTMLElement) {
        previousFocusRef.current = document.activeElement
      }
      const rafId = window.requestAnimationFrame(() => {
        const sheet = sheetRef.current
        if (sheet && !sheet.contains(document.activeElement)) {
          sheet.focus({ preventScroll: true })
        }
      })
      return () => window.cancelAnimationFrame(rafId)
    }

    const prev = previousFocusRef.current
    if (prev) {
      previousFocusRef.current = null
      if (prev.isConnected) prev.focus({ preventScroll: true })
    }
  }, [open])

  useEffect(() => {
    return () => {
      const prev = previousFocusRef.current
      if (prev) {
        previousFocusRef.current = null
        if (prev.isConnected) prev.focus({ preventScroll: true })
      }
    }
  }, [])

  // Track visualViewport so sheet lifts cleanly above iOS software keyboard
  useEffect(() => {
    if (!open || typeof window === 'undefined') return
    const vv = window.visualViewport
    if (!vv) return
    const update = () => {
      const keyboardHeight = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))
      setViewportMetrics({
        insetBottom: keyboardHeight,
        availableHeight: keyboardHeight > 40 ? Math.max(240, Math.round(vv.height - 16)) : null,
      })
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      setViewportMetrics({ insetBottom: 0, availableHeight: null })
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    historyStack.push(historyEntryId, 'sheet', ({ fromSystemSwipe }) => {
      if (fromSystemSwipe && !dirtyRef.current) {
        closeImmediately()
      } else {
        requestClose(false)
      }
    })
    return () => {
      historyStack.remove(historyEntryId)
    }
  }, [open, historyEntryId])

  useEffect(() => {
    cancelSpring()
    if (phaseTimerRef.current !== null) {
      window.clearTimeout(phaseTimerRef.current)
      phaseTimerRef.current = null
    }
    if (open) {
      closedInstantlyRef.current = false
      setClosingFromDrag(false)
      setClosingHidden(false)
      setConfirmingDiscard(false)
      setDragY(0)
      setDragging(false)
      setPhase('opening')
      const openDuration = resolveMotionDuration('sheet', 'open')
      phaseTimerRef.current = window.setTimeout(() => {
        phaseTimerRef.current = null
        setPhase('open')
      }, openDuration)
    } else {
      setConfirmingDiscard(false)
      if (closedInstantlyRef.current) {
        closedInstantlyRef.current = false
        setPhase('closed')
        return
      }
      setPhase(prev => {
        if (prev === 'closed') return 'closed'
        const closeDuration = resolveMotionDuration('sheet', 'close')
        phaseTimerRef.current = window.setTimeout(() => {
          phaseTimerRef.current = null
          setPhase('closed')
          setDragY(0)
          setDragging(false)
          setClosingFromDrag(false)
        }, closeDuration)
        return 'closing'
      })
    }
    return () => {
      cancelSpring()
      if (phaseTimerRef.current !== null) {
        window.clearTimeout(phaseTimerRef.current)
        phaseTimerRef.current = null
      }
    }
  }, [open])

  if (phase === 'closed') return null

  const measuredHeight = sheetRef.current?.getBoundingClientRect().height || 360
  const backdropAlpha =
    closingFromDrag && phase === 'closing'
      ? 0
      : dragging || springing
        ? sheetBackdropProgress(dragY, measuredHeight)
        : undefined

  const sheetTransform =
    closingFromDrag && phase === 'closing'
      ? 'translate3d(0, 100%, 0)'
      : dragY !== 0
        ? `translate3d(0, ${dragY}px, 0)`
        : undefined

  const startDragGesture = (e: ReactPointerEvent<HTMLElement>, fromBody: boolean) => {
    if (phaseRef.current === 'closing' || phaseRef.current === 'closed') return
    if (e.button !== 0 && e.pointerType === 'mouse') return
    const target = e.target as HTMLElement
    if (target.closest('button, a, input, textarea, select, [role="switch"]')) {
      if (!fromBody) return
    }
    if (fromBody) {
      if (target.closest('input[type="range"], input, textarea, select')) return
      const bodyEl = bodyRef.current
      if (bodyEl && bodyEl.scrollTop > 0) return
    }
    cancelSpring()
    const sheetHeight = sheetRef.current?.getBoundingClientRect().height || 360
    dragRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastY: e.clientY,
      lastTime: performance.now(),
      velocityY: 0,
      fromBody,
      active: !fromBody,
      sheetHeight,
    }
    if (!fromBody) {
      setDragging(true)
      trySetPointerCapture(e.currentTarget, e.pointerId)
    }
  }

  const moveDragGesture = (e: ReactPointerEvent<HTMLElement>) => {
    const state = dragRef.current
    if (!state || state.id !== e.pointerId) return

    const dx = e.clientX - state.startX
    const dy = e.clientY - state.startY

    if (!state.active) {
      const bodyEl = bodyRef.current
      if (bodyEl && bodyEl.scrollTop > 0) {
        dragRef.current = null
        return
      }
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        dragRef.current = null
        return
      }
      if (dy < -6) {
        dragRef.current = null
        return
      }
      if (dy > 6 && dy > Math.abs(dx)) {
        state.active = true
        state.startY = e.clientY
        state.lastY = e.clientY
        state.lastTime = performance.now()
        setDragging(true)
        trySetPointerCapture(e.currentTarget, e.pointerId)
      } else {
        return
      }
    }

    const now = performance.now()
    const dt = Math.max(1, now - state.lastTime)
    const instantV = (e.clientY - state.lastY) / dt
    state.velocityY = state.velocityY * 0.35 + instantV * 0.65
    state.lastY = e.clientY
    state.lastTime = now

    const rawDy = e.clientY - state.startY
    const nextY = rawDy < 0 ? rubberBand(rawDy, 72) : rawDy
    setDragY(nextY)
  }

  const finishDragGesture = (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const state = dragRef.current
    if (!state || state.id !== e.pointerId) return
    dragRef.current = null
    if (!state.active) return

    const finalY = dragYRef.current
    const velocity = cancelled ? 0 : state.velocityY
    setDragging(false)

    if (!cancelled && shouldCloseSheetByGesture(finalY, velocity, state.sheetHeight)) {
      requestClose(true, finalY, velocity)
      return
    }

    springBackToRest(finalY, velocity)
  }

  const backdropStyle: React.CSSProperties = {}
  if (backdropAlpha !== undefined) backdropStyle.opacity = backdropAlpha
  if (viewportMetrics.insetBottom > 0) backdropStyle.paddingBottom = `${viewportMetrics.insetBottom}px`

  const sheetStyle: React.CSSProperties = {}
  if (sheetTransform) sheetStyle.transform = sheetTransform
  if (viewportMetrics.availableHeight !== null) {
    sheetStyle.maxHeight = `${viewportMetrics.availableHeight}px`
  }

  const sheetNode = (
    <div
      ref={backdropRef}
      className="ds-sheet-backdrop"
      data-variant={variant}
      data-state={phase}
      data-hidden={closingHidden ? 'true' : undefined}
      data-dragging={dragging || springing ? 'true' : undefined}
      style={Object.keys(backdropStyle).length ? backdropStyle : undefined}
      role="presentation"
      onClick={e => {
        if (e.target === e.currentTarget) requestClose(false)
      }}
    >
      <div
        ref={sheetRef}
        className="ds-sheet"
        tabIndex={-1}
        data-variant={variant}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={!title ? ariaLabel : undefined}
        data-state={phase}
        data-hidden={closingHidden ? 'true' : undefined}
        data-dragging={dragging || springing ? 'true' : undefined}
        data-closing-drag={closingFromDrag && phase === 'closing' ? 'true' : undefined}
        data-has-footer={footer ? 'true' : undefined}
        style={Object.keys(sheetStyle).length ? sheetStyle : undefined}
        onAnimationEnd={e => {
          if (e.target === e.currentTarget && phaseRef.current === 'closing') {
            setClosingHidden(true)
          }
        }}
        onTransitionEnd={e => {
          if (e.target === e.currentTarget && phaseRef.current === 'closing') {
            setClosingHidden(true)
          }
        }}
        onPointerMove={moveDragGesture}
        onPointerUp={e => finishDragGesture(e, false)}
        onPointerCancel={e => finishDragGesture(e, true)}
      >
        <div
          className="ds-sheet-grab"
          data-testid="ds-sheet-grab"
          onPointerDown={e => startDragGesture(e, false)}
        >
          <span className="ds-sheet-grab-bar" aria-hidden="true" />
        </div>
        <div
          className={`ds-sheet-head ${title ? '' : 'ds-sheet-head-compact'}`.trim()}
          onPointerDown={e => startDragGesture(e, false)}
        >
          {title ? (
            <h2 id={titleId} className="ds-t-card ds-sheet-title">
              {title}
            </h2>
          ) : (
            <span className="ds-sheet-title-spacer" aria-hidden="true" />
          )}
          <DsIconButton
            variant="subtle"
            data-testid="ds-sheet-close"
            aria-label={t('common.close', undefined, locale)}
            onClick={() => requestClose(false)}
          >
            <DsIcon name="close" size={16} />
          </DsIconButton>
        </div>

        {confirmingDiscard && (
          <div className="ds-discard-bar" role="alertdialog" aria-label={t('common.discardTitle', undefined, locale)}>
            <span className="ds-t-body ds-discard-title">{t('common.discardTitle', undefined, locale)}</span>
            <div className="ds-discard-actions">
              <button
                type="button"
                className="ds-discard-btn"
                onClick={() => setConfirmingDiscard(false)}
              >
                {t('common.keepEditing', undefined, locale)}
              </button>
              <button
                type="button"
                className="ds-discard-btn ds-discard-btn-danger"
                onClick={() => performClose(false)}
              >
                {t('common.discard', undefined, locale)}
              </button>
            </div>
          </div>
        )}

        <div
          ref={bodyRef}
          className="ds-sheet-body"
          onPointerDown={e => startDragGesture(e, true)}
        >
          {children}
        </div>

        {footer && <div className="ds-sheet-footer">{footer}</div>}
      </div>
    </div>
  )

  if (typeof document === 'undefined') return sheetNode
  const portalRoot = document.getElementById('root') ?? document.body
  return createPortal(sheetNode, portalRoot)
}
