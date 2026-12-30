import type { PlannerDatabase } from '../data/database'
import { readDataset } from '../data/repository'
import { recordDbWrite, withDbWriteLock } from '../data/coordination'
import {
  assistantSchemas,
  isAssistantTableName,
  type AssistantTableName,
} from '../data/assistant-schema'
import {
  getOrCreateSyncDeviceIdForDb,
  makeSyncId,
  makeSyncKey,
  runWithoutTracking,
  SETTINGS_SYNC_ID,
  SETTINGS_SYNC_KEY,
  SYNC_TABLE_NAMES,
  type SyncConflictRow,
  type SyncRow,
  type SyncTableName,
} from '../data/sync-tracking'
import { validateDataset } from '../domain/integrity'
import { schemas, tableNames } from '../domain/schemas'
import type { AppSettings, Dataset, Entities, TableName, Task } from '../domain/types'
import { setLocale } from '../i18n'
import { getThemePreference, setPreferences } from '../settings/preferences'
import { repairDataset } from './repair'
import { refreshSyncCounts, setSyncStatusPatch } from './status'
import {
  clampClientModifiedAt,
  compareSyncRecency,
  deepEqualSyncValue,
  mergeCompletionHistory,
  type PullDocEvent,
} from './types'

export interface ApplyRemoteOptions {
  localDeviceId?: string
  nowMs?: number
  /** Only the first sign-in merge may replace untouched planner defaults. */
  isDefaultPlanner?: (dataset: Dataset) => boolean
}

export interface ApplyRemoteResult {
  appliedCount: number
  quarantinedCount: number
  repairedCount: number
  rolledBack: boolean
  error: string | null
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function eventOrderKey(event: PullDocEvent): string {
  return makeSyncKey(event.table, event.recordId)
}

function compareEvents(a: PullDocEvent, b: PullDocEvent): number {
  const aServer = a.doc.serverUpdatedAt ?? -1
  const bServer = b.doc.serverUpdatedAt ?? -1
  if (aServer !== bServer) return aServer - bServer
  return compareSyncRecency(
    a.doc.clientModifiedAt,
    a.doc.deviceId,
    b.doc.clientModifiedAt,
    b.doc.deviceId,
  )
}

export async function applyRemoteChanges(
  db: PlannerDatabase,
  changes: readonly PullDocEvent[],
  options?: ApplyRemoteOptions,
): Promise<ApplyRemoteResult> {
  if (changes.length === 0) {
    return {
      appliedCount: 0,
      quarantinedCount: 0,
      repairedCount: 0,
      rolledBack: false,
      error: null,
    }
  }

  const nowMs = options?.nowMs ?? Date.now()
  return withDbWriteLock(db.name, async () => {
    const localDeviceId = options?.localDeviceId ?? (await getOrCreateSyncDeviceIdForDb(db))

    // Coalesce multiple events for the same record in this batch, keeping the latest by server/recency order.
    const latestByKey = new Map<string, PullDocEvent>()
    const maxCursorByTable = new Map<SyncTableName, number>()
    for (const event of changes) {
      if (!SYNC_TABLE_NAMES.includes(event.table)) continue
      if (typeof event.doc.serverUpdatedAt === 'number' && Number.isFinite(event.doc.serverUpdatedAt)) {
        const prevCursor = maxCursorByTable.get(event.table) ?? -1
        if (event.doc.serverUpdatedAt > prevCursor) {
          maxCursorByTable.set(event.table, event.doc.serverUpdatedAt)
        }
      }
      const key = eventOrderKey(event)
      const prev = latestByKey.get(key)
      if (!prev || compareEvents(prev, event) <= 0) {
        latestByKey.set(key, event)
      }
    }

    const validEvents: Array<{ event: PullDocEvent; parsedData: Record<string, unknown> | null }> = []
    const preQuarantined: SyncConflictRow[] = []

    for (const event of latestByKey.values()) {
      const key = eventOrderKey(event)
      if (event.table === 'settings' && event.recordId !== SETTINGS_SYNC_ID) {
        preQuarantined.push({
          key,
          table: event.table,
          id: event.recordId,
          remoteDoc: event.doc,
          reason: `Invalid settings recordId "${event.recordId}" (expected "${SETTINGS_SYNC_ID}")`,
          quarantinedAt: nowMs,
        })
        continue
      }

      if (typeof event.doc.deleted !== 'boolean' || typeof event.doc.clientModifiedAt !== 'number' || !Number.isFinite(event.doc.clientModifiedAt) || typeof event.doc.deviceId !== 'string' || event.doc.deviceId.length === 0) {
        preQuarantined.push({
          key,
          table: event.table,
          id: event.recordId,
          remoteDoc: event.doc,
          reason: 'Malformed remote sync envelope metadata',
          quarantinedAt: nowMs,
        })
        continue
      }

      if (event.doc.deleted) {
        validEvents.push({ event, parsedData: null })
        continue
      }

      if (!isPlainRecord(event.doc.data)) {
        preQuarantined.push({
          key,
          table: event.table,
          id: event.recordId,
          remoteDoc: event.doc,
          reason: `Remote payload data for ${key} must be an object`,
          quarantinedAt: nowMs,
        })
        continue
      }

      const parsed = isAssistantTableName(event.table)
        ? assistantSchemas[event.table as AssistantTableName].safeParse(event.doc.data)
        : schemas[event.table as TableName].safeParse(event.doc.data)
      if (!parsed.success) {
        preQuarantined.push({
          key,
          table: event.table,
          id: event.recordId,
          remoteDoc: event.doc,
          reason: parsed.error.issues.map(issue => issue.message).join('; ') || 'Remote Zod validation failed',
          quarantinedAt: nowMs,
        })
        continue
      }

      const parsedRecord = parsed.data as Record<string, unknown>
      if (event.table !== 'settings' && parsedRecord.id !== event.recordId) {
        preQuarantined.push({
          key,
          table: event.table,
          id: event.recordId,
          remoteDoc: event.doc,
          reason: `Remote record id "${String(parsedRecord.id)}" mismatches path id "${event.recordId}"`,
          quarantinedAt: nowMs,
        })
        continue
      }

      validEvents.push({ event, parsedData: parsedRecord })
    }

    let appliedCount = 0
    let repairedCount = 0
    let anyDomainMutation = false
    let anyAssistantMutation = false
    let remoteSettingsApplied: AppSettings | null = null

    try {
      await db.transaction('rw', db.tables, async () => {
        const currentDataset = await readDataset(db)
        const existingSyncRows = await db.syncRows.toArray()
        const nextSyncByKey = new Map<string, SyncRow>(existingSyncRows.map(row => [row.key, { ...row }]))
        const dirtySyncUpdates = new Map<string, SyncRow>()
        const deletedSyncKeys = new Set<string>()

        const tableMaps = new Map<TableName, Map<string, Entities[TableName]>>(
          tableNames.map(name => [
            name,
            new Map(currentDataset[name].map(row => [row.id, structuredClone(row)])),
          ]),
        )

        const localSettings = currentDataset.settings[0]
        const localTheme = localSettings?.theme ?? getThemePreference()

        // An assistant-only device has a fresh set of randomly keyed spheres
        // and settings. Recheck inside the transaction so user edits survive.
        if (options?.isDefaultPlanner?.(currentDataset)) {
          if (validEvents.some(({ event, parsedData }) => event.table === 'settings' && parsedData)) {
            nextSyncByKey.delete(SETTINGS_SYNC_KEY)
          }
          if (validEvents.some(({ event, parsedData }) => (event.table === 'spheres' || event.table === 'folders') && parsedData)) {
            tableMaps.get('spheres')!.clear()
            for (const sphere of currentDataset.spheres) {
              const key = makeSyncKey('spheres', sphere.id)
              nextSyncByKey.delete(key)
              deletedSyncKeys.add(key)
            }
            tableMaps.get('folders')!.clear()
            for (const folder of currentDataset.folders) {
              const key = makeSyncKey('folders', folder.id)
              nextSyncByKey.delete(key)
              deletedSyncKeys.add(key)
            }
          }
        }

        const assistantEvents: Array<{ event: PullDocEvent; parsedData: Record<string, unknown> | null }> = []

        for (const { event, parsedData } of validEvents) {
          if (isAssistantTableName(event.table)) {
            assistantEvents.push({ event, parsedData })
            continue
          }
          const table = event.table as TableName
          const { recordId, doc } = event
          const syncKey = makeSyncKey(table, recordId)
          const existingSync = nextSyncByKey.get(syncKey)
          const remoteServerVer = doc.serverUpdatedAt
          const remoteClientTs = clampClientModifiedAt(doc.clientModifiedAt, nowMs)

          // Loop / echo guard: ignore our own committed write reflected back on snapshot
          if (
            doc.deviceId === localDeviceId &&
            existingSync &&
            !existingSync.dirty &&
            existingSync.baseServerVersion !== null &&
            existingSync.baseServerVersion === remoteServerVer
          ) {
            continue
          }

          if (
            doc.deviceId === localDeviceId &&
            existingSync &&
            !existingSync.dirty &&
            existingSync.baseServerVersion === null &&
            remoteServerVer !== null
          ) {
            const updated: SyncRow = {
              ...existingSync,
              baseServerVersion: remoteServerVer,
            }
            nextSyncByKey.set(syncKey, updated)
            dirtySyncUpdates.set(syncKey, updated)
            continue
          }

          // Local uncommitted modification vs incoming remote event
          if (existingSync?.dirty) {
            const localClientTs = clampClientModifiedAt(existingSync.modifiedAt, nowMs)
            const cmp = compareSyncRecency(
              localClientTs,
              localDeviceId,
              remoteClientTs,
              doc.deviceId,
            )
            if (cmp > 0) {
              // Local dirty change wins; still union-merge completionHistory for non-deleted tasks
              if (table === 'tasks' && !existingSync.deleted && !doc.deleted && parsedData) {
                const tasksMap = tableMaps.get('tasks')! as Map<string, Task>
                const localTask = tasksMap.get(recordId)
                const remoteTask = parsedData as unknown as Task
                if (localTask) {
                  const mergedHistory = mergeCompletionHistory(
                    localTask.completionHistory,
                    remoteTask.completionHistory,
                  )
                  if (!deepEqualSyncValue(mergedHistory, localTask.completionHistory)) {
                    localTask.completionHistory = mergedHistory
                    appliedCount += 1
                  }
                }
              }
              continue
            }
          }

          const entityMap = tableMaps.get(table)!
          if (doc.deleted) {
            if (table === 'settings') {
              // Settings singleton must never be deleted remotely
              continue
            }
            if (entityMap.delete(recordId)) {
              appliedCount += 1
            }
            const nextSync: SyncRow = {
              key: syncKey,
              table,
              id: makeSyncId(table, recordId),
              modifiedAt: remoteClientTs,
              dirty: false,
              deleted: true,
              baseServerVersion: remoteServerVer,
            }
            nextSyncByKey.set(syncKey, nextSync)
            dirtySyncUpdates.set(syncKey, nextSync)
            continue
          }

          if (!parsedData) continue

          if (table === 'settings') {
            const remoteSettings = parsedData as unknown as AppSettings
            const targetId = localSettings?.id ?? remoteSettings.id
            const mergedSettings: AppSettings = {
              ...remoteSettings,
              id: targetId,
              singleton: 'app',
              theme: localTheme,
            }
            const settingsMap = entityMap as Map<string, AppSettings>
            settingsMap.clear()
            settingsMap.set(targetId, mergedSettings)
            remoteSettingsApplied = mergedSettings
            appliedCount += 1
            const nextSync: SyncRow = {
              key: SETTINGS_SYNC_KEY,
              table: 'settings',
              id: SETTINGS_SYNC_ID,
              modifiedAt: remoteClientTs,
              dirty: false,
              deleted: false,
              baseServerVersion: remoteServerVer,
            }
            nextSyncByKey.set(SETTINGS_SYNC_KEY, nextSync)
            dirtySyncUpdates.set(SETTINGS_SYNC_KEY, nextSync)
            continue
          }

          let nextRow = parsedData as Entities[typeof table]
          let keepDirtyForHistoryMerge = false

          if (table === 'tasks') {
            const localTask = (entityMap as Map<string, Task>).get(recordId)
            const remoteTask = nextRow as Task
            if (localTask && !existingSync?.deleted) {
              const mergedHistory = mergeCompletionHistory(
                localTask.completionHistory,
                remoteTask.completionHistory,
              )
              if (!deepEqualSyncValue(mergedHistory, remoteTask.completionHistory)) {
                keepDirtyForHistoryMerge = true
              }
              nextRow = {
                ...remoteTask,
                completionHistory: mergedHistory,
              } as Entities[typeof table]
            }
          }

          const existingLocal = entityMap.get(recordId)
          if (!existingLocal || !deepEqualSyncValue(existingLocal, nextRow)) {
            entityMap.set(recordId, nextRow)
            appliedCount += 1
          }

          const nextSync: SyncRow = {
            key: syncKey,
            table,
            id: recordId,
            modifiedAt: keepDirtyForHistoryMerge ? nowMs : remoteClientTs,
            dirty: keepDirtyForHistoryMerge,
            deleted: false,
            baseServerVersion: remoteServerVer,
          }
          nextSyncByKey.set(syncKey, nextSync)
          dirtySyncUpdates.set(syncKey, nextSync)
        }

        const candidateDataset = Object.fromEntries(
          tableNames.map(name => [name, [...tableMaps.get(name)!.values()]]),
        ) as Dataset

        const repairResult = repairDataset(candidateDataset, {
          localSettingsId: localSettings?.id,
          defaultTimeZone: localSettings?.plannerTimeZone ?? 'UTC',
        })
        repairedCount = repairResult.log.length

        const quarantinedKeys = new Set(preQuarantined.map(row => row.key))
        for (const entry of repairResult.log) {
          if (entry.code !== 'integrity.missionCycle' || !entry.id) continue
          const key = makeSyncKey(entry.table, entry.id)
          if (quarantinedKeys.has(key)) continue
          quarantinedKeys.add(key)
          preQuarantined.push({
            key,
            table: entry.table,
            id: entry.id,
            remoteDoc: repairResult.dataset[entry.table].find(row => row.id === entry.id) ?? null,
            reason: entry.detail,
            quarantinedAt: nowMs,
          })
        }

        const validatedDataset = validateDataset(repairResult.dataset)

        // Apply diff against currentDataset with tracking suppressed
        await runWithoutTracking(async () => {
          for (const table of tableNames) {
            const beforeRows = currentDataset[table]
            const afterRows = validatedDataset[table]
            const beforeById = new Map(beforeRows.map(row => [row.id, row]))
            const afterById = new Map(afterRows.map(row => [row.id, row]))

            const toDelete: string[] = []
            for (const beforeRow of beforeRows) {
              if (!afterById.has(beforeRow.id)) {
                toDelete.push(beforeRow.id)
              }
            }

            const toUpdateIds: string[] = []
            const toPut: Entities[typeof table][] = []
            for (const afterRow of afterRows) {
              const prev = beforeById.get(afterRow.id)
              if (!prev) {
                toPut.push(afterRow)
              } else if (!deepEqualSyncValue(prev, afterRow)) {
                toUpdateIds.push(afterRow.id)
                toPut.push(afterRow)
              }
            }

            if (toDelete.length > 0 || toUpdateIds.length > 0) {
              await db.entity(table).bulkDelete([...toDelete, ...toUpdateIds])
              anyDomainMutation = true
              for (const deletedId of toDelete) {
                const syncKey = makeSyncKey(table, deletedId)
                const existing = nextSyncByKey.get(syncKey)
                if (existing && !existing.deleted && !existing.dirty) {
                  // Row removed by deterministic repair rather than explicit tombstone
                  if (existing.baseServerVersion === null) {
                    deletedSyncKeys.add(syncKey)
                    dirtySyncUpdates.delete(syncKey)
                  } else {
                    const updated: SyncRow = {
                      ...existing,
                      deleted: true,
                      dirty: false,
                      modifiedAt: nowMs,
                    }
                    dirtySyncUpdates.set(syncKey, updated)
                  }
                }
              }
            }

            if (toPut.length > 0) {
              await db.entity(table).bulkAdd(toPut)
              anyDomainMutation = true
              if (table === 'settings') {
                remoteSettingsApplied = toPut[0] as AppSettings
              }
            }
          }
        })

        if (deletedSyncKeys.size > 0) {
          await db.syncRows.bulkDelete([...deletedSyncKeys])
        }

        // Apply non-domain assistant table events directly (LWW + tombstones, no domain integrity repair)
        if (assistantEvents.length > 0) {
          await runWithoutTracking(async () => {
            for (const { event, parsedData } of assistantEvents) {
              const table = event.table as AssistantTableName
              const { recordId, doc } = event
              const syncKey = makeSyncKey(table, recordId)
              const existingSync = nextSyncByKey.get(syncKey)
              const remoteServerVer = doc.serverUpdatedAt
              const remoteClientTs = clampClientModifiedAt(doc.clientModifiedAt, nowMs)

              if (
                doc.deviceId === localDeviceId &&
                existingSync &&
                !existingSync.dirty &&
                existingSync.baseServerVersion !== null &&
                existingSync.baseServerVersion === remoteServerVer
              ) {
                continue
              }

              if (
                doc.deviceId === localDeviceId &&
                existingSync &&
                !existingSync.dirty &&
                existingSync.baseServerVersion === null &&
                remoteServerVer !== null
              ) {
                const updated: SyncRow = {
                  ...existingSync,
                  baseServerVersion: remoteServerVer,
                }
                nextSyncByKey.set(syncKey, updated)
                dirtySyncUpdates.set(syncKey, updated)
                continue
              }

              if (existingSync?.dirty) {
                const localClientTs = clampClientModifiedAt(existingSync.modifiedAt, nowMs)
                const cmp = compareSyncRecency(
                  localClientTs,
                  localDeviceId,
                  remoteClientTs,
                  doc.deviceId,
                )
                if (cmp > 0) continue
              }

              const tbl = db.syncTable(table)
              if (doc.deleted) {
                const existed = await tbl.get(recordId)
                if (existed) {
                  await tbl.delete(recordId)
                  appliedCount += 1
                  anyAssistantMutation = true
                }
                const nextSync: SyncRow = {
                  key: syncKey,
                  table,
                  id: recordId,
                  modifiedAt: remoteClientTs,
                  dirty: false,
                  deleted: true,
                  baseServerVersion: remoteServerVer,
                }
                nextSyncByKey.set(syncKey, nextSync)
                dirtySyncUpdates.set(syncKey, nextSync)
                continue
              }

              if (!parsedData) continue
              const existingLocal = await tbl.get(recordId)
              if (!existingLocal || !deepEqualSyncValue(existingLocal, parsedData)) {
                await tbl.put(parsedData)
                appliedCount += 1
                anyAssistantMutation = true
              }
              const nextSync: SyncRow = {
                key: syncKey,
                table,
                id: recordId,
                modifiedAt: remoteClientTs,
                dirty: false,
                deleted: false,
                baseServerVersion: remoteServerVer,
              }
              nextSyncByKey.set(syncKey, nextSync)
              dirtySyncUpdates.set(syncKey, nextSync)
            }
          })
        }

        if (dirtySyncUpdates.size > 0) {
          await db.syncRows.bulkPut([...dirtySyncUpdates.values()])
        }
        if (preQuarantined.length > 0) {
          await db.syncConflicts.bulkPut(preQuarantined)
        }

        for (const [table, maxCursor] of maxCursorByTable) {
          const existingMeta = await db.syncMeta.get(`lastPulledAt:${table}`)
          const prevCursor = typeof existingMeta?.value === 'number' ? existingMeta.value : -1
          if (maxCursor > prevCursor) {
            await db.syncMeta.put({ key: `lastPulledAt:${table}`, value: maxCursor })
          }
        }
      })
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error)
      // Transaction rolled back cleanly; quarantine batch docs & advance cursors to prevent loops
      const fallbackConflicts: SyncConflictRow[] =
        preQuarantined.length > 0
          ? preQuarantined
          : [...latestByKey.values()].map(event => ({
              key: eventOrderKey(event),
              table: event.table,
              id: event.recordId,
              remoteDoc: event.doc,
              reason: errorMessage,
              quarantinedAt: nowMs,
            }))

      await db.transaction('rw', [db.syncConflicts, db.syncMeta], async () => {
        if (fallbackConflicts.length > 0) {
          await db.syncConflicts.bulkPut(fallbackConflicts)
        }
        for (const [table, maxCursor] of maxCursorByTable) {
          const existingMeta = await db.syncMeta.get(`lastPulledAt:${table}`)
          const prevCursor = typeof existingMeta?.value === 'number' ? existingMeta.value : -1
          if (maxCursor > prevCursor) {
            await db.syncMeta.put({ key: `lastPulledAt:${table}`, value: maxCursor })
          }
        }
      })

      setSyncStatusPatch({
        status: 'error',
        error: errorMessage,
      })
      await refreshSyncCounts(db)

      return {
        appliedCount: 0,
        quarantinedCount: fallbackConflicts.length,
        repairedCount: 0,
        rolledBack: true,
        error: errorMessage,
      }
    }

    if (anyDomainMutation || anyAssistantMutation || repairedCount > 0) {
      // Dexie live queries refresh peer tabs. Only a full dataset replacement
      // should invalidate their command sessions and require a reload.
      recordDbWrite(db.name)
    }

    if (remoteSettingsApplied) {
      const settings: AppSettings = remoteSettingsApplied
      setPreferences({
        weekStart: settings.weekStart,
        timeFormat: settings.timeFormat,
        currency: settings.currency,
      })
      if (settings.language) {
        setLocale(settings.language)
      }
    }

    await refreshSyncCounts(db)

    if (preQuarantined.length > 0) {
      setSyncStatusPatch({
        status: 'error',
        error: preQuarantined[0]!.reason,
      })
    }

    return {
      appliedCount,
      quarantinedCount: preQuarantined.length,
      repairedCount,
      rolledBack: false,
      error: preQuarantined.length > 0 ? preQuarantined[0]!.reason : null,
    }
  })
}
