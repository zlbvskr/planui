import { isProjectPaused, type RoadmapFolderGroup, type RoadmapGraph, type RoadmapModel, type RoadmapNode } from './model'

export type MindmapDetailLevel = 0 | 1 | 2
export type MindmapNodeKind = 'root' | 'folder' | 'project' | 'goal' | 'vision'
export type MindmapEdgeKind = 'trunk' | 'branch' | 'goal' | 'vision' | 'dependency' | 'cross'

export type MindmapCardStage = {
  node: RoadmapNode
  tasks: RoadmapNode[]
  showTasks: boolean
}

export type MindmapProjectContents = {
  stages: MindmapCardStage[]
  directTasks: RoadmapNode[]
}

export type MindmapBox = {
  id: string
  kind: MindmapNodeKind
  title: string
  color: string
  x: number
  y: number
  width: number
  height: number
  sectorId: string
  node?: RoadmapNode
  group?: RoadmapFolderGroup
  projectContents?: MindmapProjectContents
  childCount: number
  isExpanded: boolean
  canExpand: boolean
  detailLevel: MindmapDetailLevel
}

export type MindmapEdge = {
  id: string
  from: string
  to: string
  color: string
  kind: MindmapEdgeKind
}

export type MindmapRect = { x: number; y: number; width: number; height: number }

export type MindmapSectorLane = {
  id: string
  sectorId: string
  title: string
  color: string
  x: number
  y: number
  width: number
  height: number
}

export type MindmapLayoutOptions = {
  detailLevel: MindmapDetailLevel
  expanded: ReadonlySet<string>
  collapsed: ReadonlySet<string>
  showEmptySectors: boolean
  rootTitle: string
}

export type MindmapLayout = {
  nodes: Map<string, MindmapBox>
  nodeList: MindmapBox[]
  edges: MindmapEdge[]
  sectorBounds: Map<string, MindmapRect>
  sectorLanes: MindmapSectorLane[]
  ownerProject: Map<string, string>
  width: number
  height: number
}

export function computeLodThresholds(fitScale: number): {
  lod1Enter: number
  lod1Exit: number
  lod2Enter: number
  lod2Exit: number
} {
  const base = Math.max(0.12, Math.min(0.85, fitScale))
  const lod1Enter = Math.min(0.72, Math.max(0.24, base * 1.35))
  const lod1Exit = lod1Enter * 0.86
  const lod2Enter = Math.min(1.06, Math.max(0.42, base * 1.95))
  const lod2Exit = lod2Enter * 0.88
  return { lod1Enter, lod1Exit, lod2Enter, lod2Exit }
}

export function resolveSemanticDetailLevel(
  current: MindmapDetailLevel,
  scale: number,
  fitScale: number,
): MindmapDetailLevel {
  const { lod1Enter, lod1Exit, lod2Enter, lod2Exit } = computeLodThresholds(fitScale)
  if (scale >= lod2Enter) return 2
  if (scale <= lod1Exit) return 0
  if (current === 0) return scale >= lod1Enter ? 1 : 0
  if (current === 2) return scale <= lod2Exit ? 1 : 2
  return 1
}

const MARGIN = 52
const LANE_PAD_X = 20
const LANE_PAD_Y = 18
const ROOT_W = 300
const ROOT_H = 132
const SECTOR_W = 304
const SECTOR_H = 112
const PROJECT_W = 296
const PROJECT_COLLAPSED_H = 98
const PROJECT_PAUSED_H = 78
const GOAL_W = 236
const GOAL_H = 84
const VISION_W = 276

const TRUNK_GAP = 80
const BRANCH_GAP = 64
const COL_GAP = 56
const GOAL_GAP = 56
const VISION_GAP = 58
const ITEM_GAP = 16
const GROUP_GAP = 28
const LANE_GAP = 52

/** Condense strongly connected components so topological layering always stays monotonic left-to-right. */
function computeLayers(ids: readonly string[], edges: readonly { from: string; to: string }[]): Map<string, number> {
  const uniqueIds = [...new Set(ids)]
  const outgoing = new Map(uniqueIds.map(id => [id, new Set<string>()]))
  for (const edge of edges) {
    if (edge.from !== edge.to && outgoing.has(edge.from) && outgoing.has(edge.to)) {
      outgoing.get(edge.from)!.add(edge.to)
    }
  }
  const indexMap = new Map<string, number>()
  const lowLink = new Map<string, number>()
  const onStack = new Set<string>()
  const stack: string[] = []
  const components: string[][] = []

  function strongConnect(id: string) {
    const idx = indexMap.size
    indexMap.set(id, idx)
    lowLink.set(id, idx)
    stack.push(id)
    onStack.add(id)
    for (const next of outgoing.get(id)!) {
      if (!indexMap.has(next)) {
        strongConnect(next)
        lowLink.set(id, Math.min(lowLink.get(id)!, lowLink.get(next)!))
      } else if (onStack.has(next)) {
        lowLink.set(id, Math.min(lowLink.get(id)!, indexMap.get(next)!))
      }
    }
    if (lowLink.get(id) !== idx) return
    const comp: string[] = []
    while (true) {
      const member = stack.pop()!
      onStack.delete(member)
      comp.push(member)
      if (member === id) break
    }
    components.push(comp)
  }

  for (const id of uniqueIds) {
    if (!indexMap.has(id)) strongConnect(id)
  }

  const compOf = new Map<string, number>()
  components.forEach((comp, i) => {
    for (const id of comp) compOf.set(id, i)
  })
  const compLayer = new Array<number>(components.length).fill(0)
  // Tarjan emits sinks first, so reverse iteration processes sources before targets.
  for (let i = components.length - 1; i >= 0; i--) {
    for (const member of components[i]!) {
      for (const next of outgoing.get(member)!) {
        const nextComp = compOf.get(next)!
        if (nextComp !== i) {
          compLayer[nextComp] = Math.max(compLayer[nextComp]!, compLayer[i]! + 1)
        }
      }
    }
  }
  const result = new Map<string, number>()
  for (const id of uniqueIds) result.set(id, compLayer[compOf.get(id)!]!)
  return result
}

type ProjectCard = {
  project: RoadmapNode
  height: number
  isExpanded: boolean
  canExpand: boolean
  projectContents?: MindmapProjectContents
}

function estimateLines(text: string, charsPerLine: number, maxLines = 2): number {
  const trimmed = text.trim()
  if (!trimmed) return 1
  return trimmed.length <= charsPerLine ? 1 : Math.min(maxLines, Math.ceil(trimmed.length / charsPerLine))
}

function measureProjectCardHeight(
  project: RoadmapNode,
  paused: boolean,
  contents: MindmapProjectContents | undefined,
): number {
  if (!contents) return paused ? PROJECT_PAUSED_H : PROJECT_COLLAPSED_H

  const headerHeight = 22 + estimateLines(project.title, 22, 2) * 19 + 4 + 18 + (project.progress !== null ? 4 : 0)
  let bodyHeight = 18

  contents.stages.forEach((stage, index) => {
    if (index > 0) bodyHeight += 8
    bodyHeight += 10 + estimateLines(stage.node.title, stage.node.learningLevel ? 18 : 20, 2) * 17
    if (stage.showTasks && stage.tasks.length > 0) {
      bodyHeight += 4
      for (const task of stage.tasks) {
        bodyHeight += 8 + estimateLines(task.title, 21, 2) * 16
      }
      bodyHeight += (stage.tasks.length - 1) * 2
    }
  })

  if (contents.directTasks.length > 0) {
    if (contents.stages.length > 0) bodyHeight += 8
    for (const task of contents.directTasks) {
      bodyHeight += 8 + estimateLines(task.title, 23, 2) * 16
    }
    bodyHeight += (contents.directTasks.length - 1) * 2
  }

  // Bottom safety buffer keeps the final row clear across different OS font metrics.
  return headerHeight + bodyHeight + 10
}

function visionHeight(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 96
  return Math.min(168, Math.max(96, 56 + Math.ceil(trimmed.length / 26) * 20))
}

export function buildRoadmapMindmap(
  model: RoadmapModel,
  graph: RoadmapGraph,
  options: MindmapLayoutOptions,
): MindmapLayout {
  const { detailLevel, expanded, collapsed, showEmptySectors, rootTitle } = options
  const nodes = new Map<string, MindmapBox>()
  const edges: MindmapEdge[] = []
  const edgeKeys = new Set<string>()
  const sectorBounds = new Map<string, MindmapRect>()
  const sectorLanes: MindmapSectorLane[] = []
  const ownerProject = new Map<string, string>()

  const isSectorOpen = (id: string) => {
    if (collapsed.has(id)) return false
    if (expanded.has(id)) return true
    return true
  }

  function addNode(box: MindmapBox) {
    nodes.set(box.id, box)
  }

  function addEdge(from: string, to: string, color: string, kind: MindmapEdgeKind) {
    if (from === to) return
    const key = `${from}->${to}`
    if (edgeKeys.has(key)) return
    edgeKeys.add(key)
    edges.push({ id: `${kind}:${key}`, from, to, color, kind })
  }

  const filteredFolders = model.allFolders.filter(group => showEmptySectors || group.hasContent)
  const visibleFolders = filteredFolders.length > 0 ? filteredFolders : model.allFolders

  // Map every stage/task/learning level to its owning project/course card for dependency projection and inner-card selection.
  const projectOfEntity = new Map<string, string>()
  for (const project of [...model.projects, ...model.learningTracks]) {
    projectOfEntity.set(project.id, project.id)
    for (const child of project.children) {
      projectOfEntity.set(child.id, project.id)
      ownerProject.set(child.id, project.id)
      if (child.stage) {
        for (const task of child.children) {
          projectOfEntity.set(task.id, project.id)
          ownerProject.set(task.id, project.id)
        }
      }
    }
  }

  function buildProjectCard(project: RoadmapNode): ProjectCard {
    const isCourse = Boolean(project.learningTrack)
    const paused = isProjectPaused(project)
    const stages = project.children.filter(child => child.kind === 'stages' || child.kind === 'learningLevels')
    const directTasks = isCourse ? [] : project.children.filter(child => child.kind === 'tasks')
    const canExpand = stages.length > 0 || directTasks.length > 0

    let isExpanded = false
    let showTasks = false
    if (canExpand && !collapsed.has(project.id)) {
      if (isCourse) {
        // Courses only ever expand to stages/levels — never individual topics.
        if (expanded.has(project.id) || detailLevel >= 1) {
          isExpanded = stages.length > 0
          showTasks = false
        }
      } else if (expanded.has(project.id)) {
        isExpanded = true
        showTasks = true
      } else if (!paused && detailLevel >= 1) {
        if (detailLevel === 1) {
          isExpanded = stages.length > 0
          showTasks = false
        } else {
          isExpanded = true
          showTasks = true
        }
      }
    }

    const projectContents: MindmapProjectContents | undefined = isExpanded
      ? {
          stages: stages.map(node => ({ node, tasks: showTasks ? node.children : [], showTasks })),
          directTasks: showTasks ? directTasks : [],
        }
      : undefined

    return {
      project,
      height: measureProjectCardHeight(project, paused, projectContents),
      isExpanded,
      canExpand,
      projectContents,
    }
  }

  const colSectorX = MARGIN + ROOT_W + TRUNK_GAP
  const workStartX = colSectorX + SECTOR_W + BRANCH_GAP
  const rootId = 'root'

  let laneTop = MARGIN
  let maxRight = colSectorX + SECTOR_W

  for (const group of visibleFolders) {
    const sectorNodeId = `folder:${group.id}`
    const sectorOpen = !group.hasContent || isSectorOpen(sectorNodeId)
    const color = group.color || '#A8A8AE'
    const showVision = Boolean(group.sphere)
    const visionId = `vision:${group.id}`
    const vHeight = showVision ? visionHeight(group.tenDescription) : 0

    let laneContentTop = laneTop
    let laneContentBottom = laneTop + SECTOR_H
    let sectorRight = colSectorX + SECTOR_W
    const visionSources: { id: string; kind: MindmapEdgeKind }[] = []

    const sectorWork = [...group.projects, ...group.learningTracks]
    if (sectorOpen && group.hasContent) {
      const sectorProjectIds = new Set(sectorWork.map(p => p.id))
      const projDeps: { from: string; to: string }[] = []
      const projDepSet = new Set<string>()
      for (const edge of graph.edges) {
        if (edge.kind === 'parent') continue
        const fromProj = projectOfEntity.get(edge.from.id)
        const toProj = projectOfEntity.get(edge.to.id)
        if (fromProj && toProj && fromProj !== toProj && sectorProjectIds.has(fromProj) && sectorProjectIds.has(toProj)) {
          const key = `${fromProj}->${toProj}`
          if (!projDepSet.has(key)) {
            projDepSet.add(key)
            projDeps.push({ from: fromProj, to: toProj })
          }
        }
      }

      const projLayerMap = computeLayers(sectorWork.map(p => p.id), projDeps)
      const projLayers: ProjectCard[][] = []
      for (const project of sectorWork) {
        const card = buildProjectCard(project)
        const layer = projLayerMap.get(project.id) ?? 0
        ;(projLayers[layer] ??= []).push(card)
      }

      const linkedGoals: RoadmapNode[] = []
      const standaloneGoals: RoadmapNode[] = []
      for (const goal of group.goals) {
        const linksHere = goal.children.some(child => sectorProjectIds.has(child.id))
        if (linksHere) linkedGoals.push(goal)
        else standaloneGoals.push(goal)
      }

      const projectsBandHeight = projLayers.reduce((max, layer) => {
        const h = layer.reduce((sum, c) => sum + c.height, 0) + Math.max(0, layer.length - 1) * GROUP_GAP
        return Math.max(max, h)
      }, 0)
      const linkedGoalsHeight = linkedGoals.length * GOAL_H + Math.max(0, linkedGoals.length - 1) * ITEM_GAP
      const mainBandHeight = Math.max(projectsBandHeight, linkedGoalsHeight)
      const standaloneBandHeight = standaloneGoals.length * GOAL_H + Math.max(0, standaloneGoals.length - 1) * ITEM_GAP

      const totalContentHeight =
        mainBandHeight +
        (mainBandHeight > 0 && standaloneBandHeight > 0 ? GROUP_GAP : 0) +
        standaloneBandHeight
      const laneHeight = Math.max(SECTOR_H, vHeight, totalContentHeight)
      laneContentTop = laneTop
      laneContentBottom = laneTop + laneHeight

      const mainBandTop = laneTop + (laneHeight - totalContentHeight) / 2
      const standaloneTop = mainBandTop + mainBandHeight + (mainBandHeight > 0 ? GROUP_GAP : 0)

      let cursorX = workStartX
      let projectsMaxRight = workStartX
      const hasOutgoingInSector = new Set(projDeps.map(dep => dep.from))
      const hasIncomingInSector = new Set(projDeps.map(dep => dep.to))
      const projectsFeedingGoal = new Set<string>()

      for (const layer of projLayers) {
        const layerH = layer.reduce((sum, c) => sum + c.height, 0) + Math.max(0, layer.length - 1) * GROUP_GAP
        let y = mainBandTop + (mainBandHeight - layerH) / 2

        for (const card of layer) {
          const p = card.project
          addNode({
            id: p.id,
            kind: 'project',
            title: p.title,
            color,
            x: cursorX,
            y,
            width: PROJECT_W,
            height: card.height,
            sectorId: group.id,
            node: p,
            group,
            projectContents: card.projectContents,
            childCount: p.children.length,
            isExpanded: card.isExpanded,
            canExpand: card.canExpand,
            detailLevel,
          })

          if (!hasIncomingInSector.has(p.id)) {
            addEdge(sectorNodeId, p.id, color, 'branch')
          }

          projectsMaxRight = Math.max(projectsMaxRight, cursorX + PROJECT_W)
          y += card.height + GROUP_GAP
        }
        cursorX += PROJECT_W + COL_GAP
      }

      for (const dep of projDeps) {
        addEdge(dep.from, dep.to, 'var(--ds-warning)', 'dependency')
      }

      sectorRight = Math.max(sectorRight, projectsMaxRight)

      if (linkedGoals.length > 0) {
        const goalX = sectorWork.length > 0 ? projectsMaxRight + GOAL_GAP : workStartX
        let gy = mainBandTop + (mainBandHeight - linkedGoalsHeight) / 2
        for (const goal of linkedGoals) {
          addNode({
            id: goal.id,
            kind: 'goal',
            title: goal.title,
            color: 'var(--road-goal)',
            x: goalX,
            y: gy,
            width: GOAL_W,
            height: GOAL_H,
            sectorId: group.id,
            node: goal,
            group,
            childCount: goal.children.length,
            isExpanded: false,
            canExpand: false,
            detailLevel,
          })
          for (const child of goal.children) {
            if (sectorProjectIds.has(child.id)) {
              projectsFeedingGoal.add(child.id)
              addEdge(child.id, goal.id, 'var(--road-goal)', 'goal')
            }
          }
          visionSources.push({ id: goal.id, kind: 'vision' })
          gy += GOAL_H + ITEM_GAP
        }
        sectorRight = Math.max(sectorRight, goalX + GOAL_W)
      }

      for (const project of sectorWork) {
        if (!hasOutgoingInSector.has(project.id) && !projectsFeedingGoal.has(project.id)) {
          visionSources.push({ id: project.id, kind: 'vision' })
        }
      }

      if (standaloneGoals.length > 0) {
        let sgy = standaloneTop
        for (const goal of standaloneGoals) {
          addNode({
            id: goal.id,
            kind: 'goal',
            title: goal.title,
            color: 'var(--road-goal)',
            x: workStartX,
            y: sgy,
            width: GOAL_W,
            height: GOAL_H,
            sectorId: group.id,
            node: goal,
            group,
            childCount: 0,
            isExpanded: false,
            canExpand: false,
            detailLevel,
          })
          addEdge(sectorNodeId, goal.id, 'var(--road-goal)', 'goal')
          visionSources.push({ id: goal.id, kind: 'vision' })
          sgy += GOAL_H + ITEM_GAP
        }
        sectorRight = Math.max(sectorRight, workStartX + GOAL_W)
      }
    } else {
      const laneHeight = Math.max(SECTOR_H, vHeight)
      laneContentTop = laneTop
      laneContentBottom = laneTop + laneHeight
    }

    const laneHeight = laneContentBottom - laneContentTop
    const sectorY = laneContentTop + (laneHeight - SECTOR_H) / 2
    addNode({
      id: sectorNodeId,
      kind: 'folder',
      title: group.title,
      color,
      x: colSectorX,
      y: sectorY,
      width: SECTOR_W,
      height: SECTOR_H,
      sectorId: group.id,
      group,
      childCount: sectorWork.length + group.goals.length,
      isExpanded: sectorOpen,
      canExpand: group.hasContent,
      detailLevel,
    })
    addEdge(rootId, sectorNodeId, color, 'trunk')

    if (showVision) {
      const visionX = sectorRight + VISION_GAP
      const visionY = laneContentTop + (laneHeight - vHeight) / 2
      addNode({
        id: visionId,
        kind: 'vision',
        title: group.tenDescription.trim(),
        color,
        x: visionX,
        y: visionY,
        width: VISION_W,
        height: vHeight,
        sectorId: group.id,
        group,
        childCount: 0,
        isExpanded: false,
        canExpand: false,
        detailLevel,
      })
      if (visionSources.length > 0 && sectorOpen) {
        for (const src of visionSources) {
          addEdge(src.id, visionId, color, 'vision')
        }
      } else {
        addEdge(sectorNodeId, visionId, color, 'vision')
      }
      sectorRight = visionX + VISION_W
    }

    const laneRect: MindmapRect = {
      x: colSectorX - LANE_PAD_X,
      y: laneContentTop - LANE_PAD_Y,
      width: sectorRight - colSectorX + LANE_PAD_X * 2,
      height: laneHeight + LANE_PAD_Y * 2,
    }
    sectorLanes.push({
      id: `lane:${group.id}`,
      sectorId: group.id,
      title: group.title,
      color,
      ...laneRect,
    })
    sectorBounds.set(group.id, laneRect)
    maxRight = Math.max(maxRight, sectorRight)
    laneTop = laneContentBottom + LANE_GAP
  }

  const totalHeight = Math.max(ROOT_H + MARGIN * 2, laneTop - LANE_GAP + MARGIN)
  const rootY = (totalHeight - ROOT_H) / 2
  addNode({
    id: rootId,
    kind: 'root',
    title: rootTitle,
    color: 'var(--road-active)',
    x: MARGIN,
    y: rootY,
    width: ROOT_W,
    height: ROOT_H,
    sectorId: rootId,
    childCount: visibleFolders.length,
    isExpanded: true,
    canExpand: false,
    detailLevel,
  })

  // Cross-sector / reverse residual dependency edges projected onto owning project cards.
  const resolveVisibleOwner = (id: string): string | undefined => {
    if (nodes.has(id)) return id
    const projectId = projectOfEntity.get(id)
    if (projectId && nodes.has(projectId)) return projectId
    return undefined
  }
  for (const edge of graph.edges) {
    if (edge.kind === 'parent') continue
    const fromId = resolveVisibleOwner(edge.from.id)
    const toId = resolveVisibleOwner(edge.to.id)
    if (!fromId || !toId || fromId === toId) continue
    const fromNode = nodes.get(fromId)!
    const toNode = nodes.get(toId)!
    if (fromNode.sectorId === toNode.sectorId && fromNode.x + fromNode.width <= toNode.x) {
      addEdge(fromId, toId, 'var(--ds-warning)', 'dependency')
    } else {
      addEdge(fromId, toId, 'var(--ds-warning)', 'cross')
    }
  }

  return {
    nodes,
    nodeList: [...nodes.values()],
    edges,
    sectorBounds,
    sectorLanes,
    ownerProject,
    width: maxRight + MARGIN + LANE_PAD_X,
    height: totalHeight + LANE_PAD_Y,
  }
}

export function mindmapEdgePath(from: MindmapBox, to: MindmapBox, kind: MindmapEdgeKind): string {
  const x1 = from.x + from.width
  const y1 = from.y + from.height / 2
  const x2 = to.x
  const y2 = to.y + to.height / 2

  if (kind === 'cross' && x2 < x1 + 8) {
    const startX = x1
    const endX = x2
    const bend = Math.max(44, Math.min(120, Math.abs(y2 - y1) * 0.25))
    return `M${startX} ${y1} C${startX + bend} ${y1} ${endX - bend} ${y2} ${endX} ${y2}`
  }

  const dx = Math.max(24, x2 - x1)
  const c1x = x1 + dx * 0.52
  const c2x = x2 - dx * 0.48
  return `M${x1} ${y1} C${c1x} ${y1} ${c2x} ${y2} ${x2} ${y2}`
}

export function traceMindmapPath(selectedId: string, edges: readonly MindmapEdge[]): {
  relatedNodes: Set<string>
  relatedEdges: Set<string>
} {
  const incoming = new Map<string, MindmapEdge[]>()
  const outgoing = new Map<string, MindmapEdge[]>()
  for (const edge of edges) {
    const inc = incoming.get(edge.to) ?? []
    inc.push(edge)
    incoming.set(edge.to, inc)
    const out = outgoing.get(edge.from) ?? []
    out.push(edge)
    outgoing.set(edge.from, out)
  }

  const relatedNodes = new Set<string>([selectedId])
  const relatedEdges = new Set<string>()

  const walk = (map: Map<string, MindmapEdge[]>, nextId: (e: MindmapEdge) => string) => {
    const seen = new Set<string>([selectedId])
    const queue = [selectedId]
    while (queue.length > 0) {
      const current = queue.shift()!
      for (const edge of map.get(current) ?? []) {
        const target = nextId(edge)
        relatedEdges.add(edge.id)
        if (!seen.has(target)) {
          seen.add(target)
          relatedNodes.add(target)
          queue.push(target)
        }
      }
    }
  }

  walk(incoming, e => e.from)
  walk(outgoing, e => e.to)
  return { relatedNodes, relatedEdges }
}
