import { useState } from 'react'
import { usePlannerCommands } from '../data/queries'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import type { Wish, WishFolder } from '../domain/types'
import {
  formatWishCurrencyUnit,
  parseWishPriceInput,
  wishPriceToInput,
} from '../domain/wishes'
import {
  DsBottomSheet,
  DsButton,
  DsChip,
  DsField,
  DsFieldPair,
  DsFormGroup,
} from '../ds/components'
import { t, useLocale } from '../i18n'
import { useCurrency } from '../settings/preferences'

export function WishEditorOverlay({
  db,
  wish,
  folders,
  initialFolderId,
  nextOrder,
  close,
}: {
  db: PlannerDatabase
  wish?: Wish
  folders: readonly WishFolder[]
  initialFolderId: string | null
  nextOrder: number
  close: () => void
}) {
  useLocale()
  const activeCurrency = useCurrency()
  const commands = usePlannerCommands(db)
  const currency = activeCurrency
  const currencyUnit = formatWishCurrencyUnit(currency)

  const initialTitle = wish?.title ?? ''
  const initialPrice = wishPriceToInput(wish?.price ?? null)
  const initialSaved = wishPriceToInput(wish?.saved ?? null)
  const initialFolder = wish ? wish.wishFolderId ?? '' : initialFolderId ?? ''

  const [title, setTitle] = useState(initialTitle)
  const [priceText, setPriceText] = useState(initialPrice)
  const [savedText, setSavedText] = useState(initialSaved)
  const [folderId, setFolderId] = useState<string>(initialFolder)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [invalidField, setInvalidField] = useState<'price' | 'saved' | null>(null)

  const dirty =
    title !== initialTitle ||
    priceText !== initialPrice ||
    savedText !== initialSaved ||
    folderId !== initialFolder

  async function save() {
    setError('')
    setInvalidField(null)

    let parsedPrice: Wish['price']
    try {
      parsedPrice = parseWishPriceInput(priceText, currency)
    } catch (err) {
      setInvalidField('price')
      setError(err instanceof Error ? err.message : t('wishes.checkPrice'))
      return
    }

    let parsedSaved: Wish['saved']
    try {
      parsedSaved = parseWishPriceInput(savedText, currency)
    } catch (err) {
      setInvalidField('saved')
      setError(err instanceof Error ? err.message : t('wishes.checkSaved'))
      return
    }

    setBusy(true)
    const r = await attempt(() => {
      if (wish) {
        return commands.edit('wishes', wish.id, {
          title,
          price: parsedPrice,
          saved: parsedSaved,
          wishFolderId: folderId || null,
        })
      }
      return commands.create('wishes', {
        title,
        price: parsedPrice,
        saved: parsedSaved,
        wishFolderId: folderId || null,
        order: nextOrder,
      })
    })
    setBusy(false)

    if (r.ok) close()
    else setError(r.error.message)
  }

  async function remove() {
    if (!wish) return
    setBusy(true)
    setError('')
    const r = await attempt(() => commands.deleteWish(wish.id, 'delete-wish'))
    setBusy(false)
    if (r.ok) close()
    else setError(r.error.message)
  }

  const formId = 'wish-editor-form'

  return (
    <DsBottomSheet
      open
      title={wish ? t('common.edit') : t('wishes.newWish')}
      dirty={!confirmDelete && dirty}
      onClose={() => {
        if (!busy) close()
      }}
      footer={
        !confirmDelete ? (
          <DsButton
            type="submit"
            form={formId}
            variant="primary"
            disabled={busy || !title.trim()}
          >
            {busy ? t('common.saving') : wish ? t('common.save') : t('common.create')}
          </DsButton>
        ) : undefined
      }
    >
      {!confirmDelete ? (
        <form
          id={formId}
          className="ds-stack-2"
          onSubmit={e => {
            e.preventDefault()
            void save()
          }}
        >
          <DsFormGroup>
            <div className="ds-form-group-pad ds-stack-2">
              <DsField
                label={t('common.name')}
                placeholder={t('wishes.wishPlaceholder')}
                required
                maxLength={1000}
                disabled={busy}
                value={title}
                onChange={e => {
                  setTitle(e.target.value)
                  setError('')
                }}
              />

              <DsFieldPair>
                <DsField
                  label={t('wishes.priceLabel', { unit: currencyUnit })}
                  placeholder={t('wishes.pricePlaceholder')}
                  inputMode="decimal"
                  disabled={busy}
                  value={priceText}
                  error={invalidField === 'price' ? error : undefined}
                  onChange={e => {
                    setPriceText(e.target.value)
                    setInvalidField(null)
                    setError('')
                  }}
                />
                <DsField
                  label={t('wishes.savedLabel', { unit: currencyUnit })}
                  placeholder={t('wishes.pricePlaceholder')}
                  inputMode="decimal"
                  disabled={busy}
                  value={savedText}
                  error={invalidField === 'saved' ? error : undefined}
                  onChange={e => {
                    setSavedText(e.target.value)
                    setInvalidField(null)
                    setError('')
                  }}
                />
              </DsFieldPair>
            </div>
          </DsFormGroup>

          {folders.length > 0 && (
            <DsFormGroup title={t('common.folder')}>
              <div className="ds-form-group-pad">
                <div className="ds-chip-row" role="group" aria-label={t('common.folder')}>
                  <DsChip active={folderId === ''} onClick={() => setFolderId('')}>
                    {t('common.noFolder')}
                  </DsChip>
                  {folders.map(folder => (
                    <DsChip
                      key={folder.id}
                      active={folderId === folder.id}
                      onClick={() => setFolderId(folder.id)}
                    >
                      {folder.title}
                    </DsChip>
                  ))}
                </div>
              </div>
            </DsFormGroup>
          )}

          {error && !invalidField && (
            <p className="ds-field-error" role="alert">
              {error}
            </p>
          )}

          {wish && (
            <DsButton variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
              {t('common.delete')}
            </DsButton>
          )}
        </form>
      ) : (
        <div className="ds-stack-2">
          <p className="ds-t-body">{t('wishes.deleteConfirm', { title: wish?.title ?? '' })}</p>
          {error && (
            <p className="ds-field-error" role="alert">
              {error}
            </p>
          )}
          <DsButton
            variant="danger"
            disabled={busy}
            onClick={() => {
              void remove()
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
