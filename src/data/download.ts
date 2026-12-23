import { exportJSON } from '../backup/json'
import { recordLastBackupAt } from '../backup/backup-reminder'
import { readAppSettings } from './repository'
import { localDate, now } from '../time/intervals'
import { database, ensureInitialized } from './client'
import { t } from '../i18n'

async function backupFilename(includeAssistant: boolean): Promise<string> {
  const zone = (await readAppSettings(database))?.plannerTimeZone ?? 'UTC'
  return `planui-backup-${localDate(now(), zone)}${includeAssistant ? '-chats' : ''}.json`
}

export async function downloadBackup(includeAssistant = false): Promise<{ filename: string }> {
  await ensureInitialized()
  const json = await exportJSON(database, includeAssistant)
  const filename = await backupFilename(includeAssistant)
  // Blob creation and download happen strictly after the read-only IndexedDB transaction finishes.
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  try {
    link.href = url
    link.download = filename
    link.rel = 'noopener'
    link.style.display = 'none'
    document.body.append(link)
    link.click()
    recordLastBackupAt()
    return { filename }
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
}

export function canShareBackupFile(): boolean {
  try {
    if (typeof navigator === 'undefined' || typeof File === 'undefined') return false
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false
    const probe = new File(['{}'], 'planui-backup.json', { type: 'application/json' })
    return navigator.canShare({ files: [probe] })
  } catch {
    return false
  }
}

export async function shareBackup(includeAssistant = false): Promise<'shared' | 'cancelled'> {
  await ensureInitialized()
  const json = await exportJSON(database, includeAssistant)
  const filename = await backupFilename(includeAssistant)
  const file = new File([json], filename, { type: 'application/json' })
  if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
    throw new Error(t('data.shareUnsupported'))
  }
  try {
    await navigator.share({ files: [file] })
    recordLastBackupAt()
    return 'shared'
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return 'cancelled'
    throw error
  }
}
