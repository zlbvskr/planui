import type { PlannerDatabase } from './database'
import { clearDbAttachmentPreviews } from './assistant-media'
import { getDbClientId, recordDbRestore, syncDbSessionEpoch, withDbWriteLock } from './coordination'
import { runWithoutTracking } from './sync-tracking'
import { removeLocalItem } from './web-storage'
import { setSyncStatusPatch } from '../sync/status'

const LOCAL_RESET_STORAGE_KEYS = [
  'planui:ui.nav.v1',
  'planui:assistant.activeThreadId.v1',
  'planui:last-backup-at.v1',
  'planui:first-seen-at.v1',
] as const

export interface ClearLocalDatabaseOptions {
  stopSync?: () => Promise<void> | void
  clearLocalStorage?: boolean
}

/**
 * Deletes the local IndexedDB database and ephemeral navigation/backup metadata
 * without generating sync tombstones or deleting cloud records.
 */
export async function clearLocalDatabase(
  db: PlannerDatabase,
  options?: ClearLocalDatabaseOptions,
): Promise<void> {
  await options?.stopSync?.()

  await withDbWriteLock(db.name, async () => {
    if (db.isOpen()) {
      await runWithoutTracking(async () => {
        await db.transaction('rw', db.tables, async () => {
          for (const table of db.tables) {
            await table.clear()
          }
        })
      })
      db.close()
    }
    await db.delete()
  })

  await clearDbAttachmentPreviews(db.name)

  if (options?.clearLocalStorage !== false) {
    for (const key of LOCAL_RESET_STORAGE_KEYS) {
      removeLocalItem(key)
    }
  }

  recordDbRestore(db.name, getDbClientId(db))
  syncDbSessionEpoch(db)
  setSyncStatusPatch({
    status: 'idle',
    lastSyncedAt: null,
    pendingCount: 0,
    conflictCount: 0,
    error: null,
  })
}
