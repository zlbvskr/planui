import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AssistantScreen } from './assistant/AssistantScreen'
import { useAuth } from './auth/AuthProvider'
import { SignInGate } from './auth/SignInGate'
import { DayView } from './DayView'
import { useToday } from './useToday'
import { countDayTasks } from './ready/action-queue'
import { upcomingEvents } from './data/month'
import { RoutineEditor } from './routines/RoutinesPanel'
import { showUndoToast } from './ui/undo-toast'
import type { Routine } from './domain/types'
import { headerDateLabel, Temporal } from './calendar'
import { fullMonthName } from './month/monthScroll'
import {
  DsBottomSheet,
  DsButton,
  DsCommandPalette,
  DsIcon,
  DsIconButton,
  DsSegmented,
  DsShell,
  DsLoading,
  useIsDesktopLayout,
} from './ds/components'
import type { BentoFolderLink, BentoNavItem, CommandPaletteEntry, DsIconName } from './ds/components'
import { useLongPressAction } from './ds/useLongPressAction'
import { initAppServiceWorker, usePwaUpdateState } from './pwa/sw'
import { DataPanel } from './ui/DataPanel'
import { FirstSignInSheet } from './ui/FirstSignInSheet'
import { SyncIndicator } from './ui/SyncIndicator'
import { TaskBoardContext, useAppSettings, useDatabase, useTaskBoard } from './data/queries'
import { commands, database } from './data/client'
import { subscribeDbLifecycle } from './data/coordination'
import type { DbLifecycleState } from './data/coordination'
import { ensurePersistentStorageOnce } from './pwa/storage-health'
import { applySafeAppUpdate } from './pwa/sw'
import { ProjectsView } from './ProjectsView'
import { TaskNavigation, type LeaveTask } from './ready/task-navigation'
import { AddReady } from './ready/AddReady'
import { GoalsView } from './goals/GoalsView'
import { BalanceView } from './balance/BalanceView'
import { WishesView } from './wishes/WishesView'
import { getProjectLifecycle } from './domain/mission-graph'
import { loadNavState, resolveNavRoute, saveNavPatch, type HeaderBackAction, type NavTabId, type StrategyView } from './ui/navigation-state'
import { historyStack } from './ui/history-stack'
import { UndoToast } from './ui/UndoToast'
import { BottomDockContext } from './ui/BottomDockContext'
import { DiagOverlay, readDiagEnabled, toggleDiagEnabled } from './ui/DiagOverlay'
import { formatPlural, setLocale, t, useLocale, type Locale, type TranslationKey } from './i18n'
import { setPreferences, useResolvedTheme } from './settings/preferences'
import { ensureFirstSeenAt, evaluateBackupReminder } from './backup/backup-reminder'
import { canShareBackupFile, downloadBackup, shareBackup } from './data/download'

export type { HeaderBackAction }

const tabs: readonly { id: NavTabId; icon: DsIconName; labelKey: TranslationKey }[] = [
  { id: 'day', icon: 'day', labelKey: 'nav.day' },
  { id: 'month', icon: 'calendar', labelKey: 'nav.month' },
  { id: 'projects', icon: 'projects', labelKey: 'nav.projects' },
  { id: 'strategy', icon: 'goals', labelKey: 'nav.strategy' },
  { id: 'wishes', icon: 'wishes', labelKey: 'nav.wishes' },
]

type AppRoute = ReturnType<typeof resolveNavRoute>

function replaceRouteHash(route: AppRoute) {
  const hash = `#/${route.assistantOpen ? 'assistant' : route.activeTab}`
  if (window.location.hash !== hash) window.history.replaceState(window.history.state, '', hash)
}

function HeaderBackButton({ action }: { action: HeaderBackAction }) {
  const pressProps = useLongPressAction({
    onTap: action.onBack,
    onLongPress: action.onLongPress,
  })

  return (
    <button type="button" className="app-header-back" {...pressProps}>
      <span className="app-header-back-chevron" aria-hidden="true">‹</span>
      <span className="app-header-back-label">{action.label}</span>
    </button>
  )
}

export function App() {
  const locale = useLocale()
  const auth = useAuth()
  const [route, setRoute] = useState(() => resolveNavRoute(typeof window === 'undefined' ? '' : window.location.hash, loadNavState()))
  const routeRef = useRef(route)
  const { activeTab: activeId, strategyView, assistantOpen } = route
  const [mountedTabs, setMountedTabs] = useState(() => new Set<NavTabId>([activeId]))
  const [headerBackByTab, setHeaderBackByTab] = useState<{
    projects: HeaderBackAction | null
    wishes: HeaderBackAction | null
  }>({ projects: null, wishes: null })
  const [resetRequests, setResetRequests] = useState<Record<NavTabId, number>>({
    day: 0,
    month: 0,
    projects: 0,
    strategy: 0,
    wishes: 0,
  })
  const [settingsSection, setSettingsSection] = useState<'general' | 'assistant' | null>(null)
  const [searchTarget, setSearchTarget] = useState<{ kind: 'goal' | 'wish'; id: string } | null>(null)
  const clearSearchTarget = useCallback(() => setSearchTarget(null), [])
  const pwa = usePwaUpdateState()
  const updateReady = pwa.needRefresh || pwa.needReload
  useEffect(() => initAppServiceWorker(), [])
  const [cmdPaletteOpen, setCmdPaletteOpen] = useState(false)
  const [quickNewOpen, setQuickNewOpen] = useState(false)
  const [tabletInspectorOpen, setTabletInspectorOpen] = useState(false)
  const [dayDate, setDayDate] = useState<Temporal.PlainDate | null>(null)
  const [dayMode, setDayMode] = useState<'day' | 'month'>(activeId === 'month' ? 'month' : 'day')
  const [visibleMonth, setVisibleMonth] = useState<Temporal.PlainDate | null>(null)
  const [dayJumpRequest, setDayJumpRequest] = useState(0)
  const [scheduleTaskRequest, setScheduleTaskRequest] = useState<{ id: string; serial: number }>()
  const [openEventRequest, setOpenEventRequest] = useState<{ id: string; date: string; instant?: string }>()
  const [routineEditor, setRoutineEditor] = useState<Routine | null>(null)
  const [openTaskRequest, setOpenTaskRequest] = useState<{ taskId: string; serial: number }>()
  const [folderJumpRequest, setFolderJumpRequest] = useState<{
    folderId: string | null
    projectId?: string | null
    taskId?: string | null
    serial: number
  }>()
  const [dbLifecycle, setDbLifecycle] = useState<DbLifecycleState>(() => ({ versionChange: null, blocked: false }))
  const [incompatibleError, setIncompatibleError] = useState<string | null>(null)
  const [bottomDockEl, setBottomDockEl] = useState<HTMLDivElement | null>(null)
  const appShellRef = useRef<HTMLDivElement>(null)
  const bottomZoneRef = useRef<HTMLDivElement>(null)
  const [diagEnabled, setDiagEnabled] = useState<boolean>(() => readDiagEnabled())
  const [backupReminderTick, setBackupReminderTick] = useState(0)
  const [backupBannerDismissed, setBackupBannerDismissed] = useState(false)
  const [backupBannerExporting, setBackupBannerExporting] = useState(false)
  const diagTapCountRef = useState(() => ({ count: 0, lastAt: 0 }))[0]
  const lastSyncedLangRef = useRef<Locale | undefined>(undefined)
  const isDesktopLayout = useIsDesktopLayout()
  const resolvedTheme = useResolvedTheme()

  const leaveTask = useRef<LeaveTask | null>(null)
  const afterEditor = useCallback((proceed: () => void) => {
    if (leaveTask.current) leaveTask.current(proceed)
    else proceed()
  }, [])

  const applyRoute = useCallback((next: AppRoute, after?: () => void) => {
    const navigate = () => {
      routeRef.current = next
      setRoute(next)
      setMountedTabs(previous => previous.has(next.activeTab) ? previous : new Set([...previous, next.activeTab]))
      if (next.activeTab === 'day' || next.activeTab === 'month') setDayMode(next.activeTab)
      saveNavPatch({ activeTab: next.activeTab, strategyView: next.strategyView })
      if (typeof window !== 'undefined') replaceRouteHash(next)
      after?.()
    }
    if (next.activeTab !== routeRef.current.activeTab) {
      // A hash navigation may already have changed the URL when the user cancels.
      replaceRouteHash(routeRef.current)
      afterEditor(() => {
        setTabletInspectorOpen(false)
        navigate()
      })
    } else navigate()
  }, [afterEditor])

  const setTaskVisible = useCallback((visible: boolean) => {
    setTabletInspectorOpen(visible)
    if (visible && routeRef.current.assistantOpen) applyRoute({ ...routeRef.current, assistantOpen: false })
  }, [applyRoute])

  const openAssistantSettings = useCallback(() => {
    applyRoute({ ...routeRef.current, assistantOpen: false })
    setSettingsSection('assistant')
  }, [applyRoute])

  const openTab = useCallback((tab: NavTabId, after?: () => void) => {
    applyRoute({ ...routeRef.current, activeTab: tab, assistantOpen: false }, after)
  }, [applyRoute])

  const handleScheduleTask = useCallback((id: string) => {
    openTab('day', () => setScheduleTaskRequest(previous => ({ id, serial: (previous?.serial ?? 0) + 1 })))
  }, [openTab])

  useEffect(() => {
    if (typeof window === 'undefined') return
    applyRoute(routeRef.current)
    const readRoute = () => applyRoute(resolveNavRoute(window.location.hash, routeRef.current))
    window.addEventListener('hashchange', readRoute)
    // Closing a nested level navigates browser history. Keep the tab in the URL when that pop is internal.
    const unsubscribe = historyStack.subscribeProgrammaticPop(() => replaceRouteHash(routeRef.current))
    return () => {
      window.removeEventListener('hashchange', readRoute)
      unsubscribe()
    }
  }, [applyRoute])

  useEffect(() => {
    const zone = bottomZoneRef.current
    const shell = appShellRef.current
    if (!zone || !shell || typeof ResizeObserver === 'undefined') return
    const syncHeight = (height: number) => {
      if (height > 0) {
        shell.style.setProperty('--bottom-panel-h', `${Math.round(height)}px`)
      }
    }
    syncHeight(zone.clientHeight)
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        syncHeight(entry.contentRect.height)
      }
    })
    observer.observe(zone)
    return () => observer.disconnect()
  }, [])

  const handleHeaderTitleTap = useCallback(() => {
    const now = Date.now()
    if (now - diagTapCountRef.lastAt > 600) {
      diagTapCountRef.count = 1
    } else {
      diagTapCountRef.count += 1
    }
    diagTapCountRef.lastAt = now
    if (diagTapCountRef.count >= 3) {
      diagTapCountRef.count = 0
      setDiagEnabled(toggleDiagEnabled())
    }
  }, [diagTapCountRef])

  const storage = useDatabase()
  const dbReady = Boolean(storage?.ok && dbLifecycle.versionChange === null)
  const liveSettings = useAppSettings(dbReady)
  const settingsValue = liveSettings?.ok ? liveSettings.value : undefined
  const savedLanguage = settingsValue?.language
  const timeZone = settingsValue?.plannerTimeZone || (storage?.ok ? storage.value.plannerTimeZone : 'UTC')

  const todayStr = useToday(timeZone).toString()
  const board = useTaskBoard(database, todayStr, dbReady)
  const boardContext = useMemo(() => ({ db: database, date: todayStr, board }), [todayStr, board])
  const dayOpenCount = useMemo(() => board?.ok ? countDayTasks(board.value, todayStr, timeZone) : 0,
    [board, todayStr, timeZone])
  const liveMeta = useLiveQuery(
    async () => {
      if (!dbReady) return null
      const [folders, projects, goals, wishes, events, routines] = await Promise.all([
        database.entity('folders').toArray(),
        database.entity('projects').toArray(),
        database.entity('goals').toArray(),
        database.entity('wishes').toArray(),
        database.entity('events').toArray(),
        database.entity('routines').toArray(),
      ])
      const upcoming = upcomingEvents(events, todayStr, timeZone)
      return { folders, projects, goals, wishes, events, routines, upcoming }
    },
    [dbReady, todayStr, timeZone],
  )

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setCmdPaletteOpen(prev => !prev)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
  const lastSyncedPrefsRef = useRef<{
    theme?: string
    weekStart?: string
    timeFormat?: string
    currency?: string
  }>({})

  useEffect(() => {
    if (savedLanguage && savedLanguage !== lastSyncedLangRef.current) {
      lastSyncedLangRef.current = savedLanguage
      setLocale(savedLanguage)
    }
  }, [savedLanguage])

  useEffect(() => {
    if (!settingsValue) return
    const prev = lastSyncedPrefsRef.current
    const patch: Partial<{
      theme: typeof settingsValue.theme
      weekStart: typeof settingsValue.weekStart
      timeFormat: typeof settingsValue.timeFormat
      currency: typeof settingsValue.currency
    }> = {}
    if (settingsValue.theme !== prev.theme) {
      prev.theme = settingsValue.theme
      patch.theme = settingsValue.theme
    }
    if (settingsValue.weekStart !== prev.weekStart) {
      prev.weekStart = settingsValue.weekStart
      patch.weekStart = settingsValue.weekStart
    }
    if (settingsValue.timeFormat !== prev.timeFormat) {
      prev.timeFormat = settingsValue.timeFormat
      patch.timeFormat = settingsValue.timeFormat
    }
    if (settingsValue.currency !== prev.currency) {
      prev.currency = settingsValue.currency
      patch.currency = settingsValue.currency
    }
    if (Object.keys(patch).length > 0) {
      setPreferences(patch)
    }
  }, [settingsValue])

  const handleProjectsHeaderBackChange = useCallback((next: HeaderBackAction | null) => {
    setHeaderBackByTab(prev => (prev.projects === next ? prev : { ...prev, projects: next }))
  }, [])

  const handleWishesHeaderBackChange = useCallback((next: HeaderBackAction | null) => {
    setHeaderBackByTab(prev => (prev.wishes === next ? prev : { ...prev, wishes: next }))
  }, [])

  useEffect(() => subscribeDbLifecycle(database, setDbLifecycle), [])
  useEffect(() => {
    if (storage?.ok) {
      ensureFirstSeenAt()
      setBackupReminderTick(tick => tick + 1)
      void ensurePersistentStorageOnce()
    }
  }, [storage?.ok])

  const handleBannerExport = useCallback(async () => {
    if (backupBannerExporting) return
    setBackupBannerExporting(true)
    try {
      if (canShareBackupFile()) {
        try {
          const shared = await shareBackup()
          if (shared === 'shared') {
            setBackupReminderTick(tick => tick + 1)
            return
          }
          if (shared === 'cancelled') return
        } catch {
          // Fall back to direct file download if Web Share API fails
        }
      }
      await downloadBackup()
      setBackupReminderTick(tick => tick + 1)
    } catch {
      // If export fails, open Settings/Data panel so user sees the localized error
      setSettingsSection('general')
    } finally {
      setBackupBannerExporting(false)
    }
  }, [backupBannerExporting])

  const active = tabs.find(tab => tab.id === activeId) ?? tabs[0]!
  const schemaConflictMessage = dbLifecycle.versionChange
    ? t('db.versionChangeBanner', undefined, locale)
    : !storage
      ? null
      : !storage.ok
        ? storage.error.message
        : null

  const usesBottomDock = Boolean(storage?.ok && !schemaConflictMessage)
  const effectiveDayDate = dayDate ?? Temporal.Now.plainDateISO(timeZone)
  const effectiveMonth = visibleMonth ?? effectiveDayDate.with({ day: 1 })
  const isMonthScreen = active.id === 'month' && usesBottomDock
  const activeHeaderBack =
    active.id === 'projects'
      ? headerBackByTab.projects
      : active.id === 'wishes'
        ? headerBackByTab.wishes
        : null

  const backupReminder = backupReminderTick >= 0 ? evaluateBackupReminder() : evaluateBackupReminder()
  const showBackupBanner = Boolean(
    storage?.ok && !schemaConflictMessage && backupReminder.isOverdue && !backupBannerDismissed,
  )

  const handleToggleTheme = useCallback(() => {
    const nextTheme = resolvedTheme === 'dark' ? 'light' : 'dark'
    setPreferences({ theme: nextTheme })
    if (dbReady) {
      void commands.updatePreferences({ theme: nextTheme })
    }
  }, [resolvedTheme, dbReady])

  const openFolderInProjects = useCallback(
    (folderId: string | null, projectId: string | null = null, taskId: string | null = null) => {
      openTab('projects', () => setFolderJumpRequest(prev => ({
        folderId,
        projectId,
        taskId,
        serial: (prev?.serial ?? 0) + 1,
      })))
    },
    [openTab],
  )

  const openTaskById = useCallback(
    (task: { id: string; projectId: string | null }, folderByProject: Map<string, string | null>) => {
      if (task.projectId) {
        openFolderInProjects(folderByProject.get(task.projectId) ?? null, task.projectId, task.id)
      } else {
        openTab('day', () => setOpenTaskRequest(prev => ({ taskId: task.id, serial: (prev?.serial ?? 0) + 1 })))
      }
    },
    [openFolderInProjects, openTab],
  )

  const shellMetadata = useMemo(() => {
    if (!liveMeta) {
      return {
        navItems: tabs.map<BentoNavItem>(tab => ({ id: tab.id, label: t(tab.labelKey, undefined, locale), icon: tab.icon })),
        folderLinks: [] as BentoFolderLink[],
        paletteEntries: [] as CommandPaletteEntry[],
      }
    }

    const { folders, projects, goals, wishes, events, routines, upcoming } = liveMeta
    const sortedFolders = [...folders].sort((a, b) => a.order - b.order)
    const activeProjectCountByFolder = new Map<string, number>()
    const folderByProject = new Map<string, string | null>()
    const projectById = new Map(projects.map(p => [p.id, p]))
    let activeProjectsCount = 0

    for (const p of projects) {
      folderByProject.set(p.id, p.folderId)
      const lifecycle = getProjectLifecycle(p)
      if (lifecycle === 'active' || lifecycle === 'limited' || lifecycle === 'queued') {
        activeProjectsCount += 1
        if (p.folderId) {
          activeProjectCountByFolder.set(p.folderId, (activeProjectCountByFolder.get(p.folderId) ?? 0) + 1)
        }
      }
    }

    const monthUpcomingCount = upcoming.length
    const strategyOpenCount = goals.filter(g => !g.completedAt && !g.archivedAt).length
    const wishesOpenCount = wishes.filter(w => !w.purchasedAt).length

    const countMap: Record<NavTabId, number> = {
      day: dayOpenCount,
      month: monthUpcomingCount,
      projects: activeProjectsCount,
      strategy: strategyOpenCount,
      wishes: wishesOpenCount,
    }

    const navItems: BentoNavItem[] = tabs.map(tab => ({
      id: tab.id,
      label: t(tab.labelKey, undefined, locale),
      icon: tab.icon,
      count: countMap[tab.id],
    }))

    const folderLinks: BentoFolderLink[] = sortedFolders.slice(0, 6).map(folder => ({
      id: folder.id,
      title: folder.title,
      color: folder.color,
      projectCount: activeProjectCountByFolder.get(folder.id) ?? 0,
    }))

    if (!cmdPaletteOpen) return { navItems, folderLinks, paletteEntries: [] }
    const tasks = board?.ok ? board.value.all.map(view => view.task) : []
    const nextById = new Map(upcoming.map(event => [event.id, event]))
    const paletteEntries: CommandPaletteEntry[] = [
      ...tabs.map<CommandPaletteEntry>(tab => ({
        id: `nav:${tab.id}`,
        group: 'nav',
        title: t(tab.labelKey, undefined, locale),
        badge: countMap[tab.id] > 0 ? String(countMap[tab.id]) : undefined,
        icon: tab.icon,
        onSelect: () => openTab(tab.id),
      })),
      {
        id: 'nav:balance',
        group: 'nav',
        title: t('nav.balance', undefined, locale),
        icon: 'balance',
        onSelect: () => applyRoute({ ...routeRef.current, activeTab: 'strategy', strategyView: 'balance', assistantOpen: false }),
      },
      {
        id: 'action:new-task',
        group: 'actions',
        title: t('shell.newTask', undefined, locale),
        icon: 'plus',
        keywords: 'create task задача нова додати',
        onSelect: () => setQuickNewOpen(true),
      },
      {
        id: 'action:toggle-theme',
        group: 'actions',
        title: resolvedTheme === 'dark' ? t('shell.switchToLight', undefined, locale) : t('shell.switchToDark', undefined, locale),
        icon: resolvedTheme === 'dark' ? 'sun' : 'moon',
        keywords: 'theme oled dark light тема світла темна',
        onSelect: handleToggleTheme,
      },
      {
        id: 'action:assistant',
        group: 'actions',
        title: t('shell.assistant', undefined, locale),
        icon: 'assistant',
        keywords: 'ai gemini асистент чат',
        onSelect: () => applyRoute({ ...routeRef.current, assistantOpen: true }),
      },
      {
        id: 'action:settings',
        group: 'actions',
        title: t('shell.settings', undefined, locale),
        icon: 'gear',
        keywords: 'settings backup sync data налаштування бекап',
        onSelect: () => setSettingsSection('general'),
      },
      ...sortedFolders.map<CommandPaletteEntry>(folder => ({
        id: `folder:${folder.id}`,
        group: 'folders',
        title: folder.title,
        badge: String(activeProjectCountByFolder.get(folder.id) ?? 0),
        icon: 'projects',
        onSelect: () => openFolderInProjects(folder.id),
      })),
      ...projects
        .filter(p => getProjectLifecycle(p) !== 'archived')
        .map<CommandPaletteEntry>(project => ({
          id: `project:${project.id}`,
          group: 'projects',
          title: project.title,
          badge: t(`mission.lifecycle.${getProjectLifecycle(project)}` as TranslationKey, undefined, locale),
          icon: 'projects',
          onSelect: () => openFolderInProjects(project.folderId, project.id),
        })),
      ...tasks
        .filter(task => !task.completedAt)
        .map<CommandPaletteEntry>(task => ({
          id: `task:${task.id}`,
          group: 'tasks',
          title: task.title,
          meta: task.projectId ? projectById.get(task.projectId)?.title : t('nav.day', undefined, locale),
          icon: 'day',
          onSelect: () => openTaskById(task, folderByProject),
        })),
      ...events.map<CommandPaletteEntry>(series => {
        const event = nextById.get(series.id) ?? series
        const instant = event.timing.kind === 'timed' ? event.timing.startInstant : undefined
        return {
          id: `event:${event.id}`,
          group: 'events',
          title: event.title,
          meta: headerDateLabel(Temporal.PlainDate.from(event.date), locale),
          keywords: event.date,
          icon: 'calendar',
          onSelect: () => openTab('day', () => setOpenEventRequest({ id: event.id, date: event.date, instant })),
        }
      }),
      ...routines.map<CommandPaletteEntry>(routine => ({
        id: `routine:${routine.id}`,
        group: 'routines',
        title: routine.title,
        icon: 'repeat',
        meta: t(routine.kind === 'daily' ? 'routines.daily' : 'routines.weekly', undefined, locale),
        onSelect: () => setRoutineEditor(routine),
      })),
      ...goals
        .filter(g => !g.archivedAt && !g.completedAt)
        .map<CommandPaletteEntry>(goal => ({
          id: `goal:${goal.id}`,
          group: 'goals',
          title: goal.title,
          meta: goal.deadline ?? undefined,
          icon: 'goals',
          onSelect: () => {
            applyRoute({ ...routeRef.current, activeTab: 'strategy', strategyView: 'goals', assistantOpen: false },
              () => setSearchTarget({ kind: 'goal', id: goal.id }))
          },
        })),
      ...wishes
        .filter(w => !w.purchasedAt)
        .map<CommandPaletteEntry>(wish => ({
          id: `wish:${wish.id}`,
          group: 'wishes',
          title: wish.title,
          meta: wish.price ? `${wish.price.amount} ${wish.price.currency}` : undefined,
          icon: 'wishes',
          onSelect: () => {
            openTab('wishes', () => setSearchTarget({ kind: 'wish', id: wish.id }))
          },
        })),
    ]

    return { navItems, folderLinks, paletteEntries }
  }, [liveMeta, board, dayOpenCount, cmdPaletteOpen, timeZone, locale, resolvedTheme, openTab, applyRoute, handleToggleTheme, openFolderInProjects, openTaskById])

  if (!auth.loading && !auth.user && !auth.localMode) {
    return <SignInGate />
  }

  if (auth.loading && !auth.localMode) {
    return (
      <div className="auth-gate-screen" role="status" aria-label={t('common.loading', undefined, locale)}>
        <DsLoading label={t('common.loading', undefined, locale)} />
      </div>
    )
  }

  const desktopSubtitleKey: Record<NavTabId, TranslationKey> = {
    day: 'shell.navSubtitleDay',
    month: 'shell.navSubtitleMonth',
    projects: 'shell.navSubtitleProjects',
    strategy: 'shell.navSubtitleStrategy',
    wishes: 'shell.navSubtitleWishes',
  }

  const stage = (
    <main id="main-content" className={usesBottomDock ? 'app-tab-stage' : 'main-section'}>
      {schemaConflictMessage ? (
        <div className="ds-card ds-stack-2" role="alert">
          <p className="ds-t-body">{schemaConflictMessage}</p>
          {incompatibleError && <p className="ds-field-error">{incompatibleError}</p>}
          <DsButton
            variant="secondary"
            onClick={() => {
              setIncompatibleError(null)
              void applySafeAppUpdate().then(res => {
                if (!res.ok) setIncompatibleError(res.message)
              })
            }}
          >
            {t('common.update', undefined, locale)}
          </DsButton>
        </div>
      ) : !storage ? (
        <DsLoading label={dbLifecycle.blocked
          ? t('storage.openingBlocked', undefined, locale)
          : t('storage.opening', undefined, locale)} />
      ) : (
        <>
          {(mountedTabs.has('day') || mountedTabs.has('month')) && (
            <div
              className={`tab-pane main-day ${active.id === 'day' || active.id === 'month' ? '' : 'tab-pane-hidden'}`}
              aria-hidden={active.id !== 'day' && active.id !== 'month'}
              inert={active.id !== 'day' && active.id !== 'month'}
            >
              <DayView
                timeZone={timeZone}
                isActive={active.id === 'day' || active.id === 'month'}
                mode={dayMode}
                onHeaderDateChange={setDayDate}
                onModeChange={openTab}
                onVisibleMonthChange={setVisibleMonth}
                jumpOpenRequest={dayJumpRequest}
                todayRequest={resetRequests.day}
                monthTodayRequest={resetRequests.month}
                scheduleTaskRequest={scheduleTaskRequest}
                openTaskRequest={openTaskRequest}
                openEventRequest={openEventRequest}
                onEventOpened={() => setOpenEventRequest(undefined)}
              />
            </div>
          )}
          {mountedTabs.has('projects') && (
            <div
              className={`tab-pane main-day ${active.id === 'projects' ? '' : 'tab-pane-hidden'}`}
              aria-hidden={active.id !== 'projects'}
              inert={active.id !== 'projects'}
            >
              <ProjectsView
                isActive={active.id === 'projects'}
                resetRequest={resetRequests.projects}
                onHeaderBackChange={handleProjectsHeaderBackChange}
                onScheduleTask={handleScheduleTask}
                timeZone={timeZone}
                folderJumpRequest={folderJumpRequest}
              />
            </div>
          )}
          {mountedTabs.has('strategy') && (
            <div
              className={`tab-pane main-day ${active.id === 'strategy' ? '' : 'tab-pane-hidden'}`}
              aria-hidden={active.id !== 'strategy'}
              inert={active.id !== 'strategy'}
            >
              <div className="strategy-segments">
                <DsSegmented<StrategyView>
                  ariaLabel={t('nav.strategy', undefined, locale)}
                  value={strategyView}
                  onChange={value => applyRoute({ ...routeRef.current, strategyView: value })}
                  options={[
                    { value: 'goals', label: t('nav.goals', undefined, locale) },
                    { value: 'balance', label: t('nav.balance', undefined, locale) },
                  ]}
                />
              </div>
              <div className="strategy-content">
                <div className={`tab-pane ${strategyView === 'goals' ? '' : 'tab-pane-hidden'}`} inert={strategyView !== 'goals'}>
                  <GoalsView
                    timeZone={timeZone}
                    isActive={active.id === 'strategy' && strategyView === 'goals'}
                    resetRequest={resetRequests.strategy}
                    openGoalId={searchTarget?.kind === 'goal' ? searchTarget.id : undefined}
                    onOpened={clearSearchTarget}
                  />
                </div>
                <div className={`tab-pane ${strategyView === 'balance' ? '' : 'tab-pane-hidden'}`} inert={strategyView !== 'balance'}>
                  <BalanceView isActive={active.id === 'strategy' && strategyView === 'balance'} resetRequest={resetRequests.strategy} />
                </div>
              </div>
            </div>
          )}
          {mountedTabs.has('wishes') && (
            <div
              className={`tab-pane main-day ${active.id === 'wishes' ? '' : 'tab-pane-hidden'}`}
              aria-hidden={active.id !== 'wishes'}
              inert={active.id !== 'wishes'}
            >
              <WishesView
                isActive={active.id === 'wishes'}
                resetRequest={resetRequests.wishes}
                openWishId={searchTarget?.kind === 'wish' ? searchTarget.id : undefined}
                onOpened={clearSearchTarget}
                onHeaderBackChange={handleWishesHeaderBackChange}
              />
            </div>
          )}
        </>
      )}
    </main>
  )

  const mainStageContent = <TaskBoardContext.Provider value={boardContext}>{stage}</TaskBoardContext.Provider>
  const mobileShell = (
    <>
      <header className="app-header">
        <div className="app-header-title">
          {isMonthScreen ? (
            <h1
              key={`${effectiveMonth.year}-${effectiveMonth.month}-${locale}`}
              className="ds-t-screen month-header-fade"
              onClick={handleHeaderTitleTap}
            >
              <span className="app-header-month-name">{fullMonthName(effectiveMonth)}</span>
              <span className="app-header-year ds-num">{effectiveMonth.year}</span>
            </h1>
          ) : activeHeaderBack ? (
            <HeaderBackButton action={activeHeaderBack} />
          ) : (
            <>
              <h1 className="ds-t-screen" onClick={handleHeaderTitleTap}>{t(active.labelKey, undefined, locale)}</h1>
              {active.id === 'day' && !schemaConflictMessage && (
                <button
                  type="button"
                  className="header-date-jump ds-t-meta ds-num"
                  aria-label={t('header.jumpToDate', undefined, locale)}
                  disabled={!usesBottomDock}
                  onClick={() => setDayJumpRequest(c => c + 1)}
                >
                  {headerDateLabel(effectiveDayDate, locale)}
                </button>
              )}
            </>
          )}
        </div>
        <div className="app-header-actions">
          <SyncIndicator onOpenSettings={() => setSettingsSection('general')} compact />
          <DsIconButton variant="ghost" aria-label={t('shell.quickSearch', undefined, locale)}
            aria-haspopup="dialog" onClick={() => setCmdPaletteOpen(true)}>
            <DsIcon name="search" size={20} />
          </DsIconButton>
          <DsIconButton
            variant="ghost"
            aria-label={t('header.openAssistant', undefined, locale)}
            onClick={() => {
              applyRoute({ ...routeRef.current, assistantOpen: true })
            }}
          >
            <DsIcon name="assistant" size={20} />
          </DsIconButton>
          <DsIconButton
            variant="ghost"
            data-update-ready={updateReady || undefined}
            aria-label={[t('header.settingsAndData', undefined, locale), updateReady && t('sw.updateReady', undefined, locale)].filter(Boolean).join(' · ')}
            aria-haspopup="dialog"
            onClick={() => setSettingsSection('general')}
          >
            <DsIcon name="gear" size={20} />
          </DsIconButton>
        </div>
      </header>
      {showBackupBanner && (
        <aside className="backup-reminder-banner" aria-live="polite">
          <p className="backup-reminder-text">
            {t('data.backupReminderText', {
              ago: formatPlural(backupReminder.effectiveDaysWithoutBackup, 'days', locale),
            }, locale)}
          </p>
          <div className="backup-reminder-actions">
            <DsButton
              variant="secondary"
              className="backup-reminder-btn"
              disabled={backupBannerExporting}
              onClick={() => { void handleBannerExport() }}
            >
              {backupBannerExporting
                ? t('common.preparingFile', undefined, locale)
                : t('data.backupReminderExport', undefined, locale)}
            </DsButton>
            <button
              type="button"
              className="backup-reminder-dismiss"
              aria-label={t('data.backupReminderDismiss', undefined, locale)}
              onClick={() => setBackupBannerDismissed(true)}
            >
              ×
            </button>
          </div>
        </aside>
      )}
      {mainStageContent}
      <div ref={bottomZoneRef} className="app-bottom-zone">
        {!assistantOpen && <UndoToast />}
        <div ref={setBottomDockEl} className="app-bottom-dock-slot" />
        <nav className="ds-nav-bar app-bottom-nav" aria-label={t('nav.sectionsAria', undefined, locale)}>
          {tabs.map(tab => (
            <button
              key={tab.id}
              type="button"
              className="ds-nav-item"
              aria-current={active.id === tab.id ? 'page' : undefined}
              onClick={() => {
                if (tab.id === active.id) {
                  setSettingsSection(null)
                  setResetRequests(prev => ({ ...prev, [tab.id]: prev[tab.id] + 1 }))
                  return
                }
                openTab(tab.id)
              }}
            >
              <DsIcon name={tab.icon} />
              <span className="ds-nav-label">{t(tab.labelKey, undefined, locale)}</span>
            </button>
          ))}
        </nav>
      </div>
      {assistantOpen && <UndoToast />}
      <AssistantScreen
        open={assistantOpen}
        timeZone={timeZone}
        onClose={() => {
          applyRoute({ ...routeRef.current, assistantOpen: false })
        }}
        onOpenSettings={openAssistantSettings}
      />
    </>
  )

  const desktopTitle = isMonthScreen ? (
    <span
      key={`${effectiveMonth.year}-${effectiveMonth.month}-${locale}`}
      className="month-header-fade"
      onClick={handleHeaderTitleTap}
    >
      <span className="app-header-month-name">{fullMonthName(effectiveMonth)}</span>{' '}
      <span className="app-header-year ds-num">{effectiveMonth.year}</span>
    </span>
  ) : activeHeaderBack ? (
    <HeaderBackButton action={activeHeaderBack} />
  ) : (
    <span onClick={handleHeaderTitleTap}>{t(active.labelKey, undefined, locale)}</span>
  )

  const desktopSubtitle = active.id === 'day' && !schemaConflictMessage ? undefined : t(desktopSubtitleKey[active.id], undefined, locale)

  const desktopCenterActions = (
    <>
      {active.id === 'day' && !schemaConflictMessage ? (
        <button
          type="button"
          className="bento-date-jump"
          aria-label={t('header.jumpToDate', undefined, locale)}
          disabled={!usesBottomDock}
          onClick={() => setDayJumpRequest(c => c + 1)}
        >
          <DsIcon name="calendar" size={14} />
          <span>{headerDateLabel(effectiveDayDate, locale)}</span>
        </button>
      ) : null}
      {active.id === 'strategy' ? (
        <DsSegmented<StrategyView>
          ariaLabel={t('nav.strategy', undefined, locale)}
          value={strategyView}
          onChange={value => applyRoute({ ...routeRef.current, strategyView: value })}
          options={[
            { value: 'goals', label: t('nav.goals', undefined, locale) },
            { value: 'balance', label: t('nav.balance', undefined, locale) },
          ]}
        />
      ) : null}
      {showBackupBanner ? (
        <button
          type="button"
          className="bento-backup-pill"
          disabled={backupBannerExporting}
          onClick={() => { void handleBannerExport() }}
        >
          <DsIcon name="download" size={14} />
          <span>{t('data.backupReminderExport', undefined, locale)}</span>
        </button>
      ) : null}
    </>
  )

  return (
    <div ref={appShellRef} className="app-shell" data-desktop={isDesktopLayout ? 'true' : undefined}>
      <BottomDockContext.Provider value={bottomDockEl}>
        <DsShell
          activeTab={active.id}
          navItems={shellMetadata.navItems}
          folders={shellMetadata.folderLinks}
          resolvedTheme={resolvedTheme}
          centerTitle={desktopTitle}
          centerSubtitle={desktopSubtitle}
          centerActions={desktopCenterActions}
          syncSlot={<SyncIndicator onOpenSettings={() => setSettingsSection('general')} compact />}
          assistantDocked={isDesktopLayout && assistantOpen}
          assistantSlot={
            isDesktopLayout ? (
              <AssistantScreen
                open={assistantOpen}
                docked
                timeZone={timeZone}
                onClose={() => {
                  applyRoute({ ...routeRef.current, assistantOpen: false })
                }}
                onOpenSettings={openAssistantSettings}
              />
            ) : null
          }
          tabletInspectorOpen={tabletInspectorOpen}
          updateReady={updateReady}
          setTaskVisible={setTaskVisible}
          onToggleTabletInspector={() => {
            if (assistantOpen) {
              applyRoute({ ...routeRef.current, assistantOpen: false })
              setTabletInspectorOpen(false)
            } else if (tabletInspectorOpen) afterEditor(() => setTabletInspectorOpen(false))
            else setTabletInspectorOpen(true)
          }}
          onSelectTab={tab => {
            if (tab === active.id) {
              setSettingsSection(null)
              afterEditor(() => setResetRequests(prev => ({ ...prev, [tab]: prev[tab] + 1 })))
              return
            }
            openTab(tab)
          }}
          onSelectFolder={folderId => openFolderInProjects(folderId)}
          onQuickNew={() => setQuickNewOpen(true)}
          onOpenSearch={() => setCmdPaletteOpen(true)}
          onToggleTheme={handleToggleTheme}
          onOpenAssistant={() => applyRoute({ ...routeRef.current, assistantOpen: !assistantOpen })}
          onOpenSettings={() => setSettingsSection('general')}
          mobileShell={mobileShell}
        >
          <TaskNavigation.Provider value={leaveTask}>{mainStageContent}</TaskNavigation.Provider>
        </DsShell>
      </BottomDockContext.Provider>
      {isDesktopLayout && <UndoToast />}
      {quickNewOpen && dbReady && (
        <AddReady
          db={database}
          zone={timeZone}
          defaultDate={effectiveDayDate.toString()}
          defaultDurationMinutes={settingsValue?.defaultDurationMinutes ?? 30}
          stepMinutes={settingsValue?.timeStepMinutes}
          close={() => setQuickNewOpen(false)}
        />
      )}
      {routineEditor && (
        <RoutineEditor db={database} routine={routineEditor} close={() => setRoutineEditor(null)}
          onError={message => { showUndoToast({ message }) }} />
      )}
      <DsCommandPalette
        open={cmdPaletteOpen}
        entries={shellMetadata.paletteEntries}
        onClose={() => setCmdPaletteOpen(false)}
      />
      <DsBottomSheet open={settingsSection !== null} title={t('header.dataSheetTitle', undefined, locale)} onClose={() => setSettingsSection(null)}>
        <DataPanel
          focusAssistant={settingsSection === 'assistant'}
          onBackupExported={() => setBackupReminderTick(tick => tick + 1)}
          onOpenAssistant={() => {
            setSettingsSection(null)
            applyRoute({ ...routeRef.current, assistantOpen: true })
          }}
        />
      </DsBottomSheet>
      <FirstSignInSheet />
      {diagEnabled && <DiagOverlay activeViewKey={`${active.id}:${dayMode}`} />}
    </div>
  )
}
