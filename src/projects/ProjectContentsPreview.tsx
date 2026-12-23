import { createContext, useContext } from 'react'
import { getProjectLifecycle } from '../domain/mission-graph'
import type { Dataset, Project, Task } from '../domain/types'
import { DsIcon } from '../ds/DsIcon'
import { t, useLocale } from '../i18n'

type ProjectContents = Pick<Dataset, 'tasks' | 'stages'>

export const PreviewTaskAction = createContext<((task: Task) => void) | null>(null)

function PreviewTasks({ tasks }: { tasks: readonly Task[] }) {
  const open = useContext(PreviewTaskAction)
  return (
    <ul className="inline-preview-list">
      {tasks.map(task => (
        <li key={task.id} className="inline-preview-task">
          {task.completedAt
            ? <DsIcon name="check" size={14} />
            : <span className="inline-preview-bullet" aria-hidden="true" />}
          {open ? (
            <button type="button" className="preview-open-task" onClick={() => open(task)}>
              <span className={task.completedAt ? 'ds-row-title-done' : undefined}>{task.title}</span>
              <DsIcon name="chevronRight" size={14} />
            </button>
          ) : <span className={task.completedAt ? 'ds-row-title-done' : undefined}>{task.title}</span>}
        </li>
      ))}
    </ul>
  )
}

export function ProjectContentsPreview({ data, project }: { data: ProjectContents; project: Project }) {
  const locale = useLocale()
  const tasks = data.tasks.filter(task => task.projectId === project.id).sort((a, b) =>
    Number(Boolean(a.completedAt)) - Number(Boolean(b.completedAt)) || a.order - b.order,
  )
  const direct = tasks.filter(task => !task.stageId)
  const stages = data.stages.filter(stage => stage.projectId === project.id).sort((a, b) =>
    (a.number ?? Number.MAX_SAFE_INTEGER) - (b.number ?? Number.MAX_SAFE_INTEGER) || a.order - b.order,
  )
  if (!direct.length && !stages.length) {
    return <p className="ds-t-meta">{t('projects.noPreviewItems', undefined, locale)}</p>
  }
  return (
    <div className="inline-preview-groups">
      {direct.length > 0 && <PreviewTasks tasks={direct} />}
      {stages.map(stage => {
        const stageTasks = tasks.filter(task => task.stageId === stage.id)
        return (
          <div className="inline-preview-stage" key={stage.id}>
            <p className="ds-t-meta">{stage.title}</p>
            {stageTasks.length > 0 && <PreviewTasks tasks={stageTasks} />}
          </div>
        )
      })}
    </div>
  )
}

export function FolderContentsPreview({
  data,
  projects,
  dimQueued = false,
}: {
  data: ProjectContents
  projects: readonly Project[]
  dimQueued?: boolean
}) {
  const locale = useLocale()
  if (!projects.length) return <p className="ds-t-meta">{t('projects.noPreviewProjects', undefined, locale)}</p>
  const counts = new Map<string, { total: number; done: number }>()
  for (const task of data.tasks) {
    if (!task.projectId) continue
    const count = counts.get(task.projectId) ?? { total: 0, done: 0 }
    count.total++
    if (task.completedAt) count.done++
    counts.set(task.projectId, count)
  }
  let seenNonQueued = false
  let markedQueuedDivider = false
  return (
    <div className="inline-preview-groups">
      {projects.map(project => {
        const queued = getProjectLifecycle(project) === 'queued'
        const isQueuedSecondary = dimQueued && queued
        const count = counts.get(project.id)
        if (!isQueuedSecondary) seenNonQueued = true
        const showQueuedDivider = isQueuedSecondary && seenNonQueued && !markedQueuedDivider
        if (showQueuedDivider) markedQueuedDivider = true
        return (
          <details
            className="inline-preview-project"
            data-queued-secondary={isQueuedSecondary ? 'true' : undefined}
            data-queued-divider={showQueuedDivider ? 'true' : undefined}
            key={project.id}
          >
            <summary>
              <DsIcon name="chevronRight" size={14} />
              <span className={project.status === 'completed' ? 'ds-row-title-done' : undefined}>
                {project.title}
                {queued && <span className="proj-queued-badge">{t('mission.lifecycle.queued', undefined, locale)}</span>}
              </span>
              {count && (
                <span className="proj-preview-progress ds-num" aria-label={t('projects.taskProgress', count, locale)}>
                  {count.done}/{count.total}
                  <span><i style={{ width: `${100 * count.done / count.total}%` }} /></span>
                </span>
              )}
            </summary>
            <div className="inline-preview-project-body">
              <ProjectContentsPreview data={data} project={project} />
            </div>
          </details>
        )
      })}
    </div>
  )
}
