import type { PlannerDatabase } from './database'
import { eventsInRange, type EventOccurrence } from '../time/events'
import type { ShiftAssignment } from '../domain/types'
import { dayBounds } from '../time/intervals'
import type { Interval } from '../time/intervals'
import { Temporal } from '@js-temporal/polyfill'

export type TimelineItem = Interval & { id: string; taskId?:string; eventId?: string; kind: 'task' | 'shift' | 'event'; title: string; color: string | null; context: string | null }
export type TimelineData = { first: string; last: string; timed: TimelineItem[]; allDay: EventOccurrence[]; shifts: ShiftAssignment[]; dayMarks: ShiftAssignment[] }
const key = (instant: string) => Temporal.Instant.from(instant).toString({ fractionalSecondDigits: 9 })
export async function readTimeline(db: PlannerDatabase, first: string, last: string, zone: string): Promise<TimelineData> {
  const start = key(dayBounds(first, zone).startInstant), end = key(dayBounds(last, zone).endInstant)
  return db.transaction('r', ['tasks','taskPlacements','shifts','events','projects','stages','folders'], async () => {
    // End-index includes long intervals that begin before the visible range.
    const [placements, rangeShifts, dayMarks, datedEvents] = await Promise.all([
      db.entity('taskPlacements').where('endInstant').above(start).filter(p => p.startInstant < end && p.endedAt === null).toArray(),
      db.entity('shifts').where('endInstant').above(start).filter(s => s.startInstant < end && s.kind !== 'dayMark').toArray(),
      db.entity('shifts').where('startDate').between(first, last, true, true).filter(s => s.kind === 'dayMark').toArray(),
      db.entity('events').where('date').belowOrEqual(Temporal.PlainDate.from(last).add({ days: 2 }).toString()).toArray(),
    ])
    const events = eventsInRange(datedEvents, first, last, zone)
    const tasks = await db.entity('tasks').bulkGet(placements.map(p => p.taskId))
    const projectIds = [...new Set(tasks.flatMap(t => t?.projectId ? [t.projectId] : []))]
    const stageIds = [...new Set(tasks.flatMap(t => t?.stageId ? [t.stageId] : []))]
    const projects = new Map((await db.entity('projects').bulkGet(projectIds)).flatMap(p => p ? [[p.id,p] as const] : []))
    const stages = new Map((await db.entity('stages').bulkGet(stageIds)).flatMap(s => s ? [[s.id,s] as const] : []))
    const folders = new Map((await db.entity('folders').bulkGet([...new Set([...projects.values()].flatMap(p => p.folderId ? [p.folderId] : []))])).flatMap(f => f ? [[f.id,f] as const] : []))
    const timed: TimelineItem[] = placements.flatMap((p,i) => {
      const task = tasks[i]
      if (!task || task.completedAt) return []
      const project = task.projectId ? projects.get(task.projectId) : undefined
      const stage = task.stageId ? stages.get(task.stageId) : undefined
      return [{ id:p.id, taskId:task.id, kind:'task', title:task.title, color:project?.folderId ? folders.get(project.folderId)?.color ?? null : null, context: [project?.title,stage?.title].filter(Boolean).join(' · ') || null, startInstant:p.startInstant, endInstant:p.endInstant, timeZone:p.timeZone }]
    })
    for (const s of rangeShifts) timed.push({ ...s, kind:'shift', title:s.label, context:null })
    for (const e of events) if (e.timing.kind === 'timed') timed.push({ id:e.occurrenceId,eventId:e.id,kind:'event',title:e.title,color:e.color,context:null,timeZone:e.timeZone,startInstant:e.timing.startInstant,endInstant:e.timing.endInstant })
    return { first,last,timed,allDay:events.filter(e => e.timing.kind === 'allDay'),shifts:rangeShifts,dayMarks }
  })
}
export function readShiftsInDateRange(db: PlannerDatabase, startDate: string, endDate: string) {
  return db.entity('shifts').where('startDate').between(startDate, endDate, true, true).toArray()
}
