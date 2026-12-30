import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { countSubtasks } from '../domain/subtasks'
import { getProjectLifecycle } from '../domain/mission-graph'
import type { MissionState } from '../domain/mission-graph'
import type { Dataset, Folder, Project, Task } from '../domain/types'
import { DsButton, DsCard, DsCheckCircle, DsIcon, DsIconButton, DsProgress } from '../ds/components'
import { InlineContentsButton } from '../ds/InlineContentsButton'
import { DRAG_LONG_PRESS_MS, LONG_PRESS_MS, trySetPointerCapture } from '../ds/gestures'
import { haptic } from '../ds/haptic'
import { useLongPressAction } from '../ds/useLongPressAction'
import { useSwipeRow } from '../ds/useSwipeRow'
import { t, useLocale } from '../i18n'
import { useCurrency } from '../settings/preferences'
import { buildProjectCardSummary, buildTaskRowMeta, pluralProjects } from './projectHelpers'
import { ProjectContentsPreview } from './ProjectContentsPreview'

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

export function FolderDraggableRow({
  folder,
  count,
  contents,
  isEmptyFolder,
  entering = false,
  canReorder = false,
  isReordering = false,
  isSettling = false,
  reorderOffsetY = 0,
  isDropTarget = false,
  registerEl,
  onTap,
  onEdit,
  onDelete,
  onStartReorder,
  onMoveReorder,
  onEndReorder,
  onCancelReorder,
}: {
  folder: Folder
  count: number
  contents: ReactNode
  isEmptyFolder: boolean
  entering?: boolean
  canReorder?: boolean
  isReordering?: boolean
  isSettling?: boolean
  reorderOffsetY?: number
  isDropTarget?: boolean
  registerEl?: (el: HTMLElement | null) => void
  onTap: () => void
  onEdit: () => void
  onDelete: () => void
  onStartReorder?: (pointerId: number, clientY: number) => void
  onMoveReorder?: (pointerId: number, clientY: number) => void
  onEndReorder?: (pointerId: number) => void
  onCancelReorder?: (pointerId: number) => void
}) {
  const locale = useLocale()
  const contentsId = useId()
  const [expanded, setExpanded] = useState(true)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const reorderPointerRef = useRef<number | null>(null)

  const swipe = useSwipeRow({
    allowLeft: true,
    allowRight: false,
    collapseOnLeft: isEmptyFolder,
    longPressMs: canReorder ? DRAG_LONG_PRESS_MS : LONG_PRESS_MS,
    ignoreTargetSelector: '.ds-row-trailing',
    onSwipeLeft: onDelete,
    onLongPress: nativeEvent => {
      if (canReorder && onStartReorder) {
        reorderPointerRef.current = nativeEvent.pointerId
        if (surfaceRef.current) {
          delete surfaceRef.current.dataset.pressed
          delete surfaceRef.current.dataset.pressKind
          trySetPointerCapture(surfaceRef.current, nativeEvent.pointerId)
        }
        onStartReorder(nativeEvent.pointerId, nativeEvent.clientY)
        return
      }
      onEdit()
    },
  })

  return (
    <li
      ref={registerEl}
      className="ds-row-wrap proj-folder-item"
      data-folder-id={folder.id}
      data-swipe={swipe.swipeState}
      data-entering={entering ? 'true' : undefined}
      data-collapsing={swipe.collapsing ? 'true' : undefined}
      data-reordering={isReordering ? 'true' : undefined}
      data-settling={isSettling ? 'true' : undefined}
      data-drop-target={isDropTarget ? 'true' : undefined}
      style={
        isReordering
          ? { transform: `translate3d(0, ${reorderOffsetY}px, 0) scale(${isSettling ? 1 : 1.025})` }
          : undefined
      }
    >
      <div className="ds-row-collapse-inner">
        <div className="ds-row-swipe-header">
          <div className="ds-row-actions-bg" aria-hidden="true">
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
            ref={surfaceRef}
            className="ds-row-surface"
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
                onMoveReorder?.(e.pointerId, e.clientY)
                return
              }
              swipe.surfaceProps.onPointerMove(e)
            }}
            onPointerUp={e => {
              if (reorderPointerRef.current !== null && reorderPointerRef.current === e.pointerId) {
                reorderPointerRef.current = null
                onEndReorder?.(e.pointerId)
              }
              swipe.surfaceProps.onPointerUp(e)
            }}
            onPointerCancel={e => {
              if (reorderPointerRef.current !== null) {
                reorderPointerRef.current = null
                onCancelReorder?.(e.pointerId)
              }
              swipe.surfaceProps.onPointerCancel()
            }}
            onContextMenu={e => e.preventDefault()}
          >
            <span
              className="ds-row-dot"
              aria-hidden="true"
              style={{ background: folder.color }}
            />
            <button
              type="button"
              className="ds-row-hit"
              onClick={() => {
                if (swipe.suppressClickRef.current) {
                  swipe.suppressClickRef.current = false
                  return
                }
                onTap()
              }}
            >
              <span className="ds-row-title">{folder.title}</span>
              <span className="ds-row-meta">
                {isDropTarget
                  ? t('projects.dropIntoFolder', undefined, locale)
                  : pluralProjects(count)}
              </span>
            </button>
            <div className="ds-row-trailing">
              <InlineContentsButton title={folder.title} expanded={expanded} controls={contentsId} onToggle={() => setExpanded(open => !open)} />
              <DsIconButton
                variant="ghost"
                className="proj-more-btn"
                aria-label={t('common.moreActions', { title: folder.title }, locale)}
                onClick={onEdit}
              >
                <DsIcon name="more" size={20} />
              </DsIconButton>
            </div>
          </div>
        </div>
        <div id={contentsId} className="inline-contents" hidden={!expanded}>{expanded && contents}</div>
      </div>
    </li>
  )
}

export function ProjectSwipeCard({
  data,
  project,
  today,
  mission,
  onActivate,
  busy = false,
  entering = false,
  canDrag = false,
  isReordering = false,
  isSettling = false,
  reorderOffsetY = 0,
  registerEl,
  onOpen,
  onEdit,
  onDelete,
  onStartReorder,
  onMoveReorder,
  onEndReorder,
  onCancelReorder,
}: {
  data: Dataset
  project: Project
  today: string
  mission: MissionState
  onActivate: () => void
  busy?: boolean
  entering?: boolean
  canDrag?: boolean
  isReordering?: boolean
  isSettling?: boolean
  reorderOffsetY?: number
  registerEl?: (el: HTMLElement | null) => void
  onOpen: () => void
  onEdit: () => void
  onDelete: () => void
  onStartReorder?: (pointerId: number, clientX: number, clientY: number) => void
  onMoveReorder?: (pointerId: number, clientX: number, clientY: number) => void
  onEndReorder?: (pointerId: number) => void
  onCancelReorder?: (pointerId: number) => void
}) {
  useLocale()
  useCurrency()
  const contentsId = useId()
  const [expanded, setExpanded] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const reorderPointerRef = useRef<number | null>(null)
  const summary = buildProjectCardSummary(data, project, today, mission)
  const mode = getProjectLifecycle(project)
  const archived = mode === 'completed' || mode === 'archived'
  const paused = !archived && (mission.state === 'locked' || mission.state === 'waiting')
  const swipe = useSwipeRow({
    allowLeft: true,
    allowRight: false,
    collapseOnLeft: false,
    longPressMs: canDrag ? DRAG_LONG_PRESS_MS : LONG_PRESS_MS,
    onSwipeLeft: onDelete,
    onLongPress: nativeEvent => {
      if (canDrag && onStartReorder) {
        reorderPointerRef.current = nativeEvent.pointerId
        if (buttonRef.current) {
          delete buttonRef.current.dataset.pressed
          delete buttonRef.current.dataset.pressKind
          trySetPointerCapture(buttonRef.current, nativeEvent.pointerId)
        }
        onStartReorder(nativeEvent.pointerId, nativeEvent.clientX, nativeEvent.clientY)
        return
      }
      onEdit()
    },
  })

  return (
    <div
      ref={registerEl}
      className="proj-card-swipe"
      data-project-id={project.id}
      data-swipe={swipe.swipeState}
      data-entering={entering ? 'true' : undefined}
      data-reordering={isReordering ? 'true' : undefined}
      data-settling={isSettling ? 'true' : undefined}
      style={
        isReordering
          ? { transform: `translate3d(0, ${reorderOffsetY}px, 0) scale(${isSettling ? 1 : 1.03})` }
          : undefined
      }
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
          ref={buttonRef}
          type="button"
          className="ds-card proj-card-btn"
          data-dragging={swipe.dragging ? 'true' : undefined}
          data-sliding-out={swipe.slidingOut ? 'true' : undefined}
          data-archived={archived ? 'true' : undefined}
          data-paused={paused ? mode === 'frozen' ? 'frozen' : 'blocked' : undefined}
          style={swipe.offsetX !== 0 ? { transform: `translate3d(${swipe.offsetX}px, 0, 0)` } : undefined}
          onPointerDown={e => {
            reorderPointerRef.current = null
            swipe.surfaceProps.onPointerDown(e)
          }}
          onPointerMove={e => {
            if (reorderPointerRef.current !== null && reorderPointerRef.current === e.pointerId) {
              e.preventDefault()
              onMoveReorder?.(e.pointerId, e.clientX, e.clientY)
              return
            }
            swipe.surfaceProps.onPointerMove(e)
          }}
          onPointerUp={e => {
            if (reorderPointerRef.current !== null && reorderPointerRef.current === e.pointerId) {
              reorderPointerRef.current = null
              onEndReorder?.(e.pointerId)
            }
            swipe.surfaceProps.onPointerUp(e)
          }}
          onPointerCancel={e => {
            if (reorderPointerRef.current !== null) {
              reorderPointerRef.current = null
              onCancelReorder?.(e.pointerId)
            }
            swipe.surfaceProps.onPointerCancel()
          }}
          onContextMenu={e => e.preventDefault()}
          onClick={() => {
            if (swipe.suppressClickRef.current) {
              swipe.suppressClickRef.current = false
              return
            }
            onOpen()
          }}
        >
          <span className={`ds-t-card proj-card-title ${archived ? 'ds-row-title-done' : ''}`.trim()}>
            {paused && <DsIcon name={mode === 'frozen' ? 'snowflake' : 'lock'} size={16} />}
            {project.title}
            {mode === 'queued' && <span className="proj-queued-badge">{t('mission.lifecycle.queued')}</span>}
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
          {!paused && summary.progress !== null && (
            <span className="proj-card-progress">
              <DsProgress value={summary.progress} color={summary.color} label={t('format.progressTitle', { title: project.title })} />
            </span>
          )}
        </button>
        <InlineContentsButton
          title={project.title}
          expanded={expanded}
          controls={contentsId}
          onToggle={() => setExpanded(open => !open)}
          className="card-contents-toggle"
        />
      </div>
      {mode === 'queued' && mission.state === 'available' && <QueuedProjectNotice onActivate={onActivate} busy={busy} />}
      <div id={contentsId} className="inline-contents" hidden={!expanded}>
        {expanded && <ProjectContentsPreview data={data} project={project} />}
      </div>
    </div>
  )
}

export function QueuedProjectNotice({ onActivate, busy }: { onActivate: () => void; busy: boolean }) {
  const locale = useLocale()
  return (
    <div className="mission-queued-ready">
      <p className="ds-t-meta">{t('projects.mission.readyToThaw', undefined, locale)}</p>
      <DsButton variant="secondary" disabled={busy} onClick={onActivate}>{t('projects.mission.activate', undefined, locale)}</DsButton>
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
        onContextMenu={e => e.preventDefault()}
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

function ProjectTaskItem({
  task,
  state,
  entering,
  canDrag,
  isReordering,
  isSettling,
  reorderOffsetY,
  registerEl,
  onToggleCheck,
  onToggleSubtask,
  onEdit,
  onMore,
  onDelete,
  onPlan,
  onStartDrag,
  onMoveDrag,
  onEndDrag,
  onCancelDrag,
}: {
  task: Task
  state: MissionState['state']
  entering: boolean
  canDrag: boolean
  isReordering: boolean
  isSettling: boolean
  reorderOffsetY: number
  registerEl?: (el: HTMLElement | null) => void
  onToggleCheck: () => void
  onToggleSubtask?: (subtaskId: string) => void
  onEdit: () => void
  onMore: () => void
  onDelete: () => void
  onPlan?: () => void
  onStartDrag?: (pointerId: number, clientX: number, clientY: number) => void
  onMoveDrag?: (pointerId: number, clientX: number, clientY: number) => void
  onEndDrag?: (pointerId: number) => void
  onCancelDrag?: (pointerId: number) => void
}) {
  const locale = useLocale()
  const surfaceRef = useRef<HTMLDivElement>(null)
  const reorderPointerRef = useRef<number | null>(null)
  const done = Boolean(task.completedAt)
  const subtasks = task.subtasks ?? []
  const [optimisticSubtasks, setOptimisticSubtasks] = useState<Record<string, boolean>>({})
  const subtasksSignature = subtasks.map(s => `${s.id}:${s.done ? 1 : 0}`).join(',')

  useEffect(() => {
    setOptimisticSubtasks({})
  }, [subtasksSignature])

  const effectiveSubtasks = subtasks.map(s =>
    Object.prototype.hasOwnProperty.call(optimisticSubtasks, s.id)
      ? { ...s, done: optimisticSubtasks[s.id]! }
      : s,
  )
  const { done: subDone, total: subTotal } = countSubtasks(effectiveSubtasks)
  const [subtasksExpanded, setSubtasksExpanded] = useState(!done)

  useEffect(() => {
    setSubtasksExpanded(!done)
  }, [done])

  const hasHistory = Boolean(task.completedAt || task.completionHistory?.length)
  const meta = buildTaskRowMeta({ ...task, subtasks: effectiveSubtasks })

  const swipe = useSwipeRow({
    allowLeft: true,
    allowRight: Boolean(onPlan),
    collapseOnLeft: !hasHistory,
    rightHaptic: 'tick',
    longPressMs: canDrag ? DRAG_LONG_PRESS_MS : LONG_PRESS_MS,
    ignoreTargetSelector: '.ds-row-check, .ds-row-trailing, .proj-task-subtasks, .proj-task-subtasks-toggle',
    onSwipeLeft: onDelete,
    onSwipeRight: onPlan,
    onLongPress: nativeEvent => {
      if (canDrag && onStartDrag) {
        reorderPointerRef.current = nativeEvent.pointerId
        if (surfaceRef.current) {
          delete surfaceRef.current.dataset.pressed
          delete surfaceRef.current.dataset.pressKind
          trySetPointerCapture(surfaceRef.current, nativeEvent.pointerId)
        }
        onStartDrag(nativeEvent.pointerId, nativeEvent.clientX, nativeEvent.clientY)
        return
      }
      onEdit()
    },
  })

  return (
    <li
      ref={registerEl}
      className="ds-row-wrap proj-task-item"
      data-task-id={task.id}
      data-mission-state={state}
      data-swipe={swipe.swipeState}
      data-entering={entering ? 'true' : undefined}
      data-collapsing={swipe.collapsing ? 'true' : undefined}
      data-reordering={isReordering ? 'true' : undefined}
      data-settling={isSettling ? 'true' : undefined}
      style={
        isReordering
          ? { transform: `translate3d(0, ${reorderOffsetY}px, 0) scale(${isSettling ? 1 : 1.025})` }
          : undefined
      }
    >
      <div className="ds-row-collapse-inner">
        <div className="ds-row-actions-bg" aria-hidden="true">
          {onPlan && (
            <span
              className="ds-row-action-left"
              data-threshold={swipe.thresholdSide === 'right' ? 'true' : undefined}
            >
              <span className="ds-row-action-icon">
                <DsIcon name="calendar" />
              </span>
              <span>{t('schedule.plan', undefined, locale)}</span>
            </span>
          )}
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
          ref={surfaceRef}
          className="ds-row-surface"
          data-dragging={swipe.dragging ? 'true' : undefined}
          data-sliding-out={swipe.slidingOut ? 'true' : undefined}
          data-done={done ? 'true' : undefined}
          style={swipe.offsetX !== 0 ? { transform: `translate3d(${swipe.offsetX}px, 0, 0)` } : undefined}
          onPointerDown={e => {
            reorderPointerRef.current = null
            swipe.surfaceProps.onPointerDown(e)
          }}
          onPointerMove={e => {
            if (reorderPointerRef.current !== null && reorderPointerRef.current === e.pointerId) {
              e.preventDefault()
              onMoveDrag?.(e.pointerId, e.clientX, e.clientY)
              return
            }
            swipe.surfaceProps.onPointerMove(e)
          }}
          onPointerUp={e => {
            if (reorderPointerRef.current !== null && reorderPointerRef.current === e.pointerId) {
              reorderPointerRef.current = null
              onEndDrag?.(e.pointerId)
            }
            swipe.surfaceProps.onPointerUp(e)
          }}
          onPointerCancel={e => {
            if (reorderPointerRef.current !== null) {
              reorderPointerRef.current = null
              onCancelDrag?.(e.pointerId)
            }
            swipe.surfaceProps.onPointerCancel()
          }}
          onContextMenu={e => e.preventDefault()}
        >
          <button
            type="button"
            className="ds-row-check"
            aria-label={
              done
                ? t('row.returnItemAria', { title: task.title }, locale)
                : t('row.completeItemAria', { title: task.title }, locale)
            }
            aria-pressed={done}
            onClick={e => {
              e.stopPropagation()
              haptic(state === 'available' ? 'success' : 'tick')
              onToggleCheck()
            }}
          >
            <DsCheckCircle checked={done} />
          </button>

          <button
            type="button"
            className="ds-row-hit"
            onClick={() => {
              if (swipe.suppressClickRef.current) {
                swipe.suppressClickRef.current = false
                return
              }
              onEdit()
            }}
          >
            <span className={`ds-row-title ${done ? 'ds-row-title-done' : ''}`.trim()}>{task.title}</span>
            {meta && <span className="ds-row-meta">{state === 'locked' || state === 'waiting' ? `${t(`mission.state.${state}`, undefined, locale)} · ${meta}` : meta}</span>}
          </button>

          <div className="ds-row-trailing">
            <DsIconButton aria-label={t('common.moreActions', { title: task.title }, locale)} onClick={onMore}><DsIcon name="more" size={20} /></DsIconButton>
          </div>
        </div>

        {subTotal > 0 && (
          <div className="proj-task-subtasks-wrap">
            {done && !subtasksExpanded ? (
              <button
                type="button"
                className="proj-task-subtasks-toggle ds-t-meta ds-num"
                aria-expanded={false}
                aria-label={t('task.subtasksExpandAria', { done: subDone, total: subTotal }, locale)}
                onClick={e => {
                  e.stopPropagation()
                  haptic('tick')
                  setSubtasksExpanded(true)
                }}
              >
                <span>{t('task.subtasksMeta', { done: subDone, total: subTotal }, locale)}</span>
                <DsIcon name="chevronDown" size={14} />
              </button>
            ) : (
              <ul className="proj-task-subtasks" aria-label={t('task.subtasks', undefined, locale)}>
                {effectiveSubtasks.map(subtask => (
                  <li key={subtask.id} className="proj-task-subtask-item">
                    <button
                      type="button"
                      className="proj-task-subtask-btn"
                      aria-pressed={subtask.done}
                      aria-label={t('task.subtaskToggleAria', { title: subtask.title }, locale)}
                      onClick={e => {
                        e.stopPropagation()
                        const nextDone = !subtask.done
                        haptic(nextDone ? 'success' : 'tick')
                        setOptimisticSubtasks(prev => ({ ...prev, [subtask.id]: nextDone }))
                        onToggleSubtask?.(subtask.id)
                      }}
                    >
                      <span className="proj-task-subtask-check">
                        <DsCheckCircle checked={subtask.done} iconSize={12} />
                      </span>
                      <span className={`proj-task-subtask-title ${subtask.done ? 'ds-row-title-done' : ''}`.trim()}>
                        {subtask.title}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </li>
  )
}

export function ProjectTaskRows({
  tasks,
  resolveState,
  newTaskIds,
  canDrag = false,
  taskDrag = null,
  registerTaskEl,
  onToggleCheck,
  onToggleSubtask,
  onEdit,
  onMore,
  onDelete,
  onPlan,
  onStartTaskDrag,
  onMoveTaskDrag,
  onEndTaskDrag,
  onCancelTaskDrag,
}: {
  tasks: readonly Task[]
  resolveState: (id: string) => MissionState
  newTaskIds: ReadonlySet<string>
  canDrag?: boolean
  taskDrag?: { taskId: string; offsetY: number; settling: boolean } | null
  registerTaskEl?: (taskId: string, el: HTMLElement | null) => void
  onToggleCheck: (task: Task) => void
  onToggleSubtask?: (task: Task, subtaskId: string) => void
  onEdit: (task: Task) => void
  onMore: (task: Task) => void
  onDelete: (task: Task) => void
  onPlan?: (task: Task) => void
  onStartTaskDrag?: (task: Task, pointerId: number, clientX: number, clientY: number) => void
  onMoveTaskDrag?: (pointerId: number, clientX: number, clientY: number) => void
  onEndTaskDrag?: (pointerId: number) => void
  onCancelTaskDrag?: (pointerId: number) => void
}) {
  useLocale()
  const hasDragInThisList = Boolean(taskDrag && tasks.some(task => task.id === taskDrag.taskId))

  return (
    <DsCard flush className={hasDragInThisList ? 'proj-drag-overflow' : undefined}>
      <ul className="ds-row-list">
        {tasks.map(task => {
          const isReordering = taskDrag?.taskId === task.id
          const { state } = resolveState(task.id)
          return (
            <ProjectTaskItem
              key={task.id}
              task={task}
              state={state}
              entering={newTaskIds.has(task.id)}
              canDrag={canDrag}
              isReordering={isReordering}
              isSettling={isReordering && Boolean(taskDrag?.settling)}
              reorderOffsetY={isReordering ? taskDrag.offsetY : 0}
              registerEl={registerTaskEl ? el => registerTaskEl(task.id, el) : undefined}
              onToggleCheck={() => onToggleCheck(task)}
              onToggleSubtask={
                onToggleSubtask ? subtaskId => onToggleSubtask(task, subtaskId) : undefined
              }
              onEdit={() => onEdit(task)}
              onMore={() => onMore(task)}
              onDelete={() => onDelete(task)}
              onPlan={onPlan && state === 'available' ? () => onPlan(task) : undefined}
              onStartDrag={
                onStartTaskDrag
                  ? (pointerId, clientX, clientY) => onStartTaskDrag(task, pointerId, clientX, clientY)
                  : undefined
              }
              onMoveDrag={onMoveTaskDrag}
              onEndDrag={onEndTaskDrag}
              onCancelDrag={onCancelTaskDrag}
            />
          )
        })}
      </ul>
    </DsCard>
  )
}
