import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { commands, database, repository } from './data/client'
import { attempt } from './data/errors'
import { buildMissionGraph, getProjectLifecycle, type MissionRef } from './domain/mission-graph'
import { projectParent } from './domain/project-tree'
import type { ProjectLocation } from './domain/project-tree'
import type { Folder, Project, ProjectLifecycle, Stage, StageExecutionMode, Task } from './domain/types'
import {
  DsBottomSheet,
  DsButton,
  DsChip,
  DsIcon,
  DsInspectorSlot,
  useInspectorTask,
  DsLoading,
  DsPrimaryButton,
  DsStackTransition,
  useIsDesktopLayout,
} from './ds/components'
import { haptic } from './ds/haptic'
import { useDismissMenu } from './ds/useDismissMenu'
import { useEdgeSwipeBack } from './ds/useEdgeSwipeBack'
import { useNewItemIds } from './ds/useNewItemIds'
import { useDragReorder } from './drag/useDragReorder'
import { ProjectCreateSheet } from './projects/ProjectCreateSheet'
import { ProjectEditSheet } from './projects/ProjectEditSheet'
import {
  buildProjectCardSummary,
  DEFAULT_PROJECT_ACCENT,
} from './projects/projectHelpers'
import {
  countProjectsByLifecycle,
  LIFECYCLE_FILTER_OPTIONS,
  matchesProjectFilter,
  ProjectsFolderLevel,
  ProjectsProjectLevel,
  ProjectsRootLevel,
  type ProjectEditorTarget,
  type ProjectFilter,
  type ProjectViewMode,
} from './projects/ProjectsLevels'
import { PreviewTaskAction } from './projects/ProjectContentsPreview'
import { TaskDetails } from './ready/TaskDetails'
import { showMissionUnlocks } from './ready/mission-feedback'
import { BottomDockPortal } from './ui/BottomDockContext'
import { historyStack } from './ui/history-stack'
import { loadNavState, saveNavPatch, saveTabScroll, usePersistedTabScroll, type HeaderBackAction } from './ui/navigation-state'
import { showUndoToast } from './ui/undo-toast'
import { useToday } from './useToday'
import { t, useLocale } from './i18n'
import { useCurrency } from './settings/preferences'
import './projects.css'

const RoadmapView = lazy(() => import('./roadmap/RoadmapView').then(module => ({ default: module.RoadmapView })))

export function ProjectsView({
  onHeaderBackChange,
  isActive = true,
  resetRequest = 0,
  onScheduleTask,
  timeZone,
  folderJumpRequest,
  openGoalId,
  onGoalOpened,
  onOpenLearningTrack,
}: {
  onHeaderBackChange?: (back: HeaderBackAction | null) => void
  isActive?: boolean
  resetRequest?: number
  onScheduleTask?: (id: string) => void
  timeZone?: string
  folderJumpRequest?: { folderId: string | null; projectId?: string | null; taskId?: string | null; serial: number }
  openGoalId?: string
  onGoalOpened?: () => void
  onOpenLearningTrack?: (trackId: string, levelId?: string) => void
} = {}) {
  const locale = useLocale()
  const isDesktopLayout = useIsDesktopLayout()
  useCurrency()
  const result = useLiveQuery(() => attempt(() => repository.snapshot()), [])
  const [location, setLocation] = useState<ProjectLocation>(() => loadNavState().projectsLocation)
  const [managing, setManaging] = useState(false)
  const [fromRoadmap, setFromRoadmap] = useState(false)
  const [folderRequest, setFolderRequest] = useState<string>()
  const onFolderOpened = useCallback(() => setFolderRequest(undefined), [])
  const [filter, setFilter] = useState<ProjectFilter>('active')
  const [viewMode, setViewMode] = useState<ProjectViewMode>('list')
  const [filterMenuOpen, setFilterMenuOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState<boolean | string>(false)
  const [editor, setEditor] = useState<ProjectEditorTarget | null>(null)
  const [taskDetailsId, setTaskDetailsId, taskGuard, closeTask] = useInspectorTask()
  const [confirmEarlyStage, setConfirmEarlyStage] = useState<Stage | null>(null)
  const [stageOpenOverrides, setStageOpenOverrides] = useState<Record<string, boolean>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const filterAnchorRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const prevResetRequestRef = useRef(resetRequest)
  const prevJumpSerialRef = useRef(0)

  useEffect(() => {
    if (!openGoalId) return
    setLocation({ kind: 'root' })
    setManaging(false)
    setTaskDetailsId(null)
    setEditor(null)
    setCreateOpen(false)
  }, [openGoalId, setTaskDetailsId])

  useEffect(() => {
    if (!folderJumpRequest || folderJumpRequest.serial === prevJumpSerialRef.current) return
    setFromRoadmap(false)
    setManaging(false)
    prevJumpSerialRef.current = folderJumpRequest.serial
    setFilterMenuOpen(false)
    setCreateOpen(false)
    setEditor(null)
    setTaskDetailsId(folderJumpRequest.taskId ?? null)
    if (folderJumpRequest.projectId) {
      setLocation({ kind: 'projects', id: folderJumpRequest.projectId })
    } else {
      setLocation({ kind: 'root' })
      if (folderJumpRequest.folderId) {
        setFolderRequest(folderJumpRequest.folderId)
      }
    }
  }, [folderJumpRequest])
  const [suppressNavAnim, setSuppressNavAnim] = useState(false)
  const prevNavKeyRef = useRef<string | null>(null)
  const pushedHistoryIdsRef = useRef<string[]>([])

  // Cross-container drop targets
  const folderDropElsRef = useRef<Map<string, HTMLElement>>(new Map())
  const [hoveredFolderId, setHoveredFolderId] = useState<string | null>(null)
  const hoveredFolderIdRef = useRef<string | null>(null)

  const taskDropZoneElsRef = useRef<Map<string, HTMLElement>>(new Map())
  const [hoveredTaskContainerId, setHoveredTaskContainerId] = useState<string | null>(null)
  const hoveredTaskContainerIdRef = useRef<string | null>(null)

  const {
    dragState: stageDrag,
    registerEl: registerStageEl,
    start: startStageDrag,
    move: handleMoveStageReorder,
    end: handleEndStageReorder,
    cancel: handleCancelStageReorder,
    reset: resetStageDrag,
  } = useDragReorder<{ projectId: string; stageTitle: string }>({
    axis: 'y',
    scrollerRef: scrollRef,
    siblingGap: 16,
    fallbackSize: 64,
    swapRatio: 0.5,
    onCommit: (finalOrderIds, meta) => {
      void run(() => commands.reorderStages(meta.projectId, finalOrderIds))
    },
    onUnchangedRelease: ({ id, maxTravel, meta }) => {
      if (maxTravel < 8) {
        setEditor({
          item: { kind: 'stages', id, title: meta.stageTitle },
          initialAction: 'edit',
        })
      }
    },
  })

  const {
    dragState: folderDrag,
    registerEl: registerFolderDragEl,
    start: startFolderDrag,
    move: handleMoveFolderReorder,
    end: handleEndFolderReorder,
    cancel: handleCancelFolderReorder,
    reset: resetFolderDrag,
  } = useDragReorder<{ folderTitle: string }>({
    axis: 'y',
    scrollerRef: scrollRef,
    siblingGap: 0,
    fallbackSize: 64,
    swapRatio: 0.5,
    onCommit: finalOrderIds => {
      void run(() => commands.reorderFolders(finalOrderIds))
    },
    onUnchangedRelease: ({ id, maxTravel, meta }) => {
      if (maxTravel < 8) {
        setEditor({
          item: { kind: 'folders', id, title: meta.folderTitle },
          initialAction: 'edit',
        })
      }
    },
  })

  const registerFolderEl = useCallback(
    (folderId: string, el: HTMLElement | null) => {
      registerFolderDragEl(folderId, el)
      if (el) folderDropElsRef.current.set(folderId, el)
      else folderDropElsRef.current.delete(folderId)
    },
    [registerFolderDragEl],
  )

  const {
    dragState: projectDrag,
    dragStateRef: projectDragRef,
    registerEl: registerProjectEl,
    start: startProjectDrag,
    move: moveProjectDrag,
    end: endProjectDrag,
    cancel: cancelProjectDrag,
    reset: resetProjectDrag,
  } = useDragReorder<{
    projectId: string
    lifecycle: ProjectLifecycle
    folderId: string | null
    projectTitle: string
  }>({
    axis: 'y',
    scrollerRef: scrollRef,
    siblingGap: 8,
    fallbackSize: 84,
    swapRatio: 0.5,
    onCommit: (finalOrderIds, meta) => {
      void run(() => commands.reorderProjects(finalOrderIds, meta.projectId))
    },
    onUnchangedRelease: ({ id, maxTravel, meta }) => {
      if (maxTravel < 8) {
        setEditor({
          item: { kind: 'projects', id, title: meta.projectTitle },
          initialAction: 'edit',
        })
      }
    },
  })

  const {
    dragState: taskDrag,
    dragStateRef: taskDragRef,
    registerEl: registerTaskEl,
    start: startTaskDrag,
    move: moveTaskDrag,
    end: endTaskDrag,
    cancel: cancelTaskDrag,
    reset: resetTaskDrag,
  } = useDragReorder<{
    containerId: string
    taskTitle: string
  }>({
    axis: 'y',
    scrollerRef: scrollRef,
    siblingGap: 0,
    fallbackSize: 56,
    swapRatio: 0.5,
    onCommit: finalOrderIds => {
      void run(() => commands.reorderTasks(finalOrderIds))
    },
    onUnchangedRelease: ({ id, maxTravel, meta }) => {
      if (maxTravel < 8) {
        setEditor({
          item: { kind: 'tasks', id, title: meta.taskTitle },
          initialAction: 'edit',
        })
      }
    },
  })

  const registerTaskDropZone = useCallback((containerId: string, el: HTMLElement | null) => {
    if (el) taskDropZoneElsRef.current.set(containerId, el)
    else taskDropZoneElsRef.current.delete(containerId)
  }, [])

  const resetAllDrags = useCallback(() => {
    resetStageDrag()
    resetFolderDrag()
    resetProjectDrag()
    resetTaskDrag()
    hoveredFolderIdRef.current = null
    setHoveredFolderId(null)
    hoveredTaskContainerIdRef.current = null
    setHoveredTaskContainerId(null)
  }, [resetStageDrag, resetFolderDrag, resetProjectDrag, resetTaskDrag])

  useEffect(() => {
    return () => {
      if (pushedHistoryIdsRef.current.length > 0) {
        historyStack.removeMany(pushedHistoryIdsRef.current)
        pushedHistoryIdsRef.current = []
      }
    }
  }, [])

  useEffect(() => {
    if (resetRequest !== prevResetRequestRef.current) {
      prevResetRequestRef.current = resetRequest
      setManaging(false)
      setFromRoadmap(false)
      setFolderRequest(undefined)
      setFilterMenuOpen(false)
      setCreateOpen(false)
      setEditor(null)
      setTaskDetailsId(null)
      setConfirmEarlyStage(null)
      setViewMode('list')
      resetAllDrags()
      setSuppressNavAnim(false)
      setLocation({ kind: 'root' })
      saveNavPatch({ projectsLocation: { kind: 'root' } })
      saveTabScroll('projects', 0)
      if (scrollRef.current) scrollRef.current.scrollTop = 0
    }
  }, [resetRequest, resetAllDrags])

  const closeFilterMenu = useCallback(() => setFilterMenuOpen(false), [])
  useDismissMenu(filterMenuOpen, filterAnchorRef, closeFilterMenu)

  const data = result?.ok ? result.value : null
  const plannerZone =
    timeZone ?? data?.settings[0]?.plannerTimeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const todayIso = useToday(plannerZone).toString()
  const graph = useMemo(() => (data ? buildMissionGraph(data, todayIso) : null), [data, todayIso])
  const current = useMemo(() => {
    if (!data || location.kind === 'root') return null
    if (location.kind === 'stages') {
      const stage = data.stages.find(s => s.id === location.id)
      return stage ? data.projects.find(p => p.id === stage.projectId) ?? null : null
    }
    return data[location.kind].find(row => row.id === location.id) ?? null
  }, [data, location])

  const effectiveLocation: ProjectLocation = useMemo(() => {
    if (!data || !current) return { kind: 'root' }
    if (location.kind === 'stages') return { kind: 'projects', id: current.id }
    return location
  }, [data, current, location])

  const isRoadmap = effectiveLocation.kind === 'root' && !managing
  const navigateTo = useCallback((next: ProjectLocation, suppress = false) => {
    setSuppressNavAnim(suppress)
    if (next.kind === 'root') {
      setViewMode('list')
      setFromRoadmap(false)
      setManaging(false)
    }
    setLocation(next)
  }, [])

  const goBack = useCallback(() => {
    if (!data || isRoadmap) return
    navigateTo(fromRoadmap ? { kind: 'root' } : projectParent(data, effectiveLocation))
  }, [data, effectiveLocation, isRoadmap, fromRoadmap, navigateTo])

  const headerFolder =
    data && effectiveLocation.kind === 'folders'
      ? data.folders.find(f => f.id === effectiveLocation.id) ?? null
      : null
  const headerProject =
    data && effectiveLocation.kind === 'projects'
      ? data.projects.find(p => p.id === effectiveLocation.id) ?? null
      : null
  const headerProjectFolder =
    data && !fromRoadmap && headerProject?.folderId
      ? data.folders.find(f => f.id === headerProject.folderId) ?? null
      : null

  useEffect(() => {
    if (!onHeaderBackChange) return
    if (headerFolder) {
      onHeaderBackChange({
        label: t('nav.roadmap', undefined, locale),
        onBack: () => navigateTo({ kind: 'root' }),
        onLongPress: () =>
          setEditor({
            item: { kind: 'folders', id: headerFolder.id, title: headerFolder.title },
            initialAction: 'edit',
          }),
      })
    } else if (headerProject) {
      onHeaderBackChange({
        label: headerProjectFolder ? headerProjectFolder.title : t('nav.roadmap', undefined, locale),
        onBack: () =>
          navigateTo(
            headerProjectFolder ? { kind: 'folders', id: headerProjectFolder.id } : { kind: 'root' },
          ),
      })
    } else if (managing) {
      onHeaderBackChange({ label: t('nav.roadmap', undefined, locale), onBack: goBack })
    } else {
      onHeaderBackChange(null)
    }
  }, [onHeaderBackChange, headerFolder?.id, headerFolder?.title, headerProject?.id, headerProjectFolder?.id, headerProjectFolder?.title, managing, goBack, navigateTo, locale])

  useEffect(() => () => onHeaderBackChange?.(null), [onHeaderBackChange])

  useEffect(() => {
    if (!data) return
    saveNavPatch({ projectsLocation: effectiveLocation })
  }, [data, effectiveLocation])

  // Sync drill-down levels with browser History API so iOS left-edge swipe steps back one level
  useEffect(() => {
    const desired: Array<{ id: string; parent: ProjectLocation }> = []
    if (isActive && data) {
      if (managing) desired.push({ id: 'projects:organize', parent: { kind: 'root' } })
      if (headerFolder) {
        desired.push({ id: `projects:folder:${headerFolder.id}`, parent: { kind: 'root' } })
      } else if (headerProject) {
        if (headerProjectFolder) {
          desired.push({ id: `projects:folder:${headerProjectFolder.id}`, parent: { kind: 'root' } })
          desired.push({
            id: `projects:project:${headerProject.id}`,
            parent: { kind: 'folders', id: headerProjectFolder.id },
          })
        } else {
          desired.push({ id: `projects:project:${headerProject.id}`, parent: { kind: 'root' } })
        }
      }
    }

    const desiredIds = new Set(desired.map(item => item.id))
    const toRemove = pushedHistoryIdsRef.current.filter(id => !desiredIds.has(id))
    if (toRemove.length > 0) {
      historyStack.removeMany(toRemove)
    }

    for (const item of desired) {
      historyStack.push(item.id, 'level', ({ fromSystemSwipe }) => {
        navigateTo(item.parent, fromSystemSwipe)
      })
    }

    pushedHistoryIdsRef.current = desired.map(item => item.id)
  }, [isActive, data, headerFolder?.id, headerProject?.id, headerProjectFolder?.id, managing, navigateTo])

  usePersistedTabScroll('projects', scrollRef, Boolean(data) && !isRoadmap)

  useEdgeSwipeBack(scrollRef, isActive && !isRoadmap, goBack)

  const navKey = effectiveLocation.kind === 'root' ? 'root' : `${effectiveLocation.kind}:${effectiveLocation.id}`
  const navDepth = effectiveLocation.kind === 'root' ? 0 : effectiveLocation.kind === 'folders' ? 1 : 2

  useEffect(() => {
    if (!data) return
    if (prevNavKeyRef.current !== null && prevNavKeyRef.current !== navKey) {
      resetAllDrags()
      if (scrollRef.current) {
        scrollRef.current.scrollTop = 0
        saveTabScroll('projects', 0)
      }
    }
    prevNavKeyRef.current = navKey
  }, [data, navKey, resetAllDrags])

  const allFolderIds = data ? data.folders.map(f => f.id) : []
  const allProjectIds = data ? data.projects.map(p => p.id) : []
  const allTaskIds = data ? data.tasks.map(t => t.id) : []
  const newFolderIds = useNewItemIds(allFolderIds, `${navKey}:${filter}:${viewMode}`)
  const newProjectIds = useNewItemIds(allProjectIds, `${navKey}:${filter}:${viewMode}`)
  const newTaskIds = useNewItemIds(allTaskIds, `${navKey}:${filter}:${viewMode}`)

  if (!result) {
    return (
      <>
        <div className="section-scroll proj-scroll">
          <section className="proj-view" aria-label={t('nav.projects')}>
            <DsLoading label={t('common.loading')} />
          </section>
        </div>
        {!isDesktopLayout && (
          <BottomDockPortal active={isActive}>
            <div className="day-dock">
              <div className="ds-filter-dock" aria-hidden="true" />
            </div>
          </BottomDockPortal>
        )}
      </>
    )
  }
  if (!result.ok) return <p className="ds-field-error proj-status" role="alert">{result.error.message}</p>

  const snapshot = result.value
  if (!graph) return null

  async function run(operation: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    const r = await attempt(operation)
    if (!r.ok) setError(r.error.message)
    setBusy(false)
  }

  function handleSwipeDeleteTask(task: Task) {
    const hasHistory = Boolean(task.completedAt || task.completionHistory?.length)
    if (hasHistory) {
      setEditor({ item: { kind: 'tasks', id: task.id, title: task.title }, initialAction: 'delete' })
      return
    }
    void run(async () => {
      const deleted = await commands.deleteTask(task.id, 'delete-task', false)
      showUndoToast({
        message: t('common.deletedToast', { title: deleted.task.title }),
        onUndo: async () => {
          const res = await attempt(() => commands.restoreRecords(deleted.records))
          if (!res.ok) setError(res.error.message)
        },
      })
    })
  }

  function handleSwipeDeleteFolder(folder: Folder) {
    const hasContents =
      snapshot.projects.some(p => p.folderId === folder.id) ||
      snapshot.goals.some(g => g.folderId === folder.id)
    if (hasContents) {
      setEditor({ item: { kind: 'folders', id: folder.id, title: folder.title }, initialAction: 'delete' })
      return
    }
    void run(async () => {
      const deleted = await commands.removeContainer('folders', folder.id)
      showUndoToast({
        message: t('common.deletedToast', { title: deleted.entity.title }),
        onUndo: async () => {
          const res = await attempt(() => commands.restoreRecords(deleted.records))
          if (!res.ok) setError(res.error.message)
        },
      })
    })
  }

  function handleSwipeDeleteProject(project: Project) {
    const hasContents =
      snapshot.stages.some(s => s.projectId === project.id) ||
      snapshot.tasks.some(t => t.projectId === project.id)
    if (hasContents) {
      setEditor({ item: { kind: 'projects', id: project.id, title: project.title }, initialAction: 'delete' })
      return
    }
    void run(async () => {
      const deleted = await commands.deleteProjectContent('projects', project.id, 'delete-content', false)
      showUndoToast({
        message: t('common.deletedToast', { title: deleted.entity.title }),
        onUndo: async () => {
          const res = await attempt(() => commands.restoreRecords(deleted.records))
          if (!res.ok) setError(res.error.message)
        },
      })
    })
  }

  function handleSwipeDeleteStage(stage: Stage) {
    const hasContents = snapshot.tasks.some(t => t.stageId === stage.id)
    if (hasContents) {
      setEditor({ item: { kind: 'stages', id: stage.id, title: stage.title }, initialAction: 'delete' })
      return
    }
    void run(async () => {
      const deleted = await commands.removeContainer('stages', stage.id)
      showUndoToast({
        message: t('common.deletedToast', { title: deleted.entity.title }),
        onUndo: async () => {
          const res = await attempt(() => commands.restoreRecords(deleted.records))
          if (!res.ok) setError(res.error.message)
        },
      })
    })
  }

  function toggleStage(stageId: string, defaultOpen: boolean) {
    setStageOpenOverrides(prev => {
      const currentOpen = prev[stageId] ?? defaultOpen
      return { ...prev, [stageId]: !currentOpen }
    })
  }

  const editTaskItem = (task: Task) =>
    setEditor({ item: { kind: 'tasks', id: task.id, title: task.title }, initialAction: 'edit' })

  const openTaskDetails = (task: Task) => setTaskDetailsId(task.id)

  const toggleTaskCheck = (task: Task) => {
    if (busy) return
    if (task.completedAt) {
      void run(() => commands.restoreTask(task.id))
      return
    }
    if (graph.task(task.id).state !== 'available') {
      setTaskDetailsId(task.id)
      return
    }
    void run(async () => {
      const completed = await commands.completeTask(task.id)
      showMissionUnlocks(completed.newlyUnlocked, onScheduleTask)
    })
  }

  const toggleTaskSubtask = (task: Task, subtaskId: string) => {
    if (busy) return
    void run(() => commands.toggleSubtask(task.id, subtaskId))
  }

  const handleActivateProject = (project: Project) => {
    if (busy) return
    void run(() => commands.activateProject(project.id))
  }

  const handleChangeStageMode = (stage: Stage, executionMode: StageExecutionMode) => {
    if (busy) return
    void run(() => commands.edit('stages', stage.id, { executionMode }))
  }

  const handleToggleStageComplete = (stage: Stage) => {
    if (busy) return
    if (stage.completedAt) {
      void run(() => commands.restoreStage(stage.id))
      return
    }
    const state = graph.stage(stage.id).state
    if (state === 'locked' || state === 'waiting') {
      setConfirmEarlyStage(stage)
      return
    }
    void run(async () => {
      const completed = await commands.completeStage(stage.id)
      showMissionUnlocks(completed.newlyUnlocked, onScheduleTask)
    })
  }

  const handleConfirmEarlyStage = () => {
    if (!confirmEarlyStage || busy) return
    const target = confirmEarlyStage
    setConfirmEarlyStage(null)
    void run(async () => {
      const completed = await commands.completeStage(target.id, true)
      showMissionUnlocks(completed.newlyUnlocked, onScheduleTask)
    })
  }

  const handleOpenMissionRef = (ref: MissionRef) => {
    if (ref.kind === 'projects') {
      setTaskDetailsId(null)
      setViewMode('list')
      navigateTo({ kind: 'projects', id: ref.id })
      return true
    }
    if (ref.kind === 'stages') {
      const stage = snapshot.stages.find(s => s.id === ref.id)
      if (!stage) return false
      setTaskDetailsId(null)
      setViewMode('list')
      if (!activeProject || activeProject.id !== stage.projectId) {
        navigateTo({ kind: 'projects', id: stage.projectId })
      }
      setEditor({ item: { kind: 'stages', id: stage.id, title: stage.title }, initialAction: 'edit' })
      return true
    }
    if (ref.kind === 'tasks') {
      setTaskDetailsId(ref.id)
      return true
    }
    return false
  }

  const filterOption = LIFECYCLE_FILTER_OPTIONS.find(o => o.value === filter)
  const filterLabel = t(filterOption?.labelKey ?? 'mission.lifecycle.active')

  const rawFoldersSorted = [...snapshot.folders].sort((a, b) => a.order - b.order)
  const foldersSorted = folderDrag
    ? folderDrag.orderIds
        .map(id => rawFoldersSorted.find(f => f.id === id))
        .filter((f): f is Folder => Boolean(f))
    : rawFoldersSorted

  const rootProjects = snapshot.projects
    .filter(p => p.folderId === null)
    .sort((a, b) => a.priority - b.priority || a.order - b.order)

  const archivedAllProjects = snapshot.projects
    .filter(p => matchesProjectFilter(p, 'completed'))
    .sort((a, b) => a.priority - b.priority || a.order - b.order)

  const completedStandaloneTasks = snapshot.tasks
    .filter(t => t.projectId === null && Boolean(t.completedAt))
    .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))

  const activeFolder: Folder | null =
    effectiveLocation.kind === 'folders'
      ? snapshot.folders.find(f => f.id === effectiveLocation.id) ?? null
      : null

  const folderProjects = activeFolder
    ? snapshot.projects
        .filter(p => p.folderId === activeFolder.id)
        .sort((a, b) => a.priority - b.priority || a.order - b.order)
    : []

  const rootLifecycleCounts = countProjectsByLifecycle(snapshot.projects)
  const folderLifecycleCounts = countProjectsByLifecycle(folderProjects)
  const dockLifecycleCounts = activeFolder ? folderLifecycleCounts : rootLifecycleCounts

  const activeProject: Project | null =
    effectiveLocation.kind === 'projects'
      ? snapshot.projects.find(p => p.id === effectiveLocation.id) ?? null
      : null

  const activeProjectFolder = activeProject?.folderId
    ? snapshot.folders.find(f => f.id === activeProject.folderId) ?? null
    : null

  const activeProjectColor = activeProjectFolder?.color ?? DEFAULT_PROJECT_ACCENT
  const activeProjectSummary = activeProject
    ? buildProjectCardSummary(snapshot, activeProject, todayIso, graph.project(activeProject.id))
    : null

  const projectDirectTasks = activeProject
    ? snapshot.tasks
        .filter(t => t.projectId === activeProject.id && t.stageId === null)
        .filter(t => (filter === 'completed' ? Boolean(t.completedAt) : true))
        .sort((a, b) => {
          const doneDiff = Number(Boolean(a.completedAt)) - Number(Boolean(b.completedAt))
          return doneDiff !== 0 ? doneDiff : a.order - b.order
        })
    : []

  const projectStages = activeProject
    ? snapshot.stages
        .filter(s => s.projectId === activeProject.id)
        .sort((a, b) => (a.number ?? Number.MAX_SAFE_INTEGER) - (b.number ?? Number.MAX_SAFE_INTEGER) || a.order - b.order)
    : []

  const orderedProjectStages =
    activeProject && stageDrag && stageDrag.meta.projectId === activeProject.id
      ? stageDrag.orderIds
          .map(id => projectStages.find(s => s.id === id))
          .filter((s): s is (typeof projectStages)[number] => Boolean(s))
      : projectStages

  function handleStartStageReorder(stageId: string, stageTitle: string, pointerId: number, clientY: number) {
    if (!activeProject || projectStages.length < 2) {
      haptic('tick')
      setEditor({ item: { kind: 'stages', id: stageId, title: stageTitle }, initialAction: 'edit' })
      return
    }
    startStageDrag({
      id: stageId,
      pointerId,
      clientPos: clientY,
      initialIds: projectStages.map(s => s.id),
      meta: { projectId: activeProject.id, stageTitle },
    })
  }

  function handleStartFolderReorder(folder: Folder, pointerId: number, clientY: number) {
    if (rawFoldersSorted.length < 2) {
      haptic('tick')
      setEditor({ item: { kind: 'folders', id: folder.id, title: folder.title }, initialAction: 'edit' })
      return
    }
    startFolderDrag({
      id: folder.id,
      pointerId,
      clientPos: clientY,
      initialIds: rawFoldersSorted.map(f => f.id),
      meta: { folderTitle: folder.title },
    })
  }

  function handleStartProjectReorder(
    project: Project,
    sectionProjectIds: string[],
    pointerId: number,
    _clientX: number,
    clientY: number,
  ) {
    hoveredFolderIdRef.current = null
    setHoveredFolderId(null)
    startProjectDrag({
      id: project.id,
      pointerId,
      clientPos: clientY,
      initialIds: sectionProjectIds,
      meta: {
        projectId: project.id,
        lifecycle: getProjectLifecycle(project),
        folderId: project.folderId,
        projectTitle: project.title,
      },
    })
  }

  function handleMoveProjectReorder(pointerId: number, clientX: number, clientY: number) {
    const session = projectDragRef.current
    if (!session || session.pointerId !== pointerId || session.settling) return
    if (effectiveLocation.kind === 'root' && folderDropElsRef.current.size > 0) {
      let hitFolderId: string | null = null
      for (const [folderId, el] of folderDropElsRef.current) {
        const rect = el.getBoundingClientRect()
        if (
          clientY >= rect.top - 4 &&
          clientY <= rect.bottom + 4 &&
          clientX >= rect.left - 12 &&
          clientX <= rect.right + 12
        ) {
          hitFolderId = folderId
          break
        }
      }
      if (hitFolderId !== hoveredFolderIdRef.current) {
        hoveredFolderIdRef.current = hitFolderId
        setHoveredFolderId(hitFolderId)
        if (hitFolderId) haptic('tick')
      }
    }
    moveProjectDrag(pointerId, clientY)
  }

  function handleEndProjectReorder(pointerId: number) {
    const session = projectDragRef.current
    const dropFolderId = hoveredFolderIdRef.current
    hoveredFolderIdRef.current = null
    setHoveredFolderId(null)
    if (
      dropFolderId &&
      session &&
      session.pointerId === pointerId &&
      effectiveLocation.kind === 'root'
    ) {
      resetProjectDrag()
      haptic('success')
      void run(() => commands.edit('projects', session.id, { folderId: dropFolderId }))
      return
    }
    endProjectDrag(pointerId)
  }

  function handleCancelProjectReorder(pointerId: number) {
    hoveredFolderIdRef.current = null
    setHoveredFolderId(null)
    cancelProjectDrag(pointerId)
  }

  function handleStartTaskDrag(
    task: Task,
    containerId: string,
    containerTasks: readonly Task[],
    pointerId: number,
    _clientX: number,
    clientY: number,
  ) {
    hoveredTaskContainerIdRef.current = null
    setHoveredTaskContainerId(null)
    const isCompleted = Boolean(task.completedAt)
    const sameStateIds = containerTasks
      .filter(item => Boolean(item.completedAt) === isCompleted)
      .map(item => item.id)
    startTaskDrag({
      id: task.id,
      pointerId,
      clientPos: clientY,
      initialIds: sameStateIds,
      meta: {
        containerId,
        taskTitle: task.title,
      },
    })
  }

  function handleMoveTaskDrag(pointerId: number, clientX: number, clientY: number) {
    const session = taskDragRef.current
    if (!session || session.pointerId !== pointerId || session.settling) return

    let hitContainerId: string | null = null
    for (const [containerId, el] of taskDropZoneElsRef.current) {
      if (containerId === session.meta.containerId) continue
      const rect = el.getBoundingClientRect()
      if (
        clientY >= rect.top - 4 &&
        clientY <= rect.bottom + 4 &&
        clientX >= rect.left - 16 &&
        clientX <= rect.right + 16
      ) {
        hitContainerId = containerId
        break
      }
    }
    if (hitContainerId !== hoveredTaskContainerIdRef.current) {
      hoveredTaskContainerIdRef.current = hitContainerId
      setHoveredTaskContainerId(hitContainerId)
      if (hitContainerId) haptic('tick')
    }
    moveTaskDrag(pointerId, clientY)
  }

  function handleEndTaskDrag(pointerId: number) {
    const session = taskDragRef.current
    const dropContainerId = hoveredTaskContainerIdRef.current
    hoveredTaskContainerIdRef.current = null
    setHoveredTaskContainerId(null)

    if (
      dropContainerId &&
      session &&
      session.pointerId === pointerId &&
      activeProject &&
      dropContainerId !== session.meta.containerId
    ) {
      resetTaskDrag()
      haptic('success')
      const targetStageId = dropContainerId === '__direct' ? null : dropContainerId
      if (targetStageId) {
        setStageOpenOverrides(prev => ({ ...prev, [targetStageId]: true }))
      }
      void run(() => commands.moveTask(session.id, activeProject.id, targetStageId))
      return
    }
    endTaskDrag(pointerId)
  }

  function handleCancelTaskDrag(pointerId: number) {
    hoveredTaskContainerIdRef.current = null
    setHoveredTaskContainerId(null)
    cancelTaskDrag(pointerId)
  }

  const projectDragProps = {
    projectDrag: projectDrag
      ? {
          id: projectDrag.id,
          lifecycle: projectDrag.meta.lifecycle,
          orderIds: projectDrag.orderIds,
          offsetY: projectDrag.offset,
          settling: projectDrag.settling,
        }
      : null,
    registerProjectEl,
    onStartProjectReorder: handleStartProjectReorder,
    onMoveProjectReorder: handleMoveProjectReorder,
    onEndProjectReorder: handleEndProjectReorder,
    onCancelProjectReorder: handleCancelProjectReorder,
  }

  return (
    <>
      {(isRoadmap || fromRoadmap) && (
        <Suspense fallback={<DsLoading label={t('common.loading')} />}>
          <RoadmapView
            key={resetRequest}
            data={snapshot}
            graph={graph}
            today={todayIso}
            isActive={isRoadmap && isActive}
            hidden={!isRoadmap}
            inspectorBusy={Boolean(taskDetailsId)}
            openGoalId={openGoalId}
            onGoalOpened={onGoalOpened}
            folderRequest={folderRequest}
            onFolderOpened={onFolderOpened}
            onOpenLearningTrack={onOpenLearningTrack}
            onOpenTask={setTaskDetailsId}
            onCloseTask={() => setTaskDetailsId(null)}
            onOpenProject={id => {
              setFromRoadmap(true)
              navigateTo({ kind: 'projects', id })
            }}
            onSchedule={id => onScheduleTask?.(id)}
            onCompleteStage={handleToggleStageComplete}
            onManage={() => setManaging(true)}
          />
        </Suspense>
      )}
      {!isRoadmap && <PreviewTaskAction.Provider value={openTaskDetails}>
      <DsStackTransition
        navKey={navKey}
        depth={navDepth}
        suppressAnimation={suppressNavAnim}
      >
        <div ref={scrollRef} className="section-scroll proj-scroll">
          <section className="proj-view" aria-label={t('nav.projects')}>
            {isDesktopLayout && effectiveLocation.kind !== 'root' && (
              <div className="bento-inline-toolbar">
                <span className="ds-t-meta">{activeProject ? activeProject.title : ''}</span>
                <DsChip active action onClick={() => setCreateOpen(true)}>
                  <DsIcon name="plus" size={14} />
                  <span>{t('common.add')}</span>
                </DsChip>
              </div>
            )}
            {error && (
              <p role="alert" className="ds-field-error">
                {error}
              </p>
            )}

            {/* ROOT LEVEL */}
            {effectiveLocation.kind === 'root' && (
              <ProjectsRootLevel
                snapshot={snapshot}
                graph={graph}
                filter={filter}
                lifecycleCounts={rootLifecycleCounts}
                busy={busy}
                foldersSorted={foldersSorted}
                archivedAllProjects={archivedAllProjects}
                completedStandaloneTasks={completedStandaloneTasks}
                rootProjects={rootProjects}
                todayIso={todayIso}
                newFolderIds={newFolderIds}
                newProjectIds={newProjectIds}
                folderDrag={
                  folderDrag
                    ? { id: folderDrag.id, offsetY: folderDrag.offset, settling: folderDrag.settling }
                    : null
                }
                hoveredFolderId={hoveredFolderId}
                registerFolderEl={registerFolderEl}
                onSelectFilter={setFilter}
                onActivateProject={handleActivateProject}
                onStartFolderReorder={handleStartFolderReorder}
                onMoveFolderReorder={handleMoveFolderReorder}
                onEndFolderReorder={handleEndFolderReorder}
                onCancelFolderReorder={handleCancelFolderReorder}
                projectDragProps={projectDragProps}
                onNavigate={loc => navigateTo(loc)}
                onOpenEditor={setEditor}
                onSwipeDeleteFolder={handleSwipeDeleteFolder}
                onSwipeDeleteProject={handleSwipeDeleteProject}
                onRestoreTask={task => {
                  if (!busy) void run(() => commands.restoreTask(task.id))
                }}
                onEditTask={openTaskDetails}
                onSwipeDeleteTask={handleSwipeDeleteTask}
                onCreate={() => setCreateOpen(true)}
              />
            )}

            {/* FOLDER LEVEL */}
            {activeFolder && (
              <ProjectsFolderLevel
                snapshot={snapshot}
                graph={graph}
                activeFolder={activeFolder}
                folderProjects={folderProjects}
                filter={filter}
                lifecycleCounts={folderLifecycleCounts}
                viewMode={viewMode}
                busy={busy}
                todayIso={todayIso}
                hasHeaderBack={Boolean(onHeaderBackChange)}
                newProjectIds={newProjectIds}
                projectDragProps={projectDragProps}
                onSelectFilter={setFilter}
                onViewModeChange={setViewMode}
                onActivateProject={handleActivateProject}
                onOpenMapNode={ref => { void handleOpenMissionRef(ref) }}
                onScheduleTask={onScheduleTask}
                onBack={goBack}
                onNavigate={loc => navigateTo(loc)}
                onOpenEditor={setEditor}
                onSwipeDeleteProject={handleSwipeDeleteProject}
                onOpenLearningTrack={onOpenLearningTrack}
                onCreate={() => setCreateOpen(true)}
              />
            )}

            {/* PROJECT LEVEL */}
            {activeProject && activeProjectSummary && (
              <ProjectsProjectLevel
                snapshot={snapshot}
                graph={graph}
                activeProject={activeProject}
                activeProjectFolder={activeProjectFolder}
                activeProjectColor={activeProjectColor}
                activeProjectSummary={activeProjectSummary}
                projectDirectTasks={projectDirectTasks}
                projectStages={projectStages}
                orderedProjectStages={orderedProjectStages}
                filter={filter}
                viewMode={viewMode}
                busy={busy}
                hasHeaderBack={Boolean(onHeaderBackChange)}
                newTaskIds={newTaskIds}
                stageOpenOverrides={stageOpenOverrides}
                stageDrag={stageDrag ? { stageId: stageDrag.id, offsetY: stageDrag.offset, settling: stageDrag.settling } : null}
                taskDrag={
                  taskDrag
                    ? {
                        taskId: taskDrag.id,
                        containerId: taskDrag.meta.containerId,
                        orderIds: taskDrag.orderIds,
                        offsetY: taskDrag.offset,
                        settling: taskDrag.settling,
                      }
                    : null
                }
                hoveredTaskContainerId={hoveredTaskContainerId}
                registerStageEl={registerStageEl}
                registerTaskEl={registerTaskEl}
                registerTaskDropZone={registerTaskDropZone}
                onBack={goBack}
                onViewModeChange={setViewMode}
                onActivateProject={handleActivateProject}
                onOpenMapNode={ref => { void handleOpenMissionRef(ref) }}
                onScheduleTask={onScheduleTask}
                onOpenEditor={setEditor}
                onOpenTaskDetails={openTaskDetails}
                onMoreTask={editTaskItem}
                onToggleTaskCheck={toggleTaskCheck}
                onToggleSubtask={toggleTaskSubtask}
                onDeleteTask={handleSwipeDeleteTask}
                onStartTaskDrag={handleStartTaskDrag}
                onMoveTaskDrag={handleMoveTaskDrag}
                onEndTaskDrag={handleEndTaskDrag}
                onCancelTaskDrag={handleCancelTaskDrag}
                onToggleStage={toggleStage}
                onChangeStageMode={handleChangeStageMode}
                onToggleStageComplete={handleToggleStageComplete}
                onStartStageReorder={handleStartStageReorder}
                onMoveStageReorder={handleMoveStageReorder}
                onEndStageReorder={handleEndStageReorder}
                onCancelStageReorder={handleCancelStageReorder}
                onSwipeDeleteStage={handleSwipeDeleteStage}
                onCreateStageTask={id => setCreateOpen(id)}
                onCreate={() => setCreateOpen(true)}
              />
            )}
          </section>
        </div>
      </DsStackTransition>
      </PreviewTaskAction.Provider>}

      {/* Single bottom layer above nav */}
      {!isDesktopLayout && !isRoadmap && (
        <BottomDockPortal active={isActive}>
          <div className="day-dock">
            <div className="ds-filter-dock">
              {!(effectiveLocation.kind === 'root' || (Boolean(activeFolder) && viewMode === 'list')) ? (
                <div className="ds-filter-anchor" ref={filterAnchorRef}>
                  <DsChip
                    active={filter !== 'active'}
                    aria-haspopup="menu"
                    aria-expanded={filterMenuOpen}
                    onClick={() => setFilterMenuOpen(open => !open)}
                  >
                    <span>{filterLabel}</span>
                    <DsIcon name="chevronDown" size={14} />
                  </DsChip>
                  {filterMenuOpen && (
                    <div className="ds-filter-menu" role="menu" aria-label={t('projects.filterAria')}>
                      {LIFECYCLE_FILTER_OPTIONS.map(option => (
                        <button
                          key={option.value}
                          type="button"
                          role="menuitemradio"
                          aria-checked={filter === option.value}
                          className="ds-filter-option"
                          onClick={() => {
                            setFilter(option.value)
                            setFilterMenuOpen(false)
                          }}
                        >
                          <span>{t(option.labelKey)} · {dockLifecycleCounts[option.value]}</span>
                          {filter === option.value && <DsIcon name="check" size={16} />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <span />
              )}

              <DsButton
                variant="fab"
                aria-label={t('common.add')}
                onClick={() => setCreateOpen(true)}
              >
                <DsIcon name="plus" size={22} />
              </DsButton>
            </div>
          </div>
        </BottomDockPortal>
      )}

      {isDesktopLayout && (!isRoadmap || taskDetailsId) && (
        <DsInspectorSlot active={isActive}>
          {taskDetailsId ? (
            <TaskDetails
              inline
              guardRef={taskGuard}
              key={taskDetailsId}
              db={database}
              id={taskDetailsId}
              zone={plannerZone}
              close={closeTask}
              schedule={id => {
                onScheduleTask?.(id)
              }}
              openMissionRef={handleOpenMissionRef}
            />
          ) : (
            <section className="ds-stack-3" aria-label={t('inspector.quickSummary')}>
              <div className="bento-inspector-head">
                <h2 className="ds-t-card">{activeProject?.title ?? activeFolder?.title ?? t('nav.projects')}</h2>
              </div>
              <div className="ds-panel-inset ds-stack-2">
                <div className="bento-inspector-metrics">
                  <div className="bento-metric-cell">
                    <span className="ds-t-tertiary">{t('mission.lifecycle.active')}</span>
                    <strong className="ds-t-card ds-num">{dockLifecycleCounts.active}</strong>
                  </div>
                  <div className="bento-metric-cell">
                    <span className="ds-t-tertiary">{t('mission.lifecycle.limited')}</span>
                    <strong className="ds-t-card ds-num">{dockLifecycleCounts.limited}</strong>
                  </div>
                  <div className="bento-metric-cell">
                    <span className="ds-t-tertiary">{t('mission.lifecycle.queued')}</span>
                    <strong className="ds-t-card ds-num">{dockLifecycleCounts.queued}</strong>
                  </div>
                  <div className="bento-metric-cell">
                    <span className="ds-t-tertiary">{t('filter.completed')}</span>
                    <strong className="ds-t-card ds-num">{dockLifecycleCounts.completed}</strong>
                  </div>
                </div>
              </div>
              <p className="ds-t-meta">{t('inspector.projectsHint')}</p>
            </section>
          )}
        </DsInspectorSlot>
      )}

      {!isRoadmap && <ProjectCreateSheet
        open={Boolean(createOpen)}
        data={snapshot}
        location={typeof createOpen === 'string' ? { kind: 'stages', id: createOpen } : effectiveLocation}
        onClose={() => setCreateOpen(false)}
      />}

      {editor && (
        <ProjectEditSheet
          key={`${editor.item.id}-${editor.initialAction}`}
          data={snapshot}
          item={editor.item}
          initialAction={editor.initialAction}
          onDeleted={() => {
            if (
              (effectiveLocation.kind === 'folders' && editor.item.kind === 'folders' && effectiveLocation.id === editor.item.id) ||
              (effectiveLocation.kind === 'projects' && editor.item.kind === 'projects' && effectiveLocation.id === editor.item.id)
            ) {
              setLocation(projectParent(snapshot, effectiveLocation))
            }
          }}
          onClose={() => setEditor(null)}
        />
      )}

      {taskDetailsId && !isDesktopLayout && (
        <TaskDetails
          key={taskDetailsId}
          db={database}
          id={taskDetailsId}
          zone={plannerZone}
          close={() => setTaskDetailsId(null)}
          schedule={id => {
            setTaskDetailsId(null)
            onScheduleTask?.(id)
          }}
          openMissionRef={handleOpenMissionRef}
        />
      )}

      {confirmEarlyStage && (
        <DsBottomSheet
          open
          title={t('projects.mission.confirmStage', undefined, locale)}
          onClose={() => {
            if (!busy) setConfirmEarlyStage(null)
          }}
        >
          <div className="ds-stack-3">
            <p className="ds-t-body">
              {t('projects.mission.confirmStageBody', { title: confirmEarlyStage.title }, locale)}
            </p>
            <div className="ds-stack-1">
              <DsPrimaryButton disabled={busy} onClick={handleConfirmEarlyStage}>
                {t('projects.mission.completeEarly', undefined, locale)}
              </DsPrimaryButton>
              <DsButton variant="secondary" disabled={busy} onClick={() => setConfirmEarlyStage(null)}>
                {t('common.cancel', undefined, locale)}
              </DsButton>
            </div>
          </div>
        </DsBottomSheet>
      )}
    </>
  )
}
