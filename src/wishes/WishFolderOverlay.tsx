import { useState } from 'react'
import { usePlannerCommands } from '../data/queries'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import type { WishFolder } from '../domain/types'
import { formatWishesCountUk } from '../domain/ukrainian'
import { DsBottomSheet, DsButton, DsField } from '../ds/components'
import { t, useLocale } from '../i18n'

export function WishFolderOverlay({
  db,
  folder,
  initialDelete = false,
  wishCount,
  nextOrder,
  onDeleted,
  close,
}: {
  db: PlannerDatabase
  folder?: WishFolder
  initialDelete?: boolean
  wishCount: number
  nextOrder: number
  onDeleted?: () => void
  close: () => void
}) {
  useLocale()
  const commands = usePlannerCommands(db)
  const [title, setTitle] = useState(folder?.title ?? '')
  const [confirmDelete, setConfirmDelete] = useState(Boolean(folder && initialDelete))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    if (!title.trim()) return
    setBusy(true)
    setError('')
    const r = await attempt(() =>
      folder
        ? commands.edit('wishFolders', folder.id, { title })
        : commands.create('wishFolders', { title, order: nextOrder }),
    )
    setBusy(false)
    if (r.ok) close()
    else setError(r.error.message)
  }

  async function removeFolder() {
    if (!folder) return
    setBusy(true)
    setError('')
    const r = await attempt(() => commands.removeContainer('wishFolders', folder.id))
    setBusy(false)
    if (r.ok) {
      onDeleted?.()
      close()
    } else {
      setError(r.error.message)
    }
  }

  return (
    <DsBottomSheet
      open
      title={confirmDelete ? t('common.deleting') : folder ? t('common.edit') : t('wishes.newFolder')}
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

          {error && (
            <p className="ds-field-error" role="alert">
              {error}
            </p>
          )}

          <DsButton type="submit" variant="primary" disabled={busy || !title.trim()}>
            {busy ? t('common.saving') : folder ? t('common.save') : t('common.create')}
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
            {wishCount > 0
              ? t('wishes.deleteFolderWithItems', {
                  title: folder?.title ?? '',
                  count: formatWishesCountUk(wishCount),
                })
              : t('wishes.deleteFolderEmpty', { title: folder?.title ?? '' })}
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
