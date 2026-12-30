import { useId, useState } from 'react'
import type { PlannerDatabase } from '../data/database'
import { usePlannerCommands } from '../data/queries'
import { attempt } from '../data/errors'
import type { WishFolder } from '../domain/types'
import { saveWishAndTaskLinks } from '../data/wishes'
import { DsBottomSheet, DsPrimaryButton, DsSegmented } from '../ds/components'
import { shouldAutoFocusOnOpen } from '../ds/useVisualViewport'
import { t, useLocale } from '../i18n'
import { useCurrency } from '../settings/preferences'
import { wishDraft, WishFields, wishInput, type WishLinks } from './WishFields'

export function WishCreateSheet({ db, folders, links, initialFolderId, nextWishOrder, nextFolderOrder, onClose }: {
  db: PlannerDatabase
  folders: readonly WishFolder[]
  links: WishLinks
  initialFolderId: string | null
  nextWishOrder: number
  nextFolderOrder: number
  onClose: () => void
}) {
  const locale = useLocale()
  const currency = useCurrency()
  const commands = usePlannerCommands(db)
  const formId = useId()
  const [kind, setKind] = useState<'wish' | 'folder'>('wish')
  const [title, setTitle] = useState('')
  const [draft, setDraft] = useState(() => wishDraft(currency, initialFolderId))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    if (!title.trim() || busy) return
    setBusy(true)
    setError('')
    const result = await attempt(async () => {
      if (kind === 'folder') return commands.create('wishFolders', { title, order: nextFolderOrder, parentFolderId: initialFolderId })
      return saveWishAndTaskLinks(commands, { ...wishInput(title, draft), order: nextWishOrder }, draft.taskIds)
    })
    setBusy(false)
    if (result.ok) onClose()
    else setError(result.error.message)
  }

  return (
    <DsBottomSheet
      open
      title={t(kind === 'wish' ? 'wishes.newWish' : 'wishes.newFolder', undefined, locale)}
      dirty={Boolean(title.trim()) || JSON.stringify(draft) !== JSON.stringify(wishDraft(currency, initialFolderId))}
      onClose={() => { if (!busy) onClose() }}
      footer={
        <DsPrimaryButton type="submit" form={formId} disabled={busy || !title.trim()}>
          {t(busy ? 'common.saving' : 'common.create', undefined, locale)}
        </DsPrimaryButton>
      }
    >
      <form id={formId} className="ds-stack-3" onSubmit={event => { event.preventDefault(); void save() }}>
        <DsSegmented
          ariaLabel={t('common.type', undefined, locale)}
          options={[
            { value: 'wish', label: t('wishes.wish', undefined, locale) },
            { value: 'folder', label: t('common.folder', undefined, locale) },
          ]}
          value={kind}
          disabled={busy}
          onChange={next => { setKind(next); setError('') }}
        />

        <input
          type="text"
          className="ds-quick-input"
          aria-label={t('common.name', undefined, locale)}
          placeholder={t(kind === 'wish' ? 'wishes.wishPlaceholder' : 'wishes.folderPlaceholder', undefined, locale)}
          required
          autoFocus={shouldAutoFocusOnOpen()}
          maxLength={1000}
          disabled={busy}
          value={title}
          onChange={event => {
            setTitle(event.target.value)
            setError('')
          }}
        />

        {kind === 'wish' && (
          <WishFields draft={draft} onChange={setDraft} links={links} folders={folders} busy={busy} />
        )}

        {error && <p className="ds-field-error" role="alert">{error}</p>}
      </form>
    </DsBottomSheet>
  )
}
