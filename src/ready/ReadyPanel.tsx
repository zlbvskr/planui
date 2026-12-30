import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { TASK_STEP_SIZES } from '../domain/schemas'
import type { BlockerRef } from '../domain/mission-graph'
import { countSubtasks } from '../domain/subtasks'
import { compareTaskFocus, type TaskView } from '../data/task-board'
import { DsAnimatedNumber, DsButton, DsChip, DsDetentDrawer, DsEmptyState, DsIcon, DsIconButton, DsLoading, DsRow, DsSegmented, DsSelect } from '../ds/components'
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
import { PersonalList, type PersonalBoard } from './PersonalList'

type PanelView = 'personal' | 'ready'

export function ReadyPanel({
  items,
  limitedItems,
  waitingItems,
  personalBoard,
  shiftLabel,
  shiftColor,
  restore,
  error,
  loading,
  add,
  openTask,
  schedule,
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
  personalBoard?: PersonalBoard
  shiftLabel?: string
  shiftColor?: string
  restore: (id: string) => void
  error?: string
  loading: boolean
  add: () => void
  openTask: (id: string) => void
  schedule: (id: string) => void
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
  const [panel, setPanel] = useState<PanelView>('personal')
  const [grouped, setGrouped] = useState(false)
  const personal = panel === 'personal'
  const personalCount = personalBoard?.personal.filter(item => !item.task.completedAt).length ?? 0
  const [showLimited, setShowLimited] = useState(false)
  const [context, setContext] = useState('')
  const [stepSize, setStepSize] = useState<'' | StepSize>('')
  const available = useMemo(() => showLimited ? [...items, ...limitedItems].sort(compareTaskFocus) : items, [items, limitedItems, showLimited])
  const contexts = [...new Set(available.flatMap(view => view.task.context ? [view.task.context] : []))]
    .sort((a, b) => taskContextLabel(a, locale).localeCompare(taskContextLabel(b, locale)))
  const selectedContext = contexts.includes(context) ? context : ''
  const filtered = Boolean(selectedContext || stepSize)
  const canFilter = available.length > 0 || filtered
  const canToggleLimited = showLimited || limitedItems.length > 0 || waitingItems.some(item => item.lifecycle === 'limited')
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

  function changeView(next: PanelView) {
    setPanel(next)
    if (listScrollRef.current) listScrollRef.current.scrollTop = 0
  }

  function openView(next: PanelView) {
    if (consumeSuppressedClick()) return
    if (showBody && detent === 'collapsed' && !draggingPanel) {
      changeView(next)
      springToDetent(liveHeight ?? READY_COLLAPSED_HEIGHT, 'half')
      return
    }
    if (showBody && next === panel) {
      closeDrawer()
      return
    }
    changeView(next)
    if (showBody) return
    toggleDrawer()
  }

  function startBarDrag(event: React.PointerEvent<HTMLButtonElement>, next: PanelView) {
    if (!showBody && panel !== next) changeView(next)
    startDrag(event, 'bar')
  }

  const switcher = (
    <div className="ready-switcher">
      <DsSegmented<PanelView> ariaLabel={t('personal.switch')} value={panel} onChange={changeView}
        options={[
          { value: 'personal', label: t('personal.title') },
          { value: 'ready', label: t('ready.title') },
        ]} />
    </div>
  )

  const readyListContent = (
    <>
      {error && <p className="ds-field-error ready-status-copy" role="alert">{error}</p>}
      {!loading && (canFilter || canToggleLimited) && (
        <div className="ready-tools">
          {canToggleLimited && (
            <DsChip active={showLimited} aria-pressed={showLimited} onClick={() => setShowLimited(show => !show)}>
              {t('ready.showLimited', undefined, locale)}
            </DsChip>
          )}
          {canFilter && <details className="ready-filters">
            <summary className="ds-t-meta ds-disclosure-summary">
              <span className="ds-disclosure-chevron" aria-hidden="true">
                <DsIcon name="chevronRight" size={14} />
              </span>
              <span>{t('ready.filters', undefined, locale)}{filtered && ' ·'}</span>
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
          </details>}
        </div>
      )}
      {loading ? (
        <DsLoading label={t('common.loadingAlt', undefined, locale)} />
      ) : visible.length ? (
        <ul className="ds-row-list ready-task-list">
          {visible.map(view => {
            const sub = countSubtasks(view.task.subtasks)
            const meta = [
              view.deadline ? t('ready.deadline', { date: formatNumericDate(view.deadline) }, locale) : null,
              sub.total > 0 ? `${sub.done}/${sub.total}` : null,
              view.context || (view.task.context ? taskContextLabel(view.task.context, locale) : null),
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
                trailingAction={
                  <>
                    <span className="ready-task-stats ds-num">
                      <span>{view.task.defaultDurationMinutes} {t('unit.minutesShort', undefined, locale)}</span>
                      {view.unlockImpact > 0 && (
                        <span className="ready-unlock-note" title={t('ready.unlockImpact', { count: view.unlockImpact }, locale)}>
                          <span className="sr-only">{t('ready.unlockImpact', { count: view.unlockImpact }, locale)}</span>
                          <DsIcon name="arrowRight" size={13} />
                          <span aria-hidden="true">{view.unlockImpact}</span>
                        </span>
                      )}
                    </span>
                    <DsIconButton
                      aria-label={t('ready.scheduleAria', { title: view.task.title }, locale)}
                      title={t('schedule.plan', undefined, locale)}
                      disabled={busy}
                      onClick={() => schedule(view.task.id)}
                    >
                      <DsIcon name="calendar" size={18} />
                    </DsIconButton>
                  </>
                }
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
      ) : !error && (
        <DsEmptyState
          compact={desktopInline || waiting.length > 0}
          icon="day"
          message={t(filtered ? 'ready.noMatches' : 'ready.empty', undefined, locale)}
          actionLabel={t(filtered ? 'ready.resetFilters' : 'ready.addTaskAria', undefined, locale)}
          actionVariant="text"
          onAction={filtered ? () => {
            setContext('')
            setStepSize('')
          } : add}
        />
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

  const panelContent = personal ? (
    personalBoard ? (
      <PersonalList board={personalBoard} shiftLabel={shiftLabel} shiftColor={shiftColor} busy={busy} grouped={grouped} onGroupChange={setGrouped}
        complete={complete} restore={restore} openTask={openTask} error={error} />
    ) : error ? <p className="ds-field-error" role="alert">{error}</p> : <DsLoading label={t('common.loading')} />
  ) : readyListContent

  if (desktopInline) {
    return (
      <section className="bento-ready-inline" aria-label={t('personal.switch')}>
        {switcher}
        {!personal && <div className="bento-inspector-head">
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
        </div>}
        <div className="bento-ready-inline-list">{panelContent}</div>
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
        ariaLabel={t('personal.switch')}
        handleAriaLabel={t('personal.height')}
        scrollAriaLabel={t(personal ? 'personal.title' : 'ready.listAria')}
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
        {switcher}
        {panelContent}
      </DsDetentDrawer>

      <header className="ready-panel-header">
        {(!showBody || draggingTask) && <span className="ready-grab-pill" aria-hidden="true" />}
        <button
          type="button"
          className="ready-toggle personal-toggle"
          aria-label={t('personal.toggle', { count: personalCount })}
          aria-expanded={showBody && personal}
          aria-controls={id}
          onPointerDown={e => startBarDrag(e, 'personal')}
          onPointerMove={movePanelDrag}
          onPointerUp={e => endPanelDrag(e, false)}
          onPointerCancel={e => endPanelDrag(e, true)}
          onClick={() => openView('personal')}
        >
          <span className="ready-toggle-label ds-t-body">{t('personal.title')}</span>
          <span className="ready-count ds-t-meta ds-num">
            <span className="ready-count-sep" aria-hidden="true">·</span>
            <DsAnimatedNumber value={personalCount} />
          </span>
        </button>
        <button
          type="button"
          className="ready-toggle"
          aria-label={t('ready.toggleAria', { count: loading ? t('ready.loadingCount', undefined, locale) : available.length }, locale)}
          aria-expanded={showBody && !personal}
          aria-controls={id}
          onPointerDown={e => startBarDrag(e, 'ready')}
          onPointerMove={movePanelDrag}
          onPointerUp={e => endPanelDrag(e, false)}
          onPointerCancel={e => endPanelDrag(e, true)}
          onClick={() => openView('ready')}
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
