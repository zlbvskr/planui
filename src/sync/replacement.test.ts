import test from 'node:test'
import assert from 'node:assert/strict'
import { parseBackup, removeAssistantFromBackup, serializeBackup, assertBackupByteSize, MAX_BACKUP_BYTES, type AssistantBackup } from '../backup/json'
import { tableNames, AppSettingsSchema, TaskSchema } from '../domain/schemas'
import type { Dataset } from '../domain/types'
import { cloudRecovery, replacementWrites, stageReplacement, ReplacementConflict } from './replacement'
import type { PullDocEvent } from './types'

const stamp = '2026-12-05T12:00:00Z'
const base = () => ({ id: crypto.randomUUID(), createdAt: stamp, updatedAt: stamp })
function sample() {
  const data = Object.fromEntries(tableNames.map(name => [name, []])) as unknown as Dataset
  data.settings = [AppSettingsSchema.parse({ ...base(), singleton: 'app', plannerTimeZone: 'UTC' })]
  data.tasks = [TaskSchema.parse({ ...base(), title: 'Local task' })]
  const assistant: AssistantBackup = {
    assistantMessages: [], assistantThreads: [],
    assistantMemory: [{ ...base(), schemaVersion: 1, text: 'Guest', kind: 'note', source: 'user' }],
  }
  const task = TaskSchema.parse({ ...base(), title: 'Previously in cloud' })
  const cloud: PullDocEvent[] = [{
    table: 'tasks', recordId: task.id, doc: {
      deleted: false, clientModifiedAt: 10, serverUpdatedAt: 11, deviceId: 'other', data: task,
    },
  }]
  return { data, assistant, cloud }
}

test('recovery and ordinary backups validate, assistant export is opt-in and strict', () => {
  const { data, assistant, cloud } = sample()
  assert.equal(parseBackup(serializeBackup(data)).assistant, undefined)
  assert.deepEqual(parseBackup(serializeBackup(data, assistant)).assistant, assistant)
  assert.throws(() => serializeBackup(data, { ...assistant, apiKey: 'excluded' } as AssistantBackup))
  const copy = parseBackup(cloudRecovery(cloud, data))
  assert.equal(copy.data.tasks[0]?.title, 'Previously in cloud')
  assert.equal(copy.data.settings[0]?.plannerTimeZone, 'UTC')
  assert.equal(copy.assistant?.assistantMessages.length, 0)
  assertBackupByteSize(MAX_BACKUP_BYTES)
  assert.throws(() => assertBackupByteSize(MAX_BACKUP_BYTES + 1))
})

test('a UTF-8 planner above the old 20 MiB limit can be exported and imported', () => {
  const { data } = sample()
  const template = data.tasks[0]!
  data.tasks = Array.from({ length: 8901 }, (_, i) => ({
    ...template, id: crypto.randomUUID(), title: String(i).padEnd(1000, 'і'),
  }))
  const json = serializeBackup(data)
  assert.ok(Buffer.byteLength(json, 'utf8') > 20 * 1024 * 1024)
  const restored = parseBackup(json)
  assert.equal(restored.data.tasks.length, data.tasks.length)
  assert.deepEqual(restored.data.tasks.at(-1), data.tasks.at(-1))
})

test('wiping chats preserves the previous planner and recovery timestamp', () => {
  const { data, assistant } = sample()
  const json = serializeBackup(data, assistant)
  const restored = parseBackup(removeAssistantFromBackup(json))
  assert.equal(restored.assistant, undefined)
  assert.equal(restored.exportedAt, parseBackup(json).exportedAt)
  assert.deepEqual(restored.data.tasks, data.tasks)
})

test('cloud replacement includes synced removals, never uploads the local theme, and rejects a changed preview', async () => {
  const { data, assistant, cloud } = sample()
  const writes = replacementWrites({ ...data, ...assistant }, cloud, 'device', 30)
  assert.equal(writes.find(w => w.recordId === cloud[0]!.recordId)?.payload.deleted, true)
  assert.equal(writes.find(w => w.table === 'settings')?.recordId, 'singleton')
  assert.equal(writes.find(w => w.table === 'settings')?.payload.data?.theme, undefined)
  const staged: string[] = []
  await assert.rejects(stageReplacement(writes, async w => w.expected && { ...w.expected, serverUpdatedAt: 12 },
    w => staged.push(w.recordId), () => true), ReplacementConflict)
  assert.equal(staged.length, 0)
  await stageReplacement(writes, async w => w.expected, w => staged.push(w.recordId), () => true)
  assert.equal(staged.length, 4)
})

test('offline reads and signing out interrupt replacement before the first write', async () => {
  const { data, assistant, cloud } = sample()
  const writes = replacementWrites({ ...data, ...assistant }, cloud, 'device', 30)
  const staged: string[] = []
  await assert.rejects(stageReplacement(writes, async w => {
    if (w.expected) throw new Error('offline')
    return null
  }, w => staged.push(w.recordId), () => true), /offline/)
  await assert.rejects(stageReplacement(writes, async w => w.expected, w => staged.push(w.recordId), () => false), ReplacementConflict)
  assert.equal(staged.length, 0)
})
