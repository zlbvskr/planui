import { useState } from 'react'
import { getProjectLifecycle } from '../domain/mission-graph'
import type { buildMissionGraph, MissionRef, MissionState } from '../domain/mission-graph'
import type { ProjectItem, ProjectLocation } from '../domain/project-tree'
import type { Dataset, Folder, Project, ProjectLifecycle, Stage, StageExecutionMode, Task } from '../domain/types'
import { DsButton, DsCard, DsChip, DsChipScroll, DsCollapsible, DsEmptyState, DsIcon, DsIconButton, DsRow, DsSegmented } from '../ds/components'
import { DsBackRow } from '../ds/DsBackRow'
import { formatNumericDate, t, useLocale } from '../i18n'
import { buildLearningPortalModel, formatLevelHeading } from '../learning/model'
import { StageModeControl } from './MissionFields'
import { MissionMap } from './MissionMap'
import {
  FolderDraggableRow,
  ProjectHeaderBlock,
  ProjectSwipeCard,
  ProjectTaskRows,
  QueuedProjectNotice,
  StageHeaderRow,
} from './ProjectCards'
import { FolderContentsPreview } from './ProjectContentsPreview'
import {
  countProjectsByLifecycle,
  getProjectSectionModes,
  isProjectVisibleInFilter,
  LIFECYCLE_FILTER_OPTIONS,
  matchesProjectFilter,
  orderProjectsForFilter,
  type ProjectFilter,
} from './projectFilter'
import {
  blockerTitle,
  buildStageSectionSummary,
  buildTaskRowMeta,
  pluralProjects,
  type ProjectCardSummary,
} from './projectHelpers'

export {
  countProjectsByLifecycle,
  LIFECYCLE_FILTER_OPTIONS,
  matchesProjectFilter,
  type ProjectFilter,
}
export type ProjectViewMode = 'list' | 'map'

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
  projectDrag: (ActiveDragVisual & { lifecycle: ProjectLifecycle; orderIds: string[] }) | null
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

function LifecycleFilterBar({
  filter,
  counts,
  onSelect,
}: {
  filter: ProjectFilter
  counts: Record<ProjectFilter, number>
  onSelect: (next: ProjectFilter) => void
}) {
  const locale = useLocale()
  return (
    <DsChipScroll className="proj-filter-bar" activeKey={filter} ariaLabel={t('projects.filterAria', undefined, locale)}>
      {LIFECYCLE_FILTER_OPTIONS.map(option => (
        <DsChip
          key={option.value}
          active={filter === option.value}
          onClick={() => onSelect(option.value)}
        >
          <span>{t(option.labelKey, undefined, locale)}</span>
          <span className="ds-num">{counts[option.value]}</span>
        </DsChip>
      ))}
    </DsChipScroll>
  )
}

function formatStageGateReasons(
  snapshot: Dataset,
  stageMission: MissionState,
  locale: ReturnType<typeof useLocale>,
): string[] {
  const nonLifecycle = stageMission.blockedBy.filter(blocker => blocker.kind !== 'lifecycle')
  const blockers = nonLifecycle.length > 0 ? nonLifecycle : stageMission.blockedBy
  return blockers.map(blocker => {
    if ('id' in blocker && blocker.kind === 'stages') {
      const members = snapshot.tasks.filter(task => task.stageId === blocker.id)
      const total = members.length
      if (total > 0) {
        const remaining = members.filter(task => !task.completedAt).length
        return t('projects.mission.remainingSteps', { title: blocker.title, remaining, total }, locale)
      }
      return t('mission.blockedBy', { title: blocker.title }, locale)
    }
    if (blocker.kind === 'date' && blocker.date) {
      return t('mission.availableAfter', { date: formatNumericDate(blocker.date, { withYear: true }) }, locale)
    }
    if (blocker.kind === 'external') {
      return t('mission.waitingFor', { title: blocker.title }, locale)
    }
    return blockerTitle(blocker)
  })
}

export function ProjectsRootLevel({
  snapshot,
  graph,
  filter,
  lifecycleCounts,
  busy,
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
  onSelectFilter,
  onActivateProject,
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
  graph: ReturnType<typeof buildMissionGraph>
  filter: ProjectFilter
  lifecycleCounts: Record<ProjectFilter, number>
  busy: boolean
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
  onSelectFilter: (next: ProjectFilter) => void
  onActivateProject: (project: Project) => void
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
  const locale = useLocale()
  const hasFolderDrag = Boolean(folderDrag)
  const [showAllFor, setShowAllFor] = useState<ProjectFilter | null>(null)
  const matchingFolderIds = new Set(snapshot.projects.filter(p => isProjectVisibleInFilter(p, filter)).map(p => p.folderId))
  const matchingFolders = filter === 'all' ? foldersSorted : foldersSorted.filter(f => matchingFolderIds.has(f.id))
  const emptyCount = foldersSorted.length - matchingFolders.length
  const displayedFolders = showAllFor === filter ? foldersSorted : matchingFolders
  const matchingRootProjects = rootProjects.filter(project => isProjectVisibleInFilter(project, filter))
  const hasVisibleProject = snapshot.projects.some(project => isProjectVisibleInFilter(project, filter))
  const offerQueue = filter === 'active' && lifecycleCounts.queued > 0
  const filteredOut = filter !== 'all' && (filter !== 'active' || snapshot.projects.length > 0)

  return (
    <>
      <div className="proj-root-toolbar">
        <LifecycleFilterBar filter={filter} counts={lifecycleCounts} onSelect={onSelectFilter} />
        <DsChip active action onClick={onCreate}>
          <DsIcon name="plus" size={14} />
          <span>{t('common.add')}</span>
        </DsChip>
      </div>

      {filter !== 'completed' && displayedFolders.length > 0 && (
        <DsCard flush className={hasFolderDrag ? 'proj-drag-overflow' : undefined}>
          <ul className="ds-row-list proj-folder-list">
            {displayedFolders.map(folder => {
              const projects = orderProjectsForFilter(
                snapshot.projects.filter(p => p.folderId === folder.id),
                filter,
              )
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
                  count={projects.length}
                  contents={<FolderContentsPreview data={snapshot} projects={projects} />}
                  isEmptyFolder={isEmptyFolder}
                  entering={newFolderIds.has(folder.id)}
                  canReorder={displayedFolders.length === foldersSorted.length && foldersSorted.length >= 2}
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
                  mission={graph.project(project.id)}
                  onActivate={() => onActivateProject(project)}
                  busy={busy}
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
            <DsEmptyState icon="projects" message={t('projects.emptyCompleted', undefined, locale)}
              actionLabel={t('filters.showAll')} onAction={() => onSelectFilter('all')} />
          )}
        </>
      ) : (
        <>
          {matchingRootProjects.length > 0 && (
            <ProjectStatusSections
              projects={rootProjects}
              graph={graph}
              filter={filter}
              busy={busy}
              onActivateProject={onActivateProject}
              {...{
                snapshot,
                todayIso,
                newProjectIds,
                onNavigate,
                onOpenEditor,
                onSwipeDeleteProject,
                projectDragProps: {
                  ...projectDragProps,
                  canDropIntoFolder: displayedFolders.length > 0,
                },
              }}
            />
          )}

          {emptyCount > 0 && (
            <DsButton variant="secondary" onClick={() => setShowAllFor(showAllFor === filter ? null : filter)}>
              {showAllFor === filter ? t('projects.hideEmpty', undefined, locale) : t('projects.hiddenFolders', { count: emptyCount }, locale)}
            </DsButton>
          )}
          {!hasVisibleProject && (foldersSorted.length === 0 || filteredOut) && (
            <DsEmptyState
              icon="projects"
              message={filteredOut ? t('projects.noFilterMatches') : t('projects.empty')}
              actionLabel={offerQueue ? t('projects.openQueue') : filteredOut ? t('filters.showAll') : t('projects.createAction')}
              onAction={filteredOut ? () => onSelectFilter(offerQueue ? 'queued' : 'all') : onCreate}
            />
          )}
        </>
      )}
    </>
  )
}

export function ProjectsFolderLevel({
  snapshot,
  graph,
  activeFolder,
  folderProjects,
  filter,
  lifecycleCounts,
  viewMode,
  busy,
  todayIso,
  hasHeaderBack,
  newProjectIds,
  projectDragProps,
  onSelectFilter,
  onViewModeChange,
  onActivateProject,
  onOpenMapNode,
  onScheduleTask,
  onBack,
  onNavigate,
  onOpenEditor,
  onSwipeDeleteProject,
  onOpenLearningTrack,
  onCreate,
}: {
  snapshot: Dataset
  graph: ReturnType<typeof buildMissionGraph>
  activeFolder: Folder
  folderProjects: Project[]
  filter: ProjectFilter
  lifecycleCounts: Record<ProjectFilter, number>
  viewMode: ProjectViewMode
  busy: boolean
  todayIso: string
  hasHeaderBack: boolean
  newProjectIds: ReadonlySet<string>
  projectDragProps: ProjectSectionDragProps
  onSelectFilter: (next: ProjectFilter) => void
  onViewModeChange: (next: ProjectViewMode) => void
  onActivateProject: (project: Project) => void
  onOpenMapNode: (ref: MissionRef) => void
  onScheduleTask?: (taskId: string) => void
  onBack: () => void
  onNavigate: (loc: ProjectLocation) => void
  onOpenEditor: (editor: ProjectEditorTarget) => void
  onSwipeDeleteProject: (project: Project) => void
  onOpenLearningTrack?: (trackId: string, levelId?: string) => void
  onCreate?: () => void
}) {
  const locale = useLocale()
  const editActiveFolder = () =>
    onOpenEditor({
      item: { kind: 'folders', id: activeFolder.id, title: activeFolder.title },
      initialAction: 'edit',
    })
  const offerQueue = filter === 'active' && folderProjects.some(p => getProjectLifecycle(p) === 'queued')
  const visibleFolderProjects = folderProjects.filter(p => isProjectVisibleInFilter(p, filter))
  const learningFilter = filter === 'completed' ? 'completed' : filter === 'all' ? 'all' : 'active'
  const folderTracks = onOpenLearningTrack
    ? buildLearningPortalModel(snapshot, todayIso, activeFolder.id, learningFilter).folders[0]?.tracks ?? []
    : []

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

      <div className="proj-view-switch">
        <DsSegmented<ProjectViewMode>
          ariaLabel={t('projects.mission.view', undefined, locale)}
          value={viewMode}
          onChange={onViewModeChange}
          options={[
            { value: 'list', label: t('projects.mission.list', undefined, locale) },
            { value: 'map', label: t('projects.mission.map', undefined, locale) },
          ]}
        />
      </div>

      {viewMode === 'map' ? (
        <MissionMap
          data={snapshot}
          graph={graph}
          scope={{ kind: 'folder', id: activeFolder.id }}
          onOpen={onOpenMapNode}
          onAdd={taskId => onScheduleTask?.(taskId)}
        />
      ) : (
        <>
          <LifecycleFilterBar filter={filter} counts={lifecycleCounts} onSelect={onSelectFilter} />
          {visibleFolderProjects.length > 0 && (
            <ProjectStatusSections
              projects={folderProjects}
              graph={graph}
              filter={filter}
              busy={busy}
              onActivateProject={onActivateProject}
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
          )}
          {folderTracks.length > 0 && onOpenLearningTrack && (
            <div className="proj-section">
              <h3 className="ds-t-meta">{t('learning.roadmap.linkedCourses', undefined, locale)}</h3>
              <div className="proj-card-list">
                {folderTracks.map(resolvedTrack => (
                  <DsCard key={resolvedTrack.track.id}>
                    <div className="ds-stack-2">
                      <button
                        type="button"
                        className="learn-link-btn"
                        onClick={() => onOpenLearningTrack(resolvedTrack.track.id, resolvedTrack.activeLevel?.level.id)}
                      >
                        <DsIcon name="learning" size={16} />
                        <strong>{resolvedTrack.track.title}</strong>
                        {resolvedTrack.totalLevels > 0 && (
                          <span className="ds-t-meta ds-num">
                            {t('learning.board.levelsCount', { done: resolvedTrack.doneLevels, total: resolvedTrack.totalLevels }, locale)}
                          </span>
                        )}
                      </button>
                      {resolvedTrack.levels.length > 0 && (
                        <ul className="ds-row-list">
                          {resolvedTrack.levels.map(lv => (
                            <DsRow
                              key={lv.level.id}
                              title={formatLevelHeading(lv.level)}
                              done={lv.state === 'done'}
                              trailingAction={<DsIcon name={lv.state === 'locked' ? 'lock' : 'chevronRight'} size={15} />}
                              onTap={() => onOpenLearningTrack(resolvedTrack.track.id, lv.level.id)}
                            />
                          ))}
                        </ul>
                      )}
                    </div>
                  </DsCard>
                ))}
              </div>
            </div>
          )}
          {visibleFolderProjects.length === 0 && folderTracks.length === 0 && (
            <DsEmptyState
              icon="projects"
              message={
                filter === 'completed'
                  ? t('projects.emptyCompleted', undefined, locale)
                  : folderProjects.length > 0
                    ? t('projects.noPreviewProjects', undefined, locale)
                    : t('projects.empty', undefined, locale)
              }
              actionLabel={offerQueue ? t('projects.openQueue') : filter === 'completed' || folderProjects.length ? t('filters.showAll') : t('projects.createAction')}
              onAction={filter === 'completed' || folderProjects.length ? () => onSelectFilter(offerQueue ? 'queued' : 'all') : onCreate}
            />
          )}
        </>
      )}
    </>
  )
}

function ProjectStatusSections({
  projects,
  graph,
  filter,
  busy,
  onActivateProject,
  snapshot,
  todayIso,
  newProjectIds,
  projectDragProps,
  onNavigate,
  onOpenEditor,
  onSwipeDeleteProject,
}: {
  projects: Project[]
  graph: ReturnType<typeof buildMissionGraph>
  filter: ProjectFilter
  busy: boolean
  onActivateProject: (project: Project) => void
  snapshot: Dataset
  todayIso: string
  newProjectIds: ReadonlySet<string>
  projectDragProps: ProjectSectionDragProps
  onNavigate: (loc: ProjectLocation) => void
  onOpenEditor: (editor: ProjectEditorTarget) => void
  onSwipeDeleteProject: (project: Project) => void
}) {
  const locale = useLocale()
  const modes = getProjectSectionModes(filter)
  const {
    projectDrag,
    canDropIntoFolder = false,
    registerProjectEl,
    onStartProjectReorder,
    onMoveProjectReorder,
    onEndProjectReorder,
    onCancelProjectReorder,
  } = projectDragProps

  return modes.map(mode => {
    const rawEntries = projects.filter(project => getProjectLifecycle(project) === mode)
    if (!rawEntries.length) return null
    const entries =
      projectDrag && projectDrag.lifecycle === mode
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
              mission={graph.project(project.id)}
              onActivate={() => onActivateProject(project)}
              busy={busy}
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
    return filter !== 'all' || mode === 'active' ? (
      <div key={mode}>{cards}</div>
    ) : (
      <details key={mode} className="proj-status-section" open>
        <summary className="ds-t-meta">
          {t(`mission.lifecycle.${mode}`, undefined, locale)} · {entries.length}
        </summary>
        {cards}
      </details>
    )
  })
}

export function ProjectsProjectLevel({
  snapshot,
  graph,
  activeProject,
  activeProjectFolder,
  activeProjectColor,
  activeProjectSummary,
  projectDirectTasks,
  projectStages,
  orderedProjectStages,
  filter,
  viewMode,
  busy,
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
  onViewModeChange,
  onActivateProject,
  onOpenMapNode,
  onScheduleTask,
  onOpenEditor,
  onOpenTaskDetails,
  onMoreTask,
  onToggleTaskCheck,
  onToggleSubtask,
  onDeleteTask,
  onStartTaskDrag,
  onMoveTaskDrag,
  onEndTaskDrag,
  onCancelTaskDrag,
  onToggleStage,
  onChangeStageMode,
  onToggleStageComplete,
  onStartStageReorder,
  onMoveStageReorder,
  onEndStageReorder,
  onCancelStageReorder,
  onSwipeDeleteStage,
  onCreateStageTask,
  onCreate,
}: {
  snapshot: Dataset
  graph: ReturnType<typeof buildMissionGraph>
  activeProject: Project
  activeProjectFolder: Folder | null
  activeProjectColor: string
  activeProjectSummary: ProjectCardSummary
  projectDirectTasks: Task[]
  projectStages: Stage[]
  orderedProjectStages: Stage[]
  filter: ProjectFilter
  viewMode: ProjectViewMode
  busy: boolean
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
  onViewModeChange: (next: ProjectViewMode) => void
  onActivateProject: (project: Project) => void
  onOpenMapNode: (ref: MissionRef) => void
  onScheduleTask?: (taskId: string) => void
  onOpenEditor: (editor: ProjectEditorTarget) => void
  onOpenTaskDetails: (task: Task) => void
  onMoreTask: (task: Task) => void
  onToggleTaskCheck: (task: Task) => void
  onToggleSubtask: (task: Task, subtaskId: string) => void
  onDeleteTask: (task: Task) => void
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
  onChangeStageMode: (stage: Stage, mode: StageExecutionMode) => void
  onToggleStageComplete: (stage: Stage) => void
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
  const projectLifecycle = getProjectLifecycle(activeProject)
  const projectMission = graph.project(activeProject.id)
  const resolveTaskState = (id: string) => graph.task(id)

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
        archived={projectLifecycle === 'completed' || projectLifecycle === 'archived'}
        onLongPress={() =>
          onOpenEditor({
            item: { kind: 'projects', id: activeProject.id, title: activeProject.title },
            initialAction: 'edit',
          })
        }
      />

      {projectLifecycle === 'queued' && projectMission.state === 'available' && (
        <QueuedProjectNotice onActivate={() => onActivateProject(activeProject)} busy={busy} />
      )}

      <div className="proj-view-switch">
        <DsSegmented<ProjectViewMode>
          ariaLabel={t('projects.mission.view', undefined, locale)}
          value={viewMode}
          onChange={onViewModeChange}
          options={[
            { value: 'list', label: t('projects.mission.list', undefined, locale) },
            { value: 'map', label: t('projects.mission.map', undefined, locale) },
          ]}
        />
      </div>

      {viewMode === 'map' ? (
        <MissionMap
          data={snapshot}
          graph={graph}
          scope={{ kind: 'project', id: activeProject.id }}
          onOpen={onOpenMapNode}
          onAdd={taskId => onScheduleTask?.(taskId)}
        />
      ) : (
        <>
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
                resolveState={resolveTaskState}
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
                onEdit={onOpenTaskDetails}
                onMore={onMoreTask}
                onDelete={onDeleteTask}
                onPlan={onScheduleTask ? task => onScheduleTask(task.id) : undefined}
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
            const stageMission = graph.stage(stage.id)
            const gateReasons =
              stageMission.state === 'locked' || stageMission.state === 'waiting'
                ? formatStageGateReasons(snapshot, stageMission, locale)
                : []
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
                data-mission-state={stageMission.state}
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
                {gateReasons.length > 0 && (
                  <div className="proj-stage-gate" data-state={stageMission.state}>
                    <DsIcon name={stageMission.state === 'waiting' ? 'clock' : 'lock'} size={14} />
                    <span>{gateReasons.join(' · ')}</span>
                  </div>
                )}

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

                <div className="proj-stage-toolbar">
                  <StageModeControl
                    value={stage.executionMode ?? 'parallel'}
                    disabled={busy}
                    onChange={mode => onChangeStageMode(stage, mode)}
                  />
                  {(!summary.completed || Boolean(stage.completedAt)) && (
                    <DsChip
                      disabled={busy}
                      onClick={() => onToggleStageComplete(stage)}
                    >
                      {t(
                        stage.completedAt ? 'projects.mission.restoreStage' : 'projects.mission.completeStage',
                        undefined,
                        locale,
                      )}
                    </DsChip>
                  )}
                </div>

                {stageTasks.length > 0 && (
                  <DsCollapsible open={isOpen}>
                    <ProjectTaskRows
                      tasks={stageTasks}
                      resolveState={resolveTaskState}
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
                      onEdit={onOpenTaskDetails}
                      onMore={onMoreTask}
                      onDelete={onDeleteTask}
                      onPlan={onScheduleTask ? task => onScheduleTask(task.id) : undefined}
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
              message={t('projects.emptyTasks', undefined, locale)}
              actionLabel={filter === 'completed' ? undefined : t('projects.addTaskAction', undefined, locale)}
              onAction={filter === 'completed' ? undefined : onCreate}
            />
          )}
        </>
      )}
    </>
  )
}
