import { signOut } from 'firebase/auth'
import { commands } from '../data/client'
import { DsBottomSheet, DsButton } from '../ds/components'
import { formatNumber, t, useLocale } from '../i18n'
import {
  firebaseAuth,
  resolveFirstSignInChoice,
  useFirstSignInState,
  type FirstSignInChoice,
} from '../sync'
import { formatSyncErrorForUi } from './AccountSyncSection'

export function FirstSignInSheet() {
  const locale = useLocale()
  const state = useFirstSignInState()
  const open = state.phase === 'choice-required' || state.phase === 'applying'
  const busy = state.phase === 'applying'

  async function pickChoice(choice: FirstSignInChoice) {
    if (busy) return
    await resolveFirstSignInChoice(choice)
    commands.syncGeneration()
  }

  function handleDismiss() {
    if (busy) return
    void signOut(firebaseAuth)
  }

  return (
    <DsBottomSheet
      open={open}
      title={t('sync.firstSignInTitle', undefined, locale)}
      onClose={handleDismiss}
    >
      <div className="ds-stack-3">
        <div className="ds-stack-1">
          {state.email && <p className="ds-t-meta">{state.email}</p>}
          <p className="ds-t-body">{t('sync.firstSignInSubtitle', undefined, locale)}</p>
          {state.localSummary && state.cloudSummary && (
            <p className="ds-t-meta ds-num">
              {t(
                'sync.firstSignInCounts',
                {
                  local: formatNumber(state.localSummary.totalRecords, undefined, locale),
                  cloud: formatNumber(state.cloudSummary.totalRecords, undefined, locale),
                },
                locale,
              )}
            </p>
          )}
        </div>

        <div className="ds-stack-2">
          <div className="ds-panel-inset ds-stack-1">
            <DsButton
              variant="primary"
              disabled={busy}
              onClick={() => { void pickChoice('merge') }}
            >
              {busy ? t('sync.applyingChoice', undefined, locale) : t('sync.choiceMerge', undefined, locale)}
            </DsButton>
            <p className="ds-t-tertiary">{t('sync.choiceMergeHint', undefined, locale)}</p>
          </div>

          <div className="ds-panel-inset ds-stack-1">
            <DsButton
              variant="secondary"
              disabled={busy}
              onClick={() => { void pickChoice('replace-device') }}
            >
              {t('sync.choiceReplaceDevice', undefined, locale)}
            </DsButton>
            <p className="ds-t-tertiary">{t('sync.choiceReplaceDeviceHint', undefined, locale)}</p>
          </div>

          <div className="ds-panel-inset ds-stack-1">
            <DsButton
              variant="danger"
              disabled={busy}
              onClick={() => { void pickChoice('replace-cloud') }}
            >
              {t('sync.choiceReplaceCloud', undefined, locale)}
            </DsButton>
            <p className="ds-t-tertiary">{t('sync.choiceReplaceCloudHint', undefined, locale)}</p>
          </div>
        </div>

        {state.error && (
          <p className="ds-field-error" role="alert">
            {formatSyncErrorForUi(state.error)}
          </p>
        )}

        <DsButton variant="secondary" disabled={busy} onClick={handleDismiss}>
          {t('sync.cancelAndSignOut', undefined, locale)}
        </DsButton>
      </div>
    </DsBottomSheet>
  )
}
