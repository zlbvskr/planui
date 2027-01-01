import test from 'node:test'
import assert from 'node:assert/strict'
import { Temporal } from '@js-temporal/polyfill'
import type { MonthData } from '../data/month'
import { dayBounds, resolveLocal } from '../time/intervals'
import { inspectShiftBatch, previewMonthData, shiftDatesToErase, shiftTemplateInput } from '../time/shifts'
import { MONTH_WEEK_HEIGHT, buildMonthCellShiftVisuals, buildMonthDayEntries, headerMonthForScrollTop, selectMonthCellEvents, splitMonthDayEntries } from './monthScroll'

const ZONE = 'Europe/Kyiv'

test('month header follows the selected date in a week spanning New Year and changes on scroll', () => {
  const monday = Temporal.PlainDate.from('2026-12-21')
  const newYear = Temporal.PlainDate.from('2027-01-01')
  const december = Temporal.PlainDate.from('2026-12-31')
  assert.equal(headerMonthForScrollTop(monday, MONTH_WEEK_HEIGHT, newYear).toString(), '2027-01-01')
  assert.equal(headerMonthForScrollTop(monday, MONTH_WEEK_HEIGHT, december).toString(), '2026-12-01')
  assert.equal(headerMonthForScrollTop(monday, 0, newYear).toString(), '2026-12-01')
  assert.equal(headerMonthForScrollTop(monday, 2 * MONTH_WEEK_HEIGHT, december).toString(), '2027-01-01')
})

test('month header respects a Sunday start on either side of the month boundary', () => {
  const sunday = Temporal.PlainDate.from('2027-01-31')
  assert.equal(headerMonthForScrollTop(sunday, 0, sunday).toString(), '2027-01-01')
  assert.equal(headerMonthForScrollTop(sunday, 0, sunday.add({ days: 6 })).toString(), '2027-02-01')
  assert.equal(headerMonthForScrollTop(sunday, 0, sunday.subtract({ days: 1 })).toString(), '2027-02-01')
})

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

test('the eraser resolves an overnight continuation to its start date and preserves events', () => {
  const startDate = '2026-12-15'
  const nextDay = '2026-12-16'
  const shift = {
    id: 'night', kind: 'shift' as const, title: 'Night', color: '#15803D', timeZone: ZONE, startDate,
    startInstant: resolveLocal(startDate, '20:00', ZONE),
    endInstant: resolveLocal(nextDay, '08:00', ZONE),
  }
  const event = { ...shift, id: 'event', kind: 'event' as const }
  const data: MonthData = { allDay: [], timed: [shift, event] }
  assert.deepEqual(shiftDatesToErase(data, [nextDay], ZONE), [startDate])
  assert.deepEqual(shiftDatesToErase(data, [startDate, nextDay], ZONE), [startDate])
  assert.deepEqual(previewMonthData(data, { kind: 'eraser' }, [nextDay], undefined, ZONE).timed, [event])

  const dayShift = { ...shift, id: 'day', startDate: nextDay,
    startInstant: resolveLocal(nextDay, '09:00', ZONE),
    endInstant: resolveLocal(nextDay, '18:00', ZONE),
  }
  assert.deepEqual(shiftDatesToErase({ ...data, timed: [dayShift, shift] }, [nextDay], ZONE), [nextDay])
  const midnight = { ...shift, endInstant: resolveLocal(nextDay, '00:00', ZONE) }
  assert.deepEqual(shiftDatesToErase({ ...data, timed: [midnight] }, [nextDay], ZONE), [])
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

test('dayMark entries stay pinned to startDate without hours, shift bars, or DST ambiguity', () => {
  const input = shiftTemplateInput({
    kind: 'dayMark',
    label: 'Відпустка',
    startTime: '18:00',
    endTime: '09:00',
    endDayOffset: 1,
    color: '#C4B48A',
  })
  assert.equal(input.kind, 'dayMark')
  assert.equal(input.startTime, '00:00')
  assert.equal(input.endTime, '23:59')
  assert.equal(input.endDayOffset, 0)
  assert.deepEqual(inspectShiftBatch(input, ['2026-10-25'], ZONE), { ok: true, ambiguous: [] })

  const markDate = '2026-12-16'
  const bounds = dayBounds(markDate, ZONE)
  const nightShift = {
    id: 'night',
    kind: 'shift' as const,
    title: 'Нічна',
    color: '#5B46E5',
    timeZone: ZONE,
    startDate: '2026-12-15',
    startInstant: resolveLocal('2026-12-15', '20:00', ZONE),
    endInstant: resolveLocal(markDate, '08:00', ZONE),
  }
  const dayMark = {
    id: 'mark-1',
    kind: 'dayMark' as const,
    title: 'Відпустка',
    color: '#C4B48A',
    timeZone: 'UTC',
    startDate: markDate,
    startInstant: bounds.startInstant,
    endInstant: bounds.endInstant,
  }
  const data: MonthData = { allDay: [], timed: [nightShift, dayMark] }

  const entries = buildMonthDayEntries(data, '2026-12-01', '2026-12-31', ZONE, '24h').get(markDate) ?? []
  const split = splitMonthDayEntries(entries)
  assert.equal(split.dayMarks.length, 1)
  assert.equal(split.dayMarks[0]?.title, 'Відпустка')
  assert.equal(split.dayMarks[0]?.hoursLabel, undefined)
  assert.equal(split.shifts.length, 1)
  assert.equal(buildMonthCellShiftVisuals({ allDay: [], timed: [dayMark] }, markDate, ZONE).length, 0)

  // Erasing a day that has both a dayMark and an overnight shift continuation targets the dayMark's startDate.
  assert.deepEqual(shiftDatesToErase(data, [markDate], ZONE), [markDate])

  const previewed = previewMonthData(
    { allDay: [], timed: [] },
    { kind: 'template', templateId: 'tpl-mark' },
    [markDate],
    {
      id: 'tpl-mark',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      schemaVersion: 1,
      order: 0,
      ...input,
    },
    ZONE,
  )
  assert.equal(previewed.timed.length, 1)
  assert.equal(previewed.timed[0]?.kind, 'dayMark')
  assert.equal(previewed.timed[0]?.preview, true)
  assert.equal(previewed.timed[0]?.startDate, markDate)
})
