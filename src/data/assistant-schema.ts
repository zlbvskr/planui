import { z } from 'zod'

/**
 * Assistant tables are LOCAL, NON-DOMAIN tables. They are intentionally not part of
 * `tableNames`/`schemas` in src/domain, so validateDataset, repairDataset and the JSON backup
 * never see them. They are registered in the sync tracking layer and sync engine only
 * (Firestore layout users/{uid}/{table}/{id}, tombstones, last-write-wins, no integrity repair).
 */
export const ASSISTANT_TABLE_NAMES = ['assistantThreads', 'assistantMessages', 'assistantMemory'] as const
export type AssistantTableName = (typeof ASSISTANT_TABLE_NAMES)[number]

/** Fixed id of the single "about me" memory row, so every device converges on one document. */
export const ASSISTANT_ABOUT_ME_ID = 'about-me'

export function isAssistantTableName(value: string): value is AssistantTableName {
  return (ASSISTANT_TABLE_NAMES as readonly string[]).includes(value)
}

const AssistantId = z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/)
const Stamp = z.string().min(1).max(64)
const base = { id: AssistantId, createdAt: Stamp, updatedAt: Stamp, schemaVersion: z.literal(1).default(1) }

export const AssistantThreadSchema = z.strictObject({
  ...base,
  title: z.string().max(200),
  summary: z.string().max(3000),
  /** createdAt of the newest message already condensed into `summary` (null = nothing yet). */
  summarizedUpTo: Stamp.nullable(),
})

export const AssistantMessageAttachmentSchema = z.strictObject({
  id: AssistantId,
  name: z.string().min(1).max(180),
  mimeType: z.string().min(1).max(120),
  size: z.number().int().nonnegative().max(100 * 1024 * 1024),
  kind: z.enum(['image', 'file']),
})

export const AssistantMessageSchema = z.strictObject({
  ...base,
  threadId: AssistantId,
  role: z.enum(['user', 'assistant']),
  text: z.string().max(8000),
  planSummary: z.string().max(500).optional(),
  attachments: z.array(AssistantMessageAttachmentSchema).max(5).optional(),
})

export const AssistantMemorySchema = z.strictObject({
  ...base,
  kind: z.enum(['note', 'aboutMe']),
  text: z.string().max(1500),
  source: z.enum(['user', 'assistant']),
})

export const assistantSchemas = {
  assistantThreads: AssistantThreadSchema,
  assistantMessages: AssistantMessageSchema,
  assistantMemory: AssistantMemorySchema,
} as const

export type AssistantThread = z.output<typeof AssistantThreadSchema>
export type AssistantMessageAttachment = z.output<typeof AssistantMessageAttachmentSchema>
export type AssistantMessage = z.output<typeof AssistantMessageSchema>
export type AssistantMemoryRow = z.output<typeof AssistantMemorySchema>
export type AssistantEntities = {
  assistantThreads: AssistantThread
  assistantMessages: AssistantMessage
  assistantMemory: AssistantMemoryRow
}
