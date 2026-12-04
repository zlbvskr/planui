import { useEffect, useId, useRef, useState } from 'react'
import { TASK_ENERGIES } from '../domain/schemas'
import { countSubtasks } from '../domain/subtasks'
import type { TaskView } from '../data/task-board'
import { DsAnimatedNumber, DsButton, DsChip, DsChipScroll, DsDetentDrawer, DsEmptyState, DsIcon, DsRow } from '../ds/components'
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
import { t, useLocale } from '../i18n'

export function ReadyPanel({
  items,
  error,
  loading,
  add,
  openTask,
  complete,
  unready,
  remove,
  busy,
  taskDrag,
  overlayTarget,
  collapseRequest = 0,
}: {
  items: TaskView[]
  error?: string
  loading: boolean
  add: () => void
  openTask: (id: string) => void
  schedule?: (id: string) => void
  complete: (id: string) => void
  unready: (id: string) => void
  remove: (id: string) => void
  busy: boolean
  taskDrag?: TaskDrag
  overlayTarget?: HTMLElement | null
  collapseRequest?: number
}) {
  const locale = useLocale()
  const root = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLElement>(null)
  const listScrollRef = useRef<HTMLDivElement>(null)
  const prevCollapseRequestRef = useRef(collapseRequest)
  const id = useId()
  const [energy, setEnergy] = useState<'all' | typeof TASK_ENERGIES[number]>('all')
  const visible = energy === 'all' ? items : items.filter(view => view.task.energy === energy)
  const newItemIds = useNewItemIds(
    items.map(v => v.task.id),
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
        {error && <p className="ds-field-error ready-status-copy" role="alert">{error}</p>}
        <DsChipScroll
          activeKey={energy}
          className="ready-energy-filter"
          role="group"
          ariaLabel={t('task.energy', undefined, locale)}
        >
          <DsChip active={energy === 'all'} onClick={() => setEnergy('all')}>
            {t('filter.all', undefined, locale)}
          </DsChip>
          {TASK_ENERGIES.map(value => (
            <DsChip key={value} active={energy === value} onClick={() => setEnergy(value)}>
              {t(`task.energy.${value}`, undefined, locale)}
            </DsChip>
          ))}
        </DsChipScroll>
        {loading ? (
          <p className="ds-t-meta ready-status-copy">{t('common.loadingAlt', undefined, locale)}</p>
        ) : visible.length ? (
          <ul className="ds-row-list">
            {visible.map(view => {
              const sub = countSubtasks(view.task.subtasks)
              const meta = [
                view.context,
                sub.total > 0 ? t('task.subtasksMeta', { done: sub.done, total: sub.total }, locale) : null,
                view.task.energy ? t(`task.energy.${view.task.energy}`) : null,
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
                  collapseOnSwipeRight
                  rightSwipeLabel={t('common.remove', undefined, locale)}
                  rightHaptic="tick"
                  longPressMs={DRAG_LONG_PRESS_MS}
                  stripeColor={view.color ?? undefined}
                  title={view.task.title}
                  meta={meta}
                  onToggleCheck={() => {
                    if (!busy) complete(view.task.id)
                  }}
                  onTap={() => openTask(view.task.id)}
                  onSwipeRight={() => {
                    if (!busy) unready(view.task.id)
                  }}
                  onSwipeLeft={() => {
                    if (!busy) remove(view.task.id)
                  }}
                  onLongPress={
                    taskDrag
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
      </DsDetentDrawer>

      <header className="ready-panel-header">
        {(!showBody || draggingTask) && <span className="ready-grab-pill" aria-hidden="true" />}
        <button
          type="button"
          className="ready-toggle"
          aria-label={t('ready.toggleAria', { count: loading ? t('ready.loadingCount', undefined, locale) : items.length }, locale)}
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
              {loading ? <span>…</span> : <DsAnimatedNumber value={items.length} />}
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
