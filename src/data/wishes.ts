import type { PlannerDatabase } from './database'
import type { Wish, WishFolder } from '../domain/types'
import { sortWishFolders, sortWishes, wishCountsByFolder } from '../domain/wishes'

export type WishesSnapshot = {
  folders: WishFolder[]
  wishes: Wish[]
  countsByFolder: Map<string, number>
}

export async function readWishesSnapshot(db: PlannerDatabase): Promise<WishesSnapshot> {
  return db.transaction(
    'r',
    [db.entity('wishFolders'), db.entity('wishes')],
    async () => {
      const [rawFolders, rawWishes] = await Promise.all([
        db.entity('wishFolders').toArray(),
        db.entity('wishes').toArray(),
      ])
      const folders = sortWishFolders(rawFolders)
      const wishes = sortWishes(rawWishes)
      const countsByFolder = wishCountsByFolder(wishes)
      return { folders, wishes, countsByFolder }
    },
  )
}
