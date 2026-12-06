import { useId, useState, type CSSProperties, type ReactNode } from 'react'
import { financialAmountsLabel, financialDeadlineLabel } from '../domain/money'
import type { GoalView } from '../data/goals'
import { formatMeasureSummary } from '../domain/measures'
import { DsAnimatedNumber, DsIcon, DsProgress } from '../ds/components'
import { InlineContentsButton } from '../ds/InlineContentsButton'
import { useSwipeRow } from '../ds/useSwipeRow'
import { t, useLocale } from '../i18n'
import { useCurrency } from '../settings/preferences'
import { buildGoalCardMetaParts, goalPace } from '../time/goals'

export function formatGoalValueLabel(view: GoalView, today: string): string | null {
  if (view.goal.finance) return [
    financialAmountsLabel(view.goal.finance),
    view.goal.horizon === 'vector' ? null : financialDeadlineLabel(view.goal.finance, view.goal.deadline, today),
  ].filter(Boolean).join(' · ')
  const measureSummary = formatMeasureSummary(view.detail.measure)
  if (measureSummary) {
    return measureSummary
  }
  if (view.goal.folderActiveOnly && !view.folderTaskStats?.total) return t('goals.noTasksForProgress')
  if (view.folderTaskStats && view.folderTaskStats.total > 0) {
    return t('goals.folderTasksProgress', {
      done: view.folderTaskStats.done,
      total: view.folderTaskStats.total,
    })
  }
  return null
}

export function GoalCard({
  view,
  sphereColor,
  today,
  timeZone,
  busy,
  entering,
  collapseOnComplete,
  contents,
  onTap,
  onSwipeLeft,
  onSwipeRight,
}: {
  view: GoalView
  sphereColor: string
  today: string
  timeZone: string
  busy: boolean
  entering?: boolean
  collapseOnComplete: boolean
  contents: ReactNode
  onTap: () => void
  onSwipeLeft: () => void
  onSwipeRight: () => void
}) {
  useLocale()
  useCurrency()
  const contentsId = useId()
  const [expanded, setExpanded] = useState(false)
  const goal = view.goal
  const isCompleted = Boolean(goal.completedAt)
  const metaParts = buildGoalCardMetaParts(goal, view.folder?.title ?? null, today, timeZone)
  const dateLabel = metaParts.deadlineText ?? t('goals.noDate')
  const sourceLabel = metaParts.folderText ?? view.project?.title
  const valueLabel = formatGoalValueLabel(view, today)
  const progress = view.effectiveProgress
  const barPercent = progress !== null ? Math.round(progress * 100) : null
  const displayPercent =
    view.effectiveRawRatio !== null ? Math.round(view.effectiveRawRatio * 100) : barPercent
  const pace = goalPace(goal, progress, today)

  const swipe = useSwipeRow({
    allowLeft: !busy,
    allowRight: !busy,
    collapseOnLeft: true,
    collapseOnRight: collapseOnComplete,
    rightHaptic: isCompleted ? 'tick' : 'success',
    ignoreTargetSelector: '.inline-contents-button',
    onSwipeLeft: () => {
      if (!busy) onSwipeLeft()
    },
    onSwipeRight: () => {
      if (!busy) onSwipeRight()
    },
  })

  return (
    <li
      className={`goal-card-shell ${isCompleted ? 'goal-card-completed' : ''}`}
      data-goal-id={goal.id}
      data-swipe={swipe.swipeState}
      data-entering={entering ? 'true' : undefined}
      data-collapsing={swipe.collapsing ? 'true' : undefined}
    >
      <div className="ds-row-collapse-inner">
        <div className="ds-row-swipe-header">
          <div className="ds-row-actions-bg" aria-hidden="true">
            <span
              className="ds-row-action-left"
              data-threshold={swipe.thresholdSide === 'right' ? 'true' : undefined}
            >
              <span className="ds-row-action-icon">
                <DsIcon name="check" />
              </span>
              <span>{isCompleted ? t('common.return') : t('common.complete')}</span>
            </span>
            <span
              className="ds-row-action-right"
              data-threshold={swipe.thresholdSide === 'left' ? 'true' : undefined}
            >
              <span>{t('common.delete')}</span>
              <span className="ds-row-action-icon">
                <DsIcon name="trash" />
              </span>
            </span>
          </div>

          <div
            className="goal-card-surface"
            data-dragging={swipe.dragging ? 'true' : undefined}
            data-sliding-out={swipe.slidingOut ? 'true' : undefined}
            style={swipe.offsetX !== 0 ? { transform: `translate3d(${swipe.offsetX}px, 0, 0)` } : undefined}
            {...swipe.surfaceProps}
          >
            <button
              type="button"
              className="goal-card-hit"
              onClick={() => {
                if (swipe.suppressClickRef.current) {
                  swipe.suppressClickRef.current = false
                  return
                }
                onTap()
              }}
            >
              <span className="goal-card-title ds-t-card">{goal.title}</span>
              <span className="goal-card-meta ds-t-meta ds-num">
                {dateLabel}{sourceLabel ? ' · ' + sourceLabel : ''}
              </span>

              {(barPercent !== null || valueLabel !== null) && (
                <div className="goal-card-progress">
                  {barPercent !== null && (
                    <DsProgress
                      value={barPercent}
                      color={sphereColor}
                      label={t('format.progressPercent', { percent: displayPercent ?? barPercent })}
                    />
                  )}
                  {(valueLabel !== null || displayPercent !== null) && (
                    <div className="goal-card-progress-row ds-t-meta ds-num">
                      <span className="goal-card-value">{valueLabel ?? ''}</span>
                      {displayPercent !== null && (
                        <span className="goal-card-percent">
                          <DsAnimatedNumber value={`${displayPercent}%`} animateOnMount />
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {pace && (
                <span
                  className="goal-pace-chip ds-t-meta ds-num"
                  data-pace={pace.kind}
                  style={{ '--pace-color': pace.color } as CSSProperties}
                >
                  {pace.label}
                </span>
              )}
            </button>
            <InlineContentsButton title={goal.title} expanded={expanded} controls={contentsId} onToggle={() => setExpanded(open => !open)} className="card-contents-toggle" />
          </div>
        </div>
        <div id={contentsId} className="inline-contents" hidden={!expanded}>{expanded && contents}</div>
      </div>
    </li>
  )
}
