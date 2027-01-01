import { schemas, tableNames } from './schemas'
import type { Dataset, Entities, TableName } from './types'
import { wishFolderPath } from './wishes'
import { hasProjectBlockerCycle } from './blockers'
import { detectDependencyCycles, MISSION_LINKS } from './mission-graph'
import { instantCompare } from '../time/intervals'
import { t } from '../i18n'

export function parseEntity<K extends TableName>(table: K, value: unknown): Entities[K] { return schemas[table].parse(value) as Entities[K] }
export function validateDataset(input: unknown, legacy = false): Dataset {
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
  const folderSpheres = new Set<string>()
  for (const folder of data.folders) {
    if (folder.sphereId) {
      requireRef('spheres', folder.sphereId)
      if (folderSpheres.has(folder.sphereId)) throw new Error(t('integrity.folderAlreadyLinked'))
      folderSpheres.add(folder.sphereId)
    }
  }
  for (const goal of data.goals) {
    requireRef('spheres', goal.sphereId); requireRef('folders', goal.folderId); requireRef('projects', goal.projectId)
    for (const id of goal.linkedProjectIds ?? []) requireRef('projects', id)
    if (goal.folderId && goalFolders.has(goal.folderId)) throw new Error(t('integrity.folderAlreadyLinked'))
    if (goal.folderId) goalFolders.add(goal.folderId)
  }
  const financialGoalIds = new Set(data.goals.filter(goal => goal.finance).map(goal => goal.id))
  for (const project of data.projects) {
    requireRef('folders', project.folderId)
    if (project.budgetGoalId && !financialGoalIds.has(project.budgetGoalId)) throw new Error(t('goals.invalidBudgetGoal'))
    if (project.blockerRef) {
      requireRef(project.blockerRef.kind, project.blockerRef.id)
      if (hasProjectBlockerCycle(data.projects, project.id, project.blockerRef)) {
        throw new Error(t('projects.blockerCycleError'))
      }
    }
  }
  for (const s of data.stages) requireRef('projects', s.projectId)
  for (const tRow of data.tasks) {
    requireRef('projects', tRow.projectId); requireRef('stages', tRow.stageId)
    if (tRow.listFolderId) requireRef('folders', tRow.listFolderId)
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
  const wishFolders = new Map(data.wishFolders.map(folder => [folder.id, folder]))
  for (const folder of data.wishFolders) {
    requireRef('wishFolders', folder.parentFolderId)
    wishFolderPath(wishFolders, folder.id)
  }
  for (const wish of data.wishes) {
    requireRef('wishFolders', wish.wishFolderId)
    requireRef('projects', wish.blockedByProjectId)
    requireRef('projects', wish.unlocksProjectId)
  }
  for (const relation of MISSION_LINKS) for (const owner of data[relation.owner]) {
    const value: unknown = Reflect.get(owner, relation.field)
    if (Array.isArray(value)) for (const id of value) requireRef(relation.target, id)
    else if (typeof value === 'string') requireRef(relation.target, value)
  }
  if (!legacy && detectDependencyCycles(data).length) throw new Error(t('integrity.missionCycle'))
  const dailyIds = new Set(data.routines.filter(routine => routine.kind === 'daily').map(routine => routine.id))
  const dailyDates = new Set<string>()
  for (const mark of data.routineMarks) {
    requireRef('routines', mark.routineId)
    if (!dailyIds.has(mark.routineId)) continue
    const key = mark.routineId + ':' + mark.date
    if (dailyDates.has(key)) throw new Error(t('routines.dailyDuplicate'))
    dailyDates.add(key)
  }
  const learningLevelsById = new Map(data.learningLevels.map(level => [level.id, level]))
  for (const track of data.learningTracks) {
    requireRef('folders', track.folderId)
    if (track.goalId) requireRef('goals', track.goalId)
    if (track.routineId) requireRef('routines', track.routineId)
  }
  for (const level of data.learningLevels) {
    requireRef('learningTracks', level.trackId)
  }
  for (const topic of data.learningTopics) {
    requireRef('learningTracks', topic.trackId)
    requireRef('learningLevels', topic.levelId)
    if (learningLevelsById.get(topic.levelId)?.trackId !== topic.trackId) {
      throw new Error(t('learning.levelTopicMismatch'))
    }
  }
  return data
}
