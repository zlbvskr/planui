import test from 'node:test'
import assert from 'node:assert/strict'
import { Temporal } from '@js-temporal/polyfill'
import { resolveLocal } from '../time/intervals'
import { buildWeekShiftLabels } from './timelineFormat'

const ZONE = 'Europe/Kyiv'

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
