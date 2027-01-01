import { hasProjectBlockerCycle } from '../domain/blockers'
import { validateDataset } from '../domain/integrity'
import type { MissionKind } from '../domain/mission-graph'
import { detachMissionLinks, repairMissionCycles } from '../domain/mission-links'
import { AppSettingsSchema, schemas, tableNames } from '../domain/schemas'
import type {
  AppSettings,
  Dataset,
  Entities,
  Goal,
  Project,
  RoutineMark,
  ShiftAssignment,
  TableName,
  TaskPlacement,
  WishFolder,
} from '../domain/types'
import { wishFolderPath } from '../domain/wishes'
import { t } from '../i18n'
import { durationMinutes, instantCompare, localDate } from '../time/intervals'

export type RepairAction = 'merged' | 'created' | 'removed' | 'detached' | 'fixed'

export interface RepairLogEntry {
  table: TableName
  id: string | null
  code: string
  action: RepairAction
  detail: string
}

export interface RepairOptions {
  localSettingsId?: string
  defaultTimeZone?: string
}

export interface RepairResult {
  dataset: Dataset
  log: RepairLogEntry[]
}

const DEFAULT_SETTINGS_UUID = '00000000-0000-4000-8000-000000000001'
const FALLBACK_INSTANT = '2026-01-01T00:00:00.000000000Z'

function compareEarliestCreated(
  a: { createdAt: string; id: string },
  b: { createdAt: string; id: string },
): number {
  return instantCompare(a.createdAt, b.createdAt) || a.id.localeCompare(b.id)
}

function compareLatestUpdated(
  a: { updatedAt: string; createdAt: string; id: string },
  b: { updatedAt: string; createdAt: string; id: string },
): number {
  return (
    instantCompare(b.updatedAt, a.updatedAt) ||
    instantCompare(a.createdAt, b.createdAt) ||
    a.id.localeCompare(b.id)
  )
}

function cloneRow<T>(row: T): T {
  return structuredClone(row)
}

function normalizeSchemaRow<K extends TableName>(
  table: K,
  raw: unknown,
  log: RepairLogEntry[],
): Entities[K] | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    log.push({
      table,
      id: null,
      code: 'schema.invalidRow',
      action: 'removed',
      detail: `Removed non-object row in ${table}`,
    })
    return null
  }

  const candidate = cloneRow(raw) as Record<string, unknown>
  const rowId = typeof candidate.id === 'string' ? candidate.id : null

  const direct = schemas[table].safeParse(candidate)
  if (direct.success) return direct.data as Entities[K]

  // Apply table-specific non-destructive schema repairs before retrying
  if (table === 'balanceEntries') {
    try {
      if (typeof candidate.assessedAt === 'string' && typeof candidate.timeZone === 'string') {
        candidate.localDate = localDate(candidate.assessedAt, candidate.timeZone)
      }
    } catch {
      // ignore, handled by safeParse below
    }
  } else if (table === 'goals') {
    if (
      typeof candidate.deadline === 'string' &&
      typeof candidate.startDate === 'string' &&
      candidate.deadline < candidate.startDate
    ) {
      candidate.deadline = null
    }
    if (!candidate.folderId) {
      candidate.folderActiveOnly = false
    }
    const activeSources = ['folderId', 'projectId', 'finance', 'measure'].filter(
      key => candidate[key] != null,
    )
    if (activeSources.length > 1) {
      const keeper = activeSources[0]!
      for (const key of activeSources.slice(1)) {
        candidate[key] = null
      }
      if (keeper !== 'folderId') {
        candidate.folderActiveOnly = false
      }
    }
  } else if (table === 'projects') {
    if (candidate.status === 'scheduled' && (candidate.startDate === null || candidate.startDate === undefined)) {
      candidate.status = 'queued'
    }
    const ref = candidate.blockerRef as { kind?: unknown; id?: unknown } | null | undefined
    if (ref && ref.kind === 'projects' && ref.id === candidate.id) {
      candidate.blockerRef = null
    }
  } else if (table === 'tasks') {
    if (candidate.stageId && !candidate.projectId) {
      candidate.stageId = null
    }
    const completedAt = typeof candidate.completedAt === 'string' ? candidate.completedAt : null
    candidate.completedAt = completedAt
    candidate.state = completedAt ? 'completed' : 'open'
    candidate.readyState = completedAt ? 'completed' : candidate.isReady ? 'ready' : 'waiting'
    if (completedAt && !candidate.completionContext) {
      candidate.completionContext = { projectName: null, stageName: null, folderName: null }
    } else if (!completedAt) {
      candidate.completionContext = null
    }
    if (Array.isArray(candidate.completionHistory)) {
      candidate.completionHistory = candidate.completionHistory.map(entry => {
        if (!entry || typeof entry !== 'object') return entry
        const rec = entry as Record<string, unknown>
        if (typeof rec.completedAt === 'string' && typeof rec.restoredAt === 'string') {
          try {
            if (instantCompare(rec.restoredAt, rec.completedAt) < 0) {
              return { ...rec, restoredAt: rec.completedAt }
            }
          } catch {
            return rec
          }
        }
        return rec
      })
    }
  } else if (table === 'taskPlacements') {
    const endedAt = typeof candidate.endedAt === 'string' ? candidate.endedAt : null
    candidate.endedAt = endedAt
    candidate.activeTaskId = endedAt === null ? (candidate.taskId ?? null) : null
    candidate.endReason = endedAt === null ? null : (candidate.endReason ?? 'unscheduled')
    try {
      if (
        typeof candidate.startInstant === 'string' &&
        typeof candidate.endInstant === 'string' &&
        typeof candidate.timeZone === 'string'
      ) {
        candidate.date = localDate(candidate.startInstant, candidate.timeZone)
        const mins = durationMinutes({
          startInstant: candidate.startInstant,
          endInstant: candidate.endInstant,
          timeZone: candidate.timeZone,
        })
        if (Number.isFinite(mins) && mins > 0) {
          candidate.durationMinutes = mins
        }
      }
    } catch {
      // handled below
    }
  } else if (table === 'events') {
    const rec = candidate.recurrence as { untilDate?: unknown } | null | undefined
    if (
      rec &&
      typeof rec === 'object' &&
      typeof rec.untilDate === 'string' &&
      typeof candidate.date === 'string' &&
      rec.untilDate < candidate.date
    ) {
      candidate.recurrence = { ...rec, untilDate: null }
    }
  } else if (table === 'wishes') {
    if (candidate.blockedByProjectId && candidate.blockedByProjectId === candidate.unlocksProjectId) {
      candidate.unlocksProjectId = null
    }
    const price = candidate.price as { currency?: unknown } | null | undefined
    if (price && typeof price === 'object' && typeof price.currency === 'string') {
      candidate.currency = price.currency
    }
    if (candidate.kind === 'obligation' && !candidate.price) {
      candidate.kind = 'purchase'
    }
    if (candidate.kind !== 'obligation') {
      candidate.deadline = null
    }
    if (candidate.kind === 'leisure') {
      candidate.saved = null
    } else {
      candidate.tags = []
    }
  } else if (table === 'routines') {
    if (candidate.kind === 'weekly' && (candidate.weeklyTarget === null || candidate.weeklyTarget === undefined)) {
      candidate.weeklyTarget = 1
    } else if (candidate.kind === 'daily') {
      candidate.weeklyTarget = null
    }
  } else if (table === 'learningTopics') {
    if (candidate.quiz && typeof candidate.quiz === 'object' && !Array.isArray(candidate.quiz)) {
      const quiz = candidate.quiz as Record<string, unknown>
      if (Array.isArray(quiz.questions)) {
        const cleanQuestions = quiz.questions.filter(q => {
          if (!q || typeof q !== 'object' || Array.isArray(q)) return false
          const rec = q as Record<string, unknown>
          return Array.isArray(rec.options) && rec.options.length >= 2 && typeof rec.correctIndex === 'number' && rec.correctIndex >= 0 && rec.correctIndex < rec.options.length
        })
        candidate.quiz = { ...quiz, questions: cleanQuestions }
      }
    }
  }

  const repaired = schemas[table].safeParse(candidate)
  if (repaired.success) {
    log.push({
      table,
      id: rowId,
      code: 'schema.repaired',
      action: 'fixed',
      detail: `Normalized schema fields for ${table}:${rowId ?? 'unknown'}`,
    })
    return repaired.data as Entities[K]
  }

  log.push({
    table,
    id: rowId,
    code: 'schema.unrecoverable',
    action: 'removed',
    detail: `Removed unparseable row in ${table}:${rowId ?? 'unknown'}`,
  })
  return null
}

function fixTimestamps<K extends TableName>(table: K, rows: Entities[K][], log: RepairLogEntry[]): void {
  for (const row of rows) {
    if (instantCompare(row.updatedAt, row.createdAt) < 0) {
      row.updatedAt = row.createdAt
      log.push({
        table,
        id: row.id,
        code: 'integrity.invalidTimestamps',
        action: 'fixed',
        detail: t('integrity.invalidTimestamps'),
      })
    }
  }
}

function pickDeterministicUnusedUuid(usedIds: ReadonlySet<string>): string {
  if (!usedIds.has(DEFAULT_SETTINGS_UUID)) return DEFAULT_SETTINGS_UUID
  for (let i = 2; i < 10_000; i++) {
    const candidate = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
    if (!usedIds.has(candidate)) return candidate
  }
  return crypto.randomUUID()
}

function repairSettings(
  rows: AppSettings[],
  usedIds: ReadonlySet<string>,
  options: RepairOptions | undefined,
  log: RepairLogEntry[],
): AppSettings[] {
  if (rows.length === 0) {
    const ts = FALLBACK_INSTANT
    const id =
      options?.localSettingsId && !usedIds.has(options.localSettingsId)
        ? options.localSettingsId
        : pickDeterministicUnusedUuid(usedIds)
    const created = AppSettingsSchema.parse({
      id,
      singleton: 'app',
      plannerTimeZone: options?.defaultTimeZone ?? 'UTC',
      createdAt: ts,
      updatedAt: ts,
      schemaVersion: 1,
    })
    log.push({
      table: 'settings',
      id: created.id,
      code: 'integrity.singleSettings',
      action: 'created',
      detail: t('integrity.singleSettings'),
    })
    return [created]
  }

  if (rows.length === 1) {
    return [rows[0]!]
  }

  const localRow =
    (options?.localSettingsId ? rows.find(r => r.id === options.localSettingsId) : undefined) ??
    [...rows].sort(compareEarliestCreated)[0]!

  const byLatest = [...rows].sort(compareLatestUpdated)
  const newest = byLatest[0]!
  const earliestCreated = [...rows].sort(compareEarliestCreated)[0]!.createdAt
  const latestUpdated =
    instantCompare(newest.updatedAt, earliestCreated) >= 0 ? newest.updatedAt : earliestCreated
  const latestLanguage = byLatest.find(r => r.language !== undefined)?.language

  const merged: AppSettings = {
    ...newest,
    id: localRow.id,
    singleton: 'app',
    theme: localRow.theme,
    createdAt: earliestCreated,
    updatedAt: latestUpdated,
    schemaVersion: 1,
    ...(latestLanguage !== undefined ? { language: latestLanguage } : {}),
  }

  log.push({
    table: 'settings',
    id: merged.id,
    code: 'integrity.singleSettings',
    action: 'merged',
    detail: t('integrity.singleSettings'),
  })
  return [merged]
}

function deduplicateGlobalUuids(data: Dataset, log: RepairLogEntry[]): void {
  type Entry = { table: TableName; tableOrder: number; row: Entities[TableName] }
  const all: Entry[] = []
  tableNames.forEach((table, tableOrder) => {
    for (const row of data[table]) {
      all.push({ table, tableOrder, row })
    }
  })

  all.sort(
    (a, b) =>
      (a.table === 'settings' ? 0 : 1) - (b.table === 'settings' ? 0 : 1) ||
      instantCompare(a.row.createdAt, b.row.createdAt) ||
      a.tableOrder - b.tableOrder ||
      a.row.id.localeCompare(b.row.id),
  )

  const seenIds = new Set<string>()
  const keptByTable = new Map<TableName, Entities[TableName][]>(tableNames.map(name => [name, []]))

  for (const entry of all) {
    if (seenIds.has(entry.row.id)) {
      log.push({
        table: entry.table,
        id: entry.row.id,
        code: 'integrity.duplicateUuid',
        action: 'removed',
        detail: t('integrity.duplicateUuid'),
      })
      continue
    }
    seenIds.add(entry.row.id)
    keptByTable.get(entry.table)!.push(entry.row)
  }

  for (const table of tableNames) {
    ;(data as Record<TableName, Entities[TableName][]>)[table] = keptByTable.get(table)!
  }
}

export function repairDataset(input: unknown, options?: RepairOptions): RepairResult {
  const log: RepairLogEntry[] = []
  const rawObj = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {}

  const data = Object.fromEntries(
    tableNames.map(table => {
      const rawRows = Array.isArray(rawObj[table]) ? (rawObj[table] as unknown[]) : []
      if (!Array.isArray(rawObj[table])) {
        log.push({
          table,
          id: null,
          code: 'integrity.missingTable',
          action: 'created',
          detail: t('integrity.missingTable', { table }),
        })
      }
      const parsed: Entities[typeof table][] = []
      for (const rawRow of rawRows) {
        const normalized = normalizeSchemaRow(table, rawRow, log)
        if (normalized) parsed.push(normalized)
      }
      fixTimestamps(table, parsed, log)
      return [table, parsed]
    }),
  ) as Dataset

  // 1. Ensure single settings row before global UUID dedup
  const usedNonSettingsIds = new Set<string>(
    tableNames.filter(tName => tName !== 'settings').flatMap(tName => data[tName].map(r => r.id)),
  )
  data.settings = repairSettings(data.settings, usedNonSettingsIds, options, log)

  // 2. Global UUID uniqueness (earliest createdAt keeps the slot)
  deduplicateGlobalUuids(data, log)

  // 3. Remove orphaned rows whose required non-null foreign key is missing
  const sphereIds = new Set(data.spheres.map(s => s.id))
  data.balanceEntries = data.balanceEntries.filter(entry => {
    if (sphereIds.has(entry.sphereId)) return true
    log.push({
      table: 'balanceEntries',
      id: entry.id,
      code: 'integrity.missingRef',
      action: 'removed',
      detail: t('integrity.missingRef', { table: 'spheres' }),
    })
    return false
  })

  data.goals = data.goals.filter(goal => {
    if (sphereIds.has(goal.sphereId)) return true
    log.push({
      table: 'goals',
      id: goal.id,
      code: 'integrity.missingRef',
      action: 'removed',
      detail: t('integrity.missingRef', { table: 'spheres' }),
    })
    return false
  })

  const projectIds = new Set(data.projects.map(p => p.id))
  data.stages = data.stages.filter(stage => {
    if (projectIds.has(stage.projectId)) return true
    log.push({
      table: 'stages',
      id: stage.id,
      code: 'integrity.missingRef',
      action: 'removed',
      detail: t('integrity.missingRef', { table: 'projects' }),
    })
    return false
  })

  const routineIds = new Set(data.routines.map(r => r.id))
  data.routineMarks = data.routineMarks.filter(mark => {
    if (routineIds.has(mark.routineId)) return true
    log.push({
      table: 'routineMarks',
      id: mark.id,
      code: 'integrity.missingRef',
      action: 'removed',
      detail: t('integrity.missingRef', { table: 'routines' }),
    })
    return false
  })

  const taskIds = new Set(data.tasks.map(task => task.id))
  data.taskPlacements = data.taskPlacements.filter(placement => {
    if (taskIds.has(placement.taskId)) return true
    log.push({
      table: 'taskPlacements',
      id: placement.id,
      code: 'integrity.missingRef',
      action: 'removed',
      detail: t('integrity.missingRef', { table: 'tasks' }),
    })
    return false
  })

  const learningTrackIds = new Set(data.learningTracks.map(track => track.id))
  data.learningLevels = data.learningLevels.filter(level => {
    if (learningTrackIds.has(level.trackId)) return true
    log.push({
      table: 'learningLevels',
      id: level.id,
      code: 'integrity.missingRef',
      action: 'removed',
      detail: t('integrity.missingRef', { table: 'learningTracks' }),
    })
    return false
  })
  const learningLevelById = new Map(data.learningLevels.map(level => [level.id, level]))
  data.learningTopics = data.learningTopics.filter(topic => {
    if (!learningTrackIds.has(topic.trackId)) {
      log.push({
        table: 'learningTopics',
        id: topic.id,
        code: 'integrity.missingRef',
        action: 'removed',
        detail: t('integrity.missingRef', { table: 'learningTracks' }),
      })
      return false
    }
    const level = learningLevelById.get(topic.levelId)
    if (!level || level.trackId !== topic.trackId) {
      log.push({
        table: 'learningTopics',
        id: topic.id,
        code: level ? 'learning.levelTopicMismatch' : 'integrity.missingRef',
        action: 'removed',
        detail: level ? t('learning.levelTopicMismatch') : t('integrity.missingRef', { table: 'learningLevels' }),
      })
      return false
    }
    return true
  })

  // 4. Detach dangling nullable foreign keys & cross-record task/stage/placement invariants
  const folderById = new Map(data.folders.map(f => [f.id, f]))
  const financialGoalIds = new Set(data.goals.filter(g => g.finance !== null).map(g => g.id))
  const goalIds = new Set(data.goals.map(g => g.id))
  const stageById = new Map(data.stages.map(s => [s.id, s]))
  const taskById = new Map(data.tasks.map(task => [task.id, task]))
  const shiftTemplateIds = new Set(data.shiftTemplates.map(st => st.id))
  const wishFolderIds = new Set(data.wishFolders.map(wf => wf.id))

  for (const folder of data.folders) {
    if (folder.sphereId && !sphereIds.has(folder.sphereId)) {
      folder.sphereId = null
      log.push({
        table: 'folders',
        id: folder.id,
        code: 'integrity.missingRef',
        action: 'detached',
        detail: t('integrity.missingRef', { table: 'spheres' }),
      })
    }
  }

  for (const track of data.learningTracks) {
    if (track.folderId !== null && !folderById.has(track.folderId)) {
      track.folderId = null
      log.push({
        table: 'learningTracks',
        id: track.id,
        code: 'integrity.missingRef',
        action: 'detached',
        detail: t('integrity.missingRef', { table: 'folders' }),
      })
    }
    if (track.goalId && !goalIds.has(track.goalId)) {
      track.goalId = null
      log.push({
        table: 'learningTracks',
        id: track.id,
        code: 'integrity.missingRef',
        action: 'detached',
        detail: t('integrity.missingRef', { table: 'goals' }),
      })
    }
    if (track.routineId && !routineIds.has(track.routineId)) {
      track.routineId = null
      log.push({
        table: 'learningTracks',
        id: track.id,
        code: 'integrity.missingRef',
        action: 'detached',
        detail: t('integrity.missingRef', { table: 'routines' }),
      })
    }
  }

  for (const goal of data.goals) {
    if (goal.folderId !== null && !folderById.has(goal.folderId)) {
      goal.folderId = null
      goal.folderActiveOnly = false
      log.push({
        table: 'goals',
        id: goal.id,
        code: 'integrity.missingRef',
        action: 'detached',
        detail: t('integrity.missingRef', { table: 'folders' }),
      })
    }
    if (goal.linkedProjectIds?.some(id => !projectIds.has(id))) {
      goal.linkedProjectIds = goal.linkedProjectIds.filter(id => projectIds.has(id))
      log.push({ table: 'goals', id: goal.id, code: 'integrity.missingRef', action: 'detached', detail: t('integrity.missingRef', { table: 'projects' }) })
    }
    if (goal.projectId !== null && !projectIds.has(goal.projectId)) {
      goal.projectId = null
      log.push({
        table: 'goals',
        id: goal.id,
        code: 'integrity.missingRef',
        action: 'detached',
        detail: t('integrity.missingRef', { table: 'projects' }),
      })
    }
  }

  for (const project of data.projects) {
    if (project.folderId !== null && !folderById.has(project.folderId)) {
      project.folderId = null
      log.push({
        table: 'projects',
        id: project.id,
        code: 'integrity.missingRef',
        action: 'detached',
        detail: t('integrity.missingRef', { table: 'folders' }),
      })
    }
    if (project.budgetGoalId !== null && !financialGoalIds.has(project.budgetGoalId)) {
      const code = goalIds.has(project.budgetGoalId) ? 'goals.invalidBudgetGoal' : 'integrity.missingRef'
      project.budgetGoalId = null
      log.push({
        table: 'projects',
        id: project.id,
        code,
        action: 'detached',
        detail: t(code === 'goals.invalidBudgetGoal' ? 'goals.invalidBudgetGoal' : 'integrity.missingRef', { table: 'goals' }),
      })
    }
    if (project.blockerRef !== null) {
      const refExists =
        (project.blockerRef.kind === 'goals' && goalIds.has(project.blockerRef.id)) ||
        (project.blockerRef.kind === 'projects' && projectIds.has(project.blockerRef.id)) ||
        (project.blockerRef.kind === 'tasks' && taskIds.has(project.blockerRef.id))
      if (!refExists) {
        const missingTable = project.blockerRef.kind
        project.blockerRef = null
        log.push({
          table: 'projects',
          id: project.id,
          code: 'integrity.missingRef',
          action: 'detached',
          detail: t('integrity.missingRef', { table: missingTable }),
        })
      }
    }
  }

  for (const task of data.tasks) {
    if (task.listFolderId && !folderById.has(task.listFolderId)) {
      task.listFolderId = null
      log.push({
        table: 'tasks', id: task.id, code: 'integrity.missingRef', action: 'detached',
        detail: t('integrity.missingRef', { table: 'folders' }),
      })
    }
    if (task.projectId !== null && !projectIds.has(task.projectId)) {
      task.projectId = null
      task.stageId = null
      log.push({
        table: 'tasks',
        id: task.id,
        code: 'integrity.missingRef',
        action: 'detached',
        detail: t('integrity.missingRef', { table: 'projects' }),
      })
      continue
    }
    if (task.stageId !== null) {
      const stage = stageById.get(task.stageId)
      if (!stage) {
        task.stageId = null
        log.push({
          table: 'tasks',
          id: task.id,
          code: 'integrity.missingRef',
          action: 'detached',
          detail: t('integrity.missingRef', { table: 'stages' }),
        })
      } else if (stage.projectId !== task.projectId) {
        task.stageId = null
        log.push({
          table: 'tasks',
          id: task.id,
          code: 'integrity.stageOtherProject',
          action: 'detached',
          detail: t('integrity.stageOtherProject'),
        })
      }
    }
  }

  for (const placement of data.taskPlacements) {
    if (placement.endedAt === null) {
      const task = taskById.get(placement.taskId)
      if (task?.completedAt) {
        placement.endedAt = task.completedAt
        placement.endReason = 'completed'
        placement.activeTaskId = null
        log.push({
          table: 'taskPlacements',
          id: placement.id,
          code: 'integrity.completedTaskNotSchedulable',
          action: 'fixed',
          detail: t('integrity.completedTaskNotSchedulable'),
        })
      }
    }
  }

  for (const shift of data.shifts) {
    if (shift.templateId !== null && !shiftTemplateIds.has(shift.templateId)) {
      shift.templateId = null
      log.push({
        table: 'shifts',
        id: shift.id,
        code: 'integrity.missingRef',
        action: 'detached',
        detail: t('integrity.missingRef', { table: 'shiftTemplates' }),
      })
    }
  }

  for (const wishFolder of data.wishFolders) {
    if (wishFolder.parentFolderId !== null && !wishFolderIds.has(wishFolder.parentFolderId)) {
      wishFolder.parentFolderId = null
      log.push({
        table: 'wishFolders',
        id: wishFolder.id,
        code: 'integrity.missingRef',
        action: 'detached',
        detail: t('integrity.missingRef', { table: 'wishFolders' }),
      })
    }
  }

  for (const wish of data.wishes) {
    if (wish.wishFolderId !== null && !wishFolderIds.has(wish.wishFolderId)) {
      wish.wishFolderId = null
      log.push({
        table: 'wishes',
        id: wish.id,
        code: 'integrity.missingRef',
        action: 'detached',
        detail: t('integrity.missingRef', { table: 'wishFolders' }),
      })
    }
    if (wish.blockedByProjectId !== null && !projectIds.has(wish.blockedByProjectId)) {
      wish.blockedByProjectId = null
      log.push({
        table: 'wishes',
        id: wish.id,
        code: 'integrity.missingRef',
        action: 'detached',
        detail: t('integrity.missingRef', { table: 'projects' }),
      })
    }
    if (wish.unlocksProjectId !== null && !projectIds.has(wish.unlocksProjectId)) {
      wish.unlocksProjectId = null
      log.push({
        table: 'wishes',
        id: wish.id,
        code: 'integrity.missingRef',
        action: 'detached',
        detail: t('integrity.missingRef', { table: 'projects' }),
      })
    }
  }

  const wishIds = new Set(data.wishes.map(w => w.id))
  const idSets: Record<MissionKind, ReadonlySet<string>> = {
    projects: projectIds,
    stages: new Set(stageById.keys()),
    tasks: taskIds,
    wishes: wishIds,
    goals: goalIds,
  }
  const rowMaps: Record<MissionKind, ReadonlyMap<string, Record<string, unknown>>> = {
    projects: new Map(data.projects.map(r => [r.id, r as unknown as Record<string, unknown>])),
    stages: stageById as unknown as ReadonlyMap<string, Record<string, unknown>>,
    tasks: taskById as unknown as ReadonlyMap<string, Record<string, unknown>>,
    wishes: new Map(data.wishes.map(r => [r.id, r as unknown as Record<string, unknown>])),
    goals: new Map(data.goals.map(r => [r.id, r as unknown as Record<string, unknown>])),
  }
  for (const change of detachMissionLinks(data, (target, id) => !idSets[target].has(id))) {
    const targetRow = rowMaps[change.table].get(change.id)
    if (targetRow) {
      Object.assign(targetRow, change.detached)
    }
    log.push({
      table: change.table,
      id: change.id,
      code: 'integrity.missingRef',
      action: 'detached',
      detail: t('integrity.missingRef', { table: change.target }),
    })
  }

  // 5. Uniqueness constraints (earliest createdAt, tie -> smaller id keeps the slot)
  // 5.0. folders.sphereId
  const foldersBySphere = new Map<string, Dataset['folders']>()
  for (const folder of data.folders) {
    if (!folder.sphereId) continue
    const list = foldersBySphere.get(folder.sphereId) ?? []
    list.push(folder)
    foldersBySphere.set(folder.sphereId, list)
  }
  for (const group of foldersBySphere.values()) {
    if (group.length <= 1) continue
    group.sort(compareEarliestCreated)
    for (const loser of group.slice(1)) {
      loser.sphereId = null
      log.push({
        table: 'folders',
        id: loser.id,
        code: 'integrity.folderAlreadyLinked',
        action: 'detached',
        detail: t('integrity.folderAlreadyLinked'),
      })
    }
  }

  // 5a. goals.folderId
  const goalsByFolder = new Map<string, Goal[]>()
  for (const goal of data.goals) {
    if (!goal.folderId) continue
    const list = goalsByFolder.get(goal.folderId) ?? []
    list.push(goal)
    goalsByFolder.set(goal.folderId, list)
  }
  for (const [folderId, group] of goalsByFolder) {
    if (group.length <= 1) continue
    group.sort(compareEarliestCreated)
    const folder = folderById.get(folderId)
    for (const loser of group.slice(1)) {
      const keepMeasure = !loser.folderActiveOnly && folder?.measure ? cloneRow(folder.measure) : null
      loser.folderId = null
      loser.folderActiveOnly = false
      loser.measure = keepMeasure
      log.push({
        table: 'goals',
        id: loser.id,
        code: 'integrity.folderAlreadyLinked',
        action: 'detached',
        detail: t('integrity.folderAlreadyLinked'),
      })
    }
  }

  // 5b. taskPlacements.activeTaskId (<=1 active placement per task)
  const activePlacementsByTask = new Map<string, TaskPlacement[]>()
  for (const placement of data.taskPlacements) {
    if (placement.endedAt !== null) continue
    const list = activePlacementsByTask.get(placement.taskId) ?? []
    list.push(placement)
    activePlacementsByTask.set(placement.taskId, list)
  }
  for (const group of activePlacementsByTask.values()) {
    if (group.length <= 1) continue
    group.sort(compareEarliestCreated)
    for (const loser of group.slice(1)) {
      loser.endedAt = loser.updatedAt
      loser.endReason = 'unscheduled'
      loser.activeTaskId = null
      log.push({
        table: 'taskPlacements',
        id: loser.id,
        code: 'integrity.taskAlreadyPlaced',
        action: 'fixed',
        detail: t('integrity.taskAlreadyPlaced'),
      })
    }
  }

  // 5c. shifts.startDate
  const shiftsByDate = new Map<string, ShiftAssignment[]>()
  for (const shift of data.shifts) {
    const list = shiftsByDate.get(shift.startDate) ?? []
    list.push(shift)
    shiftsByDate.set(shift.startDate, list)
  }
  const removedShiftIds = new Set<string>()
  for (const group of shiftsByDate.values()) {
    if (group.length <= 1) continue
    group.sort(compareEarliestCreated)
    for (const loser of group.slice(1)) {
      removedShiftIds.add(loser.id)
      log.push({
        table: 'shifts',
        id: loser.id,
        code: 'integrity.shiftDateTaken',
        action: 'removed',
        detail: t('integrity.shiftDateTaken'),
      })
    }
  }
  if (removedShiftIds.size > 0) {
    data.shifts = data.shifts.filter(s => !removedShiftIds.has(s.id))
  }

  // 5d. daily routineMarks (routineId + date)
  const dailyRoutineIds = new Set(data.routines.filter(r => r.kind === 'daily').map(r => r.id))
  const marksByDailyKey = new Map<string, RoutineMark[]>()
  for (const mark of data.routineMarks) {
    if (!dailyRoutineIds.has(mark.routineId)) continue
    const key = `${mark.routineId}:${mark.date}`
    const list = marksByDailyKey.get(key) ?? []
    list.push(mark)
    marksByDailyKey.set(key, list)
  }
  const removedMarkIds = new Set<string>()
  for (const group of marksByDailyKey.values()) {
    if (group.length <= 1) continue
    group.sort(compareEarliestCreated)
    for (const loser of group.slice(1)) {
      removedMarkIds.add(loser.id)
      log.push({
        table: 'routineMarks',
        id: loser.id,
        code: 'routines.dailyDuplicate',
        action: 'removed',
        detail: t('routines.dailyDuplicate'),
      })
    }
  }
  if (removedMarkIds.size > 0) {
    data.routineMarks = data.routineMarks.filter(m => !removedMarkIds.has(m.id))
  }

  // 6. Cross-record cycle checks (earliest createdAt keeps edge, newest breaks cycle)
  // 6a. Acyclic projects.blockerRef
  const projectsOrdered = [...data.projects].sort(compareEarliestCreated)
  const acceptedProjects: Project[] = []
  for (const project of projectsOrdered) {
    if (project.blockerRef && hasProjectBlockerCycle([...acceptedProjects, project], project.id, project.blockerRef)) {
      project.blockerRef = null
      log.push({
        table: 'projects',
        id: project.id,
        code: 'projects.blockerCycleError',
        action: 'detached',
        detail: t('projects.blockerCycleError'),
      })
    }
    acceptedProjects.push(project)
  }

  // 6b. Acyclic wishFolders.parentFolderId
  const wishFoldersOrdered = [...data.wishFolders].sort(compareEarliestCreated)
  const acceptedWishFolders = new Map<string, WishFolder>()
  for (const folder of wishFoldersOrdered) {
    if (folder.parentFolderId === folder.id) {
      folder.parentFolderId = null
      log.push({
        table: 'wishFolders',
        id: folder.id,
        code: 'wishes.folderCycle',
        action: 'detached',
        detail: t('wishes.folderCycle'),
      })
    } else if (folder.parentFolderId !== null) {
      try {
        // Test candidate path within already accepted acyclic folders
        acceptedWishFolders.set(folder.id, folder)
        wishFolderPath(acceptedWishFolders, folder.id)
      } catch {
        folder.parentFolderId = null
        log.push({
          table: 'wishFolders',
          id: folder.id,
          code: 'wishes.folderCycle',
          action: 'detached',
          detail: t('wishes.folderCycle'),
        })
      }
    }
    acceptedWishFolders.set(folder.id, folder)
  }

  // 6c. Acyclic mission dependency graph (newest updatedAt / deterministic ID loses)
  for (const change of repairMissionCycles(data)) {
    log.push({
      table: change.table,
      id: change.id,
      code: 'integrity.missionCycle',
      action: 'detached',
      detail: t('integrity.missionCycle'),
    })
  }

  // Final verification guard — never throw
  try {
    validateDataset(data)
  } catch (error) {
    log.push({
      table: 'settings',
      id: data.settings[0]?.id ?? null,
      code: 'integrity.unexpectedFallback',
      action: 'fixed',
      detail: error instanceof Error ? error.message : String(error),
    })
  }

  return { dataset: data, log }
}
