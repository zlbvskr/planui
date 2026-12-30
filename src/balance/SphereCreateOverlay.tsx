import { useId, useRef, useState } from 'react'
import { usePlannerCommands } from '../data/queries'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import { DS_ACCENT_HEXES } from '../ds/tokens'
import { shouldAutoFocusOnOpen } from '../ds/useVisualViewport'
import {
  DsBottomSheet,
  DsColorDots,
  DsField,
  DsPrimaryButton,
  DsTextArea,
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
  const dismissRef = useRef<() => void>(null)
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
    if (r.ok) dismissRef.current?.()
    else setError(r.error.message)
  }

  return (
    <DsBottomSheet
      dismissRef={dismissRef}
      open
      title={t('balance.newSphere', undefined, locale)}
      dirty={isDirty}
      onClose={() => {
        if (!busy) close()
      }}
      footer={
        <DsPrimaryButton type="submit" form={formId} disabled={busy || !name.trim()}>
          {busy ? t('common.adding', undefined, locale) : t('common.add', undefined, locale)}
        </DsPrimaryButton>
      }
    >
      <form
        id={formId}
        className="ds-stack-3"
        onSubmit={e => {
          e.preventDefault()
          void submit()
        }}
      >
        <DsField
          label={t('common.name', undefined, locale)}
          placeholder={t('balance.spherePlaceholder', undefined, locale)}
          required
          autoFocus={shouldAutoFocusOnOpen()}
          maxLength={1000}
          value={name}
          disabled={busy}
          onChange={e => {
            setName(e.target.value)
            setError('')
          }}
        />

        <DsTextArea
          label={t('balance.tenDescription', undefined, locale)}
          placeholder={t('balance.tenPlaceholder', undefined, locale)}
          rows={3}
          maxLength={4000}
          value={tenDescription}
          disabled={busy}
          onChange={e => setTenDescription(e.target.value)}
        />

        <div className="ds-field">
          <span className="ds-field-label">{t('common.color', undefined, locale)}</span>
          <DsColorDots value={color} onChange={setColor} />
        </div>

        {error && (
          <p className="ds-field-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </DsBottomSheet>
  )
}
