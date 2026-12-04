import { useRef } from 'react'
import type { Dataset, Project, Task } from '../domain/types'
import { DsCard, DsIcon, DsIconButton, DsProgress, DsRow } from '../ds/components'
import { DRAG_LONG_PRESS_MS, LONG_PRESS_MS, trySetPointerCapture } from '../ds/gestures'
import { useLongPressAction } from '../ds/useLongPressAction'
import { useSwipeRow } from '../ds/useSwipeRow'
import { t, useLocale } from '../i18n'
import { useCurrency } from '../settings/preferences'
import { buildProjectCardSummary, buildTaskRowMeta } from './projectHelpers'

export function ProjectHeaderBlock({
  title,
  metaPrefix,
  deadlineText,
  deadlineOverdue,
  progress,
  color,
  archived,
  onLongPress,
}: {
  title: string
  metaPrefix: string | null
  deadlineText: string | null
  deadlineOverdue: boolean
  progress: number | null
  color: string
  archived: boolean
  onLongPress: () => void
}) {
  const locale = useLocale()
  const pressProps = useLongPressAction({ onTap: onLongPress, onLongPress })

  return (
    <div className="proj-detail-head" data-archived={archived ? 'true' : undefined}>
      <div className="proj-detail-head-row">
        <button
          type="button"
          className="proj-detail-head-main"
          {...pressProps}
        >
          <h2 className={`ds-t-card proj-detail-title ${archived ? 'ds-row-title-done' : ''}`.trim()}>{title}</h2>
          {(metaPrefix || deadlineText) && (
            <span className="ds-t-meta ds-num">
              {metaPrefix}
              {metaPrefix && deadlineText ? ' · ' : null}
              {deadlineText &&
                (deadlineOverdue ? (
                  <span className="ds-deadline-overdue">{deadlineText}</span>
                ) : (
                  deadlineText
                ))}
            </span>
          )}
        </button>
        <DsIconButton
          variant="ghost"
          className="proj-more-btn"
          aria-label={t('common.moreActions', { title }, locale)}
          onClick={onLongPress}
        >
          <DsIcon name="more" size={20} />
        </DsIconButton>
      </div>
      {progress !== null && (
        <div className="proj-card-progress">
          <DsProgress value={progress} color={color} label={t('format.progressTitle', { title }, locale)} />
        </div>
      )}
    </div>
  )
}

export function ProjectSwipeCard({
  data,
  project,
  today,
  entering = false,
  onOpen,
  onEdit,
  onDelete,
}: {
  data: Dataset
  project: Project
  today: string
  entering?: boolean
  onOpen: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  useLocale()
  useCurrency()
  const summary = buildProjectCardSummary(data, project, today)
  const swipe = useSwipeRow({
    allowLeft: true,
    allowRight: false,
    collapseOnLeft: false,
    longPressMs: LONG_PRESS_MS,
    onSwipeLeft: onDelete,
    onLongPress: () => onEdit(),
  })

  return (
    <div
      className="proj-card-swipe"
      data-swipe={swipe.swipeState}
      data-entering={entering ? 'true' : undefined}
    >
      <div className="proj-card-swipe-inner">
        <div className="proj-card-swipe-bg" aria-hidden="true">
          <span className="proj-card-swipe-delete">
            <span>{t('common.delete')}</span>
            <span
              className="ds-row-action-icon"
              data-threshold={swipe.thresholdSide === 'left' ? 'true' : undefined}
            >
              <DsIcon name="trash" />
            </span>
          </span>
        </div>

        <button
          type="button"
          className="ds-card proj-card-btn"
          data-dragging={swipe.dragging ? 'true' : undefined}
          data-sliding-out={swipe.slidingOut ? 'true' : undefined}
          data-archived={project.status === 'completed' ? 'true' : undefined}
          data-muted={project.status !== 'active' && project.status !== 'completed' ? 'true' : undefined}
          style={swipe.offsetX !== 0 ? { transform: `translate3d(${swipe.offsetX}px, 0, 0)` } : undefined}
          {...swipe.surfaceProps}
          onClick={() => {
            if (swipe.suppressClickRef.current) {
              swipe.suppressClickRef.current = false
              return
            }
            onOpen()
          }}
        >
          <span className={`ds-t-card proj-card-title ${project.status === 'completed' ? 'ds-row-title-done' : ''}`.trim()}>
            {project.title}
          </span>
          {(summary.metaPrefix || summary.deadlineText) && (
            <span className="ds-t-meta ds-num">
              {summary.metaPrefix}
              {summary.metaPrefix && summary.deadlineText ? ' · ' : null}
              {summary.deadlineText &&
                (summary.deadlineOverdue ? (
                  <span className="ds-deadline-overdue">{summary.deadlineText}</span>
                ) : (
                  summary.deadlineText
                ))}
            </span>
          )}
          {summary.progress !== null && (
            <span className="proj-card-progress">
              <DsProgress value={summary.progress} color={summary.color} label={t('format.progressTitle', { title: project.title })} />
            </span>
          )}
        </button>
      </div>
    </div>
  )
}

export function StageHeaderRow({
  headerText,
  progress,
  color,
  completed,
  expanded,
  canReorder,
  onToggle,
  onStartReorder,
  onMoveReorder,
  onEndReorder,
  onCancelReorder,
  onSwipeLeft,
}: {
  headerText: string
  progress: number | null
  color: string
  completed: boolean
  expanded: boolean
  canReorder: boolean
  onToggle: () => void
  onStartReorder: (pointerId: number, clientY: number) => void
  onMoveReorder: (pointerId: number, clientY: number) => void
  onEndReorder: (pointerId: number) => void
  onCancelReorder: (pointerId: number) => void
  onSwipeLeft: () => void
}) {
  useLocale()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const reorderPointerRef = useRef<number | null>(null)

  const swipe = useSwipeRow({
    allowLeft: true,
    allowRight: false,
    collapseOnLeft: false,
    longPressMs: DRAG_LONG_PRESS_MS,
    onSwipeLeft,
    onLongPress: nativeEvent => {
      if (canReorder) {
        reorderPointerRef.current = nativeEvent.pointerId
        if (buttonRef.current) {
          delete buttonRef.current.dataset.pressed
          delete buttonRef.current.dataset.pressKind
          trySetPointerCapture(buttonRef.current, nativeEvent.pointerId)
        }
      }
      onStartReorder(nativeEvent.pointerId, nativeEvent.clientY)
    },
  })

  return (
    <div className="proj-stage-swipe" data-swipe={swipe.swipeState}>
      <div className="proj-stage-swipe-bg" aria-hidden="true">
        <span className="proj-card-swipe-delete">
          <span>{t('common.delete')}</span>
          <span
            className="ds-row-action-icon"
            data-threshold={swipe.thresholdSide === 'left' ? 'true' : undefined}
          >
            <DsIcon name="trash" />
          </span>
        </span>
      </div>
      <button
        ref={buttonRef}
        type="button"
        className="proj-stage-header"
        aria-expanded={expanded}
        data-completed={completed ? 'true' : undefined}
        data-dragging={swipe.dragging ? 'true' : undefined}
        data-sliding-out={swipe.slidingOut ? 'true' : undefined}
        style={swipe.offsetX !== 0 ? { transform: `translate3d(${swipe.offsetX}px, 0, 0)` } : undefined}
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
        onClick={() => {
          if (swipe.suppressClickRef.current) {
            swipe.suppressClickRef.current = false
            return
          }
          onToggle()
        }}
      >
        <span className={`ds-t-meta ds-num proj-stage-text ${completed ? 'proj-stage-text-done' : ''}`.trim()}>
          {headerText}
        </span>
        {progress !== null && <DsProgress value={progress} color={color} label={headerText} />}
      </button>
    </div>
  )
}

export function ProjectTaskRows({
  tasks,
  newTaskIds,
  onToggleCheck,
  onEdit,
  onDelete,
  onToggleReady,
}: {
  tasks: readonly Task[]
  newTaskIds: ReadonlySet<string>
  onToggleCheck: (task: Task) => void
  onEdit: (task: Task) => void
  onDelete: (task: Task) => void
  onToggleReady: (task: Task) => void
}) {
  useLocale()
  return (
    <DsCard flush>
      <ul className="ds-row-list">
        {tasks.map(task => {
          const hasHistory = Boolean(task.completedAt || task.completionHistory?.length)
          return (
            <DsRow
              key={task.id}
              checkbox
              done={Boolean(task.completedAt)}
              entering={newTaskIds.has(task.id)}
              title={task.title}
              meta={buildTaskRowMeta(task)}
              rightSwipeLabel={task.isReady ? t('ready.removeFromReadyShort') : t('ready.title')}
              rightHaptic="tick"
              collapseOnSwipeLeft={!hasHistory}
              trailingAction={!task.completedAt && <label className="proj-ready-check">
                <input type="checkbox" checked={task.isReady} onChange={() => onToggleReady(task)} />
                <span>{t('ready.inReady')}</span>
              </label>}
              onToggleCheck={() => onToggleCheck(task)}
              onTap={() => onEdit(task)}
              onLongPress={() => onEdit(task)}
              onSwipeLeft={() => onDelete(task)}
              onSwipeRight={!task.completedAt ? () => onToggleReady(task) : undefined}
            />
          )
        })}
      </ul>
    </DsCard>
  )
}
