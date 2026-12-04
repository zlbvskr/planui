import { useRef } from 'react'
import type { BalanceAssessment, LifeArea } from '../domain/types'
import { contrastInkColor } from '../ds/color'
import { DsAnimatedNumber, DsIcon } from '../ds/components'
import { DRAG_LONG_PRESS_MS, trySetPointerCapture } from '../ds/gestures'
import { useSwipeRow } from '../ds/useSwipeRow'
import { t, useLocale } from '../i18n'

export function BalanceSphereRow({
  sphere,
  index,
  latest,
  goalsCount,
  canQuickDelete,
  canReorder,
  isReordering,
  isSettling,
  entering,
  reorderOffsetY,
  onTap,
  onSwipeLeft,
  onSwipeRight,
  onStartReorder,
  onMoveReorder,
  onEndReorder,
  onCancelReorder,
  registerRowEl,
}: {
  sphere: LifeArea
  index: number
  latest: BalanceAssessment | null
  goalsCount: number
  canQuickDelete: boolean
  canReorder: boolean
  isReordering: boolean
  isSettling: boolean
  entering?: boolean
  reorderOffsetY: number
  onTap: () => void
  onSwipeLeft: () => void
  onSwipeRight: () => void
  onStartReorder: (sphereId: string, pointerId: number, clientY: number) => void
  onMoveReorder: (pointerId: number, clientY: number) => void
  onEndReorder: (pointerId: number) => void
  onCancelReorder: (pointerId: number) => void
  registerRowEl: (id: string, el: HTMLLIElement | null) => void
}) {
  useLocale()
  const surfaceRef = useRef<HTMLDivElement>(null)
  const reorderPointerRef = useRef<number | null>(null)

  const swipe = useSwipeRow({
    allowLeft: true,
    allowRight: true,
    collapseOnLeft: canQuickDelete,
    collapseOnRight: goalsCount === 0,
    rightHaptic: goalsCount === 0 ? 'success' : 'tick',
    longPressMs: DRAG_LONG_PRESS_MS,
    onSwipeLeft,
    onSwipeRight,
    onLongPress: canReorder
      ? nativeEvent => {
          reorderPointerRef.current = nativeEvent.pointerId
          if (surfaceRef.current) {
            delete surfaceRef.current.dataset.pressed
            delete surfaceRef.current.dataset.pressKind
            trySetPointerCapture(surfaceRef.current, nativeEvent.pointerId)
          }
          onStartReorder(sphere.id, nativeEvent.pointerId, nativeEvent.clientY)
        }
      : undefined,
  })

  const transform = isReordering
    ? `translate3d(0, ${reorderOffsetY}px, 0) scale(${isSettling ? 1 : 1.03})`
    : swipe.offsetX !== 0
      ? `translate3d(${swipe.offsetX}px, 0, 0)`
      : undefined

  return (
    <li
      ref={el => registerRowEl(sphere.id, el)}
      className="balance-sphere-item"
      data-sphere-id={sphere.id}
      data-swipe={swipe.swipeState}
      data-reordering={isReordering ? 'true' : undefined}
      data-entering={entering ? 'true' : undefined}
      data-collapsing={swipe.collapsing ? 'true' : undefined}
    >
      <div className="ds-row-collapse-inner">
        <div className="ds-row-actions-bg" aria-hidden="true">
          <span className="ds-row-action-left">
            <span
              className="ds-row-action-icon"
              data-threshold={swipe.thresholdSide === 'right' ? 'true' : undefined}
            >
              <DsIcon name="check" />
            </span>
            <span>{t('common.toArchive')}</span>
          </span>
          <span className="ds-row-action-right">
            <span>{t('common.delete')}</span>
            <span
              className="ds-row-action-icon"
              data-threshold={swipe.thresholdSide === 'left' ? 'true' : undefined}
            >
              <DsIcon name="trash" />
            </span>
          </span>
        </div>

        <div
          ref={surfaceRef}
          className="balance-sphere-surface"
          data-dragging={swipe.dragging ? 'true' : undefined}
          data-sliding-out={swipe.slidingOut ? 'true' : undefined}
          data-reordering={isReordering ? 'true' : undefined}
          data-settling={isSettling ? 'true' : undefined}
          style={transform ? { transform } : undefined}
          onPointerDown={e => {
            reorderPointerRef.current = null
            swipe.surfaceProps.onPointerDown(e)
          }}
          onPointerMove={e => {
            if (reorderPointerRef.current !== null && reorderPointerRef.current === e.pointerId) {
              e.preventDefault()
              onMoveReorder(e.pointerId, e.clientY)
              return
            }
            swipe.surfaceProps.onPointerMove(e)
          }}
          onPointerUp={e => {
            if (reorderPointerRef.current !== null && reorderPointerRef.current === e.pointerId) {
              reorderPointerRef.current = null
              onEndReorder(e.pointerId)
            }
            swipe.surfaceProps.onPointerUp(e)
          }}
          onPointerCancel={e => {
            if (reorderPointerRef.current !== null) {
              reorderPointerRef.current = null
              onCancelReorder(e.pointerId)
            }
            swipe.surfaceProps.onPointerCancel()
          }}
        >
          <button
            type="button"
            className="balance-sphere-hit"
            onClick={() => {
              if (swipe.suppressClickRef.current) {
                swipe.suppressClickRef.current = false
                return
              }
              onTap()
            }}
          >
            <span className="balance-sphere-main">
              <span className="balance-sphere-index">{index}</span>
              <span
                className="balance-sphere-dot"
                style={{ background: sphere.color }}
                aria-hidden="true"
              />
              <span className="balance-sphere-name">{sphere.name}</span>
            </span>

            {latest ? (
              <span
                className="balance-score-pill"
                style={{
                  background: sphere.color,
                  color: contrastInkColor(sphere.color),
                }}
              >
                <DsAnimatedNumber value={latest.score} />
              </span>
            ) : (
              <span className="balance-score-pill balance-score-pill-empty">–</span>
            )}
          </button>
        </div>
      </div>
    </li>
  )
}
