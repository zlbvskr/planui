import test from 'node:test'
import assert from 'node:assert/strict'
import { scheduleOverlaps, scheduleRange } from './overlaps'
import { planningInterval } from './planning'
import { findFreeSlots } from './free-slots'
import { countDayTasks } from '../ready/action-queue'
import { upcomingEvents } from '../data/month'
import { EventSchema } from '../domain/schemas'
import type { TaskView } from '../data/task-board'

const date = '2026-12-24'
const zone = 'Europe/Kyiv'
const slot = (time: string, minutes: number) => planningInterval(date, time, minutes, zone)
const shift = { ...slot('09:00', 540), id: 'shift', kind: 'shift' as const, color: null, title: 'Work', context: null }
const task = { ...slot('08:00', 60), id: 'placement', kind: 'task' as const, color: null, title: 'Prepare', context: null }

test('manual overlaps exclude adjacent intervals and the placement being moved', () => {
  const timeline = { timed: [task, shift], allDay: [] }
  assert.deepEqual(scheduleOverlaps(slot('08:15', 45), timeline, task.id), [])
  const proposed = slot('08:30', 45)
  assert.equal(scheduleOverlaps(proposed, timeline, task.id)[0]?.minutes, 15)
  assert.equal(scheduleOverlaps(proposed, timeline).length, 2)
  const [alternative] = findFreeSlots({ date, zone, step: 15, duration: 45, notBefore: proposed.startInstant, busy: [shift] })
  assert.equal(alternative?.startInstant, slot('18:00', 45).startInstant)
})

test('overnight ranges and counters use the planner zone and an exclusive end', () => {
  assert.equal(scheduleRange(slot('23:30', 30)).last, date)
  assert.equal(scheduleRange(slot('23:30', 45)).last, '2026-12-25')
  const view = { task: { completedAt: null, isReady: true }, placement: slot('23:30', 45) } as TaskView
  const board = { ready: [], all: [view] }
  assert.equal(countDayTasks(board, '2026-12-23', zone), 0)
  assert.equal(countDayTasks(board, '2026-12-25', zone), 1)
  assert.equal(countDayTasks({ ready: [view], all: [] }, date, zone), 1)
})

test('the upcoming badge uses the next occurrence, including all-day conflicts after midnight', () => {
  const event = EventSchema.parse({
    id: crypto.randomUUID(), createdAt: '2026-12-10T11:00Z', updatedAt: '2026-12-10T11:00Z',
    date: '2026-12-18', title: 'Weekly meeting', color: '#555555', timeZone: zone,
    timing: { kind: 'allDay' }, recurrence: { everyWeeks: 1 },
  })
  const allDay = upcomingEvents([event], date, zone)
  assert.equal(allDay[0]?.date, '2026-12-25')
  assert.equal(scheduleOverlaps(slot('23:45', 45), { allDay, timed: [] })[0]?.minutes, 30)
  assert.deepEqual(upcomingEvents([{ ...event, recurrence: null }], date, zone), [])
})

test('offers the last possible earlier start and the first later one, respecting now', () => {
  const options = { date, zone, duration: 75, step: 15, preferred: slot('09:30', 75).startInstant, busy: [shift] }
  const slots = findFreeSlots({ ...options, notBefore: slot('06:00', 1).startInstant })
  assert.deepEqual(slots.map(s => s.startInstant), ['07:45', '18:00', '19:15'].map(h => slot(h, 1).startInstant))
  const later = findFreeSlots({ ...options, notBefore: slot('07:46', 1).startInstant })
  assert.equal(later[0]?.startInstant, slot('18:00', 75).startInstant)
})

test('multiple conflicts retain their full time ranges', () => {
  const meeting = { ...task, kind: 'event' as const, ...slot('17:00', 45) }
  const overlaps = scheduleOverlaps(slot('17:00', 30), { timed: [shift, meeting], allDay: [] })
  assert.equal(overlaps.length, 2)
  assert.equal(overlaps.find(item => item.id === meeting.id)?.endInstant, meeting.endInstant)
})
