import type { PlannerDatabase } from './database'
import type { Task, TaskPlacement } from '../domain/types'
import { activeSpheresSorted, balanceFocusLists, latestAssessmentsBySphere } from '../domain/balance'
import { buildMissionGraph, computeUnlockImpact, getProjectLifecycle, type MissionState, type ProjectLifecycle } from '../domain/mission-graph'
import { deviceTimeZone, localDate, now } from '../time/intervals'
import { goalProjects } from '../domain/progress'

export type TaskView = {
  task: Task
  placement: TaskPlacement | null
  context: string | null
  color: string | null
  folderName?: string
  folderId?: string
  lifecycle: ProjectLifecycle | null
  mission: MissionState
  deadline: string | null
  unlockImpact: number
  boosted: boolean
}

export function compareTaskFocus(a: TaskView, b: TaskView) {
  return (a.deadline ?? '9999-99-99').localeCompare(b.deadline ?? '9999-99-99') ||
    b.unlockImpact - a.unlockImpact || Number(b.boosted) - Number(a.boosted) ||
    a.task.order - b.task.order || a.task.createdAt.localeCompare(b.task.createdAt) || a.task.id.localeCompare(b.task.id)
}

export async function readTaskBoard(db: PlannerDatabase, today?: string) {
  return db.transaction('r', [
    'tasks', 'taskPlacements', 'projects', 'stages', 'folders', 'wishes', 'goals', 'spheres', 'balanceEntries', 'settings',
  ], async () => {
    const [tasks, placements, projects, stages, folders, wishes, goals, spheres, balance, settings] = await Promise.all([
      db.entity('tasks').toArray(), db.entity('taskPlacements').where('activeTaskId').above('').toArray(),
      db.entity('projects').toArray(), db.entity('stages').toArray(), db.entity('folders').toArray(),
      db.entity('wishes').toArray(), db.entity('goals').toArray(), db.entity('spheres').toArray(),
      db.entity('balanceEntries').toArray(), db.entity('settings').toCollection().first(),
    ])
    const data = { tasks, projects, stages, wishes, goals }
    const date = today ?? localDate(now(), settings?.plannerTimeZone ?? deviceTimeZone())
    const graph = buildMissionGraph(data, date)
    const impact = computeUnlockImpact(data)
    const projectMap = new Map(projects.map(project => [project.id, project]))
    const stageMap = new Map(stages.map(stage => [stage.id, stage]))
    const folderMap = new Map(folders.map(folder => [folder.id, folder]))
    const active = new Map(placements.map(placement => [placement.taskId, placement]))
    const focus = balanceFocusLists(activeSpheresSorted(spheres), latestAssessmentsBySphere(balance)).boost
    const focusIds = new Set(focus.map(item => item.sphere.id))
    const focusGoals = goals.filter(goal => !goal.archivedAt && !goal.completedAt && focusIds.has(goal.sphereId))
    const focusedProjects = new Set(focusGoals.flatMap(goal => goalProjects(goal, projects).map(project => project.id)))
    const all: TaskView[] = tasks.map(task => {
      const project = task.projectId ? projectMap.get(task.projectId) : undefined
      const stage = task.stageId ? stageMap.get(task.stageId) : undefined
      const folderId = project ? project.folderId : task.listFolderId
      const folder = folderId ? folderMap.get(folderId) : undefined
      const deadline = [task.deadline, stage?.deadline, project?.deadline].filter((value): value is string => Boolean(value)).sort()[0] ?? null
      return {
        task, placement: active.get(task.id) ?? null,
        context: [project?.title, stage?.title].filter(Boolean).join(' · ') || null,
        color: folder?.color ?? null,
        folderName: folder?.title,
        folderId: folder?.id,
        lifecycle: project ? getProjectLifecycle(project) : null,
        mission: graph.task(task.id),
        deadline,
        boosted: Boolean(project && focusedProjects.has(project.id)),
        unlockImpact: impact.get(task.id) ?? 0,
      }
    }).sort(compareTaskFocus)
    const personal = all.filter(view => view.task.listOrder != null)
      .sort((a, b) => a.task.listOrder! - b.task.listOrder! || a.task.createdAt.localeCompare(b.task.createdAt))
    const queue = all.filter(({ task }) => task.listOrder == null || task.isReady || task.projectId)
    const available = queue.filter(view => !view.placement && view.mission.state === 'available')
    const ready = available.filter(view => !view.lifecycle || view.lifecycle === 'active')
    const limited = available.filter(view => view.lifecycle === 'limited')
    const waiting = queue.filter(view => view.mission.state === 'waiting' && (!view.lifecycle || view.lifecycle === 'active' || view.lifecycle === 'limited'))
    const projectTasks = all.filter(view => view.task.projectId && !view.task.completedAt)
    return { all, ready, limited, waiting, projectTasks, personal, notes: settings?.listNotes ?? [], folders, projects }
  })
}
