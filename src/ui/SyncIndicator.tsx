import { DsIcon } from '../ds/components'
import { t, useLocale } from '../i18n'
import { useAuth } from '../auth/AuthProvider'
import { useFirstSignInState, useSyncStatus } from '../sync'

export function SyncIndicator({
  onOpenSettings,
  compact = false,
}: {
  onOpenSettings: () => void
  compact?: boolean
}) {
  const locale = useLocale()
  const syncStatus = useSyncStatus()
  const firstSignIn = useFirstSignInState()
  const { user } = useAuth()

  const isError =
    syncStatus.status === 'error' ||
    syncStatus.conflictCount > 0 ||
    firstSignIn.phase === 'error'
  const isOffline = syncStatus.status === 'offline'
  const isSyncing =
    Boolean(user) &&
    (syncStatus.status === 'syncing' ||
      firstSignIn.phase === 'checking' ||
      firstSignIn.phase === 'applying')
  const isSignedInIdle = Boolean(user) && !isError && !isOffline && !isSyncing

  if (!isError && !isOffline && !isSyncing && !isSignedInIdle) {
    return null
  }

  const iconName = isError ? 'alertCircle' : isOffline ? 'cloudOff' : 'cloud'
  const ariaLabel = isError
    ? t('sync.indicatorErrorAria', undefined, locale)
    : isOffline
      ? t('sync.indicatorOfflineAria', undefined, locale)
      : isSyncing
        ? t('sync.indicatorSyncingAria', undefined, locale)
        : t('sync.indicatorIdleAria', undefined, locale)

  const stateAttr = isError ? 'error' : isOffline ? 'offline' : isSyncing ? 'syncing' : 'idle'

  return (
    <button
      type="button"
      className="sync-indicator-pill"
      data-sync-state={stateAttr}
      data-compact={compact ? 'true' : undefined}
      aria-label={ariaLabel}
      title={ariaLabel}
      onClick={onOpenSettings}
    >
      <span className="sync-indicator-dot" aria-hidden="true" />
      <DsIcon name={iconName} size={15} />
    </button>
  )
}
