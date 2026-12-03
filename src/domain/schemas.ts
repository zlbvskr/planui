import { z } from 'zod'
import { Temporal } from '@js-temporal/polyfill'
import { dayBounds, durationMinutes, instantCompare, isTimeZone, localDate } from '../time/intervals'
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
export const BalanceAssessmentSchema = z.strictObject({ ...base, sphereId: UUID, score: z.number().int().min(1).max(10), assessedAt: Instant, localDate: DateOnly, timeZone: TimeZone, tenDescriptionSnapshot: z.string(), sphereNameSnapshot: Title }).refine(v => safeCheck(() => localDate(v.assessedAt, v.timeZone) === v.localDate), { error: () => t('schema.assessmentDateMismatch') })
export const GoalSchema = z.strictObject({ ...base, ...content, ...deadline, title: Title, sphereId: UUID, folderId: nullableId, startDate: DateOnly, completedAt: nullableInstant, archivedAt: nullableInstant }).refine(v => !v.deadline || v.deadline >= v.startDate, { error: () => t('schema.deadlineBeforeStart') }).refine(v => !v.folderId || v.measure === null, { error: () => t('schema.linkedGoalMeasureFromFolder') })
export const FolderSchema = z.strictObject({ ...base, ...content, ...deadline, title: Title, color: Color })
export const ProjectSchema = z.strictObject({ ...base, ...content, ...deadline, ...progress, title: Title, folderId: nullableId, archivedAt: nullableInstant })
export const StageSchema = z.strictObject({ ...base, ...content, ...deadline, ...progress, title: Title, projectId: UUID, number: z.number().int().positive().nullable().default(null) })
export const TaskSchema = z.strictObject({
  ...base, ...content, ...deadline, title: Title, projectId: nullableId, stageId: nullableId, isReady: z.boolean().default(false),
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
export const ShiftTemplateSchema = z.strictObject({ ...base, order: z.number().int().default(0), label: Title, startTime: Time, endTime: Time, endDayOffset: z.union([z.literal(0), z.literal(1)]), color: Color })
  .refine(v => v.endDayOffset === 0 ? v.endTime > v.startTime : v.endTime <= v.startTime, { error: () => t('schema.shiftDurationRange') })
export const ShiftAssignmentSchema = z.strictObject({ ...base, ...content, templateId: nullableId, startDate: DateOnly, ...intervalFields, label: Title, color: Color })
  .refine(v => safeCheck(() => instantCompare(v.startInstant, v.endInstant) < 0 && localDate(v.startInstant, v.timeZone) === v.startDate), { error: () => t('schema.invalidShiftInterval') })
  .refine(v => safeCheck(() => Temporal.Instant.from(v.startInstant).toZonedDateTimeISO(v.timeZone).add({ days: 1 }).epochNanoseconds >= Temporal.Instant.from(v.endInstant).epochNanoseconds), { error: () => t('schema.shiftOverDay') })
export const EventSchema = z.strictObject({ ...base, ...content, title: Title, date: DateOnly, timeZone: TimeZone, color: Color, timing: z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('allDay') }), z.strictObject({ kind: z.literal('timed'), startInstant: Instant, endInstant: Instant })]) })
  .refine(v => safeCheck(() => {
    if (v.timing.kind === 'allDay') return true
    const bounds = dayBounds(v.date, v.timeZone)
    return instantCompare(v.timing.startInstant, v.timing.endInstant) < 0 && instantCompare(v.timing.startInstant, bounds.startInstant) >= 0 && instantCompare(v.timing.endInstant, bounds.endInstant) <= 0
  }), { error: () => t('schema.eventSingleLocalDate') })
const WishMoneySchema = z.strictObject({ amount: z.string().regex(/^(0|[1-9]\d*)(\.\d{1,2})?$/), currency: z.string().regex(/^[A-Z]{3}$/) })
export const WishFolderSchema = z.strictObject({ ...base, ...content, title: Title })
export const WishSchema = z.strictObject({ ...base, ...content, title: Title, wishFolderId: nullableId, price: WishMoneySchema.nullable().default(null), saved: WishMoneySchema.nullable().default(null), purchasedAt: nullableInstant })
export const planningSettings = { defaultDurationMinutes:z.number().int().positive().max(10080).default(30), timeStepMinutes:z.number().int().min(1).max(60).default(15) }
export const userPreferenceSettings = {
  theme: z.enum(['system', 'light', 'dark']).default('system'),
  weekStart: z.enum(['monday', 'sunday', 'saturday']).default('monday'),
  timeFormat: z.enum(['24h', '12h']).default('24h'),
  currency: z.enum(['UAH', 'USD', 'EUR', 'GBP', 'PLN']).default('UAH'),
}
export const AppSettingsSchema = z.strictObject({ ...base, singleton: z.literal('app'), plannerTimeZone: TimeZone, ...planningSettings, ...userPreferenceSettings, language: z.enum(['uk', 'en']).optional() })
export const schemas = { spheres: LifeAreaSchema, balanceEntries: BalanceAssessmentSchema, goals: GoalSchema, folders: FolderSchema, projects: ProjectSchema, stages: StageSchema, tasks: TaskSchema, taskPlacements: TaskPlacementSchema, shiftTemplates: ShiftTemplateSchema, shifts: ShiftAssignmentSchema, events: EventSchema, wishFolders: WishFolderSchema, wishes: WishSchema, settings: AppSettingsSchema }
export const tableNames = Object.keys(schemas) as (keyof typeof schemas)[]
