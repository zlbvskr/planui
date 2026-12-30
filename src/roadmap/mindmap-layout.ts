import { isProjectPaused, type RoadmapFolderGroup, type RoadmapGraph, type RoadmapModel, type RoadmapNode } from './model'

export type MindmapDetailLevel = 0 | 1 | 2
export type MindmapNodeKind = 'root' | 'folder' | 'project' | 'goal' | 'stage' | 'task' | 'vision'
export type MindmapEdgeKind = 'trunk' | 'branch' | 'subbranch' | 'goal' | 'vision' | 'dependency' | 'cross'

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

export type MindmapProjectCluster = {
  id: string
  projectId: string
  sectorId: string
  color: string
  x: number
  y: number
  width: number
  height: number
  expanded: boolean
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
  projectClusters: MindmapProjectCluster[]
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
const CLUSTER_PAD = 14
const ROOT_W = 290
const ROOT_H = 136
const SECTOR_W = 304
const SECTOR_H = 112
const PROJECT_W = 248
const PROJECT_H = 98
const GOAL_W = 232
const GOAL_H = 84
const STAGE_W = 186
const STAGE_H = 64
const TASK_W = 166
const TASK_H = 52
const VISION_W = 276

const TRUNK_GAP = 84
const BRANCH_GAP = 64
const COL_GAP = 56
const SUB_GAP = 32
const TASK_GAP_X = 24
const GOAL_GAP = 58
const VISION_GAP = 60
const ITEM_GAP = 16
const TASK_ITEM_GAP = 8
const GROUP_GAP = 34
const LANE_GAP = 60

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

type PlacedSubItem = {
  id: string
  kind: 'stage' | 'task'
  node: RoadmapNode
  width: number
  height: number
  relX: number
  relY: number
  subItems: PlacedSubItem[]
  isExpanded: boolean
  canExpand: boolean
  childCount: number
}

type ProjectBlock = {
  project: RoadmapNode
  width: number
  height: number
  relY: number
  cardH: number
  isExpanded: boolean
  canExpand: boolean
  children: PlacedSubItem[]
  stageEdges: { from: string; to: string }[]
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
  const projectClusters: MindmapProjectCluster[] = []

  const isOpen = (id: string, defaultOpen: boolean) => {
    if (collapsed.has(id)) return false
    if (expanded.has(id)) return true
    return defaultOpen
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

  // Decide which sectors appear on the canvas.
  const filteredFolders = model.allFolders.filter(
    group => showEmptySectors || group.hasContent,
  )
  const visibleFolders = filteredFolders.length > 0 ? filteredFolders : model.allFolders

  // Map every stage/task to its owning project/stage for dependency projection.
  const projectOfEntity = new Map<string, string>()
  const stageOfTask = new Map<string, string>()
  for (const project of model.projects) {
    projectOfEntity.set(project.id, project.id)
    for (const child of project.children) {
      projectOfEntity.set(child.id, project.id)
      if (child.stage) {
        for (const task of child.children) {
          projectOfEntity.set(task.id, project.id)
          stageOfTask.set(task.id, child.id)
        }
      }
    }
  }

  const goalH = GOAL_H

  function buildProjectBlock(project: RoadmapNode): ProjectBlock {
    const paused = isProjectPaused(project)
    const projectH = paused ? 76 : PROJECT_H
    const canExpand = project.children.length > 0
    const open = canExpand && isOpen(project.id, !paused && detailLevel >= 1)
    if (!open) {
      return {
        project,
        width: PROJECT_W,
        height: projectH,
        relY: 0,
        cardH: projectH,
        isExpanded: false,
        canExpand,
        children: [],
        stageEdges: [],
      }
    }

    const stages = project.children.filter(child => child.kind === 'stages')
    const directTasks = project.children.filter(child => child.kind === 'tasks')
    const stageIds = new Set(stages.map(stage => stage.id))

    const stageEdges: { from: string; to: string }[] = []
    for (const edge of graph.edges) {
      if (edge.kind === 'parent') continue
      const fromStage = stageIds.has(edge.from.id) ? edge.from.id : stageOfTask.get(edge.from.id)
      const toStage = stageIds.has(edge.to.id) ? edge.to.id : stageOfTask.get(edge.to.id)
      if (fromStage && toStage && fromStage !== toStage && stageIds.has(fromStage) && stageIds.has(toStage)) {
        stageEdges.push({ from: fromStage, to: toStage })
      }
    }

    const stageLayerMap = computeLayers(stages.map(s => s.id), stageEdges)
    const layers: RoadmapNode[][] = []
    for (const stage of stages) {
      const layer = stageLayerMap.get(stage.id) ?? 0
      ;(layers[layer] ??= []).push(stage)
    }
    const maxLayers = Math.max(layers.length, directTasks.length > 0 ? 1 : 0)

    const measuredItems: PlacedSubItem[] = []
    let cursorX = PROJECT_W + SUB_GAP
    let maxSubH = 0

    for (let layerIdx = 0; layerIdx < maxLayers; layerIdx++) {
      const layerStages = layers[layerIdx] ?? []
      const layerDirectTasks = layerIdx === 0 ? directTasks : []
      const layerSubBlocks: PlacedSubItem[] = []
      let maxLayerW = 0

      for (const stage of layerStages) {
        const taskCount = stage.children.length
        const stageOpen = taskCount > 0 && isOpen(stage.id, detailLevel >= 2)
        if (!stageOpen) {
          layerSubBlocks.push({
            id: stage.id,
            kind: 'stage',
            node: stage,
            width: STAGE_W,
            height: STAGE_H,
            relX: cursorX,
            relY: 0,
            subItems: [],
            isExpanded: false,
            canExpand: taskCount > 0,
            childCount: taskCount,
          })
          maxLayerW = Math.max(maxLayerW, STAGE_W)
        } else {
          const tasksH = taskCount * TASK_H + Math.max(0, taskCount - 1) * TASK_ITEM_GAP
          const blockH = Math.max(STAGE_H, tasksH)
          const taskItems: PlacedSubItem[] = stage.children.map((task, tIdx) => ({
            id: task.id,
            kind: 'task',
            node: task,
            width: TASK_W,
            height: TASK_H,
            relX: cursorX + STAGE_W + TASK_GAP_X,
            relY: (blockH - tasksH) / 2 + tIdx * (TASK_H + TASK_ITEM_GAP),
            subItems: [],
            isExpanded: false,
            canExpand: false,
            childCount: 0,
          }))
          layerSubBlocks.push({
            id: stage.id,
            kind: 'stage',
            node: stage,
            width: STAGE_W + TASK_GAP_X + TASK_W,
            height: blockH,
            relX: cursorX,
            relY: 0,
            subItems: taskItems,
            isExpanded: true,
            canExpand: true,
            childCount: taskCount,
          })
          maxLayerW = Math.max(maxLayerW, STAGE_W + TASK_GAP_X + TASK_W)
        }
      }

      for (const task of layerDirectTasks) {
        layerSubBlocks.push({
          id: task.id,
          kind: 'task',
          node: task,
          width: TASK_W,
          height: TASK_H,
          relX: cursorX,
          relY: 0,
          subItems: [],
          isExpanded: false,
          canExpand: false,
          childCount: 0,
        })
        maxLayerW = Math.max(maxLayerW, TASK_W)
      }

      const layerH = layerSubBlocks.reduce((sum, item) => sum + item.height, 0) + Math.max(0, layerSubBlocks.length - 1) * ITEM_GAP
      maxSubH = Math.max(maxSubH, layerH)

      // Store temporary relative Y within this layer; re-centered against total block height below.
      let y = 0
      for (const item of layerSubBlocks) {
        const delta = y - item.relY
        item.relY = y
        for (const sub of item.subItems) sub.relY += delta
        y += item.height + ITEM_GAP
        measuredItems.push(item)
      }
      for (const item of layerSubBlocks) {
        item.relY -= layerH / 2
        for (const sub of item.subItems) sub.relY -= layerH / 2
      }

      cursorX += maxLayerW + SUB_GAP
    }

    const totalW = cursorX - SUB_GAP
    const totalH = Math.max(projectH, maxSubH)
    for (const item of measuredItems) {
      item.relY += totalH / 2
      for (const sub of item.subItems) sub.relY += totalH / 2
    }

    return {
      project,
      width: totalW + CLUSTER_PAD * 2,
      height: totalH + CLUSTER_PAD * 2,
      relY: CLUSTER_PAD + (totalH - projectH) / 2,
      cardH: projectH,
      isExpanded: true,
      canExpand: true,
      children: measuredItems,
      stageEdges,
    }
  }

  const colSectorX = MARGIN + ROOT_W + TRUNK_GAP
  const workStartX = colSectorX + SECTOR_W + BRANCH_GAP
  const rootId = 'root'

  let laneTop = MARGIN
  let maxRight = colSectorX + SECTOR_W

  for (const group of visibleFolders) {
    const sectorNodeId = `folder:${group.id}`
    const sectorOpen = !group.hasContent || isOpen(sectorNodeId, true)
    const color = group.color || '#A8A8AE'
    const showVision = Boolean(group.sphere)
    const visionId = `vision:${group.id}`
    const vHeight = showVision ? visionHeight(group.tenDescription) : 0

    let laneContentTop = laneTop
    let laneContentBottom = laneTop + SECTOR_H
    let sectorRight = colSectorX + SECTOR_W
    const visionSources: { id: string; kind: MindmapEdgeKind }[] = []

    if (sectorOpen && group.hasContent) {
      const sectorProjectIds = new Set(group.projects.map(p => p.id))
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

      const projLayerMap = computeLayers(group.projects.map(p => p.id), projDeps)
      const projLayers: ProjectBlock[][] = []
      const blockById = new Map<string, ProjectBlock>()
      for (const project of group.projects) {
        const block = buildProjectBlock(project)
        blockById.set(project.id, block)
        const layer = projLayerMap.get(project.id) ?? 0
        ;(projLayers[layer] ??= []).push(block)
      }

      // Split sector goals into linked (linked to >=1 visible project in this sector) vs standalone.
      const linkedGoals: RoadmapNode[] = []
      const standaloneGoals: RoadmapNode[] = []
      for (const goal of group.goals) {
        const linksHere = goal.children.some(child => sectorProjectIds.has(child.id))
        if (linksHere) linkedGoals.push(goal)
        else standaloneGoals.push(goal)
      }

      const projectsBandHeight = projLayers.reduce((max, layer) => {
        const h = layer.reduce((sum, b) => sum + b.height, 0) + Math.max(0, layer.length - 1) * GROUP_GAP
        return Math.max(max, h)
      }, 0)
      const linkedGoalsHeight = linkedGoals.length * goalH + Math.max(0, linkedGoals.length - 1) * ITEM_GAP
      const mainBandHeight = Math.max(projectsBandHeight, linkedGoalsHeight)
      const standaloneBandHeight = standaloneGoals.length * goalH + Math.max(0, standaloneGoals.length - 1) * ITEM_GAP

      const totalContentHeight =
        mainBandHeight +
        (mainBandHeight > 0 && standaloneBandHeight > 0 ? GROUP_GAP : 0) +
        standaloneBandHeight
      const laneHeight = Math.max(SECTOR_H, vHeight, totalContentHeight)
      laneContentTop = laneTop
      laneContentBottom = laneTop + laneHeight

      const mainBandTop = laneTop + (laneHeight - totalContentHeight) / 2
      const standaloneTop = mainBandTop + mainBandHeight + (mainBandHeight > 0 ? GROUP_GAP : 0)

      // Place projects layer-by-layer left to right.
      let cursorX = workStartX
      let projectsMaxRight = workStartX
      const hasOutgoingInSector = new Set(projDeps.map(dep => dep.from))
      const hasIncomingInSector = new Set(projDeps.map(dep => dep.to))
      const projectsFeedingGoal = new Set<string>()

      for (const layer of projLayers) {
        const layerH = layer.reduce((sum, b) => sum + b.height, 0) + Math.max(0, layer.length - 1) * GROUP_GAP
        let y = mainBandTop + (mainBandHeight - layerH) / 2
        let maxW = 0

        for (const block of layer) {
          const p = block.project
          const padX = block.isExpanded ? CLUSTER_PAD : 0
          const padY = block.isExpanded ? CLUSTER_PAD : 0
          const px = cursorX + padX
          const py = y + block.relY
          projectClusters.push({
            id: `cluster:${p.id}`,
            projectId: p.id,
            sectorId: group.id,
            color,
            x: cursorX,
            y,
            width: block.width,
            height: block.height,
            expanded: block.isExpanded,
          })
          addNode({
            id: p.id,
            kind: 'project',
            title: p.title,
            color,
            x: px,
            y: py,
            width: PROJECT_W,
            height: block.cardH,
            sectorId: group.id,
            node: p,
            group,
            childCount: p.children.length,
            isExpanded: block.isExpanded,
            canExpand: block.canExpand,
            detailLevel,
          })

          if (!hasIncomingInSector.has(p.id)) {
            addEdge(sectorNodeId, p.id, color, 'branch')
          }

          if (block.isExpanded) {
            const stageIdsInBlock = new Set(block.children.filter(c => c.kind === 'stage').map(c => c.id))
            const stageIncoming = new Set(block.stageEdges.map(e => e.to))

            for (const sub of block.children) {
              const sx = px + sub.relX
              const sy = y + padY + sub.relY
              addNode({
                id: sub.id,
                kind: sub.kind,
                title: sub.node.title,
                color,
                x: sx,
                y: sy,
                width: sub.kind === 'stage' ? STAGE_W : TASK_W,
                height: sub.kind === 'stage' ? STAGE_H : TASK_H,
                sectorId: group.id,
                node: sub.node,
                group,
                childCount: sub.childCount,
                isExpanded: sub.isExpanded,
                canExpand: sub.canExpand,
                detailLevel,
              })
              if (sub.kind === 'task' || !stageIncoming.has(sub.id)) {
                addEdge(p.id, sub.id, color, 'subbranch')
              }
              for (const task of sub.subItems) {
                addNode({
                  id: task.id,
                  kind: 'task',
                  title: task.node.title,
                  color,
                  x: px + task.relX,
                  y: y + padY + task.relY,
                  width: TASK_W,
                  height: TASK_H,
                  sectorId: group.id,
                  node: task.node,
                  group,
                  childCount: 0,
                  isExpanded: false,
                  canExpand: false,
                  detailLevel,
                })
                addEdge(sub.id, task.id, color, 'subbranch')
              }
            }
            for (const sEdge of block.stageEdges) {
              if (stageIdsInBlock.has(sEdge.from) && stageIdsInBlock.has(sEdge.to)) {
                addEdge(sEdge.from, sEdge.to, 'var(--ds-warning)', 'dependency')
              }
            }
          }

          maxW = Math.max(maxW, block.width)
          projectsMaxRight = Math.max(projectsMaxRight, cursorX + block.width)
          y += block.height + GROUP_GAP
        }
        cursorX += maxW + COL_GAP
      }

      for (const dep of projDeps) {
        addEdge(dep.from, dep.to, 'var(--ds-warning)', 'dependency')
      }

      sectorRight = Math.max(sectorRight, projectsMaxRight)

      // Place linked goals to the right of all projects in this sector.
      if (linkedGoals.length > 0) {
        const goalX = (group.projects.length > 0 ? projectsMaxRight + GOAL_GAP : workStartX)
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
            height: goalH,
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
          gy += goalH + ITEM_GAP
        }
        sectorRight = Math.max(sectorRight, goalX + GOAL_W)
      }

      // Sink projects that don't already feed another project or a goal converge directly to 10/10.
      for (const project of group.projects) {
        if (!hasOutgoingInSector.has(project.id) && !projectsFeedingGoal.has(project.id)) {
          visionSources.push({ id: project.id, kind: 'vision' })
        }
      }

      // Place standalone goals directly connected to the sector.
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
            height: goalH,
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
          sgy += goalH + ITEM_GAP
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
      childCount: group.projects.length + group.goals.length,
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

  // Cross-sector / cross-stage residual dependency edges.
  const resolveVisibleOwner = (id: string): string | undefined => {
    if (nodes.has(id)) return id
    const stageId = stageOfTask.get(id)
    if (stageId && nodes.has(stageId)) return stageId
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
    projectClusters,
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
    // Route cross-sector or reverse arcs cleanly over the gap between source right and target left.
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
