import type { PlannerDatabase } from './database'
import type { BalanceAssessment, Folder, Goal, LifeArea } from '../domain/types'
import { latestAssessmentsBySphere } from '../domain/balance'
import { goalProgressDetail } from '../domain/progress'
import type { GoalProgressDetail } from '../domain/progress'

export type FolderTaskStats = {
  done: number
  total: number
}

export type GoalView = {
  goal: Goal
  sphere: LifeArea | null
  folder: Folder | null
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
      db.entity('tasks'),
    ],
    async () => {
      const [goals, folders, spheres, balanceEntries, projects, tasks] = await Promise.all([
        db.entity('goals').toArray(),
        db.entity('folders').toArray(),
        db.entity('spheres').toArray(),
        db.entity('balanceEntries').toArray(),
        db.entity('projects').toArray(),
        db.entity('tasks').toArray(),
      ])
      const sortedSpheres = [...spheres].sort(
        (a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
      )
      const sortedFolders = [...folders].sort(
        (a, b) => a.order - b.order || a.title.localeCompare(b.title, 'uk') || a.id.localeCompare(b.id),
      )
      const sphereMap = new Map(sortedSpheres.map(s => [s.id, s]))
      const folderMap = new Map(sortedFolders.map(f => [f.id, f]))
      const latestBalanceBySphere = latestAssessmentsBySphere(balanceEntries)

      const projectFolderById = new Map<string, string>()
      for (const project of projects) {
        if (project.folderId && !project.archivedAt) {
          projectFolderById.set(project.id, project.folderId)
        }
      }
      const folderStatsMap = new Map<string, FolderTaskStats>()
      for (const task of tasks) {
        if (!task.projectId) continue
        const folderId = projectFolderById.get(task.projectId)
        if (!folderId) continue
        const entry = folderStatsMap.get(folderId) ?? { done: 0, total: 0 }
        entry.total += 1
        if (task.completedAt !== null) entry.done += 1
        folderStatsMap.set(folderId, entry)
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
        const folderTaskStats = folder ? (folderStatsMap.get(folder.id) ?? { done: 0, total: 0 }) : null
        let effectiveProgress = detail.progress
        let effectiveRawRatio = detail.rawRatio
        if (effectiveProgress === null && folderTaskStats && folderTaskStats.total > 0) {
          const ratio = folderTaskStats.done / folderTaskStats.total
          effectiveProgress = Math.max(0, Math.min(1, ratio))
          effectiveRawRatio = ratio
        }
        return {
          goal,
          sphere: sphereMap.get(goal.sphereId) ?? null,
          folder,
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
        latestBalanceBySphere,
      }
    },
  )
}
