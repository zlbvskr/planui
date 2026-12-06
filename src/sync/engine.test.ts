import test from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { PlannerDatabase } from '../data/database'
import { PlannerCommands } from '../data/commands'
import { getDbSyncState } from '../data/coordination'
import {
  getLastPulledAtForDb,
  getOrCreateSyncDeviceIdForDb,
  getSyncMetaForDb,
  listDirtyForDb,
  makeSyncKey,
  runWithoutTracking,
  setSyncMetaForDb,
  SETTINGS_SYNC_ID,
  SYNC_TABLE_NAMES,
  type SyncTableName,
} from '../data/sync-tracking'
import { ASSISTANT_TABLE_NAMES } from '../data/assistant-schema'
import { readDataset } from '../data/repository'
import { getLocale } from '../i18n'
import { tableNames } from '../domain/schemas'
import type { Task } from '../domain/types'
import {
  CURRENCY_CACHE_KEY,
  getPreferences,
  setPreferences,
  THEME_CACHE_KEY,
  TIME_FORMAT_CACHE_KEY,
  WEEK_START_CACHE_KEY,
} from '../settings/preferences'
import { applyRemoteChanges } from './apply-remote'
import { SyncEngine } from './engine'
import { getSyncStatus, resetSyncStatusForTests } from './status'
import {
  SYNC_TOMBSTONE_RETENTION_MS,
  type CloudSyncDoc,
  type DocTransactionDecision,
  type DocTransactionResult,
  type FirestoreSyncAdapter,
  type PullDocEvent,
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

class FakeFirestoreAdapter implements FirestoreSyncAdapter {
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

  public writeCount = 0
  public transactionCount = 0
  public failNextTransactions = 0
  public subscribedTables = new Set<string>()
  public activeSubscriberCount = 0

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
    const serverUpdatedAt = doc.serverUpdatedAt ?? this.serverClock
    const stored: CloudSyncDoc = {
      ...structuredClone(doc),
      serverUpdatedAt,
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
    this.transactionCount += 1
    if (this.failNextTransactions > 0) {
      this.failNextTransactions -= 1
      throw new Error('Simulated Firestore transient error')
    }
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
    this.writeCount += 1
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
    this.subscribedTables.add(`${uid}:${table}`)
    const set = this.ensureSubs(uid, table)
    const entry = { sinceMs: sinceServerMs, onBatch, onError }
    set.add(entry)
    this.activeSubscriberCount += 1

    // Deliver initial docs strictly matching serverUpdatedAt > sinceServerMs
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
      if (set.delete(entry)) {
        this.activeSubscriberCount -= 1
      }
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
  const db = new PlannerDatabase(`planui:sync-engine-test-${Date.now()}-${testDbSeq}`)
  const commands = new PlannerCommands(db)
  return { db, commands }
}

async function destroyTestDb(db: PlannerDatabase) {
  db.close()
  await db.delete()
}

function makeUuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
}

async function waitUntil(predicate: () => boolean | Promise<boolean>, timeoutMs = 2000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('Timed out waiting for condition')
}

test('push -> echo loop protection -> skip unchanged writes & debounce coalescing', async () => {
  installMemoryLocalStorage()
  resetSyncStatusForTests()
  const { db, commands } = makeTestDb()
  const adapter = new FakeFirestoreAdapter()
  let now = 1_780_000_000_000
  const engine = new SyncEngine({
    db,
    adapter,
    pushDebounceMs: 25,
    nowMs: () => now,
  })

  try {
    await db.open()
    await commands.initialize('Europe/Kyiv')
    const task = await commands.createTask({ title: 'First version' })

    // Coalesce multiple rapid edits within debounce window
    now += 10
    await commands.editTask(task.id, { title: 'Second version' })
    now += 10
    await commands.editTask(task.id, { title: 'Third coalesced version' })

    engine.start('uid-loop')
    await waitUntil(async () => (await listDirtyForDb(db)).length === 0)
    await engine.waitForIdle()

    const writesAfterPush = adapter.writeCount
    assert.ok(writesAfterPush >= 2)

    const remoteTask = adapter.getRemoteDoc('uid-loop', 'tasks', task.id)
    assert.ok(remoteTask)
    assert.equal(remoteTask.deleted, false)
    assert.equal((remoteTask.data as { title: string }).title, 'Third coalesced version')

    // Local syncRow must be clean (echo from same deviceId must NOT re-dirty)
    const syncRow = await db.syncRows.get(makeSyncKey('tasks', task.id))
    assert.ok(syncRow)
    assert.equal(syncRow.dirty, false)
    assert.equal(syncRow.baseServerVersion, remoteTask.serverUpdatedAt)

    // Pushing again or receiving an unchanged dirty mark skips Firestore write
    await db.syncRows.put({ ...syncRow, dirty: true })
    await engine.flushPush()
    await engine.waitForIdle()
    assert.equal(adapter.writeCount, writesAfterPush)
    assert.equal(getSyncStatus().status, 'idle')
    assert.equal(getSyncStatus().pendingCount, 0)

    // Sign-out stops listeners without deleting local data
    engine.stop()
    await engine.waitForIdle()
    assert.equal(adapter.activeSubscriberCount, 0)
    assert.ok(await db.entity('tasks').get(task.id))
  } finally {
    engine.stop()
    await engine.waitForIdle()
    await destroyTestDb(db)
  }
})

test('conflict resolution: clientModifiedAt, deviceId tie-break, clock skew clamp, and tasks.completionHistory union merge', async () => {
  installMemoryLocalStorage()
  resetSyncStatusForTests()
  const { db, commands } = makeTestDb()
  const adapter = new FakeFirestoreAdapter()
  let now = 1_780_000_000_000

  try {
    await db.open()
    await commands.initialize('Europe/Kyiv')
    await setSyncMetaForDb(db, 'deviceId', 'device-B')
    const taskCloudWins = await commands.createTask({ title: 'Local older' })
    const taskTieBreak = await commands.createTask({ title: 'Local tie title' })
    const taskHistory = await commands.createTask({ title: 'History task' })
    const taskSkew = await commands.createTask({ title: 'Clock skewed local' })

    const tsBase = '2026-12-01T10:00:00.000000000Z'
    const c1 = '2026-12-01T11:00:00.000000000Z'
    const r1 = '2026-12-01T12:00:00.000000000Z'
    const c2 = '2026-12-02T11:00:00.000000000Z'
    const r2 = '2026-12-02T12:00:00.000000000Z'

    // Put distinct completionHistory on local taskHistory without tracking suppression (marks dirty cleanly)
    const localHistoryRow = (await db.entity('tasks').get(taskHistory.id))!
    await db.transaction('rw', [db.entity('tasks'), db.syncRows], async () => {
      await db.entity('tasks').put({
        ...localHistoryRow,
        title: 'Local older title',
        completionHistory: [
          { completedAt: c1, restoredAt: r1, context: { projectName: null, stageName: null, folderName: null } },
        ],
      })
    })

    // Seed remote versions with different recencies
    const localOlderRow = (await db.syncRows.get(makeSyncKey('tasks', taskCloudWins.id)))!
    await db.syncRows.put({ ...localOlderRow, modifiedAt: now - 10_000 })
    adapter.seedRemoteDoc('uid-conflict', 'tasks', taskCloudWins.id, {
      data: { ...(await db.entity('tasks').get(taskCloudWins.id))!, title: 'Cloud newer' },
      deleted: false,
      clientModifiedAt: now - 1_000,
      deviceId: 'device-A',
    })

    // Tie: identical clientModifiedAt; device-C > device-B so cloud wins tie
    const tieRow = (await db.syncRows.get(makeSyncKey('tasks', taskTieBreak.id)))!
    await db.syncRows.put({ ...tieRow, modifiedAt: now })
    adapter.seedRemoteDoc('uid-conflict', 'tasks', taskTieBreak.id, {
      data: { ...(await db.entity('tasks').get(taskTieBreak.id))!, title: 'Cloud tie winner' },
      deleted: false,
      clientModifiedAt: now,
      deviceId: 'device-C',
    })

    // Cloud wins history task, but both completionHistory entries must merge as a union!
    const histSync = (await db.syncRows.get(makeSyncKey('tasks', taskHistory.id)))!
    await db.syncRows.put({ ...histSync, modifiedAt: now - 5_000 })
    adapter.seedRemoteDoc('uid-conflict', 'tasks', taskHistory.id, {
      data: {
        ...(await db.entity('tasks').get(taskHistory.id))!,
        title: 'Cloud winning title',
        createdAt: tsBase,
        updatedAt: tsBase,
        completionHistory: [
          { completedAt: c1, restoredAt: r1, context: { projectName: null, stageName: null, folderName: null } },
          { completedAt: c2, restoredAt: r2, context: { projectName: 'Work', stageName: null, folderName: null } },
        ],
      },
      deleted: false,
      clientModifiedAt: now - 1_000,
      deviceId: 'device-Z',
    })

    // Clock skew test: local claims 10 hours in future, clamped to now + 5m; cloud has now + 5m with larger deviceId
    const skewSync = (await db.syncRows.get(makeSyncKey('tasks', taskSkew.id)))!
    await db.syncRows.put({ ...skewSync, modifiedAt: now + 10 * 60 * 60 * 1000 })
    adapter.seedRemoteDoc('uid-conflict', 'tasks', taskSkew.id, {
      data: { ...(await db.entity('tasks').get(taskSkew.id))!, title: 'Clamped cloud winner' },
      deleted: false,
      clientModifiedAt: now + 5 * 60 * 1000,
      deviceId: 'device-Z',
    })

    const engine = new SyncEngine({
      db,
      adapter,
      pushDebounceMs: 10,
      nowMs: () => now,
    })
    engine.start('uid-conflict')
    await waitUntil(async () => (await listDirtyForDb(db)).length === 0)
    await engine.waitForIdle()

    assert.equal((await db.entity('tasks').get(taskCloudWins.id))?.title, 'Cloud newer')
    assert.equal((await db.entity('tasks').get(taskTieBreak.id))?.title, 'Cloud tie winner')
    assert.equal((await db.entity('tasks').get(taskSkew.id))?.title, 'Clamped cloud winner')

    const mergedTask = (await db.entity('tasks').get(taskHistory.id)) as Task
    assert.equal(mergedTask.title, 'Cloud winning title')
    assert.equal(mergedTask.completionHistory.length, 2)
    assert.equal(mergedTask.completionHistory[0]!.completedAt, c1)
    assert.equal(mergedTask.completionHistory[1]!.completedAt, c2)

    engine.stop()
    await engine.waitForIdle()
  } finally {
    await destroyTestDb(db)
  }
})

test('tombstones: push local delete, pull remote hard-delete, and purge acknowledged tombstones after 30 days', async () => {
  installMemoryLocalStorage()
  resetSyncStatusForTests()
  const { db, commands } = makeTestDb()
  const adapter = new FakeFirestoreAdapter()
  let now = 1_780_000_000_000

  try {
    await db.open()
    await commands.initialize('Europe/Kyiv')
    const taskDeleteLocal = await commands.createTask({ title: 'Delete locally' })
    const taskDeleteRemote = await commands.createTask({ title: 'Delete remotely' })
    const oldTombstoneId = makeUuid(999)

    const engine = new SyncEngine({
      db,
      adapter,
      pushDebounceMs: 10,
      nowMs: () => now,
    })

    engine.start('uid-tomb')
    await waitUntil(async () => (await listDirtyForDb(db)).length === 0)
    await engine.waitForIdle()

    // Seed an old acknowledged tombstone (>30 days old)
    await db.syncRows.put({
      key: makeSyncKey('tasks', oldTombstoneId),
      table: 'tasks',
      id: oldTombstoneId,
      modifiedAt: now - SYNC_TOMBSTONE_RETENTION_MS - 1000,
      dirty: false,
      deleted: true,
      baseServerVersion: 500,
    })

    // Local delete pushes tombstone
    await commands.deleteTask(taskDeleteLocal.id, 'delete-task')
    await engine.flushPush()
    await engine.waitForIdle()

    const cloudTombstone = adapter.getRemoteDoc('uid-tomb', 'tasks', taskDeleteLocal.id)
    assert.ok(cloudTombstone)
    assert.equal(cloudTombstone.deleted, true)
    assert.equal(cloudTombstone.data, null)

    // Old acknowledged tombstone purged after sync cycle
    assert.equal(await db.syncRows.get(makeSyncKey('tasks', oldTombstoneId)), undefined)

    // Remote tombstone arrives on live listener and hard-deletes local task
    now += 5_000
    adapter.seedRemoteDoc('uid-tomb', 'tasks', taskDeleteRemote.id, {
      data: null,
      deleted: true,
      clientModifiedAt: now,
      deviceId: 'other-device',
    })

    await waitUntil(async () => (await db.entity('tasks').get(taskDeleteRemote.id)) === undefined)
    const remoteTombSyncRow = await db.syncRows.get(makeSyncKey('tasks', taskDeleteRemote.id))
    assert.ok(remoteTombSyncRow)
    assert.equal(remoteTombSyncRow.deleted, true)
    assert.equal(remoteTombSyncRow.dirty, false)

    engine.stop()
    await engine.waitForIdle()
  } finally {
    await destroyTestDb(db)
  }
})

test('offline pause and exponential backoff retry recover cleanly once back online', async () => {
  installMemoryLocalStorage()
  resetSyncStatusForTests()
  const { db, commands } = makeTestDb()
  const adapter = new FakeFirestoreAdapter()
  let online = false

  const engine = new SyncEngine({
    db,
    adapter,
    pushDebounceMs: 10,
    backoffBaseMs: 20,
    backoffMaxMs: 100,
    isOnline: () => online,
  })

  try {
    await db.open()
    await commands.initialize('Europe/Kyiv')
    const task = await commands.createTask({ title: 'Offline created' })

    engine.start('uid-offline')
    await waitUntil(() => getSyncStatus().status === 'offline')
    assert.equal(adapter.writeCount, 0)
    assert.ok(getSyncStatus().pendingCount >= 1)

    // Come online, but first two transactions fail -> error & exponential backoff -> third succeeds
    adapter.failNextTransactions = 2
    online = true
    engine.notifyOnlineChange()

    await waitUntil(() => getSyncStatus().status === 'error')
    await waitUntil(async () => (await listDirtyForDb(db)).length === 0, 3000)
    await engine.waitForIdle()

    assert.equal(getSyncStatus().status, 'idle')
    assert.equal(getSyncStatus().error, null)
    assert.ok(adapter.getRemoteDoc('uid-offline', 'tasks', task.id))

    engine.stop()
    await engine.waitForIdle()
  } finally {
    engine.stop()
    await engine.waitForIdle()
    await destroyTestDb(db)
  }
})

test('invalid remote data is quarantined in syncConflicts with error status and advances cursor to avoid loop', async () => {
  installMemoryLocalStorage()
  resetSyncStatusForTests()
  const { db, commands } = makeTestDb()
  const adapter = new FakeFirestoreAdapter()

  try {
    await db.open()
    await commands.initialize('Europe/Kyiv')
    const validTask = await commands.createTask({ title: 'Healthy local task' })

    const badId = makeUuid(404)
    adapter.seedRemoteDoc('uid-bad', 'tasks', badId, {
      data: {
        id: badId,
        title: '', // Violates Title min(1) Zod invariant
        createdAt: 'not-a-date',
        updatedAt: 'not-a-date',
        schemaVersion: 1,
      },
      deleted: false,
      clientModifiedAt: 1_780_000_000_000,
      deviceId: 'device-bad',
      serverUpdatedAt: 2500,
    })

    const engine = new SyncEngine({
      db,
      adapter,
      pushDebounceMs: 10,
    })
    engine.start('uid-bad')
    await waitUntil(async () => (await db.syncConflicts.count()) === 1)
    await engine.waitForIdle()

    assert.equal(getSyncStatus().status, 'error')
    assert.equal(getSyncStatus().conflictCount, 1)
    assert.equal(await db.entity('tasks').get(badId), undefined)
    assert.equal((await db.entity('tasks').get(validTask.id))?.title, 'Healthy local task')

    // Cursor must advance at least past 2500 so restarting does not loop on bad doc
    assert.ok((await getLastPulledAtForDb(db, 'tasks') ?? 0) >= 2500)

    // Rollback test when post-repair validateDataset fails on corrupt local/remote combination
    const rollbackResult = await applyRemoteChanges(db, [
      {
        table: 'tasks',
        recordId: makeUuid(405),
        doc: {
          data: { id: 'mismatch-id' },
          deleted: false,
          clientModifiedAt: 1_780_000_001_000,
          deviceId: 'device-bad',
          serverUpdatedAt: 2600,
        },
      },
    ])
    assert.equal(rollbackResult.quarantinedCount, 1)
    assert.equal(await db.syncConflicts.count(), 2)

    engine.stop()
    await engine.waitForIdle()
  } finally {
    await destroyTestDb(db)
  }
})

test('repair path fixes cross-device duplicate folder goals, bumps restore epoch, and updates settings boot caches preserving local theme', async () => {
  const storageMap = installMemoryLocalStorage()
  resetSyncStatusForTests()
  const { db, commands } = makeTestDb()
  const adapter = new FakeFirestoreAdapter()
  let engine: SyncEngine | null = null

  try {
    await db.open()
    const localSettings = await commands.initialize('Europe/Kyiv')
    setPreferences({ theme: 'dark', weekStart: 'monday', currency: 'UAH', timeFormat: '24h' })
    await commands.updatePreferences({ theme: 'dark', weekStart: 'monday', currency: 'UAH', timeFormat: '24h' })

    const sphereId = (await db.entity('spheres').toArray())[0]!.id
    const folder = await commands.create('folders', { title: 'Shared Folder', color: '#3b82f6' })
    const localGoal = await commands.create('goals', { title: 'Local Goal', sphereId, folderId: folder.id, startDate: '2026-12-01' })

    // Remote device independently created another goal attached to the SAME folder with an earlier createdAt
    const remoteGoalId = makeUuid(777)
    const earlierTs = '2026-01-01T00:00:00.000000000Z'
    adapter.seedRemoteDoc('uid-repair', 'goals', remoteGoalId, {
      data: {
        id: remoteGoalId,
        title: 'Remote Earlier Goal',
        sphereId,
        folderId: folder.id,
        projectId: null,
        folderActiveOnly: false,
        finance: null,
        measure: null,
        deadline: null,
        startDate: '2026-01-01',
        completedAt: null,
        archivedAt: null,
        order: 0,
        schemaVersion: 1,
        createdAt: earlierTs,
        updatedAt: earlierTs,
      },
      deleted: false,
      clientModifiedAt: 1_780_000_005_000,
      deviceId: 'remote-device',
    })

    // Remote device sends updated settings (weekStart=sunday, currency=USD, timeFormat=12h, language=en)
    // and includes theme='light' or no theme — local 'dark' theme and local settings.id must be preserved!
    adapter.seedRemoteDoc('uid-repair', 'settings', SETTINGS_SYNC_ID, {
      data: {
        id: makeUuid(888),
        singleton: 'app',
        plannerTimeZone: 'America/New_York',
        defaultDurationMinutes: 45,
        timeStepMinutes: 15,
        language: 'en',
        weekStart: 'sunday',
        timeFormat: '12h',
        currency: 'USD',
        schemaVersion: 1,
        createdAt: earlierTs,
        updatedAt: '2026-12-03T12:00:00.000000000Z',
      },
      deleted: false,
      clientModifiedAt: Date.now() + 10_000,
      deviceId: 'remote-device',
    })

    const epochBefore = getDbSyncState(db.name).epoch

    engine = new SyncEngine({
      db,
      adapter,
      pushDebounceMs: 10,
    })
    engine.start('uid-repair')
    await waitUntil(async () => (await db.entity('goals').get(remoteGoalId)) !== undefined)
    await engine.waitForIdle()

    // Repair detached duplicate folderId on the later local goal so dataset stays valid
    const repairedLocalGoal = await db.entity('goals').get(localGoal.id)
    const keptRemoteGoal = await db.entity('goals').get(remoteGoalId)
    assert.ok(repairedLocalGoal)
    assert.ok(keptRemoteGoal)
    assert.equal(keptRemoteGoal.folderId, folder.id)
    assert.equal(repairedLocalGoal.folderId, null)

    // Epoch bumped so liveQuery / cross-tab observers refresh
    assert.ok(getDbSyncState(db.name).epoch > epochBefore)

    // Settings kept local id & local theme='dark', while updating preferences & localStorage caches
    const ds = await readDataset(db)
    assert.equal(ds.settings.length, 1)
    assert.equal(ds.settings[0]!.id, localSettings.id)
    assert.equal(ds.settings[0]!.theme, 'dark')
    assert.equal(ds.settings[0]!.weekStart, 'sunday')
    assert.equal(ds.settings[0]!.currency, 'USD')
    assert.equal(ds.settings[0]!.timeFormat, '12h')
    assert.equal(ds.settings[0]!.language, 'en')

    assert.equal(storageMap.get(WEEK_START_CACHE_KEY), 'sunday')
    assert.equal(storageMap.get(TIME_FORMAT_CACHE_KEY), '12h')
    assert.equal(storageMap.get(CURRENCY_CACHE_KEY), 'USD')
    assert.equal(storageMap.get(THEME_CACHE_KEY), 'dark')
    assert.equal(getPreferences().theme, 'dark')
    assert.equal(getLocale(), 'en')

    // Local theme stays excluded when settings syncs back
    await commands.updatePreferences({ theme: 'light', weekStart: 'saturday' })
    await engine.flushPush()
    await engine.waitForIdle()
    const pushedSettings = adapter.getRemoteDoc('uid-repair', 'settings', SETTINGS_SYNC_ID)
    assert.ok(pushedSettings?.data)
    assert.equal(Object.hasOwn(pushedSettings.data, 'theme'), false)
    assert.equal((pushedSettings.data as { weekStart: string }).weekStart, 'saturday')

    // Ensure all 16 tables subscribed cleanly
    for (const table of tableNames) {
      assert.ok(adapter.subscribedTables.has(`uid-repair:${table}`))
    }

    // Verify userId metadata persisted
    assert.equal(await getSyncMetaForDb(db, 'userId'), 'uid-repair')
    assert.ok((await getOrCreateSyncDeviceIdForDb(db)).length > 0)

    // Note runWithoutTracking leaves zero accidental dirty marks during repair
    await runWithoutTracking(async () => {
      await db.entity('folders').put(folder)
    })

    engine.stop()
    await engine.waitForIdle()
  } finally {
    engine?.stop()
    await engine?.waitForIdle()
    await destroyTestDb(db)
  }
})

test('leader election starts only the lock holder and transfers leadership on release', async () => {
  installMemoryLocalStorage()
  resetSyncStatusForTests()
  const { db: db1 } = makeTestDb()
  const { db: db2 } = makeTestDb()
  const adapter1 = new FakeFirestoreAdapter()
  const adapter2 = new FakeFirestoreAdapter()

  // Simulated exclusive lock gate
  let lockTail = Promise.resolve()
  const lockAcquirer = async (_name: string, signal: AbortSignal, cb: () => Promise<void>) => {
    const prev = lockTail
    let release!: () => void
    lockTail = new Promise<void>(resolve => {
      release = resolve
    })
    await prev
    try {
      if (!signal.aborted) {
        await cb()
      }
    } finally {
      release()
    }
  }

  const engine1 = new SyncEngine({
    db: db1,
    adapter: adapter1,
    pushDebounceMs: 10,
    acquireLeaderLock: lockAcquirer,
  })
  const engine2 = new SyncEngine({
    db: db2,
    adapter: adapter2,
    pushDebounceMs: 10,
    acquireLeaderLock: lockAcquirer,
  })

  try {
    await Promise.all([db1.open(), db2.open()])
    engine1.start('uid-leader')
    await waitUntil(() => adapter1.activeSubscriberCount === SYNC_TABLE_NAMES.length)

    // Second tab waiting behind lock must NOT attach Firestore listeners
    engine2.start('uid-leader')
    await new Promise(resolve => setTimeout(resolve, 40))
    assert.equal(adapter2.activeSubscriberCount, 0)

    // Stopping leader tab transfers lock to second tab
    engine1.stop()
    await waitUntil(() => adapter2.activeSubscriberCount === SYNC_TABLE_NAMES.length)
    assert.equal(adapter1.activeSubscriberCount, 0)
    assert.equal(adapter2.activeSubscriberCount, SYNC_TABLE_NAMES.length)

    engine2.stop()
    await Promise.all([engine1.waitForIdle(), engine2.waitForIdle()])
  } finally {
    engine1.stop()
    engine2.stop()
    await Promise.all([engine1.waitForIdle(), engine2.waitForIdle()])
    await Promise.all([destroyTestDb(db1), destroyTestDb(db2)])
  }
})

test('applyRemoteChanges deterministically breaks cross-device mission cycle without rollback and logs conflict', async () => {
  installMemoryLocalStorage()
  resetSyncStatusForTests()
  const { db, commands } = makeTestDb()

  try {
    await db.open()
    await commands.initialize('Europe/Kyiv')

    const localTask = await commands.createTask({ title: 'Local task A' })
    const remoteTaskId = makeUuid(910)
    const olderTs = '2026-12-01T09:00:00.000000000Z'
    const newerTs = '2026-12-06T09:00:00.000000000Z'

    // Seed remote task B first (older), then make localTask A depend on B while keeping A older than B's incoming cycle edit
    await applyRemoteChanges(db, [
      {
        table: 'tasks',
        recordId: remoteTaskId,
        doc: {
          data: {
            id: remoteTaskId,
            title: 'Remote task B',
            projectId: null,
            stageId: null,
            isReady: true,
            energy: null,
            dependsOnTaskIds: [],
            subtasks: [],
            state: 'open',
            readyState: 'ready',
            defaultDurationMinutes: 30,
            completedAt: null,
            completionContext: null,
            completionHistory: [],
            deadline: null,
            measure: null,
            order: 1,
            schemaVersion: 1,
            createdAt: olderTs,
            updatedAt: olderTs,
          },
          deleted: false,
          clientModifiedAt: 1_780_000_000_000,
          deviceId: 'remote-dev',
          serverUpdatedAt: 100,
        },
      },
    ])

    await commands.editTask(localTask.id, { dependsOnTaskIds: [remoteTaskId] })
    // Force localTask.updatedAt older than incoming remoteTask cycle edit so remote edge loses deterministically
    await runWithoutTracking(async () => {
      await db.entity('tasks').update(localTask.id, { createdAt: olderTs, updatedAt: olderTs })
    })

    const cycleResult = await applyRemoteChanges(db, [
      {
        table: 'tasks',
        recordId: remoteTaskId,
        doc: {
          data: {
            id: remoteTaskId,
            title: 'Remote task B',
            projectId: null,
            stageId: null,
            isReady: false,
            energy: null,
            dependsOnTaskIds: [localTask.id],
            subtasks: [],
            state: 'open',
            readyState: 'waiting',
            defaultDurationMinutes: 30,
            completedAt: null,
            completionContext: null,
            completionHistory: [],
            deadline: null,
            measure: null,
            order: 1,
            schemaVersion: 1,
            createdAt: olderTs,
            updatedAt: newerTs,
          },
          deleted: false,
          clientModifiedAt: 1_780_000_010_000,
          deviceId: 'remote-dev',
          serverUpdatedAt: 200,
        },
      },
    ])

    assert.equal(cycleResult.rolledBack, false)
    assert.ok(cycleResult.repairedCount >= 1)
    assert.equal(cycleResult.quarantinedCount, 1)

    const savedLocal = await db.entity('tasks').get(localTask.id)
    const savedRemote = await db.entity('tasks').get(remoteTaskId)
    assert.deepEqual(savedLocal?.dependsOnTaskIds, [remoteTaskId])
    assert.deepEqual(savedRemote?.dependsOnTaskIds, [])

    const conflicts = await db.syncConflicts.toArray()
    assert.equal(conflicts.length, 1)
    assert.equal(conflicts[0]?.id, remoteTaskId)
  } finally {
    await destroyTestDb(db)
  }
})
