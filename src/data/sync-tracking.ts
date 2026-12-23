import type { CreatingHookContext, DeletingHookContext, Transaction, UpdatingHookContext } from 'dexie'
import type { PlannerDatabase } from './database'
import { ASSISTANT_TABLE_NAMES, type AssistantTableName } from './assistant-schema'
import { tableNames } from '../domain/schemas'
import type { TableName } from '../domain/types'

export type SyncTableName = TableName | AssistantTableName
export const SYNC_TABLE_NAMES: readonly SyncTableName[] = [...tableNames, ...ASSISTANT_TABLE_NAMES]

export type SyncServerVersion = string | number

export interface SyncRow {
  key: string
  table: SyncTableName
  id: string
  modifiedAt: number
  dirty: boolean
  deleted: boolean
  baseServerVersion: SyncServerVersion | null
}

export type SyncMetaKey = 'recoveryBeforeReplace' | 'userId' | 'onboardedUserId' | 'deviceId' | 'lastSyncedAt' | `lastPulledAt:${SyncTableName}`

export interface SyncMetaEntry {
  key: SyncMetaKey
  value: string | number | null
}

export interface SyncConflictRow {
  key: string
  table: SyncTableName
  id: string
  remoteDoc: unknown
  reason: string
  quarantinedAt: number
}

export const SETTINGS_SYNC_ID = 'singleton'
export const SETTINGS_SYNC_KEY = 'settings:singleton'
export const SETTINGS_LOCAL_ONLY_FIELDS = ['theme'] as const

const SETTINGS_IGNORED_UPDATE_KEYS = new Set<string>(['theme', 'updatedAt'])

let trackingSuppressionDepth = 0

export function isTrackingSuppressed(): boolean {
  return trackingSuppressionDepth > 0
}

export async function runWithoutTracking<T>(fn: () => Promise<T> | T): Promise<T> {
  trackingSuppressionDepth += 1
  try {
    return await fn()
  } finally {
    trackingSuppressionDepth = Math.max(0, trackingSuppressionDepth - 1)
  }
}

export function makeSyncId(table: SyncTableName, rawId: string): string {
  return table === 'settings' ? SETTINGS_SYNC_ID : rawId
}

export function makeSyncKey(table: SyncTableName, rawId: string): string {
  return `${table}:${makeSyncId(table, rawId)}`
}

export function isSettingsLocalOnlyUpdate(modifications: Record<string, unknown>): boolean {
  const keys = Object.keys(modifications)
  return keys.every(key => SETTINGS_IGNORED_UPDATE_KEYS.has(key))
}

export function stripDeviceLocalSettingsFields<T extends Record<string, unknown>>(row: T): Omit<T, 'theme'> {
  const { theme: _localTheme, ...rest } = row
  return rest
}

type HookCtx =
  | CreatingHookContext<unknown, string>
  | UpdatingHookContext<unknown, string>
  | DeletingHookContext<unknown, string>

const dirtyTxNotified = new WeakSet<Transaction>()
const dirtyListenersByDb = new Map<string, Set<() => void>>()

export function subscribeSyncDirty(dbName: string, listener: () => void): () => void {
  let set = dirtyListenersByDb.get(dbName)
  if (!set) {
    set = new Set()
    dirtyListenersByDb.set(dbName, set)
  }
  set.add(listener)
  return () => {
    set?.delete(listener)
  }
}

export function notifySyncDirty(dbName: string): void {
  const set = dirtyListenersByDb.get(dbName)
  if (!set) return
  for (const listener of [...set]) listener()
}

function scheduleSyncMark(
  table: SyncTableName,
  rawId: string | undefined,
  deleted: boolean,
  transaction: Transaction,
  ctx: HookCtx,
) {
  if (!transaction.storeNames.includes('syncRows')) {
    throw new Error(`Sync tracking requires 'syncRows' in transaction scope (${table})`)
  }

  let previous: SyncRow | undefined
  let lookupKey: string | null = null
  if (rawId !== undefined) {
    lookupKey = makeSyncKey(table, rawId)
    const getReq = transaction.idbtrans.objectStore('syncRows').get(lookupKey)
    getReq.onsuccess = () => {
      previous = getReq.result as SyncRow | undefined
    }
  }

  const prevOnSuccess = ctx.onsuccess as ((arg?: unknown) => void) | undefined
  ctx.onsuccess = (resultArg?: unknown) => {
    if (prevOnSuccess) prevOnSuccess(resultArg)
    const resolvedId = rawId ?? (typeof resultArg === 'string' ? resultArg : undefined)
    if (resolvedId === undefined) return
    const id = makeSyncId(table, resolvedId)
    const key = lookupKey ?? `${table}:${id}`
    const syncRow: SyncRow = {
      key,
      table,
      id,
      modifiedAt: Math.max(Date.now(), (previous?.modifiedAt ?? 0) + 1),
      dirty: true,
      deleted,
      baseServerVersion: previous?.baseServerVersion ?? null,
    }
    void transaction.table<SyncRow, string>('syncRows').put(syncRow)
    if (!dirtyTxNotified.has(transaction)) {
      dirtyTxNotified.add(transaction)
      transaction.on('complete', () => {
        notifySyncDirty(transaction.db.name)
      })
    }
  }
}

export function installSyncTrackingHooks(db: PlannerDatabase): void {
  for (const table of SYNC_TABLE_NAMES) {
    const tbl = db.table(table)
    tbl.hook('creating', function (primKey, obj, transaction) {
      if (isTrackingSuppressed()) return
      const rawId =
        typeof primKey === 'string'
          ? primKey
          : typeof (obj as { id?: unknown } | undefined)?.id === 'string'
            ? (obj as { id: string }).id
            : undefined
      scheduleSyncMark(table, rawId, false, transaction, this)
    })

    tbl.hook('updating', function (modifications, primKey, _obj, transaction) {
      if (isTrackingSuppressed()) return
      if (table === 'settings' && isSettingsLocalOnlyUpdate(modifications as Record<string, unknown>)) {
        return
      }
      scheduleSyncMark(table, String(primKey), false, transaction, this)
    })

    tbl.hook('deleting', function (primKey, _obj, transaction) {
      if (isTrackingSuppressed()) return
      scheduleSyncMark(table, String(primKey), true, transaction, this)
    })
  }
}

function compareSyncRows(a: SyncRow, b: SyncRow): number {
  return a.modifiedAt - b.modifiedAt || a.key.localeCompare(b.key)
}

export async function listDirtyForDb(db: PlannerDatabase, limit?: number): Promise<SyncRow[]> {
  if (limit !== undefined && limit <= 0) return []
  const rows = (await db.syncRows.toArray()).filter(row => row.dirty)
  rows.sort(compareSyncRows)
  return limit !== undefined ? rows.slice(0, limit) : rows
}

export async function markSyncedForDb(
  db: PlannerDatabase,
  key: string,
  serverVersion: SyncServerVersion | null,
  sent?: SyncRow,
): Promise<boolean> {
  return db.transaction('rw', db.syncRows, async () => {
    const existing = await db.syncRows.get(key)
    // A second tab may have edited the row during the request. Check and
    // acknowledge in the same transaction so a new edit stays queued.
    if (!existing) return false
    if (sent && (existing.modifiedAt !== sent.modifiedAt || existing.deleted !== sent.deleted)) return false
    await db.syncRows.put({
      ...existing,
      dirty: false,
      baseServerVersion: serverVersion,
    })
    return true
  })
}

export async function getTombstonesForDb(db: PlannerDatabase): Promise<SyncRow[]> {
  const rows = (await db.syncRows.toArray()).filter(row => row.deleted)
  rows.sort(compareSyncRows)
  return rows
}

export async function purgeTombstonesForDb(db: PlannerDatabase, olderThan: number): Promise<number> {
  return db.transaction('rw', db.syncRows, async () => {
    const expired = await db.syncRows
      .where('modifiedAt')
      .below(olderThan)
      .filter(row => row.deleted && !row.dirty)
      .toArray()
    if (expired.length === 0) return 0
    await db.syncRows.bulkDelete(expired.map(row => row.key))
    return expired.length
  })
}

export async function getSyncMetaForDb(
  db: PlannerDatabase,
  key: SyncMetaKey,
): Promise<string | number | null> {
  const entry = await db.syncMeta.get(key)
  return entry?.value ?? null
}

export async function setSyncMetaForDb(
  db: PlannerDatabase,
  key: SyncMetaKey,
  value: string | number | null,
): Promise<void> {
  await db.syncMeta.put({ key, value })
}

export async function getOrCreateSyncDeviceIdForDb(db: PlannerDatabase): Promise<string> {
  return db.transaction('rw', db.syncMeta, async () => {
    const existing = await db.syncMeta.get('deviceId')
    if (typeof existing?.value === 'string' && existing.value.length > 0) {
      return existing.value
    }
    const deviceId = crypto.randomUUID()
    await db.syncMeta.put({ key: 'deviceId', value: deviceId })
    return deviceId
  })
}

export async function getLastPulledAtForDb(db: PlannerDatabase, table: SyncTableName): Promise<number | null> {
  const val = await getSyncMetaForDb(db, `lastPulledAt:${table}`)
  return typeof val === 'number' ? val : null
}

export async function setLastPulledAtForDb(
  db: PlannerDatabase,
  table: SyncTableName,
  timestampMs: number | null,
): Promise<void> {
  await setSyncMetaForDb(db, `lastPulledAt:${table}`, timestampMs)
}

export async function markAllLocalRowsDirtyForDb(
  db: PlannerDatabase,
  nowMs = Date.now(),
  options?: { resetBaseVersion?: boolean; clearTombstones?: boolean },
): Promise<number> {
  const nextRows: SyncRow[] = []
  await db.transaction('rw', [db.syncRows, ...db.domainTables, ...db.assistantTables], async () => {
    const existingRows = await db.syncRows.toArray()
    const existingByKey = new Map(existingRows.map(row => [row.key, row]))
    const seenKeys = new Set<string>()

    for (const table of SYNC_TABLE_NAMES) {
      const domainRows = await db.table<{ id: string }, string>(table).toArray()
      for (const row of domainRows) {
        const key = makeSyncKey(table, row.id)
        const id = makeSyncId(table, row.id)
        seenKeys.add(key)
        const prev = existingByKey.get(key)
        nextRows.push({
          key,
          table,
          id,
          modifiedAt: nowMs,
          dirty: true,
          deleted: false,
          baseServerVersion: options?.resetBaseVersion ? null : (prev?.baseServerVersion ?? null),
        })
      }
    }

    if (options?.clearTombstones) {
      await db.syncRows.clear()
    } else {
      for (const prev of existingRows) {
        if (prev.deleted && !seenKeys.has(prev.key)) {
          nextRows.push(prev)
        }
      }
    }

    if (nextRows.length > 0) {
      await db.syncRows.bulkPut(nextRows)
    }
  })

  if (nextRows.some(row => row.dirty)) {
    notifySyncDirty(db.name)
  }
  return nextRows.length
}

export async function listSyncConflictsForDb(db: PlannerDatabase): Promise<SyncConflictRow[]> {
  if (!db.isOpen()) return []
  const rows = await db.syncConflicts.toArray()
  rows.sort((a, b) => b.quarantinedAt - a.quarantinedAt || a.key.localeCompare(b.key))
  return rows
}

export async function discardSyncConflictForDb(db: PlannerDatabase, key: string): Promise<void> {
  if (!db.isOpen()) return
  await db.syncConflicts.delete(key)
}
