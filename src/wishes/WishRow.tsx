import { useEffect, useRef, useState } from 'react'
import type { Wish } from '../domain/types'
import type { MissionState } from '../domain/mission-graph'
import { formatWishPrice, wishSavingsProgress } from '../domain/wishes'
import { formatShortDateUk } from '../domain/ukrainian'
import { DsCheckCircle, DsIcon, DsIconButton, DsProgress } from '../ds/components'
import { haptic } from '../ds/haptic'
import { useSwipeRow } from '../ds/useSwipeRow'
import { formatShortDate, t, useLocale } from '../i18n'
import type { WishReorderRow } from './WishPriorityList'

export function WishRow({
  wish,
  accentColor,
  mission,
  busy,
  entering,
  collapseOnComplete,
  reorder,
  onToggleCheck,
  onEdit,
  onDelete,
}: {
  wish: Wish
  accentColor: string
  mission: MissionState
  busy: boolean
  entering: boolean
  collapseOnComplete: boolean
  reorder?: WishReorderRow
  onToggleCheck: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const locale = useLocale()
  const done = Boolean(wish.purchasedAt)
  const [optimisticDone, setOptimisticDone] = useState<boolean | null>(null)
  const pendingCheckRef = useRef(false)

  useEffect(() => {
    setOptimisticDone(null)
    pendingCheckRef.current = false
  }, [done])

  const swipe = useSwipeRow({
    allowLeft: true,
    allowRight: false,
    collapseOnLeft: true,
    ignoreTargetSelector: '.ds-row-check, .ds-row-trailing',
    onSwipeLeft: () => {
      if (!busy) onDelete()
    },
    onLongPress: onEdit,
  })

  const visualDone = optimisticDone ?? done
  const checkDisabled = busy || (!done && mission.state !== 'available')

  const priceLabel = formatWishPrice(wish.price)
  const hasSavings = Boolean(wish.price) && wish.kind !== 'leisure'
  const savedMoney = wish.saved ?? { amount: '0', currency: wish.currency }
  const savings = hasSavings ? wishSavingsProgress(wish.price, savedMoney) : null
  const savedLabel = hasSavings ? formatWishPrice(savedMoney) : null
  const remainingLabel = hasSavings && savings ? formatWishPrice(savings.remaining) : null
  const progressPercent = hasSavings && savings?.ratio !== null && savings?.ratio !== undefined
    ? Math.round(savings.ratio * 100)
    : 0

  const urgencyLabel = t(`wishes.urgency.${wish.urgency}`, undefined, locale)
  const extraParts: string[] = []
  if (wish.deadline) extraParts.push(t('format.until', { date: formatShortDateUk(wish.deadline) }, locale))
  if (wish.tags.length) extraParts.push(wish.tags.join(', '))
  if (done) extraParts.push(t(`wishes.done.${wish.kind}`, undefined, locale))
  if (!done) {
    const blocker = mission.blockedBy[0]
    if (!blocker) extraParts.push(t(`mission.state.${mission.state}`, undefined, locale))
    else if (blocker.kind === 'date' && blocker.date) {
      extraParts.push(t('mission.availableAfter', { date: formatShortDate(blocker.date, locale) }, locale))
    } else if (blocker.kind === 'season') {
      extraParts.push(t('mission.waitingForSeason', undefined, locale))
    } else {
      extraParts.push(t(mission.state === 'waiting' ? 'mission.waitingFor' : 'mission.blockedBy', { title: blocker.title }, locale))
    }
  }
  const extraMeta = extraParts.join(' · ')

  const handleToggleCheck = () => {
    if (checkDisabled || pendingCheckRef.current) return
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
      ref={reorder?.registerEl}
      className="ds-row-wrap wish-row-wrap"
      data-wish-id={wish.id}
      data-mission-state={mission.state}
      data-reordering={reorder?.offset !== undefined ? 'true' : undefined}
      data-settling={reorder?.settling ? 'true' : undefined}
      style={reorder?.offset !== undefined ? { transform: `translateY(${reorder.offset}px)` } : undefined}
      data-swipe={swipe.swipeState}
      data-entering={entering ? 'true' : undefined}
      data-collapsing={swipe.collapsing ? 'true' : undefined}
    >
      <div className="ds-row-collapse-inner">
        <div className="ds-row-actions-bg" aria-hidden="true">
          <span className="ds-row-action-left" />
          <span
            className="ds-row-action-right"
            data-threshold={swipe.thresholdSide === 'left' ? 'true' : undefined}
          >
            <span>{t('common.delete', undefined, locale)}</span>
            <span className="ds-row-action-icon">
              <DsIcon name="trash" />
            </span>
          </span>
        </div>

        <div
          className="ds-row-surface wish-row-surface"
          data-dragging={swipe.dragging ? 'true' : undefined}
          data-sliding-out={swipe.slidingOut ? 'true' : undefined}
          data-done={visualDone ? 'true' : undefined}
          style={swipe.offsetX !== 0 ? { transform: `translate3d(${swipe.offsetX}px, 0, 0)` } : undefined}
          {...swipe.surfaceProps}
        >
          <div className="wish-row-top">
            <button
              type="button"
              className="ds-row-check"
              aria-label={
                !done
                  ? `${t(`wishes.done.${wish.kind}`, undefined, locale)} · ${wish.title}`
                  : t('row.returnItemAria', { title: wish.title }, locale)
              }
              disabled={checkDisabled}
              aria-pressed={visualDone}
              onClick={e => {
                e.stopPropagation()
                handleToggleCheck()
              }}
            >
              <DsCheckCircle checked={visualDone} />
            </button>

            <button
              type="button"
              className="wish-row-main"
              onClick={() => {
                if (swipe.suppressClickRef.current) {
                  swipe.suppressClickRef.current = false
                  return
                }
                onEdit()
              }}
            >
              <div className="wish-row-copy">
                <span className={`ds-row-title ${visualDone ? 'ds-row-title-done' : ''}`.trim()}>
                  {wish.title}
                </span>
                <div className="wish-row-sub">
                  <span className="wish-urgency-pill" data-urgency={wish.urgency}>{urgencyLabel}</span>
                  {extraMeta && <span className="wish-row-extra">{extraMeta}</span>}
                </div>
              </div>
              {priceLabel && <span className="wish-row-price ds-num">{priceLabel}</span>}
            </button>

            <div className="ds-row-trailing wish-row-actions" onPointerDown={event => event.stopPropagation()}>
              {reorder?.handle}
              <DsIconButton
                variant="ghost"
                className="wish-settings"
                aria-label={t('wishes.itemSettings', { title: wish.title }, locale)}
                onClick={onEdit}
              >
                <DsIcon name="more" size={20} />
              </DsIconButton>
            </div>
          </div>

          {hasSavings && savedLabel && remainingLabel && (
            <div className="wish-row-savings">
              <DsProgress
                value={progressPercent}
                color={accentColor}
                label={t('wishes.savedPercent', { percent: progressPercent }, locale)}
              />
              <div className="wish-row-savings-meta ds-num">
                <span>{t('wishes.savedAmount', { amount: savedLabel }, locale)}</span>
                <span>{t('wishes.remaining', { amount: remainingLabel }, locale)}</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </li>
  )
}
