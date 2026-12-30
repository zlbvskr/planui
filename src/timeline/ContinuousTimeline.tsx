import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Temporal } from '@js-temporal/polyfill'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import { readTimeline } from '../data/timeline'
import type { TimelineItem } from '../data/timeline'
import {
  windowDays,
  layoutDays,
  locateY,
  anchorY,
  timeToY,
  hourTicks,
  layoutTimed,
  agendaStartOffset,
  lanesMinWidth,
  resolveActiveDateForScroll,
  timelineFocalOffset,
  upperThirdScrollTop,
} from '../time/timeline'
import type { ScrollAnchor } from '../time/timeline'
import { dayBounds, localDate } from '../time/intervals'
import { headerDateLabel } from '../calendar'
import { haptic } from '../ds/haptic'
import type { TaskDrag } from '../drag/useTaskDrag'
import { classifyPostRebaseScroll, shouldDeferRecenter } from './scrollGuard'
import type { RebaseGuard } from './scrollGuard'
import {
  currentTimeMarker,
  formatCompactRange,
  partitionTimelineItems,
} from './timelineFormat'

import { prefersReducedMotion } from '../ds/motion'
import { animateScrollTop, planTimelineJump } from './smoothJump'
import { TimelineDaySection, type TaskHoldState } from './TimelineDaySection'
import { TimelineSheets } from './TimelineSheets'
import { t, useLocale } from '../i18n'
import { useTimeFormat } from '../settings/preferences'

function AllDayChip({
  title,
  availability,
  color,
  onClick,
}: {
  title: string
  availability: string
  color: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className="all-day-chip"
      onClick={onClick}
    >
      <span className="data-dot" style={{ background: color }} aria-hidden="true" />
      <span><small>{availability}</small>{title}</span>
    </button>
  )
}

export type JumpRequest = {
  focusTaskId?: string
  instant: string
  serial: number
  positionMode?: 'top' | 'upper-third' | 'agenda'
  offset?: number
  smooth?: boolean
}

export function ContinuousTimeline({
  db,
  zone,
  jump,
  onActive,
  onAnchorChange,
  onTask,
  onCompleteTask,
  canCompleteTask,
  onEvent,
  onEmpty,
  onCompactChange,
  taskDrag,
}: {
  db: PlannerDatabase
  zone: string
  jump: JumpRequest
  onActive: (date: string) => void
  onAnchorChange?: (anchor: { date: string; offset: number }) => void
  onTask?: (id: string) => void
  onCompleteTask?: (id: string) => void
  canCompleteTask?: (id: string) => boolean
  onEvent?: (id: string, date: string) => void
  onEmpty?: (instant: string) => void
  onCompactChange?: (compact: boolean) => void
  taskDrag?: TaskDrag
}) {
  const locale = useLocale()
  const timeFormat = useTimeFormat()
  const tap = useRef<{ x: number; y: number } | null>(null)
  const taskHoldRef = useRef<TaskHoldState | null>(null)
  const suppressTaskClickRef = useRef(false)
  const [center, setCenter] = useState(() => localDate(jump.instant, zone))
  const [activeDate, setActiveDate] = useState(() => localDate(jump.instant, zone))
  const [nowInstant, setNowInstant] = useState(() => Temporal.Now.instant().toString())
  const [detail, setDetail] = useState<{ title: string; text: string; context?: string | null } | null>(null)
  const [agenda, setAgenda] = useState<string | null>(null)
  const [completingIds, setCompletingIds] = useState<Record<string, boolean>>({})
  const completeTimersRef = useRef<number[]>([])
  useEffect(() => () => {
    for (const t of completeTimersRef.current) window.clearTimeout(t)
    completeTimersRef.current = []
  }, [])
  const dates = useMemo(() => windowDays(center), [center])
  const layoutKey = `${zone}|${dates.join(',')}`
  const result = useLiveQuery(() => attempt(() => readTimeline(db, dates[0]!, dates[6]!, zone)), [db, dates, zone])
  const data = result?.ok ? result.value : null
  const loading = !data || data.first !== dates[0] || data.last !== dates[6]
  const { shifts: shiftItems, foreground: foregroundItems } = useMemo(
    () => partitionTimelineItems(data?.timed ?? []),
    [data?.timed],
  )
  const view = useMemo(() => {
    const days = layoutDays(dates, zone, d => data?.allDay.filter(e => e.date === d).length ?? 0)
    return days.map(day => ({
      ...day,
      ticks: hourTicks(day.date, zone, timeFormat),
      shifts: layoutTimed(shiftItems, day.date, zone),
      items: layoutTimed(foregroundItems, day.date, zone),
      allDay: data?.allDay.filter(e => e.date === day.date) ?? [],
      dayMark: data?.dayMarks.find(m => m.startDate === day.date),
    }))
  }, [dates, zone, data, shiftItems, foregroundItems, timeFormat])
  const nowMarker = useMemo(() => currentTimeMarker(nowInstant, zone, timeFormat), [nowInstant, zone, timeFormat])

  useEffect(() => {
    const refresh = () => setNowInstant(Temporal.Now.instant().toString())
    const timer = window.setInterval(refresh, 30_000)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const clearTaskHold = () => {
    if (taskHoldRef.current) {
      window.clearTimeout(taskHoldRef.current.timer)
      taskHoldRef.current = null
    }
  }

  useEffect(() => () => clearTaskHold(), [])

  const barRef = useRef<HTMLDivElement>(null)
  const prevBarHeight = useRef(0)
  const wasLoadingRef = useRef(true)
  const prevLayoutKeyRef = useRef('')
  const recenterPendingRef = useRef(false)
  const recenterFromScrollRef = useRef(false)
  const rebaseGuardRef = useRef<RebaseGuard | null>(null)
  const ignoreBarScrollRef = useRef<{ expectedTop: number; until: number } | null>(null)
  const touchingRef = useRef(false)
  const touchOriginY = useRef(0)
  const lastTouchMoveAtRef = useRef(-Infinity)
  const restoreOverflowRafRef = useRef(0)
  const scroller = useRef<HTMLDivElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const anchor = useRef<ScrollAnchor>({
    date: localDate(jump.instant, zone),
    offset: jump.offset ?? timeToY(localDate(jump.instant, zone), jump.instant, zone),
    inHeader: false,
  })
  const onAnchorChangeRef = useRef(onAnchorChange)
  onAnchorChangeRef.current = onAnchorChange
  const anchorSaveTimerRef = useRef<number | null>(null)
  const jumpSeen = useRef(-1)
  const lastActive = useRef('')
  const smoothCancelRef = useRef<(() => void) | null>(null)
  const smoothActiveRef = useRef(false)
  const pendingCrossWindowGlideRef = useRef<{ offsetPx: number; durationMs: number } | null>(null)
  const userScrolledRef = useRef(false)

  const cancelSmoothScroll = () => {
    pendingCrossWindowGlideRef.current = null
    if (smoothCancelRef.current) {
      smoothCancelRef.current()
      smoothCancelRef.current = null
    }
    smoothActiveRef.current = false
  }

  const flushAnchor = () => {
    if (anchorSaveTimerRef.current !== null) {
      window.clearTimeout(anchorSaveTimerRef.current)
      anchorSaveTimerRef.current = null
    }
    onAnchorChangeRef.current?.({
      date: anchor.current.date,
      offset: Math.max(0, anchor.current.offset),
    })
  }

  const scheduleAnchorSave = () => {
    if (!onAnchorChangeRef.current) return
    if (anchorSaveTimerRef.current !== null) window.clearTimeout(anchorSaveTimerRef.current)
    anchorSaveTimerRef.current = window.setTimeout(flushAnchor, 150)
  }

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushAnchor()
    }
    window.addEventListener('pagehide', flushAnchor)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      if (anchorSaveTimerRef.current !== null) {
        window.clearTimeout(anchorSaveTimerRef.current)
        anchorSaveTimerRef.current = null
      }
      window.removeEventListener('pagehide', flushAnchor)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])
  const activeAllDay = useMemo(() => (data?.allDay ?? []).filter(e => e.date === activeDate), [data, activeDate])
  const activeDayMark = useMemo(
    () => (data?.dayMarks ?? []).find(m => m.startDate === activeDate) ?? null,
    [data, activeDate],
  )
  const dragActive = taskDrag?.phase === 'armed' || taskDrag?.phase === 'dragging'
  const shownAllDayRef = useRef(activeAllDay)
  const shownDayMarkRef = useRef(activeDayMark)
  if (!dragActive) {
    shownAllDayRef.current = activeAllDay
    shownDayMarkRef.current = activeDayMark
  }
  const shownAllDay = shownAllDayRef.current
  const shownDayMark = shownDayMarkRef.current

  const initialRaf1Ref = useRef(0)
  const initialRaf2Ref = useRef(0)

  const cancelInitialScrollRaf = () => {
    if (initialRaf1Ref.current) {
      cancelAnimationFrame(initialRaf1Ref.current)
      initialRaf1Ref.current = 0
    }
    if (initialRaf2Ref.current) {
      cancelAnimationFrame(initialRaf2Ref.current)
      initialRaf2Ref.current = 0
    }
  }

  useEffect(() => () => cancelInitialScrollRaf(), [])

  const publish = (date: string) => {
    if (lastActive.current !== date) {
      lastActive.current = date
      setActiveDate(date)
      onActive(date)
    }
  }

  useLayoutEffect(() => {
    const nextBarHeight = barRef.current?.offsetHeight ?? 0
    const barDelta = nextBarHeight - prevBarHeight.current
    prevBarHeight.current = nextBarHeight

    const el = scroller.current
    if (jumpSeen.current !== jump.serial) {
      const date = localDate(jump.instant, zone)
      const target = view.find(day => day.date === date)
      const agendaJump = jump.positionMode === 'agenda'
      // Wait for the requested week's live query, without a second fetch on every date tap.
      if (agendaJump && !target) {
        cancelSmoothScroll()
        setCenter(date)
        return
      }
      if (agendaJump && loading && (!result || result.ok)) return
      const isInitialJump = jumpSeen.current === -1
      jumpSeen.current = jump.serial
      cancelSmoothScroll()
      cancelInitialScrollRaf()
      const baseOffset = agendaJump && target
        ? agendaStartOffset(date, zone, target.items, target.shifts)
        : timeToY(date, jump.instant, zone)
      const viewportH = el?.clientHeight || 540
      const resolvedOffset =
        jump.offset !== undefined
          ? Math.max(0, jump.offset)
          : jump.positionMode === 'upper-third'
            ? Math.max(0, baseOffset - timelineFocalOffset(viewportH))
            : baseOffset
      const targetInView = Boolean(target)
      const targetTop = targetInView
        ? (jump.positionMode === 'upper-third' || agendaJump) && jump.offset === undefined
          ? upperThirdScrollTop(view, date, baseOffset, viewportH)
          : anchorY(view, { date, offset: resolvedOffset, inHeader: false })
        : null
      const targetAnchor: ScrollAnchor =
        targetTop !== null ? locateY(view, targetTop) : { date, offset: resolvedOffset, inHeader: false }
      const plan = planTimelineJump({
        targetDate: date,
        currentCenterDate: center,
        windowDates: dates,
        currentScrollTop: el?.scrollTop ?? 0,
        targetTop,
        smooth: Boolean(jump.smooth),
        reducedMotion: prefersReducedMotion(),
      })

      if (isInitialJump && jump.positionMode === 'upper-third' && !jump.smooth && el) {
        initialRaf1Ref.current = requestAnimationFrame(() => {
          initialRaf1Ref.current = 0
          initialRaf2Ref.current = requestAnimationFrame(() => {
            initialRaf2Ref.current = 0
            if (userScrolledRef.current) return
            const scrollerEl = scroller.current
            if (!scrollerEl || scrollerEl.clientHeight <= 0) return
            const nowEl = scrollerEl.querySelector<HTMLElement>('.timeline-now')
            const scrollerRect = scrollerEl.getBoundingClientRect()
            let desiredTop: number | null = null
            if (nowEl) {
              const nowRect = nowEl.getBoundingClientRect()
              const nowContentY = scrollerEl.scrollTop + (nowRect.top - scrollerRect.top)
              desiredTop = nowContentY - timelineFocalOffset(scrollerEl.clientHeight)
            } else if (targetInView) {
              desiredTop = upperThirdScrollTop(view, date, baseOffset, scrollerEl.clientHeight)
            }
            if (desiredTop === null) return
            const maxScroll = Math.max(0, scrollerEl.scrollHeight - scrollerEl.clientHeight)
            const clamped = Math.max(0, Math.min(maxScroll, desiredTop))
            ignoreBarScrollRef.current = { expectedTop: clamped, until: performance.now() + 80 }
            scrollerEl.scrollTop = clamped
            const snapped = locateY(view, clamped)
            anchor.current = snapped
            scrollerEl.dataset.anchorDate = snapped.date
            scrollerEl.dataset.anchorOffset = String(snapped.offset)
            publish(resolveActiveDateForScroll(view, clamped, scrollerEl.clientHeight))
          })
        })
      }

      userScrolledRef.current = false

      anchor.current = targetAnchor
      recenterPendingRef.current = false
      recenterFromScrollRef.current = false
      rebaseGuardRef.current = null
      ignoreBarScrollRef.current = null
      publish(date)
      if (el) el.scrollLeft = 0

      if (el && plan.kind === 'smooth-in-window') {
        prevLayoutKeyRef.current = layoutKey
        el.dataset.anchorDate = date
        el.dataset.anchorOffset = String(resolvedOffset)
        smoothActiveRef.current = true
        smoothCancelRef.current = animateScrollTop({
          element: el,
          from: plan.fromTop,
          to: plan.toTop,
          durationMs: plan.durationMs,
          onComplete: () => {
            smoothCancelRef.current = null
            smoothActiveRef.current = false
            anchor.current = targetAnchor
            if (scroller.current) {
              scroller.current.dataset.anchorDate = date
              scroller.current.dataset.anchorOffset = String(resolvedOffset)
            }
            scheduleAnchorSave()
            if (center !== date) {
              recenterFromScrollRef.current = false
              setCenter(date)
            }
          },
        })
        wasLoadingRef.current = loading
        return
      }

      if (plan.kind === 'smooth-cross-window') {
        pendingCrossWindowGlideRef.current = {
          offsetPx: plan.approachOffsetPx,
          durationMs: plan.durationMs,
        }
        setCenter(date)
        wasLoadingRef.current = loading
        return
      }

      setCenter(date)
      if (el && targetTop !== null) {
        prevLayoutKeyRef.current = layoutKey
        el.scrollTop = targetTop
        const snappedAnchor = locateY(view, targetTop)
        anchor.current = snappedAnchor
        el.dataset.anchorDate = snappedAnchor.date
        el.dataset.anchorOffset = String(snappedAnchor.offset)
      }
      wasLoadingRef.current = loading
      return
    }
    if (prevLayoutKeyRef.current !== layoutKey) {
      prevLayoutKeyRef.current = layoutKey
      recenterPendingRef.current = false
      ignoreBarScrollRef.current = null
      const fromScroll = recenterFromScrollRef.current
      recenterFromScrollRef.current = false
      const crossGlide = pendingCrossWindowGlideRef.current
      pendingCrossWindowGlideRef.current = null
      if (el && view.some(d => d.date === anchor.current.date)) {
        const oldTop = el.scrollTop
        const targetTop = anchorY(view, anchor.current)
        if (crossGlide && !fromScroll && !prefersReducedMotion()) {
          rebaseGuardRef.current = null
          const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
          const startTop = Math.max(0, Math.min(maxScroll, targetTop + crossGlide.offsetPx))
          el.scrollTop = startTop
          el.dataset.anchorDate = anchor.current.date
          el.dataset.anchorOffset = String(anchor.current.offset)
          smoothActiveRef.current = true
          smoothCancelRef.current = animateScrollTop({
            element: el,
            from: startTop,
            to: targetTop,
            durationMs: crossGlide.durationMs,
            onComplete: () => {
              smoothCancelRef.current = null
              smoothActiveRef.current = false
              scheduleAnchorSave()
            },
          })
          wasLoadingRef.current = loading
          return
        }
        if (fromScroll && Math.abs(targetTop - oldTop) > 100) {
          rebaseGuardRef.current = { targetTop, oldTop, until: performance.now() + 180 }
        } else {
          rebaseGuardRef.current = null
        }
        const recentTouch = performance.now() - lastTouchMoveAtRef.current < 3000
        if (fromScroll && recentTouch && !touchingRef.current && !dragActive) {
          if (restoreOverflowRafRef.current) cancelAnimationFrame(restoreOverflowRafRef.current)
          el.style.overflowY = 'hidden'
          el.scrollTop = targetTop
          void el.scrollTop
          restoreOverflowRafRef.current = requestAnimationFrame(() => {
            restoreOverflowRafRef.current = 0
            if (scroller.current) scroller.current.style.overflowY = ''
          })
        } else {
          el.scrollTop = targetTop
        }
        el.dataset.anchorDate = anchor.current.date
        el.dataset.anchorOffset = String(anchor.current.offset)
      }
      wasLoadingRef.current = loading
      return
    }
    if (loading || wasLoadingRef.current) {
      wasLoadingRef.current = loading
      return
    }
    if (el && barDelta !== 0) {
      const adjustedTop = Math.max(0, el.scrollTop + barDelta)
      ignoreBarScrollRef.current = { expectedTop: adjustedTop, until: performance.now() + 80 }
      el.scrollTop = adjustedTop
      const next = locateY(view, el.scrollTop)
      anchor.current = next
      el.dataset.anchorDate = next.date
      el.dataset.anchorOffset = String(next.offset)
      return
    }
  }, [jump, view, zone, loading, result?.ok, shownAllDay.length, shownDayMark?.id ?? '', layoutKey, dragActive])

  function maybeRecenter(date: string) {
    if (recenterPendingRef.current || rebaseGuardRef.current) return
    const el = scroller.current
    if (!el) return
    const index = dates.indexOf(date)
    if (index > 1 && index < 5) return
    const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight)
    if (shouldDeferRecenter({ touching: touchingRef.current, scrollTop: el.scrollTop, maxScrollTop })) return
    recenterPendingRef.current = true
    recenterFromScrollRef.current = true
    setCenter(date)
  }

  function scroll() {
    if (smoothActiveRef.current) return
    const el = scroller.current
    if (!el) return
    const now = performance.now()
    const barIgnore = ignoreBarScrollRef.current
    if (barIgnore) {
      ignoreBarScrollRef.current = null
      if (now <= barIgnore.until && Math.abs(el.scrollTop - barIgnore.expectedTop) <= 1.5) return
    }
    const guard = rebaseGuardRef.current
    if (guard) {
      const verdict = classifyPostRebaseScroll(guard, el.scrollTop, now)
      if (verdict === 'reject-stale') {
        el.scrollTop = guard.targetTop
        return
      }
      if (verdict === 'expired') rebaseGuardRef.current = null
    }
    const next = locateY(view, el.scrollTop)
    const focalDate = resolveActiveDateForScroll(view, el.scrollTop, el.clientHeight)
    anchor.current = next
    el.dataset.anchorDate = next.date
    el.dataset.anchorOffset = String(next.offset)
    publish(focalDate)
    scheduleAnchorSave()
    maybeRecenter(focalDate)
  }

  function open(item: TimelineItem) {
    if (item.taskId && onTask) {
      onTask(item.taskId)
      return
    }
    if (item.kind === 'event' && onEvent) {
      onEvent(item.eventId ?? item.id, localDate(item.startInstant, zone))
      return
    }
    setDetail({
      title: item.title,
      text: formatCompactRange(item.startInstant, item.endInstant, zone, timeFormat),
      context: item.context,
    })
  }

  useLayoutEffect(() => {
    if (!taskDrag || !scroller.current) return
    taskDrag.port.current = {
      element: scroller.current,
      days: view,
      items: foregroundItems,
      zone,
      minWidth,
      previewWidth: width => {
        if (surface.current) {
          if (width === null) surface.current.style.removeProperty('--drag-min-width')
          else surface.current.style.setProperty('--drag-min-width', `${width}px`)
        }
      },
      scroll: delta => {
        scroller.current!.scrollTop += delta
        scroll()
      },
    }
  })

  useLayoutEffect(
    () => () => {
      cancelSmoothScroll()
      if (restoreOverflowRafRef.current) cancelAnimationFrame(restoreOverflowRafRef.current)
      taskDrag?.cancel()
      if (taskDrag) taskDrag.port.current = null
    },
    [],
  )

  const minWidth = Math.max(0, ...view.map(d => lanesMinWidth(d.items.reduce((max, i) => Math.max(max, i.lanes), 0))))
  const listedDay = view.find(d => d.date === agenda)

  function handleCheckTask(taskId: string) {
    if (!onCompleteTask || completingIds[taskId]) return
    if (canCompleteTask && !canCompleteTask(taskId)) {
      onCompleteTask(taskId)
      return
    }
    haptic('success')
    setCompletingIds(prev => ({ ...prev, [taskId]: true }))
    const timer = window.setTimeout(() => {
      onCompleteTask(taskId)
      setCompletingIds(prev => {
        const next = { ...prev }
        delete next[taskId]
        return next
      })
    }, 400)
    completeTimersRef.current.push(timer)
  }

  return (
    <>
      {result && !result.ok && <p className="ds-field-error" role="alert">{result.error.message}</p>}
      {(shownDayMark !== null || shownAllDay.length > 0) && (
        <div className="day-all-day-bar" ref={barRef} role="region" aria-label={t('timeline.dayEventsAria', undefined, locale)}>
          {shownDayMark && (
            <button
              type="button"
              className="day-mark-chip"
              style={{ '--day-mark-color': shownDayMark.color } as CSSProperties}
              onClick={() => setAgenda(activeDate)}
            >
              <span className="month-day-mark-swatch" style={{ background: shownDayMark.color }} aria-hidden="true" />
              <span>{shownDayMark.label}</span>
            </button>
          )}
          {shownAllDay.map(event => (
            <AllDayChip
              key={event.id}
              title={event.title}
              availability={t(event.timing.kind === 'allDay' && event.timing.busy === false ? 'event.reminder' : 'event.busyDay')}
              color={event.color}
              onClick={() =>
                onEvent
                  ? onEvent(event.id, event.date)
                  : setDetail({ title: event.title, text: headerDateLabel(Temporal.PlainDate.from(event.date), locale) })
              }
            />
          ))}
        </div>
      )}
      <div
        className="timeline continuous-timeline"
        ref={scroller}
        role="region"
        aria-label={t('timeline.scaleAria', undefined, locale)}
        tabIndex={0}
        onScroll={scroll}
        onTouchStart={event => {
          touchOriginY.current = event.touches[0]?.clientY ?? 0
          userScrolledRef.current = true
          cancelSmoothScroll()
          touchingRef.current = true
          if (restoreOverflowRafRef.current) {
            cancelAnimationFrame(restoreOverflowRafRef.current)
            restoreOverflowRafRef.current = 0
          }
          if (scroller.current) scroller.current.style.overflowY = ''
        }}
        onTouchMove={event => {
          lastTouchMoveAtRef.current = performance.now()
          const y = event.touches[0]?.clientY
          if (event.touches.length === 1 && y !== undefined && !dragActive && Math.abs(y - touchOriginY.current) > 32) {
            onCompactChange?.(y < touchOriginY.current)
            touchOriginY.current = y
          }
        }}
        onTouchEnd={() => {
          touchingRef.current = false
          if (scroller.current) maybeRecenter(locateY(view, scroller.current.scrollTop).date)
        }}
        onTouchCancel={() => {
          touchingRef.current = false
          if (scroller.current) maybeRecenter(locateY(view, scroller.current.scrollTop).date)
        }}
        onWheel={event => {
          if (!event.ctrlKey && !dragActive && Math.abs(event.deltaY) > 4) onCompactChange?.(event.deltaY > 0)
          userScrolledRef.current = true
          cancelSmoothScroll()
          lastTouchMoveAtRef.current = -Infinity
        }}
        aria-busy={loading}
      >
        <div className="timeline-window" ref={surface} style={{ minWidth: minWidth > 0 ? `var(--drag-min-width, ${minWidth}px)` : undefined }}>
          {view.map(day => (
            <TimelineDaySection
              key={day.date}
              day={day}
              focusTaskId={jump.focusTaskId}
              zone={zone}
              nowMarker={nowMarker}
              timedItems={data?.timed ?? []}
              completingIds={completingIds}
              tapRef={tap}
              taskHoldRef={taskHoldRef}
              suppressTaskClickRef={suppressTaskClickRef}
              clearTaskHold={clearTaskHold}
              taskDrag={taskDrag}
              hasCompleteTask={Boolean(onCompleteTask)}
              onEmpty={onEmpty}
              onAgenda={setAgenda}
              onCheckTask={handleCheckTask}
              onOpenItem={open}
            />
          ))}
        </div>
      </div>

      <TimelineSheets
        agenda={agenda}
        onCloseAgenda={() => setAgenda(null)}
        listedDay={listedDay}
        zone={zone}
        timedItems={data?.timed ?? []}
        detail={detail}
        onCloseDetail={() => setDetail(null)}
        onSetDetail={setDetail}
        onOpenItem={open}
        onEvent={onEvent}
        onCompleteTask={onCompleteTask}
      />
    </>
  )
}

export const midnight = (date: string, zone: string) => dayBounds(date, zone).startInstant
