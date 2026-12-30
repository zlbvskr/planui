import type { Temporal } from '@js-temporal/polyfill'
import type { SyncTableName } from '../data/sync-tracking'
import { instantCompare } from '../time/intervals'
import type { Task } from '../domain/types'

export const SYNC_CLOCK_SKEW_MAX_MS = 5 * 60 * 1000
export const SYNC_PUSH_DEBOUNCE_MS = 2000
export const SYNC_PUSH_BATCH_LIMIT = 400
export const SYNC_TOMBSTONE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
export const SYNC_BACKOFF_BASE_MS = 2000
export const SYNC_BACKOFF_MAX_MS = 5 * 60 * 1000
export const SYNC_LEADER_LOCK_NAME = 'planui:sync-leader-v1'

export interface CloudSyncDoc {
  data: Record<string, unknown> | null
  deleted: boolean
  clientModifiedAt: number
  deviceId: string
  serverUpdatedAt: number | null
}

export interface PullDocEvent {
  table: SyncTableName
  recordId: string
  doc: CloudSyncDoc
}

export type DocTransactionDecision =
  | { action: 'write'; payload: Omit<CloudSyncDoc, 'serverUpdatedAt'> }
  | { action: 'skip'; serverVersion: number | null }
  | { action: 'cloud-wins'; serverVersion: number; cloudDoc: CloudSyncDoc }

export type DocTransactionResult =
  | { outcome: 'committed'; serverVersion: number; payload: Omit<CloudSyncDoc, 'serverUpdatedAt'> }
  | { outcome: 'skipped'; serverVersion: number | null }
  | { outcome: 'cloud-wins'; serverVersion: number; cloudDoc: CloudSyncDoc }

export interface FirestoreSyncAdapter {
  replaceCloudAtomically(uid: string, writes: readonly import('./replacement').ReplacementWrite[], active: () => boolean): Promise<void>
  runDocTransaction(
    uid: string,
    table: SyncTableName,
    recordId: string,
    resolver: (cloudDoc: CloudSyncDoc | null) => Promise<DocTransactionDecision> | DocTransactionDecision,
  ): Promise<DocTransactionResult>

  subscribeTableSince(
    uid: string,
    table: SyncTableName,
    sinceServerMs: number,
    onBatch: (events: PullDocEvent[], maxServerMs: number | null, serverConfirmed: boolean) => void,
    onError: (error: unknown) => void,
  ): () => void

  hasCloudData(uid: string): Promise<boolean>

  fetchAllCloudDocs(uid: string): Promise<PullDocEvent[]>

  deleteAllUserCloudData(uid: string): Promise<number>

  deleteAssistantCloudData(uid: string): Promise<number>
}

export type CompletionHistoryEntry = Task['completionHistory'][number]

export function clampClientModifiedAt(clientModifiedAt: number, nowMs = Date.now()): number {
  if (!Number.isFinite(clientModifiedAt) || clientModifiedAt < 0) return nowMs
  return Math.min(clientModifiedAt, nowMs + SYNC_CLOCK_SKEW_MAX_MS)
}

export function compareSyncRecency(
  aTime: number,
  aDeviceId: string,
  bTime: number,
  bDeviceId: string,
): number {
  if (aTime !== bTime) return aTime - bTime
  if (aDeviceId === bDeviceId) return 0
  return aDeviceId > bDeviceId ? 1 : -1
}

export function mergeCompletionHistory(
  localHistory: readonly CompletionHistoryEntry[],
  remoteHistory: readonly CompletionHistoryEntry[],
): CompletionHistoryEntry[] {
  const byKey = new Map<string, CompletionHistoryEntry>()
  for (const entry of [...localHistory, ...remoteHistory]) {
    const key = `${entry.completedAt}|${entry.restoredAt}`
    if (!byKey.has(key)) {
      byKey.set(key, entry)
    }
  }
  return [...byKey.values()].sort((a, b) => {
    try {
      return (
        instantCompare(a.completedAt, b.completedAt) ||
        instantCompare(a.restoredAt, b.restoredAt)
      )
    } catch {
      return a.completedAt.localeCompare(b.completedAt) || a.restoredAt.localeCompare(b.restoredAt)
    }
  })
}

function stableNormalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableNormalize)
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
    for (const [key, val] of entries) {
      if (val !== undefined) {
        out[key] = stableNormalize(val)
      }
    }
    return out
  }
  return value
}

export function deepEqualSyncValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(stableNormalize(a)) === JSON.stringify(stableNormalize(b))
}

export function prepareOutgoingRecord(
  table: SyncTableName,
  row: Record<string, unknown>,
): Record<string, unknown> {
  if (table === 'settings') {
    const { theme: _theme, ...withoutTheme } = row
    return withoutTheme
  }
  return row
}

export function areCloudRecordsEquivalent(
  table: SyncTableName,
  localRecord: Record<string, unknown>,
  cloudRecord: Record<string, unknown> | null,
): boolean {
  if (!cloudRecord) return false
  if (table === 'settings') {
    const { theme: _lTheme, ...localRest } = localRecord
    const { theme: _cTheme, ...cloudRest } = cloudRecord
    return deepEqualSyncValue(localRest, cloudRest)
  }
  return deepEqualSyncValue(localRecord, cloudRecord)
}

export type _UnusedTemporalTypeGuard = Temporal.Instant | null
