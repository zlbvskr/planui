import { z } from 'zod'
import { EventSchema, DateOnly } from '../domain/schemas'
import type { Inputs, Event } from '../domain/types'
import { dayBounds, instantCompare, resolveLocal } from './intervals'
import type { DSTChoice } from './intervals'
import { localPlanningInput } from './planning'
import { t } from '../i18n'

export type EventDraft = { title:string;date:string;color:string;allDay:boolean;start:string;end:string;endOfDay:boolean;startChoice:DSTChoice;endChoice:DSTChoice }
const eventFields=z.strictObject({title:EventSchema.shape.title,date:EventSchema.shape.date,timeZone:EventSchema.shape.timeZone,color:EventSchema.shape.color,timing:EventSchema.shape.timing})
export function eventInput(draft:EventDraft,zone:string): Inputs['events'] {
  DateOnly.parse(draft.date)
  if(draft.allDay)return eventFields.parse({title:draft.title,date:draft.date,timeZone:zone,color:draft.color,timing:{kind:'allDay'}})
  const startInstant=resolveLocal(draft.date,draft.start,zone,draft.startChoice)
  const endInstant=draft.endOfDay?dayBounds(draft.date,zone).endInstant:resolveLocal(draft.date,draft.end,zone,draft.endChoice)
  if(instantCompare(startInstant,endInstant)>=0)throw new RangeError(t('time.eventEndAfterStart'))
  return eventFields.parse({title:draft.title,date:draft.date,timeZone:zone,color:draft.color,timing:{kind:'timed',startInstant,endInstant}})
}
export function eventDraft(event:Event):EventDraft {
  if(event.timing.kind==='allDay')return {title:event.title,date:event.date,color:event.color,allDay:true,start:'09:00',end:'09:30',endOfDay:false,startChoice:'reject',endChoice:'reject'}
  const start=localPlanningInput(event.timing.startInstant,event.timeZone),end=localPlanningInput(event.timing.endInstant,event.timeZone)
  return {title:event.title,date:event.date,color:event.color,allDay:false,start:start.time,end:end.time,endOfDay:end.date!==event.date,startChoice:start.choice,endChoice:end.choice}
}
