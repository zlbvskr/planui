import type { Measure } from './types'
import {
  formatCurrencyValue,
  formatMeasureUnit,
  formatNumber,
  getLocale,
  isCurrencyMeasureUnit,
  t,
  type Locale,
} from '../i18n'
import { getCurrencyPreference, type CurrencyCode } from '../settings/preferences'

export function formatMeasureNumber(value: number, locale: Locale = getLocale()): string {
  return formatNumber(value, { maximumFractionDigits: 2 }, locale)
}

export function formatMeasureSummary(
  measure: Measure | null,
  locale: Locale = getLocale(),
  currency: CurrencyCode = getCurrencyPreference(),
): string | null {
  if (!measure) return null
  if (measure.kind === 'boolean') return measure.current ? t('common.yes', undefined, locale) : t('common.no', undefined, locale)
  if (isCurrencyMeasureUnit(measure.unit)) {
    const currentFormatted = formatCurrencyValue(measure.current, currency, locale)
    if (measure.target === null) return currentFormatted
    return `${formatMeasureNumber(measure.current, locale)} / ${formatCurrencyValue(measure.target, currency, locale)}`
  }
  const unit = formatMeasureUnit(measure.unit, locale, currency)
  const current = formatMeasureNumber(measure.current, locale)
  if (measure.target === null) {
    return unit === '%' ? `${current}%` : `${current}\u00A0${unit}`
  }
  const target = formatMeasureNumber(measure.target, locale)
  return unit === '%' ? `${current} / ${target}%` : `${current} / ${target}\u00A0${unit}`
}
