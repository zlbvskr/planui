import type { Inputs, Project, Wish, WishFolder } from '../domain/types'
import { WISH_KINDS, WISH_URGENCIES } from '../domain/schemas'
import { formatWishCurrencyUnit, fromMinorUnits, parseWishPriceInput, toMinorUnits, wishPriceToInput } from '../domain/wishes'
import { DsDateField, DsField, DsFormGroup, DsSegmented, DsSelect } from '../ds/components'
import { t, useLocale } from '../i18n'
import { CURRENCY_CODES } from '../settings/preferences'

export function wishDraft(currency: string, folderId: string | null, wish?: Wish) {
  return {
    kind: wish?.kind ?? 'purchase' as const,
    urgency: wish?.urgency ?? 'flexible' as const,
    currency: wish?.currency ?? currency,
    price: wishPriceToInput(wish?.price ?? null),
    saved: wishPriceToInput(wish?.saved ?? null),
    savedCurrency: wish?.saved?.currency ?? wish?.currency ?? currency,
    deadline: wish?.deadline ?? '',
    tags: wish?.tags.join(', ') ?? '',
    folderId: (wish ? wish.wishFolderId : folderId) ?? '',
    blockedBy: wish?.blockedByProjectId ?? '',
    unlocks: wish?.unlocksProjectId ?? '',
  }
}

type WishDraft = ReturnType<typeof wishDraft>

export function wishInput(title: string, draft: WishDraft, allowUnpricedPurchase = false): Inputs['wishes'] {
  const price = parseWishPriceInput(draft.price, draft.currency)
  if ((draft.kind === 'obligation' || (draft.kind === 'purchase' && !allowUnpricedPurchase)) && !price) throw new Error(t('wishes.amountRequired'))
  return {
    title, price, currency: draft.currency, kind: draft.kind, urgency: draft.urgency,
    saved: draft.kind === 'leisure' ? null : parseWishPriceInput(draft.saved, draft.savedCurrency),
    deadline: draft.kind === 'obligation' ? draft.deadline || null : null,
    tags: draft.kind === 'leisure' ? [...new Set(draft.tags.split(',').map(tag => tag.trim()).filter(Boolean))] : [],
    wishFolderId: draft.folderId || null,
    blockedByProjectId: draft.blockedBy || null,
    unlocksProjectId: draft.unlocks || null,
  }
}

function sliderAmount(value: string, currency: string): bigint {
  try {
    const amount = parseWishPriceInput(value, currency)
    return amount ? toMinorUnits(amount.amount) : 0n
  } catch {
    return 0n
  }
}

export function WishFields({ draft, onChange, projects, folders, busy, allowUnpricedPurchase = false }: {
  draft: WishDraft
  onChange: (draft: WishDraft) => void
  projects: readonly Project[]
  folders: readonly WishFolder[]
  busy: boolean
  allowUnpricedPurchase?: boolean
}) {
  const locale = useLocale()
  const set = <K extends keyof WishDraft>(key: K, value: WishDraft[K]) => onChange({ ...draft, [key]: value })
  const unit = formatWishCurrencyUnit(draft.currency)
  const price = sliderAmount(draft.price, draft.currency)
  const saved = sliderAmount(draft.saved, draft.currency)
  const max = price > BigInt(Number.MAX_SAFE_INTEGER) ? 10_000n : price
  const slider = price > 0n ? Number((saved < price ? saved : price) * max / price) : 0
  const currencies: readonly string[] = CURRENCY_CODES.includes(draft.currency as typeof CURRENCY_CODES[number])
    ? CURRENCY_CODES : [...CURRENCY_CODES, draft.currency]

  const kindOptions = WISH_KINDS.map(kind => ({
    value: kind,
    label: t(`wishes.kind.${kind}`, undefined, locale),
  }))

  const urgencyOptions = WISH_URGENCIES.map(urgency => ({
    value: urgency,
    label: t(`wishes.urgency.${urgency}`, undefined, locale),
  }))

  const currencyOptions = currencies.map(code => ({ value: code, label: code }))

  const folderOptions = [
    { value: '', label: t('common.noFolder', undefined, locale) },
    ...folders.map(folder => ({ value: folder.id, label: folder.title })),
  ]

  const projectOptions = [
    { value: '', label: t('common.noProject', undefined, locale) },
    ...projects.map(project => ({ value: project.id, label: project.title })),
  ]

  return (
    <div className="ds-stack-3">
      <div className="ds-field">
        <span className="ds-field-label">{t('common.type', undefined, locale)}</span>
        <DsSegmented<Wish['kind']>
          ariaLabel={t('common.type', undefined, locale)}
          options={kindOptions}
          value={draft.kind}
          disabled={busy}
          onChange={kind => set('kind', kind)}
        />
      </div>

      <div className="ds-field">
        <span className="ds-field-label">{t('wishes.urgency', undefined, locale)}</span>
        <DsSegmented<Wish['urgency']>
          ariaLabel={t('wishes.urgency', undefined, locale)}
          options={urgencyOptions}
          value={draft.urgency}
          disabled={busy}
          onChange={urgency => set('urgency', urgency)}
        />
      </div>

      <DsSelect
        label={t('goals.financeCurrency', undefined, locale)}
        value={draft.currency}
        options={currencyOptions}
        disabled={busy}
        onChange={nextCurrency => onChange({ ...draft, currency: nextCurrency, savedCurrency: nextCurrency })}
      />

      <DsField
        label={t(draft.kind === 'obligation' ? 'wishes.amountLabel' : 'wishes.priceLabel', { unit }, locale)}
        inputMode="decimal"
        required={draft.kind === 'obligation' || (draft.kind === 'purchase' && !allowUnpricedPurchase)}
        disabled={busy}
        value={draft.price}
        onChange={e => set('price', e.target.value)}
      />

      {draft.kind !== 'leisure' && (
        <>
          <DsField
            label={t('wishes.savedLabel', { unit: formatWishCurrencyUnit(draft.savedCurrency) }, locale)}
            inputMode="decimal"
            disabled={busy}
            value={draft.saved}
            onChange={e => set('saved', e.target.value)}
          />
          {price > 0n && draft.savedCurrency === draft.currency && (
            <input
              type="range"
              aria-label={t('wishes.savedSlider', undefined, locale)}
              min={0}
              max={Number(max)}
              value={slider}
              disabled={busy}
              onChange={e => set('saved', fromMinorUnits(BigInt(e.target.value) * price / max))}
            />
          )}
        </>
      )}

      {draft.kind === 'obligation' && (
        <DsFormGroup>
          <DsDateField
            label={t('common.deadline', undefined, locale)}
            allowClear
            value={draft.deadline}
            onChange={value => set('deadline', value)}
          />
        </DsFormGroup>
      )}

      {draft.kind === 'leisure' && (
        <DsField
          label={t('wishes.tags', undefined, locale)}
          value={draft.tags}
          disabled={busy}
          onChange={e => set('tags', e.target.value)}
        />
      )}

      {folders.length > 0 && (
        <DsSelect
          label={t('common.folder', undefined, locale)}
          value={draft.folderId}
          options={folderOptions}
          disabled={busy}
          onChange={folderId => set('folderId', folderId)}
        />
      )}

      {projects.length > 0 && (['blockedBy', 'unlocks'] as const).map(key => (
        <DsSelect
          key={key}
          label={t(`wishes.link.${key}`, undefined, locale)}
          value={draft[key]}
          options={projectOptions}
          disabled={busy}
          onChange={projectId => set(key, projectId)}
        />
      ))}
    </div>
  )
}
