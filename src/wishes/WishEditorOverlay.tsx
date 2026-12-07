import { useId, useState } from 'react'
import { usePlannerCommands } from '../data/queries'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import type { Wish, WishFolder } from '../domain/types'
import { saveWishAndTaskLinks } from '../data/wishes'
import type { MissionState } from '../domain/mission-graph'
import { DsBottomSheet, DsButton, DsPrimaryButton } from '../ds/components'
import { t, useLocale } from '../i18n'
import { wishDraft, WishFields, wishInput, type WishLinks } from './WishFields'

export function WishEditorOverlay({ db, wish, folders, links, mission, close }: {
  db: PlannerDatabase
  wish: Wish
  folders: readonly WishFolder[]
  links: WishLinks
  mission: MissionState
  close: () => void
}) {
  const locale = useLocale()
  const commands = usePlannerCommands(db)
  const formId = useId()
  const [initial] = useState(() => wishDraft(wish.currency, null, wish, links.tasks.filter(task => task.blockedByWishId === wish.id).map(task => task.id)))
  const [title, setTitle] = useState(wish.title)
  const [draft, setDraft] = useState(initial)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [confirmEarly, setConfirmEarly] = useState(false)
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
    <DsBottomSheet
      open
      title={t(confirmDelete ? 'common.deleting' : 'common.edit', undefined, locale)}
      dirty={!confirmDelete && (title !== wish.title || JSON.stringify(draft) !== JSON.stringify(initial))}
      onClose={() => { if (!busy) close() }}
      footer={
        !confirmDelete ? (
          <DsPrimaryButton type="submit" form={formId} disabled={busy || !title.trim()}>
            {t(busy ? 'common.saving' : 'common.save', undefined, locale)}
          </DsPrimaryButton>
        ) : undefined
      }
    >
      {confirmDelete ? (
        <div className="ds-stack-3">
          <p className="ds-t-body">{t('wishes.deleteConfirm', { title: wish.title }, locale)}</p>
          <div className="ds-stack-1">
            <DsButton variant="danger" disabled={busy} onClick={() => void run(() => commands.deleteWish(wish.id, 'delete-wish'))}>
              {t('common.confirmDelete', undefined, locale)}
            </DsButton>
            <DsButton variant="secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>
              {t('common.cancel', undefined, locale)}
            </DsButton>
          </div>
        </div>
      ) : (
        <form
          id={formId}
          className="ds-stack-3"
          onSubmit={event => {
            event.preventDefault()
            void run(async () => saveWishAndTaskLinks(commands, wishInput(title, draft), draft.taskIds, { id: wish.id, taskIds: initial.taskIds }))
          }}
        >
          <input
            type="text"
            className="ds-quick-input"
            aria-label={t('common.name', undefined, locale)}
            placeholder={t('common.name', undefined, locale)}
            value={title}
            maxLength={1000}
            required
            disabled={busy}
            onChange={event => setTitle(event.target.value)}
          />
          <WishFields draft={draft} onChange={setDraft} links={links} folders={folders} busy={busy} wishId={wish.id} />
          {(mission.state === 'locked' || mission.state === 'waiting') && (
            <div className="ds-stack-1">
              {confirmEarly ? <>
                <p className="ds-t-meta">{t('wishes.confirmEarly', undefined, locale)}</p>
                <DsButton disabled={busy} onClick={() => void run(() => commands.purchaseWish(wish.id, true))}>
                  {t('wishes.completeEarly', undefined, locale)}
                </DsButton>
                <DsButton disabled={busy} onClick={() => setConfirmEarly(false)}>{t('common.cancel', undefined, locale)}</DsButton>
              </> : <DsButton disabled={busy} onClick={() => setConfirmEarly(true)}>
                {t('wishes.completeEarly', undefined, locale)}
              </DsButton>}
            </div>
          )}
          <DsButton variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
            {t('common.delete', undefined, locale)}
          </DsButton>
        </form>
      )}
      {error && <p className="ds-field-error" role="alert">{error}</p>}
    </DsBottomSheet>
  )
}
