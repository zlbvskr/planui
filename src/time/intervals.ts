import { Temporal } from '@js-temporal/polyfill'
import { t } from '../i18n'

export type Interval = { startInstant: string; endInstant: string; timeZone: string }
export type DSTChoice = 'reject' | 'earlier' | 'later'
export function isTimeZone(value: string): boolean {
  if (/^[+-]/.test(value)) return false
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return true } catch { return false }
}
export function resolveLocal(date: string, time: string, timeZone: string, choice: DSTChoice = 'reject'): string {
  if (!isTimeZone(timeZone)) throw new RangeError(t('time.unknownTimeZone'))
  const local = Temporal.PlainDateTime.from(`${date}T${time}`)
  const early = local.toZonedDateTime(timeZone, { disambiguation: 'earlier' })
  const late = local.toZonedDateTime(timeZone, { disambiguation: 'later' })
  if (!early.toPlainDateTime().equals(local) || !late.toPlainDateTime().equals(local)) throw new RangeError(t('time.nonExistentLocalTime'))
  if (choice === 'reject' && early.epochNanoseconds !== late.epochNanoseconds) throw new RangeError(t('time.chooseOccurrence'))
  return (choice === 'later' ? late : early).toInstant().toString()
}
export function dayBounds(date: string, timeZone: string): Interval {
  const plain = Temporal.PlainDate.from(date)
  const start = plain.toZonedDateTime(timeZone)
  if (!start.toPlainDate().equals(plain)) throw new RangeError(t('time.nonExistentDate'))
  return { startInstant: start.toInstant().toString(), endInstant: plain.add({ days: 1 }).toZonedDateTime(timeZone).toInstant().toString(), timeZone }
}
export const instantCompare = (a: string, b: string) => Temporal.Instant.compare(a, b)
export const localDate = (instant: string, zone: string) => Temporal.Instant.from(instant).toZonedDateTimeISO(zone).toPlainDate().toString()
export const durationMinutes = (interval: Interval) => Number(Temporal.Instant.from(interval.endInstant).epochNanoseconds - Temporal.Instant.from(interval.startInstant).epochNanoseconds) / 60e9
export const now = () => Temporal.Now.instant().toString()
export const deviceTimeZone = () => Temporal.Now.timeZoneId()
