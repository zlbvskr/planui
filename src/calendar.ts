import { Temporal } from '@js-temporal/polyfill'
import { formatDateIntl, formatNumericDate, weekStartForDate, type Locale } from './i18n'
import type { WeekStartPreference } from './settings/preferences'

export { Temporal }
export const today = () => Temporal.Now.plainDateISO()
export const dateLabel = (date: Temporal.PlainDate, locale?: Locale) =>
  formatDateIntl(date, { day: 'numeric', month: 'long' }, locale)
export const daySlashLabel = (date: Temporal.PlainDate) =>
  formatNumericDate(date, { withYear: false })
export const headerDateLabel = (date: Temporal.PlainDate, locale?: Locale) =>
  `${dateLabel(date, locale)}, ${formatDateIntl(date, { weekday: 'short' }, locale)}`
export const fullDateLabel = (date: Temporal.PlainDate, locale?: Locale) =>
  formatDateIntl(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }, locale)
export function weekDates(
  date: Temporal.PlainDate,
  locale?: Locale,
  weekStart?: WeekStartPreference,
) {
  const start = weekStartForDate(date, locale, weekStart)
  return Array.from({ length: 7 }, (_, index) => start.add({ days: index }))
}
