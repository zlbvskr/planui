import type { Dataset } from './types'
export type ProjectKind = 'folders' | 'projects' | 'stages' | 'tasks'
export type ProjectLocation = { kind: 'root'; id?: never } | { kind: 'folders' | 'projects' | 'stages'; id: string }
export type ProjectItem = { kind: ProjectKind; id: string; title: string }
export function projectParent(data: Dataset, location: ProjectLocation): ProjectLocation {
  if (location.kind === 'stages') { const stage = data.stages.find(s => s.id === location.id); if (stage) return { kind: 'projects', id: stage.projectId } }
  if (location.kind === 'projects') { const p = data.projects.find(p => p.id === location.id); if (p?.folderId) return { kind: 'folders', id: p.folderId } }
  return { kind: 'root' }
}
