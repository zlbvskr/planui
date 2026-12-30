import 'fake-indexeddb/auto'
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { parseBackup, readRestoreContext, restoreJSON } from '../backup/json'
import { PlannerCommands } from '../data/commands'
import { PlannerDatabase } from '../data/database'
import { makeSyncKey, SYNC_TABLE_NAMES } from '../data/sync-tracking'
import { TaskSchema } from '../domain/schemas'
import { SyncEngine } from './engine'
import { createAuthSyncCoordinator } from './first-signin'
import { stageReplacement } from './replacement'
import type { FirestoreSyncAdapter, PullDocEvent } from './types'

const user = { uid: 'test-user', email: null }
const timestamp = '2026-01-01T00:00:00Z'
const base = () => ({ id: crypto.randomUUID(), createdAt: timestamp, updatedAt: timestamp, schemaVersion: 1 as const })

// Use real planner writes and separate in-memory IndexedDB databases. Only the
// Firestore commit boundary and background subscription are simulated.
function cloudFixture() {
  const task = TaskSchema.parse({ ...base(), title: 'Previous cloud task' })
  const original: PullDocEvent = {
    table: 'tasks', recordId: task.id,
    doc: { data: task, deleted: false, clientModifiedAt: 10, serverUpdatedAt: 10, deviceId: 'other' },
  }
  let onlineRows = new Map([[makeSyncKey('tasks', task.id), original]])
  let failAtCommit = false
  const unexpected = () => assert.fail('Unexpected background sync or destructive delete')
  const adapter: FirestoreSyncAdapter = {
    hasCloudData: async () => onlineRows.size > 0,
    fetchAllCloudDocs: async () => structuredClone([...onlineRows.values()]),
    async replaceCloudAtomically(_uid, writes, active) {
      const staged = new Map(onlineRows)
      await stageReplacement(writes,
        async entry => onlineRows.get(makeSyncKey(entry.table, entry.recordId))?.doc ?? null,
        ({ table, recordId, payload }) => {
          staged.set(makeSyncKey(table, recordId), { table, recordId, doc: { ...payload, serverUpdatedAt: 20 } })
        }, active)
      if (failAtCommit) throw new Error('connection interrupted')
      onlineRows = staged
    },
    subscribeTableSince: unexpected,
    runDocTransaction: unexpected,
    deleteAllUserCloudData: unexpected,
    deleteAssistantCloudData: unexpected,
  }
  return { adapter, interrupt: (value: boolean) => { failAtCommit = value } }
}

async function device(t: TestContext, adapter: FirestoreSyncAdapter, title?: string) {
  const db = new PlannerDatabase('first-signin-' + crypto.randomUUID())
  t.after(() => db.delete())
  const commands = new PlannerCommands(db)
  await commands.initialize('UTC')
  if (title) {
    await commands.createTask({ title })
    await db.transaction('rw', [db.assistantMemory, db.syncRows], () =>
      db.assistantMemory.add({ ...base(), kind: 'note', source: 'user', text: 'Keep this note' }))
  }
  const engine = new SyncEngine({ db, adapter })
  const starts: string[] = []
  engine.start = uid => { starts.push(uid) }
  engine.stop = () => {}
  const coordinator = createAuthSyncCoordinator({ engine, isOnline: () => true })
  await coordinator.onAuthUserChanged(user)
  return { db, coordinator, starts }
}

test('interrupted replacement preserves cloud, retry publishes the full plan to a second device', async t => {
  const cloud = cloudFixture()
  const before = await cloud.adapter.fetchAllCloudDocs(user.uid)
  const { coordinator, db, starts } = await device(t, cloud.adapter, 'New task')
  assert.equal(coordinator.getState().phase, 'choice-required')
  assert.equal(coordinator.getState().localSummary?.assistantMemory, 1)
  assert.equal(coordinator.getState().cloudSummary?.tasks, 1)
  cloud.interrupt(true)
  await coordinator.resolveChoice('replace-cloud')
  assert.equal(coordinator.getState().phase, 'choice-required')
  assert.deepEqual(starts, [])
  assert.deepEqual(await cloud.adapter.fetchAllCloudDocs(user.uid), before)
  assert.equal(await db.syncMeta.get('onboardedUserId'), undefined)
  const copy = await db.syncMeta.get('recoveryBeforeReplace')
  assert.equal(parseBackup(String(copy?.value)).data.tasks[0]?.title, 'Previous cloud task')
  cloud.interrupt(false)
  await coordinator.resolveChoice('replace-cloud')
  assert.deepEqual(starts, [user.uid])
  const second = await device(t, cloud.adapter)
  assert.deepEqual(second.starts, [user.uid])
  assert.deepEqual((await second.db.entity('tasks').toArray()).map(task => task.title), ['New task'])
  assert.equal((await second.db.assistantMemory.toArray())[0]?.text, 'Keep this note')
})

test('device replacement checks the preview and can restore planner and memory together', async t => {
  const cloud = cloudFixture()
  const { coordinator, db } = await device(t, cloud.adapter, 'Local task')
  const note = (await db.assistantMemory.toArray())[0]!
  await db.transaction('rw', [db.assistantMemory, db.syncRows], () =>
    db.assistantMemory.update(note.id, { text: 'Newer note' }))
  await coordinator.resolveChoice('replace-device')
  assert.equal(coordinator.getState().phase, 'choice-required')
  assert.equal(await db.syncMeta.get('recoveryBeforeReplace'), undefined)
  await coordinator.resolveChoice('replace-device')
  assert.equal(coordinator.getState().phase, 'idle')
  assert.equal((await db.entity('tasks').toArray())[0]?.title, 'Previous cloud task')
  assert.equal(await db.assistantMemory.count(), 0)
  const json = String((await db.syncMeta.get('recoveryBeforeReplace'))?.value)
  const preview = await readRestoreContext(db, true)
  await db.transaction('rw', [db.assistantMemory, db.syncRows], () => db.assistantMemory.add(note))
  await assert.rejects(restoreJSON(db, json, 'replace-all-data', preview), { code: 'conflict' })
  assert.equal((await db.entity('tasks').toArray())[0]?.title, 'Previous cloud task')
  await restoreJSON(db, json, 'replace-all-data', await readRestoreContext(db, true))
  assert.equal((await db.entity('tasks').toArray())[0]?.title, 'Local task')
  assert.equal((await db.assistantMemory.get(note.id))?.text, 'Newer note')
})

test('only confirmed cloud snapshots refresh the last sync time for a read-only device', async t => {
  const { adapter } = cloudFixture()
  const { db } = await device(t, adapter)
  // The initial download synthesizes local settings when the cloud has none.
  await db.syncRows.toCollection().modify({ dirty: false })
  const previous = (await db.syncMeta.get('lastSyncedAt'))?.value
  let now = Date.now() + 86_400_000
  const subscriptions = new Map<string, Parameters<FirestoreSyncAdapter['subscribeTableSince']>[3]>()
  adapter.subscribeTableSince = (_uid, table, _cursor, onBatch) => {
    subscriptions.set(table, onBatch)
    return () => subscriptions.delete(table)
  }
  const engine = new SyncEngine({ db, adapter, nowMs: () => now })
  t.after(() => engine.stop())
  engine.start(user.uid)
  await t.waitFor(() => assert.equal(subscriptions.size, SYNC_TABLE_NAMES.length))
  for (const [table, onBatch] of subscriptions) onBatch([], null, table !== 'tasks')
  await engine.waitForIdle()
  assert.equal((await db.syncMeta.get('lastSyncedAt'))?.value, previous)

  const receiveTasks = subscriptions.get('tasks')!
  receiveTasks([], null, true)
  await engine.waitForIdle()
  assert.equal((await db.syncMeta.get('lastSyncedAt'))?.value, now)

  now += 86_400_000
  const task = TaskSchema.parse({ ...base(), title: 'New cloud task' })
  receiveTasks([{
    table: 'tasks', recordId: task.id,
    doc: { data: task, deleted: false, clientModifiedAt: now, serverUpdatedAt: now, deviceId: 'other' },
  }], now, true)
  await engine.waitForIdle()
  assert.equal((await db.entity('tasks').get(task.id))?.title, task.title)
  assert.equal((await db.syncMeta.get('lastSyncedAt'))?.value, now)
})
