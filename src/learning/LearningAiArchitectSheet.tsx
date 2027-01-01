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
  curateTopicMaterials,
  formatLearningAiError,
  generateCoursePlan,
  type GeneratedCoursePlan,
  type GroundingSource,
} from './ai'
import { buildSafeSearchUrl } from './model'

function mergeUniqueSources(a: GroundingSource[], b: GroundingSource[]): GroundingSource[] {
  const seen = new Set<string>()
  const out: GroundingSource[] = []
  for (const src of [...a, ...b]) {
    if (seen.has(src.url)) continue
    seen.add(src.url)
    out.push(src)
  }
  return out
}

function mergeUniqueQueries(a: string[], b: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const q of [...a, ...b]) {
    const key = q.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(q)
  }
  return out
}

function initSelectionsForPlan(plan: GeneratedCoursePlan) {
  const resMap: Record<string, Set<number>> = {}
  const pracMap: Record<string, Set<number>> = {}
  plan.levels.forEach((level, lIdx) => {
    level.topics.forEach((topic, tIdx) => {
      const key = `${lIdx}:${tIdx}`
      const recommended = topic.theoryResources
        .map((item, idx) => (item.recommended === true ? idx : -1))
        .filter(idx => idx >= 0)
      if (recommended.length > 0) {
        resMap[key] = new Set(recommended)
      } else {
        const defaultCount = Math.min(2, topic.theoryResources.length)
        resMap[key] = new Set(Array.from({ length: defaultCount }, (_, idx) => idx))
      }
      pracMap[key] = new Set(topic.practiceItems.map((_, idx) => idx))
    })
  })
  return { resMap, pracMap }
}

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
  const [searchQueries, setSearchQueries] = useState<string[]>([])
  const [selectedResources, setSelectedResources] = useState<Record<string, Set<number>>>({})
  const [selectedPractice, setSelectedPractice] = useState<Record<string, Set<number>>>({})
  const [loadingMoreTopicKey, setLoadingMoreTopicKey] = useState<string | null>(null)

  const [refinement, setRefinement] = useState('')
  const [generating, setGenerating] = useState(false)
  const [stage, setStage] = useState<'searching' | 'structuring' | null>(null)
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

  function toggleResourceChoice(topicKey: string, idx: number) {
    setSelectedResources(prev => {
      const nextSet = new Set(prev[topicKey] ?? [])
      if (nextSet.has(idx)) nextSet.delete(idx)
      else nextSet.add(idx)
      return { ...prev, [topicKey]: nextSet }
    })
  }

  function togglePracticeChoice(topicKey: string, idx: number) {
    setSelectedPractice(prev => {
      const nextSet = new Set(prev[topicKey] ?? [])
      if (nextSet.has(idx)) nextSet.delete(idx)
      else nextSet.add(idx)
      return { ...prev, [topicKey]: nextSet }
    })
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
    setStage('searching')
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
          onStage: nextStage => setStage(nextStage),
        },
      )
      const { resMap, pracMap } = initSelectionsForPlan(res.plan)
      setDraft(res.plan)
      setSources(res.groundingSources)
      setSearchQueries(res.searchQueries)
      setSelectedResources(resMap)
      setSelectedPractice(pracMap)
      if (refinementInstruction) setRefinement('')
    } catch (err) {
      if (controller.signal.aborted) return
      setError(formatLearningAiError(err, locale))
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setGenerating(false)
        setStage(null)
      }
    }
  }

  async function handleFindMoreForTopic(lIdx: number, tIdx: number) {
    if (!draft || loadingMoreTopicKey || needsSetup || !online) return
    const level = draft.levels[lIdx]
    const topic = level?.topics[tIdx]
    if (!level || !topic) return
    const topicKey = `${lIdx}:${tIdx}`
    setLoadingMoreTopicKey(topicKey)
    setError(null)
    try {
      const existingTitles = topic.theoryResources.map(item => item.title)
      const res = await curateTopicMaterials(
        {
          trackTitle: draft.title,
          levelTitle: level.title,
          topicTitle: topic.title,
          topicSummary: topic.summary,
          preferredFormats: draft.preferredFormats,
          avoidNotes: stylePrompt.trim(),
          userRequest: stylePrompt.trim() || 'Знайди інші формати й авторів, які відрізняються від поточних.',
          existingTitles,
        },
        {
          apiKey: settings.apiKey,
          model: settings.model,
          locale,
        },
      )
      const existingLower = new Set(existingTitles.map(title => title.toLowerCase()))
      const freshResources = res.theoryResources.filter(item => !existingLower.has(item.title.toLowerCase()))
      if (freshResources.length > 0) {
        setDraft(prev => {
          if (!prev) return prev
          const nextLevels = prev.levels.map((lv, idx) => {
            if (idx !== lIdx) return lv
            return {
              ...lv,
              topics: lv.topics.map((tp, innerIdx) => {
                if (innerIdx !== tIdx) return tp
                return {
                  ...tp,
                  theoryResources: [...tp.theoryResources, ...freshResources],
                }
              }),
            }
          })
          return { ...prev, levels: nextLevels }
        })
      }
      setSources(prev => mergeUniqueSources(prev, res.groundingSources))
      setSearchQueries(prev => mergeUniqueQueries(prev, res.searchQueries))
    } catch (err) {
      setError(formatLearningAiError(err, locale))
    } finally {
      setLoadingMoreTopicKey(null)
    }
  }

  async function handleSaveCourse() {
    if (!draft || saving) return
    setSaving(true)
    setError(null)
    const levelsToSave = draft.levels.map((level, lIdx) => ({
      ...level,
      topics: level.topics.map((topic, tIdx) => {
        const key = `${lIdx}:${tIdx}`
        const resSet = selectedResources[key]
        const pracSet = selectedPractice[key]
        return {
          ...topic,
          theoryResources: resSet
            ? topic.theoryResources.filter((_, idx) => resSet.has(idx))
            : topic.theoryResources,
          practiceItems: pracSet
            ? topic.practiceItems.filter((_, idx) => pracSet.has(idx))
            : topic.practiceItems,
        }
      }),
    }))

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
      levels: levelsToSave,
    }))
    setSaving(false)
    if (!res.ok) {
      setError(res.error.message)
      return
    }
    showUndoToast({ message: t('learning.ai.savedToast', { title: res.value.track.title }, locale) })
    setDraft(null)
    setSources([])
    setSearchQueries([])
    setSelectedResources({})
    setSelectedPractice({})
    setSubject('')
    setGoal('')
    setCurrentLevel('')
    setStylePrompt('')
    setLinkedGoalId('')
    setLinkedRoutineId('')
    onCreated(res.value.track.id, res.value.levels[0]?.id)
    onClose()
  }

  let totalResourcesCount = 0
  let selectedResourcesCount = 0
  if (draft) {
    draft.levels.forEach((level, lIdx) => {
      level.topics.forEach((topic, tIdx) => {
        const key = `${lIdx}:${tIdx}`
        totalResourcesCount += topic.theoryResources.length
        selectedResourcesCount += selectedResources[key]?.size ?? 0
      })
    })
  }

  const stageMessage = stage === 'searching'
    ? t('learning.ai.stageSearching', undefined, locale)
    : stage === 'structuring'
      ? t('learning.ai.stageStructuring', undefined, locale)
      : t('learning.ai.generating', undefined, locale)

  const showDraftFooter = Boolean(draft && !needsSetup && online)

  return (
    <DsBottomSheet
      open={open}
      title={t('learning.ai.title', undefined, locale)}
      onClose={onClose}
      footer={showDraftFooter ? (
        <div className="learn-ai-footer">
          <DsButton variant="secondary" disabled={generating || saving} onClick={() => setDraft(null)}>
            {t('learning.ai.startOverBtn', undefined, locale)}
          </DsButton>
          <DsPrimaryButton disabled={generating || saving} onClick={() => void handleSaveCourse()}>
            {saving ? t('learning.ai.savingCourse', undefined, locale) : t('learning.ai.saveCourseBtn', undefined, locale)}
          </DsPrimaryButton>
        </div>
      ) : undefined}
    >
      <div className="ds-stack-3">
        {!draft && <p className="ds-t-meta">{t('learning.ai.subtitle', undefined, locale)}</p>}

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
            <div className="learn-ai-summary">
              <div className="learn-ai-summary-head">
                <h3 className="learn-ai-course-title">{draft.title}</h3>
                {draft.preferredFormats.length > 0 && (
                  <div className="learn-format-row">
                    {draft.preferredFormats.map(tag => (
                      <span key={tag} className="learn-tag" data-accent="true">
                        {t(`learning.format.${tag}` as TranslationKey, undefined, locale)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              {draft.description && <p className="ds-t-body learn-ai-desc">{draft.description}</p>}
              {draft.methodologySummary && (
                <details className="learn-ai-disclosure">
                  <summary className="ds-disclosure-summary">
                    <span className="ds-disclosure-chevron"><DsIcon name="chevronRight" size={14} /></span>
                    <span>{t('learning.ai.methodologyLabel', undefined, locale)}</span>
                  </summary>
                  <p className="learn-ai-disclosure-body">{draft.methodologySummary}</p>
                </details>
              )}
            </div>

            {(sources.length > 0 || searchQueries.length > 0) && (
              <details className="learn-ai-sources" open={sources.length > 0 && sources.length <= 8}>
                <summary className="ds-disclosure-summary">
                  <span className="ds-disclosure-chevron"><DsIcon name="chevronRight" size={14} /></span>
                  <DsIcon name="search" size={14} />
                  <span>{t('learning.ai.sourcesSummary', { count: sources.length }, locale)}</span>
                </summary>
                <div className="learn-ai-sources-body">
                  {searchQueries.length > 0 && (
                    <div className="learn-format-row" aria-label={t('learning.ai.searchQueriesLabel', undefined, locale)}>
                      {searchQueries.slice(0, 8).map(q => (
                        <span key={q} className="learn-tag">{q}</span>
                      ))}
                    </div>
                  )}
                  {sources.length > 0 && (
                    <ul className="learn-ai-source-links">
                      {sources.map(src => (
                        <li key={src.url}>
                          <a href={src.url} target="_blank" rel="noopener noreferrer">
                            <DsIcon name="externalLink" size={12} />
                            <span>{src.title}</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </details>
            )}

            <section className="learn-ai-roadmap" aria-label={t('learning.ai.levelsRoadmapHeading', { count: draft.levels.length }, locale)}>
              <h4 className="learn-ai-section-title">
                {t('learning.ai.levelsRoadmapHeading', { count: draft.levels.length }, locale)}
              </h4>
              <ol className="learn-ai-roadmap-list">
                {draft.levels.map((level, index) => (
                  <li key={`${level.code ?? index}-${level.title}`} className="learn-ai-roadmap-item">
                    <span className="learn-level-code-pill">{level.code || String(index + 1)}</span>
                    <div className="learn-ai-roadmap-copy">
                      <strong>{level.title}</strong>
                      {level.outcome && <small>{level.outcome}</small>}
                    </div>
                    {level.topics.length > 0 && (
                      <span className="learn-tag">{t('learning.ai.topicsMeta', { count: level.topics.length }, locale)}</span>
                    )}
                  </li>
                ))}
              </ol>
            </section>

            <section className="learn-ai-picker-section">
              <div className="learn-ai-picker-head">
                <div className="ds-stack-1">
                  <h4 className="learn-ai-section-title">{t('learning.ai.materialsPickerHeading', undefined, locale)}</h4>
                  <p className="ds-t-meta">{t('learning.ai.materialsPickerHint', undefined, locale)}</p>
                </div>
                {totalResourcesCount > 0 && (
                  <span className="learn-tag" data-accent="true">
                    {t('learning.ai.selectedSummary', { selected: selectedResourcesCount, total: totalResourcesCount }, locale)}
                  </span>
                )}
              </div>

              <div className="learn-ai-topics-stack">
                {draft.levels.flatMap((level, lIdx) =>
                  level.topics.map((topic, tIdx) => {
                    const topicKey = `${lIdx}:${tIdx}`
                    const resSet = selectedResources[topicKey] ?? new Set<number>()
                    const pracSet = selectedPractice[topicKey] ?? new Set<number>()
                    const isLoadingMore = loadingMoreTopicKey === topicKey
                    return (
                      <details
                        key={topicKey}
                        className="learn-ai-topic-accordion"
                        open={lIdx === 0 && tIdx === 0}
                      >
                        <summary className="learn-ai-topic-summary">
                          <span className="learn-topic-step-num">{tIdx + 1}</span>
                          <span className="learn-ai-topic-summary-copy">
                            <strong>{topic.title}</strong>
                            <small>
                              {level.code ? `${level.code} · ` : ''}
                              {t('learning.level.estimatedMinutes', { minutes: topic.estimatedMinutes }, locale)}
                            </small>
                          </span>
                          <span className="learn-tag" data-accent={resSet.size > 0 || undefined}>
                            {`${resSet.size}/${topic.theoryResources.length}`}
                          </span>
                          <span className="ds-disclosure-chevron"><DsIcon name="chevronRight" size={14} /></span>
                        </summary>

                        <div className="learn-ai-topic-body">
                          {topic.summary && <p className="ds-t-meta">{topic.summary}</p>}

                          <div className="learn-ai-topic-subhead">
                            <strong>{t('learning.level.stepTheory', undefined, locale)}</strong>
                            <div className="learn-pillar-actions">
                              <DsButton
                                variant="secondary"
                                disabled={Boolean(loadingMoreTopicKey) || generating || saving}
                                onClick={() => void handleFindMoreForTopic(lIdx, tIdx)}
                              >
                                <DsIcon name="search" size={14} />
                                <span>
                                  {isLoadingMore
                                    ? t('learning.ai.findingMoreTopic', undefined, locale)
                                    : t('learning.ai.findMoreTopicBtn', undefined, locale)}
                                </span>
                              </DsButton>
                            </div>
                          </div>

                          <div className="learn-choice-grid">
                            {topic.theoryResources.map((res, rIdx) => {
                              const checked = resSet.has(rIdx)
                              const isDirect = Boolean(res.url)
                              const isYoutube = res.kind === 'youtube'
                              const previewHref = res.url ?? buildSafeSearchUrl(isYoutube ? 'youtube' : 'web', res.searchQuery || res.title)
                              const searchHref = buildSafeSearchUrl(isYoutube ? 'youtube' : 'web', res.searchQuery || res.title)
                              return (
                                <article key={`${topicKey}-r-${rIdx}`} className="learn-choice-card">
                                  <label className="learn-choice-main">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => toggleResourceChoice(topicKey, rIdx)}
                                    />
                                    <span className="learn-choice-copy">
                                      <span className="learn-choice-title-row">
                                        <strong>{res.title}</strong>
                                        {res.recommended && (
                                          <span className="learn-tag" data-accent="true">
                                            {t('learning.ai.recommendedBadge', undefined, locale)}
                                          </span>
                                        )}
                                      </span>
                                      <span className="learn-choice-meta">
                                        <span>{t(`learning.resource.${res.kind}` as TranslationKey, undefined, locale)}</span>
                                        {res.variationAngle && <span>{res.variationAngle}</span>}
                                        {res.durationLabel && <span>{res.durationLabel}</span>}
                                      </span>
                                      {res.whyRecommended && <span className="learn-choice-note">{res.whyRecommended}</span>}
                                    </span>
                                  </label>
                                  <div className="learn-choice-links">
                                    <a
                                      href={previewHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="learn-ext-link"
                                      data-primary={isDirect || undefined}
                                    >
                                      <DsIcon name={isDirect ? 'externalLink' : 'search'} size={13} />
                                      <span>
                                        {isDirect
                                          ? t('learning.ai.previewLink', undefined, locale)
                                          : t(isYoutube ? 'learning.pillar.searchYoutube' : 'learning.pillar.searchWeb', undefined, locale)}
                                      </span>
                                    </a>
                                    {isDirect && res.searchQuery && (
                                      <a href={searchHref} target="_blank" rel="noopener noreferrer" className="learn-ext-link">
                                        <DsIcon name="search" size={13} />
                                        <span>{t(isYoutube ? 'learning.pillar.searchYoutube' : 'learning.pillar.searchWeb', undefined, locale)}</span>
                                      </a>
                                    )}
                                  </div>
                                </article>
                              )
                            })}
                          </div>

                          {topic.practiceItems.length > 0 && (
                            <div className="ds-stack-1">
                              <strong className="ds-t-meta">{t('learning.ai.practiceSectionLabel', undefined, locale)}</strong>
                              <ul className="learn-ai-mini-list">
                                {topic.practiceItems.map((prac, pIdx) => (
                                  <li key={`${topicKey}-p-${pIdx}`}>
                                    <label className="learn-ai-mini-check">
                                      <input
                                        type="checkbox"
                                        checked={pracSet.has(pIdx)}
                                        onChange={() => togglePracticeChoice(topicKey, pIdx)}
                                      />
                                      <span>
                                        <strong>{prac.title}</strong>
                                        {prac.instructions && <small>{prac.instructions}</small>}
                                      </span>
                                    </label>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {(topic.externalTests.length > 0 || (topic.quiz?.questions.length ?? 0) > 0) && (
                            <div className="ds-stack-1">
                              <strong className="ds-t-meta">{t('learning.ai.testsSectionLabel', undefined, locale)}</strong>
                              <div className="learn-ai-test-row">
                                {topic.externalTests.map((ext, eIdx) => {
                                  const href = ext.url ?? buildSafeSearchUrl('web', ext.searchQuery || ext.title)
                                  return (
                                    <a key={eIdx} href={href} target="_blank" rel="noopener noreferrer" className="learn-ext-link">
                                      <DsIcon name={ext.url ? 'externalLink' : 'search'} size={13} />
                                      <span>{ext.title}</span>
                                    </a>
                                  )
                                })}
                                {(topic.quiz?.questions.length ?? 0) > 0 && (
                                  <span className="learn-tag">
                                    {`Квіз: ${topic.quiz!.questions.length}`}
                                  </span>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </details>
                    )
                  }),
                )}
              </div>
            </section>

            <form
              className="learn-ai-refine-box"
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
              {generating && <p className="ds-t-meta" role="status">{stageMessage}</p>}
              <div className="learn-pillar-actions">
                <DsButton type="submit" variant="secondary" disabled={generating || saving || !refinement.trim()}>
                  <DsIcon name="assistant" size={15} />
                  <span>{generating ? stageMessage : t('learning.ai.refineBtn', undefined, locale)}</span>
                </DsButton>
                {generating && (
                  <DsButton variant="secondary" onClick={() => abortRef.current?.abort()}>
                    {t('learning.ai.stopBtn', undefined, locale)}
                  </DsButton>
                )}
              </div>
            </form>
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
              <div className="learn-ai-progress-box" role="status">
                <div className="learn-ai-progress-steps">
                  <span data-active={stage === 'searching' || undefined} data-done={stage === 'structuring' || undefined}>
                    {stage === 'structuring' ? <DsIcon name="check" size={14} /> : <DsIcon name="search" size={14} />}
                    <span>{t('learning.ai.stageSearching', undefined, locale)}</span>
                  </span>
                  <span data-active={stage === 'structuring' || undefined}>
                    <DsIcon name="assistant" size={14} />
                    <span>{t('learning.ai.stageStructuring', undefined, locale)}</span>
                  </span>
                </div>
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
