import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { exportJSON, restoreJSON } from '../backup/json'
import { buildGoalsSnapshot } from './goals'
import { PlannerCommands } from './commands'
import { PlannerDatabase } from './database'
import { readDataset } from './repository'
import { readTaskBoard } from './task-board'

async function setup(t: test.TestContext) {
  const db = new PlannerDatabase('personal-list-' + crypto.randomUUID())
  t.after(() => db.delete())
  const commands = new PlannerCommands(db)
  await commands.initialize('UTC')
  return { db, commands }
}

test('The personal list keeps its tasks, completion state, folders and notes across dates and backup', async t => {
  const { db, commands } = await setup(t)
  const folder = await commands.create('folders', { title: 'Education', color: '#B6A3E2' })
  const task = await commands.createTask({ title: 'Read', listOrder: 1, listFolderId: folder.id })
  const next = await commands.createTask({ title: 'Practice', listOrder: 2 })
  await commands.completeTask(task.id)
  const settings = await commands.saveListNote('Ask about delivery')
  const note = settings.listNotes![0]!
  await commands.saveListNote('Ask about delivery tomorrow', note.id)
  const before = await readTaskBoard(db, '2026-12-31')
  const after = await readTaskBoard(db, '2027-01-01')
  assert.deepEqual(before.personal, after.personal)
  assert.deepEqual(after.personal.map(item => item.task.id), [task.id, next.id])
  assert.equal(after.personal[0]?.folderName, folder.title)
  assert.equal(after.personal[0]?.mission.state, 'done')
  assert.equal(after.ready.length, 0)
  assert.equal(after.personal[1]?.placement, null)
  assert.equal(after.personal[1]?.task.deadline, null)
  assert.equal(after.notes[0]?.text, 'Ask about delivery tomorrow')
  const target = await setup(t)
  await restoreJSON(target.db, await exportJSON(db), 'replace-all-data')
  const restored = await readTaskBoard(target.db, '2027-01-02')
  assert.deepEqual(restored.notes, after.notes)
  assert.deepEqual(restored.personal, after.personal)
  await commands.deleteListNote(note.id)
  await commands.restoreTask(task.id)
  await commands.removeFromPersonalList(next.id)
  const updated = await readTaskBoard(db)
  assert.equal(updated.notes.length, 0)
  assert.equal(updated.personal.length, 1)
  assert.equal(updated.personal[0]?.mission.state, 'available')
  assert.equal(updated.ready[0]?.task.id, next.id)
})

test('Adding a project task twice keeps its identity and updates project and goal progress on completion', async t => {
  const { db, commands } = await setup(t)
  const project = await commands.create('projects', { title: 'SQL' })
  const sphereId = (await db.entity('spheres').toArray())[0]!.id
  await commands.create('goals', { title: 'Learning', projectId: project.id, sphereId, startDate: '2026-12-01' })
  const task = await commands.createTask({ title: 'Finish lesson', projectId: project.id })
  await Promise.all([commands.addToPersonalList(task.id), commands.addToPersonalList(task.id)])
  assert.equal((await readTaskBoard(db)).personal.length, 1)
  assert.equal(await db.entity('tasks').count(), 1)
  await commands.completeTask(task.id)
  assert.equal(buildGoalsSnapshot(await readDataset(db)).views[0]?.effectiveProgress, 1)
  await commands.removeFromPersonalList(task.id)
  assert.equal((await readTaskBoard(db)).personal.length, 0)
  assert.equal(buildGoalsSnapshot(await readDataset(db)).views[0]?.effectiveProgress, 1)
})

test('Removing a folder detaches personal entries and undo restores only the original folder association', async t => {
  const { db, commands } = await setup(t)
  const folder = await commands.create('folders', { title: 'Career', color: '#9AB7D0' })
  const task = await commands.createTask({ title: 'Update CV', listFolderId: folder.id, listOrder: 1 })
  const { records } = await commands.deleteProjectContent('folders', folder.id, 'delete-content')
  assert.equal((await readTaskBoard(db)).personal[0]?.folderName, undefined)
  await commands.editTask(task.id, { title: 'Send CV' })
  await commands.restoreRecords(records)
  const item = (await readTaskBoard(db)).personal[0]!
  assert.equal(item.folderName, folder.title)
  assert.equal(item.task.title, 'Send CV')
})
