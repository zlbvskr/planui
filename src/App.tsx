import { useCallback, useEffect, useRef, useState } from 'react'
import { AssistantScreen } from './assistant/AssistantScreen'
import { useAuth } from './auth/AuthProvider'
import { SignInGate } from './auth/SignInGate'
import { DayView } from './DayView'
import { headerDateLabel, Temporal } from './calendar'
import { fullMonthName } from './month/monthScroll'
import { DsBottomSheet, DsButton, DsIcon, DsIconButton, DsSegmented } from './ds/components'
import type { DsIconName } from './ds/components'
import { useLongPressAction } from './ds/useLongPressAction'
import { DataPanel } from './ui/DataPanel'
import { FirstSignInSheet } from './ui/FirstSignInSheet'
import { SyncIndicator } from './ui/SyncIndicator'
import { useAppSettings, useDatabase } from './data/queries'
import { database } from './data/client'
import { subscribeDbLifecycle } from './data/coordination'
import type { DbLifecycleState } from './data/coordination'
import { ensurePersistentStorageOnce } from './pwa/storage-health'
import { applySafeAppUpdate } from './pwa/sw'
import { ProjectsView } from './ProjectsView'
import { GoalsView } from './goals/GoalsView'
import { BalanceView } from './balance/BalanceView'
import { WishesView } from './wishes/WishesView'
import { loadNavState, resolveNavRoute, saveNavPatch, type HeaderBackAction, type NavTabId, type StrategyView } from './ui/navigation-state'
import { historyStack } from './ui/history-stack'
import { UndoToast } from './ui/UndoToast'
import { BottomDockContext } from './ui/BottomDockContext'
import { DiagOverlay, readDiagEnabled, toggleDiagEnabled } from './ui/DiagOverlay'
import { formatPlural, setLocale, t, useLocale, type Locale, type TranslationKey } from './i18n'
import { setPreferences } from './settings/preferences'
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
  const [dataOpen, setDataOpen] = useState(false)
  const [dayDate, setDayDate] = useState<Temporal.PlainDate | null>(null)
  const [dayMode, setDayMode] = useState<'day' | 'month'>(activeId === 'month' ? 'month' : 'day')
  const [visibleMonth, setVisibleMonth] = useState<Temporal.PlainDate | null>(null)
  const [dayJumpRequest, setDayJumpRequest] = useState(0)
  const [scheduleTaskRequest, setScheduleTaskRequest] = useState<{ id: string; serial: number }>()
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

  const applyRoute = useCallback((next: AppRoute) => {
    routeRef.current = next
    setRoute(next)
    setMountedTabs(previous => previous.has(next.activeTab) ? previous : new Set([...previous, next.activeTab]))
    if (next.activeTab === 'day' || next.activeTab === 'month') setDayMode(next.activeTab)
    saveNavPatch({ activeTab: next.activeTab, strategyView: next.strategyView })
    if (typeof window !== 'undefined') replaceRouteHash(next)
  }, [])

  const openTab = useCallback((tab: NavTabId) => {
    applyRoute({ ...routeRef.current, activeTab: tab, assistantOpen: false })
  }, [applyRoute])

  const handleScheduleTask = useCallback((id: string) => {
    openTab('day')
    setScheduleTaskRequest(previous => ({ id, serial: (previous?.serial ?? 0) + 1 }))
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
  const liveSettings = useAppSettings(storage?.ok === true && dbLifecycle.versionChange === null)
  const settingsValue = liveSettings?.ok ? liveSettings.value : undefined
  const savedLanguage = settingsValue?.language
  const timeZone = settingsValue?.plannerTimeZone || (storage?.ok ? storage.value.plannerTimeZone : 'UTC')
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
      setDataOpen(true)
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

  if (auth.accessDenied || (!auth.loading && !auth.user && !auth.localMode)) {
    return <SignInGate />
  }

  if (auth.loading && !auth.localMode) {
    return (
      <div className="auth-gate-screen" role="status" aria-label={t('common.loading', undefined, locale)}>
        <p className="ds-t-meta">{t('common.loading', undefined, locale)}</p>
      </div>
    )
  }

  return (
    <div ref={appShellRef} className="app-shell">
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
          <SyncIndicator onOpenSettings={() => setDataOpen(true)} />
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
            aria-label={t('header.settingsAndData', undefined, locale)}
            aria-haspopup="dialog"
            onClick={() => setDataOpen(true)}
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
      <BottomDockContext.Provider value={bottomDockEl}>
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
            <p className="ds-t-meta" role="status">
              {dbLifecycle.blocked
                ? t('storage.openingBlocked', undefined, locale)
                : t('storage.opening', undefined, locale)}
            </p>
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
                      <GoalsView timeZone={timeZone} isActive={active.id === 'strategy' && strategyView === 'goals'} resetRequest={resetRequests.strategy} />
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
                    onHeaderBackChange={handleWishesHeaderBackChange}
                  />
                </div>
              )}
            </>
          )}
        </main>
      </BottomDockContext.Provider>
      <div ref={bottomZoneRef} className="app-bottom-zone">
        <UndoToast />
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
                  setDataOpen(false)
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
      <DsBottomSheet open={dataOpen} title={t('header.dataSheetTitle', undefined, locale)} onClose={() => setDataOpen(false)}>
        <DataPanel
          onBackupExported={() => setBackupReminderTick(tick => tick + 1)}
          onOpenAssistant={() => {
            setDataOpen(false)
            applyRoute({ ...routeRef.current, assistantOpen: true })
          }}
        />
      </DsBottomSheet>
      <AssistantScreen
        open={assistantOpen}
        timeZone={timeZone}
        onClose={() => {
          applyRoute({ ...routeRef.current, assistantOpen: false })
        }}
        onOpenSettings={() => {
          applyRoute({ ...routeRef.current, assistantOpen: false })
          setDataOpen(true)
        }}
      />
      <FirstSignInSheet />
      {diagEnabled && <DiagOverlay activeViewKey={`${active.id}:${dayMode}`} />}
    </div>
  )
}
