import { getProjectLifecycle } from '../domain/mission-graph'
import { PROJECT_LIFECYCLES } from '../domain/schemas'
import type { Project, ProjectLifecycle } from '../domain/types'
import type { TranslationKey } from '../i18n'

export type ProjectFilter = 'active' | 'limited' | 'queued' | 'frozen' | 'completed' | 'all'

export const LIFECYCLE_FILTER_OPTIONS: readonly { value: ProjectFilter; labelKey: TranslationKey }[] = [
  { value: 'active', labelKey: 'mission.lifecycle.active' },
  { value: 'limited', labelKey: 'mission.lifecycle.limited' },
  { value: 'queued', labelKey: 'mission.lifecycle.queued' },
  { value: 'frozen', labelKey: 'mission.lifecycle.frozen' },
  { value: 'completed', labelKey: 'filter.completed' },
  { value: 'all', labelKey: 'filter.all' },
]

export function matchesProjectFilter(
  project: Pick<Project, 'lifecycle' | 'status'>,
  filter: ProjectFilter,
): boolean {
  const mode = getProjectLifecycle(project)
  if (filter === 'all') return true
  if (filter === 'completed') return mode === 'completed' || mode === 'archived'
  return mode === filter
}

export function isProjectVisibleInFilter(
  project: Pick<Project, 'lifecycle' | 'status'>,
  filter: ProjectFilter,
): boolean {
  if (filter === 'active') {
    const mode = getProjectLifecycle(project)
    return mode === 'active' || mode === 'queued'
  }
  return matchesProjectFilter(project, filter)
}

export function getProjectSectionModes(filter: ProjectFilter): readonly ProjectLifecycle[] {
  if (filter === 'active') return ['active', 'queued']
  if (filter === 'completed') return ['completed', 'archived']
  if (filter === 'all') return PROJECT_LIFECYCLES
  return [filter]
}

export function orderProjectsForFilter<T extends Pick<Project, 'lifecycle' | 'status' | 'priority' | 'order'>>(
  projects: readonly T[],
  filter: ProjectFilter,
): T[] {
  const visible = projects.filter(project => isProjectVisibleInFilter(project, filter))
  const modeRank = (project: T): number => {
    const mode = getProjectLifecycle(project)
    if (filter === 'active') return mode === 'active' ? 0 : 1
    if (filter === 'all') {
      const idx = PROJECT_LIFECYCLES.indexOf(mode)
      return idx === -1 ? PROJECT_LIFECYCLES.length : idx
    }
    return 0
  }
  return [...visible].sort(
    (a, b) => modeRank(a) - modeRank(b) || a.priority - b.priority || a.order - b.order,
  )
}

export function countProjectsByLifecycle(
  projects: readonly Pick<Project, 'lifecycle' | 'status'>[],
): Record<ProjectFilter, number> {
  const counts: Record<ProjectFilter, number> = {
    active: 0,
    limited: 0,
    queued: 0,
    frozen: 0,
    completed: 0,
    all: projects.length,
  }
  for (const project of projects) {
    const mode = getProjectLifecycle(project)
    if (mode === 'completed' || mode === 'archived') counts.completed += 1
    else counts[mode] += 1
  }
  return counts
}
