import { PlannerDatabase } from './database'
import { PlannerCommands } from './commands'
import { PlannerRepository } from './repository'

export const database = new PlannerDatabase()
export const commands = new PlannerCommands(database)
export const repository = new PlannerRepository(database)

let initialization: ReturnType<PlannerCommands['initialize']> | undefined
export function ensureInitialized() {
  initialization ??= commands.initialize().catch(error => {
    initialization = undefined
    throw error
  })
  return initialization
}
