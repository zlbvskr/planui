import type { PlannerDatabase } from './database'
import type { Event } from '../domain/types'
import { Temporal } from '@js-temporal/polyfill'
import { dayBounds } from '../time/intervals'

export type MonthTimedItem = {
  id: string
  kind: 'shift' | 'event'
  startDate?: string
  title: string
  color: string
  startInstant: string
  endInstant: string
  timeZone: string
  preview?: boolean
}
export type MonthData = { allDay: Event[]; timed: MonthTimedItem[] }

export async function readMonth(db:PlannerDatabase,first:string,last:string,zone:string): Promise<MonthData> {
  const start=Temporal.Instant.from(dayBounds(first,zone).startInstant).toString({fractionalSecondDigits:9})
  const end=Temporal.Instant.from(dayBounds(last,zone).endInstant).toString({fractionalSecondDigits:9})
  return db.transaction('r',['events','shifts'],async()=>{
    const [shifts,events]=await Promise.all([
      db.entity('shifts').where('endInstant').above(start).filter(s=>s.startInstant<end).toArray(),
      db.entity('events').where('date').between(Temporal.PlainDate.from(first).subtract({days:2}).toString(),Temporal.PlainDate.from(last).add({days:2}).toString(),true,true).toArray(),
    ])
    return {allDay:events.filter(e=>e.timing.kind==='allDay'&&e.date>=first&&e.date<=last),
      timed:[...shifts.map(s=>({id:s.id,kind:'shift' as const,startDate:s.startDate,title:s.label,color:s.color,startInstant:s.startInstant,endInstant:s.endInstant,timeZone:zone})),
        ...events.flatMap(e=>e.timing.kind==='timed'&&e.timing.startInstant<end&&e.timing.endInstant>start?[{id:e.id,kind:'event' as const,title:e.title,color:e.color,startInstant:e.timing.startInstant,endInstant:e.timing.endInstant,timeZone:zone}]:[])]}
  })
}
export async function readShiftTemplates(db:PlannerDatabase) {
  const templates=await db.entity('shiftTemplates').orderBy('order').toArray()
  return [...templates].sort((a,b)=>a.order-b.order||a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id))
}
export function sortEvents(events:readonly Event[]) {
  return [...events].sort((a,b)=>a.date.localeCompare(b.date)||
    (a.timing.kind==='allDay'?0:1)-(b.timing.kind==='allDay'?0:1)||
    (a.timing.kind==='timed'&&b.timing.kind==='timed'?a.timing.startInstant.localeCompare(b.timing.startInstant):0)||a.id.localeCompare(b.id))
}
export async function readUpcoming(db:PlannerDatabase,today:string){return sortEvents(await db.entity('events').where('date').aboveOrEqual(today).toArray())}
