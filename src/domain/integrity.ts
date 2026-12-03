import { schemas, tableNames } from './schemas'
import type { Dataset, Entities, TableName } from './types'
import { instantCompare } from '../time/intervals'
import { t } from '../i18n'

export function parseEntity<K extends TableName>(table: K, value: unknown): Entities[K] { return schemas[table].parse(value) as Entities[K] }
export function validateDataset(input: unknown): Dataset {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error(t('integrity.invalidTableSet'))
  const raw = input as Record<string, unknown>
  if (Object.keys(raw).length !== tableNames.length) throw new Error(t('integrity.incompleteTableSet'))
  const data = Object.fromEntries(tableNames.map(name => {
    if (!Object.hasOwn(raw, name) || !Array.isArray(raw[name])) throw new Error(t('integrity.missingTable', { table: name }))
    return [name, (raw[name] as unknown[]).map(value => parseEntity(name, value))]
  })) as Dataset
  const ids = new Set<string>()
  for (const table of tableNames) for (const row of data[table]) {
    if (ids.has(row.id)) throw new Error(t('integrity.duplicateUuid'))
    ids.add(row.id)
    if (instantCompare(row.updatedAt, row.createdAt) < 0) throw new Error(t('integrity.invalidTimestamps'))
  }
  const idsByTable = new Map(tableNames.map(table => [table, new Set(data[table].map(row => row.id))]))
  const stagesById = new Map(data.stages.map(stage => [stage.id, stage]))
  const tasksById = new Map(data.tasks.map(task => [task.id, task]))
  const has = (table: TableName, id: string | null) => id === null || idsByTable.get(table)!.has(id)
  const requireRef = (table: TableName, id: string | null) => { if (!has(table, id)) throw new Error(t('integrity.missingRef', { table })) }
  if (data.settings.length !== 1) throw new Error(t('integrity.singleSettings'))
  const goalFolders = new Set<string>()
  for (const goal of data.goals) {
    requireRef('spheres', goal.sphereId); requireRef('folders', goal.folderId)
    if (goal.folderId && goalFolders.has(goal.folderId)) throw new Error(t('integrity.folderAlreadyLinked'))
    if (goal.folderId) goalFolders.add(goal.folderId)
  }
  for (const p of data.projects) requireRef('folders', p.folderId)
  for (const s of data.stages) requireRef('projects', s.projectId)
  for (const tRow of data.tasks) {
    requireRef('projects', tRow.projectId); requireRef('stages', tRow.stageId)
    if (tRow.stageId && stagesById.get(tRow.stageId)?.projectId !== tRow.projectId) throw new Error(t('integrity.stageOtherProject'))
  }
  const active = new Set<string>()
  for (const p of data.taskPlacements) {
    requireRef('tasks', p.taskId)
    if (!p.endedAt) {
      if (active.has(p.taskId)) throw new Error(t('integrity.taskAlreadyPlaced'))
      if (tasksById.get(p.taskId)?.completedAt) throw new Error(t('integrity.completedTaskNotSchedulable'))
      active.add(p.taskId)
    }
  }
  const dates = new Set<string>()
  for (const shift of data.shifts) {
    requireRef('shiftTemplates', shift.templateId)
    if (dates.has(shift.startDate)) throw new Error(t('integrity.shiftDateTaken'))
    dates.add(shift.startDate)
  }
  for (const b of data.balanceEntries) requireRef('spheres', b.sphereId)
  for (const w of data.wishes) requireRef('wishFolders', w.wishFolderId)
  return data
}
