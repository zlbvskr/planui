import { PROJECT_STATUSES } from '../domain/schemas'
import type { ProjectItem, ProjectLocation } from '../domain/project-tree'
import type { Dataset, Folder, Project, Stage, Task } from '../domain/types'
import { DsButton, DsCard, DsCollapsible, DsEmptyState, DsIcon, DsIconButton, DsRow } from '../ds/components'
import { DsBackRow } from '../ds/DsBackRow'
import { t, useLocale } from '../i18n'
import {
  FolderDraggableRow,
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

export type ActiveDragVisual = {
  id: string
  offsetY: number
  settling: boolean
}

export type ProjectSectionDragProps = {
  projectDrag: (ActiveDragVisual & { status: Project['status']; orderIds: string[] }) | null
  canDropIntoFolder?: boolean
  registerProjectEl: (projectId: string, el: HTMLElement | null) => void
  onStartProjectReorder: (
    project: Project,
    sectionProjectIds: string[],
    pointerId: number,
    clientX: number,
    clientY: number,
  ) => void
  onMoveProjectReorder: (pointerId: number, clientX: number, clientY: number) => void
  onEndProjectReorder: (pointerId: number) => void
  onCancelProjectReorder: (pointerId: number) => void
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
  folderDrag,
  hoveredFolderId,
  registerFolderEl,
  onStartFolderReorder,
  onMoveFolderReorder,
  onEndFolderReorder,
  onCancelFolderReorder,
  projectDragProps,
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
  folderDrag: ActiveDragVisual | null
  hoveredFolderId: string | null
  registerFolderEl: (folderId: string, el: HTMLElement | null) => void
  onStartFolderReorder: (folder: Folder, pointerId: number, clientY: number) => void
  onMoveFolderReorder: (pointerId: number, clientY: number) => void
  onEndFolderReorder: (pointerId: number) => void
  onCancelFolderReorder: (pointerId: number) => void
  projectDragProps: ProjectSectionDragProps
  onNavigate: (loc: ProjectLocation) => void
  onOpenEditor: (editor: ProjectEditorTarget) => void
  onSwipeDeleteFolder: (folder: Folder) => void
  onSwipeDeleteProject: (project: Project) => void
  onRestoreTask: (task: Task) => void
  onEditTask: (task: Task) => void
  onSwipeDeleteTask: (task: Task) => void
  onCreate?: () => void
}) {
  useLocale()
  const hasFolderDrag = Boolean(folderDrag)

  return (
    <>
      {filter !== 'completed' && foldersSorted.length > 0 && (
        <DsCard flush className={hasFolderDrag ? 'proj-drag-overflow' : undefined}>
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
              const isReordering = folderDrag?.id === folder.id
              return (
                <FolderDraggableRow
                  key={folder.id}
                  folder={folder}
                  count={count}
                  isEmptyFolder={isEmptyFolder}
                  entering={newFolderIds.has(folder.id)}
                  canReorder={foldersSorted.length >= 2}
                  isReordering={isReordering}
                  isSettling={isReordering && Boolean(folderDrag?.settling)}
                  reorderOffsetY={isReordering ? folderDrag.offsetY : 0}
                  isDropTarget={hoveredFolderId === folder.id}
                  registerEl={el => registerFolderEl(folder.id, el)}
                  onTap={() => onNavigate({ kind: 'folders', id: folder.id })}
                  onEdit={editFolder}
                  onDelete={() => onSwipeDeleteFolder(folder)}
                  onStartReorder={(pointerId, clientY) => onStartFolderReorder(folder, pointerId, clientY)}
                  onMoveReorder={onMoveFolderReorder}
                  onEndReorder={onEndFolderReorder}
                  onCancelReorder={onCancelFolderReorder}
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
          {rootProjects.length > 0 && (
            <ProjectStatusSections
              projects={rootProjects}
              filter={filter}
              {...{
                snapshot,
                todayIso,
                newProjectIds,
                onNavigate,
                onOpenEditor,
                onSwipeDeleteProject,
                projectDragProps: {
                  ...projectDragProps,
                  canDropIntoFolder: foldersSorted.length > 0,
                },
              }}
            />
          )}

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
  projectDragProps,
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
  projectDragProps: ProjectSectionDragProps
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
        <ProjectStatusSections
          projects={folderProjects}
          filter={filter}
          {...{
            snapshot,
            todayIso,
            newProjectIds,
            onNavigate,
            onOpenEditor,
            onSwipeDeleteProject,
            projectDragProps,
          }}
        />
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

function ProjectStatusSections({
  projects,
  filter,
  snapshot,
  todayIso,
  newProjectIds,
  projectDragProps,
  onNavigate,
  onOpenEditor,
  onSwipeDeleteProject,
}: {
  projects: Project[]
  filter: ProjectFilter
  snapshot: Dataset
  todayIso: string
  newProjectIds: ReadonlySet<string>
  projectDragProps: ProjectSectionDragProps
  onNavigate: (loc: ProjectLocation) => void
  onOpenEditor: (editor: ProjectEditorTarget) => void
  onSwipeDeleteProject: (project: Project) => void
}) {
  const statuses = filter === 'completed' ? (['completed'] as const) : PROJECT_STATUSES
  const {
    projectDrag,
    canDropIntoFolder = false,
    registerProjectEl,
    onStartProjectReorder,
    onMoveProjectReorder,
    onEndProjectReorder,
    onCancelProjectReorder,
  } = projectDragProps

  return statuses.map(status => {
    const rawEntries = projects.filter(project => project.status === status)
    if (!rawEntries.length) return null
    const entries =
      projectDrag && projectDrag.status === status
        ? projectDrag.orderIds
            .map(id => rawEntries.find(p => p.id === id))
            .filter((p): p is Project => Boolean(p))
        : rawEntries
    const sectionIds = rawEntries.map(p => p.id)
    const canDragSection = filter !== 'completed' && (rawEntries.length >= 2 || canDropIntoFolder)

    const cards = (
      <div className="proj-card-list">
        {entries.map(project => {
          const isReordering = projectDrag?.id === project.id
          return (
            <ProjectSwipeCard
              key={project.id}
              data={snapshot}
              project={project}
              today={todayIso}
              entering={newProjectIds.has(project.id)}
              canDrag={canDragSection}
              isReordering={isReordering}
              isSettling={isReordering && Boolean(projectDrag?.settling)}
              reorderOffsetY={isReordering ? projectDrag.offsetY : 0}
              registerEl={el => registerProjectEl(project.id, el)}
              onOpen={() => onNavigate({ kind: 'projects', id: project.id })}
              onEdit={() =>
                onOpenEditor({
                  item: { kind: 'projects', id: project.id, title: project.title },
                  initialAction: 'edit',
                })
              }
              onDelete={() => onSwipeDeleteProject(project)}
              onStartReorder={(pointerId, clientX, clientY) =>
                onStartProjectReorder(project, sectionIds, pointerId, clientX, clientY)
              }
              onMoveReorder={onMoveProjectReorder}
              onEndReorder={onEndProjectReorder}
              onCancelReorder={onCancelProjectReorder}
            />
          )
        })}
      </div>
    )
    return status === 'active' || filter === 'completed' ? (
      <div key={status}>{cards}</div>
    ) : (
      <details key={status} className="proj-status-section" open={filter === 'all' || undefined}>
        <summary>
          {t(('projects.status.' + status) as `projects.status.${Project['status']}`)} · {entries.length}
        </summary>
        {cards}
      </details>
    )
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
  taskDrag,
  hoveredTaskContainerId,
  registerStageEl,
  registerTaskEl,
  registerTaskDropZone,
  onBack,
  onOpenEditor,
  onToggleTaskCheck,
  onToggleSubtask,
  onEditTask,
  onDeleteTask,
  onToggleTaskReady,
  onStartTaskDrag,
  onMoveTaskDrag,
  onEndTaskDrag,
  onCancelTaskDrag,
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
  taskDrag: {
    taskId: string
    containerId: string
    orderIds: string[]
    offsetY: number
    settling: boolean
  } | null
  hoveredTaskContainerId: string | null
  registerStageEl: (id: string, el: HTMLElement | null) => void
  registerTaskEl: (taskId: string, el: HTMLElement | null) => void
  registerTaskDropZone: (containerId: string, el: HTMLElement | null) => void
  onBack: () => void
  onOpenEditor: (editor: ProjectEditorTarget) => void
  onToggleTaskCheck: (task: Task) => void
  onToggleSubtask: (task: Task, subtaskId: string) => void
  onEditTask: (task: Task) => void
  onDeleteTask: (task: Task) => void
  onToggleTaskReady: (task: Task) => void
  onStartTaskDrag: (
    task: Task,
    containerId: string,
    containerTasks: readonly Task[],
    pointerId: number,
    clientX: number,
    clientY: number,
  ) => void
  onMoveTaskDrag: (pointerId: number, clientX: number, clientY: number) => void
  onEndTaskDrag: (pointerId: number) => void
  onCancelTaskDrag: (pointerId: number) => void
  onToggleStage: (stageId: string, defaultOpen: boolean) => void
  onStartStageReorder: (stageId: string, stageTitle: string, pointerId: number, clientY: number) => void
  onMoveStageReorder: (pointerId: number, clientY: number) => void
  onEndStageReorder: (pointerId: number) => void
  onCancelStageReorder: (pointerId: number) => void
  onSwipeDeleteStage: (stage: Stage) => void
  onCreateStageTask: (id: string) => void
  onCreate?: () => void
}) {
  const locale = useLocale()

  function applyTaskDragOrder(tasks: Task[], containerId: string): Task[] {
    if (!taskDrag || taskDrag.containerId !== containerId) return tasks
    const dragged = tasks.find(item => item.id === taskDrag.taskId)
    if (!dragged) return tasks
    const draggedDone = Boolean(dragged.completedAt)
    const reorderedGroup = taskDrag.orderIds
      .map(id => tasks.find(item => item.id === id))
      .filter((item): item is Task => Boolean(item))
    const otherGroup = tasks.filter(item => Boolean(item.completedAt) !== draggedDone)
    return draggedDone ? [...otherGroup, ...reorderedGroup] : [...reorderedGroup, ...otherGroup]
  }

  const orderedDirectTasks = applyTaskDragOrder(projectDirectTasks, '__direct')
  const showEmptyDirectDropZone =
    projectDirectTasks.length === 0 && Boolean(taskDrag && taskDrag.containerId !== '__direct')
  const directHasTaskDrag = taskDrag?.containerId === '__direct'
  const directIsDropTarget = hoveredTaskContainerId === '__direct'
  const canDragTasksAcross = projectStages.length > 0

  return (
    <>
      {!hasHeaderBack && (
        <DsBackRow
          label={activeProjectFolder ? activeProjectFolder.title : t('nav.projects', undefined, locale)}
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
        <div
          ref={el => registerTaskDropZone('__direct', el)}
          className="proj-task-group"
          data-has-task-drag={directHasTaskDrag ? 'true' : undefined}
          data-drop-target={directIsDropTarget ? 'true' : undefined}
        >
          <ProjectTaskRows
            tasks={orderedDirectTasks}
            newTaskIds={newTaskIds}
            canDrag={projectDirectTasks.length >= 2 || canDragTasksAcross}
            taskDrag={
              directHasTaskDrag && taskDrag
                ? { taskId: taskDrag.taskId, offsetY: taskDrag.offsetY, settling: taskDrag.settling }
                : null
            }
            registerTaskEl={registerTaskEl}
            onToggleCheck={onToggleTaskCheck}
            onToggleSubtask={onToggleSubtask}
            onEdit={onEditTask}
            onDelete={onDeleteTask}
            onToggleReady={onToggleTaskReady}
            onStartTaskDrag={(task, pointerId, clientX, clientY) =>
              onStartTaskDrag(task, '__direct', projectDirectTasks, pointerId, clientX, clientY)
            }
            onMoveTaskDrag={onMoveTaskDrag}
            onEndTaskDrag={onEndTaskDrag}
            onCancelTaskDrag={onCancelTaskDrag}
          />
        </div>
      )}

      {showEmptyDirectDropZone && (
        <div
          ref={el => registerTaskDropZone('__direct', el)}
          className="proj-direct-drop-zone"
          data-drop-target={directIsDropTarget ? 'true' : undefined}
        >
          <span className="ds-t-meta">{t('projects.dropIntoDirectTasks', undefined, locale)}</span>
        </div>
      )}

      {/* Stage sections below direct tasks */}
      {orderedProjectStages.map(stage => {
        const summary = buildStageSectionSummary(snapshot, stage)
        if (filter === 'completed' && !summary.completed) return null
        const rawStageTasks = snapshot.tasks
          .filter(t => t.stageId === stage.id)
          .filter(t => (filter === 'completed' ? Boolean(t.completedAt) : true))
          .sort((a, b) => {
            const doneDiff = Number(Boolean(a.completedAt)) - Number(Boolean(b.completedAt))
            return doneDiff !== 0 ? doneDiff : a.order - b.order
          })
        const stageTasks = applyTaskDragOrder(rawStageTasks, stage.id)
        const defaultOpen = !summary.completed
        const isOpen = stageOpenOverrides[stage.id] ?? defaultOpen
        const isReordering = stageDrag?.stageId === stage.id
        const isSettling = isReordering && Boolean(stageDrag?.settling)
        const stageHasTaskDrag = taskDrag?.containerId === stage.id
        const stageIsDropTarget = hoveredTaskContainerId === stage.id

        return (
          <section
            key={stage.id}
            ref={el => {
              registerStageEl(stage.id, el)
              registerTaskDropZone(stage.id, el)
            }}
            className="proj-stage-section"
            aria-label={stage.title}
            data-stage-id={stage.id}
            data-reordering={isReordering ? 'true' : undefined}
            data-settling={isSettling ? 'true' : undefined}
            data-has-task-drag={stageHasTaskDrag ? 'true' : undefined}
            data-drop-target={stageIsDropTarget ? 'true' : undefined}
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
              <DsButton
                variant="circle"
                aria-label={t('projects.addStageTask', { title: stage.title }, locale)}
                onClick={() => onCreateStageTask(stage.id)}
              >
                <DsIcon name="plus" size={16} />
              </DsButton>
            </div>

            {stageTasks.length > 0 && (
              <DsCollapsible open={isOpen}>
                <ProjectTaskRows
                  tasks={stageTasks}
                  newTaskIds={newTaskIds}
                  canDrag={rawStageTasks.length >= 2 || canDragTasksAcross}
                  taskDrag={
                    stageHasTaskDrag && taskDrag
                      ? { taskId: taskDrag.taskId, offsetY: taskDrag.offsetY, settling: taskDrag.settling }
                      : null
                  }
                  registerTaskEl={registerTaskEl}
                  onToggleCheck={onToggleTaskCheck}
                  onToggleSubtask={onToggleSubtask}
                  onEdit={onEditTask}
                  onDelete={onDeleteTask}
                  onToggleReady={onToggleTaskReady}
                  onStartTaskDrag={(task, pointerId, clientX, clientY) =>
                    onStartTaskDrag(task, stage.id, rawStageTasks, pointerId, clientX, clientY)
                  }
                  onMoveTaskDrag={onMoveTaskDrag}
                  onEndTaskDrag={onEndTaskDrag}
                  onCancelTaskDrag={onCancelTaskDrag}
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
