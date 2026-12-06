import test from 'node:test'
import assert from 'node:assert/strict'
import { findFreeSlots } from './free-slots'

test('suggests slots around merged busy intervals and excludes elapsed or out-of-day time', () => {
  const starts = findFreeSlots({
    date: '2026-12-08', zone: 'UTC', notBefore: '2026-12-08T09:01:00Z', duration: 30, step: 15,
    busy: [
      { startInstant: '2026-12-08T09:30:00Z', endInstant: '2026-12-08T10:30:00Z' },
      { startInstant: '2026-12-08T10:00:00Z', endInstant: '2026-12-08T11:05:00Z' },
      { startInstant: '2026-12-08T11:45:00Z', endInstant: '2026-12-08T14:00:00Z' },
      { startInstant: '2026-12-08T14:45:00Z', endInstant: '2026-12-09T03:00:00Z' },
    ],
  }).map(slot => slot.startInstant)
  assert.deepEqual(starts, ['2026-12-08T11:15:00Z', '2026-12-08T14:00:00Z'])
})

test('a spring transition uses real elapsed duration and stops at the next local day', () => {
  const slots = findFreeSlots({
    date: '2026-03-29', zone: 'Europe/Kyiv', notBefore: '2026-03-29T00:30:00Z', duration: 60, step: 30,
    busy: [{ startInstant: '2026-03-29T01:30:00Z', endInstant: '2026-03-29T20:30:00Z' }],
  })
  assert.deepEqual(slots, [{ startInstant: '2026-03-29T00:30:00Z', endInstant: '2026-03-29T01:30:00Z', timeZone: 'Europe/Kyiv' }])
})
