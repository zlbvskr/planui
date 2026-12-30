import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Temporal, fullDateLabel } from '../calendar'
import type { PlannerDatabase } from '../data/database'
import type { ShiftTemplate } from '../domain/types'
import { usePlannerCommands } from '../data/queries'
import { readMissionCalendar, readMonth, readShiftTemplates, readUpcoming } from '../data/month'
import { attempt } from '../data/errors'
import { inspectShiftBatch, previewMonthData, shiftDatesToErase } from '../time/shifts'
import type { AmbiguousShiftDate, PaintTool } from '../time/shifts'
import { DsBottomSheet, DsButton, DsChip, DsEmptyState, DsIcon, DsInspectorSlot, DsPrimaryButton, useIsDesktopLayout } from '../ds/components'
import { useBottomDrawer } from '../ds/useBottomDrawer'
import { BottomDockPortal } from '../ui/BottomDockContext'
import { MonthPaintController } from './paint'
import type { PaintPhase } from './paint'
import { beginUiActivity } from '../pwa/update-policy'
import { ShiftTemplateEditor } from './ShiftTemplateEditor'
import { ShiftDSTDialog } from './ShiftDSTDialog'
import type { ShiftChoiceMap } from './ShiftDSTDialog'
import {
  MONTH_TOTAL_WEEKS,
  MONTH_WEEK_HEIGHT,
  baseMondayForToday,
  buildMonthCellEventVisuals,
  buildMonthDayEntries,
  formatUpcomingEventLine,
  headerMonthForScrollTop,
  isWeekendColumn,
  monthKey,
  visibleWeekRange,
  weekDaysForIndex,
  weekIndexForDate,
  weekStartForIndex,
} from './monthScroll'
import type { MonthCellVisuals, MonthDayEntry } from './monthScroll'
import { MonthGrid } from './MonthGrid'
import { UpcomingDrawerBar, UpcomingDrawerPanel } from './UpcomingDrawer'
import { ShiftsOverlay } from './ShiftsOverlay'
import { getWeekdayLabels, t, useLocale } from '../i18n'
import { useTimeFormat, useWeekStart } from '../settings/preferences'
import './month.css'

const UPCOMING_COLLAPSED_H = 66

export function MonthView({
  db,
  zone,
  isActive = true,
  onMonthChange,
  todayScrollSerial = 0,
  selected,
  today,
  chooseDate,
  onOpenEvent,
  upcomingExpanded,
  onUpcomingExpandedChange,
  onNewEvent,
  onToggleShifts,
  onJumpToday,
  shiftsOpen = false,
  onCloseShifts,
  tool,
  onToolChange,
  templateEditor,
  onTemplateEditorChange,
  animateState = 'enter',
  dockRow,
}: {
  db: PlannerDatabase
  zone: string
  isActive?: boolean
  onMonthChange?: (month: Temporal.PlainDate) => void
  todayScrollSerial?: number
  selected: Temporal.PlainDate
  today: string
  chooseDate: (date: Temporal.PlainDate) => void
  onOpenEvent: (id: string, date: string) => void
  upcomingExpanded: boolean
  onUpcomingExpandedChange: (expanded: boolean | ((prev: boolean) => boolean)) => void
  onNewEvent: () => void
  onToggleShifts?: () => void
  onJumpToday?: () => void
  shiftsOpen?: boolean
  onCloseShifts?: () => void
  tool: PaintTool | null
  onToolChange: (tool: PaintTool | null | ((current: PaintTool | null) => PaintTool | null)) => void
  templateEditor: { id?: string } | null
  onTemplateEditorChange: (editor: { id?: string } | null) => void
  animateState?: 'enter' | 'exit' | 'none'
  dockRow?: ReactNode
}) {
  const locale = useLocale()
  const isDesktopLayout = useIsDesktopLayout()
  const weekStart = useWeekStart()
  const timeFormat = useTimeFormat()
  const weekdayLabels = useMemo(() => getWeekdayLabels(locale, weekStart), [locale, weekStart])
  const commands = usePlannerCommands(db)
  const todayPlain = useMemo(() => Temporal.PlainDate.from(today), [today])
  const baseMonday = useMemo(() => baseMondayForToday(todayPlain, locale, weekStart), [todayPlain, locale, weekStart])
  const initialWeekIndex = useMemo(() => weekIndexForDate(baseMonday, selected, locale, weekStart), [baseMonday, selected, locale, weekStart])
  const todayWeekIndex = useMemo(() => weekIndexForDate(baseMonday, todayPlain, locale, weekStart), [baseMonday, todayPlain, locale, weekStart])

  // Initial visible window already centered on selected week so first paint is never at range start
  const [range, setRange] = useState<{ start: number; end: number }>(() =>
    visibleWeekRange(initialWeekIndex * MONTH_WEEK_HEIGHT, 640),
  )

  const first = useMemo(() => weekStartForIndex(baseMonday, range.start).toString(), [baseMonday, range.start])
  const last = useMemo(
    () => weekStartForIndex(baseMonday, range.end).add({ days: 6 }).toString(),
    [baseMonday, range.end],
  )

  const data = useLiveQuery(() => attempt(() => readMonth(db, first, last, zone)), [db, first, last, zone])
  const templatesResult = useLiveQuery(() => attempt(() => readShiftTemplates(db)), [db])
  const upcoming = useLiveQuery(() => attempt(() => readUpcoming(db, today, zone)), [db, today, zone])
  const missionCalendar = useLiveQuery(() => attempt(() => readMissionCalendar(db, today)), [db, today])

  const lastDataRef = useRef<typeof data>(undefined)
  if (data?.ok) lastDataRef.current = data
  const effectiveData = data?.ok ? data : lastDataRef.current

  const [visible, setVisible] = useState(50)
  const [previewDay, setPreviewDay] = useState<Temporal.PlainDate | null>(null)
  const [previewDates, setPreviewDates] = useState<string[]>([])
  const [paintPhase, setPaintPhase] = useState<PaintPhase>('idle')
  const [paintError, setPaintError] = useState('')
  const [dstPending, setDstPending] = useState<{
    template: ShiftTemplate
    dates: string[]
    ambiguous: AmbiguousShiftDate[]
    busy: boolean
    error: string
  } | null>(null)

  const templates = templatesResult?.ok ? templatesResult.value : []
  const activeTemplate = tool?.kind === 'template' ? templates.find(t => t.id === tool.templateId) : undefined

  useEffect(() => {
    if (shiftsOpen && !tool && templates.length > 0) {
      onToolChange({ kind: 'template', templateId: templates[0]!.id })
    }
    if (shiftsOpen) {
      onUpcomingExpandedChange(false)
    }
  }, [shiftsOpen, tool, templates, onToolChange, onUpcomingExpandedChange])

  useEffect(() => {
    if (paintPhase !== 'painting' && paintPhase !== 'pending') return
    return beginUiActivity('paint')
  }, [paintPhase])

  useEffect(() => {
    if (tool?.kind === 'template' && templatesResult?.ok && !activeTemplate) {
      onToolChange(null)
      setPreviewDates([])
    }
  }, [tool, templatesResult?.ok, activeTemplate, onToolChange])

  const shellRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const upcomingPanelRef = useRef<HTMLDivElement>(null)
  const upcomingBodyRef = useRef<HTMLDivElement>(null)
  const controllerRef = useRef<MonthPaintController | null>(null)
  const previewSet = useMemo(() => new Set(previewDates), [previewDates])

  // Upcoming events 3-detent drawer state (1:1 drag + rubber-band + velocity spring)
  const {
    detent: drawerDetent,
    liveHeight: liveDrawerHeight,
    dragging: drawerDragging,
    backdropProgress: drawerBackdropProgress,
    snapTo: snapDrawerTo,
    close: closeDrawer,
    startDrag: beginDrawerDrag,
    moveDrag: moveDrawerDrag,
    endDrag: endDrawerDrag,
    cancelDrag: cancelDrawerDrag,
    consumeSuppressedClick: consumeUpcomingSuppressedClick,
  } = useBottomDrawer({
    collapsedHeight: UPCOMING_COLLAPSED_H,
    controlledExpanded: upcomingExpanded,
    onExpandedChange: onUpcomingExpandedChange,
    getHostHeight: () => shellRef.current?.clientHeight || 600,
    bodyRef: upcomingPanelRef,
    scrollRef: upcomingBodyRef,
    barActivationMode: 'immediate',
    bodyPullDownSlop: 6,
    bodyHorizontalSlop: 6,
    velocityPreviousWeight: 0.4,
    cancelFallbackMode: 'current-detent',
    clampSpringUpdates: true,
    skipReducedMotionSpring: true,
  })

  const rafRef = useRef(0)
  const lastPublishedKeyRef = useRef('')
  const smoothScrollActiveRef = useRef(false)
  const smoothFallbackTimerRef = useRef<number | null>(null)
  const initialMountedRef = useRef(false)
  const todaySerialSeenRef = useRef(todayScrollSerial)

  const publishMonthIfChanged = useCallback(
    (nextMonth: Temporal.PlainDate) => {
      const nextKey = monthKey(nextMonth)
      if (lastPublishedKeyRef.current !== nextKey) {
        lastPublishedKeyRef.current = nextKey
        onMonthChange?.(nextMonth)
      }
    },
    [onMonthChange],
  )

  const finishSmoothScroll = useCallback(() => {
    if (!smoothScrollActiveRef.current) return
    smoothScrollActiveRef.current = false
    if (smoothFallbackTimerRef.current !== null) {
      window.clearTimeout(smoothFallbackTimerRef.current)
      smoothFallbackTimerRef.current = null
    }
    const el = scrollerRef.current
    if (!el) return
    const nextRange = visibleWeekRange(el.scrollTop, el.clientHeight)
    setRange(prev => (prev.start === nextRange.start && prev.end === nextRange.end ? prev : nextRange))
    publishMonthIfChanged(headerMonthForScrollTop(baseMonday, el.scrollTop))
  }, [baseMonday, publishMonthIfChanged])

  const prevWeekStartRef = useRef(weekStart)

  // Open already scrolled to the week of the selected day before first paint,
  // and keep scroll aligned if the user changes first-day-of-week while MonthView is mounted.
  useLayoutEffect(() => {
    const weekStartChanged = prevWeekStartRef.current !== weekStart
    if (initialMountedRef.current && !weekStartChanged) return
    initialMountedRef.current = true
    prevWeekStartRef.current = weekStart
    const el = scrollerRef.current
    if (!el) return
    const targetTop = initialWeekIndex * MONTH_WEEK_HEIGHT
    el.scrollTop = targetTop
    const nextRange = visibleWeekRange(targetTop, el.clientHeight || 640)
    setRange(prev => (prev.start === nextRange.start && prev.end === nextRange.end ? prev : nextRange))
    publishMonthIfChanged(headerMonthForScrollTop(baseMonday, targetTop))
  }, [baseMonday, initialWeekIndex, publishMonthIfChanged, weekStart])

  // Smooth scroll to Today; header updates ONCE after scroll finishes
  useEffect(() => {
    if (todayScrollSerial === todaySerialSeenRef.current) return
    todaySerialSeenRef.current = todayScrollSerial
    const el = scrollerRef.current
    if (!el) return
    const targetTop = todayWeekIndex * MONTH_WEEK_HEIGHT
    if (Math.abs(el.scrollTop - targetTop) < 2) {
      publishMonthIfChanged(headerMonthForScrollTop(baseMonday, targetTop))
      return
    }
    smoothScrollActiveRef.current = true
    if (smoothFallbackTimerRef.current !== null) {
      window.clearTimeout(smoothFallbackTimerRef.current)
    }
    smoothFallbackTimerRef.current = window.setTimeout(finishSmoothScroll, 650)
    el.scrollTo({ top: targetTop, behavior: 'smooth' })
  }, [todayScrollSerial, todayWeekIndex, baseMonday, finishSmoothScroll, publishMonthIfChanged])

  // Listen to native scrollend for smooth-scroll completion
  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    const onScrollEnd = () => {
      finishSmoothScroll()
    }
    el.addEventListener('scrollend', onScrollEnd)
    return () => {
      el.removeEventListener('scrollend', onScrollEnd)
    }
  }, [finishSmoothScroll])

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      if (smoothFallbackTimerRef.current !== null) window.clearTimeout(smoothFallbackTimerRef.current)
    }
  }, [])

  function handleScroll() {
    if (rafRef.current) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0
      const el = scrollerRef.current
      if (!el) return
      const nextRange = visibleWeekRange(el.scrollTop, el.clientHeight || 640)
      setRange(prev => (prev.start === nextRange.start && prev.end === nextRange.end ? prev : nextRange))

      if (smoothScrollActiveRef.current) {
        if (smoothFallbackTimerRef.current !== null) {
          window.clearTimeout(smoothFallbackTimerRef.current)
        }
        smoothFallbackTimerRef.current = window.setTimeout(finishSmoothScroll, 140)
        return
      }

      publishMonthIfChanged(headerMonthForScrollTop(baseMonday, el.scrollTop))
    })
  }

  async function commitDates(rawDates: string[]) {
    const uniqueDates = [...new Set(rawDates)]
    if (!uniqueDates.length || !tool) return
    setPaintError('')
    if (tool.kind === 'eraser') {
      if (!effectiveData?.ok) return
      const dates = shiftDatesToErase(effectiveData.value, uniqueDates, zone)
      if (dates.length) await commands.eraseShifts(dates)
      return
    }
    if (!activeTemplate) return
    const check = inspectShiftBatch(activeTemplate, uniqueDates, zone)
    if (!check.ok) {
      throw new Error(check.error)
    }
    if (check.ambiguous.length > 0) {
      setDstPending({ template: activeTemplate, dates: uniqueDates, ambiguous: check.ambiguous, busy: false, error: '' })
      return
    }
    await commands.assignShifts(activeTemplate.id, uniqueDates)
  }

  const commitRef = useRef(commitDates)
  commitRef.current = commitDates
  const enabledRef = useRef(false)
  enabledRef.current = shiftsOpen && tool !== null && !dstPending && !templateEditor

  useLayoutEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const controller = new MonthPaintController(el, {
      isEnabled: () => enabledRef.current,
      commit: dates => commitRef.current(dates),
      onPreview: setPreviewDates,
      onPhase: setPaintPhase,
      onError: setPaintError,
    })
    controllerRef.current = controller
    return () => {
      controller.destroy()
      controllerRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!shiftsOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !dstPending && !templateEditor && controllerRef.current?.getPhase() !== 'painting') {
        onCloseShifts?.()
        setPaintError('')
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [shiftsOpen, dstPending, templateEditor, onCloseShifts])

  const displayData = useMemo(() => {
    if (!effectiveData?.ok) return null
    return previewMonthData(effectiveData.value, shiftsOpen ? tool : null, previewDates, activeTemplate, zone)
  }, [effectiveData, shiftsOpen, tool, previewDates, activeTemplate, zone])

  const recoveryDates = useMemo(() => {
    const dates = new Set<string>()
    for (const item of displayData?.timed ?? []) {
      if (item.kind !== 'shift') continue
      const start = Temporal.Instant.from(item.startInstant).toZonedDateTimeISO(zone)
      const end = Temporal.Instant.from(item.endInstant).toZonedDateTimeISO(zone)
      if (!start.toPlainDate().equals(end.toPlainDate()) && Temporal.PlainTime.compare(end.toPlainTime(), '00:00') > 0) {
        dates.add(end.toPlainDate().toString())
      }
    }
    return dates
  }, [displayData, zone])

  const entriesByDate = useMemo(() => {
    if (!displayData) return new Map<string, MonthDayEntry[]>()
    return buildMonthDayEntries(displayData, first, last, zone, timeFormat)
  }, [displayData, first, last, zone, timeFormat])

  const visualsByDate = useMemo(() => {
    const map = new Map<string, MonthCellVisuals>()
    if (!displayData) return map
    const relevantDates = new Set<string>()
    for (const ev of displayData.allDay) relevantDates.add(ev.date)
    for (const [iso, list] of entriesByDate) {
      if (list.length > 0) relevantDates.add(iso)
    }
    for (const iso of relevantDates) {
      map.set(iso, buildMonthCellEventVisuals(displayData, iso, zone))
    }
    return map
  }, [displayData, entriesByDate, zone])

  const renderedWeeks = useMemo(() => {
    const rows: { index: number; days: Temporal.PlainDate[] }[] = []
    for (let idx = range.start; idx <= range.end; idx++) {
      rows.push({ index: idx, days: weekDaysForIndex(baseMonday, idx) })
    }
    return rows
  }, [baseMonday, range.start, range.end])

  const topSpacerHeight = range.start * MONTH_WEEK_HEIGHT
  const bottomSpacerHeight = Math.max(0, (MONTH_TOTAL_WEEKS - 1 - range.end) * MONTH_WEEK_HEIGHT)

  const selectTemplate = (id: string) => {
    controllerRef.current?.cancel()
    setPreviewDates([])
    setPaintError('')
    onToolChange({ kind: 'template', templateId: id })
  }

  const selectEraser = () => {
    controllerRef.current?.cancel()
    setPreviewDates([])
    setPaintError('')
    onToolChange({ kind: 'eraser' })
  }

  const exitShiftsOverlay = () => {
    controllerRef.current?.cancel()
    setPreviewDates([])
    setPaintError('')
    onCloseShifts?.()
  }

  async function confirmDst(choices: ShiftChoiceMap) {
    if (!dstPending) return
    setDstPending(current => (current ? { ...current, busy: true, error: '' } : null))
    const result = await attempt(() =>
      commands.assignShifts(dstPending.template.id, dstPending.dates, choices),
    )
    if (result.ok) {
      setDstPending(null)
    } else {
      setDstPending(current => (current ? { ...current, busy: false, error: result.error.message } : null))
    }
  }

  const upcomingCount = upcoming?.ok ? upcoming.value.length : 0
  const previewIso = previewDay?.toString() ?? ''
  const previewEntries = entriesByDate.get(previewIso) ?? []
  const previewMarkers = missionCalendar?.ok ? missionCalendar.value.get(previewIso) ?? [] : []

  const showUpcomingBody =
    upcomingExpanded || (liveDrawerHeight !== null && liveDrawerHeight > UPCOMING_COLLAPSED_H + 2)
  const upcomingBodyLiveH =
    liveDrawerHeight !== null ? Math.max(0, liveDrawerHeight - UPCOMING_COLLAPSED_H) : null

  return (
    <div
      ref={shellRef}
      className="month-shell"
      data-animate={animateState !== 'none' ? animateState : undefined}
    >
      <div className="month-sticky-chrome">
        {data && !data.ok && <p className="ds-field-error" role="alert">{data.error.message}</p>}
        {templatesResult && !templatesResult.ok && <p className="ds-field-error" role="alert">{templatesResult.error.message}</p>}
        {missionCalendar && !missionCalendar.ok && <p className="ds-field-error" role="alert">{missionCalendar.error.message}</p>}

        {isDesktopLayout && (
          <div className="bento-month-toolbar">
            <div className="bento-month-toolbar-group">
              {onJumpToday && (
                <DsChip onClick={onJumpToday}>{t('common.today', undefined, locale)}</DsChip>
              )}
              {onToggleShifts && (
                <DsChip active={shiftsOpen} onClick={onToggleShifts}>
                  <DsIcon name="shifts" size={16} />
                  <span>{t('day.shifts', undefined, locale)}</span>
                </DsChip>
              )}
            </div>
            <DsChip active action onClick={onNewEvent}>
              <DsIcon name="plus" size={15} />
              <span>{t('month.newEvent', undefined, locale)}</span>
            </DsChip>
          </div>
        )}

        {isDesktopLayout && shiftsOpen && (
          <ShiftsOverlay
            templates={templates}
            tool={tool}
            paintError={paintError}
            onSelectTemplate={selectTemplate}
            onSelectEraser={selectEraser}
            onExit={exitShiftsOverlay}
            onOpenTemplateEditor={onTemplateEditorChange}
            onReorderTemplates={finalOrderIds => {
              void attempt(() => commands.reorderShiftTemplates(finalOrderIds)).then(res => {
                if (!res.ok) setPaintError(res.error.message)
              })
            }}
          />
        )}

        <div className="month-weekdays" aria-hidden="true">
          {weekdayLabels.map((letter, index) => (
            <span key={index} className={isWeekendColumn(index, locale, weekStart) ? 'month-weekday-weekend' : undefined}>
              {letter}
            </span>
          ))}
        </div>
      </div>

      <MonthGrid
        scrollerRef={scrollerRef}
        canvasRef={canvasRef}
        onScroll={handleScroll}
        effectiveData={effectiveData}
        recoveryDates={recoveryDates}
        shiftsOpen={shiftsOpen}
        tool={tool}
        paintPhase={paintPhase}
        topSpacerHeight={topSpacerHeight}
        bottomSpacerHeight={bottomSpacerHeight}
        renderedWeeks={renderedWeeks}
        today={today}
        selected={selected}
        previewSet={previewSet}
        entriesByDate={entriesByDate}
        visualsByDate={visualsByDate}
        missionMarkers={missionCalendar?.ok ? missionCalendar.value : undefined}
        onPreviewDay={isDesktopLayout ? undefined : setPreviewDay}
        chooseDate={chooseDate}
        onCommitSingleDate={iso => {
          void commitDates([iso]).catch((err: unknown) =>
            setPaintError(err instanceof Error ? err.message : t('month.applyShiftsError', undefined, locale)),
          )
        }}
      />

      {previewDay && (
        <DsBottomSheet
          open
          title={fullDateLabel(previewDay, locale)}
          onClose={() => setPreviewDay(null)}
          footer={
            <DsPrimaryButton onClick={() => {
              setPreviewDay(null)
              chooseDate(previewDay)
            }}>
              {t('month.openDay')}
            </DsPrimaryButton>
          }
        >
          <ul className="month-day-preview">
            {previewEntries.map(entry => (
              <li key={entry.key}>
                {entry.kind === 'shift' ? (
                  <div className="month-preview-row">
                    <span className="data-dot" style={{ background: entry.color }} />
                    <span className="ds-t-meta ds-num">{entry.hoursLabel}</span>
                    <span>{entry.title}</span>
                  </div>
                ) : entry.kind === 'dayMark' ? (
                  <div className="month-preview-row">
                    <span className="month-day-mark-swatch" style={{ background: entry.color }} aria-hidden="true" />
                    <span className="ds-t-meta">{t('shiftTemplate.kindDayMark', undefined, locale)}</span>
                    <span>{entry.title}</span>
                  </div>
                ) : (
                  <button type="button" className="month-preview-row" onClick={() => {
                    setPreviewDay(null)
                    onOpenEvent(entry.id, previewIso)
                  }}>
                    <span className="data-dot" style={{ background: entry.color }} />
                    <span className="ds-t-meta ds-num">{entry.startTimeLabel ?? t('event.allDay')}</span>
                    <span>{entry.title}</span>
                    <DsIcon name="chevronRight" size={14} />
                  </button>
                )}
              </li>
            ))}
            {previewMarkers.map(marker => (
              <li key={`${marker.kind}:${marker.id}`} className="month-preview-row">
                <DsIcon name="clock" size={14} />
                <span>{t(marker.kind === 'unlock' ? 'month.missionUnlock' : 'month.missionFollowUp', { title: marker.title }, locale)}</span>
              </li>
            ))}
            {!previewEntries.length && !previewMarkers.length && (
              <li>
                <DsEmptyState compact icon="calendar" message={t('month.noEvents', undefined, locale)} />
              </li>
            )}
          </ul>
        </DsBottomSheet>
      )}

      {!isDesktopLayout && (
        <UpcomingDrawerPanel
          open={showUpcomingBody && !shiftsOpen}
          panelRef={upcomingPanelRef}
          bodyRef={upcomingBodyRef}
          drawerDragging={drawerDragging}
          liveDrawerHeight={liveDrawerHeight}
          upcomingBodyLiveH={upcomingBodyLiveH}
          backdropProgress={drawerBackdropProgress}
          drawerDetent={drawerDetent}
          upcoming={upcoming}
          visible={visible}
          onShowMore={() => setVisible(n => n + 50)}
          onBeginDrag={beginDrawerDrag}
          onMoveDrag={moveDrawerDrag}
          onEndDrag={endDrawerDrag}
          onCancelDrag={cancelDrawerDrag}
          onClose={() => {
            if (consumeUpcomingSuppressedClick()) return
            closeDrawer()
          }}
          onSelectDate={date => {
            snapDrawerTo('collapsed', 0)
            chooseDate(date)
          }}
          onNewEvent={onNewEvent}
        />
      )}

      <DsInspectorSlot active={isActive}>
        <section className="ds-stack-2" aria-label={t('month.upcomingEventsAria', undefined, locale)}>
          <div className="bento-inspector-head">
            <div className="bento-inspector-title-row">
              <h2 className="ds-t-card">{t('month.eventsTitle', undefined, locale)}</h2>
              <span className="bento-inspector-count ds-num">{upcomingCount}</span>
            </div>
            <DsChip active action onClick={onNewEvent}>
              <DsIcon name="plus" size={14} />
              <span>{t('common.add', undefined, locale)}</span>
            </DsChip>
          </div>

          {!upcoming ? (
            <p role="status" className="ds-t-meta">{t('common.loading', undefined, locale)}</p>
          ) : !upcoming.ok ? (
            <p role="alert" className="ds-field-error">{upcoming.error.message}</p>
          ) : !upcoming.value.length ? (
            <DsEmptyState
              compact
              icon="calendar"
              message={t('month.noEvents', undefined, locale)}
              actionLabel={t('month.newEvent', undefined, locale)}
              actionVariant="text"
              actionIcon="plus"
              onAction={onNewEvent}
            />
          ) : (
            <>
              <ul className="bento-upcoming-list">
                {upcoming.value.slice(0, visible).map(event => (
                  <li key={event.id}>
                    <button
                      type="button"
                      className="month-upcoming-row"
                      onClick={() => chooseDate(Temporal.PlainDate.from(event.date))}
                    >
                      <span className="data-dot" style={{ background: event.color }} />
                      <span className="month-upcoming-line ds-t-body ds-num">
                        {formatUpcomingEventLine(event, locale, timeFormat)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {upcoming.value.length > visible && (
                <DsButton variant="secondary" onClick={() => setVisible(n => n + 50)}>
                  {t('common.showMore', undefined, locale)}
                </DsButton>
              )}
            </>
          )}
        </section>
      </DsInspectorSlot>

      {!isDesktopLayout && (
        <BottomDockPortal active={isActive}>
          <div className="day-dock month-dock">
            {/* Layer 1: Upcoming Events trigger bar + Shifts overlay inside the same layer slot */}
            <div className="month-dock-layer1">
              <UpcomingDrawerBar
                showUpcomingBody={showUpcomingBody}
                shiftsOpen={shiftsOpen}
                upcomingCount={upcomingCount}
                onBeginDrag={beginDrawerDrag}
                onMoveDrag={moveDrawerDrag}
                onEndDrag={endDrawerDrag}
                onCancelDrag={cancelDrawerDrag}
                onToggle={() => {
                  if (consumeUpcomingSuppressedClick()) return
                  snapDrawerTo(drawerDetent === 'collapsed' ? 'half' : 'collapsed', 0)
                }}
                onNewEvent={onNewEvent}
              />

              {shiftsOpen && (
                <ShiftsOverlay
                  templates={templates}
                  tool={tool}
                  paintError={paintError}
                  onSelectTemplate={selectTemplate}
                  onSelectEraser={selectEraser}
                  onExit={exitShiftsOverlay}
                  onOpenTemplateEditor={onTemplateEditorChange}
                  onReorderTemplates={finalOrderIds => {
                    void attempt(() => commands.reorderShiftTemplates(finalOrderIds)).then(res => {
                      if (!res.ok) setPaintError(res.error.message)
                    })
                  }}
                />
              )}
            </div>

            {dockRow}
          </div>
        </BottomDockPortal>
      )}

      {templateEditor && (
        <ShiftTemplateEditor
          db={db}
          id={templateEditor.id}
          close={() => onTemplateEditorChange(null)}
          onDeleted={deletedId => {
            if (tool?.kind === 'template' && tool.templateId === deletedId) onToolChange(null)
          }}
        />
      )}

      {dstPending && (
        <ShiftDSTDialog
          label={dstPending.template.label}
          ambiguous={dstPending.ambiguous}
          busy={dstPending.busy}
          error={dstPending.error}
          onConfirm={choices => { void confirmDst(choices) }}
          onCancel={() => setDstPending(null)}
        />
      )}
    </div>
  )
}
