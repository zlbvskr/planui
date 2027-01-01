import { z } from 'zod'
import type { PlannerDatabase } from '../data/database'
import { DOMAIN_DATABASE_VERSION } from '../data/database'
import { readDataset } from '../data/repository'
import { storageError, StorageError } from '../data/errors'
import {
  assertMatchingRevision,
  formatRestoreRevision,
  getDbClientId,
  getDbLifecycleState,
  recordDbRestore,
  syncDbSessionEpoch,
  withDbWriteLock,
} from '../data/coordination'
import { ASSISTANT_TABLE_NAMES, assistantSchemas } from '../data/assistant-schema'
import { makeSyncId, makeSyncKey, notifySyncDirty, runWithoutTracking, type SyncRow, type SyncTableName } from '../data/sync-tracking'
import { validateDataset } from '../domain/integrity'
import { Instant, tableNames } from '../domain/schemas'
import type { Dataset } from '../domain/types'
import { MEASURE_TABLES, migrateMeasureCurrencyUnit, migrateProjectStatus, migrateWishFields } from '../data/migrations'
import { now } from '../time/intervals'
import { t } from '../i18n'

export const BACKUP_FORMAT = 'planui' as const
export const LEGACY_BACKUP_FORMATS = ['personal-planner', 'planner-pwa'] as const
export type BackupFormat = typeof BACKUP_FORMAT | (typeof LEGACY_BACKUP_FORMATS)[number]
export const BACKUP_VERSION = 1 as const
export const BACKUP_SCHEMA_VERSION = 1 as const
export const APP_VERSION = '0.1.0'
export const MAX_BACKUP_BYTES = 64 * 1024 * 1024

const assistantBackupSchema = z.strictObject({
  assistantThreads: z.array(assistantSchemas.assistantThreads),
  assistantMessages: z.array(assistantSchemas.assistantMessages),
  assistantMemory: z.array(assistantSchemas.assistantMemory),
}).refine(groups => ASSISTANT_TABLE_NAMES.every(table => {
  const ids = groups[table].map(row => row.id)
  return new Set(ids).size === ids.length
}))

export type AssistantBackup = z.infer<typeof assistantBackupSchema>

export async function readAssistantBackup(db: PlannerDatabase): Promise<AssistantBackup> {
  const [assistantThreads, assistantMessages, assistantMemory] = await Promise.all([
    db.assistantThreads.toArray(), db.assistantMessages.toArray(), db.assistantMemory.toArray(),
  ])
  return { assistantThreads, assistantMessages, assistantMemory }
}
export const SUPPORTED_DATABASE_VERSIONS = [1, 2, 3, 4, 5, DOMAIN_DATABASE_VERSION] as const

const ACCEPTED_BACKUP_FORMATS: readonly BackupFormat[] = [BACKUP_FORMAT, ...LEGACY_BACKUP_FORMATS]

const rawEnvelopeSchema = z.strictObject({
  format: z.enum([BACKUP_FORMAT, ...LEGACY_BACKUP_FORMATS]),
  version: z.number().int().optional(),
  schemaVersion: z.number().int().optional(),
  databaseVersion: z.number().int(),
  appVersion: z.string().trim().min(1).max(64).optional(),
  exportedAt: Instant,
  data: z.unknown(),
  assistant: assistantBackupSchema.optional(),
})

export type ParsedBackup = {
  format: BackupFormat
  version: typeof BACKUP_VERSION
  schemaVersion: typeof BACKUP_SCHEMA_VERSION
  databaseVersion: typeof DOMAIN_DATABASE_VERSION
  appVersion?: string
  exportedAt: string
  data: Dataset
  assistant?: AssistantBackup
}

export type DatasetSummary = {
  totalRecords: number
  plannerTimeZone: string
  tasks: number
  completedTasks: number
  taskPlacements: number
  folders: number
  projects: number
  archivedProjects: number
  stages: number
  goals: number
  spheres: number
  archivedSpheres: number
  balanceEntries: number
  shiftTemplates: number
  shifts: number
  events: number
  wishFolders: number
  wishes: number
  learningTracks: number
  learningLevels: number
  learningTopics: number
}

export type BackupInspection = {
  backup: ParsedBackup
  sourceDatabaseVersion: number
  summary: DatasetSummary
}

export type RestoreContext = {
  expectedRevision: string
  expectedAssistantRevision?: string
  currentSummary: DatasetSummary
}

export function assertBackupByteSize(byteLength: number) {
  if (byteLength > MAX_BACKUP_BYTES) {
    throw new StorageError('validation', t('backup.tooLarge'))
  }
}

function parseRawJson(json: string): unknown {
  if (typeof json !== 'string' || json.trim().length === 0) {
    throw new StorageError('validation', t('backup.empty'))
  }
  assertBackupByteSize(new TextEncoder().encode(json).byteLength)
  try {
    return JSON.parse(json)
  } catch (error) {
    throw new StorageError('validation', t('backup.invalidJson'), error)
  }
}

function assertSupportedVersions(parsed: z.infer<typeof rawEnvelopeSchema>) {
  const effectiveVersion = parsed.schemaVersion ?? parsed.version
  if (effectiveVersion === undefined) {
    throw new StorageError('validation', t('backup.corruptedStructure'))
  }
  if (parsed.schemaVersion !== undefined && parsed.version !== undefined && parsed.schemaVersion !== parsed.version) {
    throw new StorageError('validation', t('backup.corruptedStructure'))
  }
  if (effectiveVersion !== BACKUP_SCHEMA_VERSION) {
    throw new StorageError(
      'validation',
      t('backup.unsupportedFormatVersion', { version: effectiveVersion }),
    )
  }
  if (!SUPPORTED_DATABASE_VERSIONS.includes(parsed.databaseVersion as (typeof SUPPORTED_DATABASE_VERSIONS)[number])) {
    throw new StorageError(
      'validation',
      t('backup.unsupportedSchemaVersion', { version: parsed.databaseVersion }),
    )
  }
}

function cloneRecordArray(value: unknown, tableName: string): Record<string, unknown>[] {
  if (!Array.isArray(value)) {
    throw new StorageError('validation', t('backup.invalidTable', { table: tableName }))
  }
  return value.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new StorageError('validation', t('backup.invalidRecord', { table: tableName }))
    }
    return { ...(item as Record<string, unknown>) }
  })
}

export function migrateBackupData(databaseVersion: number, rawData: unknown): unknown {
  if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
    throw new StorageError('validation', t('backup.missingTables'))
  }

  const source = rawData as Record<string, unknown>
  if (!Object.hasOwn(source, 'tasks') || !Object.hasOwn(source, 'settings')) {
    return rawData
  }

  const migrated: Record<string, unknown> = { ...source }
  const tasks = cloneRecordArray(source.tasks, 'tasks')
  const settings = cloneRecordArray(source.settings, 'settings')

  if (databaseVersion === 1) {
    for (const row of tasks) {
      row.defaultDurationMinutes ??= 30
      if (row.readyState === undefined) {
        row.readyState = row.completedAt !== null ? 'completed' : row.isReady ? 'ready' : 'waiting'
      }
      row.completionHistory ??= []
    }
    for (const row of settings) {
      row.defaultDurationMinutes ??= 30
      row.timeStepMinutes ??= 15
    }
  } else if (databaseVersion === 2) {
    for (const row of tasks) {
      row.completionHistory ??= []
    }
    for (const row of settings) {
      row.defaultDurationMinutes ??= 30
      row.timeStepMinutes ??= 15
    }
  }

  // v1..v3 backups (and partial v4 files) inherit defaults for new user preferences
  for (const row of settings) {
    row.theme ??= 'system'
    row.weekStart ??= 'monday'
    row.timeFormat ??= '24h'
    row.currency ??= 'UAH'
  }

  migrated.tasks = tasks
  migrated.settings = settings

  // Migrate legacy 'грн' / 'UAH' measure units to language-independent 'currency'
  if (databaseVersion < 4) {
    for (const table of MEASURE_TABLES) {
      if (!Object.hasOwn(migrated, table)) continue
      const rows = table === 'tasks' ? tasks : cloneRecordArray(migrated[table], table)
      for (const row of rows) {
        migrateMeasureCurrencyUnit(row)
      }
      migrated[table] = rows
    }
  }

  if (databaseVersion < 5 && Object.hasOwn(migrated, 'projects')) {
    const projects = cloneRecordArray(migrated.projects, 'projects')
    projects.forEach(migrateProjectStatus)
    migrated.projects = projects
  }

  if (databaseVersion < 5 && Object.hasOwn(migrated, 'wishes')) {
    const wishes = cloneRecordArray(migrated.wishes, 'wishes')
    wishes.forEach(migrateWishFields)
    migrated.wishes = wishes
  }

  if (databaseVersion < 5) {
    migrated.routines ??= []
    migrated.routineMarks ??= []
  }

  if (databaseVersion < 6) {
    migrated.learningTracks ??= []
    migrated.learningLevels ??= []
    migrated.learningTopics ??= []
  }

  return migrated
}

function parseEnvelope(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new StorageError('validation', t('backup.invalidFile'))
  }
  const candidate = raw as Record<string, unknown>
  if (!ACCEPTED_BACKUP_FORMATS.includes(candidate.format as BackupFormat)) {
    throw new StorageError('validation', t('backup.unknownFormat'))
  }
  const result = rawEnvelopeSchema.safeParse(raw)
  if (!result.success) {
    throw new StorageError('validation', t('backup.corruptedStructure'), result.error)
  }
  assertSupportedVersions(result.data)
  return result.data
}

export function parseBackup(json: string): ParsedBackup {
  return validateBackup(parseEnvelope(parseRawJson(json)))
}

function validateBackup(envelope: z.infer<typeof rawEnvelopeSchema>): ParsedBackup {
  try {
    const migratedData = migrateBackupData(envelope.databaseVersion, envelope.data)
    const validated = validateDataset(migratedData)
    return {
      format: envelope.format,
      version: BACKUP_VERSION,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      databaseVersion: DOMAIN_DATABASE_VERSION,
      ...(envelope.appVersion !== undefined ? { appVersion: envelope.appVersion } : {}),
      exportedAt: envelope.exportedAt,
      data: validated,
      ...(envelope.assistant ? { assistant: envelope.assistant } : {}),
    }
  } catch (error) {
    if (error instanceof StorageError) throw error
    if (error instanceof z.ZodError) {
      throw new StorageError('validation', t('backup.schemaCheckFailed'), error)
    }
    throw new StorageError(
      'validation',
      error instanceof Error ? error.message : t('backup.integrityFailed'),
      error,
    )
  }
}

export function summarizeDataset(data: Dataset): DatasetSummary {
  const totalRecords = tableNames.reduce((sum, name) => sum + data[name].length, 0)
  return {
    totalRecords,
    plannerTimeZone: data.settings[0]?.plannerTimeZone ?? 'UTC',
    tasks: data.tasks.length,
    completedTasks: data.tasks.filter(t => t.completedAt !== null).length,
    taskPlacements: data.taskPlacements.length,
    folders: data.folders.length,
    projects: data.projects.length,
    archivedProjects: data.projects.filter(p => p.status === 'completed').length,
    stages: data.stages.length,
    goals: data.goals.length,
    spheres: data.spheres.length,
    archivedSpheres: data.spheres.filter(s => s.archivedAt !== null).length,
    balanceEntries: data.balanceEntries.length,
    shiftTemplates: data.shiftTemplates.length,
    shifts: data.shifts.length,
    events: data.events.length,
    wishFolders: data.wishFolders.length,
    wishes: data.wishes.length,
    learningTracks: data.learningTracks.length,
    learningLevels: data.learningLevels.length,
    learningTopics: data.learningTopics.length,
  }
}

export function inspectBackup(json: string): BackupInspection {
  const envelope = parseEnvelope(parseRawJson(json))
  const backup = validateBackup(envelope)
  return {
    backup,
    sourceDatabaseVersion: envelope.databaseVersion,
    summary: summarizeDataset(backup.data),
  }
}

export function serializeBackup(data: Dataset, assistant?: AssistantBackup): string {
  // Keep a single size and schema contract for import, share and download.
  const json = JSON.stringify({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    databaseVersion: DOMAIN_DATABASE_VERSION,
    appVersion: APP_VERSION,
    exportedAt: now(),
    data,
    ...(assistant ? { assistant } : {}),
  })
  parseBackup(json)
  return json
}

// Erasing chat history must preserve the planner and the original recovery date.
export function removeAssistantFromBackup(json: string): string {
  const copy = parseEnvelope(parseRawJson(json))
  delete copy.assistant
  return JSON.stringify(copy)
}

export async function exportJSON(db: PlannerDatabase, includeAssistant = false): Promise<string> {
  const tables = includeAssistant ? [...db.domainTables, ...db.assistantTables] : db.domainTables
  const snapshot = await db.transaction('r', tables, async () => ({
    data: await readDataset(db),
    assistant: includeAssistant ? await readAssistantBackup(db) : undefined,
  }))
  return serializeBackup(snapshot.data, snapshot.assistant)
}

export async function readRestoreContext(db: PlannerDatabase, includeAssistant = false): Promise<RestoreContext> {
  const tables = includeAssistant ? [...db.domainTables, ...db.assistantTables] : db.domainTables
  return db.transaction('r', tables, async () => {
    const dataset = validateDataset(await readDataset(db))
    return {
      expectedRevision: formatRestoreRevision(db.name, dataset),
      expectedAssistantRevision: includeAssistant ? JSON.stringify(await readAssistantBackup(db)) : undefined,
      currentSummary: summarizeDataset(dataset),
    }
  })
}

/** Caller must show validated counts and obtain explicit replacement consent. */
export async function restoreJSON(
  db: PlannerDatabase,
  json: string,
  confirmation: 'replace-all-data',
  options?: { expectedRevision?: string; expectedAssistantRevision?: string },
): Promise<ParsedBackup> {
  if (confirmation !== 'replace-all-data') {
    throw new StorageError('validation', t('backup.confirmRequired'))
  }
  if (getDbLifecycleState(db).versionChange) {
    throw new StorageError('unavailable', t('db.versionChangeError'))
  }
  const backup = parseBackup(json) // Validate completely BEFORE locking or touching IndexedDB.
  try {
    await withDbWriteLock(db.name, async () => {
      if (getDbLifecycleState(db).versionChange) {
        throw new StorageError('unavailable', t('db.versionChangeError'))
      }
      await db.transaction('rw', db.tables, async () => {
        if (options?.expectedRevision !== undefined) {
          const current = await readDataset(db)
          assertMatchingRevision(db.name, current, options.expectedRevision)
        }
        if (backup.assistant && (options?.expectedAssistantRevision === undefined ||
            JSON.stringify(await readAssistantBackup(db)) !== options.expectedAssistantRevision)) {
          throw new StorageError('conflict', t('backup.dbChangedSinceOpen'))
        }
        // A legacy or planner-only file leaves all assistant records untouched.
        const names: readonly SyncTableName[] = backup.assistant ? [...tableNames, ...ASSISTANT_TABLE_NAMES] : tableNames
        const contents = { ...backup.data, ...backup.assistant }
        const beforeKeys = new Map<string, { table: SyncTableName; id: string }>()
        for (const name of names) {
          const existingIds = await db.syncTable(name).toCollection().primaryKeys()
          for (const rawId of existingIds) {
            const key = makeSyncKey(name, rawId)
            beforeKeys.set(key, { table: name, id: makeSyncId(name, rawId) })
          }
        }
        const existingSyncByKey = new Map<string, SyncRow>(
          (await db.syncRows.toArray()).map(row => [row.key, row]),
        )

        await runWithoutTracking(async () => {
          for (const name of names) {
            const rows = contents[name]!
            await db.syncTable(name).clear()
            if (rows.length) await db.syncTable(name).bulkAdd(rows)
          }
        })
        validateDataset(await readDataset(db))

        const syncTimestamp = Date.now()
        const restoredKeys = new Set<string>()
        const nextSyncRows: SyncRow[] = []
        for (const name of names) {
          for (const row of contents[name]!) {
            const key = makeSyncKey(name, row.id)
            const id = makeSyncId(name, row.id)
            restoredKeys.add(key)
            nextSyncRows.push({
              key,
              table: name,
              id,
              modifiedAt: syncTimestamp,
              dirty: true,
              deleted: false,
              baseServerVersion: existingSyncByKey.get(key)?.baseServerVersion ?? null,
            })
          }
        }
        for (const [key, entry] of beforeKeys) {
          if (restoredKeys.has(key)) continue
          nextSyncRows.push({
            key,
            table: entry.table,
            id: entry.id,
            modifiedAt: syncTimestamp,
            dirty: true,
            deleted: true,
            baseServerVersion: existingSyncByKey.get(key)?.baseServerVersion ?? null,
          })
        }
        if (nextSyncRows.length > 0) {
          await db.syncRows.bulkPut(nextSyncRows)
        }
      })
      // Increment epoch only after IndexedDB transaction has committed.
      recordDbRestore(db.name, getDbClientId(db))
      syncDbSessionEpoch(db)
      notifySyncDirty(db.name)
    })
    return backup
  } catch (error) {
    throw storageError(error)
  }
}
