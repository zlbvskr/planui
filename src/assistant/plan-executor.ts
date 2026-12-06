import { Temporal } from '@js-temporal/polyfill'
import { applyMemoryProposal } from '../data/assistant'
import type { PlannerCommands } from '../data/commands'
import type { PlannerDatabase } from '../data/database'
import { readDataset } from '../data/repository'
import { checkGenericInput, taskCreateInput, taskEditInput } from '../domain/command-inputs'
import { tableNames } from '../domain/schemas'
import type { Dataset, Inputs, TableName } from '../domain/types'
import { formatInstantDateTime, getLocale, t, type Locale, type TranslationKey } from '../i18n'
import { getTimeFormatPreference } from '../settings/preferences'
import { deepEqualSyncValue } from '../sync/types'
import { showUndoToast } from '../ui/undo-toast'
import { MEMORY_NOTE_MAX_CHARS } from './limits'
import { describeMissionFields, missionCreates, missionEdits, readPlanAlias, resolvePlanReferences, validateMissionReferences, type PlanReferences } from './mission-plan'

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
  const data = await db.transaction('r', db.domainTables, () => readDataset(db))
  const knownIds = new Map(tableNames.map(table => [table, new Set(data[table].map(row => row.id))]))
  const has = (table: TableName, id: string) => knownIds.get(table)!.has(id)
  const aliases: PlanReferences = new Map()

  for (const proposed of writes) {
    let call: ProposedWriteCall
    try {
      const alias = readPlanAlias(proposed, aliases, locale)
      call = resolvePlanReferences(proposed, aliases, locale)
      const createTable = missionCreates[call.name]
      const editTable = missionEdits[call.name]
      if (createTable) {
        const title = asString(call.args.title)
        if (!title || (createTable === 'stages' && !asString(call.args.projectId))) {
          errors.push(t('assistant.planInvalidMissingField', { action: call.name, field: title ? 'projectId' : 'title' }, locale))
          continue
        }
        if (createTable === 'tasks') taskCreateInput.parse(call.args)
        else checkGenericInput(createTable, call.args)
        validateMissionReferences(call.args, has, locale)
        if (alias) {
          const id = crypto.randomUUID()
          aliases.set(alias, { id, table: createTable, title })
          knownIds.get(createTable)!.add(id)
        }
        continue
      }
      if (editTable) {
        const id = asString(call.args.id)
        if (!id || !has(editTable, id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
          continue
        }
        if (editTable === 'tasks') taskEditInput.parse(call.args.changes)
        else checkGenericInput(editTable, call.args.changes)
        validateMissionReferences(call.args.changes as Record<string, unknown>, has, locale)
        continue
      }
    } catch (error) {
      errors.push(error instanceof Error && error.name !== 'ZodError'
        ? error.message : t('assistant.planInvalidValues', { action: proposed.name }, locale))
      continue
    }
    const args = call.args
    switch (call.name) {
      case 'moveTask':
      case 'completeTask': {
        const id = asString(args.id)
        if (!id || !has('tasks', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'unscheduleTask': {
        const taskId = asString(args.taskId)
        if (!taskId || !has('tasks', taskId)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'deleteTask': {
        const id = asString(args.id)
        if (!id || !has('tasks', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        } else if (args.confirmation !== 'delete-task') {
          errors.push(t('cmd.confirmDelete', undefined, locale))
        }
        break
      }
      case 'scheduleTask': {
        const taskId = asString(args.taskId)
        const interval = asInterval(args.interval)
        if (!taskId || !has('tasks', taskId)) {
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
        if (!id || !has('taskPlacements', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        } else if (!interval) {
          errors.push(t('assistant.planInvalidMissingField', { action: call.name, field: 'interval' }, locale))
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
        if (!sphereId || !has('spheres', sphereId)) {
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
  const { tasks, taskPlacements, spheres, projects, stages, wishes } = await db.transaction('r', db.domainTables, () => readDataset(db))
  const titles = new Map([...tasks, ...projects, ...stages, ...wishes].map(item => [item.id, item.title]))
  const titleFor = (id: string) => titles.get(id) ?? id
  const placementMap = new Map(taskPlacements.map(item => [item.id, item]))
  const sphereMap = new Map(spheres.map(item => [item.id, item]))

  const items: PendingPlanItem[] = []
  writes.forEach((call, idx) => {
    const args = call.args
    const key = `w-${idx}-${call.name}`
    const create = missionCreates[call.name]
    const edit = missionEdits[call.name]
    if (create || edit) {
      const title = create ? asString(args.title) ?? '…' : titleFor(asString(args.id) ?? '…')
      const keyForAction = `assistant.plan.${call.name}` as Extract<TranslationKey, `assistant.plan.${'create' | 'edit'}${string}`>
      const fields = edit && args.changes && typeof args.changes === 'object' && !Array.isArray(args.changes)
        ? args.changes as Record<string, unknown> : args
      const description = describeMissionFields(fields, titleFor, locale)
      const label = [t(keyForAction, { title }, locale), ...description].join(' · ')
      items.push({ key, kind: create ? 'create' : 'edit', label })
      if (create && typeof args.saveAs === 'string') titles.set(`$${args.saveAs}`, title)
      return
    }
    switch (call.name) {
      case 'moveTask': {
        const title = titleFor(asString(args.id) ?? '…')
        items.push({ key, kind: 'edit', label: t('assistant.plan.moveTask', { title }, locale) })
        break
      }
      case 'scheduleTask': {
        const title = titleFor(asString(args.taskId) ?? '…')
        const interval = asInterval(args.interval)
        const when = interval ? formatWhen({ startInstant: interval.startInstant, timeZone: interval.timeZone || defaultTimeZone }, locale) : '…'
        items.push({ key, kind: 'edit', label: t('assistant.plan.scheduleTask', { title, when }, locale) })
        break
      }
      case 'rescheduleTask': {
        const placement = placementMap.get(asString(args.id) ?? '')
        const title = titleFor(placement?.taskId ?? asString(args.id) ?? '…')
        const interval = asInterval(args.interval)
        const when = interval ? formatWhen({ startInstant: interval.startInstant, timeZone: interval.timeZone || defaultTimeZone }, locale) : '…'
        items.push({ key, kind: 'edit', label: t('assistant.plan.rescheduleTask', { title, when }, locale) })
        break
      }
      case 'unscheduleTask': {
        const title = titleFor(asString(args.taskId) ?? '…')
        items.push({ key, kind: 'edit', label: t('assistant.plan.unscheduleTask', { title }, locale) })
        break
      }
      case 'completeTask': {
        const title = titleFor(asString(args.id) ?? '…')
        items.push({ key, kind: 'edit', label: t('assistant.plan.completeTask', { title }, locale) })
        break
      }
      case 'deleteTask': {
        const title = titleFor(asString(args.id) ?? '…')
        items.push({ key, kind: 'delete', label: t('assistant.plan.deleteTask', { title }, locale) })
        break
      }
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

async function undoDatasetChanges(db: PlannerDatabase, before: Dataset, after: Dataset, locale: Locale) {
  for (const table of tableNames) {
    const previous = new Map(before[table].map(row => [row.id, row]))
    const applied = new Map(after[table].map(row => [row.id, row]))
    const store = db.entity(table)
    const ids = new Set([...previous.keys(), ...applied.keys()])
    for (const id of ids) {
      const old = previous.get(id)
      const next = applied.get(id)
      if (deepEqualSyncValue(old, next)) continue
      if (!deepEqualSyncValue(await store.get(id), next)) throw new Error(t('assistant.planUndoConflict', undefined, locale))
      if (old) await store.put(old as never)
      else await store.delete(id)
    }
  }
}

async function executeWriteCall(commands: PlannerCommands, call: ProposedWriteCall): Promise<string | undefined> {
  const args = call.args
  switch (call.name) {
    case 'createTask':
      return (await commands.createTask(args as Parameters<PlannerCommands['createTask']>[0])).id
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
      return (await commands.create('projects', args as Inputs['projects'])).id
    case 'editProject':
      await commands.edit('projects', String(args.id), args.changes as Partial<Inputs['projects']>)
      break
    case 'createStage':
      return (await commands.create('stages', args as Inputs['stages'])).id
    case 'editStage':
      await commands.edit('stages', String(args.id), args.changes as Partial<Inputs['stages']>)
      break
    case 'createWish':
      return (await commands.create('wishes', args as Inputs['wishes'])).id
    case 'editWish':
      await commands.edit('wishes', String(args.id), args.changes as Partial<Inputs['wishes']>)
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
  return undefined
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

  let applied: { before: Dataset; after: Dataset } | null = null
  if (plan.writes.length > 0) {
    try {
      applied = await commands.runAtomic(async () => {
        const before = await readDataset(db)
        const aliases: PlanReferences = new Map()
        for (const proposed of plan.writes) {
          const alias = readPlanAlias(proposed, aliases, locale)
          const call = resolvePlanReferences(proposed, aliases, locale)
          const id = await executeWriteCall(commands, call)
          const table = missionCreates[call.name]
          if (alias && id && table) aliases.set(alias, { id, table, title: String(call.args.title) })
        }
        return { before, after: await readDataset(db) }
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

  if (applied && plan.writes.length > 0) {
    const captured = applied
    const undoMessage = t('assistant.planAppliedUndo', { count: plan.writes.length }, locale)
    const undoFn = async () => {
      await commands.runAtomic(async () => {
        await undoDatasetChanges(db, captured.before, captured.after, locale)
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

