import test from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { PlannerDatabase, DATABASE_VERSION, DOMAIN_DATABASE_VERSION } from './database'
import { PlannerCommands } from './commands'
import { clearLocalDatabase } from './local-reset'
import { createThread, appendMessage, addMemoryNote } from './assistant'
import {
  SETTINGS_SYNC_ID,
  SETTINGS_SYNC_KEY,
  getLastPulledAtForDb,
  getOrCreateSyncDeviceIdForDb,
  getSyncMetaForDb,
  getTombstonesForDb,
  listDirtyForDb,
  makeSyncKey,
  markSyncedForDb,
  purgeTombstonesForDb,
  runWithoutTracking,
  setLastPulledAtForDb,
  setSyncMetaForDb,
  stripDeviceLocalSettingsFields,
  subscribeSyncDirty,
} from './sync-tracking'
import { exportJSON, inspectBackup, restoreJSON } from '../backup/json'

let seq = 0
function createTestDb(): { db: PlannerDatabase; commands: PlannerCommands } {
  seq += 1
  const db = new PlannerDatabase(`planui:sync-test-${Date.now()}-${seq}`)
  const commands = new PlannerCommands(db)
  return { db, commands }
}

async function cleanupDb(db: PlannerDatabase): Promise<void> {
  db.close()
  await db.delete()
}

test('Dexie v6 schema includes syncRows and syncMeta and PlannerCommands captures create/update/delete', async () => {
  const { db, commands } = createTestDb()
  try {
    await db.open()
    assert.equal(db.verno, DATABASE_VERSION)
    assert.equal(DATABASE_VERSION, 9)
    assert.equal(DOMAIN_DATABASE_VERSION, 5)

    // Write syncMeta before initialize() to verify initialize() skips syncMeta/syncRows count checks
    const deviceId = await getOrCreateSyncDeviceIdForDb(db)
    assert.ok(deviceId.length > 0)
    await setSyncMetaForDb(db, 'userId', 'user-123')
    await setLastPulledAtForDb(db, 'tasks', 1700000000000)

    const settings = await commands.initialize('Europe/Kyiv')
    assert.ok(settings.id)

    // Initial settings + default spheres should be tracked as dirty
    const initialDirty = await listDirtyForDb(db)
    const settingsRow = initialDirty.find(r => r.key === SETTINGS_SYNC_KEY)
    assert.ok(settingsRow)
    assert.equal(settingsRow.table, 'settings')
    assert.equal(settingsRow.id, SETTINGS_SYNC_ID)
    assert.equal(settingsRow.dirty, true)
    assert.equal(settingsRow.deleted, false)
    assert.equal(settingsRow.baseServerVersion, null)

    // Mark everything synced so subsequent edits are easy to assert
    for (const row of initialDirty) {
      await markSyncedForDb(db, row.key, 1)
    }
    assert.deepEqual(await listDirtyForDb(db), [])

    // Create task via PlannerCommands
    const created = await commands.createTask({ title: 'Test sync task' })
    const taskKey = makeSyncKey('tasks', created.id)
    let dirty = await listDirtyForDb(db)
    assert.equal(dirty.length, 1)
    assert.equal(dirty[0]!.key, taskKey)
    assert.equal(dirty[0]!.table, 'tasks')
    assert.equal(dirty[0]!.id, created.id)
    assert.equal(dirty[0]!.dirty, true)
    assert.equal(dirty[0]!.deleted, false)
    assert.equal(dirty[0]!.baseServerVersion, null)
    assert.ok(dirty[0]!.modifiedAt > 0)

    // Mark synced with server version 42, then update via PlannerCommands
    await markSyncedForDb(db, taskKey, 42)
    assert.deepEqual(await listDirtyForDb(db), [])

    await commands.editTask(created.id, { title: 'Updated sync task' })
    dirty = await listDirtyForDb(db)
    assert.equal(dirty.length, 1)
    assert.equal(dirty[0]!.key, taskKey)
    assert.equal(dirty[0]!.dirty, true)
    assert.equal(dirty[0]!.deleted, false)
    assert.equal(dirty[0]!.baseServerVersion, 42)

    // Delete task via PlannerCommands -> hard-deleted in domain table, tombstone in syncRows
    await commands.deleteTask(created.id, 'delete-task')
    assert.equal(await db.entity('tasks').get(created.id), undefined)

    const tombstones = await getTombstonesForDb(db)
    assert.equal(tombstones.length, 1)
    assert.equal(tombstones[0]!.key, taskKey)
    assert.equal(tombstones[0]!.dirty, true)
    assert.equal(tombstones[0]!.deleted, true)
    assert.equal(tombstones[0]!.baseServerVersion, 42)

    // syncMeta remained intact
    assert.equal(await getSyncMetaForDb(db, 'userId'), 'user-123')
    assert.equal(await getSyncMetaForDb(db, 'deviceId'), deviceId)
    assert.equal(await getLastPulledAtForDb(db, 'tasks'), 1700000000000)
  } finally {
    await cleanupDb(db)
  }
})

test('settings use fixed key settings:singleton and theme changes never mark settings dirty', async () => {
  const { db, commands } = createTestDb()
  try {
    const settings = await commands.initialize('Europe/Kyiv')
    for (const row of await listDirtyForDb(db)) {
      await markSyncedForDb(db, row.key, 'srv-1')
    }
    assert.deepEqual(await listDirtyForDb(db), [])

    // Theme-only change via PlannerCommands must NOT mark settings dirty
    await commands.updatePreferences({ theme: 'light' })
    const updatedLocal = await db.entity('settings').get(settings.id)
    assert.equal(updatedLocal?.theme, 'light')
    assert.deepEqual(await listDirtyForDb(db), [])

    // Syncable preference change MUST mark settings:singleton dirty
    await commands.updatePreferences({ weekStart: 'sunday' })
    const dirty = await listDirtyForDb(db)
    assert.equal(dirty.length, 1)
    assert.equal(dirty[0]!.key, SETTINGS_SYNC_KEY)
    assert.equal(dirty[0]!.id, SETTINGS_SYNC_ID)
    assert.equal(dirty[0]!.baseServerVersion, 'srv-1')

    // Helper strips device-local theme field
    const stripped = stripDeviceLocalSettingsFields(updatedLocal as unknown as Record<string, unknown>)
    assert.equal('theme' in stripped, false)
    assert.equal(stripped.plannerTimeZone, 'Europe/Kyiv')
  } finally {
    await cleanupDb(db)
  }
})

test('runWithoutTracking suppresses dirty/tombstone tracking including nested calls', async () => {
  const { db, commands } = createTestDb()
  try {
    await commands.initialize('UTC')
    for (const row of await listDirtyForDb(db)) {
      await markSyncedForDb(db, row.key, 10)
    }

    const remoteTaskId = '11111111-1111-4111-8111-111111111111'
    const ts = '2026-12-01T10:00:00.000000000Z'
    await runWithoutTracking(async () => {
      await db.transaction('rw', db.tables, async () => {
        await db.entity('tasks').put({
          id: remoteTaskId,
          title: 'Remote synced task',
          projectId: null,
          stageId: null,
          isReady: true,
          energy: null,
          subtasks: [],
          state: 'open',
          readyState: 'ready',
          defaultDurationMinutes: 30,
          completedAt: null,
          completionContext: null,
          completionHistory: [],
          deadline: null,
          measure: null,
          order: 0,
          schemaVersion: 1,
          createdAt: ts,
          updatedAt: ts,
        })
        await runWithoutTracking(async () => {
          await db.entity('tasks').update(remoteTaskId, { title: 'Updated remotely' })
        })
      })
    })

    // Still suppressed after nested runWithoutTracking finished
    assert.deepEqual(await listDirtyForDb(db), [])

    // Subsequent local write IS tracked again
    await commands.editTask(remoteTaskId, { title: 'Edited locally' })
    const dirty = await listDirtyForDb(db)
    assert.equal(dirty.length, 1)
    assert.equal(dirty[0]!.key, makeSyncKey('tasks', remoteTaskId))

    // Error inside runWithoutTracking still restores tracking
    await assert.rejects(() =>
      runWithoutTracking(() => {
        throw new Error('boom')
      }),
    )
    const createdAfterError = await commands.createTask({ title: 'Tracked after error' })
    const dirtyAfterError = await listDirtyForDb(db)
    assert.ok(dirtyAfterError.some(r => r.key === makeSyncKey('tasks', createdAfterError.id)))
  } finally {
    await cleanupDb(db)
  }
})

test('restoreJSON marks restored rows dirty, tombstones removed rows, keeps settings:singleton and excludes sync tables from backup', async () => {
  const { db, commands } = createTestDb()
  try {
    await commands.initialize('Europe/Kyiv')
    const keptTask = await commands.createTask({ title: 'Kept task' })
    const removedTask = await commands.createTask({ title: 'Will be removed by restore' })

    // Export backup containing keptTask + removedTask
    const backupWithBoth = await exportJSON(db)
    const parsedInitial = JSON.parse(backupWithBoth) as { databaseVersion: number; data: Record<string, unknown> }
    assert.equal(parsedInitial.databaseVersion, 5)
    assert.equal('syncRows' in parsedInitial.data, false)
    assert.equal('syncMeta' in parsedInitial.data, false)

    // Mark keptTask and removedTask synced
    await markSyncedForDb(db, makeSyncKey('tasks', keptTask.id), 'v1')
    await markSyncedForDb(db, makeSyncKey('tasks', removedTask.id), 'v2')

    // Build an earlier backup that has keptTask + a new task, WITHOUT removedTask, and with a different settings.id
    const parsed = inspectBackup(backupWithBoth).backup
    const newTaskId = '22222222-2222-4222-8222-222222222222'
    const ts = '2026-12-02T09:00:00.000000000Z'
    const restorePayload = {
      ...parsed,
      data: {
        ...parsed.data,
        settings: [
          {
            ...parsed.data.settings[0]!,
            id: '33333333-3333-4333-8333-333333333333',
          },
        ],
        tasks: [
          ...parsed.data.tasks.filter(t => t.id === keptTask.id),
          {
            id: newTaskId,
            title: 'Restored new task',
            projectId: null,
            stageId: null,
            isReady: true,
            energy: null,
            subtasks: [],
            state: 'open' as const,
            readyState: 'ready' as const,
            defaultDurationMinutes: 30,
            completedAt: null,
            completionContext: null,
            completionHistory: [],
            deadline: null,
            measure: null,
            order: 1,
            schemaVersion: 1 as const,
            createdAt: ts,
            updatedAt: ts,
          },
        ],
      },
    }

    await setSyncMetaForDb(db, 'userId', 'sync-user-1')
    await restoreJSON(db, JSON.stringify(restorePayload), 'replace-all-data')

    const dirty = await listDirtyForDb(db)
    const dirtyByKey = new Map(dirty.map(r => [r.key, r]))

    // Kept task is dirty & not deleted, preserving baseServerVersion
    assert.equal(dirtyByKey.get(makeSyncKey('tasks', keptTask.id))?.dirty, true)
    assert.equal(dirtyByKey.get(makeSyncKey('tasks', keptTask.id))?.deleted, false)
    assert.equal(dirtyByKey.get(makeSyncKey('tasks', keptTask.id))?.baseServerVersion, 'v1')

    // New restored task is dirty & not deleted
    assert.equal(dirtyByKey.get(makeSyncKey('tasks', newTaskId))?.dirty, true)
    assert.equal(dirtyByKey.get(makeSyncKey('tasks', newTaskId))?.deleted, false)

    // Removed task has tombstone, preserving baseServerVersion
    const removedSync = dirtyByKey.get(makeSyncKey('tasks', removedTask.id))
    assert.ok(removedSync)
    assert.equal(removedSync.dirty, true)
    assert.equal(removedSync.deleted, true)
    assert.equal(removedSync.baseServerVersion, 'v2')

    // Settings still uses fixed settings:singleton (no tombstone for previous local settings.id)
    assert.equal(dirtyByKey.get(SETTINGS_SYNC_KEY)?.deleted, false)
    assert.equal(dirtyByKey.get(SETTINGS_SYNC_KEY)?.dirty, true)
    assert.equal((await getTombstonesForDb(db)).length, 1)

    // syncMeta untouched by restoreJSON
    assert.equal(await getSyncMetaForDb(db, 'userId'), 'sync-user-1')

    // Export -> inspect -> restore round-trip produces identical domain dataset
    const roundTripJson = await exportJSON(db)
    const roundTripParsed = inspectBackup(roundTripJson)
    assert.equal(roundTripParsed.sourceDatabaseVersion, 5)
    assert.equal(roundTripParsed.summary.tasks, 2)
  } finally {
    await cleanupDb(db)
  }
})

test('listDirty limit, markSynced, getTombstones and purgeTombstones behave consistently', async () => {
  const { db, commands } = createTestDb()
  try {
    await commands.initialize('UTC')
    for (const row of await listDirtyForDb(db)) {
      await markSyncedForDb(db, row.key, 1)
    }

    const t1 = await commands.createTask({ title: 'Task 1' })
    await new Promise(resolve => setTimeout(resolve, 5))
    const t2 = await commands.createTask({ title: 'Task 2' })
    await new Promise(resolve => setTimeout(resolve, 5))
    const t3 = await commands.createTask({ title: 'Task 3' })

    const limited = await listDirtyForDb(db, 2)
    assert.equal(limited.length, 2)
    assert.equal(limited[0]!.id, t1.id)
    assert.equal(limited[1]!.id, t2.id)
    assert.deepEqual(await listDirtyForDb(db, 0), [])

    // Delete t1 and t2
    await commands.deleteTask(t1.id, 'delete-task')
    await commands.deleteTask(t2.id, 'delete-task')
    assert.equal((await getTombstonesForDb(db)).length, 2)

    // Dirty tombstones are NOT purged before markSynced
    const futureTs = Date.now() + 10_000
    assert.equal(await purgeTombstonesForDb(db, futureTs), 0)

    // Sync t1 tombstone, leave t2 dirty, sync t3 (non-deleted)
    const k1 = makeSyncKey('tasks', t1.id)
    const k3 = makeSyncKey('tasks', t3.id)
    await markSyncedForDb(db, k1, 55)
    await markSyncedForDb(db, k3, 56)

    // t1 tombstone is still present until purged
    const t1Row = await db.syncRows.get(k1)
    assert.equal(t1Row?.deleted, true)
    assert.equal(t1Row?.dirty, false)
    assert.equal(t1Row?.baseServerVersion, 55)

    // Cutoff before t1.modifiedAt purges 0
    assert.equal(await purgeTombstonesForDb(db, t1Row!.modifiedAt), 0)
    // Cutoff after t1.modifiedAt purges only synced tombstone t1 (not dirty t2, not non-deleted t3)
    assert.equal(await purgeTombstonesForDb(db, t1Row!.modifiedAt + 1), 1)
    assert.equal(await db.syncRows.get(k1), undefined)
    assert.equal((await getTombstonesForDb(db)).length, 1)
    assert.ok(await db.syncRows.get(k3))
  } finally {
    await cleanupDb(db)
  }
})

test('clearLocalDatabase stops sync, wipes domain/assistant/sync tables without dirty notifications, and allows clean re-init', async () => {
  const { db, commands } = createTestDb()
  const dbName = db.name
  let reopened: PlannerDatabase | null = null
  try {
    await commands.initialize('Europe/Kyiv')
    const task = await commands.createTask({ title: 'Local secret' })
    await markSyncedForDb(db, makeSyncKey('tasks', task.id), 'v1')

    const thread = await createThread(db, 'Local chat')
    await appendMessage(db, { threadId: thread.id, role: 'user', text: 'Hello' })
    await addMemoryNote(db, 'Prefers mornings')
    await setSyncMetaForDb(db, 'userId', 'owner-uid')

    let stopCalls = 0
    let dirtyNotifications = 0
    const unsub = subscribeSyncDirty(dbName, () => {
      dirtyNotifications += 1
    })

    await clearLocalDatabase(db, {
      clearLocalStorage: false,
      stopSync: () => {
        stopCalls += 1
      },
    })
    unsub()

    assert.equal(stopCalls, 1)
    assert.equal(dirtyNotifications, 0)

    reopened = new PlannerDatabase(dbName)
    const freshCommands = new PlannerCommands(reopened)
    await reopened.open()

    assert.equal((await reopened.entity('tasks').toArray()).length, 0)
    assert.equal((await reopened.entity('settings').toArray()).length, 0)
    assert.equal((await reopened.syncRows.toArray()).length, 0)
    assert.equal((await reopened.syncMeta.toArray()).length, 0)
    assert.equal((await reopened.assistantThreads.toArray()).length, 0)
    assert.equal((await reopened.assistantMessages.toArray()).length, 0)
    assert.equal((await reopened.assistantMemory.toArray()).length, 0)

    const freshSettings = await freshCommands.initialize('UTC')
    assert.ok(freshSettings.id)
    assert.equal((await reopened.entity('settings').toArray()).length, 1)
  } finally {
    db.close()
    if (reopened) {
      await cleanupDb(reopened)
    } else {
      await db.delete()
    }
  }
})
