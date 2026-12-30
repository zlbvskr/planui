import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluateBackupReminder } from './backup-reminder'

const nowMs = Date.parse('2026-05-20T12:00:00Z')
const day = 86_400_000
const daysAgo = (days: number) => new Date(nowMs - days * day).toISOString()
const profile = { nowMs, firstSeenAt: daysAgo(30), lastBackupAt: null }

test('a recent cloud sync suppresses the reminder until seven full days have passed', () => {
  const options = { ...profile, syncEnabled: true }
  const recent = evaluateBackupReminder({ ...options, lastSyncedAt: nowMs - 7 * day + 1 })
  assert.equal(recent.isOverdue, false)
  assert.equal(recent.daysSinceLastBackup, null)
  const stale = evaluateBackupReminder({ ...options, lastSyncedAt: nowMs - 7 * day })
  assert.equal(stale.isOverdue, true)
  assert.equal(stale.daysSinceLastSync, 7)
})

test('a recent JSON export postpones the reminder even when cloud sync has stopped', () => {
  const options = { ...profile, syncEnabled: true, lastSyncedAt: nowMs - 20 * day }
  assert.equal(evaluateBackupReminder({ ...options, lastBackupAt: daysAgo(6) }).isOverdue, false)
  assert.equal(evaluateBackupReminder({ ...options, lastBackupAt: daysAgo(7) }).isOverdue, true)
})

test('local profiles and profiles awaiting their first sync use the first-seen date', () => {
  for (const syncEnabled of [false, true]) {
    const options = { ...profile, syncEnabled, lastSyncedAt: null }
    assert.equal(evaluateBackupReminder({ ...options, firstSeenAt: daysAgo(6) }).isOverdue, false)
    assert.equal(evaluateBackupReminder({ ...options, firstSeenAt: daysAgo(7) }).isOverdue, true)
  }
  assert.equal(evaluateBackupReminder({ ...profile, syncEnabled: false, lastSyncedAt: nowMs }).isOverdue, true)
})
