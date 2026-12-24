import type { GoalsSnapshot, GoalView } from '../data/goals'
import { t, useLocale } from '../i18n'
import { FolderContentsPreview, ProjectContentsPreview } from '../projects/ProjectContentsPreview'
import { formatNumericDate } from '../settings/preferences'
import { goalRateLabel } from '../time/goals'
import { formatGoalValueLabel } from './GoalCard'

export function GoalContents({ view, snapshot, today }: { view: GoalView; snapshot: GoalsSnapshot; today: string }) {
  const locale = useLocale()
  if (view.project) return (
    <div className="inline-preview-groups">
      <p className="ds-t-meta">{view.project.title}</p>
      <ProjectContentsPreview data={snapshot} project={view.project} />
    </div>
  )
  if (view.folder) {
    const projects = snapshot.projects.filter(project =>
      project.folderId === view.folder?.id && (!view.goal.folderActiveOnly || project.status === 'active'),
    ).sort((a, b) => a.priority - b.priority || a.order - b.order)
    return <FolderContentsPreview data={snapshot} projects={projects} />
  }
  const start = formatNumericDate(view.goal.startDate, { withYear: true })
  const end = view.goal.deadline ? formatNumericDate(view.goal.deadline, { withYear: true }) : null
  const progress = goalRateLabel(view.goal, view.detail.measure, today, locale) ? null : formatGoalValueLabel(view, today)
  return (
    <div className="inline-preview-groups ds-t-meta">
      <p>{end ? `${start} – ${end}` : t('goals.previewStarted', { date: start }, locale)}</p>
      {progress && <p>{progress}</p>}
    </div>
  )
}
