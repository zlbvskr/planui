import type { Transaction } from 'dexie'
import { validateDataset } from '../domain/integrity'
import { tableNames } from '../domain/schemas'

export const storesV1 = {
  spheres: 'id,order,archivedAt', balanceEntries: 'id,sphereId,localDate,assessedAt,[sphereId+assessedAt]',
  goals: 'id,sphereId,&folderId,deadline,order', folders: 'id,order', projects: 'id,folderId,order,archivedAt,[folderId+order]',
  stages: 'id,projectId,order,[projectId+order]', tasks: 'id,projectId,stageId,order,state,completedAt,[projectId+order],[stageId+order]',
  taskPlacements: 'id,taskId,&activeTaskId,date,startInstant,endInstant,[taskId+date]',
  shiftTemplates: 'id,order', shifts: 'id,&startDate,templateId,startInstant,endInstant',
  events: 'id,date,order,[date+order]', wishFolders: 'id,order', wishes: 'id,wishFolderId,order,[wishFolderId+order]', settings: 'id,&singleton',
}
export const storesV2 = { ...storesV1, tasks: `${storesV1.tasks},readyState,[readyState+order]` }

export const storesV5 = {
  ...storesV2,
  projects: 'id,folderId,order,status,[folderId+order]',
  wishFolders: 'id,order,parentFolderId',
  routines: 'id,kind',
  routineMarks: 'id,routineId,date,[routineId+date]',
}

export const LOCAL_SYNC_TABLE_NAMES = ['syncRows', 'syncMeta', 'syncConflicts'] as const

export const storesV6 = {
  ...storesV5,
  syncRows: 'key,table,id,modifiedAt',
  syncMeta: 'key',
}

export const storesV7 = {
  ...storesV6,
  syncConflicts: 'key,table,id,quarantinedAt',
}

export const storesV8 = {
  ...storesV7,
  assistantThreads: 'id,updatedAt',
  assistantMessages: 'id,threadId,createdAt,[threadId+createdAt]',
  assistantMemory: 'id,kind,updatedAt',
}

export const storesV9 = {
  ...storesV8,
  projects: 'id,folderId,order,status,lifecycle,[folderId+order]',
  tasks: `${storesV8.tasks},context,stepSize,blockedByWishId`,
  wishes: `${storesV8.wishes},blockedByStageId,seasonTag`,
}

export const storesV10 = {
  ...storesV9,
  learningTracks: 'id,folderId,order,status,[folderId+order]',
  learningLevels: 'id,trackId,order,[trackId+order]',
  learningTopics: 'id,trackId,levelId,order,nextReviewAt,[levelId+order],[trackId+order]',
}

export function migrateProjectStatus(row: Record<string, unknown>) {
  row.status ??= row.archivedAt ? 'completed' : 'active'
  delete row.archivedAt
}

export function migrateWishFields(row: Record<string, unknown>) {
  const price = row.price as { currency?: string } | null
  const saved = row.saved as { currency?: string } | null
  row.currency ??= price?.currency ?? saved?.currency ?? 'UAH'
  row.kind ??= price || saved ? 'purchase' : 'leisure'
}

const legacyTableNames = Object.keys(storesV2) as (keyof typeof storesV2)[]
const v5TableNames = Object.keys(storesV5) as (keyof typeof storesV5)[]

async function readUpgradeDataset(tx: Transaction, legacy = false) {
  const names = legacy ? legacyTableNames : v5TableNames
  const entries = await Promise.all(names.map(async name => {
    const rows = await tx.table(name).toArray()
    if (legacy && name === 'projects') rows.forEach(migrateProjectStatus)
    if (legacy && name === 'wishes') rows.forEach(migrateWishFields)
    return [name, rows]
  }))
  return {
    ...(legacy ? { routines: [], routineMarks: [] } : {}),
    learningTracks: [],
    learningLevels: [],
    learningTopics: [],
    ...Object.fromEntries(entries),
  }
}

export async function upgradeToV5(tx: Transaction) {
  await tx.table('projects').toCollection().modify(migrateProjectStatus)
  await tx.table('wishes').toCollection().modify(migrateWishFields)
  const data = validateDataset(await readUpgradeDataset(tx))
  for (const name of v5TableNames) {
    if (tableNames.includes(name as (typeof tableNames)[number])) {
      await tx.table(name).bulkPut(data[name as (typeof tableNames)[number]])
    }
  }
}

export const MEASURE_TABLES = [
  'spheres',
  'goals',
  'folders',
  'projects',
  'stages',
  'tasks',
  'shifts',
  'events',
  'wishFolders',
  'wishes',
] as const

export function migrateMeasureCurrencyUnit(row: Record<string, unknown>): boolean {
  const measure = row.measure
  if (!measure || typeof measure !== 'object' || Array.isArray(measure)) return false
  const record = measure as Record<string, unknown>
  if (record.kind === 'numeric' && (record.unit === 'грн' || record.unit === 'UAH')) {
    row.measure = { ...record, unit: 'currency' }
    return true
  }
  return false
}

export async function upgradeToV4(tx: Transaction) {
  await tx.table('settings').toCollection().modify(row => {
    row.theme ??= 'system'
    row.weekStart ??= 'monday'
    row.timeFormat ??= '24h'
    row.currency ??= 'UAH'
  })
  for (const table of MEASURE_TABLES) {
    await tx.table(table).toCollection().modify(row => {
      migrateMeasureCurrencyUnit(row as Record<string, unknown>)
    })
  }
  validateDataset(await readUpgradeDataset(tx, true))
}

export async function upgradeToV3(tx: Transaction) {
  await tx.table('settings').toCollection().modify(row => { row.defaultDurationMinutes ??= 30; row.timeStepMinutes ??= 15 })
  validateDataset(await readUpgradeDataset(tx, true))
}
export async function upgradeToV2(tx: Transaction) {
  await tx.table('tasks').toCollection().modify(row => {
    // v1 fixture contract: all fields present except duration and derived readiness key.
    row.defaultDurationMinutes ??= 30
    row.readyState = row.completedAt !== null ? 'completed' : row.isReady ? 'ready' : 'waiting'
  })
  const data = validateDataset(await readUpgradeDataset(tx, true))
  await tx.table('tasks').bulkPut(data.tasks)
}
