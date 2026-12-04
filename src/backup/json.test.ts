import test from 'node:test'
import assert from 'node:assert/strict'
import { BACKUP_FORMAT, BACKUP_VERSION, inspectBackup, parseBackup } from './json'
import { computeDaysSinceTimestamp, evaluateBackupReminder } from './backup-reminder'
import { migrateLocalItem } from '../data/web-storage'
import { normalizeBasePath } from '../pwa/base-path'
import { setLocale } from '../i18n'
import { StorageError } from '../data/errors'

function makeUuid(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
}

function buildLargeDataset(taskCount = 520) {
  const ts = '2026-12-01T10:00:00Z'
  const sphereId = makeUuid(10)
  const folderId = makeUuid(20)
  const projectId = makeUuid(30)
  const tasks = Array.from({ length: taskCount }, (_, i) => ({
    id: makeUuid(1000 + i),
    title: `Завдання №${i + 1} — Кирилиця 💡🚀🇺🇦👨‍👩‍👧‍👦`,
    projectId: i % 2 === 0 ? projectId : null,
    stageId: null,
    folderId: undefined,
    isReady: i % 3 === 0,
    state: 'open' as const,
    readyState: i % 3 === 0 ? ('ready' as const) : ('waiting' as const),
    defaultDurationMinutes: 30,
    completedAt: null,
    completionContext: null,
    completionHistory: [],
    deadline: null,
    measure: i % 5 === 0 ? { kind: 'numeric' as const, unit: 'currency', current: i, target: 1000 } : null,
    order: i,
    schemaVersion: 1 as const,
    createdAt: ts,
    updatedAt: ts,
  })).map(({ folderId: _unused, ...rest }) => rest)

  return {
    settings: [
      {
        id: makeUuid(1),
        singleton: 'app' as const,
        plannerTimeZone: 'Europe/Kyiv',
        defaultDurationMinutes: 30,
        timeStepMinutes: 15,
        language: 'uk' as const,
        theme: 'dark' as const,
        weekStart: 'monday' as const,
        timeFormat: '24h' as const,
        currency: 'UAH' as const,
        schemaVersion: 1 as const,
        createdAt: ts,
        updatedAt: ts,
      },
    ],
    spheres: [
      {
        id: sphereId,
        name: 'Здоров’я та спорт 🏃‍♂️',
        color: '#8FB89A',
        order: 0,
        measure: null,
        tenDescription: 'Енергія щодня ✨',
        archivedAt: null,
        schemaVersion: 1 as const,
        createdAt: ts,
        updatedAt: ts,
      },
    ],
    balanceEntries: [
      {
        id: makeUuid(11),
        sphereId,
        score: 8,
        assessedAt: ts,
        localDate: '2026-12-01',
        timeZone: 'Europe/Kyiv',
        tenDescriptionSnapshot: 'Енергія щодня ✨',
        sphereNameSnapshot: 'Здоров’я та спорт 🏃‍♂️',
        schemaVersion: 1 as const,
        createdAt: ts,
        updatedAt: ts,
      },
    ],
    folders: [
      {
        id: folderId,
        title: 'Особисті справи 📁',
        color: '#7EA8BE',
        deadline: null,
        measure: null,
        order: 0,
        schemaVersion: 1 as const,
        createdAt: ts,
        updatedAt: ts,
      },
    ],
    projects: [
      {
        id: projectId,
        title: 'Запуск PlanUI 🎯',
        folderId,
        deadline: '2026-12-31',
        measure: null,
        progressMode: 'tasks' as const,
        archivedAt: null,
        order: 0,
        schemaVersion: 1 as const,
        createdAt: ts,
        updatedAt: ts,
      },
    ],
    stages: [],
    tasks,
    taskPlacements: [],
    goals: [
      {
        id: makeUuid(40),
        title: 'Реліз 1.0 🔥',
        sphereId,
        folderId: null,
        startDate: '2026-12-01',
        deadline: '2026-12-31',
        measure: { kind: 'numeric' as const, unit: 'currency', current: 500, target: 2000 },
        completedAt: null,
        archivedAt: null,
        order: 0,
        schemaVersion: 1 as const,
        createdAt: ts,
        updatedAt: ts,
      },
    ],
    shiftTemplates: [],
    shifts: [],
    events: [
      {
        id: makeUuid(50),
        title: 'Зустріч команди 🤝',
        date: '2026-12-03',
        timeZone: 'Europe/Kyiv',
        color: '#D6B65A',
        timing: { kind: 'allDay' as const },
        measure: null,
        order: 0,
        schemaVersion: 1 as const,
        createdAt: ts,
        updatedAt: ts,
      },
    ],
    wishFolders: [],
    wishes: [
      {
        id: makeUuid(60),
        title: 'Навушники 🎧',
        wishFolderId: null,
        price: { amount: '12500.50', currency: 'UAH' },
        saved: { amount: '4000', currency: 'UAH' },
        purchasedAt: null,
        measure: null,
        order: 0,
        schemaVersion: 1 as const,
        createdAt: ts,
        updatedAt: ts,
      },
    ],
  }
}

test('planui backup preserves 500+ records, Cyrillic, emoji, and cross-locale round-trip', () => {
  const payload = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    schemaVersion: 1,
    databaseVersion: 4,
    appVersion: '0.1.0',
    exportedAt: '2026-12-03T12:00:00Z',
    data: buildLargeDataset(520),
  }
  const json = JSON.stringify(payload)

  // Exported under uk, inspected and parsed under en
  setLocale('en', { persistCache: false })
  const inspection = inspectBackup(json)
  assert.equal(inspection.backup.format, 'planui')
  assert.equal(inspection.backup.version, 1)
  assert.equal(inspection.backup.exportedAt, '2026-12-03T12:00:00.000000000Z')
  assert.equal(inspection.summary.tasks, 520)
  assert.ok(inspection.summary.totalRecords > 520)
  assert.equal(inspection.backup.data.tasks[0]!.title, 'Завдання №1 — Кирилиця 💡🚀🇺🇦👨‍👩‍👧‍👦')
  assert.equal(inspection.backup.data.tasks[519]!.title, 'Завдання №520 — Кирилиця 💡🚀🇺🇦👨‍👩‍👧‍👦')

  // Re-serialize and parse under uk
  setLocale('uk', { persistCache: false })
  const reParsed = parseBackup(JSON.stringify(inspection.backup))
  assert.deepEqual(reParsed.data, inspection.backup.data)
})

test('legacy planner-pwa backup without schemaVersion field (only version) imports cleanly', () => {
  const legacyPayload = {
    format: 'planner-pwa',
    version: 1,
    databaseVersion: 3,
    exportedAt: '2026-11-15T08:00:00Z',
    data: buildLargeDataset(5),
  }
  const parsed = parseBackup(JSON.stringify(legacyPayload))
  assert.equal(parsed.databaseVersion, 5)
  assert.equal(parsed.data.projects[0]?.status, 'active')
  assert.deepEqual(parsed.data.routineMarks, [])
  assert.equal(parsed.data.tasks.length, 5)
})

test('empty or corrupted backup produces clear localized error in selected language', () => {
  setLocale('uk', { persistCache: false })
  assert.throws(
    () => parseBackup('   '),
    (err: unknown) => err instanceof StorageError && err.message.includes('порожній'),
  )
  assert.throws(
    () => parseBackup('{not-json'),
    (err: unknown) => err instanceof StorageError && err.message.includes('JSON'),
  )
  assert.throws(
    () => parseBackup(JSON.stringify({ format: 'other-app', version: 1, databaseVersion: 4, exportedAt: '2026-12-01T00:00:00Z', data: {} })),
    (err: unknown) => err instanceof StorageError && err.message.includes('PlanUI'),
  )

  setLocale('en', { persistCache: false })
  assert.throws(
    () => parseBackup(''),
    (err: unknown) => err instanceof StorageError && err.message.includes('empty'),
  )
  assert.throws(
    () => parseBackup('{not-json'),
    (err: unknown) => err instanceof StorageError && err.message.includes('JSON'),
  )
  assert.throws(
    () => parseBackup(JSON.stringify({ format: 'other-app', version: 1, databaseVersion: 4, exportedAt: '2026-12-01T00:00:00Z', data: {} })),
    (err: unknown) => err instanceof StorageError && err.message.includes('PlanUI'),
  )
})

test('migrateLocalItem moves legacy planner keys to planui: prefix and cleans up old keys', () => {
  const map = new Map<string, string>([
    ['planner.ui.theme.v1', 'light'],
    ['diag', '1'],
  ])
  const fakeStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v) },
    removeItem: (k: string) => { map.delete(k) },
  }

  assert.equal(migrateLocalItem('planui:ui.theme.v1', ['planner.ui.theme.v1'], fakeStorage), 'light')
  assert.equal(map.get('planui:ui.theme.v1'), 'light')
  assert.equal(map.has('planner.ui.theme.v1'), false)

  assert.equal(migrateLocalItem('planui:diag', ['diag'], fakeStorage), '1')
  assert.equal(map.get('planui:diag'), '1')
  assert.equal(map.has('diag'), false)
})

test('backup reminder computes days elapsed and triggers overdue banner at >= 7 days', () => {
  const baseMs = Date.parse('2026-12-10T12:00:00Z')
  assert.equal(computeDaysSinceTimestamp('2026-12-10T10:00:00Z', baseMs), 0)
  assert.equal(computeDaysSinceTimestamp('2026-12-04T12:00:00Z', baseMs), 6)
  assert.equal(computeDaysSinceTimestamp('2026-12-03T12:00:00Z', baseMs), 7)

  const recent = evaluateBackupReminder({
    lastBackupAt: '2026-12-05T12:00:00Z',
    firstSeenAt: '2026-11-01T00:00:00Z',
    nowMs: baseMs,
  })
  assert.equal(recent.daysSinceLastBackup, 5)
  assert.equal(recent.isOverdue, false)

  const overdue = evaluateBackupReminder({
    lastBackupAt: '2026-12-03T12:00:00Z',
    firstSeenAt: '2026-11-01T00:00:00Z',
    nowMs: baseMs,
  })
  assert.equal(overdue.daysSinceLastBackup, 7)
  assert.equal(overdue.isOverdue, true)

  const neverBackedUpAfter8Days = evaluateBackupReminder({
    lastBackupAt: null,
    firstSeenAt: '2026-12-02T12:00:00Z',
    nowMs: baseMs,
  })
  assert.equal(neverBackedUpAfter8Days.daysSinceLastBackup, null)
  assert.equal(neverBackedUpAfter8Days.effectiveDaysWithoutBackup, 8)
  assert.equal(neverBackedUpAfter8Days.isOverdue, true)
})

test('normalizeBasePath defaults to relative ./ for preview and GitHub Pages portability', () => {
  assert.equal(normalizeBasePath(undefined), './')
  assert.equal(normalizeBasePath(''), './')
  assert.equal(normalizeBasePath('./'), './')
  assert.equal(normalizeBasePath('/'), '/')
  assert.equal(normalizeBasePath('/planui'), '/planui/')
  assert.equal(normalizeBasePath('planui'), '/planui/')
})
