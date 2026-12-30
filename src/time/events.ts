import { z } from 'zod'
import { Temporal } from '@js-temporal/polyfill'
import { EventSchema, DateOnly } from '../domain/schemas'
import type { Inputs, Event } from '../domain/types'
import { dayBounds, instantCompare, localDate, resolveLocal } from './intervals'
import type { DSTChoice } from './intervals'
import { localPlanningInput } from './planning'
import { t } from '../i18n'

export type EventDraft = { title:string;date:string;color:string;allDay:boolean;busy?:boolean;start:string;end:string;endDayOffset:0|1;startChoice:DSTChoice;endChoice:DSTChoice; everyWeeks: string; untilDate: string }
export function eventEndDate(date: string, offset: 0 | 1) {
  return Temporal.PlainDate.from(date).add({ days: offset }).toString()
}

const eventFields=z.strictObject({title:EventSchema.shape.title,date:EventSchema.shape.date,timeZone:EventSchema.shape.timeZone,color:EventSchema.shape.color,recurrence:EventSchema.shape.recurrence,timing:EventSchema.shape.timing})
export function eventInput(draft:EventDraft,zone:string): Inputs['events'] {
  DateOnly.parse(draft.date)
  const everyWeeks = Number(draft.everyWeeks)
  if (draft.everyWeeks && (!Number.isSafeInteger(everyWeeks) || everyWeeks < 1)) throw new RangeError(t('event.recurrenceIntervalInvalid'))
  if (draft.everyWeeks && draft.untilDate && draft.untilDate < draft.date) throw new RangeError(t('event.recurrenceEndInvalid'))
  const recurrence = draft.everyWeeks ? {
    everyWeeks, untilDate: draft.untilDate || null,
    startChoice: draft.startChoice === 'later' ? 'later' : 'earlier',
    endChoice: draft.endChoice === 'later' ? 'later' : 'earlier',
  } : null
  if(draft.allDay)return eventFields.parse({title:draft.title,date:draft.date,timeZone:zone,color:draft.color,recurrence,timing:{kind:'allDay', ...(draft.busy === false ? {busy:false} : {})}})
  const startInstant=resolveLocal(draft.date,draft.start,zone,draft.startChoice)
  const endInstant=resolveLocal(eventEndDate(draft.date, draft.endDayOffset),draft.end,zone,draft.endChoice)
  if(instantCompare(startInstant,endInstant)>=0)throw new RangeError(t('time.eventEndAfterStart'))
  return eventFields.parse({title:draft.title,date:draft.date,timeZone:zone,color:draft.color,recurrence,timing:{kind:'timed',startInstant,endInstant,endDayOffset:draft.endDayOffset}})
}
export function eventDraft(event:Event):EventDraft {
  const repeat = { everyWeeks: event.recurrence ? String(event.recurrence.everyWeeks) : '', untilDate: event.recurrence?.untilDate ?? '' }
  if(event.timing.kind==='allDay')return {...repeat,title:event.title,date:event.date,color:event.color,allDay:true,busy:event.timing.busy !== false,start:'09:00',end:'09:30',endDayOffset:0,startChoice:'reject',endChoice:'reject'}
  const start=localPlanningInput(event.timing.startInstant,event.timeZone),end=localPlanningInput(event.timing.endInstant,event.timeZone)
  return {...repeat,title:event.title,date:event.date,color:event.color,allDay:false,start:start.time,end:end.time,endDayOffset:end.date===event.date ? 0 : 1,startChoice:event.recurrence?.startChoice ?? start.choice,endChoice:event.recurrence?.endChoice ?? end.choice}
}

export type EventOccurrence = Event & { occurrenceId: string }

function occurrence(event: Event, date: string, draft?: EventDraft): EventOccurrence | null {
  const occurrenceId = event.recurrence ? event.id + ':' + date : event.id
  if (!draft || date === event.date || event.timing.kind === 'allDay') return { ...event, date, occurrenceId }

  try {
    const startInstant = resolveLocal(date, draft.start, event.timeZone, draft.startChoice)
    const endInstant = resolveLocal(eventEndDate(date, draft.endDayOffset), draft.end, event.timeZone, draft.endChoice)
    if (instantCompare(startInstant, endInstant) >= 0) return null
    return { ...event, date, occurrenceId, timing: { kind: 'timed', startInstant, endInstant, endDayOffset: draft.endDayOffset } }
  } catch {
    // A nonexistent wall time skips this occurrence. Later dates keep the rule's local hours.
    return null
  }
}

function* eventOccurrences(event: Event, first: string, last: string): Generator<EventOccurrence> {
  if (!event.recurrence) {
    if (event.date >= first && event.date <= last) yield { ...event, occurrenceId: event.id }
    return
  }

  const stop = Temporal.PlainDate.from(event.recurrence.untilDate && event.recurrence.untilDate < last ? event.recurrence.untilDate : last)
  const seed = Temporal.PlainDate.from(event.date)
  const finalOffset = seed.until(stop).days
  if (finalOffset < 0) return
  const step = event.recurrence.everyWeeks * 7
  const firstOffset = Math.max(0, seed.until(Temporal.PlainDate.from(first)).days)
  const draft = eventDraft(event)
  const skipped = new Set(event.recurrence.skipped)
  for (let offset = Math.ceil(firstOffset / step) * step; offset <= finalOffset; offset += step) {
    if (skipped.has(offset / step)) continue
    const entry = occurrence(event, seed.add({ days: offset }).toString(), draft)
    if (entry) yield entry
  }
}

export function eventsInRange(events: readonly Event[], first: string, last: string, zone: string): EventOccurrence[] {
  const start = dayBounds(first, zone).startInstant
  const end = dayBounds(last, zone).endInstant
  // Stored event zones can differ from the planner zone by more than one calendar day.
  const candidateFirst = Temporal.PlainDate.from(first).subtract({ days: 4 }).toString()
  const candidateLast = Temporal.PlainDate.from(last).add({ days: 2 }).toString()
  return events.flatMap(event => [...eventOccurrences(event, candidateFirst, candidateLast)]).filter(entry =>
    entry.timing.kind === 'allDay' ? first <= entry.date && entry.date <= last :
      instantCompare(entry.timing.startInstant, end) < 0 && instantCompare(entry.timing.endInstant, start) > 0,
  )
}

export function nextEventOccurrence(event: Event, today: string, zone: string): EventOccurrence | null {
  const start = dayBounds(today, zone).startInstant
  const candidateFirst = Temporal.PlainDate.from(today).subtract({ days: 2 }).toString()
  for (const entry of eventOccurrences(event, candidateFirst, '9999-12-31')) {
    if (entry.timing.kind === 'allDay') {
      if (entry.date >= today) return entry
    } else if (instantCompare(entry.timing.startInstant, start) >= 0) {
      return { ...entry, date: localDate(entry.timing.startInstant, zone), timeZone: zone }
    }
  }
  return null
}
