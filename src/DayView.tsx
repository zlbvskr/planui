import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Temporal, weekDates } from './calendar'
import { DsChip, DsIcon, DsIconButton, DsInspectorSlot, useInspectorTask, useIsDesktopLayout } from './ds/components'
import { useLiveQuery } from 'dexie-react-hooks'
import { database } from './data/client'
import { usePlannerCommands, useTaskBoard } from './data/queries'
import { readAppSettings } from './data/repository'
import { scheduleOverlaps, scheduleRange } from './time/overlaps'
import type { DragSource } from './drag/geometry'
import { readTimeline, readShiftsInDateRange } from './data/timeline'
import { RoutinesPanel } from './routines/RoutinesPanel'
import { ReadyPanel } from './ready/ReadyPanel'
import { AddReady } from './ready/AddReady'
import { ActionQueue } from './ready/ActionQueue'
import { showMissionUnlocks } from './ready/mission-feedback'
import { ScheduleForm } from './ready/ScheduleForm'
import { TaskDetails } from './ready/TaskDetails'
import { snapInstant } from './time/planning'
import type { PlannerDatabase } from './data/database'
import { attempt } from './data/errors'
import { ContinuousTimeline, midnight } from './timeline/ContinuousTimeline'
import type { JumpRequest } from './timeline/ContinuousTimeline'
import { TimeJump } from './timeline/TimeJump'
import { localDate, resolveLocal } from './time/intervals'
import { useTaskDrag } from './drag/useTaskDrag'
import { MonthView } from './month/MonthView'
import { EventEditor } from './month/EventEditor'
import type { PaintTool } from './time/shifts'
import { useToday } from './useToday'
import { buildWeekShiftLabels, formatCompactRange } from './timeline/timelineFormat'
import { saveNavPatch } from './ui/navigation-state'
import { prefersReducedMotion } from './ds/motion'
import { showUndoToast } from './ui/undo-toast'
import { BottomDockPortal } from './ui/BottomDockContext'
import { useWeekStripSwipe } from './useWeekStripSwipe'
import { WeekStrip } from './WeekStrip'
import { t, useLocale } from './i18n'
import { useTimeFormat, useWeekStart } from './settings/preferences'

export function DayView({
  timeZone,
  db = database,
  initialDate,
  isActive = true,
  mode = 'day',
  onHeaderDateChange,
  onModeChange,
  onVisibleMonthChange,
  jumpOpenRequest,
  todayRequest,
  monthTodayRequest,
  scheduleTaskRequest,
  openTaskRequest,
  openEventRequest,
  onEventOpened,
  onOpenLearningTrack,
}: {
  timeZone: string
  db?: PlannerDatabase
  initialDate?: string
  isActive?: boolean
  mode?: 'day' | 'month'
  onHeaderDateChange?: (date: Temporal.PlainDate) => void
  onModeChange?: (mode: 'day' | 'month') => void
  onVisibleMonthChange?: (month: Temporal.PlainDate) => void
  jumpOpenRequest?: number
  todayRequest?: number
  monthTodayRequest?: number
  scheduleTaskRequest?: { id: string; serial: number }
  openTaskRequest?: { taskId: string; serial: number }
  openEventRequest?: { id: string; date: string; instant?: string }
  onEventOpened?: () => void
  onOpenLearningTrack?: (trackId: string, levelId?: string) => void
}) {
  const locale = useLocale()
  const isDesktopLayout = useIsDesktopLayout()
  const weekStart = useWeekStart()
  const timeFormat = useTimeFormat()
  const commands = usePlannerCommands(db)
  const current = useToday(timeZone)
  const currentIso = current.toString()
  const board = useTaskBoard(db, currentIso)
  const settings = useLiveQuery(() => attempt(() => readAppSettings(db)), [db])
  const preferences = settings?.ok ? settings.value : undefined
  const manualDateSelectionRef = useRef(Boolean(initialDate))
  const [selected, setSelected] = useState(() =>
    initialDate
      ? Temporal.PlainDate.from(initialDate)
      : Temporal.Now.plainDateISO(timeZone),
  )
  const [jump, setJump] = useState<JumpRequest>(() =>
    initialDate
      ? { instant: resolveLocal(selected.toString(), '08:00', timeZone), serial: 0 }
      : { instant: Temporal.Now.instant().toString(), serial: 0, positionMode: 'upper-third' },
  )
  const [jumpOpen, setJumpOpen] = useState(false)
  const [month, setMonth] = useState(() => selected.with({ day: 1 }))
  const [todayScrollSerial, setTodayScrollSerial] = useState(0)
  const [upcomingExpanded, setUpcomingExpanded] = useState(false)
  const [shiftsOverlayOpen, setShiftsOverlayOpen] = useState(false)
  const [shiftTool, setShiftTool] = useState<PaintTool | null>(null)
  const [templateEditor, setTemplateEditor] = useState<{ id?: string } | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [taskId, setTaskId, taskGuard, closeTask] = useInspectorTask()
  const [planning, setPlanning] = useState<{ taskId?: string; instant: string; placementId?: string; dragSource?: DragSource } | null>(null)
  const taskDrag = useTaskDrag(async (source, interval) => {
    const result = await commands.runAtomic(async () => {
      const { first, last } = scheduleRange(interval)
      const timeline = await readTimeline(db, first, last, interval.timeZone)
      if (scheduleOverlaps(interval, timeline, source.placementId).length) return null
      return commands.commitTaskDrop(source, interval)
    })
    if (result === null) {
      setPlanning({ taskId: source.taskId, placementId: source.placementId, instant: interval.startInstant, dragSource: source })
    }
    return result
  })
  const [eventEditor, setEventEditor] = useState<{ id?: string; date: string } | null>(null)
  const [readyCollapseRequest, setReadyCollapseRequest] = useState(0)
  const [compactDay, setCompactDay] = useState(false)
  const [dayOverlayEl, setDayOverlayEl] = useState<HTMLElement | null>(null)
  const [actionError, setActionError] = useState('')
  const prevOpenTaskSerialRef = useRef(0)

  useEffect(() => {
    if (!openTaskRequest || openTaskRequest.serial === prevOpenTaskSerialRef.current) return
    prevOpenTaskSerialRef.current = openTaskRequest.serial
    setTaskId(openTaskRequest.taskId)
  }, [openTaskRequest])
  const [busy, setBusy] = useState(false)
  const prevTodayIsoRef = useRef(currentIso)
  const week = weekDates(selected, locale, weekStart)
  // Query starting 1 day before week start so overnight shifts appear on the first day (00-06)
  const queryStart = week[0]!.subtract({ days: 1 }).toString()
  const weekEnd = week[6]!.toString()
  const shifts = useLiveQuery(
    () => attempt(() => readShiftsInDateRange(db, queryStart, weekEnd)),
    [db, queryStart, weekEnd],
  )
  const weekShiftLabels = useMemo(
    () => (shifts?.ok ? buildWeekShiftLabels(shifts.value, week, timeZone, timeFormat) : new Map()),
    [shifts, week, timeZone, timeFormat],
  )
  const selectedShift = shifts?.ok ? shifts.value.find(shift => shift.startDate === selected.toString()) : undefined
  const shiftLabel = selectedShift
    ? selectedShift.kind === 'dayMark'
      ? selectedShift.label
      : [
          t('personal.shift', { name: selectedShift.label }, locale),
          formatCompactRange(selectedShift.startInstant, selectedShift.endInstant, timeZone, timeFormat),
        ].join(' · ')
    : undefined
  const shiftColor = selectedShift?.kind === 'dayMark' ? selectedShift.color : undefined

  // Refresh "today" automatically at midnight or on visibilitychange if user did not manually pick another day
  useEffect(() => {
    if (prevTodayIsoRef.current === currentIso) return
    prevTodayIsoRef.current = currentIso
    if (manualDateSelectionRef.current) return
    const nowInstant = Temporal.Now.instant().toString()
    setSelected(current)
    setMonth(current.with({ day: 1 }))
    setJump(old => ({ instant: nowInstant, serial: old.serial + 1, positionMode: 'upper-third', smooth: false }))
  }, [current, currentIso])

  const [monthExiting, setMonthExiting] = useState(false)
  const monthExitTimerRef = useRef<number | null>(null)

  const clearMonthExitTimer = () => {
    if (monthExitTimerRef.current !== null) {
      window.clearTimeout(monthExitTimerRef.current)
      monthExitTimerRef.current = null
    }
  }

  useEffect(() => () => clearMonthExitTimer(), [])

  const closeMonth = (animated: boolean) => {
    clearMonthExitTimer()
    const finish = () => {
      setMonthExiting(false)
      onModeChange?.('day')
      setUpcomingExpanded(false)
      setShiftTool(null)
      setShiftsOverlayOpen(false)
    }
    if (!animated || prefersReducedMotion()) {
      finish()
      return
    }
    setMonthExiting(true)
    monthExitTimerRef.current = window.setTimeout(() => {
      monthExitTimerRef.current = null
      finish()
    }, 200)
  }

  useEffect(() => {
    if (isActive && mode === 'month') return
    clearMonthExitTimer()
    setMonthExiting(false)
    setUpcomingExpanded(false)
    setShiftTool(null)
    setShiftsOverlayOpen(false)
  }, [isActive, mode])

  const go = (instant: string, positionMode?: JumpRequest['positionMode'], smooth?: boolean, focusTaskId?: string) => {
    clearMonthExitTimer()
    setMonthExiting(false)
    setCompactDay(false)
    const shouldSmooth = smooth ?? mode === 'day'
    const targetIso = localDate(instant, timeZone)
    manualDateSelectionRef.current = targetIso !== currentIso
    setSelected(Temporal.PlainDate.from(targetIso))
    setJump(old => ({ instant, serial: old.serial + 1, positionMode, smooth: shouldSmooth && !prefersReducedMotion(), focusTaskId }))
    if (mode !== 'day') onModeChange?.('day')
    setUpcomingExpanded(false)
    setShiftTool(null)
    setShiftsOverlayOpen(false)
  }
  useEffect(() => {
    if (!isActive || mode !== 'day' || !openEventRequest) return
    const { id, date, instant } = openEventRequest
    go(instant ?? midnight(date, timeZone), instant ? 'upper-third' : 'agenda', false)
    setEventEditor({ id, date })
    onEventOpened?.()
  }, [openEventRequest, isActive, mode])

  const showOnSchedule = (id: string, instant: string) => {
    setReadyCollapseRequest(count => count + 1)
    go(instant, 'upper-third', true, id)
  }
  const openQueueTask = (id: string) => {
    const placement = board?.ok && board.value.all.find(v => v.task.id === id)?.placement
    setTaskId(id, isDesktopLayout && placement ? () => showOnSchedule(id, placement.startInstant) : undefined)
  }
  const returnToNow = jump.focusTaskId ? () => go(Temporal.Now.instant().toString(), 'upper-third') : undefined

  const chooseDate = (date: Temporal.PlainDate) => go(midnight(date.toString(), timeZone), 'agenda')
  const chooseDateFromMonth = (date: Temporal.PlainDate) => {
    const openTarget = () => go(midnight(date.toString(), timeZone), 'agenda', false)
    if (prefersReducedMotion()) {
      openTarget()
      return
    }
    clearMonthExitTimer()
    setMonthExiting(true)
    monthExitTimerRef.current = window.setTimeout(() => {
      monthExitTimerRef.current = null
      setMonthExiting(false)
      openTarget()
    }, 200)
  }
  const smoothScrollMonthToToday = () => {
    setSelected(current)
    setTodayScrollSerial(s => s + 1)
  }
  const handleMonthCloseButton = () => {
    if (shiftsOverlayOpen) {
      setShiftsOverlayOpen(false)
      setShiftTool(null)
      return
    }
    if (upcomingExpanded) {
      setUpcomingExpanded(false)
      return
    }
    closeMonth(true)
  }
  const schedule = useCallback((id: string) => {
    const placement = board?.ok ? board.value.all.find(v => v.task.id === id)?.placement : null
    setPlanning({
      taskId: id,
      instant: placement?.startInstant ?? (selected.toString() === currentIso
        ? Temporal.Now.instant().toString()
        : resolveLocal(selected.toString(), '08:00', timeZone, 'earlier')),
      placementId: placement?.id,
    })
  }, [board, currentIso, selected.toString(), timeZone])

  const seenScheduleRequest = useRef(0)
  useEffect(() => {
    if (!scheduleTaskRequest || seenScheduleRequest.current === scheduleTaskRequest.serial || !isActive || mode !== 'day' || !board?.ok) return
    seenScheduleRequest.current = scheduleTaskRequest.serial
    schedule(scheduleTaskRequest.id)
  }, [scheduleTaskRequest, schedule, isActive, mode, board])

  async function complete(id: string) {
    if (busy) return
    const mission = board?.ok ? board.value.all.find(view => view.task.id === id)?.mission : undefined
    if (mission && (mission.state === 'locked' || mission.state === 'waiting')) {
      setTaskId(id)
      return
    }
    setBusy(true)
    setActionError('')
    const r = await attempt(() => commands.completeTask(id))
    setBusy(false)
    if (r.ok) showMissionUnlocks(r.value.newlyUnlocked, schedule)
    else setActionError(r.error.message)
  }

  async function restore(id: string) {
    if (busy) return
    setBusy(true)
    setActionError('')
    const result = await attempt(() => commands.restoreTask(id))
    setBusy(false)
    if (!result.ok) setActionError(result.error.message)
  }

  async function clearWaiting(id: string) {
    if (busy) return
    setBusy(true)
    setActionError('')
    const r = await attempt(() => commands.editTask(id, { waitingOn: null, followUpAt: null, unlockAt: null }))
    setBusy(false)
    if (!r.ok) setActionError(r.error.message)
  }

  async function removeTask(id: string) {
    setBusy(true)
    setActionError('')
    const r = await attempt(() => commands.deleteTask(id, 'delete-task'))
    setBusy(false)
    if (!r.ok) {
      // If task has completion history requiring explicit confirmation, open details sheet safely
      setTaskId(id)
      return
    }
    showUndoToast({
      message: t('common.deletedToast', { title: r.value.task.title }, locale),
      onUndo: async () => {
        const res = await attempt(() => commands.restoreRecords(r.value.records))
        if (!res.ok) setActionError(res.error.message)
      },
    })
  }

  useEffect(() => {
    onHeaderDateChange?.(selected)
  }, [selected, onHeaderDateChange])

  useEffect(() => {
    onVisibleMonthChange?.(month)
  }, [month, onVisibleMonthChange])

  const prevJumpRequest = useRef(jumpOpenRequest ?? 0)
  useEffect(() => {
    if (jumpOpenRequest !== undefined && jumpOpenRequest !== prevJumpRequest.current) {
      prevJumpRequest.current = jumpOpenRequest
      setJumpOpen(true)
    }
  }, [jumpOpenRequest])

  const prevTodayRequest = useRef(todayRequest ?? 0)
  useEffect(() => {
    if (todayRequest !== undefined && todayRequest !== prevTodayRequest.current) {
      prevTodayRequest.current = todayRequest
      const nowInstant = Temporal.Now.instant().toString()
      const nowDate = Temporal.Now.plainDateISO(timeZone)
      setAddOpen(false)
      setTaskId(null)
      setPlanning(null)
      setJumpOpen(false)
      setEventEditor(null)
      setTemplateEditor(null)
      setReadyCollapseRequest(c => c + 1)
      setMonth(nowDate.with({ day: 1 }))
      if (!initialDate) saveNavPatch({ dayAnchor: null })
      manualDateSelectionRef.current = false
      go(nowInstant, 'upper-third')
    }
  }, [todayRequest, timeZone, initialDate])

  const prevMonthTodayRequest = useRef(monthTodayRequest ?? 0)
  useEffect(() => {
    if (monthTodayRequest !== undefined && monthTodayRequest !== prevMonthTodayRequest.current) {
      prevMonthTodayRequest.current = monthTodayRequest
      smoothScrollMonthToToday()
    }
  }, [monthTodayRequest])

  const shiftWeek = (delta: -1 | 1) => chooseDate(selected.add({ weeks: delta }))
  const {
    weekStripRef,
    weekSwipeOffset,
    weekSwipeDragging,
    handleDragStart,
    handleClickCapture,
  } = useWeekStripSwipe({
    enabled: mode === 'day',
    taskDragActive: taskDrag.phase !== 'idle',
    onShiftWeek: shiftWeek,
  })

  return (
    <>
      {taskDrag.overlay}
      <section
        ref={setDayOverlayEl}
        className="day-content"
        aria-label={mode === 'day' ? t('nav.day', undefined, locale) : t('day.month', undefined, locale)}
      >
        {mode === 'day' ? (
          isDesktopLayout ? (
            <>
              <div className="bento-day-week-card">
                <DsIconButton aria-label={t('weekStrip.previous', undefined, locale)} onClick={() => shiftWeek(-1)}>
                  <DsIcon name="chevronLeft" size={18} />
                </DsIconButton>
                <WeekStrip
                  week={week}
                  current={current}
                  selected={selected}
                  weekShiftLabels={weekShiftLabels}
                  weekStripRef={weekStripRef}
                  weekSwipeDragging={weekSwipeDragging}
                  weekSwipeOffset={weekSwipeOffset}
                  onDragStart={handleDragStart}
                  onClickCapture={handleClickCapture}
                  onSelectDate={chooseDate}
                />
                <DsIconButton aria-label={t('weekStrip.next', undefined, locale)} onClick={() => shiftWeek(1)}>
                  <DsIcon name="chevronRight" size={18} />
                </DsIconButton>
              </div>
              <div className="bento-timeline-surface">
                <ActionQueue date={selected.toString()} zone={timeZone} items={board?.ok ? board.value.all : []} busy={busy} openTask={openQueueTask} returnToNow={returnToNow} complete={id => void complete(id)} />
                <ContinuousTimeline
                  taskDrag={taskDrag}
                  db={db}
                  zone={timeZone}
                  jump={jump}
                  onActive={date => {
                    manualDateSelectionRef.current = date !== currentIso
                    setSelected(Temporal.PlainDate.from(date))
                  }}
                  onAnchorChange={
                    initialDate ? undefined : anchor => saveNavPatch({ dayAnchor: anchor })
                  }
                  onTask={setTaskId}
                  onCompleteTask={id => { void complete(id) }}
                  canCompleteTask={id => board?.ok === true && board.value.all.find(view => view.task.id === id)?.mission.state === 'available'}
                  onEvent={(id, date) => setEventEditor({ id, date })}
                  onEmpty={instant =>
                    setPlanning({ instant: snapInstant(instant, preferences?.timeStepMinutes ?? 15, timeZone) })
                  }
                />
              </div>
            </>
          ) : (
            <>
              <RoutinesPanel
                db={db}
                date={selected.toString()}
                weekStart={preferences?.weekStart ?? weekStart}
                compact={compactDay}
                onExpand={() => setCompactDay(false)}
                onOpenLearningTrack={onOpenLearningTrack}
              />
              {(!compactDay || returnToNow) && <ActionQueue date={selected.toString()} zone={timeZone} items={board?.ok ? board.value.all : []} busy={busy} openTask={openQueueTask} returnToNow={returnToNow} complete={id => void complete(id)} />}
              <ContinuousTimeline
                onCompactChange={setCompactDay}
                taskDrag={taskDrag}
                db={db}
                zone={timeZone}
                jump={jump}
                onActive={date => {
                  manualDateSelectionRef.current = date !== currentIso
                  setSelected(Temporal.PlainDate.from(date))
                }}
                onAnchorChange={
                  initialDate ? undefined : anchor => saveNavPatch({ dayAnchor: anchor })
                }
                onTask={setTaskId}
                onCompleteTask={id => { void complete(id) }}
                canCompleteTask={id => board?.ok === true && board.value.all.find(view => view.task.id === id)?.mission.state === 'available'}
                onEvent={(id, date) => setEventEditor({ id, date })}
                onEmpty={instant =>
                  setPlanning({ instant: snapInstant(instant, preferences?.timeStepMinutes ?? 15, timeZone) })
                }
              />
            </>
          )
        ) : (
          <MonthView
            db={db}
            zone={timeZone}
            isActive={isActive}
            onMonthChange={setMonth}
            todayScrollSerial={todayScrollSerial}
            selected={selected}
            today={current.toString()}
            chooseDate={chooseDateFromMonth}
            onOpenEvent={(id, date) => setEventEditor({ id, date })}
            animateState={monthExiting ? 'exit' : 'enter'}
            upcomingExpanded={upcomingExpanded}
            onUpcomingExpandedChange={setUpcomingExpanded}
            onToggleShifts={() => {
              if (shiftsOverlayOpen) {
                setShiftsOverlayOpen(false)
                setShiftTool(null)
              } else {
                setUpcomingExpanded(false)
                setShiftsOverlayOpen(true)
              }
            }}
            onJumpToday={smoothScrollMonthToToday}
            onNewEvent={() => {
              setShiftsOverlayOpen(false)
              setShiftTool(null)
              setEventEditor({
                date:
                  selected.year === month.year && selected.month === month.month
                    ? selected.toString()
                    : month.toString(),
              })
            }}
            shiftsOpen={shiftsOverlayOpen}
            onCloseShifts={() => {
              setShiftsOverlayOpen(false)
              setShiftTool(null)
            }}
            tool={shiftTool}
            onToolChange={setShiftTool}
            templateEditor={templateEditor}
            onTemplateEditorChange={setTemplateEditor}
            dockRow={
              <div className="month-dock-row">
                <div className="month-dock-controls">
                  <DsChip onClick={smoothScrollMonthToToday}>{t('common.today', undefined, locale)}</DsChip>
                  <DsChip
                    active={shiftsOverlayOpen}
                    onClick={() => {
                      if (shiftsOverlayOpen) {
                        setShiftsOverlayOpen(false)
                        setShiftTool(null)
                      } else {
                        setUpcomingExpanded(false)
                        setShiftsOverlayOpen(true)
                      }
                    }}
                  >
                    <DsIcon name="shifts" size={16} />
                    <span>{t('day.shifts', undefined, locale)}</span>
                  </DsChip>
                </div>
                <button
                  type="button"
                  className="month-trigger month-back-day"
                  aria-label={
                    shiftsOverlayOpen
                      ? t('day.closeShifts', undefined, locale)
                      : upcomingExpanded
                        ? t('day.collapseEvents', undefined, locale)
                        : t('day.closeMonth', undefined, locale)
                  }
                  onClick={handleMonthCloseButton}
                >
                  <DsIcon name={shiftsOverlayOpen || upcomingExpanded ? 'close' : 'arrowLeft'} size={18} />
                  {!shiftsOverlayOpen && !upcomingExpanded && (
                    <span className="month-trigger-label">{t('day.backToDay', undefined, locale)}</span>
                  )}
                </button>
              </div>
            }
          />
        )}
      </section>

      {mode === 'day' && isDesktopLayout && (
        <DsInspectorSlot active={isActive && mode === 'day'}>
          {taskId ? (
            <TaskDetails
              inline
              guardRef={taskGuard}
              key={taskId}
              db={db}
              id={taskId}
              zone={timeZone}
              close={closeTask}
              schedule={schedule}
              openMissionRef={ref => {
                if (ref.kind !== 'tasks') return false
                setTaskId(ref.id)
              }}
            />
          ) : (
            <div className="bento-day-inspector">
              <div className="bento-day-routines-pinned">
                {taskDrag.error && (
                  <p role="alert" className="drag-feedback">
                    {taskDrag.error}
                  </p>
                )}
                {shifts && !shifts.ok && <p role="alert" className="drag-feedback">{shifts.error.message}</p>}
                <RoutinesPanel
                  db={db}
                  date={selected.toString()}
                  weekStart={preferences?.weekStart ?? weekStart}
                  onOpenLearningTrack={onOpenLearningTrack}
                />
              </div>
              <div className="bento-day-ready-scroll">
                <ReadyPanel
                  desktopInline
                  personalBoard={board?.ok ? board.value : undefined}
                  shiftLabel={shiftLabel}
                  shiftColor={shiftColor}
                  restore={id => { void restore(id) }}
                  taskDrag={taskDrag}
                  overlayTarget={dayOverlayEl}
                  items={board?.ok ? board.value.ready : []}
                  limitedItems={board?.ok ? board.value.limited : []}
                  waitingItems={board?.ok ? board.value.waiting : []}
                  loading={!board}
                  error={board && !board.ok ? board.error.message : actionError}
                  busy={busy}
                  collapseRequest={readyCollapseRequest}
                  add={() => setAddOpen(true)}
                  openTask={setTaskId}
                  schedule={schedule}
                  complete={id => { void complete(id) }}
                  clearWaiting={id => { void clearWaiting(id) }}
                  remove={id => { void removeTask(id) }}
                />
              </div>
            </div>
          )}
        </DsInspectorSlot>
      )}

      {mode === 'day' && !isDesktopLayout && (
        <BottomDockPortal active={isActive}>
          <div className="day-dock" data-compact={compactDay || undefined}>
            <ReadyPanel
              personalBoard={board?.ok ? board.value : undefined}
              shiftLabel={shiftLabel}
              shiftColor={shiftColor}
              restore={id => { void restore(id) }}
              taskDrag={taskDrag}
              overlayTarget={dayOverlayEl}
              items={board?.ok ? board.value.ready : []}
              limitedItems={board?.ok ? board.value.limited : []}
              waitingItems={board?.ok ? board.value.waiting : []}
              loading={!board}
              error={board && !board.ok ? board.error.message : actionError}
              busy={busy}
              collapseRequest={readyCollapseRequest}
              add={() => setAddOpen(true)}
              openTask={setTaskId}
              schedule={schedule}
              complete={id => { void complete(id) }}
              clearWaiting={id => { void clearWaiting(id) }}
              remove={id => { void removeTask(id) }}
            />

            <WeekStrip
              week={week}
              current={current}
              selected={selected}
              weekShiftLabels={weekShiftLabels}
              weekStripRef={weekStripRef}
              weekSwipeDragging={weekSwipeDragging}
              weekSwipeOffset={weekSwipeOffset}
              onDragStart={handleDragStart}
              onClickCapture={handleClickCapture}
              onSelectDate={chooseDate}
            />

            {taskDrag.error && (
              <p role="alert" className="drag-feedback">
                {taskDrag.error}
              </p>
            )}
            {shifts && !shifts.ok && <p role="alert" className="drag-feedback">{shifts.error.message}</p>}
          </div>
        </BottomDockPortal>
      )}

      {addOpen && (
        <AddReady
          db={db}
          zone={timeZone}
          defaultDate={selected.toString()}
          defaultDurationMinutes={preferences?.defaultDurationMinutes ?? 30}
          stepMinutes={preferences?.timeStepMinutes}
          close={() => setAddOpen(false)}
        />
      )}
      {taskId && isActive && mode === 'day' && !isDesktopLayout && <TaskDetails key={taskId} db={db} id={taskId} zone={timeZone} close={closeTask} schedule={schedule} showOnSchedule={showOnSchedule} openMissionRef={ref => {
        if (ref.kind !== 'tasks') return false
        setTaskId(ref.id)
      }} />}
      {planning && (
        <ScheduleForm
          placementId={planning.placementId}
          dragSource={planning.dragSource}
          db={db}
          zone={timeZone}
          instant={planning.instant}
          taskId={planning.taskId}
          task={board?.ok ? board.value.all.find(v => v.task.id === planning.taskId) : undefined}
          settings={preferences}
          close={() => setPlanning(null)}
          done={instant => {
            setReadyCollapseRequest(count => count + 1)
            go(instant)
          }}
        />
      )}
      {jumpOpen && <TimeJump date={selected.toString()} zone={timeZone} close={() => setJumpOpen(false)} jump={go} />}
      {eventEditor && (
        <EventEditor
          db={db}
          id={eventEditor.id}
          date={eventEditor.date}
          zone={timeZone}
          close={() => setEventEditor(null)}
        />
      )}
    </>
  )
}
