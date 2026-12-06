import test from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import type { Content, GenerateContentParameters, GenerateContentResponse } from '@google/genai'
import { evaluateAuthUser } from '../config/access'
import { PlannerCommands } from '../data/commands'
import { PlannerDatabase } from '../data/database'
import { readDataset } from '../data/repository'
import {
  appendMessage,
  createThread,
  deleteThread,
  getThread,
  listMemoryNotes,
  listThreadMessages,
} from '../data/assistant'
import { listThreadAttachmentPreviews } from '../data/assistant-media'
import {
  buildAttachmentParts,
  formatAttachmentSize,
  prepareFilesForAssistant,
  resolveAttachmentType,
  summarizeAttachmentsForTitle,
  toMessageAttachment,
} from './attachments'
import { applyPendingPlan, buildPendingPlan } from './plan-executor'
import { buildCachedProfile, buildProfile, resetProfileCacheForTests } from './profile'
import { runAssistantTurn, summarizeThreadIfNeeded } from './gemini'
import { MAX_ATTACHMENTS_PER_MESSAGE, PROFILE_MAX_CHARS, THREAD_SUMMARY_MAX_CHARS } from './limits'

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

test('client auth gate allows any signed-in user regardless of email', () => {
  assert.equal(evaluateAuthUser(null), 'signed-out')
  assert.equal(evaluateAuthUser(undefined), 'signed-out')
  assert.equal(evaluateAuthUser({ uid: 'u1', email: 'alice@gmail.com' }), 'authenticated')
  assert.equal(evaluateAuthUser({ uid: 'u2', email: 'bob@example.org' }), 'authenticated')
  assert.equal(evaluateAuthUser({ uid: 'u3', email: null }), 'authenticated')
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

test('resolveAttachmentType and prepareFilesForAssistant handle images, PDF, text files, and validation errors', async () => {
  assert.deepEqual(resolveAttachmentType('schedule.png', 'image/png'), {
    mimeType: 'image/png',
    kind: 'image',
    delivery: 'inlineData',
  })
  assert.deepEqual(resolveAttachmentType('report.pdf', 'application/pdf'), {
    mimeType: 'application/pdf',
    kind: 'file',
    delivery: 'inlineData',
  })
  // Extension inference when browser supplies empty MIME type
  assert.deepEqual(resolveAttachmentType('tasks.csv', ''), {
    mimeType: 'text/csv',
    kind: 'file',
    delivery: 'text',
  })
  assert.deepEqual(resolveAttachmentType('notes.md', 'application/octet-stream'), {
    mimeType: 'text/markdown',
    kind: 'file',
    delivery: 'text',
  })
  assert.equal(resolveAttachmentType('archive.zip', 'application/zip'), null)
  assert.equal(formatAttachmentSize(512), '512 B')
  assert.equal(formatAttachmentSize(2048), '2.0 KB')
  assert.equal(summarizeAttachmentsForTitle([{ name: 'receipt.png' }, { name: 'notes.txt' }]), 'receipt.png +1')

  const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const pngFile = new File([pngBytes], 'board.png', { type: 'image/png' })
  const csvFile = new File(['task,minutes\nBuy filter,30'], 'todo.csv', { type: '' })
  const emptyFile = new File([], 'empty.txt', { type: 'text/plain' })
  const zipFile = new File(['PK'], 'archive.zip', { type: 'application/zip' })

  const res = await prepareFilesForAssistant([pngFile, csvFile, emptyFile, zipFile], [], 'en')
  assert.equal(res.accepted.length, 2)
  assert.equal(res.errors.length, 2)
  assert.equal(res.accepted[0]!.kind, 'image')
  assert.equal(res.accepted[0]!.delivery, 'inlineData')
  assert.ok(res.accepted[0]!.base64Data)
  assert.ok(res.accepted[0]!.previewDataUrl?.startsWith('data:image/png;base64,'))
  assert.equal(res.accepted[1]!.kind, 'file')
  assert.equal(res.accepted[1]!.delivery, 'text')
  assert.ok(res.accepted[1]!.textContent?.includes('Buy filter,30'))

  const parts = buildAttachmentParts(res.accepted)
  assert.equal(parts.length, 3)
  assert.equal(parts[1]!.inlineData?.mimeType, 'image/png')
  assert.ok(parts[2]!.text?.includes('todo.csv'))

  // Enforces MAX_ATTACHMENTS_PER_MESSAGE cap
  const extraFiles = Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE }, (_, idx) =>
    new File([`item ${idx}`], `f${idx}.txt`, { type: 'text/plain' }),
  )
  const capped = await prepareFilesForAssistant(extraFiles, res.accepted, 'en')
  assert.equal(capped.accepted.length, MAX_ATTACHMENTS_PER_MESSAGE - 2)
  assert.equal(capped.errors.length, 1)
})

test('runAssistantTurn sends multimodal parts, stores metadata without blobs, and cleans previews on thread delete', async () => {
  const { db, commands } = createTestDb()
  try {
    await db.open()
    await commands.initialize('Europe/Kyiv')

    const thread = await createThread(db)
    const imgFile = new File([new Uint8Array([137, 80, 78, 71])], 'whiteboard.png', { type: 'image/png' })
    const txtFile = new File(['1. Call dentist\n2. Pack bag'], 'list.txt', { type: 'text/plain' })
    const { accepted } = await prepareFilesForAssistant([imgFile, txtFile], [], 'uk')
    assert.equal(accepted.length, 2)

    const savedMsg = await appendMessage(db, {
      threadId: thread.id,
      role: 'user',
      text: '',
      attachments: accepted.map(toMessageAttachment),
      attachmentPreviews: accepted
        .filter((a): a is typeof a & { previewDataUrl: string } => Boolean(a.previewDataUrl))
        .map(a => ({ id: a.id, mimeType: a.mimeType, previewDataUrl: a.previewDataUrl })),
    })

    // Thread auto-titled from attachment name when message text is empty
    const updatedThread = await getThread(db, thread.id)
    assert.equal(updatedThread?.title, 'whiteboard.png +1')

    // Message metadata stored cleanly without base64 blobs; preview stored in separate local media DB
    const storedMsgs = await listThreadMessages(db, thread.id)
    assert.equal(storedMsgs.length, 1)
    assert.equal(storedMsgs[0]!.attachments?.length, 2)
    assert.equal('base64Data' in (storedMsgs[0]!.attachments![0] as Record<string, unknown>), false)
    const previews = await listThreadAttachmentPreviews(db.name, thread.id)
    assert.ok(previews[accepted[0]!.id]?.startsWith('data:image/png;base64,'))

    let capturedParams: GenerateContentParameters | null = null
    const fakeGen = async (params: GenerateContentParameters) => {
      capturedParams = params
      return { text: 'Проаналізував фото та список.' } as unknown as GenerateContentResponse
    }

    const turn1 = await runAssistantTurn({
      db,
      threadId: thread.id,
      userText: '',
      userMessageId: savedMsg.id,
      attachments: accepted,
      apiKey: 'test-key',
      today: '2026-12-06',
      timeZone: 'Europe/Kyiv',
      locale: 'uk',
      generateContent: fakeGen,
      isOnline: () => true,
    })
    assert.equal(turn1.text, 'Проаналізував фото та список.')
    assert.ok(capturedParams)

    const sentContents = (capturedParams as GenerateContentParameters).contents as Content[]
    const userTurn = sentContents[sentContents.length - 1]!
    assert.equal(userTurn.role, 'user')
    const inlineParts = (userTurn.parts ?? []).filter(p => Boolean(p.inlineData))
    const textParts = (userTurn.parts ?? []).filter(p => typeof p.text === 'string')
    assert.equal(inlineParts.length, 1)
    assert.equal(inlineParts[0]!.inlineData?.mimeType, 'image/png')
    assert.ok(textParts.some(p => p.text?.includes('1. Call dentist')))
    assert.ok(textParts.some(p => p.text?.includes('Проаналізуй прикріплені файли')))

    // Follow-up text turn should summarize prior attachment compactly without re-sending inlineData
    await appendMessage(db, { threadId: thread.id, role: 'assistant', text: turn1.text })
    const followUp = await appendMessage(db, { threadId: thread.id, role: 'user', text: 'Додай перше завдання' })
    capturedParams = null
    await runAssistantTurn({
      db,
      threadId: thread.id,
      userText: 'Додай перше завдання',
      userMessageId: followUp.id,
      apiKey: 'test-key',
      today: '2026-12-06',
      timeZone: 'Europe/Kyiv',
      locale: 'uk',
      generateContent: fakeGen,
      isOnline: () => true,
    })
    const followUpContents = (capturedParams as unknown as GenerateContentParameters).contents as Content[]
    const historicalUser = followUpContents[1]!
    assert.equal((historicalUser.parts ?? []).some(p => Boolean(p.inlineData)), false)
    assert.ok(historicalUser.parts?.[0]?.text?.includes('whiteboard.png'))

    // Deleting the thread also cleans up its local media previews
    await deleteThread(db, thread.id)
    const afterDeletePreviews = await listThreadAttachmentPreviews(db.name, thread.id)
    assert.deepEqual(afterDeletePreviews, {})
  } finally {
    await destroyTestDb(db)
  }
})
