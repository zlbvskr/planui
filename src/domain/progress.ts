import type { Folder, Goal, Measure, Project, Task } from './types'

export function measureProgress(measure: Measure | null): number | null {
  if (!measure) return null
  if (measure.kind === 'boolean') return measure.current ? 1 : 0
  if (measure.target === null) return null
  return Math.max(0, Math.min(1, measure.current / measure.target))
}
export function projectProgressDetail(project: Project, tasks: readonly Task[]) {
  const total = tasks.length
  const done = tasks.filter(task => task.completedAt !== null).length
  const measure = (project.progressMode === 'measure' || total === 0) ? project.measure : null
  const ratio = measure ? measureProgress(measure) : total ? done / total : null
  return { total, done, measure, ratio }
}

/** Older goals inherit their projects from the progress source until an explicit selection is saved. */
export function goalProjects(goal: Goal, projects: readonly Project[]): Project[] {
  if (goal.linkedProjectIds) {
    const linked = new Set(goal.linkedProjectIds)
    return projects.filter(project => linked.has(project.id))
  }
  if (goal.projectId) return projects.filter(project => project.id === goal.projectId)
  if (!goal.folderId) return []
  return projects.filter(project => project.folderId === goal.folderId && (!goal.folderActiveOnly || project.status === 'active'))
}

export function goalMeasure(goal: Goal, folders: readonly Folder[]): Measure | null {
  if (goal.folderId) return goal.folderActiveOnly ? null : folders.find(f => f.id === goal.folderId)?.measure ?? null
  return goal.measure
}
export type GoalProgressDetail = {
  measure: Measure | null
  source: 'folder' | 'manual' | 'none'
  /** Clamped [0, 1] for visual bar fill; null when measure or target is absent. */
  progress: number | null
  /** Unclamped ratio (e.g. 1.3 for 65000/50000); null when measure or target is absent. */
  rawRatio: number | null
  exceeded: boolean
}
export function goalProgressDetail(goal: Goal, folders: readonly Folder[]): GoalProgressDetail {
  const measure = goalMeasure(goal, folders)
  const source = goal.folderId ? 'folder' : measure ? 'manual' : 'none'
  const progress = measureProgress(measure)
  if (!measure || progress === null) return { measure, source, progress: null, rawRatio: null, exceeded: false }
  const rawRatio = measure.kind === 'boolean' ? (measure.current ? 1 : 0) : measure.current / measure.target!
  return { measure, source, progress, rawRatio, exceeded: rawRatio > 1 }
}
