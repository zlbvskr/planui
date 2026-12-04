import { useState } from 'react'
import { usePlannerCommands } from '../data/queries'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import type { WishFolder } from '../domain/types'
import { wishFolderPath } from '../domain/wishes'
import { showUndoToast } from '../ui/undo-toast'
import { DsBottomSheet, DsButton, DsField } from '../ds/components'
import { t, useLocale } from '../i18n'

export function WishFolderOverlay({
  db,
  folder,
  initialDelete = false,
  folders,
  onError,
  onDeleted,
  close,
}: {
  db: PlannerDatabase
  folder: WishFolder
  initialDelete?: boolean
  folders: readonly WishFolder[]
  onError: (message: string) => void
  onDeleted?: () => void
  close: () => void
}) {
  useLocale()
  const commands = usePlannerCommands(db)
  const [title, setTitle] = useState(folder.title)
  const [parentId, setParentId] = useState(folder.parentFolderId ?? '')
  const folderMap = new Map(folders.map(item => [item.id, item]))
  const parents = folders.filter(item => !wishFolderPath(folderMap, item.id).some(part => part.id === folder.id))
  const [confirmDelete, setConfirmDelete] = useState(Boolean(folder && initialDelete))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    if (!title.trim()) return
    setBusy(true)
    setError('')
    const r = await attempt(() =>
      commands.edit('wishFolders', folder.id, { title, parentFolderId: parentId || null }),
    )
    setBusy(false)
    if (r.ok) close()
    else setError(r.error.message)
  }

  async function removeFolder() {
    setBusy(true)
    setError('')
    const r = await attempt(() => commands.removeContainer('wishFolders', folder.id))
    setBusy(false)
    if (r.ok) {
      onDeleted?.()
      close()
      showUndoToast({
        message: t('common.deletedToast', { title: folder.title }),
        onUndo: async () => {
          const result = await attempt(() => commands.restoreRecords(r.value.records))
          if (!result.ok) onError(result.error.message)
        },
      })
    } else {
      setError(r.error.message)
    }
  }

  return (
    <DsBottomSheet
      open
      title={t(confirmDelete ? 'common.deleting' : 'common.edit')}
      dirty={!confirmDelete && (title !== folder.title || parentId !== (folder.parentFolderId ?? ''))}
      onClose={() => {
        if (!busy) close()
      }}
    >
      {!confirmDelete ? (
        <form
          className="ds-stack-2"
          onSubmit={e => {
            e.preventDefault()
            void save()
          }}
        >
          <DsField
            label={t('common.name')}
            required
            maxLength={1000}
            disabled={busy}
            value={title}
            onChange={e => {
              setTitle(e.target.value)
              setError('')
            }}
          />

          <label className="ds-field">
            <span>{t('wishes.parentFolder')}</span>
            <select className="ds-input" aria-label={t('wishes.parentFolder')} disabled={busy} value={parentId} onChange={event => setParentId(event.target.value)}>
              <option value="">{t('common.noFolder')}</option>
              {parents.map(item => <option key={item.id} value={item.id}>{wishFolderPath(folderMap, item.id).map(part => part.title).join(' / ')}</option>)}
            </select>
          </label>

          {error && (
            <p className="ds-field-error" role="alert">
              {error}
            </p>
          )}

          <DsButton type="submit" variant="primary" disabled={busy || !title.trim()}>
            {t(busy ? 'common.saving' : 'common.save')}
          </DsButton>

          {folder && (
            <DsButton variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
              {t('common.delete')}
            </DsButton>
          )}
        </form>
      ) : (
        <div className="ds-stack-2">
          <p className="ds-t-body">
            {t('wishes.deleteFolderMoveUp', { title: folder.title })}
          </p>
          {error && (
            <p className="ds-field-error" role="alert">
              {error}
            </p>
          )}
          <DsButton
            variant="danger"
            disabled={busy}
            onClick={() => {
              void removeFolder()
            }}
          >
            {t('common.confirmDelete')}
          </DsButton>
          <DsButton variant="secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>
            {t('common.cancel')}
          </DsButton>
        </div>
      )}
    </DsBottomSheet>
  )
}
