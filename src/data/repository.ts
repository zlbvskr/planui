import { liveQuery } from 'dexie'
import type { PlannerDatabase } from './database'
import type { Dataset, TableName } from '../domain/types'
import { tableNames } from '../domain/schemas'
import { readyTasks } from '../domain/selectors'

export async function readDataset(db: PlannerDatabase): Promise<Dataset> {
  return Object.fromEntries(await Promise.all(tableNames.map(async name => [name, await db.entity(name).toArray()]))) as Dataset
}
export function readAppSettings(db: PlannerDatabase) {
  return db.entity('settings').where('singleton').equals('app').first()
}
export class PlannerRepository {
  constructor(readonly db: PlannerDatabase) {}
  all<K extends TableName>(name: K) { return this.db.entity(name).toArray() }
  get<K extends TableName>(name: K, id: string) { return this.db.entity(name).get(id) }
  settings() { return readAppSettings(this.db) }
  ready() {
    return this.db.transaction('r', [this.db.entity('tasks'), this.db.entity('taskPlacements')], async () => readyTasks(
      await this.db.entity('tasks').where('readyState').equals('ready').toArray(),
      await this.db.entity('taskPlacements').where('activeTaskId').above('').toArray(),
    ))
  }
  observeReady() { return liveQuery(() => this.ready()) }
  snapshot() { return this.db.transaction('r', this.db.domainTables, () => readDataset(this.db)) }
}
