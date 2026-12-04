import test from 'node:test'
import assert from 'node:assert/strict'
import { EventSchema } from '../domain/schemas'
import { eventInput, eventsInRange, nextEventOccurrence, type EventDraft } from './events'
import { clipToDay } from './timeline'

function makeEvent(overrides: Partial<EventDraft>) {
  const zone = 'Europe/Berlin'
  const timestamp = '2026-01-01T00:00:00Z'
  return EventSchema.parse({
    id: '00000000-0000-4000-8000-000000000001',
    createdAt: timestamp,
    updatedAt: timestamp,
    ...eventInput({
      title: 'Checkpoint', date: '2026-01-31', start: '22:00', end: '06:00', allDay: false,
      startChoice: 'reject', endChoice: 'reject', endDayOffset: 1, color: '#FFFFFF',
      everyWeeks: '', untilDate: '', ...overrides,
    }, zone),
  })
}

test('an overnight event shares an identity across months and an exact midnight end is half-open', () => {
  const overnight = makeEvent({})
  const january = eventsInRange([overnight], '2026-01-31', '2026-01-31', overnight.timeZone)[0]
  const february = eventsInRange([overnight], '2026-02-01', '2026-02-01', overnight.timeZone)[0]
  assert.equal(january?.occurrenceId, overnight.id)
  assert.equal(february?.occurrenceId, overnight.id)
  assert.ok(february?.timing.kind === 'timed')
  const clipped = clipToDay({ ...february.timing, timeZone: overnight.timeZone }, '2026-02-01', overnight.timeZone)
  assert.equal(clipped?.startInstant, '2026-01-31T23:00:00Z')
  const midnight = makeEvent({ end: '00:00' })
  assert.equal(eventsInRange([midnight], '2026-02-01', '2026-02-01', overnight.timeZone).length, 0)
})

test('a series keeps the selected wall-clock occurrence, skips a DST gap and respects its end date', () => {
  const spring = makeEvent({ date: '2026-03-08', start: '02:30', end: '04:00', endDayOffset: 0, everyWeeks: '3', untilDate: '2026-04-19' })
  assert.deepEqual(eventsInRange([spring], '2026-03-01', '2026-05-31', spring.timeZone).map(event => event.date), ['2026-03-08', '2026-04-19'])
  assert.equal(nextEventOccurrence(spring, '2026-03-28', spring.timeZone)?.date, '2026-04-19')
  assert.equal(nextEventOccurrence(spring, '2026-04-20', spring.timeZone), null)
  const autumn = makeEvent({ date: '2026-10-04', start: '02:30', end: '04:00', endDayOffset: 0, everyWeeks: '3', startChoice: 'later' })
  const repeat = nextEventOccurrence(autumn, '2026-10-05', autumn.timeZone)
  assert.equal(repeat?.date, '2026-10-25')
  assert.ok(repeat?.timing.kind === 'timed')
  assert.equal(repeat.timing.startInstant, '2026-10-25T01:30:00Z')
})
