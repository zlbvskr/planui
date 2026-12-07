import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { formatGoalValueLabel } from './GoalCard'
import type { CSSProperties, ReactNode } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import type { GoalView } from '../data/goals'
import { InlineContentsButton } from '../ds/InlineContentsButton'
import {
  clampGoalDayPx,
  GOAL_DAY_PX,
  goalBarGeometry,
  goalTimelineWindow,
  isTodayMarkerInView,
  todayMarkerX,
} from '../time/goals'
import { classifyPostRebaseScroll, shouldDeferRecenter } from '../timeline/scrollGuard'
import type { RebaseGuard } from '../timeline/scrollGuard'
import { t, useLocale } from '../i18n'

const DEFAULT_SPHERE_COLOR = '#A8A8AE'

function clampScrollLeft(scrollLeft: number, maxScrollLeft: number): number {
  return Math.max(0, Math.min(maxScrollLeft, scrollLeft))
}

function daysBetween(startIso: string, endIso: string): number {
  return Temporal.PlainDate.from(startIso).until(Temporal.PlainDate.from(endIso)).days
}

export function GoalsTimeline({
  views,
  today,
  scrollToTodayRequest,
  onTodayInViewChange,
  onSelect,
  renderContents,
}: {
  views: readonly GoalView[]
  today: string
  scrollToTodayRequest: number
  onTodayInViewChange?: (inView: boolean) => void
  onSelect: (goalId: string) => void
  renderContents: (view: GoalView) => ReactNode
}) {
  const locale = useLocale()
  const contentsPrefix = useId()
  const [expandedGoalId, setExpandedGoalId] = useState<string | null>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const [centerDate, setCenterDate] = useState<string>(today)
  const [dayPx, setDayPx] = useState<number>(GOAL_DAY_PX)
  const initializedRef = useRef(false)
  const anchorDaysRef = useRef<number>(0)
  const pendingFocusDateRef = useRef<string | null>(today)
  const pendingZoomRef = useRef<{ anchorDays: number; viewportRatio: number } | null>(null)
  const recenterPendingRef = useRef(false)
  const recenterFromScrollRef = useRef(false)
  const rebaseGuardRef = useRef<RebaseGuard | null>(null)
  const touchingRef = useRef(false)
  const lastTouchMoveAtRef = useRef(-Infinity)
  const restoreOverflowRafRef = useRef(0)
  const lastTodayInViewRef = useRef<boolean | null>(null)
  const prevTodayRequestRef = useRef(scrollToTodayRequest)
  const [viewportBounds, setViewportBounds] = useState<{ left: number; right: number }>({ left: 0, right: 0 })
  const boundsRafRef = useRef(0)

  const syncViewportBounds = (el: HTMLDivElement | null) => {
    if (!el) return
    const left = el.scrollLeft
    const right = el.scrollLeft + el.clientWidth
    setViewportBounds(prev => (prev.left === left && prev.right === right ? prev : { left, right }))
  }

  const scheduleViewportBounds = (el: HTMLDivElement | null) => {
    if (!el || boundsRafRef.current) return
    boundsRafRef.current = requestAnimationFrame(() => {
      boundsRafRef.current = 0
      syncViewportBounds(viewportRef.current)
    })
  }

  const pinchRef = useRef<{
    startDist: number
    startDayPx: number
    anchorDays: number
    viewportRatio: number
  } | null>(null)
  const touchPanRef = useRef<{
    startX: number
    startY: number
    lastX: number
    lastY: number
    lastTime: number
    velocityX: number
    locked: 'none' | 'x' | 'y'
    parentScrollEl: HTMLElement | null
  } | null>(null)
  const momentumRafRef = useRef(0)

  const timeline = useMemo(
    () => goalTimelineWindow(Temporal.PlainDate.from(centerDate), dayPx, locale),
    [centerDate, dayPx, locale],
  )
  const todayMarker = useMemo(
    () => todayMarkerX(today, timeline.windowStart, timeline.windowEndExclusive, dayPx),
    [today, timeline.windowStart, timeline.windowEndExclusive, dayPx],
  )

  const layoutKey = `${timeline.windowStart}|${timeline.windowEndExclusive}|${dayPx}`
  const prevLayoutKeyRef = useRef('')

  const publishTodayInView = (el: HTMLDivElement | null) => {
    if (!onTodayInViewChange || !el) return
    const next = isTodayMarkerInView(todayMarker, el.scrollLeft, el.clientWidth)
    if (lastTodayInViewRef.current !== next) {
      lastTodayInViewRef.current = next
      onTodayInViewChange(next)
    }
  }

  const latestRef = useRef({
    windowStart: timeline.windowStart,
    windowEndExclusive: timeline.windowEndExclusive,
    dayPx,
    today,
    todayMarker,
    publishTodayInView,
  })
  latestRef.current = {
    windowStart: timeline.windowStart,
    windowEndExclusive: timeline.windowEndExclusive,
    dayPx,
    today,
    todayMarker,
    publishTodayInView,
  }

  function scrollLeftForAnchorDays(anchorDays: number, viewportWidth: number, viewportRatio = 0.5): number {
    const startDays = daysBetween(timeline.windowStart, today)
    const offsetDays = anchorDays + startDays
    return offsetDays * dayPx - viewportWidth * viewportRatio
  }

  function anchorDaysForScrollLeft(scrollLeft: number, viewportWidth: number, viewportRatio = 0.5): number {
    const centerX = scrollLeft + viewportWidth * viewportRatio
    const offsetDays = centerX / dayPx
    const startDays = daysBetween(today, timeline.windowStart)
    return startDays + offsetDays
  }

  function applyZoom(nextRawDayPx: number, viewportRatio = 0.5, explicitAnchorDays?: number) {
    const el = viewportRef.current
    const current = latestRef.current
    const nextDayPx = clampGoalDayPx(nextRawDayPx)
    if (Math.abs(nextDayPx - current.dayPx) < 0.01) return
    const anchorDays =
      explicitAnchorDays !== undefined
        ? explicitAnchorDays
        : el
          ? daysBetween(current.today, current.windowStart) + (el.scrollLeft + el.clientWidth * viewportRatio) / current.dayPx
          : anchorDaysRef.current
    anchorDaysRef.current = anchorDays
    pendingZoomRef.current = { anchorDays, viewportRatio }
    rebaseGuardRef.current = null
    setDayPx(nextDayPx)
  }

  function maybeRecenter(el: HTMLDivElement) {
    if (recenterPendingRef.current || rebaseGuardRef.current || pinchRef.current) return
    const maxScrollLeft = Math.max(0, el.scrollWidth - el.clientWidth)
    if (maxScrollLeft <= 0) return
    const threshold = Math.max(180, el.clientWidth * 0.6)
    const nearStart = el.scrollLeft < threshold
    const nearEnd = maxScrollLeft - el.scrollLeft < threshold
    if (!nearStart && !nearEnd) return
    if (
      shouldDeferRecenter({
        touching: touchingRef.current,
        scrollTop: el.scrollLeft,
        maxScrollTop: maxScrollLeft,
      })
    ) {
      return
    }
    const currentAnchorDays = anchorDaysForScrollLeft(el.scrollLeft, el.clientWidth, 0.5)
    anchorDaysRef.current = currentAnchorDays
    const nextCenter = Temporal.PlainDate.from(today).add({ days: Math.round(currentAnchorDays) }).toString()
    if (nextCenter === centerDate) return
    recenterPendingRef.current = true
    recenterFromScrollRef.current = true
    setCenterDate(nextCenter)
  }

  function focusDate(dateIso: string) {
    const el = viewportRef.current
    const offsetDays = daysBetween(today, dateIso)
    anchorDaysRef.current = offsetDays
    recenterPendingRef.current = false
    recenterFromScrollRef.current = false
    rebaseGuardRef.current = null
    pendingZoomRef.current = null

    if (
      el &&
      centerDate === dateIso &&
      dateIso >= timeline.windowStart &&
      dateIso < timeline.windowEndExclusive
    ) {
      const targetX = daysBetween(timeline.windowStart, dateIso) * dayPx
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth)
      const targetLeft = clampScrollLeft(targetX - el.clientWidth * 0.35, maxScroll)
      el.scrollTo({ left: targetLeft, behavior: 'smooth' })
      if (onTodayInViewChange) {
        const next = isTodayMarkerInView(todayMarker, targetLeft, el.clientWidth)
        if (lastTodayInViewRef.current !== next) {
          lastTodayInViewRef.current = next
          onTodayInViewChange(next)
        }
      }
      return
    }
    pendingFocusDateRef.current = dateIso
    setCenterDate(dateIso)
  }

  useEffect(() => {
    if (scrollToTodayRequest !== prevTodayRequestRef.current) {
      prevTodayRequestRef.current = scrollToTodayRequest
      focusDate(today)
    }
  }, [scrollToTodayRequest, today])

  useLayoutEffect(() => {
    const el = viewportRef.current
    if (!el) return

    if (!initializedRef.current || pendingFocusDateRef.current !== null) {
      const focusIso = pendingFocusDateRef.current ?? today
      const targetX = daysBetween(timeline.windowStart, focusIso) * dayPx
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth)
      const targetLeft = clampScrollLeft(targetX - el.clientWidth * 0.35, maxScroll)
      el.scrollLeft = targetLeft
      anchorDaysRef.current = anchorDaysForScrollLeft(targetLeft, el.clientWidth, 0.5)
      initializedRef.current = true
      pendingFocusDateRef.current = null
      pendingZoomRef.current = null
      prevLayoutKeyRef.current = layoutKey
      publishTodayInView(el)
      syncViewportBounds(el)
      return
    }

    if (pendingZoomRef.current !== null) {
      const { anchorDays, viewportRatio } = pendingZoomRef.current
      pendingZoomRef.current = null
      prevLayoutKeyRef.current = layoutKey
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth)
      const targetLeft = clampScrollLeft(
        scrollLeftForAnchorDays(anchorDays, el.clientWidth, viewportRatio),
        maxScroll,
      )
      el.scrollLeft = targetLeft
      anchorDaysRef.current = anchorDaysForScrollLeft(el.scrollLeft, el.clientWidth, 0.5)
      publishTodayInView(el)
      syncViewportBounds(el)
      return
    }

    if (prevLayoutKeyRef.current !== layoutKey) {
      prevLayoutKeyRef.current = layoutKey
      recenterPendingRef.current = false
      const fromScroll = recenterFromScrollRef.current
      recenterFromScrollRef.current = false
      const oldLeft = el.scrollLeft
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth)
      const targetLeft = clampScrollLeft(
        scrollLeftForAnchorDays(anchorDaysRef.current, el.clientWidth, 0.5),
        maxScroll,
      )
      if (fromScroll && Math.abs(targetLeft - oldLeft) > 80) {
        rebaseGuardRef.current = { targetTop: targetLeft, oldTop: oldLeft, until: performance.now() + 180 }
      } else {
        rebaseGuardRef.current = null
      }
      const recentTouch = performance.now() - lastTouchMoveAtRef.current < 3000
      if (fromScroll && recentTouch && !touchingRef.current) {
        if (restoreOverflowRafRef.current) cancelAnimationFrame(restoreOverflowRafRef.current)
        el.style.overflowX = 'hidden'
        el.scrollLeft = targetLeft
        void el.scrollLeft
        restoreOverflowRafRef.current = requestAnimationFrame(() => {
          restoreOverflowRafRef.current = 0
          if (viewportRef.current) viewportRef.current.style.overflowX = ''
        })
      } else {
        el.scrollLeft = targetLeft
      }
      publishTodayInView(el)
      syncViewportBounds(el)
    }
  }, [layoutKey, timeline.windowStart, timeline.totalWidth, dayPx, today])

  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const onResize = () => {
      latestRef.current.publishTodayInView(el)
      syncViewportBounds(el)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    const el = viewportRef.current
    if (!el) return

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) {
        lastTouchMoveAtRef.current = -Infinity
        return
      }
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0.5
      const factor = Math.exp(-e.deltaY * 0.004)
      applyZoom(latestRef.current.dayPx * factor, ratio)
    }

    const stopMomentum = () => {
      if (momentumRafRef.current) {
        cancelAnimationFrame(momentumRafRef.current)
        momentumRafRef.current = 0
      }
    }

    const onTouchStart = (e: TouchEvent) => {
      touchingRef.current = true
      stopMomentum()
      if (restoreOverflowRafRef.current) {
        cancelAnimationFrame(restoreOverflowRafRef.current)
        restoreOverflowRafRef.current = 0
      }
      el.style.overflowX = ''

      if (e.touches.length === 2) {
        touchPanRef.current = null
        const a = e.touches[0]!
        const b = e.touches[1]!
        const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
        if (dist > 10) {
          const rect = el.getBoundingClientRect()
          const midX = (a.clientX + b.clientX) / 2
          const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (midX - rect.left) / rect.width)) : 0.5
          const current = latestRef.current
          const anchorDays =
            daysBetween(current.today, current.windowStart) + (el.scrollLeft + el.clientWidth * ratio) / current.dayPx
          pinchRef.current = {
            startDist: dist,
            startDayPx: current.dayPx,
            anchorDays,
            viewportRatio: ratio,
          }
        }
      } else if (e.touches.length === 1) {
        const touch = e.touches[0]!
        touchPanRef.current = {
          startX: touch.clientX,
          startY: touch.clientY,
          lastX: touch.clientX,
          lastY: touch.clientY,
          lastTime: performance.now(),
          velocityX: 0,
          locked: 'none',
          parentScrollEl: el.closest<HTMLElement>('.section-scroll'),
        }
      }
    }

    const onTouchMove = (e: TouchEvent) => {
      const now = performance.now()
      lastTouchMoveAtRef.current = now
      const pinch = pinchRef.current
      if (pinch && e.touches.length === 2) {
        const a = e.touches[0]!
        const b = e.touches[1]!
        const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
        if (dist <= 10) return
        e.preventDefault()
        const nextDayPx = pinch.startDayPx * (dist / pinch.startDist)
        applyZoom(nextDayPx, pinch.viewportRatio, pinch.anchorDays)
        return
      }
      const pan = touchPanRef.current
      if (!pan || e.touches.length !== 1) return
      const touch = e.touches[0]!
      const totalDx = touch.clientX - pan.startX
      const totalDy = touch.clientY - pan.startY
      if (pan.locked === 'none') {
        if (Math.hypot(totalDx, totalDy) < 5) return
        pan.locked = Math.abs(totalDx) >= Math.abs(totalDy) ? 'x' : 'y'
      }
      const stepDx = touch.clientX - pan.lastX
      const stepDy = touch.clientY - pan.lastY
      const dt = Math.max(1, now - pan.lastTime)
      pan.lastX = touch.clientX
      pan.lastY = touch.clientY
      pan.lastTime = now
      if (pan.locked === 'x') {
        e.preventDefault()
        el.scrollLeft -= stepDx
        pan.velocityX = pan.velocityX * 0.4 + (-stepDx / dt) * 0.6
      } else if (pan.locked === 'y' && pan.parentScrollEl) {
        e.preventDefault()
        pan.parentScrollEl.scrollTop -= stepDy
      }
    }

    const endTouch = (e: TouchEvent) => {
      if (e.touches.length < 2) pinchRef.current = null
      if (e.touches.length === 0) {
        const pan = touchPanRef.current
        touchPanRef.current = null
        touchingRef.current = false
        if (pan && pan.locked === 'x' && Math.abs(pan.velocityX) > 0.12) {
          let vx = pan.velocityX
          let prevTime = performance.now()
          const step = (ts: number) => {
            const dt = Math.min(32, Math.max(1, ts - prevTime))
            prevTime = ts
            el.scrollLeft += vx * dt
            vx *= Math.pow(0.94, dt / 16)
            if (Math.abs(vx) > 0.03 && !touchingRef.current) {
              momentumRafRef.current = requestAnimationFrame(step)
            } else {
              momentumRafRef.current = 0
              maybeRecenter(el)
            }
          }
          momentumRafRef.current = requestAnimationFrame(step)
        } else {
          maybeRecenter(el)
        }
      }
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', endTouch, { passive: true })
    el.addEventListener('touchcancel', endTouch, { passive: true })

    return () => {
      stopMomentum()
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', endTouch)
      el.removeEventListener('touchcancel', endTouch)
    }
  }, [centerDate, today])

  useEffect(
    () => () => {
      if (restoreOverflowRafRef.current) cancelAnimationFrame(restoreOverflowRafRef.current)
      if (momentumRafRef.current) cancelAnimationFrame(momentumRafRef.current)
      if (boundsRafRef.current) cancelAnimationFrame(boundsRafRef.current)
    },
    [],
  )

  function handleScroll() {
    const el = viewportRef.current
    if (!el || pinchRef.current) return
    const now = performance.now()
    const guard = rebaseGuardRef.current
    if (guard) {
      const verdict = classifyPostRebaseScroll(guard, el.scrollLeft, now)
      if (verdict === 'reject-stale') {
        el.scrollLeft = guard.targetTop
        return
      }
      if (verdict === 'expired') rebaseGuardRef.current = null
    }
    anchorDaysRef.current = anchorDaysForScrollLeft(el.scrollLeft, el.clientWidth, 0.5)
    publishTodayInView(el)
    scheduleViewportBounds(el)
    maybeRecenter(el)
  }

  return (
    <section className="goals-timeline" aria-label={t('goals.timelineAria')}>
      <div
        ref={viewportRef}
        className="goals-timeline-viewport"
        tabIndex={0}
        onScroll={handleScroll}
        data-window-start={timeline.windowStart}
        data-window-end={timeline.windowEndExclusive}
        data-day-px={dayPx}
      >
        <div className="goals-timeline-canvas" style={{ width: `${timeline.totalWidth}px` }}>
          <div className="goals-axis" aria-hidden="true">
            {timeline.ticks.map(tick => (
              <div
                key={tick.monthKey}
                className="goals-tick"
                style={{ left: `${tick.left}px`, width: `${Math.max(1, tick.width)}px` }}
              >
                <span className="goals-tick-label">{tick.label}</span>
              </div>
            ))}
            {todayMarker.visible && (
              <span className="goals-today-label" style={{ left: `${todayMarker.x}px` }}>
                {t('common.today')}
              </span>
            )}
          </div>

          {todayMarker.visible && (
            <div className="goals-today-line" style={{ left: `${todayMarker.x}px` }} aria-hidden="true" />
          )}

          <div className="goals-lanes">
            {views.map(view => {
              const goal = view.goal
              if (!goal.deadline) return null
              const expanded = expandedGoalId === goal.id
              const contentsId = `${contentsPrefix}-${goal.id}`
              const label = [goal.title, formatGoalValueLabel(view, today)].filter(Boolean).join(' · ')
              const sphereColor = view.sphere?.color ?? DEFAULT_SPHERE_COLOR
              const geom = goalBarGeometry(
                { startDate: goal.startDate, deadline: goal.deadline },
                view.effectiveProgress,
                timeline.windowStart,
                timeline.windowEndExclusive,
                dayPx,
              )
              const barLeft = geom.left
              const barWidth = Math.max(1, geom.width)
              const barRight = barLeft + barWidth
              const fillPercent = Math.max(0, Math.min(100, (geom.fillWidth / barWidth) * 100))
              const showInside = barWidth >= 72
              const hasViewport = viewportBounds.right > viewportBounds.left
              const clippedLeft = geom.clippedStart || (hasViewport && barLeft < viewportBounds.left && barRight > viewportBounds.left)
              const clippedRight = geom.clippedEnd || (hasViewport && barRight > viewportBounds.right && barLeft < viewportBounds.right)
              const fadeLeftPx = hasViewport ? Math.max(0, viewportBounds.left - barLeft) : 0
              const fadeRightPx = hasViewport ? Math.max(0, barRight - viewportBounds.right) : 0
              const labelPadLeft = clippedLeft ? Math.min(Math.max(12, barWidth - 48), fadeLeftPx + 16) : 12
              const rightControlInset = Math.max(0, Math.min(44, barRight - viewportBounds.right + 44))
              const labelPadRight = Math.min(Math.max(12, barWidth - 48), fadeRightPx + rightControlInset + 12)
              const stickyLabelStyle: CSSProperties = {
                paddingLeft: `${labelPadLeft}px`,
                paddingRight: `${labelPadRight}px`,
              }

              return (
                <div key={goal.id} className="goal-lane" data-goal-id={goal.id}>
                  <div className="goal-lane-track">
                    {geom.side === 'visible' ? (
                      <>
                        <button
                          type="button"
                          className="goal-bar-hit"
                          style={{
                            left: `${barLeft}px`,
                            width: `${Math.max(44, barWidth)}px`,
                          }}
                          aria-label={label}
                          title={label}
                          onClick={() => onSelect(goal.id)}
                        >
                          <span
                            className={`goal-bar ${goal.completedAt ? 'goal-bar-completed' : ''}`}
                            data-clip-left={clippedLeft ? 'true' : undefined}
                            data-clip-right={clippedRight ? 'true' : undefined}
                            style={{
                              width: `${barWidth}px`,
                              '--sphere-color': sphereColor,
                            } as CSSProperties}
                          >
                            {fillPercent > 0 && (
                              <span
                                className="goal-bar-fill"
                                style={{ width: `${fillPercent}%` }}
                                aria-hidden="true"
                              />
                            )}
                            {showInside && (
                              <span className="goal-bar-layer">
                                <span className="goal-bar-sticky" style={stickyLabelStyle}>
                                  <span className="goal-bar-title">{label}</span>
                                </span>
                              </span>
                            )}
                            {clippedLeft && (
                              <span
                                className="goal-bar-fade goal-bar-fade-left"
                                style={{ left: `${fadeLeftPx}px` }}
                                aria-hidden="true"
                              />
                            )}
                            {clippedRight && (
                              <span
                                className="goal-bar-fade goal-bar-fade-right"
                                style={{ right: `${fadeRightPx}px` }}
                                aria-hidden="true"
                              />
                            )}
                          </span>
                          {!showInside && (
                            <span className="goal-bar-overflow-label" style={{ left: `${barWidth + 8}px` }}>
                              <span className="goal-bar-overflow-title">{label}</span>
                            </span>
                          )}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="goal-jump-chip"
                        onClick={() => focusDate(goal.deadline!)}
                      >
                        <span className="data-dot" style={{ background: sphereColor }} />
                        <span>{label}</span>
                      </button>
                    )}
                    <InlineContentsButton
                      title={goal.title}
                      expanded={expanded}
                      controls={contentsId}
                      onToggle={() => setExpandedGoalId(expanded ? null : goal.id)}
                      className="goal-lane-toggle"
                      style={{ left: Math.max(0, viewportBounds.right - 44) }}
                    />
                  </div>
                  <div
                    id={contentsId}
                    className="inline-contents goal-lane-contents"
                    hidden={!expanded}
                    style={{ width: viewportBounds.right - viewportBounds.left || undefined }}
                  >
                    {expanded && renderContents(view)}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </section>
  )
}
