import { DATABASE_NAME, PlannerDatabase } from './database'
import { PlannerCommands } from './commands'
import { PlannerRepository } from './repository'

export const isDevDemo = import.meta.env?.DEV && typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('demo') === '1'

export let database = new PlannerDatabase(isDevDemo ? DATABASE_NAME + ':demo' : DATABASE_NAME)
export let commands = new PlannerCommands(database)
export let repository = new PlannerRepository(database)

// Called before the application mounts. A later identity change starts a new page
// so that pending callbacks and undo actions can never target the next profile.
export function selectDatabase(name: string): void {
  if (database.name === name) return
  if (initialization || database.isOpen()) throw new Error('Database already initialized')
  database = new PlannerDatabase(name)
  commands = new PlannerCommands(database)
  repository = new PlannerRepository(database)
}

let initialization: ReturnType<PlannerCommands['initialize']> | undefined
export function ensureInitialized() {
  initialization ??= commands.initialize().catch(error => {
    initialization = undefined
    throw error
  })
  return initialization
}
