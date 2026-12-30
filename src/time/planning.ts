import { Temporal } from '@js-temporal/polyfill'
import { resolveLocal } from './intervals'
import type { DSTChoice, Interval } from './intervals'
import { t } from '../i18n'

export function planningInterval(date:string,time:string,minutes:number,zone:string,choice:DSTChoice='reject'): Interval {
  if (!Number.isSafeInteger(minutes) || minutes <= 0) throw new RangeError(t('time.positiveDuration'))
  const startInstant = resolveLocal(date,time,zone,choice)
  return {startInstant,endInstant:Temporal.Instant.from(startInstant).add({minutes}).toString(),timeZone:zone}
}
/** Snap along elapsed time from midnight. A fold retains its actual occurrence. */
export function snapInstant(instant:string,step:number,zone:string) {
  if (!Number.isInteger(step) || step < 1 || step > 60) throw new RangeError(t('time.stepRange'))
  const value = Temporal.Instant.from(instant).toZonedDateTimeISO(zone)
  const start = value.startOfDay().toInstant()
  const minutes = Number(value.epochNanoseconds-start.epochNanoseconds)/60e9
  return start.add({minutes:Math.round(minutes/step)*step}).toString()
}
export function localPlanningInput(instant:string,zone:string) {
  const value = Temporal.Instant.from(instant).toZonedDateTimeISO(zone)
  const date = value.toPlainDate().toString(), time = value.toPlainTime().toString({smallestUnit:'minute'})
  const choice: DSTChoice = resolveLocal(date,time,zone,'earlier') === Temporal.Instant.from(instant).toString() ? 'earlier' : 'later'
  return {date,time,choice}
}
