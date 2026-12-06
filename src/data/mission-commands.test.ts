import assert from 'node:assert/strict'
import test from 'node:test'
import 'fake-indexeddb/auto'
import { PlannerCommands } from './commands'
import { PlannerDatabase } from './database'
import { readDataset } from './repository'
import { buildMissionGraph } from '../domain/mission-graph'

async function withPlanner(exercise: (commands: PlannerCommands, db: PlannerDatabase) => Promise<void>) {
  const db = new PlannerDatabase(`missions-test-${crypto.randomUUID()}`)
  try {
    const commands = new PlannerCommands(db)
    await commands.initialize('UTC')
    await exercise(commands, db)
  } finally {
    await db.delete()
  }
}

test('commands reject cycles atomically, including a cycle introduced by sequential reordering', async () => {
  await withPlanner(async (commands, db) => {
    const project = await commands.create('projects', { title: 'House' })
    const stage = await commands.create('stages', { title: 'Design', projectId: project.id, executionMode: 'sequential' })
    const sketch = await commands.createTask({ title: 'Sketch', projectId: project.id, stageId: stage.id, order: 0 })
    const plans = await commands.createTask({ title: 'Plans', projectId: project.id, stageId: stage.id, dependsOnTaskIds: [sketch.id], order: 1 })
    await assert.rejects(commands.editTask(sketch.id, { dependsOnTaskIds: [plans.id] }))
    await assert.rejects(commands.reorderTasks([plans.id, sketch.id]))
    await assert.rejects(commands.runAtomic(async () => {
      await commands.createTask({ title: 'Rolled back' })
      await commands.edit('projects', project.id, { dependsOnStageIds: [stage.id] })
    }))
    assert.equal(await db.entity('tasks').count(), 2)
    assert.equal((await db.entity('tasks').get(sketch.id))?.order, 0)
    assert.equal((await db.entity('projects').get(project.id))?.dependsOnStageIds, undefined)
  })
})

test('task and stage completion return newly released steps, wishes and thawable projects', async () => {
  await withPlanner(async (commands, db) => {
    const project = await commands.create('projects', { title: 'House' })
    const stage = await commands.create('stages', { title: 'Design', projectId: project.id, executionMode: 'sequential' })
    const sketch = await commands.createTask({ title: 'Sketch', projectId: project.id, stageId: stage.id, order: 0 })
    const plans = await commands.createTask({ title: 'Plans', projectId: project.id, stageId: stage.id, order: 1 })
    const queued = await commands.create('projects', { title: 'Build', lifecycle: 'queued', dependsOnStageIds: [stage.id] })
    const wish = await commands.create('wishes', { title: 'Materials', blockedByStageId: stage.id })
    await assert.rejects(commands.completeTask(plans.id))
    assert.deepEqual((await commands.completeTask(sketch.id)).newlyUnlocked.map(ref => ref.id), [plans.id])
    const unlocked = (await commands.completeTask(plans.id)).newlyUnlocked.map(ref => ref.id)
    assert.deepEqual(new Set(unlocked), new Set([queued.id, wish.id]))
    assert.equal((await db.entity('projects').get(queued.id))?.lifecycle, 'queued')

    const payment = await commands.create('stages', { title: 'Payment', projectId: project.id, waitingOn: 'Invoice' })
    const construction = await commands.create('stages', { title: 'Construction', projectId: project.id, dependsOnStageIds: [payment.id] })
    await assert.rejects(commands.completeStage(payment.id))
    assert.deepEqual((await commands.completeStage(payment.id, true)).newlyUnlocked.map(ref => ref.id), [construction.id])
    assert.deepEqual((await commands.completeStage(payment.id, true)).newlyUnlocked, [])
    await commands.restoreStage(payment.id)
    assert.equal(buildMissionGraph(await readDataset(db), '2026-12-06').stage(construction.id).state, 'locked')
  })
})

test('referencing records survive deletions and undo restores dependency links', async () => {
  await withPlanner(async (commands, db) => {
    const project = await commands.create('projects', { title: 'Garden' })
    const stage = await commands.create('stages', { title: 'Prep', projectId: project.id })
    const wish = await commands.create('wishes', { title: 'Tools', blockedByStageId: stage.id })
    const first = await commands.createTask({ title: 'Tools', projectId: project.id, stageId: stage.id, blockedByWishId: null })
    const second = await commands.createTask({ title: 'Plant', dependsOnTaskIds: [first.id], blockedByWishId: wish.id })
    const other = await commands.create('projects', { title: 'Harvest', dependsOnProjectIds: [project.id], dependsOnStageIds: [stage.id] })
    const removedWish = await commands.deleteWish(wish.id, 'delete-wish')
    assert.equal((await db.entity('tasks').get(second.id))?.blockedByWishId, null)
    await commands.restoreRecords(removedWish.records)
    assert.equal((await db.entity('tasks').get(second.id))?.blockedByWishId, wish.id)

    const removed = await commands.deleteProjectContent('projects', project.id, 'delete-content')
    assert.deepEqual((await db.entity('tasks').get(second.id))?.dependsOnTaskIds, [])
    assert.equal((await db.entity('wishes').get(wish.id))?.blockedByStageId, null)
    assert.deepEqual((await db.entity('projects').get(other.id))?.dependsOnProjectIds, [])
    assert.deepEqual((await db.entity('projects').get(other.id))?.dependsOnStageIds, [])
    await commands.restoreRecords(removed.records)
    assert.deepEqual((await db.entity('tasks').get(second.id))?.dependsOnTaskIds, [first.id])
    assert.equal((await db.entity('wishes').get(wish.id))?.blockedByStageId, stage.id)
    assert.deepEqual((await db.entity('projects').get(other.id))?.dependsOnProjectIds, [project.id])
  })
})
