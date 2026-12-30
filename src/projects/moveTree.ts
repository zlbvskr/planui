import type { ProjectKind } from '../domain/project-tree'
import type { Dataset, Folder, Project, Stage } from '../domain/types'

export type MoveFolderOption = {
  value: string
  title: string
  color: string
  projectCount: number
  isCurrent: boolean
}

export type MoveStageNode = {
  value: string
  title: string
  number: number | null
  isCurrent: boolean
}

export type MoveProjectNode = {
  value: string
  title: string
  status: Project['status']
  isCurrent: boolean
  stages: MoveStageNode[]
}

export type MoveFolderGroup = {
  folderId: string | null
  title: string | null
  color: string | null
  projects: MoveProjectNode[]
}

export type MoveDestinationTree =
  | {
      kind: 'projects'
      rootSelected: boolean
      folders: MoveFolderOption[]
    }
  | {
      kind: 'stages' | 'tasks'
      includeRootOption: boolean
      rootIsCurrent: boolean
      groups: MoveFolderGroup[]
    }

function sortFolders(folders: readonly Folder[]): Folder[] {
  return [...folders].sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))
}

function sortProjects(projects: readonly Project[]): Project[] {
  return [...projects].sort((a, b) => a.priority - b.priority || a.order - b.order || a.title.localeCompare(b.title))
}

function sortStages(stages: readonly Stage[]): Stage[] {
  return [...stages].sort(
    (a, b) => (a.number ?? Number.MAX_SAFE_INTEGER) - (b.number ?? Number.MAX_SAFE_INTEGER) || a.order - b.order,
  )
}

export function buildMoveDestinationTree(
  data: Pick<Dataset, 'folders' | 'projects' | 'stages' | 'tasks'>,
  kind: Exclude<ProjectKind, 'folders'>,
  itemId: string,
  rawQuery = '',
): MoveDestinationTree {
  const query = rawQuery.trim().toLocaleLowerCase()
  const sortedFolders = sortFolders(data.folders)

  if (kind === 'projects') {
    const project = data.projects.find(p => p.id === itemId) ?? null
    const currentFolderId = project?.folderId ?? null
    const folders: MoveFolderOption[] = sortedFolders
      .filter(f => !query || f.title.toLocaleLowerCase().includes(query))
      .map(folder => ({
        value: folder.id,
        title: folder.title,
        color: folder.color,
        projectCount: data.projects.filter(p => p.folderId === folder.id && p.status !== 'completed').length,
        isCurrent: currentFolderId === folder.id,
      }))
    return {
      kind: 'projects',
      rootSelected: currentFolderId === null,
      folders,
    }
  }

  const currentTask = kind === 'tasks' ? data.tasks.find(t => t.id === itemId) ?? null : null
  const currentStage = kind === 'stages' ? data.stages.find(s => s.id === itemId) ?? null : null
  const currentProjectId = kind === 'tasks' ? currentTask?.projectId ?? null : currentStage?.projectId ?? null
  const currentStageId = kind === 'tasks' ? currentTask?.stageId ?? null : null

  const eligibleProjects = sortProjects(
    data.projects.filter(p => p.status !== 'completed' || p.id === currentProjectId),
  )

  const buildGroup = (folder: Folder | null, projectsInGroup: Project[]): MoveFolderGroup | null => {
    const folderMatches = Boolean(query && folder && folder.title.toLocaleLowerCase().includes(query))
    const projectNodes: MoveProjectNode[] = []

    for (const project of projectsInGroup) {
      const projectMatches = !query || folderMatches || project.title.toLocaleLowerCase().includes(query)
      const allStages =
        kind === 'tasks'
          ? sortStages(data.stages.filter(s => s.projectId === project.id)).map(stage => ({
              value: stage.id,
              title: stage.title,
              number: stage.number,
              isCurrent: currentStageId === stage.id,
            }))
          : []

      const filteredStages = projectMatches
        ? allStages
        : allStages.filter(s => s.title.toLocaleLowerCase().includes(query))

      if (!projectMatches && filteredStages.length === 0) continue

      projectNodes.push({
        value: project.id,
        title: project.title,
        status: project.status,
        isCurrent:
          kind === 'stages'
            ? currentProjectId === project.id
            : currentProjectId === project.id && currentStageId === null,
        stages: filteredStages,
      })
    }

    if (projectNodes.length === 0) return null
    return {
      folderId: folder?.id ?? null,
      title: folder?.title ?? null,
      color: folder?.color ?? null,
      projects: projectNodes,
    }
  }

  const groups: MoveFolderGroup[] = []
  for (const folder of sortedFolders) {
    const group = buildGroup(
      folder,
      eligibleProjects.filter(p => p.folderId === folder.id),
    )
    if (group) groups.push(group)
  }

  const unfoldered = buildGroup(
    null,
    eligibleProjects.filter(p => p.folderId === null),
  )
  if (unfoldered) groups.push(unfoldered)

  return {
    kind,
    includeRootOption: kind === 'tasks',
    rootIsCurrent: kind === 'tasks' && currentProjectId === null,
    groups,
  }
}

export function computeProjectReorderUpdates(
  orderedProjects: readonly Pick<Project, 'id' | 'priority'>[],
  movedId?: string,
): Array<{ id: string; order: number; priority: Project['priority'] }> {
  const result = orderedProjects.map((project, index) => ({
    id: project.id,
    order: index,
    priority: project.priority,
  }))
  if (!movedId) return result

  const movedIndex = result.findIndex(item => item.id === movedId)
  if (movedIndex === -1) return result

  const prev = movedIndex > 0 ? result[movedIndex - 1]! : null
  const next = movedIndex < result.length - 1 ? result[movedIndex + 1]! : null
  const current = result[movedIndex]!

  if (prev && current.priority < prev.priority) {
    current.priority = prev.priority
  } else if (next && current.priority > next.priority) {
    current.priority = next.priority
  }
  return result
}
