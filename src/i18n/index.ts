import { useSyncExternalStore } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import { migrateLocalItem, writeLocalItem } from '../data/web-storage'
import {
  formatClockTime,
  formatCurrencyAmount,
  formatNumericDate,
  getCurrencyPreference,
  getCurrencySymbol,
  getTimeFormatPreference,
  getWeekStartPreference,
  weekStartToIsoDay,
  type CurrencyCode,
  type TimeFormatPreference,
  type WeekStartPreference,
} from '../settings/preferences'
import type { I18nParams, Locale } from './types'
import { uk, type TranslationKey } from './uk'
import { en } from './en'

export type { Locale, I18nParams, TranslationKey }
export { formatNumericDate }

const LOCALE_CACHE_KEY = 'planui:ui.locale.v1'

const dictionaries: Record<Locale, Record<TranslationKey, string>> = { uk, en }

export function isLocale(value: unknown): value is Locale {
  return value === 'uk' || value === 'en'
}

export function resolveDefaultLocale(): Locale {
  const cached = migrateLocalItem(LOCALE_CACHE_KEY, ['planner.ui.locale.v1'])
  if (isLocale(cached)) return cached
  if (typeof navigator !== 'undefined') {
    const langs = Array.isArray(navigator.languages) && navigator.languages.length > 0
      ? navigator.languages
      : [navigator.language]
    const primary = (langs[0] ?? '').toLowerCase()
    if (primary.startsWith('uk')) return 'uk'
  }
  return 'en'
}

let currentLocale: Locale = resolveDefaultLocale()
const listeners = new Set<() => void>()

export function getLocale(): Locale {
  return currentLocale
}

export function getIntlLocale(locale: Locale = currentLocale): string {
  return locale === 'uk' ? 'uk-UA' : 'en-US'
}

export function syncDocumentLocale(locale: Locale = currentLocale): void {
  if (typeof document === 'undefined') return
  const title = t('app.title', undefined, locale)
  const description = t('app.description', undefined, locale)
  document.documentElement.lang = locale
  document.title = title
  const desc = document.querySelector('meta[name="description"]')
  if (desc) desc.setAttribute('content', description)
  const ogTitle = document.querySelector('meta[property="og:title"]')
  if (ogTitle) ogTitle.setAttribute('content', title)
  const ogDesc = document.querySelector('meta[property="og:description"]')
  if (ogDesc) ogDesc.setAttribute('content', description)
  const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]')
  if (appleTitle) appleTitle.setAttribute('content', title)
}

export function setLocale(next: Locale, options?: { persistCache?: boolean }): void {
  const shouldPersist = options?.persistCache ?? true
  if (shouldPersist) {
    writeLocalItem(LOCALE_CACHE_KEY, next)
  }
  if (next === currentLocale) {
    syncDocumentLocale(next)
    return
  }
  currentLocale = next
  syncDocumentLocale(next)
  for (const listener of [...listeners]) {
    listener()
  }
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useLocale(): Locale {
  return useSyncExternalStore(subscribeLocale, getLocale, getLocale)
}

function interpolate(template: string, params?: I18nParams): string {
  if (!params) return template
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
    const val = params[name]
    return val === undefined ? match : String(val)
  })
}

export function t(key: TranslationKey, params?: I18nParams, locale: Locale = currentLocale): string {
  const primary = dictionaries[locale][key]
  if (typeof primary === 'string' && primary.length > 0) {
    return interpolate(primary, params)
  }
  const fallbackLocale: Locale = locale === 'uk' ? 'en' : 'uk'
  const fallback = dictionaries[fallbackLocale][key]
  if (typeof fallback === 'string' && fallback.length > 0) {
    if (import.meta.env?.DEV) {
      console.warn(`[i18n] Missing "${key}" in "${locale}", falling back to "${fallbackLocale}"`)
    }
    return interpolate(fallback, params)
  }
  if (import.meta.env?.DEV) {
    console.warn(`[i18n] Missing translation key "${key}"`)
  }
  return key
}

export type PluralDomain = 'projects' | 'wishes' | 'goals' | 'stages' | 'tasks' | 'assessments' | 'days' | 'tracks' | 'levels' | 'topics' | 'questions'

const pluralRulesCache = new Map<string, Intl.PluralRules>()

function getPluralRules(locale: Locale): Intl.PluralRules {
  const tag = getIntlLocale(locale)
  let pr = pluralRulesCache.get(tag)
  if (!pr) {
    pr = new Intl.PluralRules(tag)
    pluralRulesCache.set(tag, pr)
  }
  return pr
}

export function formatPlural(count: number, domain: PluralDomain, locale: Locale = currentLocale): string {
  const category = getPluralRules(locale).select(count)
  const suffix = category === 'one' || category === 'few' || category === 'many' ? category : 'other'
  const key = `plural.${domain}.${suffix}` as TranslationKey
  return t(key, { count: formatNumber(count, undefined, locale) }, locale)
}

export function formatNumber(
  value: number,
  options?: Intl.NumberFormatOptions,
  locale: Locale = currentLocale,
): string {
  return new Intl.NumberFormat(getIntlLocale(locale), options).format(value)
}

function capitalizeFirst(text: string, locale: Locale): string {
  if (!text) return text
  return text.charAt(0).toLocaleUpperCase(getIntlLocale(locale)) + text.slice(1)
}

function toUtcDate(dateOrIso: string | Temporal.PlainDate): Date {
  const d = typeof dateOrIso === 'string' ? Temporal.PlainDate.from(dateOrIso) : dateOrIso
  return new Date(Date.UTC(d.year, d.month - 1, d.day, 12, 0, 0))
}

/**
 * Returns ISO weekday number of the configured first day of the week
 * (1 = Monday, 6 = Saturday, 7 = Sunday).
 */
export function getFirstDayOfWeek(
  _locale: Locale = currentLocale,
  weekStart: WeekStartPreference = getWeekStartPreference(),
): number {
  return weekStartToIsoDay(weekStart)
}

/**
 * Computes the start-of-week PlainDate for any date using the configured first day of week.
 */
export function weekStartForDate(
  date: Temporal.PlainDate,
  locale: Locale = currentLocale,
  weekStart: WeekStartPreference = getWeekStartPreference(),
): Temporal.PlainDate {
  const firstDay = getFirstDayOfWeek(locale, weekStart)
  const offset = (date.dayOfWeek - firstDay + 7) % 7
  return date.subtract({ days: offset })
}

/**
 * Returns 7 localized short weekday labels ordered starting from the configured first day of week.
 */
export function getWeekdayLabels(
  locale: Locale = currentLocale,
  weekStart: WeekStartPreference = getWeekStartPreference(),
): string[] {
  const tag = getIntlLocale(locale)
  const fmt = new Intl.DateTimeFormat(tag, { weekday: 'short', timeZone: 'UTC' })
  // 2026-01-05 is a Monday (dayOfWeek = 1)
  const firstDay = getFirstDayOfWeek(locale, weekStart)
  return Array.from({ length: 7 }, (_, i) => {
    const isoDow = ((firstDay - 1 + i) % 7) + 1 // 1..7
    const utc = new Date(Date.UTC(2026, 0, 4 + isoDow, 12, 0, 0))
    const raw = fmt.format(utc).replace(/\.$/, '')
    return capitalizeFirst(raw, locale)
  })
}

export function getMonthName(
  month: number,
  style: 'long' | 'short' = 'long',
  locale: Locale = currentLocale,
): string {
  const tag = getIntlLocale(locale)
  const fmt = new Intl.DateTimeFormat(tag, { month: style, timeZone: 'UTC' })
  const utc = new Date(Date.UTC(2026, Math.max(0, Math.min(11, month - 1)), 15, 12, 0, 0))
  const raw = fmt.format(utc).replace(/\.$/, '')
  return style === 'long' ? capitalizeFirst(raw, locale) : raw
}

export function formatDateIntl(
  dateOrIso: string | Temporal.PlainDate,
  options: Intl.DateTimeFormatOptions,
  locale: Locale = currentLocale,
): string {
  try {
    return new Intl.DateTimeFormat(getIntlLocale(locale), { ...options, timeZone: 'UTC' }).format(
      toUtcDate(dateOrIso),
    )
  } catch {
    return String(dateOrIso)
  }
}

export function formatShortDate(dateOrIso: string | Temporal.PlainDate, _locale: Locale = currentLocale): string {
  return formatNumericDate(dateOrIso, { withYear: false })
}

export function formatShortDateWithYear(
  dateOrIso: string | Temporal.PlainDate,
  _locale: Locale = currentLocale,
): string {
  return formatNumericDate(dateOrIso, { withYear: true })
}

export function formatInstantDateTime(
  instant: string,
  timeZone?: string,
  _locale: Locale = currentLocale,
  timeFormat: TimeFormatPreference = getTimeFormatPreference(),
): string {
  try {
    const zone = timeZone || Temporal.Now.timeZoneId()
    const zdt = Temporal.Instant.from(instant).toZonedDateTimeISO(zone)
    return `${formatNumericDate(zdt.toPlainDate(), { withYear: true })} · ${formatClockTime(zdt.hour, zdt.minute, timeFormat)}`
  } catch {
    return instant
  }
}

export function formatCurrencyUnit(currency: string = getCurrencyPreference(), _locale: Locale = currentLocale): string {
  return getCurrencySymbol(currency)
}

export function formatCurrencyValue(
  amount: number,
  currency: CurrencyCode | string = getCurrencyPreference(),
  locale: Locale = currentLocale,
): string {
  return formatCurrencyAmount(amount, currency, locale)
}

export function isCurrencyMeasureUnit(unit: string): boolean {
  return unit === 'currency' || unit === 'UAH' || unit === 'грн'
}

export function formatMeasureUnit(
  unit: string,
  locale: Locale = currentLocale,
  currency: CurrencyCode = getCurrencyPreference(),
): string {
  if (isCurrencyMeasureUnit(unit)) return getCurrencySymbol(currency)
  if (unit === 'pcs' || unit === 'од.') return t('unit.pcs', undefined, locale)
  return unit
}

export function formatByteSize(bytes: number | null, locale: Locale = currentLocale): string | null {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return null
  if (bytes < 1024) return `${formatNumber(Math.round(bytes), undefined, locale)} ${t('unit.bytes', undefined, locale)}`
  const kb = bytes / 1024
  if (kb < 1024) {
    return `${formatNumber(kb, { maximumFractionDigits: kb >= 100 ? 0 : 1, minimumFractionDigits: kb >= 100 ? 0 : 1 }, locale)} ${t('unit.kilobytes', undefined, locale)}`
  }
  const mb = kb / 1024
  if (mb < 1024) {
    return `${formatNumber(mb, { maximumFractionDigits: mb >= 100 ? 0 : 1, minimumFractionDigits: mb >= 100 ? 0 : 1 }, locale)} ${t('unit.megabytes', undefined, locale)}`
  }
  const gb = mb / 1024
  return `${formatNumber(gb, { maximumFractionDigits: 1, minimumFractionDigits: 1 }, locale)} ${t('unit.gigabytes', undefined, locale)}`
}
