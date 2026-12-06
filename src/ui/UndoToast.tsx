import { useEffect, useState } from 'react'
import { storageError } from '../data/errors'
import { DsChip } from '../ds/components'
import { haptic } from '../ds/haptic'
import { dismissUndoToast, getUndoToast, subscribeUndoToast } from './undo-toast'
import type { UndoToastItem } from './undo-toast'
import { t, useLocale } from '../i18n'

export function UndoToast() {
  const locale = useLocale()
  const [item, setItem] = useState<UndoToastItem | null>(() => getUndoToast())
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    return subscribeUndoToast(next => {
      setBusy(false)
      if (next) setErrorMsg(null)
      setItem(next)
    })
  }, [])

  if (!item && !errorMsg) return null

  const handleUndo = async () => {
    if (!item?.onUndo || busy) return
    setBusy(true)
    setErrorMsg(null)
    haptic('tick')
    const current = item
    dismissUndoToast(current.id)
    try {
      await current.onUndo?.()
    } catch (err) {
      setErrorMsg(storageError(err).message)
    } finally {
      setBusy(false)
    }
  }

  if (errorMsg && !item) {
    return (
      <div className="ds-undo-toast-layer" role="alert">
        <div className="ds-undo-toast">
          <span className="ds-undo-toast-msg ds-field-error">{errorMsg}</span>
          <DsChip onClick={() => setErrorMsg(null)}>{t('common.ok', undefined, locale)}</DsChip>
        </div>
      </div>
    )
  }

  if (!item) return null

  return (
    <div className="ds-undo-toast-layer" role="status" aria-live="polite">
      <div className="ds-undo-toast">
        <span className={`ds-undo-toast-msg ds-t-body${item.multiline ? ' ds-undo-toast-msg-multiline' : ''}`}>{item.message}</span>
        {item.onUndo && <DsChip
          active
          disabled={busy}
          onClick={() => {
            void handleUndo()
          }}
        >
          {item.actionLabel}
        </DsChip>}
      </div>
    </div>
  )
}
