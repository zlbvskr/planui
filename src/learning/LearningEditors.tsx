import { useEffect, useState } from 'react'
import { commands } from '../data/client'
import { attempt } from '../data/errors'
import {
  LEARNING_PRACTICE_KINDS,
  LEARNING_RESOURCE_KINDS,
  LEARNING_TRACK_STATUSES,
} from '../domain/schemas'
import type {
  Folder,
  Goal,
  LearningExternalTest,
  LearningLevel,
  LearningPracticeItem,
  LearningPracticeKind,
  LearningResource,
  LearningResourceKind,
  LearningTopic,
  LearningTrack,
  LearningTrackStatus,
  Routine,
} from '../domain/types'
import {
  DsBottomSheet,
  DsButton,
  DsField,
  DsPrimaryButton,
  DsSelect,
  DsTextArea,
} from '../ds/components'
import { t, useLocale, type TranslationKey } from '../i18n'
import { showUndoToast } from '../ui/undo-toast'
import { sanitizeExternalUrl } from './model'

export function TrackEditorSheet({
  open,
  track,
  folders,
  goals,
  routines,
  initialFolderId,
  onClose,
  onSaved,
  onDeleted,
}: {
  open: boolean
  track?: LearningTrack
  folders: readonly Folder[]
  goals: readonly Goal[]
  routines: readonly Routine[]
  initialFolderId?: string | null
  onClose: () => void
  onSaved?: (track: LearningTrack) => void
  onDeleted?: () => void
}) {
  const locale = useLocale()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [folderId, setFolderId] = useState<string>('')
  const [goalId, setGoalId] = useState<string>('')
  const [routineId, setRoutineId] = useState<string>('')
  const [status, setStatus] = useState<LearningTrackStatus>('active')
  const [currentLevel, setCurrentLevel] = useState('')
  const [goal, setGoal] = useState('')
  const [stylePrompt, setStylePrompt] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (!open) return
    setTitle(track?.title ?? '')
    setDescription(track?.description ?? '')
    setFolderId(track?.folderId ?? initialFolderId ?? '')
    setGoalId(track?.goalId ?? '')
    setRoutineId(track?.routineId ?? '')
    setStatus(track?.status ?? 'active')
    setCurrentLevel(track?.profile.currentLevel ?? '')
    setGoal(track?.profile.goal ?? '')
    setStylePrompt(track?.profile.avoidNotes ?? '')
    setError(null)
    setConfirmDelete(false)
  }, [open, track, initialFolderId])

  const selectableGoals = goals.filter(item => !item.archivedAt && (!item.completedAt || item.id === track?.goalId))

  async function handleSave(event: React.FormEvent) {
    event.preventDefault()
    if (!title.trim()) {
      setError(t('learning.editor.titleRequired', undefined, locale))
      return
    }
    setBusy(true)
    setError(null)
    const profile = {
      goal: goal.trim().slice(0, 600),
      currentLevel: currentLevel.trim().slice(0, 300),
      preferredFormats: track?.profile.preferredFormats ?? [],
      avoidNotes: stylePrompt.trim().slice(0, 2000),
      weeklyHours: track?.profile.weeklyHours ?? null,
      sessionMinutes: track?.profile.sessionMinutes ?? null,
      methodologySummary: track?.profile.methodologySummary ?? '',
    }
    const res = track
      ? await attempt(() => commands.edit('learningTracks', track.id, {
          title: title.trim(),
          description: description.trim(),
          folderId: folderId || null,
          goalId: goalId || null,
          routineId: routineId || null,
          status,
          profile,
        }))
      : await attempt(() => commands.create('learningTracks', {
          title: title.trim(),
          description: description.trim(),
          folderId: folderId || null,
          goalId: goalId || null,
          routineId: routineId || null,
          status,
          order: 0,
          profile,
          completedAt: null,
        }))
    setBusy(false)
    if (!res.ok) {
      setError(res.error.message)
      return
    }
    onSaved?.(res.value)
    onClose()
  }

  async function handleDelete() {
    if (!track || busy) return
    setBusy(true)
    const res = await attempt(() => commands.deleteLearningTrack(track.id))
    setBusy(false)
    if (!res.ok) {
      setError(res.error.message)
      return
    }
    showUndoToast({
      message: t('common.deletedToast', { title: track.title }, locale),
      onUndo: async () => {
        await commands.restoreRecords(res.value.records)
      },
    })
    onDeleted?.()
    onClose()
  }

  return (
    <DsBottomSheet
      open={open}
      title={t(track ? 'learning.editTrack' : 'learning.newTrack', undefined, locale)}
      onClose={onClose}
    >
      <form className="ds-stack-2" onSubmit={event => void handleSave(event)}>
        <DsField
          label={t('learning.editor.title', undefined, locale)}
          value={title}
          required
          onChange={event => setTitle(event.target.value)}
        />
        <DsSelect
          label={t('learning.ai.folderLabel', undefined, locale)}
          value={folderId}
          options={[
            { value: '', label: t('common.noFolder', undefined, locale) },
            ...folders.map(folder => ({ value: folder.id, label: folder.title })),
          ]}
          onChange={setFolderId}
        />
        <DsSelect
          label={t('learning.ai.goalLinkLabel', undefined, locale)}
          value={goalId}
          options={[
            { value: '', label: t('learning.ai.noLink', undefined, locale) },
            ...selectableGoals.map(item => ({ value: item.id, label: item.title })),
          ]}
          onChange={setGoalId}
        />
        <DsSelect
          label={t('learning.ai.routineLinkLabel', undefined, locale)}
          value={routineId}
          options={[
            { value: '', label: t('learning.ai.noLink', undefined, locale) },
            ...routines.map(item => ({
              value: item.id,
              label: `${item.title} · ${t(item.kind === 'daily' ? 'routines.daily' : 'routines.weekly', undefined, locale)}`,
            })),
          ]}
          onChange={setRoutineId}
        />
        <DsSelect
          label={t('learning.editor.status', undefined, locale)}
          value={status}
          options={LEARNING_TRACK_STATUSES.map(item => ({
            value: item,
            label: t(`learning.status.${item}` as TranslationKey, undefined, locale),
          }))}
          onChange={next => setStatus(next as LearningTrackStatus)}
        />
        <DsTextArea
          label={t('learning.editor.description', undefined, locale)}
          value={description}
          rows={2}
          onChange={event => setDescription(event.target.value)}
        />
        <DsField
          label={t('learning.ai.currentLevelLabel', undefined, locale)}
          placeholder={t('learning.ai.currentLevelPlaceholder', undefined, locale)}
          value={currentLevel}
          maxLength={300}
          onChange={event => setCurrentLevel(event.target.value)}
        />
        <DsField
          label={t('learning.ai.goalLabel', undefined, locale)}
          value={goal}
          maxLength={600}
          onChange={event => setGoal(event.target.value)}
        />
        <DsTextArea
          label={t('learning.ai.stylePromptLabel', undefined, locale)}
          placeholder={t('learning.ai.stylePromptPlaceholder', undefined, locale)}
          value={stylePrompt}
          rows={3}
          maxLength={2000}
          onChange={event => setStylePrompt(event.target.value)}
        />
        {error && <p className="ds-field-error" role="alert">{error}</p>}
        <DsPrimaryButton type="submit" disabled={busy}>
          {t('common.save', undefined, locale)}
        </DsPrimaryButton>
        {track && !confirmDelete && (
          <DsButton variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
            {t('learning.deleteTrack', undefined, locale)}
          </DsButton>
        )}
        {track && confirmDelete && (
          <div className="ds-panel-inset ds-stack-2" role="alertdialog">
            <p className="ds-t-body">{t('learning.deleteTrackConfirm', { title: track.title }, locale)}</p>
            <div className="ds-data-actions-grid">
              <DsButton variant="secondary" onClick={() => setConfirmDelete(false)}>{t('common.cancel', undefined, locale)}</DsButton>
              <DsButton variant="danger" disabled={busy} onClick={() => void handleDelete()}>{t('common.delete', undefined, locale)}</DsButton>
            </div>
          </div>
        )}
      </form>
    </DsBottomSheet>
  )
}

export function LevelEditorSheet({
  open,
  trackId,
  level,
  nextOrder,
  onClose,
  onDeleted,
}: {
  open: boolean
  trackId: string
  level?: LearningLevel
  nextOrder: number
  onClose: () => void
  onDeleted?: () => void
}) {
  const locale = useLocale()
  const [code, setCode] = useState('')
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [outcome, setOutcome] = useState('')
  const [estimatedHours, setEstimatedHours] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (!open) return
    setCode(level?.code ?? '')
    setTitle(level?.title ?? '')
    setSummary(level?.summary ?? '')
    setOutcome(level?.outcome ?? '')
    setEstimatedHours(level?.estimatedHours != null ? String(level.estimatedHours) : '')
    setError(null)
    setConfirmDelete(false)
  }, [open, level])

  async function handleSave(event: React.FormEvent) {
    event.preventDefault()
    if (!title.trim()) {
      setError(t('learning.editor.titleRequired', undefined, locale))
      return
    }
    const parsedHours = estimatedHours.trim() ? Number(estimatedHours) : null
    const safeHours = parsedHours !== null && Number.isFinite(parsedHours) && parsedHours >= 0 ? parsedHours : null
    setBusy(true)
    setError(null)
    const res = level
      ? await attempt(() => commands.edit('learningLevels', level.id, {
          code: code.trim() || null,
          title: title.trim(),
          summary: summary.trim(),
          outcome: outcome.trim(),
          estimatedHours: safeHours,
        }))
      : await attempt(() => commands.create('learningLevels', {
          trackId,
          code: code.trim() || null,
          title: title.trim(),
          summary: summary.trim(),
          outcome: outcome.trim(),
          order: nextOrder,
          estimatedHours: safeHours,
          completedAt: null,
        }))
    setBusy(false)
    if (!res.ok) {
      setError(res.error.message)
      return
    }
    onClose()
  }

  async function handleDelete() {
    if (!level || busy) return
    setBusy(true)
    const res = await attempt(() => commands.deleteLearningLevel(level.id))
    setBusy(false)
    if (!res.ok) {
      setError(res.error.message)
      return
    }
    showUndoToast({
      message: t('common.deletedToast', { title: level.title }, locale),
      onUndo: async () => {
        await commands.restoreRecords(res.value.records)
      },
    })
    onDeleted?.()
    onClose()
  }

  return (
    <DsBottomSheet
      open={open}
      title={t(level ? 'learning.editLevel' : 'learning.newLevel', undefined, locale)}
      onClose={onClose}
    >
      <form className="ds-stack-2" onSubmit={event => void handleSave(event)}>
        <DsField
          label={t('learning.editor.code', undefined, locale)}
          value={code}
          onChange={event => setCode(event.target.value)}
        />
        <DsField
          label={t('learning.editor.title', undefined, locale)}
          value={title}
          required
          onChange={event => setTitle(event.target.value)}
        />
        <DsTextArea
          label={t('learning.editor.summary', undefined, locale)}
          value={summary}
          rows={2}
          onChange={event => setSummary(event.target.value)}
        />
        <DsTextArea
          label={t('learning.editor.outcome', undefined, locale)}
          value={outcome}
          rows={2}
          onChange={event => setOutcome(event.target.value)}
        />
        <DsField
          label={t('learning.editor.estimatedHours', undefined, locale)}
          type="number"
          min={0}
          step="0.5"
          value={estimatedHours}
          onChange={event => setEstimatedHours(event.target.value)}
        />
        {error && <p className="ds-field-error" role="alert">{error}</p>}
        <DsPrimaryButton type="submit" disabled={busy}>
          {t('common.save', undefined, locale)}
        </DsPrimaryButton>
        {level && !confirmDelete && (
          <DsButton variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
            {t('learning.deleteLevel', undefined, locale)}
          </DsButton>
        )}
        {level && confirmDelete && (
          <div className="ds-panel-inset ds-stack-2" role="alertdialog">
            <p className="ds-t-body">{t('learning.deleteLevelConfirm', { title: level.title }, locale)}</p>
            <div className="ds-data-actions-grid">
              <DsButton variant="secondary" onClick={() => setConfirmDelete(false)}>{t('common.cancel', undefined, locale)}</DsButton>
              <DsButton variant="danger" disabled={busy} onClick={() => void handleDelete()}>{t('common.delete', undefined, locale)}</DsButton>
            </div>
          </div>
        )}
      </form>
    </DsBottomSheet>
  )
}

export function TopicEditorSheet({
  open,
  levelId,
  topic,
  onClose,
  onCreated,
  onDeleted,
}: {
  open: boolean
  levelId: string
  topic?: LearningTopic
  onClose: () => void
  onCreated?: (topicId: string) => void
  onDeleted?: () => void
}) {
  const locale = useLocale()
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [whyItMatters, setWhyItMatters] = useState('')
  const [methodologyTip, setMethodologyTip] = useState('')
  const [minutes, setMinutes] = useState('40')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (!open) return
    setTitle(topic?.title ?? '')
    setSummary(topic?.summary ?? '')
    setWhyItMatters(topic?.whyItMatters ?? '')
    setMethodologyTip(topic?.methodologyTip ?? '')
    setMinutes(String(topic?.estimatedMinutes ?? 40))
    setError(null)
    setConfirmDelete(false)
  }, [open, topic])

  async function handleSave(event: React.FormEvent) {
    event.preventDefault()
    if (!title.trim()) {
      setError(t('learning.editor.titleRequired', undefined, locale))
      return
    }
    const estimatedMinutes = Math.max(5, Math.min(480, Math.round(Number(minutes) || 40)))
    setBusy(true)
    setError(null)
    if (topic) {
      const res = await attempt(() => commands.updateLearningTopicContent(topic.id, {
        title: title.trim(),
        summary: summary.trim(),
        whyItMatters: whyItMatters.trim(),
        methodologyTip: methodologyTip.trim(),
        estimatedMinutes,
      }))
      setBusy(false)
      if (!res.ok) {
        setError(res.error.message)
        return
      }
    } else {
      const res = await attempt(() => commands.appendLearningLevelTopics(levelId, [{
        title: title.trim(),
        summary: summary.trim(),
        whyItMatters: whyItMatters.trim(),
        methodologyTip: methodologyTip.trim(),
        estimatedMinutes,
      }]))
      setBusy(false)
      if (!res.ok) {
        setError(res.error.message)
        return
      }
      if (res.value[0]) onCreated?.(res.value[0].id)
    }
    onClose()
  }

  async function handleDelete() {
    if (!topic || busy) return
    setBusy(true)
    const res = await attempt(() => commands.deleteLearningTopic(topic.id))
    setBusy(false)
    if (!res.ok) {
      setError(res.error.message)
      return
    }
    showUndoToast({
      message: t('common.deletedToast', { title: topic.title }, locale),
      onUndo: async () => {
        await commands.restoreRecords(res.value.records)
      },
    })
    onDeleted?.()
    onClose()
  }

  return (
    <DsBottomSheet
      open={open}
      title={t(topic ? 'learning.editTopic' : 'learning.newTopic', undefined, locale)}
      onClose={onClose}
    >
      <form className="ds-stack-2" onSubmit={event => void handleSave(event)}>
        <DsField
          label={t('learning.editor.title', undefined, locale)}
          value={title}
          required
          onChange={event => setTitle(event.target.value)}
        />
        <DsTextArea
          label={t('learning.editor.summary', undefined, locale)}
          value={summary}
          rows={2}
          onChange={event => setSummary(event.target.value)}
        />
        <DsTextArea
          label={t('learning.level.whyItMatters', undefined, locale)}
          value={whyItMatters}
          rows={2}
          onChange={event => setWhyItMatters(event.target.value)}
        />
        <DsTextArea
          label={t('learning.level.methodologyTip', undefined, locale)}
          value={methodologyTip}
          rows={2}
          onChange={event => setMethodologyTip(event.target.value)}
        />
        <DsField
          label={t('learning.level.estimatedMinutes', { minutes: '' }, locale).replace('~', '').trim()}
          type="number"
          min={5}
          max={480}
          value={minutes}
          onChange={event => setMinutes(event.target.value)}
        />
        {error && <p className="ds-field-error" role="alert">{error}</p>}
        <DsPrimaryButton type="submit" disabled={busy}>
          {t('common.save', undefined, locale)}
        </DsPrimaryButton>
        {topic && !confirmDelete && (
          <DsButton variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
            {t('learning.deleteTopic', undefined, locale)}
          </DsButton>
        )}
        {topic && confirmDelete && (
          <div className="ds-panel-inset ds-stack-2" role="alertdialog">
            <p className="ds-t-body">{t('learning.deleteTopicConfirm', { title: topic.title }, locale)}</p>
            <div className="ds-data-actions-grid">
              <DsButton variant="secondary" onClick={() => setConfirmDelete(false)}>{t('common.cancel', undefined, locale)}</DsButton>
              <DsButton variant="danger" disabled={busy} onClick={() => void handleDelete()}>{t('common.delete', undefined, locale)}</DsButton>
            </div>
          </div>
        )}
      </form>
    </DsBottomSheet>
  )
}

export type TopicItemEditorKind = 'resource' | 'practice' | 'externalTest' | 'quizQuestion'

export function TopicItemEditorSheet({
  kind,
  topic,
  onClose,
}: {
  kind: TopicItemEditorKind | null
  topic: LearningTopic
  onClose: () => void
}) {
  const locale = useLocale()
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [durationLabel, setDurationLabel] = useState('')
  const [resourceKind, setResourceKind] = useState<LearningResourceKind>('youtube')
  const [practiceKind, setPracticeKind] = useState<LearningPracticeKind>('exercise')
  const [note, setNote] = useState('')
  const [activePrompt, setActivePrompt] = useState('')
  const [optionsText, setOptionsText] = useState('')
  const [correctIndex, setCorrectIndex] = useState('1')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!kind) return
    setTitle('')
    setUrl('')
    setSearchQuery('')
    setDurationLabel('')
    setResourceKind('youtube')
    setPracticeKind('exercise')
    setNote('')
    setActivePrompt('')
    setOptionsText('')
    setCorrectIndex('1')
    setError(null)
  }, [kind])

  if (!kind) return null

  const titleKey: TranslationKey = kind === 'resource'
    ? 'learning.pillar.addResource'
    : kind === 'practice'
      ? 'learning.pillar.addPractice'
      : kind === 'externalTest'
        ? 'learning.pillar.addExternalTest'
        : 'learning.quiz.addQuestion'

  async function handleSave(event: React.FormEvent) {
    event.preventDefault()
    setError(null)
    if (url.trim() && !sanitizeExternalUrl(url)) {
      setError(t('learning.invalidUrl', undefined, locale))
      return
    }
    const cleanUrl = sanitizeExternalUrl(url)

    setBusy(true)
    if (kind === 'resource') {
      if (!title.trim()) {
        setBusy(false)
        setError(t('learning.editor.titleRequired', undefined, locale))
        return
      }
      const nextItem: LearningResource = {
        id: crypto.randomUUID(),
        title: title.trim(),
        kind: resourceKind,
        url: cleanUrl,
        searchQuery: searchQuery.trim() || title.trim(),
        durationLabel: durationLabel.trim(),
        whyRecommended: note.trim(),
        activePrompt: activePrompt.trim(),
        completed: false,
      }
      const res = await attempt(() => commands.updateLearningTopicContent(topic.id, {
        theoryResources: [...topic.theoryResources, nextItem],
      }))
      setBusy(false)
      if (!res.ok) {
        setError(res.error.message)
        return
      }
    } else if (kind === 'practice') {
      if (!title.trim()) {
        setBusy(false)
        setError(t('learning.editor.titleRequired', undefined, locale))
        return
      }
      const nextItem: LearningPracticeItem = {
        id: crypto.randomUUID(),
        title: title.trim(),
        kind: practiceKind,
        instructions: note.trim(),
        url: cleanUrl,
        searchQuery: searchQuery.trim(),
        completed: false,
      }
      const res = await attempt(() => commands.updateLearningTopicContent(topic.id, {
        practiceItems: [...topic.practiceItems, nextItem],
      }))
      setBusy(false)
      if (!res.ok) {
        setError(res.error.message)
        return
      }
    } else if (kind === 'externalTest') {
      if (!title.trim()) {
        setBusy(false)
        setError(t('learning.editor.titleRequired', undefined, locale))
        return
      }
      const nextItem: LearningExternalTest = {
        id: crypto.randomUUID(),
        title: title.trim(),
        url: cleanUrl,
        searchQuery: searchQuery.trim() || title.trim(),
        description: note.trim(),
        passed: false,
        scoreNote: '',
      }
      const res = await attempt(() => commands.updateLearningTopicContent(topic.id, {
        externalTests: [...topic.externalTests, nextItem],
      }))
      setBusy(false)
      if (!res.ok) {
        setError(res.error.message)
        return
      }
    } else {
      const options = optionsText.split('\n').map(line => line.trim()).filter(Boolean)
      if (!title.trim()) {
        setBusy(false)
        setError(t('learning.editor.titleRequired', undefined, locale))
        return
      }
      if (options.length < 2) {
        setBusy(false)
        setError(t('learning.editor.optionsMin', undefined, locale))
        return
      }
      const zeroIdx = Math.max(0, Math.min(options.length - 1, (Number(correctIndex) || 1) - 1))
      const existingQuiz = topic.quiz ?? {
        passScorePercent: 80,
        questions: [],
        bestScorePercent: null,
        lastScorePercent: null,
        attemptsCount: 0,
        passedAt: null,
      }
      const res = await attempt(() => commands.updateLearningTopicContent(topic.id, {
        quiz: {
          ...existingQuiz,
          questions: [
            ...existingQuiz.questions,
            {
              id: crypto.randomUUID(),
              prompt: title.trim(),
              options,
              correctIndex: zeroIdx,
              explanation: note.trim(),
            },
          ],
        },
      }))
      setBusy(false)
      if (!res.ok) {
        setError(res.error.message)
        return
      }
    }
    onClose()
  }

  return (
    <DsBottomSheet open title={t(titleKey, undefined, locale)} onClose={onClose}>
      <form className="ds-stack-2" onSubmit={event => void handleSave(event)}>
        <DsField
          label={t(kind === 'quizQuestion' ? 'learning.editor.prompt' : 'learning.editor.title', undefined, locale)}
          value={title}
          required
          onChange={event => setTitle(event.target.value)}
        />
        {kind === 'resource' && (
          <DsSelect
            label={t('learning.editor.kind', undefined, locale)}
            value={resourceKind}
            options={LEARNING_RESOURCE_KINDS.map(item => ({
              value: item,
              label: t(`learning.resource.${item}` as TranslationKey, undefined, locale),
            }))}
            onChange={next => setResourceKind(next as LearningResourceKind)}
          />
        )}
        {kind === 'practice' && (
          <DsSelect
            label={t('learning.editor.kind', undefined, locale)}
            value={practiceKind}
            options={LEARNING_PRACTICE_KINDS.map(item => ({
              value: item,
              label: t(`learning.practice.${item}` as TranslationKey, undefined, locale),
            }))}
            onChange={next => setPracticeKind(next as LearningPracticeKind)}
          />
        )}
        {kind !== 'quizQuestion' ? (
          <>
            <DsField
              label={t('learning.editor.url', undefined, locale)}
              type="url"
              value={url}
              autoCapitalize="none"
              spellCheck={false}
              onChange={event => setUrl(event.target.value)}
            />
            <DsField
              label={t('learning.editor.searchQuery', undefined, locale)}
              value={searchQuery}
              onChange={event => setSearchQuery(event.target.value)}
            />
            {kind === 'resource' && (
              <>
                <DsField
                  label={t('learning.editor.duration', undefined, locale)}
                  value={durationLabel}
                  onChange={event => setDurationLabel(event.target.value)}
                />
                <DsTextArea
                  label={t('learning.pillar.activePrompt', undefined, locale)}
                  value={activePrompt}
                  rows={2}
                  onChange={event => setActivePrompt(event.target.value)}
                />
              </>
            )}
            <DsTextArea
              label={t(
                kind === 'practice'
                  ? 'learning.editor.instructions'
                  : kind === 'resource'
                    ? 'learning.editor.whyRecommended'
                    : 'learning.editor.description',
                undefined,
                locale,
              )}
              value={note}
              rows={2}
              onChange={event => setNote(event.target.value)}
            />
          </>
        ) : (
          <>
            <DsTextArea
              label={t('learning.editor.options', undefined, locale)}
              value={optionsText}
              rows={4}
              required
              onChange={event => setOptionsText(event.target.value)}
            />
            <DsField
              label={t('learning.editor.correctOption', undefined, locale)}
              type="number"
              min={1}
              max={6}
              value={correctIndex}
              onChange={event => setCorrectIndex(event.target.value)}
            />
            <DsTextArea
              label={t('learning.quiz.explanation', undefined, locale)}
              value={note}
              rows={2}
              onChange={event => setNote(event.target.value)}
            />
          </>
        )}
        {error && <p className="ds-field-error" role="alert">{error}</p>}
        <DsPrimaryButton type="submit" disabled={busy}>
          {t('common.save', undefined, locale)}
        </DsPrimaryButton>
      </form>
    </DsBottomSheet>
  )
}
