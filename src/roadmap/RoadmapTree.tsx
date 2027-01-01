import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import { scoreColor, scoreInkColor } from '../domain/balance'
import { DsButton, DsIcon, DsIconButton, DsPrimaryButton } from '../ds/components'
import { formatDateIntl, formatPlural, t, useLocale } from '../i18n'
import { formatLevelHeading } from '../learning/model'
import {
  clampTimelineSpan, computeTimelineScrollBounds, computeTimelineTicks, deadlineGap,
  resolveRoadmapStatus, roadmapDate, TIMELINE_DEFAULT_SPAN_DAYS, zoomTimelineOffset,
  type RoadmapFolderGroup, type RoadmapGraph, type RoadmapModel, type RoadmapNode,
} from './model'
import type { RoadmapTarget } from './RoadmapMap'

export type TreeProps = {
  model: RoadmapModel
  today: string
  selectedKey?: string
  folderFilter: string
  expand: (id: string) => void
  expanded: ReadonlySet<string>
  select: (target: RoadmapTarget) => void
  showDetails: (target: RoadmapTarget) => void
  schedule: (taskId: string) => void
  onAddProject: (group: RoadmapFolderGroup) => void
  openLearningLevel?: (trackId: string, levelId?: string) => void
}

export function NextTask({ node, schedule, open }: {
  node: RoadmapNode
  schedule: (taskId: string) => void
  open: (taskId: string) => void
}) {
  const task = node.nextTask
  if (!task) return null
  return (
    <div className="road-next-task">
      <button type="button" className="road-next-title" onClick={() => open(task.id)}>{task.title}</button>
      <div className="road-next-actions">
        <span className="ds-t-meta ds-num"><DsIcon name="clock" size={16} />{t('roadmap.minutes', { minutes: task.defaultDurationMinutes })}</span>
        <DsPrimaryButton onClick={() => schedule(task.id)}>{t('schedule.plan')}</DsPrimaryButton>
      </div>
    </div>
  )
}

export function RoadmapTimeline(props: TreeProps & { graph: RoadmapGraph }) {
  const locale = useLocale()
  const grid = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const labelsRef = useRef<HTMLDivElement>(null)
  const marker = useId().replaceAll(':', '')
  const [paths, setPaths] = useState<string[]>([])
  const [view, setView] = useState({ offset: 0, spanDays: TIMELINE_DEFAULT_SPAN_DAYS })
  const viewRef = useRef(view)
  viewRef.current = view
  const pinchRef = useRef<{
    startDist: number
    startSpan: number
    startOffset: number
    anchorRatio: number
  } | null>(null)
  const touchPanRef = useRef<{
    startX: number
    startY: number
    lastX: number
    locked: 'none' | 'x' | 'y'
  } | null>(null)

  const origin = Temporal.PlainDate.from(props.today)
  const windowStart = view.offset - view.spanDays * 0.25
  const startDate = origin.add({ days: Math.floor(windowStart) })
  const endDate = origin.add({ days: Math.ceil(windowStart + view.spanDays) })
  const todayYear = origin.year
  const showYear = startDate.year !== todayYear || endDate.year !== todayYear
  const windowRangeLabel = showYear
    ? `${formatDateIntl(startDate, { day: 'numeric', month: 'short', year: 'numeric' }, locale)} – ${formatDateIntl(endDate, { day: 'numeric', month: 'short', year: 'numeric' }, locale)}`
    : `${roadmapDate(startDate.toString(), locale, true)} – ${roadmapDate(endDate.toString(), locale, true)}`
  const dayPos = (date: string) => origin.until(date).days - windowStart
  const at = (posDays: number) => `${(posDays * 100) / view.spanDays}%`
  const todayPos = -windowStart
  const visibleFolders = props.folderFilter ? props.model.folders : props.model.folders.filter(group => group.hasContent)
  const ticks = useMemo(
    () => computeTimelineTicks(props.today, windowStart, view.spanDays, locale),
    [props.today, windowStart, view.spanDays, locale],
  )
  const bounds = useMemo(
    () => computeTimelineScrollBounds(visibleFolders, props.today, view.spanDays, view.offset),
    [visibleFolders, props.today, view.spanDays, view.offset],
  )
  const totalSpan = Math.max(view.spanDays, bounds.maxOffset - bounds.minOffset + view.spanDays)
  const thumbPx = Math.round(Math.max(40, Math.min(120, (view.spanDays / totalSpan) * 260)))
  const stepDays = Math.max(7, Math.round(view.spanDays * 0.5))

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return

    const anchorRatioForClientX = (clientX: number) => {
      const rect = labelsRef.current?.getBoundingClientRect()
      if (!rect || rect.width <= 0) return 0.5
      if (clientX < rect.left) return 0.25
      return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    }

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        const factor = Math.exp(event.deltaY * 0.0028)
        const anchorRatio = anchorRatioForClientX(event.clientX)
        setView(prev => {
          const nextSpan = clampTimelineSpan(prev.spanDays * factor)
          return {
            spanDays: nextSpan,
            offset: zoomTimelineOffset(prev.offset, prev.spanDays, nextSpan, anchorRatio),
          }
        })
        return
      }
      if (el.scrollWidth > el.clientWidth + 1) return
      const isShiftWheel = event.shiftKey && event.deltaY !== 0
      const isHorizontalWheel = Math.abs(event.deltaX) > Math.abs(event.deltaY) * 1.2
      if (!isShiftWheel && !isHorizontalWheel) return
      event.preventDefault()
      const deltaPx = isHorizontalWheel ? event.deltaX : event.deltaY
      const trackWidth = labelsRef.current?.clientWidth || Math.max(320, el.clientWidth)
      setView(prev => ({ ...prev, offset: prev.offset + deltaPx * (prev.spanDays / trackWidth) }))
    }

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length === 2) {
        touchPanRef.current = null
        const a = event.touches[0]!
        const b = event.touches[1]!
        const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
        if (dist > 10) {
          pinchRef.current = {
            startDist: dist,
            startSpan: viewRef.current.spanDays,
            startOffset: viewRef.current.offset,
            anchorRatio: anchorRatioForClientX((a.clientX + b.clientX) / 2),
          }
        }
      } else if (event.touches.length === 1 && el.scrollWidth <= el.clientWidth + 1) {
        const touch = event.touches[0]!
        touchPanRef.current = {
          startX: touch.clientX,
          startY: touch.clientY,
          lastX: touch.clientX,
          locked: 'none',
        }
      }
    }

    const onTouchMove = (event: TouchEvent) => {
      const pinch = pinchRef.current
      if (pinch && event.touches.length === 2) {
        const a = event.touches[0]!
        const b = event.touches[1]!
        const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
        if (dist <= 10) return
        event.preventDefault()
        const nextSpan = clampTimelineSpan(pinch.startSpan * (pinch.startDist / dist))
        const nextOffset = zoomTimelineOffset(pinch.startOffset, pinch.startSpan, nextSpan, pinch.anchorRatio)
        setView({ offset: nextOffset, spanDays: nextSpan })
        return
      }
      const pan = touchPanRef.current
      if (!pan || event.touches.length !== 1) return
      const touch = event.touches[0]!
      const totalDx = touch.clientX - pan.startX
      const totalDy = touch.clientY - pan.startY
      if (pan.locked === 'none') {
        if (Math.hypot(totalDx, totalDy) < 6) return
        pan.locked = Math.abs(totalDx) >= Math.abs(totalDy) ? 'x' : 'y'
      }
      if (pan.locked === 'x') {
        event.preventDefault()
        const stepDx = touch.clientX - pan.lastX
        pan.lastX = touch.clientX
        const trackWidth = labelsRef.current?.clientWidth || Math.max(320, el.clientWidth)
        setView(prev => ({ ...prev, offset: prev.offset - stepDx * (prev.spanDays / trackWidth) }))
      }
    }

    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) pinchRef.current = null
      if (event.touches.length === 0) touchPanRef.current = null
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    el.addEventListener('touchcancel', onTouchEnd, { passive: true })
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [])

  const jumpToDate = (iso: string) => {
    setView(prev => ({ ...prev, offset: origin.until(iso).days - prev.spanDays * 0.25 }))
  }

  // Projects are unique on the timeline, so draw global cross-folder and intra-folder dependency arrows directly.
  useLayoutEffect(() => {
    const element = grid.current
    if (!element) return
    function draw() {
      if (!element) return
      const bounds = element.getBoundingClientRect()
      const bars = new Map<string, DOMRect>()
      for (const bar of element.querySelectorAll<HTMLElement>('[data-time-id]')) {
        bars.set(bar.dataset.timeId!, bar.getBoundingClientRect())
      }
      const next: string[] = []
      for (const edge of props.graph.edges) {
        if (edge.kind === 'parent') continue
        const source = bars.get(edge.from.id)
        const target = bars.get(edge.to.id)
        if (!source || !target) continue
        const x = source.right - bounds.left
        const y = source.top + source.height / 2 - bounds.top
        const endX = target.left - bounds.left
        const endY = target.top + target.height / 2 - bounds.top
        if (endX >= x + 12) {
          const mid = (x + endX) / 2
          next.push(`M${x} ${y} H${mid} V${endY} H${endX}`)
        } else {
          const lane = Math.min(x + 12, bounds.width - 6)
          const returnLane = Math.max(endX - 12, 8)
          const midY = (y + endY) / 2
          next.push(`M${x} ${y} H${lane} V${midY} H${returnLane} V${endY} H${endX}`)
        }
      }
      setPaths(next)
    }
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(element)
    return () => observer.disconnect()
  }, [props.graph, props.model, props.expanded, view.offset, view.spanDays])

  function renderNodeRow(node: RoadmapNode, depth: number, color: string): React.ReactNode {
    const open = props.expanded.has(node.id)
    const status = resolveRoadmapStatus(node)
    const linkedGoals = node.project ? props.model.goalsByProject.get(node.id) ?? [] : []
    const conflictGoal = node.project
      ? linkedGoals.find(goal => deadlineGap(goal, node) > 0)
      : undefined
    const rawStart = node.start ? dayPos(node.start) : null
    const rawEnd = node.deadline ? dayPos(node.deadline) : null
    const hasDates = rawStart !== null || rawEnd !== null
    const low = rawStart !== null && rawEnd !== null ? Math.min(rawStart, rawEnd) : rawEnd ?? rawStart ?? 0
    const high = rawStart !== null && rawEnd !== null ? Math.max(rawStart, rawEnd) : rawEnd ?? rawStart ?? 0
    const isRange = rawStart !== null && rawEnd !== null && low < high
    const visible = hasDates && high >= 0 && low <= view.spanDays
    const warningStart = conflictGoal?.deadline ? dayPos(conflictGoal.deadline) : null
    const hasChildren = !node.goal && node.children.length > 0
    const displayTitle = node.learningLevel ? formatLevelHeading(node.learningLevel.level) : node.title
    const target: RoadmapTarget = { kind: 'node', id: node.id }
    const label = [
      displayTitle,
      node.summary,
      node.deadline ? t('roadmap.due', { date: roadmapDate(node.deadline, locale) }) : t('goals.noDate'),
    ].filter(Boolean).join(' · ')
    const trackColor = node.goal ? 'var(--road-goal)' : color
    const openRow = () => {
      if (node.learningLevel && props.openLearningLevel) {
        props.openLearningLevel(node.learningLevel.level.trackId, node.learningLevel.level.id)
      } else {
        props.showDetails(target)
      }
    }

    return (
      <div key={node.id}>
        <div
          className="road-time-row"
          data-selected={props.selectedKey === node.id}
          data-kind={node.kind}
          data-tone={status.tone}
        >
          <button
            className="road-time-name"
            type="button"
            style={{ paddingLeft: 8 + depth * 14 }}
            title={label}
            aria-expanded={hasChildren ? open : undefined}
            onClick={() => {
              props.select(target)
              if (hasChildren) props.expand(node.id)
              else openRow()
            }}
          >
            <DsIcon
              name={hasChildren ? (open ? 'chevronDown' : 'chevronRight') : node.goal ? 'goals' : node.project ? 'projects' : (node.learningTrack || node.learningLevel) ? 'learning' : 'clock'}
              size={15}
            />
            <span>
              <strong>{displayTitle}</strong>
              <small>
                {status.tone === 'frozen' && <DsIcon name="snowflake" size={13} />}
                {status.tone === 'blocked' && <DsIcon name="lock" size={13} />}
                {node.deadline ? t('roadmap.due', { date: roadmapDate(node.deadline, locale, true) }) : status.label}
              </small>
            </span>
          </button>

          <div className="road-time-track" data-tone={status.tone} style={{ '--bar': trackColor } as React.CSSProperties}>
            {visible && warningStart !== null && warningStart < high && (
              <span className="road-time-late" style={{ left: at(warningStart), width: at(high - warningStart) }} />
            )}
            {visible && (
              <button
                type="button"
                className="road-time-bar"
                data-point={!isRange}
                data-time-id={node.id}
                aria-label={label}
                style={{ left: at(low), width: isRange ? at(high - low) : undefined }}
                onClick={() => props.showDetails(target)}
              >
                {isRange && node.progress !== null && node.progress > 0 && (
                  <span
                    className="road-time-progress"
                    style={{ width: `${Math.round(Math.min(1, Math.max(0, node.progress)) * 100)}%` }}
                    aria-hidden="true"
                  />
                )}
              </button>
            )}
            {!visible && hasDates && (
              <button
                type="button"
                className="road-time-outside"
                data-left={high < 0}
                onClick={() => jumpToDate(node.deadline ?? node.start!)}
              >
                {high < 0 ? '← ' : ''}
                {roadmapDate(node.deadline ?? node.start!, locale, true)}
                {high >= 0 ? ' →' : ''}
              </button>
            )}
            {!hasDates && (
              <button
                type="button"
                className="road-time-empty-hit"
                aria-label={label}
                onClick={openRow}
              />
            )}
          </div>
        </div>
        {hasChildren && open && node.children.map(child => renderNodeRow(child, depth + 1, color))}
      </div>
    )
  }

  return (
    <div className="road-time-view">
      <div className="road-time-nav">
        <span className="road-time-window-label ds-num">{windowRangeLabel}</span>
        <div className="road-time-steppers">
          <DsIconButton aria-label={t('roadmap.previous')} onClick={() => setView(prev => ({ ...prev, offset: prev.offset - stepDays }))}>
            <DsIcon name="chevronLeft" />
          </DsIconButton>
          <DsButton onClick={() => setView(prev => ({ ...prev, offset: 0 }))}>{t('common.today')}</DsButton>
          <DsIconButton aria-label={t('roadmap.next')} onClick={() => setView(prev => ({ ...prev, offset: prev.offset + stepDays }))}>
            <DsIcon name="chevronRight" />
          </DsIconButton>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="road-time-scroll"
        tabIndex={0}
        onKeyDown={event => {
          if ((event.target as Element | null)?.closest('input, textarea, select')) return
          if (event.key === '+' || event.key === '=') {
            event.preventDefault()
            setView(prev => {
              const nextSpan = clampTimelineSpan(prev.spanDays * 0.8)
              return { spanDays: nextSpan, offset: zoomTimelineOffset(prev.offset, prev.spanDays, nextSpan, 0.25) }
            })
          } else if (event.key === '-') {
            event.preventDefault()
            setView(prev => {
              const nextSpan = clampTimelineSpan(prev.spanDays * 1.25)
              return { spanDays: nextSpan, offset: zoomTimelineOffset(prev.offset, prev.spanDays, nextSpan, 0.25) }
            })
          } else if (event.key === '0') {
            event.preventDefault()
            setView({ offset: 0, spanDays: TIMELINE_DEFAULT_SPAN_DAYS })
          }
        }}
      >
        <div className="road-time-grid" ref={grid}>
          <div className="road-time-header">
            <div ref={labelsRef} className="road-time-labels">
              {ticks.map(tick => tick.showLabel && (
                <span key={tick.key} style={{ left: `${tick.posPct}%` }}>
                  {tick.label}
                </span>
              ))}
              {todayPos >= 0 && todayPos <= view.spanDays && (
                <span className="road-today-badge" style={{ left: at(todayPos) }}>{t('common.today')}</span>
              )}
            </div>
          </div>

          <div className="road-time-lines" aria-hidden="true">
            {ticks.map(tick => <span key={tick.key} style={{ left: `${tick.posPct}%` }} />)}
            {todayPos >= 0 && todayPos <= view.spanDays && <span className="road-today" style={{ left: at(todayPos) }} />}
          </div>

          {visibleFolders.map(group => {
            const folderNodeId = `folder:${group.id}`
            const isOpen = props.expanded.has(folderNodeId)
            const target: RoadmapTarget = { kind: 'folder', id: group.id }
            const folderDeadline = group.folder?.deadline ? dayPos(group.folder.deadline) : null
            return (
              <div key={group.id} className="road-time-group">
                <div className="road-time-row road-time-folder-row" data-selected={props.selectedKey === folderNodeId}>
                  <button
                    type="button"
                    className="road-time-name"
                    aria-expanded={isOpen}
                    onClick={() => {
                      props.select(target)
                      props.expand(folderNodeId)
                    }}
                  >
                    <span className="road-folder-bar" style={{ background: group.color }} aria-hidden="true" />
                    <DsIcon name={isOpen ? 'chevronDown' : 'chevronRight'} size={15} />
                    <span>
                      <strong>{group.title}</strong>
                      <small>
                        {formatPlural(group.projects.length, 'projects', locale)}
                        {group.learningTracks.length > 0
                          ? ` · ${t('learning.roadmap.courses', undefined, locale)}: ${group.learningTracks.length}`
                          : ''}
                      </small>
                    </span>
                    {group.score !== null && (
                      <span
                        className="road-score-pill ds-num"
                        style={{ background: scoreColor(group.score), color: scoreInkColor(group.score) }}
                      >
                        {group.score}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="road-time-track"
                    style={{ '--bar': group.color } as React.CSSProperties}
                    aria-label={group.title}
                    onClick={() => props.showDetails(target)}
                  >
                    {folderDeadline !== null && folderDeadline >= 0 && folderDeadline <= view.spanDays && (
                      <span className="road-time-milestone" style={{ left: at(folderDeadline) }} title={roadmapDate(group.folder!.deadline!, locale)} />
                    )}
                  </button>
                </div>
                {isOpen && (
                  <>
                    {group.goals.map(goal => renderNodeRow(goal, 1, group.color))}
                    {group.projects.map(project => renderNodeRow(project, 1, group.color))}
                    {group.learningTracks.map(track => renderNodeRow(track, 1, group.color))}
                  </>
                )}
              </div>
            )
          })}

          {paths.length > 0 && (
            <svg className="road-time-dependencies" aria-hidden="true">
              <defs>
                <marker id={marker} markerWidth="6" markerHeight="6" refX="6" refY="3" orient="auto">
                  <path d="M0 0L6 3L0 6" fill="none" stroke="var(--ds-warning)" />
                </marker>
              </defs>
              {paths.map((path, i) => <path key={i} d={path} markerEnd={`url(#${marker})`} />)}
            </svg>
          )}
        </div>
      </div>

      <div className="road-time-scrubber">
        <div className="road-time-rail" style={{ '--thumb-w': `${thumbPx}px` } as React.CSSProperties}>
          <div className="road-time-rail-track" aria-hidden="true">
            {bounds.markerRatios.map((ratio, index) => (
              <span
                key={index}
                className="road-time-rail-dot"
                style={{ '--pos': ratio } as React.CSSProperties}
              />
            ))}
            <span
              className="road-time-rail-today"
              style={{ '--pos': bounds.todayRatio } as React.CSSProperties}
            />
          </div>
          <input
            type="range"
            className="road-time-slider"
            min={bounds.minOffset}
            max={bounds.maxOffset}
            step={1}
            value={Math.round(view.offset)}
            aria-label={t('roadmap.timelineScroll', undefined, locale)}
            aria-valuetext={windowRangeLabel}
            onChange={event => setView(prev => ({ ...prev, offset: Number(event.target.value) }))}
          />
        </div>
      </div>
    </div>
  )
}
