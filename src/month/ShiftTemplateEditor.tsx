import { useId, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { PlannerDatabase } from '../data/database'
import type { ShiftTemplate } from '../domain/types'
import { usePlannerCommands } from '../data/queries'
import { attempt } from '../data/errors'
import { shiftTemplateDraft, shiftTemplateInput } from '../time/shifts'
import type { ShiftTemplateDraft } from '../time/shifts'
import {
  DsBottomSheet,
  DsButton,
  DsColorDots,
  DsFormGroup,
  DsFormRow,
  DsIcon,
  DsSwitch,
  DsTimeField,
} from '../ds/components'
import { DS_SHIFT_COLORS } from '../ds/tokens'
import { t, useLocale } from '../i18n'

export function ShiftTemplateEditor({
  db,
  id,
  close,
  onDeleted,
}: {
  db: PlannerDatabase
  id?: string
  close: () => void
  onDeleted?: (deletedId: string) => void
}) {
  const locale = useLocale()
  const result = useLiveQuery(
    () => attempt(async () => (id ? await db.entity('shiftTemplates').get(id) : null)),
    [db, id],
  )

  if (!result) {
    return (
      <DsBottomSheet
        open
        title={id ? t('common.edit', undefined, locale) : t('shiftTemplate.new', undefined, locale)}
        onClose={close}
      >
        <p className="ds-t-meta" role="status">{t('common.loading', undefined, locale)}</p>
      </DsBottomSheet>
    )
  }

  if (!result.ok) {
    return (
      <DsBottomSheet
        open
        title={id ? t('common.edit', undefined, locale) : t('shiftTemplate.new', undefined, locale)}
        onClose={close}
      >
        <p className="ds-field-error" role="alert">{result.error.message}</p>
      </DsBottomSheet>
    )
  }

  if (id && !result.value) {
    return (
      <DsBottomSheet
        open
        title={t('common.edit', undefined, locale)}
        onClose={close}
      >
        <p className="ds-t-meta" role="status">{t('shiftTemplate.deleted', undefined, locale)}</p>
      </DsBottomSheet>
    )
  }

  return (
    <ShiftTemplateFormSheet
      db={db}
      template={result.value ?? undefined}
      close={close}
      onDeleted={onDeleted}
    />
  )
}

function ShiftTemplateFormSheet({
  db,
  template,
  close,
  onDeleted,
}: {
  db: PlannerDatabase
  template?: ShiftTemplate
  close: () => void
  onDeleted?: (deletedId: string) => void
}) {
  const locale = useLocale()
  const formId = useId()
  const commands = usePlannerCommands(db)
  const [initialDraft] = useState<ShiftTemplateDraft>(() => {
    const base = shiftTemplateDraft(template)
    return template ? base : { ...base, color: DS_SHIFT_COLORS.day }
  })
  const [draft, setDraft] = useState<ShiftTemplateDraft>(initialDraft)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)

  const edit = (patch: Partial<ShiftTemplateDraft>) => {
    setDraft(current => ({ ...current, ...patch }))
    setError('')
  }

  const isDirty =
    draft.label !== initialDraft.label ||
    draft.startTime !== initialDraft.startTime ||
    draft.endTime !== initialDraft.endTime ||
    draft.endDayOffset !== initialDraft.endDayOffset ||
    draft.color !== initialDraft.color

  async function save() {
    setError('')
    let input
    try {
      input = shiftTemplateInput(draft)
    } catch (cause) {
      setError(cause instanceof RangeError ? cause.message : t('shiftTemplate.checkFields', undefined, locale))
      return
    }
    setBusy(true)
    const result = await attempt(() =>
      template ? commands.edit('shiftTemplates', template.id, input) : commands.create('shiftTemplates', input),
    )
    setBusy(false)
    if (result.ok) close()
    else setError(result.error.message)
  }

  async function remove() {
    if (!template) return
    setBusy(true)
    setError('')
    const result = await attempt(() => commands.removeContainer('shiftTemplates', template.id))
    setBusy(false)
    if (result.ok) {
      onDeleted?.(template.id)
      close()
    } else {
      setError(result.error.message)
    }
  }

  return (
    <DsBottomSheet
      open
      title={template ? t('common.edit', undefined, locale) : t('shiftTemplate.new', undefined, locale)}
      dirty={isDirty}
      onClose={() => {
        if (!busy) close()
      }}
      footer={
        <DsButton type="submit" form={formId} variant="primary" disabled={busy || !draft.label.trim()}>
          {busy
            ? t('common.saving', undefined, locale)
            : template
              ? t('common.save', undefined, locale)
              : t('common.create', undefined, locale)}
        </DsButton>
      }
    >
      <form
        id={formId}
        className="ds-stack-2"
        onSubmit={e => {
          e.preventDefault()
          void save()
        }}
      >
        <DsFormGroup>
          <div className="ds-form-row-input-wrap">
            <input
              type="text"
              className="ds-form-row-input"
              aria-label={t('common.name', undefined, locale)}
              placeholder={t('shiftTemplate.labelPlaceholder', undefined, locale)}
              required
              maxLength={1000}
              disabled={busy}
              value={draft.label}
              onChange={e => edit({ label: e.target.value })}
            />
          </div>
        </DsFormGroup>

        <DsFormGroup>
          <DsTimeField
            label={t('common.start', undefined, locale)}
            value={draft.startTime}
            onChange={startTime => edit({ startTime })}
          />
          <DsTimeField
            label={t('common.end', undefined, locale)}
            value={draft.endTime}
            onChange={endTime => edit({ endTime })}
          />
          <DsFormRow label={t('shiftTemplate.overnight', undefined, locale)}>
            <DsSwitch
              checked={draft.endDayOffset === 1}
              disabled={busy}
              ariaLabel={t('shiftTemplate.overnight', undefined, locale)}
              onChange={checked => edit({ endDayOffset: checked ? 1 : 0 })}
            />
          </DsFormRow>
        </DsFormGroup>

        <DsFormGroup title={t('common.color', undefined, locale)}>
          <div className="ds-form-row">
            <DsIcon name="palette" size={18} />
            <div style={{ flex: 1, minWidth: 0, overflowX: 'auto' }}>
              <DsColorDots value={draft.color} onChange={color => edit({ color })} />
            </div>
          </div>
        </DsFormGroup>

        {error && (
          <p className="ds-field-error" role="alert">
            {error}
          </p>
        )}

        {template && !deleting && (
          <DsButton variant="danger" disabled={busy} onClick={() => setDeleting(true)}>
            {t('common.delete', undefined, locale)}
          </DsButton>
        )}

        {template && deleting && (
          <div className="ds-stack-1">
            <p className="ds-t-meta">{t('shiftTemplate.deleteConfirm', { label: template.label }, locale)}</p>
            <DsButton
              variant="danger"
              disabled={busy}
              onClick={() => {
                void remove()
              }}
            >
              {t('common.confirmDelete', undefined, locale)}
            </DsButton>
            <DsButton variant="secondary" disabled={busy} onClick={() => setDeleting(false)}>
              {t('common.cancel', undefined, locale)}
            </DsButton>
          </div>
        )}
      </form>
    </DsBottomSheet>
  )
}
