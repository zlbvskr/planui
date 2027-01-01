import { z } from 'zod'
import { Temporal } from '@js-temporal/polyfill'
import { durationMinutes, instantCompare, isTimeZone, localDate } from '../time/intervals'
import { t } from '../i18n'

const valid = (fn: () => unknown) => { try { fn(); return true } catch { return false } }
const safeCheck = (fn: () => boolean) => { try { return fn() } catch { return false } }
export const UUID = z.uuid()
export const DateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s => valid(() => Temporal.PlainDate.from(s)), { error: () => t('schema.invalidDate') })
export const Instant = z.string().refine(s => valid(() => Temporal.Instant.from(s)), { error: () => t('schema.invalidInstant') }).transform(s => Temporal.Instant.from(s).toString({ fractionalSecondDigits: 9 }))
export const TimeZone = z.string().refine(isTimeZone, { error: () => t('schema.invalidTimeZone') })
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const Title = z.string().trim().min(1).max(1000)
const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const nullableId = UUID.nullable().default(null)
const nullableInstant = Instant.nullable().default(null)
const dependencyIds = z.array(UUID).optional()
const missionDate = DateOnly.nullable().optional()
const missionCondition = z.string().trim().min(1).max(280).nullable().optional()
const missionGate = { unlockAt: missionDate, waitingOn: missionCondition }
export const MeasureSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('numeric'), unit: Title, current: z.number().finite(), target: z.number().finite().positive().nullable() }),
  z.strictObject({ kind: z.literal('boolean'), current: z.boolean() }),
])
const base = { id: UUID, createdAt: Instant, updatedAt: Instant, schemaVersion: z.literal(1).default(1) }
const content = { measure: MeasureSchema.nullable().default(null), order: z.number().int().default(0) }
const deadline = { deadline: DateOnly.nullable().default(null) }
const progress = { progressMode: z.enum(['none', 'tasks', 'measure']).default('none') }
const CompletionContext = z.strictObject({ projectName: z.string().nullable(), stageName: z.string().nullable(), folderName: z.string().nullable() })
export const LifeAreaSchema = z.strictObject({ ...base, ...content, name: Title, color: Color, tenDescription: z.string().default(''), archivedAt: nullableInstant })
export const BalanceAssessmentSchema = z.strictObject({ ...base, sphereId: UUID, score: z.number().int().min(1).max(10), comment: z.string().trim().max(280).optional(), assessedAt: Instant, localDate: DateOnly, timeZone: TimeZone, tenDescriptionSnapshot: z.string(), sphereNameSnapshot: Title }).refine(v => safeCheck(() => localDate(v.assessedAt, v.timeZone) === v.localDate), { error: () => t('schema.assessmentDateMismatch') })
export const GOAL_CURRENCIES = ['UAH', 'USD', 'EUR'] as const
export const MAX_MONEY_MINOR = 999_999_999_999_999
const MinorAmount = z.number().int().min(0).max(MAX_MONEY_MINOR)
const FinanceSchema = z.strictObject({
  currentAmount: MinorAmount,
  targetAmount: MinorAmount.min(1),
  currency: z.enum(GOAL_CURRENCIES),
})
export const GOAL_HORIZONS = ['operational', 'vector'] as const
export const GoalSchema = z.strictObject({ ...base, ...content, ...deadline, title: Title, sphereId: UUID, folderId: nullableId, projectId: nullableId, folderActiveOnly: z.boolean().default(false), finance: FinanceSchema.nullable().default(null), startDate: DateOnly, completedAt: nullableInstant, archivedAt: nullableInstant, horizon: z.enum(GOAL_HORIZONS).optional() })
  .extend({ linkedProjectIds: z.array(UUID).optional() })
  .refine(v => !v.linkedProjectIds || new Set(v.linkedProjectIds).size === v.linkedProjectIds.length, { error: () => t('goals.invalidSource') })
  .refine(v => !v.deadline || v.deadline >= v.startDate, { error: () => t('schema.deadlineBeforeStart') })
  .refine(v => [v.folderId, v.projectId, v.finance, v.measure].filter(Boolean).length <= 1 && (!v.folderActiveOnly || !!v.folderId), { error: () => t('goals.invalidSource') })
export const FolderSchema = z.strictObject({ ...base, ...content, ...deadline, title: Title, color: Color, sphereId: UUID.nullable().optional() })
export const PROJECT_STATUSES = ['active', 'scheduled', 'queued', 'inactive', 'completed'] as const
export const PROJECT_LIFECYCLES = ['active', 'limited', 'queued', 'frozen', 'completed', 'archived'] as const
export const BLOCKER_ENTITY_KINDS = ['goals', 'projects', 'tasks'] as const
export const ProjectBlockerRefSchema = z.strictObject({
  kind: z.enum(BLOCKER_ENTITY_KINDS),
  id: UUID,
})
export const ProjectSchema = z.strictObject({
  ...base, ...content, ...deadline, ...progress, title: Title, folderId: nullableId,
  budgetGoalId: nullableId,
  status: z.enum(PROJECT_STATUSES).default('active'),
  startDate: DateOnly.nullable().default(null),
  priority: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(2),
  blocker: z.string().trim().max(280).nullable().default(null),
  blockerRef: ProjectBlockerRefSchema.nullable().default(null),
  lifecycle: z.enum(PROJECT_LIFECYCLES).optional(),
  dependsOnProjectIds: dependencyIds,
  dependsOnStageIds: dependencyIds,
  ...missionGate,
  gateLabel: missionCondition,
})
  .refine(p => p.status !== 'scheduled' || p.startDate !== null, { error: () => t('projects.futureStartRequired') })
  .refine(p => !(p.blockerRef?.kind === 'projects' && p.blockerRef.id === p.id), { error: () => t('projects.blockerSelfError') })
export const STAGE_EXECUTION_MODES = ['parallel', 'sequential'] as const
export const StageSchema = z.strictObject({
  ...base, ...content, ...deadline, ...progress, title: Title, projectId: UUID,
  number: z.number().int().positive().nullable().default(null),
  executionMode: z.enum(STAGE_EXECUTION_MODES).optional(),
  completedAt: Instant.nullable().optional(), dependsOnStageIds: dependencyIds, ...missionGate,
})
export const TASK_ENERGIES = ['low', 'medium', 'high'] as const
export const TASK_STEP_SIZES = ['quick', 'normal', 'deep'] as const
export const TaskSubtaskSchema = z.strictObject({
  id: UUID,
  title: Title,
  done: z.boolean().default(false),
})
export const TaskSchema = z.strictObject({
  ...base, ...content, ...deadline, title: Title, projectId: nullableId, stageId: nullableId, isReady: z.boolean().default(false), energy: z.enum(TASK_ENERGIES).nullable().optional(),
  listOrder: z.number().int().nullable().optional(),
  listFolderId: UUID.nullable().optional(),
  dependsOnTaskIds: dependencyIds, ...missionGate, followUpAt: missionDate,
  blockedByWishId: UUID.nullable().optional(),
  context: z.string().trim().min(1).max(64).nullable().optional(),
  stepSize: z.enum(TASK_STEP_SIZES).nullable().optional(),
  subtasks: z.array(TaskSubtaskSchema).default([]),
  state: z.enum(['open', 'completed']).default('open'), readyState: z.enum(['ready', 'waiting', 'completed']).default('waiting'),
  defaultDurationMinutes: z.number().int().positive().default(30), completedAt: nullableInstant,
  completionContext: CompletionContext.nullable().default(null),
  completionHistory: z.array(z.strictObject({ completedAt: Instant, restoredAt: Instant, context: CompletionContext })).default([]),
}).refine(v => !v.stageId || !!v.projectId, { error: () => t('schema.stageRequiresProject') }).refine(v => (v.state === 'completed') === (v.completedAt !== null), { error: () => t('schema.taskStateMismatch') })
  .refine(v => v.readyState === (v.completedAt ? 'completed' : v.isReady ? 'ready' : 'waiting'), { error: () => t('schema.invalidReadyIndex') })
  .refine(v => (v.completedAt !== null) === (v.completionContext !== null), { error: () => t('schema.completionSnapshotRequired') })
  .refine(v => v.completionHistory.every(h => safeCheck(() => instantCompare(h.restoredAt, h.completedAt) >= 0)), { error: () => t('schema.invalidRestoreHistory') })
export const intervalFields = { startInstant: Instant, endInstant: Instant, timeZone: TimeZone }
export const TaskPlacementSchema = z.strictObject({ ...base, taskId: UUID, ...intervalFields, durationMinutes: z.number().positive(), date: DateOnly, activeTaskId: nullableId, endedAt: nullableInstant, endReason: z.enum(['unscheduled', 'completed']).nullable().default(null) })
  .refine(v => safeCheck(() => instantCompare(v.startInstant, v.endInstant) < 0 && durationMinutes(v) === v.durationMinutes), { error: () => t('schema.invalidDuration') })
  .refine(v => safeCheck(() => localDate(v.startInstant, v.timeZone) === v.date), { error: () => t('schema.invalidPlacementDate') })
  .refine(v => v.activeTaskId === (v.endedAt === null ? v.taskId : null) && ((v.endedAt === null) === (v.endReason === null)), { error: () => t('schema.invalidActiveIndex') })
export const ShiftTemplateSchema = z.strictObject({ ...base, order: z.number().int().default(0), label: Title, kind: z.enum(['shift', 'dayMark']).optional(), startTime: Time, endTime: Time, endDayOffset: z.union([z.literal(0), z.literal(1)]), color: Color })
  .refine(v => v.kind === 'dayMark' || (v.endDayOffset === 0 ? v.endTime > v.startTime : v.endTime <= v.startTime), { error: () => t('schema.shiftDurationRange') })
export const ShiftAssignmentSchema = z.strictObject({ ...base, ...content, templateId: nullableId, startDate: DateOnly, kind: z.enum(['shift', 'dayMark']).optional(), ...intervalFields, label: Title, color: Color })
  .refine(v => safeCheck(() => instantCompare(v.startInstant, v.endInstant) < 0 && localDate(v.startInstant, v.timeZone) === v.startDate), { error: () => t('schema.invalidShiftInterval') })
  .refine(v => safeCheck(() => Temporal.Instant.from(v.startInstant).toZonedDateTimeISO(v.timeZone).add({ days: 1 }).epochNanoseconds >= Temporal.Instant.from(v.endInstant).epochNanoseconds), { error: () => t('schema.shiftOverDay') })
const SeriesChoice = z.enum(['earlier', 'later']).default('earlier')
const RecurrenceSchema = z.strictObject({
  everyWeeks: z.number().int().positive(),
  // Zero-based positions in this series. Moving the series keeps its exceptions.
  skipped: z.array(z.number().int().nonnegative()).optional(),
  untilDate: DateOnly.nullable().default(null),
  startChoice: SeriesChoice,
  endChoice: SeriesChoice,
})
export const EventSchema = z.strictObject({ ...base, ...content, title: Title, date: DateOnly, timeZone: TimeZone, color: Color, recurrence: RecurrenceSchema.nullable().default(null), timing: z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('allDay'), busy: z.boolean().optional() }), z.strictObject({ kind: z.literal('timed'), startInstant: Instant, endInstant: Instant, endDayOffset: z.union([z.literal(0), z.literal(1)]).optional() })]) })
  .refine(v => safeCheck(() => {
    if (v.timing.kind === 'allDay') return true
    const next = Temporal.PlainDate.from(v.date).add({ days: 1 }).toString()
    const endDate = localDate(v.timing.endInstant, v.timeZone)
    const endDayOffset = endDate === next ? 1 : 0
    return instantCompare(v.timing.startInstant, v.timing.endInstant) < 0 &&
      localDate(v.timing.startInstant, v.timeZone) === v.date &&
      (endDate === v.date || endDate === next) &&
      (v.timing.endDayOffset === undefined || v.timing.endDayOffset === endDayOffset)
  }), { error: () => t('schema.eventEndDate') })
  .refine(event => !event.recurrence?.untilDate || event.recurrence.untilDate >= event.date, { error: () => t('event.recurrenceEndInvalid') })
const WishMoneySchema = z.strictObject({ amount: z.string().regex(/^(0|[1-9]\d*)(\.\d{1,2})?$/), currency: z.string().regex(/^[A-Z]{3}$/) })
export const WishFolderSchema = z.strictObject({ ...base, ...content, title: Title, parentFolderId: nullableId })
export const WISH_KINDS = ['purchase', 'obligation', 'leisure'] as const
export const WISH_URGENCIES = ['timely', 'seasonal', 'flexible', 'longTerm'] as const
export const ACTIVE_WISH_URGENCIES = ['timely', 'flexible', 'longTerm'] as const
export const WISH_SEASONS = ['winter', 'warm', 'any'] as const
export const WishSchema = z.strictObject({
  ...base, ...content, title: Title, wishFolderId: nullableId,
  kind: z.enum(WISH_KINDS).default('purchase'), urgency: z.enum(WISH_URGENCIES).default('flexible'),
  currency: WishMoneySchema.shape.currency.default('UAH'),
  price: WishMoneySchema.nullable().default(null), saved: WishMoneySchema.nullable().default(null),
  ...deadline, tags: z.array(Title.max(40)).max(20).default([]),
  blockedByProjectId: nullableId, unlocksProjectId: nullableId, purchasedAt: nullableInstant,
  blockedByStageId: UUID.nullable().optional(), unlockAt: missionDate, seasonTag: z.enum(WISH_SEASONS).nullable().optional(),
}).refine(wish => !wish.blockedByProjectId || wish.blockedByProjectId !== wish.unlocksProjectId, { error: () => t('wishes.cyclicLink') })
  .refine(wish => !wish.price || wish.price.currency === wish.currency, { error: () => t('wishes.errorInvalidCurrency') })
  .refine(wish => (wish.kind === 'obligation' ? wish.price !== null : wish.deadline === null) &&
    (wish.kind === 'leisure' ? wish.saved === null : wish.tags.length === 0), { error: () => t('wishes.invalidKindFields') })
export const RoutineSchema = z.strictObject({
  ...base, title: Title, kind: z.enum(['daily', 'weekly']),
  weeklyTarget: z.number().int().positive().nullable().default(null),
}).refine(routine => (routine.kind === 'weekly') === (routine.weeklyTarget !== null), { error: () => t('routines.invalidTarget') })
export const RoutineMarkSchema = z.strictObject({ ...base, routineId: UUID, date: DateOnly })
export const planningSettings = { defaultDurationMinutes:z.number().int().positive().max(10080).default(30), timeStepMinutes:z.number().int().min(1).max(60).default(15) }
export const userPreferenceSettings = {
  theme: z.enum(['system', 'light', 'dark']).default('system'),
  weekStart: z.enum(['monday', 'sunday', 'saturday']).default('monday'),
  timeFormat: z.enum(['24h', '12h']).default('24h'),
  currency: z.enum(['UAH', 'USD', 'EUR', 'GBP', 'PLN']).default('UAH'),
}
export const MASLOW_LEVELS = ['selfActualization', 'esteem', 'belonging', 'safety', 'physiological'] as const
export const ListNoteSchema = z.strictObject({ id: UUID, text: z.string().trim().min(1).max(4000) })
export const AppSettingsSchema = z.strictObject({
  ...base,
  singleton: z.literal('app'),
  plannerTimeZone: TimeZone,
  ...planningSettings,
  ...userPreferenceSettings,
  language: z.enum(['uk', 'en']).optional(),
  maslowScores: z.partialRecord(z.enum(MASLOW_LEVELS), z.number().int().min(1).max(10)).optional(),
  listNotes: z.array(ListNoteSchema).optional(),
})
export const LEARNING_TRACK_STATUSES = ['active', 'paused', 'completed', 'archived'] as const
export const LEARNING_FORMAT_TAGS = ['noDryTheory', 'video', 'interactive', 'practiceFirst', 'microLessons', 'gamified', 'audioPodcast', 'visualSchemes'] as const
export const LEARNING_RESOURCE_KINDS = ['youtube', 'site', 'interactive', 'article', 'podcast', 'tool'] as const
export const LEARNING_PRACTICE_KINDS = ['exercise', 'external', 'miniProject', 'recall'] as const
export const SafeHttpUrl = z.string().trim().max(2000).refine(
  v => /^https?:\/\/[^\s]+$/i.test(v),
  { error: () => t('learning.invalidUrl') },
)
export const LearningProfileSchema = z.strictObject({
  goal: z.string().trim().max(600).default(''),
  currentLevel: z.string().trim().max(300).default(''),
  preferredFormats: z.array(z.enum(LEARNING_FORMAT_TAGS)).max(8).default([]),
  avoidNotes: z.string().trim().max(2000).default(''),
  weeklyHours: z.number().finite().positive().max(100).nullable().default(null),
  sessionMinutes: z.number().int().min(10).max(180).nullable().optional(),
  methodologySummary: z.string().trim().max(4000).default(''),
})
export const LearningTrackSchema = z.strictObject({
  ...base,
  title: Title,
  folderId: nullableId,
  goalId: UUID.nullable().optional(),
  routineId: UUID.nullable().optional(),
  description: z.string().trim().max(2000).default(''),
  status: z.enum(LEARNING_TRACK_STATUSES).default('active'),
  order: z.number().int().default(0),
  profile: LearningProfileSchema.default({
    goal: '',
    currentLevel: '',
    preferredFormats: [],
    avoidNotes: '',
    weeklyHours: null,
    methodologySummary: '',
  }),
  completedAt: nullableInstant,
})
export const LearningLevelSchema = z.strictObject({
  ...base,
  trackId: UUID,
  code: z.string().trim().max(32).nullable().default(null),
  title: Title,
  summary: z.string().trim().max(1200).default(''),
  outcome: z.string().trim().max(800).default(''),
  order: z.number().int().default(0),
  estimatedHours: z.number().finite().nonnegative().max(10000).nullable().default(null),
  completedAt: nullableInstant,
})
export const LearningResourceSchema = z.strictObject({
  id: UUID,
  title: Title,
  kind: z.enum(LEARNING_RESOURCE_KINDS),
  url: SafeHttpUrl.nullable().default(null),
  searchQuery: z.string().trim().max(300).default(''),
  durationLabel: z.string().trim().max(60).default(''),
  whyRecommended: z.string().trim().max(500).default(''),
  activePrompt: z.string().trim().max(500).default(''),
  completed: z.boolean().default(false),
})
export const LearningPracticeItemSchema = z.strictObject({
  id: UUID,
  title: Title,
  kind: z.enum(LEARNING_PRACTICE_KINDS),
  instructions: z.string().trim().max(1200).default(''),
  url: SafeHttpUrl.nullable().default(null),
  searchQuery: z.string().trim().max(300).default(''),
  completed: z.boolean().default(false),
})
export const LearningExternalTestSchema = z.strictObject({
  id: UUID,
  title: Title,
  url: SafeHttpUrl.nullable().default(null),
  searchQuery: z.string().trim().max(300).default(''),
  description: z.string().trim().max(500).default(''),
  passed: z.boolean().default(false),
  scoreNote: z.string().trim().max(120).default(''),
})
export const LearningQuizQuestionSchema = z.strictObject({
  id: UUID,
  prompt: z.string().trim().min(1).max(1000),
  options: z.array(z.string().trim().min(1).max(400)).min(2).max(6),
  correctIndex: z.number().int().min(0).max(5),
  explanation: z.string().trim().max(1000).default(''),
}).refine(q => q.correctIndex < q.options.length, { error: () => t('learning.invalidQuizAnswer') })
export const LearningQuizSchema = z.strictObject({
  passScorePercent: z.number().int().min(50).max(100).default(80),
  questions: z.array(LearningQuizQuestionSchema).max(20).default([]),
  bestScorePercent: z.number().int().min(0).max(100).nullable().default(null),
  lastScorePercent: z.number().int().min(0).max(100).nullable().default(null),
  attemptsCount: z.number().int().min(0).default(0),
  passedAt: nullableInstant,
})
export const LearningTopicSchema = z.strictObject({
  ...base,
  trackId: UUID,
  levelId: UUID,
  order: z.number().int().default(0),
  title: Title,
  summary: z.string().trim().max(1500).default(''),
  whyItMatters: z.string().trim().max(600).default(''),
  methodologyTip: z.string().trim().max(600).default(''),
  estimatedMinutes: z.number().int().positive().max(10080).default(45),
  theoryResources: z.array(LearningResourceSchema).max(20).default([]),
  practiceItems: z.array(LearningPracticeItemSchema).max(20).default([]),
  externalTests: z.array(LearningExternalTestSchema).max(10).default([]),
  quiz: LearningQuizSchema.nullable().default(null),
  notes: z.string().max(8000).default(''),
  completedAt: nullableInstant,
  reviewStage: z.number().int().min(0).max(10).default(0),
  nextReviewAt: DateOnly.nullable().default(null),
  lastReviewedAt: nullableInstant,
})
export const schemas = { spheres: LifeAreaSchema, balanceEntries: BalanceAssessmentSchema, goals: GoalSchema, folders: FolderSchema, projects: ProjectSchema, stages: StageSchema, tasks: TaskSchema, taskPlacements: TaskPlacementSchema, shiftTemplates: ShiftTemplateSchema, shifts: ShiftAssignmentSchema, events: EventSchema, wishFolders: WishFolderSchema, wishes: WishSchema, routines: RoutineSchema, routineMarks: RoutineMarkSchema, settings: AppSettingsSchema, learningTracks: LearningTrackSchema, learningLevels: LearningLevelSchema, learningTopics: LearningTopicSchema }
export const tableNames = Object.keys(schemas) as (keyof typeof schemas)[]
