import { useId, useState } from 'react'
import type { PlannerDatabase } from '../data/database'
import { usePlannerCommands } from '../data/queries'
import { attempt } from '../data/errors'
import type { Project, WishFolder } from '../domain/types'
import { DsBottomSheet, DsButton, DsField, DsTextTabs } from '../ds/components'
import { t, useLocale } from '../i18n'
import { useCurrency } from '../settings/preferences'
import { wishDraft, WishFields, wishInput } from './WishFields'

export function WishCreateSheet({ db, folders, projects, initialFolderId, nextWishOrder, nextFolderOrder, onClose }: {
  db: PlannerDatabase
  folders: readonly WishFolder[]
  projects: readonly Project[]
  initialFolderId: string | null
  nextWishOrder: number
  nextFolderOrder: number
  onClose: () => void
}) {
  useLocale()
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
      return commands.create('wishes', { ...wishInput(title, draft), order: nextWishOrder })
    })
    setBusy(false)
    if (result.ok) onClose()
    else setError(result.error.message)
  }

  return (
    <DsBottomSheet open title={t(kind === 'wish' ? 'wishes.newWish' : 'wishes.newFolder')}
      dirty={Boolean(title.trim()) || JSON.stringify(draft) !== JSON.stringify(wishDraft(currency, initialFolderId))}
      onClose={() => { if (!busy) onClose() }}
      footer={<DsButton type="submit" form={formId} variant="primary" disabled={busy || !title.trim()}>
        {t(busy ? 'common.saving' : 'common.create')}
      </DsButton>}>
      <form id={formId} className="ds-stack-2" onSubmit={event => { event.preventDefault(); void save() }}>
        <DsTextTabs ariaLabel={t('common.type')} options={[
          { value: 'wish', label: t('wishes.wish') },
          { value: 'folder', label: t('common.folder') },
        ]} value={kind} onChange={next => { setKind(next); setError('') }} />
        <DsField label={t('common.name')} placeholder={t(kind === 'wish' ? 'wishes.wishPlaceholder' : 'wishes.folderPlaceholder')}
          required maxLength={1000} disabled={busy} value={title} onChange={event => setTitle(event.target.value)} />
        {kind === 'wish' && <WishFields draft={draft} onChange={setDraft} projects={projects} folders={folders} busy={busy} />}
        {error && <p className="ds-field-error" role="alert">{error}</p>}
      </form>
    </DsBottomSheet>
  )
}
