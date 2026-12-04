import { useEffect, useMemo, useRef, useState } from 'react'
import { Temporal, weekDates } from './calendar'
import { DsChip, DsIcon } from './ds/components'
import { useLiveQuery } from 'dexie-react-hooks'
import { database } from './data/client'
import { readTaskBoard } from './data/task-board'
import { usePlannerCommands } from './data/queries'
import { readAppSettings } from './data/repository'
import { readShiftsInDateRange } from './data/timeline'
import { RoutinesPanel } from './routines/RoutinesPanel'
import { ReadyPanel } from './ready/ReadyPanel'
import { AddReady } from './ready/AddReady'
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
import { buildWeekShiftLabels } from './timeline/timelineFormat'
import { saveNavPatch } from './ui/navigation-state'
import { prefersReducedMotion } from './ds/motion'
import { historyStack } from './ui/history-stack'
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
  onHeaderDateChange,
  onModeChange,
  onVisibleMonthChange,
  jumpOpenRequest,
  todayRequest,
  closeMonthRequest,
}: {
  timeZone: string
  db?: PlannerDatabase
  initialDate?: string
  isActive?: boolean
  onHeaderDateChange?: (date: Temporal.PlainDate) => void
  onModeChange?: (mode: 'day' | 'month') => void
  onVisibleMonthChange?: (month: Temporal.PlainDate) => void
  jumpOpenRequest?: number
  todayRequest?: number
  closeMonthRequest?: number
}) {
  const locale = useLocale()
  const weekStart = useWeekStart()
  const timeFormat = useTimeFormat()
  const commands = usePlannerCommands(db)
  const taskDrag = useTaskDrag((source, interval) => commands.commitTaskDrop(source, interval))
  const board = useLiveQuery(() => attempt(() => readTaskBoard(db)), [db])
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
  const [mode, setMode] = useState<'day' | 'month'>('day')
  const [upcomingExpanded, setUpcomingExpanded] = useState(false)
  const [shiftsOverlayOpen, setShiftsOverlayOpen] = useState(false)
  const [shiftTool, setShiftTool] = useState<PaintTool | null>(null)
  const [templateEditor, setTemplateEditor] = useState<{ id?: string } | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [taskId, setTaskId] = useState<string | null>(null)
  const [planning, setPlanning] = useState<{ taskId?: string; instant: string; placementId?: string } | null>(null)
  const [eventEditor, setEventEditor] = useState<{ id?: string; date: string } | null>(null)
  const [readyCollapseRequest, setReadyCollapseRequest] = useState(0)
  const [dayOverlayEl, setDayOverlayEl] = useState<HTMLElement | null>(null)
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)
  const current = useToday(timeZone)
  const currentIso = current.toString()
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
      setMode('day')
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

  const closeMonthRef = useRef(closeMonth)
  closeMonthRef.current = closeMonth

  useEffect(() => {
    if (!isActive || mode !== 'month') {
      historyStack.remove('day:month')
      return
    }
    historyStack.push('day:month', 'level', ({ fromSystemSwipe }) => {
      closeMonthRef.current(!fromSystemSwipe)
    })
    return () => {
      historyStack.remove('day:month')
    }
  }, [isActive, mode])

  const go = (instant: string, atDayStart = false, positionMode?: 'top' | 'upper-third', smooth?: boolean) => {
    clearMonthExitTimer()
    setMonthExiting(false)
    const shouldSmooth = smooth ?? mode === 'day'
    const targetIso = localDate(instant, timeZone)
    manualDateSelectionRef.current = targetIso !== currentIso
    setSelected(Temporal.PlainDate.from(targetIso))
    setJump(old => ({ instant, serial: old.serial + 1, atDayStart, positionMode, smooth: shouldSmooth }))
    setMode('day')
    setUpcomingExpanded(false)
    setShiftTool(null)
    setShiftsOverlayOpen(false)
  }
  const chooseDate = (date: Temporal.PlainDate) => go(midnight(date.toString(), timeZone), true)
  const chooseDateFromMonth = (date: Temporal.PlainDate) => {
    const openTarget = () => go(midnight(date.toString(), timeZone), true, undefined, false)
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
  const schedule = (id: string) => {
    const placement = board?.ok ? board.value.all.find(v => v.task.id === id)?.placement : null
    setPlanning({
      taskId: id,
      instant: placement?.startInstant ?? resolveLocal(selected.toString(), '08:00', timeZone),
      placementId: placement?.id,
    })
  }

  async function complete(id: string) {
    setBusy(true)
    setActionError('')
    const r = await attempt(() => commands.completeTask(id))
    setBusy(false)
    if (!r.ok) setActionError(r.error.message)
  }

  async function unreadyTask(id: string) {
    setBusy(true)
    setActionError('')
    const r = await attempt(() => commands.markReady(id, false))
    setBusy(false)
    if (!r.ok) {
      setActionError(r.error.message)
      return
    }
    showUndoToast({
      message: t('common.removedToast', { title: r.value.title }, locale),
      onUndo: async () => {
        const res = await attempt(() => commands.markReady(id, true))
        if (!res.ok) setActionError(res.error.message)
      },
    })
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
    onModeChange?.(mode)
  }, [mode, onModeChange])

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
      go(nowInstant, false, 'upper-third')
    }
  }, [todayRequest, timeZone, initialDate])

  const prevCloseMonthRequest = useRef(closeMonthRequest ?? 0)
  useEffect(() => {
    if (closeMonthRequest !== undefined && closeMonthRequest !== prevCloseMonthRequest.current) {
      prevCloseMonthRequest.current = closeMonthRequest
      closeMonth(false)
    }
  }, [closeMonthRequest])

  const {
    weekStripRef,
    weekSwipeOffset,
    weekSwipeDragging,
    handleDragStart,
    handleClickCapture,
  } = useWeekStripSwipe({
    enabled: mode === 'day',
    taskDragActive: taskDrag.phase !== 'idle',
    onShiftWeek: delta => {
      chooseDate(delta > 0 ? selected.add({ days: 7 }) : selected.subtract({ days: 7 }))
    },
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
          <>
          <RoutinesPanel db={db} date={selected.toString()} weekStart={preferences?.weekStart ?? weekStart} />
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
            onEvent={id => setEventEditor({ id, date: selected.toString() })}
            onEmpty={instant =>
              setPlanning({ instant: snapInstant(instant, preferences?.timeStepMinutes ?? 15, timeZone) })
            }
          />
          </>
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
            animateState={monthExiting ? 'exit' : 'enter'}
            upcomingExpanded={upcomingExpanded}
            onUpcomingExpandedChange={setUpcomingExpanded}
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

      {mode === 'day' && (
        <BottomDockPortal active={isActive}>
          <div className="day-dock">
            <ReadyPanel
              taskDrag={taskDrag}
              overlayTarget={dayOverlayEl}
              items={board?.ok ? board.value.ready : []}
              loading={!board}
              error={board && !board.ok ? board.error.message : actionError}
              busy={busy}
              collapseRequest={readyCollapseRequest}
              add={() => setAddOpen(true)}
              openTask={setTaskId}
              schedule={schedule}
              complete={id => { void complete(id) }}
              unready={id => { void unreadyTask(id) }}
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
              onOpenMonth={() => {
                clearMonthExitTimer()
                setMonthExiting(false)
                setMonth(selected.with({ day: 1 }))
                setUpcomingExpanded(false)
                setMode('month')
              }}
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
          items={board?.ok ? board.value.projectTasks : []}
          zone={timeZone}
          defaultDate={selected.toString()}
          defaultDurationMinutes={preferences?.defaultDurationMinutes ?? 30}
          close={() => setAddOpen(false)}
        />
      )}
      {taskId && <TaskDetails db={db} id={taskId} zone={timeZone} close={() => setTaskId(null)} schedule={schedule} />}
      {planning && (
        <ScheduleForm
          placementId={planning.placementId}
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
