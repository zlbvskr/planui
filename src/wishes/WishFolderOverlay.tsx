import { useId, useState } from 'react'
import { usePlannerCommands } from '../data/queries'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import type { WishFolder } from '../domain/types'
import { wishFolderPath } from '../domain/wishes'
import { showUndoToast } from '../ui/undo-toast'
import { DsBottomSheet, DsButton, DsPrimaryButton, DsSelect } from '../ds/components'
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
  const locale = useLocale()
  const formId = useId()
  const commands = usePlannerCommands(db)
  const [title, setTitle] = useState(folder.title)
  const [parentId, setParentId] = useState(folder.parentFolderId ?? '')
  const folderMap = new Map(folders.map(item => [item.id, item]))
  const parents = folders.filter(item => !wishFolderPath(folderMap, item.id).some(part => part.id === folder.id))
  const [confirmDelete, setConfirmDelete] = useState(Boolean(folder && initialDelete))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const parentOptions = [
    { value: '', label: t('common.noFolder', undefined, locale) },
    ...parents.map(item => ({
      value: item.id,
      label: wishFolderPath(folderMap, item.id).map(part => part.title).join(' / '),
    })),
  ]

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
        message: t('common.deletedToast', { title: folder.title }, locale),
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
      title={t(confirmDelete ? 'common.deleting' : 'common.edit', undefined, locale)}
      dirty={!confirmDelete && (title !== folder.title || parentId !== (folder.parentFolderId ?? ''))}
      onClose={() => {
        if (!busy) close()
      }}
      footer={
        !confirmDelete ? (
          <DsPrimaryButton type="submit" form={formId} disabled={busy || !title.trim()}>
            {t(busy ? 'common.saving' : 'common.save', undefined, locale)}
          </DsPrimaryButton>
        ) : undefined
      }
    >
      {!confirmDelete ? (
        <form
          id={formId}
          className="ds-stack-3"
          onSubmit={e => {
            e.preventDefault()
            void save()
          }}
        >
          <input
            type="text"
            className="ds-quick-input"
            aria-label={t('common.name', undefined, locale)}
            placeholder={t('common.name', undefined, locale)}
            required
            maxLength={1000}
            disabled={busy}
            value={title}
            onChange={e => {
              setTitle(e.target.value)
              setError('')
            }}
          />

          <DsSelect
            label={t('wishes.parentFolder', undefined, locale)}
            value={parentId}
            options={parentOptions}
            disabled={busy}
            onChange={setParentId}
          />

          {error && (
            <p className="ds-field-error" role="alert">
              {error}
            </p>
          )}

          {folder && (
            <DsButton variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
              {t('common.delete', undefined, locale)}
            </DsButton>
          )}
        </form>
      ) : (
        <div className="ds-stack-3">
          <p className="ds-t-body">
            {t('wishes.deleteFolderMoveUp', { title: folder.title }, locale)}
          </p>
          {error && (
            <p className="ds-field-error" role="alert">
              {error}
            </p>
          )}
          <div className="ds-stack-1">
            <DsButton
              variant="danger"
              disabled={busy}
              onClick={() => {
                void removeFolder()
              }}
            >
              {t('common.confirmDelete', undefined, locale)}
            </DsButton>
            <DsButton variant="secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>
              {t('common.cancel', undefined, locale)}
            </DsButton>
          </div>
        </div>
      )}
    </DsBottomSheet>
  )
}
