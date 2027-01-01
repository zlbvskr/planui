import Dexie from 'dexie'
import type { Table } from 'dexie'
import { tableNames } from '../domain/schemas'
import type { Entities, TableName } from '../domain/types'
import { StorageError } from './errors'
import { storesV1, storesV2, storesV5, storesV6, storesV7, storesV8, storesV9, storesV10, upgradeToV2, upgradeToV3, upgradeToV4, upgradeToV5 } from './migrations'
import { initDbSessionEpoch, markDbBlocked, markDbVersionChange } from './coordination'
import { installSyncTrackingHooks, type SyncConflictRow, type SyncMetaEntry, type SyncRow, type SyncTableName } from './sync-tracking'
import { ASSISTANT_TABLE_NAMES, type AssistantMemoryRow, type AssistantMessage, type AssistantThread } from './assistant-schema'
import { t } from '../i18n'

export const DOMAIN_DATABASE_VERSION = 6 as const
export const DATABASE_VERSION = 10
export const DATABASE_NAME = 'planui:db'

export class PlannerDatabase extends Dexie {
  constructor(name = DATABASE_NAME) {
    super(name)
    this.version(1).stores(storesV1)
    this.version(2).stores(storesV2).upgrade(upgradeToV2)
    this.version(3).stores(storesV2).upgrade(upgradeToV3)
    this.version(4).stores(storesV2).upgrade(upgradeToV4)
    this.version(DOMAIN_DATABASE_VERSION - 1).stores(storesV5).upgrade(upgradeToV5)
    this.version(6).stores(storesV6)
    this.version(7).stores(storesV7)
    this.version(8).stores(storesV8)
    this.version(9).stores(storesV9)
    this.version(DATABASE_VERSION).stores(storesV10)
    installSyncTrackingHooks(this)
    initDbSessionEpoch(this)
    this.on('versionchange', event => {
      markDbVersionChange(this, {
        oldVersion: event.oldVersion,
        newVersion: event.newVersion,
        detectedAt: Date.now(),
      })
      // Close cleanly once running transactions settle so newer schema upgrades are not blocked,
      // and never force an immediate page reload mid-interaction.
      this.close()
      return false
    })
    this.on('blocked', () => {
      markDbBlocked(this, true)
    })
    this.on('ready', () => {
      markDbBlocked(this, false)
      const actualIdbVersion = this.backendDB()?.version ?? 0
      if (actualIdbVersion > DATABASE_VERSION * 10 || this.verno > DATABASE_VERSION) {
        throw new StorageError(
          'unavailable',
          t('db.clientOutdatedVersion', {
            actual: Math.round(actualIdbVersion / 10) || this.verno,
            expected: DATABASE_VERSION,
          }),
        )
      }
    })
  }
  get domainTables(): Table[] { return tableNames.map(name => this.table(name)) }
  get assistantTables(): Table[] { return ASSISTANT_TABLE_NAMES.map(name => this.table(name)) }
  get syncRows(): Table<SyncRow, string> { return this.table('syncRows') }
  get syncMeta(): Table<SyncMetaEntry, string> { return this.table('syncMeta') }
  get syncConflicts(): Table<SyncConflictRow, string> { return this.table('syncConflicts') }
  get assistantThreads(): Table<AssistantThread, string> { return this.table('assistantThreads') }
  get assistantMessages(): Table<AssistantMessage, string> { return this.table('assistantMessages') }
  get assistantMemory(): Table<AssistantMemoryRow, string> { return this.table('assistantMemory') }
  entity<K extends TableName>(name: K): Table<Entities[K], string> { return this.table(name) }
  syncTable(name: SyncTableName): Table<unknown, string> { return this.table(name) }
}

export function getOpenedSchemaVersion(db: PlannerDatabase): number | null {
  if (!db.isOpen()) return null
  const idbVer = db.backendDB()?.version
  if (typeof idbVer === 'number' && idbVer > 0) return idbVer / 10
  return db.verno
}
