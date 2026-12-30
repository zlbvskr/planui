import type { Wish } from '../domain/types'
import { formatShortDateUk } from '../domain/ukrainian'
import { formatWishPrice, wishSavingsProgress } from '../domain/wishes'
import { DS_ACCENTS } from '../ds/tokens'
import { formatPlural, t, type Locale } from '../i18n'

export function pluralWishes(count: number, locale?: Locale): string {
  return formatPlural(count, 'wishes', locale)
}

export function formatWishMeta(wish: Wish, blockedTitle?: string): string {
  const displayUrgency = wish.urgency === 'seasonal' ? 'flexible' : wish.urgency
  const parts = [t(`wishes.urgency.${displayUrgency}`)]
  const price = formatWishPrice(wish.price)
  const saved = wish.kind !== 'leisure' ? formatWishPrice(wish.saved ?? { amount: '0', currency: wish.currency }) : null
  const remaining = formatWishPrice(wishSavingsProgress(wish.price, wish.saved ?? { amount: '0', currency: wish.currency }).remaining)
  if (price) parts.push(price)
  if (saved) parts.push(t('wishes.savedAmount', { amount: saved }))
  if (remaining && wish.kind !== 'leisure') parts.push(t('wishes.remaining', { amount: remaining }))
  if (wish.deadline) parts.push(t('format.until', { date: formatShortDateUk(wish.deadline) }))
  if (wish.tags.length) parts.push(wish.tags.join(', '))
  if (wish.purchasedAt) parts.push(t(`wishes.done.${wish.kind}`))
  if (blockedTitle && !wish.purchasedAt) parts.push(t('wishes.blockedBy', { title: blockedTitle }))
  return parts.join(' · ')
}

export function wishProgressPercent(wish: Wish): number | null {
  const savings = wishSavingsProgress(wish.price, wish.saved)
  if (savings.ratio === null) return null
  return Math.round(savings.ratio * 100)
}

export function wishFolderDotColor(index: number): string {
  return DS_ACCENTS[index % DS_ACCENTS.length]!.hex
}
