import { database } from './client'
import type { PlannerDatabase } from './database'
import {
  discardSyncConflictForDb,
  getLastPulledAtForDb,
  getOrCreateSyncDeviceIdForDb,
  getSyncMetaForDb,
  getTombstonesForDb,
  listDirtyForDb,
  listSyncConflictsForDb,
  markAllLocalRowsDirtyForDb,
  markSyncedForDb,
  purgeTombstonesForDb,
  runWithoutTracking,
  setLastPulledAtForDb,
  setSyncMetaForDb,
  SETTINGS_LOCAL_ONLY_FIELDS,
  SETTINGS_SYNC_ID,
  SETTINGS_SYNC_KEY,
  makeSyncId,
  makeSyncKey,
  stripDeviceLocalSettingsFields,
  SYNC_TABLE_NAMES,
  type SyncConflictRow,
  type SyncMetaEntry,
  type SyncMetaKey,
  type SyncRow,
  type SyncServerVersion,
  type SyncTableName,
} from './sync-tracking'

export type { SyncConflictRow, SyncMetaEntry, SyncMetaKey, SyncRow, SyncServerVersion, SyncTableName }
export {
  SYNC_TABLE_NAMES,
  SETTINGS_LOCAL_ONLY_FIELDS,
  SETTINGS_SYNC_ID,
  SETTINGS_SYNC_KEY,
  makeSyncId,
  makeSyncKey,
  runWithoutTracking,
  stripDeviceLocalSettingsFields,
}

export function listSyncConflicts(db: PlannerDatabase = database): Promise<SyncConflictRow[]> {
  return listSyncConflictsForDb(db)
}

export function discardSyncConflict(key: string, db: PlannerDatabase = database): Promise<void> {
  return discardSyncConflictForDb(db, key)
}

export function markAllLocalRowsDirty(
  nowMs?: number,
  options?: { resetBaseVersion?: boolean; clearTombstones?: boolean },
  db: PlannerDatabase = database,
): Promise<number> {
  return markAllLocalRowsDirtyForDb(db, nowMs, options)
}

export function listDirty(limit?: number, db: PlannerDatabase = database): Promise<SyncRow[]> {
  return listDirtyForDb(db, limit)
}

export async function markSynced(
  key: string,
  serverVersion: SyncServerVersion | null,
  db: PlannerDatabase = database,
): Promise<void> {
  await markSyncedForDb(db, key, serverVersion)
}

export function getTombstones(db: PlannerDatabase = database): Promise<SyncRow[]> {
  return getTombstonesForDb(db)
}

export function purgeTombstones(olderThan: number, db: PlannerDatabase = database): Promise<number> {
  return purgeTombstonesForDb(db, olderThan)
}

export function getSyncMeta(key: SyncMetaKey, db: PlannerDatabase = database): Promise<string | number | null> {
  return getSyncMetaForDb(db, key)
}

export function setSyncMeta(
  key: SyncMetaKey,
  value: string | number | null,
  db: PlannerDatabase = database,
): Promise<void> {
  return setSyncMetaForDb(db, key, value)
}

export function getOrCreateSyncDeviceId(db: PlannerDatabase = database): Promise<string> {
  return getOrCreateSyncDeviceIdForDb(db)
}

export function getLastPulledAt(table: SyncTableName, db: PlannerDatabase = database): Promise<number | null> {
  return getLastPulledAtForDb(db, table)
}

export function setLastPulledAt(
  table: SyncTableName,
  timestampMs: number | null,
  db: PlannerDatabase = database,
): Promise<void> {
  return setLastPulledAtForDb(db, table, timestampMs)
}
