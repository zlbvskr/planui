import type { PlannerDatabase } from './database'
import type { Project, Wish, WishFolder } from '../domain/types'
import { sortWishFolders, sortWishes, wishCountsByFolder } from '../domain/wishes'

export type WishesSnapshot = {
  folders: WishFolder[]
  wishes: Wish[]
  projects: Project[]
  countsByFolder: Map<string, number>
}

export async function readWishesSnapshot(db: PlannerDatabase): Promise<WishesSnapshot> {
  return db.transaction(
    'r',
    [db.entity('wishFolders'), db.entity('wishes'), db.entity('projects')],
    async () => {
      const [rawFolders, rawWishes, projects] = await Promise.all([
        db.entity('wishFolders').toArray(),
        db.entity('wishes').toArray(),
        db.entity('projects').toArray(),
      ])
      const folders = sortWishFolders(rawFolders)
      const wishes = sortWishes(rawWishes)
      const countsByFolder = wishCountsByFolder(wishes)
      return { folders, wishes, projects, countsByFolder }
    },
  )
}
