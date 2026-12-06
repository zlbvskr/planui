import test from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import type { GenerateContentResponse } from '@google/genai'
import { evaluateAuthUser, isOwnerEmail, OWNER_EMAIL } from '../config/access'
import { PlannerCommands } from '../data/commands'
import { PlannerDatabase } from '../data/database'
import { readDataset } from '../data/repository'
import {
  appendMessage,
  createThread,
  getThread,
  listMemoryNotes,
  listThreadMessages,
} from '../data/assistant'
import { applyPendingPlan, buildPendingPlan } from './plan-executor'
import { buildCachedProfile, buildProfile, resetProfileCacheForTests } from './profile'
import { summarizeThreadIfNeeded } from './gemini'
import { PROFILE_MAX_CHARS, THREAD_SUMMARY_MAX_CHARS } from './limits'

let dbSeq = 0
function createTestDb(): { db: PlannerDatabase; commands: PlannerCommands } {
  dbSeq += 1
  const db = new PlannerDatabase(`planui:assistant-test-${Date.now()}-${dbSeq}`)
  return { db, commands: new PlannerCommands(db) }
}

async function destroyTestDb(db: PlannerDatabase): Promise<void> {
  db.close()
  await db.delete()
}

test('client owner-gate allows owner case-insensitively and rejects others', () => {
  assert.equal(OWNER_EMAIL, 'rzaliubovskyi@ukr.net')
  assert.equal(isOwnerEmail('rzaliubovskyi@ukr.net'), true)
  assert.equal(isOwnerEmail('  RzAliubovskyi@UKR.NET '), true)
  assert.equal(isOwnerEmail('other@gmail.com'), false)
  assert.equal(isOwnerEmail(null), false)

  assert.equal(evaluateAuthUser(null), 'signed-out')
  assert.equal(evaluateAuthUser({ email: 'RzAliubovskyi@ukr.net' }), 'owner')
  assert.equal(evaluateAuthUser({ email: 'intruder@example.com' }), 'denied')
})

test('buildProfile is deterministic, omits archived/completed items, caches by hash, and respects size cap', async () => {
  const { db, commands } = createTestDb()
  resetProfileCacheForTests()
  try {
    await db.open()
    await commands.initialize('Europe/Kyiv')

    const activeTask = await commands.createTask({ title: 'Active planning task' })
    const doneTask = await commands.createTask({ title: 'Completed secret task' })
    await commands.completeTask(doneTask.id)

    const projActive = await commands.create('projects', { title: 'Active Project Alpha', status: 'active', priority: 1 })
    const projDone = await commands.create('projects', { title: 'Completed Project Omega', status: 'completed', priority: 2 })
    assert.ok(activeTask.id && projActive.id && projDone.id)

    const dataset = await readDataset(db)
    const p1 = buildProfile(dataset, '2026-12-05')
    const p2 = buildProfile(dataset, '2026-12-05')
    assert.equal(p1, p2)
    assert.ok(p1.includes('Active Project Alpha'))
    assert.ok(!p1.includes('Completed Project Omega'))
    assert.ok(p1.length <= PROFILE_MAX_CHARS)

    const c1 = buildCachedProfile(dataset, '2026-12-05')
    const c2 = buildCachedProfile(dataset, '2026-12-05')
    assert.equal(c1.hash, c2.hash)
    assert.equal(c1.text, c2.text)

    // Stress test cap with many projects
    for (let i = 0; i < 60; i += 1) {
      await commands.create('projects', {
        title: `Long Project Title ${i} `.repeat(3),
        status: 'active',
        priority: 2,
      })
    }
    const bigDataset = await readDataset(db)
    const capped = buildProfile(bigDataset, '2026-12-05')
    assert.ok(capped.length <= PROFILE_MAX_CHARS)
  } finally {
    await destroyTestDb(db)
  }
})

test('applyPendingPlan executes writes atomically with undo and rolls back completely on invalid write', async () => {
  const { db, commands } = createTestDb()
  try {
    await db.open()
    await commands.initialize('Europe/Kyiv')

    // 1. Invalid write in batch rolls back all earlier writes and does NOT apply memory changes
    const badPlan = await buildPendingPlan(
      db,
      [
        { name: 'createTask', args: { title: 'Should rollback task', isReady: true } },
        { name: 'completeTask', args: { id: '00000000-0000-4000-8000-000000000999' } },
      ],
      { add: ['Should not be saved'] },
      'uk',
      'Europe/Kyiv',
    )
    assert.ok(badPlan.validationErrors.length > 0)
    const badResult = await applyPendingPlan({ db, commands, plan: badPlan, locale: 'uk' })
    assert.equal(badResult.ok, false)
    assert.equal((await db.entity('tasks').toArray()).length, 0)
    assert.equal((await listMemoryNotes(db)).length, 0)

    // 2. Valid multi-write plan + memory proposal applies atomically and undo reverts planner changes
    let undoFn: (() => Promise<void>) | undefined
    const goodPlan = await buildPendingPlan(
      db,
      [
        { name: 'createTask', args: { title: 'Task One', isReady: true } },
        { name: 'createTask', args: { title: 'Task Two', isReady: false } },
      ],
      { add: ['Prefer morning deep work'] },
      'uk',
      'Europe/Kyiv',
    )
    assert.equal(goodPlan.validationErrors.length, 0)
    const goodResult = await applyPendingPlan({
      db,
      commands,
      plan: goodPlan,
      locale: 'uk',
      onShowUndo: toast => {
        undoFn = toast.onUndo
      },
    })
    assert.equal(goodResult.ok, true)
    assert.equal(goodResult.appliedWrites, 2)
    assert.equal((await db.entity('tasks').toArray()).length, 2)
    assert.equal((await listMemoryNotes(db)).length, 1)
    assert.ok(undoFn)

    await undoFn!()
    assert.equal((await db.entity('tasks').toArray()).length, 0)
  } finally {
    await destroyTestDb(db)
  }
})

test('summarizeThreadIfNeeded triggers above 20 messages once per session and caps summary', async () => {
  const { db } = createTestDb()
  try {
    await db.open()
    const thread = await createThread(db, 'Long thread')
    for (let i = 0; i < 22; i += 1) {
      await appendMessage(db, {
        threadId: thread.id,
        role: i % 2 === 0 ? 'user' : 'assistant',
        text: `Message number ${i}`,
      })
    }

    const messages = await listThreadMessages(db, thread.id)
    assert.equal(messages.length, 22)

    let modelCalls = 0
    const sessionSet = new Set<string>()
    const fakeGen = async () => {
      modelCalls += 1
      return { text: 'X'.repeat(3500) } as unknown as GenerateContentResponse
    }

    const ranFirst = await summarizeThreadIfNeeded({
      db,
      threadId: thread.id,
      apiKey: 'test-key',
      generateContent: fakeGen,
      sessionSummarized: sessionSet,
      isOnline: () => true,
    })
    assert.equal(ranFirst, true)
    assert.equal(modelCalls, 1)

    const updated = await getThread(db, thread.id)
    assert.ok(updated)
    assert.equal(updated.summary.length, THREAD_SUMMARY_MAX_CHARS)
    assert.equal(updated.summarizedUpTo, messages[messages.length - 9]!.createdAt)

    // Second call in same session must be a no-op
    const ranSecond = await summarizeThreadIfNeeded({
      db,
      threadId: thread.id,
      apiKey: 'test-key',
      generateContent: fakeGen,
      sessionSummarized: sessionSet,
      isOnline: () => true,
    })
    assert.equal(ranSecond, false)
    assert.equal(modelCalls, 1)
  } finally {
    await destroyTestDb(db)
  }
})

test('Mission Architect profile and atomic mission plan execution with $saveAs and undo', async () => {
  const { db, commands } = createTestDb()
  resetProfileCacheForTests()
  try {
    await db.open()
    await commands.initialize('Europe/Kyiv')

    // Build a structured mission plan using $saveAs aliases across projects, stages, wishes, and tasks
    let undoFn: (() => Promise<void>) | undefined
    const missionPlan = await buildPendingPlan(
      db,
      [
        { name: 'createProject', args: { title: 'Winter Expedition', lifecycle: 'active', saveAs: 'exp' } },
        { name: 'createStage', args: { title: 'Gear Prep', projectId: '$exp', executionMode: 'sequential', saveAs: 'prep' } },
        { name: 'createWish', args: { title: 'Insulated Boots', seasonTag: 'winter', blockedByStageId: '$prep', saveAs: 'boots' } },
        { name: 'createTask', args: { title: 'Check inventory', projectId: '$exp', stageId: '$prep', order: 0, stepSize: 'quick', context: 'outside', saveAs: 'inv' } },
        { name: 'createTask', args: { title: 'Break in boots', projectId: '$exp', blockedByWishId: '$boots' } },
        { name: 'createTask', args: { title: 'Overdue ping', projectId: '$exp', waitingOn: 'Guide reply', followUpAt: '2026-12-01' } },
        { name: 'createProject', args: { title: 'Summit Phase', lifecycle: 'queued', saveAs: 'summit' } },
      ],
      {},
      'uk',
      'Europe/Kyiv',
    )
    assert.deepEqual(missionPlan.validationErrors, [])

    const applied = await applyPendingPlan({
      db,
      commands,
      plan: missionPlan,
      locale: 'uk',
      onShowUndo: toast => {
        undoFn = toast.onUndo
      },
    })
    assert.equal(applied.ok, true)
    assert.equal(applied.appliedWrites, 7)
    assert.ok(undoFn)

    const dataset = await readDataset(db)
    const profile = buildProfile(dataset, '2026-12-05')
    assert.ok(profile.length <= PROFILE_MAX_CHARS)
    assert.ok(profile.includes('Project lifecycle:'))
    assert.ok(profile.includes('Ready to thaw: Summit Phase'))
    assert.ok(profile.includes('Overdue follow-ups: 2026-12-01 Overdue ping'))
    const bottlenecksLine = profile.split('\n').find(line => line.startsWith('Bottlenecks: ')) ?? ''
    assert.ok(bottlenecksLine.includes('Check inventory (2)'))
    assert.equal(/energy/i.test(profile), false)

    await undoFn!()
    assert.equal((await db.entity('projects').toArray()).length, 0)
    assert.equal((await db.entity('stages').toArray()).length, 0)
    assert.equal((await db.entity('tasks').toArray()).length, 0)
    assert.equal((await db.entity('wishes').toArray()).length, 0)
  } finally {
    await destroyTestDb(db)
  }
})
