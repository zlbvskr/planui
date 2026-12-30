import { onAuthStateChanged, type Auth } from 'firebase/auth'
import { database } from '../data/client'
import { withDbWriteLock } from '../data/coordination'
import type { PlannerDatabase } from '../data/database'
import { assistantSchemas, isAssistantTableName } from '../data/assistant-schema'
import {
  discardSyncConflictForDb,
  getLastPulledAtForDb,
  getOrCreateSyncDeviceIdForDb,
  getSyncMetaForDb,
  listDirtyForDb,
  makeSyncId,
  makeSyncKey,
  markSyncedForDb,
  purgeTombstonesForDb,
  setSyncMetaForDb,
  SETTINGS_SYNC_ID,
  subscribeSyncDirty,
  SYNC_TABLE_NAMES,
  type SyncRow,
  type SyncTableName,
} from '../data/sync-tracking'
import { schemas } from '../domain/schemas'
import type { TableName, Task } from '../domain/types'
import { t } from '../i18n'
import { applyRemoteChanges } from './apply-remote'
import { firebaseAuth } from './firebase'
import { createFirestoreSyncAdapter } from './firestore-adapter'
import { refreshSyncCounts, setSyncStatusPatch } from './status'
import { openSyncChannel } from './tab-channel'
import {
  areCloudRecordsEquivalent,
  clampClientModifiedAt,
  compareSyncRecency,
  deepEqualSyncValue,
  mergeCompletionHistory,
  prepareOutgoingRecord,
  SYNC_BACKOFF_BASE_MS,
  SYNC_BACKOFF_MAX_MS,
  SYNC_LEADER_LOCK_NAME,
  SYNC_PUSH_BATCH_LIMIT,
  SYNC_PUSH_DEBOUNCE_MS,
  SYNC_TOMBSTONE_RETENTION_MS,
  type CompletionHistoryEntry,
  type FirestoreSyncAdapter,
  type PullDocEvent,
} from './types'

export type LeaderLockAcquirer = (
  lockName: string,
  signal: AbortSignal,
  callback: () => Promise<void>,
) => Promise<void>

export interface SyncEngineOptions {
  db?: PlannerDatabase
  adapter?: FirestoreSyncAdapter
  pushDebounceMs?: number
  pushBatchLimit?: number
  backoffBaseMs?: number
  backoffMaxMs?: number
  tombstoneRetentionMs?: number
  nowMs?: () => number
  isOnline?: () => boolean
  acquireLeaderLock?: LeaderLockAcquirer
}

function defaultLeaderLockAcquirer(canRelay: boolean): LeaderLockAcquirer {
  return async (lockName, signal, callback) => {
    if (canRelay && typeof navigator !== 'undefined' && typeof navigator.locks?.request === 'function') {
      try {
        await navigator.locks.request(
          lockName,
          { mode: 'exclusive', signal },
          async () => {
            if (signal.aborted) return
            await callback()
          },
        )
      } catch (error) {
        if (
          signal.aborted ||
          (error instanceof DOMException && error.name === 'AbortError') ||
          (error instanceof Error && error.name === 'AbortError')
        ) {
          return
        }
        throw error
      }
      return
    }
    await callback()
  }
}

function isOfflineError(error: unknown, isOnlineFn: () => boolean): boolean {
  if (!isOnlineFn()) return true
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase()
  return (
    msg.includes('client is offline') ||
    msg.includes('network') ||
    msg.includes('offline') ||
    msg.includes('failed to get document because the client is offline')
  )
}

export class SyncEngine {
  private readonly db: PlannerDatabase
  private readonly adapter: FirestoreSyncAdapter
  private readonly pushDebounceMs: number
  private readonly pushBatchLimit: number
  private readonly backoffBaseMs: number
  private readonly backoffMaxMs: number
  private readonly tombstoneRetentionMs: number
  private readonly nowMs: () => number
  private readonly isOnlineFn: () => boolean
  private readonly acquireLeaderLock?: LeaderLockAcquirer

  private activeUid: string | null = null
  private activeSession = false
  private channel: ReturnType<typeof openSyncChannel> = null
  private runToken = 0
  private leaderAbortController: AbortController | null = null
  private leaderHoldResolve: (() => void) | null = null

  private unsubscribes: Array<() => void> = []
  private pushDebounceTimer: ReturnType<typeof setTimeout> | null = null
  private backoffTimer: ReturnType<typeof setTimeout> | null = null
  private backoffAttempt = 0

  private pushInFlight: Promise<void> | null = null
  private pushRequestedDuringFlight = false
  private applyQueue: Promise<void> = Promise.resolve()

  constructor(options: SyncEngineOptions = {}) {
    this.db = options.db ?? database
    this.adapter = options.adapter ?? createFirestoreSyncAdapter()
    this.pushDebounceMs = options.pushDebounceMs ?? SYNC_PUSH_DEBOUNCE_MS
    this.pushBatchLimit = options.pushBatchLimit ?? SYNC_PUSH_BATCH_LIMIT
    this.backoffBaseMs = options.backoffBaseMs ?? SYNC_BACKOFF_BASE_MS
    this.backoffMaxMs = options.backoffMaxMs ?? SYNC_BACKOFF_MAX_MS
    this.tombstoneRetentionMs = options.tombstoneRetentionMs ?? SYNC_TOMBSTONE_RETENTION_MS
    this.nowMs = options.nowMs ?? (() => Date.now())
    this.isOnlineFn =
      options.isOnline ??
      (() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false))
    this.acquireLeaderLock = options.acquireLeaderLock
  }

  get isRunning(): boolean {
    return this.activeUid !== null
  }

  get currentUid(): string | null {
    return this.activeUid
  }

  getDatabase(): PlannerDatabase {
    return this.db
  }

  getAdapter(): FirestoreSyncAdapter {
    return this.adapter
  }

  start(uid: string): void {
    if (!uid) return
    if (this.activeUid === uid) return
    if (this.activeUid !== null) {
      this.stop()
    }

    this.activeUid = uid
    const token = ++this.runToken
    this.backoffAttempt = 0
    const abortController = new AbortController()
    this.leaderAbortController = abortController

    const onDirty = () => {
      if (this.runToken !== token) return
      if (this.isOnlineFn()) setSyncStatusPatch({ status: 'syncing' })
      void refreshSyncCounts(this.db)
      this.schedulePush()
    }
    this.channel = openSyncChannel(this.db.name, uid, onDirty, () => {
      if (this.isOnlineFn()) setSyncStatusPatch({ status: 'syncing' })
      void this.flushPush().catch(error => {
        if (this.runToken === token) setSyncStatusPatch({ status: 'error', error: String(error) })
      })
    })
    this.unsubscribes.push(subscribeSyncDirty(this.db.name, () => {
      if (this.activeSession) onDirty()
      else this.channel?.notifyDirty()
    }))

    const acquire = this.acquireLeaderLock ?? defaultLeaderLockAcquirer(Boolean(this.channel))
    void acquire(
      `${SYNC_LEADER_LOCK_NAME}:${this.db.name}`,
      abortController.signal,
      async () => {
        if (this.runToken !== token || this.activeUid !== uid) return
        await this.beginLeaderSession(uid, token)
        if (this.runToken !== token || this.activeUid !== uid) return
        await new Promise<void>(resolve => {
          this.leaderHoldResolve = resolve
        })
      },
    ).catch(error => {
      if (this.runToken !== token) return
      setSyncStatusPatch({
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }

  stop(): void {
    this.runToken += 1
    this.activeUid = null
    this.activeSession = false
    this.backoffAttempt = 0
    this.channel?.close()
    this.channel = null

    if (this.pushDebounceTimer !== null) {
      clearTimeout(this.pushDebounceTimer)
      this.pushDebounceTimer = null
    }
    if (this.backoffTimer !== null) {
      clearTimeout(this.backoffTimer)
      this.backoffTimer = null
    }

    for (const unsub of this.unsubscribes) {
      try {
        unsub()
      } catch {
        // ignore unsubscribe cleanup failures
      }
    }
    this.unsubscribes = []

    if (this.leaderAbortController) {
      this.leaderAbortController.abort()
      this.leaderAbortController = null
    }
    if (this.leaderHoldResolve) {
      this.leaderHoldResolve()
      this.leaderHoldResolve = null
    }

    void refreshSyncCounts(this.db)
      .then(counts => {
        if (this.activeUid !== null) return
        setSyncStatusPatch({
          status: counts.conflictCount > 0 ? 'error' : this.isOnlineFn() ? 'idle' : 'offline',
        })
      })
      .catch(() => undefined)
  }

  async flushPush(): Promise<void> {
    if (this.pushDebounceTimer !== null) {
      clearTimeout(this.pushDebounceTimer)
      this.pushDebounceTimer = null
    }
    if (this.backoffTimer !== null) {
      clearTimeout(this.backoffTimer)
      this.backoffTimer = null
    }
    if (!this.activeUid) return
    if (!this.activeSession) return this.channel?.requestFlush()
    if (this.pushInFlight) {
      this.pushRequestedDuringFlight = true
      await this.pushInFlight
      if (this.pushRequestedDuringFlight && this.activeSession) {
        this.pushRequestedDuringFlight = false
        await this.flushPush()
      }
      return
    }
    const uid = this.activeUid
    const token = this.runToken
    this.pushInFlight = this.runPushCycle(uid, token).finally(() => {
      this.pushInFlight = null
    })
    await this.pushInFlight
    if (this.pushRequestedDuringFlight && this.activeSession && this.runToken === token) {
      this.pushRequestedDuringFlight = false
      await this.flushPush()
    }
  }

  async waitForIdle(): Promise<void> {
    if (this.pushInFlight) {
      await this.pushInFlight.catch(() => undefined)
    }
    await this.applyQueue.catch(() => undefined)
  }

  async discardConflict(key: string): Promise<void> {
    await discardSyncConflictForDb(this.db, key)
    const counts = await refreshSyncCounts(this.db)
    if (counts.conflictCount === 0) {
      setSyncStatusPatch({
        status: this.isOnlineFn() ? 'idle' : 'offline',
        error: null,
      })
    }
  }

  async deleteAssistantCloudData(uid: string): Promise<number> {
    return this.adapter.deleteAssistantCloudData(uid)
  }

  async deleteCloudData(uid: string): Promise<number> {
    this.stop()
    await this.waitForIdle()
    const deletedCount = await this.adapter.deleteAllUserCloudData(uid)
    await withDbWriteLock(this.db.name, async () => {
      if (!this.db.isOpen()) return
      const now = this.nowMs()
      await this.db.transaction(
        'rw',
        [this.db.syncMeta, this.db.syncRows, this.db.syncConflicts, ...this.db.domainTables, ...this.db.assistantTables],
        async () => {
          // The retained local records still belong to the signed-out account.
          await this.db.syncMeta.put({ key: 'userId', value: uid })
          await this.db.syncMeta.put({ key: 'onboardedUserId', value: null })
          await this.db.syncMeta.put({ key: 'lastSyncedAt', value: null })
          for (const table of SYNC_TABLE_NAMES) {
            await this.db.syncMeta.put({ key: `lastPulledAt:${table}`, value: null })
          }
          await this.db.syncConflicts.clear()
          await this.db.syncRows.clear()

          const nextRows: SyncRow[] = []
          for (const table of SYNC_TABLE_NAMES) {
            const domainRows = await this.db.table<{ id: string }, string>(table).toArray()
            for (const row of domainRows) {
              nextRows.push({
                key: makeSyncKey(table, row.id),
                table,
                id: makeSyncId(table, row.id),
                modifiedAt: now,
                dirty: true,
                deleted: false,
                baseServerVersion: null,
              })
            }
          }
          if (nextRows.length > 0) {
            await this.db.syncRows.bulkPut(nextRows)
          }
        },
      )
    })

    const counts = await refreshSyncCounts(this.db)
    setSyncStatusPatch({
      status: this.isOnlineFn() ? 'idle' : 'offline',
      lastSyncedAt: null,
      pendingCount: counts.pendingCount,
      conflictCount: counts.conflictCount,
      error: null,
    })
    return deletedCount
  }

  notifyOnlineChange(): void {
    if (!this.activeSession) return
    if (this.isOnlineFn()) {
      this.backoffAttempt = 0
      if (this.backoffTimer !== null) {
        clearTimeout(this.backoffTimer)
        this.backoffTimer = null
      }
      setSyncStatusPatch({ status: 'idle', error: null })
      this.schedulePush(0)
    } else {
      if (this.pushDebounceTimer !== null) {
        clearTimeout(this.pushDebounceTimer)
        this.pushDebounceTimer = null
      }
      if (this.backoffTimer !== null) {
        clearTimeout(this.backoffTimer)
        this.backoffTimer = null
      }
      setSyncStatusPatch({ status: 'offline' })
    }
  }

  schedulePush(delayMs = this.pushDebounceMs): void {
    if (!this.activeSession || !this.activeUid) return
    if (!this.isOnlineFn()) {
      setSyncStatusPatch({ status: 'offline' })
      return
    }
    if (this.pushInFlight) {
      this.pushRequestedDuringFlight = true
      return
    }
    if (this.backoffTimer !== null) {
      // Exponential backoff retry is already scheduled
      return
    }
    if (this.pushDebounceTimer !== null) {
      clearTimeout(this.pushDebounceTimer)
    }
    this.pushDebounceTimer = setTimeout(() => {
      this.pushDebounceTimer = null
      void this.flushPush()
    }, delayMs)
  }

  private scheduleBackoffRetry(token: number): void {
    if (!this.activeSession || this.runToken !== token) return
    if (!this.isOnlineFn()) {
      setSyncStatusPatch({ status: 'offline' })
      return
    }
    this.backoffAttempt += 1
    const delayMs = Math.min(
      this.backoffMaxMs,
      this.backoffBaseMs * 2 ** (this.backoffAttempt - 1),
    )
    if (this.backoffTimer !== null) {
      clearTimeout(this.backoffTimer)
    }
    this.backoffTimer = setTimeout(() => {
      this.backoffTimer = null
      if (!this.activeSession || this.runToken !== token) return
      void this.flushPush()
    }, delayMs)
  }

  private async beginLeaderSession(uid: string, token: number): Promise<void> {
    await this.db.transaction('rw', this.db.syncMeta, async () => {
      const previousUserId = await getSyncMetaForDb(this.db, 'userId')
      if (previousUserId && previousUserId !== uid) throw new Error(t('error.conflict'))
      if (this.runToken === token) await setSyncMetaForDb(this.db, 'userId', uid)
    })
    const deviceId = await getOrCreateSyncDeviceIdForDb(this.db)
    if (this.runToken !== token) return

    // Purge acknowledged tombstones older than retention window
    await purgeTombstonesForDb(this.db, this.nowMs() - this.tombstoneRetentionMs)
    const counts = await refreshSyncCounts(this.db)
    if (this.runToken !== token) return

    this.activeSession = true

    if (!this.isOnlineFn()) {
      setSyncStatusPatch({
        status: 'offline',
        pendingCount: counts.pendingCount,
        conflictCount: counts.conflictCount,
      })
    } else if (counts.conflictCount > 0) {
      setSyncStatusPatch({ status: 'error' })
    } else {
      setSyncStatusPatch({ status: counts.pendingCount > 0 ? 'syncing' : 'idle', error: null })
    }

    this.channel?.becomeLeader()

    // Listen for browser online/offline transitions
    if (typeof window !== 'undefined') {
      const handleOnline = () => this.notifyOnlineChange()
      const handleOffline = () => this.notifyOnlineChange()
      window.addEventListener('online', handleOnline)
      window.addEventListener('offline', handleOffline)
      this.unsubscribes.push(() => {
        window.removeEventListener('online', handleOnline)
        window.removeEventListener('offline', handleOffline)
      })
    }

    // A cache hit or a single table's initial snapshot cannot confirm a full sync.
    const confirmedTables = new Set<SyncTableName>()
    for (const table of SYNC_TABLE_NAMES) {
      const lastPulled = await getLastPulledAtForDb(this.db, table)
      if (this.runToken !== token) return
      const sinceMs = lastPulled ?? 0
      const unsubTable = this.adapter.subscribeTableSince(
        uid,
        table,
        sinceMs,
        (events, _maxServerMs, serverConfirmed) => {
          if (serverConfirmed) confirmedTables.add(table)
          else confirmedTables.delete(table)
          const caughtUp = serverConfirmed && confirmedTables.size === SYNC_TABLE_NAMES.length
          this.enqueueRemoteBatch(token, deviceId, events, caughtUp)
        },
        error => {
          if (this.runToken !== token) return
          confirmedTables.delete(table)
          if (isOfflineError(error, this.isOnlineFn)) {
            setSyncStatusPatch({ status: 'offline' })
          } else {
            setSyncStatusPatch({
              status: 'error',
              error: error instanceof Error ? error.message : String(error),
            })
          }
        },
      )
      this.unsubscribes.push(unsubTable)
    }

    // Flush any pending local changes immediately on sign-in
    if (this.isOnlineFn() && counts.pendingCount > 0) {
      this.schedulePush(0)
    }
  }

  private enqueueRemoteBatch(token: number, deviceId: string, events: PullDocEvent[], caughtUp: boolean): void {
    if (this.runToken !== token || (events.length === 0 && !caughtUp)) return
    this.applyQueue = this.applyQueue
      .catch(() => undefined)
      .then(async () => {
        if (this.runToken !== token || !this.db.isOpen()) return
        if (events.length > 0) {
          const result = await applyRemoteChanges(this.db, events, {
            localDeviceId: deviceId,
            nowMs: this.nowMs(),
          })
          if (this.runToken !== token || !this.db.isOpen()) return
          if (result.rolledBack || result.quarantinedCount > 0) {
            setSyncStatusPatch({
              status: 'error',
              error: result.error ?? 'Remote sync validation failed',
            })
            return
          }
        }
        const counts = await refreshSyncCounts(this.db)
        if (this.runToken !== token || counts.conflictCount > 0 || this.pushInFlight || !this.isOnlineFn()) return
        if (caughtUp && counts.pendingCount === 0) {
          const lastSyncedAt = this.nowMs()
          await setSyncMetaForDb(this.db, 'lastSyncedAt', lastSyncedAt)
          if (this.runToken !== token) return
          setSyncStatusPatch({ status: 'idle', error: null, lastSyncedAt })
        } else if (events.length > 0) {
          setSyncStatusPatch({ status: 'idle', error: null })
        }
      })
      .catch(() => undefined)
  }

  private async runPushCycle(uid: string, token: number): Promise<void> {
    if (!this.activeSession || this.runToken !== token) return
    if (!this.isOnlineFn()) {
      setSyncStatusPatch({ status: 'offline' })
      return
    }

    const deviceId = await getOrCreateSyncDeviceIdForDb(this.db)
    const dirtyRows = await listDirtyForDb(this.db, this.pushBatchLimit)
    if (this.runToken !== token || !this.activeSession) return

    if (dirtyRows.length === 0) {
      await purgeTombstonesForDb(this.db, this.nowMs() - this.tombstoneRetentionMs)
      const counts = await refreshSyncCounts(this.db)
      if (counts.conflictCount === 0) {
        setSyncStatusPatch({
          status: this.isOnlineFn() ? 'idle' : 'offline',
          error: null,
        })
      }
      return
    }

    setSyncStatusPatch({ status: 'syncing', pendingCount: dirtyRows.length })

    const cloudWinners: PullDocEvent[] = []

    try {
      for (const row of dirtyRows) {
        if (this.runToken !== token || !this.activeSession) return
        if (!this.isOnlineFn()) {
          setSyncStatusPatch({ status: 'offline' })
          return
        }

        const now = this.nowMs()
        const clientModifiedAt = clampClientModifiedAt(row.modifiedAt, now)

        let isDeleted = row.deleted
        let localRecord: Record<string, unknown> | null = null
        let outgoingData: Record<string, unknown> | null = null

        if (!isDeleted) {
          const found =
            row.table === 'settings'
              ? await this.db.entity('settings').where('singleton').equals('app').first()
              : await this.db.syncTable(row.table).get(row.id)
          if (!found) {
            isDeleted = true
          } else {
            const parsed = isAssistantTableName(row.table)
              ? assistantSchemas[row.table].safeParse(found)
              : schemas[row.table as TableName].safeParse(found)
            if (!parsed.success) {
              // Skip invalid local row rather than writing corrupt payload to cloud
              continue
            }
            localRecord = parsed.data as Record<string, unknown>
            outgoingData = prepareOutgoingRecord(row.table, localRecord)
          }
        }

        const recordId = row.table === 'settings' ? SETTINGS_SYNC_ID : row.id
        let localMergeUpdateFromCloud: CompletionHistoryEntry[] | null = null

        const txResult = await this.adapter.runDocTransaction(
          uid,
          row.table,
          recordId,
          cloudDoc => {
            if (!cloudDoc) {
              if (isDeleted) {
                return { action: 'skip', serverVersion: null }
              }
              return {
                action: 'write',
                payload: {
                  data: outgoingData,
                  deleted: false,
                  clientModifiedAt,
                  deviceId,
                },
              }
            }

            const cloudVersion = cloudDoc.serverUpdatedAt
            const cloudChanged =
              cloudVersion !== null && cloudVersion !== row.baseServerVersion

            if (cloudChanged && cloudVersion !== null) {
              const cloudClientTs = clampClientModifiedAt(cloudDoc.clientModifiedAt, now)
              const cmp = compareSyncRecency(
                clientModifiedAt,
                deviceId,
                cloudClientTs,
                cloudDoc.deviceId,
              )

              if (cmp < 0) {
                // Cloud is newer (or won deviceId tie-breaker)
                if (
                  row.table === 'tasks' &&
                  !isDeleted &&
                  !cloudDoc.deleted &&
                  cloudDoc.data &&
                  localRecord
                ) {
                  const localHistory = (localRecord as unknown as Task).completionHistory
                  const rawCloudHistory = Array.isArray(cloudDoc.data.completionHistory)
                    ? (cloudDoc.data.completionHistory as CompletionHistoryEntry[])
                    : []
                  const mergedHistory = mergeCompletionHistory(localHistory, rawCloudHistory)
                  if (!deepEqualSyncValue(mergedHistory, rawCloudHistory)) {
                    const mergedCloudData = {
                      ...cloudDoc.data,
                      completionHistory: mergedHistory,
                    }
                    return {
                      action: 'write',
                      payload: {
                        data: mergedCloudData,
                        deleted: false,
                        clientModifiedAt: cloudClientTs,
                        deviceId,
                      },
                    }
                  }
                }
                return {
                  action: 'cloud-wins',
                  serverVersion: cloudVersion,
                  cloudDoc,
                }
              }

              // Local wins conflict
              let nextData = outgoingData
              if (
                row.table === 'tasks' &&
                !isDeleted &&
                !cloudDoc.deleted &&
                cloudDoc.data &&
                nextData
              ) {
                const localHistory = (nextData as unknown as Task).completionHistory
                const rawCloudHistory = Array.isArray(cloudDoc.data.completionHistory)
                  ? (cloudDoc.data.completionHistory as CompletionHistoryEntry[])
                  : []
                const mergedHistory = mergeCompletionHistory(localHistory, rawCloudHistory)
                if (!deepEqualSyncValue(mergedHistory, localHistory)) {
                  localMergeUpdateFromCloud = mergedHistory
                }
                nextData = {
                  ...nextData,
                  completionHistory: mergedHistory,
                }
              }

              if (isDeleted && cloudDoc.deleted) {
                return { action: 'skip', serverVersion: cloudVersion }
              }
              if (
                !isDeleted &&
                !cloudDoc.deleted &&
                nextData &&
                areCloudRecordsEquivalent(row.table, nextData, cloudDoc.data)
              ) {
                return { action: 'skip', serverVersion: cloudVersion }
              }
              return {
                action: 'write',
                payload: {
                  data: isDeleted ? null : nextData,
                  deleted: isDeleted,
                  clientModifiedAt,
                  deviceId,
                },
              }
            }

            // Cloud did not change since baseServerVersion
            if (isDeleted && cloudDoc.deleted) {
              return { action: 'skip', serverVersion: cloudVersion }
            }
            if (
              !isDeleted &&
              !cloudDoc.deleted &&
              outgoingData &&
              areCloudRecordsEquivalent(row.table, outgoingData, cloudDoc.data)
            ) {
              return { action: 'skip', serverVersion: cloudVersion }
            }
            return {
              action: 'write',
              payload: {
                data: isDeleted ? null : outgoingData,
                deleted: isDeleted,
                clientModifiedAt,
                deviceId,
              },
            }
          },
        )

        if (this.runToken !== token) return

        if (txResult.outcome === 'committed' || txResult.outcome === 'skipped') {
          if (!await markSyncedForDb(this.db, row.key, txResult.serverVersion, row)) continue
          if (
            txResult.outcome === 'committed' &&
            localMergeUpdateFromCloud !== null &&
            txResult.payload.data
          ) {
            cloudWinners.push({
              table: row.table,
              recordId,
              doc: {
                ...txResult.payload,
                serverUpdatedAt: txResult.serverVersion,
              },
            })
          }
        } else if (txResult.outcome === 'cloud-wins') {
          const current = await this.db.syncRows.get(row.key)
          if (current?.modifiedAt !== row.modifiedAt || current.deleted !== row.deleted) continue
          cloudWinners.push({
            table: row.table,
            recordId,
            doc: txResult.cloudDoc,
          })
        }
      }

      if (cloudWinners.length > 0 && this.runToken === token) {
        await applyRemoteChanges(this.db, cloudWinners, {
          localDeviceId: deviceId,
          nowMs: this.nowMs(),
        })
      }

      if (this.runToken !== token) return

      await purgeTombstonesForDb(this.db, this.nowMs() - this.tombstoneRetentionMs)
      const syncedAt = this.nowMs()
      await setSyncMetaForDb(this.db, 'lastSyncedAt', syncedAt)
      this.backoffAttempt = 0

      const counts = await refreshSyncCounts(this.db)
      setSyncStatusPatch({
        status: counts.conflictCount > 0 ? 'error' : 'idle',
        lastSyncedAt: syncedAt,
        pendingCount: counts.pendingCount,
        conflictCount: counts.conflictCount,
        ...(counts.conflictCount === 0 ? { error: null } : {}),
      })

      if (counts.pendingCount > 0 && this.activeSession && this.isOnlineFn()) {
        this.schedulePush(0)
      }
    } catch (error) {
      if (this.runToken !== token) return
      const offline = isOfflineError(error, this.isOnlineFn)
      const message = error instanceof Error ? error.message : String(error)
      await refreshSyncCounts(this.db)
      if (offline) {
        setSyncStatusPatch({ status: 'offline' })
      } else {
        setSyncStatusPatch({ status: 'error', error: message })
        this.scheduleBackoffRetry(token)
      }
    }
  }
}

let sharedEngine: SyncEngine | null = null
let authBound = false

export function getSyncEngine(): SyncEngine {
  if (!sharedEngine) {
    sharedEngine = new SyncEngine()
  }
  return sharedEngine
}

export function bindSyncEngineToAuth(
  auth: Auth = firebaseAuth,
  engine: SyncEngine = getSyncEngine(),
): () => void {
  if (authBound && auth === firebaseAuth && engine === sharedEngine) {
    return () => {}
  }
  if (auth === firebaseAuth && engine === sharedEngine) {
    authBound = true
  }
  return onAuthStateChanged(auth, user => {
    if (user?.uid) {
      engine.start(user.uid)
    } else {
      engine.stop()
    }
  })
}
