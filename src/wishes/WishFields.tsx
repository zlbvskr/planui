import type { Inputs, Project, Wish, WishFolder } from '../domain/types'
import { WISH_KINDS, WISH_URGENCIES } from '../domain/schemas'
import { formatWishCurrencyUnit, fromMinorUnits, parseWishPriceInput, toMinorUnits, wishPriceToInput } from '../domain/wishes'
import { DsDateField, DsField, DsFormGroup } from '../ds/components'
import { t } from '../i18n'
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
  const set = <K extends keyof WishDraft>(key: K, value: WishDraft[K]) => onChange({ ...draft, [key]: value })
  const unit = formatWishCurrencyUnit(draft.currency)
  const price = sliderAmount(draft.price, draft.currency)
  const saved = sliderAmount(draft.saved, draft.currency)
  const max = price > BigInt(Number.MAX_SAFE_INTEGER) ? 10_000n : price
  const slider = price > 0n ? Number((saved < price ? saved : price) * max / price) : 0
  const currencies: readonly string[] = CURRENCY_CODES.includes(draft.currency as typeof CURRENCY_CODES[number])
    ? CURRENCY_CODES : [...CURRENCY_CODES, draft.currency]

  return (
    <DsFormGroup>
      <div className="ds-form-group-pad ds-stack-2">
        <label className="ds-field">
          <span>{t('common.type')}</span>
          <select className="ds-input" aria-label={t('common.type')} disabled={busy} value={draft.kind} onChange={e => set('kind', e.target.value as Wish['kind'])}>
            {WISH_KINDS.map(kind => <option key={kind} value={kind}>{t(`wishes.kind.${kind}`)}</option>)}
          </select>
        </label>
        <label className="ds-field">
          <span>{t('wishes.urgency')}</span>
          <select className="ds-input" aria-label={t('wishes.urgency')} disabled={busy} value={draft.urgency} onChange={e => set('urgency', e.target.value as Wish['urgency'])}>
            {WISH_URGENCIES.map(urgency => <option key={urgency} value={urgency}>{t(`wishes.urgency.${urgency}`)}</option>)}
          </select>
        </label>
        <label className="ds-field">
          <span>{t('goals.financeCurrency')}</span>
          <select className="ds-input" aria-label={t('goals.financeCurrency')} disabled={busy} value={draft.currency} onChange={e => onChange({ ...draft, currency: e.target.value, savedCurrency: e.target.value })}>
            {currencies.map(currency => <option key={currency}>{currency}</option>)}
          </select>
        </label>
        <DsField label={t(draft.kind === 'obligation' ? 'wishes.amountLabel' : 'wishes.priceLabel', { unit })}
          inputMode="decimal" required={draft.kind === 'obligation' || (draft.kind === 'purchase' && !allowUnpricedPurchase)} disabled={busy}
          value={draft.price} onChange={e => set('price', e.target.value)} />
        {draft.kind !== 'leisure' && (
          <>
            <DsField label={t('wishes.savedLabel', { unit: formatWishCurrencyUnit(draft.savedCurrency) })} inputMode="decimal" disabled={busy}
              value={draft.saved} onChange={e => set('saved', e.target.value)} />
            {price > 0n && draft.savedCurrency === draft.currency && <input type="range" aria-label={t('wishes.savedSlider')} min={0} max={Number(max)} value={slider}
              disabled={busy} onChange={e => set('saved', fromMinorUnits(BigInt(e.target.value) * price / max))} />}
          </>
        )}
        {draft.kind === 'obligation' && <DsDateField label={t('common.deadline')} allowClear value={draft.deadline}
          onChange={value => set('deadline', value)} />}
        {draft.kind === 'leisure' && <DsField label={t('wishes.tags')} value={draft.tags} disabled={busy}
          onChange={e => set('tags', e.target.value)} />}
        {folders.length > 0 && <label className="ds-field">
          <span>{t('common.folder')}</span>
          <select className="ds-input" aria-label={t('common.folder')} disabled={busy} value={draft.folderId} onChange={e => set('folderId', e.target.value)}>
            <option value="">{t('common.noFolder')}</option>
            {folders.map(folder => <option key={folder.id} value={folder.id}>{folder.title}</option>)}
          </select>
        </label>}
        {projects.length > 0 && (['blockedBy', 'unlocks'] as const).map(key => (
          <label className="ds-field" key={key}>
            <span>{t(`wishes.link.${key}`)}</span>
            <select className="ds-input" aria-label={t(`wishes.link.${key}`)} disabled={busy} value={draft[key]} onChange={e => set(key, e.target.value)}>
              <option value="">{t('common.noProject')}</option>
              {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
            </select>
          </label>
        ))}
      </div>
    </DsFormGroup>
  )
}
