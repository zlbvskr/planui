import { readAssistantBackup, serializeBackup } from '../backup/json'
import { cloudRecovery, replacementWrites, ReplacementConflict } from './replacement'
import { useSyncExternalStore } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import { onAuthStateChanged, type Auth, type User } from 'firebase/auth'
import {
  assistantSchemas,
  ASSISTANT_TABLE_NAMES,
  isAssistantTableName,
  type AssistantTableName,
} from '../data/assistant-schema'
import {
  getDbClientId,
  recordDbRestore,
  syncDbSessionEpoch,
  withDbWriteLock,
} from '../data/coordination'
import type { PlannerDatabase } from '../data/database'
import { readDataset } from '../data/repository'
import {
  getOrCreateSyncDeviceIdForDb,
  getSyncMetaForDb,
  makeSyncId,
  makeSyncKey,
  runWithoutTracking,
  SETTINGS_SYNC_ID,
  SETTINGS_SYNC_KEY,
  setSyncMetaForDb,
  SYNC_TABLE_NAMES,
  type SyncConflictRow,
  type SyncRow,
  type SyncTableName,
} from '../data/sync-tracking'
import { validateDataset } from '../domain/integrity'
import { getDefaultLifeAreas } from '../domain/life-areas'
import { schemas, tableNames } from '../domain/schemas'
import type { AppSettings, Dataset, Entities, TableName } from '../domain/types'
import { setLocale, t } from '../i18n'
import { getThemePreference, setPreferences } from '../settings/preferences'
import { applyRemoteChanges } from './apply-remote'
import { getSyncEngine, type SyncEngine } from './engine'
import { firebaseAuth } from './firebase'
import { repairDataset } from './repair'
import { refreshSyncCounts, setSyncStatusPatch } from './status'
import {
  clampClientModifiedAt,
  compareSyncRecency,
  deepEqualSyncValue,
  type PullDocEvent,
} from './types'

export type FirstSignInPhase =
  | 'idle'
  | 'checking'
  | 'choice-required'
  | 'applying'
  | 'error'

export type FirstSignInChoice = 'merge' | 'replace-device' | 'replace-cloud'

export type FirstSignInSummary = Record<SyncTableName, number> & {
  totalRecords: number
  assistantRecords: number
}

function signInSummary(count: (name: SyncTableName) => number): FirstSignInSummary {
  const tables = Object.fromEntries(SYNC_TABLE_NAMES.map(name => [name, count(name)])) as Record<SyncTableName, number>
  return {
    ...tables,
    totalRecords: SYNC_TABLE_NAMES.reduce((sum, name) => sum + tables[name], 0),
    assistantRecords: ASSISTANT_TABLE_NAMES.reduce((sum, name) => sum + tables[name], 0),
  }
}

export interface FirstSignInState {
  phase: FirstSignInPhase
  uid: string | null
  email: string | null
  error: string | null
  localSummary: FirstSignInSummary | null
  cloudSummary: FirstSignInSummary | null
}

export interface FirstSignInDeps {
  engine?: SyncEngine
  nowMs?: () => number
  isOnline?: () => boolean
  onDataReplaced?: () => void
}

const NON_DEFAULT_TABLES: readonly TableName[] = [
  'balanceEntries',
  'goals',
  'projects',
  'stages',
  'tasks',
  'taskPlacements',
  'shiftTemplates',
  'shifts',
  'events',
  'wishFolders',
  'wishes',
  'routines',
  'routineMarks',
  'learningTracks',
  'learningLevels',
  'learningTopics',
]

function getDefaultSphereNameSet(): Set<string> {
  return new Set([...getDefaultLifeAreas('uk'), ...getDefaultLifeAreas('en')])
}

function parseInstantEpochMs(iso: unknown): number | null {
  if (typeof iso !== 'string' || iso.length === 0) return null
  try {
    return Temporal.Instant.from(iso).epochMilliseconds
  } catch {
    return null
  }
}

export function countDatasetRecords(dataset: Dataset): number {
  let total = 0
  for (const table of tableNames) {
    total += dataset[table].length
  }
  return total
}

function summarizeCloudDocs(events: readonly PullDocEvent[]) {
  const active = new Map<string, SyncTableName>()
  for (const event of [...events].sort(comparePullEvents)) {
    const key = makeSyncKey(event.table, event.recordId)
    if (event.doc.deleted) active.delete(key)
    else active.set(key, event.table)
  }
  const counts = new Map<SyncTableName, number>()
  for (const name of active.values()) counts.set(name, (counts.get(name) ?? 0) + 1)
  return signInSummary(name => counts.get(name) ?? 0)
}

export function countActiveCloudDocs(events: readonly PullDocEvent[]): number {
  return summarizeCloudDocs(events).totalRecords
}

export function isLocalDatasetDefaultOrEmpty(dataset: Dataset): boolean {
  for (const table of NON_DEFAULT_TABLES) {
    if (dataset[table].length > 0) return false
  }
  if (dataset.settings.length > 1) return false
  const settings = dataset.settings[0]
  if (settings && settings.createdAt !== settings.updatedAt) return false

  const defaultNames = getDefaultSphereNameSet()
  if (dataset.spheres.length && dataset.spheres.length !== getDefaultLifeAreas('uk').length) return false
  for (const sphere of dataset.spheres) {
    if (sphere.archivedAt !== null) return false
    if (sphere.measure !== null) return false
    if (sphere.tenDescription !== '') return false
    if (sphere.createdAt !== sphere.updatedAt) return false
    if (!defaultNames.has(sphere.name)) return false
  }
  const sphereById = new Map(dataset.spheres.map(s => [s.id, s]))
  const seenFolderSphereIds = new Set<string>()
  for (const folder of dataset.folders) {
    if (!folder.sphereId) return false
    if (seenFolderSphereIds.has(folder.sphereId)) return false
    seenFolderSphereIds.add(folder.sphereId)
    if (folder.measure !== null) return false
    if (folder.deadline !== null) return false
    if (folder.createdAt !== folder.updatedAt) return false
    const sphere = sphereById.get(folder.sphereId)
    if (!sphere || folder.title !== sphere.name || folder.color !== sphere.color) return false
  }
  return true
}

class SignInDataChanged extends Error {
  constructor() {
    super(t('sync.dataChanged'))
  }
}

// Compare the actual rows from one IndexedDB snapshot. Assistant-only edits
// don't advance the planner's write counter.
async function inspectLocalData(db: PlannerDatabase, dataset: Dataset) {
  const assistant = await readAssistantBackup(db)
  const summary = signInSummary(name => isAssistantTableName(name) ? assistant[name].length : dataset[name].length)
  return {
    empty: summary.assistantRecords === 0 && isLocalDatasetDefaultOrEmpty(dataset),
    summary,
    assistant,
    revision: JSON.stringify([dataset, assistant]),
  }
}

function readLocalSnapshot(db: PlannerDatabase) {
  return db.transaction('r', db.tables, async () => inspectLocalData(db, await readDataset(db)))
}

function comparePullEvents(a: PullDocEvent, b: PullDocEvent): number {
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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export async function markExistingRowsDirtyPreservingTimestamps(
  db: PlannerDatabase,
  nowMs: number,
  options?: { resetBaseVersion?: boolean; forceNowModifiedAt?: boolean; clearTombstones?: boolean },
): Promise<number> {
  const nextRows: SyncRow[] = []
  await db.transaction('rw', [db.syncRows, ...db.domainTables, ...db.assistantTables], async () => {
    const existingSyncRows = await db.syncRows.toArray()
    const existingByKey = new Map(existingSyncRows.map(row => [row.key, row]))
    const seenKeys = new Set<string>()

    for (const table of SYNC_TABLE_NAMES) {
      const domainRows = await db.table<{ id: string; updatedAt?: string }, string>(table).toArray()
      for (const row of domainRows) {
        const key = makeSyncKey(table, row.id)
        const id = makeSyncId(table, row.id)
        seenKeys.add(key)
        const prev = existingByKey.get(key)
        const modifiedAt = options?.forceNowModifiedAt
          ? nowMs
          : (prev && !prev.deleted
              ? prev.modifiedAt
              : (parseInstantEpochMs(row.updatedAt) ?? nowMs))
        nextRows.push({
          key,
          table,
          id,
          modifiedAt,
          dirty: true,
          deleted: false,
          baseServerVersion: options?.resetBaseVersion ? null : (prev?.baseServerVersion ?? null),
        })
      }
    }

    if (options?.clearTombstones) {
      await db.syncRows.clear()
    } else {
      for (const prev of existingSyncRows) {
        if (prev.deleted && !seenKeys.has(prev.key)) {
          nextRows.push(prev)
        }
      }
    }

    if (nextRows.length > 0) {
      await db.syncRows.bulkPut(nextRows)
    }
  })
  return nextRows.length
}

export async function replaceDeviceWithCloudData(
  db: PlannerDatabase,
  cloudDocs: readonly PullDocEvent[],
  uid: string,
  options?: { nowMs?: number; expectedRevision?: string; stillActive?: () => boolean; keepRecovery?: boolean },
): Promise<{ appliedCount: number; quarantinedCount: number }> {
  const nowMs = options?.nowMs ?? Date.now()
  let appliedCount = 0
  let quarantinedCount = 0
  let appliedSettings: AppSettings | null = null

  await withDbWriteLock(db.name, async () => {
    const latestByKey = new Map<string, PullDocEvent>()
    const maxCursorByTable = new Map<SyncTableName, number>()

    for (const event of cloudDocs) {
      if (!SYNC_TABLE_NAMES.includes(event.table)) continue
      if (typeof event.doc.serverUpdatedAt === 'number' && Number.isFinite(event.doc.serverUpdatedAt)) {
        const prevCursor = maxCursorByTable.get(event.table) ?? -1
        if (event.doc.serverUpdatedAt > prevCursor) {
          maxCursorByTable.set(event.table, event.doc.serverUpdatedAt)
        }
      }
      const key = makeSyncKey(event.table, event.recordId)
      const prev = latestByKey.get(key)
      if (!prev || comparePullEvents(prev, event) <= 0) {
        latestByKey.set(key, event)
      }
    }

    const emptyDataset = Object.fromEntries(tableNames.map(t => [t, []])) as unknown as Dataset
    const assistantRecordsByTable = new Map<AssistantTableName, Array<Record<string, unknown>>>(
      ASSISTANT_TABLE_NAMES.map(t => [t, []]),
    )
    const quarantined: SyncConflictRow[] = []
    const cloudMetaByKey = new Map<string, { modifiedAt: number; baseServerVersion: number | null }>()

    for (const event of latestByKey.values()) {
      const syncKey = makeSyncKey(event.table, event.recordId)
      if (event.table === 'settings' && event.recordId !== SETTINGS_SYNC_ID) {
        quarantined.push({
          key: syncKey,
          table: event.table,
          id: event.recordId,
          remoteDoc: event.doc,
          reason: `Invalid settings recordId "${event.recordId}" (expected "${SETTINGS_SYNC_ID}")`,
          quarantinedAt: nowMs,
        })
        continue
      }

      if (event.doc.deleted) {
        continue
      }

      if (!isPlainRecord(event.doc.data)) {
        quarantined.push({
          key: syncKey,
          table: event.table,
          id: event.recordId,
          remoteDoc: event.doc,
          reason: `Remote payload data for ${syncKey} must be an object`,
          quarantinedAt: nowMs,
        })
        continue
      }

      const parsed = isAssistantTableName(event.table)
        ? assistantSchemas[event.table].safeParse(event.doc.data)
        : schemas[event.table as TableName].safeParse(event.doc.data)
      if (!parsed.success) {
        quarantined.push({
          key: syncKey,
          table: event.table,
          id: event.recordId,
          remoteDoc: event.doc,
          reason: parsed.error.issues.map(issue => issue.message).join('; ') || 'Remote Zod validation failed',
          quarantinedAt: nowMs,
        })
        continue
      }

      const record = parsed.data as Record<string, unknown> & { id: string }
      if (event.table !== 'settings' && record.id !== event.recordId) {
        quarantined.push({
          key: syncKey,
          table: event.table,
          id: event.recordId,
          remoteDoc: event.doc,
          reason: `Remote record id "${record.id}" mismatches path id "${event.recordId}"`,
          quarantinedAt: nowMs,
        })
        continue
      }

      if (isAssistantTableName(event.table)) {
        assistantRecordsByTable.get(event.table)!.push(record)
      } else {
        ;(emptyDataset[event.table] as Entities[typeof event.table][]).push(record as Entities[typeof event.table])
      }
      cloudMetaByKey.set(syncKey, {
        modifiedAt: clampClientModifiedAt(event.doc.clientModifiedAt, nowMs),
        baseServerVersion: event.doc.serverUpdatedAt,
      })
    }

    quarantinedCount = quarantined.length

    await db.transaction('rw', db.tables, async () => {
      const currentDataset = await readDataset(db)
      if (options?.expectedRevision !== undefined) {
        const current = await inspectLocalData(db, currentDataset)
        const onboarded = await getSyncMetaForDb(db, 'onboardedUserId')
        if (current.revision !== options.expectedRevision || onboarded || options.stillActive?.() === false) {
          throw new SignInDataChanged()
        }
      }
      if (options?.keepRecovery) {
        const recovery = serializeBackup(currentDataset, await readAssistantBackup(db))
        await db.syncMeta.put({ key: 'recoveryBeforeReplace', value: recovery })
      }
      const localSettings = currentDataset.settings[0]
      const localTheme = localSettings?.theme ?? getThemePreference()

      if (emptyDataset.settings.length > 0) {
        const remoteSettings = emptyDataset.settings[0]!
        const targetId = localSettings?.id ?? remoteSettings.id
        emptyDataset.settings = [
          {
            ...remoteSettings,
            id: targetId,
            singleton: 'app',
            theme: localTheme,
          },
        ]
      } else if (localSettings) {
        emptyDataset.settings = [{ ...localSettings, theme: localTheme }]
      }

      const repaired = repairDataset(emptyDataset, {
        localSettingsId: localSettings?.id,
        defaultTimeZone: localSettings?.plannerTimeZone ?? 'UTC',
      })
      const validated = validateDataset(repaired.dataset)

      await runWithoutTracking(async () => {
        for (const table of tableNames) {
          await db.entity(table).clear()
          const rows = validated[table]
          if (rows.length > 0) {
            await db.entity(table).bulkAdd(rows)
            appliedCount += rows.length
          }
        }
        for (const table of ASSISTANT_TABLE_NAMES) {
          const tbl = db.syncTable(table)
          await tbl.clear()
          const rows = assistantRecordsByTable.get(table) ?? []
          if (rows.length > 0) {
            await tbl.bulkAdd(rows)
            appliedCount += rows.length
          }
        }
      })

      appliedSettings = validated.settings[0] ?? null

      await db.syncRows.clear()
      await db.syncConflicts.clear()

      const nextSyncRows: SyncRow[] = []
      for (const table of tableNames) {
        for (const row of validated[table]) {
          const syncKey = makeSyncKey(table, row.id)
          const meta = cloudMetaByKey.get(syncKey)
          if (meta) {
            nextSyncRows.push({
              key: syncKey,
              table,
              id: makeSyncId(table, row.id),
              modifiedAt: meta.modifiedAt,
              dirty: false,
              deleted: false,
              baseServerVersion: meta.baseServerVersion,
            })
          } else {
            // Synthesized locally by repairDataset (e.g. settings singleton absent from cloud)
            nextSyncRows.push({
              key: syncKey,
              table,
              id: makeSyncId(table, row.id),
              modifiedAt: nowMs,
              dirty: true,
              deleted: false,
              baseServerVersion: null,
            })
          }
        }
      }
      for (const table of ASSISTANT_TABLE_NAMES) {
        for (const row of assistantRecordsByTable.get(table) ?? []) {
          const id = String(row.id)
          const syncKey = makeSyncKey(table, id)
          const meta = cloudMetaByKey.get(syncKey)
          if (meta) {
            nextSyncRows.push({
              key: syncKey,
              table,
              id,
              modifiedAt: meta.modifiedAt,
              dirty: false,
              deleted: false,
              baseServerVersion: meta.baseServerVersion,
            })
          }
        }
      }
      if (nextSyncRows.length > 0) {
        await db.syncRows.bulkPut(nextSyncRows)
      }
      if (quarantined.length > 0) {
        await db.syncConflicts.bulkPut(quarantined)
      }

      for (const table of SYNC_TABLE_NAMES) {
        const cursor = maxCursorByTable.get(table) ?? null
        await db.syncMeta.put({ key: `lastPulledAt:${table}`, value: cursor })
      }
      await db.syncMeta.put({ key: 'userId', value: uid })
      await db.syncMeta.put({ key: 'onboardedUserId', value: uid })
      await db.syncMeta.put({ key: 'lastSyncedAt', value: nowMs })
    })

    recordDbRestore(db.name, getDbClientId(db))
    syncDbSessionEpoch(db)
  })

  if (appliedSettings) {
    const nextSettings: AppSettings = appliedSettings
    setPreferences({
      weekStart: nextSettings.weekStart,
      timeFormat: nextSettings.timeFormat,
      currency: nextSettings.currency,
    })
    if (nextSettings.language) {
      setLocale(nextSettings.language)
    }
  }

  await refreshSyncCounts(db)
  return { appliedCount, quarantinedCount }
}

const INITIAL_STATE: FirstSignInState = {
  phase: 'idle',
  uid: null,
  email: null,
  error: null,
  localSummary: null,
  cloudSummary: null,
}

export interface AuthSyncCoordinator {
  getState(): FirstSignInState
  subscribe(listener: () => void): () => void
  onAuthUserChanged(user: Pick<User, 'uid' | 'email'> | null): Promise<void>
  resolveChoice(choice: FirstSignInChoice): Promise<void>
  reset(): void
}

export function createAuthSyncCoordinator(deps: FirstSignInDeps = {}): AuthSyncCoordinator {
  let state: FirstSignInState = { ...INITIAL_STATE }
  let authToken = 0
  let pendingCloudDocs: PullDocEvent[] | null = null
  let pendingRevision: string | undefined
  const listeners = new Set<() => void>()

  const getEngine = () => deps.engine ?? getSyncEngine()
  const nowMs = deps.nowMs ?? (() => Date.now())
  const isOnline =
    deps.isOnline ??
    (() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false))

  function setState(next: FirstSignInState): void {
    if (next.phase !== 'choice-required' && next.phase !== 'applying') {
      pendingRevision = undefined
      pendingCloudDocs = null
    }
    state = next
    for (const listener of [...listeners]) {
      listener()
    }
  }

  async function showChoice(uid: string, email: string | null, docs: PullDocEvent[], token: number, changed = false) {
    const db = getEngine().getDatabase()
    const current = await readLocalSnapshot(db)
    const onboarded = await getSyncMetaForDb(db, 'onboardedUserId')
    if (token !== authToken) return
    if (onboarded === uid) {
      setState({ ...INITIAL_STATE, uid, email })
      getEngine().start(uid)
      return
    }
    pendingRevision = current.revision
    pendingCloudDocs = docs
    setState({
      phase: 'choice-required',
      uid,
      email,
      error: changed ? t('sync.dataChanged') : null,
      localSummary: current.summary,
      cloudSummary: summarizeCloudDocs(docs),
    })
  }

  // A separate lock spans the remote checks and the local transaction. The
  // planner's normal write lock remains available for edits while we wait.
  async function withFirstSignInLock(uid: string, token: number, operation: () => Promise<void>) {
    const engine = getEngine()
    const db = engine.getDatabase()
    await withDbWriteLock(`first-signin:${db.name}`, async () => {
      if (token !== authToken) return
      const owner = await getSyncMetaForDb(db, 'userId')
      const onboarded = await getSyncMetaForDb(db, 'onboardedUserId')
      if (token !== authToken) return
      if ((owner && owner !== uid) || (onboarded && onboarded !== uid)) {
        throw new Error(t('error.conflict'))
      }
      // Another tab may already have applied its decision.
      if (onboarded === uid) {
        setState({ ...INITIAL_STATE, uid, email: state.email })
        engine.start(uid)
        return
      }
      await operation()
    })
  }

  return {
    getState() {
      return state
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    reset() {
      authToken += 1
      setState({ ...INITIAL_STATE })
    },

    async onAuthUserChanged(user: Pick<User, 'uid' | 'email'> | null): Promise<void> {
      const token = ++authToken
      const engine = getEngine()
      const db = engine.getDatabase()
      const adapter = engine.getAdapter()
      pendingCloudDocs = null
      pendingRevision = undefined

      if (!user?.uid) {
        engine.stop()
        setState({ ...INITIAL_STATE })
        await refreshSyncCounts(db)
        setSyncStatusPatch({
          status: isOnline() ? 'idle' : 'offline',
          error: null,
        })
        return
      }

      const uid = user.uid
      const email = user.email ?? null

      await db.open()
      if (token !== authToken) return

      engine.stop()
      setState({
        phase: 'checking',
        uid,
        email,
        error: null,
        localSummary: null,
        cloudSummary: null,
      })

      try {
        await withFirstSignInLock(uid, token, async () => {
          const local = await readLocalSnapshot(db)
          if (token !== authToken) return

          const cloudHasData = await adapter.hasCloudData(uid)
          if (token !== authToken) return

          if (!cloudHasData) {
            // (a) Cloud empty -> upload everything local
            await markExistingRowsDirtyPreservingTimestamps(db, nowMs(), {
              resetBaseVersion: true,
            })
            await setSyncMetaForDb(db, 'userId', uid)
            await setSyncMetaForDb(db, 'onboardedUserId', uid)
            if (token !== authToken) return
            setState({
              phase: 'idle',
              uid,
              email,
              error: null,
              localSummary: null,
              cloudSummary: null,
            })
            engine.start(uid)
            return
          }

          const cloudDocs = await adapter.fetchAllCloudDocs(uid)
          if (token !== authToken) return

          if (local.empty) {
            // (b) Local has only default/empty data -> download cloud
            try {
              await replaceDeviceWithCloudData(db, cloudDocs, uid, {
                nowMs: nowMs(),
                expectedRevision: local.revision,
                stillActive: () => token === authToken,
              })
            } catch (error) {
              if (!(error instanceof SignInDataChanged)) throw error
              await showChoice(uid, email, cloudDocs, token, true)
              return
            }
            deps.onDataReplaced?.()
            if (token !== authToken) return
            setState({
              phase: 'idle',
              uid,
              email,
              error: null,
              localSummary: null,
              cloudSummary: null,
            })
            engine.start(uid)
            return
          }

          // (c) Both have data -> prompt user with 3 choices
          await showChoice(uid, email, cloudDocs, token)
        })
      } catch (error) {
        if (token !== authToken) return
        const message = error instanceof Error ? error.message : String(error)
        const offline = !isOnline() || message.toLowerCase().includes('offline')
        setSyncStatusPatch({
          status: offline ? 'offline' : 'error',
          error: offline ? null : message,
        })
        setState({
          phase: 'error',
          uid,
          email,
          error: message,
          localSummary: null,
          cloudSummary: null,
        })
      }
    },

    async resolveChoice(choice: FirstSignInChoice): Promise<void> {
      const uid = state.uid
      if (!uid || state.phase !== 'choice-required' || !pendingCloudDocs || !pendingRevision) return
      const cloudDocs = pendingCloudDocs
      const revision = pendingRevision
      const token = authToken
      const engine = getEngine()
      const db = engine.getDatabase()
      const adapter = engine.getAdapter()

      setState({
        ...state,
        phase: 'applying',
        error: null,
      })

      try {
        await withFirstSignInLock(uid, token, async () => {
          if (choice !== 'merge') {
            const latest = await adapter.fetchAllCloudDocs(uid)
            if (token !== authToken) return
            if (!deepEqualSyncValue(cloudDocs, latest)) {
              await showChoice(uid, state.email, latest, token, true)
              return
            }
          }
          const current = await readLocalSnapshot(db)
          const onboarded = await getSyncMetaForDb(db, 'onboardedUserId')
          if (token !== authToken) return
          if (onboarded || current.revision !== revision) throw new SignInDataChanged()
          if (choice === 'merge') {
            const deviceId = await getOrCreateSyncDeviceIdForDb(db)
            await markExistingRowsDirtyPreservingTimestamps(db, nowMs(), {
              resetBaseVersion: true,
            })
            const result = await applyRemoteChanges(db, cloudDocs, {
              localDeviceId: deviceId,
              nowMs: nowMs(),
              isDefaultPlanner: isLocalDatasetDefaultOrEmpty,
            })
            if (token !== authToken) return
            if (result.rolledBack) throw new Error(result.error ?? t('error.conflict'))
            await setSyncMetaForDb(db, 'userId', uid)
            await setSyncMetaForDb(db, 'onboardedUserId', uid)
            deps.onDataReplaced?.()
            setState({ ...INITIAL_STATE, uid, email: state.email })
            engine.start(uid)
            return
          }

          if (choice === 'replace-device') {
            await replaceDeviceWithCloudData(db, cloudDocs, uid, {
              nowMs: nowMs(),
              expectedRevision: revision,
              keepRecovery: true,
              stillActive: () => token === authToken,
            })
            if (token !== authToken) return
            deps.onDataReplaced?.()
            setState({ ...INITIAL_STATE, uid, email: state.email })
            engine.start(uid)
            return
          }

          await withDbWriteLock(db.name, async () => {
            const deviceId = await getOrCreateSyncDeviceIdForDb(db)
            const changes = await db.transaction('rw', db.tables, async () => {
              const data = await readDataset(db)
              const { revision: currentRevision, assistant } = await inspectLocalData(db, data)
              if (currentRevision !== revision || token !== authToken) throw new SignInDataChanged()
              const writes = replacementWrites({ ...validateDataset(data), ...assistant }, cloudDocs, deviceId, nowMs())
              if (writes.length) {
                const recovery = cloudRecovery(cloudDocs, data)
                await db.syncMeta.put({ key: 'recoveryBeforeReplace', value: recovery })
              }
              return writes
            })
            if (token !== authToken) return
            try {
              await adapter.replaceCloudAtomically(uid, changes, () => token === authToken)
            } catch (error) {
              if (error instanceof ReplacementConflict) {
                const latest = await adapter.fetchAllCloudDocs(uid)
                if (token === authToken) pendingCloudDocs = latest
                throw new SignInDataChanged()
              }
              throw new Error(t('sync.replaceFailed'), { cause: error })
            }
            if (token !== authToken) return
            await db.transaction('rw', db.tables, async () => {
              const latest = await inspectLocalData(db, await readDataset(db))
              if (token !== authToken || latest.revision !== revision) throw new SignInDataChanged()
              // Rebuild the sync baseline from confirmed server snapshots. No
              // second upload and no interval with an empty cloud collection.
              await db.syncRows.clear()
              for (const table of SYNC_TABLE_NAMES) {
                await db.syncMeta.put({ key: `lastPulledAt:${table}`, value: null })
              }
              await db.syncMeta.put({ key: 'lastSyncedAt', value: nowMs() })
              await db.syncMeta.put({ key: 'userId', value: uid })
              await db.syncMeta.put({ key: 'onboardedUserId', value: uid })
              await db.syncConflicts.clear()
            })
          })
          await refreshSyncCounts(db)
          if (token !== authToken) return
          setState({ ...INITIAL_STATE, uid, email: state.email })
          engine.start(uid)
        })
      } catch (error) {
        if (token !== authToken) return
        if (error instanceof SignInDataChanged && pendingCloudDocs) {
          await showChoice(uid, state.email, pendingCloudDocs, token, true)
          return
        }
        const message = error instanceof Error ? error.message : String(error)
        setSyncStatusPatch({
          status: isOnline() ? 'error' : 'offline',
          error: message,
        })
        setState({
          ...state,
          phase: 'choice-required',
          error: message,
        })
      }
    },
  }
}

let defaultCoordinator: AuthSyncCoordinator | null = null
let defaultAuthBound = false

export function getFirstSignInCoordinator(): AuthSyncCoordinator {
  if (!defaultCoordinator) {
    defaultCoordinator = createAuthSyncCoordinator()
  }
  return defaultCoordinator
}

export function getFirstSignInState(): FirstSignInState {
  return getFirstSignInCoordinator().getState()
}

export function subscribeFirstSignIn(listener: () => void): () => void {
  return getFirstSignInCoordinator().subscribe(listener)
}

export function useFirstSignInState(): FirstSignInState {
  const coordinator = getFirstSignInCoordinator()
  return useSyncExternalStore(
    listener => coordinator.subscribe(listener),
    () => coordinator.getState(),
    () => coordinator.getState(),
  )
}

export async function resolveFirstSignInChoice(choice: FirstSignInChoice): Promise<void> {
  await getFirstSignInCoordinator().resolveChoice(choice)
}

export function bindAuthSync(
  auth: Auth = firebaseAuth,
  coordinator: AuthSyncCoordinator = getFirstSignInCoordinator(),
): () => void {
  if (defaultAuthBound && auth === firebaseAuth && coordinator === defaultCoordinator) {
    return () => {}
  }
  if (auth === firebaseAuth && coordinator === defaultCoordinator) {
    defaultAuthBound = true
  }

  let unsubOnline: () => void = () => {}
  if (typeof window !== 'undefined') {
    const syncNetworkStatus = () => {
      const online = navigator.onLine !== false
      const engine = getSyncEngine()
      if (engine.isRunning) {
        engine.notifyOnlineChange()
      } else {
        setSyncStatusPatch({
          status: online ? 'idle' : 'offline',
        })
      }
    }
    syncNetworkStatus()
    window.addEventListener('online', syncNetworkStatus)
    window.addEventListener('offline', syncNetworkStatus)
    unsubOnline = () => {
      window.removeEventListener('online', syncNetworkStatus)
      window.removeEventListener('offline', syncNetworkStatus)
    }
  }

  const unsubAuth = onAuthStateChanged(auth, user => {
    void coordinator.onAuthUserChanged(user)
  })

  return () => {
    unsubOnline()
    unsubAuth()
  }
}

export type _UnusedSettingsSyncKeyRef = typeof SETTINGS_SYNC_KEY
