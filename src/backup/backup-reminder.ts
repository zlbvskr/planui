import { migrateLocalItem, readLocalItem, removeLocalItem, writeLocalItem } from '../data/web-storage'

export const LAST_BACKUP_AT_KEY = 'planui:last-backup-at.v1'
export const FIRST_SEEN_AT_KEY = 'planui:first-seen-at.v1'
export const BACKUP_REMINDER_THRESHOLD_DAYS = 7
const MS_PER_DAY = 86_400_000
let profile = 'guest'

function key(base: string) {
  return `${base}:${profile}`
}

export function selectBackupProfile(name: string, legacyOwner?: string) {
  if (legacyOwner) {
    for (const base of [LAST_BACKUP_AT_KEY, FIRST_SEEN_AT_KEY]) {
      migrateLocalItem(`${base}:${legacyOwner}`, [base])
    }
  }
  profile = name
}

export function clearBackupReminder() {
  removeLocalItem(key(LAST_BACKUP_AT_KEY))
  removeLocalItem(key(FIRST_SEEN_AT_KEY))
}

function parseTimestampMs(raw: string | null | undefined): number | null {
  if (!raw || typeof raw !== 'string') return null
  const ms = Date.parse(raw)
  return Number.isFinite(ms) ? ms : null
}

export function readLastBackupAt(): string | null {
  const raw = readLocalItem(key(LAST_BACKUP_AT_KEY))
  return parseTimestampMs(raw) !== null ? raw : null
}

export function recordLastBackupAt(isoTimestamp: string = new Date().toISOString()): void {
  if (parseTimestampMs(isoTimestamp) === null) return
  writeLocalItem(key(LAST_BACKUP_AT_KEY), isoTimestamp)
}

export function ensureFirstSeenAt(isoTimestamp: string = new Date().toISOString()): string {
  const existing = readLocalItem(key(FIRST_SEEN_AT_KEY))
  if (parseTimestampMs(existing) !== null) return existing!
  writeLocalItem(key(FIRST_SEEN_AT_KEY), isoTimestamp)
  return isoTimestamp
}

export function computeDaysSinceTimestamp(
  timestampIso: string | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  const ts = parseTimestampMs(timestampIso)
  if (ts === null) return null
  const diff = nowMs - ts
  if (diff <= 0) return 0
  return Math.floor(diff / MS_PER_DAY)
}

export type BackupReminderStatus = {
  lastBackupAt: string | null
  daysSinceLastBackup: number | null
  effectiveDaysWithoutBackup: number
  daysSinceLastSync: number | null
  isOverdue: boolean
}

export function evaluateBackupReminder(options?: {
  lastBackupAt?: string | null
  firstSeenAt?: string | null
  syncEnabled?: boolean
  lastSyncedAt?: number | null
  nowMs?: number
  thresholdDays?: number
}): BackupReminderStatus {
  const nowMs = options?.nowMs ?? Date.now()
  const thresholdDays = options?.thresholdDays ?? BACKUP_REMINDER_THRESHOLD_DAYS
  const lastBackupAt =
    options && 'lastBackupAt' in options ? (options.lastBackupAt ?? null) : readLastBackupAt()
  const firstSeenAt =
    options && 'firstSeenAt' in options ? (options.firstSeenAt ?? null) : readLocalItem(key(FIRST_SEEN_AT_KEY))

  const daysSinceLastBackup = computeDaysSinceTimestamp(lastBackupAt, nowMs)
  const daysSinceFirstSeen = computeDaysSinceTimestamp(firstSeenAt, nowMs)
  const effectiveDaysWithoutBackup = daysSinceLastBackup ?? daysSinceFirstSeen ?? 0
  const lastSyncedAt = options?.lastSyncedAt
  const daysSinceLastSync = options?.syncEnabled && typeof lastSyncedAt === 'number' && Number.isFinite(lastSyncedAt)
    ? Math.max(0, Math.floor((nowMs - lastSyncedAt) / MS_PER_DAY))
    : null
  const daysWithoutSync = daysSinceLastSync ?? daysSinceFirstSeen ?? 0

  return {
    lastBackupAt: daysSinceLastBackup !== null ? lastBackupAt : null,
    daysSinceLastBackup,
    effectiveDaysWithoutBackup,
    daysSinceLastSync,
    isOverdue: effectiveDaysWithoutBackup >= thresholdDays && (!options?.syncEnabled || daysWithoutSync >= thresholdDays),
  }
}
