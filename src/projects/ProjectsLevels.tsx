import { PROJECT_STATUSES } from '../domain/schemas'
import type { ProjectItem, ProjectLocation } from '../domain/project-tree'
import type { Dataset, Folder, Project, Stage, Task } from '../domain/types'
import { DsButton, DsCard, DsCollapsible, DsEmptyState, DsIcon, DsIconButton, DsRow } from '../ds/components'
import { DsBackRow } from '../ds/DsBackRow'
import { t, useLocale } from '../i18n'
import {
  ProjectHeaderBlock,
  ProjectSwipeCard,
  ProjectTaskRows,
  StageHeaderRow,
} from './ProjectCards'
import {
  buildStageSectionSummary,
  buildTaskRowMeta,
  pluralProjects,
  type ProjectCardSummary,
} from './projectHelpers'

export type ProjectFilter = 'active' | 'completed' | 'all'

export type ProjectEditorTarget = {
  item: ProjectItem
  initialAction: 'edit' | 'delete'
}

export function ProjectsRootLevel({
  snapshot,
  filter,
  foldersSorted,
  archivedAllProjects,
  completedStandaloneTasks,
  rootProjects,
  todayIso,
  newFolderIds,
  newProjectIds,
  onNavigate,
  onOpenEditor,
  onSwipeDeleteFolder,
  onSwipeDeleteProject,
  onRestoreTask,
  onEditTask,
  onSwipeDeleteTask,
  onCreate,
}: {
  snapshot: Dataset
  filter: ProjectFilter
  foldersSorted: Folder[]
  archivedAllProjects: Project[]
  completedStandaloneTasks: Task[]
  rootProjects: Project[]
  todayIso: string
  newFolderIds: ReadonlySet<string>
  newProjectIds: ReadonlySet<string>
  onNavigate: (loc: ProjectLocation) => void
  onOpenEditor: (editor: ProjectEditorTarget) => void
  onSwipeDeleteFolder: (folder: Folder) => void
  onSwipeDeleteProject: (project: Project) => void
  onRestoreTask: (task: Task) => void
  onEditTask: (task: Task) => void
  onSwipeDeleteTask: (task: Task) => void
  onCreate?: () => void
}) {
  const locale = useLocale()
  return (
    <>
      {filter !== 'completed' && foldersSorted.length > 0 && (
        <DsCard flush>
          <ul className="ds-row-list proj-folder-list">
            {foldersSorted.map(folder => {
              const count = snapshot.projects.filter(
                p => p.folderId === folder.id && (filter === 'active' ? p.status === 'active' : true),
              ).length
              const isEmptyFolder =
                !snapshot.projects.some(p => p.folderId === folder.id) &&
                !snapshot.goals.some(g => g.folderId === folder.id)
              const editFolder = () =>
                onOpenEditor({
                  item: { kind: 'folders', id: folder.id, title: folder.title },
                  initialAction: 'edit',
                })
              return (
                <DsRow
                  key={folder.id}
                  dotColor={folder.color}
                  entering={newFolderIds.has(folder.id)}
                  collapseOnSwipeLeft={isEmptyFolder}
                  title={folder.title}
                  meta={pluralProjects(count)}
                  trailingAction={
                    <DsIconButton
                      variant="ghost"
                      className="proj-more-btn"
                      aria-label={t('common.moreActions', { title: folder.title }, locale)}
                      onClick={editFolder}
                    >
                      <DsIcon name="more" size={20} />
                    </DsIconButton>
                  }
                  onTap={() => onNavigate({ kind: 'folders', id: folder.id })}
                  onLongPress={editFolder}
                  onSwipeLeft={() => onSwipeDeleteFolder(folder)}
                />
              )
            })}
          </ul>
        </DsCard>
      )}

      {filter === 'completed' ? (
        <>
          {archivedAllProjects.length > 0 && (
            <div className="proj-card-list">
              {archivedAllProjects.map(project => (
                <ProjectSwipeCard
                  key={project.id}
                  data={snapshot}
                  project={project}
                  today={todayIso}
                  entering={newProjectIds.has(project.id)}
                  onOpen={() => onNavigate({ kind: 'projects', id: project.id })}
                  onEdit={() =>
                    onOpenEditor({
                      item: { kind: 'projects', id: project.id, title: project.title },
                      initialAction: 'edit',
                    })
                  }
                  onDelete={() => onSwipeDeleteProject(project)}
                />
              ))}
            </div>
          )}

          {completedStandaloneTasks.length > 0 && (
            <DsCard flush>
              <ul className="ds-row-list">
                {completedStandaloneTasks.map(task => (
                  <DsRow
                    key={task.id}
                    checkbox
                    done
                    title={task.title}
                    meta={buildTaskRowMeta(task)}
                    onToggleCheck={() => onRestoreTask(task)}
                    onTap={() => onEditTask(task)}
                    onLongPress={() => onEditTask(task)}
                    onSwipeLeft={() => onSwipeDeleteTask(task)}
                  />
                ))}
              </ul>
            </DsCard>
          )}

          {archivedAllProjects.length === 0 && completedStandaloneTasks.length === 0 && (
            <DsEmptyState icon="projects" message={t('projects.emptyCompleted')} />
          )}
        </>
      ) : (
        <>
          {rootProjects.length > 0 && <ProjectStatusSections projects={rootProjects} filter={filter} {...{ snapshot, todayIso, newProjectIds, onNavigate, onOpenEditor, onSwipeDeleteProject }} />}

          {foldersSorted.length === 0 && rootProjects.length === 0 && (
            <DsEmptyState
              icon="projects"
              message={t('projects.empty')}
              actionLabel={t('projects.createAction')}
              onAction={onCreate}
            />
          )}
        </>
      )}
    </>
  )
}

export function ProjectsFolderLevel({
  snapshot,
  activeFolder,
  folderProjects,
  filter,
  todayIso,
  hasHeaderBack,
  newProjectIds,
  onBack,
  onNavigate,
  onOpenEditor,
  onSwipeDeleteProject,
  onCreate,
}: {
  snapshot: Dataset
  activeFolder: Folder
  folderProjects: Project[]
  filter: ProjectFilter
  todayIso: string
  hasHeaderBack: boolean
  newProjectIds: ReadonlySet<string>
  onBack: () => void
  onNavigate: (loc: ProjectLocation) => void
  onOpenEditor: (editor: ProjectEditorTarget) => void
  onSwipeDeleteProject: (project: Project) => void
  onCreate?: () => void
}) {
  const locale = useLocale()
  const editActiveFolder = () =>
    onOpenEditor({
      item: { kind: 'folders', id: activeFolder.id, title: activeFolder.title },
      initialAction: 'edit',
    })
  return (
    <>
      {!hasHeaderBack && (
        <DsBackRow
          label={t('nav.projects', undefined, locale)}
          onBack={onBack}
          onLongPress={editActiveFolder}
        />
      )}

      <div className="proj-folder-header">
        <span
          className="proj-folder-dot"
          style={{ background: activeFolder.color }}
          aria-hidden="true"
        />
        <div className="proj-folder-heading">
          <h2 className="ds-t-card">{activeFolder.title}</h2>
          <p className="ds-t-meta ds-num">{pluralProjects(folderProjects.length)}</p>
        </div>
        <DsIconButton
          variant="ghost"
          className="proj-more-btn"
          aria-label={t('common.moreActions', { title: activeFolder.title }, locale)}
          onClick={editActiveFolder}
        >
          <DsIcon name="more" size={20} />
        </DsIconButton>
      </div>

      {folderProjects.length > 0 ? (
        <ProjectStatusSections projects={folderProjects} filter={filter} {...{ snapshot, todayIso, newProjectIds, onNavigate, onOpenEditor, onSwipeDeleteProject }} />
      ) : (
        <DsEmptyState
          icon="projects"
          message={filter === 'completed' ? t('projects.emptyCompleted') : t('projects.empty')}
          actionLabel={filter === 'completed' ? undefined : t('projects.createAction')}
          onAction={filter === 'completed' ? undefined : onCreate}
        />
      )}
    </>
  )
}

function ProjectStatusSections({ projects, filter, snapshot, todayIso, newProjectIds, onNavigate, onOpenEditor, onSwipeDeleteProject }: {
  projects: Project[]
  filter: ProjectFilter
  snapshot: Dataset
  todayIso: string
  newProjectIds: ReadonlySet<string>
  onNavigate: (loc: ProjectLocation) => void
  onOpenEditor: (editor: ProjectEditorTarget) => void
  onSwipeDeleteProject: (project: Project) => void
}) {
  const statuses = filter === 'completed' ? ['completed'] as const : PROJECT_STATUSES
  return statuses.map(status => {
    const entries = projects.filter(project => project.status === status)
    if (!entries.length) return null
    const cards = (
      <div className="proj-card-list">
        {entries.map(project => (
          <ProjectSwipeCard key={project.id} data={snapshot} project={project} today={todayIso}
            entering={newProjectIds.has(project.id)}
            onOpen={() => onNavigate({ kind: 'projects', id: project.id })}
            onEdit={() => onOpenEditor({ item: { kind: 'projects', id: project.id, title: project.title }, initialAction: 'edit' })}
            onDelete={() => onSwipeDeleteProject(project)} />
        ))}
      </div>
    )
    return status === 'active' || filter === 'completed'
      ? <div key={status}>{cards}</div>
      : <details key={status} className="proj-status-section" open={filter === 'all' || undefined}>
          <summary>{t('projects.status.' + status as `projects.status.${Project['status']}`)} · {entries.length}</summary>
          {cards}
        </details>
  })
}

export function ProjectsProjectLevel({
  snapshot,
  activeProject,
  activeProjectFolder,
  activeProjectColor,
  activeProjectSummary,
  projectDirectTasks,
  projectStages,
  orderedProjectStages,
  filter,
  hasHeaderBack,
  newTaskIds,
  stageOpenOverrides,
  stageDrag,
  registerStageEl,
  onBack,
  onOpenEditor,
  onToggleTaskCheck,
  onEditTask,
  onDeleteTask,
  onToggleTaskReady,
  onToggleStage,
  onStartStageReorder,
  onMoveStageReorder,
  onEndStageReorder,
  onCancelStageReorder,
  onSwipeDeleteStage,
  onCreateStageTask,
  onCreate,
}: {
  snapshot: Dataset
  activeProject: Project
  activeProjectFolder: Folder | null
  activeProjectColor: string
  activeProjectSummary: ProjectCardSummary
  projectDirectTasks: Task[]
  projectStages: Stage[]
  orderedProjectStages: Stage[]
  filter: ProjectFilter
  hasHeaderBack: boolean
  newTaskIds: ReadonlySet<string>
  stageOpenOverrides: Record<string, boolean>
  stageDrag: { stageId: string; offsetY: number; settling: boolean } | null
  registerStageEl: (id: string, el: HTMLElement | null) => void
  onBack: () => void
  onOpenEditor: (editor: ProjectEditorTarget) => void
  onToggleTaskCheck: (task: Task) => void
  onEditTask: (task: Task) => void
  onDeleteTask: (task: Task) => void
  onToggleTaskReady: (task: Task) => void
  onToggleStage: (stageId: string, defaultOpen: boolean) => void
  onStartStageReorder: (stageId: string, stageTitle: string, pointerId: number, clientY: number) => void
  onMoveStageReorder: (pointerId: number, clientY: number) => void
  onEndStageReorder: (pointerId: number) => void
  onCancelStageReorder: (pointerId: number) => void
  onSwipeDeleteStage: (stage: Stage) => void
  onCreateStageTask: (id: string) => void
  onCreate?: () => void
}) {
  useLocale()
  return (
    <>
      {!hasHeaderBack && (
        <DsBackRow
          label={activeProjectFolder ? activeProjectFolder.title : t('nav.projects')}
          onBack={onBack}
        />
      )}

      <ProjectHeaderBlock
        title={activeProject.title}
        metaPrefix={activeProjectSummary.metaPrefix}
        deadlineText={activeProjectSummary.deadlineText}
        deadlineOverdue={activeProjectSummary.deadlineOverdue}
        progress={activeProjectSummary.progress}
        color={activeProjectColor}
        archived={activeProject.status === 'completed'}
        onLongPress={() =>
          onOpenEditor({
            item: { kind: 'projects', id: activeProject.id, title: activeProject.title },
            initialAction: 'edit',
          })
        }
      />

      {/* Direct tasks without stage FIRST */}
      {projectDirectTasks.length > 0 && (
        <ProjectTaskRows
          tasks={projectDirectTasks}
          newTaskIds={newTaskIds}
          onToggleCheck={onToggleTaskCheck}
          onEdit={onEditTask}
          onDelete={onDeleteTask}
          onToggleReady={onToggleTaskReady}
        />
      )}

      {/* Stage sections below direct tasks */}
      {orderedProjectStages.map(stage => {
        const summary = buildStageSectionSummary(snapshot, stage)
        if (filter === 'completed' && !summary.completed) return null
        const stageTasks = snapshot.tasks
          .filter(t => t.stageId === stage.id)
          .filter(t => (filter === 'completed' ? Boolean(t.completedAt) : true))
          .sort((a, b) => {
            const doneDiff = Number(Boolean(a.completedAt)) - Number(Boolean(b.completedAt))
            return doneDiff !== 0 ? doneDiff : a.order - b.order
          })
        const defaultOpen = !summary.completed
        const isOpen = stageOpenOverrides[stage.id] ?? defaultOpen
        const isReordering = stageDrag?.stageId === stage.id
        const isSettling = isReordering && Boolean(stageDrag?.settling)

        return (
          <section
            key={stage.id}
            ref={el => registerStageEl(stage.id, el)}
            className="proj-stage-section"
            aria-label={stage.title}
            data-stage-id={stage.id}
            data-reordering={isReordering ? 'true' : undefined}
            data-settling={isSettling ? 'true' : undefined}
            style={
              isReordering
                ? {
                    transform: `translate3d(0, ${stageDrag.offsetY}px, 0) scale(${isSettling ? 1 : 1.03})`,
                  }
                : undefined
            }
          >
            <div className="proj-stage-actions">
            <StageHeaderRow
              headerText={summary.headerText}
              progress={summary.progress}
              color={activeProjectColor}
              completed={summary.completed}
              expanded={isOpen}
              canReorder={projectStages.length >= 2}
              onToggle={() => onToggleStage(stage.id, defaultOpen)}
              onStartReorder={(pointerId, clientY) =>
                onStartStageReorder(stage.id, stage.title, pointerId, clientY)
              }
              onMoveReorder={onMoveStageReorder}
              onEndReorder={onEndStageReorder}
              onCancelReorder={onCancelStageReorder}
              onSwipeLeft={() => onSwipeDeleteStage(stage)}
            />
            <DsButton variant="circle" aria-label={t('projects.addStageTask', { title: stage.title })} onClick={() => onCreateStageTask(stage.id)}>
              <DsIcon name="plus" size={16} />
            </DsButton>
            </div>

            {stageTasks.length > 0 && (
              <DsCollapsible open={isOpen}>
                <ProjectTaskRows
                  tasks={stageTasks}
                  newTaskIds={newTaskIds}
                  onToggleCheck={onToggleTaskCheck}
                  onEdit={onEditTask}
                  onDelete={onDeleteTask}
                  onToggleReady={onToggleTaskReady}
                />
              </DsCollapsible>
            )}
          </section>
        )
      })}

      {projectDirectTasks.length === 0 && projectStages.length === 0 && (
        <DsEmptyState
          icon="projects"
          message={t('projects.emptyTasks')}
          actionLabel={filter === 'completed' ? undefined : t('projects.addTaskAction')}
          onAction={filter === 'completed' ? undefined : onCreate}
        />
      )}
    </>
  )
}
