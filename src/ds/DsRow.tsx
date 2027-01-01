import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { haptic } from './haptic'
import { useSwipeRow } from './useSwipeRow'
import { DsCheckCircle, DsIcon } from './DsIcon'
import { DsProgress } from './DsPrimitives'
import { t, useLocale } from '../i18n'

/* Row — NO progress bar, 2-line wrapping title, optional left circle checkbox, optional 3px left folder stripe, swipe left/right + long press */
export function DsRow({
  title,
  meta,
  done = false,
  selected = false,
  checkbox = false,
  checkLabel,
  checkDisabled = false,
  trailingAction,
  children,
  dotColor,
  stripeColor,
  bottomProgress,
  previewSwipe,
  rightSwipeLabel,
  leftSwipeLabel,
  rightHaptic = 'success',
  collapseOnComplete = false,
  collapseOnSwipeLeft = false,
  collapseOnSwipeRight = false,
  entering = false,
  longPressMs,
  onTap,
  onToggleCheck,
  onSwipeLeft,
  onSwipeRight,
  onLongPress,
}: {
  title: string
  meta?: ReactNode
  done?: boolean
  selected?: boolean
  checkbox?: boolean
  checkLabel?: string
  checkDisabled?: boolean
  trailingAction?: ReactNode
  children?: ReactNode
  dotColor?: string
  stripeColor?: string
  bottomProgress?: { value: number; color: string; label?: string }
  previewSwipe?: 'left' | 'right'
  rightSwipeLabel?: string
  leftSwipeLabel?: string
  rightHaptic?: 'success' | 'tick'
  collapseOnComplete?: boolean
  collapseOnSwipeLeft?: boolean
  collapseOnSwipeRight?: boolean
  entering?: boolean
  longPressMs?: number
  onTap?: () => void
  onToggleCheck?: () => void
  onSwipeLeft?: () => void
  onSwipeRight?: () => void
  onLongPress?: (event: PointerEvent) => void
}) {
  const locale = useLocale()
  const resolvedRightLabel = rightSwipeLabel ?? t('common.completedState', undefined, locale)
  const resolvedLeftLabel = leftSwipeLabel ?? t('common.delete', undefined, locale)
  const restingOffset = previewSwipe === 'left' ? -112 : previewSwipe === 'right' ? 112 : 0
  const [optimisticDone, setOptimisticDone] = useState<boolean | null>(null)
  const pendingCheckRef = useRef(false)

  useEffect(() => {
    setOptimisticDone(null)
    pendingCheckRef.current = false
  }, [done])

  const swipe = useSwipeRow({
    allowLeft: Boolean(onSwipeLeft || previewSwipe),
    allowRight: Boolean(onSwipeRight || previewSwipe),
    previewOffset: restingOffset,
    collapseOnLeft: collapseOnSwipeLeft,
    collapseOnRight: collapseOnSwipeRight,
    rightHaptic,
    longPressMs,
    ignoreTargetSelector: '.ds-row-check, .ds-row-trailing',
    onSwipeLeft,
    onSwipeRight,
    onLongPress,
  })

  const visualDone = optimisticDone ?? done

  const handleToggleCheck = () => {
    if (!onToggleCheck || pendingCheckRef.current) return
    if (!visualDone) {
      haptic('success')
      if (collapseOnComplete) {
        pendingCheckRef.current = true
        setOptimisticDone(true)
        swipe.triggerCollapse(400, () => {
          pendingCheckRef.current = false
          onToggleCheck()
        })
        return
      }
      onToggleCheck()
      return
    }
    haptic('tick')
    onToggleCheck()
  }

  return (
    <li
      className="ds-row-wrap"
      data-swipe={swipe.swipeState}
      data-entering={entering ? 'true' : undefined}
      data-collapsing={swipe.collapsing ? 'true' : undefined}
    >
      <div className="ds-row-collapse-inner">
        <div className="ds-row-swipe-header">
          {(onSwipeLeft || onSwipeRight || previewSwipe) && (
            <div className="ds-row-actions-bg" aria-hidden="true">
              <span
                className="ds-row-action-left"
                data-threshold={swipe.thresholdSide === 'right' ? 'true' : undefined}
              >
                <span className="ds-row-action-icon">
                  <DsIcon name="check" />
                </span>
                <span>{resolvedRightLabel}</span>
              </span>
              <span
                className="ds-row-action-right"
                data-threshold={swipe.thresholdSide === 'left' ? 'true' : undefined}
              >
                <span>{resolvedLeftLabel}</span>
                <span className="ds-row-action-icon">
                  <DsIcon name="trash" />
                </span>
              </span>
            </div>
          )}
          <div
            className="ds-row-surface"
            data-dragging={swipe.dragging ? 'true' : undefined}
            data-sliding-out={swipe.slidingOut ? 'true' : undefined}
            data-selected={selected ? 'true' : undefined}
            data-done={visualDone ? 'true' : undefined}
            data-has-stripe={stripeColor ? 'true' : undefined}
            style={swipe.offsetX !== 0 ? { transform: `translate3d(${swipe.offsetX}px, 0, 0)` } : undefined}
            {...swipe.surfaceProps}
          >
            {stripeColor && (
              <span
                className="ds-row-stripe"
                aria-hidden="true"
                style={{ ['--ds-stripe-color' as string]: stripeColor }}
              />
            )}
            {dotColor && !checkbox && (
              <span
                className="ds-row-dot"
                aria-hidden="true"
                style={{ background: dotColor }}
              />
            )}
            {checkbox && (
              <button
                type="button"
                className="ds-row-check"
                aria-label={checkLabel ?? (visualDone
                  ? t('row.returnItemAria', { title }, locale)
                  : t('row.completeItemAria', { title }, locale))}
                disabled={checkDisabled}
                aria-pressed={visualDone}
                onClick={e => {
                  e.stopPropagation()
                  handleToggleCheck()
                }}
              >
                <DsCheckCircle checked={visualDone} />
              </button>
            )}
            <button
              type="button"
              className="ds-row-hit"
              onClick={() => {
                if (swipe.suppressClickRef.current) {
                  swipe.suppressClickRef.current = false
                  return
                }
                onTap?.()
              }}
            >
              <span className={`ds-row-title ${visualDone ? 'ds-row-title-done' : ''}`.trim()}>{title}</span>
              {meta && <span className="ds-row-meta">{meta}</span>}
              {bottomProgress && (
                <span className="ds-row-progress">
                  <DsProgress
                    value={bottomProgress.value}
                    color={bottomProgress.color}
                    label={bottomProgress.label}
                  />
                </span>
              )}
            </button>
            {trailingAction && <div className="ds-row-trailing">{trailingAction}</div>}
          </div>
        </div>
        {children}
      </div>
    </li>
  )
}
