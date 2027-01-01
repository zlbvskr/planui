import { planSnapshots } from './plan-snapshot'
import { Temporal } from '@js-temporal/polyfill'
import type { Table } from 'dexie'
import { ZodError } from 'zod'
import { applyMemoryProposal, listMemoryNotes, type MemoryNoteReference } from '../data/assistant'
import type { PlannerCommands } from '../data/commands'
import type { PlannerDatabase } from '../data/database'
import { StorageError } from '../data/errors'
import { readDataset } from '../data/repository'
import { checkGenericInput, taskCreateInput, taskEditInput } from '../domain/command-inputs'
import { validateDataset } from '../domain/integrity'
import { detectDependencyCycles, getProjectLifecycle } from '../domain/mission-graph'
import {
  DateOnly,
  LEARNING_FORMAT_TAGS,
  LEARNING_PRACTICE_KINDS,
  LEARNING_RESOURCE_KINDS,
  LearningProfileSchema,
  UUID,
  schemas,
  tableNames,
} from '../domain/schemas'
import type { Dataset, Entities, Inputs, TableName } from '../domain/types'
import { formatLevelHeading, sanitizeExternalUrl } from '../learning/model'
import { formatInstantDateTime, getLocale, t, type Locale, type TranslationKey } from '../i18n'
import { getTimeFormatPreference } from '../settings/preferences'
import { deepEqualSyncValue } from '../sync/types'
import { localDate, now } from '../time/intervals'
import { showUndoToast } from '../ui/undo-toast'
import { MEMORY_NOTE_MAX_CHARS, MEMORY_NOTES_MAX } from './limits'
import {
  describeMissionFields,
  missionCreates,
  missionEdits,
  readPlanAlias,
  resolvePlanReferences,
  validateMissionReferences,
  type PlanReferences,
} from './mission-plan'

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
  detail?: string
  entityTable?: TableName
  writeIndex?: number
  memoryChange?: { op: 'add'; text: string } | { op: 'remove'; note: MemoryNoteReference }
}

export interface PendingPlan {
  snapshots: ReturnType<typeof planSnapshots>
  writes: ProposedWriteCall[]
  memory: { add: string[]; remove: MemoryNoteReference[] }
  items: PendingPlanItem[]
  validationErrors: string[]
  hasDeletes: boolean
  deleteCount: number
  editCount: number
  createCount: number
  memoryCount: number
}

export interface ApplyPlanResult {
  ok: boolean
  stalePreview?: boolean
  errors: string[]
  planSummary: string
  appliedWrites: number
  memoryChanges: { added: string[]; removed: string[] }
}

const DEFAULT_COLOR = '#5B46E5'

function asString(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined
}

function asStringArray(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null
  const out = v
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map(item => item.trim())
  return out.length > 0 ? out : null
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

function extractEditChanges(args: Record<string, unknown>): Record<string, unknown> | null {
  if (args.changes && typeof args.changes === 'object' && !Array.isArray(args.changes)) {
    const nested = args.changes as Record<string, unknown>
    return Object.keys(nested).length > 0 ? nested : null
  }
  const rest: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(args)) {
    if (key === 'id' || key === 'saveAs' || key === 'changes') continue
    rest[key] = value
  }
  return Object.keys(rest).length > 0 ? rest : null
}

const TABLE_TO_DELETE_TOOL: Partial<Record<TableName, string>> = {
  tasks: 'deleteTask',
  taskPlacements: 'deletePlacement',
  folders: 'deleteFolder',
  projects: 'deleteProject',
  stages: 'deleteStage',
  events: 'deleteEvent',
  goals: 'deleteGoal',
  spheres: 'deleteSphere',
  balanceEntries: 'deleteBalanceEntry',
  wishes: 'deleteWish',
  wishFolders: 'deleteWishFolder',
  routines: 'deleteRoutine',
  routineMarks: 'deleteRoutineMark',
  shifts: 'deleteShift',
  shiftTemplates: 'deleteShiftTemplate',
  learningTracks: 'deleteLearningTrack',
  learningLevels: 'deleteLearningLevel',
  learningTopics: 'deleteLearningTopic',
}

const TABLE_TO_EDIT_TOOL: Partial<Record<TableName, string>> = {
  tasks: 'editTask',
  folders: 'editFolder',
  projects: 'editProject',
  stages: 'editStage',
  events: 'editEvent',
  goals: 'editGoal',
  spheres: 'editSphere',
  wishes: 'editWish',
  wishFolders: 'editWishFolder',
  routines: 'editRoutine',
  shiftTemplates: 'editShiftTemplate',
  learningTracks: 'editLearningTrack',
  learningLevels: 'editLearningLevel',
  learningTopics: 'editLearningTopic',
}

export function expandWriteCalls(writes: readonly ProposedWriteCall[]): ProposedWriteCall[] {
  const expanded: ProposedWriteCall[] = []
  for (const call of writes) {
    if (call.name === 'deleteDatabaseRecords') {
      const table = asString(call.args.table) as TableName | undefined
      const mappedTool = table ? TABLE_TO_DELETE_TOOL[table] : undefined
      const rawIds = [
        ...(asStringArray(call.args.ids) ?? []),
        ...(asString(call.args.id) ? [asString(call.args.id)!] : []),
      ]
      const uniqueIds = [...new Set(rawIds)]
      if (!mappedTool || uniqueIds.length === 0) {
        expanded.push(call)
        continue
      }
      for (const id of uniqueIds) {
        const nextArgs: Record<string, unknown> = { id }
        if (mappedTool === 'deleteProject' && call.args.deleteContent === true) {
          nextArgs.mode = 'deleteContent'
        } else if ((mappedTool === 'deleteFolder' || mappedTool === 'deleteStage') && call.args.deleteContent === true) {
          nextArgs.deleteContent = true
        }
        if (call.args.eraseHistory !== undefined) {
          nextArgs.eraseHistory = call.args.eraseHistory
        }
        if (mappedTool === 'deleteSphere') {
          nextArgs.force = call.args.force !== false
        }
        expanded.push({ ...(call.id ? { id: call.id } : {}), name: mappedTool, args: nextArgs })
      }
      continue
    }
    if (call.name === 'editDatabaseRecord') {
      const table = asString(call.args.table) as TableName | undefined
      const mappedTool = table ? TABLE_TO_EDIT_TOOL[table] : undefined
      if (!mappedTool) {
        expanded.push(call)
        continue
      }
      const nextArgs: Record<string, unknown> = { ...call.args }
      delete nextArgs.table
      expanded.push({ ...(call.id ? { id: call.id } : {}), name: mappedTool, args: nextArgs })
      continue
    }
    expanded.push(call)
  }
  return expanded
}

const NULLABLE_STRING_FIELDS = new Set([
  'deadline',
  'startDate',
  'unlockAt',
  'followUpAt',
  'waitingOn',
  'gateLabel',
  'context',
  'blocker',
  'projectId',
  'stageId',
  'folderId',
  'goalId',
  'routineId',
  'code',
  'budgetGoalId',
  'wishFolderId',
  'parentFolderId',
  'blockedByWishId',
  'blockedByProjectId',
  'blockedByStageId',
  'unlocksProjectId',
  'reassignGoalsToSphereId',
  'energy',
  'stepSize',
])

const DEPENDENCY_LIST_FIELDS = new Set([
  'linkedProjectIds',
  'dependsOnTaskIds',
  'dependsOnProjectIds',
  'dependsOnStageIds',
])

function normalizeWishMoneyField(value: unknown, fallbackCurrency?: string): unknown {
  if (value === null || value === undefined) return value
  if (typeof value !== 'object' || Array.isArray(value)) return value
  const rec = { ...(value as Record<string, unknown>) }
  if (typeof rec.amount === 'number' && Number.isFinite(rec.amount)) {
    rec.amount = String(rec.amount)
  } else if (typeof rec.amount === 'string') {
    rec.amount = rec.amount.trim()
  }
  if (typeof rec.currency === 'string' && rec.currency.trim()) {
    rec.currency = rec.currency.trim().toUpperCase()
  } else if (fallbackCurrency) {
    rec.currency = fallbackCurrency
  }
  return rec
}

const NON_NULLABLE_OPTIONAL_FIELDS = new Set([
  'executionMode',
  'progressMode',
  'lifecycle',
  'status',
  'priority',
  'horizon',
  'kind',
  'urgency',
  'currency',
  'isReady',
  'folderActiveOnly',
  'defaultDurationMinutes',
  'order',
])

function sanitizeFieldMap(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue
    if (NULLABLE_STRING_FIELDS.has(key) && typeof value === 'string' && value.trim().length === 0) {
      out[key] = null
      continue
    }
    if (key === 'comment' && typeof value === 'string' && value.trim().length === 0) {
      continue
    }
    if (NON_NULLABLE_OPTIONAL_FIELDS.has(key) && (value === null || (typeof value === 'string' && value.trim().length === 0))) {
      continue
    }
    if ((key === 'number' || key === 'weeklyTarget' || key === 'estimatedHours') && value === '') {
      out[key] = null
      continue
    }
    if (key === 'estimatedMinutes' && (value === '' || value === null || typeof value !== 'number' || !Number.isFinite(value) || value <= 0)) {
      continue
    }
    if (key === 'number' && typeof value === 'number' && (!Number.isInteger(value) || value <= 0)) {
      out[key] = null
      continue
    }
    if (DEPENDENCY_LIST_FIELDS.has(key)) {
      if (value === null) {
        out[key] = []
        continue
      }
      if (Array.isArray(value)) {
        const seen = new Set<string>()
        const clean: string[] = []
        for (const item of value) {
          if (typeof item !== 'string') continue
          const trimmed = item.trim()
          if (!trimmed || seen.has(trimmed)) continue
          seen.add(trimmed)
          clean.push(trimmed)
        }
        out[key] = clean
        continue
      }
    }
    if (key === 'tags') {
      if (value === null) continue
      if (Array.isArray(value)) {
        out[key] = value
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .map(item => item.trim())
        continue
      }
    }
    if (key === 'subtasks') {
      if (value === null) continue
      if (Array.isArray(value)) {
        out[key] = value
          .map(item => {
            if (typeof item === 'string') {
              const title = item.trim()
              return title ? { id: crypto.randomUUID(), title, done: false } : null
            }
            if (item && typeof item === 'object' && !Array.isArray(item)) {
              const rec = item as Record<string, unknown>
              const title = asString(rec.title)
              if (!title) return null
              return {
                id: asString(rec.id) ?? crypto.randomUUID(),
                title,
                done: typeof rec.done === 'boolean' ? rec.done : false,
              }
            }
            return null
          })
          .filter((item): item is { id: string; title: string; done: boolean } => item !== null)
        continue
      }
    }
    if (key === 'recurrence' && value && typeof value === 'object' && !Array.isArray(value)) {
      const rec = { ...(value as Record<string, unknown>) }
      if (typeof rec.untilDate === 'string' && rec.untilDate.trim().length === 0) {
        rec.untilDate = null
      }
      out[key] = rec
      continue
    }
    out[key] = value
  }
  return out
}

const VALID_LEARNING_FORMATS = new Set<string>(LEARNING_FORMAT_TAGS)
const VALID_LEARNING_RESOURCE_KINDS = new Set<string>(LEARNING_RESOURCE_KINDS)
const VALID_LEARNING_PRACTICE_KINDS = new Set<string>(LEARNING_PRACTICE_KINDS)

function validUuidOrNew(raw: unknown): string {
  return typeof raw === 'string' && UUID.safeParse(raw).success ? raw : crypto.randomUUID()
}

function clampString(raw: unknown, max: number): string {
  return typeof raw === 'string' ? raw.trim().slice(0, max) : ''
}

function normalizeLearningProfile(raw: unknown, existing?: unknown) {
  const baseObj = existing && typeof existing === 'object' && !Array.isArray(existing)
    ? existing as Record<string, unknown>
    : {}
  const incoming = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {}
  const merged = { ...baseObj, ...incoming }
  const preferredFormats = Array.isArray(merged.preferredFormats)
    ? [...new Set(merged.preferredFormats.filter((tag): tag is (typeof LEARNING_FORMAT_TAGS)[number] => typeof tag === 'string' && VALID_LEARNING_FORMATS.has(tag)))].slice(0, 8)
    : []
  const weeklyHours = typeof merged.weeklyHours === 'number' && Number.isFinite(merged.weeklyHours) && merged.weeklyHours > 0
    ? Math.min(100, merged.weeklyHours)
    : null
  const sessionMinutes = typeof merged.sessionMinutes === 'number' && Number.isInteger(merged.sessionMinutes) && merged.sessionMinutes >= 10 && merged.sessionMinutes <= 180
    ? merged.sessionMinutes
    : merged.sessionMinutes === null
      ? null
      : undefined
  return LearningProfileSchema.parse({
    goal: clampString(merged.goal, 600),
    currentLevel: clampString(merged.currentLevel, 300),
    preferredFormats,
    avoidNotes: clampString(merged.avoidNotes, 2000),
    weeklyHours,
    ...(sessionMinutes !== undefined ? { sessionMinutes } : {}),
    methodologySummary: clampString(merged.methodologySummary, 4000),
  })
}

function normalizeLearningResource(item: unknown) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null
  const rec = item as Record<string, unknown>
  const title = clampString(rec.title, 1000)
  if (!title) return null
  const kind = typeof rec.kind === 'string' && VALID_LEARNING_RESOURCE_KINDS.has(rec.kind)
    ? rec.kind as (typeof LEARNING_RESOURCE_KINDS)[number]
    : 'site'
  return {
    id: validUuidOrNew(rec.id),
    title,
    kind,
    url: sanitizeExternalUrl(typeof rec.url === 'string' ? rec.url : null),
    searchQuery: clampString(rec.searchQuery, 300),
    durationLabel: clampString(rec.durationLabel, 60),
    whyRecommended: clampString(rec.whyRecommended, 500),
    activePrompt: clampString(rec.activePrompt, 500),
    completed: Boolean(rec.completed),
  }
}

function normalizeLearningPractice(item: unknown) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null
  const rec = item as Record<string, unknown>
  const title = clampString(rec.title, 1000)
  if (!title) return null
  const kind = typeof rec.kind === 'string' && VALID_LEARNING_PRACTICE_KINDS.has(rec.kind)
    ? rec.kind as (typeof LEARNING_PRACTICE_KINDS)[number]
    : 'exercise'
  return {
    id: validUuidOrNew(rec.id),
    title,
    kind,
    instructions: clampString(rec.instructions, 1200),
    url: sanitizeExternalUrl(typeof rec.url === 'string' ? rec.url : null),
    searchQuery: clampString(rec.searchQuery, 300),
    completed: Boolean(rec.completed),
  }
}

function normalizeLearningExternalTest(item: unknown) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null
  const rec = item as Record<string, unknown>
  const title = clampString(rec.title, 1000)
  if (!title) return null
  return {
    id: validUuidOrNew(rec.id),
    title,
    url: sanitizeExternalUrl(typeof rec.url === 'string' ? rec.url : null),
    searchQuery: clampString(rec.searchQuery, 300),
    description: clampString(rec.description, 500),
    passed: Boolean(rec.passed),
    scoreNote: clampString(rec.scoreNote, 120),
  }
}

function normalizeLearningQuiz(raw: unknown) {
  if (raw === null) return null
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const rec = raw as Record<string, unknown>
  if (!Array.isArray(rec.questions)) return null
  const questions = rec.questions
    .map(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return null
      const q = item as Record<string, unknown>
      const prompt = clampString(q.prompt, 1000)
      if (!prompt || !Array.isArray(q.options)) return null
      const options = q.options
        .map(opt => clampString(opt, 400))
        .filter(Boolean)
        .slice(0, 6)
      if (options.length < 2) return null
      const correctIndex = typeof q.correctIndex === 'number' && Number.isInteger(q.correctIndex)
        ? q.correctIndex
        : -1
      if (correctIndex < 0 || correctIndex >= options.length) return null
      return {
        id: validUuidOrNew(q.id),
        prompt,
        options,
        correctIndex,
        explanation: clampString(q.explanation, 1000),
      }
    })
    .filter((q): q is NonNullable<typeof q> => q !== null)
    .slice(0, 20)
  if (questions.length === 0) return null
  const passScorePercent = typeof rec.passScorePercent === 'number' && Number.isInteger(rec.passScorePercent)
    ? Math.max(50, Math.min(100, rec.passScorePercent))
    : 80
  return {
    passScorePercent,
    questions,
    bestScorePercent: typeof rec.bestScorePercent === 'number' ? rec.bestScorePercent : null,
    lastScorePercent: typeof rec.lastScorePercent === 'number' ? rec.lastScorePercent : null,
    attemptsCount: typeof rec.attemptsCount === 'number' && Number.isInteger(rec.attemptsCount) && rec.attemptsCount >= 0 ? rec.attemptsCount : 0,
    passedAt: typeof rec.passedAt === 'string' ? rec.passedAt : null,
  }
}

function normalizeLearningTopicContentArrays(target: Record<string, unknown>) {
  if (Array.isArray(target.theoryResources)) {
    target.theoryResources = target.theoryResources.map(normalizeLearningResource).filter(Boolean)
  }
  if (Array.isArray(target.practiceItems)) {
    target.practiceItems = target.practiceItems.map(normalizeLearningPractice).filter(Boolean)
  }
  if (Array.isArray(target.externalTests)) {
    target.externalTests = target.externalTests.map(normalizeLearningExternalTest).filter(Boolean)
  }
  if ('quiz' in target && target.quiz !== undefined) {
    target.quiz = normalizeLearningQuiz(target.quiz)
  }
  if (typeof target.notes === 'string') {
    target.notes = target.notes.slice(0, 8000)
  }
}

function normalizeCreateInput(
  callName: string,
  rawArgs: Record<string, unknown>,
  defaultTimeZone: string,
  stageProjectById?: ReadonlyMap<string, string>,
  levelTrackById?: ReadonlyMap<string, string>,
): Record<string, unknown> {
  const args = sanitizeFieldMap(rawArgs)
  if (callName === 'createTask') {
    const stageId = asString(args.stageId)
    if (stageId && !asString(args.projectId)) {
      const inferredProjectId = stageProjectById?.get(stageId)
      if (inferredProjectId) {
        args.projectId = inferredProjectId
      }
    }
  }
  if (callName === 'createFolder' && !asString(args.color)) {
    args.color = DEFAULT_COLOR
  }
  if (callName === 'createSphere') {
    if (!asString(args.color)) args.color = DEFAULT_COLOR
    if (typeof args.tenDescription !== 'string') args.tenDescription = ''
  }
  if (callName === 'createGoal' && !asString(args.startDate)) {
    args.startDate = Temporal.Now.plainDateISO(defaultTimeZone).toString()
  }
  if (callName === 'createRoutine') {
    if (args.kind === 'daily') args.weeklyTarget = null
    else if (args.kind === 'weekly' && (args.weeklyTarget === undefined || args.weeklyTarget === null)) {
      args.weeklyTarget = 1
    }
  }
  if (callName === 'createShiftTemplate') {
    if (!asString(args.color)) args.color = DEFAULT_COLOR
    if (args.kind === 'dayMark') {
      if (!asString(args.startTime)) args.startTime = '00:00'
      if (!asString(args.endTime)) args.endTime = '23:59'
      if (args.endDayOffset !== 0 && args.endDayOffset !== 1) args.endDayOffset = 0
    }
  }
  if (callName === 'createEvent') {
    if (!asString(args.color)) args.color = DEFAULT_COLOR
    if (!asString(args.timeZone)) args.timeZone = defaultTimeZone
    if (!args.timing) args.timing = { kind: 'allDay' }
  }
  if (callName === 'createWish') {
    if (typeof args.currency === 'string' && args.currency.trim()) {
      args.currency = args.currency.trim().toUpperCase()
    }
    const baseCurrency = typeof args.currency === 'string' && args.currency ? args.currency : 'UAH'
    if (args.price !== undefined) {
      args.price = normalizeWishMoneyField(args.price, baseCurrency)
      const priceCurrency =
        args.price && typeof args.price === 'object' && !Array.isArray(args.price)
          ? asString((args.price as Record<string, unknown>).currency)
          : undefined
      if (priceCurrency && !args.currency) {
        args.currency = priceCurrency
      } else if (priceCurrency && args.currency !== priceCurrency) {
        args.currency = priceCurrency
      }
    }
    if (args.saved !== undefined) {
      args.saved = normalizeWishMoneyField(args.saved, typeof args.currency === 'string' ? args.currency : baseCurrency)
    }
  }
  if (callName === 'createLearningTrack') {
    args.profile = normalizeLearningProfile(args.profile)
    if (!asString(args.status)) args.status = 'active'
    if (args.folderId === undefined) args.folderId = null
    if (args.goalId === undefined) args.goalId = null
    if (args.routineId === undefined) args.routineId = null
  }
  if (callName === 'createLearningLevel') {
    if (typeof args.code === 'string') {
      const trimmed = args.code.trim()
      args.code = trimmed || null
    }
  }
  if (callName === 'createLearningTopic') {
    const levelId = asString(args.levelId)
    if (levelId && !asString(args.trackId)) {
      const inferredTrackId = levelTrackById?.get(levelId)
      if (inferredTrackId) args.trackId = inferredTrackId
    }
    if (typeof args.estimatedMinutes === 'number' && Number.isFinite(args.estimatedMinutes)) {
      args.estimatedMinutes = Math.max(1, Math.min(10080, Math.round(args.estimatedMinutes)))
    }
    normalizeLearningTopicContentArrays(args)
  }
  return args
}

function normalizeEditChanges(
  editTable: TableName,
  rawChanges: Record<string, unknown>,
  existing?: Record<string, unknown>,
): Record<string, unknown> {
  const changes = sanitizeFieldMap(rawChanges)
  if (editTable === 'wishes') {
    if (typeof changes.currency === 'string' && changes.currency.trim()) {
      changes.currency = changes.currency.trim().toUpperCase()
    }
    const baseCurrency = typeof changes.currency === 'string' && changes.currency ? changes.currency : undefined
    if (changes.price !== undefined) {
      changes.price = normalizeWishMoneyField(changes.price, baseCurrency)
    }
    if (changes.saved !== undefined) {
      changes.saved = normalizeWishMoneyField(changes.saved, baseCurrency)
    }
  }
  if (editTable === 'shiftTemplates' && changes.kind === 'dayMark') {
    if (!asString(changes.startTime)) changes.startTime = '00:00'
    if (!asString(changes.endTime)) changes.endTime = '23:59'
    if (changes.endDayOffset !== 0 && changes.endDayOffset !== 1) changes.endDayOffset = 0
  }
  if (editTable === 'learningTracks' && 'profile' in changes && changes.profile && typeof changes.profile === 'object') {
    changes.profile = normalizeLearningProfile(changes.profile, existing?.profile)
  }
  if (editTable === 'learningTopics') {
    if (typeof changes.estimatedMinutes === 'number' && Number.isFinite(changes.estimatedMinutes)) {
      changes.estimatedMinutes = Math.max(1, Math.min(10080, Math.round(changes.estimatedMinutes)))
    }
    normalizeLearningTopicContentArrays(changes)
  }
  return changes
}

function extractZodError(error: unknown, depth = 0): ZodError | null {
  if (!error || depth > 4) return null
  if (error instanceof ZodError) return error
  if (typeof error === 'object' && 'cause' in error) {
    return extractZodError((error as { cause?: unknown }).cause, depth + 1)
  }
  return null
}

function formatZodIssues(error: ZodError, locale: Locale): string {
  const parts: string[] = []
  for (const issue of error.issues.slice(0, 3)) {
    const path = issue.path.length > 0 ? issue.path.join('.') : ''
    let message = issue.message
    const keys = (issue as { keys?: unknown }).keys
    if (issue.code === 'unrecognized_keys' && Array.isArray(keys) && keys.length > 0) {
      message = locale === 'uk'
        ? `невідомі поля (${keys.join(', ')})`
        : `unknown field(s) (${keys.join(', ')})`
    }
    parts.push(path ? `${path}: ${message}` : message)
  }
  return parts.join('; ') || t('error.validation', undefined, locale)
}

export function formatPlanExecutionError(
  error: unknown,
  stepContext: { index: number; label: string } | null,
  locale: Locale = getLocale(),
): string {
  const zodErr = extractZodError(error)
  let reason: string
  if (zodErr) {
    reason = formatZodIssues(zodErr, locale)
  } else if (error instanceof StorageError) {
    reason = error.message
  } else if (error instanceof Error) {
    reason = error.message
  } else {
    reason = String(error)
  }
  if (stepContext) {
    return t('assistant.planStepError', {
      step: stepContext.index + 1,
      label: stepContext.label,
      reason,
    }, locale)
  }
  return reason
}

function simulateProjectChanges(
  patch: Record<string, unknown>,
  current: Entities['projects'] | undefined,
  today: string,
  locale: Locale,
): Record<string, unknown> {
  if (typeof patch.lifecycle === 'string') {
    const lifecycle = patch.lifecycle as Entities['projects']['lifecycle']
    const status =
      lifecycle === 'limited' ? 'active'
        : lifecycle === 'frozen' ? 'inactive'
          : lifecycle === 'archived' ? (current?.status === 'completed' ? 'completed' : 'inactive')
            : lifecycle
    return { ...patch, status }
  }
  const status = (patch.status ?? current?.status) as Entities['projects']['status'] | undefined
  const startDate = patch.startDate === undefined ? current?.startDate : (patch.startDate as string | null)
  if (status === 'scheduled' && (current?.status !== status || current?.startDate !== startDate)) {
    if (!startDate || startDate <= today) {
      throw new Error(t('projects.futureStartRequired', undefined, locale))
    }
  }
  return patch.status && current?.lifecycle && patch.status !== current.status
    ? { ...patch, lifecycle: getProjectLifecycle({ status: patch.status as Entities['projects']['status'] }) }
    : patch
}

function aliasLabelForCreate(callName: string, args: Record<string, unknown>): string {
  if (callName === 'createSphere') return asString(args.name) ?? '…'
  if (callName === 'createShiftTemplate') return asString(args.label) ?? '…'
  return asString(args.title) ?? '…'
}

function stepLabelForCall(call: ProposedWriteCall): string {
  const title = asString(call.args.title) ?? asString(call.args.name) ?? asString(call.args.label)
  if (title) return title.length > 60 ? `${title.slice(0, 59)}…` : title
  return call.name
}

function summarizeChangedFields(
  changes: Record<string, unknown>,
  lookup: (id: string) => string,
  locale: Locale,
): string | undefined {
  const parts: string[] = []
  if (typeof changes.title === 'string' && changes.title.trim()) {
    parts.push(`${t('assistant.plan.fieldTitle', undefined, locale)}: «${changes.title.trim()}»`)
  }
  if (typeof changes.name === 'string' && changes.name.trim()) {
    parts.push(`${t('assistant.plan.fieldTitle', undefined, locale)}: «${changes.name.trim()}»`)
  }
  if (typeof changes.label === 'string' && changes.label.trim()) {
    parts.push(`${t('assistant.plan.fieldTitle', undefined, locale)}: «${changes.label.trim()}»`)
  }
  if (typeof changes.date === 'string' && changes.date.trim()) {
    parts.push(`${t('assistant.plan.fieldDate', undefined, locale)}: ${changes.date.trim()}`)
  }
  if (typeof changes.deadline === 'string' && changes.deadline.trim()) {
    parts.push(`${t('assistant.plan.fieldDeadline', undefined, locale)}: ${changes.deadline.trim()}`)
  } else if (changes.deadline === null) {
    parts.push(t('assistant.plan.clearDeadline', undefined, locale))
  }
  if (typeof changes.startTime === 'string' || typeof changes.endTime === 'string') {
    const start = typeof changes.startTime === 'string' ? changes.startTime : '…'
    const end = typeof changes.endTime === 'string' ? changes.endTime : '…'
    parts.push(`${start}–${end}`)
  }
  if (typeof changes.defaultDurationMinutes === 'number') {
    parts.push(`${changes.defaultDurationMinutes} min`)
  }
  if (typeof changes.kind === 'string') {
    parts.push(changes.kind)
  }
  if (typeof changes.weeklyTarget === 'number') {
    parts.push(`${changes.weeklyTarget}×`)
  }
  if (typeof changes.tenDescription === 'string' && changes.tenDescription.trim()) {
    parts.push(changes.tenDescription.trim().slice(0, 60))
  }
  const missionDetails = describeMissionFields(changes, lookup, locale)
  parts.push(...missionDetails)
  return parts.length > 0 ? parts.join(' · ') : undefined
}

function summarizePlanCounts(items: readonly PendingPlanItem[]) {
  let deleteCount = 0
  let editCount = 0
  let createCount = 0
  let memoryCount = 0
  for (const item of items) {
    if (item.kind === 'delete' || item.memoryChange?.op === 'remove') deleteCount += 1
    else if (item.kind === 'edit') editCount += 1
    else if (item.kind === 'create') createCount += 1
    else if (item.kind === 'memory') memoryCount += 1
  }
  return {
    hasDeletes: deleteCount > 0,
    deleteCount,
    editCount,
    createCount,
    memoryCount,
  }
}

export function validatePendingPlanForDataset(
  data: Dataset,
  rawWrites: readonly ProposedWriteCall[],
  locale: Locale = getLocale(),
  defaultTimeZone = 'UTC',
): string[] {
  const writes = expandWriteCalls(rawWrites)
  const errors: string[] = []
  const knownIds = new Map(tableNames.map(table => [table, new Set(data[table].map(row => row.id))]))
  const has = (table: TableName, id: string) => knownIds.get(table)!.has(id)
  const aliases: PlanReferences = new Map()
  const archivedSphereIds = new Set(data.spheres.filter(s => s.archivedAt).map(s => s.id))
  const stageProjectById = new Map<string, string>(data.stages.map(s => [s.id, s.projectId]))
  const levelTrackById = new Map<string, string>(data.learningLevels.map(l => [l.id, l.trackId]))
  const goalFolders = new Set<string>(data.goals.map(g => g.folderId).filter((id): id is string => Boolean(id)))

  const sim: Dataset = {
    spheres: [...data.spheres],
    balanceEntries: [...data.balanceEntries],
    goals: [...data.goals],
    folders: [...data.folders],
    projects: [...data.projects],
    stages: [...data.stages],
    tasks: [...data.tasks],
    taskPlacements: [...data.taskPlacements],
    shiftTemplates: [...data.shiftTemplates],
    shifts: [...data.shifts],
    events: [...data.events],
    wishFolders: [...data.wishFolders],
    wishes: [...data.wishes],
    routines: [...data.routines],
    routineMarks: [...data.routineMarks],
    learningTracks: [...data.learningTracks],
    learningLevels: [...data.learningLevels],
    learningTopics: [...data.learningTopics],
    settings: [...data.settings],
  }
  const recordsByTable = new Map<TableName, Map<string, Record<string, unknown>>>(
    tableNames.map(table => [
      table,
      new Map(sim[table].map(row => [row.id, row as unknown as Record<string, unknown>])),
    ]),
  )
  const syntheticNow = now()
  const today = localDate(syntheticNow, defaultTimeZone)

  for (let stepIndex = 0; stepIndex < writes.length; stepIndex += 1) {
    const proposed = writes[stepIndex]!
    const stepCtx = { index: stepIndex, label: stepLabelForCall(proposed) }
    let call: ProposedWriteCall
    try {
      const alias = readPlanAlias(proposed, aliases, locale)
      call = resolvePlanReferences(proposed, aliases, locale)
      const createTable = missionCreates[call.name]
      const editTable = missionEdits[call.name]

      if (createTable) {
        const normalized = normalizeCreateInput(call.name, call.args, defaultTimeZone, stageProjectById, levelTrackById)
        if (createTable === 'spheres') {
          const name = asString(normalized.name)
          if (!name) {
            errors.push(formatPlanExecutionError(new Error(t('assistant.planInvalidMissingField', { action: call.name, field: 'name' }, locale)), stepCtx, locale))
            continue
          }
          checkGenericInput('spheres', normalized)
          const syntheticId = crypto.randomUUID()
          const parsed = schemas.spheres.parse({ ...normalized, id: syntheticId, createdAt: syntheticNow, updatedAt: syntheticNow, schemaVersion: 1 })
          sim.spheres.push(parsed)
          recordsByTable.get('spheres')!.set(syntheticId, parsed as unknown as Record<string, unknown>)
          knownIds.get('spheres')!.add(syntheticId)
          if (alias) {
            aliases.set(alias, { id: syntheticId, table: 'spheres', title: name })
          }
          continue
        }
        if (createTable === 'shiftTemplates') {
          const label = asString(normalized.label)
          const isMark = normalized.kind === 'dayMark'
          if (
            !label ||
            (!isMark && (!asString(normalized.startTime) || !asString(normalized.endTime) || (normalized.endDayOffset !== 0 && normalized.endDayOffset !== 1)))
          ) {
            errors.push(formatPlanExecutionError(new Error(t('assistant.planInvalidMissingField', { action: call.name, field: isMark ? 'label' : 'label/startTime/endTime/endDayOffset' }, locale)), stepCtx, locale))
            continue
          }
          checkGenericInput('shiftTemplates', normalized)
          const syntheticId = crypto.randomUUID()
          const parsed = schemas.shiftTemplates.parse({ ...normalized, id: syntheticId, createdAt: syntheticNow, updatedAt: syntheticNow, schemaVersion: 1 })
          sim.shiftTemplates.push(parsed)
          recordsByTable.get('shiftTemplates')!.set(syntheticId, parsed as unknown as Record<string, unknown>)
          knownIds.get('shiftTemplates')!.add(syntheticId)
          if (alias) {
            aliases.set(alias, { id: syntheticId, table: 'shiftTemplates', title: label })
          }
          continue
        }
        const title = asString(normalized.title)
        if (!title) {
          errors.push(formatPlanExecutionError(new Error(t('assistant.planInvalidMissingField', { action: call.name, field: 'title' }, locale)), stepCtx, locale))
          continue
        }
        if (createTable === 'stages' && !asString(normalized.projectId)) {
          errors.push(formatPlanExecutionError(new Error(t('assistant.planInvalidMissingField', { action: call.name, field: 'projectId' }, locale)), stepCtx, locale))
          continue
        }
        if (createTable === 'learningLevels' && !asString(normalized.trackId)) {
          errors.push(formatPlanExecutionError(new Error(t('assistant.planInvalidMissingField', { action: call.name, field: 'trackId' }, locale)), stepCtx, locale))
          continue
        }
        if (createTable === 'learningTopics' && !asString(normalized.levelId)) {
          errors.push(formatPlanExecutionError(new Error(t('assistant.planInvalidMissingField', { action: call.name, field: 'levelId' }, locale)), stepCtx, locale))
          continue
        }
        if (createTable === 'goals') {
          const sphereId = asString(normalized.sphereId)
          if (!sphereId || !has('spheres', sphereId)) {
            errors.push(formatPlanExecutionError(new Error(t('assistant.planInvalidNotFound', { action: call.name }, locale)), stepCtx, locale))
            continue
          }
          if (archivedSphereIds.has(sphereId)) {
            errors.push(formatPlanExecutionError(new Error(t('cmd.sphereArchived', undefined, locale)), stepCtx, locale))
            continue
          }
          const folderId = asString(normalized.folderId)
          if (folderId && goalFolders.has(folderId)) {
            errors.push(formatPlanExecutionError(new Error(t('cmd.folderAlreadyLinked', undefined, locale)), stepCtx, locale))
            continue
          }
        }
        if (createTable === 'routines') {
          if (normalized.kind !== 'daily' && normalized.kind !== 'weekly') {
            errors.push(formatPlanExecutionError(new Error(t('assistant.planInvalidMissingField', { action: call.name, field: 'kind' }, locale)), stepCtx, locale))
            continue
          }
        }
        if (createTable === 'tasks') taskCreateInput.parse(normalized)
        else checkGenericInput(createTable, normalized)
        validateMissionReferences(normalized, has, locale)

        const syntheticId = crypto.randomUUID()
        let payload: Record<string, unknown> = {
          ...normalized,
          id: syntheticId,
          createdAt: syntheticNow,
          updatedAt: syntheticNow,
          schemaVersion: 1,
        }
        if (createTable === 'tasks') {
          const isReady = (normalized.isReady as boolean | undefined) ?? !normalized.projectId
          payload = {
            defaultDurationMinutes: data.settings[0]?.defaultDurationMinutes ?? 30,
            ...payload,
            isReady,
            readyState: isReady ? 'ready' : 'waiting',
          }
        } else if (createTable === 'projects') {
          payload = {
            ...simulateProjectChanges(normalized, undefined, today, locale),
            id: syntheticId,
            createdAt: syntheticNow,
            updatedAt: syntheticNow,
            schemaVersion: 1,
          }
        }

        const parsed = schemas[createTable].parse(payload) as Record<string, unknown>
        if (createTable === 'tasks') {
          const taskRow = parsed as unknown as Entities['tasks']
          if (taskRow.stageId && stageProjectById.get(taskRow.stageId) !== taskRow.projectId) {
            throw new Error(t('integrity.stageOtherProject', undefined, locale))
          }
        }
        if (createTable === 'stages') {
          const stageRow = parsed as unknown as Entities['stages']
          stageProjectById.set(syntheticId, stageRow.projectId)
        }
        if (createTable === 'learningLevels') {
          const levelRow = parsed as unknown as Entities['learningLevels']
          levelTrackById.set(syntheticId, levelRow.trackId)
        }
        if (createTable === 'learningTopics') {
          const topicRow = parsed as unknown as Entities['learningTopics']
          if (levelTrackById.get(topicRow.levelId) !== topicRow.trackId) {
            throw new Error(t('learning.levelTopicMismatch', undefined, locale))
          }
        }
        if (createTable === 'goals') {
          const goalRow = parsed as unknown as Entities['goals']
          if (goalRow.folderId) goalFolders.add(goalRow.folderId)
        }

        ;(sim[createTable] as unknown[]).push(parsed)
        recordsByTable.get(createTable)!.set(syntheticId, parsed)
        knownIds.get(createTable)!.add(syntheticId)
        if (alias) {
          aliases.set(alias, { id: syntheticId, table: createTable, title })
        }
        continue
      }

      if (editTable) {
        const id = asString(call.args.id)
        if (!id || !has(editTable, id)) {
          errors.push(formatPlanExecutionError(new Error(t('assistant.planInvalidNotFound', { action: call.name }, locale)), stepCtx, locale))
          continue
        }
        const rawChanges = extractEditChanges(call.args)
        if (!rawChanges) {
          errors.push(formatPlanExecutionError(new Error(t('assistant.planInvalidMissingField', { action: call.name, field: 'changes' }, locale)), stepCtx, locale))
          continue
        }
        const existing = recordsByTable.get(editTable)?.get(id)
        const changes = normalizeEditChanges(editTable, rawChanges, existing)
        if (editTable === 'tasks') taskEditInput.parse(changes)
        else checkGenericInput(editTable, changes)
        validateMissionReferences(changes, has, locale)

        if (existing) {
          let mergedChanges = changes
          if (editTable === 'projects') {
            mergedChanges = simulateProjectChanges(changes, existing as unknown as Entities['projects'], today, locale)
          } else if (editTable === 'tasks' && typeof changes.isReady === 'boolean') {
            const existingTask = existing as unknown as Entities['tasks']
            mergedChanges = {
              ...changes,
              readyState: existingTask.completedAt ? 'completed' : changes.isReady ? 'ready' : 'waiting',
            }
          }
          const parsed = schemas[editTable].parse({
            ...existing,
            ...mergedChanges,
            id: existing.id,
            createdAt: existing.createdAt,
            updatedAt: syntheticNow,
            schemaVersion: 1,
          }) as Record<string, unknown>
          recordsByTable.get(editTable)!.set(id, parsed)
          const list = sim[editTable] as Array<{ id: string }>
          const idx = list.findIndex(item => item.id === id)
          if (idx >= 0) list[idx] = parsed as unknown as { id: string }
        }
        continue
      }
    } catch (error) {
      errors.push(formatPlanExecutionError(error, stepCtx, locale))
      continue
    }

    const args = call.args
    switch (call.name) {
      case 'moveTask': {
        const id = asString(args.id)
        if (!id || !has('tasks', id)) {
          errors.push(formatPlanExecutionError(new Error(t('assistant.planInvalidNotFound', { action: call.name }, locale)), stepCtx, locale))
        } else {
          const stageId = asString(args.stageId)
          const projectId = asString(args.projectId) ?? (stageId ? stageProjectById.get(stageId) : undefined)
          if (stageId && (!has('stages', stageId) || (projectId && stageProjectById.get(stageId) !== projectId))) {
            errors.push(formatPlanExecutionError(new Error(t('integrity.stageOtherProject', undefined, locale)), stepCtx, locale))
          } else if (projectId && !has('projects', projectId)) {
            errors.push(formatPlanExecutionError(new Error(t('integrity.missingRef', { table: 'projects' }, locale)), stepCtx, locale))
          }
        }
        break
      }
      case 'completeTask':
      case 'restoreTask':
      case 'deleteTask': {
        const id = asString(args.id)
        if (!id || !has('tasks', id)) {
          errors.push(formatPlanExecutionError(new Error(t('assistant.planInvalidNotFound', { action: call.name }, locale)), stepCtx, locale))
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
      case 'deletePlacement': {
        const id = asString(args.id)
        if (!id || !has('taskPlacements', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'deleteFolder': {
        const id = asString(args.id)
        if (!id || !has('folders', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'deleteProject': {
        const id = asString(args.id)
        if (!id || !has('projects', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'completeStage':
      case 'deleteStage': {
        const id = asString(args.id)
        if (!id || !has('stages', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'purchaseWish':
      case 'restoreWish':
      case 'deleteWish': {
        const id = asString(args.id)
        if (!id || !has('wishes', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'deleteWishFolder': {
        const id = asString(args.id)
        if (!id || !has('wishFolders', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'createEvent': {
        try {
          const normalized = normalizeCreateInput('createEvent', args, defaultTimeZone, stageProjectById)
          if (!asString(normalized.title) || !asString(normalized.date)) {
            errors.push(formatPlanExecutionError(new Error(t('assistant.planInvalidMissingField', { action: call.name, field: 'title/date' }, locale)), stepCtx, locale))
            break
          }
          checkGenericInput('events', normalized)
          const syntheticId = crypto.randomUUID()
          const parsed = schemas.events.parse({
            ...normalized,
            id: syntheticId,
            createdAt: syntheticNow,
            updatedAt: syntheticNow,
            schemaVersion: 1,
          })
          sim.events.push(parsed)
          knownIds.get('events')!.add(syntheticId)
        } catch (error) {
          errors.push(formatPlanExecutionError(error, stepCtx, locale))
        }
        break
      }
      case 'deleteEvent': {
        const id = asString(args.id)
        if (!id || !has('events', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'completeGoal':
      case 'archiveGoal':
      case 'deleteGoal': {
        const id = asString(args.id)
        if (!id || !has('goals', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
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
      case 'archiveSphere': {
        const id = asString(args.id)
        const target = asString(args.reassignGoalsToSphereId)
        if (!id || !has('spheres', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        } else if (target && (!has('spheres', target) || target === id || archivedSphereIds.has(target))) {
          errors.push(t('cmd.chooseOtherSphere', undefined, locale))
        }
        break
      }
      case 'deleteSphere': {
        const id = asString(args.id)
        if (!id || !has('spheres', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'deleteBalanceEntry': {
        const id = asString(args.id)
        if (!id || !has('balanceEntries', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'recordRoutine': {
        const routineId = asString(args.routineId)
        const date = asString(args.date)
        if (!routineId || !has('routines', routineId)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        } else if (!date || !DateOnly.safeParse(date).success) {
          errors.push(t('assistant.planInvalidMissingField', { action: call.name, field: 'date' }, locale))
        }
        break
      }
      case 'deleteRoutine': {
        const id = asString(args.id)
        if (!id || !has('routines', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'deleteRoutineMark': {
        const id = asString(args.id)
        if (!id || !has('routineMarks', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'deleteShiftTemplate': {
        const id = asString(args.id)
        if (!id || !has('shiftTemplates', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'deleteShift': {
        const id = asString(args.id)
        if (!id || !has('shifts', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'assignShifts': {
        const templateId = asString(args.templateId)
        const dates = asStringArray(args.dates)
        if (!templateId || !has('shiftTemplates', templateId)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        } else if (!dates || dates.some(d => !DateOnly.safeParse(d).success)) {
          errors.push(t('assistant.planInvalidMissingField', { action: call.name, field: 'dates' }, locale))
        }
        break
      }
      case 'eraseShifts': {
        const dates = asStringArray(args.dates)
        if (!dates || dates.some(d => !DateOnly.safeParse(d).success)) {
          errors.push(t('assistant.planInvalidMissingField', { action: call.name, field: 'dates' }, locale))
        }
        break
      }
      case 'deleteLearningTrack': {
        const id = asString(args.id)
        if (!id || !has('learningTracks', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'completeLearningLevel':
      case 'deleteLearningLevel': {
        const id = asString(args.id)
        if (!id || !has('learningLevels', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'completeLearningTopic':
      case 'reopenLearningTopic':
      case 'markLearningTopicReviewed':
      case 'deleteLearningTopic': {
        const id = asString(args.id)
        if (!id || !has('learningTopics', id)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
        }
        break
      }
      case 'addLearningTopicItems': {
        const topicId = asString(args.topicId)
        if (!topicId || !has('learningTopics', topicId)) {
          errors.push(t('assistant.planInvalidNotFound', { action: call.name }, locale))
          break
        }
        const theory = Array.isArray(args.theoryResources) ? args.theoryResources.map(normalizeLearningResource).filter(Boolean) : []
        const practice = Array.isArray(args.practiceItems) ? args.practiceItems.map(normalizeLearningPractice).filter(Boolean) : []
        const tests = Array.isArray(args.externalTests) ? args.externalTests.map(normalizeLearningExternalTest).filter(Boolean) : []
        if (theory.length === 0 && practice.length === 0 && tests.length === 0) {
          errors.push(t('assistant.planInvalidMissingField', { action: call.name, field: 'theoryResources/practiceItems/externalTests' }, locale))
          break
        }
        const existing = recordsByTable.get('learningTopics')?.get(topicId)
        if (existing) {
          try {
            const parsed = schemas.learningTopics.parse({
              ...existing,
              theoryResources: [...(existing.theoryResources as unknown[]), ...theory],
              practiceItems: [...(existing.practiceItems as unknown[]), ...practice],
              externalTests: [...(existing.externalTests as unknown[]), ...tests],
              updatedAt: syntheticNow,
            }) as Record<string, unknown>
            recordsByTable.get('learningTopics')!.set(topicId, parsed)
            const idx = sim.learningTopics.findIndex(item => item.id === topicId)
            if (idx >= 0) sim.learningTopics[idx] = parsed as unknown as Entities['learningTopics']
          } catch (error) {
            errors.push(formatPlanExecutionError(error, stepCtx, locale))
          }
        }
        break
      }
      case 'deleteDatabaseRecords': {
        errors.push(t('assistant.planInvalidMissingField', { action: call.name, field: 'table/ids' }, locale))
        break
      }
      case 'editDatabaseRecord': {
        errors.push(t('assistant.planInvalidMissingField', { action: call.name, field: 'table/id/changes' }, locale))
        break
      }
      default:
        errors.push(`Unsupported tool: ${call.name}`)
    }
  }
  if (errors.length === 0) {
    if (sim.settings.length === 1) {
      try {
        validateDataset(sim)
      } catch (error) {
        errors.push(formatPlanExecutionError(error, null, locale))
      }
    } else if (detectDependencyCycles(sim).length > 0) {
      errors.push(t('integrity.missionCycle', undefined, locale))
    }
  }
  return errors
}

export async function validatePendingPlan(
  db: PlannerDatabase,
  writes: readonly ProposedWriteCall[],
  locale: Locale = getLocale(),
  defaultTimeZone = 'UTC',
): Promise<string[]> {
  const data = await db.transaction('r', db.domainTables, () => readDataset(db))
  return validatePendingPlanForDataset(data, writes, locale, defaultTimeZone)
}

export function buildPendingPlanFromDataset(
  data: Dataset,
  rawWrites: readonly ProposedWriteCall[],
  memory: Partial<MemoryProposal>,
  locale: Locale = getLocale(),
  defaultTimeZone = 'UTC',
  memoryNotes: readonly MemoryNoteReference[] = [],
): PendingPlan {
  const writes = expandWriteCalls(rawWrites)
  const {
    tasks,
    taskPlacements,
    spheres,
    balanceEntries,
    folders,
    projects,
    stages,
    wishes,
    wishFolders,
    events,
    goals,
    routines,
    routineMarks,
    shiftTemplates,
    shifts,
    learningTracks,
    learningLevels,
    learningTopics,
  } = data

  const titles = new Map<string, string>([
    ...tasks.map(item => [item.id, item.title] as const),
    ...folders.map(item => [item.id, item.title] as const),
    ...projects.map(item => [item.id, item.title] as const),
    ...stages.map(item => [item.id, item.title] as const),
    ...wishes.map(item => [item.id, item.title] as const),
    ...wishFolders.map(item => [item.id, item.title] as const),
    ...events.map(item => [item.id, item.title] as const),
    ...goals.map(item => [item.id, item.title] as const),
    ...routines.map(item => [item.id, item.title] as const),
    ...spheres.map(item => [item.id, item.name] as const),
    ...shiftTemplates.map(item => [item.id, item.label] as const),
    ...learningTracks.map(item => [item.id, item.title] as const),
    ...learningLevels.map(item => [item.id, formatLevelHeading(item)] as const),
    ...learningTopics.map(item => [item.id, item.title] as const),
  ])
  const titleFor = (id: string) => titles.get(id) ?? id
  const taskMap = new Map(tasks.map(item => [item.id, item]))
  const placementMap = new Map(taskPlacements.map(item => [item.id, item]))
  const sphereMap = new Map(spheres.map(item => [item.id, item]))
  const balanceEntryMap = new Map(balanceEntries.map(item => [item.id, item]))
  const eventMap = new Map(events.map(item => [item.id, item]))
  const routineMarkMap = new Map(routineMarks.map(item => [item.id, item]))
  const shiftMap = new Map(shifts.map(item => [item.id, item]))

  const items: PendingPlanItem[] = []
  writes.forEach((call, idx) => {
    const args = call.args
    const key = `w-${idx}-${call.name}`
    const createTable = missionCreates[call.name]
    const editTable = missionEdits[call.name]

    if (createTable || editTable) {
      const title = createTable
        ? aliasLabelForCreate(call.name, args)
        : titleFor(asString(args.id) ?? '…')
      const keyForAction = `assistant.plan.${call.name}` as TranslationKey
      const fields = editTable ? (extractEditChanges(args) ?? {}) : args
      const detail = editTable
        ? summarizeChangedFields(fields, titleFor, locale)
        : describeMissionFields(fields, titleFor, locale).join(' · ') || undefined
      const label = t(keyForAction, { title }, locale)
      items.push({
        key,
        kind: createTable ? 'create' : 'edit',
        label,
        ...(detail ? { detail } : {}),
        entityTable: createTable ?? editTable,
        writeIndex: idx,
      })
      if (createTable && typeof args.saveAs === 'string') {
        titles.set(`$${args.saveAs}`, title)
      }
      return
    }

    switch (call.name) {
      case 'moveTask': {
        const title = titleFor(asString(args.id) ?? '…')
        const dest = asString(args.stageId) ?? asString(args.projectId)
        items.push({
          key,
          kind: 'edit',
          entityTable: 'tasks',
          writeIndex: idx,
          label: t('assistant.plan.moveTask', { title }, locale),
          ...(dest ? { detail: t('assistant.plan.missionParent', { title: titleFor(dest) }, locale) } : {}),
        })
        break
      }
      case 'scheduleTask': {
        const title = titleFor(asString(args.taskId) ?? '…')
        const interval = asInterval(args.interval)
        const when = interval ? formatWhen({ startInstant: interval.startInstant, timeZone: interval.timeZone || defaultTimeZone }, locale) : '…'
        items.push({ key, kind: 'edit', entityTable: 'taskPlacements', writeIndex: idx, label: t('assistant.plan.scheduleTask', { title, when }, locale) })
        break
      }
      case 'rescheduleTask': {
        const placement = placementMap.get(asString(args.id) ?? '')
        const title = titleFor(placement?.taskId ?? asString(args.id) ?? '…')
        const interval = asInterval(args.interval)
        const when = interval ? formatWhen({ startInstant: interval.startInstant, timeZone: interval.timeZone || defaultTimeZone }, locale) : '…'
        items.push({ key, kind: 'edit', entityTable: 'taskPlacements', writeIndex: idx, label: t('assistant.plan.rescheduleTask', { title, when }, locale) })
        break
      }
      case 'unscheduleTask': {
        const title = titleFor(asString(args.taskId) ?? '…')
        items.push({ key, kind: 'edit', entityTable: 'taskPlacements', writeIndex: idx, label: t('assistant.plan.unscheduleTask', { title }, locale) })
        break
      }
      case 'deletePlacement': {
        const id = asString(args.id) ?? ''
        const placement = placementMap.get(id)
        const title = titleFor(placement?.taskId ?? (id || '…'))
        items.push({
          key,
          kind: 'delete',
          entityTable: 'taskPlacements',
          writeIndex: idx,
          label: t('assistant.plan.deletePlacement', { title }, locale),
          ...(placement?.date ? { detail: placement.date } : {}),
        })
        break
      }
      case 'completeTask': {
        const title = titleFor(asString(args.id) ?? '…')
        items.push({ key, kind: 'edit', entityTable: 'tasks', writeIndex: idx, label: t('assistant.plan.completeTask', { title }, locale) })
        break
      }
      case 'restoreTask': {
        const title = titleFor(asString(args.id) ?? '…')
        items.push({ key, kind: 'edit', entityTable: 'tasks', writeIndex: idx, label: t('assistant.plan.restoreTask', { title }, locale) })
        break
      }
      case 'deleteTask': {
        const id = asString(args.id) ?? ''
        const task = taskMap.get(id)
        const title = titleFor(id || '…')
        const hasHistory = Boolean(task?.completedAt || task?.completionHistory?.length)
        items.push({
          key,
          kind: 'delete',
          entityTable: 'tasks',
          writeIndex: idx,
          label: t('assistant.plan.deleteTask', { title }, locale),
          ...(hasHistory ? { detail: t('assistant.plan.deleteEraseHistoryNote', undefined, locale) } : {}),
        })
        break
      }
      case 'deleteFolder': {
        const id = asString(args.id) ?? ''
        const title = titleFor(id || '…')
        const deleteContent = args.deleteContent === true
        const folderProjects = projects.filter(p => p.folderId === id)
        const detail = deleteContent
          ? t('assistant.plan.deleteCascadeProjects', { count: folderProjects.length }, locale)
          : t('assistant.plan.deleteDetachNote', undefined, locale)
        items.push({
          key,
          kind: 'delete',
          entityTable: 'folders',
          writeIndex: idx,
          label: t('assistant.plan.deleteFolder', { title }, locale),
          detail,
        })
        break
      }
      case 'deleteProject': {
        const id = asString(args.id) ?? ''
        const title = titleFor(id || '…')
        const deleteContent = args.mode === 'deleteContent'
        const taskCount = tasks.filter(task => task.projectId === id).length
        const detail = deleteContent
          ? t('assistant.plan.deleteCascadeTasks', { count: taskCount }, locale)
          : t('assistant.plan.deleteDissolveNote', { count: taskCount }, locale)
        items.push({
          key,
          kind: 'delete',
          entityTable: 'projects',
          writeIndex: idx,
          label: t('assistant.plan.deleteProject', { title }, locale),
          detail,
        })
        break
      }
      case 'completeStage': {
        const title = titleFor(asString(args.id) ?? '…')
        items.push({ key, kind: 'edit', entityTable: 'stages', writeIndex: idx, label: t('assistant.plan.completeStage', { title }, locale) })
        break
      }
      case 'deleteStage': {
        const id = asString(args.id) ?? ''
        const title = titleFor(id || '…')
        const deleteContent = args.deleteContent === true
        const taskCount = tasks.filter(task => task.stageId === id).length
        const detail = deleteContent
          ? t('assistant.plan.deleteCascadeTasks', { count: taskCount }, locale)
          : t('assistant.plan.deleteDetachNote', undefined, locale)
        items.push({
          key,
          kind: 'delete',
          entityTable: 'stages',
          writeIndex: idx,
          label: t('assistant.plan.deleteStage', { title }, locale),
          detail,
        })
        break
      }
      case 'purchaseWish': {
        const title = titleFor(asString(args.id) ?? '…')
        items.push({ key, kind: 'edit', entityTable: 'wishes', writeIndex: idx, label: t('assistant.plan.purchaseWish', { title }, locale) })
        break
      }
      case 'restoreWish': {
        const title = titleFor(asString(args.id) ?? '…')
        items.push({ key, kind: 'edit', entityTable: 'wishes', writeIndex: idx, label: t('assistant.plan.restoreWish', { title }, locale) })
        break
      }
      case 'deleteWish': {
        const title = titleFor(asString(args.id) ?? '…')
        items.push({ key, kind: 'delete', entityTable: 'wishes', writeIndex: idx, label: t('assistant.plan.deleteWish', { title }, locale) })
        break
      }
      case 'deleteWishFolder': {
        const title = titleFor(asString(args.id) ?? '…')
        items.push({
          key,
          kind: 'delete',
          entityTable: 'wishFolders',
          writeIndex: idx,
          label: t('assistant.plan.deleteWishFolder', { title }, locale),
          detail: t('assistant.plan.deleteDetachNote', undefined, locale),
        })
        break
      }
      case 'createEvent':
        items.push({
          key,
          kind: 'create',
          entityTable: 'events',
          writeIndex: idx,
          label: t('assistant.plan.createEvent', { title: asString(args.title) ?? '…', date: asString(args.date) ?? '' }, locale),
        })
        break
      case 'deleteEvent': {
        const id = asString(args.id) ?? ''
        const ev = eventMap.get(id)
        const title = titleFor(id || '…')
        items.push({
          key,
          kind: 'delete',
          entityTable: 'events',
          writeIndex: idx,
          label: t('assistant.plan.deleteEvent', { title }, locale),
          ...(ev?.date ? { detail: ev.date } : {}),
        })
        break
      }
      case 'completeGoal': {
        const title = titleFor(asString(args.id) ?? '…')
        items.push({ key, kind: 'edit', entityTable: 'goals', writeIndex: idx, label: t('assistant.plan.completeGoal', { title }, locale) })
        break
      }
      case 'archiveGoal': {
        const title = titleFor(asString(args.id) ?? '…')
        items.push({ key, kind: 'edit', entityTable: 'goals', writeIndex: idx, label: t('assistant.plan.archiveGoal', { title }, locale) })
        break
      }
      case 'deleteGoal': {
        const title = titleFor(asString(args.id) ?? '…')
        items.push({ key, kind: 'delete', entityTable: 'goals', writeIndex: idx, label: t('assistant.plan.deleteGoal', { title }, locale) })
        break
      }
      case 'assessBalance': {
        const sphereId = asString(args.sphereId) ?? ''
        const sphere = sphereMap.get(sphereId)
        const sphereName = sphere?.name ?? (sphereId || '…')
        const commentText = typeof args.comment === 'string' && args.comment.trim() ? args.comment.trim() : ''
        const nextDescription = typeof args.description === 'string' && args.description.trim() ? args.description.trim() : ''
        const overwritesTen = Boolean(nextDescription && nextDescription !== (sphere?.tenDescription ?? '').trim())
        const detailParts: string[] = []
        if (commentText) detailParts.push(commentText.slice(0, 120))
        if (overwritesTen) detailParts.push(`10/10: ${nextDescription.slice(0, 120)}`)
        const detail = detailParts.length > 0 ? detailParts.join(' · ') : undefined
        items.push({
          key,
          kind: 'edit',
          entityTable: 'balanceEntries',
          writeIndex: idx,
          label: t('assistant.plan.assessBalance', { sphere: sphereName, score: String(args.score ?? '') }, locale),
          ...(detail ? { detail } : {}),
        })
        break
      }
      case 'archiveSphere': {
        const title = titleFor(asString(args.id) ?? '…')
        items.push({ key, kind: 'edit', entityTable: 'spheres', writeIndex: idx, label: t('assistant.plan.archiveSphere', { title }, locale) })
        break
      }
      case 'deleteSphere': {
        const id = asString(args.id) ?? ''
        const title = titleFor(id || '…')
        const linkedGoals = goals.filter(g => g.sphereId === id).length
        const linkedEntries = balanceEntries.filter(e => e.sphereId === id).length
        const detail =
          linkedGoals > 0 || linkedEntries > 0
            ? t('assistant.plan.deleteSphereCascadeNote', { goals: linkedGoals, entries: linkedEntries }, locale)
            : undefined
        items.push({
          key,
          kind: 'delete',
          entityTable: 'spheres',
          writeIndex: idx,
          label: t('assistant.plan.deleteSphere', { title }, locale),
          ...(detail ? { detail } : {}),
        })
        break
      }
      case 'deleteBalanceEntry': {
        const id = asString(args.id) ?? ''
        const entry = balanceEntryMap.get(id)
        const sphereName = entry ? (sphereMap.get(entry.sphereId)?.name ?? entry.sphereNameSnapshot) : (id || '…')
        items.push({
          key,
          kind: 'delete',
          entityTable: 'balanceEntries',
          writeIndex: idx,
          label: t('assistant.plan.deleteBalanceEntry', { sphere: sphereName, score: String(entry?.score ?? '?') }, locale),
          ...(entry?.localDate ? { detail: entry.localDate } : {}),
        })
        break
      }
      case 'recordRoutine': {
        const title = titleFor(asString(args.routineId) ?? '…')
        const date = asString(args.date) ?? ''
        items.push({ key, kind: 'edit', entityTable: 'routineMarks', writeIndex: idx, label: t('assistant.plan.recordRoutine', { title, date }, locale) })
        break
      }
      case 'deleteRoutine': {
        const title = titleFor(asString(args.id) ?? '…')
        items.push({
          key,
          kind: 'delete',
          entityTable: 'routines',
          writeIndex: idx,
          label: t('assistant.plan.deleteRoutine', { title }, locale),
          detail: t('assistant.plan.deleteRoutineMarksNote', undefined, locale),
        })
        break
      }
      case 'deleteRoutineMark': {
        const id = asString(args.id) ?? ''
        const mark = routineMarkMap.get(id)
        const title = mark ? titleFor(mark.routineId) : (id || '…')
        items.push({
          key,
          kind: 'delete',
          entityTable: 'routineMarks',
          writeIndex: idx,
          label: t('assistant.plan.deleteRoutineMark', { title, date: mark?.date ?? '' }, locale),
        })
        break
      }
      case 'deleteShiftTemplate': {
        const title = titleFor(asString(args.id) ?? '…')
        items.push({ key, kind: 'delete', entityTable: 'shiftTemplates', writeIndex: idx, label: t('assistant.plan.deleteShiftTemplate', { title }, locale) })
        break
      }
      case 'deleteShift': {
        const id = asString(args.id) ?? ''
        const shift = shiftMap.get(id)
        items.push({
          key,
          kind: 'delete',
          entityTable: 'shifts',
          writeIndex: idx,
          label: t('assistant.plan.deleteShift', { title: shift?.label ?? (id || '…'), date: shift?.startDate ?? '' }, locale),
        })
        break
      }
      case 'assignShifts': {
        const title = titleFor(asString(args.templateId) ?? '…')
        const dates = asStringArray(args.dates) ?? []
        items.push({
          key,
          kind: 'edit',
          entityTable: 'shifts',
          writeIndex: idx,
          label: t('assistant.plan.assignShifts', { title, count: dates.length }, locale),
          ...(dates.length > 0 ? { detail: dates.slice(0, 6).join(', ') + (dates.length > 6 ? '…' : '') } : {}),
        })
        break
      }
      case 'eraseShifts': {
        const dates = asStringArray(args.dates) ?? []
        const dateSet = new Set(dates)
        const matched = shifts.filter(s => dateSet.has(s.startDate))
        items.push({
          key,
          kind: 'delete',
          entityTable: 'shifts',
          writeIndex: idx,
          label: t('assistant.plan.eraseShifts', { count: matched.length || dates.length }, locale),
          ...(dates.length > 0 ? { detail: dates.slice(0, 6).join(', ') + (dates.length > 6 ? '…' : '') } : {}),
        })
        break
      }
      case 'deleteLearningTrack': {
        const id = asString(args.id) ?? ''
        const levelsCount = learningLevels.filter(l => l.trackId === id).length
        const topicsCount = learningTopics.filter(topic => topic.trackId === id).length
        items.push({
          key,
          kind: 'delete',
          entityTable: 'learningTracks',
          writeIndex: idx,
          label: t('assistant.plan.deleteLearningTrack', { title: titleFor(id || '…') }, locale),
          ...(levelsCount > 0 || topicsCount > 0
            ? { detail: t('assistant.plan.deleteLearningTrackCascadeNote', { levels: levelsCount, topics: topicsCount }, locale) }
            : {}),
        })
        break
      }
      case 'completeLearningLevel': {
        const id = asString(args.id) ?? ''
        items.push({
          key,
          kind: 'edit',
          entityTable: 'learningLevels',
          writeIndex: idx,
          label: t('assistant.plan.completeLearningLevel', { title: titleFor(id || '…') }, locale),
        })
        break
      }
      case 'deleteLearningLevel': {
        const id = asString(args.id) ?? ''
        const topicsCount = learningTopics.filter(topic => topic.levelId === id).length
        items.push({
          key,
          kind: 'delete',
          entityTable: 'learningLevels',
          writeIndex: idx,
          label: t('assistant.plan.deleteLearningLevel', { title: titleFor(id || '…') }, locale),
          ...(topicsCount > 0
            ? { detail: t('assistant.plan.deleteLearningLevelCascadeNote', { topics: topicsCount }, locale) }
            : {}),
        })
        break
      }
      case 'addLearningTopicItems': {
        const topicId = asString(args.topicId) ?? ''
        const theoryCount = Array.isArray(args.theoryResources) ? args.theoryResources.length : 0
        const practiceCount = Array.isArray(args.practiceItems) ? args.practiceItems.length : 0
        const testsCount = Array.isArray(args.externalTests) ? args.externalTests.length : 0
        items.push({
          key,
          kind: 'edit',
          entityTable: 'learningTopics',
          writeIndex: idx,
          label: t('assistant.plan.addLearningTopicItems', { title: titleFor(topicId || '…') }, locale),
          detail: t('assistant.plan.learningItemsSummary', {
            theory: theoryCount,
            practice: practiceCount,
            tests: testsCount,
          }, locale),
        })
        break
      }
      case 'completeLearningTopic': {
        const id = asString(args.id) ?? ''
        items.push({
          key,
          kind: 'edit',
          entityTable: 'learningTopics',
          writeIndex: idx,
          label: t('assistant.plan.completeLearningTopic', { title: titleFor(id || '…') }, locale),
        })
        break
      }
      case 'reopenLearningTopic': {
        const id = asString(args.id) ?? ''
        items.push({
          key,
          kind: 'edit',
          entityTable: 'learningTopics',
          writeIndex: idx,
          label: t('assistant.plan.reopenLearningTopic', { title: titleFor(id || '…') }, locale),
        })
        break
      }
      case 'markLearningTopicReviewed': {
        const id = asString(args.id) ?? ''
        items.push({
          key,
          kind: 'edit',
          entityTable: 'learningTopics',
          writeIndex: idx,
          label: t('assistant.plan.markLearningTopicReviewed', { title: titleFor(id || '…') }, locale),
        })
        break
      }
      case 'deleteLearningTopic': {
        const id = asString(args.id) ?? ''
        items.push({
          key,
          kind: 'delete',
          entityTable: 'learningTopics',
          writeIndex: idx,
          label: t('assistant.plan.deleteLearningTopic', { title: titleFor(id || '…') }, locale),
        })
        break
      }
      default:
        items.push({ key, kind: 'edit', writeIndex: idx, label: call.name })
    }
  })

  const requestedRemovals = new Set((memory.remove ?? []).map(text => text.trim().toLowerCase()).filter(Boolean))
  const matchingNotes = memoryNotes.filter(note => requestedRemovals.has(note.text.trim().toLowerCase()))
  const cleanMemory: PendingPlan['memory'] = {
    add: (memory.add ?? [])
      .map(s => s.trim().slice(0, MEMORY_NOTE_MAX_CHARS))
      .filter(Boolean),
    remove: matchingNotes.map(({ id, text }) => ({ id, text })),
  }

  cleanMemory.add.forEach((text, i) => {
    items.push({
      key: `mem-add-${i}`,
      kind: 'memory',
      label: t('assistant.plan.remember', { text }, locale),
      memoryChange: { op: 'add', text },
    })
  })
  cleanMemory.remove.forEach(note => {
    items.push({
      key: `mem-rem-${note.id}`,
      kind: 'memory',
      label: t('assistant.plan.forget', { text: note.text }, locale),
      memoryChange: { op: 'remove', note },
    })
  })

  const validationErrors = validatePendingPlanForDataset(data, writes, locale, defaultTimeZone)
  if (new Set(matchingNotes.map(note => note.text.trim().toLowerCase())).size !== requestedRemovals.size) {
    validationErrors.push(t('assistant.memoryMismatch', undefined, locale))
  }
  const counts = summarizePlanCounts(items)
  return {
    writes: [...writes],
    snapshots: writes.length ? structuredClone(planSnapshots(data, writes)) : [],
    memory: cleanMemory,
    items,
    validationErrors,
    ...counts,
  }
}

export async function buildPendingPlan(
  db: PlannerDatabase,
  writes: readonly ProposedWriteCall[],
  memory: Partial<MemoryProposal>,
  locale: Locale = getLocale(),
  defaultTimeZone = 'UTC',
  memoryNotes: readonly MemoryNoteReference[] = [],
): Promise<PendingPlan> {
  const data = await db.transaction('r', db.domainTables, () => readDataset(db))
  return buildPendingPlanFromDataset(data, writes, memory, locale, defaultTimeZone, memoryNotes)
}

// Only refresh the preview, never repeat a write. Keep the exact memory IDs
// from the previous request even if a different note now has the same text.
export function refreshPendingPlan(db: PlannerDatabase, plan: PendingPlan, locale: Locale, zone: string) {
  return buildPendingPlan(db, plan.writes, {
    add: plan.memory.add, remove: plan.memory.remove.map(note => note.text),
  }, locale, zone, plan.memory.remove)
}

export function filterPendingPlanBySelection(
  plan: PendingPlan,
  selectedKeys: ReadonlySet<string>,
): PendingPlan {
  const selectedItems: PendingPlanItem[] = []
  const selectedWrites: ProposedWriteCall[] = []
  const snapshots: PendingPlan['snapshots'] = []
  const memoryAdd: string[] = []
  const memoryRemove: MemoryNoteReference[] = []

  for (const item of plan.items) {
    if (!selectedKeys.has(item.key)) continue
    if (item.writeIndex !== undefined) {
      const writeCall = plan.writes[item.writeIndex]
      if (!writeCall) continue
      const nextIndex = selectedWrites.length
      selectedWrites.push(writeCall)
      snapshots.push(plan.snapshots[item.writeIndex]!)
      selectedItems.push({ ...item, writeIndex: nextIndex })
    } else if (item.memoryChange) {
      if (item.memoryChange.op === 'add') memoryAdd.push(item.memoryChange.text)
      else memoryRemove.push(item.memoryChange.note)
      selectedItems.push(item)
    }
  }

  return {
    writes: selectedWrites,
    snapshots,
    memory: { add: memoryAdd, remove: memoryRemove },
    items: selectedItems,
    validationErrors: plan.validationErrors,
    ...summarizePlanCounts(selectedItems),
  }
}

async function undoRowChanges<T extends { id: string }>(
  store: Table<T, string>, before: readonly T[], after: readonly T[], locale: Locale,
) {
  const previous = new Map(before.map(row => [row.id, row]))
  const applied = new Map(after.map(row => [row.id, row]))
  for (const id of new Set([...previous.keys(), ...applied.keys()])) {
    const old = previous.get(id)
    const next = applied.get(id)
    if (deepEqualSyncValue(old, next)) continue
    if (!deepEqualSyncValue(await store.get(id), next)) {
      throw new StorageError('conflict', t('assistant.planUndoConflict', undefined, locale))
    }
    if (old) await store.put(old)
    else await store.delete(id)
  }
}

async function executeWriteCall(
  commands: PlannerCommands,
  call: ProposedWriteCall,
  defaultTimeZone: string,
  stageProjectById: Map<string, string>,
  levelTrackById: Map<string, string>,
): Promise<string | undefined> {
  const args = call.args
  switch (call.name) {
    case 'createTask': {
      const normalized = normalizeCreateInput('createTask', args, defaultTimeZone, stageProjectById)
      return (await commands.createTask(normalized as Parameters<PlannerCommands['createTask']>[0])).id
    }
    case 'editTask':
      await commands.editTask(
        String(args.id),
        normalizeEditChanges('tasks', extractEditChanges(args) ?? {}) as Parameters<PlannerCommands['editTask']>[1],
      )
      break
    case 'moveTask': {
      const sanitized = sanitizeFieldMap(args)
      const stageId = (sanitized.stageId as string | null | undefined) ?? null
      const projectId =
        (sanitized.projectId as string | null | undefined) ??
        (stageId ? (stageProjectById.get(stageId) ?? null) : null)
      await commands.moveTask(
        String(args.id),
        projectId,
        stageId,
        typeof sanitized.order === 'number' ? sanitized.order : undefined,
      )
      break
    }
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
    case 'deletePlacement':
      await commands.deletePlacement(String(args.id))
      break
    case 'completeTask':
      await commands.completeTask(String(args.id))
      break
    case 'restoreTask':
      await commands.restoreTask(String(args.id))
      break
    case 'deleteTask': {
      const existing = await commands.db.entity('tasks').get(String(args.id))
      const hasHistory = Boolean(existing?.completedAt || existing?.completionHistory?.length)
      await commands.deleteTask(
        String(args.id),
        'delete-task',
        args.eraseHistory === true || hasHistory,
      )
      break
    }
    case 'createFolder':
      return (await commands.create('folders', normalizeCreateInput('createFolder', args, defaultTimeZone, stageProjectById) as Inputs['folders'])).id
    case 'editFolder':
      await commands.edit('folders', String(args.id), normalizeEditChanges('folders', extractEditChanges(args) ?? {}) as Partial<Inputs['folders']>)
      break
    case 'deleteFolder':
      if (args.deleteContent === true) {
        await commands.deleteProjectContent('folders', String(args.id), 'delete-content', args.eraseHistory !== false)
      } else {
        await commands.removeContainer('folders', String(args.id))
      }
      break
    case 'createProject':
      return (await commands.create('projects', normalizeCreateInput('createProject', args, defaultTimeZone, stageProjectById) as Inputs['projects'])).id
    case 'editProject':
      await commands.edit('projects', String(args.id), normalizeEditChanges('projects', extractEditChanges(args) ?? {}) as Partial<Inputs['projects']>)
      break
    case 'deleteProject':
      if (args.mode === 'deleteContent' || args.deleteContent === true) {
        await commands.deleteProjectContent('projects', String(args.id), 'delete-content', args.eraseHistory !== false)
      } else {
        await commands.dissolveProject(String(args.id), 'dissolve-project')
      }
      break
    case 'createStage': {
      const normalized = normalizeCreateInput('createStage', args, defaultTimeZone, stageProjectById)
      const created = await commands.create('stages', normalized as Inputs['stages'])
      stageProjectById.set(created.id, created.projectId)
      return created.id
    }
    case 'editStage':
      await commands.edit('stages', String(args.id), normalizeEditChanges('stages', extractEditChanges(args) ?? {}) as Partial<Inputs['stages']>)
      break
    case 'completeStage':
      await commands.completeStage(String(args.id))
      break
    case 'deleteStage':
      if (args.deleteContent === true) {
        await commands.deleteProjectContent('stages', String(args.id), 'delete-content', args.eraseHistory !== false)
      } else {
        await commands.removeContainer('stages', String(args.id))
      }
      break
    case 'createWish':
      return (await commands.create('wishes', normalizeCreateInput('createWish', args, defaultTimeZone, stageProjectById) as Inputs['wishes'])).id
    case 'editWish':
      await commands.edit('wishes', String(args.id), normalizeEditChanges('wishes', extractEditChanges(args) ?? {}) as Partial<Inputs['wishes']>)
      break
    case 'purchaseWish':
      await commands.purchaseWish(String(args.id))
      break
    case 'restoreWish':
      await commands.restoreWish(String(args.id))
      break
    case 'deleteWish':
      await commands.deleteWish(String(args.id), 'delete-wish')
      break
    case 'createWishFolder':
      return (await commands.create('wishFolders', normalizeCreateInput('createWishFolder', args, defaultTimeZone, stageProjectById) as Inputs['wishFolders'])).id
    case 'editWishFolder':
      await commands.edit('wishFolders', String(args.id), normalizeEditChanges('wishFolders', extractEditChanges(args) ?? {}) as Partial<Inputs['wishFolders']>)
      break
    case 'deleteWishFolder':
      await commands.removeContainer('wishFolders', String(args.id))
      break
    case 'createEvent':
      await commands.create('events', normalizeCreateInput('createEvent', args, defaultTimeZone, stageProjectById) as Inputs['events'])
      break
    case 'editEvent':
      await commands.edit('events', String(args.id), normalizeEditChanges('events', extractEditChanges(args) ?? {}) as Partial<Inputs['events']>)
      break
    case 'deleteEvent':
      await commands.deleteEvent(String(args.id), 'delete-event')
      break
    case 'createGoal':
      return (await commands.create('goals', normalizeCreateInput('createGoal', args, defaultTimeZone, stageProjectById) as Inputs['goals'])).id
    case 'editGoal':
      await commands.saveGoal(String(args.id), normalizeEditChanges('goals', extractEditChanges(args) ?? {}) as Parameters<PlannerCommands['saveGoal']>[1])
      break
    case 'completeGoal':
      await commands.completeGoal(String(args.id))
      break
    case 'archiveGoal':
      await commands.archiveGoal(String(args.id))
      break
    case 'deleteGoal':
      await commands.removeContainer('goals', String(args.id))
      break
    case 'assessBalance': {
      const sphereId = String(args.sphereId)
      const currentSphere = await commands.db.entity('spheres').get(sphereId)
      const nextDescription = typeof args.description === 'string' && args.description.trim().length > 0
        ? args.description
        : (currentSphere?.tenDescription ?? '')
      await commands.assessBalance(
        sphereId,
        Number(args.score),
        nextDescription,
        typeof args.comment === 'string' && args.comment.trim() ? args.comment.trim() : undefined,
      )
      break
    }
    case 'deleteBalanceEntry':
      await commands.deleteBalanceEntry(String(args.id))
      break
    case 'createSphere':
      return (await commands.create('spheres', normalizeCreateInput('createSphere', args, defaultTimeZone, stageProjectById) as Inputs['spheres'])).id
    case 'editSphere':
      await commands.edit('spheres', String(args.id), normalizeEditChanges('spheres', extractEditChanges(args) ?? {}) as Partial<Inputs['spheres']>)
      break
    case 'archiveSphere':
      await commands.archiveSphere(
        String(args.id),
        (args.reassignGoalsToSphereId as string | null | undefined) ?? undefined,
      )
      break
    case 'deleteSphere':
      await commands.deleteSphere(String(args.id), 'delete-sphere', args.force !== false)
      break
    case 'createRoutine':
      return (await commands.create('routines', normalizeCreateInput('createRoutine', args, defaultTimeZone, stageProjectById) as Inputs['routines'])).id
    case 'editRoutine':
      await commands.edit('routines', String(args.id), normalizeEditChanges('routines', extractEditChanges(args) ?? {}) as Partial<Inputs['routines']>)
      break
    case 'recordRoutine':
      await commands.recordRoutine(String(args.routineId), String(args.date))
      break
    case 'deleteRoutine':
      await commands.deleteRoutine(String(args.id))
      break
    case 'deleteRoutineMark':
      await commands.undoRoutineMark(String(args.id))
      break
    case 'createShiftTemplate':
      return (await commands.create('shiftTemplates', normalizeCreateInput('createShiftTemplate', args, defaultTimeZone, stageProjectById) as Inputs['shiftTemplates'])).id
    case 'editShiftTemplate':
      await commands.edit('shiftTemplates', String(args.id), normalizeEditChanges('shiftTemplates', extractEditChanges(args) ?? {}) as Partial<Inputs['shiftTemplates']>)
      break
    case 'deleteShiftTemplate':
      await commands.removeContainer('shiftTemplates', String(args.id))
      break
    case 'deleteShift':
      await commands.deleteShift(String(args.id))
      break
    case 'assignShifts':
      await commands.assignShifts(String(args.templateId), asStringArray(args.dates) ?? [])
      break
    case 'eraseShifts':
      await commands.eraseShifts(asStringArray(args.dates) ?? [])
      break
    case 'createLearningTrack': {
      const normalized = normalizeCreateInput('createLearningTrack', args, defaultTimeZone, stageProjectById, levelTrackById)
      if (normalized.order === undefined) {
        const existingTracks = await commands.db.entity('learningTracks').toArray()
        normalized.order = existingTracks.reduce((max, item) => Math.max(max, item.order), -1) + 1
      }
      return (await commands.create('learningTracks', normalized as Inputs['learningTracks'])).id
    }
    case 'editLearningTrack': {
      const existing = await commands.db.entity('learningTracks').get(String(args.id))
      await commands.edit(
        'learningTracks',
        String(args.id),
        normalizeEditChanges('learningTracks', extractEditChanges(args) ?? {}, existing as unknown as Record<string, unknown>) as Partial<Inputs['learningTracks']>,
      )
      break
    }
    case 'deleteLearningTrack':
      await commands.deleteLearningTrack(String(args.id))
      break
    case 'createLearningLevel': {
      const normalized = normalizeCreateInput('createLearningLevel', args, defaultTimeZone, stageProjectById, levelTrackById)
      if (normalized.order === undefined) {
        const existingLevels = await commands.db.entity('learningLevels').where('trackId').equals(String(normalized.trackId)).toArray()
        normalized.order = existingLevels.reduce((max, item) => Math.max(max, item.order), -1) + 1
      }
      const created = await commands.create('learningLevels', normalized as Inputs['learningLevels'])
      levelTrackById.set(created.id, created.trackId)
      return created.id
    }
    case 'editLearningLevel':
      await commands.edit(
        'learningLevels',
        String(args.id),
        normalizeEditChanges('learningLevels', extractEditChanges(args) ?? {}) as Partial<Inputs['learningLevels']>,
      )
      break
    case 'completeLearningLevel':
      await commands.completeLearningLevelOverride(String(args.id))
      break
    case 'deleteLearningLevel':
      await commands.deleteLearningLevel(String(args.id))
      break
    case 'createLearningTopic': {
      const normalized = normalizeCreateInput('createLearningTopic', args, defaultTimeZone, stageProjectById, levelTrackById)
      const created = await commands.appendLearningLevelTopics(String(normalized.levelId), [
        normalized as Parameters<PlannerCommands['appendLearningLevelTopics']>[1][number],
      ])
      const topic = created[0]
      if (topic && typeof normalized.notes === 'string' && normalized.notes.trim()) {
        await commands.updateLearningTopicNotes(topic.id, normalized.notes)
      }
      return topic?.id
    }
    case 'editLearningTopic':
      await commands.updateLearningTopicContent(
        String(args.id),
        normalizeEditChanges('learningTopics', extractEditChanges(args) ?? {}) as Partial<Inputs['learningTopics']>,
      )
      break
    case 'addLearningTopicItems': {
      const topicId = String(args.topicId)
      const existing = await commands.db.entity('learningTopics').get(topicId)
      if (!existing) throw new Error(t('assistant.planInvalidNotFound', { action: call.name }, getLocale()))
      const newTheory = Array.isArray(args.theoryResources) ? args.theoryResources.map(normalizeLearningResource).filter(Boolean) : []
      const newPractice = Array.isArray(args.practiceItems) ? args.practiceItems.map(normalizeLearningPractice).filter(Boolean) : []
      const newTests = Array.isArray(args.externalTests) ? args.externalTests.map(normalizeLearningExternalTest).filter(Boolean) : []
      const patch: Partial<Inputs['learningTopics']> = {}
      if (newTheory.length > 0) {
        patch.theoryResources = [...existing.theoryResources, ...newTheory] as Inputs['learningTopics']['theoryResources']
      }
      if (newPractice.length > 0) {
        patch.practiceItems = [...existing.practiceItems, ...newPractice] as Inputs['learningTopics']['practiceItems']
      }
      if (newTests.length > 0) {
        patch.externalTests = [...existing.externalTests, ...newTests] as Inputs['learningTopics']['externalTests']
      }
      await commands.updateLearningTopicContent(topicId, patch)
      break
    }
    case 'completeLearningTopic':
      await commands.completeLearningTopicManually(String(args.id), { force: true })
      break
    case 'reopenLearningTopic':
      await commands.reopenLearningTopic(String(args.id))
      break
    case 'markLearningTopicReviewed':
      await commands.markLearningTopicReviewed(String(args.id))
      break
    case 'deleteLearningTopic':
      await commands.deleteLearningTopic(String(args.id))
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
  defaultTimeZone?: string
  onShowUndo?: (toast: { message: string; onUndo: () => Promise<void> }) => void
}): Promise<ApplyPlanResult> {
  const { db, commands, plan } = options
  const locale = options.locale ?? getLocale()
  const defaultTimeZone = options.defaultTimeZone ?? 'UTC'

  const writes = expandWriteCalls(plan.writes)
  const planSummary = plan.items
    .map(item => item.label)
    .slice(0, 3)
    .join('; ')
    .slice(0, 480)
  const preErrors = await validatePendingPlan(db, writes, locale, defaultTimeZone)
  if (preErrors.length > 0) {
    return {
      ok: false,
      errors: preErrors,
      planSummary: '',
      appliedWrites: 0,
      memoryChanges: { added: [], removed: [] },
    }
  }

  const hasMemory = plan.memory.add.length > 0 || plan.memory.remove.length > 0
  let applied
  let stalePreview = false
  let activeStep: { index: number; label: string } | null = null
  try {
    applied = await commands.runAtomic(async () => {
      const before = writes.length ? await readDataset(db) : null
      if (before && !deepEqualSyncValue(plan.snapshots, planSnapshots(before, writes))) {
        stalePreview = true
        throw new StorageError('conflict', t('assistant.planStale', undefined, locale))
      }
      const stageProjectById = new Map((before?.stages ?? []).map(s => [s.id, s.projectId]))
      const levelTrackById = new Map((before?.learningLevels ?? []).map(l => [l.id, l.trackId]))
      const aliases: PlanReferences = new Map()
      for (let idx = 0; idx < writes.length; idx += 1) {
        const proposed = writes[idx]!
        activeStep = { index: idx, label: stepLabelForCall(proposed) }
        const alias = readPlanAlias(proposed, aliases, locale)
        const call = resolvePlanReferences(proposed, aliases, locale)
        const id = await executeWriteCall(commands, call, defaultTimeZone, stageProjectById, levelTrackById)
        const table = missionCreates[call.name]
        if (alias && id && table) {
          aliases.set(alias, { id, table, title: aliasLabelForCreate(call.name, call.args) })
        }
      }
      activeStep = null
      const notesBefore = hasMemory ? await listMemoryNotes(db) : []
      const memoryChanges = await applyMemoryProposal(db, plan.memory)
      const notesAfter = hasMemory ? await listMemoryNotes(db) : []
      return { before, after: before ? await readDataset(db) : null, notesBefore, notesAfter, memoryChanges }
    })
  } catch (error) {
    return {
      ok: false,
      ...(stalePreview ? { stalePreview: true } : {}),
      errors: [formatPlanExecutionError(error, activeStep, locale)],
      planSummary: '',
      appliedWrites: 0,
      memoryChanges: { added: [], removed: [] },
    }
  }

  const { before, after, notesBefore, notesAfter, memoryChanges } = applied
  const count = writes.length + memoryChanges.added.length + memoryChanges.removed.length
  if (count > 0) {
    const undoMessage = t('assistant.planAppliedUndo', { count }, locale)
    const undoFn = async () => {
      await commands.runAtomic(async () => {
        if (hasMemory) {
          await undoRowChanges(db.assistantMemory, notesBefore, notesAfter, locale)
          if (notesBefore.length > notesAfter.length && (await listMemoryNotes(db)).length > MEMORY_NOTES_MAX) {
            throw new StorageError('conflict', t('assistant.planUndoConflict', undefined, locale))
          }
        }
        if (before && after) {
          for (const table of tableNames) {
            await undoRowChanges(db.entity(table), before[table], after[table], locale)
          }
        }
      })
    }
    // The transaction has committed. A notification failure must never trigger a second approval.
    try {
      const showUndo = options.onShowUndo ?? showUndoToast
      showUndo({ message: undoMessage, onUndo: undoFn })
    } catch (error) {
      console.warn('Could not show the assistant undo notification', error)
    }
  }

  return {
    ok: true,
    errors: [],
    planSummary,
    appliedWrites: writes.length,
    memoryChanges,
  }
}
