import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Temporal } from '@js-temporal/polyfill'
import { useAuth } from '../auth/AuthProvider'
import {
  getAboutMe,
  listMemoryNotes,
  listThreads,
  saveAboutMe,
  wipeAllAssistantData,
} from '../data/assistant'
import { database } from '../data/client'
import { readDataset } from '../data/repository'
import {
  DsBottomSheet,
  DsButton,
  DsField,
  DsIcon,
  DsIconButton,
  DsSwitch,
  DsTextArea,
} from '../ds/components'
import { t, useLocale } from '../i18n'
import { getSyncEngine } from '../sync'
import { ABOUT_ME_MAX_CHARS } from './limits'
import { AssistantMemorySheet } from './AssistantMemorySheet'
import { abortAllAssistantJobs } from './chat-store'
import { buildCachedProfile } from './profile'
import {
  DEFAULT_ASSISTANT_MODEL,
  clearAssistantApiKey,
  getLastActiveThreadId,
  setAssistantSettings,
  useAssistantSettings,
} from './settings'

export function AssistantSettingsSection({
  activeTimeZone = 'UTC',
  onOpenAssistant,
}: {
  activeTimeZone?: string
  onOpenAssistant: () => void
}) {
  const locale = useLocale()
  const { user } = useAuth()
  const settings = useAssistantSettings()

  const aboutMeRow = useLiveQuery(() => getAboutMe(database), [])
  const notes = useLiveQuery(() => listMemoryNotes(database), []) ?? []

  const [showKey, setShowKey] = useState(false)
  const [aboutMeDraft, setAboutMeDraft] = useState('')
  const [memoryOpen, setMemoryOpen] = useState(false)
  const [whatKnowsOpen, setWhatKnowsOpen] = useState(false)
  const [whatKnowsPayload, setWhatKnowsPayload] = useState<{
    profile: string
    aboutMe: string
    memoryNotes: string[]
    threadSummary: string
  } | null>(null)
  const [wipeStep, setWipeStep] = useState<0 | 1 | 2>(0)
  const [wipeBusy, setWipeBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    setAboutMeDraft(aboutMeRow?.text ?? '')
  }, [aboutMeRow?.text])

  async function handleOpenWhatKnows() {
    const today = Temporal.Now.plainDateISO(activeTimeZone).toString()
    const [dataset, about, memoryNotes, threads] = await Promise.all([
      readDataset(database),
      getAboutMe(database),
      listMemoryNotes(database),
      listThreads(database),
    ])
    const profile = buildCachedProfile(dataset, today).text
    const activeId = getLastActiveThreadId()
    const currentThread = threads.find(th => th.id === activeId) ?? threads[0] ?? null
    setWhatKnowsPayload({
      profile,
      aboutMe: about?.text ?? '',
      memoryNotes: memoryNotes.map(n => n.text),
      threadSummary: currentThread?.summary ?? '',
    })
    setWhatKnowsOpen(true)
  }

  async function handleConfirmWipe() {
    setWipeBusy(true)
    setNotice(null)
    try {
      abortAllAssistantJobs({ clearState: true })
      const engine = getSyncEngine()
      await wipeAllAssistantData(database, {
        uid: user?.uid ?? null,
        deleteCloud: uid => engine.deleteAssistantCloudData(uid),
      })
      setWipeStep(0)
      setNotice(t('assistant.settings.wipedNotice', undefined, locale))
    } finally {
      setWipeBusy(false)
    }
  }

  return (
    <section className="settings-group" aria-label={t('settings.groupAssistant', undefined, locale)}>
      <h3 className="settings-group-title">{t('settings.groupAssistant', undefined, locale)}</h3>
      <div className="ds-stack-2">
        <div className="assistant-setting-toggle-row">
          <div className="ds-stack-1" style={{ flex: 1, minWidth: 0 }}>
            <span className="ds-t-body">{t('assistant.settings.enabledLabel', undefined, locale)}</span>
            <p className="ds-t-tertiary">{t('assistant.settings.privacyNote', undefined, locale)}</p>
          </div>
          <DsSwitch
            checked={settings.enabled}
            ariaLabel={t('assistant.settings.enabledLabel', undefined, locale)}
            onChange={checked => setAssistantSettings({ enabled: checked })}
          />
        </div>

        <DsButton variant="secondary" onClick={onOpenAssistant}>
          <DsIcon name="assistant" size={18} />
          <span>{t('assistant.settings.openChat', undefined, locale)}</span>
        </DsButton>

        <div className="ds-stack-1">
          <div className="assistant-key-row">
            <div style={{ flex: 1, minWidth: 0 }}>
              <DsField
                label={t('assistant.settings.apiKeyLabel', undefined, locale)}
                type={showKey ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                placeholder={t('assistant.settings.apiKeyPlaceholder', undefined, locale)}
                value={settings.apiKey}
                onChange={e => setAssistantSettings({ apiKey: e.target.value })}
              />
            </div>
            <DsIconButton
              variant="subtle"
              className="assistant-key-eye-btn"
              aria-label={showKey ? t('assistant.settings.hideKey', undefined, locale) : t('assistant.settings.showKey', undefined, locale)}
              onClick={() => setShowKey(prev => !prev)}
            >
              <DsIcon name={showKey ? 'eyeOff' : 'eye'} size={17} />
            </DsIconButton>
          </div>
          <div className="assistant-key-actions">
            <a
              href="https://aistudio.google.com/api-keys"
              target="_blank"
              rel="noopener noreferrer"
              className="assistant-key-link"
            >
              <span>{t('assistant.settings.getApiKeyLink', undefined, locale)}</span>
              <DsIcon name="externalLink" size={14} />
            </a>
            {settings.apiKey && (
              <DsButton
                variant="secondary"
                className="sync-conflict-discard-btn"
                onClick={clearAssistantApiKey}
              >
                {t('assistant.settings.clearKey', undefined, locale)}
              </DsButton>
            )}
          </div>
        </div>

        <DsField
          label={t('assistant.settings.modelLabel', undefined, locale)}
          type="text"
          placeholder={DEFAULT_ASSISTANT_MODEL}
          value={settings.model}
          onChange={e => setAssistantSettings({ model: e.target.value })}
        />

        <div className="ds-stack-1">
          <DsTextArea
            label={t('assistant.settings.aboutMeLabel', undefined, locale)}
            placeholder={t('assistant.settings.aboutMePlaceholder', undefined, locale)}
            maxLength={ABOUT_ME_MAX_CHARS}
            value={aboutMeDraft}
            onChange={e => setAboutMeDraft(e.target.value.slice(0, ABOUT_ME_MAX_CHARS))}
            onBlur={() => { void saveAboutMe(database, aboutMeDraft) }}
          />
          <span className="ds-t-tertiary ds-num">
            {aboutMeDraft.length} / {ABOUT_ME_MAX_CHARS}
          </span>
        </div>

        <div className="ds-data-actions-grid">
          <DsButton variant="secondary" onClick={() => setMemoryOpen(true)}>
            {t('assistant.settings.memoryBtn', { count: notes.length }, locale)}
          </DsButton>
          <DsButton variant="secondary" onClick={() => { void handleOpenWhatKnows() }}>
            {t('assistant.settings.whatKnowsBtn', undefined, locale)}
          </DsButton>
        </div>

        {wipeStep === 0 && (
          <DsButton
            variant="danger"
            disabled={wipeBusy}
            onClick={() => {
              setNotice(null)
              setWipeStep(1)
            }}
          >
            {t('assistant.settings.wipeBtn', undefined, locale)}
          </DsButton>
        )}

        {wipeStep === 1 && (
          <div className="ds-panel-inset ds-stack-2" role="alertdialog">
            <h4 className="ds-t-card">{t('assistant.settings.wipeStep1Title', undefined, locale)}</h4>
            <p className="ds-t-meta">{t('assistant.settings.wipeStep1Body', undefined, locale)}</p>
            <div className="ds-data-actions-grid">
              <DsButton variant="secondary" disabled={wipeBusy} onClick={() => setWipeStep(0)}>
                {t('common.cancel', undefined, locale)}
              </DsButton>
              <DsButton variant="danger" disabled={wipeBusy} onClick={() => setWipeStep(2)}>
                {t('sync.deleteCloudStep1Confirm', undefined, locale)}
              </DsButton>
            </div>
          </div>
        )}

        {wipeStep === 2 && (
          <div className="ds-panel-inset ds-stack-2" role="alertdialog">
            <h4 className="ds-t-card">{t('assistant.settings.wipeStep2Title', undefined, locale)}</h4>
            <p className="ds-t-meta">{t('assistant.settings.wipeStep2Body', undefined, locale)}</p>
            <div className="ds-data-actions-grid">
              <DsButton variant="secondary" disabled={wipeBusy} onClick={() => setWipeStep(0)}>
                {t('common.cancel', undefined, locale)}
              </DsButton>
              <DsButton variant="danger" disabled={wipeBusy} onClick={() => { void handleConfirmWipe() }}>
                {wipeBusy
                  ? t('common.deleting', undefined, locale)
                  : t('assistant.settings.wipeConfirm', undefined, locale)}
              </DsButton>
            </div>
          </div>
        )}

        {notice && <p className="ds-t-meta" role="status">{notice}</p>}
      </div>

      <AssistantMemorySheet
        open={memoryOpen}
        onClose={() => setMemoryOpen(false)}
      />

      <DsBottomSheet
        open={whatKnowsOpen}
        title={t('assistant.settings.whatKnowsTitle', undefined, locale)}
        onClose={() => setWhatKnowsOpen(false)}
      >
        <div className="ds-stack-2">
          <p className="ds-t-meta">{t('assistant.settings.whatKnowsHint', undefined, locale)}</p>
          {whatKnowsPayload && (
            <pre className="assistant-what-knows-pre">
              {JSON.stringify(whatKnowsPayload, null, 2)}
            </pre>
          )}
        </div>
      </DsBottomSheet>
    </section>
  )
}
