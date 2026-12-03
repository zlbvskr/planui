import { t, type Locale, type TranslationKey } from '../i18n'

const DEFAULT_LIFE_AREA_KEYS: readonly TranslationKey[] = [
  'lifeArea.sleep',
  'lifeArea.movement',
  'lifeArea.mental',
  'lifeArea.learning',
  'lifeArea.career',
  'lifeArea.finance',
  'lifeArea.family',
  'lifeArea.social',
  'lifeArea.home',
  'lifeArea.creativity',
  'lifeArea.leisure',
]

export function getDefaultLifeAreas(locale?: Locale): string[] {
  return DEFAULT_LIFE_AREA_KEYS.map(key => t(key, undefined, locale))
}

export const DEFAULT_LIFE_AREA_COLORS = ['#9A86C0', '#8FA8C8', '#C4B48A', '#8FB89A'] as const

export function defaultLifeAreaColor(order: number): string {
  return DEFAULT_LIFE_AREA_COLORS[Math.floor(order / 3)] ?? '#8FB89A'
}
