import { exportJSON, parseBackup } from '../backup/json'
import { recordLastBackupAt } from '../backup/backup-reminder'
import { localDate, now } from '../time/intervals'
import { database, ensureInitialized } from './client'
import { t } from '../i18n'

function backupFilename(json: string): string {
  try {
    const { data } = parseBackup(json)
    const timeZone = data.settings[0]?.plannerTimeZone
    const date = timeZone ? localDate(now(), timeZone) : now().slice(0, 10)
    return `planui-backup-${date}.json`
  } catch {
    return `planui-backup-${now().slice(0, 10)}.json`
  }
}

export async function downloadBackup(): Promise<{ filename: string }> {
  await ensureInitialized()
  const json = await exportJSON(database)
  const filename = backupFilename(json)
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

export async function shareBackup(): Promise<'shared' | 'cancelled'> {
  await ensureInitialized()
  const json = await exportJSON(database)
  const filename = backupFilename(json)
  const file = new File([json], filename, { type: 'application/json' })
  if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
    throw new Error(t('data.shareUnsupported'))
  }
  try {
    await navigator.share({ files: [file], title: t('data.shareTitle') })
    recordLastBackupAt()
    return 'shared'
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return 'cancelled'
    throw error
  }
}
