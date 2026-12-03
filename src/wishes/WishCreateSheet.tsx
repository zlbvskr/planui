import { useEffect, useState } from 'react'
import type { PlannerDatabase } from '../data/database'
import { usePlannerCommands } from '../data/queries'
import { attempt } from '../data/errors'
import type { Wish, WishFolder } from '../domain/types'
import { formatWishCurrencyUnit, parseWishPriceInput } from '../domain/wishes'
import {
  DsBottomSheet,
  DsButton,
  DsChip,
  DsCollapsible,
  DsField,
  DsIcon,
  DsTextTabs,
} from '../ds/components'
import { t, useLocale } from '../i18n'
import { getCurrencySymbol, useCurrency } from '../settings/preferences'

/** «+» Quick-Add Sheet for Wishes — thin text tabs Wish | Folder */
export function WishCreateSheet({
  open,
  db,
  folders,
  initialFolderId,
  nextWishOrder,
  nextFolderOrder,
  onClose,
}: {
  open: boolean
  db: PlannerDatabase
  folders: readonly WishFolder[]
  initialFolderId: string | null
  nextWishOrder: number
  nextFolderOrder: number
  onClose: () => void
}) {
  const locale = useLocale()
  const currency = useCurrency()
  const commands = usePlannerCommands(db)
  const [kind, setKind] = useState<'wish' | 'folder'>('wish')
  const [title, setTitle] = useState('')
  const [priceText, setPriceText] = useState('')
  const [folderId, setFolderId] = useState<string>(initialFolderId ?? '')
  const [openPicker, setOpenPicker] = useState<'price' | 'folder' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setKind('wish')
      setTitle('')
      setPriceText('')
      setFolderId(initialFolderId ?? '')
      setOpenPicker(null)
      setError('')
    }
  }, [open, initialFolderId])

  const selectedFolder = folders.find(f => f.id === folderId)
  const isDirty = title.trim().length > 0 || priceText.trim().length > 0

  async function save() {
    if (!title.trim() || busy) return
    setError('')

    if (kind === 'folder') {
      setBusy(true)
      const r = await attempt(() => commands.create('wishFolders', { title, order: nextFolderOrder }))
      setBusy(false)
      if (r.ok) onClose()
      else setError(r.error.message)
      return
    }

    let parsedPrice: Wish['price'] = null
    try {
      parsedPrice = parseWishPriceInput(priceText, currency)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('wishes.checkPrice'))
      setOpenPicker('price')
      return
    }

    setBusy(true)
    const r = await attempt(() =>
      commands.create('wishes', {
        title,
        price: parsedPrice,
        saved: null,
        wishFolderId: folderId || null,
        order: nextWishOrder,
      }),
    )
    setBusy(false)
    if (r.ok) onClose()
    else setError(r.error.message)
  }

  return (
    <DsBottomSheet
      open={open}
      title={kind === 'wish' ? t('wishes.newWish', undefined, locale) : t('wishes.newFolder', undefined, locale)}
      dirty={isDirty}
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <form
        className="ds-stack-2"
        onSubmit={e => {
          e.preventDefault()
          void save()
        }}
      >
        <DsTextTabs
          ariaLabel={t('common.type', undefined, locale)}
          options={[
            { value: 'wish', label: t('wishes.wish', undefined, locale) },
            { value: 'folder', label: t('common.folder', undefined, locale) },
          ]}
          value={kind}
          onChange={next => {
            setKind(next)
            setOpenPicker(null)
            setError('')
          }}
        />

        <input
          type="text"
          className="ds-quick-input"
          aria-label={t('common.name', undefined, locale)}
          placeholder={
            kind === 'wish'
              ? t('wishes.wishPlaceholder', undefined, locale)
              : t('wishes.folderPlaceholder', undefined, locale)
          }
          required
          maxLength={1000}
          autoFocus
          enterKeyHint="done"
          disabled={busy}
          value={title}
          onChange={e => {
            setTitle(e.target.value)
            setError('')
          }}
        />

        <div className="ds-quick-bar">
          <div className="ds-quick-chips">
            {kind === 'wish' && (
              <>
                <DsChip
                  active={Boolean(priceText.trim()) || openPicker === 'price'}
                  onClick={() => setOpenPicker(p => (p === 'price' ? null : 'price'))}
                >
                  <DsIcon name="wallet" size={15} />
                  <span className="ds-num">
                    {priceText.trim()
                      ? `${priceText.trim()}\u00A0${getCurrencySymbol(currency)}`
                      : t('common.price', undefined, locale)}
                  </span>
                </DsChip>

                {folders.length > 0 && (
                  <DsChip
                    active={Boolean(folderId) || openPicker === 'folder'}
                    onClick={() => setOpenPicker(p => (p === 'folder' ? null : 'folder'))}
                  >
                    <DsIcon name="projects" size={15} />
                    <span>{selectedFolder?.title ?? t('common.folder', undefined, locale)}</span>
                  </DsChip>
                )}
              </>
            )}
          </div>

          <DsButton
            type="submit"
            variant="circle-primary"
            disabled={busy || !title.trim()}
            aria-label={t('common.create', undefined, locale)}
          >
            <DsIcon name="arrowUp" size={20} />
          </DsButton>
        </div>

        <DsCollapsible open={kind === 'wish' && openPicker === 'price'}>
          <div className="ds-quick-popover">
            <DsField
              label={t('wishes.priceLabel', { unit: formatWishCurrencyUnit(currency) }, locale)}
              placeholder={t('wishes.pricePlaceholder', undefined, locale)}
              inputMode="decimal"
              disabled={busy}
              value={priceText}
              onChange={e => {
                setPriceText(e.target.value)
                setError('')
              }}
            />
          </div>
        </DsCollapsible>

        <DsCollapsible open={kind === 'wish' && openPicker === 'folder' && folders.length > 0}>
          <div className="ds-quick-popover">
            <div className="ds-chip-row" role="group" aria-label={t('common.folder', undefined, locale)}>
              <DsChip
                active={folderId === ''}
                onClick={() => {
                  setFolderId('')
                  setOpenPicker(null)
                }}
              >
                {t('common.noFolder', undefined, locale)}
              </DsChip>
              {folders.map(folder => (
                <DsChip
                  key={folder.id}
                  active={folderId === folder.id}
                  onClick={() => {
                    setFolderId(folder.id)
                    setOpenPicker(null)
                  }}
                >
                  {folder.title}
                </DsChip>
              ))}
            </div>
          </div>
        </DsCollapsible>

        {error && (
          <p role="alert" className="ds-field-error">
            {error}
          </p>
        )}
      </form>
    </DsBottomSheet>
  )
}
