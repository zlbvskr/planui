import type { PlannerDatabase } from './database'
import { eventsInRange, nextEventOccurrence, type EventOccurrence } from '../time/events'
import type { Event } from '../domain/types'
import { Temporal } from '@js-temporal/polyfill'
import { dayBounds } from '../time/intervals'
import { buildMissionGraph, type MissionDataset } from '../domain/mission-graph'

export type MonthTimedItem = {
  id: string
  eventId?: string
  kind: 'shift' | 'dayMark' | 'event'
  startDate?: string
  title: string
  color: string
  startInstant: string
  endInstant: string
  timeZone: string
  preview?: boolean
}
export type MonthData = { allDay: Event[]; timed: MonthTimedItem[] }

export type MissionCalendarMarker = { id: string; title: string; kind: 'unlock' | 'followUp' }

export function buildMissionCalendarMarkers(dataset: MissionDataset, today: string) {
  const graph = buildMissionGraph(dataset, today)
  const markers = new Map<string, MissionCalendarMarker[]>()
  const add = (date: string | null | undefined, kind: MissionCalendarMarker['kind'], item: { id: string; title: string }) => {
    if (!date) return
    const entries = markers.get(date) ?? []
    entries.push({ id: item.id, title: item.title, kind })
    markers.set(date, entries)
  }
  for (const task of dataset.tasks) {
    if (graph.task(task.id).state !== 'waiting') continue
    add(task.unlockAt, 'unlock', task)
    add(task.followUpAt, 'followUp', task)
  }
  for (const project of dataset.projects) {
    if (graph.project(project.id).state === 'waiting') add(project.unlockAt, 'unlock', project)
  }
  for (const stage of dataset.stages) {
    if (graph.stage(stage.id).state === 'waiting') add(stage.unlockAt, 'unlock', stage)
  }
  for (const wish of dataset.wishes) {
    if (graph.wish(wish.id).state === 'waiting') add(wish.unlockAt, 'unlock', wish)
  }
  for (const entries of markers.values()) entries.sort((a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
  return markers
}

export function readMissionCalendar(db: PlannerDatabase, today: string) {
  return db.transaction('r', ['projects', 'stages', 'tasks', 'wishes', 'goals'], async () => {
    const [projects, stages, tasks, wishes, goals] = await Promise.all([
      db.entity('projects').toArray(), db.entity('stages').toArray(), db.entity('tasks').toArray(),
      db.entity('wishes').toArray(), db.entity('goals').toArray(),
    ])
    return buildMissionCalendarMarkers({ projects, stages, tasks, wishes, goals }, today)
  })
}

export async function readMonth(db:PlannerDatabase,first:string,last:string,zone:string): Promise<MonthData> {
  const start=Temporal.Instant.from(dayBounds(first,zone).startInstant).toString({fractionalSecondDigits:9})
  const end=Temporal.Instant.from(dayBounds(last,zone).endInstant).toString({fractionalSecondDigits:9})
  return db.transaction('r',['events','shifts'],async()=>{
    const [rangeShifts,dayMarks,events]=await Promise.all([
      db.entity('shifts').where('endInstant').above(start).filter(s=>s.startInstant<end && s.kind !== 'dayMark').toArray(),
      db.entity('shifts').where('startDate').between(first,last,true,true).filter(s=>s.kind === 'dayMark').toArray(),
      db.entity('events').where('date').belowOrEqual(Temporal.PlainDate.from(last).add({days:2}).toString()).toArray(),
    ])
    const occurrences = eventsInRange(events, first, last, zone)
    return {allDay:occurrences.filter(e=>e.timing.kind==='allDay'),
      timed:[
        ...rangeShifts.map(s=>({id:s.id,kind:'shift' as const,startDate:s.startDate,title:s.label,color:s.color,startInstant:s.startInstant,endInstant:s.endInstant,timeZone:zone})),
        ...dayMarks.map(s=>({id:s.id,kind:'dayMark' as const,startDate:s.startDate,title:s.label,color:s.color,startInstant:s.startInstant,endInstant:s.endInstant,timeZone:s.timeZone})),
        ...occurrences.flatMap(e=>e.timing.kind==='timed'?[{id:e.occurrenceId,eventId:e.id,kind:'event' as const,title:e.title,color:e.color,startInstant:e.timing.startInstant,endInstant:e.timing.endInstant,timeZone:e.timeZone}]:[]),
      ]}
  })
}
export async function readShiftTemplates(db:PlannerDatabase) {
  const templates=await db.entity('shiftTemplates').orderBy('order').toArray()
  return [...templates].sort((a,b)=>a.order-b.order||a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id))
}
export function sortEvents<T extends Event>(events:readonly T[]) {
  return [...events].sort((a,b)=>a.date.localeCompare(b.date)||
    (a.timing.kind==='allDay'?0:1)-(b.timing.kind==='allDay'?0:1)||
    (a.timing.kind==='timed'&&b.timing.kind==='timed'?a.timing.startInstant.localeCompare(b.timing.startInstant):0)||a.id.localeCompare(b.id))
}
export async function readUpcoming(db: PlannerDatabase, today: string, zone: string) {
  return upcomingEvents(await db.entity('events').toArray(), today, zone)
}

export function upcomingEvents(events: readonly Event[], today: string, zone: string) {
  return sortEvents(events.map(event => nextEventOccurrence(event, today, zone)).filter((event): event is EventOccurrence => event !== null))
}
