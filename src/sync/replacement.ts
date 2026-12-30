import { serializeBackup, type AssistantBackup } from '../backup/json'
import { makeSyncId, makeSyncKey, SYNC_TABLE_NAMES, type SyncTableName } from '../data/sync-tracking'
import type { Dataset } from '../domain/types'
import { deepEqualSyncValue, prepareOutgoingRecord, type CloudSyncDoc, type PullDocEvent } from './types'

export interface ReplacementWrite {
  table: SyncTableName
  recordId: string
  expected: CloudSyncDoc | null
  payload: Omit<CloudSyncDoc, 'serverUpdatedAt'>
}

// Preserve the previous cloud data locally *before* attempting a replacement.
// Unreadable snapshots must fail validation rather than losing records silently.
export function cloudRecovery(docs: readonly PullDocEvent[], local: Dataset) {
  const groups = Object.fromEntries(SYNC_TABLE_NAMES.map(name => [name, []])) as unknown as Dataset & AssistantBackup
  for (const { doc, table } of docs) {
    if (!doc.deleted) (groups[table] as unknown[]).push(doc.data)
  }
  const { assistantThreads, assistantMessages, assistantMemory, ...data } = groups
  if (!data.settings.length) data.settings = local.settings
  return serializeBackup(data, { assistantThreads, assistantMessages, assistantMemory })
}

export function replacementWrites(
  local: Dataset & AssistantBackup, remote: readonly PullDocEvent[], deviceId: string, clientModifiedAt: number,
): ReplacementWrite[] {
  const remaining = new Map(remote.map(entry => [makeSyncKey(entry.table, entry.recordId), entry]))
  const result: ReplacementWrite[] = []
  for (const table of SYNC_TABLE_NAMES) {
    for (const row of local[table]) {
      const key = makeSyncKey(table, row.id)
      const expected = remaining.get(key)?.doc ?? null
      remaining.delete(key)
      const data = prepareOutgoingRecord(table, row)
      if (!expected?.deleted && deepEqualSyncValue(expected?.data, data)) continue
      result.push({ table, recordId: makeSyncId(table, row.id), expected,
        payload: { data, deleted: false, deviceId, clientModifiedAt } })
    }
  }
  for (const { table, recordId, doc } of remaining.values()) {
    if (doc.deleted) continue
    // Other signed-in devices must see removals via the ordinary sync protocol.
    result.push({ table, recordId, expected: doc,
      payload: { data: null, deleted: true, deviceId, clientModifiedAt } })
  }
  return result
}

export class ReplacementConflict extends Error {}

// Firestore requires reads before writes. Compare the exact preview even when
// the SDK retries the transaction. A concurrent edit invalidates the decision.
export async function stageReplacement(
  writes: readonly ReplacementWrite[],
  read: (entry: ReplacementWrite) => Promise<CloudSyncDoc | null>,
  stage: (entry: ReplacementWrite) => void,
  active: () => boolean,
) {
  const live = await Promise.all(writes.map(read))
  if (!active() || writes.some((item, i) => !deepEqualSyncValue(item.expected, live[i]))) {
    throw new ReplacementConflict()
  }
  for (const entry of writes) stage(entry)
}
