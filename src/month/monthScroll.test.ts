import test from 'node:test'
import assert from 'node:assert/strict'
import type { MonthData } from '../data/month'
import { resolveLocal } from '../time/intervals'
import { buildMonthDayEntries, selectMonthCellEvents, splitMonthDayEntries } from './monthScroll'

const ZONE = 'Europe/Kyiv'

test('buildMonthDayEntries orders shifts, then all-day events, then timed events with startTimeLabel', () => {
  const data: MonthData = {
    allDay: [
      {
        id: 'ev-allday',
        title: 'День народження',
        date: '2026-12-15',
        timeZone: ZONE,
        color: '#3B82F6',
        timing: { kind: 'allDay' },
        recurrence: null,
        measure: null,
        order: 0,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
        schemaVersion: 1,
      },
    ],
    timed: [
      {
        id: 'ev-timed:2026-12-15',
        eventId: 'ev-timed',
        kind: 'event',
        title: 'Корекція',
        color: '#3B82F6',
        startInstant: resolveLocal('2026-12-15', '12:00', ZONE),
        endInstant: resolveLocal('2026-12-15', '12:30', ZONE),
        timeZone: ZONE,
      },
      {
        id: 'sh-1',
        kind: 'shift',
        startDate: '2026-12-15',
        title: 'Денна',
        color: '#15803D',
        startInstant: resolveLocal('2026-12-15', '09:00', ZONE),
        endInstant: resolveLocal('2026-12-15', '18:00', ZONE),
        timeZone: ZONE,
      },
    ],
  }

  const byDate = buildMonthDayEntries(data, '2026-12-01', '2026-12-31', ZONE, '24h')
  const entries = byDate.get('2026-12-15') ?? []
  assert.deepEqual(
    entries.map(e => e.kind),
    ['shift', 'allDay', 'event'],
  )

  const { shifts, events } = splitMonthDayEntries(entries)
  assert.equal(shifts.length, 1)
  assert.equal(shifts[0]?.hoursLabel, '09-18')
  assert.equal(events.length, 2)
  assert.equal(events[0]?.title, 'День народження')
  assert.equal(events[0]?.startTimeLabel, undefined)
  assert.equal(events[1]?.title, 'Корекція')
  assert.equal(events[1]?.id, 'ev-timed')
  assert.equal(events[1]?.startTimeLabel, '12:00')
})

test('selectMonthCellEvents caps visible chips based on shift count without losing titles', () => {
  const makeEvent = (n: number) => ({
    id: `e${n}`,
    key: `e${n}`,
    kind: 'event' as const,
    title: `Event ${n}`,
    color: '#3B82F6',
    sortKey: `2:${n}`,
  })
  const four = [1, 2, 3, 4].map(makeEvent)

  assert.deepEqual(selectMonthCellEvents(four.slice(0, 3), 0), {
    visible: four.slice(0, 3),
    overflowCount: 0,
  })
  assert.deepEqual(selectMonthCellEvents(four, 0), {
    visible: four.slice(0, 2),
    overflowCount: 2,
  })
  assert.deepEqual(selectMonthCellEvents(four.slice(0, 2), 1), {
    visible: four.slice(0, 2),
    overflowCount: 0,
  })
  assert.deepEqual(selectMonthCellEvents(four.slice(0, 3), 1), {
    visible: four.slice(0, 1),
    overflowCount: 2,
  })
  assert.deepEqual(selectMonthCellEvents(four.slice(0, 1), 2), {
    visible: four.slice(0, 1),
    overflowCount: 0,
  })
  assert.deepEqual(selectMonthCellEvents(four.slice(0, 3), 2), {
    visible: four.slice(0, 1),
    overflowCount: 2,
  })
})
