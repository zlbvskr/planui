import type { TableName } from '../domain/types'
import { t, type Locale } from '../i18n'
import type { ProposedWriteCall } from './plan-executor'

export const missionCreates: Partial<Record<string, TableName>> = {
  createTask: 'tasks',
  createProject: 'projects',
  createStage: 'stages',
  createWish: 'wishes',
  createFolder: 'folders',
  createWishFolder: 'wishFolders',
  createGoal: 'goals',
  createSphere: 'spheres',
  createRoutine: 'routines',
  createShiftTemplate: 'shiftTemplates',
  createLearningTrack: 'learningTracks',
  createLearningLevel: 'learningLevels',
  createLearningTopic: 'learningTopics',
}
export const missionEdits: Partial<Record<string, TableName>> = {
  editTask: 'tasks',
  editProject: 'projects',
  editStage: 'stages',
  editWish: 'wishes',
  editFolder: 'folders',
  editWishFolder: 'wishFolders',
  editEvent: 'events',
  editGoal: 'goals',
  editSphere: 'spheres',
  editRoutine: 'routines',
  editShiftTemplate: 'shiftTemplates',
  editLearningTrack: 'learningTracks',
  editLearningLevel: 'learningLevels',
  editLearningTopic: 'learningTopics',
}

const directIdTables: Partial<Record<string, TableName>> = {
  moveTask: 'tasks',
  deleteTask: 'tasks',
  completeTask: 'tasks',
  restoreTask: 'tasks',
  deleteFolder: 'folders',
  deleteProject: 'projects',
  completeStage: 'stages',
  deleteStage: 'stages',
  deleteEvent: 'events',
  completeGoal: 'goals',
  archiveGoal: 'goals',
  deleteGoal: 'goals',
  archiveSphere: 'spheres',
  deleteSphere: 'spheres',
  purchaseWish: 'wishes',
  restoreWish: 'wishes',
  deleteWish: 'wishes',
  deleteWishFolder: 'wishFolders',
  deleteRoutine: 'routines',
  deleteRoutineMark: 'routineMarks',
  deleteShiftTemplate: 'shiftTemplates',
  deleteShift: 'shifts',
  deleteBalanceEntry: 'balanceEntries',
  deletePlacement: 'taskPlacements',
  deleteLearningTrack: 'learningTracks',
  completeLearningLevel: 'learningLevels',
  deleteLearningLevel: 'learningLevels',
  completeLearningTopic: 'learningTopics',
  reopenLearningTopic: 'learningTopics',
  markLearningTopicReviewed: 'learningTopics',
  deleteLearningTopic: 'learningTopics',
}

const references = {
  taskId: 'tasks',
  projectId: 'projects',
  stageId: 'stages',
  folderId: 'folders',
  goalId: 'goals',
  wishFolderId: 'wishFolders',
  parentFolderId: 'wishFolders',
  budgetGoalId: 'goals',
  sphereId: 'spheres',
  reassignGoalsToSphereId: 'spheres',
  routineId: 'routines',
  templateId: 'shiftTemplates',
  blockedByWishId: 'wishes',
  blockedByProjectId: 'projects',
  blockedByStageId: 'stages',
  unlocksProjectId: 'projects',
  trackId: 'learningTracks',
  levelId: 'learningLevels',
  topicId: 'learningTopics',
} as const
const lists = { dependsOnProjectIds: 'projects', dependsOnStageIds: 'stages', dependsOnTaskIds: 'tasks', linkedProjectIds: 'projects' } as const
type PlanReference = { id: string; table: TableName; title: string }
export type PlanReferences = Map<string, PlanReference>

function aliasError(reference: unknown, locale: Locale) {
  return new Error(t('assistant.plan.aliasError', { reference: String(reference).slice(0, 60) }, locale))
}

export function readPlanAlias(call: ProposedWriteCall, aliases: PlanReferences, locale: Locale) {
  const alias = call.args.saveAs
  if (alias === undefined) return null
  if (!missionCreates[call.name] || typeof alias !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(alias) || aliases.has(`$${alias}`)) {
    throw aliasError(alias, locale)
  }
  return `$${alias}`
}

export function resolvePlanReferences(call: ProposedWriteCall, aliases: PlanReferences, locale: Locale): ProposedWriteCall {
  const expectedId = missionEdits[call.name] ?? directIdTables[call.name]
  const resolve = (value: unknown, expected: TableName) => {
    if (typeof value !== 'string' || !value.startsWith('$')) return value
    const ref = aliases.get(value)
    if (ref?.table !== expected) throw aliasError(value, locale)
    return ref.id
  }
  const mapFields = (fields: Record<string, unknown>) => {
    const mapped = { ...fields }
    for (const [key, table] of Object.entries(references)) {
      if (key in mapped) mapped[key] = resolve(mapped[key], table)
    }
    for (const [key, table] of Object.entries(lists)) {
      const values = mapped[key]
      if (Array.isArray(values)) mapped[key] = values.map(value => resolve(value, table))
    }
    return mapped
  }
  const args = mapFields(call.args)
  delete args.saveAs
  if (expectedId && 'id' in args) args.id = resolve(args.id, expectedId)
  if (args.changes && typeof args.changes === 'object' && !Array.isArray(args.changes)) args.changes = mapFields(args.changes as Record<string, unknown>)
  return { ...call, args }
}

export function validateMissionReferences(fields: Record<string, unknown>, exists: (table: TableName, id: string) => boolean, locale: Locale) {
  const requireId = (id: unknown, table: TableName) => {
    if (typeof id !== 'string' || !exists(table, id)) throw new Error(t('integrity.missingRef', { table }, locale))
  }
  for (const [key, table] of Object.entries(references)) {
    const id = fields[key]
    if (id !== null && id !== undefined) requireId(id, table)
  }
  for (const [key, table] of Object.entries(lists)) {
    const ids = fields[key]
    if (Array.isArray(ids)) for (const id of ids) requireId(id, table)
  }
}

export function describeMissionFields(fields: Record<string, unknown>, lookup: (id: string) => string, locale: Locale) {
  const details: string[] = []
  const mode = fields.lifecycle
  if (mode === 'active' || mode === 'limited' || mode === 'queued' || mode === 'frozen' || mode === 'completed' || mode === 'archived') {
    details.push(t(`mission.lifecycle.${mode}`, undefined, locale))
  }
  const execution = fields.executionMode
  if (execution === 'parallel' || execution === 'sequential') details.push(t(`assistant.plan.${execution}`, undefined, locale))
  if (Array.isArray(fields.linkedProjectIds)) {
    const titles = fields.linkedProjectIds.filter((id): id is string => typeof id === 'string').map(lookup)
    details.push(titles.length ? t('roadmap.linkedProjects', undefined, locale) + ' · ' + titles.join(', ') : t('roadmap.noLinks', undefined, locale))
  }
  const selectedLists = Object.keys(lists).flatMap(key => key !== 'linkedProjectIds' && Array.isArray(fields[key]) ? [fields[key] as unknown[]] : [])
  const dependencyIds = selectedLists
    .flat()
    .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    .map(id => id.trim())
  for (const key of ['blockedByWishId', 'blockedByProjectId', 'blockedByStageId']) {
    const id = fields[key]
    if (typeof id === 'string' && id.trim()) dependencyIds.push(id.trim())
    if (id === null) details.push(t(key === 'blockedByWishId' ? 'assistant.plan.unlinkWish' : 'assistant.plan.clearDependency', undefined, locale))
  }
  const uniqueDependencyIds = Array.from(new Set(dependencyIds))
  if (uniqueDependencyIds.length) details.push(t('assistant.plan.dependencies', { titles: uniqueDependencyIds.map(lookup).join(', ') }, locale))
  else if (selectedLists.length) details.push(t('assistant.plan.clearDependency', undefined, locale))
  const parent =
    typeof fields.stageId === 'string' && fields.stageId.trim()
      ? fields.stageId.trim()
      : typeof fields.projectId === 'string' && fields.projectId.trim()
        ? fields.projectId.trim()
        : typeof fields.levelId === 'string' && fields.levelId.trim()
          ? fields.levelId.trim()
          : typeof fields.trackId === 'string' && fields.trackId.trim()
            ? fields.trackId.trim()
            : null
  if (parent) details.push(t('assistant.plan.missionParent', { title: lookup(parent) }, locale))
  if (typeof fields.code === 'string' && fields.code.trim()) details.push(fields.code.trim())
  if (typeof fields.goalId === 'string' && fields.goalId.trim()) details.push(`${t('learning.linkedGoal', undefined, locale)} · ${lookup(fields.goalId.trim())}`)
  if (typeof fields.routineId === 'string' && fields.routineId.trim()) details.push(`${t('learning.linkedRoutine', undefined, locale)} · ${lookup(fields.routineId.trim())}`)
  if (typeof fields.unlocksProjectId === 'string' && fields.unlocksProjectId.trim()) details.push(t('wishes.link.unlocks', undefined, locale) + ' · ' + lookup(fields.unlocksProjectId.trim()))
  if (typeof fields.unlockAt === 'string' && fields.unlockAt.trim()) details.push(`${t('mission.unlockAt', undefined, locale)} · ${fields.unlockAt.trim()}`)
  if (fields.unlockAt === null) details.push(t('assistant.plan.noDate', undefined, locale))
  if (typeof fields.waitingOn === 'string' && fields.waitingOn.trim()) details.push(`${t('mission.waitingOn', undefined, locale)} · ${fields.waitingOn.trim()}`)
  if (fields.waitingOn === null) details.push(t('assistant.plan.clearWait', undefined, locale))
  if (typeof fields.followUpAt === 'string' && fields.followUpAt.trim()) details.push(`${t('mission.followUpAt', undefined, locale)} · ${fields.followUpAt.trim()}`)
  if (typeof fields.gateLabel === 'string' && fields.gateLabel.trim()) details.push(fields.gateLabel.trim())
  if (typeof fields.context === 'string' && fields.context.trim()) details.push(`${t('mission.context', undefined, locale)} · ${fields.context.trim()}`)
  const stepSize = fields.stepSize
  if (stepSize === 'quick' || stepSize === 'normal' || stepSize === 'deep') details.push(t(`mission.stepSize.${stepSize}`, undefined, locale))
  return details
}
