import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addMemoryNote,
  deleteMemoryNote,
  listThreadMessages,
  saveAboutMe,
  updateMemoryNote,
} from '../data/assistant'
import { ASSISTANT_ABOUT_ME_ID } from '../data/assistant-schema'
import { PlannerDatabase } from '../data/database'
import {
  abortAllAssistantJobs,
  getAssistantBackgroundState,
  getAssistantChatSnapshot,
  resetAssistantChatStoreForTests,
  runAssistantChatTurn,
  stopAssistantThreadJob,
} from './chat-store'

test('chat-store finishes in-flight turn and persists reply even without UI subscribers', async t => {
  const db = new PlannerDatabase('chat-store-' + crypto.randomUUID())
  t.after(async () => {
    resetAssistantChatStoreForTests()
    await db.delete()
  })
  resetAssistantChatStoreForTests()

  let releaseReply!: () => void
  let markStarted!: () => void
  const runnerStarted = new Promise<void>(resolve => { markStarted = resolve })
  const runnerGate = new Promise<void>(resolve => { releaseReply = resolve })

  const turnPromise = runAssistantChatTurn({
    db,
    threadId: null,
    turn: { text: 'Сплануй завтрашній день', attachments: [] },
    apiKey: 'test-key',
    model: 'gemini-3.5-flash-lite',
    timeZone: 'Europe/Kyiv',
    locale: 'uk',
    skipSummarization: true,
    turnRunner: async ({ signal }) => {
      markStarted()
      await runnerGate
      signal?.throwIfAborted()
      return {
        text: 'Готово — ось план.',
        pendingPlan: null,
        model: 'gemini-3.5-flash-lite',
      }
    },
  })

  await runnerStarted
  assert.equal(getAssistantBackgroundState().runningCount, 1)
  const threadId = getAssistantChatSnapshot().activeThreadId
  assert.ok(threadId)

  // Resolve reply with zero UI components mounted / zero subscribers
  releaseReply()
  await turnPromise

  assert.equal(getAssistantBackgroundState().runningCount, 0)
  const messages = await listThreadMessages(db, threadId)
  assert.equal(messages.length, 2)
  assert.equal(messages[0]?.role, 'user')
  assert.equal(messages[1]?.role, 'assistant')
  assert.equal(messages[1]?.text, 'Готово — ось план.')
})

test('stopAssistantThreadJob cancels an active background turn cleanly', async t => {
  const db = new PlannerDatabase('chat-store-cancel-' + crypto.randomUUID())
  t.after(async () => {
    resetAssistantChatStoreForTests()
    await db.delete()
  })
  resetAssistantChatStoreForTests()

  let markStarted!: () => void
  const runnerStarted = new Promise<void>(resolve => { markStarted = resolve })

  const turnPromise = runAssistantChatTurn({
    db,
    threadId: null,
    turn: { text: 'Довгий запит', attachments: [] },
    apiKey: 'test-key',
    model: 'gemini-3.5-flash-lite',
    timeZone: 'Europe/Kyiv',
    locale: 'uk',
    skipSummarization: true,
    turnRunner: ({ signal }) => new Promise((_resolve, reject) => {
      markStarted()
      signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    }),
  })

  await runnerStarted
  const threadId = getAssistantChatSnapshot().activeThreadId
  assert.ok(threadId)
  stopAssistantThreadJob(threadId)
  await turnPromise

  assert.equal(getAssistantBackgroundState().runningCount, 0)
  const chat = getAssistantChatSnapshot().chats.get(threadId)
  assert.ok(chat?.errorMsg)
  assert.ok(chat?.retry)
  abortAllAssistantJobs({ clearState: true })
  assert.equal(getAssistantChatSnapshot().chats.size, 0)
})

test('assistant memory CRUD marks syncRows dirty for cloud sync', async t => {
  const db = new PlannerDatabase('assistant-memory-sync-' + crypto.randomUUID())
  t.after(() => db.delete())

  const about = await saveAboutMe(db, 'Працюю з 9 до 18')
  assert.ok(about)
  const aboutSync = await db.syncRows.get(`assistantMemory:${ASSISTANT_ABOUT_ME_ID}`)
  assert.equal(aboutSync?.dirty, true)
  assert.equal(aboutSync?.deleted, false)

  const note = await addMemoryNote(db, 'Не ставити зустрічі в п’ятницю ввечері', 'assistant')
  assert.ok(note)
  const noteSync = await db.syncRows.get(`assistantMemory:${note.id}`)
  assert.equal(noteSync?.dirty, true)
  assert.equal(noteSync?.deleted, false)

  const updated = await updateMemoryNote(db, note.id, 'П’ятниця ввечері — вільний час')
  assert.equal(updated?.text, 'П’ятниця ввечері — вільний час')
  assert.equal((await db.syncRows.get(`assistantMemory:${note.id}`))?.dirty, true)

  await deleteMemoryNote(db, note.id)
  const deletedSync = await db.syncRows.get(`assistantMemory:${note.id}`)
  assert.equal(deletedSync?.dirty, true)
  assert.equal(deletedSync?.deleted, true)
})
