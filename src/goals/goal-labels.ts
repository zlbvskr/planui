import type { GoalView } from '../data/goals'
import { financialAmountsLabel, financialDeadlineLabel } from '../domain/money'
import { formatMeasureSummary } from '../domain/measures'
import { t } from '../i18n'

export function formatGoalValueLabel(view: GoalView, today: string): string | null {
  if (view.goal.finance) return [
    financialAmountsLabel(view.goal.finance),
    view.goal.horizon === 'vector' ? null : financialDeadlineLabel(view.goal.finance, view.goal.deadline, today),
  ].filter(Boolean).join(' · ')
  const measureSummary = formatMeasureSummary(view.detail.measure)
  if (measureSummary) {
    return measureSummary
  }
  if (view.learningStats && (!view.folderTaskStats || view.folderTaskStats.total === 0)) {
    if (view.learningStats.totalTopics > 0) {
      return t('goals.learningTopicsProgress', {
        done: view.learningStats.doneTopics,
        total: view.learningStats.totalTopics,
      })
    }
    if (view.learningStats.totalLevels > 0) {
      return t('goals.learningLevelsProgress', {
        done: view.learningStats.doneLevels,
        total: view.learningStats.totalLevels,
      })
    }
  }
  if (view.goal.folderActiveOnly && !view.folderTaskStats?.total && !view.learningStats) return t('goals.noTasksForProgress')
  if (view.folderTaskStats && view.folderTaskStats.total > 0) {
    const tasksLabel = t('goals.folderTasksProgress', {
      done: view.folderTaskStats.done,
      total: view.folderTaskStats.total,
    })
    if (view.learningStats && view.learningStats.totalTopics > 0) {
      return `${tasksLabel} · ${t('goals.learningTopicsShort', {
        done: view.learningStats.doneTopics,
        total: view.learningStats.totalTopics,
      })}`
    }
    return tasksLabel
  }
  return null
}
