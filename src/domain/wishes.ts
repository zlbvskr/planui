import type { Wish, WishFolder } from './types'
import { formatCurrencyUnit, formatCurrencyValue, getIntlLocale, getLocale, t, type Locale } from '../i18n'
import { getCurrencyPreference, isCurrencyCode } from '../settings/preferences'

export const DEFAULT_WISH_CURRENCY = 'UAH'

export type WishPrice = NonNullable<Wish['price']>

const CURRENCY_CODE_RE = /^[A-Z]{3}$/
const CANONICAL_DECIMAL_RE = /^\d+(?:\.\d+)?$/

/**
 * Parses a decimal money string without IEEE-754 float arithmetic.
 * Empty input returns null (distinct from explicit zero "0").
 */
export function parseWishPriceInput(amountRaw: string, currencyRaw: string): Wish['price'] {
  const cleaned = amountRaw.trim().replace(/[\s\u00A0']/g, '')
  if (!cleaned) return null

  if (cleaned.startsWith('-')) {
    throw new RangeError(t('wishes.errorNegativePrice'))
  }

  const normalized = cleaned.replace(',', '.')
  if (!CANONICAL_DECIMAL_RE.test(normalized)) {
    throw new RangeError(t('wishes.errorInvalidAmount'))
  }

  const [rawInt, rawFrac = ''] = normalized.split('.')
  if (rawFrac.length > 2) {
    throw new RangeError(t('wishes.errorTooManyDecimals'))
  }

  const trimmedInt = rawInt!.replace(/^0+(?=\d)/, '') || '0'
  const trimmedFrac = rawFrac.replace(/0+$/, '')

  const amount = trimmedFrac.length === 0 ? trimmedInt : `${trimmedInt}.${rawFrac.padEnd(2, '0')}`

  const currency = currencyRaw.trim().toUpperCase()
  if (!CURRENCY_CODE_RE.test(currency)) {
    throw new RangeError(t('wishes.errorInvalidCurrency'))
  }

  return { amount, currency }
}

function formatBigIntDecimal(intPart: string, fracPart?: string, locale: Locale = getLocale()): string {
  const parts = new Intl.NumberFormat(getIntlLocale(locale)).formatToParts(1234.5)
  const groupSep = parts.find(p => p.type === 'group')?.value ?? '\u00A0'
  const decSep = parts.find(p => p.type === 'decimal')?.value ?? '.'
  const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, groupSep)
  return fracPart ? `${groupedInt}${decSep}${fracPart.padEnd(2, '0')}` : groupedInt
}

export function formatWishCurrencyUnit(currency: string = getCurrencyPreference()): string {
  return formatCurrencyUnit(currency)
}

export function formatWishPrice(
  price: Wish['price'],
  locale: Locale = getLocale(),
): string | null {
  if (!price) return null
  const activeCurrency = price.currency
  const numeric = Number(price.amount)
  if (isCurrencyCode(activeCurrency) && Number.isSafeInteger(Math.trunc(numeric)) && Math.abs(numeric) <= 1e13) {
    return formatCurrencyValue(numeric, activeCurrency, locale)
  }
  const [intPart = '0', fracPart] = price.amount.split('.')
  const formatted = formatBigIntDecimal(intPart, fracPart, locale)
  return `${formatted}\u00A0${formatWishCurrencyUnit(activeCurrency)}`
}

export function wishPriceToInput(price: Wish['price']): string {
  if (!price) return ''
  const [intPart = '0', fracPart] = price.amount.split('.')
  const decSep =
    new Intl.NumberFormat(getIntlLocale()).formatToParts(1.5).find(p => p.type === 'decimal')?.value ?? '.'
  return fracPart ? `${intPart}${decSep}${fracPart.padEnd(2, '0')}` : intPart
}

export function toMinorUnits(amount: string): bigint {
  const [intPart = '0', fracPart = ''] = amount.split('.')
  return BigInt(intPart) * 100n + BigInt(fracPart.padEnd(2, '0').slice(0, 2))
}

export function fromMinorUnits(minor: bigint): string {
  const safe = minor < 0n ? 0n : minor
  const intPart = safe / 100n
  const fracPart = safe % 100n
  if (fracPart === 0n) return intPart.toString()
  return `${intPart.toString()}.${fracPart.toString().padStart(2, '0')}`
}

export type WishSavingsProgress = {
  ratio: number | null
  percent: number | null
  remaining: WishPrice | null
  reached: boolean
}

export function wishSavingsProgress(price: Wish['price'], saved: Wish['saved']): WishSavingsProgress {
  if (!saved) {
    return { ratio: null, percent: null, remaining: null, reached: false }
  }
  if (!price || price.currency !== saved.currency) {
    return { ratio: null, percent: null, remaining: null, reached: false }
  }
  const targetMinor = toMinorUnits(price.amount)
  const savedMinor = toMinorUnits(saved.amount)
  if (targetMinor === 0n) {
    return {
      ratio: 1,
      percent: 100,
      remaining: { amount: '0', currency: price.currency },
      reached: true,
    }
  }
  const scaled = Number((savedMinor * 10000n) / targetMinor) / 10000
  const ratio = Math.max(0, Math.min(1, scaled))
  const percent = Math.round(Number((savedMinor * 1000n) / targetMinor) / 10)
  const reached = savedMinor >= targetMinor
  const remainingMinor = reached ? 0n : targetMinor - savedMinor
  return {
    ratio,
    percent,
    remaining: { amount: fromMinorUnits(remainingMinor), currency: price.currency },
    reached,
  }
}

export function wishFolderPath(folders: ReadonlyMap<string, WishFolder>, id: string | null): WishFolder[] {
  const path: WishFolder[] = []
  const seen = new Set<string>()
  while (id) {
    if (seen.has(id)) throw new Error(t('wishes.folderCycle'))
    const folder = folders.get(id)
    if (!folder) break
    path.push(folder)
    seen.add(id)
    id = folder.parentFolderId
  }
  return path.reverse()
}

export function wishFolderTotals(wishes: readonly Wish[], folders: ReadonlyMap<string, WishFolder>) {
  const totals = new Map<string, Map<string, bigint>>()
  for (const wish of wishes) {
    if (wish.purchasedAt || !wish.price) continue
    const { currency, amount } = wish.price
    const value = toMinorUnits(amount)
    for (const folder of wishFolderPath(folders, wish.wishFolderId)) {
      const total = totals.get(folder.id) ?? new Map<string, bigint>()
      total.set(currency, (total.get(currency) ?? 0n) + value)
      totals.set(folder.id, total)
    }
  }
  return totals
}

export function sortWishFolders(folders: readonly WishFolder[]): WishFolder[] {
  return [...folders].sort(
    (a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  )
}

export function sortWishes(wishes: readonly Wish[]): Wish[] {
  return [...wishes].sort(
    (a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  )
}

export function wishCountsByFolder(wishes: readonly Wish[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const wish of wishes) {
    if (wish.purchasedAt || !wish.wishFolderId) continue
    counts.set(wish.wishFolderId, (counts.get(wish.wishFolderId) ?? 0) + 1)
  }
  return counts
}
