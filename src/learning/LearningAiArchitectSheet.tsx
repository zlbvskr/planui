import { useEffect, useRef, useState } from 'react'
import { getAboutMe, listMemoryNotes } from '../data/assistant'
import { commands, database } from '../data/client'
import { attempt } from '../data/errors'
import { useAssistantSettings } from '../assistant/settings'
import { LEARNING_FORMAT_TAGS } from '../domain/schemas'
import type { Folder, LearningFormatTag } from '../domain/types'
import {
  DsBottomSheet,
  DsButton,
  DsChip,
  DsField,
  DsIcon,
  DsPrimaryButton,
  DsSelect,
  DsTextArea,
} from '../ds/components'
import { t, useLocale, type TranslationKey } from '../i18n'
import { showUndoToast } from '../ui/undo-toast'
import { generateCoursePlan, type GeneratedCoursePlan, type GroundingSource } from './ai'

export function LearningAiArchitectSheet({
  open,
  folders,
  initialFolderId,
  onClose,
  onCreated,
  onOpenAssistantSettings,
}: {
  open: boolean
  folders: readonly Folder[]
  initialFolderId?: string | null
  onClose: () => void
  onCreated: (trackId: string, firstLevelId?: string) => void
  onOpenAssistantSettings: () => void
}) {
  const locale = useLocale()
  const settings = useAssistantSettings()
  const needsSetup = !settings.enabled || !settings.apiKey
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false))

  const [folderId, setFolderId] = useState('')
  const [subject, setSubject] = useState('')
  const [goal, setGoal] = useState('')
  const [currentLevel, setCurrentLevel] = useState('')
  const [formats, setFormats] = useState<LearningFormatTag[]>(['noDryTheory', 'video', 'interactive', 'practiceFirst'])
  const [avoidNotes, setAvoidNotes] = useState('')
  const [weeklyHours, setWeeklyHours] = useState('4')

  const [draft, setDraft] = useState<GeneratedCoursePlan | null>(null)
  const [sources, setSources] = useState<GroundingSource[]>([])
  const [refinement, setRefinement] = useState('')
  const [generating, setGenerating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const onOnline = () => setOnline(true)
    const onOffline = () => setOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort()
      return
    }
    setFolderId(initialFolderId ?? folders[0]?.id ?? '')
    setError(null)
  }, [open, initialFolderId])

  function toggleFormat(tag: LearningFormatTag) {
    setFormats(prev => prev.includes(tag) ? prev.filter(item => item !== tag) : [...prev, tag])
  }

  async function runGeneration(refinementInstruction?: string) {
    if (!subject.trim()) {
      setError(t('learning.ai.subjectRequired', undefined, locale))
      return
    }
    if (needsSetup || !online || generating) return

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setGenerating(true)
    setError(null)

    try {
      const [aboutMe, memoryNotes] = await Promise.all([
        getAboutMe(database),
        listMemoryNotes(database),
      ])
      const learnerContext = [
        aboutMe?.text ? `Про користувача: ${aboutMe.text}` : '',
        memoryNotes.length ? `Нотатки: ${memoryNotes.slice(0, 12).map(n => n.text).join('; ')}` : '',
      ].filter(Boolean).join('\n')

      const hoursNum = Number(weeklyHours)
      const res = await generateCoursePlan(
        {
          subject: subject.trim(),
          goal: goal.trim(),
          currentLevel: currentLevel.trim(),
          preferredFormats: formats,
          avoidNotes: avoidNotes.trim(),
          weeklyHours: Number.isFinite(hoursNum) && hoursNum > 0 ? hoursNum : null,
          learnerContext,
          ...(draft && refinementInstruction
            ? { previousDraft: draft, refinementInstruction }
            : {}),
        },
        {
          apiKey: settings.apiKey,
          model: settings.model,
          locale,
          signal: controller.signal,
        },
      )
      setDraft(res.plan)
      setSources(res.groundingSources)
      if (refinementInstruction) setRefinement('')
    } catch (err) {
      if (controller.signal.aborted) return
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setGenerating(false)
      }
    }
  }

  async function handleSaveCourse() {
    if (!draft || saving) return
    setSaving(true)
    setError(null)
    const hoursNum = Number(weeklyHours)
    const res = await attempt(() => commands.saveLearningCoursePlan({
      track: {
        title: draft.title,
        folderId: folderId || null,
        description: draft.description,
        status: 'active',
        profile: {
          goal: goal.trim(),
          currentLevel: currentLevel.trim(),
          preferredFormats: draft.preferredFormats.length > 0 ? draft.preferredFormats : formats,
          avoidNotes: avoidNotes.trim(),
          weeklyHours: Number.isFinite(hoursNum) && hoursNum > 0 ? hoursNum : null,
          methodologySummary: draft.methodologySummary,
        },
      },
      levels: draft.levels,
    }))
    setSaving(false)
    if (!res.ok) {
      setError(res.error.message)
      return
    }
    showUndoToast({ message: t('learning.ai.savedToast', { title: res.value.track.title }, locale) })
    setDraft(null)
    setSources([])
    setSubject('')
    setGoal('')
    setCurrentLevel('')
    setAvoidNotes('')
    onCreated(res.value.track.id, res.value.levels[0]?.id)
    onClose()
  }

  return (
    <DsBottomSheet
      open={open}
      title={t('learning.ai.title', undefined, locale)}
      onClose={onClose}
    >
      <div className="ds-stack-3">
        <p className="ds-t-meta">{t('learning.ai.subtitle', undefined, locale)}</p>

        {needsSetup ? (
          <div className="ds-panel-inset ds-stack-2">
            <h3 className="ds-t-card">{t('learning.ai.setupTitle', undefined, locale)}</h3>
            <p className="ds-t-meta">{t('learning.ai.setupBody', undefined, locale)}</p>
            <DsPrimaryButton onClick={() => { onClose(); onOpenAssistantSettings() }}>
              {t('learning.ai.openSettings', undefined, locale)}
            </DsPrimaryButton>
          </div>
        ) : !online ? (
          <div className="learn-lock-banner" role="status">
            <DsIcon name="cloudOff" size={16} />
            <span>{t('learning.ai.offlineNotice', undefined, locale)}</span>
          </div>
        ) : draft ? (
          <div className="learn-ai-preview">
            <div className="learn-callout">
              <strong>{draft.title}</strong>
              <p>{draft.description}</p>
            </div>
            {draft.methodologySummary && (
              <div className="learn-callout">
                <strong>{t('learning.ai.methodologyLabel', undefined, locale)}</strong>
                <p>{draft.methodologySummary}</p>
              </div>
            )}
            <div className="learn-format-row">
              {(draft.preferredFormats.length > 0 ? draft.preferredFormats : formats).map(tag => (
                <span key={tag} className="learn-tag" data-accent="true">
                  {t(`learning.format.${tag}` as TranslationKey, undefined, locale)}
                </span>
              ))}
            </div>

            {sources.length > 0 && (
              <details className="learn-ai-sources">
                <summary>{t('learning.ai.sourcesSummary', { count: sources.length }, locale)}</summary>
                <ul>
                  {sources.map(src => (
                    <li key={src.url}>
                      <a href={src.url} target="_blank" rel="noopener noreferrer">{src.title}</a>
                    </li>
                  ))}
                </ul>
              </details>
            )}

            <ol className="learn-ai-level-list" aria-label={t('learning.ai.previewHeading', undefined, locale)}>
              {draft.levels.map((level, index) => (
                <li key={`${level.code ?? index}-${level.title}`} className="learn-ai-level-card">
                  <div className="learn-item-title-row">
                    <span className="learn-level-code-pill">{level.code || String(index + 1)}</span>
                    <strong>{level.title}</strong>
                    <span className="learn-tag">{t('learning.ai.topicsMeta', { count: level.topics.length }, locale)}</span>
                  </div>
                  {level.outcome && <p className="learn-item-note">{level.outcome}</p>}
                  {level.topics.length > 0 && (
                    <details className="learn-ai-topics-details" open={index === 0}>
                      <summary>
                        <DsIcon name="chevronDown" size={14} />
                        <span>{t('learning.level.topicsHeading', undefined, locale)}</span>
                      </summary>
                      <ol className="learn-ai-level-list">
                        {level.topics.map((topic, tIdx) => (
                          <li key={tIdx} className="learn-callout">
                            <strong>{`${tIdx + 1}. ${topic.title}`}</strong>
                            <p>
                              {t('learning.ai.pillarsMeta', {
                                theory: topic.theoryResources.length,
                                practice: topic.practiceItems.length,
                                tests: topic.externalTests.length,
                                quiz: topic.quiz?.questions.length ?? 0,
                              }, locale)}
                            </p>
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}
                </li>
              ))}
            </ol>

            <form
              className="ds-stack-2"
              onSubmit={event => {
                event.preventDefault()
                if (refinement.trim()) void runGeneration(refinement.trim())
              }}
            >
              <DsTextArea
                label={t('learning.ai.refineLabel', undefined, locale)}
                placeholder={t('learning.ai.refinePlaceholder', undefined, locale)}
                value={refinement}
                rows={2}
                disabled={generating || saving}
                onChange={event => setRefinement(event.target.value)}
              />
              {error && <p className="ds-field-error" role="alert">{error}</p>}
              <div className="learn-pillar-actions">
                <DsButton type="submit" variant="secondary" disabled={generating || saving || !refinement.trim()}>
                  <DsIcon name="assistant" size={16} />
                  <span>{generating ? t('learning.ai.generating', undefined, locale) : t('learning.ai.refineBtn', undefined, locale)}</span>
                </DsButton>
                {generating && (
                  <DsButton variant="secondary" onClick={() => abortRef.current?.abort()}>
                    {t('learning.ai.stopBtn', undefined, locale)}
                  </DsButton>
                )}
                <DsButton variant="secondary" disabled={generating || saving} onClick={() => setDraft(null)}>
                  {t('learning.ai.startOverBtn', undefined, locale)}
                </DsButton>
              </div>
            </form>

            <DsPrimaryButton disabled={generating || saving} onClick={() => void handleSaveCourse()}>
              {saving ? t('learning.ai.savingCourse', undefined, locale) : t('learning.ai.saveCourseBtn', undefined, locale)}
            </DsPrimaryButton>
          </div>
        ) : (
          <form
            className="ds-stack-2"
            onSubmit={event => {
              event.preventDefault()
              void runGeneration()
            }}
          >
            <DsSelect
              label={t('learning.ai.folderLabel', undefined, locale)}
              value={folderId}
              options={[
                { value: '', label: t('common.noFolder', undefined, locale) },
                ...folders.map(folder => ({ value: folder.id, label: folder.title })),
              ]}
              onChange={setFolderId}
            />
            <DsField
              label={t('learning.ai.subjectLabel', undefined, locale)}
              placeholder={t('learning.ai.subjectPlaceholder', undefined, locale)}
              value={subject}
              required
              disabled={generating}
              onChange={event => setSubject(event.target.value)}
            />
            <DsField
              label={t('learning.ai.goalLabel', undefined, locale)}
              placeholder={t('learning.ai.goalPlaceholder', undefined, locale)}
              value={goal}
              disabled={generating}
              onChange={event => setGoal(event.target.value)}
            />
            <DsField
              label={t('learning.ai.currentLevelLabel', undefined, locale)}
              placeholder={t('learning.ai.currentLevelPlaceholder', undefined, locale)}
              value={currentLevel}
              disabled={generating}
              onChange={event => setCurrentLevel(event.target.value)}
            />
            <div className="ds-stack-1">
              <span className="ds-t-meta">{t('learning.ai.formatsLabel', undefined, locale)}</span>
              <div className="learn-format-row">
                {LEARNING_FORMAT_TAGS.map(tag => (
                  <DsChip key={tag} active={formats.includes(tag)} onClick={() => toggleFormat(tag)}>
                    {t(`learning.format.${tag}` as TranslationKey, undefined, locale)}
                  </DsChip>
                ))}
              </div>
            </div>
            <DsTextArea
              label={t('learning.ai.avoidLabel', undefined, locale)}
              placeholder={t('learning.ai.avoidPlaceholder', undefined, locale)}
              value={avoidNotes}
              rows={3}
              disabled={generating}
              onChange={event => setAvoidNotes(event.target.value)}
            />
            <DsField
              label={t('learning.ai.weeklyHoursLabel', undefined, locale)}
              type="number"
              min={1}
              max={60}
              value={weeklyHours}
              disabled={generating}
              onChange={event => setWeeklyHours(event.target.value)}
            />
            {error && <p className="ds-field-error" role="alert">{error}</p>}
            {generating ? (
              <div className="ds-stack-2">
                <p className="ds-t-meta" role="status">{t('learning.ai.generating', undefined, locale)}</p>
                <DsButton variant="secondary" onClick={() => abortRef.current?.abort()}>
                  {t('learning.ai.stopBtn', undefined, locale)}
                </DsButton>
              </div>
            ) : (
              <DsPrimaryButton type="submit">
                <DsIcon name="assistant" size={17} />
                <span>{t('learning.ai.generateBtn', undefined, locale)}</span>
              </DsPrimaryButton>
            )}
          </form>
        )}
      </div>
    </DsBottomSheet>
  )
}
