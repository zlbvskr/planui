import { useSyncExternalStore } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import { appendMessage, createThread, deleteThread } from '../data/assistant'
import type { PlannerDatabase } from '../data/database'
import { t, type Locale } from '../i18n'
import { toMessageAttachment, type PreparedAttachment } from './attachments'
import type { AssistantTurnResult, PlanRepairContext } from './gemini'
import { formatPlanExecutionError, type PendingPlan } from './plan-executor'
import {
  getAssistantSettings,
  getLastActiveThreadId,
  onAssistantProfileChange,
  setLastActiveThreadId,
  subscribeAssistantSettings,
} from './settings'

export interface ChatTurn {
  text: string
  attachments: PreparedAttachment[]
  messageId?: string
  repairContext?: PlanRepairContext
}

export interface ChatState {
  composerText: string
  pendingAttachments: PreparedAttachment[]
  preparingFiles: boolean
  request: AbortController | null
  retry: ChatTurn | null
  errorMsg: string | null
  pendingPlan: PendingPlan | null
  selectedKeys: ReadonlySet<string>
  applyingPlan: boolean
  planApplyError: string | null
}

export const EMPTY_CHAT_STATE: ChatState = {
  composerText: '',
  pendingAttachments: [],
  preparingFiles: false,
  request: null,
  retry: null,
  errorMsg: null,
  pendingPlan: null,
  selectedKeys: new Set(),
  applyingPlan: false,
  planApplyError: null,
}

export interface AssistantChatSnapshot {
  activeThreadId: string | null
  chats: ReadonlyMap<string | null, ChatState>
  creating: boolean
  previewRevision: number
}

export interface AssistantBackgroundState {
  runningCount: number
  hasPendingPlan: boolean
}

let activeThreadId: string | null = getLastActiveThreadId()
let chats = new Map<string | null, ChatState>()
let creating = false
let previewRevision = 0
const jobs = new Map<string | null, () => void>()

let snapshot: AssistantChatSnapshot = {
  activeThreadId,
  chats,
  creating,
  previewRevision,
}
let bgSnapshot: AssistantBackgroundState = {
  runningCount: 0,
  hasPendingPlan: false,
}

const listeners = new Set<() => void>()

function rebuildSnapshots() {
  snapshot = { activeThreadId, chats, creating, previewRevision }
  let runningCount = 0
  let hasPendingPlan = false
  for (const chat of chats.values()) {
    if (chat.request !== null) runningCount += 1
    if (chat.pendingPlan !== null) hasPendingPlan = true
  }
  if (runningCount !== bgSnapshot.runningCount || hasPendingPlan !== bgSnapshot.hasPendingPlan) {
    bgSnapshot = { runningCount, hasPendingPlan }
  }
}

function emit() {
  rebuildSnapshots()
  for (const listener of [...listeners]) listener()
}

export function subscribeAssistantChatStore(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getAssistantChatSnapshot(): AssistantChatSnapshot {
  return snapshot
}

export function getAssistantBackgroundState(): AssistantBackgroundState {
  return bgSnapshot
}

export function useAssistantChatStore(): AssistantChatSnapshot {
  return useSyncExternalStore(
    subscribeAssistantChatStore,
    getAssistantChatSnapshot,
    getAssistantChatSnapshot,
  )
}

export function useAssistantBackgroundState(): AssistantBackgroundState {
  return useSyncExternalStore(
    subscribeAssistantChatStore,
    getAssistantBackgroundState,
    getAssistantBackgroundState,
  )
}

export function setAssistantActiveThread(id: string | null): void {
  if (activeThreadId === id) return
  activeThreadId = id
  setLastActiveThreadId(id)
  emit()
}

export function updateAssistantChat(
  changes: Partial<ChatState>,
  id: string | null = activeThreadId,
  expectedRequest?: AbortController,
): void {
  const current = chats.get(id)
  if (expectedRequest && current?.request !== expectedRequest) return
  const next = new Map(chats)
  next.set(id, { ...(current ?? EMPTY_CHAT_STATE), ...changes })
  chats = next
  emit()
}

export function stopAssistantThreadJob(id: string | null): void {
  const stop = jobs.get(id)
  if (stop) {
    jobs.delete(id)
    stop()
  }
}

export function abortAllAssistantJobs(options?: { clearState?: boolean }): void {
  for (const stop of jobs.values()) stop()
  jobs.clear()
  if (options?.clearState) {
    chats = new Map()
    activeThreadId = null
    setLastActiveThreadId(null)
    creating = false
    emit()
  }
}

let trackedSettings = getAssistantSettings()
subscribeAssistantSettings(() => {
  const next = getAssistantSettings()
  const shouldAbort =
    (!next.enabled && trackedSettings.enabled) ||
    next.apiKey !== trackedSettings.apiKey
  trackedSettings = next
  if (shouldAbort) {
    abortAllAssistantJobs()
  }
})

onAssistantProfileChange(() => {
  abortAllAssistantJobs({ clearState: true })
  activeThreadId = getLastActiveThreadId()
  trackedSettings = getAssistantSettings()
  emit()
})

let previousThreadIds: string[] = []

export function pruneRemovedAssistantThreads(existingIds: readonly string[]): void {
  const idSet = new Set(existingIds)
  if (activeThreadId && !idSet.has(activeThreadId)) {
    activeThreadId = existingIds[0] ?? null
    setLastActiveThreadId(activeThreadId)
  }
  const removed = previousThreadIds.filter(id => !idSet.has(id))
  previousThreadIds = [...idSet]
  if (removed.length > 0) {
    for (const id of removed) {
      stopAssistantThreadJob(id)
    }
    const next = new Map(chats)
    let changed = false
    for (const id of removed) {
      if (next.delete(id)) changed = true
    }
    if (changed) chats = next
  }
  if (snapshot.activeThreadId !== activeThreadId || removed.length > 0) {
    emit()
  }
}

export async function createAssistantThread(
  db: PlannerDatabase,
  locale: Locale,
): Promise<string | null> {
  if (creating) return null
  creating = true
  emit()
  try {
    const created = await createThread(db)
    activeThreadId = created.id
    setLastActiveThreadId(created.id)
    return created.id
  } catch (error) {
    updateAssistantChat({ errorMsg: formatPlanExecutionError(error, null, locale) })
    return null
  } finally {
    creating = false
    emit()
  }
}

export async function deleteAssistantThread(db: PlannerDatabase, id: string): Promise<void> {
  stopAssistantThreadJob(id)
  await deleteThread(db, id)
}

export type AssistantTurnRunner = (options: {
  db: PlannerDatabase
  threadId: string
  userText: string
  userMessageId?: string
  attachments?: readonly PreparedAttachment[]
  repairContext?: PlanRepairContext
  signal?: AbortSignal
  apiKey: string
  model?: string
  today: string
  timeZone: string
  locale?: Locale
}) => Promise<AssistantTurnResult>

export async function runAssistantChatTurn(params: {
  db: PlannerDatabase
  threadId: string | null
  turn: ChatTurn
  apiKey: string
  model: string
  timeZone: string
  locale: Locale
  turnRunner?: AssistantTurnRunner
  skipSummarization?: boolean
}): Promise<void> {
  const { db, turn, apiKey, model, timeZone, locale } = params
  let threadId = params.threadId
  const existing = chats.get(threadId) ?? EMPTY_CHAT_STATE
  if (existing.request !== null || existing.applyingPlan || existing.preparingFiles || creating) {
    return
  }

  const controller = new AbortController()
  const stop = () => controller.abort()
  let messageId = turn.messageId
  const { text, attachments, repairContext } = turn
  const starting: Partial<ChatState> = { request: controller, errorMsg: null, retry: null }

  updateAssistantChat(starting, threadId)
  stopAssistantThreadJob(threadId)
  jobs.set(threadId, stop)

  try {
    if (!threadId) {
      creating = true
      emit()
      const created = await createThread(db)
      jobs.delete(null)
      const previousDraft = chats.get(null) ?? EMPTY_CHAT_STATE
      threadId = created.id
      jobs.set(threadId, stop)
      activeThreadId = threadId
      setLastActiveThreadId(threadId)
      const next = new Map(chats)
      next.set(threadId, { ...previousDraft, ...starting })
      next.delete(null)
      chats = next
      creating = false
      emit()
    }

    controller.signal.throwIfAborted()
    // Retry the saved user message with its original files; never append it twice.
    if (!messageId) {
      const previews = attachments.flatMap(item => item.previewDataUrl
        ? [{ id: item.id, mimeType: item.mimeType, previewDataUrl: item.previewDataUrl }]
        : [])
      const saved = await appendMessage(db, {
        threadId,
        role: 'user',
        text,
        ...(attachments.length ? { attachments: attachments.map(toMessageAttachment) } : {}),
        ...(previews.length ? { attachmentPreviews: previews } : {}),
      })
      messageId = saved.id
      if (previews.length) {
        previewRevision += 1
        emit()
      }
      if (!repairContext) {
        updateAssistantChat({ composerText: '', pendingAttachments: [] }, threadId, controller)
      }
    }

    controller.signal.throwIfAborted()
    let runner = params.turnRunner
    let scheduleIdle: typeof import('./gemini').scheduleIdleSummarization | undefined
    if (!runner) {
      const gemini = await import('./gemini')
      runner = gemini.runAssistantTurn
      scheduleIdle = gemini.scheduleIdleSummarization
    }
    controller.signal.throwIfAborted()
    const result = await runner({
      db,
      threadId,
      userText: text,
      userMessageId: messageId,
      attachments,
      repairContext,
      signal: controller.signal,
      apiKey,
      model,
      today: Temporal.Now.plainDateISO(timeZone).toString(),
      timeZone,
      locale,
    })
    controller.signal.throwIfAborted()
    await appendMessage(db, { threadId, role: 'assistant', text: result.text })
    updateAssistantChat({
      pendingPlan: result.pendingPlan,
      selectedKeys: new Set(result.pendingPlan?.items.map(item => item.key)),
      planApplyError: null,
    }, threadId, controller)
    if (!controller.signal.aborted && !params.skipSummarization && scheduleIdle) {
      jobs.set(threadId, scheduleIdle({
        db,
        threadId,
        apiKey,
        model,
        locale,
      }))
    }
  } catch (error) {
    updateAssistantChat({
      retry: messageId ? { ...turn, messageId } : null,
      errorMsg: controller.signal.aborted
        ? t('assistant.stopped', undefined, locale)
        : formatPlanExecutionError(error, null, locale),
    }, threadId, controller)
  } finally {
    if (!threadId && creating) {
      creating = false
      emit()
    }
    if (jobs.get(threadId) === stop) jobs.delete(threadId)
    updateAssistantChat({ request: null }, threadId, controller)
  }
}

export function resetAssistantChatStoreForTests(): void {
  abortAllAssistantJobs({ clearState: true })
  previousThreadIds = []
  previewRevision = 0
  trackedSettings = getAssistantSettings()
  emit()
}
