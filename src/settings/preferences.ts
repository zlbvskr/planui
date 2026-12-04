import { useSyncExternalStore } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import { migrateLocalItem, writeLocalItem } from '../data/web-storage'
import type { Locale } from '../i18n/types'

export type ThemePreference = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'
export type WeekStartPreference = 'monday' | 'sunday' | 'saturday'
export type TimeFormatPreference = '24h' | '12h'
export type CurrencyCode = 'UAH' | 'USD' | 'EUR' | 'GBP' | 'PLN'

export interface UserPreferences {
  theme: ThemePreference
  weekStart: WeekStartPreference
  timeFormat: TimeFormatPreference
  currency: CurrencyCode
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  theme: 'system',
  weekStart: 'monday',
  timeFormat: '24h',
  currency: 'UAH',
}

export const THEME_CACHE_KEY = 'planui:ui.theme.v1'
export const WEEK_START_CACHE_KEY = 'planui:ui.weekStart.v1'
export const TIME_FORMAT_CACHE_KEY = 'planui:ui.timeFormat.v1'
export const CURRENCY_CACHE_KEY = 'planui:ui.currency.v1'

export const THEME_BG_COLOR: Record<ResolvedTheme, string> = {
  dark: '#000000',
  light: '#F5F5F7',
}

export const CURRENCY_META: Record<CurrencyCode, { code: CurrencyCode; symbol: string; label: string }> = {
  UAH: { code: 'UAH', symbol: '₴', label: '₴ UAH' },
  USD: { code: 'USD', symbol: '$', label: '$ USD' },
  EUR: { code: 'EUR', symbol: '€', label: '€ EUR' },
  GBP: { code: 'GBP', symbol: '£', label: '£ GBP' },
  PLN: { code: 'PLN', symbol: 'zł', label: 'zł PLN' },
}

export const CURRENCY_CODES: readonly CurrencyCode[] = ['UAH', 'USD', 'EUR', 'GBP', 'PLN']

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark'
}

export function isWeekStartPreference(value: unknown): value is WeekStartPreference {
  return value === 'monday' || value === 'sunday' || value === 'saturday'
}

export function isTimeFormatPreference(value: unknown): value is TimeFormatPreference {
  return value === '24h' || value === '12h'
}

export function isCurrencyCode(value: unknown): value is CurrencyCode {
  return value === 'UAH' || value === 'USD' || value === 'EUR' || value === 'GBP' || value === 'PLN'
}

export function weekStartToIsoDay(weekStart: WeekStartPreference): 1 | 6 | 7 {
  if (weekStart === 'sunday') return 7
  if (weekStart === 'saturday') return 6
  return 1
}

export function resolveSystemTheme(): ResolvedTheme {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
  }
  return 'dark'
}

export function resolveTheme(theme: ThemePreference, systemTheme: ResolvedTheme = resolveSystemTheme()): ResolvedTheme {
  if (theme === 'light' || theme === 'dark') return theme
  return systemTheme
}

function loadInitialPreferences(): UserPreferences {
  const rawTheme = migrateLocalItem(THEME_CACHE_KEY, ['planner.ui.theme.v1'])
  const rawWeekStart = migrateLocalItem(WEEK_START_CACHE_KEY, ['planner.ui.weekStart.v1'])
  const rawTimeFormat = migrateLocalItem(TIME_FORMAT_CACHE_KEY, ['planner.ui.timeFormat.v1'])
  const rawCurrency = migrateLocalItem(CURRENCY_CACHE_KEY, ['planner.ui.currency.v1'])
  return {
    theme: isThemePreference(rawTheme) ? rawTheme : DEFAULT_PREFERENCES.theme,
    weekStart: isWeekStartPreference(rawWeekStart) ? rawWeekStart : DEFAULT_PREFERENCES.weekStart,
    timeFormat: isTimeFormatPreference(rawTimeFormat) ? rawTimeFormat : DEFAULT_PREFERENCES.timeFormat,
    currency: isCurrencyCode(rawCurrency) ? rawCurrency : DEFAULT_PREFERENCES.currency,
  }
}

let state: UserPreferences = loadInitialPreferences()
let systemTheme: ResolvedTheme = resolveSystemTheme()
const listeners = new Set<() => void>()

function emit() {
  for (const listener of [...listeners]) {
    listener()
  }
}

export function syncDocumentTheme(resolved: ResolvedTheme = getResolvedTheme()): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.theme = resolved
  root.dataset.timeFormat = state.timeFormat
  root.style.colorScheme = resolved

  const themeColor = THEME_BG_COLOR[resolved]
  let themeMeta = document.querySelector('meta[name="theme-color"]')
  if (!themeMeta && document.head) {
    themeMeta = document.createElement('meta')
    themeMeta.setAttribute('name', 'theme-color')
    document.head.appendChild(themeMeta)
  }
  if (themeMeta) {
    themeMeta.setAttribute('content', themeColor)
  }

  let colorSchemeMeta = document.querySelector('meta[name="color-scheme"]')
  if (!colorSchemeMeta && document.head) {
    colorSchemeMeta = document.createElement('meta')
    colorSchemeMeta.setAttribute('name', 'color-scheme')
    document.head.appendChild(colorSchemeMeta)
  }
  if (colorSchemeMeta) {
    colorSchemeMeta.setAttribute('content', resolved === 'light' ? 'light' : 'dark')
  }

  // In iOS standalone PWA mode: 'default' renders dark status bar icons on light background,
  // 'black-translucent' renders light status bar icons on dark background.
  const appleStatusBar = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
  if (appleStatusBar) {
    appleStatusBar.setAttribute('content', resolved === 'light' ? 'default' : 'black-translucent')
  }
}

let mediaBound = false
function ensureSystemThemeListener(): void {
  if (mediaBound || typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
  mediaBound = true
  const mq = window.matchMedia('(prefers-color-scheme: light)')
  const handleChange = (event: MediaQueryListEvent) => {
    const next: ResolvedTheme = event.matches ? 'light' : 'dark'
    if (next === systemTheme) return
    systemTheme = next
    if (state.theme === 'system') {
      syncDocumentTheme(next)
      emit()
    }
  }
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', handleChange)
  }
}

export function getPreferences(): UserPreferences {
  return state
}

export function getThemePreference(): ThemePreference {
  return state.theme
}

export function getResolvedTheme(): ResolvedTheme {
  return resolveTheme(state.theme, systemTheme)
}

export function getWeekStartPreference(): WeekStartPreference {
  return state.weekStart
}

export function getTimeFormatPreference(): TimeFormatPreference {
  return state.timeFormat
}

export function getCurrencyPreference(): CurrencyCode {
  return state.currency
}

export function setPreferences(
  patch: Partial<UserPreferences>,
  options?: { persistCache?: boolean },
): void {
  const persist = options?.persistCache ?? true
  const next: UserPreferences = {
    theme: patch.theme !== undefined && isThemePreference(patch.theme) ? patch.theme : state.theme,
    weekStart:
      patch.weekStart !== undefined && isWeekStartPreference(patch.weekStart) ? patch.weekStart : state.weekStart,
    timeFormat:
      patch.timeFormat !== undefined && isTimeFormatPreference(patch.timeFormat) ? patch.timeFormat : state.timeFormat,
    currency: patch.currency !== undefined && isCurrencyCode(patch.currency) ? patch.currency : state.currency,
  }

  if (persist) {
    if (patch.theme !== undefined) writeLocalItem(THEME_CACHE_KEY, next.theme)
    if (patch.weekStart !== undefined) writeLocalItem(WEEK_START_CACHE_KEY, next.weekStart)
    if (patch.timeFormat !== undefined) writeLocalItem(TIME_FORMAT_CACHE_KEY, next.timeFormat)
    if (patch.currency !== undefined) writeLocalItem(CURRENCY_CACHE_KEY, next.currency)
  }

  const changed =
    next.theme !== state.theme ||
    next.weekStart !== state.weekStart ||
    next.timeFormat !== state.timeFormat ||
    next.currency !== state.currency

  state = next
  syncDocumentTheme(resolveTheme(state.theme, systemTheme))
  if (changed) emit()
}

export function subscribePreferences(listener: () => void): () => void {
  ensureSystemThemeListener()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function usePreferences(): UserPreferences {
  return useSyncExternalStore(subscribePreferences, getPreferences, getPreferences)
}

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribePreferences, getThemePreference, getThemePreference)
}

export function useResolvedTheme(): ResolvedTheme {
  return useSyncExternalStore(subscribePreferences, getResolvedTheme, getResolvedTheme)
}

export function useWeekStart(): WeekStartPreference {
  return useSyncExternalStore(subscribePreferences, getWeekStartPreference, getWeekStartPreference)
}

export function useTimeFormat(): TimeFormatPreference {
  return useSyncExternalStore(subscribePreferences, getTimeFormatPreference, getTimeFormatPreference)
}

export function useCurrency(): CurrencyCode {
  return useSyncExternalStore(subscribePreferences, getCurrencyPreference, getCurrencyPreference)
}

/**
 * Single canonical numeric date formatter across the entire application.
 * Always outputs `dd.mm` (e.g. `02.12`) or `dd.mm.yyyy` (e.g. `02.12.2026`).
 */
export function formatNumericDate(
  dateOrIso: string | Temporal.PlainDate,
  options?: { withYear?: boolean },
): string {
  try {
    const plain = typeof dateOrIso === 'string' ? Temporal.PlainDate.from(dateOrIso) : dateOrIso
    const dd = String(plain.day).padStart(2, '0')
    const mm = String(plain.month).padStart(2, '0')
    return options?.withYear ? `${dd}.${mm}.${plain.year}` : `${dd}.${mm}`
  } catch {
    return String(dateOrIso)
  }
}

/**
 * Formats hour + minute according to user timeFormat (`24h` -> `09:05`, `12h` -> `9:05 AM`).
 */
export function formatClockTime(
  hour: number,
  minute: number,
  timeFormat: TimeFormatPreference = state.timeFormat,
): string {
  const mm = String(minute).padStart(2, '0')
  if (timeFormat === '12h') {
    const period = hour < 12 ? 'AM' : 'PM'
    const h12 = hour % 12 === 0 ? 12 : hour % 12
    return `${h12}:${mm} ${period}`
  }
  return `${String(hour).padStart(2, '0')}:${mm}`
}

/**
 * Formats an hourly timeline axis tick (`09:00` in 24h, `9 AM` in 12h).
 */
export function formatHourTick(
  hour: number,
  minute = 0,
  timeFormat: TimeFormatPreference = state.timeFormat,
): string {
  if (timeFormat === '12h') {
    const period = hour < 12 ? 'AM' : 'PM'
    const h12 = hour % 12 === 0 ? 12 : hour % 12
    return minute === 0 ? `${h12} ${period}` : `${h12}:${String(minute).padStart(2, '0')} ${period}`
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/**
 * Formats an instant in a given IANA timeZone as clock time (`24h` or `12h`).
 */
export function formatInstantClockTime(
  instant: string,
  timeZone: string,
  timeFormat: TimeFormatPreference = state.timeFormat,
): string {
  const zdt = Temporal.Instant.from(instant).toZonedDateTimeISO(timeZone)
  return formatClockTime(zdt.hour, zdt.minute, timeFormat)
}

/**
 * Compact shift endpoint label for WeekStrip and MonthGrid cells.
 */
export function formatShiftEndpointCompact(
  hour: number,
  minute: number,
  wholeHourOnly: boolean,
  timeFormat: TimeFormatPreference = state.timeFormat,
): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  if (timeFormat === '12h') {
    const suffix = hour < 12 ? 'a' : 'p'
    const h12 = hour % 12 === 0 ? 12 : hour % 12
    return wholeHourOnly || minute === 0 ? `${h12}${suffix}` : `${h12}:${pad(minute)}${suffix}`
  }
  return wholeHourOnly ? pad(hour) : minute === 0 ? String(hour) : `${hour}:${pad(minute)}`
}

/**
 * Formats monetary amounts using Intl.NumberFormat with canonical narrow currency symbols
 * (`₴`, `$`, `€`, `£`, `zł`) across both `uk` and `en` locales.
 */
export function formatCurrencyAmount(
  amount: number,
  currency: CurrencyCode | string = state.currency,
  locale: Locale = 'uk',
): string {
  const resolvedCode: CurrencyCode = isCurrencyCode(currency) ? currency : state.currency
  const intlLocale = locale === 'uk' ? 'uk-UA' : 'en-US'
  const hasFraction = Math.abs(amount - Math.trunc(amount)) > 1e-6
  const formatter = new Intl.NumberFormat(intlLocale, {
    style: 'currency',
    currency: resolvedCode,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  })
  const canonicalSymbol = CURRENCY_META[resolvedCode].symbol
  try {
    return formatter
      .formatToParts(amount)
      .map(part => (part.type === 'currency' ? canonicalSymbol : part.value))
      .join('')
  } catch {
    return formatter.format(amount)
  }
}

export function getCurrencySymbol(currency: CurrencyCode | string = state.currency): string {
  return isCurrencyCode(currency) ? CURRENCY_META[currency].symbol : currency
}

// Ensure initial DOM theme sync happens immediately when imported in a browser context
ensureSystemThemeListener()
syncDocumentTheme()
