import Dexie from 'dexie'
import type { Table } from 'dexie'
import type { Entities, TableName } from '../domain/types'
import { StorageError } from './errors'
import { storesV1, storesV2, storesV5, upgradeToV2, upgradeToV3, upgradeToV4, upgradeToV5 } from './migrations'
import { initDbSessionEpoch, markDbBlocked, markDbVersionChange } from './coordination'
import { t } from '../i18n'

export const DATABASE_VERSION = 5
export const DATABASE_NAME = 'planui:db'
export const LEGACY_DATABASE_NAMES = ['personal-planner', 'planner-pwa'] as const

export class PlannerDatabase extends Dexie {
  constructor(name = DATABASE_NAME) {
    super(name)
    this.version(1).stores(storesV1)
    this.version(2).stores(storesV2).upgrade(upgradeToV2)
    this.version(3).stores(storesV2).upgrade(upgradeToV3)
    this.version(4).stores(storesV2).upgrade(upgradeToV4)
    this.version(DATABASE_VERSION).stores(storesV5).upgrade(upgradeToV5)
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
  entity<K extends TableName>(name: K): Table<Entities[K], string> { return this.table(name) }
}

export function getOpenedSchemaVersion(db: PlannerDatabase): number | null {
  if (!db.isOpen()) return null
  const idbVer = db.backendDB()?.version
  if (typeof idbVer === 'number' && idbVer > 0) return idbVer / 10
  return db.verno
}
