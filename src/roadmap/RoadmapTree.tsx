import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import { scoreColor, scoreInkColor } from '../domain/balance'
import { DsButton, DsIcon, DsIconButton, DsPrimaryButton, DsProgress, DsSegmented } from '../ds/components'
import { formatPlural, t, useLocale } from '../i18n'
import {
  deadlineGap, resolveRoadmapStatus, roadmapDate,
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

export function RoadmapList(props: TreeProps) {
  const locale = useLocale()
  const { model, expanded, expand, select, showDetails, schedule, onAddProject, folderFilter } = props

  const activeFolders = folderFilter ? model.folders : model.folders.filter(group => group.hasContent)
  const emptyFolders = folderFilter ? [] : model.folders.filter(group => !group.hasContent)

  function renderNode(node: RoadmapNode, color: string) {
    const open = expanded.has(node.id)
    const status = resolveRoadmapStatus(node)
    const deadline = node.deadline && t('roadmap.due', { date: roadmapDate(node.deadline, locale) })
    const linkedGoals = node.project ? model.goalsByProject.get(node.id) ?? [] : []
    const worstGap = node.project ? Math.max(0, ...linkedGoals.map(goal => deadlineGap(goal, node))) : 0
    const meta = [
      node.stage || status.tone === 'active' || node.summary !== status.label ? node.summary : null,
      status.tone !== 'active' ? status.label : null,
      deadline,
    ].filter(Boolean).join(' · ')
    const hasChildren = !node.goal && node.children.length > 0
    const isGoal = Boolean(node.goal)
    const target: RoadmapTarget = { kind: 'node', id: node.id }

    return (
      <li key={node.id} data-kind={node.kind} data-tone={status.tone} className="road-list-item">
        <div className="road-list-heading" data-selected={props.selectedKey === node.id}>
          <button
            type="button"
            className="road-list-title"
            aria-expanded={hasChildren ? open : undefined}
            onClick={() => {
              select(target)
              if (hasChildren) expand(node.id)
              else showDetails(target)
            }}
          >
            <span className="road-state" data-tone={status.tone}>
              <DsIcon
                name={
                  status.tone === 'frozen' ? 'snowflake'
                    : status.tone === 'blocked' ? 'lock'
                    : isGoal ? 'goals' : node.project ? 'projects' : status.tone === 'done' ? 'check' : 'clock'
                }
                size={isGoal ? 20 : 18}
              />
            </span>
            <span className="road-list-text">
              <strong>{node.title}</strong>
              {meta && <span className="ds-t-meta">{meta}</span>}
              {worstGap > 0 && <span className="road-warning">{t('roadmap.conflict', { days: formatPlural(worstGap, 'days') })}</span>}
            </span>
            {hasChildren && <DsIcon name={open ? 'chevronDown' : 'chevronRight'} size={18} />}
          </button>
          <DsIconButton aria-label={`${t('projects.mission.details')} · ${node.title}`} onClick={() => showDetails(target)}>
            <DsIcon name="more" size={18} />
          </DsIconButton>
        </div>

        {isGoal && node.progress !== null && (
          <DsProgress value={node.progress * 100} color="var(--road-goal)" label={node.title} />
        )}
        {node.project && node.progress !== null && (
          <DsProgress value={node.progress * 100} color={color} label={node.title} />
        )}

        {/* Linked project chips on goal cards avoid duplicating entire project subtrees under multiple goals. */}
        {isGoal && node.children.length > 0 && (
          <div className="road-goal-links">
            {node.children.map(proj => (
              <button
                key={proj.id}
                type="button"
                className="road-goal-link-chip"
                onClick={() => showDetails({ kind: 'node', id: proj.id })}
              >
                <DsIcon name="projects" size={13} />
                <span>{proj.title}</span>
              </button>
            ))}
          </div>
        )}

        {node.nextTask && !open && (node.stage || node.project) && (
          <NextTask node={node} schedule={schedule} open={id => showDetails({ kind: 'node', id })} />
        )}
        {node.task && node.nextTask && (
          <DsPrimaryButton className="road-plan-task" onClick={() => schedule(node.id)}>{t('schedule.plan')}</DsPrimaryButton>
        )}
        {hasChildren && open && (
          <ul className="road-list">{node.children.map(child => renderNode(child, color))}</ul>
        )}
      </li>
    )
  }

  function renderFolder(group: RoadmapFolderGroup) {
    const folderNodeId = `folder:${group.id}`
    const isOpen = expanded.has(folderNodeId)
    const target: RoadmapTarget = { kind: 'folder', id: group.id }
    const countLabel = [
      group.projects.length > 0 ? formatPlural(group.projects.length, 'projects', locale) : null,
      group.goals.length > 0 ? formatPlural(group.goals.length, 'goals', locale) : null,
    ].filter(Boolean).join(' · ')

    return (
      <section key={group.id} className="road-folder-section" style={{ '--folder-color': group.color } as React.CSSProperties}>
        <div className="road-folder-header" data-selected={props.selectedKey === folderNodeId}>
          <button
            type="button"
            className="road-folder-toggle"
            aria-expanded={isOpen}
            onClick={() => {
              select(target)
              expand(folderNodeId)
            }}
          >
            <span className="road-folder-bar" style={{ background: group.color }} aria-hidden="true" />
            <span className="road-folder-chevron" aria-hidden="true">
              <DsIcon name={isOpen ? 'chevronDown' : 'chevronRight'} size={18} />
            </span>
            <span className="road-folder-title-wrap">
              <strong className="road-folder-title">{group.title}</strong>
              {countLabel && <span className="ds-t-meta ds-num">{countLabel}</span>}
            </span>
            {group.score !== null && (
              <span
                className="road-score-pill ds-num"
                style={{ background: scoreColor(group.score), color: scoreInkColor(group.score) }}
              >
                {group.score}/10
              </span>
            )}
          </button>
          <div className="road-folder-actions">
            <DsIconButton aria-label={`${t('roadmap.addProject')} · ${group.title}`} onClick={() => onAddProject(group)}>
              <DsIcon name="plus" size={18} />
            </DsIconButton>
            <DsIconButton aria-label={`${t('projects.mission.details')} · ${group.title}`} onClick={() => showDetails(target)}>
              <DsIcon name="more" size={18} />
            </DsIconButton>
          </div>
        </div>

        {group.tenDescription.trim() && (
          <button
            type="button"
            className="road-folder-vision"
            onClick={() => showDetails({ kind: 'vision', id: group.id })}
          >
            <span className="road-mm-vision-badge ds-num">10/10</span>
            <span>{group.tenDescription.trim()}</span>
          </button>
        )}

        {isOpen && group.hasContent && (
          <ul className="road-list road-folder-body">
            {group.goals.map(goal => renderNode(goal, group.color))}
            {group.projects.map(project => renderNode(project, group.color))}
          </ul>
        )}
        {isOpen && !group.hasContent && (
          <div className="road-folder-empty">
            <span className="ds-t-meta">{t('roadmap.emptyFiltered')}</span>
            <button type="button" className="ds-empty-action-text" onClick={() => onAddProject(group)}>
              <DsIcon name="plus" size={15} />
              <span>{t('roadmap.addProject')}</span>
            </button>
          </div>
        )}
      </section>
    )
  }

  return (
    <div className="road-list-view">
      {activeFolders.map(group => renderFolder(group))}
      {emptyFolders.length > 0 && (
        <details className="road-empty-folders">
          <summary className="ds-t-meta ds-disclosure-summary">
            <span className="ds-disclosure-chevron" aria-hidden="true">
              <DsIcon name="chevronRight" size={14} />
            </span>
            <span>{t('roadmap.emptySectors', { count: emptyFolders.length })}</span>
          </summary>
          <div className="road-empty-folders-list">
            {emptyFolders.map(group => (
              <div key={group.id} className="road-empty-folder-row">
                <span className="data-dot" style={{ background: group.color }} />
                <button type="button" className="road-empty-folder-name" onClick={() => showDetails({ kind: 'folder', id: group.id })}>
                  <span>{group.title}</span>
                  {group.tenDescription.trim() && <small>{group.tenDescription.trim()}</small>}
                </button>
                {group.score !== null && (
                  <span
                    className="road-score-pill ds-num"
                    style={{ background: scoreColor(group.score), color: scoreInkColor(group.score) }}
                  >
                    {group.score}
                  </span>
                )}
                <DsIconButton aria-label={`${t('roadmap.addProject')} · ${group.title}`} onClick={() => onAddProject(group)}>
                  <DsIcon name="plus" size={16} />
                </DsIconButton>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}

type TimelineRange = 42 | 91 | 182

export function RoadmapTimeline(props: TreeProps & { graph: RoadmapGraph }) {
  const locale = useLocale()
  const grid = useRef<HTMLDivElement>(null)
  const marker = useId().replaceAll(':', '')
  const [paths, setPaths] = useState<string[]>([])
  const [offset, setOffset] = useState(0)
  const [spanDays, setSpanDays] = useState<TimelineRange>(42)

  const leadDays = Math.round(spanDays * 0.25)
  const start = Temporal.PlainDate.from(props.today).add({ days: offset - leadDays })
  const dayNumber = (date: string) => start.until(date).days
  const at = (day: number) => `${(day * 100) / spanDays}%`
  const todayDay = dayNumber(props.today)
  const tickStep = spanDays === 42 ? 7 : spanDays === 91 ? 14 : 28
  const tickCount = Math.ceil(spanDays / tickStep)
  const visibleFolders = props.folderFilter ? props.model.folders : props.model.folders.filter(group => group.hasContent)

  const jumpToDate = (iso: string) => {
    const delta = Temporal.PlainDate.from(props.today).until(iso).days
    setOffset(delta - Math.round(spanDays * 0.25))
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
  }, [props.graph, props.model, props.expanded, offset, spanDays])

  function renderNodeRow(node: RoadmapNode, depth: number, color: string): React.ReactNode {
    const open = props.expanded.has(node.id)
    const status = resolveRoadmapStatus(node)
    const linkedGoals = node.project ? props.model.goalsByProject.get(node.id) ?? [] : []
    const conflictGoal = node.project
      ? linkedGoals.find(goal => deadlineGap(goal, node) > 0)
      : undefined
    const rawStart = node.start ? dayNumber(node.start) : null
    const rawEnd = node.deadline ? dayNumber(node.deadline) : null
    const hasDates = rawStart !== null || rawEnd !== null
    const low = rawStart !== null && rawEnd !== null ? Math.min(rawStart, rawEnd) : rawEnd ?? rawStart ?? 0
    const high = rawStart !== null && rawEnd !== null ? Math.max(rawStart, rawEnd) : rawEnd ?? rawStart ?? 0
    const isRange = rawStart !== null && rawEnd !== null && low < high
    const visible = hasDates && high >= 0 && low <= spanDays
    const warningStart = conflictGoal?.deadline ? dayNumber(conflictGoal.deadline) : null
    const hasChildren = !node.goal && node.children.length > 0
    const target: RoadmapTarget = { kind: 'node', id: node.id }
    const label = [
      node.title,
      node.summary,
      node.deadline ? t('roadmap.due', { date: roadmapDate(node.deadline, locale) }) : t('goals.noDate'),
    ].filter(Boolean).join(' · ')
    const trackColor = node.goal ? 'var(--road-goal)' : color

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
              else props.showDetails(target)
            }}
          >
            <DsIcon
              name={hasChildren ? (open ? 'chevronDown' : 'chevronRight') : node.goal ? 'goals' : node.project ? 'projects' : 'clock'}
              size={15}
            />
            <span>
              <strong>{node.title}</strong>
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
                onClick={() => props.showDetails(target)}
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
        <DsSegmented<`${TimelineRange}`>
          ariaLabel={t('roadmap.rangeLabel')}
          value={`${spanDays}`}
          options={[
            { value: '42', label: t('roadmap.range.weeks') },
            { value: '91', label: t('roadmap.range.quarter') },
            { value: '182', label: t('roadmap.range.halfYear') },
          ]}
          onChange={value => setSpanDays(Number(value) as TimelineRange)}
        />
        <div className="road-time-steppers">
          <DsIconButton aria-label={t('roadmap.previous')} onClick={() => setOffset(offset - Math.round(spanDays * 0.5))}>
            <DsIcon name="chevronLeft" />
          </DsIconButton>
          <DsButton onClick={() => setOffset(0)}>{t('common.today')}</DsButton>
          <DsIconButton aria-label={t('roadmap.next')} onClick={() => setOffset(offset + Math.round(spanDays * 0.5))}>
            <DsIcon name="chevronRight" />
          </DsIconButton>
        </div>
      </div>

      <div className="road-time-scroll">
        <div className="road-time-grid" ref={grid}>
          <div className="road-time-header">
            <div className="road-time-labels">
              {Array.from({ length: tickCount }, (_, i) => {
                const day = i * tickStep
                return (
                  <span key={i} style={{ left: at(day) }}>
                    {roadmapDate(start.add({ days: day }).toString(), locale, true)}
                  </span>
                )
              })}
              {todayDay >= 0 && todayDay <= spanDays && (
                <span className="road-today-badge" style={{ left: at(todayDay) }}>{t('common.today')}</span>
              )}
            </div>
          </div>

          <div className="road-time-lines" aria-hidden="true">
            {Array.from({ length: tickCount }, (_, i) => <span key={i} style={{ left: at(i * tickStep) }} />)}
            {todayDay >= 0 && todayDay <= spanDays && <span className="road-today" style={{ left: at(todayDay) }} />}
          </div>

          {visibleFolders.map(group => {
            const folderNodeId = `folder:${group.id}`
            const isOpen = props.expanded.has(folderNodeId)
            const target: RoadmapTarget = { kind: 'folder', id: group.id }
            const folderDeadline = group.folder?.deadline ? dayNumber(group.folder.deadline) : null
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
                      <small>{formatPlural(group.projects.length, 'projects', locale)}</small>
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
                    {folderDeadline !== null && folderDeadline >= 0 && folderDeadline <= spanDays && (
                      <span className="road-time-milestone" style={{ left: at(folderDeadline) }} title={roadmapDate(group.folder!.deadline!, locale)} />
                    )}
                  </button>
                </div>
                {isOpen && (
                  <>
                    {group.goals.map(goal => renderNodeRow(goal, 1, group.color))}
                    {group.projects.map(project => renderNodeRow(project, 1, group.color))}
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
    </div>
  )
}
