import { useState } from 'react'
import { DsButton, DsIcon } from '../ds/components'
import { PlanBrand } from '../ds/PlanBrand'
import { t, useLocale } from '../i18n'
import { useAuth } from './AuthProvider'

export function SignInGate() {
  const locale = useLocale()
  const { authError, signIn, continueLocal } = useAuth()
  const [busy, setBusy] = useState(false)

  async function handleSignIn() {
    if (busy) return
    setBusy(true)
    try {
      await signIn()
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-gate-screen sign-in">
      <div className="auth-gate-inner">
        <PlanBrand />
        <div>
          <h1>{t('auth.welcomeTitle', undefined, locale)}</h1>
          <p className="auth-gate-subtitle">{t('auth.welcomeSubtitle', undefined, locale)}</p>
        </div>

        <div className="auth-gate-actions">
          {authError && (
            <p className="ds-field-error" role="alert">
              {authError}
            </p>
          )}

          <DsButton
            variant="primary"
            disabled={busy}
            onClick={() => { void handleSignIn() }}
          >
            <DsIcon name="cloud" size={18} />
            <span>{busy ? t('common.loading', undefined, locale) : t('sync.signInGoogle', undefined, locale)}</span>
          </DsButton>

          <DsButton disabled={busy} onClick={continueLocal}>
            <DsIcon name="cloudOff" size={18} />
            <span>{t('auth.workLocally', undefined, locale)}</span>
          </DsButton>
        </div>
      </div>
    </main>
  )
}
