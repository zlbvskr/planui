import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { getProjectLifecycle } from '../domain/mission-graph'
import type { buildMissionGraph, MissionRef, MissionState } from '../domain/mission-graph'
import { countSubtasks } from '../domain/subtasks'
import type { Dataset } from '../domain/types'
import { DsButton, DsEmptyState, DsIcon, DsIconButton } from '../ds/components'
import { t, useLocale } from '../i18n'
import { layoutMissionMap, MISSION_NODE_HEIGHT, MISSION_NODE_WIDTH, traceMissionPath } from './mission-map-layout'
import type { MapEdge, Point } from './mission-map-layout'

type Graph = ReturnType<typeof buildMissionGraph>
type MapScope = { kind: 'folder' | 'project'; id: string }
type Camera = Point & { scale: number }
type Size = { width: number; height: number }
type MapNode = MissionRef & { state: MissionState['state']; detail: string; actionId?: string }

const START_SCALE = 1
const MIN_SCALE = 0.2
const MAX_SCALE = 2
const PAN_THRESHOLD = 6

function mapProjection(data: Dataset, graph: Graph, scope: MapScope) {
  const activePlacements = new Set(data.taskPlacements.filter(row => !row.endedAt).map(row => row.taskId))
  const openTasks = data.tasks.filter(task => !task.completedAt && !activePlacements.has(task.id))
  const projects = scope.kind === 'folder'
    ? data.projects.filter(project => project.folderId === scope.id)
    : data.projects.filter(project => project.id === scope.id)
  const projectById = new Map(projects.map(project => [project.id, project]))
  const stages = data.stages.filter(stage => projectById.has(stage.projectId))
  const stageById = new Map(stages.map(stage => [stage.id, stage]))
  const taskById = new Map(data.tasks.filter(task => task.projectId && projectById.has(task.projectId)).map(task => [task.id, task]))
  const actionable = openTasks.filter(task => {
    const project = task.projectId ? projectById.get(task.projectId) : undefined
    if (!project) return false
    const lifecycle = getProjectLifecycle(project)
    return (lifecycle === 'active' || lifecycle === 'limited') && graph.task(task.id).state === 'available'
  }).sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999') || a.order - b.order || a.id.localeCompare(b.id))

  const nodes: MapNode[] = []
  if (scope.kind === 'folder') {
    for (const project of projects) {
      nodes.push({
        kind: 'projects', id: project.id, title: project.title,
        state: graph.project(project.id).state,
        detail: t(`mission.lifecycle.${getProjectLifecycle(project)}`),
        actionId: actionable.find(task => task.projectId === project.id)?.id,
      })
    }
  } else {
    const keyTasks = new Set(graph.edges.filter(edge => edge.kind !== 'parent').flatMap(edge => [edge.from.id, edge.to.id]))
    for (const stage of stages) {
      const tasks = data.tasks.filter(task => task.stageId === stage.id)
      nodes.push({
        kind: 'stages', id: stage.id, title: stage.title,
        state: graph.stage(stage.id).state,
        detail: tasks.length ? `${tasks.filter(task => task.completedAt).length}/${tasks.length}` : t('projects.stage'),
        actionId: actionable.find(task => task.stageId === stage.id)?.id,
      })
    }
    for (const task of taskById.values()) {
      const subtasks = countSubtasks(task.subtasks)
      if (task.stageId && !keyTasks.has(task.id) && !subtasks.total) continue
      nodes.push({
        kind: 'tasks', id: task.id, title: task.title,
        state: graph.task(task.id).state,
        detail: subtasks.total ? `${subtasks.done}/${subtasks.total}` : t('projects.task'),
        actionId: actionable.some(candidate => candidate.id === task.id) ? task.id : undefined,
      })
    }
  }

  const nodeIds = new Set(nodes.map(node => node.id))
  function projectEndpoint(ref: MissionRef) {
    if (ref.kind === 'projects') return ref.id
    if (ref.kind === 'stages') return stageById.get(ref.id)?.projectId
    if (ref.kind === 'tasks') return taskById.get(ref.id)?.projectId
  }
  const edges = new Map<string, MapEdge>()
  for (const edge of graph.edges) {
    const from = scope.kind === 'folder' ? projectEndpoint(edge.from) : edge.from.id
    const to = scope.kind === 'folder' ? projectEndpoint(edge.to) : edge.to.id
    if (from && to && from !== to && nodeIds.has(from) && nodeIds.has(to)) edges.set(`${from}:${to}`, { from, to })
  }
  return { nodes, edges: [...edges.values()] }
}

function titleLines(title: string) {
  const limit = 18
  const characters = Array.from(title)
  if (characters.length <= limit) return [title]
  const firstLine = characters.slice(0, limit).join('')
  const breakAt = firstLine.lastIndexOf(' ')
  const splitIndex = breakAt > 5 ? breakAt : limit
  const remaining = Array.from(characters.slice(splitIndex).join('').trimStart())
  return [characters.slice(0, splitIndex).join(''), remaining.length > limit ? `${remaining.slice(0, limit - 1).join('')}…` : remaining.join('')]
}

function constrain(camera: Camera, scene: Size, viewport: Size): Camera {
  function axis(start: number, sceneSize: number, viewportSize: number) {
    const visible = viewportSize / camera.scale
    return visible >= sceneSize ? (sceneSize - visible) / 2 : Math.max(-10, Math.min(start, sceneSize - visible + 10))
  }
  return { ...camera, x: axis(camera.x, scene.width, viewport.width), y: axis(camera.y, scene.height, viewport.height) }
}

function zoom(camera: Camera, scale: number, from: Point, to = from): Camera {
  const target = Math.max(MIN_SCALE, Math.min(scale, MAX_SCALE))
  return {
    scale: target,
    x: camera.x + from.x / camera.scale - to.x / target,
    y: camera.y + from.y / camera.scale - to.y / target,
  }
}

function distance(a: Point, b: Point) {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

function midpoint(a: Point, b: Point) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function MapStateIcon({ state }: { state: MissionState['state'] }) {
  if (state === 'done') return <path d="m4 9 3 3 6-7" />
  if (state === 'waiting') return <><circle cx="8" cy="8" r="6" /><path d="M8 4.5v4l2.5 1.5" /></>
  if (state === 'locked') return <><path d="M5 7V5a3 3 0 0 1 6 0v2" /><rect x="3.5" y="7" width="9" height="7" rx="1.5" /></>
  return <path d="M3 8h10m-4-4 4 4-4 4" />
}

export function MissionMap({ data, graph, scope, onOpen, onAdd }: {
  data: Dataset
  graph: Graph
  scope: MapScope
  onOpen: (node: MissionRef) => void
  onAdd: (taskId: string) => void
}) {
  const locale = useLocale()
  const markerPrefix = useId().replaceAll(':', '')
  const viewportRef = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const pressedAt = useRef<Point | null>(null)
  const dragged = useRef(false)
  const [viewport, setViewport] = useState<Size>({ width: 320, height: 390 })
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: START_SCALE })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const { kind, id } = scope
  const scopeKey = `${kind}:${id}`
  const measuredRef = useRef(false)
  const fittedScopeRef = useRef<string | null>(null)
  const { nodes, edges } = useMemo(() => mapProjection(data, graph, { kind, id }), [data, graph, kind, id, locale])
  const nodeById = useMemo(() => new Map(nodes.map(node => [node.id, node])), [nodes])
  const layout = useMemo(() => layoutMissionMap(nodes.map(node => node.id), edges), [nodes, edges])
  const path = useMemo(() => selectedId ? traceMissionPath(selectedId, edges) : null, [selectedId, edges])
  const selected = nodes.find(node => node.id === selectedId)
  const resolvedCamera = constrain(camera, layout, viewport)

  useEffect(() => {
    setSelectedId(null)
    fittedScopeRef.current = null
  }, [scopeKey])

  useEffect(() => {
    if (!measuredRef.current || fittedScopeRef.current === scopeKey || nodes.length === 0) return
    fittedScopeRef.current = scopeKey
    const scale = Math.max(MIN_SCALE, Math.min(viewport.width / layout.width, viewport.height / layout.height, START_SCALE))
    setCamera(constrain({ x: 0, y: 0, scale }, layout, viewport))
  }, [scopeKey, nodes.length, viewport.width, viewport.height, layout])

  useEffect(() => {
    const element = viewportRef.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0 && entry.contentRect.height > 0) {
        measuredRef.current = true
        setViewport({ width: entry.contentRect.width, height: entry.contentRect.height })
      }
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [nodes.length === 0])

  useEffect(() => {
    const element = viewportRef.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const bounds = element.getBoundingClientRect()
      const center = { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
      setCamera(current => {
        const adjusted = constrain(current, layout, viewport)
        return constrain(zoom(adjusted, adjusted.scale * Math.exp(-event.deltaY / 320), center), layout, viewport)
      })
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [layout, viewport])

  function zoomFromCenter(factor: number) {
    const center = { x: viewport.width / 2, y: viewport.height / 2 }
    setCamera(current => {
      const adjusted = constrain(current, layout, viewport)
      return constrain(zoom(adjusted, adjusted.scale * factor, center), layout, viewport)
    })
  }

  function fit() {
    const scale = Math.max(MIN_SCALE, Math.min(viewport.width / layout.width, viewport.height / layout.height, START_SCALE))
    setCamera(constrain({ x: 0, y: 0, scale }, layout, viewport))
  }

  function pan(event: PointerEvent<HTMLDivElement>) {
    const previous = pointers.current.get(event.pointerId)
    if (!previous) return
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1]
    const next = { x: event.clientX, y: event.clientY }
    pointers.current.set(event.pointerId, next)
    if (!other && !dragged.current && pressedAt.current && distance(pressedAt.current, next) < PAN_THRESHOLD) return
    dragged.current = true
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.setPointerCapture(event.pointerId)
    if (other) {
      const bounds = event.currentTarget.getBoundingClientRect()
      const from = midpoint(previous, other)
      const to = midpoint(next, other)
      const factor = distance(next, other) / Math.max(1, distance(previous, other))
      setCamera(current => {
        const adjusted = constrain(current, layout, viewport)
        return constrain(zoom(adjusted, adjusted.scale * factor, { x: from.x - bounds.left, y: from.y - bounds.top }, { x: to.x - bounds.left, y: to.y - bounds.top }), layout, viewport)
      })
    } else {
      setCamera(current => {
        const adjusted = constrain(current, layout, viewport)
        return constrain({ ...adjusted, x: adjusted.x + (previous.x - next.x) / adjusted.scale, y: adjusted.y + (previous.y - next.y) / adjusted.scale }, layout, viewport)
      })
    }
  }

  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    const movements: Record<string, [number, number]> = { ArrowLeft: [-55, 0], ArrowRight: [55, 0], ArrowUp: [0, -55], ArrowDown: [0, 55] }
    const movement = movements[event.key]
    if (movement) {
      event.preventDefault()
      setCamera(current => {
        const adjusted = constrain(current, layout, viewport)
        return constrain({ ...adjusted, x: adjusted.x + movement[0]! / adjusted.scale, y: adjusted.y + movement[1]! / adjusted.scale }, layout, viewport)
      })
    }
    if (event.key === '+' || event.key === '=') zoomFromCenter(1.25)
    if (event.key === '-') zoomFromCenter(0.8)
    if (event.key === 'Home') { event.preventDefault(); fit() }
    if (event.key === 'Escape') setSelectedId(null)
  }

  if (!nodes.length) return <DsEmptyState icon="projects" message={t('projects.mission.mapEmpty', undefined, locale)} />

  return (
    <section className="mission-map" aria-label={t('projects.mission.map', undefined, locale)}>
      <div
        ref={viewportRef}
        className="mission-map-viewport"
        tabIndex={0}
        aria-label={t('projects.mission.mapControls', undefined, locale)}
        onPointerDown={event => {
          if (event.button !== 0 || pointers.current.size >= 2) return
          const point = { x: event.clientX, y: event.clientY }
          if (!pointers.current.size) {
            dragged.current = false
            pressedAt.current = point
          }
          pointers.current.set(event.pointerId, point)
        }}
        onPointerMove={pan}
        onPointerUp={event => pointers.current.delete(event.pointerId)}
        onPointerCancel={event => pointers.current.delete(event.pointerId)}
        onLostPointerCapture={event => pointers.current.delete(event.pointerId)}
        onPointerLeave={event => { if (!event.currentTarget.hasPointerCapture(event.pointerId)) pointers.current.delete(event.pointerId) }}
        onClickCapture={event => {
          if (dragged.current && event.detail > 0) { event.preventDefault(); event.stopPropagation() }
        }}
        onClick={event => { if (!(event.target as Element).closest('.mission-map-node')) setSelectedId(null) }}
        onKeyDown={keyboard}
      >
        <svg viewBox={`${resolvedCamera.x} ${resolvedCamera.y} ${viewport.width / resolvedCamera.scale} ${viewport.height / resolvedCamera.scale}`}>
          <defs>
            {['normal', 'incoming', 'outgoing'].map(tone => (
              <marker key={tone} id={`${markerPrefix}-${tone}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path className={`mission-map-arrow mission-map-arrow-${tone}`} d="M0 0l10 5-10 5z" />
              </marker>
            ))}
          </defs>
          <g aria-hidden="true">
            {edges.map(edge => {
              const from = layout.positions.get(edge.from)!
              const to = layout.positions.get(edge.to)!
              const sameLayer = from.y === to.y
              const right = to.x > from.x
              const start = sameLayer ? { x: from.x + (right ? MISSION_NODE_WIDTH : 0), y: from.y + MISSION_NODE_HEIGHT / 2 - 8 } : { x: from.x + MISSION_NODE_WIDTH / 2, y: from.y + MISSION_NODE_HEIGHT }
              const end = sameLayer ? { x: to.x + (right ? 0 : MISSION_NODE_WIDTH), y: to.y + MISSION_NODE_HEIGHT / 2 - 8 } : { x: to.x + MISSION_NODE_WIDTH / 2, y: to.y }
              const mid = (start.y + end.y) / 2
              const line = sameLayer ? `M${start.x} ${start.y}L${end.x} ${end.y}` : `M${start.x} ${start.y}C${start.x} ${mid} ${end.x} ${mid} ${end.x} ${end.y}`
              const tone = path && path.incoming.has(edge.from) && (edge.to === selectedId || path.incoming.has(edge.to)) ? 'incoming'
                : path && (edge.from === selectedId || path.outgoing.has(edge.from)) && path.outgoing.has(edge.to) ? 'outgoing' : 'normal'
              const fromNode = nodeById.get(edge.from)
              const toNode = nodeById.get(edge.to)
              const doneEdge = fromNode?.state === 'done' && toNode?.state === 'done'
              return <path key={`${edge.from}:${edge.to}`} className="mission-map-edge" data-tone={tone} data-done={doneEdge ? 'true' : undefined} data-muted={path && tone === 'normal' ? 'true' : undefined} d={line} markerEnd={`url(#${markerPrefix}-${tone})`} />
            })}
          </g>
          {nodes.map(node => {
            const point = layout.positions.get(node.id)!
            const incoming = path?.incoming.has(node.id)
            const outgoing = path?.outgoing.has(node.id)
            const chosen = selectedId === node.id
            const select = () => setSelectedId(chosen ? null : node.id)
            return (
              <g
                key={node.id}
                transform={`translate(${point.x} ${point.y})`}
                className="mission-map-node"
                data-state={node.state}
                data-path={incoming ? 'incoming' : outgoing ? 'outgoing' : undefined}
                data-muted={path && !chosen && !incoming && !outgoing ? 'true' : undefined}
                role="button"
                tabIndex={0}
                aria-pressed={chosen}
                aria-label={`${node.title}, ${t(`mission.state.${node.state}`, undefined, locale)}, ${node.detail}`}
                onClick={select}
                onDoubleClick={() => onOpen(node)}
                onKeyDown={event => {
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.preventDefault()
                  select()
                }}
              >
                <rect className="mission-map-node-box" width={MISSION_NODE_WIDTH} height={MISSION_NODE_HEIGHT} rx="12" />
                <g className="mission-map-state-icon" transform="translate(11 13)" aria-hidden="true"><MapStateIcon state={node.state} /></g>
                <text className="mission-map-title" x="34" y="23" aria-hidden="true">
                  {titleLines(node.title).map((line, index) => <tspan key={index} x="34" dy={index ? 16 : 0}>{line}</tspan>)}
                </text>
                <text className="mission-map-meta" x="34" y="55" aria-hidden="true">{node.detail}</text>
              </g>
            )
          })}
        </svg>
      </div>
      <div className="mission-map-zoom" role="group" aria-label={t('projects.mission.zoom', undefined, locale)}>
        <DsIconButton aria-label={t('projects.mission.zoomOut', undefined, locale)} onClick={() => zoomFromCenter(0.8)}><span aria-hidden="true">−</span></DsIconButton>
        <DsButton variant="secondary" onClick={fit}>{t('projects.mission.fit', undefined, locale)}</DsButton>
        <DsIconButton aria-label={t('projects.mission.zoomIn', undefined, locale)} onClick={() => zoomFromCenter(1.25)}><DsIcon name="plus" size={16} /></DsIconButton>
      </div>
      {selected && (
        <div className="mission-map-selection" aria-live="polite">
          <div className="ds-stack-1">
            <p>{selected.title}</p>
            <p className="ds-t-meta">{t(`mission.state.${selected.state}`, undefined, locale)}</p>
          </div>
          <div className="mission-map-selection-actions">
            <DsButton variant="secondary" onClick={() => onOpen(selected)}>{t('projects.mission.details', undefined, locale)}</DsButton>
            {selected.state === 'available' && selected.actionId && (
              <DsButton variant="primary" onClick={() => onAdd(selected.actionId!)}>{t('projects.mission.addToDay', undefined, locale)}</DsButton>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
