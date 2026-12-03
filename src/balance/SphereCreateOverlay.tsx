import { useId, useState } from 'react'
import { usePlannerCommands } from '../data/queries'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import { DS_ACCENT_HEXES } from '../ds/tokens'
import {
  DsBottomSheet,
  DsButton,
  DsColorDots,
  DsFormGroup,
  DsIcon,
} from '../ds/components'
import { t, useLocale } from '../i18n'

export function SphereCreateOverlay({
  db,
  nextOrder,
  close,
}: {
  db: PlannerDatabase
  nextOrder: number
  close: () => void
}) {
  const locale = useLocale()
  const formId = useId()
  const commands = usePlannerCommands(db)
  const [name, setName] = useState('')
  const [tenDescription, setTenDescription] = useState('')
  const [color, setColor] = useState(
    () => DS_ACCENT_HEXES[nextOrder % DS_ACCENT_HEXES.length] ?? '#8FA8C8',
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const isDirty = name.trim().length > 0 || tenDescription.trim().length > 0

  async function submit() {
    if (!name.trim() || busy) return
    setBusy(true)
    setError('')
    const r = await attempt(() =>
      commands.create('spheres', {
        name,
        color,
        order: nextOrder,
        tenDescription: tenDescription.trim(),
      }),
    )
    setBusy(false)
    if (r.ok) close()
    else setError(r.error.message)
  }

  return (
    <DsBottomSheet
      open
      title={t('balance.newSphere', undefined, locale)}
      dirty={isDirty}
      onClose={() => {
        if (!busy) close()
      }}
      footer={
        <DsButton type="submit" form={formId} variant="primary" disabled={busy || !name.trim()}>
          {busy ? t('common.adding', undefined, locale) : t('common.add', undefined, locale)}
        </DsButton>
      }
    >
      <form
        id={formId}
        className="balance-sheet-form"
        onSubmit={e => {
          e.preventDefault()
          void submit()
        }}
      >
        <DsFormGroup>
          <div className="ds-form-row-input-wrap">
            <input
              type="text"
              className="ds-form-row-input"
              aria-label={t('common.name', undefined, locale)}
              placeholder={t('balance.spherePlaceholder', undefined, locale)}
              required
              maxLength={1000}
              value={name}
              disabled={busy}
              onChange={e => {
                setName(e.target.value)
                setError('')
              }}
            />
          </div>
          <div className="ds-form-row-input-wrap">
            <textarea
              className="ds-form-row-input"
              aria-label={t('balance.tenDescription', undefined, locale)}
              placeholder={t('balance.tenPlaceholder', undefined, locale)}
              rows={3}
              maxLength={4000}
              value={tenDescription}
              disabled={busy}
              style={{ resize: 'vertical' }}
              onChange={e => setTenDescription(e.target.value)}
            />
          </div>
        </DsFormGroup>

        <DsFormGroup title={t('common.color', undefined, locale)}>
          <div className="ds-form-row">
            <DsIcon name="palette" size={18} />
            <div style={{ flex: 1, minWidth: 0, overflowX: 'auto' }}>
              <DsColorDots value={color} onChange={setColor} />
            </div>
          </div>
        </DsFormGroup>

        {error && (
          <p className="ds-field-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </DsBottomSheet>
  )
}
