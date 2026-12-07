import type { BlockerEntityKind, Dataset, Project, ProjectBlockerRef, Wish } from './types'

export type ResolvedBlocker =
  | { kind: BlockerEntityKind; id: string; title: string; active: boolean }
  | { kind: 'text'; title: string; active: true }

export function hasProjectBlockerCycle(
  projects: readonly Pick<Project, 'id' | 'blockerRef'>[],
  projectId: string,
  candidateRef: ProjectBlockerRef | null,
): boolean {
  if (!candidateRef || candidateRef.kind !== 'projects') return false
  if (candidateRef.id === projectId) return true
  const byId = new Map(projects.map(p => [p.id, p]))
  const visited = new Set<string>([projectId])
  let cursor: string | null = candidateRef.id
  while (cursor) {
    if (visited.has(cursor)) return true
    visited.add(cursor)
    const next = byId.get(cursor)
    cursor = next?.blockerRef?.kind === 'projects' ? next.blockerRef.id : null
  }
  return false
}

export function findBlockerEntity(
  data: Pick<Dataset, 'goals' | 'projects' | 'tasks'>,
  ref: ProjectBlockerRef,
): { title: string; active: boolean } | null {
  if (ref.kind === 'goals') {
    const goal = data.goals.find(g => g.id === ref.id)
    if (!goal) return null
    return { title: goal.title, active: !goal.completedAt && !goal.archivedAt }
  }
  if (ref.kind === 'projects') {
    const project = data.projects.find(p => p.id === ref.id)
    if (!project) return null
    return { title: project.title, active: project.status !== 'completed' }
  }
  const task = data.tasks.find(t => t.id === ref.id)
  if (!task) return null
  return { title: task.title, active: task.completedAt === null }
}

export function resolveProjectBlocker(
  data: Pick<Dataset, 'goals' | 'projects' | 'tasks'>,
  project: Pick<Project, 'blocker' | 'blockerRef'>,
): ResolvedBlocker | null {
  if (project.blockerRef) {
    const found = findBlockerEntity(data, project.blockerRef)
    if (found) {
      return {
        kind: project.blockerRef.kind,
        id: project.blockerRef.id,
        title: found.title,
        active: found.active,
      }
    }
  }
  if (project.blocker && project.blocker.trim().length > 0) {
    return { kind: 'text', title: project.blocker.trim(), active: true }
  }
  return null
}

export type AutoUnblockUpdate = {
  projectId: string
  previous: { blockerRef: ProjectBlockerRef | null; status: Project['status'] }
  next: { blockerRef: null; status: Project['status'] }
  unblocked: boolean
}

export function computeAutoUnblockedProjects(params: {
  projects: readonly Project[]
  wishes: readonly Pick<Wish, 'unlocksProjectId' | 'purchasedAt'>[]
  disappearedKind: BlockerEntityKind
  disappearedIds: ReadonlySet<string>
  today?: string
}): AutoUnblockUpdate[] {
  const { projects, wishes, disappearedKind, disappearedIds, today } = params
  if (disappearedIds.size === 0) return []

  const updates: AutoUnblockUpdate[] = []
  for (const project of projects) {
    const ref = project.blockerRef
    if (!ref || ref.kind !== disappearedKind || !disappearedIds.has(ref.id)) continue

    const hasPendingWish = wishes.some(
      wish => wish.unlocksProjectId === project.id && !wish.purchasedAt,
    )
    const hasManualBlocker = Boolean(project.blocker && project.blocker.trim().length > 0)

    const shouldActivate =
      !hasPendingWish &&
      !hasManualBlocker &&
      (project.status === 'queued' ||
        project.status === 'inactive' ||
        (project.status === 'scheduled' && Boolean(today && project.startDate && project.startDate <= today)))

    const nextStatus: Project['status'] = shouldActivate ? 'active' : project.status
    updates.push({
      projectId: project.id,
      previous: { blockerRef: ref, status: project.status },
      next: { blockerRef: null, status: nextStatus },
      unblocked: nextStatus === 'active' && project.status !== 'active',
    })
  }
  return updates
}
