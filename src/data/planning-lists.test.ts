import test from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { exportJSON, parseBackup } from '../backup/json'
import { wishDraft, wishInput } from '../wishes/WishFields'
import { PlannerCommands } from './commands'
import { PlannerDatabase } from './database'
import { readTaskBoard } from './task-board'
import { readWishesSnapshot } from './wishes'

async function withPlanner(run: (db: PlannerDatabase, commands: PlannerCommands) => Promise<void>) {
  const db = new PlannerDatabase(`planui:list-test-${crypto.randomUUID()}`)
  try {
    const commands = new PlannerCommands(db)
    await commands.initialize('UTC')
    await run(db, commands)
  } finally {
    await db.delete()
  }
}

test('ordinary wishes can be saved without a price and an existing price can be cleared', async () => {
  await withPlanner(async (db, commands) => {
    const draft = wishDraft('UAH', null)
    const unpriced = await commands.create('wishes', wishInput('Books', draft))
    const priced = await commands.create('wishes', wishInput('Lamp', { ...draft, price: '120', saved: '50' }))
    await commands.edit('wishes', priced.id, wishInput('Lamp', { ...wishDraft('UAH', null, priced), price: '' }))
    const { data } = parseBackup(await exportJSON(db))
    assert.equal(data.wishes.find(wish => wish.id === unpriced.id)?.price, null)
    assert.equal(data.wishes.find(wish => wish.id === priced.id)?.price, null)
    assert.equal(data.wishes.find(wish => wish.id === priced.id)?.saved?.amount, '50')
    assert.throws(() => wishInput('Rent', { ...draft, kind: 'obligation' }))
    assert.throws(() => wishInput('Lamp', { ...draft, price: 'invalid' }))
  })
})

test('wish priority persists with duplicate legacy order values and excludes other groups', async () => {
  await withPlanner(async (db, commands) => {
    const folder = await commands.create('wishFolders', { title: 'Home' })
    const first = await commands.create('wishes', { title: 'First', wishFolderId: folder.id, order: 0 })
    const second = await commands.create('wishes', { title: 'Second', wishFolderId: folder.id, order: 0 })
    const received = await commands.create('wishes', { title: 'Received', wishFolderId: folder.id, order: 0 })
    const unrelated = await commands.create('wishes', { title: 'Elsewhere', order: 8 })
    await commands.purchaseWish(received.id)
    await commands.reorderWishes([second.id, first.id])
    const { wishes } = await readWishesSnapshot(db)
    assert.deepEqual(wishes.filter(wish => wish.wishFolderId === folder.id && !wish.purchasedAt).map(wish => wish.id), [second.id, first.id])
    assert.equal(wishes.find(wish => wish.id === unrelated.id)?.order, 8)
    assert.equal(wishes.find(wish => wish.id === received.id)?.order, 0)
    await assert.rejects(commands.reorderWishes([first.id, unrelated.id]))
    await assert.rejects(commands.reorderWishes([first.id, received.id]))
  })
})

test('readTaskBoard surfaces available active focus, separates limited/waiting, and sorts by deadline, impact and balance focus', async () => {
  await withPlanner(async (db, commands) => {
    const spheres = await db.entity('spheres').orderBy('order').toArray()
    const sphereLow = spheres[0]!
    const sphereHigh = spheres[1]!
    await commands.assessBalance(sphereLow.id, 3, 'Need boost')
    await commands.assessBalance(sphereHigh.id, 9, 'Strong')

    const goalBoost = await commands.create('goals', { title: 'Boost Health', sphereId: sphereLow.id, startDate: '2026-12-01' })
    const project = await commands.create('projects', { title: 'Garden', lifecycle: 'active' })
    await commands.saveGoal(goalBoost.id, { projectId: project.id })

    const stage = await commands.create('stages', { title: 'Setup', projectId: project.id })
    const unblocking = await commands.createTask({ title: 'Seeds', projectId: project.id, stageId: stage.id })
    const lockedChild = await commands.createTask({ title: 'Plant seeds', projectId: project.id, stageId: stage.id, dependsOnTaskIds: [unblocking.id] })
    const urgent = await commands.createTask({ title: 'Urgent standalone', deadline: '2026-12-07' })
    const standalone = await commands.createTask({ title: 'Call back' })
    const waitingTask = await commands.createTask({ title: 'Wait for reply', projectId: project.id, waitingOn: 'Supplier', followUpAt: '2026-12-09' })
    const limitedProj = await commands.create('projects', { title: 'Side quest', lifecycle: 'limited' })
    const limitedTask = await commands.createTask({ title: 'Background task', projectId: limitedProj.id })
    const queuedProj = await commands.create('projects', { title: 'Later', lifecycle: 'queued' })
    const queuedTask = await commands.createTask({ title: 'Queued step', projectId: queuedProj.id })
    const frozenProj = await commands.create('projects', { title: 'Ice', lifecycle: 'frozen' })
    const frozenTask = await commands.createTask({ title: 'Frozen step', projectId: frozenProj.id })
    const scheduled = await commands.createTask({ title: 'Delivery', projectId: project.id })
    await commands.scheduleTask(scheduled.id, { startInstant: '2026-12-08T09:00:00Z', endInstant: '2026-12-08T09:30:00Z', timeZone: 'UTC' })

    let board = await readTaskBoard(db, '2026-12-06')
    const readyIds = board.ready.map(row => row.task.id)
    assert.deepEqual(readyIds, [urgent.id, unblocking.id, standalone.id])
    assert.equal(board.ready[1]?.task.projectId, project.id)
    assert.equal(board.ready[1]?.task.stageId, stage.id)
    assert.equal(board.ready[1]?.unlockImpact, 1)
    assert.equal(board.ready[1]?.boosted, true)

    assert.equal(readyIds.includes(lockedChild.id), false)
    assert.equal(readyIds.includes(waitingTask.id), false)
    assert.equal(readyIds.includes(queuedTask.id), false)
    assert.equal(readyIds.includes(frozenTask.id), false)
    assert.equal(readyIds.includes(scheduled.id), false)

    assert.deepEqual(board.limited.map(row => row.task.id), [limitedTask.id])
    assert.deepEqual(board.waiting.map(row => row.task.id), [waitingTask.id])

    await commands.unscheduleTask(scheduled.id)
    board = await readTaskBoard(db, '2026-12-06')
    assert.ok(board.ready.some(row => row.task.id === scheduled.id))
  })
})
