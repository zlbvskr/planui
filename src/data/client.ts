import Dexie from 'dexie'
import { LEGACY_DATABASE_NAMES, PlannerDatabase } from './database'
import { PlannerCommands } from './commands'
import { PlannerRepository } from './repository'
import { readDataset } from './repository'
import { validateDataset } from '../domain/integrity'
import { tableNames } from '../domain/schemas'

export const database = new PlannerDatabase()
export const commands = new PlannerCommands(database)
export const repository = new PlannerRepository(database)

async function migrateLegacyIndexedDbIfNeeded(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  try {
    const existingSettings = await database.entity('settings').count()
    if (existingSettings > 0) return

    const counts = await Promise.all(database.tables.map(t => t.count()))
    if (counts.some(count => count > 0)) return

    for (const legacyName of LEGACY_DATABASE_NAMES) {
      const exists = await Dexie.exists(legacyName)
      if (!exists) continue
      const legacyDb = new PlannerDatabase(legacyName)
      try {
        await legacyDb.open()
        const legacyData = await readDataset(legacyDb)
        if (legacyData.settings.length === 0) continue
        const validated = validateDataset(legacyData)
        await database.transaction('rw', database.tables, async () => {
          for (const name of tableNames) {
            if (validated[name].length > 0) {
              await database.entity(name).bulkAdd(validated[name])
            }
          }
          validateDataset(await readDataset(database))
        })
        commands.syncGeneration()
        legacyDb.close()
        await Dexie.delete(legacyName).catch(() => undefined)
        return
      } catch {
        // If legacy DB is unreadable or incompatible, skip cleanly without blocking startup
      } finally {
        if (legacyDb.isOpen()) legacyDb.close()
      }
    }
  } catch {
    // Ignore probe errors and fall back to normal initialization
  }
}

let initialization: ReturnType<PlannerCommands['initialize']> | undefined
export function ensureInitialized() {
  initialization ??= migrateLegacyIndexedDbIfNeeded()
    .then(() => commands.initialize())
    .catch(error => {
      initialization = undefined
      throw error
    })
  return initialization
}
