import type { Dataset, Measure, Project, Stage, Task } from '../domain/types'
import { resolveProjectBlocker } from '../domain/blockers'
import { countSubtasks } from '../domain/subtasks'
import { financialAmountsLabel } from '../domain/money'
import { measureProgress, projectProgressDetail } from '../domain/progress'
import { formatProjectsCountUk, formatShortDateUk, isIsoDateOverdue, NBSP } from '../domain/ukrainian'
import { formatCurrencyValue, formatMeasureUnit, formatNumber, isCurrencyMeasureUnit, t } from '../i18n'

export const DEFAULT_PROJECT_ACCENT = '#A8A8AE'

export function pluralProjects(count: number): string {
  return formatProjectsCountUk(count)
}

export function formatDeadlineShort(iso: string): string {
  return t('format.until', { date: formatShortDateUk(iso) })
}

export function formatMeasureCompact(measure: Measure): string {
  if (measure.kind === 'boolean') return measure.current ? t('common.yesLower') : t('common.noLower')
  if (isCurrencyMeasureUnit(measure.unit)) {
    const cur = formatNumber(measure.current, { maximumFractionDigits: 2 })
    if (measure.target === null) return formatCurrencyValue(measure.current)
    return `${cur} / ${formatCurrencyValue(measure.target)}`
  }
  const unit = formatMeasureUnit(measure.unit)
  const cur = formatNumber(measure.current, { maximumFractionDigits: 2 })
  if (measure.target === null) {
    return unit === '%' ? `${cur}%` : `${cur}${NBSP}${unit}`
  }
  const tgt = formatNumber(measure.target, { maximumFractionDigits: 2 })
  return unit === '%' ? `${cur} / ${tgt}%` : `${cur} / ${tgt}${NBSP}${unit}`
}

export type ProjectCardSummary = {
  meta: string | null
  metaPrefix: string | null
  deadlineText: string | null
  deadlineOverdue: boolean
  progress: number | null
  color: string
  doneTasks: number
  totalTasks: number
}

export function buildProjectCardSummary(
  data: Dataset,
  project: Project,
  today?: string,
): ProjectCardSummary {
  const folder = project.folderId ? data.folders.find(f => f.id === project.folderId) : null
  const color = folder?.color ?? DEFAULT_PROJECT_ACCENT
  const tasks = data.tasks.filter(t => t.projectId === project.id)
  const { total: totalTasks, done: doneTasks, measure, ratio } = projectProgressDetail(project, tasks)
  const prefixParts: string[] = []
  const progress = ratio === null ? null : Math.round(ratio * 100)
  if (measure) prefixParts.push(formatMeasureCompact(measure))
  else if (totalTasks) prefixParts.push(t('format.of', { done: doneTasks, total: totalTasks }))

  const deadlineText = project.deadline ? formatDeadlineShort(project.deadline) : null
  const isCompleted = totalTasks > 0 && doneTasks === totalTasks
  const deadlineOverdue = Boolean(
    today && project.status === 'active' && !isCompleted && isIsoDateOverdue(project.deadline, today),
  )

  if (project.status !== 'active') prefixParts.push(t(`projects.status.${project.status}`))
  if (project.startDate) prefixParts.push(t('projects.startDate') + ' ' + formatShortDateUk(project.startDate))
  const resolvedBlocker = resolveProjectBlocker(data, project)
  if (resolvedBlocker) {
    if (resolvedBlocker.kind === 'text') {
      prefixParts.push(t('projects.blocker') + ': ' + resolvedBlocker.title)
    } else {
      prefixParts.push(
        t('projects.blockerLinked', {
          kind: t(`projects.blockerKind.${resolvedBlocker.kind}`),
          title: resolvedBlocker.title,
        }),
      )
    }
  }
  const linkedWishes = data.wishes.filter(wish => wish.unlocksProjectId === project.id)
  const pendingWishes = linkedWishes.filter(wish => !wish.purchasedAt)
  for (const wish of pendingWishes) prefixParts.push(t('projects.waitForWish', { title: wish.title }))
  if (!pendingWishes.length && !resolvedBlocker && (
    (project.status === 'scheduled' && today && project.startDate && project.startDate <= today) ||
    project.status === 'queued' ||
    (project.status === 'inactive' && linkedWishes.length > 0)
  )) prefixParts.push(t('projects.canStart'))

  const budget = data.goals.find(goal => goal.id === project.budgetGoalId)?.finance
  if (budget) prefixParts.push(t('projects.budget') + ' · ' + financialAmountsLabel(budget))

  const metaParts = [...prefixParts]
  if (deadlineText) metaParts.push(deadlineText)

  return {
    meta: metaParts.length > 0 ? metaParts.join(' · ') : null,
    metaPrefix: prefixParts.length > 0 ? prefixParts.join(' · ') : null,
    deadlineText,
    deadlineOverdue,
    progress,
    color,
    doneTasks,
    totalTasks,
  }
}

export type StageSectionSummary = {
  headerText: string
  progress: number | null
  completed: boolean
  doneTasks: number
  totalTasks: number
}

export function buildStageSectionSummary(
  data: Dataset,
  stage: Stage,
): StageSectionSummary {
  const tasks = data.tasks.filter(t => t.stageId === stage.id)
  const totalTasks = tasks.length
  const doneTasks = tasks.filter(t => t.completedAt !== null).length

  const prefix = stage.number !== null ? `${String(stage.number).padStart(2, '0')} ${stage.title}` : stage.title
  const parts: string[] = [prefix]
  let progress: number | null = null
  let completed = false

  if (stage.progressMode === 'measure' && stage.measure) {
    parts.push(formatMeasureCompact(stage.measure))
    const ratio = measureProgress(stage.measure)
    if (ratio !== null) {
      progress = Math.round(ratio * 100)
      completed = ratio >= 1
    }
  } else if (totalTasks > 0) {
    parts.push(t('format.of', { done: doneTasks, total: totalTasks }))
    progress = Math.round((doneTasks / totalTasks) * 100)
    completed = doneTasks === totalTasks
  } else if (stage.measure) {
    parts.push(formatMeasureCompact(stage.measure))
    const ratio = measureProgress(stage.measure)
    if (ratio !== null) {
      progress = Math.round(ratio * 100)
      completed = ratio >= 1
    }
  }

  if (stage.deadline) {
    parts.push(formatDeadlineShort(stage.deadline))
  }

  return {
    headerText: parts.join(' · '),
    progress,
    completed,
    doneTasks,
    totalTasks,
  }
}

export function buildTaskRowMeta(task: Task): string {
  const parts: string[] = [`${task.defaultDurationMinutes}${NBSP}${t('unit.minutesShort')}`]
  const { done, total } = countSubtasks(task.subtasks)
  if (total > 0) parts.push(t('task.subtasksMeta', { done, total }))
  if (task.deadline) parts.push(formatDeadlineShort(task.deadline))
  if (task.energy) parts.push(t(`task.energy.${task.energy}`))
  return parts.join(' · ')
}
