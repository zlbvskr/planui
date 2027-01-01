import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { commands } from '../data/client'
import { attempt } from '../data/errors'
import {
  DsBottomSheet,
  DsButton,
  DsChip,
  DsChipScroll,
  DsEmptyState,
  DsIcon,
  DsIconButton,
  DsInspectorSlot,
  DsPrimaryButton,
  DsProgress,
  DsSegmented,
  useLayoutMode,
} from '../ds/components'
import { t, useLocale, type TranslationKey } from '../i18n'
import { showUndoToast } from '../ui/undo-toast'
import {
  formatLevelHeading,
  type LearningFilter,
  type LearningPortalModel,
  type ResolvedLearningLevel,
  type ResolvedLearningTrack,
} from './model'

type Selection =
  | { kind: 'track'; trackId: string }
  | { kind: 'lockedLevel'; trackId: string; levelId: string }
  | null

export function LearningBoard({
  model,
  isActive,
  folderFilter,
  statusFilter,
  selectionRequest,
  onFolderChange,
  onStatusChange,
  onOpenLevel,
  onOpenTopicReview,
  onOpenAiArchitect,
  onEditTrack,
  onAddManualTrack,
  onAddLevel,
  onOpenGoal,
}: {
  model: LearningPortalModel
  isActive: boolean
  folderFilter: string
  statusFilter: LearningFilter
  selectionRequest?: { kind: 'lockedLevel'; trackId: string; levelId: string; serial: number } | null
  onFolderChange: (folderId: string) => void
  onStatusChange: (filter: LearningFilter) => void
  onOpenLevel: (trackId: string, levelId: string) => void
  onOpenTopicReview: (trackId: string, levelId: string, topicId: string) => void
  onOpenAiArchitect: (folderId?: string | null) => void
  onEditTrack: (trackId: string) => void
  onAddManualTrack: (folderId?: string | null) => void
  onAddLevel: (trackId: string) => void
  onOpenGoal?: (goalId: string) => void
}) {
  const locale = useLocale()
  const layout = useLayoutMode()
  const desktop = layout === 'desktop'
  const isMobile = layout === 'mobile'

  const [selection, setSelection] = useState<Selection>(null)
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false)
  const [creditConfirmLevel, setCreditConfirmLevel] = useState<ResolvedLearningLevel | null>(null)
  const [error, setError] = useState<string | null>(null)
  const prevSelectionSerialRef = useRef(0)

  useEffect(() => {
    if (!selectionRequest || selectionRequest.serial === prevSelectionSerialRef.current) return
    prevSelectionSerialRef.current = selectionRequest.serial
    setSelection({ kind: 'lockedLevel', trackId: selectionRequest.trackId, levelId: selectionRequest.levelId })
    if (!desktop) setMobileSheetOpen(true)
  }, [selectionRequest, desktop])

  const visibleFolders = folderFilter
    ? model.folders
    : model.folders.filter(group => group.hasContent)
  const emptyFolders = folderFilter
    ? []
    : model.folders.filter(group => !group.hasContent)
  const folderChips = model.allFolders.filter(group => group.hasContent || group.id === folderFilter)
  const hasVisibleTracks = visibleFolders.some(group => group.tracks.length > 0)

  const firstVisibleTrack = visibleFolders.flatMap(group => group.tracks)[0] ?? null
  const effectiveSelection: Selection = selection
    ?? (desktop && firstVisibleTrack ? { kind: 'track', trackId: firstVisibleTrack.track.id } : null)

  const selectedTrack: ResolvedLearningTrack | null = effectiveSelection
    ? model.tracksById.get(effectiveSelection.trackId) ?? null
    : null
  const selectedLockedLevel: ResolvedLearningLevel | null = effectiveSelection?.kind === 'lockedLevel'
    ? model.levelsById.get(effectiveSelection.levelId) ?? null
    : null

  async function handleCreditLevel(blocker: ResolvedLearningLevel) {
    setError(null)
    const res = await attempt(() => commands.completeLearningLevelOverride(blocker.level.id))
    setCreditConfirmLevel(null)
    if (!res.ok) {
      setError(res.error.message)
      return
    }
    showUndoToast({
      message: res.value.unlockedLevel
        ? t('learning.level.nextLevelUnlocked', { title: formatLevelHeading(res.value.unlockedLevel) }, locale)
        : t('common.savedNotice', undefined, locale),
    })
  }

  async function handleQuickReview(topicId: string) {
    const res = await attempt(() => commands.markLearningTopicReviewed(topicId))
    if (!res.ok) setError(res.error.message)
    else {
      const msg = res.value.routineAutoMarked
        ? `${t('learning.board.reviewDoneToast', undefined, locale)} · ${t('learning.routineAutoMarkedToast', { title: res.value.routineAutoMarked.title }, locale)}`
        : t('learning.board.reviewDoneToast', undefined, locale)
      showUndoToast({ message: msg })
    }
  }

  function handleLevelClick(resolvedTrack: ResolvedLearningTrack, resolvedLevel: ResolvedLearningLevel) {
    if (resolvedLevel.state === 'locked') {
      setSelection({ kind: 'lockedLevel', trackId: resolvedTrack.track.id, levelId: resolvedLevel.level.id })
      if (!desktop) setMobileSheetOpen(true)
      return
    }
    onOpenLevel(resolvedTrack.track.id, resolvedLevel.level.id)
  }

  const blockerResolved = selectedLockedLevel?.blockedByLevel
    ? model.levelsById.get(selectedLockedLevel.blockedByLevel.id) ?? null
    : null

  const inspectorBody = (
    <div className="learn-inspector">
      {selectedLockedLevel && selectedTrack ? (
        <>
          <div className="ds-stack-1">
            <div className="learn-track-meta">
              <DsIcon name="lock" size={14} />
              <span>
                {t('learning.board.levelLockedHint', {
                  code: selectedLockedLevel.blockedByLevel?.code || selectedLockedLevel.blockedByLevel?.title || '',
                }, locale)}
              </span>
            </div>
            <h2 className="ds-t-card">{formatLevelHeading(selectedLockedLevel.level)}</h2>
            {(selectedLockedLevel.level.outcome || selectedLockedLevel.level.summary) && (
              <p className="ds-t-body">{selectedLockedLevel.level.outcome || selectedLockedLevel.level.summary}</p>
            )}
          </div>
          {blockerResolved && (
            <div className="learn-inspector-actions">
              <DsPrimaryButton
                onClick={() => {
                  setMobileSheetOpen(false)
                  onOpenLevel(selectedTrack.track.id, blockerResolved.level.id)
                }}
              >
                {`${t('learning.board.openLevel', undefined, locale)}: ${blockerResolved.level.code || blockerResolved.level.title}`}
              </DsPrimaryButton>
              <DsButton variant="secondary" onClick={() => setCreditConfirmLevel(blockerResolved)}>
                {t('learning.board.creditPreviousLevel', { code: blockerResolved.level.code || blockerResolved.level.title }, locale)}
              </DsButton>
            </div>
          )}
        </>
      ) : selectedTrack ? (
        <>
          <div className="ds-stack-1">
            <h2 className="ds-t-card">{selectedTrack.track.title}</h2>
            {selectedTrack.track.description && <p className="ds-t-body">{selectedTrack.track.description}</p>}
          </div>
          <div className="learn-inspector-actions">
            {selectedTrack.activeLevel && selectedTrack.activeLevel.state !== 'locked' && (
              <DsPrimaryButton
                onClick={() => {
                  setMobileSheetOpen(false)
                  onOpenLevel(selectedTrack.track.id, selectedTrack.activeLevel!.level.id)
                }}
              >
                {`${t('learning.board.openLevel', undefined, locale)}: ${selectedTrack.activeLevel.level.code || selectedTrack.activeLevel.level.title}`}
              </DsPrimaryButton>
            )}
            <div className="learn-inspector-secondary-row">
              <DsButton variant="secondary" onClick={() => { setMobileSheetOpen(false); onAddLevel(selectedTrack.track.id) }}>
                <DsIcon name="plus" size={16} />
                <span>{t('learning.newLevel', undefined, locale)}</span>
              </DsButton>
              <DsButton variant="secondary" onClick={() => { setMobileSheetOpen(false); onEditTrack(selectedTrack.track.id) }}>
                <DsIcon name="edit" size={16} />
                <span>{t('learning.editTrack', undefined, locale)}</span>
              </DsButton>
            </div>
          </div>
          {selectedTrack.track.profile.preferredFormats.length > 0 && (
            <div className="learn-format-row">
              {selectedTrack.track.profile.preferredFormats.map(tag => (
                <span key={tag} className="learn-tag" data-accent="true">
                  {t(`learning.format.${tag}` as TranslationKey, undefined, locale)}
                </span>
              ))}
            </div>
          )}
          {selectedTrack.track.profile.goal && (
            <div className="learn-callout">
              <strong>{t('learning.board.goalHeading', undefined, locale)}</strong>
              <p>{selectedTrack.track.profile.goal}</p>
            </div>
          )}
          {selectedTrack.goal && (
            <div className="learn-callout">
              <strong>{t('learning.linkedGoal', undefined, locale)}</strong>
              {onOpenGoal ? (
                <button
                  type="button"
                  className="learn-link-btn"
                  onClick={() => {
                    setMobileSheetOpen(false)
                    onOpenGoal(selectedTrack.goal!.id)
                  }}
                >
                  <DsIcon name="goals" size={14} />
                  <span>{selectedTrack.goal.title}</span>
                  <DsIcon name="chevronRight" size={14} />
                </button>
              ) : (
                <p>{selectedTrack.goal.title}</p>
              )}
            </div>
          )}
          {selectedTrack.routine && (
            <div className="learn-callout">
              <strong>{t('learning.linkedRoutine', undefined, locale)}</strong>
              <p>
                {selectedTrack.routine.title}
                {' · '}
                {t(selectedTrack.routineMarkedToday ? 'learning.routineDoneToday' : 'learning.routineNotDoneToday', undefined, locale)}
              </p>
            </div>
          )}
          {selectedTrack.track.profile.methodologySummary && (
            <div className="learn-callout">
              <strong>{t('learning.board.methodologyHeading', undefined, locale)}</strong>
              <p>{selectedTrack.track.profile.methodologySummary}</p>
            </div>
          )}
        </>
      ) : (
        <>
          <h2 className="ds-t-card">{t('nav.learning', undefined, locale)}</h2>
          <div className="learn-inspector-metrics">
            <div className="learn-metric-cell">
              <span className="ds-t-tertiary">{t('learning.board.statsTracks', undefined, locale)}</span>
              <strong className="ds-t-card ds-num">{model.stats.tracks}</strong>
            </div>
            <div className="learn-metric-cell">
              <span className="ds-t-tertiary">{t('learning.board.statsTopics', undefined, locale)}</span>
              <strong className="ds-t-card ds-num">{`${model.stats.doneTopics}/${model.stats.totalTopics}`}</strong>
            </div>
            <div className="learn-metric-cell">
              <span className="ds-t-tertiary">{t('learning.board.statsReviews', undefined, locale)}</span>
              <strong className="ds-t-card ds-num">{model.stats.dueReviews}</strong>
            </div>
          </div>
          <p className="ds-t-meta">{t('learning.board.inspectorHint', undefined, locale)}</p>
        </>
      )}
    </div>
  )

  return (
    <>
      {!isMobile && (
        <header className="learn-toolbar">
          <DsSegmented<LearningFilter>
            ariaLabel={t('roadmap.status', undefined, locale)}
            value={statusFilter}
            options={(['active', 'completed', 'all'] as const).map(value => ({
              value,
              label: t(`filter.${value}`, undefined, locale),
            }))}
            onChange={onStatusChange}
          />
          <div className="learn-toolbar-actions">
            <DsButton variant="primary" onClick={() => onOpenAiArchitect(folderFilter || null)}>
              <DsIcon name="assistant" size={16} />
              <span>{t('learning.aiArchitect', undefined, locale)}</span>
            </DsButton>
            <DsButton variant="secondary" onClick={() => onAddManualTrack(folderFilter || null)}>
              <DsIcon name="plus" size={16} />
              <span>{t('learning.newTrack', undefined, locale)}</span>
            </DsButton>
          </div>
        </header>
      )}

      {folderChips.length > 1 && (
        <DsChipScroll className="learn-folder-chips" activeKey={folderFilter || 'all'} ariaLabel={t('common.folder', undefined, locale)}>
          <DsChip active={!folderFilter} onClick={() => onFolderChange('')}>
            {t('learning.board.allFolders', undefined, locale)}
          </DsChip>
          {folderChips.map(group => (
            <DsChip key={group.id} active={folderFilter === group.id} onClick={() => onFolderChange(group.id)}>
              <span className="data-dot" style={{ background: group.color }} />
              <span>{group.title}</span>
              {group.tracks.length > 0 && <span className="ds-num">{group.tracks.length}</span>}
            </DsChip>
          ))}
        </DsChipScroll>
      )}

      {model.dueReviews.length > 0 && (
        <aside className="learn-review-strip" aria-label={t('learning.board.dueReviewsTitle', { count: model.dueReviews.length }, locale)}>
          <div className="learn-review-strip-head">
            <div className="ds-stack-1">
              <p className="learn-review-strip-title">
                <DsIcon name="repeat" size={16} />
                <span>{t('learning.board.dueReviewsTitle', { count: model.dueReviews.length }, locale)}</span>
              </p>
              <span className="ds-t-tertiary">{t('learning.board.dueReviewsHint', undefined, locale)}</span>
            </div>
          </div>
          <ul className="learn-review-list">
            {model.dueReviews.slice(0, 6).map(item => (
              <li key={item.topic.id} className="learn-review-item">
                <button
                  type="button"
                  className="learn-review-open"
                  onClick={() => onOpenTopicReview(item.track.id, item.level.id, item.topic.id)}
                >
                  <span>{item.topic.title}</span>
                  <small>{item.level.code || item.track.title}</small>
                </button>
                <button
                  type="button"
                  className="learn-review-check"
                  aria-label={`${t('learning.board.markReviewed', undefined, locale)} · ${item.topic.title}`}
                  onClick={() => void handleQuickReview(item.topic.id)}
                >
                  <DsIcon name="check" size={15} />
                </button>
              </li>
            ))}
          </ul>
        </aside>
      )}

      {error && <p className="ds-field-error" role="alert">{error}</p>}

      {!hasVisibleTracks ? (
        <DsEmptyState
          icon="learning"
          title={folderFilter || statusFilter !== 'active' ? undefined : t('learning.board.emptyTitle', undefined, locale)}
          message={t(folderFilter || statusFilter !== 'active' ? 'learning.board.emptyFiltered' : 'learning.board.emptyMessage', undefined, locale)}
          actionLabel={t(folderFilter || statusFilter !== 'active' ? 'learning.board.showAll' : 'learning.aiArchitect', undefined, locale)}
          onAction={() => {
            if (folderFilter || statusFilter !== 'active') {
              onFolderChange('')
              onStatusChange('all')
            } else {
              onOpenAiArchitect(folderFilter || null)
            }
          }}
        />
      ) : (
        <div className="learn-board">
          <div className="learn-board-grid" data-single={visibleFolders.length === 1 || undefined}>
          {visibleFolders.map(group => (
            <section
              key={group.id}
              className="learn-folder"
              aria-label={group.title}
              style={{ '--folder-color': group.color } as CSSProperties}
            >
              <div className="learn-folder-head">
                <button
                  type="button"
                  className="learn-folder-title"
                  onClick={() => onFolderChange(folderFilter === group.id ? '' : group.id)}
                >
                  <span className="learn-folder-symbol"><DsIcon name="learning" size={18} /></span>
                  <strong>{group.title}</strong>
                  <small>{group.tracks.length}</small>
                </button>
                <DsIconButton
                  variant="ghost"
                  aria-label={`${t('learning.board.addInFolder', undefined, locale)} · ${group.title}`}
                  onClick={() => onOpenAiArchitect(group.folder?.id ?? null)}
                >
                  <DsIcon name="plus" size={18} />
                </DsIconButton>
              </div>

              <div className="learn-branches">
                {group.tracks.map(resolvedTrack => {
                  const { track } = resolvedTrack
                  const selected = effectiveSelection?.kind === 'track' && effectiveSelection.trackId === track.id
                  return (
                    <article
                      key={track.id}
                      className="learn-track-card"
                      data-selected={selected || undefined}
                      aria-label={track.title}
                    >
                      <div className="learn-track-head">
                        <button
                          type="button"
                          className="learn-track-open"
                          onClick={() => {
                            setSelection({ kind: 'track', trackId: track.id })
                            if (!desktop) setMobileSheetOpen(true)
                          }}
                        >
                          <strong>{track.title}</strong>
                          <span className="learn-track-meta">
                            <span>{`${t('learning.board.levelsCount', { done: resolvedTrack.doneLevels, total: resolvedTrack.totalLevels }, locale)} · ${t('learning.board.topicsCount', { done: resolvedTrack.doneTopics, total: resolvedTrack.totalTopics }, locale)}`}</span>
                            {resolvedTrack.goal && (
                              <span className="learn-link-pill">
                                <DsIcon name="goals" size={12} />
                                <span>{resolvedTrack.goal.title}</span>
                              </span>
                            )}
                            {resolvedTrack.routine && (
                              <span className="learn-link-pill" data-done={resolvedTrack.routineMarkedToday || undefined}>
                                <DsIcon name={resolvedTrack.routineMarkedToday ? 'check' : 'repeat'} size={12} />
                                <span>{resolvedTrack.routine.title}</span>
                              </span>
                            )}
                          </span>
                        </button>
                        <DsIconButton
                          variant="ghost"
                          aria-label={t('learning.editTrack', undefined, locale)}
                          onClick={() => onEditTrack(track.id)}
                        >
                          <DsIcon name="more" size={17} />
                        </DsIconButton>
                      </div>

                      {track.profile.preferredFormats.length > 0 && (
                        <div className="learn-format-row">
                          {track.profile.preferredFormats.slice(0, 3).map(tag => (
                            <span key={tag} className="learn-tag" data-accent={tag === 'noDryTheory' || undefined}>
                              {t(`learning.format.${tag}` as TranslationKey, undefined, locale)}
                            </span>
                          ))}
                        </div>
                      )}

                      <DsProgress
                        value={resolvedTrack.progress * 100}
                        color={group.color}
                        label={t('format.progressTitle', { title: track.title }, locale)}
                      />

                      {resolvedTrack.levels.length === 0 ? (
                        <div className="learn-pillar-actions">
                          <DsButton variant="secondary" onClick={() => onAddLevel(track.id)}>
                            <DsIcon name="plus" size={15} />
                            <span>{t('learning.board.noLevelsYet', undefined, locale)}</span>
                          </DsButton>
                        </div>
                      ) : (
                        <ol className="learn-level-spine" aria-label={track.title}>
                          {resolvedTrack.levels.map(levelItem => {
                            const isLevelSelected = effectiveSelection?.kind === 'lockedLevel' && effectiveSelection.levelId === levelItem.level.id
                            return (
                              <li key={levelItem.level.id} className="learn-level-item">
                                <button
                                  type="button"
                                  className="learn-level-row"
                                  data-status={levelItem.state}
                                  data-selected={isLevelSelected || undefined}
                                  onClick={() => handleLevelClick(resolvedTrack, levelItem)}
                                >
                                  <span className="learn-level-badge">
                                    {levelItem.state === 'done'
                                      ? <DsIcon name="check" size={14} />
                                      : levelItem.level.code || levelItem.index + 1}
                                  </span>
                                  <span className="learn-level-copy">
                                    <strong>{levelItem.level.title}</strong>
                                    <small>
                                      {levelItem.state === 'locked'
                                        ? (levelItem.level.outcome || levelItem.level.summary || t('learning.board.levelLockedHint', {
                                            code: levelItem.blockedByLevel?.code || levelItem.blockedByLevel?.title || '',
                                          }, locale))
                                        : t('learning.board.topicsCount', { done: levelItem.doneTopics, total: levelItem.totalTopics }, locale)}
                                    </small>
                                  </span>
                                  <span className="learn-level-trailing" aria-hidden="true">
                                    {levelItem.state === 'active' ? (
                                      <>
                                        <span className="learn-open-pill">{t('learning.board.continueAction', undefined, locale)}</span>
                                        <DsIcon name="chevronRight" size={15} />
                                      </>
                                    ) : levelItem.state === 'locked' ? (
                                      <DsIcon name="lock" size={14} />
                                    ) : (
                                      <DsIcon name="chevronRight" size={15} />
                                    )}
                                  </span>
                                </button>
                              </li>
                            )
                          })}
                        </ol>
                      )}
                    </article>
                  )
                })}
              </div>
            </section>
          ))}
          </div>

          {emptyFolders.length > 0 && (
            <details className="learn-empty-folders">
              <summary className="ds-t-meta ds-disclosure-summary">
                <span className="ds-disclosure-chevron"><DsIcon name="chevronRight" size={14} /></span>
                {t('learning.board.otherFolders', { count: emptyFolders.length }, locale)}
              </summary>
              {emptyFolders.map(group => (
                <button
                  key={group.id}
                  type="button"
                  className="learn-empty-folder-btn"
                  onClick={() => onOpenAiArchitect(group.folder?.id ?? null)}
                >
                  <span className="data-dot" style={{ background: group.color }} />
                  <span>{group.title}</span>
                  <DsIcon name="plus" size={15} />
                </button>
              ))}
            </details>
          )}
        </div>
      )}

      {desktop && <DsInspectorSlot active={isActive}>{inspectorBody}</DsInspectorSlot>}

      {!desktop && mobileSheetOpen && (
        <DsBottomSheet
          open
          title={selectedLockedLevel ? formatLevelHeading(selectedLockedLevel.level) : selectedTrack?.track.title ?? t('nav.learning', undefined, locale)}
          onClose={() => setMobileSheetOpen(false)}
        >
          {inspectorBody}
        </DsBottomSheet>
      )}

      {creditConfirmLevel && (
        <DsBottomSheet
          open
          title={t('learning.board.creditConfirmTitle', { title: formatLevelHeading(creditConfirmLevel.level) }, locale)}
          onClose={() => setCreditConfirmLevel(null)}
        >
          <div className="ds-stack-2">
            <p className="ds-t-body">{t('learning.board.creditConfirmBody', undefined, locale)}</p>
            <div className="ds-data-actions-grid">
              <DsButton variant="secondary" onClick={() => setCreditConfirmLevel(null)}>
                {t('common.cancel', undefined, locale)}
              </DsButton>
              <DsPrimaryButton onClick={() => void handleCreditLevel(creditConfirmLevel)}>
                {t('learning.board.creditConfirmAction', undefined, locale)}
              </DsPrimaryButton>
            </div>
          </div>
        </DsBottomSheet>
      )}
    </>
  )
}
