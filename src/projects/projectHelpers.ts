import type { Dataset, Measure, Project, Stage, Task } from '../domain/types'
import { measureProgress } from '../domain/progress'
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
  const totalTasks = tasks.length
  const doneTasks = tasks.filter(t => t.completedAt !== null).length

  const prefixParts: string[] = []
  let progress: number | null = null

  if (project.progressMode === 'measure' && project.measure) {
    prefixParts.push(formatMeasureCompact(project.measure))
    const ratio = measureProgress(project.measure)
    if (ratio !== null) progress = Math.round(ratio * 100)
  } else if (totalTasks > 0) {
    prefixParts.push(t('format.of', { done: doneTasks, total: totalTasks }))
    progress = Math.round((doneTasks / totalTasks) * 100)
  } else if (project.measure) {
    prefixParts.push(formatMeasureCompact(project.measure))
    const ratio = measureProgress(project.measure)
    if (ratio !== null) progress = Math.round(ratio * 100)
  }

  const deadlineText = project.deadline ? formatDeadlineShort(project.deadline) : null
  const isCompleted = totalTasks > 0 && doneTasks === totalTasks
  const deadlineOverdue = Boolean(
    today && !project.archivedAt && !isCompleted && isIsoDateOverdue(project.deadline, today),
  )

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
  if (task.deadline) parts.push(formatDeadlineShort(task.deadline))
  if (task.isReady && !task.completedAt) parts.push(t('ready.tagLower'))
  return parts.join(' · ')
}
