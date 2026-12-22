import { useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { database } from '../data/client'
import { attempt } from '../data/errors'
import { listSyncConflicts, type SyncConflictRow } from '../data/sync'
import { DsButton, DsIcon } from '../ds/components'
import { formatInstantDateTime, formatNumber, t, useLocale } from '../i18n'
import { usePreferences } from '../settings/preferences'
import {
  getFirstSignInCoordinator,
  getSyncEngine,
  useFirstSignInState,
  useSyncStatus,
  type SyncState,
} from '../sync'
import { Temporal } from '@js-temporal/polyfill'

function statusLabelKey(status: SyncState) {
  switch (status) {
    case 'syncing':
      return 'sync.status.syncing' as const
    case 'offline':
      return 'sync.status.offline' as const
    case 'error':
      return 'sync.status.error' as const
    case 'idle':
    default:
      return 'sync.status.idle' as const
  }
}

export function formatSyncErrorForUi(raw: string | null): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: unknown; authInfo?: unknown }
      if (typeof parsed.error === 'string' && parsed.error.trim().length > 0 && 'authInfo' in parsed) {
        return parsed.error.trim()
      }
    } catch {
      // Not JSON; fall through to raw message
    }
  }
  return raw
}

export function AccountSyncSection({
  activeTimeZone,
}: {
  activeTimeZone?: string
}) {
  const locale = useLocale()
  const prefs = usePreferences()
  const { user, loading: authLoading, authError, signIn, signOut } = useAuth()
  const ready = !authLoading
  const syncStatus = useSyncStatus()
  const firstSignIn = useFirstSignInState()

  const [conflicts, setConflicts] = useState<SyncConflictRow[]>([])
  const [actionBusy, setActionBusy] = useState<'signIn' | 'syncNow' | 'signOut' | 'deleteCloud' | 'discard' | null>(null)
  const [discardingKey, setDiscardingKey] = useState<string | null>(null)
  const [deleteStep, setDeleteStep] = useState<0 | 1 | 2>(0)
  const [localError, setLocalError] = useState<string | null>(null)
  const [noticeKey, setNoticeKey] = useState<'sync.cloudDeletedNotice' | null>(null)

  useEffect(() => {
    let active = true
    void listSyncConflicts(database)
      .then(rows => {
        if (active) setConflicts(rows)
      })
      .catch(() => {
        if (active) setConflicts([])
      })
    return () => {
      active = false
    }
  }, [syncStatus.conflictCount, user?.uid])

  async function handleGoogleSignIn() {
    setActionBusy('signIn')
    setLocalError(null)
    setNoticeKey(null)
    const res = await attempt(() => signIn())
    if (!res.ok) {
      setLocalError(res.error.message)
    }
    setActionBusy(null)
  }

  async function handleSyncNow() {
    setActionBusy('syncNow')
    setLocalError(null)
    setNoticeKey(null)
    const res = await attempt(() => firstSignIn.phase === 'error' && user
      ? getFirstSignInCoordinator().onAuthUserChanged(user)
      : getSyncEngine().flushPush())
    if (!res.ok) {
      setLocalError(res.error.message)
    }
    setActionBusy(null)
  }

  async function handleSignOut() {
    setActionBusy('signOut')
    setLocalError(null)
    setNoticeKey(null)
    setDeleteStep(0)
    const res = await attempt(() => signOut())
    if (!res.ok) {
      setLocalError(res.error.message)
    }
    setActionBusy(null)
  }

  async function handleDiscardConflict(key: string) {
    setActionBusy('discard')
    setDiscardingKey(key)
    setLocalError(null)
    const res = await attempt(() => getSyncEngine().discardConflict(key))
    if (!res.ok) {
      setLocalError(res.error.message)
    } else {
      setConflicts(prev => prev.filter(item => item.key !== key))
    }
    setDiscardingKey(null)
    setActionBusy(null)
  }

  async function handleConfirmDeleteCloud() {
    if (!user?.uid) return
    setActionBusy('deleteCloud')
    setLocalError(null)
    setNoticeKey(null)
    const res = await attempt(async () => {
      await getSyncEngine().deleteCloudData(user.uid)
      await signOut()
    })
    if (!res.ok) {
      setLocalError(res.error.message)
    } else {
      setDeleteStep(0)
      setNoticeKey('sync.cloudDeletedNotice')
    }
    setActionBusy(null)
  }

  const busy = actionBusy !== null || firstSignIn.phase === 'checking' || firstSignIn.phase === 'applying'
  const lastSyncedFormatted =
    syncStatus.lastSyncedAt !== null
      ? formatInstantDateTime(
          Temporal.Instant.fromEpochMilliseconds(syncStatus.lastSyncedAt).toString(),
          activeTimeZone,
          locale,
          prefs.timeFormat,
        )
      : t('sync.lastSyncedNever', undefined, locale)

  const displayedError = formatSyncErrorForUi(
    localError ?? authError ?? firstSignIn.error ?? syncStatus.error,
  )
  const initials = (user?.displayName || user?.email || 'P').trim().charAt(0).toUpperCase()

  return (
    <section className="settings-group" aria-label={t('settings.groupAccountSync', undefined, locale)}>
      <h3 className="settings-group-title">{t('settings.groupAccountSync', undefined, locale)}</h3>

      {!user ? (
        <div className="ds-stack-2">
          <p className="ds-t-meta">{t('sync.signedOutHint', undefined, locale)}</p>
          <DsButton
            variant="primary"
            disabled={!ready || busy}
            onClick={() => { void handleGoogleSignIn() }}
          >
            <DsIcon name="cloud" size={18} />
            <span>
              {actionBusy === 'signIn'
                ? t('common.loading', undefined, locale)
                : t('sync.signInGoogle', undefined, locale)}
            </span>
          </DsButton>
        </div>
      ) : (
        <div className="ds-stack-2">
          {firstSignIn.phase === 'checking' && (
            <p className="ds-t-meta" role="status">{t('sync.checkingAccount', undefined, locale)}</p>
          )}

          <div className="ds-panel-inset ds-stack-2 sync-status-card">
            <div className="sync-account-header">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || user.email || ''}
                  className="sync-account-avatar"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="sync-account-avatar sync-account-avatar-fallback" aria-hidden="true">
                  {initials}
                </div>
              )}
              <div className="sync-account-identity">
                {user.displayName && <span className="ds-t-body sync-account-name">{user.displayName}</span>}
                <span className="ds-t-meta sync-account-value">{user.email || user.uid}</span>
              </div>
            </div>
            <dl className="sync-status-list">
              <div className="sync-status-row">
                <dt className="ds-t-meta">{t('sync.statusLabel', undefined, locale)}</dt>
                <dd className="ds-t-body" data-sync-state={syncStatus.status}>
                  {t(statusLabelKey(syncStatus.status), undefined, locale)}
                </dd>
              </div>
              <div className="sync-status-row">
                <dt className="ds-t-meta">{t('sync.lastSyncedLabel', undefined, locale)}</dt>
                <dd className="ds-t-meta ds-num">{lastSyncedFormatted}</dd>
              </div>
              <div className="sync-status-row">
                <dt className="ds-t-meta">{t('sync.pendingLabel', undefined, locale)}</dt>
                <dd className="ds-t-body ds-num">{formatNumber(syncStatus.pendingCount, undefined, locale)}</dd>
              </div>
              <div className="sync-status-row">
                <dt className="ds-t-meta">{t('sync.conflictsLabel', undefined, locale)}</dt>
                <dd className="ds-t-body ds-num">{formatNumber(syncStatus.conflictCount, undefined, locale)}</dd>
              </div>
            </dl>
          </div>

          {conflicts.length > 0 && (
            <div className="ds-panel-inset ds-stack-2" aria-label={t('sync.conflictsListAria', undefined, locale)}>
              <p className="ds-t-meta">{t('sync.conflictsLabel', undefined, locale)}</p>
              <ul className="sync-conflicts-list">
                {conflicts.slice(0, 5).map(item => (
                  <li key={item.key} className="sync-conflict-item">
                    <div className="sync-conflict-copy">
                      <span className="ds-t-body sync-conflict-key">{item.table}:{item.id}</span>
                      <span className="ds-t-tertiary sync-conflict-reason">{item.reason}</span>
                    </div>
                    <DsButton
                      variant="secondary"
                      className="sync-conflict-discard-btn"
                      disabled={busy || discardingKey === item.key}
                      onClick={() => { void handleDiscardConflict(item.key) }}
                    >
                      {t('sync.discardConflict', undefined, locale)}
                    </DsButton>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="ds-data-actions-grid">
            <DsButton
              variant="secondary"
              disabled={busy || syncStatus.status === 'offline' || syncStatus.status === 'syncing'}
              onClick={() => { void handleSyncNow() }}
            >
              <span>
                {actionBusy === 'syncNow' || syncStatus.status === 'syncing'
                  ? t('sync.status.syncing', undefined, locale)
                  : t('sync.syncNow', undefined, locale)}
              </span>
            </DsButton>
            <DsButton
              variant="secondary"
              disabled={busy}
              onClick={() => { void handleSignOut() }}
            >
              <span>{t('sync.signOut', undefined, locale)}</span>
            </DsButton>
          </div>

          {deleteStep === 0 && (
            <DsButton
              variant="danger"
              disabled={busy}
              onClick={() => {
                setLocalError(null)
                setNoticeKey(null)
                setDeleteStep(1)
              }}
            >
              {t('sync.deleteCloudData', undefined, locale)}
            </DsButton>
          )}

          {deleteStep === 1 && (
            <div className="ds-panel-inset ds-stack-2" role="alertdialog" aria-label={t('sync.deleteCloudStep1Title', undefined, locale)}>
              <div className="ds-stack-1">
                <h4 className="ds-t-card">{t('sync.deleteCloudStep1Title', undefined, locale)}</h4>
                <p className="ds-t-meta">{t('sync.deleteCloudStep1Body', undefined, locale)}</p>
              </div>
              <div className="ds-data-actions-grid">
                <DsButton variant="secondary" disabled={busy} onClick={() => setDeleteStep(0)}>
                  {t('common.cancel', undefined, locale)}
                </DsButton>
                <DsButton variant="danger" disabled={busy} onClick={() => setDeleteStep(2)}>
                  {t('sync.deleteCloudStep1Confirm', undefined, locale)}
                </DsButton>
              </div>
            </div>
          )}

          {deleteStep === 2 && (
            <div className="ds-panel-inset ds-stack-2" role="alertdialog" aria-label={t('sync.deleteCloudStep2Title', undefined, locale)}>
              <div className="ds-stack-1">
                <h4 className="ds-t-card">{t('sync.deleteCloudStep2Title', undefined, locale)}</h4>
                <p className="ds-t-meta">{t('sync.deleteCloudStep2Body', undefined, locale)}</p>
              </div>
              <div className="ds-data-actions-grid">
                <DsButton variant="secondary" disabled={busy} onClick={() => setDeleteStep(0)}>
                  {t('common.cancel', undefined, locale)}
                </DsButton>
                <DsButton
                  variant="danger"
                  disabled={busy}
                  onClick={() => { void handleConfirmDeleteCloud() }}
                >
                  {actionBusy === 'deleteCloud'
                    ? t('common.deleting', undefined, locale)
                    : t('sync.deleteCloudStep2Confirm', undefined, locale)}
                </DsButton>
              </div>
            </div>
          )}
        </div>
      )}

      {noticeKey && <p className="ds-t-meta" role="status">{t(noticeKey, undefined, locale)}</p>}
      {displayedError && <p className="ds-field-error" role="alert">{displayedError}</p>}
    </section>
  )
}
