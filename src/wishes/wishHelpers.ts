import type { Wish } from '../domain/types'
import { formatWishesCountUk } from '../domain/ukrainian'
import { formatWishPrice, wishSavingsProgress } from '../domain/wishes'
import { DS_ACCENTS } from '../ds/tokens'
import { formatNumber, getLocale, t } from '../i18n'
import { getCurrencyPreference } from '../settings/preferences'

export function pluralWishes(count: number): string {
  return formatWishesCountUk(count)
}

function formatAmountOnly(amount: string): string {
  const num = Number(amount)
  if (!Number.isFinite(num)) return amount
  const hasFrac = amount.includes('.')
  return formatNumber(num, hasFrac ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : undefined)
}

export function formatWishMeta(wish: Wish): string | undefined {
  const locale = getLocale()
  const currency = getCurrencyPreference()
  if (wish.saved && wish.price) {
    const savedAmt = formatAmountOnly(wish.saved.amount)
    const targetFormatted = formatWishPrice(wish.price, locale, currency)
    if (targetFormatted) {
      return t('wishes.savedOfTargetFormatted', { saved: savedAmt, target: targetFormatted }, locale)
    }
  }
  if (wish.saved) {
    const formatted = formatWishPrice(wish.saved, locale, currency)
    return formatted ? t('wishes.savedAmount', { amount: formatted }, locale) : undefined
  }
  if (wish.price) {
    const formatted = formatWishPrice(wish.price, locale, currency)
    return formatted ?? undefined
  }
  return undefined
}

export function wishProgressPercent(wish: Wish): number | null {
  const savings = wishSavingsProgress(wish.price, wish.saved)
  if (savings.ratio === null) return null
  return Math.round(savings.ratio * 100)
}

export function wishFolderDotColor(index: number): string {
  return DS_ACCENTS[index % DS_ACCENTS.length]!.hex
}
