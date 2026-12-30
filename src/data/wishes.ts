import type { PlannerDatabase } from './database'
import type { PlannerCommands } from './commands'
import type { Goal, Inputs, Project, Stage, Task, Wish, WishFolder } from '../domain/types'
import { sortWishFolders, sortWishes, wishCountsByFolder } from '../domain/wishes'
import { deviceTimeZone } from '../time/intervals'
import { t } from '../i18n'
import { StorageError } from './errors'

export type WishesSnapshot = {
  folders: WishFolder[]
  wishes: Wish[]
  projects: Project[]
  stages: Stage[]
  tasks: Task[]
  goals: Goal[]
  timeZone: string
  countsByFolder: Map<string, number>
}

export async function readWishesSnapshot(db: PlannerDatabase): Promise<WishesSnapshot> {
  return db.transaction(
    'r',
    ['wishFolders', 'wishes', 'projects', 'stages', 'tasks', 'goals', 'settings'],
    async () => {
      const [rawFolders, rawWishes, projects, stages, tasks, goals, settings] = await Promise.all([
        db.entity('wishFolders').toArray(),
        db.entity('wishes').toArray(),
        db.entity('projects').toArray(),
        db.entity('stages').toArray(),
        db.entity('tasks').toArray(),
        db.entity('goals').toArray(),
        db.entity('settings').where('singleton').equals('app').first(),
      ])
      const folders = sortWishFolders(rawFolders)
      const wishes = sortWishes(rawWishes)
      const countsByFolder = wishCountsByFolder(wishes)
      return { folders, wishes, projects, stages, tasks, goals, countsByFolder, timeZone: settings?.plannerTimeZone ?? deviceTimeZone() }
    },
  )
}

export function saveWishAndTaskLinks(
  commands: PlannerCommands,
  input: Inputs['wishes'],
  selectedTaskIds: readonly string[],
  original?: { id: string; taskIds: readonly string[] },
) {
  return commands.runAtomic(async () => {
    const wish = original
      ? await commands.edit('wishes', original.id, input)
      : await commands.create('wishes', input)
    const before = new Set(original?.taskIds)
    const selected = new Set(selectedTaskIds)
    for (const taskId of before) {
      if (selected.has(taskId)) continue
      const task = await commands.db.entity('tasks').get(taskId)
      if (task?.blockedByWishId === wish.id) await commands.editTask(taskId, { blockedByWishId: null })
    }
    for (const taskId of selected) {
      if (before.has(taskId)) continue
      const task = await commands.db.entity('tasks').get(taskId)
      if (!task?.projectId || (task.blockedByWishId && task.blockedByWishId !== wish.id)) {
        throw new StorageError('conflict', t('mission.wishLinkChanged'))
      }
      await commands.editTask(taskId, { blockedByWishId: wish.id })
    }
    return wish
  })
}
