import { useSyncExternalStore } from 'react'
import type { PlannerDatabase } from '../data/database'

export type SyncState = 'idle' | 'syncing' | 'offline' | 'error'

export interface SyncStatusSnapshot {
  status: SyncState
  lastSyncedAt: number | null
  pendingCount: number
  conflictCount: number
  error: string | null
}

let currentStatus: SyncStatusSnapshot = {
  status: 'idle',
  lastSyncedAt: null,
  pendingCount: 0,
  conflictCount: 0,
  error: null,
}

const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of [...listeners]) {
    listener()
  }
}

export function getSyncStatus(): SyncStatusSnapshot {
  return currentStatus
}

export function setSyncStatusPatch(patch: Partial<SyncStatusSnapshot>): void {
  const next: SyncStatusSnapshot = {
    status: patch.status ?? currentStatus.status,
    lastSyncedAt: patch.lastSyncedAt !== undefined ? patch.lastSyncedAt : currentStatus.lastSyncedAt,
    pendingCount: patch.pendingCount ?? currentStatus.pendingCount,
    conflictCount: patch.conflictCount ?? currentStatus.conflictCount,
    error: patch.error !== undefined ? patch.error : currentStatus.error,
  }
  if (
    next.status === currentStatus.status &&
    next.lastSyncedAt === currentStatus.lastSyncedAt &&
    next.pendingCount === currentStatus.pendingCount &&
    next.conflictCount === currentStatus.conflictCount &&
    next.error === currentStatus.error
  ) {
    return
  }
  currentStatus = next
  emit()
}

export function resetSyncStatusForTests(): void {
  currentStatus = {
    status: 'idle',
    lastSyncedAt: null,
    pendingCount: 0,
    conflictCount: 0,
    error: null,
  }
  emit()
}

export function subscribeSyncStatus(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useSyncStatus(): SyncStatusSnapshot {
  return useSyncExternalStore(subscribeSyncStatus, getSyncStatus, getSyncStatus)
}

export async function refreshSyncCounts(db: PlannerDatabase): Promise<{ pendingCount: number; conflictCount: number; lastSyncedAt: number | null }> {
  if (!db.isOpen()) {
    return {
      pendingCount: currentStatus.pendingCount,
      conflictCount: currentStatus.conflictCount,
      lastSyncedAt: currentStatus.lastSyncedAt,
    }
  }
  try {
    const [syncRows, conflictCount, lastSyncedEntry] = await db.transaction(
      'r',
      [db.syncRows, db.syncConflicts, db.syncMeta],
      async () => Promise.all([
        db.syncRows.toArray(),
        db.syncConflicts.count(),
        db.syncMeta.get('lastSyncedAt'),
      ]),
    )
    const pendingCount = syncRows.filter(row => row.dirty).length
    const lastSyncedAt = typeof lastSyncedEntry?.value === 'number' ? lastSyncedEntry.value : null
    setSyncStatusPatch({
      pendingCount,
      conflictCount,
      ...(lastSyncedAt !== null ? { lastSyncedAt } : {}),
    })
    return { pendingCount, conflictCount, lastSyncedAt }
  } catch {
    return {
      pendingCount: currentStatus.pendingCount,
      conflictCount: currentStatus.conflictCount,
      lastSyncedAt: currentStatus.lastSyncedAt,
    }
  }
}
