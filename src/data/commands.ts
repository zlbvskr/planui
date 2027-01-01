import Dexie from 'dexie'
import type { PlannerDatabase } from './database'
import { readAppSettings, readDataset } from './repository'
import { parseEntity, validateDataset } from '../domain/integrity'
import { TimeZone, planningSettings } from '../domain/schemas'
import { z } from 'zod'
import type { Entities, Inputs, MaslowLevel, TableName } from '../domain/types'
import { dayBounds, deviceTimeZone, durationMinutes, localDate, now, resolveLocal } from '../time/intervals'
import type { DSTChoice, Interval } from '../time/intervals'
import { Temporal } from '@js-temporal/polyfill'
import type { DragSource } from '../drag/geometry'
import { storageError, StorageError } from './errors'
import { taskCreateInput, taskEditInput, intervalInput, containerName, checkGenericInput } from '../domain/command-inputs'
import { getDefaultLifeAreas, defaultLifeAreaColor } from '../domain/life-areas'
import { getDbClientId, getDbLifecycleState, getDbSessionEpoch, getDbSyncState, recordDbWrite, syncDbSessionEpoch, withDbWriteLock } from './coordination'
import { getLocale, t, type Locale } from '../i18n'
import { getPreferences, type UserPreferences } from '../settings/preferences'
import { buildMissionGraph, getProjectLifecycle, newlyAvailableMissions, type MissionKind, type MissionRef } from '../domain/mission-graph'
import { detachMissionLinks } from '../domain/mission-links'
import { addSubtaskItem, removeSubtaskItem, toggleSubtaskItem } from '../domain/subtasks'
import { computeProjectReorderUpdates } from '../projects/moveTree'
import { sortWishes } from '../domain/wishes'
import { goalProjects } from '../domain/progress'
import {
  computeNextReviewDate,
  evaluateTopicRequirements,
  resolveLevelTopics,
  resolveTrackLevels,
  sanitizeExternalUrl,
} from '../learning/model'
import type {
  LearningExternalTest,
  LearningLevel,
  LearningPracticeItem,
  LearningQuiz,
  LearningQuizQuestion,
  LearningResource,
  LearningTopic,
} from '../domain/types'

export type EditableTable = Exclude<TableName, 'tasks' | 'taskPlacements' | 'balanceEntries' | 'settings' | 'shifts' | 'routineMarks'>
type DetachedLinks = { table: TableName; id: string; previous: Record<string, unknown>; detached: Record<string, unknown> }
export type RestoreRecordsInput = Partial<{ [K in TableName]: readonly Entities[K][] }> & { detachedLinks?: DetachedLinks[] }
const protectedTables = new Set<TableName>(['tasks', 'taskPlacements', 'balanceEntries', 'settings', 'shifts', 'routineMarks'])
export class PlannerCommands {
  private knownEpoch: number
  constructor(readonly db: PlannerDatabase) {
    this.knownEpoch = getDbSessionEpoch(db)
  }
  get generation(): number { return this.knownEpoch }
  syncGeneration(): number {
    this.knownEpoch = syncDbSessionEpoch(this.db)
    return this.knownEpoch
  }
  isGenerationStale(): boolean {
    const state = getDbSyncState(this.db.name)
    return state.epoch !== this.knownEpoch && state.lastRestoreClientId !== getDbClientId(this.db)
  }
  runAtomic<T>(fn: () => Promise<T>): Promise<T> {
    return this.write(fn)
  }
  private async write<T>(fn: () => Promise<T>): Promise<T> {
    if (Dexie.currentTransaction) return fn()
    if (getDbLifecycleState(this.db).versionChange) {
      throw new StorageError('unavailable', t('db.versionChangeError'))
    }
    const clientId = getDbClientId(this.db)
    const epochBeforeLock = getDbSyncState(this.db.name).epoch
    if (epochBeforeLock !== this.knownEpoch && getDbSyncState(this.db.name).lastRestoreClientId !== clientId) {
      throw new StorageError('conflict', t('db.restoredOtherTabReload'))
    }
    try {
      return await withDbWriteLock(this.db.name, async () => {
        if (getDbLifecycleState(this.db).versionChange) {
          throw new StorageError('unavailable', t('db.versionChangeError'))
        }
        const state = getDbSyncState(this.db.name)
        if (state.epoch !== epochBeforeLock) {
          throw new StorageError('conflict', t('db.justRestoredRetry'))
        }
        if (state.epoch !== this.knownEpoch) {
          if (state.lastRestoreClientId === clientId) {
            this.knownEpoch = syncDbSessionEpoch(this.db)
          } else {
            throw new StorageError('conflict', t('db.restoredOtherTabReload'))
          }
        }
        const result = await this.db.transaction('rw', this.db.tables, async () => {
          const inner = await fn()
          const dataset = await readDataset(this.db)
          try {
            validateDataset(dataset)
          } catch (error) {
            throw new StorageError('validation', error instanceof Error ? error.message : t('error.validation'), error)
          }
          return inner
        })
        recordDbWrite(this.db.name)
        return result
      })
    } catch (error) { throw storageError(error) }
  }
  private async insert<K extends TableName>(table: K, input: unknown, id: string = crypto.randomUUID()): Promise<Entities[K]> {
    const timestamp = now()
    const row = parseEntity(table, { ...(input as object), id, createdAt: timestamp, updatedAt: timestamp, schemaVersion: 1 })
    await this.db.entity(table).add(row)
    return row
  }
  private async required<K extends TableName>(table: K, id: string): Promise<Entities[K]> {
    const row = await this.db.entity(table).get(id)
    if (!row) throw new Error(t('cmd.notFound', { table }))
    return row
  }
  private async patch<K extends TableName>(table: K, id: string, patch: object): Promise<Entities[K]> {
    const old = await this.required(table, id)
    const row = parseEntity(table, { ...old, ...patch, id: old.id, createdAt: old.createdAt, updatedAt: now(), schemaVersion: 1 })
    await this.db.entity(table).put(row)
    return row
  }
  initialize(zone = deviceTimeZone()) {
    return this.write(async () => {
      const existing = await this.db.entity('settings').toArray()
      if (existing.length) return existing[0]!
      if ((await Promise.all(this.db.domainTables.map(t => t.count()))).some(count => count > 0)) throw new Error(t('cmd.dbMissingSettings'))
      const locale = getLocale()
      const prefs = getPreferences()
      const settings = await this.insert('settings', {
        singleton: 'app',
        plannerTimeZone: TimeZone.parse(zone),
        language: locale,
        theme: prefs.theme,
        weekStart: prefs.weekStart,
        timeFormat: prefs.timeFormat,
        currency: prefs.currency,
      })
      for (const [order, name] of getDefaultLifeAreas(locale).entries()) {
        const color = defaultLifeAreaColor(order)
        const sphere = await this.insert('spheres', { name, order, color })
        await this.insert('folders', { title: name, order, color, sphereId: sphere.id })
      }
      return settings
    })
  }
  private async syncFolderForSphere(sphere: Entities['spheres'], allFolders?: Entities['folders'][]) {
    const folders = allFolders ?? await this.db.entity('folders').toArray()
    const linked = folders.find(f => f.sphereId === sphere.id)
    if (linked) {
      if (linked.title !== sphere.name || linked.color !== sphere.color || linked.order !== sphere.order) {
        const updated = await this.patch('folders', linked.id, { title: sphere.name, color: sphere.color, order: sphere.order })
        if (allFolders) {
          const idx = allFolders.findIndex(f => f.id === linked.id)
          if (idx !== -1) allFolders[idx] = updated
        }
        return updated
      }
      return linked
    }
    if (sphere.archivedAt) return null
    const targetName = sphere.name.trim().toLowerCase()
    const match = folders.find(f => !f.sphereId && f.title.trim().toLowerCase() === targetName)
    if (match) {
      const updated = await this.patch('folders', match.id, {
        sphereId: sphere.id, title: sphere.name, color: sphere.color, order: sphere.order,
      })
      if (allFolders) {
        const idx = allFolders.findIndex(f => f.id === match.id)
        if (idx !== -1) allFolders[idx] = updated
      }
      return updated
    }
    const created = await this.insert('folders', {
      title: sphere.name, color: sphere.color, order: sphere.order, sphereId: sphere.id,
    })
    allFolders?.push(created)
    return created
  }
  async syncSphereFolders(): Promise<boolean> {
    const [spheres, folders] = await Promise.all([
      this.db.entity('spheres').toArray(),
      this.db.entity('folders').toArray(),
    ])
    const activeSpheres = spheres.filter(s => !s.archivedAt).sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    const bySphere = new Map(folders.filter(f => f.sphereId).map(f => [f.sphereId!, f]))
    const needsSync = activeSpheres.some(sphere => {
      const linked = bySphere.get(sphere.id)
      return !linked || linked.title !== sphere.name || linked.color !== sphere.color || linked.order !== sphere.order
    })
    if (!needsSync) return false
    return this.write(async () => {
      const currentSpheres = (await this.db.entity('spheres').toArray())
        .filter(s => !s.archivedAt)
        .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      const currentFolders = await this.db.entity('folders').toArray()
      for (const sphere of currentSpheres) {
        await this.syncFolderForSphere(sphere, currentFolders)
      }
      return true
    })
  }
  private async missionSnapshot(date?: string) {
    const data = await readDataset(this.db)
    const today = date ?? localDate(now(), data.settings[0]?.plannerTimeZone ?? deviceTimeZone())
    return { today, graph: buildMissionGraph(data, today) }
  }
  private async projectChanges(patch: Partial<Inputs['projects']>, current?: Entities['projects']) {
    if (patch.lifecycle) {
      const lifecycle = patch.lifecycle
      const status = lifecycle === 'limited' ? 'active'
        : lifecycle === 'frozen' ? 'inactive'
          : lifecycle === 'archived' ? (current?.status === 'completed' ? 'completed' : 'inactive')
            : lifecycle
      return { ...patch, status } as const
    }
    const status = patch.status ?? current?.status
    const startDate = patch.startDate === undefined ? current?.startDate : patch.startDate
    if (status === 'scheduled' && (current?.status !== status || current.startDate !== startDate)) {
      const settings = await this.db.entity('settings').where('singleton').equals('app').first()
      const today = localDate(now(), settings?.plannerTimeZone ?? deviceTimeZone())
      if (!startDate || startDate <= today) throw new StorageError('validation', t('projects.futureStartRequired'))
    }
    return patch.status && current?.lifecycle && patch.status !== current.status
      ? { ...patch, lifecycle: getProjectLifecycle({ status: patch.status }) }
      : patch
  }
  private async detachDeletedMissions(removed: Partial<Record<MissionKind, ReadonlySet<string>>>, undo?: DetachedLinks[]) {
    const data = await readDataset(this.db)
    for (const change of detachMissionLinks(data, (kind, id) => removed[kind]?.has(id) ?? false)) {
      const { table, id, detached, previous } = change
      if (removed[table]?.has(id)) continue
      await this.patch(table, id, detached)
      undo?.push({ table, id, previous, detached })
    }
  }
  create<K extends EditableTable>(table: K, input: Inputs[K]) {
    return this.write(async () => {
      if (protectedTables.has(table)) throw new Error(t('cmd.useSpecialized'))
      checkGenericInput(table, input)
      if (table === 'wishes' && (input as Inputs['wishes']).purchasedAt != null) throw new Error(t('cmd.useSpecialized'))
      if (table === 'stages' && (input as Inputs['stages']).completedAt != null) throw new Error(t('cmd.useSpecialized'))
      if (table === 'projects') return this.insert(table, await this.projectChanges(input as Inputs['projects']))
      if (table === 'goals') {
        const goalInput = input as Inputs['goals']
        const area = await this.required('spheres', goalInput.sphereId)
        if (area.archivedAt) throw new StorageError('validation', t('cmd.sphereArchived'))
        if (goalInput.folderId) {
          await this.required('folders', goalInput.folderId)
          const existing = await this.db.entity('goals').where('folderId').equals(goalInput.folderId).first()
          if (existing) throw new StorageError('conflict', t('cmd.folderAlreadyLinked'))
        }
      }
      if (table === 'spheres') {
        const created = await this.insert('spheres', input)
        await this.syncFolderForSphere(created)
        return created as Entities[K]
      }
      return this.insert(table, input)
    })
  }
  edit<K extends EditableTable>(table: K, id: string, patch: Partial<Inputs[K]>) {
    return this.write(async () => {
      if (protectedTables.has(table)) throw new Error(t('cmd.useSpecialized'))
      checkGenericInput(table, patch)
      if (table === 'wishes' && (patch as Partial<Inputs['wishes']>).purchasedAt !== undefined) throw new Error(t('cmd.useSpecialized'))
      if (table === 'stages' && (patch as Partial<Inputs['stages']>).completedAt !== undefined) throw new Error(t('cmd.useSpecialized'))
      if (table === 'projects') return this.patch(table, id, await this.projectChanges(patch as Partial<Inputs['projects']>, await this.required('projects', id)))
      if (table === 'goals') {
        const changes = patch as Partial<Inputs['goals']>
        const current = await this.required('goals', id)
        if (changes.folderId !== undefined && changes.folderId !== current.folderId) throw new StorageError('validation', t('cmd.folderLinkSeparateCmd'))
        if (changes.sphereId && (await this.required('spheres', changes.sphereId)).archivedAt) throw new StorageError('validation', t('cmd.sphereArchived'))
      }
      // Changing a stage's parent is rejected by graph validation if its tasks do not follow.
      const edited = await this.patch(table, id, patch)
      if (table === 'goals' && !(edited as Entities['goals']).finance) await this.detachBudgetGoal(id)
      if (table === 'spheres') {
        const sphere = edited as Entities['spheres']
        if (!sphere.archivedAt) {
          const existing = await this.db.entity('folders').filter(f => f.sphereId === sphere.id).first()
          if (existing) await this.syncFolderForSphere(sphere)
        }
      }
      if (table === 'folders') {
        const folder = edited as Entities['folders']
        if (folder.sphereId) {
          const sphere = await this.db.entity('spheres').get(folder.sphereId)
          if (sphere && !sphere.archivedAt && (sphere.name !== folder.title || sphere.color !== folder.color)) {
            await this.patch('spheres', sphere.id, { name: folder.title, color: folder.color })
          }
        }
      }
      return edited
    })
  }
  createTask(input: z.input<typeof taskCreateInput>) {
    return this.write(async () => {
      const task = taskCreateInput.parse(input)
      const isReady = task.isReady ?? (!task.projectId && task.listOrder == null)
      const settings = (await this.db.entity('settings').toArray())[0]
      return this.insert('tasks', { defaultDurationMinutes: settings?.defaultDurationMinutes ?? 30, ...task, isReady, readyState: isReady ? 'ready' : 'waiting' })
    })
  }
  updatePlanningSettings(input: {defaultDurationMinutes:number;timeStepMinutes:number}) {
    return this.write(async () => {
      const values = z.strictObject(planningSettings).parse(input)
      const settings = (await this.db.entity('settings').toArray())[0]
      if (!settings) throw new Error(t('cmd.settingsNotLoaded'))
      return this.patch('settings',settings.id,values)
    })
  }
  updateLanguage(language: Locale) {
    return this.write(async () => {
      const value = z.enum(['uk', 'en']).parse(language)
      const settings = (await this.db.entity('settings').toArray())[0]
      if (!settings) throw new Error(t('cmd.settingsNotLoaded'))
      if (settings.language === value) return settings
      return this.patch('settings', settings.id, { language: value })
    })
  }
  updatePreferences(patch: Partial<UserPreferences>) {
    return this.write(async () => {
      const parsed = z.strictObject({
        theme: z.enum(['system', 'light', 'dark']).optional(),
        weekStart: z.enum(['monday', 'sunday', 'saturday']).optional(),
        timeFormat: z.enum(['24h', '12h']).optional(),
        currency: z.enum(['UAH', 'USD', 'EUR', 'GBP', 'PLN']).optional(),
      }).parse(patch)
      const settings = (await this.db.entity('settings').toArray())[0]
      if (!settings) throw new Error(t('cmd.settingsNotLoaded'))
      const cleanPatch: Partial<UserPreferences> = {}
      if (parsed.theme !== undefined && parsed.theme !== settings.theme) cleanPatch.theme = parsed.theme
      if (parsed.weekStart !== undefined && parsed.weekStart !== settings.weekStart) cleanPatch.weekStart = parsed.weekStart
      if (parsed.timeFormat !== undefined && parsed.timeFormat !== settings.timeFormat) cleanPatch.timeFormat = parsed.timeFormat
      if (parsed.currency !== undefined && parsed.currency !== settings.currency) cleanPatch.currency = parsed.currency
      if (Object.keys(cleanPatch).length === 0) return settings
      return this.patch('settings', settings.id, cleanPatch)
    })
  }
  editTask(id: string, changes: z.input<typeof taskEditInput>) {
    return this.write(async () => {
      const { isReady, ...fields } = taskEditInput.parse(changes)
      const task = await this.patch('tasks', id, fields)
      return isReady === undefined || task.isReady === isReady ? task : this.markReady(id, isReady)
    })
  }
  addToPersonalList(id: string) {
    return this.write(async () => {
      const task = await this.required('tasks', id)
      if (task.listOrder != null) return task
      return this.patch('tasks', id, { listOrder: Date.now() })
    })
  }
  removeFromPersonalList(id: string) {
    return this.write(async () => {
      const task = await this.required('tasks', id)
      if (task.listOrder == null) return task
      const isReady = task.isReady || (!task.projectId && !task.completedAt)
      return this.patch('tasks', id, {
        listOrder: null, listFolderId: null, isReady, readyState: task.completedAt ? 'completed' : isReady ? 'ready' : 'waiting',
      })
    })
  }
  saveListNote(text: string, id?: string) {
    return this.write(async () => {
      const settings = await readAppSettings(this.db)
      if (!settings) throw new Error(t('cmd.settingsNotLoaded'))
      const notes = settings.listNotes ?? []
      if (id && !notes.some(note => note.id === id)) throw new Error(t('cmd.notFound', { table: 'settings' }))
      const note = { id: id ?? crypto.randomUUID(), text }
      const listNotes = id ? notes.map(item => item.id === id ? note : item) : [...notes, note]
      return this.patch('settings', settings.id, { listNotes })
    })
  }
  deleteListNote(id: string) {
    return this.write(async () => {
      const settings = await readAppSettings(this.db)
      if (!settings) throw new Error(t('cmd.settingsNotLoaded'))
      const listNotes = (settings.listNotes ?? []).filter(note => note.id !== id)
      return this.patch('settings', settings.id, { listNotes })
    })
  }
  toggleSubtask(taskId: string, subtaskId: string) {
    return this.write(async () => {
      const task = await this.required('tasks', taskId)
      return this.patch('tasks', taskId, { subtasks: toggleSubtaskItem(task.subtasks ?? [], subtaskId) })
    })
  }
  addSubtask(taskId: string, title: string) {
    return this.write(async () => {
      const task = await this.required('tasks', taskId)
      const next = addSubtaskItem(task.subtasks ?? [], title)
      if (next.length === (task.subtasks?.length ?? 0)) return task
      return this.patch('tasks', taskId, { subtasks: next })
    })
  }
  removeSubtask(taskId: string, subtaskId: string) {
    return this.write(async () => {
      const task = await this.required('tasks', taskId)
      return this.patch('tasks', taskId, { subtasks: removeSubtaskItem(task.subtasks ?? [], subtaskId) })
    })
  }
  createTaskAt(input: Parameters<PlannerCommands['createTask']>[0], interval: Interval) {
    return this.write(async () => {
      const task = await this.createTask(input)
      const placement = await this.scheduleTask(task.id, interval)
      return { task, placement }
    })
  }
  moveTask(id: string, projectId: string | null, stageId: string | null = null, order?: number) {
    return this.write(() => this.patch('tasks', id, {
      projectId, stageId, ...(projectId ? { listFolderId: null } : {}), ...(order === undefined ? {} : { order }),
    }))
  }
  moveStage(id: string, projectId: string) {
    return this.write(async () => {
      await this.required('projects', projectId)
      await this.patch('stages', id, { projectId })
      for (const task of await this.db.entity('tasks').where('stageId').equals(id).toArray()) await this.patch('tasks', task.id, { projectId })
    })
  }
  restoreTask(id: string) {
    return this.write(async () => {
      const task = await this.required('tasks', id)
      if (!task.completedAt) return task
      return this.patch('tasks', id, { state: 'open', completedAt: null, completionContext: null,
        readyState: task.isReady ? 'ready' : 'waiting', completionHistory: [...(task.completionHistory ?? []), { completedAt: task.completedAt, restoredAt: now(), context: task.completionContext }] })
    })
  }
  deleteTask(id: string, confirmation: 'delete-task', eraseHistory = false) {
    return this.write(async () => {
      if (confirmation !== 'delete-task') throw new Error(t('cmd.confirmDelete'))
      const task = await this.required('tasks', id)
      if ((task.completedAt || task.completionHistory?.length) && !eraseHistory) throw new Error(t('cmd.eraseHistoryRequired'))
      const taskPlacements = await this.db.entity('taskPlacements').where('taskId').equals(id).toArray()
      const detachedLinks: DetachedLinks[] = []
      await this.detachDeletedMissions({ tasks: new Set([id]) }, detachedLinks)
      await this.db.entity('taskPlacements').where('taskId').equals(id).delete()
      await this.db.entity('tasks').delete(id)
      const records: RestoreRecordsInput = {
        tasks: [task],
        ...(taskPlacements.length ? { taskPlacements } : {}),
        ...(detachedLinks.length ? { detachedLinks } : {}),
      }
      return { task, records }
    })
  }
  private async detachProjectGoals(projectIds: ReadonlySet<string>, undo?: DetachedLinks[]) {
    if (!projectIds.size) return
    for (const goal of await this.db.entity('goals').toArray()) {
      const projectId = goal.projectId && projectIds.has(goal.projectId) ? null : goal.projectId
      const linkedProjectIds = goal.linkedProjectIds?.filter(id => !projectIds.has(id))
      if (projectId === goal.projectId && linkedProjectIds?.length === goal.linkedProjectIds?.length) continue
      const previous = { projectId: goal.projectId, linkedProjectIds: goal.linkedProjectIds }
      const detached = { projectId, linkedProjectIds }
      await this.patch('goals', goal.id, detached)
      undo?.push({ table: 'goals', id: goal.id, previous, detached })
    }
  }
  dissolveProject(id: string, confirmation: 'dissolve-project') {
    return this.write(async () => {
      if (confirmation !== 'dissolve-project') throw new Error(t('cmd.confirmDissolve'))
      await this.required('projects', id)
      const stages = await this.db.entity('stages').where('projectId').equals(id).toArray()
      for (const task of await this.db.entity('tasks').where('projectId').equals(id).toArray()) await this.patch('tasks', task.id, { projectId: null, stageId: null })
      await this.db.entity('stages').where('projectId').equals(id).delete()
      const removedIds = new Set([id])
      await this.detachProjectGoals(removedIds)
      await this.detachDeletedMissions({ projects: removedIds, stages: new Set(stages.map(stage => stage.id)) })
      await this.db.entity('projects').delete(id)
    })
  }
  deleteProjectContent<K extends 'folders' | 'projects' | 'stages'>(table: K, id: string, confirmation: 'delete-content', eraseHistory = false) {
    return this.write(async () => {
      if (!['folders', 'projects', 'stages'].includes(table) || confirmation !== 'delete-content') throw new Error(t('cmd.confirmDelete'))
      const root = await this.required(table, id)
      const projects = table === 'folders' ? await this.db.entity('projects').where('folderId').equals(id).toArray() : table === 'projects' ? [await this.required('projects', id)] : []
      const projectIds = new Set(projects.map(p => p.id))
      const stages = (await this.db.entity('stages').toArray()).filter(s => table === 'stages' ? s.id === id : projectIds.has(s.projectId))
      const stageIds = new Set(stages.map(s => s.id))
      const affectedTasks = (await this.db.entity('tasks').toArray()).filter(task =>
        table === 'stages' ? stageIds.has(task.stageId ?? '') : projectIds.has(task.projectId ?? ''),
      )
      const deletedTaskIds = new Set(
        affectedTasks
          .filter(task => !(!eraseHistory && (task.completedAt || task.completionHistory?.length)))
          .map(task => task.id),
      )
      const deletedPlacements = deletedTaskIds.size
        ? (await this.db.entity('taskPlacements').toArray()).filter(p => deletedTaskIds.has(p.taskId))
        : []
      const linkedGoals = table === 'folders' ? await this.db.entity('goals').where('folderId').equals(id).toArray() : []

      const detachedLinks: DetachedLinks[] = []
      for (const task of affectedTasks) {
        if (!deletedTaskIds.has(task.id)) await this.patch('tasks', task.id, { projectId: table === 'stages' ? task.projectId : null, stageId: null })
      }
      await this.db.entity('taskPlacements').bulkDelete(deletedPlacements.map(placement => placement.id))
      await this.db.entity('tasks').bulkDelete([...deletedTaskIds])
      await this.db.entity('stages').bulkDelete([...stageIds])
      await this.detachProjectGoals(projectIds, detachedLinks)
      await this.detachDeletedMissions({ projects: projectIds, stages: stageIds, tasks: deletedTaskIds }, detachedLinks)
      for (const project of projects) await this.db.entity('projects').delete(project.id)
      if (table === 'folders') {
        const removed = await this.removeContainer('folders', id)
        detachedLinks.push(...(removed.records.detachedLinks ?? []))
      }

      const records: RestoreRecordsInput = {
        ...(table === 'folders' ? { folders: [root as Entities['folders']] } : {}),
        ...(projects.length ? { projects } : {}),
        ...(stages.length ? { stages } : {}),
        ...(affectedTasks.length ? { tasks: affectedTasks } : {}),
        ...(deletedPlacements.length ? { taskPlacements: deletedPlacements } : {}),
        ...(linkedGoals.length ? { goals: linkedGoals } : {}),
        detachedLinks,
      }
      return { entity: root, records }
    })
  }
  markReady(id: string, isReady = true) {
    return this.write(async () => {
      const task = await this.required('tasks', id)
      if (task.completedAt) throw new Error(t('cmd.taskCompleted'))
      return this.patch('tasks', id, { isReady, readyState: isReady ? 'ready' : 'waiting' })
    })
  }
  addProjectTaskToReady(id: string) {
    return this.write(async () => {
      const task = await this.required('tasks', id)
      const project = task.projectId ? await this.required('projects', task.projectId) : null
      const placement = await this.db.entity('taskPlacements').where('activeTaskId').equals(id).first()
      if (!project || !['active', 'limited'].includes(getProjectLifecycle(project)) || task.completedAt || placement ||
        (await this.missionSnapshot()).graph.task(id).state !== 'available') {
        throw new StorageError('validation', t('ready.projectTaskUnavailable'))
      }
      return task.isReady ? task : this.markReady(id)
    })
  }
  scheduleTask(taskId: string, interval: Interval, placementId?: string) {
    return this.write(async () => {
      intervalInput.parse(interval)
      const task = await this.required('tasks', taskId)
      if (task.completedAt) throw new Error(t('cmd.taskCompleted'))
      if ((await this.missionSnapshot()).graph.task(taskId).state !== 'available') {
        throw new StorageError('validation', t('cmd.missionUnavailable'))
      }
      return this.insert('taskPlacements', { taskId, ...interval, date: localDate(interval.startInstant, interval.timeZone), durationMinutes: durationMinutes(interval), activeTaskId: taskId }, placementId)
    })
  }
  rescheduleTask(id: string, interval: Interval) {
    return this.write(async () => {
      intervalInput.parse(interval)
      if ((await this.required('taskPlacements', id)).endedAt) throw new Error(t('cmd.placementClosed'))
      return this.patch('taskPlacements', id, { ...interval, date: localDate(interval.startInstant, interval.timeZone), durationMinutes: durationMinutes(interval) })
    })
  }
  commitTaskDrop(source:DragSource,interval:Interval) {
    return this.write(async()=>{
      const task=await this.required('tasks',source.taskId)
      if(task.completedAt)throw new Error(t('cmd.taskAlreadyCompleted'))
      const active=await this.db.entity('taskPlacements').where('activeTaskId').equals(task.id).first()
      if(source.placementId){
        if(!active||active.id!==source.placementId||!source.originalStart||!source.originalEnd||Temporal.Instant.compare(active.startInstant,source.originalStart)!==0||Temporal.Instant.compare(active.endInstant,source.originalEnd)!==0)throw new Error(t('cmd.placementChanged'))
        return this.rescheduleTask(active.id,interval)
      }
      if(active)throw new Error(t('cmd.taskAlreadyScheduled'))
      return this.scheduleTask(task.id,interval,source.newPlacementId)
    })
  }
  unscheduleTask(taskId: string) {
    return this.write(async () => {
      const placement = await this.db.entity('taskPlacements').where('activeTaskId').equals(taskId).first()
      if (placement) await this.patch('taskPlacements', placement.id, { endedAt: now(), endReason: 'unscheduled', activeTaskId: null })
      const task = await this.required('tasks', taskId)
      if (!task.completedAt && !task.projectId && !task.isReady) await this.markReady(taskId)
    })
  }
  /** Explicit placement deletion never removes its task; ordinary unscheduling keeps history. */
  deletePlacement(id: string) {
    return this.write(async () => {
      const placement = await this.required('taskPlacements', id)
      await this.db.entity('taskPlacements').delete(id)
      const task = await this.required('tasks', placement.taskId)
      if (!task.completedAt && !placement.endedAt && !task.projectId && !task.isReady) await this.markReady(task.id)
    })
  }
  completeTask(id: string, allowBlocked = false) {
    return this.write(async () => {
      const task = await this.required('tasks', id)
      if (task.completedAt) return { ...task, newlyUnlocked: [] as MissionRef[] }
      const before = await this.missionSnapshot()
      if (!allowBlocked && before.graph.task(id).state !== 'available') {
        throw new StorageError('validation', t('cmd.missionBlocked'))
      }
      const project = task.projectId ? await this.required('projects', task.projectId) : null
      const stage = task.stageId ? await this.required('stages', task.stageId) : null
      const folder = project?.folderId ? await this.required('folders', project.folderId) : null
      const completedAt = now()
      const placement = await this.db.entity('taskPlacements').where('activeTaskId').equals(id).first()
      if (placement) await this.patch('taskPlacements', placement.id, { endedAt: completedAt, endReason: 'completed', activeTaskId: null })
      const completed = await this.patch('tasks', id, { state: 'completed', readyState: 'completed', completedAt, completionContext: { projectName: project?.title ?? null, stageName: stage?.title ?? null, folderName: folder?.title ?? null } })
      return { ...completed, newlyUnlocked: newlyAvailableMissions(before.graph, (await this.missionSnapshot(before.today)).graph) }
    })
  }
  completeStage(id: string, allowBlocked = false) {
    return this.write(async () => {
      const stage = await this.required('stages', id)
      if (stage.completedAt) return { ...stage, newlyUnlocked: [] as MissionRef[] }
      const before = await this.missionSnapshot()
      const state = before.graph.stage(id).state
      if (!allowBlocked && state !== 'available' && state !== 'done') {
        throw new StorageError('validation', t('cmd.missionBlocked'))
      }
      const completed = await this.patch('stages', id, { completedAt: now() })
      return { ...completed, newlyUnlocked: newlyAvailableMissions(before.graph, (await this.missionSnapshot(before.today)).graph) }
    })
  }
  restoreStage(id: string) {
    return this.write(() => this.patch('stages', id, { completedAt: null }))
  }
  activateProject(id: string) {
    return this.write(async () => {
      const project = await this.required('projects', id)
      if (getProjectLifecycle(project) !== 'queued' || (await this.missionSnapshot()).graph.project(id).state !== 'available') {
        throw new StorageError('validation', t('cmd.projectNotReadyToActivate'))
      }
      return this.edit('projects', id, { lifecycle: 'active' })
    })
  }
  assessBalance(sphereId: string, score: number, description: string, comment?: string) {
    return this.write(async () => {
      const area = await this.required('spheres', sphereId)
      if (area.archivedAt) throw new StorageError('validation', t('cmd.sphereArchived'))
      const settings = (await this.db.entity('settings').toArray())[0]!
      const assessedAt = now()
      await this.patch('spheres', sphereId, { tenDescription: description })
      return this.insert('balanceEntries', { sphereId, score, ...(comment?.trim() ? { comment } : {}), assessedAt, timeZone: settings.plannerTimeZone, localDate: localDate(assessedAt, settings.plannerTimeZone), tenDescriptionSnapshot: description, sphereNameSnapshot: area.name })
    })
  }
  assessMaslow(level: MaslowLevel, score: number | null) {
    return this.write(async () => {
      const settings = await readAppSettings(this.db)
      if (!settings) throw new Error(t('cmd.settingsNotLoaded'))
      if ((settings.maslowScores?.[level] ?? null) === score) return settings
      const maslowScores = { ...settings.maslowScores }
      if (score === null) delete maslowScores[level]
      else maslowScores[level] = score
      return this.patch('settings', settings.id, { maslowScores })
    })
  }
  reorderSpheres(orderedIds: readonly string[]) {
    return this.write(async () => {
      const active = (await this.db.entity('spheres').toArray()).filter(s => !s.archivedAt)
      if (orderedIds.length !== active.length || new Set(orderedIds).size !== active.length) {
        throw new StorageError('validation', t('cmd.invalidSphereOrder'))
      }
      const activeSet = new Set(active.map(s => s.id))
      for (const id of orderedIds) {
        if (!activeSet.has(id)) throw new StorageError('validation', t('cmd.missingOrArchivedSphere'))
      }
      const foldersBySphere = new Map((await this.db.entity('folders').toArray()).filter(f => f.sphereId).map(f => [f.sphereId!, f]))
      for (const [index, id] of orderedIds.entries()) {
        await this.patch('spheres', id, { order: index })
        const linked = foldersBySphere.get(id)
        if (linked && linked.order !== index) {
          await this.patch('folders', linked.id, { order: index })
        }
      }
    })
  }
  reorderFolders(orderedIds: readonly string[]) {
    return this.write(async () => {
      const folders = await this.db.entity('folders').toArray()
      if (orderedIds.length !== folders.length || new Set(orderedIds).size !== folders.length) {
        throw new StorageError('validation', t('cmd.invalidFolderOrder'))
      }
      const folderSet = new Set(folders.map(f => f.id))
      for (const id of orderedIds) {
        if (!folderSet.has(id)) throw new StorageError('validation', t('cmd.missingFolder'))
      }
      for (const [index, id] of orderedIds.entries()) {
        await this.patch('folders', id, { order: index })
      }
    })
  }
  reorderProjects(orderedIds: readonly string[], movedId?: string) {
    return this.write(async () => {
      if (new Set(orderedIds).size !== orderedIds.length) {
        throw new StorageError('validation', t('cmd.invalidProjectOrder'))
      }
      const orderedProjects: Entities['projects'][] = []
      for (const id of orderedIds) {
        orderedProjects.push(await this.required('projects', id))
      }
      const updates = computeProjectReorderUpdates(orderedProjects, movedId)
      for (const update of updates) {
        await this.patch('projects', update.id, { order: update.order, priority: update.priority })
      }
    })
  }
  reorderTasks(orderedIds: readonly string[]) {
    return this.write(async () => {
      if (new Set(orderedIds).size !== orderedIds.length) {
        throw new StorageError('validation', t('cmd.invalidTaskOrder'))
      }
      for (const id of orderedIds) {
        await this.required('tasks', id)
      }
      for (const [index, id] of orderedIds.entries()) {
        await this.patch('tasks', id, { order: index })
      }
    })
  }
  reorderStages(projectId: string, orderedIds: readonly string[]) {
    return this.write(async () => {
      await this.required('projects', projectId)
      const stages = await this.db.entity('stages').where('projectId').equals(projectId).toArray()
      if (orderedIds.length !== stages.length || new Set(orderedIds).size !== stages.length) {
        throw new StorageError('validation', t('cmd.invalidStageOrder'))
      }
      const byId = new Map(stages.map(s => [s.id, s]))
      for (const id of orderedIds) {
        if (!byId.has(id)) throw new StorageError('validation', t('cmd.stageFromOtherProject'))
      }
      const hasAnyNumber = stages.some(s => s.number !== null)
      for (const [index, id] of orderedIds.entries()) {
        await this.patch('stages', id, hasAnyNumber ? { order: index, number: index + 1 } : { order: index })
      }
    })
  }
  reorderShiftTemplates(orderedIds: readonly string[]) {
    return this.write(async () => {
      const templates = await this.db.entity('shiftTemplates').toArray()
      if (orderedIds.length !== templates.length || new Set(orderedIds).size !== templates.length) {
        throw new StorageError('validation', t('cmd.invalidTemplateOrder'))
      }
      const set = new Set(templates.map(t => t.id))
      for (const id of orderedIds) {
        if (!set.has(id)) throw new StorageError('validation', t('cmd.missingTemplate'))
      }
      for (const [index, id] of orderedIds.entries()) {
        await this.patch('shiftTemplates', id, { order: index })
      }
    })
  }
  archiveSphere(id: string, reassignGoalsToSphereId?: string | null) {
    return this.write(async () => {
      const sphere = await this.required('spheres', id)
      if (sphere.archivedAt) return sphere
      if (reassignGoalsToSphereId) {
        if (reassignGoalsToSphereId === id) throw new StorageError('validation', t('cmd.chooseOtherSphere'))
        const target = await this.required('spheres', reassignGoalsToSphereId)
        if (target.archivedAt) throw new StorageError('validation', t('cmd.targetSphereArchived'))
        const linkedGoals = await this.db.entity('goals').where('sphereId').equals(id).toArray()
        for (const goal of linkedGoals) {
          await this.patch('goals', goal.id, { sphereId: reassignGoalsToSphereId })
        }
      }
      return this.patch('spheres', id, { archivedAt: now() })
    })
  }
  restoreSphere(id: string) {
    return this.write(async () => {
      const sphere = await this.required('spheres', id)
      if (!sphere.archivedAt) return sphere
      const active = (await this.db.entity('spheres').toArray()).filter(s => !s.archivedAt)
      const nextOrder = active.reduce((max, s) => Math.max(max, s.order), -1) + 1
      const restored = await this.patch('spheres', id, { archivedAt: null, order: nextOrder })
      await this.syncFolderForSphere(restored)
      return restored
    })
  }
  private async cleanupDeletedSphereFolder(sphereId: string, records: RestoreRecordsInput) {
    const linked = await this.db.entity('folders').filter(f => f.sphereId === sphereId).first()
    if (!linked) return
    const [hasProject, hasGoal, hasTask, hasTrack] = await Promise.all([
      this.db.entity('projects').where('folderId').equals(linked.id).count(),
      this.db.entity('goals').where('folderId').equals(linked.id).count(),
      this.db.entity('tasks').filter(task => task.listFolderId === linked.id).count(),
      this.db.entity('learningTracks').where('folderId').equals(linked.id).count(),
    ])
    if (hasProject === 0 && hasGoal === 0 && hasTask === 0 && hasTrack === 0) {
      await this.db.entity('folders').delete(linked.id)
      records.folders = [...(records.folders ?? []), linked]
    } else {
      const detached = { sphereId: null }
      await this.patch('folders', linked.id, detached)
      records.detachedLinks = [
        ...(records.detachedLinks ?? []),
        { table: 'folders', id: linked.id, previous: { sphereId }, detached },
      ]
    }
  }
  deleteUnusedSphere(id: string, confirmation: 'delete-unused-sphere') {
    return this.write(async () => {
      if (confirmation !== 'delete-unused-sphere') throw new StorageError('validation', t('cmd.confirmDeleteSphere'))
      const sphere = await this.required('spheres', id)
      const [entriesCount, goalsCount] = await Promise.all([
        this.db.entity('balanceEntries').where('sphereId').equals(id).count(),
        this.db.entity('goals').where('sphereId').equals(id).count(),
      ])
      if (entriesCount > 0 || goalsCount > 0) {
        throw new StorageError('conflict', t('cmd.sphereArchiveOnly'))
      }
      const records: RestoreRecordsInput = { spheres: [sphere] }
      await this.cleanupDeletedSphereFolder(id, records)
      await this.db.entity('spheres').delete(id)
      return { sphere, records }
    })
  }
  deleteSphere(id: string, confirmation: 'delete-sphere', force = false) {
    return this.write(async () => {
      if (confirmation !== 'delete-sphere') throw new StorageError('validation', t('cmd.confirmDeleteSphere'))
      const sphere = await this.required('spheres', id)
      const [entries, goals] = await Promise.all([
        this.db.entity('balanceEntries').where('sphereId').equals(id).toArray(),
        this.db.entity('goals').where('sphereId').equals(id).toArray(),
      ])
      if ((entries.length > 0 || goals.length > 0) && !force) {
        throw new StorageError('conflict', t('cmd.sphereArchiveOnly'))
      }
      const detachedLinks: DetachedLinks[] = []
      if (goals.length > 0) {
        const goalIds = new Set(goals.map(g => g.id))
        for (const goal of goals) {
          await this.detachBudgetGoal(goal.id, detachedLinks)
        }
        await this.detachDeletedMissions({ goals: goalIds }, detachedLinks)
        await this.db.entity('goals').bulkDelete([...goalIds])
      }
      if (entries.length > 0) {
        await this.db.entity('balanceEntries').bulkDelete(entries.map(e => e.id))
      }
      const records: RestoreRecordsInput = {
        spheres: [sphere],
        ...(goals.length ? { goals } : {}),
        ...(entries.length ? { balanceEntries: entries } : {}),
        ...(detachedLinks.length ? { detachedLinks } : {}),
      }
      await this.cleanupDeletedSphereFolder(id, records)
      await this.db.entity('spheres').delete(id)
      return { sphere, records }
    })
  }
  deleteBalanceEntry(id: string) {
    return this.write(async () => {
      const entry = await this.required('balanceEntries', id)
      await this.db.entity('balanceEntries').delete(id)
      const records: RestoreRecordsInput = { balanceEntries: [entry] }
      return { entry, records }
    })
  }
  assignShifts(templateId: string, dates: readonly string[], choices: Record<string, { start?: DSTChoice; end?: DSTChoice }> = {}) {
    return this.write(async () => {
      const template = await this.required('shiftTemplates', templateId)
      const settings = (await this.db.entity('settings').toArray())[0]!
      const results: Entities['shifts'][] = []
      const isMark = template.kind === 'dayMark'
      for (const startDate of new Set(dates)) {
        const input = isMark
          ? (() => {
              const bounds = dayBounds(startDate, settings.plannerTimeZone)
              return {
                templateId,
                startDate,
                kind: 'dayMark' as const,
                timeZone: settings.plannerTimeZone,
                label: template.label,
                color: template.color,
                startInstant: bounds.startInstant,
                endInstant: bounds.endInstant,
              }
            })()
          : (() => {
              const endDate = Temporal.PlainDate.from(startDate).add({ days: template.endDayOffset }).toString()
              return {
                templateId,
                startDate,
                kind: 'shift' as const,
                timeZone: settings.plannerTimeZone,
                label: template.label,
                color: template.color,
                startInstant: resolveLocal(startDate, template.startTime, settings.plannerTimeZone, choices[startDate]?.start),
                endInstant: resolveLocal(endDate, template.endTime, settings.plannerTimeZone, choices[startDate]?.end),
              }
            })()
        const existing = await this.db.entity('shifts').where('startDate').equals(startDate).first()
        results.push(existing ? await this.patch('shifts', existing.id, input) : await this.insert('shifts', input))
      }
      return results
    })
  }
  deleteShift(id: string) {
    return this.write(async () => {
      const shift = await this.required('shifts', id)
      await this.db.entity('shifts').delete(id)
      const records: RestoreRecordsInput = { shifts: [shift] }
      return { shift, records }
    })
  }
  eraseShift(startDate: string) { return this.write(async () => { await this.db.entity('shifts').where('startDate').equals(startDate).delete() }) }
  eraseShifts(dates: readonly string[]) {
    return this.write(async () => {
      for (const startDate of new Set(dates)) {
        await this.db.entity('shifts').where('startDate').equals(startDate).delete()
      }
    })
  }
  deleteEvent(id: string, confirmation: 'delete-event') {
    return this.write(async () => {
      if (confirmation !== 'delete-event') throw new Error(t('cmd.confirmDeleteEvent'))
      const event = await this.required('events', id)
      await this.db.entity('events').delete(id)
      const records: RestoreRecordsInput = { events: [event] }
      return { event, records }
    })
  }
  private async detachBudgetGoal(id: string, undo?: DetachedLinks[]) {
    const projects = await this.db.entity('projects').filter(project => project.budgetGoalId === id).toArray()
    for (const project of projects) {
      const detached = { budgetGoalId: null }
      await this.patch('projects', project.id, detached)
      undo?.push({ table: 'projects', id: project.id, previous: { budgetGoalId: id }, detached })
    }
  }
  linkGoalProject(goalId: string, projectId: string) {
    return this.write(async () => {
      const goal = await this.required('goals', goalId)
      await this.required('projects', projectId)
      const linkedProjectIds = goalProjects(goal, await this.db.entity('projects').toArray()).map(project => project.id)
      if (linkedProjectIds.includes(projectId)) return goal
      return this.patch('goals', goalId, { linkedProjectIds: [...linkedProjectIds, projectId] })
    })
  }
  linkGoalFolder(goalId: string, folderId: string, confirmation?: 'replace-manual-measure') {
    return this.write(async () => {
      const goal = await this.required('goals', goalId)
      await this.required('folders', folderId)
      const existing = await this.db.entity('goals').where('folderId').equals(folderId).first()
      if (existing && existing.id !== goalId) throw new StorageError('conflict', t('cmd.folderAlreadyLinked'))
      if (goal.measure !== null && confirmation !== 'replace-manual-measure') throw new StorageError('validation', t('cmd.confirmReplaceMeasure'))
      await this.detachBudgetGoal(goalId)
      return this.patch('goals', goalId, { folderId, projectId: null, finance: null, measure: null })
    })
  }
  unlinkGoalFolder(goalId: string) {
    return this.write(async () => {
      const goal = await this.required('goals', goalId)
      if (!goal.folderId) return goal
      const folder = await this.required('folders', goal.folderId)
      return this.patch('goals', goalId, { folderId: null, folderActiveOnly: false, measure: goal.folderActiveOnly ? null : folder.measure })
    })
  }
  saveGoal(
    goalId: string,
    patch: Partial<Pick<Inputs['goals'], 'title' | 'sphereId' | 'startDate' | 'deadline' | 'measure' | 'order' | 'projectId' | 'linkedProjectIds' | 'folderActiveOnly' | 'finance' | 'horizon'>>,
    folderAction?:
      | { kind: 'keep' }
      | { kind: 'unlink' }
      | { kind: 'link'; folderId: string; confirmation?: 'replace-manual-measure' },
  ) {
    return this.write(async () => {
      checkGenericInput('goals', patch)
      const goal = await this.required('goals', goalId)
      if (patch.sphereId && patch.sphereId !== goal.sphereId && (await this.required('spheres', patch.sphereId)).archivedAt) {
        throw new StorageError('validation', t('cmd.sphereArchived'))
      }
      const next: Record<string, unknown> = { ...patch }
      if (folderAction?.kind === 'unlink' && goal.folderId) {
        const folder = await this.required('folders', goal.folderId)
        next.folderId = null
        next.folderActiveOnly = false
        if (patch.measure === undefined) next.measure = goal.folderActiveOnly ? null : folder.measure
      } else if (folderAction?.kind === 'link') {
        await this.required('folders', folderAction.folderId)
        const existing = await this.db.entity('goals').where('folderId').equals(folderAction.folderId).first()
        if (existing && existing.id !== goalId) throw new StorageError('conflict', t('cmd.folderAlreadyLinked'))
        const manualMeasure = patch.measure !== undefined ? patch.measure : goal.measure
        if (goal.folderId !== folderAction.folderId && manualMeasure !== null && folderAction.confirmation !== 'replace-manual-measure') {
          throw new StorageError('validation', t('cmd.confirmReplaceMeasure'))
        }
        next.folderId = folderAction.folderId
        next.projectId = null
        next.finance = null
        next.measure = null
      }
      const saved = await this.patch('goals', goalId, next)
      if (goal.finance && !saved.finance) await this.detachBudgetGoal(goalId)
      return saved
    })
  }
  completeGoal(id: string) {
    return this.write(async () => {
      const goal = await this.required('goals', id)
      if (goal.archivedAt) throw new StorageError('validation', t('cmd.restoreArchivedGoalFirst'))
      if (goal.completedAt) return goal
      return this.patch('goals', id, { completedAt: now() })
    })
  }
  reopenGoal(id: string) {
    return this.write(() => this.patch('goals', id, { completedAt: null }))
  }
  archiveGoal(id: string) {
    return this.write(async () => {
      const goal = await this.required('goals', id)
      if (goal.archivedAt) return goal
      let archived: Entities['goals']
      if (goal.folderId) {
        const folder = await this.required('folders', goal.folderId)
        archived = await this.patch('goals', id, { archivedAt: now(), folderId: null, folderActiveOnly: false, measure: goal.folderActiveOnly ? null : folder.measure })
      } else {
        archived = await this.patch('goals', id, { archivedAt: now() })
      }
      return archived
    })
  }
  restoreGoal(id: string) {
    return this.write(() => this.patch('goals', id, { archivedAt: null }))
  }
  removeContainer<K extends 'folders' | 'projects' | 'stages' | 'goals' | 'spheres' | 'wishFolders' | 'shiftTemplates'>(table: K, id: string) {
    return this.write(async () => {
      containerName.parse(table)
      const container = await this.required(table, id)
      const records: RestoreRecordsInput = { [table]: [container] } as RestoreRecordsInput
      if (table === 'projects') return this.deleteProjectContent('projects', id, 'delete-content')
      if (table === 'spheres') {
        await this.patch(table, id, { archivedAt: now() })
        return { entity: container, records }
      }
      if (table === 'folders') {
        const projects = await this.db.entity('projects').where('folderId').equals(id).toArray()
        const goals = await this.db.entity('goals').where('folderId').equals(id).toArray()
        const items = await this.db.entity('tasks').filter(task => task.listFolderId === id).toArray()
        const tracks = await this.db.entity('learningTracks').where('folderId').equals(id).toArray()
        if (items.length || tracks.length) records.detachedLinks = []
        for (const task of items) {
          const detached = { listFolderId: null }
          await this.patch('tasks', task.id, detached)
          records.detachedLinks?.push({ table: 'tasks', id: task.id, previous: { listFolderId: id }, detached })
        }
        for (const track of tracks) {
          const detached = { folderId: null }
          await this.patch('learningTracks', track.id, detached)
          records.detachedLinks?.push({ table: 'learningTracks', id: track.id, previous: { folderId: id }, detached })
        }
        if (projects.length) records.projects = projects
        if (goals.length) records.goals = goals
        for (const p of projects) await this.patch('projects', p.id, { folderId: null })
        for (const g of goals) await this.patch('goals', g.id, { folderId: null, folderActiveOnly: false, measure: !g.folderActiveOnly && 'measure' in container ? container.measure : null })
      }
      if (table === 'stages') {
        const tasks = await this.db.entity('tasks').where('stageId').equals(id).toArray()
        if (tasks.length) records.tasks = tasks
        for (const t of tasks) await this.patch('tasks', t.id, { stageId: null })
        records.detachedLinks = []
        await this.detachDeletedMissions({ stages: new Set([id]) }, records.detachedLinks)
      }
      if (table === 'goals') {
        records.detachedLinks = []
        await this.detachBudgetGoal(id, records.detachedLinks)
        await this.detachDeletedMissions({ goals: new Set([id]) }, records.detachedLinks)
        const goalTracks = await this.db.entity('learningTracks').filter(track => track.goalId === id).toArray()
        for (const track of goalTracks) {
          const detached = { goalId: null }
          await this.patch('learningTracks', track.id, detached)
          records.detachedLinks.push({ table: 'learningTracks', id: track.id, previous: { goalId: id }, detached })
        }
      }
      if (table === 'wishFolders') {
        const wishes = await this.db.entity('wishes').where('wishFolderId').equals(id).toArray()
        const folder = await this.required('wishFolders', id)
        const children = await this.db.entity('wishFolders').where('parentFolderId').equals(id).toArray()
        records.detachedLinks = []
        for (const wish of wishes) {
          const detached = { wishFolderId: folder.parentFolderId }
          await this.patch('wishes', wish.id, detached)
          records.detachedLinks.push({ table: 'wishes', id: wish.id, previous: { wishFolderId: id }, detached })
        }
        for (const child of children) {
          const detached = { parentFolderId: folder.parentFolderId }
          await this.patch('wishFolders', child.id, detached)
          records.detachedLinks.push({ table: 'wishFolders', id: child.id, previous: { parentFolderId: id }, detached })
        }
      }
      if (table === 'shiftTemplates') {
        const shifts = await this.db.entity('shifts').where('templateId').equals(id).toArray()
        if (shifts.length) records.shifts = shifts
        for (const s of shifts) await this.patch('shifts', s.id, { templateId: null })
      }
      await this.db.entity(table).delete(id)
      return { entity: container, records }
    })
  }
  reorderWishes(orderedIds: readonly string[]) {
    return this.write(async () => {
      if (orderedIds.length < 2) return
      const first = await this.required('wishes', orderedIds[0]!)
      const obligations = first.kind === 'obligation'
      const siblings = sortWishes((await this.db.entity('wishes').toArray()).filter(wish =>
        wish.wishFolderId === first.wishFolderId && !wish.purchasedAt && (wish.kind === 'obligation') === obligations,
      ))
      const byId = new Map(siblings.map(wish => [wish.id, wish]))
      const movedIds = new Set(orderedIds)
      if (movedIds.size !== orderedIds.length || orderedIds.some(id => !byId.has(id))) {
        throw new StorageError('validation', t('wishes.invalidPriorityOrder'))
      }
      const reordered = orderedIds.map(id => byId.get(id)!).values()
      for (const [order, sibling] of siblings.entries()) {
        const wish = movedIds.has(sibling.id) ? reordered.next().value! : sibling
        if (wish.order !== order) await this.patch('wishes', wish.id, { order })
      }
    })
  }
  purchaseWish(id: string, allowBlocked = false) {
    return this.write(async () => {
      const wish = await this.required('wishes', id)
      if (wish.purchasedAt) return wish
      if (!allowBlocked && (await this.missionSnapshot()).graph.wish(id).state !== 'available') {
        throw new StorageError('validation', t('cmd.missionBlocked'))
      }
      return this.patch('wishes', id, { purchasedAt: now() })
    })
  }
  restoreWish(id: string) {
    return this.write(async () => {
      await this.required('wishes', id)
      return this.patch('wishes', id, { purchasedAt: null })
    })
  }
  deleteWish(id: string, confirmation: 'delete-wish') {
    return this.write(async () => {
      if (confirmation !== 'delete-wish') throw new StorageError('validation', t('cmd.confirmDeleteWish'))
      const wish = await this.required('wishes', id)
      const detachedLinks: DetachedLinks[] = []
      await this.detachDeletedMissions({ wishes: new Set([id]) }, detachedLinks)
      await this.db.entity('wishes').delete(id)
      const records: RestoreRecordsInput = { wishes: [wish], detachedLinks }
      return { wish, records }
    })
  }
  recordRoutine(routineId: string, date: string) {
    return this.write(async () => {
      const routine = await this.required('routines', routineId)
      if (routine.kind === 'daily') {
        const existing = await this.db.entity('routineMarks').where('[routineId+date]').equals([routineId, date]).first()
        if (existing) return existing
      }
      return this.insert('routineMarks', { routineId, date })
    })
  }
  undoRoutineMark(id: string) {
    return this.write(() => this.db.entity('routineMarks').delete(id))
  }
  deleteRoutine(id: string) {
    return this.write(async () => {
      const routine = await this.required('routines', id)
      const marks = this.db.entity('routineMarks').where('routineId').equals(id)
      const routineMarks = await marks.toArray()
      await marks.delete()
      const tracks = await this.db.entity('learningTracks').filter(track => track.routineId === id).toArray()
      const detachedLinks: DetachedLinks[] = []
      for (const track of tracks) {
        const detached = { routineId: null }
        await this.patch('learningTracks', track.id, detached)
        detachedLinks.push({ table: 'learningTracks', id: track.id, previous: { routineId: id }, detached })
      }
      await this.db.entity('routines').delete(id)
      return { routines: [routine], routineMarks, ...(detachedLinks.length ? { detachedLinks } : {}) }
    })
  }
  private async learningToday(): Promise<string> {
    const settings = (await this.db.entity('settings').toArray())[0]
    return localDate(now(), settings?.plannerTimeZone ?? deviceTimeZone())
  }
  private async maybeAutoMarkLinkedRoutine(
    trackId: string,
    today: string,
  ): Promise<{ id: string; title: string } | null> {
    const track = await this.db.entity('learningTracks').get(trackId)
    if (!track?.routineId) return null
    const routine = await this.db.entity('routines').get(track.routineId)
    if (!routine) return null
    const existing = await this.db.entity('routineMarks').where('[routineId+date]').equals([routine.id, today]).first()
    if (existing) return null
    await this.insert('routineMarks', { routineId: routine.id, date: today })
    return { id: routine.id, title: routine.title }
  }
  private normalizeTopicInput(
    topicInput: {
      title: string
      summary?: string
      whyItMatters?: string
      methodologyTip?: string
      estimatedMinutes?: number
      theoryResources?: readonly Partial<LearningResource>[]
      practiceItems?: readonly Partial<LearningPracticeItem>[]
      externalTests?: readonly Partial<LearningExternalTest>[]
      quiz?: (Omit<Partial<LearningQuiz>, 'questions'> & {
        questions?: readonly (Partial<LearningQuizQuestion> & {
          prompt: string
          options: readonly string[]
          correctIndex: number
        })[]
      }) | null
    },
  ) {
    const theoryResources = (topicInput.theoryResources ?? []).map(item => ({
      id: item.id ?? crypto.randomUUID(),
      title: (item.title ?? '').trim(),
      kind: item.kind ?? 'site',
      url: sanitizeExternalUrl(item.url),
      searchQuery: (item.searchQuery ?? '').trim(),
      durationLabel: (item.durationLabel ?? '').trim(),
      whyRecommended: (item.whyRecommended ?? '').trim(),
      activePrompt: (item.activePrompt ?? '').trim(),
      completed: Boolean(item.completed),
    }))
    const practiceItems = (topicInput.practiceItems ?? []).map(item => ({
      id: item.id ?? crypto.randomUUID(),
      title: (item.title ?? '').trim(),
      kind: item.kind ?? 'exercise',
      instructions: (item.instructions ?? '').trim(),
      url: sanitizeExternalUrl(item.url),
      searchQuery: (item.searchQuery ?? '').trim(),
      completed: Boolean(item.completed),
    }))
    const externalTests = (topicInput.externalTests ?? []).map(item => ({
      id: item.id ?? crypto.randomUUID(),
      title: (item.title ?? '').trim(),
      url: sanitizeExternalUrl(item.url),
      searchQuery: (item.searchQuery ?? '').trim(),
      description: (item.description ?? '').trim(),
      passed: Boolean(item.passed),
      scoreNote: (item.scoreNote ?? '').trim(),
    }))
    const quizQuestions = (topicInput.quiz?.questions ?? [])
      .filter(q => q.options.length >= 2 && q.correctIndex >= 0 && q.correctIndex < q.options.length)
      .map(q => ({
        id: q.id ?? crypto.randomUUID(),
        prompt: q.prompt.trim(),
        options: q.options.map(opt => opt.trim()),
        correctIndex: q.correctIndex,
        explanation: (q.explanation ?? '').trim(),
      }))
    const quiz = quizQuestions.length > 0
      ? {
          passScorePercent: topicInput.quiz?.passScorePercent ?? 80,
          questions: quizQuestions,
          bestScorePercent: topicInput.quiz?.bestScorePercent ?? null,
          lastScorePercent: topicInput.quiz?.lastScorePercent ?? null,
          attemptsCount: topicInput.quiz?.attemptsCount ?? 0,
          passedAt: topicInput.quiz?.passedAt ?? null,
        }
      : null
    return {
      title: topicInput.title.trim(),
      summary: (topicInput.summary ?? '').trim(),
      whyItMatters: (topicInput.whyItMatters ?? '').trim(),
      methodologyTip: (topicInput.methodologyTip ?? '').trim(),
      estimatedMinutes: topicInput.estimatedMinutes ?? 45,
      theoryResources,
      practiceItems,
      externalTests,
      quiz,
    }
  }
  private async assertLearningTopicUnlocked(topicId: string) {
    const topic = await this.required('learningTopics', topicId)
    const today = await this.learningToday()
    const [trackLevels, trackTopics] = await Promise.all([
      this.db.entity('learningLevels').where('trackId').equals(topic.trackId).toArray(),
      this.db.entity('learningTopics').where('trackId').equals(topic.trackId).toArray(),
    ])
    const topicsByLevel = new Map<string, LearningTopic[]>()
    for (const row of trackTopics) {
      const list = topicsByLevel.get(row.levelId) ?? []
      list.push(row)
      topicsByLevel.set(row.levelId, list)
    }
    const resolvedLevels = resolveTrackLevels(trackLevels, topicsByLevel, today)
    const resolvedLevel = resolvedLevels.find(item => item.level.id === topic.levelId)
    if (!resolvedLevel || resolvedLevel.state === 'locked') {
      throw new StorageError('validation', t('learning.levelLocked'))
    }
    const resolvedTopic = resolvedLevel.topics.find(item => item.topic.id === topicId)
    if (!resolvedTopic || resolvedTopic.state === 'locked') {
      throw new StorageError('validation', t('learning.topicLocked'))
    }
    return { topic, today }
  }
  private async syncTopicAndLevelCompletion(topicId: string, today: string, wasCompletedBefore: boolean) {
    let topic = await this.required('learningTopics', topicId)
    const requirements = evaluateTopicRequirements(topic)
    let justCompletedTopic = false

    if (requirements.readyToComplete && !topic.completedAt) {
      topic = await this.patch('learningTopics', topic.id, {
        completedAt: now(),
        reviewStage: 0,
        nextReviewAt: computeNextReviewDate(today, 0),
      })
      justCompletedTopic = !wasCompletedBefore
    } else if (!requirements.readyToComplete && topic.completedAt && requirements.hasAnyRequirement) {
      topic = await this.patch('learningTopics', topic.id, {
        completedAt: null,
        nextReviewAt: null,
      })
    }

    const [trackLevels, trackTopics] = await Promise.all([
      this.db.entity('learningLevels').where('trackId').equals(topic.trackId).toArray(),
      this.db.entity('learningTopics').where('trackId').equals(topic.trackId).toArray(),
    ])
    const topicsByLevel = new Map<string, LearningTopic[]>()
    for (const row of trackTopics) {
      const list = topicsByLevel.get(row.levelId) ?? []
      list.push(row)
      topicsByLevel.set(row.levelId, list)
    }
    const sortedLevels = [...trackLevels].sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    const currentLevelIndex = sortedLevels.findIndex(item => item.id === topic.levelId)
    const currentLevel = currentLevelIndex >= 0 ? sortedLevels[currentLevelIndex] : undefined
    const levelTopics = resolveLevelTopics(topicsByLevel.get(topic.levelId) ?? [], today)
    const allTopicsDone = levelTopics.length > 0 && levelTopics.every(item => item.topic.completedAt !== null)

    let justCompletedLevel = false
    let unlockedLevel: LearningLevel | null = null
    if (currentLevel) {
      if (allTopicsDone && !currentLevel.completedAt) {
        await this.patch('learningLevels', currentLevel.id, { completedAt: now() })
        justCompletedLevel = true
        const nextLevel = sortedLevels[currentLevelIndex + 1] ?? null
        if (nextLevel && !nextLevel.completedAt) unlockedLevel = nextLevel
      } else if (!allTopicsDone && currentLevel.completedAt) {
        await this.patch('learningLevels', currentLevel.id, { completedAt: null })
      }
    }

    const updatedLevels = await this.db.entity('learningLevels').where('trackId').equals(topic.trackId).toArray()
    const resolvedAfter = resolveTrackLevels(updatedLevels, topicsByLevel, today)
    const allLevelsDone = resolvedAfter.length > 0 && resolvedAfter.every(item => item.state === 'done')
    const track = await this.required('learningTracks', topic.trackId)
    if (allLevelsDone && track.status === 'active') {
      await this.patch('learningTracks', track.id, { status: 'completed', completedAt: now() })
    } else if (!allLevelsDone && track.status === 'completed') {
      await this.patch('learningTracks', track.id, { status: 'active', completedAt: null })
    }

    const unlockedTopic = justCompletedTopic
      ? levelTopics.find(item => item.state === 'active')?.topic ?? null
      : null

    return { topic, justCompletedTopic, unlockedTopic, justCompletedLevel, unlockedLevel }
  }
  saveLearningCoursePlan(draft: {
    track: Omit<Inputs['learningTracks'], 'order' | 'completedAt'> & { order?: number }
    levels: ReadonlyArray<{
      code?: string | null
      title: string
      summary?: string
      outcome?: string
      estimatedHours?: number | null
      topics?: ReadonlyArray<Parameters<PlannerCommands['normalizeTopicInput']>[0]>
    }>
  }) {
    return this.write(async () => {
      const existingTracks = await this.db.entity('learningTracks').toArray()
      const order = draft.track.order ?? (existingTracks.reduce((max, item) => Math.max(max, item.order), -1) + 1)
      const track = await this.insert('learningTracks', {
        ...draft.track,
        goalId: draft.track.goalId ?? null,
        routineId: draft.track.routineId ?? null,
        order,
        completedAt: null,
      })
      const levels: LearningLevel[] = []
      const topics: LearningTopic[] = []
      for (const [levelOrder, levelDraft] of draft.levels.entries()) {
        const level = await this.insert('learningLevels', {
          trackId: track.id,
          code: levelDraft.code?.trim() || null,
          title: levelDraft.title.trim(),
          summary: (levelDraft.summary ?? '').trim(),
          outcome: (levelDraft.outcome ?? '').trim(),
          order: levelOrder,
          estimatedHours: levelDraft.estimatedHours ?? null,
          completedAt: null,
        })
        levels.push(level)
        for (const [topicOrder, topicDraft] of (levelDraft.topics ?? []).entries()) {
          const normalized = this.normalizeTopicInput(topicDraft)
          const topic = await this.insert('learningTopics', {
            trackId: track.id,
            levelId: level.id,
            order: topicOrder,
            ...normalized,
            notes: '',
            completedAt: null,
            reviewStage: 0,
            nextReviewAt: null,
            lastReviewedAt: null,
          })
          topics.push(topic)
        }
      }
      return { track, levels, topics }
    })
  }
  appendLearningLevelTopics(
    levelId: string,
    topicsInput: ReadonlyArray<Parameters<PlannerCommands['normalizeTopicInput']>[0]>,
  ) {
    return this.write(async () => {
      const level = await this.required('learningLevels', levelId)
      const existing = await this.db.entity('learningTopics').where('levelId').equals(levelId).toArray()
      let nextOrder = existing.reduce((max, item) => Math.max(max, item.order), -1) + 1
      const created: LearningTopic[] = []
      for (const topicDraft of topicsInput) {
        const normalized = this.normalizeTopicInput(topicDraft)
        const topic = await this.insert('learningTopics', {
          trackId: level.trackId,
          levelId: level.id,
          order: nextOrder++,
          ...normalized,
          notes: '',
          completedAt: null,
          reviewStage: 0,
          nextReviewAt: null,
          lastReviewedAt: null,
        })
        created.push(topic)
      }
      if (created.length > 0 && level.completedAt) {
        await this.patch('learningLevels', level.id, { completedAt: null })
        const track = await this.required('learningTracks', level.trackId)
        if (track.status === 'completed') {
          await this.patch('learningTracks', track.id, { status: 'active', completedAt: null })
        }
      }
      return created
    })
  }
  deleteLearningTrack(trackId: string) {
    return this.write(async () => {
      const track = await this.required('learningTracks', trackId)
      const [levels, topics] = await Promise.all([
        this.db.entity('learningLevels').where('trackId').equals(trackId).toArray(),
        this.db.entity('learningTopics').where('trackId').equals(trackId).toArray(),
      ])
      if (topics.length) await this.db.entity('learningTopics').bulkDelete(topics.map(item => item.id))
      if (levels.length) await this.db.entity('learningLevels').bulkDelete(levels.map(item => item.id))
      await this.db.entity('learningTracks').delete(trackId)
      const records: RestoreRecordsInput = {
        learningTracks: [track],
        ...(levels.length ? { learningLevels: levels } : {}),
        ...(topics.length ? { learningTopics: topics } : {}),
      }
      return { track, records }
    })
  }
  deleteLearningLevel(levelId: string) {
    return this.write(async () => {
      const level = await this.required('learningLevels', levelId)
      const topics = await this.db.entity('learningTopics').where('levelId').equals(levelId).toArray()
      if (topics.length) await this.db.entity('learningTopics').bulkDelete(topics.map(item => item.id))
      await this.db.entity('learningLevels').delete(levelId)
      const remaining = (await this.db.entity('learningLevels').where('trackId').equals(level.trackId).toArray())
        .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      for (const [index, item] of remaining.entries()) {
        if (item.order !== index) await this.patch('learningLevels', item.id, { order: index })
      }
      const records: RestoreRecordsInput = {
        learningLevels: [level],
        ...(topics.length ? { learningTopics: topics } : {}),
      }
      return { level, records }
    })
  }
  deleteLearningTopic(topicId: string) {
    return this.write(async () => {
      const topic = await this.required('learningTopics', topicId)
      await this.db.entity('learningTopics').delete(topicId)
      const remaining = (await this.db.entity('learningTopics').where('levelId').equals(topic.levelId).toArray())
        .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      for (const [index, item] of remaining.entries()) {
        if (item.order !== index) await this.patch('learningTopics', item.id, { order: index })
      }
      if (remaining.length > 0 && remaining.every(item => item.completedAt !== null)) {
        const level = await this.required('learningLevels', topic.levelId)
        if (!level.completedAt) await this.patch('learningLevels', level.id, { completedAt: now() })
      }
      const records: RestoreRecordsInput = { learningTopics: [topic] }
      return { topic, records }
    })
  }
  toggleLearningResource(topicId: string, resourceId: string) {
    return this.write(async () => {
      const { topic, today } = await this.assertLearningTopicUnlocked(topicId)
      const wasCompleted = Boolean(topic.completedAt)
      const target = topic.theoryResources.find(item => item.id === resourceId)
      const markedDone = Boolean(target && !target.completed)
      const nextResources = topic.theoryResources.map(item =>
        item.id === resourceId ? { ...item, completed: !item.completed } : item,
      )
      await this.patch('learningTopics', topicId, { theoryResources: nextResources })
      const outcome = await this.syncTopicAndLevelCompletion(topicId, today, wasCompleted)
      const routineAutoMarked = markedDone ? await this.maybeAutoMarkLinkedRoutine(topic.trackId, today) : null
      return { ...outcome, routineAutoMarked }
    })
  }
  toggleLearningPractice(topicId: string, practiceId: string) {
    return this.write(async () => {
      const { topic, today } = await this.assertLearningTopicUnlocked(topicId)
      const wasCompleted = Boolean(topic.completedAt)
      const target = topic.practiceItems.find(item => item.id === practiceId)
      const markedDone = Boolean(target && !target.completed)
      const nextPractice = topic.practiceItems.map(item =>
        item.id === practiceId ? { ...item, completed: !item.completed } : item,
      )
      await this.patch('learningTopics', topicId, { practiceItems: nextPractice })
      const outcome = await this.syncTopicAndLevelCompletion(topicId, today, wasCompleted)
      const routineAutoMarked = markedDone ? await this.maybeAutoMarkLinkedRoutine(topic.trackId, today) : null
      return { ...outcome, routineAutoMarked }
    })
  }
  setLearningExternalTestResult(topicId: string, testId: string, passed: boolean, scoreNote?: string) {
    return this.write(async () => {
      const { topic, today } = await this.assertLearningTopicUnlocked(topicId)
      const wasCompleted = Boolean(topic.completedAt)
      const target = topic.externalTests.find(item => item.id === testId)
      const markedPassed = Boolean(target && !target.passed && passed)
      const nextTests = topic.externalTests.map(item =>
        item.id === testId
          ? { ...item, passed, ...(scoreNote !== undefined ? { scoreNote: scoreNote.trim() } : {}) }
          : item,
      )
      await this.patch('learningTopics', topicId, { externalTests: nextTests })
      const outcome = await this.syncTopicAndLevelCompletion(topicId, today, wasCompleted)
      const routineAutoMarked = markedPassed ? await this.maybeAutoMarkLinkedRoutine(topic.trackId, today) : null
      return { ...outcome, routineAutoMarked }
    })
  }
  submitLearningQuizAttempt(topicId: string, selectedIndices: readonly number[]) {
    return this.write(async () => {
      const { topic, today } = await this.assertLearningTopicUnlocked(topicId)
      const quiz = topic.quiz
      if (!quiz || quiz.questions.length === 0) {
        throw new StorageError('validation', t('learning.noQuizQuestions'))
      }
      if (selectedIndices.length !== quiz.questions.length || selectedIndices.some(idx => !Number.isInteger(idx) || idx < 0)) {
        throw new StorageError('validation', t('learning.answerAllQuestions'))
      }
      const wasCompleted = Boolean(topic.completedAt)
      let correctCount = 0
      const results = quiz.questions.map((question, index) => {
        const selected = selectedIndices[index]!
        const correct = selected === question.correctIndex
        if (correct) correctCount += 1
        return { questionId: question.id, selectedIndex: selected, correctIndex: question.correctIndex, correct }
      })
      const scorePercent = Math.round((correctCount / quiz.questions.length) * 100)
      const passed = scorePercent >= quiz.passScorePercent
      const nextQuiz: LearningQuiz = {
        ...quiz,
        attemptsCount: quiz.attemptsCount + 1,
        lastScorePercent: scorePercent,
        bestScorePercent: quiz.bestScorePercent === null ? scorePercent : Math.max(quiz.bestScorePercent, scorePercent),
        passedAt: quiz.passedAt ?? (passed ? now() : null),
      }
      await this.patch('learningTopics', topicId, { quiz: nextQuiz })
      const outcome = await this.syncTopicAndLevelCompletion(topicId, today, wasCompleted)
      const routineAutoMarked = await this.maybeAutoMarkLinkedRoutine(topic.trackId, today)
      return { ...outcome, routineAutoMarked, correctCount, totalQuestions: quiz.questions.length, scorePercent, passed, results }
    })
  }
  completeLearningTopicManually(topicId: string, options?: { force?: boolean }) {
    return this.write(async () => {
      const { topic, today } = await this.assertLearningTopicUnlocked(topicId)
      const req = evaluateTopicRequirements(topic)
      if (req.hasAnyRequirement && !options?.force) {
        throw new StorageError('validation', t('learning.manualCompleteOnlyEmpty'))
      }
      if (topic.completedAt) return { ...(await this.syncTopicAndLevelCompletion(topicId, today, true)), routineAutoMarked: null }
      if (req.hasAnyRequirement && options?.force) {
        await this.patch('learningTopics', topicId, {
          theoryResources: topic.theoryResources.map(item => ({ ...item, completed: true })),
          practiceItems: topic.practiceItems.map(item => ({ ...item, completed: true })),
          externalTests: topic.externalTests.map(item => ({ ...item, passed: true })),
          ...(topic.quiz && !topic.quiz.passedAt ? { quiz: { ...topic.quiz, passedAt: now() } } : {}),
        })
      }
      await this.patch('learningTopics', topicId, {
        completedAt: now(),
        reviewStage: 0,
        nextReviewAt: computeNextReviewDate(today, 0),
      })
      const outcome = await this.syncTopicAndLevelCompletion(topicId, today, false)
      const routineAutoMarked = await this.maybeAutoMarkLinkedRoutine(topic.trackId, today)
      return { ...outcome, routineAutoMarked }
    })
  }
  reopenLearningTopic(topicId: string) {
    return this.write(async () => {
      const topic = await this.required('learningTopics', topicId)
      const updated = await this.patch('learningTopics', topicId, {
        completedAt: null,
        nextReviewAt: null,
        lastReviewedAt: null,
        reviewStage: 0,
      })
      const level = await this.required('learningLevels', topic.levelId)
      if (level.completedAt) await this.patch('learningLevels', level.id, { completedAt: null })
      const track = await this.required('learningTracks', topic.trackId)
      if (track.status === 'completed') await this.patch('learningTracks', track.id, { status: 'active', completedAt: null })
      return updated
    })
  }
  completeLearningLevelOverride(levelId: string) {
    return this.write(async () => {
      const level = await this.required('learningLevels', levelId)
      const updated = level.completedAt ? level : await this.patch('learningLevels', levelId, { completedAt: now() })
      const levels = (await this.db.entity('learningLevels').where('trackId').equals(level.trackId).toArray())
        .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      const idx = levels.findIndex(item => item.id === levelId)
      const unlockedLevel = idx >= 0 ? levels[idx + 1] ?? null : null
      return { level: updated, unlockedLevel }
    })
  }
  updateLearningTopicNotes(topicId: string, notes: string) {
    return this.write(async () => {
      await this.required('learningTopics', topicId)
      return this.patch('learningTopics', topicId, { notes: notes.slice(0, 8000) })
    })
  }
  updateLearningTopicContent(topicId: string, patch: Partial<Inputs['learningTopics']>) {
    return this.write(async () => {
      const existing = await this.required('learningTopics', topicId)
      const wasCompleted = Boolean(existing.completedAt)
      const today = await this.learningToday()
      await this.patch('learningTopics', topicId, patch)
      return this.syncTopicAndLevelCompletion(topicId, today, wasCompleted)
    })
  }
  markLearningTopicReviewed(topicId: string) {
    return this.write(async () => {
      const topic = await this.required('learningTopics', topicId)
      const today = await this.learningToday()
      const nextStage = Math.min(10, topic.reviewStage + 1)
      const updated = await this.patch('learningTopics', topicId, {
        reviewStage: nextStage,
        lastReviewedAt: now(),
        nextReviewAt: computeNextReviewDate(today, nextStage),
      })
      const routineAutoMarked = await this.maybeAutoMarkLinkedRoutine(topic.trackId, today)
      return { topic: updated, routineAutoMarked }
    })
  }
  reorderLearningLevels(trackId: string, orderedIds: readonly string[]) {
    return this.write(async () => {
      const levels = await this.db.entity('learningLevels').where('trackId').equals(trackId).toArray()
      if (orderedIds.length !== levels.length || new Set(orderedIds).size !== levels.length) {
        throw new StorageError('validation', t('cmd.invalidStageOrder'))
      }
      for (const [index, id] of orderedIds.entries()) {
        await this.patch('learningLevels', id, { order: index })
      }
    })
  }
  reorderLearningTopics(levelId: string, orderedIds: readonly string[]) {
    return this.write(async () => {
      const topics = await this.db.entity('learningTopics').where('levelId').equals(levelId).toArray()
      if (orderedIds.length !== topics.length || new Set(orderedIds).size !== topics.length) {
        throw new StorageError('validation', t('cmd.invalidTaskOrder'))
      }
      for (const [index, id] of orderedIds.entries()) {
        await this.patch('learningTopics', id, { order: index })
      }
    })
  }
  scheduleLearningTopicToTask(topicId: string) {
    return this.write(async () => {
      const topic = await this.required('learningTopics', topicId)
      const track = await this.required('learningTracks', topic.trackId)
      return this.createTask({
        title: `${track.title}: ${topic.title}`,
        defaultDurationMinutes: Math.max(15, Math.min(240, topic.estimatedMinutes)),
        isReady: true,
        context: 'learning',
      })
    })
  }
  restoreRecords({ detachedLinks = [], ...records }: RestoreRecordsInput) {
    return this.write(async () => {
      for (const [table, rows] of Object.entries(records) as [TableName, readonly Entities[TableName][] | undefined][]) {
        if (!rows?.length) continue
        for (const row of rows) {
          const parsed = parseEntity(table, row)
          await this.db.entity(table).put(parsed as never)
        }
      }
      for (const link of [...detachedLinks].reverse()) {
        const current = await this.db.entity(link.table).get(link.id) as Record<string, unknown> | undefined
        if (!current) continue
        const unchanged = Object.entries(link.previous).filter(([key]) => {
          const actual = current[key]
          const expected = link.detached[key]
          return actual === expected || (Array.isArray(actual) && Array.isArray(expected) &&
            actual.length === expected.length && actual.every((value, index) => value === expected[index]))
        })
        if (unchanged.length) await this.patch(link.table, link.id, Object.fromEntries(unchanged))
      }
    })
  }
}
