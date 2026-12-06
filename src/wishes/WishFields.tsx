import type { Inputs, Project, Stage, Task, Wish, WishFolder } from '../domain/types'
import { WISH_KINDS, WISH_URGENCIES } from '../domain/schemas'
import { formatWishCurrencyUnit, fromMinorUnits, parseWishPriceInput, toMinorUnits, wishPriceToInput } from '../domain/wishes'
import { DsChip, DsDateField, DsField, DsFormGroup, DsSegmented, DsSelect } from '../ds/components'
import { t, useLocale } from '../i18n'
import { CURRENCY_CODES } from '../settings/preferences'

export type WishLinks = { projects: readonly Project[]; stages: readonly Stage[]; tasks: readonly Task[] }

export function wishDraft(currency: string, folderId: string | null, wish?: Wish, taskIds: readonly string[] = []) {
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
    blockedByStageId: wish?.blockedByStageId ?? '',
    unlockAt: wish?.unlockAt ?? '',
    seasonTag: wish?.seasonTag ?? 'any' as const,
    unlocks: wish?.unlocksProjectId ?? '',
    taskIds: [...taskIds],
  }
}

type WishDraft = ReturnType<typeof wishDraft>

export function wishInput(title: string, draft: WishDraft): Inputs['wishes'] {
  const price = parseWishPriceInput(draft.price, draft.currency)
  if (draft.kind === 'obligation' && !price) throw new Error(t('wishes.amountRequired'))
  return {
    title, price, currency: draft.currency, kind: draft.kind, urgency: draft.urgency,
    saved: draft.kind === 'leisure' ? null : parseWishPriceInput(draft.saved, draft.savedCurrency),
    deadline: draft.kind === 'obligation' ? draft.deadline || null : null,
    tags: draft.kind === 'leisure' ? [...new Set(draft.tags.split(',').map(tag => tag.trim()).filter(Boolean))] : [],
    wishFolderId: draft.folderId || null,
    blockedByProjectId: draft.blockedBy || null,
    blockedByStageId: draft.blockedByStageId || null,
    unlockAt: draft.unlockAt || null,
    seasonTag: draft.seasonTag,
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

export function WishFields({ draft, onChange, links, folders, busy, wishId }: {
  draft: WishDraft
  onChange: (draft: WishDraft) => void
  links: WishLinks
  folders: readonly WishFolder[]
  busy: boolean
  wishId?: string
}) {
  const locale = useLocale()
  const { projects, stages, tasks } = links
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
  const projectTitles = new Map(projects.map(project => [project.id, project.title]))
  const taskLabel = (task: Task) => [task.title, projectTitles.get(task.projectId ?? '')].filter(Boolean).join(' · ')
  const selectedTasks = tasks.filter(task => draft.taskIds.includes(task.id))
  const linkableTasks = tasks.filter(task => task.projectId && !task.completedAt &&
    (!task.blockedByWishId || task.blockedByWishId === wishId) && !draft.taskIds.includes(task.id))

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
        required={draft.kind === 'obligation'}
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

      {stages.length > 0 && (
        <DsSelect
          label={t('wishes.blockedByStageField', undefined, locale)}
          value={draft.blockedByStageId}
          options={[
            { value: '', label: t('wishes.noStage', undefined, locale) },
            ...stages.map(stage => ({ value: stage.id, label: [stage.title, projectTitles.get(stage.projectId)].filter(Boolean).join(' · ') })),
          ]}
          disabled={busy}
          onChange={id => set('blockedByStageId', id)}
        />
      )}

      <DsDateField label={t('mission.unlockAt', undefined, locale)} allowClear value={draft.unlockAt} onChange={date => set('unlockAt', date)} />
      <DsSelect
        label={t('wishes.seasonFilter', undefined, locale)}
        value={draft.seasonTag}
        options={(['any', 'winter', 'warm'] as const).map(value => ({ value, label: t(`wishes.season.${value}`, undefined, locale) }))}
        disabled={busy}
        onChange={value => set('seasonTag', value as WishDraft['seasonTag'])}
      />

      {selectedTasks.length > 0 && (
        <div className="ds-chip-row" role="group" aria-label={t('wishes.linkedTasks', undefined, locale)}>
          {selectedTasks.map(task => (
            <DsChip key={task.id} disabled={busy} onClear={() => set('taskIds', draft.taskIds.filter(id => id !== task.id))}>
              {taskLabel(task)}
            </DsChip>
          ))}
        </div>
      )}
      {linkableTasks.length > 0 && (
        <DsSelect
          label={t('wishes.unlocksTasks', undefined, locale)}
          value=""
          options={[
            { value: '', label: t('common.add', undefined, locale) },
            ...linkableTasks.map(task => ({ value: task.id, label: taskLabel(task) })),
          ]}
          disabled={busy}
          onChange={id => { if (id) set('taskIds', [...draft.taskIds, id]) }}
        />
      )}
    </div>
  )
}
