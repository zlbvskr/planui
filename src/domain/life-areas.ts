import { t, type Locale } from '../i18n'

const DEFAULT_AREAS = [
  'sleep', 'movement', 'mental', 'learning', 'career', 'finance',
  'family', 'social', 'home', 'creativity', 'leisure',
] as const

export function getDefaultLifeAreas(locale?: Locale): string[] {
  return DEFAULT_AREAS.map(area => t(`lifeArea.${area}`, undefined, locale))
}

// Names are stored in the language used at creation. IDs are random and order is editable.
function areaKey(name: string) {
  return name.trim().toLowerCase().replace(/[’ʼ]/g, "'")
}

export function balanceQuestion(name: string, locale?: Locale): string {
  const key = areaKey(name)
  const area = DEFAULT_AREAS.find(area =>
    areaKey(t(`lifeArea.${area}`, undefined, 'uk')) === key ||
    areaKey(t(`lifeArea.${area}`, undefined, 'en')) === key,
  )
  return area ? t(`balance.prompt.${area}`, undefined, locale) : t('balance.prompt.custom', { name }, locale)
}

export const DEFAULT_LIFE_AREA_COLORS = ['#9A86C0', '#8FA8C8', '#C4B48A', '#8FB89A'] as const

export function defaultLifeAreaColor(order: number): string {
  return DEFAULT_LIFE_AREA_COLORS[Math.floor(order / 3)] ?? '#8FB89A'
}
