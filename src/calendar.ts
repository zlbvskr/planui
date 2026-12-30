import { Temporal } from '@js-temporal/polyfill'
import { formatDateIntl, getLocale, weekStartForDate, type Locale } from './i18n'
import type { WeekStartPreference } from './settings/preferences'

export { Temporal }
export const today = () => Temporal.Now.plainDateISO()
export const dateLabel = (date: Temporal.PlainDate, locale?: Locale) =>
  formatDateIntl(date, { day: 'numeric', month: 'long' }, locale)
export const daySlashLabel = (date: Temporal.PlainDate, locale?: Locale) =>
  formatDateIntl(date, { day: 'numeric', month: 'short' }, locale).replace(/\.$/, '')
export const headerDateLabel = (date: Temporal.PlainDate, locale?: Locale) => {
  const active = locale ?? getLocale()
  if (active === 'en') {
    return formatDateIntl(date, { weekday: 'short', month: 'short', day: 'numeric' }, 'en')
  }
  const dayMonth = formatDateIntl(date, { day: 'numeric', month: 'long' }, active)
  const weekday = formatDateIntl(date, { weekday: 'short' }, active).replace(/\.$/, '')
  return `${dayMonth}, ${weekday}`
}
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
