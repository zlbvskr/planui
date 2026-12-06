import { useState } from 'react'
import { DsButton, DsCard, DsIcon } from '../ds/components'
import { t, useLocale } from '../i18n'
import { useAuth } from './AuthProvider'

export function SignInGate() {
  const locale = useLocale()
  const { accessDenied, deniedEmail, authError, signIn, continueLocal } = useAuth()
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
    <div className="auth-gate-screen" role="main">
      <div className="auth-gate-inner">
        <div className="auth-gate-brand">
          <div className="auth-gate-emblem" aria-hidden="true">
            {accessDenied ? (
              <DsIcon name="lock" size={24} />
            ) : (
              <svg width="24" height="24" viewBox="0 0 16 16" fill="none">
                <rect x="2" y="2" width="5" height="12" rx="1.5" fill="currentColor" />
                <rect x="9" y="2" width="5" height="5" rx="1.5" fill="currentColor" opacity="0.85" />
                <rect x="9" y="9" width="5" height="5" rx="1.5" fill="currentColor" opacity="0.55" />
              </svg>
            )}
          </div>
          <h1 className="ds-t-screen auth-gate-title">
            {accessDenied ? t('auth.deniedTitle', undefined, locale) : t('app.title', undefined, locale)}
          </h1>
          <p className="ds-t-meta auth-gate-subtitle">
            {accessDenied
              ? t('auth.deniedMessage', undefined, locale)
              : t('auth.welcomeSubtitle', undefined, locale)}
          </p>
        </div>

        <DsCard className="ds-stack-2 auth-gate-card">
          {accessDenied && deniedEmail && (
            <div className="auth-gate-email-pill" aria-label={t('sync.accountLabel', undefined, locale)}>
              <span className="ds-t-meta">{deniedEmail}</span>
            </div>
          )}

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
            <span>
              {busy
                ? t('common.loading', undefined, locale)
                : accessDenied
                  ? t('auth.tryAnotherAccount', undefined, locale)
                  : t('sync.signInGoogle', undefined, locale)}
            </span>
          </DsButton>

          <button
            type="button"
            className="auth-gate-local-link"
            disabled={busy}
            onClick={continueLocal}
          >
            {t('auth.workLocally', undefined, locale)}
          </button>
        </DsCard>
      </div>
    </div>
  )
}
