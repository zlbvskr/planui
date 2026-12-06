import { Temporal } from '@js-temporal/polyfill'
import type { Dataset, Project, ProjectLifecycle, Stage, Task, Wish } from './types'

export type { ProjectLifecycle } from './types'
export type MissionDataset = Pick<Dataset, 'projects' | 'stages' | 'tasks' | 'wishes' | 'goals'>
export type MissionKind = keyof MissionDataset
export type MissionRef = { kind: MissionKind; id: string; title: string }
export type BlockerRef = MissionRef | { kind: 'date' | 'external' | 'lifecycle' | 'season'; title: string; date?: string }
export type MissionState = { state: 'locked' | 'waiting' | 'available' | 'done'; blockedBy: BlockerRef[]; unlocks: MissionRef[] }

export const MISSION_LINKS = [
  { owner: 'projects', field: 'dependsOnProjectIds', target: 'projects', many: true },
  { owner: 'projects', field: 'dependsOnStageIds', target: 'stages', many: true },
  { owner: 'stages', field: 'dependsOnStageIds', target: 'stages', many: true },
  { owner: 'tasks', field: 'dependsOnTaskIds', target: 'tasks', many: true },
  { owner: 'tasks', field: 'blockedByWishId', target: 'wishes', many: false },
  { owner: 'wishes', field: 'blockedByProjectId', target: 'projects', many: false },
  { owner: 'wishes', field: 'blockedByStageId', target: 'stages', many: false },
  { owner: 'wishes', field: 'unlocksProjectId', target: 'projects', many: false, reverse: true },
] as const satisfies readonly { owner: MissionKind; field: string; target: MissionKind; many: boolean; reverse?: boolean }[]

type LinkField = (typeof MISSION_LINKS)[number]['field'] | 'blockerRef'
export type MissionDependencyLink = { owner: MissionRef; field: LinkField; target: MissionRef; many: boolean }
export type MissionEdge = {
  from: MissionRef
  to: MissionRef
  kind: 'explicit' | 'sequential' | 'parent'
  link?: MissionDependencyLink
}

export function getProjectLifecycle(project: Pick<Project, 'lifecycle' | 'status'>): ProjectLifecycle {
  if (project.lifecycle) return project.lifecycle
  if (project.status === 'inactive') return 'frozen'
  if (project.status === 'scheduled') return 'queued'
  return project.status
}

export function isStageComplete(stage: Stage, tasks: readonly Task[]): boolean {
  const members = tasks.filter(task => task.stageId === stage.id)
  return Boolean(stage.completedAt) || (members.length > 0 && members.every(task => Boolean(task.completedAt)))
}

type Index = ReturnType<typeof indexMissions>
function indexMissions(data: MissionDataset) {
  const refs = new Map<string, MissionRef>()
  for (const kind of ['goals', 'projects', 'stages', 'tasks', 'wishes'] as const) {
    for (const row of data[kind]) refs.set(row.id, { kind, id: row.id, title: row.title })
  }
  const tasksByStage = new Map<string, Task[]>()
  for (const task of data.tasks) {
    if (!task.stageId) continue
    const tasks = tasksByStage.get(task.stageId)
    if (tasks) tasks.push(task)
    else tasksByStage.set(task.stageId, [task])
  }
  const done = new Set<string>()
  for (const goal of data.goals) if (goal.completedAt || goal.archivedAt) done.add(goal.id)
  for (const project of data.projects) {
    const lifecycle = getProjectLifecycle(project)
    if (lifecycle === 'completed' || (lifecycle === 'archived' && project.status === 'completed')) done.add(project.id)
  }
  for (const stage of data.stages) if (isStageComplete(stage, tasksByStage.get(stage.id) ?? [])) done.add(stage.id)
  for (const task of data.tasks) if (task.completedAt) done.add(task.id)
  for (const wish of data.wishes) if (wish.purchasedAt) done.add(wish.id)
  const edges: MissionEdge[] = []
  const add = (fromId: string | null, toId: string, kind: MissionEdge['kind'], link?: MissionDependencyLink) => {
    const from = fromId && refs.get(fromId)
    const to = refs.get(toId)
    if (from && to) edges.push({ from, to, kind, ...(link ? { link } : {}) })
  }
  for (const relation of MISSION_LINKS) {
    for (const row of data[relation.owner]) {
      const value: unknown = Reflect.get(row, relation.field)
      const ids: string[] = Array.isArray(value) ? value : typeof value === 'string' ? [value] : []
      for (const id of new Set(ids)) {
        const target = refs.get(id)
        if (!target || target.kind !== relation.target) continue
        const owner = refs.get(row.id)!
        const link = { owner, target, field: relation.field, many: relation.many }
        if ('reverse' in relation) add(owner.id, target.id, 'explicit', link)
        else add(target.id, owner.id, 'explicit', link)
      }
    }
  }
  for (const project of data.projects) {
    if (!project.blockerRef) continue
    const target = refs.get(project.blockerRef.id)
    if (target?.kind === project.blockerRef.kind) {
      add(target.id, project.id, 'explicit', { owner: refs.get(project.id)!, target, field: 'blockerRef', many: false })
    }
  }
  for (const stage of data.stages) {
    add(stage.projectId, stage.id, 'parent')
    if (stage.executionMode !== 'sequential') continue
    const open = (tasksByStage.get(stage.id) ?? []).filter(task => !task.completedAt).sort((a, b) =>
      a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    )
    for (let i = 1; i < open.length; i++) add(open[i - 1]!.id, open[i]!.id, 'sequential')
  }
  for (const task of data.tasks) add(task.stageId ?? task.projectId, task.id, 'parent')
  return { refs, done, edges, tasksByStage }
}

function distinctRefs<T extends BlockerRef>(refs: readonly T[]): T[] {
  const distinct = new Map(refs.map(ref => ['id' in ref ? `${ref.kind}:${ref.id}` : `${ref.kind}:${ref.date ?? ref.title}`, ref]))
  return [...distinct.values()]
}

function nextSeason(wish: Wish, today: Temporal.PlainDate): string | null {
  if (wish.seasonTag === 'winter' && today.month >= 3 && today.month <= 11) {
    return today.with({ month: 12, day: 1 }).toString()
  }
  if (wish.seasonTag === 'warm' && (today.month < 5 || today.month > 9)) {
    return today.with({ year: today.year + Number(today.month > 9), month: 5, day: 1 }).toString()
  }
  return null
}

export function buildMissionGraph(data: MissionDataset, now: string | Temporal.PlainDate) {
  const today = Temporal.PlainDate.from(now)
  const date = today.toString()
  const { refs, done, edges } = indexMissions(data)
  const projects = new Map(data.projects.map(project => [project.id, project]))
  const stages = new Map(data.stages.map(stage => [stage.id, stage]))
  const tasks = new Map(data.tasks.map(task => [task.id, task]))
  const wishes = new Map(data.wishes.map(wish => [wish.id, wish]))
  const incoming = new Map<string, MissionEdge[]>()
  const outgoing = new Map<string, MissionRef[]>()
  for (const edge of edges) {
    if (edge.kind !== 'parent') {
      const source = incoming.get(edge.to.id) ?? []
      source.push(edge)
      incoming.set(edge.to.id, source)
    }
    const targets = outgoing.get(edge.from.id) ?? []
    targets.push(edge.to)
    outgoing.set(edge.from.id, targets)
  }
  const cache = new Map<string, MissionState>()

  function addGate(blockedBy: BlockerRef[], unlockAt: string | null | undefined, waitingOn?: string | null) {
    if (unlockAt && unlockAt > date) blockedBy.push({ kind: 'date', title: unlockAt, date: unlockAt })
    if (waitingOn) blockedBy.push({ kind: 'external', title: waitingOn })
  }

  function resolve(id: string): MissionState {
    const cached = cache.get(id)
    if (cached) return cached
    const ref = refs.get(id)
    const unlocks = distinctRefs(outgoing.get(id) ?? [])
    const blockedBy: BlockerRef[] = []
    const finish = (state: MissionState['state']) => {
      const result: MissionState = { state, blockedBy: distinctRefs(blockedBy), unlocks }
      cache.set(id, result)
      return result
    }
    if (!ref) return finish('locked')
    if (done.has(id)) return finish('done')
    for (const edge of incoming.get(id) ?? []) if (!done.has(edge.from.id)) blockedBy.push(edge.from)

    function inherit(parentId: string | null) {
      if (!parentId) return
      const parent = resolve(parentId)
      if (parent.state === 'waiting' || parent.state === 'locked') blockedBy.push(...parent.blockedBy)
    }
    function inheritLifecycle(projectId: string | null) {
      const project = projectId ? projects.get(projectId) : undefined
      if (project && getProjectLifecycle(project) === 'queued' && resolve(project.id).state === 'available') {
        blockedBy.push({ kind: 'lifecycle', title: project.title })
      }
    }

    switch (ref.kind) {
      case 'projects': {
        const project = projects.get(id)!
        const lifecycle = getProjectLifecycle(project)
        const unlockAt = project.unlockAt ?? (project.status === 'scheduled' ? project.startDate : null)
        const fallback = !unlockAt && !incoming.get(id)?.length ? project.gateLabel : null
        addGate(blockedBy, unlockAt, project.waitingOn ?? (project.blocker || fallback))
        if (lifecycle === 'frozen' || lifecycle === 'archived') blockedBy.push({ kind: 'lifecycle', title: project.title })
        break
      }
      case 'stages': {
        const stage = stages.get(id)!
        inherit(stage.projectId)
        inheritLifecycle(stage.projectId)
        addGate(blockedBy, stage.unlockAt, stage.waitingOn)
        break
      }
      case 'tasks': {
        const task = tasks.get(id)!
        inherit(task.stageId ?? task.projectId)
        if (!task.stageId) inheritLifecycle(task.projectId)
        addGate(blockedBy, task.unlockAt, task.waitingOn)
        break
      }
      case 'wishes': {
        const wish = wishes.get(id)!
        addGate(blockedBy, wish.unlockAt)
        const seasonDate = nextSeason(wish, today)
        if (seasonDate) {
          blockedBy.push({ kind: 'season', title: wish.seasonTag!, date: seasonDate })
        }
        break
      }
    }
    if (blockedBy.some(blocker => 'id' in blocker || blocker.kind === 'lifecycle')) return finish('locked')
    return finish(blockedBy.length ? 'waiting' : 'available')
  }

  return { project: resolve, stage: resolve, task: resolve, wish: resolve, edges, refs }
}

export const resolveProjectState = (project: Project, data: MissionDataset, now: string | Temporal.PlainDate) => buildMissionGraph(data, now).project(project.id)
export const resolveStageState = (stage: Stage, data: MissionDataset, now: string | Temporal.PlainDate) => buildMissionGraph(data, now).stage(stage.id)
export const resolveTaskState = (task: Task, data: MissionDataset, now: string | Temporal.PlainDate) => buildMissionGraph(data, now).task(task.id)
export const resolveWishState = (wish: Wish, data: MissionDataset, now: string | Temporal.PlainDate) => buildMissionGraph(data, now).wish(wish.id)

export function newlyAvailableMissions(before: ReturnType<typeof buildMissionGraph>, after: ReturnType<typeof buildMissionGraph>): MissionRef[] {
  const result: MissionRef[] = []
  for (const ref of after.refs.values()) {
    switch (ref.kind) {
      case 'tasks':
        if (before.task(ref.id).state !== 'available' && after.task(ref.id).state === 'available') result.push(ref)
        break
      case 'stages':
        if (before.stage(ref.id).state !== 'available' && after.stage(ref.id).state === 'available') result.push(ref)
        break
      case 'projects':
        if (before.project(ref.id).state !== 'available' && after.project(ref.id).state === 'available') result.push(ref)
        break
      case 'wishes':
        if (before.wish(ref.id).state !== 'available' && after.wish(ref.id).state === 'available') result.push(ref)
        break
    }
  }
  return result
}

type Arc = { from: string; to: string; link?: MissionDependencyLink }
const stageEnd = (id: string) => `complete:${id}`
function executionGraph(data: MissionDataset, index: Index) {
  const nodes = new Map(index.refs)
  const outgoing = new Map<string, Arc[]>()
  const add = (from: string, to: string, link?: MissionDependencyLink) => {
    const arcs = outgoing.get(from) ?? []
    arcs.push({ from, to, link })
    outgoing.set(from, arcs)
  }
  // A stage's start opens access to its tasks. Finishing those tasks satisfies gates that depend on the stage.
  // Modeling these separately captures dependencies across stages without creating a cycle inside every stage.
  for (const stage of data.stages) {
    const end = stageEnd(stage.id)
    nodes.set(end, index.refs.get(stage.id)!)
    add(stage.id, end)
    if (stage.completedAt) continue
    for (const task of index.tasksByStage.get(stage.id) ?? []) if (!task.completedAt) add(task.id, end)
  }
  for (const edge of index.edges) {
    const from = edge.from.kind === 'stages' && edge.kind === 'explicit' ? stageEnd(edge.from.id) : edge.from.id
    add(from, edge.to.id, edge.link)
  }
  return { nodes, outgoing }
}

function cycleArcs(data: MissionDataset) {
  const { nodes, outgoing } = executionGraph(data, indexMissions(data))
  const visited = new Set<string>()
  const onPath = new Map<string, number>()
  const cycles: Arc[][] = []
  for (const start of [...nodes.keys()].sort()) {
    if (visited.has(start)) continue
    const stack: { id: string; next: number; arc?: Arc }[] = [{ id: start, next: 0 }]
    onPath.set(start, 0)
    while (stack.length) {
      const frame = stack[stack.length - 1]!
      const arc = outgoing.get(frame.id)?.[frame.next++]
      if (!arc) {
        onPath.delete(frame.id)
        visited.add(frame.id)
        stack.pop()
        continue
      }
      const cycleStart = onPath.get(arc.to)
      if (cycleStart !== undefined) {
        cycles.push([...stack.slice(cycleStart + 1).map(entry => entry.arc!), arc])
      } else if (!visited.has(arc.to)) {
        onPath.set(arc.to, stack.length)
        stack.push({ id: arc.to, next: 0, arc })
      }
    }
  }
  return { nodes, cycles }
}

export function detectDependencyCycles(data: MissionDataset): MissionRef[][] {
  const { nodes, cycles } = cycleArcs(data)
  return cycles.map(cycle => distinctRefs(cycle.map(arc => nodes.get(arc.from)!)))
}

export function cycleDependencyLinks(data: MissionDataset): MissionDependencyLink[] {
  return cycleArcs(data).cycles.flatMap(cycle => cycle.flatMap(arc => arc.link ? [arc.link] : []))
}

export function computeUnlockImpact(data: MissionDataset): Map<string, number> {
  const index = indexMissions(data)
  const { nodes, outgoing } = executionGraph(data, index)
  const result = new Map<string, number>()
  for (const ref of index.refs.values()) {
    if (ref.kind !== 'tasks' && ref.kind !== 'stages') continue
    const start = ref.kind === 'stages' ? stageEnd(ref.id) : ref.id
    const seen = new Set([start])
    const dependents = new Set<string>()
    const pending = index.done.has(ref.id) ? [] : [start]
    while (pending.length) {
      for (const { to } of outgoing.get(pending.pop()!) ?? []) {
        const target = nodes.get(to)!
        if (seen.has(to) || index.done.has(target.id)) continue
        seen.add(to)
        if (target.id !== ref.id && !to.startsWith('complete:')) dependents.add(target.id)
        pending.push(to)
      }
    }
    result.set(ref.id, dependents.size)
  }
  return result
}

export function computeCriticalPath(projectId: string, data: MissionDataset): MissionRef[] {
  const index = indexMissions(data)
  const { nodes, outgoing } = executionGraph(data, index)
  const members = new Set([
    ...data.stages.filter(stage => stage.projectId === projectId).map(stage => stage.id),
    ...data.tasks.filter(task => task.projectId === projectId).map(task => task.id),
  ])
  const inDegree = new Map([...nodes].filter(([, ref]) => members.has(ref.id) && !index.done.has(ref.id)).map(([id]) => [id, 0]))
  for (const from of inDegree.keys()) for (const { to } of outgoing.get(from) ?? []) {
    if (inDegree.has(to)) inDegree.set(to, inDegree.get(to)! + 1)
  }
  const pending = [...inDegree.keys()].filter(id => inDegree.get(id) === 0).sort()
  const scores = new Map<string, { score: number; previous?: string }>()
  const weight = (id: string) => Number(!id.startsWith('complete:'))
  let best: string | undefined
  for (let i = 0; i < pending.length; i++) {
    const from = pending[i]!
    const score = scores.get(from)?.score ?? weight(from)
    if (best === undefined || score > (scores.get(best)?.score ?? weight(best))) best = from
    for (const { to } of outgoing.get(from) ?? []) {
      if (!inDegree.has(to)) continue
      const candidate = score + weight(to)
      if (candidate > (scores.get(to)?.score ?? 0)) scores.set(to, { score: candidate, previous: from })
      const remaining = inDegree.get(to)! - 1
      inDegree.set(to, remaining)
      if (remaining === 0) pending.push(to)
    }
  }
  const path: MissionRef[] = []
  for (let node = best; node; node = scores.get(node)?.previous) path.push(nodes.get(node)!)
  return distinctRefs(path.reverse())
}
