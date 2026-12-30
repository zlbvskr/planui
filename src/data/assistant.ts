import {
  ABOUT_ME_MAX_CHARS,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MEMORY_NOTE_MAX_CHARS,
  MEMORY_NOTES_MAX,
  MESSAGE_MAX_CHARS,
  THREAD_SUMMARY_MAX_CHARS,
  THREAD_TITLE_MAX_CHARS,
} from '../assistant/limits'
import { summarizeAttachmentsForTitle } from '../assistant/attachments'
import { setLastActiveThreadId } from '../assistant/settings'
import { t } from '../i18n'
import { removeAssistantFromBackup } from '../backup/json'
import { now } from '../time/intervals'
import { StorageError } from './errors'
import {
  clearDbAttachmentPreviews,
  deleteThreadAttachmentPreviews,
  saveAttachmentPreviews,
} from './assistant-media'
import {
  ASSISTANT_ABOUT_ME_ID,
  ASSISTANT_TABLE_NAMES,
  AssistantMemorySchema,
  AssistantMessageSchema,
  AssistantThreadSchema,
  type AssistantMemoryRow,
  type AssistantMessage,
  type AssistantMessageAttachment,
  type AssistantThread,
} from './assistant-schema'
import type { PlannerDatabase } from './database'
import { runWithoutTracking } from './sync-tracking'

export async function listThreads(db: PlannerDatabase): Promise<AssistantThread[]> {
  const rows = await db.assistantThreads.toArray()
  return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
}

export async function getThread(db: PlannerDatabase, id: string): Promise<AssistantThread | undefined> {
  return db.assistantThreads.get(id)
}

export async function createThread(db: PlannerDatabase, title = ''): Promise<AssistantThread> {
  const stamp = now()
  const row = AssistantThreadSchema.parse({
    id: crypto.randomUUID(),
    title: title.trim().slice(0, THREAD_TITLE_MAX_CHARS),
    summary: '',
    summarizedUpTo: null,
    createdAt: stamp,
    updatedAt: stamp,
    schemaVersion: 1,
  })
  await db.transaction('rw', [db.assistantThreads, db.syncRows], async () => {
    await db.assistantThreads.add(row)
  })
  return row
}

export async function renameThread(db: PlannerDatabase, id: string, title: string): Promise<AssistantThread | null> {
  const trimmed = title.trim().slice(0, THREAD_TITLE_MAX_CHARS)
  return db.transaction('rw', [db.assistantThreads, db.syncRows], async () => {
    const existing = await db.assistantThreads.get(id)
    if (!existing) return null
    const updated = AssistantThreadSchema.parse({
      ...existing,
      title: trimmed,
      updatedAt: now(),
      schemaVersion: 1,
    })
    await db.assistantThreads.put(updated)
    return updated
  })
}

export async function deleteThread(db: PlannerDatabase, id: string): Promise<void> {
  await db.transaction('rw', [db.assistantThreads, db.assistantMessages, db.syncRows], async () => {
    const msgs = await db.assistantMessages.where('threadId').equals(id).primaryKeys()
    if (msgs.length > 0) {
      await db.assistantMessages.bulkDelete(msgs)
    }
    await db.assistantThreads.delete(id)
  })
  await deleteThreadAttachmentPreviews(db.name, id)
}

export async function updateThreadSummary(
  db: PlannerDatabase,
  id: string,
  summary: string,
  summarizedUpTo: string,
): Promise<void> {
  await db.transaction('rw', [db.assistantThreads, db.syncRows], async () => {
    const existing = await db.assistantThreads.get(id)
    if (!existing) return
    const updated = AssistantThreadSchema.parse({
      ...existing,
      summary: summary.trim().slice(0, THREAD_SUMMARY_MAX_CHARS),
      summarizedUpTo,
      updatedAt: now(),
      schemaVersion: 1,
    })
    await db.assistantThreads.put(updated)
  })
}

export async function listThreadMessages(db: PlannerDatabase, threadId: string): Promise<AssistantMessage[]> {
  const rows = await db.assistantMessages.where('threadId').equals(threadId).toArray()
  return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
}

export async function appendMessage(
  db: PlannerDatabase,
  input: {
    threadId: string
    role: 'user' | 'assistant'
    text: string
    planSummary?: string
    attachments?: readonly AssistantMessageAttachment[]
    attachmentPreviews?: readonly { id: string; mimeType: string; previewDataUrl: string }[]
  },
): Promise<AssistantMessage> {
  const stamp = now()
  const cleanText = input.text.trim().slice(0, MESSAGE_MAX_CHARS)
  const cleanPlanSummary = input.planSummary?.trim().slice(0, 500)
  const cleanAttachments =
    input.attachments && input.attachments.length > 0
      ? input.attachments.slice(0, MAX_ATTACHMENTS_PER_MESSAGE)
      : undefined
  const message = AssistantMessageSchema.parse({
    id: crypto.randomUUID(),
    threadId: input.threadId,
    role: input.role,
    text: cleanText,
    ...(cleanPlanSummary ? { planSummary: cleanPlanSummary } : {}),
    ...(cleanAttachments ? { attachments: cleanAttachments } : {}),
    createdAt: stamp,
    updatedAt: stamp,
    schemaVersion: 1,
  })

  await db.transaction('rw', [db.assistantThreads, db.assistantMessages, db.syncRows], async () => {
    const thread = await db.assistantThreads.get(input.threadId)
    if (!thread) throw new StorageError('conflict', t('error.conflict'))
    await db.assistantMessages.add(message)
    const autoTitleSource = cleanText
      ? cleanText.replace(/\s+/g, ' ').slice(0, 48)
      : cleanAttachments
        ? summarizeAttachmentsForTitle(cleanAttachments)
        : ''
    const autoTitle =
      !thread.title.trim() && input.role === 'user' && autoTitleSource
        ? autoTitleSource
        : thread.title
    const updatedThread = AssistantThreadSchema.parse({
      ...thread,
      title: autoTitle,
      updatedAt: stamp,
      schemaVersion: 1,
    })
    await db.assistantThreads.put(updatedThread)
  })

  if (input.attachmentPreviews && input.attachmentPreviews.length > 0) {
    await saveAttachmentPreviews(db.name, input.threadId, message.id, input.attachmentPreviews, stamp)
  }

  return message
}

export async function getAboutMe(db: PlannerDatabase): Promise<AssistantMemoryRow | null> {
  const row = await db.assistantMemory.get(ASSISTANT_ABOUT_ME_ID)
  return row && row.kind === 'aboutMe' ? row : null
}

export async function saveAboutMe(db: PlannerDatabase, text: string): Promise<AssistantMemoryRow | null> {
  const trimmed = text.trim().slice(0, ABOUT_ME_MAX_CHARS)
  return db.transaction('rw', [db.assistantMemory, db.syncRows], async () => {
    const existing = await db.assistantMemory.get(ASSISTANT_ABOUT_ME_ID)
    if (!trimmed) {
      if (existing) await db.assistantMemory.delete(ASSISTANT_ABOUT_ME_ID)
      return null
    }
    const stamp = now()
    const row = AssistantMemorySchema.parse({
      id: ASSISTANT_ABOUT_ME_ID,
      kind: 'aboutMe',
      text: trimmed,
      source: 'user',
      createdAt: existing?.createdAt ?? stamp,
      updatedAt: stamp,
      schemaVersion: 1,
    })
    await db.assistantMemory.put(row)
    return row
  })
}

export async function listMemoryNotes(db: PlannerDatabase): Promise<AssistantMemoryRow[]> {
  const rows = await db.assistantMemory.where('kind').equals('note').toArray()
  return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
}

export async function addMemoryNote(
  db: PlannerDatabase,
  text: string,
  source: 'user' | 'assistant' = 'user',
): Promise<AssistantMemoryRow | null> {
  const trimmed = text.trim().slice(0, MEMORY_NOTE_MAX_CHARS)
  if (!trimmed) return null
  return db.transaction('rw', [db.assistantMemory, db.syncRows], async () => {
    const existing = await db.assistantMemory.where('kind').equals('note').toArray()
    const duplicate = existing.find(n => n.text.trim().toLowerCase() === trimmed.toLowerCase())
    if (duplicate) return duplicate
    if (existing.length >= MEMORY_NOTES_MAX) return null
    const stamp = now()
    const row = AssistantMemorySchema.parse({
      id: crypto.randomUUID(),
      kind: 'note',
      text: trimmed,
      source,
      createdAt: stamp,
      updatedAt: stamp,
      schemaVersion: 1,
    })
    await db.assistantMemory.add(row)
    return row
  })
}

export async function updateMemoryNote(
  db: PlannerDatabase,
  id: string,
  text: string,
): Promise<AssistantMemoryRow | null> {
  const trimmed = text.trim().slice(0, MEMORY_NOTE_MAX_CHARS)
  if (!trimmed) return null
  return db.transaction('rw', [db.assistantMemory, db.syncRows], async () => {
    const existing = await db.assistantMemory.get(id)
    if (!existing || existing.kind !== 'note') return null
    const updated = AssistantMemorySchema.parse({
      ...existing,
      text: trimmed,
      updatedAt: now(),
      schemaVersion: 1,
    })
    await db.assistantMemory.put(updated)
    return updated
  })
}

export async function deleteMemoryNote(db: PlannerDatabase, id: string): Promise<void> {
  await db.transaction('rw', [db.assistantMemory, db.syncRows], async () => {
    await db.assistantMemory.delete(id)
  })
}

export type MemoryNoteReference = Pick<AssistantMemoryRow, 'id' | 'text'>

export async function applyMemoryProposal(
  db: PlannerDatabase,
  proposal: { add?: readonly string[]; remove?: readonly MemoryNoteReference[] },
): Promise<{ added: string[]; removed: string[] }> {
  const toAdd = (proposal.add ?? [])
    .map(item => item.trim().slice(0, MEMORY_NOTE_MAX_CHARS))
    .filter(item => item.length > 0)
  const toRemove = new Map((proposal.remove ?? []).map(note => [note.id, note.text]))

  if (toAdd.length === 0 && toRemove.size === 0) {
    return { added: [], removed: [] }
  }

  return db.transaction('rw', [db.assistantMemory, db.syncRows], async () => {
    const notes = await db.assistantMemory.where('kind').equals('note').toArray()
    const removed: string[] = []
    const remaining: AssistantMemoryRow[] = []

    for (const note of notes) {
      if (toRemove.get(note.id) === note.text) removed.push(note.text)
      else remaining.push(note)
    }
    if (removed.length !== toRemove.size) {
      throw new StorageError('conflict', t('assistant.memoryMismatch'))
    }
    if (toRemove.size) await db.assistantMemory.bulkDelete([...toRemove.keys()])

    const added: string[] = []
    const seen = new Set(remaining.map(n => n.text.trim().toLowerCase()))
    for (const text of toAdd) {
      if (remaining.length + added.length >= MEMORY_NOTES_MAX) break
      const lower = text.toLowerCase()
      if (seen.has(lower)) continue
      seen.add(lower)
      const stamp = now()
      const row = AssistantMemorySchema.parse({
        id: crypto.randomUUID(),
        kind: 'note',
        text,
        source: 'assistant',
        createdAt: stamp,
        updatedAt: stamp,
        schemaVersion: 1,
      })
      await db.assistantMemory.add(row)
      added.push(text)
    }

    return { added, removed }
  })
}

export async function wipeAllAssistantData(
  db: PlannerDatabase,
  options?: { uid?: string | null; deleteCloud?: (uid: string) => Promise<number> },
): Promise<void> {
  if (options?.uid && options.deleteCloud) {
    await options.deleteCloud(options.uid)
  }
  await db.transaction(
    'rw',
    [...db.assistantTables, db.syncRows, db.syncMeta, db.syncConflicts],
    async () => {
      await runWithoutTracking(async () => {
        await db.assistantThreads.clear()
        await db.assistantMessages.clear()
        await db.assistantMemory.clear()
        const recovery = await db.syncMeta.get('recoveryBeforeReplace')
        if (typeof recovery?.value === 'string') {
          await db.syncMeta.put({ ...recovery, value: removeAssistantFromBackup(recovery.value) })
        }
      })
      const assistantSet = new Set<string>(ASSISTANT_TABLE_NAMES)
      const syncKeys = (await db.syncRows.toArray())
        .filter(r => assistantSet.has(r.table))
        .map(r => r.key)
      if (syncKeys.length > 0) await db.syncRows.bulkDelete(syncKeys)

      const conflictKeys = (await db.syncConflicts.toArray())
        .filter(c => assistantSet.has(c.table))
        .map(c => c.key)
      if (conflictKeys.length > 0) await db.syncConflicts.bulkDelete(conflictKeys)

      for (const table of ASSISTANT_TABLE_NAMES) {
        await db.syncMeta.put({ key: `lastPulledAt:${table}`, value: null })
      }
    },
  )
  await clearDbAttachmentPreviews(db.name)
  setLastActiveThreadId(null)
}
