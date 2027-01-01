import { useEffect, useMemo, useRef, useState } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import { useLiveQuery } from 'dexie-react-hooks'
import type { ChangeEvent } from 'react'
import { AssistantSettingsSection } from '../assistant/AssistantSettingsSection'
import { AccountSyncSection } from './AccountSyncSection'
import { DsButton, DsChip, DsIcon, DsSegmented, DsSwitch } from '../ds/components'
import { useAppSettings, useDatabase } from '../data/queries'
import { attempt } from '../data/errors'
import { canShareBackupFile, downloadBackup, shareBackup } from '../data/download'
import { commands, database } from '../data/client'
import { DOMAIN_DATABASE_VERSION } from '../data/database'
import { clearLocalDatabase } from '../data/local-reset'
import { subscribeDbLifecycle, subscribeRemoteRestores } from '../data/coordination'
import type { DbLifecycleState } from '../data/coordination'
import { getSyncEngine } from '../sync'
import { formatBuildLabel, getCurrentBuildInfo } from '../pwa/build-info'
import { applySafeAppUpdate, checkForAppUpdate, usePwaUpdateState, type PwaCheckStatus } from '../pwa/sw'
import { formatStorageBytes, formatStorageHealthText, readStorageHealth } from '../pwa/storage-health'
import type { StorageHealthStatus } from '../pwa/storage-health'
import { beginUiActivity } from '../pwa/update-policy'
import {
  assertBackupByteSize,
  inspectBackup,
  readRestoreContext,
  restoreJSON,
} from '../backup/json'
import type { BackupInspection, RestoreContext } from '../backup/json'
import { evaluateBackupReminder } from '../backup/backup-reminder'
import {
  formatInstantDateTime,
  formatNumber,
  formatPlural,
  setLocale,
  t,
  useLocale,
  type I18nParams,
  type Locale,
  type TranslationKey,
} from '../i18n'
import {
  CURRENCY_CODES,
  CURRENCY_META,
  setPreferences,
  usePreferences,
  type CurrencyCode,
  type ThemePreference,
  type TimeFormatPreference,
  type UserPreferences,
  type WeekStartPreference,
} from '../settings/preferences'

type StagedRestore = {
  fileName: string
  rawJson: string
  inspection: BackupInspection
  context: RestoreContext
}

type LocalizedNotice = {
  key: TranslationKey
  params?: I18nParams
}

const LANGUAGE_OPTIONS = [
  { value: 'uk', label: 'Українська' },
  { value: 'en', label: 'English' },
] as const

const UPDATE_STATUS_KEYS: Partial<Record<PwaCheckStatus, TranslationKey>> = {
  downloading: 'sw.downloading',
  checking: 'sw.checking',
  pending: 'sw.releasePending',
  'up-to-date': 'sw.upToDate',
  offline: 'sw.offlineCheck',
}

export function DataPanel({
  focusAssistant = false,
  onBackupExported,
  onOpenAssistant,
}: {
  focusAssistant?: boolean
  onBackupExported?: () => void
  onOpenAssistant?: () => void
} = {}) {
  const locale = useLocale()
  const prefs = usePreferences()
  const status = useDatabase()
  const settings = useAppSettings(status?.ok === true)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [busyAction, setBusyAction] = useState<'export' | 'inspect' | 'restore' | 'clearLocal' | null>(null)
  const [confirmClearLocal, setConfirmClearLocal] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<LocalizedNotice | null>(null)
  const [staged, setStaged] = useState<StagedRestore | null>(null)
  const [dbLifecycle, setDbLifecycle] = useState<DbLifecycleState>(() => ({ versionChange: null, blocked: false }))
  const [storageHealth, setStorageHealth] = useState<StorageHealthStatus | null>(null)
  const [includeAssistant, setIncludeAssistant] = useState(false)
  const hasRecovery = useLiveQuery(() => database.syncMeta.where('key').equals('recoveryBeforeReplace').count(), [])
  const [backupTick, setBackupTick] = useState(0)
  const pwaUpdate = usePwaUpdateState()
  const currentBuild = useMemo(() => getCurrentBuildInfo(), [])
  const canShare = useMemo(() => canShareBackupFile(), [])
  const busy = busyAction !== null || pwaUpdate.updating
  const backupStatus = useMemo(() => evaluateBackupReminder(), [backupTick, status?.ok])

  useEffect(() => {
    if (staged === null && busyAction !== 'restore') return
    return beginUiActivity('import')
  }, [staged, busyAction])

  useEffect(() => subscribeDbLifecycle(database, setDbLifecycle), [])

  useEffect(() => {
    return subscribeRemoteRestores(database, () => {
      setError(t('data.restoredInOtherTab'))
    })
  }, [])

  useEffect(() => {
    let active = true
    void readStorageHealth({ requestPersist: false }).then(health => {
      if (active) setStorageHealth(health)
    })
    return () => { active = false }
  }, [status?.ok])

  async function handleLanguageChange(next: Locale) {
    setLocale(next)
    if (status?.ok) {
      const result = await attempt(() => commands.updateLanguage(next))
      if (!result.ok) {
        setError(result.error.message)
      }
    }
  }

  async function handlePreferenceChange(patch: Partial<UserPreferences>) {
    setPreferences(patch)
    if (status?.ok) {
      const result = await attempt(() => commands.updatePreferences(patch))
      if (!result.ok) {
        setError(result.error.message)
      }
    }
  }

  async function handleExport(keepNotice = false) {
    setBusyAction('export')
    setError(null)
    if (!keepNotice) setNotice(null)

    const withChats = keepNotice ? Boolean(staged?.inspection.backup.assistant) : includeAssistant
    if (canShare && !keepNotice) {
      const shared = await attempt(() => shareBackup(withChats))
      if (shared.ok) {
        if (shared.value === 'shared') {
          setNotice({ key: 'data.backupShared' })
          setBackupTick(tick => tick + 1)
          onBackupExported?.()
        }
        setBusyAction(null)
        return
      }
      // Fallback to direct file download if Web Share API fails
    }

    const result = await attempt(() => downloadBackup(withChats))
    if (!result.ok) {
      setError(result.error.message)
    } else {
      setBackupTick(tick => tick + 1)
      onBackupExported?.()
      if (!keepNotice) {
        setNotice({ key: 'data.savedFile', params: { filename: result.value.filename } })
      } else {
        setNotice({ key: 'data.currentCopySaved', params: { filename: result.value.filename } })
      }
    }
    setBusyAction(null)
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    await inspectFile(file)
  }

  async function inspectFile(file?: File) {
    setBusyAction('inspect')
    setError(null)
    setNotice(null)
    setStaged(null)

    const result = await attempt(async () => {
      if (file) assertBackupByteSize(file.size)
      const rawJson = file ? await file.text() : (await database.syncMeta.get('recoveryBeforeReplace'))?.value
      if (typeof rawJson !== 'string') throw new Error(t('backup.empty'))
      const inspection = inspectBackup(rawJson)
      const context = await readRestoreContext(database, Boolean(inspection.backup.assistant))
      return { fileName: file?.name ?? t('backup.recoveryTitle'), rawJson, inspection, context }
    })

    if (!result.ok) {
      setError(result.error.message)
    } else {
      setStaged(result.value)
    }
    setBusyAction(null)
  }

  async function refreshPreviewRevision() {
    if (!staged) return
    setBusyAction('inspect')
    setError(null)
    const result = await attempt(() => readRestoreContext(database, Boolean(staged.inspection.backup.assistant)))
    if (!result.ok) {
      setError(result.error.message)
    } else {
      setStaged({ ...staged, context: result.value })
    }
    setBusyAction(null)
  }

  async function confirmReplace() {
    if (!staged) return
    setBusyAction('restore')
    setError(null)
    setNotice(null)

    const result = await attempt(() =>
      restoreJSON(database, staged.rawJson, 'replace-all-data', {
        expectedRevision: staged.context.expectedRevision,
        expectedAssistantRevision: staged.context.expectedAssistantRevision,
      }),
    )

    if (!result.ok) {
      setError(result.error.message)
      setBusyAction(null)
      return
    }

    commands.syncGeneration()
    const restoredSettings = result.value.data.settings[0]
    if (restoredSettings) {
      if (restoredSettings.language) setLocale(restoredSettings.language)
      setPreferences({
        theme: restoredSettings.theme,
        weekStart: restoredSettings.weekStart,
        timeFormat: restoredSettings.timeFormat,
        currency: restoredSettings.currency,
      })
    }
    setStaged(null)
    setNotice({ key: 'data.restoredNotice' })
    setBusyAction(null)
  }

  async function handleCheckForUpdates() {
    setError(null)
    setNotice(null)
    await checkForAppUpdate({ manual: true })
  }

  async function handleAppUpdate() {
    setError(null)
    setNotice(null)
    await applySafeAppUpdate()
  }

  async function handleConfirmClearLocal() {
    setBusyAction('clearLocal')
    setError(null)
    setNotice(null)

    const result = await attempt(() =>
      clearLocalDatabase(database, {
        stopSync: async () => {
          const engine = getSyncEngine()
          engine.stop()
          await engine.waitForIdle()
        },
      }),
    )

    if (!result.ok) {
      setError(result.error.message)
      setBusyAction(null)
      return
    }

    window.location.reload()
  }

  const themeOptions = useMemo(
    () => [
      { value: 'system' as ThemePreference, label: t('settings.themeSystem', undefined, locale) },
      { value: 'light' as ThemePreference, label: t('settings.themeLight', undefined, locale) },
      { value: 'dark' as ThemePreference, label: t('settings.themeDark', undefined, locale) },
    ],
    [locale],
  )

  const weekStartOptions = useMemo(
    () => [
      { value: 'monday' as WeekStartPreference, label: t('settings.weekStartMonday', undefined, locale) },
      { value: 'sunday' as WeekStartPreference, label: t('settings.weekStartSunday', undefined, locale) },
      { value: 'saturday' as WeekStartPreference, label: t('settings.weekStartSaturday', undefined, locale) },
    ],
    [locale],
  )

  const timeFormatOptions = useMemo(
    () => [
      { value: '24h' as TimeFormatPreference, label: t('settings.timeFormat24h', undefined, locale) },
      { value: '12h' as TimeFormatPreference, label: t('settings.timeFormat12h', undefined, locale) },
    ],
    [locale],
  )

  const activeTimeZone = settings?.ok ? settings.value?.plannerTimeZone : undefined
  const showUpdateAction = pwaUpdate.needRefresh || pwaUpdate.needReload || dbLifecycle.versionChange !== null
  const healthText = storageHealth ? formatStorageHealthText(storageHealth.persistence, locale) : null
  const formattedBytes = storageHealth ? formatStorageBytes(storageHealth.usageBytes, locale) : null

  const message = status && !status.ok
    ? status.error.message
    : settings && !settings.ok
      ? settings.error.message
      : dbLifecycle.blocked
        ? t('data.waitingOtherTabClose', undefined, locale)
        : error

  const updateStatusKey = showUpdateAction
    ? 'sw.updateReady'
    : UPDATE_STATUS_KEYS[pwaUpdate.checkStatus] ?? (pwaUpdate.offlineReady ? 'sw.readyOffline' : 'sw.installedVersion')
  const updateStatusText = t(updateStatusKey, undefined, locale)

  const updateMetaText = showUpdateAction && pwaUpdate.noticeKey
    ? t(pwaUpdate.noticeKey, undefined, locale)
    : showUpdateAction && pwaUpdate.remoteBuild
      ? t('sw.newBuildReady', { version: formatBuildLabel(pwaUpdate.remoteBuild) }, locale)
      : pwaUpdate.lastCheckedAt !== null
        ? t('sw.lastChecked', {
            time: formatInstantDateTime(
              Temporal.Instant.fromEpochMilliseconds(pwaUpdate.lastCheckedAt).toString(),
              activeTimeZone,
              locale,
              prefs.timeFormat,
            ),
          }, locale)
        : currentBuild.builtAt
          ? t('sw.builtAt', {
              time: formatInstantDateTime(currentBuild.builtAt, activeTimeZone, locale, prefs.timeFormat),
            }, locale)
          : null

  const assistantSettings = (
    <AssistantSettingsSection activeTimeZone={activeTimeZone} onOpenAssistant={() => onOpenAssistant?.()} />
  )

  return (
    <div className="ds-stack-3">
      {focusAssistant && assistantSettings}
      <section className="settings-group" aria-label={t('settings.groupUpdates', undefined, locale)}>
        <h3 className="settings-group-title">{t('settings.groupUpdates', undefined, locale)}</h3>
        <div className="ds-panel-inset app-update-card ds-stack-2">
          <div className="app-update-header">
            <p
              className="ds-t-body app-update-status"
              data-update-ready={showUpdateAction || undefined}
              role="status"
              aria-live="polite"
            >
              {updateStatusText}
            </p>
            <span className="ds-t-tertiary ds-num app-update-version">
              {formatBuildLabel(currentBuild)}
            </span>
          </div>
          {updateMetaText && (
            <p className="ds-t-tertiary ds-num">{updateMetaText}</p>
          )}
          {showUpdateAction ? (
            <DsButton variant="primary" disabled={busy} onClick={() => { void handleAppUpdate() }}>
              <DsIcon name="download" size={18} />
              <span>
                {pwaUpdate.updating
                  ? t('common.updating', undefined, locale)
                  : t('common.updateApp', undefined, locale)}
              </span>
            </DsButton>
          ) : (
            <DsButton
              variant="secondary"
              disabled={busy || pwaUpdate.checking}
              onClick={() => { void handleCheckForUpdates() }}
            >
              <span className={pwaUpdate.checking ? 'app-update-spin' : undefined} aria-hidden="true">
                <DsIcon name="refresh" size={18} />
              </span>
              <span>
                {pwaUpdate.checking ? updateStatusText : t('sw.checkForUpdates', undefined, locale)}
              </span>
            </DsButton>
          )}
          {pwaUpdate.errorKey && (
            <p className="ds-field-error" role="alert">{t(pwaUpdate.errorKey, undefined, locale)}</p>
          )}
        </div>
      </section>
      {/* Group 1: Вигляд / Appearance */}
      <section className="settings-group" aria-label={t('settings.groupAppearance', undefined, locale)}>
        <h3 className="settings-group-title">{t('settings.groupAppearance', undefined, locale)}</h3>
        <div className="ds-stack-2">
          <div className="ds-field">
            <span className="ds-field-label">{t('settings.languageLabel', undefined, locale)}</span>
            <DsSegmented
              ariaLabel={t('settings.languageAria', undefined, locale)}
              options={LANGUAGE_OPTIONS}
              value={locale}
              onChange={next => { void handleLanguageChange(next) }}
            />
          </div>

          <div className="ds-field">
            <span className="ds-field-label">{t('settings.themeLabel', undefined, locale)}</span>
            <DsSegmented
              ariaLabel={t('settings.themeAria', undefined, locale)}
              options={themeOptions}
              value={prefs.theme}
              onChange={next => { void handlePreferenceChange({ theme: next }) }}
            />
          </div>
        </div>
      </section>

      {/* Group 2: Дата й час / Date & time */}
      <section className="settings-group" aria-label={t('settings.groupDateTime', undefined, locale)}>
        <h3 className="settings-group-title">{t('settings.groupDateTime', undefined, locale)}</h3>
        <div className="ds-stack-2">
          <div className="ds-field">
            <span className="ds-field-label">{t('settings.weekStartLabel', undefined, locale)}</span>
            <DsSegmented
              ariaLabel={t('settings.weekStartAria', undefined, locale)}
              options={weekStartOptions}
              value={prefs.weekStart}
              onChange={next => { void handlePreferenceChange({ weekStart: next }) }}
            />
          </div>

          <div className="ds-field">
            <span className="ds-field-label">{t('settings.timeFormatLabel', undefined, locale)}</span>
            <DsSegmented
              ariaLabel={t('settings.timeFormatAria', undefined, locale)}
              options={timeFormatOptions}
              value={prefs.timeFormat}
              onChange={next => { void handlePreferenceChange({ timeFormat: next }) }}
            />
          </div>

          <div className="ds-field">
            <span className="ds-field-label">{t('settings.currencyLabel', undefined, locale)}</span>
            <div className="ds-chip-row" role="group" aria-label={t('settings.currencyAria', undefined, locale)}>
              {CURRENCY_CODES.map((code: CurrencyCode) => (
                <DsChip
                  key={code}
                  active={prefs.currency === code}
                  onClick={() => { void handlePreferenceChange({ currency: code }) }}
                >
                  {CURRENCY_META[code].label}
                </DsChip>
              ))}
            </div>
          </div>
        </div>
      </section>

      <AccountSyncSection activeTimeZone={activeTimeZone} />

      {!focusAssistant && assistantSettings}

      {/* Group 3: Дані / Data */}
      <section className="settings-group" aria-label={t('settings.groupData', undefined, locale)}>
        <h3 className="settings-group-title">{t('settings.groupData', undefined, locale)}</h3>
        <div className="ds-stack-2">
          {!staged && (
            <>
              <div className="ds-setting-toggle-row">
                <div className="ds-stack-1" style={{ flex: 1, minWidth: 0 }}>
                  <span className="ds-t-body">{t('backup.chats', undefined, locale)}</span>
                  <p className="ds-t-meta">{t('backup.chatsNote', undefined, locale)}</p>
                </div>
                <DsSwitch
                  checked={includeAssistant}
                  disabled={busy}
                  ariaLabel={t('backup.chats', undefined, locale)}
                  onChange={setIncludeAssistant}
                />
              </div>
              {hasRecovery ? (
                <DsButton variant="secondary" disabled={busy} onClick={() => { void inspectFile() }}>
                  {t('backup.recovery', undefined, locale)}
                </DsButton>
              ) : null}
              <div className="ds-data-actions-grid">
                <DsButton
                  variant="secondary"
                  disabled={!status?.ok || busy}
                  onClick={() => { void handleExport(false) }}
                >
                  <DsIcon name="download" size={20} />
                  <span>
                    {busyAction === 'export'
                      ? t('common.preparingFile', undefined, locale)
                      : t('data.export', undefined, locale)}
                  </span>
                </DsButton>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="sr-only"
                  aria-label={t('data.selectBackupAria', undefined, locale)}
                  disabled={!status?.ok || busy}
                  onChange={event => { void handleFileChange(event) }}
                />
                <DsButton
                  variant="secondary"
                  disabled={!status?.ok || busy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <DsIcon name="upload" size={20} />
                  <span>
                    {busyAction === 'inspect'
                      ? t('common.checking', undefined, locale)
                      : t('data.import', undefined, locale)}
                  </span>
                </DsButton>
              </div>

              <div className="ds-panel-inset ds-stack-1">
                <p className="ds-t-tertiary ds-num">
                  {backupStatus.daysSinceLastBackup === null
                    ? t('data.lastBackupNever', undefined, locale)
                    : t('data.lastBackupAgo', {
                        ago: formatPlural(backupStatus.daysSinceLastBackup, 'days', locale),
                      }, locale)}
                </p>
                {healthText && (
                  <>
                    <p className="ds-t-tertiary">
                      {healthText.summary}
                      {formattedBytes ? ` · ${formattedBytes}` : ''}
                    </p>
                    <p className="ds-t-tertiary">{healthText.backupNote}</p>
                  </>
                )}
              </div>

              {!confirmClearLocal ? (
                <DsButton
                  variant="danger"
                  disabled={busy}
                  onClick={() => {
                    setError(null)
                    setNotice(null)
                    setConfirmClearLocal(true)
                  }}
                >
                  <DsIcon name="trash" size={18} />
                  <span>{t('data.clearLocalDb', undefined, locale)}</span>
                </DsButton>
              ) : (
                <div
                  className="ds-panel-inset ds-stack-2"
                  role="alertdialog"
                  aria-label={t('data.clearLocalDbTitle', undefined, locale)}
                >
                  <div className="ds-stack-1">
                    <h4 className="ds-t-card">{t('data.clearLocalDbTitle', undefined, locale)}</h4>
                    <p className="ds-t-meta">{t('data.clearLocalDbBody', undefined, locale)}</p>
                  </div>
                  <div className="ds-data-actions-grid">
                    <DsButton
                      variant="secondary"
                      disabled={busy}
                      onClick={() => setConfirmClearLocal(false)}
                    >
                      <span>{t('common.cancel', undefined, locale)}</span>
                    </DsButton>
                    <DsButton
                      variant="danger"
                      disabled={busy}
                      onClick={() => { void handleConfirmClearLocal() }}
                    >
                      <span>
                        {busyAction === 'clearLocal'
                          ? t('data.clearingLocalDb', undefined, locale)
                          : t('data.clearLocalDbConfirm', undefined, locale)}
                      </span>
                    </DsButton>
                  </div>
                </div>
              )}
            </>
          )}

          {staged && (
            <div className="ds-panel-inset ds-stack-2" aria-label={t('data.restorePreviewAria', undefined, locale)}>
              <div className="ds-stack-1">
                <h3 className="ds-t-card">{staged.fileName}</h3>
                <p className="ds-t-meta ds-num">
                  {formatInstantDateTime(staged.inspection.backup.exportedAt, activeTimeZone, locale, prefs.timeFormat)}
                </p>
                {staged.inspection.sourceDatabaseVersion !== DOMAIN_DATABASE_VERSION && (
                  <p className="ds-t-meta">
                    {t('data.schemaMigration', {
                      from: staged.inspection.sourceDatabaseVersion,
                      to: DOMAIN_DATABASE_VERSION,
                    }, locale)}
                  </p>
                )}
              </div>

              <p className="ds-t-meta">
                {staged.inspection.backup.assistant ? t('backup.assistantWarning', {
                  messages: staged.inspection.backup.assistant.assistantMessages.length,
                  notes: staged.inspection.backup.assistant.assistantMemory.length,
                }, locale) : t('backup.plannerOnly', undefined, locale)}
              </p>
              <dl className="data-summary-grid">
                <div>
                  <dt>{t('data.summaryRecords', undefined, locale)}</dt>
                  <dd>{formatNumber(staged.inspection.summary.totalRecords, undefined, locale)}</dd>
                </div>
                <div>
                  <dt>{t('data.summaryTasks', undefined, locale)}</dt>
                  <dd>{formatNumber(staged.inspection.summary.tasks, undefined, locale)}</dd>
                </div>
                <div>
                  <dt>{t('data.summaryEventsShifts', undefined, locale)}</dt>
                  <dd>
                    {formatNumber(staged.inspection.summary.events, undefined, locale)} / {formatNumber(staged.inspection.summary.shifts, undefined, locale)}
                  </dd>
                </div>
                <div>
                  <dt>{t('data.summaryProjectsGoals', undefined, locale)}</dt>
                  <dd>
                    {formatNumber(staged.inspection.summary.projects, undefined, locale)} / {formatNumber(staged.inspection.summary.goals, undefined, locale)}
                  </dd>
                </div>
                <div>
                  <dt>{t('data.summaryWishesFolders', undefined, locale)}</dt>
                  <dd>
                    {formatNumber(staged.inspection.summary.wishes, undefined, locale)} / {formatNumber(staged.inspection.summary.wishFolders, undefined, locale)}
                  </dd>
                </div>
                <div>
                  <dt>{t('data.summarySpheresAssessments', undefined, locale)}</dt>
                  <dd>
                    {formatNumber(staged.inspection.summary.spheres, undefined, locale)} / {formatNumber(staged.inspection.summary.balanceEntries, undefined, locale)}
                  </dd>
                </div>
                <div>
                  <dt>{t('data.summaryLearning', undefined, locale)}</dt>
                  <dd>
                    {formatNumber(staged.inspection.summary.learningTracks, undefined, locale)} / {formatNumber(staged.inspection.summary.learningTopics, undefined, locale)}
                  </dd>
                </div>
              </dl>

              <p className="ds-t-meta">
                {t('data.replaceWarning', {
                  count: formatNumber(staged.context.currentSummary.totalRecords, undefined, locale),
                }, locale)}
              </p>

              <div className="ds-stack-1">
                <DsButton
                  variant="primary"
                  disabled={busy}
                  onClick={() => { void confirmReplace() }}
                >
                  {busyAction === 'restore'
                    ? t('common.restoring', undefined, locale)
                    : t('data.replaceData', undefined, locale)}
                </DsButton>
                <DsButton
                  variant="secondary"
                  disabled={busy}
                  onClick={() => { void handleExport(true) }}
                >
                  {busyAction === 'export'
                    ? t('common.preparing', undefined, locale)
                    : t('data.saveCurrentCopy', undefined, locale)}
                </DsButton>
                {error && (
                  <DsButton
                    variant="secondary"
                    disabled={busy}
                    onClick={() => { void refreshPreviewRevision() }}
                  >
                    {t('data.refreshCheck', undefined, locale)}
                  </DsButton>
                )}
                <DsButton
                  variant="danger"
                  disabled={busy}
                  onClick={() => { setStaged(null); setError(null) }}
                >
                  {t('common.cancel', undefined, locale)}
                </DsButton>
              </div>
            </div>
          )}
        </div>
      </section>

      {notice && <p className="ds-t-meta" role="status">{t(notice.key, notice.params, locale)}</p>}
      {message && <p className="ds-field-error" role="alert">{message}</p>}
    </div>
  )
}
