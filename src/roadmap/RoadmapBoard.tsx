import { useId, useState, type CSSProperties } from 'react'
import { DsIcon, DsIconButton, DsProgress } from '../ds/components'
import { InlineContentsButton } from '../ds/InlineContentsButton'
import { formatPlural, t, useLocale } from '../i18n'
import { blockerTitle } from '../projects/projectHelpers'
import { formatLevelHeading } from '../learning/model'
import {
  deadlineGap, isProjectPaused, resolveRoadmapStatus, roadmapDate,
  type RoadmapNode,
} from './model'
import type { TreeProps } from './RoadmapTree'
import './board.css'

type Actions = Pick<TreeProps, 'showDetails' | 'schedule' | 'selectedKey' | 'openLearningLevel'>

function TaskRow({ node, nextId, actions }: {
  node: RoadmapNode
  nextId?: string
  actions: Actions
}) {
  const locale = useLocale()
  const { tone } = resolveRoadmapStatus(node)
  const done = tone === 'done'
  const locked = tone === 'blocked'
  const next = node.id === nextId
  const date = node.scheduled ? roadmapDate(node.scheduled, locale, true)
    : node.deadline ? t('roadmap.due', { date: roadmapDate(node.deadline, locale, true) }) : null

  return (
    <li className="board-task" data-tone={tone} data-next={next || undefined} data-selected={actions.selectedKey === node.id}>
      <button type="button" className="board-task-open" onClick={() => actions.showDetails({ kind: 'node', id: node.id })}>
        <span className="board-task-mark" aria-hidden="true">
          {done ? <DsIcon name="check" size={14} /> : locked ? <DsIcon name="lock" size={13} />
            : next ? <DsIcon name="arrowRight" size={14} /> : <i />}
        </span>
        <span className="sr-only">{next ? t('roadmap.nextTask') : t(`mission.state.${node.state.state}`)}. </span>
        <span className="board-task-copy">
          <span>{node.title}</span>
          {date && !done && <small>{node.scheduled && <DsIcon name="calendar" size={12} />}{date}</small>}
        </span>
      </button>
      {node.nextTask ? (
        <button className="board-schedule" type="button" onClick={() => actions.schedule(node.id)}
          aria-label={t('ready.scheduleAria', { title: node.title })} title={t('schedule.plan')}>
          <span>{node.summary}</span><DsIcon name="calendar" size={15} />
        </button>
      ) : !done && !locked && <span className="board-duration">{node.summary}</span>}
    </li>
  )
}

function StageRows({ stage, nextId, actions }: {
  stage: RoadmapNode
  nextId?: string
  actions: Actions
}) {
  const { tone } = resolveRoadmapStatus(stage)
  const [override, setOverride] = useState<boolean>()
  const expanded = override ?? tone === 'active'
  const id = useId()
  return (
    <li className="board-stage" data-tone={tone}>
      <div className="board-stage-head" data-selected={actions.selectedKey === stage.id}>
        <button type="button" onClick={() => actions.showDetails({ kind: 'node', id: stage.id })}>
          <span className="board-stage-number">
            {tone === 'done' ? <DsIcon name="check" size={13} /> : tone === 'blocked'
              ? <DsIcon name="lock" size={12} /> : stage.stage?.number ?? <DsIcon name="chevronRight" size={12} />}
          </span>
          <span>
            <span className="sr-only">{t('projects.stage')} · {t(`mission.state.${stage.state.state}`)}. </span>
            {stage.title}
          </span>
        </button>
        {stage.children.length > 0 && (
          <InlineContentsButton title={stage.title} expanded={expanded} controls={id} onToggle={() => setOverride(!expanded)} />
        )}
      </div>
      {stage.summary && (!stage.children.length || stage.stage?.progressMode === 'measure') &&
        <small className="board-stage-summary">{stage.summary}</small>}
      <ul id={id} className="board-task-list" hidden={!expanded}>
        {expanded && stage.children.map(task => <TaskRow key={task.id} node={task} nextId={nextId} actions={actions} />)}
      </ul>
    </li>
  )
}

function BoardProject({ project, goals, actions }: {
  project: RoadmapNode
  goals: RoadmapNode[]
  actions: Actions
}) {
  const locale = useLocale()
  const id = useId()
  const { tone, label, blockers } = resolveRoadmapStatus(project)
  const paused = isProjectPaused(project)
  const frozen = tone === 'frozen'
  const [override, setOverride] = useState<boolean>()
  const expanded = override ?? (!paused && tone !== 'done' && tone !== 'archived')
  const hasContents = project.children.length > 0
  const gap = Math.max(0, ...goals.map(goal => deadlineGap(goal, project)))
  const reason = blockers[0] && blockerTitle(blockers[0])
  const status = tone === 'blocked' ? t('mission.state.locked') : label
  const deadline = project.deadline && t('roadmap.due', { date: roadmapDate(project.deadline, locale, true) })
  const selected = actions.selectedKey === project.id
  const directTasks = project.children.filter(node => node.task)
  const stages = project.children.filter(node => node.stage)

  return (
    <article className="board-project" data-tone={tone} data-selected={selected}
      data-linked={goals.some(goal => goal.id === actions.selectedKey)} aria-label={project.title}>
      <div className="board-project-head">
        <button type="button" className="board-project-open" onClick={() => actions.showDetails({ kind: 'node', id: project.id })}>
          {paused && <span className="board-paused-label">
            <DsIcon name={frozen ? 'snowflake' : 'lock'} size={15} />{status}
          </span>}
          <strong>{project.title}</strong>
          {paused ? reason && <small>{reason}</small> : (
            <span className="board-project-meta">
              {(tone !== 'active' || project.summary) && <span>{status}</span>}
              {deadline && <span data-late={gap > 0}>{deadline}</span>}
            </span>
          )}
        </button>
        {hasContents ? (
          <InlineContentsButton title={project.title} expanded={expanded} controls={id} onToggle={() => setOverride(!expanded)} />
        ) : (
          <DsIconButton aria-label={t('common.moreActions', { title: project.title })}
            onClick={() => actions.showDetails({ kind: 'node', id: project.id })}>
            <DsIcon name="more" size={17} />
          </DsIconButton>
        )}
      </div>
      {!paused && project.progress !== null &&
        <DsProgress value={project.progress * 100} color="var(--folder-color)" label={t('format.progressTitle', { title: project.title })} />}
      {gap > 0 && !paused && <p className="board-conflict">
        <DsIcon name="alertCircle" size={14} />{t('roadmap.conflict', { days: formatPlural(gap, 'days') })}
      </p>}
      {hasContents && (
        <div id={id} hidden={!expanded} className="board-steps">
          {expanded && <>
            {stages.length > 0 && (
              <ol aria-label={t('roadmap.projectSteps', { title: project.title })}>
                {stages.map(stage =>
                  <StageRows key={stage.id} stage={stage} nextId={project.nextTask?.id} actions={actions} />)}
              </ol>
            )}
            {directTasks.length > 0 && (
              <ul className="board-task-list">
                {directTasks.map(task => <TaskRow key={task.id} node={task} nextId={project.nextTask?.id} actions={actions} />)}
              </ul>
            )}
          </>}
        </div>
      )}
    </article>
  )
}

function BoardLearningTrack({ track, goals, actions }: {
  track: RoadmapNode
  goals: RoadmapNode[]
  actions: Actions
}) {
  const locale = useLocale()
  const id = useId()
  const { tone } = resolveRoadmapStatus(track)
  const [override, setOverride] = useState<boolean>()
  const expanded = override ?? tone !== 'done'
  const hasContents = track.children.length > 0
  const selected = actions.selectedKey === track.id
  const routine = track.learningTrack?.routine

  return (
    <article
      className="board-project board-course"
      data-tone={tone}
      data-selected={selected}
      data-linked={goals.some(goal => goal.id === actions.selectedKey)}
      aria-label={track.title}
    >
      <div className="board-project-head">
        <button type="button" className="board-project-open" onClick={() => actions.showDetails({ kind: 'node', id: track.id })}>
          <span className="board-course-title-row">
            <DsIcon name="learning" size={16} />
            <strong>{track.title}</strong>
          </span>
          <span className="board-project-meta">
            {track.summary && <span>{track.summary}</span>}
            {routine && (
              <span className="board-course-routine">
                <DsIcon name="repeat" size={12} />
                {routine.title}
              </span>
            )}
          </span>
        </button>
        {hasContents ? (
          <InlineContentsButton title={track.title} expanded={expanded} controls={id} onToggle={() => setOverride(!expanded)} />
        ) : (
          <DsIconButton
            aria-label={t('common.moreActions', { title: track.title }, locale)}
            onClick={() => actions.showDetails({ kind: 'node', id: track.id })}
          >
            <DsIcon name="more" size={17} />
          </DsIconButton>
        )}
      </div>
      {track.progress !== null && (
        <DsProgress
          value={track.progress * 100}
          color="var(--folder-color)"
          label={t('format.progressTitle', { title: track.title }, locale)}
        />
      )}
      {hasContents && (
        <div id={id} hidden={!expanded} className="board-steps">
          {expanded && (
            <ol className="board-course-levels" aria-label={t('learning.roadmap.levelsHeading', undefined, locale)}>
              {track.children.map(levelNode => {
                const lv = levelNode.learningLevel
                if (!lv) return null
                const { tone: levelTone } = resolveRoadmapStatus(levelNode)
                const heading = formatLevelHeading(lv.level)
                return (
                  <li key={levelNode.id} className="board-stage board-course-level" data-tone={levelTone}>
                    <button
                      type="button"
                      className="board-course-level-btn"
                      data-selected={actions.selectedKey === levelNode.id}
                      aria-label={t('learning.roadmap.openStageAria', { title: heading }, locale)}
                      onClick={() => {
                        if (actions.openLearningLevel) {
                          actions.openLearningLevel(lv.level.trackId, lv.level.id)
                        } else {
                          actions.showDetails({ kind: 'node', id: levelNode.id })
                        }
                      }}
                    >
                      <span className="board-stage-code">
                        {levelTone === 'done' && <DsIcon name="check" size={12} />}
                        <span>{lv.level.code || (levelTone === 'done' ? '' : String(lv.index + 1))}</span>
                      </span>
                      <span className="board-course-level-title">{lv.level.title}</span>
                      <span className="board-course-level-trailing" aria-hidden="true">
                        <DsIcon
                          name={levelTone === 'blocked' ? 'lock' : 'chevronRight'}
                          size={levelTone === 'blocked' ? 13 : 14}
                        />
                      </span>
                    </button>
                  </li>
                )
              })}
            </ol>
          )}
        </div>
      )}
    </article>
  )
}

export function RoadmapBoard(props: TreeProps & { chooseFolder: (id: string) => void }) {
  const { model, folderFilter, showDetails, expanded, expand, onAddProject, selectedKey, chooseFolder } = props
  const folders = model.folders
  const visible = folderFilter ? folders : folders.filter(folder => folder.hasContent)
  const empty = folderFilter ? [] : folders.filter(folder => !folder.hasContent)
  return (
    <div className="road-board" data-overview={!folderFilter || undefined}>
      {visible.map(group => {
        const key = `folder:${group.id}`
        const open = Boolean(folderFilter) || expanded.has(key)
        return (
          <section className="board-folder" key={group.id} aria-label={group.title}
            style={{ '--folder-color': group.color } as CSSProperties}>
            <div className="board-folder-head">
              <button type="button" className="board-folder-title" data-selected={selectedKey === key}
                onClick={() => showDetails({ kind: 'folder', id: group.id })}>
                <span className="board-folder-symbol"><DsIcon name="projects" size={18} /></span>
                <strong>{group.title}</strong>
                {group.score !== null && <small className="ds-num">{group.score}/10</small>}
              </button>
              <DsIconButton aria-label={`${t('roadmap.addProject')} · ${group.title}`} onClick={() => onAddProject(group)}>
                <DsIcon name="plus" size={18} />
              </DsIconButton>
              {!folderFilter && (
                <InlineContentsButton title={group.title} expanded={open} controls={key} onToggle={() => expand(key)} />
              )}
            </div>
            <div id={key} hidden={!open} className="board-branches">
              {open && <>
                {group.goals.map(goal => (
                  <button className="board-goal" type="button" key={goal.id} data-selected={selectedKey === goal.id}
                    data-linked={goal.children.some(project => project.id === selectedKey)}
                    onClick={() => showDetails({ kind: 'node', id: goal.id })}>
                    <DsIcon name="goals" size={16} />
                    <span>{goal.title}</span>
                    {goal.progress !== null && <small className="ds-num">{Math.round(goal.progress * 100)}%</small>}
                  </button>
                ))}
                {group.projects.length || group.learningTracks.length ? (
                  <div className="board-projects">
                    {group.projects.map(project =>
                      <BoardProject key={project.id} project={project} actions={props} goals={model.goalsByProject.get(project.id) ?? []} />)}
                    {group.learningTracks.map(track =>
                      <BoardLearningTrack key={track.id} track={track} actions={props} goals={model.goalsByTrack.get(track.id) ?? []} />)}
                  </div>
                ) : !group.goals.length && (
                  <button className="board-empty" type="button" onClick={() => onAddProject(group)}>
                    <DsIcon name="plus" size={16} />{t('roadmap.addProject')}
                  </button>
                )}
              </>}
            </div>
          </section>
        )
      })}
      {empty.length > 0 && (
        <details className="road-empty-folders">
          <summary className="ds-t-meta ds-disclosure-summary">
            <span className="ds-disclosure-chevron"><DsIcon name="chevronRight" size={14} /></span>
            {t('roadmap.otherFolders', { count: empty.length })}
          </summary>
          {empty.map(group => (
            <button key={group.id} type="button" className="board-empty" onClick={() => chooseFolder(group.id)}>
              <span className="data-dot" style={{ background: group.color }} />
              <span>{group.title}</span><DsIcon name="chevronRight" size={15} />
            </button>
          ))}
        </details>
      )}
    </div>
  )
}
