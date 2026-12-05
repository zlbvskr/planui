import { useCallback, useEffect, useRef, useState } from 'react'
import { AssistantScreen } from './assistant/AssistantScreen'
import { useAuth } from './auth/AuthProvider'
import { SignInGate } from './auth/SignInGate'
import { DayView } from './DayView'
import { headerDateLabel, Temporal } from './calendar'
import { fullMonthName } from './month/monthScroll'
import { DsBottomSheet, DsButton, DsIcon, DsIconButton } from './ds/components'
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
import { loadNavState, saveNavPatch, type HeaderBackAction } from './ui/navigation-state'
import { UndoToast } from './ui/UndoToast'
import { BottomDockContext } from './ui/BottomDockContext'
import { DiagOverlay, readDiagEnabled, toggleDiagEnabled } from './ui/DiagOverlay'
import { formatPlural, setLocale, t, useLocale, type Locale, type TranslationKey } from './i18n'
import { setPreferences } from './settings/preferences'
import { ensureFirstSeenAt, evaluateBackupReminder } from './backup/backup-reminder'
import { canShareBackupFile, downloadBackup, shareBackup } from './data/download'

export type { HeaderBackAction }

type TabId = DsIconName & ('day' | 'projects' | 'goals' | 'balance' | 'wishes')

const tabs: readonly { id: TabId; labelKey: TranslationKey }[] = [
  { id: 'day', labelKey: 'nav.day' },
  { id: 'projects', labelKey: 'nav.projects' },
  { id: 'goals', labelKey: 'nav.goals' },
  { id: 'balance', labelKey: 'nav.balance' },
  { id: 'wishes', labelKey: 'nav.wishes' },
]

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
  const [assistantOpen, setAssistantOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.location.hash === '#/assistant',
  )
  const [activeId, setActiveId] = useState<TabId>(() => {
    if (typeof window !== 'undefined') {
      const hashTab = window.location.hash.replace(/^#\/?/, '')
      const matched = tabs.find(tab => tab.id === hashTab)
      if (matched) return matched.id
    }
    const savedId = loadNavState().activeTab
    return tabs.find(tab => tab.id === savedId)?.id ?? 'day'
  })
  const [mountedTabs, setMountedTabs] = useState<Record<TabId, boolean>>(() => {
    const savedId = loadNavState().activeTab
    return {
      day: savedId === 'day',
      projects: savedId === 'projects',
      goals: savedId === 'goals',
      balance: savedId === 'balance',
      wishes: savedId === 'wishes',
    }
  })
  const [headerBackByTab, setHeaderBackByTab] = useState<{
    projects: HeaderBackAction | null
    wishes: HeaderBackAction | null
  }>({ projects: null, wishes: null })
  const [resetRequests, setResetRequests] = useState<Record<TabId, number>>({
    day: 0,
    projects: 0,
    goals: 0,
    balance: 0,
    wishes: 0,
  })
  const [dataOpen, setDataOpen] = useState(false)
  const [dayDate, setDayDate] = useState<Temporal.PlainDate | null>(null)
  const [dayMode, setDayMode] = useState<'day' | 'month'>('day')
  const [visibleMonth, setVisibleMonth] = useState<Temporal.PlainDate | null>(null)
  const [dayJumpRequest, setDayJumpRequest] = useState(0)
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
  const isMonthScreen = active.id === 'day' && usesBottomDock && dayMode === 'month'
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
              setAssistantOpen(true)
              if (typeof window !== 'undefined') window.location.hash = '#/assistant'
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
              {mountedTabs.day && (
                <div
                  className={`tab-pane main-day ${active.id === 'day' ? '' : 'tab-pane-hidden'}`}
                  aria-hidden={active.id !== 'day'}
                  inert={active.id !== 'day'}
                >
                  <DayView
                    timeZone={timeZone}
                    isActive={active.id === 'day'}
                    onHeaderDateChange={setDayDate}
                    onModeChange={setDayMode}
                    onVisibleMonthChange={setVisibleMonth}
                    jumpOpenRequest={dayJumpRequest}
                    todayRequest={resetRequests.day}
                  />
                </div>
              )}
              {mountedTabs.projects && (
                <div
                  className={`tab-pane main-day ${active.id === 'projects' ? '' : 'tab-pane-hidden'}`}
                  aria-hidden={active.id !== 'projects'}
                  inert={active.id !== 'projects'}
                >
                  <ProjectsView
                    isActive={active.id === 'projects'}
                    resetRequest={resetRequests.projects}
                    onHeaderBackChange={handleProjectsHeaderBackChange}
                  />
                </div>
              )}
              {mountedTabs.goals && (
                <div
                  className={`tab-pane main-day ${active.id === 'goals' ? '' : 'tab-pane-hidden'}`}
                  aria-hidden={active.id !== 'goals'}
                  inert={active.id !== 'goals'}
                >
                  <GoalsView
                    timeZone={timeZone}
                    isActive={active.id === 'goals'}
                    resetRequest={resetRequests.goals}
                  />
                </div>
              )}
              {mountedTabs.balance && (
                <div
                  className={`tab-pane main-day ${active.id === 'balance' ? '' : 'tab-pane-hidden'}`}
                  aria-hidden={active.id !== 'balance'}
                  inert={active.id !== 'balance'}
                >
                  <BalanceView
                    isActive={active.id === 'balance'}
                    resetRequest={resetRequests.balance}
                  />
                </div>
              )}
              {mountedTabs.wishes && (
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
                setMountedTabs(prev => (prev[tab.id] ? prev : { ...prev, [tab.id]: true }))
                setActiveId(tab.id)
                saveNavPatch({ activeTab: tab.id })
                if (typeof window !== 'undefined') window.location.hash = `#/${tab.id}`
              }}
            >
              <DsIcon name={tab.id} />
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
            setAssistantOpen(true)
            if (typeof window !== 'undefined') window.location.hash = '#/assistant'
          }}
        />
      </DsBottomSheet>
      <AssistantScreen
        open={assistantOpen}
        timeZone={timeZone}
        onClose={() => {
          setAssistantOpen(false)
          if (typeof window !== 'undefined') window.location.hash = `#/${active.id}`
        }}
        onOpenSettings={() => {
          setAssistantOpen(false)
          setDataOpen(true)
          if (typeof window !== 'undefined') window.location.hash = `#/${active.id}`
        }}
      />
      <FirstSignInSheet />
      {diagEnabled && <DiagOverlay activeViewKey={`${active.id}:${dayMode}`} />}
    </div>
  )
}
