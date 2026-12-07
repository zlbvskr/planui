import Dexie, { type Table } from 'dexie'

/**
 * Local-only IndexedDB store for assistant attachment previews (e.g., compressed image data URLs).
 * Kept completely separate from `PlannerDatabase` so binary previews never bloat Firestore sync,
 * never count toward the 1MB Firestore document limit, and never trigger planner schema migrations.
 */
export interface AssistantMediaRow {
  id: string
  dbName: string
  threadId: string
  messageId: string
  mimeType: string
  previewDataUrl: string
  createdAt: string
}

class AssistantMediaDatabase extends Dexie {
  previews!: Table<AssistantMediaRow, string>

  constructor(name = 'planui:assistant-media') {
    super(name)
    this.version(1).stores({
      previews: 'id,dbName,threadId,messageId,[dbName+threadId]',
    })
  }
}

let singletonMediaDb: AssistantMediaDatabase | null = null

function getMediaDb(): AssistantMediaDatabase {
  if (!singletonMediaDb) {
    singletonMediaDb = new AssistantMediaDatabase()
  }
  return singletonMediaDb
}

export async function saveAttachmentPreviews(
  dbName: string,
  threadId: string,
  messageId: string,
  entries: readonly { id: string; mimeType: string; previewDataUrl: string }[],
  createdAt: string,
): Promise<void> {
  if (entries.length === 0) return
  try {
    const mediaDb = getMediaDb()
    await mediaDb.previews.bulkPut(
      entries.map(entry => ({
        id: entry.id,
        dbName,
        threadId,
        messageId,
        mimeType: entry.mimeType,
        previewDataUrl: entry.previewDataUrl,
        createdAt,
      })),
    )
  } catch {
    // Local preview caching is best-effort; never block sending or message persistence.
  }
}

export async function listThreadAttachmentPreviews(
  dbName: string,
  threadId: string,
): Promise<Record<string, string>> {
  try {
    const mediaDb = getMediaDb()
    const rows = await mediaDb.previews.where('[dbName+threadId]').equals([dbName, threadId]).toArray()
    const map: Record<string, string> = {}
    for (const row of rows) {
      map[row.id] = row.previewDataUrl
    }
    return map
  } catch {
    return {}
  }
}

export async function deleteThreadAttachmentPreviews(dbName: string, threadId: string): Promise<void> {
  try {
    const mediaDb = getMediaDb()
    const keys = await mediaDb.previews.where('[dbName+threadId]').equals([dbName, threadId]).primaryKeys()
    if (keys.length > 0) {
      await mediaDb.previews.bulkDelete(keys)
    }
  } catch {
    // Best-effort cleanup.
  }
}

export async function clearDbAttachmentPreviews(dbName: string): Promise<void> {
  try {
    const mediaDb = getMediaDb()
    const keys = await mediaDb.previews.where('dbName').equals(dbName).primaryKeys()
    if (keys.length > 0) {
      await mediaDb.previews.bulkDelete(keys)
    }
  } catch {
    // Best-effort cleanup.
  }
}
