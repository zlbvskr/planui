import type { PlannerDatabase } from './database'
import type { BalanceAssessment, Dataset, Folder, Goal, LifeArea, Project, Stage, Task } from '../domain/types'
import { latestAssessmentsBySphere } from '../domain/balance'
import { goalProgressDetail, goalProjects, projectProgressDetail } from '../domain/progress'
import type { GoalProgressDetail } from '../domain/progress'

export type FolderTaskStats = {
  done: number
  total: number
}

export type GoalView = {
  goal: Goal
  sphere: LifeArea | null
  folder: Folder | null
  project: Project | null
  linkedProjects: Project[]
  detail: GoalProgressDetail
  folderTaskStats: FolderTaskStats | null
  effectiveProgress: number | null
  effectiveRawRatio: number | null
}

export type GoalsSnapshot = {
  goals: Goal[]
  views: GoalView[]
  spheres: LifeArea[]
  activeSpheres: LifeArea[]
  folders: Folder[]
  projects: Project[]
  stages: Stage[]
  tasks: Task[]
  latestBalanceBySphere: Map<string, BalanceAssessment>
}

export async function readGoalsSnapshot(db: PlannerDatabase): Promise<GoalsSnapshot> {
  return db.transaction(
    'r',
    [
      db.entity('goals'),
      db.entity('folders'),
      db.entity('spheres'),
      db.entity('balanceEntries'),
      db.entity('projects'),
      db.entity('stages'),
      db.entity('tasks'),
    ],
    async () => {
      const [goals, folders, spheres, balanceEntries, projects, stages, tasks] = await Promise.all([
        db.entity('goals').toArray(),
        db.entity('folders').toArray(),
        db.entity('spheres').toArray(),
        db.entity('balanceEntries').toArray(),
        db.entity('projects').toArray(),
        db.entity('stages').toArray(),
        db.entity('tasks').toArray(),
      ])
      return buildGoalsSnapshot({ goals, folders, spheres, balanceEntries, projects, stages, tasks })
    },
  )
}

export function buildGoalsSnapshot({
  goals, folders, spheres, balanceEntries, projects, stages, tasks,
}: Pick<Dataset, 'goals' | 'folders' | 'spheres' | 'balanceEntries' | 'projects' | 'stages' | 'tasks'>): GoalsSnapshot {
  const sortedSpheres = [...spheres].sort(
    (a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  )
  const sortedFolders = [...folders].sort(
    (a, b) => a.order - b.order || a.title.localeCompare(b.title, 'uk') || a.id.localeCompare(b.id),
  )
  const sphereMap = new Map(sortedSpheres.map(s => [s.id, s]))
  const folderMap = new Map(sortedFolders.map(f => [f.id, f]))
  const latestBalanceBySphere = latestAssessmentsBySphere(balanceEntries)

  const projectMap = new Map(projects.map(project => [project.id, project]))
  const tasksByProject = new Map<string, typeof tasks>()
  for (const task of tasks) {
    if (!task.projectId) continue
    const group = tasksByProject.get(task.projectId)
    if (group) group.push(task)
    else tasksByProject.set(task.projectId, [task])
  }

  const sortedGoals = [...goals].sort((a, b) => {
    if (a.deadline && b.deadline) {
      const cmp = a.deadline.localeCompare(b.deadline)
      if (cmp !== 0) return cmp
    } else if (a.deadline || b.deadline) {
      return a.deadline ? -1 : 1
    }
    return a.order - b.order || a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id)
  })

  const views: GoalView[] = sortedGoals.map(goal => {
    const detail = goalProgressDetail(goal, sortedFolders)
    const folder = goal.folderId ? folderMap.get(goal.folderId) ?? null : null
    const project = goal.projectId ? projectMap.get(goal.projectId) ?? null : null
    const projectProgress = project ? projectProgressDetail(project, tasksByProject.get(project.id) ?? []) : null
    const linkedProjects = goalProjects(goal, projects)
    const progressProjects = folder ? projects.filter(item =>
      item.folderId === folder.id && (!goal.folderActiveOnly || item.status === 'active'),
    ) : linkedProjects
    const linkedTasks = progressProjects.flatMap(item => tasksByProject.get(item.id) ?? [])
    const folderTaskStats = projectProgress
      ? (projectProgress.measure ? null : { total: projectProgress.total, done: projectProgress.done })
      : (folder || linkedProjects.length) && !goal.measure && !goal.finance
        ? { total: linkedTasks.length, done: linkedTasks.filter(task => task.completedAt !== null).length }
        : null
    if (projectProgress?.measure) detail.measure = projectProgress.measure
    let effectiveProgress = projectProgress ? projectProgress.ratio : detail.progress
    let effectiveRawRatio = projectProgress ? projectProgress.ratio : detail.rawRatio
    if (goal.finance) {
      effectiveRawRatio = goal.finance.currentAmount / goal.finance.targetAmount
      effectiveProgress = Math.min(1, effectiveRawRatio)
    }
    if (effectiveProgress === null && folderTaskStats && folderTaskStats.total > 0) {
      const ratio = folderTaskStats.done / folderTaskStats.total
      effectiveProgress = Math.max(0, Math.min(1, ratio))
      effectiveRawRatio = ratio
    }
    return {
      goal,
      sphere: sphereMap.get(goal.sphereId) ?? null,
      folder,
      project,
      linkedProjects,
      detail,
      folderTaskStats,
      effectiveProgress,
      effectiveRawRatio,
    }
  })

  return {
    goals: sortedGoals,
    views,
    spheres: sortedSpheres,
    activeSpheres: sortedSpheres.filter(s => !s.archivedAt),
    folders: sortedFolders,
    projects,
    stages,
    tasks,
    latestBalanceBySphere,
  }
}
