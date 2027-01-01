import { Temporal } from '@js-temporal/polyfill'
import { buildGoalsSnapshot, type GoalView } from '../data/goals'
import { activeSpheresSorted, averageBalanceScore, latestAssessmentsBySphere } from '../domain/balance'
import { getProjectLifecycle, type BlockerRef, type MissionRef, type MissionState, type buildMissionGraph } from '../domain/mission-graph'
import { measureProgress, projectProgressDetail } from '../domain/progress'
import type { Dataset, Folder, LifeArea, Project, Stage, Task } from '../domain/types'
import { formatMeasureSummary } from '../domain/measures'
import { formatGoalValueLabel } from '../goals/goal-labels'
import { buildLearningPortalModel, type ResolvedLearningLevel, type ResolvedLearningTrack } from '../learning/model'
import { blockerTitle } from '../projects/projectHelpers'
import { formatDateIntl, t, getIntlLocale, type Locale } from '../i18n'

export type RoadmapGraph = ReturnType<typeof buildMissionGraph>
export type RoadmapMode = 'board' | 'map' | 'timeline'
export type RoadmapFilter = 'active' | 'completed' | 'all'
export type RoadmapStatusTone = 'done' | 'frozen' | 'archived' | 'blocked' | 'queued' | 'limited' | 'active'
export const NO_FOLDER = 'unfiled'

export type RoadmapNode = Omit<MissionRef, 'kind'> & {
  kind: 'goals' | 'projects' | 'stages' | 'tasks' | 'learningTracks' | 'learningLevels'
  state: MissionState
  children: RoadmapNode[]
  start: string | null
  deadline: string | null
  progress: number | null
  summary: string | null
  nextTask?: Task
  goal?: GoalView
  project?: Project
  stage?: Stage
  task?: Task
  learningTrack?: ResolvedLearningTrack
  learningLevel?: ResolvedLearningLevel
  scheduled?: string
  folderKey?: string
}

export type RoadmapFolderGroup = {
  id: string
  title: string
  color: string
  folder?: Folder
  sphere?: LifeArea
  score: number | null
  tenDescription: string
  projects: RoadmapNode[]
  learningTracks: RoadmapNode[]
  goals: RoadmapNode[]
  nextTask?: Task
  totalProjects: number
  doneProjects: number
  hasContent: boolean
}

export function roadmapDate(date: string, locale: Locale, short = false) {
  return Temporal.PlainDate.from(date).toLocaleString(getIntlLocale(locale), {
    day: 'numeric', month: short ? 'short' : 'long',
  })
}

export function deadlineGap(goal: RoadmapNode | undefined, project: RoadmapNode) {
  if (!goal?.deadline || !project.deadline || project.state.state === 'done' || goal.state.state === 'done') return 0
  return Math.max(0, Temporal.PlainDate.from(goal.deadline).until(project.deadline).days)
}

export function resolveRoadmapStatus(node: RoadmapNode): {
  tone: RoadmapStatusTone
  label: string
  blockers: BlockerRef[]
} {
  const realBlockers = node.state.blockedBy.filter(blocker => blocker.kind !== 'lifecycle')
  if (node.project) {
    const lifecycle = getProjectLifecycle(node.project)
    if (node.state.state === 'done' || lifecycle === 'completed') {
      return { tone: 'done', label: t('roadmap.done'), blockers: [] }
    }
    if (lifecycle === 'archived') {
      return { tone: 'archived', label: t('mission.lifecycle.archived'), blockers: [] }
    }
    if (lifecycle === 'frozen') {
      return { tone: 'frozen', label: t('roadmap.frozen'), blockers: realBlockers }
    }
    if (realBlockers.length > 0) {
      const prefix = lifecycle === 'queued' ? `${t('mission.lifecycle.queued')} · ` : ''
      return { tone: 'blocked', label: `${prefix}${blockerTitle(realBlockers[0]!)}`, blockers: realBlockers }
    }
    if (lifecycle === 'queued') {
      return { tone: 'queued', label: t('projects.canStart'), blockers: [] }
    }
    if (lifecycle === 'limited') {
      return { tone: 'limited', label: t('mission.lifecycle.limited'), blockers: [] }
    }
    return { tone: 'active', label: node.summary ?? t('roadmap.inProgress'), blockers: [] }
  }
  if (node.goal) {
    if (node.state.state === 'done') return { tone: 'done', label: t('roadmap.done'), blockers: [] }
    return { tone: 'active', label: node.summary ?? t('roadmap.inProgress'), blockers: [] }
  }
  if (node.learningTrack) {
    if (node.state.state === 'done') return { tone: 'done', label: t('roadmap.done'), blockers: [] }
    return { tone: 'active', label: node.summary ?? t('roadmap.inProgress'), blockers: [] }
  }
  if (node.learningLevel) {
    if (node.learningLevel.state === 'done') return { tone: 'done', label: t('roadmap.done'), blockers: [] }
    if (node.learningLevel.state === 'locked') {
      return {
        tone: 'blocked',
        label: node.learningLevel.blockedByLevel
          ? t('learning.board.levelLockedHint', { code: node.learningLevel.blockedByLevel.code || node.learningLevel.blockedByLevel.title })
          : t('mission.state.locked'),
        blockers: [],
      }
    }
    return { tone: 'active', label: t('learning.board.continueAction'), blockers: [] }
  }
  if (node.state.state === 'done') {
    return { tone: 'done', label: t('roadmap.done'), blockers: [] }
  }
  if (realBlockers.length > 0) {
    return { tone: 'blocked', label: blockerTitle(realBlockers[0]!), blockers: realBlockers }
  }
  if (node.state.state === 'waiting') {
    return { tone: 'blocked', label: t('mission.state.waiting'), blockers: [] }
  }
  if (node.state.state === 'locked') {
    return { tone: 'blocked', label: t('mission.state.locked'), blockers: [] }
  }
  return { tone: 'active', label: node.summary ?? t('mission.state.available'), blockers: [] }
}

export function buildRoadmap(data: Dataset, graph: RoadmapGraph, today: string, folder: string, filter: RoadmapFilter) {
  const { views } = buildGoalsSnapshot(data)
  const latestBalance = latestAssessmentsBySphere(data.balanceEntries)
  const activeSpheres = activeSpheresSorted(data.spheres)
  const sphereById = new Map(data.spheres.map(sphere => [sphere.id, sphere]))
  const sphereOrder = new Map(activeSpheres.map((sphere, index) => [sphere.id, index]))
  const averageScore = averageBalanceScore(activeSpheres, latestBalance)

  const activeDates = new Map(data.taskPlacements.filter(row => !row.endedAt).map(row => [row.taskId, row.date]))
  const nodes = new Map<string, RoadmapNode>()
  const tasksByParent = new Map<string, RoadmapNode[]>()
  const byStage = new Map<string, Stage[]>()
  const projectById = new Map(data.projects.map(project => [project.id, project]))
  const past = (done: boolean) => filter === 'all' || (filter === 'completed') === done
  const sortOrder = (a: { order: number; id: string }, b: { order: number; id: string }) => a.order - b.order || a.id.localeCompare(b.id)

  for (const task of [...data.tasks].sort(sortOrder)) {
    // Standalone projectless tasks live in Day -> Ready / Personal List, not the Roadmap.
    if (!task.projectId) continue
    const state = graph.task(task.id)
    const scheduled = activeDates.get(task.id)
    const project = projectById.get(task.projectId)
    const lifecycle = project && getProjectLifecycle(project)
    const canSchedule = state.state === 'available' && !scheduled && (!lifecycle || lifecycle === 'active' || lifecycle === 'limited')
      && (!task.stageId || graph.stage(task.stageId).state !== 'done')
    const node: RoadmapNode = {
      kind: 'tasks', id: task.id, title: task.title, task, state, scheduled,
      start: scheduled ?? task.unlockAt ?? null, deadline: task.deadline ?? scheduled ?? null,
      progress: null, summary: t('roadmap.minutes', { minutes: task.defaultDurationMinutes }),
      children: [], nextTask: canSchedule ? task : undefined,
      folderKey: project?.folderId ?? NO_FOLDER,
    }
    nodes.set(task.id, node)
    const key = task.stageId ?? task.projectId
    const siblings = tasksByParent.get(key) ?? []
    siblings.push(node)
    tasksByParent.set(key, siblings)
  }

  for (const stage of [...data.stages].sort(sortOrder)) {
    const stages = byStage.get(stage.projectId) ?? []
    stages.push(stage)
    byStage.set(stage.projectId, stages)
  }

  function nextAction(children: RoadmapNode[]) {
    return children.find(child => child.nextTask)?.nextTask
  }
  function taskSummary(done: number, total: number) {
    return total > 0 ? t('roadmap.tasks', { done, total }) : null
  }

  const allProjects: RoadmapNode[] = []
  const isProjectDone = (project: Project) => {
    const lifecycle = getProjectLifecycle(project)
    return graph.project(project.id).state === 'done' || lifecycle === 'completed' || lifecycle === 'archived'
  }

  for (const project of [...data.projects].sort((a, b) => a.priority - b.priority || sortOrder(a, b))) {
    const folderKey = project.folderId ?? NO_FOLDER
    const stages = (byStage.get(project.id) ?? []).map(stage => {
      const children = tasksByParent.get(stage.id) ?? []
      const state = graph.stage(stage.id)
      const done = children.filter(child => child.state.state === 'done').length
      const measure = stage.progressMode === 'measure' || children.length === 0 ? stage.measure : null
      const node: RoadmapNode = {
        kind: 'stages', id: stage.id, title: stage.title, stage, state, children,
        start: stage.unlockAt ?? null, deadline: stage.deadline,
        progress: measure ? measureProgress(measure) : children.length ? done / children.length : null,
        summary: formatMeasureSummary(measure) ?? taskSummary(done, children.length),
        nextTask: state.state === 'available' ? nextAction(children) : undefined,
        folderKey,
      }
      nodes.set(stage.id, node)
      return node
    })
    const directTasks = tasksByParent.get(project.id) ?? []
    const children = [...stages, ...directTasks]
    const tasks = [...stages.flatMap(stage => stage.children), ...directTasks].map(node => node.task!)
    const { done, total, measure, ratio } = projectProgressDetail(project, tasks)
    const lifecycle = getProjectLifecycle(project)
    const state = graph.project(project.id)
    const projectNode: RoadmapNode = {
      kind: 'projects', id: project.id, title: project.title, project, state, children,
      start: project.startDate ?? project.unlockAt ?? null, deadline: project.deadline, progress: ratio,
      summary: lifecycle === 'frozen' ? t('roadmap.frozen')
        : lifecycle !== 'active' ? t(`mission.lifecycle.${lifecycle}`) : formatMeasureSummary(measure) ?? taskSummary(done, total),
      nextTask: state.state === 'available' ? nextAction(children) : undefined,
      folderKey,
    }
    nodes.set(project.id, projectNode)
    allProjects.push(projectNode)
  }

  const visibleProjects = allProjects.filter(node => past(isProjectDone(node.project!)))
  const visibleProjectIds = new Set(visibleProjects.map(node => node.id))
  const goalsByProject = new Map<string, RoadmapNode[]>()
  const linkedAll = new Set<string>()
  const allGoals: RoadmapNode[] = []

  // Build folder groups sorted by active balance sphere order, then custom folders.
  const sortedFolders = [...data.folders].sort((a, b) => {
    const aSphere = a.sphereId ? sphereById.get(a.sphereId) : undefined
    const bSphere = b.sphereId ? sphereById.get(b.sphereId) : undefined
    const aRank = aSphere && !aSphere.archivedAt ? 0 : !a.sphereId ? 1 : 2
    const bRank = bSphere && !bSphere.archivedAt ? 0 : !b.sphereId ? 1 : 2
    if (aRank !== bRank) return aRank - bRank
    if (aRank === 0 && a.sphereId && b.sphereId) {
      return (sphereOrder.get(a.sphereId) ?? 0) - (sphereOrder.get(b.sphereId) ?? 0)
    }
    return a.order - b.order || a.title.localeCompare(b.title) || a.id.localeCompare(b.id)
  })

  const groupById = new Map<string, RoadmapFolderGroup>()
  const groupBySphereId = new Map<string, RoadmapFolderGroup>()
  for (const row of sortedFolders) {
    const sphere = row.sphereId ? sphereById.get(row.sphereId) : undefined
    const group: RoadmapFolderGroup = {
      id: row.id,
      title: row.title,
      color: row.color,
      folder: row,
      sphere,
      score: sphere ? latestBalance.get(sphere.id)?.score ?? null : null,
      tenDescription: sphere?.tenDescription ?? '',
      projects: [],
      learningTracks: [],
      goals: [],
      totalProjects: 0,
      doneProjects: 0,
      hasContent: false,
    }
    groupById.set(row.id, group)
    if (sphere) groupBySphereId.set(sphere.id, group)
  }

  const unfiledGroup: RoadmapFolderGroup = {
    id: NO_FOLDER,
    title: t('common.noFolder'),
    color: '#A8A8AE',
    score: null,
    tenDescription: '',
    projects: [],
    learningTracks: [],
    goals: [],
    totalProjects: 0,
    doneProjects: 0,
    hasContent: false,
  }

  for (const node of allProjects) {
    const target = node.project!.folderId ? groupById.get(node.project!.folderId) ?? unfiledGroup : unfiledGroup
    target.totalProjects += 1
    if (isProjectDone(node.project!)) target.doneProjects += 1
    if (visibleProjectIds.has(node.id)) {
      target.projects.push(node)
    }
  }

  const learningModel = buildLearningPortalModel(data, today, '', filter)
  const visibleLearningTracks: RoadmapNode[] = []
  const goalsByTrack = new Map<string, RoadmapNode[]>()

  for (const lGroup of learningModel.allFolders) {
    for (const resolvedTrack of lGroup.tracks) {
      const targetGroup = resolvedTrack.track.folderId
        ? groupById.get(resolvedTrack.track.folderId) ?? unfiledGroup
        : unfiledGroup
      const levelNodes: RoadmapNode[] = resolvedTrack.levels.map(resolvedLevel => {
        const levelNode: RoadmapNode = {
          kind: 'learningLevels',
          id: resolvedLevel.level.id,
          title: resolvedLevel.level.title,
          learningLevel: resolvedLevel,
          state: {
            state: resolvedLevel.state === 'done' ? 'done' : resolvedLevel.state === 'locked' ? 'locked' : 'available',
            blockedBy: [],
            unlocks: [],
          },
          // Never expose individual learning topics outside the Learning Portal.
          children: [],
          start: null,
          deadline: null,
          progress: resolvedLevel.progress,
          summary: null,
          folderKey: targetGroup.id,
        }
        nodes.set(levelNode.id, levelNode)
        return levelNode
      })
      const isTrackDone =
        resolvedTrack.track.status === 'completed' ||
        resolvedTrack.track.completedAt !== null ||
        (resolvedTrack.totalLevels > 0 && resolvedTrack.doneLevels === resolvedTrack.totalLevels)
      const trackNode: RoadmapNode = {
        kind: 'learningTracks',
        id: resolvedTrack.track.id,
        title: resolvedTrack.track.title,
        learningTrack: resolvedTrack,
        state: { state: isTrackDone ? 'done' : 'available', blockedBy: [], unlocks: [] },
        children: levelNodes,
        start: null,
        deadline: null,
        progress: resolvedTrack.progress,
        summary: resolvedTrack.totalLevels > 0
          ? t('learning.board.levelsCount', { done: resolvedTrack.doneLevels, total: resolvedTrack.totalLevels })
          : null,
        folderKey: targetGroup.id,
      }
      nodes.set(trackNode.id, trackNode)
      visibleLearningTracks.push(trackNode)
      targetGroup.learningTracks.push(trackNode)
    }
  }

  for (const view of views) {
    const { goal } = view
    const done = Boolean(goal.completedAt || goal.archivedAt)
    if (!past(done)) continue
    const ids = new Set(view.linkedProjects.map(project => project.id))
    const linkedTrackIds = new Set(view.linkedTracks.map(track => track.id))
    // Strict status filtering: goal children never leak items excluded by the active filter.
    const children = [
      ...visibleProjects.filter(node => ids.has(node.id)),
      ...visibleLearningTracks.filter(node => linkedTrackIds.has(node.id)),
    ]
    const targetGroup =
      (goal.folderId ? groupById.get(goal.folderId) : undefined) ??
      groupBySphereId.get(goal.sphereId) ??
      unfiledGroup

    const goalNode: RoadmapNode = {
      kind: 'goals', id: goal.id, title: goal.title, goal: view, children,
      state: { state: done ? 'done' : 'available', blockedBy: [], unlocks: [] },
      start: goal.startDate, deadline: goal.deadline, progress: view.effectiveProgress,
      summary: formatGoalValueLabel(view, today), nextTask: done ? undefined : nextAction(children),
      folderKey: targetGroup.id,
    }
    nodes.set(goal.id, goalNode)
    allGoals.push(goalNode)
    targetGroup.goals.push(goalNode)
    for (const linkedId of ids) {
      linkedAll.add(linkedId)
      const list = goalsByProject.get(linkedId) ?? []
      list.push(goalNode)
      goalsByProject.set(linkedId, list)
    }
    for (const linkedTrackId of linkedTrackIds) {
      linkedAll.add(linkedTrackId)
      const list = goalsByTrack.get(linkedTrackId) ?? []
      list.push(goalNode)
      goalsByTrack.set(linkedTrackId, list)
    }
  }

  const allFolders: RoadmapFolderGroup[] = []
  for (const row of sortedFolders) {
    const group = groupById.get(row.id)!
    group.hasContent = group.projects.length > 0 || group.goals.length > 0 || group.learningTracks.length > 0
    group.nextTask = group.projects.find(p => p.nextTask)?.nextTask ?? group.goals.find(g => g.nextTask)?.nextTask
    const isArchivedSphere = Boolean(group.sphere?.archivedAt)
    if (isArchivedSphere && !group.hasContent) continue
    allFolders.push(group)
  }
  unfiledGroup.hasContent = unfiledGroup.projects.length > 0 || unfiledGroup.goals.length > 0 || unfiledGroup.learningTracks.length > 0
  unfiledGroup.nextTask = unfiledGroup.projects.find(p => p.nextTask)?.nextTask ?? unfiledGroup.goals.find(g => g.nextTask)?.nextTask
  if (unfiledGroup.hasContent) {
    allFolders.push(unfiledGroup)
  }

  const folders = folder ? allFolders.filter(group => group.id === folder) : allFolders
  const scopedProjects = folder ? folders.flatMap(group => group.projects) : visibleProjects
  const scopedLearningTracks = folder ? folders.flatMap(group => group.learningTracks) : visibleLearningTracks
  const scopedRoots = folder ? folders.flatMap(group => group.goals) : allGoals
  const standalone = scopedProjects.filter(node => !linkedAll.has(node.id))

  return {
    folders,
    allFolders,
    roots: scopedRoots,
    projects: scopedProjects,
    learningTracks: scopedLearningTracks,
    standalone,
    tasks: [] as RoadmapNode[],
    nodes,
    goalsByProject,
    goalsByTrack,
    averageScore,
    groups: [...scopedRoots, ...standalone],
  }
}

export type RoadmapModel = ReturnType<typeof buildRoadmap>

export function isProjectPaused(node: RoadmapNode) {
  if (!node.project || getProjectLifecycle(node.project) === 'archived') return false
  const { state } = node.state
  return state === 'locked' || state === 'waiting'
}

/** Keep manual order within each group, with available work above paused projects and goal-only folders. */
export function boardFolders(folders: RoadmapFolderGroup[]) {
  const rank = (folder: RoadmapFolderGroup) => {
    if (folder.projects.some(project => !isProjectPaused(project)) || folder.learningTracks.length > 0) return 0
    if (folder.projects.length) return 1
    return 2
  }
  return [...folders].sort((a, b) => rank(a) - rank(b)).map(folder => ({
    ...folder,
    projects: [...folder.projects].sort((a, b) => Number(isProjectPaused(a)) - Number(isProjectPaused(b))),
  }))
}

export type TimelineScrollBounds = {
  minOffset: number
  maxOffset: number
  todayRatio: number
  markerRatios: number[]
}

export function computeTimelineScrollBounds(
  folders: readonly RoadmapFolderGroup[],
  today: string,
  spanDays: number,
  currentOffset: number,
): TimelineScrollBounds {
  const origin = Temporal.PlainDate.from(today)
  const dayDelta = (iso: string) => origin.until(iso).days
  const clamp01 = (value: number) => Math.max(0, Math.min(1, value))

  const allDeltas: number[] = []
  const markerDeltas: number[] = []

  const visitNodeDates = (node: RoadmapNode) => {
    if (node.start) allDeltas.push(dayDelta(node.start))
    if (node.deadline) allDeltas.push(dayDelta(node.deadline))
    for (const child of node.children) visitNodeDates(child)
  }

  for (const group of folders) {
    if (group.folder?.deadline) {
      const delta = dayDelta(group.folder.deadline)
      allDeltas.push(delta)
      markerDeltas.push(delta)
    }
    for (const goal of group.goals) {
      if (goal.deadline) markerDeltas.push(dayDelta(goal.deadline))
      visitNodeDates(goal)
    }
    for (const project of group.projects) {
      if (project.deadline) markerDeltas.push(dayDelta(project.deadline))
      visitNodeDates(project)
    }
  }

  const baseMin = -Math.max(180, spanDays)
  const baseMax = Math.max(365, spanDays * 2)
  const margin = Math.round(spanDays * 0.35)
  const minOffset = Math.floor(Math.min(baseMin, ...(allDeltas.length ? [Math.min(...allDeltas) - margin] : []), currentOffset))
  const maxOffset = Math.ceil(Math.max(baseMax, ...(allDeltas.length ? [Math.max(...allDeltas) + margin] : []), currentOffset))
  const total = Math.max(1, maxOffset - minOffset)

  const seenMarkers = new Set<number>()
  for (const delta of markerDeltas) {
    const ratio = clamp01((delta - minOffset) / total)
    seenMarkers.add(Math.round(ratio * 200) / 200)
  }

  return {
    minOffset,
    maxOffset,
    todayRatio: clamp01((0 - minOffset) / total),
    markerRatios: [...seenMarkers].sort((a, b) => a - b),
  }
}

export const TIMELINE_MIN_SPAN_DAYS = 14
export const TIMELINE_MAX_SPAN_DAYS = 540
export const TIMELINE_DEFAULT_SPAN_DAYS = 42

export function clampTimelineSpan(days: number): number {
  if (!Number.isFinite(days)) return TIMELINE_DEFAULT_SPAN_DAYS
  return Math.max(TIMELINE_MIN_SPAN_DAYS, Math.min(TIMELINE_MAX_SPAN_DAYS, days))
}

export function zoomTimelineOffset(
  offset: number,
  prevSpan: number,
  nextSpan: number,
  anchorRatio: number,
): number {
  const r = Math.max(0, Math.min(1, anchorRatio))
  return offset + (r - 0.25) * (prevSpan - nextSpan)
}

export type TimelineTick = {
  key: string
  posPct: number
  label: string
  showLabel: boolean
}

export function computeTimelineTicks(
  today: string,
  windowStart: number,
  spanDays: number,
  locale: Locale,
): TimelineTick[] {
  const origin = Temporal.PlainDate.from(today)
  const firstDay = Math.floor(windowStart)
  const lastDay = Math.ceil(windowStart + spanDays)
  const firstDate = origin.add({ days: firstDay })
  const lastDate = origin.add({ days: lastDay })

  const dates: Temporal.PlainDate[] = []
  let monthly = false

  if (spanDays <= 24) {
    for (let d = Math.floor(firstDay / 3) * 3; d <= lastDay; d += 3) {
      dates.push(origin.add({ days: d }))
    }
  } else if (spanDays <= 56) {
    let cur = firstDate.subtract({ days: firstDate.dayOfWeek - 1 })
    while (Temporal.PlainDate.compare(cur, lastDate) <= 0) {
      dates.push(cur)
      cur = cur.add({ days: 7 })
    }
  } else if (spanDays <= 115) {
    const refMonday = Temporal.PlainDate.from('2024-01-01')
    const diff = refMonday.until(firstDate).days
    let cur = refMonday.add({ days: Math.floor(diff / 14) * 14 })
    while (Temporal.PlainDate.compare(cur, lastDate) <= 0) {
      dates.push(cur)
      cur = cur.add({ days: 14 })
    }
  } else if (spanDays <= 270) {
    monthly = true
    let cur = firstDate.with({ day: 1 })
    while (Temporal.PlainDate.compare(cur, lastDate) <= 0) {
      dates.push(cur)
      cur = cur.add({ months: 1 })
    }
  } else {
    monthly = true
    const startMonth = firstDate.month % 2 === 1 ? firstDate.month : firstDate.month - 1
    let cur = firstDate.with({ month: startMonth, day: 1 })
    while (Temporal.PlainDate.compare(cur, lastDate) <= 0) {
      dates.push(cur)
      cur = cur.add({ months: 2 })
    }
  }

  const ticks: TimelineTick[] = []
  for (const date of dates) {
    const posPct = ((origin.until(date).days - windowStart) * 100) / spanDays
    if (posPct < 0 || posPct > 100) continue
    const iso = date.toString()
    const label = monthly
      ? formatDateIntl(date, date.month === 1 ? { month: 'short', year: '2-digit' } : { month: 'short' }, locale)
      : roadmapDate(iso, locale, true)
    ticks.push({
      key: iso,
      posPct,
      label,
      showLabel: posPct >= 4 && posPct <= 96,
    })
  }
  return ticks
}
