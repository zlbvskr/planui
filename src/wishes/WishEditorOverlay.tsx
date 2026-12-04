import { useId, useState } from 'react'
import { usePlannerCommands } from '../data/queries'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import type { Project, Wish, WishFolder } from '../domain/types'
import { DsBottomSheet, DsButton, DsField } from '../ds/components'
import { t, useLocale } from '../i18n'
import { wishDraft, WishFields, wishInput } from './WishFields'

export function WishEditorOverlay({ db, wish, folders, projects, close }: {
  db: PlannerDatabase
  wish: Wish
  folders: readonly WishFolder[]
  projects: readonly Project[]
  close: () => void
}) {
  useLocale()
  const commands = usePlannerCommands(db)
  const formId = useId()
  const allowUnpricedPurchase = wish.kind === 'purchase' && !wish.price
  const initial = wishDraft(wish.currency, null, wish)
  const [title, setTitle] = useState(wish.title)
  const [draft, setDraft] = useState(initial)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run(operation: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    setError('')
    const result = await attempt(operation)
    setBusy(false)
    if (result.ok) close()
    else setError(result.error.message)
  }

  return (
    <DsBottomSheet open title={t(confirmDelete ? 'common.deleting' : 'common.edit')}
      dirty={!confirmDelete && (title !== wish.title || JSON.stringify(draft) !== JSON.stringify(initial))}
      onClose={() => { if (!busy) close() }}
      footer={!confirmDelete && <DsButton type="submit" form={formId} variant="primary" disabled={busy || !title.trim()}>
        {t(busy ? 'common.saving' : 'common.save')}
      </DsButton>}>
      {confirmDelete ? (
        <div className="ds-stack-2">
          <p className="ds-t-body">{t('wishes.deleteConfirm', { title: wish.title })}</p>
          <DsButton variant="danger" disabled={busy} onClick={() => void run(() => commands.deleteWish(wish.id, 'delete-wish'))}>
            {t('common.confirmDelete')}
          </DsButton>
          <DsButton disabled={busy} onClick={() => setConfirmDelete(false)}>{t('common.cancel')}</DsButton>
        </div>
      ) : (
        <form id={formId} className="ds-stack-2" onSubmit={event => {
          event.preventDefault()
          void run(async () => commands.edit('wishes', wish.id, wishInput(title, draft, allowUnpricedPurchase)))
        }}>
          <DsField label={t('common.name')} value={title} maxLength={1000} required disabled={busy}
            onChange={event => setTitle(event.target.value)} />
          <WishFields draft={draft} onChange={setDraft} projects={projects} folders={folders} busy={busy} allowUnpricedPurchase={allowUnpricedPurchase} />
          <DsButton variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>{t('common.delete')}</DsButton>
        </form>
      )}
      {error && <p className="ds-field-error" role="alert">{error}</p>}
    </DsBottomSheet>
  )
}
