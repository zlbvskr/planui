import Dexie from 'dexie'
import { selectAssistantProfile } from '../assistant/settings'
import { selectBackupProfile } from '../backup/backup-reminder'
import { DATABASE_NAME, PlannerDatabase } from '../data/database'
import { readDataset } from '../data/repository'
import { runWithoutTracking, type SyncTableName } from '../data/sync-tracking'
import { tableNames } from '../domain/schemas'
import { t } from '../i18n'
import { isLocalDatasetDefaultOrEmpty, markExistingRowsDirtyPreservingTimestamps } from '../sync/first-signin'

function profileId(uid: string | null): string {
  return uid ? 'account:' + uid : 'guest'
}

async function owner(db: PlannerDatabase): Promise<string | null> {
  const entries = await db.syncMeta.bulkGet(['userId', 'onboardedUserId'])
  for (const entry of entries) {
    if (typeof entry?.value === 'string' && entry.value) return entry.value
  }
  return null
}

async function readGuestRecords(guest: PlannerDatabase) {
  return guest.transaction('r', guest.tables, async () => {
    if (await owner(guest)) return null
    const data = await readDataset(guest)
    const records = new Map<SyncTableName, unknown[]>()
    for (const table of tableNames) records.set(table, data[table])
    let assistantCount = 0
    for (const table of guest.assistantTables) {
      const rows = await table.toArray()
      records.set(table.name as SyncTableName, rows)
      assistantCount += rows.length
    }
    if (!assistantCount && isLocalDatasetDefaultOrEmpty(data)) return null
    return records
  })
}

export interface LocalProfile {
  name: string
  finishGuestChoice?: (copy: boolean) => Promise<void>
}

// Keep using the legacy database in place for its original owner. This retains
// offline edits, cursors, media previews and conflicts without duplicating data.
export async function prepareProfile(uid: string | null): Promise<LocalProfile> {
  const legacy = new PlannerDatabase()
  let legacyOwner: string | null
  try {
    legacyOwner = await owner(legacy)
  } finally {
    legacy.close()
  }
  selectAssistantProfile(profileId(uid), profileId(legacyOwner))
  selectBackupProfile(profileId(uid), profileId(legacyOwner))

  const guestName = DATABASE_NAME + ':guest'
  const guestDbName = legacyOwner || await Dexie.exists(guestName) ? guestName : DATABASE_NAME
  if (!uid) return { name: guestDbName }
  if (legacyOwner === uid) return { name: DATABASE_NAME }

  const name = DATABASE_NAME + ':' + profileId(uid)
  const account = new PlannerDatabase(name)
  const guest = new PlannerDatabase(guestDbName)
  try {
    const accountOwner = await owner(account)
    if (accountOwner && accountOwner !== uid) throw new Error(t('error.conflict'))
    if (accountOwner || await account.entity('settings').count()) return { name }

    const records = await readGuestRecords(guest)
    if (!records) return { name }

    return {
      name,
      async finishGuestChoice(copy) {
        const target = new PlannerDatabase(name)
        try {
          await target.transaction('rw', target.tables, async () => {
            // A decision or edit in a different tab takes precedence.
            if (await owner(target)) return
            for (const table of [...target.domainTables, ...target.assistantTables]) {
              if (await table.count()) throw new Error(t('sync.dataChanged'))
            }
            if (copy) {
              await runWithoutTracking(async () => {
                for (const [table, rows] of records) {
                  if (rows.length) await target.syncTable(table).bulkAdd(rows)
                }
              })
              await markExistingRowsDirtyPreservingTimestamps(target, Date.now())
            }
            await target.syncMeta.put({ key: 'userId', value: uid })
          })
        } finally {
          target.close()
        }
      },
    }
  } finally {
    account.close()
    guest.close()
  }
}
