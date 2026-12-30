import { formatByteSize, t, type Locale } from '../i18n'

export type StoragePersistenceState = 'confirmed' | 'unconfirmed' | 'unavailable'

export type StorageHealthStatus = {
  persistence: StoragePersistenceState
  usageBytes: number | null
  quotaBytes: number | null
  summary: string
  backupNote: string
}

export type StorageManagerLike = {
  persisted?: () => Promise<boolean>
  persist?: () => Promise<boolean>
  estimate?: () => Promise<{ usage?: number; quota?: number }>
}

function resolveStorageManager(custom?: StorageManagerLike | null): StorageManagerLike | null {
  if (custom !== undefined) return custom
  if (typeof navigator === 'undefined' || !('storage' in navigator)) return null
  return navigator.storage ?? null
}

export function formatStorageBytes(bytes: number | null, locale?: Locale): string | null {
  return formatByteSize(bytes, locale)
}

export function formatStorageHealthText(persistence: StoragePersistenceState, locale?: Locale): {
  summary: string
  backupNote: string
} {
  const summary =
    persistence === 'confirmed'
      ? t('storage.confirmed', undefined, locale)
      : persistence === 'unconfirmed'
        ? t('storage.unconfirmed', undefined, locale)
        : t('storage.unavailable', undefined, locale)

  const backupNote =
    persistence === 'confirmed'
      ? t('storage.noteConfirmed', undefined, locale)
      : t('storage.noteUnconfirmed', undefined, locale)

  return { summary, backupNote }
}

export async function readStorageHealth(options?: {
  requestPersist?: boolean
  storage?: StorageManagerLike | null
}): Promise<StorageHealthStatus> {
  const manager = resolveStorageManager(options?.storage)
  let persistence: StoragePersistenceState = 'unavailable'

  if (manager && typeof manager.persisted === 'function') {
    try {
      let persisted = await manager.persisted()
      if (!persisted && options?.requestPersist && typeof manager.persist === 'function') {
        try {
          persisted = await manager.persist()
        } catch {
          persisted = false
        }
      }
      persistence = persisted ? 'confirmed' : 'unconfirmed'
    } catch {
      persistence = 'unavailable'
    }
  } else if (manager && options?.requestPersist && typeof manager.persist === 'function') {
    try {
      persistence = (await manager.persist()) ? 'confirmed' : 'unconfirmed'
    } catch {
      persistence = 'unavailable'
    }
  }

  let usageBytes: number | null = null
  let quotaBytes: number | null = null
  if (manager && typeof manager.estimate === 'function') {
    try {
      const estimate = await manager.estimate()
      if (typeof estimate?.usage === 'number' && Number.isFinite(estimate.usage) && estimate.usage >= 0) {
        usageBytes = estimate.usage
      }
      if (typeof estimate?.quota === 'number' && Number.isFinite(estimate.quota) && estimate.quota >= 0) {
        quotaBytes = estimate.quota
      }
    } catch {
      usageBytes = null
      quotaBytes = null
    }
  }

  const { summary, backupNote } = formatStorageHealthText(persistence)

  return {
    persistence,
    usageBytes,
    quotaBytes,
    summary,
    backupNote,
  }
}

let bootPersistAttempted = false

export async function ensurePersistentStorageOnce(storage?: StorageManagerLike | null): Promise<StorageHealthStatus> {
  const shouldRequest = !bootPersistAttempted
  bootPersistAttempted = true
  return readStorageHealth({ requestPersist: shouldRequest, storage })
}
