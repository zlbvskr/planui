import { Temporal } from '@js-temporal/polyfill'
import { applyMemoryProposal } from '../data/assistant'
import type { PlannerCommands } from '../data/commands'
import type { PlannerDatabase } from '../data/database'
import { readDataset } from '../data/repository'
import { runWithoutTracking } from '../data/sync-tracking'
import { tableNames } from '../domain/schemas'
import type { Dataset, Inputs, TableName } from '../domain/types'
import { formatInstantDateTime, getLocale, t, type Locale } from '../i18n'
import { getTimeFormatPreference } from '../settings/preferences'
import { showUndoToast } from '../ui/undo-toast'
import { MEMORY_NOTE_MAX_CHARS } from './limits'

export interface ProposedWriteCall {
  id?: string
  name: string
  args: Record<string, unknown>
}

export interface MemoryProposal {
  add: string[]
  remove: string[]
}

export type PlanItemKind = 'create' | 'edit' | 'delete' | 'memory'

export interface PendingPlanItem {
  key: string
  kind: PlanItemKind
  label: string
}

export interface PendingPlan {
  writes: ProposedWriteCall[]
  memory: MemoryProposal
  items: PendingPlanItem[]
  validationErrors: string[]
}

export interface ApplyPlanResult {
  ok: boolean
  errors: string[]
  planSummary: string
  appliedWrites: number
  memoryChanges: { added: string[]; removed: string[] }
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined
}

function asInterval(v: unknown): { startInstant: string; endInstant: string; timeZone: string } | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const r = v as Record<string, unknown>
  if (typeof r.startInstant !== 'string' || typeof r.endInstant !== 'string' || typeof r.timeZone !== 'string') {
    return null
  }
  return { startInstant: r.startInstant, endInstant: r.endInstant, timeZone: r.timeZone }
}

function formatWhen(interval: { startInstant: string; timeZone: string }, locale: Locale): string {
  try {
    return formatInstantDateTime(interval.startInstant, interval.timeZone, locale, getTimeFormatPreference())
  } catch {
    return interval.startInstant
  }
}

export async function validatePendingPlan(
  db: PlannerDatabase,
  writes: readonly ProposedWriteCall[],
  locale: Locale = getLocale(),
): Promise<string[]> {
  const errors: string[] = []
  const [tasks, placements, projects, spheres] = await Promise.all([
    db.entity('tasks').toArray(),
    db.entity('taskPlacements').toArray(),
    db.entity('projects').toArray(),
    db.entity('spheres').toArray(),
  ])
  const taskMap = new Map(tasks.map(item => [item.id, item]))
  const placementMap = new Map(placements.map(item => [item.id, item]))
  const projectMap = new Map(projects.map(item => [item.id, item]))
  const sphereMap = new Map(spheres.map(item => [item.id, item]))

  for (const call of writes) {
    const args = call.args
    switch (call.name) {
      case 'createTask': {
        if (!asString(args.title)) {
          errors.push(t('assistant.planInvalidMissingField', { action: call.name, field: 'title' }, locale))
        }
        break
      }
      case 'editTask':
      case 'moveTask':
      case 'completeTask': {
        const id = asString(args.id)
        if (!id || !taskMap.has(id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'unscheduleTask': {
        const taskId = asString(args.taskId)
        if (!taskId || !taskMap.has(taskId)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'deleteTask': {
        const id = asString(args.id)
        if (!id || !taskMap.has(id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        } else if (args.confirmation !== 'delete-task') {
          errors.push(t('cmd.confirmDelete', undefined, locale))
        }
        break
      }
      case 'scheduleTask': {
        const taskId = asString(args.taskId)
        const interval = asInterval(args.interval)
        if (!taskId || !taskMap.has(taskId)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        } else if (!interval) {
          errors.push(t('assistant.planInvalidMissingField', { action: call.name, field: 'interval' }, locale))
        } else {
          try {
            if (Temporal.Instant.compare(interval.startInstant, interval.endInstant) >= 0) {
              errors.push(t('schema.invalidDuration', undefined, locale))
            }
          } catch {
            errors.push(t('schema.invalidInstant', undefined, locale))
          }
        }
        break
      }
      case 'rescheduleTask': {
        const id = asString(args.id)
        const interval = asInterval(args.interval)
        if (!id || !placementMap.has(id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        } else if (!interval) {
          errors.push(t('assistant.planInvalidMissingField', { action: call.name, field: 'interval' }, locale))
        }
        break
      }
      case 'createProject': {
        if (!asString(args.title)) {
          errors.push(t('assistant.planInvalidMissingField', { action: call.name, field: 'title' }, locale))
        }
        break
      }
      case 'createStage': {
        const projectId = asString(args.projectId)
        if (!asString(args.title) || !projectId || !projectMap.has(projectId)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'createEvent': {
        if (!asString(args.title) || !asString(args.date)) {
          errors.push(t('assistant.planInvalidMissingField', { action: call.name, field: 'title/date' }, locale))
        }
        break
      }
      case 'assessBalance': {
        const sphereId = asString(args.sphereId)
        const score = args.score
        if (!sphereId || !sphereMap.has(sphereId)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        } else if (typeof score !== 'number' || !Number.isInteger(score) || score < 1 || score > 10) {
          errors.push(t('assistant.planInvalidMissingField', { action: call.name, field: 'score' }, locale))
        }
        break
      }
      default:
        errors.push(`Unsupported tool: ${call.name}`)
    }
  }
  return errors
}

export async function buildPendingPlan(
  db: PlannerDatabase,
  writes: readonly ProposedWriteCall[],
  memory: Partial<MemoryProposal>,
  locale: Locale = getLocale(),
  defaultTimeZone = 'UTC',
): Promise<PendingPlan> {
  const [tasks, placements, spheres] = await Promise.all([
    db.entity('tasks').toArray(),
    db.entity('taskPlacements').toArray(),
    db.entity('spheres').toArray(),
  ])
  const taskMap = new Map(tasks.map(item => [item.id, item]))
  const placementMap = new Map(placements.map(item => [item.id, item]))
  const sphereMap = new Map(spheres.map(item => [item.id, item]))

  const items: PendingPlanItem[] = []
  writes.forEach((call, idx) => {
    const args = call.args
    const key = `w-${idx}-${call.name}`
    switch (call.name) {
      case 'createTask':
        items.push({
          key,
          kind: 'create',
          label: t('assistant.plan.createTask', { title: asString(args.title) ?? '…' }, locale),
        })
        break
      case 'editTask': {
        const title = taskMap.get(asString(args.id) ?? '')?.title ?? asString(args.id) ?? '…'
        items.push({ key, kind: 'edit', label: t('assistant.plan.editTask', { title }, locale) })
        break
      }
      case 'moveTask': {
        const title = taskMap.get(asString(args.id) ?? '')?.title ?? asString(args.id) ?? '…'
        items.push({ key, kind: 'edit', label: t('assistant.plan.moveTask', { title }, locale) })
        break
      }
      case 'scheduleTask': {
        const title = taskMap.get(asString(args.taskId) ?? '')?.title ?? asString(args.taskId) ?? '…'
        const interval = asInterval(args.interval)
        const when = interval ? formatWhen({ startInstant: interval.startInstant, timeZone: interval.timeZone || defaultTimeZone }, locale) : '…'
        items.push({ key, kind: 'edit', label: t('assistant.plan.scheduleTask', { title, when }, locale) })
        break
      }
      case 'rescheduleTask': {
        const placement = placementMap.get(asString(args.id) ?? '')
        const title = (placement ? taskMap.get(placement.taskId)?.title : undefined) ?? asString(args.id) ?? '…'
        const interval = asInterval(args.interval)
        const when = interval ? formatWhen({ startInstant: interval.startInstant, timeZone: interval.timeZone || defaultTimeZone }, locale) : '…'
        items.push({ key, kind: 'edit', label: t('assistant.plan.rescheduleTask', { title, when }, locale) })
        break
      }
      case 'unscheduleTask': {
        const title = taskMap.get(asString(args.taskId) ?? '')?.title ?? asString(args.taskId) ?? '…'
        items.push({ key, kind: 'edit', label: t('assistant.plan.unscheduleTask', { title }, locale) })
        break
      }
      case 'completeTask': {
        const title = taskMap.get(asString(args.id) ?? '')?.title ?? asString(args.id) ?? '…'
        items.push({ key, kind: 'edit', label: t('assistant.plan.completeTask', { title }, locale) })
        break
      }
      case 'deleteTask': {
        const title = taskMap.get(asString(args.id) ?? '')?.title ?? asString(args.id) ?? '…'
        items.push({ key, kind: 'delete', label: t('assistant.plan.deleteTask', { title }, locale) })
        break
      }
      case 'createProject':
        items.push({
          key,
          kind: 'create',
          label: t('assistant.plan.createProject', { title: asString(args.title) ?? '…' }, locale),
        })
        break
      case 'createStage':
        items.push({
          key,
          kind: 'create',
          label: t('assistant.plan.createStage', { title: asString(args.title) ?? '…' }, locale),
        })
        break
      case 'createEvent':
        items.push({
          key,
          kind: 'create',
          label: t('assistant.plan.createEvent', { title: asString(args.title) ?? '…', date: asString(args.date) ?? '' }, locale),
        })
        break
      case 'assessBalance': {
        const sphereName = sphereMap.get(asString(args.sphereId) ?? '')?.name ?? asString(args.sphereId) ?? '…'
        items.push({
          key,
          kind: 'edit',
          label: t('assistant.plan.assessBalance', { sphere: sphereName, score: String(args.score ?? '') }, locale),
        })
        break
      }
      default:
        items.push({ key, kind: 'edit', label: call.name })
    }
  })

  const cleanMemory: MemoryProposal = {
    add: (memory.add ?? [])
      .map(s => s.trim().slice(0, MEMORY_NOTE_MAX_CHARS))
      .filter(Boolean),
    remove: (memory.remove ?? [])
      .map(s => s.trim().slice(0, MEMORY_NOTE_MAX_CHARS))
      .filter(Boolean),
  }

  cleanMemory.add.forEach((text, i) => {
    items.push({
      key: `mem-add-${i}`,
      kind: 'memory',
      label: t('assistant.plan.remember', { text }, locale),
    })
  })
  cleanMemory.remove.forEach((text, i) => {
    items.push({
      key: `mem-rem-${i}`,
      kind: 'memory',
      label: t('assistant.plan.forget', { text }, locale),
    })
  })

  const validationErrors = await validatePendingPlan(db, writes, locale)
  return {
    writes: [...writes],
    memory: cleanMemory,
    items,
    validationErrors,
  }
}

async function restoreDatasetSnapshot(db: PlannerDatabase, before: Dataset): Promise<void> {
  for (const table of tableNames as readonly TableName[]) {
    const currentIds = await db.entity(table).toCollection().primaryKeys()
    const beforeRows = before[table]
    const beforeIds = new Set(beforeRows.map(r => r.id))
    const toDelete = currentIds.filter(id => !beforeIds.has(id))
    if (toDelete.length > 0) {
      await db.entity(table).bulkDelete(toDelete)
    }
    if (beforeRows.length > 0) {
      await db.entity(table).bulkPut(beforeRows as never[])
    }
  }
}

async function executeWriteCall(commands: PlannerCommands, call: ProposedWriteCall): Promise<void> {
  const args = call.args
  switch (call.name) {
    case 'createTask':
      await commands.createTask(args as Parameters<PlannerCommands['createTask']>[0])
      break
    case 'editTask':
      await commands.editTask(
        String(args.id),
        (args.changes ?? {}) as Parameters<PlannerCommands['editTask']>[1],
      )
      break
    case 'moveTask':
      await commands.moveTask(
        String(args.id),
        (args.projectId as string | null) ?? null,
        (args.stageId as string | null | undefined) ?? null,
        typeof args.order === 'number' ? args.order : undefined,
      )
      break
    case 'scheduleTask':
      await commands.scheduleTask(
        String(args.taskId),
        args.interval as Parameters<PlannerCommands['scheduleTask']>[1],
      )
      break
    case 'rescheduleTask':
      await commands.rescheduleTask(
        String(args.id),
        args.interval as Parameters<PlannerCommands['rescheduleTask']>[1],
      )
      break
    case 'unscheduleTask':
      await commands.unscheduleTask(String(args.taskId))
      break
    case 'completeTask':
      await commands.completeTask(String(args.id))
      break
    case 'deleteTask':
      await commands.deleteTask(
        String(args.id),
        'delete-task',
        args.eraseHistory === true,
      )
      break
    case 'createProject':
      await commands.create('projects', args as Inputs['projects'])
      break
    case 'createStage':
      await commands.create('stages', args as Inputs['stages'])
      break
    case 'createEvent':
      await commands.create('events', args as Inputs['events'])
      break
    case 'assessBalance':
      await commands.assessBalance(
        String(args.sphereId),
        Number(args.score),
        String(args.description),
        typeof args.comment === 'string' ? args.comment : undefined,
      )
      break
    default:
      throw new Error(`Unsupported write tool: ${call.name}`)
  }
}

export async function applyPendingPlan(options: {
  db: PlannerDatabase
  commands: PlannerCommands
  plan: PendingPlan
  locale?: Locale
  onShowUndo?: (toast: { message: string; onUndo: () => Promise<void> }) => void
}): Promise<ApplyPlanResult> {
  const { db, commands, plan } = options
  const locale = options.locale ?? getLocale()

  const preErrors = await validatePendingPlan(db, plan.writes, locale)
  if (preErrors.length > 0) {
    return {
      ok: false,
      errors: preErrors,
      planSummary: '',
      appliedWrites: 0,
      memoryChanges: { added: [], removed: [] },
    }
  }

  let beforeSnapshot: Dataset | null = null
  if (plan.writes.length > 0) {
    try {
      beforeSnapshot = await commands.runAtomic(async () => {
        const snapshot = structuredClone(await readDataset(db))
        for (const call of plan.writes) {
          await executeWriteCall(commands, call)
        }
        return snapshot
      })
    } catch (error) {
      return {
        ok: false,
        errors: [error instanceof Error ? error.message : String(error)],
        planSummary: '',
        appliedWrites: 0,
        memoryChanges: { added: [], removed: [] },
      }
    }
  }

  const memoryChanges = await applyMemoryProposal(db, plan.memory)

  if (beforeSnapshot && plan.writes.length > 0) {
    const captured = beforeSnapshot
    const undoMessage = t('assistant.planAppliedUndo', { count: plan.writes.length }, locale)
    const undoFn = async () => {
      await commands.runAtomic(async () => {
        await restoreDatasetSnapshot(db, captured)
      })
    }
    if (options.onShowUndo) {
      options.onShowUndo({ message: undoMessage, onUndo: undoFn })
    } else {
      showUndoToast({
        message: undoMessage,
        onUndo: undoFn,
      })
    }
  }

  const planSummary = plan.items
    .map(item => item.label)
    .slice(0, 3)
    .join('; ')
    .slice(0, 480)

  return {
    ok: true,
    errors: [],
    planSummary,
    appliedWrites: plan.writes.length,
    memoryChanges,
  }
}

export type _UnusedRunWithoutTrackingRef = typeof runWithoutTracking
