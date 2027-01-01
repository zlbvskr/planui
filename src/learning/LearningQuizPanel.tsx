import { useEffect, useId, useRef, useState } from 'react'
import { commands } from '../data/client'
import { attempt } from '../data/errors'
import { useAssistantSettings } from '../assistant/settings'
import { DsButton, DsIcon, DsPrimaryButton } from '../ds/components'
import { t, useLocale } from '../i18n'
import type { LearningLevel, LearningTopic, LearningTrack } from '../domain/types'
import { showUndoToast } from '../ui/undo-toast'
import { formatLearningAiError, generateTopicQuiz, hydrateQuiz } from './ai'

export function LearningQuizPanel({
  track,
  level,
  topic,
  onAddQuestion,
  onTopicOutcome,
  onOpenAssistantSettings,
}: {
  track: LearningTrack
  level: LearningLevel
  topic: LearningTopic
  onAddQuestion: () => void
  onTopicOutcome: (outcome: {
    justCompletedTopic: boolean
    unlockedTopic: LearningTopic | null
    justCompletedLevel: boolean
    unlockedLevel: LearningLevel | null
    routineAutoMarked?: { id: string; title: string } | null
  }) => void
  onOpenAssistantSettings: () => void
}) {
  const locale = useLocale()
  const settings = useAssistantSettings()
  const formId = useId()
  const quiz = topic.quiz
  const [answers, setAnswers] = useState<Record<number, number>>({})
  const [graded, setGraded] = useState<{
    scorePercent: number
    passed: boolean
    correctCount: number
    totalQuestions: number
    results: Array<{ questionId: string; selectedIndex: number; correctIndex: number; correct: boolean }>
  } | null>(null)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [aiError, setAiError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [generating, setGenerating] = useState(false)
  const firstFieldsetRefs = useRef<Array<HTMLFieldSetElement | null>>([])

  useEffect(() => {
    setAnswers({})
    setGraded(null)
    setValidationError(null)
    setAiError(null)
  }, [topic.id, quiz?.questions.length])

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (!quiz || quiz.questions.length === 0 || submitting) return
    const firstMissing = quiz.questions.findIndex((_, index) => answers[index] === undefined)
    if (firstMissing >= 0) {
      setValidationError(t('learning.answerAllQuestions', undefined, locale))
      const firstInput = firstFieldsetRefs.current[firstMissing]?.querySelector('input')
      firstInput?.focus()
      return
    }
    setValidationError(null)
    setSubmitting(true)
    const selected = quiz.questions.map((_, index) => answers[index]!)
    const res = await attempt(() => commands.submitLearningQuizAttempt(topic.id, selected))
    setSubmitting(false)
    if (!res.ok) {
      setValidationError(res.error.message)
      return
    }
    setGraded({
      scorePercent: res.value.scorePercent,
      passed: res.value.passed,
      correctCount: res.value.correctCount,
      totalQuestions: res.value.totalQuestions,
      results: res.value.results,
    })
    onTopicOutcome(res.value)
  }

  async function handleGenerateAiQuiz() {
    if (!settings.enabled || !settings.apiKey) {
      onOpenAssistantSettings()
      return
    }
    if (generating) return
    setGenerating(true)
    setAiError(null)
    const missedPrompts = graded && quiz
      ? quiz.questions
          .filter((_, idx) => graded.results[idx] && !graded.results[idx]!.correct)
          .map(q => q.prompt)
      : []
    try {
      const { quiz: draft } = await generateTopicQuiz(
        {
          trackTitle: track.title,
          levelTitle: level.title,
          topicTitle: topic.title,
          topicSummary: topic.summary,
          missedPrompts,
          previousScorePercent: quiz?.lastScorePercent ?? null,
        },
        { apiKey: settings.apiKey, model: settings.model, locale },
      )
      const hydrated = hydrateQuiz(draft)
      const saveRes = await attempt(() => commands.updateLearningTopicContent(topic.id, { quiz: hydrated }))
      if (!saveRes.ok) {
        setAiError(saveRes.error.message)
      } else {
        setAnswers({})
        setGraded(null)
        showUndoToast({ message: t('common.savedNotice', undefined, locale) })
      }
    } catch (error) {
      setAiError(formatLearningAiError(error, locale))
    } finally {
      setGenerating(false)
    }
  }

  return (
    <div className="learn-quiz-card">
      <div className="learn-pillar-head">
        <div className="ds-stack-1">
          <strong className="ds-t-card">{t('learning.pillar.quiz', undefined, locale)}</strong>
          {quiz && quiz.questions.length > 0 && (
            <div className="learn-track-meta">
              <span>{t('learning.quiz.passThreshold', { score: quiz.passScorePercent }, locale)}</span>
              {quiz.bestScorePercent !== null && (
                <span>{t('learning.quiz.bestScore', { score: quiz.bestScorePercent }, locale)}</span>
              )}
              {quiz.attemptsCount > 0 && (
                <span>{t('learning.quiz.attempts', { count: quiz.attemptsCount }, locale)}</span>
              )}
            </div>
          )}
        </div>
        <div className="learn-pillar-actions">
          <DsButton variant="secondary" disabled={generating} onClick={() => void handleGenerateAiQuiz()}>
            <DsIcon name="assistant" size={16} />
            <span>
              {generating
                ? t('learning.quiz.generating', undefined, locale)
                : quiz?.questions.length
                  ? t('learning.quiz.regenerateAi', undefined, locale)
                  : t('learning.quiz.generateAi', undefined, locale)}
            </span>
          </DsButton>
          <DsButton variant="secondary" onClick={onAddQuestion}>
            <DsIcon name="plus" size={16} />
            <span>{t('learning.quiz.addQuestion', undefined, locale)}</span>
          </DsButton>
        </div>
      </div>

      {aiError && <p className="ds-field-error" role="alert">{aiError}</p>}

      {quiz?.passedAt && !graded && (
        <div className="learn-quiz-result" data-passed="true" role="status">
          {t('learning.quiz.passedStatus', { score: quiz.bestScorePercent ?? quiz.lastScorePercent ?? 100 }, locale)}
        </div>
      )}

      {!quiz || quiz.questions.length === 0 ? (
        <div className="learn-callout">
          <strong>{t('learning.quiz.emptyTitle', undefined, locale)}</strong>
          <p>{t('learning.quiz.emptyHint', undefined, locale)}</p>
        </div>
      ) : (
        <form id={formId} className="ds-stack-2" onSubmit={event => void handleSubmit(event)} noValidate>
          {quiz.questions.map((question, qIndex) => {
            const gradedItem = graded?.results[qIndex]
            return (
              <fieldset
                key={question.id}
                ref={el => { firstFieldsetRefs.current[qIndex] = el }}
                className="learn-quiz-question"
              >
                <legend>{`${qIndex + 1}. ${question.prompt}`}</legend>
                {question.options.map((option, optIndex) => {
                  const inputId = `${formId}-q${qIndex}-o${optIndex}`
                  const isChecked = answers[qIndex] === optIndex
                  const optState = gradedItem
                    ? optIndex === gradedItem.correctIndex
                      ? 'correct'
                      : isChecked && !gradedItem.correct
                        ? 'wrong'
                        : undefined
                    : undefined
                  return (
                    <label key={optIndex} htmlFor={inputId} className="learn-quiz-option" data-state={optState}>
                      <input
                        id={inputId}
                        type="radio"
                        name={`${formId}-q${qIndex}`}
                        value={optIndex}
                        checked={isChecked}
                        disabled={Boolean(graded)}
                        onChange={() => {
                          setAnswers(prev => ({ ...prev, [qIndex]: optIndex }))
                          if (validationError) setValidationError(null)
                        }}
                      />
                      <span>{option}</span>
                    </label>
                  )
                })}
                {gradedItem && (
                  <p className="learn-quiz-explanation">
                    <strong>
                      {t(gradedItem.correct ? 'learning.quiz.correctLabel' : 'learning.quiz.incorrectLabel', undefined, locale)}
                    </strong>
                    {question.explanation ? ` — ${question.explanation}` : ''}
                  </p>
                )}
              </fieldset>
            )
          })}

          {validationError && <p className="ds-field-error" role="alert">{validationError}</p>}

          {graded && (
            <div className="learn-quiz-result" data-passed={graded.passed} role="status">
              {graded.passed
                ? t('learning.quiz.passedStatus', { score: graded.scorePercent }, locale)
                : t('learning.quiz.failedStatus', { score: graded.scorePercent, pass: quiz.passScorePercent }, locale)}
              {` (${graded.correctCount}/${graded.totalQuestions})`}
            </div>
          )}

          <div className="learn-pillar-actions">
            {graded ? (
              <DsButton
                variant="secondary"
                onClick={() => {
                  setAnswers({})
                  setGraded(null)
                }}
              >
                {t('learning.quiz.retry', undefined, locale)}
              </DsButton>
            ) : (
              <DsPrimaryButton type="submit" disabled={submitting}>
                {t('learning.quiz.submit', undefined, locale)}
              </DsPrimaryButton>
            )}
          </div>
        </form>
      )}
    </div>
  )
}
