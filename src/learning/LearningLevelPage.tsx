import { useEffect, useState, type CSSProperties } from 'react'
import { commands } from '../data/client'
import { attempt } from '../data/errors'
import { useAssistantSettings } from '../assistant/settings'
import type {
  LearningLevel,
  LearningTopic,
  LearningTrack,
} from '../domain/types'
import {
  DsButton,
  DsCheckCircle,
  DsEmptyState,
  DsField,
  DsIcon,
  DsIconButton,
  DsPrimaryButton,
  DsProgress,
  DsTextArea,
} from '../ds/components'
import { t, useLocale, type TranslationKey } from '../i18n'
import { showUndoToast } from '../ui/undo-toast'
import {
  curateTopicMaterials,
  formatLearningAiError,
  generateLevelTopics,
  hydrateExternalTests,
  hydratePractice,
  hydrateResources,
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
    <div className="ds-stack-1">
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
}: {
  topicId: string
  item: LearningTopic['externalTests'][number]
  onOutcome: (res: {
    justCompletedTopic: boolean
    unlockedTopic: LearningTopic | null
    justCompletedLevel: boolean
    unlockedLevel: LearningLevel | null
    routineAutoMarked?: { id: string; title: string } | null
  }) => void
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
    <li className="learn-item-card" data-done={item.passed}>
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
    </li>
  )
}

export function LearningLevelPage({
  resolvedTrack,
  resolvedLevel,
  nextUnlockedLevel,
  initialTopicId,
  onOpenLevel,
  onBackToBoard,
  onScheduleTask,
  onOpenGoal,
  onOpenAssistantSettings,
}: {
  resolvedTrack: ResolvedLearningTrack
  resolvedLevel: ResolvedLearningLevel
  nextUnlockedLevel: ResolvedLearningLevel | null
  initialTopicId?: string
  onOpenLevel: (levelId: string) => void
  onBackToBoard: () => void
  onScheduleTask?: (taskId: string) => void
  onOpenGoal?: (goalId: string) => void
  onOpenAssistantSettings: () => void
}) {
  const locale = useLocale()
  const settings = useAssistantSettings()
  const track: LearningTrack = resolvedTrack.track
  const level: LearningLevel = resolvedLevel.level
  const folderColor = resolvedTrack.folder?.color ?? '#8DDECA'

  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(initialTopicId ?? null)
  const [lockedNotice, setLockedNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [generatingTopics, setGeneratingTopics] = useState(false)
  const [levelEditorOpen, setLevelEditorOpen] = useState(false)
  const [topicEditor, setTopicEditor] = useState<{ open: boolean; topic?: LearningTopic }>({ open: false })
  const [itemEditorKind, setItemEditorKind] = useState<TopicItemEditorKind | null>(null)
  const [curateOpen, setCurateOpen] = useState(false)
  const [curatePrompt, setCuratePrompt] = useState('')
  const [curating, setCurating] = useState(false)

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

  function handleTopicOutcome(outcome: {
    justCompletedTopic: boolean
    unlockedTopic: LearningTopic | null
    justCompletedLevel: boolean
    unlockedLevel: LearningLevel | null
    routineAutoMarked?: { id: string; title: string } | null
  }) {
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
      const nextTheory = [...activeTopic.theoryResources, ...hydrateResources(res.theoryResources)]
      const nextPractice = [...activeTopic.practiceItems, ...hydratePractice(res.practiceItems)]
      const nextTests = [...activeTopic.externalTests, ...hydrateExternalTests(res.externalTests)]
      const saveRes = await attempt(() => commands.updateLearningTopicContent(activeTopic.id, {
        theoryResources: nextTheory,
        practiceItems: nextPractice,
        externalTests: nextTests,
      }))
      if (!saveRes.ok) setError(saveRes.error.message)
      else {
        setCuratePrompt('')
        setCurateOpen(false)
        showUndoToast({ message: t('common.savedNotice', undefined, locale) })
      }
    } catch (err) {
      setError(formatLearningAiError(err, locale))
    } finally {
      setCurating(false)
    }
  }

  async function handleScheduleTopic() {
    if (!activeTopic) return
    const res = await attempt(() => commands.scheduleLearningTopicToTask(activeTopic.id))
    if (!res.ok) {
      setError(res.error.message)
      return
    }
    showUndoToast({ message: t('learning.level.scheduledToast', { title: res.value.title }, locale) })
    onScheduleTask?.(res.value.id)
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

  const remainingLabels = activeReq
    ? activeReq.remainingKinds.map(kind => {
        if (kind === 'theory') return t('learning.level.gateTheory', { done: activeReq.theoryDone, total: activeReq.theoryTotal }, locale)
        if (kind === 'practice') return t('learning.level.gatePractice', { done: activeReq.practiceDone, total: activeReq.practiceTotal }, locale)
        if (kind === 'externalTest') return t('learning.level.gateExternalTests', { done: activeReq.externalTestsDone, total: activeReq.externalTestsTotal }, locale)
        return t('learning.level.gateQuiz', { score: activeReq.quizPassScore }, locale)
      })
    : []

  return (
    <div
      className="learn-level-page"
      style={{ '--folder-color': folderColor } as CSSProperties}
    >
      <header className="learn-level-hero">
        <div className="learn-level-hero-top">
          <div className="learn-level-hero-title">
            <h2>
              {level.code && <span className="learn-level-code-pill">{level.code}</span>}
              <span>{level.title}</span>
            </h2>
            <p className="learn-track-desc">{level.outcome || level.summary || track.title}</p>
            <div className="learn-track-meta">
              <span>{`${resolvedLevel.doneTopics}/${resolvedLevel.totalTopics}`}</span>
              {level.estimatedHours != null && level.estimatedHours > 0 && (
                <span>{t('learning.level.estimatedHours', { hours: level.estimatedHours }, locale)}</span>
              )}
              {resolvedTrack.goal && (
                onOpenGoal ? (
                  <button
                    type="button"
                    className="learn-link-pill learn-link-pill-btn"
                    onClick={() => onOpenGoal(resolvedTrack.goal!.id)}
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
                  <span>
                    {resolvedTrack.routine.title}
                    {resolvedTrack.routineMarkedToday ? ` · ${t('learning.routineDoneToday', undefined, locale)}` : ''}
                  </span>
                </span>
              )}
            </div>
          </div>
          <div className="learn-level-hero-actions">
            <DsButton variant="secondary" disabled={generatingTopics} onClick={() => void handleGenerateTopics()}>
              <DsIcon name="assistant" size={16} />
              <span>{generatingTopics ? t('learning.level.generatingTopics', undefined, locale) : t('learning.level.generateTopicsAi', undefined, locale)}</span>
            </DsButton>
            <DsButton variant="secondary" onClick={() => setTopicEditor({ open: true })}>
              <DsIcon name="plus" size={16} />
              <span>{t('learning.newTopic', undefined, locale)}</span>
            </DsButton>
            <DsIconButton
              variant="subtle"
              aria-label={t('learning.editLevel', undefined, locale)}
              onClick={() => setLevelEditorOpen(true)}
            >
              <DsIcon name="edit" size={17} />
            </DsIconButton>
          </div>
        </div>
        <DsProgress
          value={resolvedLevel.progress * 100}
          color={folderColor}
          label={t('format.progressTitle', { title: formatLevelHeading(level) }, locale)}
        />
      </header>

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
      ) : (
        <div className="learn-level-layout">
          <aside className="learn-topic-spine-card" aria-label={t('learning.level.topicsHeading', undefined, locale)}>
            <h3>{t('learning.level.topicsHeading', undefined, locale)}</h3>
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
          </aside>

          {activeTopic && activeResolvedTopic && activeReq && (
            <div className="learn-topic-stage">
              <section className="learn-topic-header">
                <div className="learn-topic-header-top">
                  <div className="ds-stack-1" style={{ flex: 1, minWidth: 0 }}>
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
                    <h3>{activeTopic.title}</h3>
                  </div>
                  <div className="learn-pillar-actions">
                    <DsButton variant="secondary" onClick={() => void handleScheduleTopic()}>
                      <DsIcon name="calendar" size={16} />
                      <span>{t('learning.level.scheduleToDay', undefined, locale)}</span>
                    </DsButton>
                    <DsIconButton
                      variant="subtle"
                      aria-label={t('learning.editTopic', undefined, locale)}
                      onClick={() => setTopicEditor({ open: true, topic: activeTopic })}
                    >
                      <DsIcon name="edit" size={17} />
                    </DsIconButton>
                  </div>
                </div>
                {activeTopic.summary && <p className="learn-topic-summary">{activeTopic.summary}</p>}
                {(activeTopic.whyItMatters || activeTopic.methodologyTip) && (
                  <div className="learn-topic-callouts">
                    {activeTopic.whyItMatters && (
                      <div className="learn-callout">
                        <strong>{t('learning.level.whyItMatters', undefined, locale)}</strong>
                        <p>{activeTopic.whyItMatters}</p>
                      </div>
                    )}
                    {activeTopic.methodologyTip && (
                      <div className="learn-callout">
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
                      <DsButton variant="primary" onClick={() => void handleMarkReviewed()}>
                        <DsIcon name="check" size={15} />
                        <span>{t('learning.board.markReviewed', undefined, locale)}</span>
                      </DsButton>
                    </div>
                  </div>
                )}
              </section>

              {/* Pillar 1: Theory (External materials) */}
              <section className="learn-pillar" aria-labelledby="pillar-theory-heading">
                <div className="learn-pillar-head">
                  <h4 id="pillar-theory-heading" className="learn-pillar-title">
                    <span>{t('learning.pillar.theory', undefined, locale)}</span>
                    <span className="learn-pillar-count" data-done={activeReq.theoryComplete || undefined}>
                      {`${activeReq.theoryDone}/${activeReq.theoryTotal}`}
                    </span>
                  </h4>
                  <div className="learn-pillar-actions">
                    <DsButton variant="secondary" onClick={() => setCurateOpen(prev => !prev)}>
                      <DsIcon name="assistant" size={15} />
                      <span>{t('learning.pillar.curateWithAi', undefined, locale)}</span>
                    </DsButton>
                    <DsButton variant="secondary" onClick={() => setItemEditorKind('resource')}>
                      <DsIcon name="plus" size={15} />
                      <span>{t('learning.pillar.addResource', undefined, locale)}</span>
                    </DsButton>
                  </div>
                </div>

                {curateOpen && (
                  <form className="learn-curate-box" onSubmit={event => void handleCurateMaterials(event)}>
                    <DsField
                      label={t('learning.pillar.curateWithAi', undefined, locale)}
                      placeholder={t('learning.pillar.curatePlaceholder', undefined, locale)}
                      value={curatePrompt}
                      disabled={curating}
                      onChange={event => setCuratePrompt(event.target.value)}
                    />
                    <DsPrimaryButton type="submit" disabled={curating || !curatePrompt.trim()}>
                      {curating ? t('learning.pillar.curatingWithAi', undefined, locale) : t('learning.pillar.curateApply', undefined, locale)}
                    </DsPrimaryButton>
                  </form>
                )}

                {activeTopic.theoryResources.length === 0 ? (
                  <p className="ds-t-meta">{t('learning.pillar.emptyTheory', undefined, locale)}</p>
                ) : (
                  <ul className="learn-item-list">
                    {activeTopic.theoryResources.map(res => {
                      const isDirect = Boolean(res.url)
                      const isYoutube = res.kind === 'youtube'
                      const href = res.url ?? buildSafeSearchUrl(isYoutube ? 'youtube' : 'web', res.searchQuery || res.title)
                      const searchHref = buildSafeSearchUrl(isYoutube ? 'youtube' : 'web', res.searchQuery || res.title)
                      return (
                        <li key={res.id} className="learn-item-card" data-done={res.completed}>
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
                              <span className="learn-tag" data-accent={isYoutube || res.kind === 'interactive' || undefined}>
                                {t(`learning.resource.${res.kind}` as TranslationKey, undefined, locale)}
                              </span>
                              {res.durationLabel && <span className="learn-tag">{res.durationLabel}</span>}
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
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>

              {/* Pillar 2: Practice + Feynman Teach-Back */}
              <section className="learn-pillar" aria-labelledby="pillar-practice-heading">
                <div className="learn-pillar-head">
                  <h4 id="pillar-practice-heading" className="learn-pillar-title">
                    <span>{t('learning.pillar.practice', undefined, locale)}</span>
                    <span className="learn-pillar-count" data-done={activeReq.practiceComplete || undefined}>
                      {`${activeReq.practiceDone}/${activeReq.practiceTotal}`}
                    </span>
                  </h4>
                  <DsButton variant="secondary" onClick={() => setItemEditorKind('practice')}>
                    <DsIcon name="plus" size={15} />
                    <span>{t('learning.pillar.addPractice', undefined, locale)}</span>
                  </DsButton>
                </div>

                {activeTopic.practiceItems.length === 0 ? (
                  <p className="ds-t-meta">{t('learning.pillar.emptyPractice', undefined, locale)}</p>
                ) : (
                  <ul className="learn-item-list">
                    {activeTopic.practiceItems.map(item => {
                      const hasLink = Boolean(item.url || item.searchQuery)
                      const href = item.url ?? (item.searchQuery ? buildSafeSearchUrl('web', item.searchQuery) : '')
                      return (
                        <li key={item.id} className="learn-item-card" data-done={item.completed}>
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
                              <span className="learn-tag">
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
                        </li>
                      )
                    })}
                  </ul>
                )}

                <FeynmanNotesBox topic={activeTopic} />
              </section>

              {/* Pillar 3: Testing (External tests + Built-in interactive quiz) */}
              <section className="learn-pillar" aria-labelledby="pillar-testing-heading">
                <div className="learn-pillar-head">
                  <h4 id="pillar-testing-heading" className="learn-pillar-title">
                    <span>{t('learning.pillar.testing', undefined, locale)}</span>
                    <span
                      className="learn-pillar-count"
                      data-done={(activeReq.externalTestsComplete && activeReq.quizPassed) || undefined}
                    >
                      {`${activeReq.externalTestsDone + (activeReq.hasQuiz && activeReq.quizPassed ? 1 : 0)}/${activeReq.externalTestsTotal + (activeReq.hasQuiz ? 1 : 0)}`}
                    </span>
                  </h4>
                  <DsButton variant="secondary" onClick={() => setItemEditorKind('externalTest')}>
                    <DsIcon name="plus" size={15} />
                    <span>{t('learning.pillar.addExternalTest', undefined, locale)}</span>
                  </DsButton>
                </div>

                <div className="ds-stack-2">
                  <strong className="ds-t-meta">{t('learning.pillar.externalTests', undefined, locale)}</strong>
                  {activeTopic.externalTests.length === 0 ? (
                    <p className="ds-t-meta">{t('learning.pillar.emptyExternalTests', undefined, locale)}</p>
                  ) : (
                    <ul className="learn-item-list">
                      {activeTopic.externalTests.map(testItem => (
                        <ExternalTestRow
                          key={testItem.id}
                          topicId={activeTopic.id}
                          item={testItem}
                          onOutcome={handleTopicOutcome}
                        />
                      ))}
                    </ul>
                  )}
                </div>

                <LearningQuizPanel
                  track={track}
                  level={level}
                  topic={activeTopic}
                  onAddQuestion={() => setItemEditorKind('quizQuestion')}
                  onTopicOutcome={handleTopicOutcome}
                  onOpenAssistantSettings={onOpenAssistantSettings}
                />
              </section>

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
                    <DsPrimaryButton onClick={() => void attempt(() => commands.completeLearningTopicManually(activeTopic.id)).then(r => {
                      if (r.ok) handleTopicOutcome(r.value)
                      else setError(r.error.message)
                    })}>
                      {t('learning.level.markCompleteManual', undefined, locale)}
                    </DsPrimaryButton>
                  ) : (
                    <span className="ds-t-meta">
                      {t('learning.level.gateRemaining', { items: remainingLabels.join(', ') }, locale)}
                    </span>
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
            </div>
          )}
        </div>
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
