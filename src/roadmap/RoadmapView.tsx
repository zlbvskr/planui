import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { commands, database } from '../data/client'
import { attempt } from '../data/errors'
import { scoreColor, scoreInkColor } from '../domain/balance'
import { getProjectLifecycle } from '../domain/mission-graph'
import type { Dataset, Stage } from '../domain/types'
import type { ProjectLocation } from '../domain/project-tree'
import {
  DsBottomSheet, DsButton, DsChip, DsChipScroll, DsEmptyState, DsIcon, DsPrimaryButton,
  DsInspectorSlot, DsSegmented, DsTextArea, useLayoutMode,
} from '../ds/components'
import { GoalEditor } from '../goals/GoalEditor'
import { formatPlural, t, useLocale } from '../i18n'
import { formatLevelHeading } from '../learning/model'
import { ProjectCreateSheet } from '../projects/ProjectCreateSheet'
import { ProjectEditSheet } from '../projects/ProjectEditSheet'
import { blockerTitle } from '../projects/projectHelpers'
import { useCurrency } from '../settings/preferences'
import { goalRateLabel } from '../time/goals'
import { BottomDockPortal } from '../ui/BottomDockContext'
import { showUndoToast } from '../ui/undo-toast'
import {
  boardFolders, buildRoadmap, deadlineGap, NO_FOLDER, resolveRoadmapStatus, roadmapDate,
  type RoadmapFilter, type RoadmapFolderGroup, type RoadmapGraph, type RoadmapMode, type RoadmapNode,
} from './model'
import { RoadmapMap, targetKey, type RoadmapTarget } from './RoadmapMap'
import { RoadmapBoard } from './RoadmapBoard'
import { NextTask, RoadmapTimeline } from './RoadmapTree'
import './roadmap.css'

type RoadmapProps = {
  data: Dataset
  graph: RoadmapGraph
  today: string
  isActive: boolean
  hidden: boolean
  inspectorBusy: boolean
  openGoalId?: string
  onGoalOpened?: () => void
  folderRequest?: string
  onFolderOpened: () => void
  onOpenTask: (id: string) => void
  onCloseTask: () => void
  onOpenProject: (id: string) => void
  onSchedule: (id: string) => void
  onCompleteStage: (stage: Stage) => void
  onOpenLearningTrack?: (trackId: string, levelId?: string) => void
  onManage: () => void
}

function VisionEditor({
  sphereId,
  initialText,
  onSaved,
}: {
  sphereId: string
  initialText: string
  onSaved: () => void
}) {
  const locale = useLocale()
  const [draft, setDraft] = useState(initialText)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    setDraft(initialText)
    setErr('')
  }, [sphereId, initialText])

  const dirty = draft !== initialText

  async function save() {
    if (!dirty || saving) return
    setSaving(true)
    setErr('')
    const result = await attempt(() => commands.edit('spheres', sphereId, { tenDescription: draft.trim() }))
    setSaving(false)
    if (!result.ok) setErr(result.error.message)
    else onSaved()
  }

  return (
    <div className="road-vision-editor">
      <DsTextArea
        label={t('roadmap.visionTitle', undefined, locale)}
        placeholder={t('roadmap.visionPlaceholder', undefined, locale)}
        rows={3}
        maxLength={4000}
        disabled={saving}
        value={draft}
        onChange={event => {
          setDraft(event.target.value)
          setErr('')
        }}
      />
      {err && <p className="ds-field-error" role="alert">{err}</p>}
      {dirty && (
        <DsPrimaryButton disabled={saving} onClick={() => void save()}>
          {saving ? t('common.saving', undefined, locale) : t('common.save', undefined, locale)}
        </DsPrimaryButton>
      )}
    </div>
  )
}

type EditableRoadmapNode = RoadmapNode & { kind: 'goals' | 'projects' | 'stages' | 'tasks' }
function isEditableRoadmapNode(node: RoadmapNode): node is EditableRoadmapNode {
  return node.kind === 'goals' || node.kind === 'projects' || node.kind === 'stages' || node.kind === 'tasks'
}

export function RoadmapView({
  data, graph, today, isActive, hidden, inspectorBusy, openGoalId, onGoalOpened, folderRequest, onFolderOpened,
  onOpenTask, onCloseTask, onOpenProject, onSchedule, onCompleteStage, onOpenLearningTrack, onManage,
}: RoadmapProps) {
  const locale = useLocale()
  const currency = useCurrency()
  const layout = useLayoutMode()
  const desktop = layout === 'desktop'
  const isMobile = layout === 'mobile'
  const [mode, setMode] = useState<RoadmapMode>('board')
  const [filter, setFilter] = useState<RoadmapFilter>('active')
  const [folder, setFolder] = useState('')
  const [selected, setSelected] = useState<RoadmapTarget>()
  const [expanded, setExpanded] = useState<Set<string> | null>(null)
  const [focusFolderRequest, setFocusFolderRequest] = useState<{ id: string; serial: number }>()
  const [details, setDetails] = useState(false)
  const [menu, setMenu] = useState<'add' | 'filter' | 'link' | null>(null)
  const dismissMenu = useRef<() => void>(null)
  const [editing, setEditing] = useState<EditableRoadmapNode | { kind: 'folders'; id: string; title: string } | { newGoalFor?: string } | null>(null)
  const [creating, setCreating] = useState<{ location: ProjectLocation; goalId?: string }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  // Only the zoomable overview spans every folder.
  const treeFolder = mode === 'map' ? '' : folder
  const model = useMemo(() => {
    const result = buildRoadmap(data, graph, today, treeFolder, filter)
    if (mode !== 'board') return result
    const allFolders = boardFolders(result.allFolders)
    return { ...result, allFolders, folders: treeFolder ? allFolders.filter(group => group.id === treeFolder) : allFolders }
  }, [data, graph, today, treeFolder, filter, mode, locale, currency])

  const defaultExpanded = useMemo(() => {
    const ids = new Set<string>()
    for (const group of model.folders) {
      if (group.hasContent) ids.add(`folder:${group.id}`)
    }
    return ids
  }, [model.folders])

  const opened = expanded ?? defaultExpanded

  const activeTarget = useMemo<RoadmapTarget | undefined>(() => {
    if (!selected) return desktop ? { kind: 'root' } : undefined
    if (selected.kind === 'root') return selected
    if (selected.kind === 'folder' || selected.kind === 'vision') {
      return model.allFolders.some(group => group.id === selected.id) ? selected : undefined
    }
    return model.nodes.has(selected.id) ? selected : undefined
  }, [selected, desktop, model])

  const currentNode = activeTarget?.kind === 'node' ? model.nodes.get(activeTarget.id) : undefined
  const currentGroup = activeTarget && (activeTarget.kind === 'folder' || activeTarget.kind === 'vision')
    ? model.allFolders.find(group => group.id === activeTarget.id)
    : undefined

  const linkedGoals = currentNode?.project
    ? model.goalsByProject.get(currentNode.id) ?? []
    : currentNode?.learningTrack
      ? model.goalsByTrack.get(currentNode.id) ?? []
      : []
  const worstGoal = currentNode?.project
    ? linkedGoals.find(goal => deadlineGap(goal, currentNode) > 0) ?? linkedGoals[0]
    : undefined
  const gap = currentNode?.project ? deadlineGap(worstGoal, currentNode) : 0
  const currentStatus = currentNode ? resolveRoadmapStatus(currentNode) : undefined
  const unlocks = currentNode?.nextTask ? graph.task(currentNode.nextTask.id).unlocks : currentNode?.state.unlocks
  const otherTasks = currentNode?.stage ? currentNode.children.filter(child =>
    child.id !== currentNode.nextTask?.id && !unlocks?.some(ref => ref.id === child.id),
  ) : []
  const pace = currentNode?.goal && currentNode.goal.goal.horizon !== 'vector'
    ? goalRateLabel(currentNode.goal.goal, currentNode.goal.detail.measure, today, locale) : null

  useEffect(() => {
    if (!isActive || !openGoalId) return
    const goal = model.nodes.get(openGoalId) ?? buildRoadmap(data, graph, today, '', 'all').nodes.get(openGoalId)
    if (goal?.goal && isEditableRoadmapNode(goal)) {
      setFolder('')
      setFilter(goal.state.state === 'done' ? 'all' : 'active')
      setSelected({ kind: 'node', id: goal.id })
      setEditing(goal)
    }
    onGoalOpened?.()
  }, [isActive, openGoalId, onGoalOpened, data, graph, today, model])

  useEffect(() => {
    if (!folderRequest) return
    if (mode === 'map') {
      setFocusFolderRequest(prev => ({ id: folderRequest, serial: (prev?.serial ?? 0) + 1 }))
      setSelected({ kind: 'folder', id: folderRequest })
    } else {
      setFolder(folderRequest)
      setSelected({ kind: 'folder', id: folderRequest })
      setExpanded(prev => {
        const next = new Set(prev ?? defaultExpanded)
        next.add(`folder:${folderRequest}`)
        return next
      })
    }
    onFolderOpened()
  }, [folderRequest, mode, onFolderOpened, defaultExpanded])

  const select = useCallback((target: RoadmapTarget) => {
    if (inspectorBusy && (target.kind !== 'node' || !model.nodes.get(target.id)?.task)) {
      onCloseTask()
    }
    setSelected(target)
    setError('')
  }, [inspectorBusy, model.nodes, onCloseTask])

  const showDetails = useCallback((target: RoadmapTarget) => {
    select(target)
    if (target.kind === 'node' && model.nodes.get(target.id)?.task) {
      onOpenTask(target.id)
    } else if (!desktop) {
      setDetails(true)
    }
  }, [select, model.nodes, onOpenTask, desktop])

  const toggleExpand = useCallback((id: string) => {
    setExpanded(prev => {
      const next = new Set(prev ?? defaultExpanded)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [defaultExpanded])

  const jumpToNode = (id: string) => {
    const node = model.nodes.get(id)
    if (!node) return
    if (mode !== 'map' && folder && node.folderKey && node.folderKey !== folder) {
      setFolder('')
    }
    setExpanded(prev => {
      const next = new Set(prev ?? defaultExpanded)
      if (node.folderKey) next.add(`folder:${node.folderKey}`)
      if (node.stage) next.add(node.stage.projectId)
      return next
    })
    showDetails({ kind: 'node', id })
  }

  function openTask(id: string) {
    setDetails(false)
    onOpenTask(id)
  }
  function schedule(id: string) {
    setDetails(false)
    onSchedule(id)
  }
  function create(location: ProjectLocation, goalId?: string) {
    setDetails(false)
    setMenu(null)
    setCreating({ location, goalId })
  }
  function addProjectInGroup(group: RoadmapFolderGroup) {
    create(group.folder ? { kind: 'folders', id: group.folder.id } : { kind: 'root' })
  }

  async function activateProject(projectId: string) {
    if (busy) return
    setBusy(true)
    setError('')
    const result = await attempt(() => commands.activateProject(projectId))
    setBusy(false)
    if (!result.ok) setError(result.error.message)
    else showUndoToast({ message: t('common.savedNotice') })
  }

  async function linkProjectToGoal(projectId: string, goalId: string) {
    dismissMenu.current?.()
    setError('')
    const result = await attempt(() => commands.linkGoalProject(goalId, projectId))
    if (!result.ok) setError(result.error.message)
    else {
      setSelected({ kind: 'node', id: projectId })
      showUndoToast({ message: t('common.savedNotice') })
    }
  }

  const resolveTrackActiveLevelId = useCallback((trackId: string): string | undefined => {
    const levels = data.learningLevels
      .filter(level => level.trackId === trackId)
      .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    if (levels.length === 0) return undefined
    const active = levels.find(level => {
      if (level.completedAt) return false
      const topics = data.learningTopics.filter(topic => topic.levelId === level.id)
      return topics.length === 0 || topics.some(topic => !topic.completedAt)
    })
    return (active ?? levels[0])?.id
  }, [data.learningLevels, data.learningTopics])

  const openLearningLevel = useCallback((trackId: string, levelId?: string) => {
    setDetails(false)
    onOpenLearningTrack?.(trackId, levelId ?? resolveTrackActiveLevelId(trackId))
  }, [onOpenLearningTrack, resolveTrackActiveLevelId])

  const inspectorTitle = activeTarget?.kind === 'root'
    ? t('roadmap.lifeMap')
    : activeTarget?.kind === 'vision' && currentGroup
      ? `${t('roadmap.visionTitle')} · ${currentGroup.title}`
      : activeTarget?.kind === 'folder' && currentGroup
        ? currentGroup.title
        : currentNode?.title ?? ''

  const inspector = activeTarget && (
    <section className="road-inspector">
      {desktop && <h2 className="ds-t-card">{inspectorTitle}</h2>}

      {activeTarget.kind === 'root' && (
        <>
          <div className="road-inspector-metrics">
            {model.averageScore !== null && (
              <div className="road-metric-cell">
                <span className="ds-t-tertiary">{t('nav.balance')}</span>
                <strong
                  className="road-score-pill ds-num"
                  style={{ background: scoreColor(model.averageScore), color: scoreInkColor(model.averageScore) }}
                >
                  {model.averageScore}/10
                </strong>
              </div>
            )}
            <div className="road-metric-cell">
              <span className="ds-t-tertiary">{t('roadmap.projects')}</span>
              <strong className="ds-t-card ds-num">{model.projects.length}</strong>
            </div>
            {model.learningTracks.length > 0 && (
              <div className="road-metric-cell">
                <span className="ds-t-tertiary">{t('learning.roadmap.courses', undefined, locale)}</span>
                <strong className="ds-t-card ds-num">{model.learningTracks.length}</strong>
              </div>
            )}
            <div className="road-metric-cell">
              <span className="ds-t-tertiary">{t('nav.goals')}</span>
              <strong className="ds-t-card ds-num">{model.roots.length}</strong>
            </div>
          </div>
          {mode === 'map' && <p className="ds-t-meta">{t('roadmap.mapHint')}</p>}
          <div className="road-inspector-actions">
            <DsButton onClick={() => setEditing({})}>{t('goals.newGoal')}</DsButton>
            <DsButton onClick={() => create({ kind: 'root' })}>{t('projects.newProject')}</DsButton>
            <DsButton onClick={() => { setDetails(false); onManage() }}>{t('roadmap.organize')}</DsButton>
          </div>
        </>
      )}

      {(activeTarget.kind === 'folder' || activeTarget.kind === 'vision') && currentGroup && (
        <>
          <div className="road-inspector-meta-line">
            <span className="data-dot" style={{ background: currentGroup.color }} />
            <span className="ds-t-meta">
              {formatPlural(currentGroup.projects.length, 'projects', locale)}
              {currentGroup.goals.length > 0 ? ` · ${formatPlural(currentGroup.goals.length, 'goals', locale)}` : ''}
            </span>
            {currentGroup.score !== null && (
              <span
                className="road-score-pill ds-num"
                style={{ background: scoreColor(currentGroup.score), color: scoreInkColor(currentGroup.score) }}
              >
                {currentGroup.score}/10
              </span>
            )}
          </div>

          {currentGroup.sphere && (
            <VisionEditor
              sphereId={currentGroup.sphere.id}
              initialText={currentGroup.tenDescription}
              onSaved={() => showUndoToast({ message: t('roadmap.visionSaved') })}
            />
          )}

          {currentGroup.goals.length > 0 && (
            <div className="road-dependency">
              <h3 className="ds-t-card">{t('nav.goals')}</h3>
              {currentGroup.goals.map(goal => (
                <button key={goal.id} type="button" onClick={() => jumpToNode(goal.id)}>{goal.title}</button>
              ))}
            </div>
          )}

          {currentGroup.projects.length > 0 && (
            <div className="road-dependency">
              <h3 className="ds-t-card">{t('roadmap.projects')}</h3>
              {currentGroup.projects.map(project => (
                <button key={project.id} type="button" onClick={() => jumpToNode(project.id)}>{project.title}</button>
              ))}
            </div>
          )}

          {currentGroup.folder && onOpenLearningTrack && (() => {
            const folderTracks = data.learningTracks.filter(
              track => track.status !== 'archived' && track.folderId === currentGroup.folder!.id,
            )
            if (folderTracks.length === 0) return null
            return (
              <div className="road-dependency">
                <h3 className="ds-t-card">{t('learning.roadmap.linkedCourses', undefined, locale)}</h3>
                {folderTracks.map(track => (
                  <button
                    key={track.id}
                    type="button"
                    onClick={() => {
                      setDetails(false)
                      onOpenLearningTrack(track.id, resolveTrackActiveLevelId(track.id))
                    }}
                  >
                    {track.title}
                  </button>
                ))}
              </div>
            )
          })()}

          <div className="road-inspector-actions">
            <DsButton onClick={() => addProjectInGroup(currentGroup)}>{t('roadmap.addProject')}</DsButton>
            {currentGroup.sphere && (
              <DsButton onClick={() => {
                setDetails(false)
                setEditing({})
              }}>
                {t('goals.newGoal')}
              </DsButton>
            )}
            {currentGroup.folder && (
              <DsButton onClick={() => {
                setDetails(false)
                setEditing({ kind: 'folders', id: currentGroup.folder!.id, title: currentGroup.folder!.title })
              }}>
                {t('roadmap.editFolder')}
              </DsButton>
            )}
          </div>
        </>
      )}

      {activeTarget.kind === 'node' && currentNode && (
        <>
          {currentNode.stage && <p className="ds-t-meta">{model.nodes.get(currentNode.stage.projectId)?.title}</p>}
          {currentNode.learningLevel && <p className="ds-t-meta">{model.nodes.get(currentNode.learningLevel.level.trackId)?.title}</p>}
          {currentNode.goal && <p className="ds-t-meta">{currentNode.goal.sphere?.name}</p>}
          {currentStatus && currentStatus.tone !== 'active' && (
            <p className="road-status-badge" data-tone={currentStatus.tone}>
              {currentStatus.tone === 'frozen' && <DsIcon name="snowflake" size={14} />}
              {currentStatus.tone === 'blocked' && <DsIcon name="lock" size={14} />}
              {currentStatus.tone === 'blocked' ? t('mission.state.locked') : currentStatus.label}
            </p>
          )}
          {currentNode.summary && (currentStatus?.tone === 'active' || currentNode.summary !== currentStatus?.label) && (
            <p className="ds-t-body">{currentNode.summary}</p>
          )}
          {pace && <p className="ds-t-meta">{pace}</p>}

          {gap > 0 && worstGoal?.deadline && currentNode.deadline ? (
            <div className="road-deadlines">
              <p className="road-warning"><DsIcon name="alertCircle" size={18} />{t('roadmap.conflict', { days: formatPlural(gap, 'days') })}</p>
              <p>{t('roadmap.goal')} <strong>{roadmapDate(worstGoal.deadline, locale)}</strong></p>
              <p>{t('projects.project')} <strong>{roadmapDate(currentNode.deadline, locale)}</strong></p>
              <DsPrimaryButton onClick={() => { if (isEditableRoadmapNode(currentNode)) { setDetails(false); setEditing(currentNode) } }}>{t('roadmap.deadline')}</DsPrimaryButton>
            </div>
          ) : currentNode.deadline && (
            <p className="ds-t-meta">{t('roadmap.due', { date: roadmapDate(currentNode.deadline, locale) })}</p>
          )}

          {currentNode.project && getProjectLifecycle(currentNode.project) === 'queued' && currentNode.state.state === 'available' && (
            <DsPrimaryButton disabled={busy} onClick={() => void activateProject(currentNode.id)}>
              {t('projects.mission.activate')}
            </DsPrimaryButton>
          )}

          {currentNode.nextTask && (
            <>
              <h3 className="ds-t-card">{t('roadmap.nextTask')}</h3>
              <NextTask node={currentNode} open={openTask} schedule={schedule} />
            </>
          )}

          {currentStatus && currentStatus.blockers.length > 0 && (
            <div className="road-dependency">
              <h3 className="ds-t-card">{t('projects.mission.waitsFor')}</h3>
              {currentStatus.blockers.map((blocker, index) => {
                const target = 'id' in blocker ? model.nodes.get(blocker.id) : undefined
                return target
                  ? <button key={index} type="button" onClick={() => jumpToNode(target.id)}>{blockerTitle(blocker)}</button>
                  : <p key={index} className="ds-t-body">{blockerTitle(blocker)}</p>
              })}
            </div>
          )}

          {unlocks && unlocks.length > 0 && (
            <div className="road-dependency">
              <h3 className="ds-t-card">{t('projects.mission.unlocks')}</h3>
              {unlocks.map(ref => {
                const node = model.nodes.get(ref.id)
                return node
                  ? <button type="button" key={ref.id} onClick={() => jumpToNode(node.id)}>{ref.title}</button>
                  : <p key={ref.id} className="ds-t-body">{ref.title}</p>
              })}
            </div>
          )}

          {linkedGoals.length > 0 && (
            <div className="road-dependency">
              <h3 className="ds-t-card">{t('roadmap.linked')}</h3>
              {linkedGoals.map(goal => (
                <button key={goal.id} type="button" onClick={() => jumpToNode(goal.id)}>{goal.title}</button>
              ))}
            </div>
          )}

          {currentNode.goal && currentNode.children.some(child => Boolean(child.project)) && (
            <div className="road-dependency">
              <h3 className="ds-t-card">{t('roadmap.linkedProjects')}</h3>
              {currentNode.children.filter(child => Boolean(child.project)).map(proj => (
                <button key={proj.id} type="button" onClick={() => jumpToNode(proj.id)}>{proj.title}</button>
              ))}
            </div>
          )}

          {currentNode.goal && currentNode.goal.linkedTracks.length > 0 && onOpenLearningTrack && (
            <div className="road-dependency">
              <h3 className="ds-t-card">{t('learning.roadmap.linkedCourses', undefined, locale)}</h3>
              {currentNode.goal.linkedTracks.map(track => {
                const trackNode = model.nodes.get(track.id)
                const levelRows = trackNode?.learningTrack
                  ? trackNode.children
                  : []
                const fallbackLevels = levelRows.length === 0
                  ? data.learningLevels
                      .filter(lv => lv.trackId === track.id)
                      .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
                  : []
                return (
                  <div key={track.id} className="ds-stack-1">
                    <button
                      type="button"
                      onClick={() => openLearningLevel(track.id)}
                    >
                      {track.title}
                    </button>
                    {levelRows.map(lvNode => lvNode.learningLevel && (
                      <button
                        key={lvNode.id}
                        type="button"
                        onClick={() => openLearningLevel(track.id, lvNode.id)}
                      >
                        {formatLevelHeading(lvNode.learningLevel.level)}
                      </button>
                    ))}
                    {fallbackLevels.map(lv => (
                      <button
                        key={lv.id}
                        type="button"
                        onClick={() => openLearningLevel(track.id, lv.id)}
                      >
                        {formatLevelHeading(lv)}
                      </button>
                    ))}
                  </div>
                )
              })}
            </div>
          )}

          {currentNode.learningTrack && (
            <>
              {currentNode.learningTrack.routine && (
                <p className="ds-t-meta">{`${t('learning.linkedRoutine', undefined, locale)}: ${currentNode.learningTrack.routine.title}`}</p>
              )}
              {currentNode.children.length > 0 && (
                <div className="road-dependency">
                  <h3 className="ds-t-card">{t('learning.roadmap.levelsHeading', undefined, locale)}</h3>
                  {currentNode.children.map(levelNode => levelNode.learningLevel && (
                    <button
                      key={levelNode.id}
                      type="button"
                      onClick={() => openLearningLevel(currentNode.id, levelNode.id)}
                    >
                      {formatLevelHeading(levelNode.learningLevel.level)}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          {otherTasks.length > 0 && (
            <div className="road-dependency">
              <h3 className="ds-t-card">{t('projects.task')}</h3>
              {otherTasks.map(child => (
                <button type="button" key={child.id} onClick={() => openTask(child.id)}>{child.title}</button>
              ))}
            </div>
          )}

          <div className="road-inspector-actions">
            {currentNode.goal && (
              <DsButton onClick={() => create(
                currentNode.folderKey && currentNode.folderKey !== NO_FOLDER
                  ? { kind: 'folders', id: currentNode.folderKey } : { kind: 'root' },
                currentNode.id,
              )}>
                {t('roadmap.addProject')}
              </DsButton>
            )}
            {currentNode.project && (
              <>
                <DsButton onClick={() => { setDetails(false); onOpenProject(currentNode.id) }}>{t('roadmap.projectDetails')}</DsButton>
                <DsButton onClick={() => create({ kind: 'projects', id: currentNode.id })}>{t('common.add')}</DsButton>
                <DsButton onClick={() => { setDetails(false); setMenu('link') }}>{t('roadmap.link')}</DsButton>
              </>
            )}
            {currentNode.stage && (
              <>
                <DsButton onClick={() => create({ kind: 'stages', id: currentNode.id })}>{t('roadmap.addTask')}</DsButton>
                <DsButton onClick={() => { setDetails(false); onCompleteStage(currentNode.stage!) }}>
                  {t(currentNode.stage.completedAt ? 'projects.mission.restoreStage' : 'projects.mission.completeStage')}
                </DsButton>
              </>
            )}
            {currentNode.learningTrack && onOpenLearningTrack && (
              <DsPrimaryButton onClick={() => openLearningLevel(currentNode.id)}>
                {t('learning.roadmap.openPortal', undefined, locale)}
              </DsPrimaryButton>
            )}
            {currentNode.learningLevel && onOpenLearningTrack && (
              <DsPrimaryButton onClick={() => openLearningLevel(currentNode.learningLevel!.level.trackId, currentNode.id)}>
                {t('learning.roadmap.openPortal', undefined, locale)}
              </DsPrimaryButton>
            )}
            {currentNode.task && <DsButton onClick={() => openTask(currentNode.id)}>{t('projects.mission.details')}</DsButton>}
            {isEditableRoadmapNode(currentNode) && (
              <DsButton onClick={() => { setDetails(false); setEditing(currentNode) }}>
                {t(currentNode.goal ? 'roadmap.editGoal' : 'roadmap.edit')}
              </DsButton>
            )}
          </div>
        </>
      )}
    </section>
  )

  const treeProps = {
    model,
    today,
    selectedKey: targetKey(activeTarget),
    folderFilter: treeFolder,
    expand: toggleExpand,
    expanded: opened,
    select,
    showDetails,
    schedule,
    onAddProject: addProjectInGroup,
    openLearningLevel: onOpenLearningTrack ? openLearningLevel : undefined,
  }

  const hasVisibleContent = model.allFolders.length > 0 && (
    mode === 'map' || model.folders.some(group => group.hasContent || (folder && filter !== 'completed'))
  )

  const folderChips = mode === 'board' && !hasVisibleContent && filter === 'active'
    ? model.allFolders
    : model.allFolders.filter(group => group.hasContent || group.id === folder)

  function chooseFolder(id: string) {
    setFolder(id)
    select(id ? { kind: 'folder', id } : { kind: 'root' })
    if (id) setExpanded(prev => new Set([...(prev ?? defaultExpanded), `folder:${id}`]))
  }

  return (
    <section className="roadmap-view" hidden={hidden} aria-label={t('nav.roadmap')}>
      <header className="road-toolbar">
        <DsSegmented<RoadmapMode>
          ariaLabel={t('roadmap.view')}
          options={[
            { value: 'board', label: t('roadmap.board') },
            { value: 'timeline', label: t('roadmap.timeline') },
            { value: 'map', label: t('projects.mission.map') },
          ]}
          value={mode}
          onChange={next => {
            setMode(next)
            setDetails(false)
          }}
        />
        {!isMobile && (
          <div className="road-toolbar-actions">
            <DsChip onClick={() => setMenu('filter')} aria-haspopup="dialog" active={filter !== 'active'}>
              <span>{t(`filter.${filter}`)}</span>
              <DsIcon name="chevronDown" size={14} />
            </DsChip>
            <DsChip action onClick={() => setMenu('add')} aria-haspopup="dialog">
              <DsIcon name="plus" size={16} />{t('common.add')}
            </DsChip>
          </div>
        )}
      </header>

      {mode !== 'map' && folderChips.length > 0 && (
        <DsChipScroll className="road-folder-chips" activeKey={folder || 'all'} ariaLabel={t('common.folder')}>
          <DsChip active={!folder} onClick={() => chooseFolder('')}>
            {t('roadmap.allFolders')}
          </DsChip>
          {folderChips.map(group => (
            <DsChip
              key={group.id}
              active={folder === group.id}
              onClick={() => chooseFolder(group.id)}
            >
              <span className="data-dot" style={{ background: group.color }} />
              <span>{group.title}</span>
              {(group.projects.length + group.learningTracks.length) > 0 && (
                <span className="ds-num">{group.projects.length + group.learningTracks.length}</span>
              )}
            </DsChip>
          ))}
        </DsChipScroll>
      )}

      {error && <p className="ds-field-error" role="alert">{error}</p>}

      {!hasVisibleContent ? (
        <DsEmptyState
          icon="goals"
          title={!folder && filter === 'active' ? t('nav.roadmap', undefined, locale) : undefined}
          message={t(folder || filter !== 'active' ? 'roadmap.emptyFiltered' : 'roadmap.empty')}
          actionLabel={t(folder || filter !== 'active' ? 'roadmap.showAll' : 'common.add')}
          onAction={() => {
            if (folder || filter !== 'active') {
              setFolder('')
              setFilter('all')
              setSelected(undefined)
            } else setMenu('add')
          }}
        />
      ) : mode === 'board' ? (
        <RoadmapBoard key={folder} {...treeProps} chooseFolder={chooseFolder} />
      ) : mode === 'map' ? (
        <RoadmapMap
          model={model}
          graph={graph}
          selected={activeTarget}
          focusFolderRequest={focusFolderRequest}
          desktop={desktop}
          onSelect={select}
          onOpenDetails={showDetails}
          onSchedule={schedule}
          onOpenLearningTrack={onOpenLearningTrack ? openLearningLevel : undefined}
        />
      ) : (
        <RoadmapTimeline {...treeProps} graph={graph} />
      )}

      {isMobile && (
        <BottomDockPortal active={isActive && !hidden}>
          <div className="day-dock">
            <div className="ds-filter-dock">
              <div className="road-dock-controls">
                <DsChip
                  active={filter !== 'active'}
                  aria-haspopup="dialog"
                  onClick={() => setMenu('filter')}
                >
                  <span>{t(`filter.${filter}`)}</span>
                  <DsIcon name="chevronDown" size={14} />
                </DsChip>
                <DsChip onClick={onManage} aria-label={t('roadmap.organize')}>
                  <DsIcon name="projects" size={15} />
                  <span>{t('shell.foldersHeading')}</span>
                </DsChip>
              </div>

              <DsButton
                variant="fab"
                aria-label={t('common.add')}
                aria-haspopup="dialog"
                onClick={() => setMenu('add')}
              >
                <DsIcon name="plus" size={22} />
              </DsButton>
            </div>
          </div>
        </BottomDockPortal>
      )}

      {desktop && !hidden && !inspectorBusy && activeTarget && (
        <DsInspectorSlot active={isActive}>{inspector}</DsInspectorSlot>
      )}
      {details && !desktop && activeTarget && (
        <DsBottomSheet open title={inspectorTitle} onClose={() => setDetails(false)}>
          {inspector}
        </DsBottomSheet>
      )}

      {menu === 'filter' && (
        <DsBottomSheet open dismissRef={dismissMenu} title={t('roadmap.status')} onClose={() => setMenu(null)}>
          <DsSegmented<RoadmapFilter>
            ariaLabel={t('roadmap.status')}
            value={filter}
            options={(['active', 'completed', 'all'] as const).map(value => ({ value, label: t(`filter.${value}`) }))}
            onChange={value => {
              setFilter(value)
              setSelected(folder && mode !== 'map' ? { kind: 'folder', id: folder } : undefined)
              setExpanded(null)
              dismissMenu.current?.()
            }}
          />
          <DsButton onClick={() => { setMenu(null); onManage() }}>{t('roadmap.organize')}</DsButton>
        </DsBottomSheet>
      )}

      {menu === 'add' && (
        <DsBottomSheet open title={t('roadmap.add')} onClose={() => setMenu(null)}>
          <DsButton onClick={() => { setMenu(null); setEditing({}) }}>{t('goals.newGoal')}</DsButton>
          <DsButton onClick={() => create(
            mode !== 'map' && folder && folder !== NO_FOLDER ? { kind: 'folders', id: folder } : { kind: 'root' },
          )}>
            {t('projects.newProject')}
          </DsButton>
          <DsButton onClick={() => { setMenu(null); onManage() }}>{t('roadmap.organize')}</DsButton>
        </DsBottomSheet>
      )}

      {menu === 'link' && currentNode?.project && (
        <DsBottomSheet open dismissRef={dismissMenu} title={t('roadmap.link')} onClose={() => setMenu(null)}>
          {data.goals.filter(goal => !goal.completedAt && !goal.archivedAt && !linkedGoals.some(node => node.id === goal.id)).map(goal => (
            <DsButton key={goal.id} onClick={() => void linkProjectToGoal(currentNode.id, goal.id)}>{goal.title}</DsButton>
          ))}
          <DsButton onClick={() => { setMenu(null); setEditing({ newGoalFor: currentNode.id }) }}>{t('goals.newGoal')}</DsButton>
        </DsBottomSheet>
      )}

      {editing && (!('kind' in editing) || editing.kind === 'goals') && (
        <GoalEditor
          db={database}
          goal={'kind' in editing ? editing.goal?.goal : undefined}
          initialProjectId={'kind' in editing ? undefined : editing.newGoalFor}
          onCreated={id => {
            setFilter('active')
            setSelected({ kind: 'node', id })
          }}
          spheres={data.spheres}
          folders={data.folders}
          projects={data.projects}
          today={today}
          close={() => setEditing(null)}
        />
      )}

      {editing && 'kind' in editing && editing.kind !== 'goals' && (
        <ProjectEditSheet
          data={data}
          item={{ kind: editing.kind, id: editing.id, title: editing.title }}
          initialAction="edit"
          onDeleted={() => setSelected(undefined)}
          onClose={() => setEditing(null)}
        />
      )}

      {creating && (
        <ProjectCreateSheet
          open
          data={data}
          location={creating.location}
          goalId={creating.goalId}
          onClose={() => setCreating(undefined)}
          onCreated={(kind, id) => {
            if (kind === 'projects') {
              setFilter('active')
              setSelected({ kind: 'node', id })
              if (creating.location.kind === 'folders') {
                const key = `folder:${creating.location.id}`
                setExpanded(prev => prev && new Set([...prev, key]))
              }
            } else if (creating.location.kind === 'projects' || creating.location.kind === 'stages') {
              const parentId = creating.location.id
              setExpanded(prev => new Set([...(prev ?? defaultExpanded), parentId]))
            }
          }}
        />
      )}
    </section>
  )
}
