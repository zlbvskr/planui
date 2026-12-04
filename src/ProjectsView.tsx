import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { commands, repository } from './data/client'
import { attempt } from './data/errors'
import { projectParent } from './domain/project-tree'
import type { ProjectLocation } from './domain/project-tree'
import type { Folder, Project, Stage, Task } from './domain/types'
import {
  DsButton,
  DsChip,
  DsIcon,
  DsStackTransition,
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
  ProjectsFolderLevel,
  ProjectsProjectLevel,
  ProjectsRootLevel,
  type ProjectEditorTarget,
  type ProjectFilter,
} from './projects/ProjectsLevels'
import { BottomDockPortal } from './ui/BottomDockContext'
import { historyStack } from './ui/history-stack'
import { loadNavState, saveNavPatch, saveTabScroll, usePersistedTabScroll, type HeaderBackAction } from './ui/navigation-state'
import { showUndoToast } from './ui/undo-toast'
import { useToday } from './useToday'
import { t, useLocale, type TranslationKey } from './i18n'
import { useCurrency } from './settings/preferences'
import './projects.css'

const FILTER_OPTIONS: readonly { value: ProjectFilter; labelKey: TranslationKey }[] = [
  { value: 'active', labelKey: 'filter.active' },
  { value: 'completed', labelKey: 'filter.completed' },
  { value: 'all', labelKey: 'filter.all' },
]

export function ProjectsView({
  onHeaderBackChange,
  isActive = true,
  resetRequest = 0,
}: {
  onHeaderBackChange?: (back: HeaderBackAction | null) => void
  isActive?: boolean
  resetRequest?: number
} = {}) {
  const locale = useLocale()
  useCurrency()
  const result = useLiveQuery(() => attempt(() => repository.snapshot()), [])
  const [location, setLocation] = useState<ProjectLocation>(() => loadNavState().projectsLocation)
  const [filter, setFilter] = useState<ProjectFilter>('active')
  const [filterMenuOpen, setFilterMenuOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState<boolean | string>(false)
  const [editor, setEditor] = useState<ProjectEditorTarget | null>(null)
  const [stageOpenOverrides, setStageOpenOverrides] = useState<Record<string, boolean>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const filterAnchorRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const prevResetRequestRef = useRef(resetRequest)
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
    status: Project['status']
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
      setFilterMenuOpen(false)
      setCreateOpen(false)
      setEditor(null)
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
    data?.settings[0]?.plannerTimeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const todayIso = useToday(plannerZone).toString()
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

  const navigateTo = useCallback((next: ProjectLocation, suppress = false) => {
    setSuppressNavAnim(suppress)
    setLocation(next)
  }, [])

  const goBack = useCallback(() => {
    if (!data || effectiveLocation.kind === 'root') return
    navigateTo(projectParent(data, effectiveLocation), false)
  }, [data, effectiveLocation, navigateTo])

  const headerFolder =
    data && effectiveLocation.kind === 'folders'
      ? data.folders.find(f => f.id === effectiveLocation.id) ?? null
      : null
  const headerProject =
    data && effectiveLocation.kind === 'projects'
      ? data.projects.find(p => p.id === effectiveLocation.id) ?? null
      : null
  const headerProjectFolder =
    data && headerProject?.folderId
      ? data.folders.find(f => f.id === headerProject.folderId) ?? null
      : null

  useEffect(() => {
    if (!onHeaderBackChange) return
    if (headerFolder) {
      onHeaderBackChange({
        label: t('nav.projects', undefined, locale),
        onBack: () => navigateTo({ kind: 'root' }),
        onLongPress: () =>
          setEditor({
            item: { kind: 'folders', id: headerFolder.id, title: headerFolder.title },
            initialAction: 'edit',
          }),
      })
    } else if (headerProject) {
      onHeaderBackChange({
        label: headerProjectFolder ? headerProjectFolder.title : t('nav.projects', undefined, locale),
        onBack: () =>
          navigateTo(
            headerProjectFolder ? { kind: 'folders', id: headerProjectFolder.id } : { kind: 'root' },
          ),
      })
    } else {
      onHeaderBackChange(null)
    }
  }, [onHeaderBackChange, headerFolder?.id, headerFolder?.title, headerProject?.id, headerProjectFolder?.id, headerProjectFolder?.title, navigateTo, locale])

  useEffect(() => () => onHeaderBackChange?.(null), [onHeaderBackChange])

  useEffect(() => {
    if (!data) return
    saveNavPatch({ projectsLocation: effectiveLocation })
  }, [data, effectiveLocation])

  // Sync drill-down levels with browser History API so iOS left-edge swipe steps back one level
  useEffect(() => {
    const desired: Array<{ id: string; parent: ProjectLocation }> = []
    if (isActive && data) {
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
  }, [isActive, data, headerFolder?.id, headerProject?.id, headerProjectFolder?.id, navigateTo])

  usePersistedTabScroll('projects', scrollRef, Boolean(data))

  useEdgeSwipeBack(scrollRef, isActive && effectiveLocation.kind !== 'root', goBack)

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
  const newFolderIds = useNewItemIds(allFolderIds, `${navKey}:${filter}`)
  const newProjectIds = useNewItemIds(allProjectIds, `${navKey}:${filter}`)
  const newTaskIds = useNewItemIds(allTaskIds, `${navKey}:${filter}`)

  if (!result) {
    return (
      <>
        <div className="section-scroll proj-scroll">
          <section className="proj-view" aria-label={t('nav.projects')}>
            <p className="ds-t-meta proj-status" role="status">{t('common.loading')}</p>
          </section>
        </div>
        <BottomDockPortal active={isActive}>
          <div className="day-dock">
            <div className="ds-filter-dock" aria-hidden="true" />
          </div>
        </BottomDockPortal>
      </>
    )
  }
  if (!result.ok) return <p className="ds-field-error proj-status" role="alert">{result.error.message}</p>

  const snapshot = result.value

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

  const toggleTaskCheck = (task: Task) => {
    if (busy) return
    void run(() => (task.completedAt ? commands.restoreTask(task.id) : commands.completeTask(task.id)))
  }

  const toggleTaskSubtask = (task: Task, subtaskId: string) => {
    if (busy) return
    void run(() => commands.toggleSubtask(task.id, subtaskId))
  }

  const toggleTaskReady = (task: Task) => {
    if (busy) return
    void run(() => commands.markReady(task.id, !task.isReady))
  }

  const filterOption = FILTER_OPTIONS.find(o => o.value === filter)
  const filterLabel = t(filterOption?.labelKey ?? 'filter.active')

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
    .filter(p => p.status === 'completed')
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

  const activeProject: Project | null =
    effectiveLocation.kind === 'projects'
      ? snapshot.projects.find(p => p.id === effectiveLocation.id) ?? null
      : null

  const activeProjectFolder = activeProject?.folderId
    ? snapshot.folders.find(f => f.id === activeProject.folderId) ?? null
    : null

  const activeProjectColor = activeProjectFolder?.color ?? DEFAULT_PROJECT_ACCENT
  const activeProjectSummary = activeProject ? buildProjectCardSummary(snapshot, activeProject, todayIso) : null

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
        status: project.status,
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
          status: projectDrag.meta.status,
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
      <DsStackTransition
        navKey={navKey}
        depth={navDepth}
        suppressAnimation={suppressNavAnim}
      >
        <div ref={scrollRef} className="section-scroll proj-scroll">
          <section className="proj-view" aria-label={t('nav.projects')}>
            {error && (
              <p role="alert" className="ds-field-error">
                {error}
              </p>
            )}

            {/* ROOT LEVEL */}
            {effectiveLocation.kind === 'root' && (
              <ProjectsRootLevel
                snapshot={snapshot}
                filter={filter}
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
                onEditTask={editTaskItem}
                onSwipeDeleteTask={handleSwipeDeleteTask}
                onCreate={() => setCreateOpen(true)}
              />
            )}

            {/* FOLDER LEVEL */}
            {activeFolder && (
              <ProjectsFolderLevel
                snapshot={snapshot}
                activeFolder={activeFolder}
                folderProjects={folderProjects}
                filter={filter}
                todayIso={todayIso}
                hasHeaderBack={Boolean(onHeaderBackChange)}
                newProjectIds={newProjectIds}
                projectDragProps={projectDragProps}
                onBack={goBack}
                onNavigate={loc => navigateTo(loc)}
                onOpenEditor={setEditor}
                onSwipeDeleteProject={handleSwipeDeleteProject}
                onCreate={() => setCreateOpen(true)}
              />
            )}

            {/* PROJECT LEVEL */}
            {activeProject && activeProjectSummary && (
              <ProjectsProjectLevel
                snapshot={snapshot}
                activeProject={activeProject}
                activeProjectFolder={activeProjectFolder}
                activeProjectColor={activeProjectColor}
                activeProjectSummary={activeProjectSummary}
                projectDirectTasks={projectDirectTasks}
                projectStages={projectStages}
                orderedProjectStages={orderedProjectStages}
                filter={filter}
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
                onOpenEditor={setEditor}
                onToggleTaskCheck={toggleTaskCheck}
                onToggleSubtask={toggleTaskSubtask}
                onEditTask={editTaskItem}
                onDeleteTask={handleSwipeDeleteTask}
                onToggleTaskReady={toggleTaskReady}
                onStartTaskDrag={handleStartTaskDrag}
                onMoveTaskDrag={handleMoveTaskDrag}
                onEndTaskDrag={handleEndTaskDrag}
                onCancelTaskDrag={handleCancelTaskDrag}
                onToggleStage={toggleStage}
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

      {/* Single bottom layer above nav */}
      <BottomDockPortal active={isActive}>
        <div className="day-dock">
          <div className="ds-filter-dock">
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
                  {FILTER_OPTIONS.map(option => (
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
                      <span>{t(option.labelKey)}</span>
                      {filter === option.value && <DsIcon name="check" size={16} />}
                    </button>
                  ))}
                </div>
              )}
            </div>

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

      <ProjectCreateSheet
        open={Boolean(createOpen)}
        data={snapshot}
        location={typeof createOpen === 'string' ? { kind: 'stages', id: createOpen } : effectiveLocation}
        onClose={() => setCreateOpen(false)}
      />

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
    </>
  )
}
