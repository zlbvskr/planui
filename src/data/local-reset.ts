import type { PlannerDatabase } from './database'
import { setLastActiveThreadId } from '../assistant/settings'
import { clearBackupReminder } from '../backup/backup-reminder'
import { clearDbAttachmentPreviews } from './assistant-media'
import { getDbClientId, recordDbRestore, syncDbSessionEpoch, withDbWriteLock } from './coordination'
import { runWithoutTracking } from './sync-tracking'
import { removeLocalItem } from './web-storage'
import { setSyncStatusPatch } from '../sync/status'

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
    setLastActiveThreadId(null)
    clearBackupReminder()
    removeLocalItem('planui:ui.nav.v1')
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
