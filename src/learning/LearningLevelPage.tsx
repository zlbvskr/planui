import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { commands } from '../data/client'
import { attempt } from '../data/errors'
import { useAssistantSettings } from '../assistant/settings'
import type {
  LearningLevel,
  LearningTopic,
  LearningTrack,
} from '../domain/types'
import {
  DsBottomSheet,
  DsButton,
  DsCheckCircle,
  DsEmptyState,
  DsField,
  DsIcon,
  DsIconButton,
  DsInspectorSlot,
  DsPrimaryButton,
  DsProgress,
  DsTextArea,
  useLayoutMode,
} from '../ds/components'
import { t, useLocale, type TranslationKey } from '../i18n'
import { showUndoToast } from '../ui/undo-toast'
import {
  curateTopicMaterials,
  formatLearningAiError,
  generateLevelTopics,
  hydrateExternalTests,
  hydrateResources,
  type GeneratedExternalTestDraft,
  type GeneratedPracticeDraft,
  type GeneratedResourceDraft,
  type GroundingSource,
} from './ai'
import { LevelEditorSheet, TopicEditorSheet, TopicItemEditorSheet, type TopicItemEditorKind } from './LearningEditors'
import { LearningQuizPanel } from './LearningQuizPanel'
import {
  buildSafeSearchUrl,
  formatLevelHeading,
  type ResolvedLearningLevel,
  type ResolvedLearningTopic,
  type ResolvedLearningTrack,
} from './model'

type LessonStep = 'theory' | 'practice' | 'testing'
const LESSON_STEPS: readonly LessonStep[] = ['theory', 'practice', 'testing']

type TopicOutcome = {
  justCompletedTopic: boolean
  unlockedTopic: LearningTopic | null
  justCompletedLevel: boolean
  unlockedLevel: LearningLevel | null
  routineAutoMarked?: { id: string; title: string } | null
}

function FeynmanNotesBox({
  topic,
}: {
  topic: LearningTopic
}) {
  const locale = useLocale()
  const [draft, setDraft] = useState(topic.notes)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setDraft(topic.notes)
  }, [topic.id, topic.notes])

  async function save() {
    if (draft === topic.notes || saving) return
    setSaving(true)
    await attempt(() => commands.updateLearningTopicNotes(topic.id, draft))
    setSaving(false)
  }

  return (
    <div className="learn-feynman-box">
      <DsTextArea
        label={t('learning.pillar.feynmanLabel', undefined, locale)}
        placeholder={t('learning.pillar.feynmanPlaceholder', undefined, locale)}
        value={draft}
        rows={3}
        maxLength={8000}
        onChange={event => setDraft(event.target.value)}
        onBlur={() => { void save() }}
      />
      {saving && <span className="ds-t-tertiary">{t('common.saving', undefined, locale)}</span>}
    </div>
  )
}

function ExternalTestRow({
  topicId,
  item,
  onOutcome,
  onRemove,
}: {
  topicId: string
  item: LearningTopic['externalTests'][number]
  onOutcome: (res: TopicOutcome) => void
  onRemove: () => void
}) {
  const locale = useLocale()
  const [scoreNote, setScoreNote] = useState(item.scoreNote)

  useEffect(() => {
    setScoreNote(item.scoreNote)
  }, [item.id, item.scoreNote])

  const href = item.url ?? buildSafeSearchUrl('web', item.searchQuery || item.title)
  const isDirect = Boolean(item.url)

  async function togglePassed() {
    const res = await attempt(() => commands.setLearningExternalTestResult(topicId, item.id, !item.passed, scoreNote))
    if (res.ok) onOutcome(res.value)
  }

  async function saveScore() {
    if (scoreNote === item.scoreNote) return
    const res = await attempt(() => commands.setLearningExternalTestResult(topicId, item.id, item.passed, scoreNote))
    if (res.ok) onOutcome(res.value)
  }

  return (
    <li className="learn-clean-row" data-done={item.passed}>
      <button
        type="button"
        className="learn-check-btn"
        aria-label={t('learning.pillar.markPassed', undefined, locale)}
        aria-pressed={item.passed}
        onClick={() => void togglePassed()}
      >
        <DsCheckCircle checked={item.passed} />
      </button>
      <div className="learn-item-body">
        <div className="learn-item-title-row">
          <strong>{item.title}</strong>
        </div>
        {item.description && <p className="learn-item-note">{item.description}</p>}
        <div className="learn-score-row">
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="learn-ext-link"
            data-primary={isDirect || undefined}
          >
            <DsIcon name={isDirect ? 'externalLink' : 'search'} size={14} />
            <span>
              {t(isDirect ? 'learning.pillar.openExternal' : 'learning.pillar.searchWeb', undefined, locale)}
            </span>
          </a>
          <input
            type="text"
            className="learn-score-input"
            aria-label={t('learning.pillar.scoreNotePlaceholder', undefined, locale)}
            placeholder={t('learning.pillar.scoreNotePlaceholder', undefined, locale)}
            value={scoreNote}
            maxLength={120}
            onChange={event => setScoreNote(event.target.value)}
            onBlur={() => void saveScore()}
          />
        </div>
      </div>
      <DsIconButton
        variant="ghost"
        className="learn-remove-btn"
        aria-label={`${t('learning.pillar.removeItem', undefined, locale)} · ${item.title}`}
        onClick={onRemove}
      >
        <DsIcon name="close" size={15} />
      </DsIconButton>
    </li>
  )
}

export function LearningLevelPage({
  isActive = true,
  resolvedTrack,
  resolvedLevel,
  nextUnlockedLevel,
  initialTopicId,
  onOpenLevel,
  onBackToBoard,
  onOpenGoal,
  onOpenAssistantSettings,
}: {
  isActive?: boolean
  resolvedTrack: ResolvedLearningTrack
  resolvedLevel: ResolvedLearningLevel
  nextUnlockedLevel: ResolvedLearningLevel | null
  initialTopicId?: string
  onOpenLevel: (levelId: string) => void
  onBackToBoard: () => void
  onOpenGoal?: (goalId: string) => void
  onOpenAssistantSettings: () => void
}) {
  const locale = useLocale()
  const desktop = useLayoutMode() === 'desktop'
  const settings = useAssistantSettings()
  const tabsId = useId()
  const track: LearningTrack = resolvedTrack.track
  const level: LearningLevel = resolvedLevel.level
  const folderColor = resolvedTrack.folder?.color ?? '#8DDECA'

  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(initialTopicId ?? null)
  const [activeStep, setActiveStep] = useState<LessonStep>('theory')
  const [mobileCurriculumOpen, setMobileCurriculumOpen] = useState(false)
  const [lockedNotice, setLockedNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [generatingTopics, setGeneratingTopics] = useState(false)
  const [levelEditorOpen, setLevelEditorOpen] = useState(false)
  const [topicEditor, setTopicEditor] = useState<{ open: boolean; topic?: LearningTopic }>({ open: false })
  const [itemEditorKind, setItemEditorKind] = useState<TopicItemEditorKind | null>(null)

  const [curateOpen, setCurateOpen] = useState(false)
  const [curatePrompt, setCuratePrompt] = useState('')
  const [curating, setCurating] = useState(false)
  const [curatedCandidates, setCuratedCandidates] = useState<{
    theoryResources: GeneratedResourceDraft[]
    practiceItems: GeneratedPracticeDraft[]
    externalTests: GeneratedExternalTestDraft[]
    groundingSources: GroundingSource[]
    searchQueries: string[]
  } | null>(null)
  const [selectedCandidateIndices, setSelectedCandidateIndices] = useState<Set<number>>(new Set())
  const tabRefs = useRef<Partial<Record<LessonStep, HTMLButtonElement | null>>>({})
  const lastStepTopicRef = useRef<string | null>(null)

  useEffect(() => {
    if (initialTopicId) {
      const target = resolvedLevel.topics.find(item => item.topic.id === initialTopicId)
      if (target && target.state !== 'locked') {
        setSelectedTopicId(target.topic.id)
        return
      }
    }
    const existing = selectedTopicId
      ? resolvedLevel.topics.find(item => item.topic.id === selectedTopicId && item.state !== 'locked')
      : undefined
    if (existing) return
    const preferred = resolvedLevel.topics.find(item => item.state === 'active')
      ?? resolvedLevel.topics.find(item => item.state === 'done')
      ?? null
    setSelectedTopicId(preferred?.topic.id ?? null)
  }, [level.id, initialTopicId, resolvedLevel.topics])

  const activeResolvedTopic: ResolvedLearningTopic | null = selectedTopicId
    ? resolvedLevel.topics.find(item => item.topic.id === selectedTopicId && item.state !== 'locked') ?? null
    : null

  const activeTopic = activeResolvedTopic?.topic ?? null
  const activeReq = activeResolvedTopic?.requirements ?? null
  const nextSequentialTopic = activeResolvedTopic
    ? resolvedLevel.topics[activeResolvedTopic.index + 1] ?? null
    : null

  useEffect(() => {
    if (!activeTopic || !activeReq) return
    if (lastStepTopicRef.current === activeTopic.id) return
    lastStepTopicRef.current = activeTopic.id
    setCuratedCandidates(null)
    setCurateOpen(false)
    if (!activeReq.theoryComplete) setActiveStep('theory')
    else if (!activeReq.practiceComplete) setActiveStep('practice')
    else setActiveStep('testing')
  }, [activeTopic?.id])

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, step: LessonStep) {
    const idx = LESSON_STEPS.indexOf(step)
    let nextIdx: number | null = null
    if (event.key === 'ArrowRight') nextIdx = (idx + 1) % LESSON_STEPS.length
    else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + LESSON_STEPS.length) % LESSON_STEPS.length
    else if (event.key === 'Home') nextIdx = 0
    else if (event.key === 'End') nextIdx = LESSON_STEPS.length - 1
    if (nextIdx === null) return
    event.preventDefault()
    const nextStep = LESSON_STEPS[nextIdx]!
    setActiveStep(nextStep)
    tabRefs.current[nextStep]?.focus()
  }

  function handleTopicOutcome(outcome: TopicOutcome) {
    const messages: string[] = []
    if (outcome.justCompletedLevel && outcome.unlockedLevel) {
      messages.push(t('learning.level.nextLevelUnlocked', { title: formatLevelHeading(outcome.unlockedLevel) }, locale))
    } else if (outcome.justCompletedTopic && outcome.unlockedTopic) {
      messages.push(t('learning.level.nextTopicUnlocked', { title: outcome.unlockedTopic.title }, locale))
    }
    if (outcome.routineAutoMarked) {
      messages.push(t('learning.routineAutoMarkedToast', { title: outcome.routineAutoMarked.title }, locale))
    }
    if (messages.length > 0) {
      showUndoToast({ message: messages.join(' · ') })
    }
  }

  async function handleGenerateTopics() {
    if (!settings.enabled || !settings.apiKey) {
      onOpenAssistantSettings()
      return
    }
    if (generatingTopics) return
    setGeneratingTopics(true)
    setError(null)
    try {
      const prevLevel = resolvedLevel.index > 0 ? resolvedTrack.levels[resolvedLevel.index - 1]?.level : undefined
      const { topics } = await generateLevelTopics(
        {
          trackTitle: track.title,
          levelCode: level.code,
          levelTitle: level.title,
          levelOutcome: level.outcome,
          methodologySummary: track.profile.methodologySummary,
          preferredFormats: track.profile.preferredFormats,
          avoidNotes: track.profile.avoidNotes,
          existingTopicTitles: resolvedLevel.topics.map(item => item.topic.title),
          previousLevelSummary: prevLevel ? `${formatLevelHeading(prevLevel)}: ${prevLevel.outcome || prevLevel.summary}` : undefined,
        },
        { apiKey: settings.apiKey, model: settings.model, locale },
      )
      const saveRes = await attempt(() => commands.appendLearningLevelTopics(level.id, topics))
      if (!saveRes.ok) {
        setError(saveRes.error.message)
      } else if (saveRes.value[0] && !selectedTopicId) {
        setSelectedTopicId(saveRes.value[0].id)
      }
    } catch (err) {
      setError(formatLearningAiError(err, locale))
    } finally {
      setGeneratingTopics(false)
    }
  }

  async function handleCurateMaterials(event: React.FormEvent) {
    event.preventDefault()
    if (!activeTopic || !curatePrompt.trim() || curating) return
    if (!settings.enabled || !settings.apiKey) {
      onOpenAssistantSettings()
      return
    }
    setCurating(true)
    setError(null)
    try {
      const existingTitles = [
        ...activeTopic.theoryResources.map(i => i.title),
        ...activeTopic.practiceItems.map(i => i.title),
        ...activeTopic.externalTests.map(i => i.title),
      ]
      const res = await curateTopicMaterials(
        {
          trackTitle: track.title,
          levelTitle: level.title,
          topicTitle: activeTopic.title,
          topicSummary: activeTopic.summary,
          preferredFormats: track.profile.preferredFormats,
          avoidNotes: track.profile.avoidNotes,
          userRequest: curatePrompt.trim(),
          existingTitles,
        },
        { apiKey: settings.apiKey, model: settings.model, locale },
      )
      const recommended = res.theoryResources
        .map((item, idx) => (item.recommended === true ? idx : -1))
        .filter(idx => idx >= 0)
      const initialSet = recommended.length > 0
        ? new Set(recommended)
        : new Set(Array.from({ length: Math.min(2, res.theoryResources.length) }, (_, idx) => idx))
      setCuratedCandidates(res)
      setSelectedCandidateIndices(initialSet)
    } catch (err) {
      setError(formatLearningAiError(err, locale))
    } finally {
      setCurating(false)
    }
  }

  async function handleAddSelectedCurated() {
    if (!activeTopic || !curatedCandidates) return
    const chosenResources = curatedCandidates.theoryResources.filter((_, idx) => selectedCandidateIndices.has(idx))
    if (chosenResources.length === 0) return
    const existingTestTitles = new Set(activeTopic.externalTests.map(item => item.title.toLowerCase()))
    const newTests = curatedCandidates.externalTests.filter(item => !existingTestTitles.has(item.title.toLowerCase()))
    const saveRes = await attempt(() => commands.updateLearningTopicContent(activeTopic.id, {
      theoryResources: [...activeTopic.theoryResources, ...hydrateResources(chosenResources)],
      ...(newTests.length > 0
        ? { externalTests: [...activeTopic.externalTests, ...hydrateExternalTests(newTests)] }
        : {}),
    }))
    if (!saveRes.ok) {
      setError(saveRes.error.message)
      return
    }
    setCuratedCandidates(null)
    setSelectedCandidateIndices(new Set())
    setCuratePrompt('')
    setCurateOpen(false)
    showUndoToast({ message: t('common.savedNotice', undefined, locale) })
  }

  async function handleMarkReviewed() {
    if (!activeTopic) return
    const res = await attempt(() => commands.markLearningTopicReviewed(activeTopic.id))
    if (!res.ok) {
      setError(res.error.message)
      return
    }
    const parts: string[] = [t('learning.board.reviewDoneToast', undefined, locale)]
    if (res.value.topic.nextReviewAt) {
      parts.push(t('learning.board.nextReviewIn', { date: res.value.topic.nextReviewAt }, locale))
    }
    if (res.value.routineAutoMarked) {
      parts.push(t('learning.routineAutoMarkedToast', { title: res.value.routineAutoMarked.title }, locale))
    }
    showUndoToast({ message: parts.join(' · ') })
  }

  async function handleRemoveResource(resourceId: string) {
    if (!activeTopic) return
    const res = await attempt(() => commands.updateLearningTopicContent(activeTopic.id, {
      theoryResources: activeTopic.theoryResources.filter(item => item.id !== resourceId),
    }))
    if (!res.ok) setError(res.error.message)
  }

  async function handleRemovePractice(practiceId: string) {
    if (!activeTopic) return
    const res = await attempt(() => commands.updateLearningTopicContent(activeTopic.id, {
      practiceItems: activeTopic.practiceItems.filter(item => item.id !== practiceId),
    }))
    if (!res.ok) setError(res.error.message)
  }

  async function handleRemoveExternalTest(testId: string) {
    if (!activeTopic) return
    const res = await attempt(() => commands.updateLearningTopicContent(activeTopic.id, {
      externalTests: activeTopic.externalTests.filter(item => item.id !== testId),
    }))
    if (!res.ok) setError(res.error.message)
  }

  const testingTotal = activeReq ? activeReq.externalTestsTotal + (activeReq.hasQuiz ? 1 : 0) : 0
  const testingDone = activeReq ? activeReq.externalTestsDone + (activeReq.hasQuiz && activeReq.quizPassed ? 1 : 0) : 0
  const testingComplete = activeReq ? activeReq.externalTestsComplete && activeReq.quizPassed : false

  const curriculumBody = (
    <div className="learn-rail" style={{ '--folder-color': folderColor } as CSSProperties}>
      <div className="learn-rail-level-head">
        <div className="learn-rail-level-top">
          {level.code && <span className="learn-level-code-pill">{level.code}</span>}
          <span className="ds-t-meta ds-num">{`${resolvedLevel.doneTopics}/${resolvedLevel.totalTopics}`}</span>
          <DsIconButton
            variant="ghost"
            aria-label={t('learning.editLevel', undefined, locale)}
            onClick={() => {
              setMobileCurriculumOpen(false)
              setLevelEditorOpen(true)
            }}
          >
            <DsIcon name="edit" size={16} />
          </DsIconButton>
        </div>
        <h3 className="learn-rail-level-title">{level.title}</h3>
        {(level.outcome || level.summary) && (
          <p className="learn-rail-level-desc">{level.outcome || level.summary}</p>
        )}
        <DsProgress
          value={resolvedLevel.progress * 100}
          color={folderColor}
          label={t('format.progressTitle', { title: formatLevelHeading(level) }, locale)}
        />
        {(level.estimatedHours != null || resolvedTrack.goal || resolvedTrack.routine) && (
          <div className="learn-track-meta">
            {level.estimatedHours != null && level.estimatedHours > 0 && (
              <span>{t('learning.level.estimatedHours', { hours: level.estimatedHours }, locale)}</span>
            )}
            {resolvedTrack.goal && (
              onOpenGoal ? (
                <button
                  type="button"
                  className="learn-link-pill learn-link-pill-btn"
                  onClick={() => {
                    setMobileCurriculumOpen(false)
                    onOpenGoal(resolvedTrack.goal!.id)
                  }}
                >
                  <DsIcon name="goals" size={12} />
                  <span>{resolvedTrack.goal.title}</span>
                </button>
              ) : (
                <span className="learn-link-pill">
                  <DsIcon name="goals" size={12} />
                  <span>{resolvedTrack.goal.title}</span>
                </span>
              )
            )}
            {resolvedTrack.routine && (
              <span className="learn-link-pill" data-done={resolvedTrack.routineMarkedToday || undefined}>
                <DsIcon name={resolvedTrack.routineMarkedToday ? 'check' : 'repeat'} size={12} />
                <span>{resolvedTrack.routine.title}</span>
              </span>
            )}
          </div>
        )}
      </div>

      <div className="learn-rail-section">
        <div className="learn-rail-section-head">
          <h4>{t('learning.level.topicsHeading', undefined, locale)}</h4>
        </div>
        <ol className="learn-topic-spine">
          {resolvedLevel.topics.map(item => {
            const isSelected = activeTopic?.id === item.topic.id
            return (
              <li key={item.topic.id} className="learn-topic-step">
                <button
                  type="button"
                  className="learn-topic-step-btn"
                  data-status={item.state}
                  data-active={isSelected || undefined}
                  aria-current={isSelected ? 'step' : undefined}
                  onClick={() => {
                    if (item.state === 'locked') {
                      const blockerIdx = resolvedLevel.topics.findIndex(tItem => tItem.topic.id === item.blockedByTopic?.id)
                      setLockedNotice(
                        t('learning.level.topicLockedBanner', {
                          number: blockerIdx >= 0 ? blockerIdx + 1 : item.index,
                          title: item.blockedByTopic?.title ?? '',
                        }, locale),
                      )
                      return
                    }
                    setLockedNotice(null)
                    setSelectedTopicId(item.topic.id)
                    setMobileCurriculumOpen(false)
                  }}
                >
                  <span className="learn-topic-step-num" aria-hidden="true">
                    {item.state === 'done'
                      ? <DsIcon name="check" size={13} />
                      : item.state === 'locked'
                        ? <DsIcon name="lock" size={12} />
                        : item.index + 1}
                  </span>
                  <span className="learn-topic-step-copy">
                    <strong>{item.topic.title}</strong>
                    <small>
                      {t('learning.level.estimatedMinutes', { minutes: item.topic.estimatedMinutes }, locale)}
                      {item.dueForReview ? ` · ${t('learning.board.statsReviews', undefined, locale)}` : ''}
                    </small>
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
        <div className="learn-rail-actions">
          <DsButton variant="secondary" disabled={generatingTopics} onClick={() => void handleGenerateTopics()}>
            <DsIcon name="assistant" size={14} />
            <span>{generatingTopics ? t('learning.level.generatingTopics', undefined, locale) : t('learning.level.generateTopicsAi', undefined, locale)}</span>
          </DsButton>
          <DsButton variant="secondary" onClick={() => { setMobileCurriculumOpen(false); setTopicEditor({ open: true }) }}>
            <DsIcon name="plus" size={14} />
            <span>{t('learning.newTopic', undefined, locale)}</span>
          </DsButton>
        </div>
      </div>

      {resolvedTrack.levels.length > 1 && (
        <div className="learn-rail-section">
          <h4>{t('learning.level.allLevelsHeading', undefined, locale)}</h4>
          <ol className="learn-rail-levels">
            {resolvedTrack.levels.map(lv => {
              const isCurrent = lv.level.id === level.id
              return (
                <li key={lv.level.id}>
                  <button
                    type="button"
                    className="learn-rail-level-switch"
                    data-status={lv.state}
                    data-current={isCurrent || undefined}
                    disabled={lv.state === 'locked'}
                    onClick={() => {
                      if (lv.state !== 'locked' && !isCurrent) {
                        setMobileCurriculumOpen(false)
                        onOpenLevel(lv.level.id)
                      }
                    }}
                  >
                    <span className="learn-rail-level-code">{lv.level.code || lv.index + 1}</span>
                    <span className="learn-rail-level-name">{lv.level.title}</span>
                    <span className="learn-rail-level-state" aria-hidden="true">
                      {lv.state === 'done'
                        ? <DsIcon name="check" size={13} />
                        : lv.state === 'locked'
                          ? <DsIcon name="lock" size={12} />
                          : null}
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
        </div>
      )}
    </div>
  )

  return (
    <div
      className="learn-level-page"
      style={{ '--folder-color': folderColor } as CSSProperties}
    >
      {!desktop && (
        <div className="learn-mobile-level-bar">
          <div className="learn-mobile-level-copy">
            {level.code && <span className="learn-level-code-pill">{level.code}</span>}
            <strong>{level.title}</strong>
          </div>
          <div className="learn-pillar-actions">
            <DsButton variant="secondary" onClick={() => setMobileCurriculumOpen(true)}>
              <DsIcon name="panelRight" size={15} />
              <span>{t('learning.level.topicsDrawerBtn', { done: resolvedLevel.doneTopics, total: resolvedLevel.totalTopics }, locale)}</span>
            </DsButton>
          </div>
        </div>
      )}

      {error && <p className="ds-field-error" role="alert">{error}</p>}

      {lockedNotice && (
        <div className="learn-lock-banner" role="status">
          <DsIcon name="lock" size={16} />
          <span>{lockedNotice}</span>
        </div>
      )}

      {resolvedLevel.topics.length === 0 ? (
        <DsEmptyState
          icon="learning"
          title={t('learning.level.noTopicsTitle', undefined, locale)}
          message={t('learning.level.noTopicsMessage', undefined, locale)}
          actionLabel={generatingTopics ? t('learning.level.generatingTopics', undefined, locale) : t('learning.level.generateTopicsAi', undefined, locale)}
          onAction={() => void handleGenerateTopics()}
        />
      ) : activeTopic && activeResolvedTopic && activeReq && (
        <article className="learn-topic-stage">
          <header className="learn-topic-header">
            <div className="learn-topic-header-top">
              <div className="learn-track-meta">
                <span className="learn-tag" data-accent={activeResolvedTopic.state === 'active' || undefined}>
                  {`${activeResolvedTopic.index + 1} / ${resolvedLevel.totalTopics}`}
                </span>
                <span>{t('learning.level.estimatedMinutes', { minutes: activeTopic.estimatedMinutes }, locale)}</span>
                {activeTopic.completedAt && (
                  <span className="learn-tag" data-accent="true">
                    <DsIcon name="check" size={12} />
                    {t('learning.level.completedBadge', undefined, locale)}
                  </span>
                )}
              </div>
              <div className="learn-pillar-actions">
                <DsIconButton
                  variant="subtle"
                  aria-label={t('learning.editTopic', undefined, locale)}
                  onClick={() => setTopicEditor({ open: true, topic: activeTopic })}
                >
                  <DsIcon name="edit" size={16} />
                </DsIconButton>
              </div>
            </div>

            <h2 className="learn-topic-title">{activeTopic.title}</h2>
            {activeTopic.summary && <p className="learn-topic-summary">{activeTopic.summary}</p>}

            {(activeTopic.whyItMatters || activeTopic.methodologyTip) && (
              <div className="learn-context-strip">
                {activeTopic.whyItMatters && (
                  <div className="learn-context-item">
                    <strong>{t('learning.level.whyItMatters', undefined, locale)}</strong>
                    <p>{activeTopic.whyItMatters}</p>
                  </div>
                )}
                {activeTopic.methodologyTip && (
                  <div className="learn-context-item">
                    <strong>{t('learning.level.methodologyTip', undefined, locale)}</strong>
                    <p>{activeTopic.methodologyTip}</p>
                  </div>
                )}
              </div>
            )}

            {activeResolvedTopic.dueForReview && (
              <div className="learn-review-strip">
                <div className="learn-review-strip-head">
                  <span className="ds-t-body">{t('learning.level.dueReviewBar', undefined, locale)}</span>
                  <div className="learn-pillar-actions">
                    <DsButton variant="primary" onClick={() => void handleMarkReviewed()}>
                      <DsIcon name="check" size={15} />
                      <span>{t('learning.board.markReviewed', undefined, locale)}</span>
                    </DsButton>
                  </div>
                </div>
              </div>
            )}
          </header>

          {/* Accessible 3-Step Lesson Tabs */}
          <div
            className="learn-step-tabs"
            role="tablist"
            aria-label={activeTopic.title}
          >
            <button
              ref={el => { tabRefs.current.theory = el }}
              id={`${tabsId}-tab-theory`}
              type="button"
              role="tab"
              aria-selected={activeStep === 'theory'}
              tabIndex={activeStep === 'theory' ? 0 : -1}
              className="learn-step-tab"
              onClick={() => setActiveStep('theory')}
              onKeyDown={event => handleTabKeyDown(event, 'theory')}
            >
              <span>{`1 · ${t('learning.level.stepTheory', undefined, locale)}`}</span>
              <span className="learn-pillar-count" data-done={activeReq.theoryComplete || undefined}>
                {activeReq.theoryTotal > 0 && activeReq.theoryComplete
                  ? <DsIcon name="check" size={12} />
                  : `${activeReq.theoryDone}/${activeReq.theoryTotal}`}
              </span>
            </button>
            <button
              ref={el => { tabRefs.current.practice = el }}
              id={`${tabsId}-tab-practice`}
              type="button"
              role="tab"
              aria-selected={activeStep === 'practice'}
              tabIndex={activeStep === 'practice' ? 0 : -1}
              className="learn-step-tab"
              onClick={() => setActiveStep('practice')}
              onKeyDown={event => handleTabKeyDown(event, 'practice')}
            >
              <span>{`2 · ${t('learning.level.stepPractice', undefined, locale)}`}</span>
              <span className="learn-pillar-count" data-done={activeReq.practiceComplete || undefined}>
                {activeReq.practiceTotal > 0 && activeReq.practiceComplete
                  ? <DsIcon name="check" size={12} />
                  : `${activeReq.practiceDone}/${activeReq.practiceTotal}`}
              </span>
            </button>
            <button
              ref={el => { tabRefs.current.testing = el }}
              id={`${tabsId}-tab-testing`}
              type="button"
              role="tab"
              aria-selected={activeStep === 'testing'}
              tabIndex={activeStep === 'testing' ? 0 : -1}
              className="learn-step-tab"
              onClick={() => setActiveStep('testing')}
              onKeyDown={event => handleTabKeyDown(event, 'testing')}
            >
              <span>{`3 · ${t('learning.level.stepTesting', undefined, locale)}`}</span>
              <span className="learn-pillar-count" data-done={testingComplete || undefined}>
                {testingTotal > 0 && testingComplete
                  ? <DsIcon name="check" size={12} />
                  : `${testingDone}/${testingTotal}`}
              </span>
            </button>
          </div>

          {/* Step 1: Theory */}
          <div
            role="tabpanel"
            aria-labelledby={`${tabsId}-tab-theory`}
            hidden={activeStep !== 'theory'}
          >
            <div className="learn-step-inner">
              <div className="learn-pillar-head">
                <h3 className="learn-pillar-title">{t('learning.pillar.theory', undefined, locale)}</h3>
                <div className="learn-pillar-actions">
                  <DsButton variant="secondary" onClick={() => setCurateOpen(prev => !prev)}>
                    <DsIcon name="search" size={14} />
                    <span>{t('learning.pillar.curateWithAi', undefined, locale)}</span>
                  </DsButton>
                  <DsButton variant="secondary" onClick={() => setItemEditorKind('resource')}>
                    <DsIcon name="plus" size={14} />
                    <span>{t('learning.pillar.addResource', undefined, locale)}</span>
                  </DsButton>
                </div>
              </div>

              {curateOpen && (
                <div className="learn-curate-panel">
                  <form className="learn-curate-form" onSubmit={event => void handleCurateMaterials(event)}>
                    <DsField
                      label={t('learning.pillar.curateWithAi', undefined, locale)}
                      placeholder={t('learning.pillar.curatePlaceholder', undefined, locale)}
                      value={curatePrompt}
                      disabled={curating}
                      onChange={event => setCuratePrompt(event.target.value)}
                    />
                    <div className="learn-pillar-actions">
                      <DsButton type="submit" variant="primary" disabled={curating || !curatePrompt.trim()}>
                        <DsIcon name="search" size={14} />
                        <span>{curating ? t('learning.pillar.curatingWithAi', undefined, locale) : t('learning.ai.findMoreTopicBtn', undefined, locale)}</span>
                      </DsButton>
                      <DsButton
                        variant="secondary"
                        disabled={curating}
                        onClick={() => {
                          setCurateOpen(false)
                          setCuratedCandidates(null)
                        }}
                      >
                        {t('learning.pillar.cancelCurate', undefined, locale)}
                      </DsButton>
                    </div>
                  </form>

                  {curatedCandidates && curatedCandidates.theoryResources.length > 0 && (
                    <div className="ds-stack-2">
                      <p className="ds-t-meta">{t('learning.pillar.curateVariationsHint', undefined, locale)}</p>
                      <div className="learn-choice-grid">
                        {curatedCandidates.theoryResources.map((cand, idx) => {
                          const checked = selectedCandidateIndices.has(idx)
                          const isDirect = Boolean(cand.url)
                          const isYoutube = cand.kind === 'youtube'
                          const href = cand.url ?? buildSafeSearchUrl(isYoutube ? 'youtube' : 'web', cand.searchQuery || cand.title)
                          return (
                            <article key={idx} className="learn-choice-card">
                              <label className="learn-choice-main">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    setSelectedCandidateIndices(prev => {
                                      const next = new Set(prev)
                                      if (next.has(idx)) next.delete(idx)
                                      else next.add(idx)
                                      return next
                                    })
                                  }}
                                />
                                <span className="learn-choice-copy">
                                  <span className="learn-choice-title-row">
                                    <strong>{cand.title}</strong>
                                    {cand.recommended && (
                                      <span className="learn-tag" data-accent="true">
                                        {t('learning.ai.recommendedBadge', undefined, locale)}
                                      </span>
                                    )}
                                  </span>
                                  <span className="learn-choice-meta">
                                    <span>{t(`learning.resource.${cand.kind}` as TranslationKey, undefined, locale)}</span>
                                    {cand.variationAngle && <span>{cand.variationAngle}</span>}
                                    {cand.durationLabel && <span>{cand.durationLabel}</span>}
                                  </span>
                                  {cand.whyRecommended && <span className="learn-choice-note">{cand.whyRecommended}</span>}
                                </span>
                              </label>
                              <div className="learn-choice-links">
                                <a href={href} target="_blank" rel="noopener noreferrer" className="learn-ext-link" data-primary={isDirect || undefined}>
                                  <DsIcon name={isDirect ? 'externalLink' : 'search'} size={13} />
                                  <span>{isDirect ? t('learning.ai.previewLink', undefined, locale) : t(isYoutube ? 'learning.pillar.searchYoutube' : 'learning.pillar.searchWeb', undefined, locale)}</span>
                                </a>
                              </div>
                            </article>
                          )
                        })}
                      </div>
                      <div className="learn-pillar-actions">
                        <DsButton
                          variant="primary"
                          disabled={selectedCandidateIndices.size === 0}
                          onClick={() => void handleAddSelectedCurated()}
                        >
                          {t('learning.pillar.addSelectedMaterials', { count: selectedCandidateIndices.size }, locale)}
                        </DsButton>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {activeTopic.theoryResources.length === 0 ? (
                <p className="ds-t-meta">{t('learning.pillar.emptyTheory', undefined, locale)}</p>
              ) : (
                <ul className="learn-clean-list">
                  {activeTopic.theoryResources.map(res => {
                    const isDirect = Boolean(res.url)
                    const isYoutube = res.kind === 'youtube'
                    const href = res.url ?? buildSafeSearchUrl(isYoutube ? 'youtube' : 'web', res.searchQuery || res.title)
                    const searchHref = buildSafeSearchUrl(isYoutube ? 'youtube' : 'web', res.searchQuery || res.title)
                    return (
                      <li key={res.id} className="learn-clean-row" data-done={res.completed}>
                        <button
                          type="button"
                          className="learn-check-btn"
                          aria-label={res.title}
                          aria-pressed={res.completed}
                          onClick={() => void attempt(() => commands.toggleLearningResource(activeTopic.id, res.id)).then(r => {
                            if (r.ok) handleTopicOutcome(r.value)
                            else setError(r.error.message)
                          })}
                        >
                          <DsCheckCircle checked={res.completed} />
                        </button>
                        <div className="learn-item-body">
                          <div className="learn-item-title-row">
                            <strong>{res.title}</strong>
                            <span className="learn-item-meta-inline">
                              {t(`learning.resource.${res.kind}` as TranslationKey, undefined, locale)}
                              {res.durationLabel ? ` · ${res.durationLabel}` : ''}
                            </span>
                          </div>
                          {res.whyRecommended && <p className="learn-item-note">{res.whyRecommended}</p>}
                          {res.activePrompt && (
                            <p className="learn-active-prompt">
                              <strong>{t('learning.pillar.activePrompt', undefined, locale)}:</strong> {res.activePrompt}
                            </p>
                          )}
                          <div className="learn-item-links">
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="learn-ext-link"
                              data-primary="true"
                            >
                              <DsIcon name={isDirect ? 'externalLink' : 'search'} size={14} />
                              <span>
                                {isDirect
                                  ? t('learning.pillar.openExternal', undefined, locale)
                                  : t(isYoutube ? 'learning.pillar.searchYoutube' : 'learning.pillar.searchWeb', undefined, locale)}
                              </span>
                            </a>
                            {isDirect && res.searchQuery && (
                              <a
                                href={searchHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="learn-ext-link"
                              >
                                <DsIcon name="search" size={14} />
                                <span>{t(isYoutube ? 'learning.pillar.searchYoutube' : 'learning.pillar.searchWeb', undefined, locale)}</span>
                              </a>
                            )}
                          </div>
                        </div>
                        <DsIconButton
                          variant="ghost"
                          className="learn-remove-btn"
                          aria-label={`${t('learning.pillar.removeItem', undefined, locale)} · ${res.title}`}
                          onClick={() => void handleRemoveResource(res.id)}
                        >
                          <DsIcon name="close" size={15} />
                        </DsIconButton>
                      </li>
                    )
                  })}
                </ul>
              )}

              <div className="learn-step-footer">
                <DsButton variant="secondary" onClick={() => setActiveStep('practice')}>
                  <span>{t('learning.level.nextStepPractice', undefined, locale)}</span>
                  <DsIcon name="arrowRight" size={15} />
                </DsButton>
              </div>
            </div>
          </div>

          {/* Step 2: Practice */}
          <div
            role="tabpanel"
            aria-labelledby={`${tabsId}-tab-practice`}
            hidden={activeStep !== 'practice'}
          >
            <div className="learn-step-inner">
              <div className="learn-pillar-head">
                <h3 className="learn-pillar-title">{t('learning.pillar.practice', undefined, locale)}</h3>
                <div className="learn-pillar-actions">
                  <DsButton variant="secondary" onClick={() => setItemEditorKind('practice')}>
                    <DsIcon name="plus" size={14} />
                    <span>{t('learning.pillar.addPractice', undefined, locale)}</span>
                  </DsButton>
                </div>
              </div>

              {activeTopic.practiceItems.length === 0 ? (
                <p className="ds-t-meta">{t('learning.pillar.emptyPractice', undefined, locale)}</p>
              ) : (
                <ul className="learn-clean-list">
                  {activeTopic.practiceItems.map(item => {
                    const hasLink = Boolean(item.url || item.searchQuery)
                    const href = item.url ?? (item.searchQuery ? buildSafeSearchUrl('web', item.searchQuery) : '')
                    return (
                      <li key={item.id} className="learn-clean-row" data-done={item.completed}>
                        <button
                          type="button"
                          className="learn-check-btn"
                          aria-label={item.title}
                          aria-pressed={item.completed}
                          onClick={() => void attempt(() => commands.toggleLearningPractice(activeTopic.id, item.id)).then(r => {
                            if (r.ok) handleTopicOutcome(r.value)
                            else setError(r.error.message)
                          })}
                        >
                          <DsCheckCircle checked={item.completed} />
                        </button>
                        <div className="learn-item-body">
                          <div className="learn-item-title-row">
                            <strong>{item.title}</strong>
                            <span className="learn-item-meta-inline">
                              {t(`learning.practice.${item.kind}` as TranslationKey, undefined, locale)}
                            </span>
                          </div>
                          {item.instructions && <p className="learn-item-note">{item.instructions}</p>}
                          {hasLink && (
                            <div className="learn-item-links">
                              <a href={href} target="_blank" rel="noopener noreferrer" className="learn-ext-link">
                                <DsIcon name={item.url ? 'externalLink' : 'search'} size={14} />
                                <span>{t(item.url ? 'learning.pillar.openExternal' : 'learning.pillar.searchWeb', undefined, locale)}</span>
                              </a>
                            </div>
                          )}
                        </div>
                        <DsIconButton
                          variant="ghost"
                          className="learn-remove-btn"
                          aria-label={`${t('learning.pillar.removeItem', undefined, locale)} · ${item.title}`}
                          onClick={() => void handleRemovePractice(item.id)}
                        >
                          <DsIcon name="close" size={15} />
                        </DsIconButton>
                      </li>
                    )
                  })}
                </ul>
              )}

              <FeynmanNotesBox topic={activeTopic} />

              <div className="learn-step-footer">
                <DsButton variant="secondary" onClick={() => setActiveStep('testing')}>
                  <span>{t('learning.level.nextStepTesting', undefined, locale)}</span>
                  <DsIcon name="arrowRight" size={15} />
                </DsButton>
              </div>
            </div>
          </div>

          {/* Step 3: Testing */}
          <div
            role="tabpanel"
            aria-labelledby={`${tabsId}-tab-testing`}
            hidden={activeStep !== 'testing'}
          >
            <div className="learn-step-inner">
              <div className="learn-pillar-head">
                <h3 className="learn-pillar-title">{t('learning.pillar.externalTests', undefined, locale)}</h3>
                <div className="learn-pillar-actions">
                  <DsButton variant="secondary" onClick={() => setItemEditorKind('externalTest')}>
                    <DsIcon name="plus" size={14} />
                    <span>{t('learning.pillar.addExternalTest', undefined, locale)}</span>
                  </DsButton>
                </div>
              </div>

              {activeTopic.externalTests.length === 0 ? (
                <p className="ds-t-meta">{t('learning.pillar.emptyExternalTests', undefined, locale)}</p>
              ) : (
                <ul className="learn-clean-list">
                  {activeTopic.externalTests.map(testItem => (
                    <ExternalTestRow
                      key={testItem.id}
                      topicId={activeTopic.id}
                      item={testItem}
                      onOutcome={handleTopicOutcome}
                      onRemove={() => void handleRemoveExternalTest(testItem.id)}
                    />
                  ))}
                </ul>
              )}

              <LearningQuizPanel
                track={track}
                level={level}
                topic={activeTopic}
                onAddQuestion={() => setItemEditorKind('quizQuestion')}
                onTopicOutcome={handleTopicOutcome}
                onOpenAssistantSettings={onOpenAssistantSettings}
              />
            </div>
          </div>

          {/* Mastery Gate Footer */}
          <footer className="learn-gate-footer" data-done={Boolean(activeTopic.completedAt) || undefined}>
            <div className="ds-stack-1" style={{ flex: 1, minWidth: 0 }}>
              {activeTopic.completedAt ? (
                <>
                  <strong className="ds-t-card">{t('learning.level.completedBadge', undefined, locale)}</strong>
                  {activeTopic.nextReviewAt && (
                    <span className="ds-t-meta">
                      {t('learning.board.nextReviewIn', { date: activeTopic.nextReviewAt }, locale)}
                    </span>
                  )}
                </>
              ) : !activeReq.hasAnyRequirement ? (
                <div className="learn-pillar-actions">
                  <DsPrimaryButton onClick={() => void attempt(() => commands.completeLearningTopicManually(activeTopic.id)).then(r => {
                    if (r.ok) handleTopicOutcome(r.value)
                    else setError(r.error.message)
                  })}>
                    {t('learning.level.markCompleteManual', undefined, locale)}
                  </DsPrimaryButton>
                </div>
              ) : (
                <div className="learn-gate-pills">
                  {activeReq.remainingKinds.map(kind => {
                    const targetStep: LessonStep = kind === 'theory' ? 'theory' : kind === 'practice' ? 'practice' : 'testing'
                    const label = kind === 'theory'
                      ? t('learning.level.gateTheory', { done: activeReq.theoryDone, total: activeReq.theoryTotal }, locale)
                      : kind === 'practice'
                        ? t('learning.level.gatePractice', { done: activeReq.practiceDone, total: activeReq.practiceTotal }, locale)
                        : kind === 'externalTest'
                          ? t('learning.level.gateExternalTests', { done: activeReq.externalTestsDone, total: activeReq.externalTestsTotal }, locale)
                          : t('learning.level.gateQuiz', { score: activeReq.quizPassScore }, locale)
                    return (
                      <button
                        key={kind}
                        type="button"
                        className="learn-gate-pill"
                        onClick={() => setActiveStep(targetStep)}
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="learn-pillar-actions">
              {activeTopic.completedAt && !activeReq.hasAnyRequirement && (
                <DsButton variant="secondary" onClick={() => void commands.reopenLearningTopic(activeTopic.id)}>
                  {t('learning.level.reopenTopic', undefined, locale)}
                </DsButton>
              )}
              {activeTopic.completedAt && nextSequentialTopic && nextSequentialTopic.state !== 'locked' && (
                <DsPrimaryButton onClick={() => setSelectedTopicId(nextSequentialTopic.topic.id)}>
                  <span>{t('learning.level.goNextTopic', undefined, locale)}</span>
                  <DsIcon name="arrowRight" size={16} />
                </DsPrimaryButton>
              )}
              {activeTopic.completedAt && !nextSequentialTopic && nextUnlockedLevel && nextUnlockedLevel.state !== 'locked' && (
                <DsPrimaryButton onClick={() => onOpenLevel(nextUnlockedLevel.level.id)}>
                  <span>{t('learning.level.goNextLevel', undefined, locale)}</span>
                  <DsIcon name="arrowRight" size={16} />
                </DsPrimaryButton>
              )}
            </div>
          </footer>
        </article>
      )}

      {desktop && <DsInspectorSlot active={isActive}>{curriculumBody}</DsInspectorSlot>}

      {!desktop && mobileCurriculumOpen && (
        <DsBottomSheet
          open
          title={t('learning.level.curriculumHeading', undefined, locale)}
          onClose={() => setMobileCurriculumOpen(false)}
        >
          {curriculumBody}
        </DsBottomSheet>
      )}

      <LevelEditorSheet
        open={levelEditorOpen}
        trackId={track.id}
        level={level}
        nextOrder={resolvedTrack.levels.length}
        onClose={() => setLevelEditorOpen(false)}
        onDeleted={onBackToBoard}
      />

      <TopicEditorSheet
        open={topicEditor.open}
        levelId={level.id}
        topic={topicEditor.topic}
        onClose={() => setTopicEditor({ open: false })}
        onCreated={id => setSelectedTopicId(id)}
        onDeleted={() => setSelectedTopicId(null)}
      />

      {activeTopic && (
        <TopicItemEditorSheet
          kind={itemEditorKind}
          topic={activeTopic}
          onClose={() => setItemEditorKind(null)}
        />
      )}
    </div>
  )
}
