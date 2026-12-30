import { Temporal } from '@js-temporal/polyfill'
import { formatPlural, formatShortDate, formatShortDateWithYear } from '../i18n'

export const NBSP = '\u00A0'

export function formatShortDateUk(dateOrIso: string | Temporal.PlainDate): string {
  return formatShortDate(dateOrIso)
}

export function formatShortDateWithYearUk(dateOrIso: string | Temporal.PlainDate): string {
  return formatShortDateWithYear(dateOrIso)
}

export function formatProjectsCountUk(count: number): string {
  return formatPlural(count, 'projects')
}

export function formatWishesCountUk(count: number): string {
  return formatPlural(count, 'wishes')
}

export function formatGoalsCountUk(count: number): string {
  return formatPlural(count, 'goals')
}

export function formatStagesCountUk(count: number): string {
  return formatPlural(count, 'stages')
}

export function formatTasksCountUk(count: number): string {
  return formatPlural(count, 'tasks')
}

export function formatAssessmentsCountUk(count: number): string {
  return formatPlural(count, 'assessments')
}

export function isIsoDateOverdue(iso: string | null | undefined, today: string): boolean {
  return Boolean(iso && iso < today)
}
