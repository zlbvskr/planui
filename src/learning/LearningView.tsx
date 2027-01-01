import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { repository } from '../data/client'
import { attempt } from '../data/errors'
import {
  DsBottomSheet,
  DsButton,
  DsChip,
  DsIcon,
  DsLoading,
  DsSegmented,
  useIsDesktopLayout,
} from '../ds/components'
import { useEdgeSwipeBack } from '../ds/useEdgeSwipeBack'
import { t, useLocale } from '../i18n'
import { BottomDockPortal } from '../ui/BottomDockContext'
import { historyStack } from '../ui/history-stack'
import {
  loadNavState,
  saveNavPatch,
  type HeaderBackAction,
  type LearningLocation,
} from '../ui/navigation-state'
import { useToday } from '../useToday'
import { LearningAiArchitectSheet } from './LearningAiArchitectSheet'
import { LearningBoard } from './LearningBoard'
import { LevelEditorSheet, TrackEditorSheet } from './LearningEditors'
import { LearningLevelPage } from './LearningLevelPage'
import { buildLearningPortalModel, type LearningFilter } from './model'
import './learning.css'

export function LearningView({
  isActive = true,
  resetRequest = 0,
  timeZone,
  folderJumpRequest,
  levelJumpRequest,
  onHeaderBackChange,
  onOpenGoal,
  onOpenAssistantSettings,
}: {
  isActive?: boolean
  resetRequest?: number
  timeZone?: string
  folderJumpRequest?: { folderId: string | null; serial: number }
  levelJumpRequest?: { trackId: string; levelId: string; serial: number }
  onHeaderBackChange?: (back: HeaderBackAction | null) => void
  onOpenGoal?: (goalId: string) => void
  onOpenAssistantSettings: () => void
}) {
  const locale = useLocale()
  const isDesktop = useIsDesktopLayout()
  const result = useLiveQuery(() => attempt(() => repository.snapshot()), [])
  const [location, setLocation] = useState<LearningLocation>(() => loadNavState().learningLocation)
  const [focusTopicId, setFocusTopicId] = useState<string | undefined>(undefined)
  const [folderFilter, setFolderFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState<LearningFilter>('active')

  const [aiSheet, setAiSheet] = useState<{ open: boolean; folderId?: string | null }>({ open: false })
  const [trackEditor, setTrackEditor] = useState<{ open: boolean; trackId?: string; folderId?: string | null }>({ open: false })
  const [levelEditor, setLevelEditor] = useState<{ open: boolean; trackId?: string }>({ open: false })
  const [boardSelectionRequest, setBoardSelectionRequest] = useState<{ kind: 'lockedLevel'; trackId: string; levelId: string; serial: number } | null>(null)
  const [mobileMenu, setMobileMenu] = useState<'filter' | 'add' | null>(null)

  const swipeRef = useRef<HTMLElement>(null)
  const prevResetRef = useRef(resetRequest)
  const prevFolderJumpRef = useRef(0)
  const prevLevelJumpRef = useRef(0)

  const data = result?.ok ? result.value : null
  const plannerZone = timeZone ?? data?.settings[0]?.plannerTimeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const today = useToday(plannerZone).toString()

  const model = useMemo(
    () => (data ? buildLearningPortalModel(data, today, folderFilter, statusFilter) : null),
    [data, today, folderFilter, statusFilter, locale],
  )

  const activeTrack = location.kind === 'level' && model
    ? model.tracksById.get(location.trackId) ?? null
    : null
  const activeLevel = location.kind === 'level' && model
    ? model.levelsById.get(location.levelId) ?? null
    : null

  const goBackToBoard = useCallback(() => {
    setFocusTopicId(undefined)
    setLocation({ kind: 'board' })
    saveNavPatch({ learningLocation: { kind: 'board' } })
  }, [])

  const openLevel = useCallback((trackId: string, levelId: string, topicId?: string) => {
    setFocusTopicId(topicId)
    const next: LearningLocation = { kind: 'level', trackId, levelId }
    setLocation(next)
    saveNavPatch({ learningLocation: next })
  }, [])

  useEffect(() => {
    if (resetRequest !== prevResetRef.current) {
      prevResetRef.current = resetRequest
      goBackToBoard()
      setFolderFilter('')
    }
  }, [resetRequest, goBackToBoard])

  useEffect(() => {
    if (!folderJumpRequest || folderJumpRequest.serial === prevFolderJumpRef.current) return
    prevFolderJumpRef.current = folderJumpRequest.serial
    goBackToBoard()
    setFolderFilter(folderJumpRequest.folderId ?? '')
  }, [folderJumpRequest, goBackToBoard])

  useEffect(() => {
    if (!model || !levelJumpRequest || levelJumpRequest.serial === prevLevelJumpRef.current) return
    prevLevelJumpRef.current = levelJumpRequest.serial
    const targetTrack = model.tracksById.get(levelJumpRequest.trackId)
    const targetLevel = model.levelsById.get(levelJumpRequest.levelId)
    if (folderFilter && targetTrack && targetTrack.folderKey !== folderFilter) {
      setFolderFilter('')
    }
    if (targetTrack && statusFilter === 'active') {
      const allDone = targetTrack.totalLevels > 0 && targetTrack.doneLevels === targetTrack.totalLevels
      if (targetTrack.track.status === 'completed' || targetTrack.track.completedAt !== null || allDone) {
        setStatusFilter('all')
      }
    }
    if (targetLevel?.state === 'locked') {
      goBackToBoard()
      setBoardSelectionRequest(prev => ({
        kind: 'lockedLevel',
        trackId: levelJumpRequest.trackId,
        levelId: levelJumpRequest.levelId,
        serial: (prev?.serial ?? 0) + 1,
      }))
    } else {
      openLevel(levelJumpRequest.trackId, levelJumpRequest.levelId)
    }
  }, [model, levelJumpRequest, folderFilter, statusFilter, goBackToBoard, openLevel])

  useEffect(() => {
    if (!onHeaderBackChange) return
    if (activeTrack && activeLevel) {
      onHeaderBackChange({
        label: activeTrack.track.title,
        onBack: goBackToBoard,
      })
    } else {
      onHeaderBackChange(null)
    }
  }, [onHeaderBackChange, activeTrack?.track.title, activeLevel?.level.id, goBackToBoard])

  useEffect(() => () => onHeaderBackChange?.(null), [onHeaderBackChange])

  useEffect(() => {
    if (!isActive || !activeLevel) return
    const id = `learning:level:${activeLevel.level.id}`
    historyStack.push(id, 'level', () => {
      goBackToBoard()
    })
    return () => {
      historyStack.removeMany([id])
    }
  }, [isActive, activeLevel?.level.id, goBackToBoard])

  useEdgeSwipeBack(swipeRef, isActive && Boolean(activeLevel), goBackToBoard)

  if (!result) {
    return (
      <section className="learning-view" aria-label={t('nav.learning', undefined, locale)}>
        <DsLoading label={t('common.loading', undefined, locale)} />
      </section>
    )
  }

  if (!result.ok) {
    return <p className="ds-field-error" role="alert">{result.error.message}</p>
  }

  if (!data || !model) return null

  const showLevelPage = location.kind === 'level' && activeTrack && activeLevel && activeLevel.state !== 'locked'
  const nextUnlockedLevel = showLevelPage
    ? activeTrack.levels[activeLevel.index + 1] ?? null
    : null

  return (
    <section ref={swipeRef} className="learning-view" aria-label={t('nav.learning', undefined, locale)}>
      {showLevelPage ? (
        <LearningLevelPage
          isActive={isActive}
          resolvedTrack={activeTrack}
          resolvedLevel={activeLevel}
          nextUnlockedLevel={nextUnlockedLevel}
          initialTopicId={focusTopicId}
          onOpenLevel={nextLevelId => openLevel(activeTrack.track.id, nextLevelId)}
          onBackToBoard={goBackToBoard}
          onOpenGoal={onOpenGoal}
          onOpenAssistantSettings={onOpenAssistantSettings}
        />
      ) : (
        <LearningBoard
          model={model}
          isActive={isActive}
          folderFilter={folderFilter}
          statusFilter={statusFilter}
          selectionRequest={boardSelectionRequest}
          onFolderChange={setFolderFilter}
          onStatusChange={setStatusFilter}
          onOpenLevel={(trackId, levelId) => openLevel(trackId, levelId)}
          onOpenTopicReview={(trackId, levelId, topicId) => openLevel(trackId, levelId, topicId)}
          onOpenAiArchitect={folderId => setAiSheet({ open: true, folderId })}
          onEditTrack={trackId => setTrackEditor({ open: true, trackId })}
          onAddManualTrack={folderId => setTrackEditor({ open: true, folderId })}
          onAddLevel={trackId => setLevelEditor({ open: true, trackId })}
          onOpenGoal={onOpenGoal}
        />
      )}

      {!isDesktop && !showLevelPage && (
        <BottomDockPortal active={isActive}>
          <div className="day-dock">
            <div className="ds-filter-dock">
              <div className="road-dock-controls">
                <DsChip active={statusFilter !== 'active'} onClick={() => setMobileMenu('filter')}>
                  <span>{t(`filter.${statusFilter}`, undefined, locale)}</span>
                  <DsIcon name="chevronDown" size={14} />
                </DsChip>
                <DsChip action onClick={() => setAiSheet({ open: true, folderId: folderFilter || null })}>
                  <DsIcon name="assistant" size={15} />
                  <span>{t('learning.aiArchitect', undefined, locale)}</span>
                </DsChip>
              </div>
              <DsButton
                variant="fab"
                aria-label={t('common.add', undefined, locale)}
                onClick={() => setMobileMenu('add')}
              >
                <DsIcon name="plus" size={22} />
              </DsButton>
            </div>
          </div>
        </BottomDockPortal>
      )}

      {mobileMenu === 'filter' && (
        <DsBottomSheet open title={t('roadmap.status', undefined, locale)} onClose={() => setMobileMenu(null)}>
          <DsSegmented<LearningFilter>
            ariaLabel={t('roadmap.status', undefined, locale)}
            value={statusFilter}
            options={(['active', 'completed', 'all'] as const).map(value => ({
              value,
              label: t(`filter.${value}`, undefined, locale),
            }))}
            onChange={next => {
              setStatusFilter(next)
              setMobileMenu(null)
            }}
          />
        </DsBottomSheet>
      )}

      {mobileMenu === 'add' && (
        <DsBottomSheet open title={t('common.add', undefined, locale)} onClose={() => setMobileMenu(null)}>
          <div className="ds-stack-2">
            <DsButton variant="primary" onClick={() => { setMobileMenu(null); setAiSheet({ open: true, folderId: folderFilter || null }) }}>
              <DsIcon name="assistant" size={16} />
              <span>{t('learning.aiArchitect', undefined, locale)}</span>
            </DsButton>
            <DsButton variant="secondary" onClick={() => { setMobileMenu(null); setTrackEditor({ open: true, folderId: folderFilter || null }) }}>
              <DsIcon name="plus" size={16} />
              <span>{t('learning.newTrack', undefined, locale)}</span>
            </DsButton>
          </div>
        </DsBottomSheet>
      )}

      <LearningAiArchitectSheet
        open={aiSheet.open}
        folders={data.folders}
        goals={data.goals}
        routines={data.routines}
        initialFolderId={aiSheet.folderId}
        onClose={() => setAiSheet({ open: false })}
        onCreated={(trackId, firstLevelId) => {
          if (firstLevelId) openLevel(trackId, firstLevelId)
        }}
        onOpenAssistantSettings={onOpenAssistantSettings}
      />

      <TrackEditorSheet
        open={trackEditor.open}
        track={trackEditor.trackId ? data.learningTracks.find(item => item.id === trackEditor.trackId) : undefined}
        folders={data.folders}
        goals={data.goals}
        routines={data.routines}
        initialFolderId={trackEditor.folderId}
        onClose={() => setTrackEditor({ open: false })}
        onDeleted={goBackToBoard}
      />

      {levelEditor.trackId && (
        <LevelEditorSheet
          open={levelEditor.open}
          trackId={levelEditor.trackId}
          nextOrder={data.learningLevels.filter(item => item.trackId === levelEditor.trackId).length}
          onClose={() => setLevelEditor({ open: false })}
        />
      )}
    </section>
  )
}
