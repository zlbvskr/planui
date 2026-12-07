import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { TASK_STEP_SIZES } from '../domain/schemas'
import type { BlockerRef } from '../domain/mission-graph'
import { countSubtasks } from '../domain/subtasks'
import { compareTaskFocus, type TaskView } from '../data/task-board'
import { DsAnimatedNumber, DsButton, DsChip, DsDetentDrawer, DsEmptyState, DsIcon, DsRow, DsSelect } from '../ds/components'
import { DRAG_LONG_PRESS_MS } from '../ds/gestures'
import { useBottomDrawer } from '../ds/useBottomDrawer'
import { useNewItemIds } from '../ds/useNewItemIds'
import type { TaskDrag } from '../drag/useTaskDrag'
import {
  READY_CLOSE_THRESHOLD,
  READY_COLLAPSED_HEIGHT,
  READY_DEFAULT_HEIGHT,
  READY_MIN_HEIGHT,
  clampReadyExpandedHeight,
} from './resize'
import { formatNumericDate, t, useLocale } from '../i18n'
import { taskContextLabel, type StepSize } from './TaskFocusFields'

export function ReadyPanel({
  items,
  limitedItems,
  waitingItems,
  error,
  loading,
  add,
  openTask,
  complete,
  clearWaiting,
  remove,
  busy,
  taskDrag,
  overlayTarget,
  collapseRequest = 0,
  desktopInline = false,
}: {
  items: TaskView[]
  limitedItems: TaskView[]
  waitingItems: TaskView[]
  error?: string
  loading: boolean
  add: () => void
  openTask: (id: string) => void
  complete: (id: string) => void
  clearWaiting: (id: string) => void
  remove: (id: string) => void
  busy: boolean
  taskDrag?: TaskDrag
  overlayTarget?: HTMLElement | null
  collapseRequest?: number
  desktopInline?: boolean
}) {
  const locale = useLocale()
  const root = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLElement>(null)
  const listScrollRef = useRef<HTMLDivElement>(null)
  const prevCollapseRequestRef = useRef(collapseRequest)
  const id = useId()
  const [showLimited, setShowLimited] = useState(false)
  const [context, setContext] = useState('')
  const [stepSize, setStepSize] = useState<'' | StepSize>('')
  const available = useMemo(() => showLimited ? [...items, ...limitedItems].sort(compareTaskFocus) : items, [items, limitedItems, showLimited])
  const contexts = [...new Set(available.flatMap(view => view.task.context ? [view.task.context] : []))]
    .sort((a, b) => taskContextLabel(a, locale).localeCompare(taskContextLabel(b, locale)))
  const selectedContext = contexts.includes(context) ? context : ''
  const visible = available.filter(view => (!selectedContext || view.task.context === selectedContext) && (!stepSize || view.task.stepSize === stepSize))
  const waiting = waitingItems.filter(view => showLimited || view.lifecycle !== 'limited')
  const newItemIds = useNewItemIds(
    available.map(v => v.task.id),
    loading ? 'loading' : 'ready',
  )

  const {
    expanded,
    detent,
    height,
    liveHeight,
    dragging: draggingPanel,
    backdropProgress,
    readDetents,
    springToDetent,
    close: closeDrawer,
    toggle: toggleDrawer,
    forceCollapse,
    resize,
    startDrag,
    moveDrag: movePanelDrag,
    endDrag: endPanelDrag,
    consumeSuppressedClick,
  } = useBottomDrawer({
    collapsedHeight: READY_COLLAPSED_HEIGHT,
    defaultExpandedHeight: READY_DEFAULT_HEIGHT,
    getHostHeight: () => {
      const shell = overlayTarget ?? (root.current?.closest('#root') as HTMLElement | null)
      return shell?.clientHeight || 600
    },
    bodyRef,
    scrollRef: listScrollRef,
    barActivationMode: 'lazy',
    bodyPullDownSlop: 8,
    bodyHorizontalSlop: 8,
    velocityPreviousWeight: 0.35,
    cancelFallbackMode: 'half-or-collapsed',
    clampSpringUpdates: true,
    skipReducedMotionSpring: true,
    clampExpandedHeight: clampReadyExpandedHeight,
  })

  useEffect(() => {
    if (collapseRequest !== prevCollapseRequestRef.current) {
      prevCollapseRequestRef.current = collapseRequest
      forceCollapse()
    }
  }, [collapseRequest, forceCollapse])

  useEffect(() => {
    if (taskDrag?.phase === 'committed') {
      forceCollapse()
    }
  }, [taskDrag?.phase, forceCollapse])

  const draggingTask = taskDrag?.phase === 'armed' || taskDrag?.phase === 'dragging'
  const showBody = (expanded || (liveHeight !== null && liveHeight > READY_COLLAPSED_HEIGHT + 1)) && !draggingTask
  const bodyLiveHeight =
    liveHeight !== null ? Math.max(0, liveHeight - READY_COLLAPSED_HEIGHT) : null
  const closingPreview = showBody && liveHeight !== null && liveHeight <= READY_CLOSE_THRESHOLD

  const readyListContent = (
    <>
      {error && <p className="ds-field-error ready-status-copy" role="alert">{error}</p>}
      {!loading && (
        <div className="ready-tools">
          <DsChip active={showLimited} aria-pressed={showLimited} onClick={() => setShowLimited(show => !show)}>
            {t('ready.showLimited', undefined, locale)}
          </DsChip>
          <details className="ready-filters">
            <summary className="ds-t-meta ds-disclosure-summary">
              <span className="ds-disclosure-chevron" aria-hidden="true">
                <DsIcon name="chevronRight" size={14} />
              </span>
              <span>{t('ready.filters', undefined, locale)}{(selectedContext || stepSize) && ' ·'}</span>
            </summary>
            <div className="ready-filter-fields">
              <DsSelect
                label={t('mission.context', undefined, locale)}
                value={selectedContext}
                onChange={setContext}
                options={[{ value: '', label: t('filter.all', undefined, locale) }, ...contexts.map(value => ({ value, label: taskContextLabel(value, locale) }))]}
              />
              <DsSelect<'' | StepSize>
                label={t('mission.stepSize', undefined, locale)}
                value={stepSize}
                onChange={setStepSize}
                options={[{ value: '', label: t('filter.all', undefined, locale) }, ...TASK_STEP_SIZES.map(value => ({ value, label: t(`mission.stepSize.${value}`, undefined, locale) }))]}
              />
            </div>
          </details>
        </div>
      )}
      {loading ? (
        <p className="ds-t-meta ready-status-copy">{t('common.loadingAlt', undefined, locale)}</p>
      ) : visible.length ? (
        <ul className="ds-row-list">
          {visible.map(view => {
            const sub = countSubtasks(view.task.subtasks)
            const meta = [
              view.context,
              sub.total > 0 ? t('task.subtasksMeta', { done: sub.done, total: sub.total }, locale) : null,
              view.task.context ? taskContextLabel(view.task.context, locale) : null,
              view.task.stepSize ? t(`mission.stepSize.${view.task.stepSize}`, undefined, locale) : null,
              view.deadline ? t('ready.deadline', { date: formatNumericDate(view.deadline) }, locale) : null,
              `${view.task.defaultDurationMinutes}\u00A0${t('unit.minutesShort', undefined, locale)}`,
            ]
              .filter(Boolean)
              .join(' · ')
            return (
              <DsRow
                key={view.task.id}
                checkbox
                entering={newItemIds.has(view.task.id)}
                collapseOnComplete
                collapseOnSwipeLeft
                longPressMs={DRAG_LONG_PRESS_MS}
                stripeColor={view.color ?? undefined}
                title={view.task.title}
                meta={meta}
                checkDisabled={busy}
                trailingAction={view.unlockImpact > 0 ? (
                  <span className="ready-unlock-note ds-t-meta">
                    {t('ready.unlockImpact', { count: view.unlockImpact }, locale)}
                  </span>
                ) : undefined}
                onToggleCheck={() => {
                  if (!busy) complete(view.task.id)
                }}
                onTap={() => openTask(view.task.id)}
                onSwipeLeft={view.task.projectId ? undefined : () => {
                  if (!busy) remove(view.task.id)
                }}
                onLongPress={
                  taskDrag && !busy
                    ? nativeEvent => {
                        taskDrag.start(nativeEvent, {
                          taskId: view.task.id,
                          title: view.task.title,
                          minutes: view.task.defaultDurationMinutes,
                        })
                      }
                    : undefined
                }
              />
            )
          })}
        </ul>
      ) : (
        <DsEmptyState icon="day" message={t('ready.empty', undefined, locale)} />
      )}
      {waiting.length > 0 && (
        <details className="ready-waiting">
          <summary className="ds-t-meta ds-disclosure-summary">
            <span className="ds-disclosure-chevron" aria-hidden="true">
              <DsIcon name="chevronRight" size={14} />
            </span>
            <span>{t('ready.waiting', { count: waiting.length }, locale)}</span>
          </summary>
          <ul className="ds-row-list">
            {waiting.map(view => {
              const { task } = view
              const dateGate = view.mission.blockedBy.find(
                (blocker): blocker is Exclude<BlockerRef, { id: string }> => blocker.kind === 'date',
              )
              const unlockDate = dateGate?.date
              const external = view.mission.blockedBy.find(blocker => blocker.kind === 'external')
              const meta = [view.context, external?.title,
                unlockDate ? `${t('mission.unlockAt', undefined, locale)} · ${formatNumericDate(unlockDate)}` : null,
                task.followUpAt ? `${t('mission.followUpAt', undefined, locale)} · ${formatNumericDate(task.followUpAt)}` : null,
              ].filter(Boolean).join(' · ')
              return (
                <DsRow
                  key={task.id}
                  title={task.title}
                  meta={meta}
                  onTap={() => openTask(task.id)}
                  trailingAction={task.waitingOn || (task.unlockAt && task.unlockAt === unlockDate) ? (
                    <DsChip disabled={busy} onClick={() => clearWaiting(task.id)}>{t('ready.clearWait', undefined, locale)}</DsChip>
                  ) : undefined}
                />
              )
            })}
          </ul>
        </details>
      )}
    </>
  )

  if (desktopInline) {
    return (
      <section className="bento-ready-inline" aria-label={t('ready.title', undefined, locale)}>
        <div className="bento-inspector-head">
          <div className="bento-inspector-title-row">
            <h2 className="ds-t-card">{t('ready.title', undefined, locale)}</h2>
            <span className="bento-inspector-count ds-num">
              {loading ? '…' : <DsAnimatedNumber value={available.length} />}
            </span>
          </div>
          <DsChip active action onClick={add} aria-label={t('ready.addTaskAria', undefined, locale)}>
            <DsIcon name="plus" size={14} />
            <span>{t('common.add', undefined, locale)}</span>
          </DsChip>
        </div>
        <div className="bento-ready-inline-list">{readyListContent}</div>
      </section>
    )
  }

  return (
    <div
      ref={root}
      className={`ready-panel ${showBody ? 'ready-expanded' : ''} ${draggingTask ? 'ready-drag-active' : ''} ${closingPreview ? 'ready-closing' : ''}`}
      data-detent={detent}
      data-dragging={draggingPanel ? 'true' : undefined}
      data-settling={!draggingPanel && liveHeight !== null ? 'true' : undefined}
    >
      <DsDetentDrawer
        open={showBody}
        detent={detent}
        liveBodyHeight={bodyLiveHeight}
        dragging={draggingPanel}
        settling={!draggingPanel && liveHeight !== null}
        backdropProgress={backdropProgress}
        overlayTarget={overlayTarget}
        panelRef={bodyRef}
        scrollRef={listScrollRef}
        panelId={id}
        panelClassName="ready-body"
        scrollClassName="ready-list-scroll"
        ariaLabel={t('ready.title', undefined, locale)}
        handleAriaLabel={t('ready.heightAria', undefined, locale)}
        scrollAriaLabel={t('ready.listAria', undefined, locale)}
        handleValueMin={READY_MIN_HEIGHT}
        handleValueMax={540}
        handleValueNow={liveHeight ?? height}
        onHandleKeyDown={e => {
          const detents = readDetents()
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            const current = Math.min(height, detents.full)
            const target = current + (e.key === 'ArrowUp' ? 40 : -40)
            if (e.key === 'ArrowDown' && target <= READY_CLOSE_THRESHOLD) {
              springToDetent(current, 'collapsed')
              return
            }
            resize(target)
          }
          if (e.key === 'Home') resize(READY_MIN_HEIGHT)
          if (e.key === 'End') resize(detents.full)
        }}
        onStartDrag={startDrag}
        onMoveDrag={movePanelDrag}
        onEndDrag={endPanelDrag}
        onHandleTap={() => {
          if (consumeSuppressedClick()) return
          closeDrawer()
        }}
        onBackdropTap={() => {
          if (consumeSuppressedClick()) return
          closeDrawer()
        }}
        onEscape={closeDrawer}
      >
        {readyListContent}
      </DsDetentDrawer>

      <header className="ready-panel-header">
        {(!showBody || draggingTask) && <span className="ready-grab-pill" aria-hidden="true" />}
        <button
          type="button"
          className="ready-toggle"
          aria-label={t('ready.toggleAria', { count: loading ? t('ready.loadingCount', undefined, locale) : available.length }, locale)}
          aria-expanded={showBody && !draggingTask}
          aria-controls={id}
          onPointerDown={e => startDrag(e, 'bar')}
          onPointerMove={movePanelDrag}
          onPointerUp={e => endPanelDrag(e, false)}
          onPointerCancel={e => endPanelDrag(e, true)}
          onClick={() => {
            if (consumeSuppressedClick()) return
            toggleDrawer()
          }}
        >
          <span className="ready-toggle-copy">
            <span className="ready-toggle-label ds-t-body">{t('ready.title', undefined, locale)}</span>
            <span className="ready-count ds-t-meta ds-num">
              <span className="ready-count-sep" aria-hidden="true">·</span>
              {loading ? <span>…</span> : <DsAnimatedNumber value={available.length} />}
            </span>
          </span>
        </button>
        <DsButton
          variant="fab"
          aria-label={t('ready.addTaskAria', undefined, locale)}
          onClick={add}
        >
          <DsIcon name="plus" size={22} />
        </DsButton>
      </header>
    </div>
  )
}
