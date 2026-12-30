import test from 'node:test'
import assert from 'node:assert/strict'
import { Temporal } from '@js-temporal/polyfill'
import { resolveLocal } from '../time/intervals'
import {
  agendaStartOffset, layoutDays, resolveActiveDateForScroll, timeToY, upperThirdScrollTop, windowDays,
} from '../time/timeline'
import { buildWeekShiftLabels } from './timelineFormat'

const ZONE = 'Europe/Kyiv'

test('jumping to the upper third keeps the active date at and just after midnight', () => {
  const date = '2026-12-21'
  const days = layoutDays(windowDays(date), ZONE)
  for (const height of [640, 720, 900, 1080]) {
    for (const time of ['00:00', '00:30']) {
      const offset = timeToY(date, resolveLocal(date, time, ZONE), ZONE)
      const top = upperThirdScrollTop(days, date, offset, height)
      assert.notEqual(top, null)
      assert.equal(resolveActiveDateForScroll(days, Math.round(top!), height), date)
    }
  }
})

test('selecting a date prioritizes the first appointment, then a shift, then 08:00 in the planner zone', () => {
  const date = '2026-03-29' // Spring DST transition in Kyiv
  const shifts = [{ top: 120 }]
  assert.equal(agendaStartOffset(date, ZONE, [{ top: 540 }, { top: 300 }], shifts), 300)
  assert.equal(agendaStartOffset(date, ZONE, [], shifts), 120)
  assert.equal(agendaStartOffset(date, ZONE, [], []), timeToY(date, resolveLocal(date, '08:00', ZONE), ZONE))
})

test('buildWeekShiftLabels returns discrete chronological segments for consecutive overnight shifts', () => {
  const weekDays = Array.from({ length: 7 }, (_, i) =>
    Temporal.PlainDate.from('2026-12-07').add({ days: i }),
  )

  const shifts = [
    {
      startInstant: resolveLocal('2026-12-07', '20:00', ZONE),
      endInstant: resolveLocal('2026-12-08', '08:00', ZONE),
      timeZone: ZONE,
      color: '#5B46E5',
    },
    {
      startInstant: resolveLocal('2026-12-08', '20:00', ZONE),
      endInstant: resolveLocal('2026-12-09', '08:00', ZONE),
      timeZone: ZONE,
      color: '#B45309',
    },
  ]

  const labels = buildWeekShiftLabels(shifts, weekDays, ZONE, '24h')

  assert.deepEqual(labels.get('2026-12-07'), {
    label: '20-00',
    color: '#5B46E5',
    segments: [{ label: '20-00', color: '#5B46E5' }],
  })

  assert.deepEqual(labels.get('2026-12-08'), {
    label: '00-08, 20-00',
    color: '#5B46E5',
    segments: [
      { label: '00-08', color: '#5B46E5' },
      { label: '20-00', color: '#B45309' },
    ],
  })

  assert.deepEqual(labels.get('2026-12-09'), {
    label: '00-08',
    color: '#B45309',
    segments: [{ label: '00-08', color: '#B45309' }],
  })

  assert.equal(labels.get('2026-12-10'), undefined)
})

test('buildWeekShiftLabels exposes dayMark metadata without time ranges', () => {
  const weekDays = Array.from({ length: 7 }, (_, i) =>
    Temporal.PlainDate.from('2026-12-07').add({ days: i }),
  )

  const labels = buildWeekShiftLabels(
    [
      {
        kind: 'dayMark',
        startDate: '2026-12-09',
        label: 'Поїздка',
        color: '#C4B48A',
        startInstant: resolveLocal('2026-12-09', '00:00', ZONE),
        endInstant: resolveLocal('2026-12-10', '00:00', ZONE),
        timeZone: ZONE,
      },
    ],
    weekDays,
    ZONE,
    '24h',
  )

  assert.deepEqual(labels.get('2026-12-09'), {
    label: 'Поїздка',
    color: '#C4B48A',
    dayMarkColor: '#C4B48A',
    segments: [{ label: 'Поїздка', color: '#C4B48A', kind: 'dayMark' }],
  })
  assert.equal(labels.get('2026-12-10'), undefined)
})
