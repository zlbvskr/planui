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
  validateDataset(Object.fromEntries(await Promise.all(tableNames.map(async name => [name, await tx.table(name).toArray()]))))
}

export async function upgradeToV3(tx: Transaction) {
  await tx.table('settings').toCollection().modify(row => { row.defaultDurationMinutes ??= 30; row.timeStepMinutes ??= 15 })
  validateDataset(Object.fromEntries(await Promise.all(tableNames.map(async name => [name, await tx.table(name).toArray()]))))
}
export async function upgradeToV2(tx: Transaction) {
  await tx.table('tasks').toCollection().modify(row => {
    // v1 fixture contract: all fields present except duration and derived readiness key.
    row.defaultDurationMinutes ??= 30
    row.readyState = row.completedAt !== null ? 'completed' : row.isReady ? 'ready' : 'waiting'
  })
  const data = Object.fromEntries(await Promise.all(tableNames.map(async name => [name, await tx.table(name).toArray()])))
  const validated = validateDataset(data) // Throwing aborts the version upgrade; never clear or recreate.
  for (const name of tableNames) await tx.table(name).bulkPut(validated[name])
}
