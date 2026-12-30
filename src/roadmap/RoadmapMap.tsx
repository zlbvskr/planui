import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { scoreColor, scoreInkColor } from '../domain/balance'
import { DsButton, DsIcon, DsIconButton, DsPrimaryButton, DsSegmented } from '../ds/components'
import { formatPlural, t, useLocale } from '../i18n'
import {
  buildRoadmapMindmap, computeLodThresholds, mindmapEdgePath, resolveSemanticDetailLevel, traceMindmapPath,
  type MindmapBox, type MindmapDetailLevel, type MindmapEdge, type MindmapNodeKind, type MindmapRect,
} from './mindmap-layout'
import { deadlineGap, resolveRoadmapStatus, roadmapDate, type RoadmapGraph, type RoadmapModel } from './model'

export type RoadmapTarget =
  | { kind: 'root' }
  | { kind: 'folder'; id: string }
  | { kind: 'vision'; id: string }
  | { kind: 'node'; id: string }

export function targetKey(target: RoadmapTarget | undefined): string | undefined {
  if (!target) return undefined
  if (target.kind === 'root') return 'root'
  if (target.kind === 'folder') return `folder:${target.id}`
  if (target.kind === 'vision') return `vision:${target.id}`
  return target.id
}

type Camera = { x: number; y: number; scale: number }
type Point = { x: number; y: number }

const MIN_SCALE = 0.1
const MAX_SCALE = 3.2
const PAN_THRESHOLD = 6

function nodeDepth(kind: MindmapNodeKind): 0 | 1 | 2 {
  if (kind === 'stage') return 1
  if (kind === 'task') return 2
  return 0
}

function edgeDepth(edge: MindmapEdge, from: MindmapBox, to: MindmapBox): 0 | 1 | 2 {
  if (edge.kind === 'subbranch' || edge.kind === 'dependency') {
    if (from.kind === 'task' || to.kind === 'task') return 2
    if (from.kind === 'stage' || to.kind === 'stage') return 1
  }
  return 0
}

function clampScale(scale: number) {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale))
}

function positionScene(scene: HTMLDivElement, camera: Camera, commit: boolean) {
  // Keep gestures on the fast transform path. At rest, render enlarged text and SVG
  // at their actual size so the browser doesn't stretch a low-resolution layer.
  if (commit && 'zoom' in scene.style) {
    scene.style.zoom = String(Math.max(1, camera.scale))
  }
  const zoom = Number(scene.style.zoom) || 1
  scene.style.transform = `translate(${camera.x / zoom}px, ${camera.y / zoom}px) scale(${camera.scale / zoom})`
}

function fitRectCamera(rect: MindmapRect, width: number, height: number, padding = 28, maxScale = 1): Camera {
  const safeW = Math.max(1, width - padding * 2)
  const safeH = Math.max(1, height - padding * 2)
  const scale = clampScale(Math.min(maxScale, safeW / Math.max(1, rect.width), safeH / Math.max(1, rect.height)))
  return {
    scale,
    x: (width - rect.width * scale) / 2 - rect.x * scale,
    y: (height - rect.height * scale) / 2 - rect.y * scale,
  }
}

export function RoadmapMap({
  model,
  graph,
  selected,
  focusFolderRequest,
  desktop,
  onSelect,
  onOpenDetails,
  onSchedule,
}: {
  model: RoadmapModel
  graph: RoadmapGraph
  selected: RoadmapTarget | undefined
  focusFolderRequest?: { id: string; serial: number }
  desktop: boolean
  onSelect: (target: RoadmapTarget) => void
  onOpenDetails: (target: RoadmapTarget) => void
  onSchedule: (taskId: string) => void
}) {
  const locale = useLocale()
  const markerId = useId().replaceAll(':', '')
  const mapRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<HTMLDivElement>(null)
  const zoomLabelRef = useRef<HTMLButtonElement>(null)
  const [size, setSize] = useState({ width: 920, height: 600 })
  const [camera, setCamera] = useState<Camera>({ x: 24, y: 24, scale: 0.62 })
  const [zoomTier, setZoomTier] = useState<MindmapDetailLevel>(0)
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [showEmptySectors, setShowEmptySectors] = useState(false)

  const cameraRef = useRef(camera)
  const sizeRef = useRef(size)
  sizeRef.current = size
  const zoomTierRef = useRef<MindmapDetailLevel>(0)
  const fitScaleRef = useRef(0.5)

  const initializedRef = useRef(false)
  const lastFocusSerialRef = useRef(0)
  const pendingFocusFolderRef = useRef<string | null>(null)
  const pendingAnchorRef = useRef<{ id: string; screenX: number; screenY: number } | null>(null)
  const pointersRef = useRef(new Map<number, Point>())
  const dragStartRef = useRef<{ pointerId: number; point: Point; origin: Point; moved: boolean } | null>(null)
  const pinchRef = useRef<{ startDist: number; startScale: number; worldMidX: number; worldMidY: number } | null>(null)
  const rafRef = useRef<number | null>(null)
  const wheelCommitTimerRef = useRef<number | null>(null)
  const suppressClickRef = useRef(false)

  const syncZoomTier = useCallback((scale: number, commitState = false) => {
    const nextTier = resolveSemanticDetailLevel(zoomTierRef.current, scale, fitScaleRef.current)
    zoomTierRef.current = nextTier
    if (mapRef.current && mapRef.current.dataset.zoomTier !== String(nextTier)) {
      mapRef.current.dataset.zoomTier = String(nextTier)
    }
    if (commitState) {
      setZoomTier(prev => (prev === nextTier ? prev : nextTier))
    }
  }, [])

  const applySceneTransformImmediate = useCallback(() => {
    if (rafRef.current !== null) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      const latest = cameraRef.current
      if (sceneRef.current) {
        positionScene(sceneRef.current, latest, false)
      }
      if (zoomLabelRef.current) {
        zoomLabelRef.current.textContent = `${Math.round(latest.scale * 100)}%`
      }
      syncZoomTier(latest.scale)
    })
  }, [syncZoomTier])

  useEffect(() => () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (wheelCommitTimerRef.current !== null) {
      window.clearTimeout(wheelCommitTimerRef.current)
      wheelCommitTimerRef.current = null
    }
  }, [])

  const beginPinchFromPointers = useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport || pointersRef.current.size < 2) return
    const values = [...pointersRef.current.values()]
    const p1 = values[0]!
    const p2 = values[1]!
    const bounds = viewport.getBoundingClientRect()
    const midX = (p1.x + p2.x) / 2 - bounds.left
    const midY = (p1.y + p2.y) / 2 - bounds.top
    const cam = cameraRef.current
    pinchRef.current = {
      startDist: Math.max(12, Math.hypot(p1.x - p2.x, p1.y - p2.y)),
      startScale: cam.scale,
      worldMidX: (midX - cam.x) / cam.scale,
      worldMidY: (midY - cam.y) / cam.scale,
    }
  }, [])

  const layout = useMemo(() => buildRoadmapMindmap(model, graph, {
    detailLevel: 2,
    expanded,
    collapsed,
    showEmptySectors,
    rootTitle: t('roadmap.lifeMap'),
  }), [model, graph, expanded, collapsed, showEmptySectors, locale])

  const layoutRef = useRef(layout)
  layoutRef.current = layout

  const selectedId = targetKey(selected)
  const selectedBox = selectedId ? layout.nodes.get(selectedId) : undefined

  const chain = useMemo(
    () => (selectedId && layout.nodes.has(selectedId) ? traceMindmapPath(selectedId, layout.edges) : null),
    [selectedId, layout],
  )

  const queueAnchor = useCallback((id: string | undefined, focal: Point, nextCamera: Camera) => {
    const currentLayout = layoutRef.current
    const { width, height } = sizeRef.current
    let anchorId: string | undefined
    if (id && currentLayout.nodes.has(id)) {
      const candidate = currentLayout.nodes.get(id)!
      const sx = nextCamera.x + (candidate.x + candidate.width / 2) * nextCamera.scale
      const sy = nextCamera.y + (candidate.y + candidate.height / 2) * nextCamera.scale
      if (sx >= 0 && sx <= width && sy >= 0 && sy <= height) {
        anchorId = id
      }
    }
    if (!anchorId) {
      let bestDist = Infinity
      for (const box of currentLayout.nodeList) {
        const sx = nextCamera.x + (box.x + box.width / 2) * nextCamera.scale
        const sy = nextCamera.y + (box.y + box.height / 2) * nextCamera.scale
        const dist = Math.hypot(sx - focal.x, sy - focal.y)
        if (dist < bestDist) {
          bestDist = dist
          anchorId = box.id
        }
      }
    }
    const box = anchorId ? currentLayout.nodes.get(anchorId) : undefined
    if (!box) return
    pendingAnchorRef.current = {
      id: box.id,
      screenX: nextCamera.x + box.x * nextCamera.scale,
      screenY: nextCamera.y + (box.y + box.height / 2) * nextCamera.scale,
    }
  }, [])

  // Keep the anchor node pinned at the exact same screen pixel whenever semantic zoom or expansion relayouts.
  useLayoutEffect(() => {
    const anchor = pendingAnchorRef.current
    if (anchor) {
      pendingAnchorRef.current = null
      const nextBox = layout.nodes.get(anchor.id)
      if (nextBox) {
        const cam = cameraRef.current
        const targetX = anchor.screenX - nextBox.x * cam.scale
        const targetY = anchor.screenY - (nextBox.y + nextBox.height / 2) * cam.scale
        if (Math.abs(targetX - cam.x) > 0.5 || Math.abs(targetY - cam.y) > 0.5) {
          const updated = { ...cam, x: targetX, y: targetY }
          cameraRef.current = updated
          setCamera(updated)
        }
      }
    }
    if (mapRef.current) {
      mapRef.current.dataset.zoomTier = String(zoomTierRef.current)
    }
    if (pointersRef.current.size === 2) {
      beginPinchFromPointers()
    }
  }, [layout, beginPinchFromPointers])

  useLayoutEffect(() => {
    if (sceneRef.current) positionScene(sceneRef.current, cameraRef.current, true)
  }, [camera, layout])

  // Observe viewport size and perform initial fit-all once measured.
  useEffect(() => {
    const element = viewportRef.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry || entry.contentRect.width <= 0 || entry.contentRect.height <= 0) return
      const nextSize = { width: entry.contentRect.width, height: entry.contentRect.height }
      setSize(nextSize)
      sizeRef.current = nextSize
      const currentLayout = layoutRef.current
      fitScaleRef.current = fitRectCamera(
        { x: 0, y: 0, width: currentLayout.width, height: currentLayout.height },
        nextSize.width,
        nextSize.height,
        28,
        1,
      ).scale
      if (!initializedRef.current) {
        initializedRef.current = true
        const fitted = fitRectCamera(
          { x: 0, y: 0, width: currentLayout.width, height: currentLayout.height },
          nextSize.width,
          nextSize.height,
          28,
          1,
        )
        fitScaleRef.current = fitted.scale
        cameraRef.current = fitted
        setCamera(fitted)
        syncZoomTier(fitted.scale, true)
      }
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [syncZoomTier])

  const applyZoom = useCallback((nextRawScale: number, focal: Point) => {
    const cam = cameraRef.current
    const targetScale = clampScale(nextRawScale)
    if (Math.abs(targetScale - cam.scale) < 0.001) return
    const worldX = (focal.x - cam.x) / cam.scale
    const worldY = (focal.y - cam.y) / cam.scale
    const nextCamera: Camera = {
      scale: targetScale,
      x: focal.x - worldX * targetScale,
      y: focal.y - worldY * targetScale,
    }
    cameraRef.current = nextCamera
    syncZoomTier(targetScale, true)
    setCamera(nextCamera)
  }, [syncZoomTier])

  const fitAll = useCallback(() => {
    const { width, height } = sizeRef.current
    const currentLayout = layoutRef.current
    const fitted = fitRectCamera(
      { x: 0, y: 0, width: currentLayout.width, height: currentLayout.height },
      width,
      height,
      28,
      1,
    )
    fitScaleRef.current = fitted.scale
    cameraRef.current = fitted
    setCamera(fitted)
    syncZoomTier(fitted.scale, true)
  }, [syncZoomTier])

  const focusRect = useCallback((rect: MindmapRect, maxScale = 1.05) => {
    const { width, height } = sizeRef.current
    const fitted = fitRectCamera(rect, width, height, 40, maxScale)
    cameraRef.current = fitted
    setCamera(fitted)
    syncZoomTier(fitted.scale, true)
  }, [syncZoomTier])

  const focusSector = useCallback((folderId: string) => {
    const rect = layoutRef.current.sectorBounds.get(folderId)
    if (!rect) {
      if (!showEmptySectors) {
        setShowEmptySectors(true)
      }
      return
    }
    focusRect(rect, 1.02)
  }, [focusRect, showEmptySectors])

  // Fly camera to requested folder when triggered from desktop sidebar.
  useEffect(() => {
    if (!focusFolderRequest || focusFolderRequest.serial === lastFocusSerialRef.current) return
    lastFocusSerialRef.current = focusFolderRequest.serial
    const rect = layoutRef.current.sectorBounds.get(focusFolderRequest.id)
    if (rect) {
      pendingFocusFolderRef.current = null
      focusRect(rect, 1.02)
      onSelect({ kind: 'folder', id: focusFolderRequest.id })
    } else {
      pendingFocusFolderRef.current = focusFolderRequest.id
      if (!showEmptySectors) setShowEmptySectors(true)
      onSelect({ kind: 'folder', id: focusFolderRequest.id })
    }
  }, [focusFolderRequest, focusRect, onSelect, showEmptySectors])

  useEffect(() => {
    const id = pendingFocusFolderRef.current
    if (!id) return
    const rect = layout.sectorBounds.get(id)
    if (rect) {
      pendingFocusFolderRef.current = null
      focusRect(rect, 1.02)
    }
  }, [layout, focusRect])

  // Non-passive wheel & multi-touch listeners so browsers never hijack zoom gestures.
  useEffect(() => {
    const element = viewportRef.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = element.getBoundingClientRect()
      const focal = { x: event.clientX - rect.left, y: event.clientY - rect.top }
      const cam = cameraRef.current
      const factor = Math.exp(-event.deltaY * 0.0018)
      const targetScale = clampScale(cam.scale * factor)
      if (Math.abs(targetScale - cam.scale) < 0.001) return
      const worldX = (focal.x - cam.x) / cam.scale
      const worldY = (focal.y - cam.y) / cam.scale
      cameraRef.current = {
        scale: targetScale,
        x: focal.x - worldX * targetScale,
        y: focal.y - worldY * targetScale,
      }
      applySceneTransformImmediate()
      if (wheelCommitTimerRef.current !== null) window.clearTimeout(wheelCommitTimerRef.current)
      wheelCommitTimerRef.current = window.setTimeout(() => {
        wheelCommitTimerRef.current = null
        setCamera(cameraRef.current)
        syncZoomTier(cameraRef.current.scale, true)
      }, 120)
    }
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length >= 2) event.preventDefault()
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    element.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => {
      element.removeEventListener('wheel', onWheel)
      element.removeEventListener('touchmove', onTouchMove)
    }
  }, [applySceneTransformImmediate, syncZoomTier])

  const jumpToLod = useCallback((targetLod: MindmapDetailLevel) => {
    if (targetLod === 0) {
      fitAll()
      return
    }
    const { lod1Enter, lod2Enter } = computeLodThresholds(fitScaleRef.current)
    const targetScale = targetLod === 1
      ? Math.min(1.2, Math.max(lod1Enter * 1.18, 0.52))
      : Math.min(1.65, Math.max(lod2Enter * 1.22, 0.95))
    const { width, height } = sizeRef.current
    const focal = { x: width / 2, y: height / 2 }
    const cam = cameraRef.current
    const currentLayout = layoutRef.current
    let worldX = (focal.x - cam.x) / cam.scale
    let worldY = (focal.y - cam.y) / cam.scale
    if (selectedBox) {
      const target = selectedBox.kind === 'project'
        ? (currentLayout.projectClusters.find(c => c.projectId === selectedBox.id) ?? selectedBox)
        : selectedBox
      worldX = target.x + target.width / 2
      worldY = target.y + target.height / 2
    } else if (zoomTierRef.current === 0) {
      const firstTarget = currentLayout.projectClusters[0] ?? currentLayout.sectorLanes[0]
      if (firstTarget) {
        worldX = firstTarget.x + firstTarget.width / 2
        worldY = firstTarget.y + firstTarget.height / 2
      }
    }
    const nextCamera: Camera = {
      scale: targetScale,
      x: width / 2 - worldX * targetScale,
      y: height / 2 - worldY * targetScale,
    }
    cameraRef.current = nextCamera
    zoomTierRef.current = targetLod
    if (mapRef.current) mapRef.current.dataset.zoomTier = String(targetLod)
    setZoomTier(targetLod)
    setCamera(nextCamera)
  }, [fitAll, selectedBox])

  const toggleExpand = useCallback((box: MindmapBox) => {
    const focal = { x: sizeRef.current.width / 2, y: sizeRef.current.height / 2 }
    queueAnchor(box.id, focal, cameraRef.current)
    if (box.isExpanded) {
      setExpanded(prev => {
        const next = new Set(prev)
        next.delete(box.id)
        return next
      })
      setCollapsed(prev => new Set(prev).add(box.id))
    } else {
      setCollapsed(prev => {
        const next = new Set(prev)
        next.delete(box.id)
        return next
      })
      setExpanded(prev => new Set(prev).add(box.id))
    }
  }, [queueAnchor])

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (pointersRef.current.size >= 2) return
    // Do not start single-finger drag from expand/collapse buttons.
    if (pointersRef.current.size === 0 && (event.target as Element).closest('[data-road-toggle]')) return
    const point = { x: event.clientX, y: event.clientY }
    if (pointersRef.current.size === 0) {
      suppressClickRef.current = false
      dragStartRef.current = {
        pointerId: event.pointerId,
        point,
        origin: { x: cameraRef.current.x, y: cameraRef.current.y },
        moved: false,
      }
    }
    pointersRef.current.set(event.pointerId, point)
    if (pointersRef.current.size === 2) {
      dragStartRef.current = null
      suppressClickRef.current = true
      beginPinchFromPointers()
    }
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!pointersRef.current.has(event.pointerId)) return
    const nextPoint = { x: event.clientX, y: event.clientY }
    pointersRef.current.set(event.pointerId, nextPoint)

    if (pointersRef.current.size === 2) {
      if (!pinchRef.current) beginPinchFromPointers()
      const pinch = pinchRef.current
      if (!pinch) return
      const values = [...pointersRef.current.values()]
      const p1 = values[0]!
      const p2 = values[1]!
      const dist = Math.max(12, Math.hypot(p1.x - p2.x, p1.y - p2.y))
      const bounds = event.currentTarget.getBoundingClientRect()
      const mid = {
        x: (p1.x + p2.x) / 2 - bounds.left,
        y: (p1.y + p2.y) / 2 - bounds.top,
      }
      const nextScale = clampScale(pinch.startScale * (dist / pinch.startDist))
      const nextCamera: Camera = {
        scale: nextScale,
        x: mid.x - pinch.worldMidX * nextScale,
        y: mid.y - pinch.worldMidY * nextScale,
      }
      cameraRef.current = nextCamera
      applySceneTransformImmediate()
      return
    }

    const drag = dragStartRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const dx = nextPoint.x - drag.point.x
    const dy = nextPoint.y - drag.point.y
    if (!drag.moved && Math.hypot(dx, dy) < PAN_THRESHOLD) return
    if (!drag.moved) {
      drag.moved = true
      suppressClickRef.current = true
      if (event.pointerType === 'mouse') {
        event.currentTarget.setPointerCapture(event.pointerId)
      }
    }
    const updated = { ...cameraRef.current, x: drag.origin.x + dx, y: drag.origin.y + dy }
    cameraRef.current = updated
    applySceneTransformImmediate()
  }

  function handlePointerUp(event: PointerEvent<HTMLDivElement>) {
    if (!pointersRef.current.has(event.pointerId)) return
    pointersRef.current.delete(event.pointerId)
    if (pointersRef.current.size === 1) {
      pinchRef.current = null
      const [remainingId, remainingPoint] = [...pointersRef.current.entries()][0]!
      dragStartRef.current = {
        pointerId: remainingId,
        point: remainingPoint,
        origin: { x: cameraRef.current.x, y: cameraRef.current.y },
        moved: true,
      }
      return
    }
    pinchRef.current = null
    if (dragStartRef.current?.pointerId === event.pointerId || pointersRef.current.size === 0) {
      dragStartRef.current = null
      setCamera(cameraRef.current)
      syncZoomTier(cameraRef.current.scale, true)
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const panStep = 64
    const movement: Record<string, [number, number]> = {
      ArrowLeft: [panStep, 0],
      ArrowRight: [-panStep, 0],
      ArrowUp: [0, panStep],
      ArrowDown: [0, -panStep],
    }
    const move = movement[event.key]
    if (move) {
      event.preventDefault()
      const updated = { ...cameraRef.current, x: cameraRef.current.x + move[0], y: cameraRef.current.y + move[1] }
      cameraRef.current = updated
      setCamera(updated)
      return
    }
    const center = { x: sizeRef.current.width / 2, y: sizeRef.current.height / 2 }
    if (event.key === '+' || event.key === '=') {
      event.preventDefault()
      applyZoom(cameraRef.current.scale * 1.25, center)
    } else if (event.key === '-') {
      event.preventDefault()
      applyZoom(cameraRef.current.scale * 0.8, center)
    } else if (event.key === 'Home' || event.key === '0') {
      event.preventDefault()
      fitAll()
    }
  }

  const targetForBox = (box: MindmapBox): RoadmapTarget => {
    if (box.kind === 'root') return { kind: 'root' }
    if (box.kind === 'folder' && box.group) return { kind: 'folder', id: box.group.id }
    if (box.kind === 'vision' && box.group) return { kind: 'vision', id: box.group.id }
    return { kind: 'node', id: box.id }
  }

  const emptyCount = model.allFolders.filter(group => !group.hasContent).length
  const totalActiveProjects = model.projects.length
  const totalGoals = model.roots.length

  const selectedMeta = selectedBox
    ? selectedBox.node
      ? resolveRoadmapStatus(selectedBox.node).label
      : selectedBox.kind === 'vision' && selectedBox.group?.score != null
        ? `${selectedBox.group.score}/10`
        : selectedBox.kind === 'folder' && selectedBox.group
          ? formatPlural(selectedBox.group.projects.length, 'projects', locale)
          : undefined
    : undefined

  return (
    <div ref={mapRef} className="road-map" data-zoom-tier={zoomTier}>
      <div
        ref={viewportRef}
        className="road-map-viewport"
        tabIndex={0}
        aria-label={t('roadmap.mapControls')}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onLostPointerCapture={event => {
          if (event.pointerType === 'mouse') handlePointerUp(event)
        }}
        onPointerLeave={event => {
          if (event.pointerType === 'mouse' && !event.currentTarget.hasPointerCapture(event.pointerId)) {
            handlePointerUp(event)
          }
        }}
        onClickCapture={event => {
          if (suppressClickRef.current && event.detail > 0) {
            event.stopPropagation()
            suppressClickRef.current = false
          }
        }}
        onKeyDown={handleKeyDown}
      >
        <div
          ref={sceneRef}
          className="road-map-scene"
          style={{ width: layout.width, height: layout.height }}
        >
          {layout.sectorLanes.map(lane => (
            <div
              key={lane.id}
              className="road-mm-sector-lane"
              style={
                {
                  left: lane.x,
                  top: lane.y,
                  width: lane.width,
                  height: lane.height,
                  '--sector-accent': lane.color,
                } as React.CSSProperties
              }
              aria-hidden="true"
            />
          ))}
          {layout.projectClusters.filter(cluster => cluster.expanded).map(cluster => (
            <div
              key={cluster.id}
              className="road-mm-project-cluster"
              data-depth="1"
              data-dimmed={chain !== null && !chain.relatedNodes.has(cluster.projectId) || undefined}
              style={
                {
                  left: cluster.x,
                  top: cluster.y,
                  width: cluster.width,
                  height: cluster.height,
                  '--node-accent': cluster.color,
                } as React.CSSProperties
              }
              aria-hidden="true"
            />
          ))}
          <svg width={layout.width} height={layout.height} aria-hidden="true" className="road-map-links">
            <defs>
              <marker id={markerId} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
                <path d="M0.5 0.5L6.5 3.5L0.5 6.5" fill="none" stroke="var(--ds-warning)" strokeWidth="1.4" />
              </marker>
            </defs>
            {layout.edges.map(edge => {
              const from = layout.nodes.get(edge.from)
              const to = layout.nodes.get(edge.to)
              if (!from || !to) return null
              const dimmed = chain !== null && !chain.relatedEdges.has(edge.id)
              const hasArrow = edge.kind === 'dependency' || edge.kind === 'cross'
              return (
                <path
                  key={edge.id}
                  d={mindmapEdgePath(from, to, edge.kind)}
                  className={`road-edge road-edge-${edge.kind}`}
                  data-depth={edgeDepth(edge, from, to)}
                  style={{ stroke: edge.color }}
                  data-dimmed={dimmed || undefined}
                  markerEnd={hasArrow ? `url(#${markerId})` : undefined}
                />
              )
            })}
          </svg>

          {layout.nodeList.map(box => {
            const isSelected = selectedId === box.id
            const dimmed = chain !== null && !chain.relatedNodes.has(box.id)
            const status = box.node ? resolveRoadmapStatus(box.node) : undefined
            const late = Boolean(
              box.node?.project &&
              (model.goalsByProject.get(box.id) ?? []).some(goal => deadlineGap(goal, box.node!) > 0),
            )
            const progress = box.node?.progress ?? null

            const handleClick = () => onSelect(targetForBox(box))
            const handleDoubleClick = () => {
              if (box.kind === 'folder' && box.group) {
                focusSector(box.group.id)
              } else if (box.kind === 'project') {
                const cluster = box.isExpanded
                  ? layout.projectClusters.find(c => c.projectId === box.id)
                  : undefined
                if (cluster) {
                  focusRect({ x: cluster.x - 36, y: cluster.y - 36, width: cluster.width + 72, height: cluster.height + 72 }, 1.35)
                } else {
                  focusRect({ x: box.x - 40, y: box.y - 30, width: box.width + 80, height: box.height + 60 }, 1.25)
                }
              } else if (box.kind === 'vision') {
                focusRect({ x: box.x - 40, y: box.y - 30, width: box.width + 80, height: box.height + 60 }, 1.25)
              } else if (box.node?.task) {
                onOpenDetails(targetForBox(box))
              }
            }

            return (
              <div
                key={box.id}
                className="road-mm-node-wrap"
                data-depth={nodeDepth(box.kind)}
                style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
                data-dimmed={dimmed || undefined}
              >
                <button
                  type="button"
                  className="road-mm-node"
                  data-kind={box.kind}
                  data-tone={status?.tone}
                  data-late={late || undefined}
                  data-expandable={box.canExpand ? 'true' : undefined}
                  aria-pressed={isSelected}
                  style={{ '--node-accent': box.color } as React.CSSProperties}
                  title={box.title || undefined}
                  onClick={handleClick}
                  onDoubleClick={handleDoubleClick}
                >
                  {box.kind === 'root' && (
                    <>
                      <span className="road-mm-title road-mm-display">{box.title}</span>
                      <span className="road-mm-meta-row">
                        {model.averageScore !== null && (
                          <span
                            className="road-score-pill ds-num"
                            style={{ background: scoreColor(model.averageScore), color: scoreInkColor(model.averageScore) }}
                          >
                            {model.averageScore}/10
                          </span>
                        )}
                        <span className="road-mm-meta ds-num">
                          {formatPlural(totalActiveProjects, 'projects', locale)}
                          {totalGoals > 0 ? ` · ${formatPlural(totalGoals, 'goals', locale)}` : ''}
                        </span>
                      </span>
                    </>
                  )}

                  {box.kind === 'folder' && box.group && (
                    <>
                      <span className="road-mm-head">
                        <span className="road-mm-title road-mm-display">{box.title}</span>
                        {box.group.score !== null && (
                          <span
                            className="road-score-pill ds-num"
                            style={{ background: scoreColor(box.group.score), color: scoreInkColor(box.group.score) }}
                          >
                            {box.group.score}
                          </span>
                        )}
                      </span>
                      <span className="road-mm-meta road-mm-tier1 ds-num">
                        {formatPlural(box.group.projects.length, 'projects', locale)}
                        {box.group.goals.length > 0 ? ` · ${formatPlural(box.group.goals.length, 'goals', locale)}` : ''}
                      </span>
                    </>
                  )}

                  {box.kind === 'project' && box.node && (
                    <>
                      <span className="road-mm-title">{box.title}</span>
                      <span className="road-mm-meta-row road-mm-tier1">
                        <span className="road-mm-status" data-tone={status?.tone}>
                          {status?.tone === 'done' && <DsIcon name="check" size={13} />}
                          {status?.tone === 'blocked' && <DsIcon name="lock" size={13} />}
                          {status?.tone === 'queued' && <DsIcon name="clock" size={13} />}
                          {status?.tone === 'frozen' && <DsIcon name="snowflake" size={14} />}
                          <span>{status?.tone === 'blocked' ? t('mission.state.locked') : status?.label}</span>
                        </span>
                        {box.node.deadline && (
                          <span className="road-mm-date ds-num" data-late={late || undefined}>
                            {roadmapDate(box.node.deadline, locale, true)}
                          </span>
                        )}
                      </span>
                      {box.node.nextTask && (
                        <span className="road-mm-next-preview road-mm-tier2">
                          {box.node.nextTask.title}
                        </span>
                      )}
                      {progress !== null && (
                        <span className="road-mm-progress" aria-hidden="true">
                          <span style={{ width: `${Math.round(progress * 100)}%`, background: box.color }} />
                        </span>
                      )}
                    </>
                  )}

                  {box.kind === 'goal' && box.node && (
                    <>
                      <span className="road-mm-head">
                        <DsIcon name="goals" size={15} />
                        <span className="road-mm-title">{box.title}</span>
                      </span>
                      <span className="road-mm-meta-row road-mm-tier1">
                        <span className="road-mm-meta ds-num">{status?.label}</span>
                        {box.node.deadline && (
                          <span className="road-mm-date ds-num">{roadmapDate(box.node.deadline, locale, true)}</span>
                        )}
                      </span>
                      {progress !== null && (
                        <span className="road-mm-progress" aria-hidden="true">
                          <span style={{ width: `${Math.round(progress * 100)}%`, background: 'var(--road-goal)' }} />
                        </span>
                      )}
                    </>
                  )}

                  {box.kind === 'stage' && box.node && (
                    <>
                      <span className="road-mm-head">
                        <span className="road-mm-state-dot" data-tone={status?.tone}>
                          <DsIcon name={status?.tone === 'done' ? 'check' : status?.tone === 'blocked' ? 'lock' : 'clock'} size={13} />
                        </span>
                        <span className="road-mm-title">{box.title}</span>
                      </span>
                      <span className="road-mm-meta road-mm-tier1 ds-num">{box.node.summary ?? status?.label}</span>
                    </>
                  )}

                  {box.kind === 'task' && box.node && (
                    <span className="road-mm-head">
                      <span className="road-mm-state-dot" data-tone={status?.tone}>
                        <DsIcon name={status?.tone === 'done' ? 'check' : status?.tone === 'blocked' ? 'lock' : 'clock'} size={12} />
                      </span>
                      <span className="road-mm-title">{box.title}</span>
                      {box.node.task && (
                        <span className="road-mm-date ds-num">{box.node.task.defaultDurationMinutes}′</span>
                      )}
                    </span>
                  )}

                  {box.kind === 'vision' && box.group && (
                    <>
                      <span className="road-mm-vision-head">
                        <span className="road-mm-vision-badge ds-num">10/10</span>
                        {box.group.score !== null && (
                          <span className="road-mm-meta ds-num">{box.group.score}/10</span>
                        )}
                      </span>
                      <span className={`road-mm-vision-text ${!box.title ? 'is-empty' : ''}`}>
                        {box.title || t('roadmap.visionEmpty')}
                      </span>
                    </>
                  )}
                </button>

                {box.canExpand && (
                  <button
                    type="button"
                    data-road-toggle={box.id}
                    className="road-mm-toggle ds-num"
                    aria-expanded={box.isExpanded}
                    aria-label={t(box.isExpanded ? 'common.collapseContents' : 'common.expandContents', { title: box.title })}
                    onClick={event => {
                      event.stopPropagation()
                      toggleExpand(box)
                    }}
                  >
                    {box.isExpanded ? '−' : `+${box.childCount}`}
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* Floating XMind bottom HUD */}
      <div className="road-map-hud" role="toolbar" aria-label={t('roadmap.mapControls')}>
        <div className="road-hud-group">
          <DsIconButton
            variant="subtle"
            aria-label={t('projects.mission.zoomOut')}
            onClick={() => applyZoom(cameraRef.current.scale * 0.8, { x: sizeRef.current.width / 2, y: sizeRef.current.height / 2 })}
          >
            <span aria-hidden="true">−</span>
          </DsIconButton>
          <button ref={zoomLabelRef} type="button" className="road-hud-zoom ds-num" onClick={fitAll} title={t('projects.mission.fit')}>
            {Math.round(camera.scale * 100)}%
          </button>
          <DsIconButton
            variant="subtle"
            aria-label={t('projects.mission.zoomIn')}
            onClick={() => applyZoom(cameraRef.current.scale * 1.25, { x: sizeRef.current.width / 2, y: sizeRef.current.height / 2 })}
          >
            <DsIcon name="plus" size={16} />
          </DsIconButton>
        </div>

        <DsSegmented<`${MindmapDetailLevel}`>
          ariaLabel={t('roadmap.detailLevel')}
          value={`${zoomTier}`}
          options={[
            { value: '0', label: t('roadmap.lod.overview') },
            { value: '1', label: t('roadmap.lod.stages') },
            { value: '2', label: t('roadmap.lod.tasks') },
          ]}
          onChange={value => jumpToLod(Number(value) as MindmapDetailLevel)}
        />

        {emptyCount > 0 && (
          <DsButton
            variant={showEmptySectors ? 'primary' : 'secondary'}
            className="road-hud-sectors"
            onClick={() => setShowEmptySectors(prev => !prev)}
          >
            {showEmptySectors ? t('roadmap.activeSectorsOnly') : t('roadmap.showAllSectors')}
          </DsButton>
        )}
      </div>

      {/* Mobile selection pill: keeps the map visible until the user taps Details */}
      {!desktop && selected && selectedBox && (
        <div className="road-map-selection" aria-live="polite">
          <div className="road-map-selection-info">
            <strong>{selectedBox.kind === 'vision' ? `${t('roadmap.visionTitle')} · ${selectedBox.group?.title ?? ''}` : selectedBox.title}</strong>
            {selectedMeta && <span className="ds-t-meta">{selectedMeta}</span>}
          </div>
          <div className="road-map-selection-actions">
            {selectedBox.node?.nextTask && (
              <DsPrimaryButton onClick={() => onSchedule(selectedBox.node!.nextTask!.id)}>
                {t('schedule.plan')}
              </DsPrimaryButton>
            )}
            <DsButton variant="secondary" onClick={() => onOpenDetails(selected)}>
              {t('projects.mission.details')}
            </DsButton>
          </div>
        </div>
      )}
    </div>
  )
}
