import { useEffect, useRef } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { PanelDetent } from './gestures'

export interface DsDetentDrawerProps {
  open: boolean
  detent: PanelDetent
  liveBodyHeight: number | null
  dragging: boolean
  settling?: boolean
  backdropProgress: number
  overlayTarget?: HTMLElement | null
  panelRef: RefObject<HTMLElement | null>
  scrollRef: RefObject<HTMLDivElement | null>
  panelId?: string
  panelClassName?: string
  scrollClassName?: string
  ariaLabel: string
  handleAriaLabel: string
  scrollAriaLabel?: string
  handleValueMin?: number
  handleValueMax?: number
  handleValueNow?: number
  onHandleKeyDown?: (e: ReactKeyboardEvent<HTMLDivElement>) => void
  onStartDrag: (e: ReactPointerEvent<HTMLElement>, source: 'bar' | 'body') => void
  onMoveDrag: (e: ReactPointerEvent<HTMLElement>) => void
  onEndDrag: (e: ReactPointerEvent<HTMLElement>, cancelled?: boolean) => void
  onCancelDrag?: () => void
  onHandleTap: () => void
  onBackdropTap: () => void
  onEscape?: () => void
  children: ReactNode
}

/**
 * Reusable 3-detent bottom drawer (collapsed / half / full) with:
 * - proportional backdrop dimming & tap-to-close (ghost-click safe)
 * - explicit settled heights per detent (55% / 85%) so panel never collapses after spring settles
 * - handle tap-to-close & drag-with-inertia + pull-down from scrolled top
 * - iOS Safari standalone safe (dvh, safe-area, touch-action: none on handle)
 */
export function DsDetentDrawer({
  open,
  detent,
  liveBodyHeight,
  dragging,
  settling = false,
  backdropProgress,
  overlayTarget,
  panelRef,
  scrollRef,
  panelId,
  panelClassName,
  scrollClassName,
  ariaLabel,
  handleAriaLabel,
  scrollAriaLabel,
  handleValueMin = 100,
  handleValueMax = 540,
  handleValueNow = 260,
  onHandleKeyDown,
  onStartDrag,
  onMoveDrag,
  onEndDrag,
  onCancelDrag,
  onHandleTap,
  onBackdropTap,
  onEscape,
  children,
}: DsDetentDrawerProps) {
  const backdropPointerDownRef = useRef(false)
  const openedAtRef = useRef(0)

  useEffect(() => {
    if (open) {
      openedAtRef.current = performance.now()
      backdropPointerDownRef.current = false
    }
  }, [open])

  useEffect(() => {
    if (!open || !onEscape) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Let higher modal bottom sheets handle Escape first
      if (document.querySelector('.ds-sheet-backdrop')) return
      e.preventDefault()
      onEscape()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onEscape])

  if (!open) return null

  const clampedBackdrop = Math.max(0, Math.min(1, backdropProgress))

  const content = (
    <>
      <div
        className="ds-drawer-backdrop"
        aria-hidden="true"
        data-dragging={dragging ? 'true' : undefined}
        style={{ opacity: clampedBackdrop }}
        onPointerDown={e => {
          if (e.target !== e.currentTarget) return
          if (e.button !== 0 && e.pointerType === 'mouse') return
          // Ignore residual events within the same tick as opening
          if (performance.now() - openedAtRef.current < 80) return
          backdropPointerDownRef.current = true
        }}
        onPointerCancel={() => {
          backdropPointerDownRef.current = false
        }}
        onClick={e => {
          if (e.target !== e.currentTarget) return
          const fromSelf = backdropPointerDownRef.current
          backdropPointerDownRef.current = false
          if (!fromSelf) return
          if (performance.now() - openedAtRef.current < 80) return
          onBackdropTap()
        }}
      />
      <section
        ref={panelRef as RefObject<HTMLElement>}
        id={panelId}
        className={['ds-drawer-panel', panelClassName].filter(Boolean).join(' ')}
        role="region"
        aria-label={ariaLabel}
        data-detent={detent}
        data-dragging={dragging ? 'true' : undefined}
        data-settling={settling ? 'true' : undefined}
        style={liveBodyHeight !== null ? { height: `${liveBodyHeight}px`, maxHeight: '85%' } : undefined}
      >
        <div className="ds-drawer-handle-row">
          <div
            className="ds-drawer-handle"
            role="slider"
            tabIndex={0}
            aria-label={handleAriaLabel}
            aria-valuemin={handleValueMin}
            aria-valuemax={handleValueMax}
            aria-valuenow={Math.round(handleValueNow)}
            aria-orientation="vertical"
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onHandleTap()
                return
              }
              onHandleKeyDown?.(e)
            }}
            onPointerDown={e => onStartDrag(e, 'bar')}
            onPointerMove={onMoveDrag}
            onPointerUp={e => onEndDrag(e, false)}
            onPointerCancel={e => {
              if (onCancelDrag) onCancelDrag()
              else onEndDrag(e, true)
            }}
            onClick={() => onHandleTap()}
          >
            <i className="ds-drawer-handle-pill" aria-hidden="true" />
          </div>
        </div>

        <div
          ref={scrollRef}
          className={['ds-drawer-scroll', scrollClassName].filter(Boolean).join(' ')}
          tabIndex={scrollAriaLabel ? 0 : undefined}
          aria-label={scrollAriaLabel}
          onPointerDown={e => onStartDrag(e, 'body')}
          onPointerMove={onMoveDrag}
          onPointerUp={e => onEndDrag(e, false)}
          onPointerCancel={e => {
            if (onCancelDrag) onCancelDrag()
            else onEndDrag(e, true)
          }}
        >
          {children}
        </div>
      </section>
    </>
  )

  return overlayTarget ? createPortal(content, overlayTarget) : content
}
