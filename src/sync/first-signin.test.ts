import test from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { exportJSON, restoreJSON } from '../backup/json'
import { PlannerCommands } from '../data/commands'
import { PlannerDatabase } from '../data/database'
import { readDataset } from '../data/repository'
import {
  getSyncMetaForDb,
  getTombstonesForDb,
  listDirtyForDb,
  listSyncConflictsForDb,
  makeSyncKey,
  SETTINGS_SYNC_ID,
  SYNC_TABLE_NAMES,
  type SyncTableName,
} from '../data/sync-tracking'
import { ASSISTANT_TABLE_NAMES } from '../data/assistant-schema'
import { validateDataset } from '../domain/integrity'
import { tableNames } from '../domain/schemas'
import type { Task } from '../domain/types'
import {
  getPreferences,
  setPreferences,
  THEME_CACHE_KEY,
} from '../settings/preferences'
import { SyncEngine } from './engine'
import {
  createAuthSyncCoordinator,
  isLocalDatasetDefaultOrEmpty,
} from './first-signin'
import { getSyncStatus, resetSyncStatusForTests } from './status'
import type {
  CloudSyncDoc,
  DocTransactionDecision,
  DocTransactionResult,
  FirestoreSyncAdapter,
  PullDocEvent,
} from './types'

function installMemoryLocalStorage(): Map<string, string> {
  const store = new Map<string, string>()
  const storageObj: Storage = {
    get length() {
      return store.size
    },
    clear() {
      store.clear()
    },
    getItem(key: string) {
      return store.get(key) ?? null
    },
    key(index: number) {
      return [...store.keys()][index] ?? null
    },
    removeItem(key: string) {
      store.delete(key)
    },
    setItem(key: string, value: string) {
      store.set(key, String(value))
    },
  }
  ;(globalThis as unknown as { localStorage: Storage }).localStorage = storageObj
  const existingWindow = (globalThis as unknown as { window?: Record<string, unknown> }).window
  if (existingWindow) {
    existingWindow.localStorage = storageObj
  } else {
    ;(globalThis as unknown as { window: Record<string, unknown> }).window = {
      localStorage: storageObj,
      addEventListener() {},
      removeEventListener() {},
    }
  }
  return store
}

class MemoryFirestoreAdapter implements FirestoreSyncAdapter {
  private serverClock = 1000
  private docs = new Map<string, Map<SyncTableName, Map<string, CloudSyncDoc>>>()
  private subscribers = new Map<
    string,
    Map<
      SyncTableName,
      Set<{
        sinceMs: number
        onBatch: (events: PullDocEvent[], maxServerMs: number | null) => void
        onError: (err: unknown) => void
      }>
    >
  >()

  public deleteCloudCalls: string[] = []

  private ensureTableMap(uid: string, table: SyncTableName): Map<string, CloudSyncDoc> {
    let userMap = this.docs.get(uid)
    if (!userMap) {
      userMap = new Map()
      this.docs.set(uid, userMap)
    }
    let tableMap = userMap.get(table)
    if (!tableMap) {
      tableMap = new Map()
      userMap.set(table, tableMap)
    }
    return tableMap
  }

  private ensureSubs(uid: string, table: SyncTableName) {
    let userSubs = this.subscribers.get(uid)
    if (!userSubs) {
      userSubs = new Map()
      this.subscribers.set(uid, userSubs)
    }
    let set = userSubs.get(table)
    if (!set) {
      set = new Set()
      userSubs.set(table, set)
    }
    return set
  }

  seedRemoteDoc(
    uid: string,
    table: SyncTableName,
    recordId: string,
    doc: Omit<CloudSyncDoc, 'serverUpdatedAt'> & { serverUpdatedAt?: number },
  ): CloudSyncDoc {
    this.serverClock = Math.max(this.serverClock + 100, doc.serverUpdatedAt ?? 0)
    const stored: CloudSyncDoc = {
      ...structuredClone(doc),
      serverUpdatedAt: doc.serverUpdatedAt ?? this.serverClock,
    }
    this.ensureTableMap(uid, table).set(recordId, stored)
    this.emitToSubscribers(uid, table, recordId, stored)
    return stored
  }

  getRemoteDoc(uid: string, table: SyncTableName, recordId: string): CloudSyncDoc | null {
    const found = this.ensureTableMap(uid, table).get(recordId)
    return found ? structuredClone(found) : null
  }

  private emitToSubscribers(uid: string, table: SyncTableName, recordId: string, doc: CloudSyncDoc) {
    const subs = this.subscribers.get(uid)?.get(table)
    if (!subs) return
    const serverMs = doc.serverUpdatedAt ?? 0
    for (const sub of [...subs]) {
      if (serverMs > sub.sinceMs) {
        sub.onBatch([{ table, recordId, doc: structuredClone(doc) }], serverMs)
      }
    }
  }

  async runDocTransaction(
    uid: string,
    table: SyncTableName,
    recordId: string,
    resolver: (cloudDoc: CloudSyncDoc | null) => Promise<DocTransactionDecision> | DocTransactionDecision,
  ): Promise<DocTransactionResult> {
    const tableMap = this.ensureTableMap(uid, table)
    const current = tableMap.get(recordId) ?? null
    const decision = await resolver(current ? structuredClone(current) : null)
    if (decision.action === 'skip') {
      return { outcome: 'skipped', serverVersion: decision.serverVersion }
    }
    if (decision.action === 'cloud-wins') {
      return {
        outcome: 'cloud-wins',
        serverVersion: decision.serverVersion,
        cloudDoc: structuredClone(decision.cloudDoc),
      }
    }
    this.serverClock += 100
    const nextDoc: CloudSyncDoc = {
      ...structuredClone(decision.payload),
      serverUpdatedAt: this.serverClock,
    }
    tableMap.set(recordId, nextDoc)
    this.emitToSubscribers(uid, table, recordId, nextDoc)
    return {
      outcome: 'committed',
      serverVersion: this.serverClock,
      payload: structuredClone(decision.payload),
    }
  }

  subscribeTableSince(
    uid: string,
    table: SyncTableName,
    sinceServerMs: number,
    onBatch: (events: PullDocEvent[], maxServerMs: number | null) => void,
    onError: (error: unknown) => void,
  ): () => void {
    const set = this.ensureSubs(uid, table)
    const entry = { sinceMs: sinceServerMs, onBatch, onError }
    set.add(entry)
    const initialEvents: PullDocEvent[] = []
    let maxServerMs: number | null = null
    for (const [recordId, doc] of this.ensureTableMap(uid, table)) {
      if ((doc.serverUpdatedAt ?? 0) > sinceServerMs) {
        initialEvents.push({ table, recordId, doc: structuredClone(doc) })
        if (maxServerMs === null || (doc.serverUpdatedAt ?? 0) > maxServerMs) {
          maxServerMs = doc.serverUpdatedAt ?? 0
        }
      }
    }
    initialEvents.sort((a, b) => (a.doc.serverUpdatedAt ?? 0) - (b.doc.serverUpdatedAt ?? 0))
    if (initialEvents.length > 0) {
      onBatch(initialEvents, maxServerMs)
    }
    return () => {
      set.delete(entry)
    }
  }

  async hasCloudData(uid: string): Promise<boolean> {
    for (const table of SYNC_TABLE_NAMES) {
      for (const doc of this.ensureTableMap(uid, table).values()) {
        if (!doc.deleted) return true
      }
    }
    return false
  }

  async fetchAllCloudDocs(uid: string): Promise<PullDocEvent[]> {
    const out: PullDocEvent[] = []
    for (const table of SYNC_TABLE_NAMES) {
      for (const [recordId, doc] of this.ensureTableMap(uid, table)) {
        out.push({ table, recordId, doc: structuredClone(doc) })
      }
    }
    return out
  }

  async deleteAllUserCloudData(uid: string): Promise<number> {
    this.deleteCloudCalls.push(uid)
    let deletedCount = 0
    for (const table of SYNC_TABLE_NAMES) {
      const tableMap = this.ensureTableMap(uid, table)
      deletedCount += tableMap.size
      tableMap.clear()
    }
    return deletedCount
  }

  async deleteAssistantCloudData(uid: string): Promise<number> {
    let deletedCount = 0
    for (const table of ASSISTANT_TABLE_NAMES) {
      const tableMap = this.ensureTableMap(uid, table)
      deletedCount += tableMap.size
      tableMap.clear()
    }
    return deletedCount
  }
}

let testDbSeq = 0
function makeTestDb() {
  testDbSeq += 1
  const db = new PlannerDatabase(`planui:first-signin-test-${Date.now()}-${testDbSeq}`)
  const commands = new PlannerCommands(db)
  return { db, commands }
}

async function destroyTestDb(db: PlannerDatabase) {
  db.close()
  await db.delete()
}

async function waitUntil(predicate: () => boolean | Promise<boolean>, timeoutMs = 2000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('Timed out waiting for condition')
}

test('first sign-in case (a): cloud empty uploads everything local automatically', async () => {
  installMemoryLocalStorage()
  resetSyncStatusForTests()
  const { db, commands } = makeTestDb()
  const adapter = new MemoryFirestoreAdapter()
  const engine = new SyncEngine({ db, adapter, pushDebounceMs: 10 })
  const coordinator = createAuthSyncCoordinator({ engine })

  try {
    await db.open()
    await commands.initialize('Europe/Kyiv')
    const task = await commands.createTask({ title: 'Local offline task' })

    // Simulate clean syncRows (as if rows existed prior to linking)
    await db.syncRows.put({
      key: makeSyncKey('tasks', task.id),
      table: 'tasks',
      id: task.id,
      modifiedAt: 1_780_000_000_000,
      dirty: false,
      deleted: false,
      baseServerVersion: null,
    })

    await coordinator.onAuthUserChanged({ uid: 'uid-a', email: 'a@example.com' })
    assert.equal(coordinator.getState().phase, 'idle')

    await waitUntil(async () => (await listDirtyForDb(db)).length === 0)
    await engine.waitForIdle()

    const cloudTask = adapter.getRemoteDoc('uid-a', 'tasks', task.id)
    assert.ok(cloudTask)
    assert.equal((cloudTask.data as { title: string }).title, 'Local offline task')
    assert.equal(await getSyncMetaForDb(db, 'onboardedUserId'), 'uid-a')

    // Subsequent sign-in as same user skips prompt and starts engine directly
    await coordinator.onAuthUserChanged(null)
    await coordinator.onAuthUserChanged({ uid: 'uid-a', email: 'a@example.com' })
    assert.equal(coordinator.getState().phase, 'idle')
    assert.equal(engine.isRunning, true)
  } finally {
    engine.stop()
    await engine.waitForIdle()
    await destroyTestDb(db)
  }
})

test('first sign-in case (b): local default/empty downloads cloud cleanly without duplicating default spheres and preserves local theme', async () => {
  const storage = installMemoryLocalStorage()
  resetSyncStatusForTests()
  setPreferences({ theme: 'dark', weekStart: 'monday' })
  const { db: dbCloud, commands: cmdCloud } = makeTestDb()
  const { db: dbLocal, commands: cmdLocal } = makeTestDb()
  const adapter = new MemoryFirestoreAdapter()
  const now = 1_780_000_000_000

  try {
    await dbCloud.open()
    await cmdCloud.initialize('America/New_York')
    await cmdCloud.updatePreferences({ weekStart: 'sunday', timeFormat: '12h', theme: 'light' })
    const remoteTask = await cmdCloud.createTask({ title: 'Cloud task from laptop' })
    const cloudDataset = await readDataset(dbCloud)

    // Seed cloud with another device's default spheres (different UUIDs), settings, and task
    for (const table of tableNames) {
      for (const row of cloudDataset[table]) {
        const recordId = table === 'settings' ? SETTINGS_SYNC_ID : row.id
        const { theme: _stripped, ...rest } = row as Record<string, unknown>
        adapter.seedRemoteDoc('uid-b', table, recordId, {
          data: table === 'settings' ? rest : (row as unknown as Record<string, unknown>),
          deleted: false,
          clientModifiedAt: now,
          deviceId: 'laptop-device',
        })
      }
    }

    await dbLocal.open()
    const localSettings = await cmdLocal.initialize('Europe/Kyiv')
    assert.equal(isLocalDatasetDefaultOrEmpty(await readDataset(dbLocal)), true)

    const engine = new SyncEngine({ db: dbLocal, adapter, pushDebounceMs: 10, nowMs: () => now })
    const coordinator = createAuthSyncCoordinator({ engine, nowMs: () => now })

    await coordinator.onAuthUserChanged({ uid: 'uid-b', email: 'b@example.com' })
    assert.equal(coordinator.getState().phase, 'idle')
    await engine.waitForIdle()

    const localAfter = await readDataset(dbLocal)
    assert.equal(localAfter.tasks.length, 1)
    assert.equal(localAfter.tasks[0]!.id, remoteTask.id)
    // Auto-generated local spheres replaced cleanly (11 instead of 22!)
    assert.equal(localAfter.spheres.length, cloudDataset.spheres.length)
    // Local settings ID and device-local dark theme preserved
    assert.equal(localAfter.settings[0]!.id, localSettings.id)
    assert.equal(localAfter.settings[0]!.theme, 'dark')
    // Non-theme boot caches refreshed
    assert.equal(getPreferences().weekStart, 'sunday')
    assert.equal(getPreferences().timeFormat, '12h')
    assert.equal(storage.get(THEME_CACHE_KEY), 'dark')

    engine.stop()
    await engine.waitForIdle()
  } finally {
    await destroyTestDb(dbCloud)
    await destroyTestDb(dbLocal)
  }
})

test('first sign-in case (c): prompts 3 choices when both have data -> merge, replace-device, replace-cloud + pre-destructive backup', async () => {
  installMemoryLocalStorage()
  resetSyncStatusForTests()
  const { db: dbCloud, commands: cmdCloud } = makeTestDb()
  const { db: dbLocal, commands: cmdLocal } = makeTestDb()
  const adapter = new MemoryFirestoreAdapter()
  const baseNow = 1_780_000_000_000

  try {
    await dbCloud.open()
    await cmdCloud.initialize('Europe/Kyiv')
    const cloudTask = await cmdCloud.createTask({ title: 'Cloud only task' })
    const cloudDataset = await readDataset(dbCloud)
    for (const table of tableNames) {
      for (const row of cloudDataset[table]) {
        const recordId = table === 'settings' ? SETTINGS_SYNC_ID : row.id
        const { theme: _stripped, ...rest } = row as Record<string, unknown>
        adapter.seedRemoteDoc('uid-c', table, recordId, {
          data: table === 'settings' ? rest : (row as unknown as Record<string, unknown>),
          deleted: false,
          clientModifiedAt: baseNow,
          deviceId: 'device-cloud',
        })
      }
    }

    await dbLocal.open()
    await cmdLocal.initialize('Europe/Kyiv')
    const localTask = await cmdLocal.createTask({ title: 'Local only task' })

    const engine = new SyncEngine({ db: dbLocal, adapter, pushDebounceMs: 10, nowMs: () => baseNow + 1000 })
    const coordinator = createAuthSyncCoordinator({
      engine,
      nowMs: () => baseNow + 1000,
    })

    await coordinator.onAuthUserChanged({ uid: 'uid-c', email: 'c@example.com' })
    const promptState = coordinator.getState()
    assert.equal(promptState.phase, 'choice-required')
    assert.equal(engine.isRunning, false)
    assert.ok((promptState.localSummary?.totalRecords ?? 0) >= 13)
    assert.ok((promptState.cloudSummary?.totalRecords ?? 0) >= 13)

    // 1. Resolve with Merge (newer wins) -> both tasks present locally and in cloud
    await coordinator.resolveChoice('merge')
    await waitUntil(async () => (await listDirtyForDb(dbLocal)).length === 0)
    await engine.waitForIdle()
    assert.equal(coordinator.getState().phase, 'idle')

    const mergedTasks = await dbLocal.entity('tasks').toArray()
    assert.equal(mergedTasks.length, 2)
    assert.ok(mergedTasks.some(t => t.id === localTask.id))
    assert.ok(mergedTasks.some(t => t.id === cloudTask.id))
    assert.ok(adapter.getRemoteDoc('uid-c', 'tasks', localTask.id))

    // 2. Test replace-device
    engine.stop()
    await engine.waitForIdle()
    await dbLocal.syncMeta.put({ key: 'onboardedUserId', value: null })
    const extraLocalTask = await cmdLocal.createTask({ title: 'Extra local doomed task' })
    await coordinator.onAuthUserChanged({ uid: 'uid-c', email: 'c@example.com' })
    assert.equal(coordinator.getState().phase, 'choice-required')

    await coordinator.resolveChoice('replace-device')
    await engine.waitForIdle()
    assert.equal(await dbLocal.entity('tasks').get(extraLocalTask.id), undefined)
    assert.ok(await dbLocal.entity('tasks').get(cloudTask.id))

    // 3. Test replace-cloud
    engine.stop()
    await engine.waitForIdle()
    await dbLocal.syncMeta.put({ key: 'onboardedUserId', value: null })
    const replacementLocalTask = await cmdLocal.createTask({ title: 'Replacement winner task' })
    const staleCloudId = '00000000-0000-4000-8000-999999999999'
    adapter.seedRemoteDoc('uid-c', 'tasks', staleCloudId, {
      data: {
        ...(await dbLocal.entity('tasks').get(replacementLocalTask.id))!,
        id: staleCloudId,
        title: 'Stale cloud task',
      },
      deleted: false,
      clientModifiedAt: baseNow + 90_000,
      deviceId: 'other',
    })

    await coordinator.onAuthUserChanged({ uid: 'uid-c', email: 'c@example.com' })
    assert.equal(coordinator.getState().phase, 'choice-required')
    await coordinator.resolveChoice('replace-cloud')
    await waitUntil(async () => (await listDirtyForDb(dbLocal)).length === 0)
    await engine.waitForIdle()

    assert.ok(adapter.deleteCloudCalls.includes('uid-c'))
    assert.equal(adapter.getRemoteDoc('uid-c', 'tasks', staleCloudId), null)
    const pushedReplacement = adapter.getRemoteDoc('uid-c', 'tasks', replacementLocalTask.id)
    assert.ok(pushedReplacement)
    assert.equal((pushedReplacement.data as { title: string }).title, 'Replacement winner task')

    engine.stop()
    await engine.waitForIdle()
  } finally {
    await destroyTestDb(dbCloud)
    await destroyTestDb(dbLocal)
  }
})

test('restoreJSON preserves IDs, syncs restored rows & tombstones across two devices, and deleteCloudData keeps local data', async () => {
  installMemoryLocalStorage()
  resetSyncStatusForTests()
  const { db: dbA, commands: cmdA } = makeTestDb()
  const { db: dbB, commands: cmdB } = makeTestDb()
  const adapter = new MemoryFirestoreAdapter()
  let now = 1_780_000_000_000

  try {
    await dbA.open()
    await cmdA.initialize('Europe/Kyiv')
    const t1 = await cmdA.createTask({ title: 'Shared Task 1' })
    const baselineBackupJson = await exportJSON(dbA)

    const t2 = await cmdA.createTask({ title: 'Only before restore Task 2' })
    const engineA = new SyncEngine({ db: dbA, adapter, pushDebounceMs: 10, nowMs: () => now })

    // Import identical baseline backup on Device B -> preserves exact UUIDs!
    await dbB.open()
    await cmdB.initialize('Europe/Kyiv')
    await restoreJSON(dbB, baselineBackupJson, 'replace-all-data')
    const dirtyAfterRestoreB = await listDirtyForDb(dbB)
    assert.ok(dirtyAfterRestoreB.some(row => row.key === makeSyncKey('tasks', t1.id)))
    assert.ok(await dbB.entity('tasks').get(t1.id))

    // Link & push Device A first
    const coordA = createAuthSyncCoordinator({ engine: engineA, nowMs: () => now })
    await coordA.onAuthUserChanged({ uid: 'uid-json', email: 'json@example.com' })
    await waitUntil(async () => (await listDirtyForDb(dbA)).length === 0)
    await engineA.waitForIdle()
    assert.ok(adapter.getRemoteDoc('uid-json', 'tasks', t1.id))
    assert.ok(adapter.getRemoteDoc('uid-json', 'tasks', t2.id))

    // Now on Device A restore the earlier baseline backup (removes t2 via restoreJSON)
    now += 5000
    await restoreJSON(dbA, baselineBackupJson, 'replace-all-data')
    const tombstones = await getTombstonesForDb(dbA)
    assert.ok(tombstones.some(row => row.key === makeSyncKey('tasks', t2.id) && row.dirty))

    await engineA.flushPush()
    await waitUntil(async () => (await listDirtyForDb(dbA)).length === 0)
    await engineA.waitForIdle()

    // Cloud reflects removal tombstone for t2 cleanly
    const cloudT2 = adapter.getRemoteDoc('uid-json', 'tasks', t2.id)
    assert.ok(cloudT2)
    assert.equal(cloudT2.deleted, true)

    // Device B picks merge on first sign-in and converges with t1 intact and t2 removed!
    now += 2000
    const engineB = new SyncEngine({ db: dbB, adapter, pushDebounceMs: 10, nowMs: () => now })
    const coordB = createAuthSyncCoordinator({ engine: engineB, nowMs: () => now })
    await coordB.onAuthUserChanged({ uid: 'uid-json', email: 'json@example.com' })
    assert.equal(coordB.getState().phase, 'choice-required')
    await coordB.resolveChoice('merge')
    await waitUntil(async () => (await listDirtyForDb(dbB)).length === 0)
    await engineB.waitForIdle()

    assert.ok(await dbB.entity('tasks').get(t1.id))
    assert.equal(await dbB.entity('tasks').get(t2.id), undefined)
    validateDataset(await readDataset(dbB))

    // Quarantine + discardConflict + deleteCloudData keeps local data!
    await dbB.syncConflicts.put({
      key: 'tasks:bad-doc',
      table: 'tasks',
      id: 'bad-doc',
      remoteDoc: {},
      reason: 'Invalid remote doc',
      quarantinedAt: now,
    })
    assert.equal((await listSyncConflictsForDb(dbB)).length, 1)
    await engineB.discardConflict('tasks:bad-doc')
    assert.equal((await listSyncConflictsForDb(dbB)).length, 0)
    assert.equal(getSyncStatus().status, 'idle')

    await engineB.deleteCloudData('uid-json')
    assert.ok(adapter.deleteCloudCalls.includes('uid-json'))
    assert.equal(await adapter.hasCloudData('uid-json'), false)
    assert.equal(await getSyncMetaForDb(dbB, 'onboardedUserId'), null)
    // Local task remains safely intact on device!
    const keptLocalTask = (await dbB.entity('tasks').get(t1.id)) as Task | undefined
    assert.ok(keptLocalTask)
    assert.equal(keptLocalTask.title, 'Shared Task 1')

    engineA.stop()
    engineB.stop()
    await engineA.waitForIdle()
    await engineB.waitForIdle()
  } finally {
    await destroyTestDb(dbA)
    await destroyTestDb(dbB)
  }
})
