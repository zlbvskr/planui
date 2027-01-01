import { useEffect, useRef, useState } from 'react'
import { getAboutMe, listMemoryNotes } from '../data/assistant'
import { commands, database } from '../data/client'
import { attempt } from '../data/errors'
import { useAssistantSettings } from '../assistant/settings'
import type { Folder, Goal, Routine } from '../domain/types'
import {
  DsBottomSheet,
  DsButton,
  DsField,
  DsIcon,
  DsPrimaryButton,
  DsSelect,
  DsTextArea,
} from '../ds/components'
import { t, useLocale, type TranslationKey } from '../i18n'
import { showUndoToast } from '../ui/undo-toast'
import {
  formatLearningAiError,
  generateCoursePlan,
  type GeneratedCoursePlan,
  type GroundingSource,
} from './ai'

export function LearningAiArchitectSheet({
  open,
  folders,
  goals,
  routines,
  initialFolderId,
  onClose,
  onCreated,
  onOpenAssistantSettings,
}: {
  open: boolean
  folders: readonly Folder[]
  goals: readonly Goal[]
  routines: readonly Routine[]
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
  const [linkedGoalId, setLinkedGoalId] = useState('')
  const [linkedRoutineId, setLinkedRoutineId] = useState('')
  const [subject, setSubject] = useState('')
  const [goal, setGoal] = useState('')
  const [currentLevel, setCurrentLevel] = useState('')
  const [stylePrompt, setStylePrompt] = useState('')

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

  const selectedFolder = folders.find(folder => folder.id === folderId)
  const activeGoals = goals
    .filter(item => !item.archivedAt && !item.completedAt)
    .sort((a, b) => {
      const aMatch = (folderId && a.folderId === folderId) || (selectedFolder?.sphereId && a.sphereId === selectedFolder.sphereId) ? 0 : 1
      const bMatch = (folderId && b.folderId === folderId) || (selectedFolder?.sphereId && b.sphereId === selectedFolder.sphereId) ? 0 : 1
      return aMatch - bMatch || a.order - b.order || a.title.localeCompare(b.title)
    })

  function handleSelectGoal(nextGoalId: string) {
    setLinkedGoalId(nextGoalId)
    if (!nextGoalId) return
    const picked = goals.find(item => item.id === nextGoalId)
    if (!picked) return
    const matchingFolder = (picked.folderId ? folders.find(folder => folder.id === picked.folderId) : undefined)
      ?? folders.find(folder => folder.sphereId === picked.sphereId)
    if (matchingFolder) setFolderId(matchingFolder.id)
    if (!subject.trim()) setSubject(picked.title)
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

      const pickedGoal = linkedGoalId ? goals.find(item => item.id === linkedGoalId) : undefined
      const pickedRoutine = linkedRoutineId ? routines.find(item => item.id === linkedRoutineId) : undefined

      const res = await generateCoursePlan(
        {
          subject: subject.trim(),
          goal: goal.trim(),
          currentLevel: currentLevel.trim(),
          stylePrompt: stylePrompt.trim(),
          linkedGoalContext: pickedGoal
            ? `${pickedGoal.title}${pickedGoal.deadline ? ` (дедлайн: ${pickedGoal.deadline})` : ''}`
            : undefined,
          linkedRoutineContext: pickedRoutine
            ? `${pickedRoutine.title} (${pickedRoutine.kind === 'daily' ? 'щодня' : `${pickedRoutine.weeklyTarget ?? 1}×/тиждень`})`
            : undefined,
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
      setError(formatLearningAiError(err, locale))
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
    const res = await attempt(() => commands.saveLearningCoursePlan({
      track: {
        title: draft.title,
        folderId: folderId || null,
        goalId: linkedGoalId || null,
        routineId: linkedRoutineId || null,
        description: draft.description,
        status: 'active',
        profile: {
          goal: goal.trim().slice(0, 600),
          currentLevel: currentLevel.trim().slice(0, 300),
          preferredFormats: draft.preferredFormats,
          avoidNotes: stylePrompt.trim().slice(0, 2000),
          weeklyHours: null,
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
    setStylePrompt('')
    setLinkedGoalId('')
    setLinkedRoutineId('')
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
            {draft.preferredFormats.length > 0 && (
              <div className="learn-format-row">
                {draft.preferredFormats.map(tag => (
                  <span key={tag} className="learn-tag" data-accent="true">
                    {t(`learning.format.${tag}` as TranslationKey, undefined, locale)}
                  </span>
                ))}
              </div>
            )}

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
            <DsField
              label={t('learning.ai.subjectLabel', undefined, locale)}
              placeholder={t('learning.ai.subjectPlaceholder', undefined, locale)}
              value={subject}
              required
              maxLength={200}
              disabled={generating}
              onChange={event => setSubject(event.target.value)}
            />
            <DsField
              label={t('learning.ai.currentLevelLabel', undefined, locale)}
              placeholder={t('learning.ai.currentLevelPlaceholder', undefined, locale)}
              value={currentLevel}
              maxLength={300}
              disabled={generating}
              onChange={event => setCurrentLevel(event.target.value)}
            />
            <DsField
              label={t('learning.ai.goalLabel', undefined, locale)}
              placeholder={t('learning.ai.goalPlaceholder', undefined, locale)}
              value={goal}
              maxLength={600}
              disabled={generating}
              onChange={event => setGoal(event.target.value)}
            />
            <DsTextArea
              label={t('learning.ai.stylePromptLabel', undefined, locale)}
              placeholder={t('learning.ai.stylePromptPlaceholder', undefined, locale)}
              value={stylePrompt}
              rows={3}
              maxLength={2000}
              disabled={generating}
              onChange={event => setStylePrompt(event.target.value)}
            />
            <div className="learn-ai-links-box">
              <div className="ds-stack-1">
                <strong className="ds-t-meta">{t('learning.ai.plannerLinksTitle', undefined, locale)}</strong>
                <span className="ds-t-tertiary">{t('learning.ai.plannerLinksHint', undefined, locale)}</span>
              </div>
              <DsSelect
                label={t('learning.ai.folderLabel', undefined, locale)}
                value={folderId}
                disabled={generating}
                options={[
                  { value: '', label: t('common.noFolder', undefined, locale) },
                  ...folders.map(folder => ({ value: folder.id, label: folder.title })),
                ]}
                onChange={setFolderId}
              />
              <DsSelect
                label={t('learning.ai.goalLinkLabel', undefined, locale)}
                value={linkedGoalId}
                disabled={generating}
                options={[
                  { value: '', label: t('learning.ai.noLink', undefined, locale) },
                  ...activeGoals.map(item => ({ value: item.id, label: item.title })),
                ]}
                onChange={handleSelectGoal}
              />
              <DsSelect
                label={t('learning.ai.routineLinkLabel', undefined, locale)}
                value={linkedRoutineId}
                disabled={generating}
                options={[
                  { value: '', label: t('learning.ai.noLink', undefined, locale) },
                  ...routines.map(item => ({
                    value: item.id,
                    label: `${item.title} · ${t(item.kind === 'daily' ? 'routines.daily' : 'routines.weekly', undefined, locale)}`,
                  })),
                ]}
                onChange={setLinkedRoutineId}
              />
            </div>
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
