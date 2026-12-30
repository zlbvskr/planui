import 'fake-indexeddb/auto'
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { eventDraft, eventInput, eventsInRange, nextEventOccurrence } from '../time/events'
import { localDate, resolveLocal } from '../time/intervals'
import { scheduleOverlaps } from '../time/overlaps'
import { planningInterval } from '../time/planning'
import { PlannerCommands } from './commands'
import { PlannerDatabase } from './database'
import { changeEvent } from './event-changes'
import { readTimeline } from './timeline'
import { readMonth } from './month'
import { applyRemoteChanges } from '../sync/apply-remote'
import { prepareOutgoingRecord } from '../sync/types'

const zone = 'Europe/Kyiv'
const first = '2026-12-30'
const second = '2027-01-06'
const third = '2027-01-13'
const last = '2027-01-20'

async function fixture(t: TestContext) {
  const db = new PlannerDatabase('event-changes-' + crypto.randomUUID())
  t.after(() => db.delete())
  const commands = new PlannerCommands(db)
  await commands.initialize(zone)
  const event = await commands.create('events', {
    title: 'Review', color: '#444444', timeZone: zone, date: first,
    timing: { kind: 'allDay' }, recurrence: { everyWeeks: 1, untilDate: last },
  })
  const series = () => db.entity('events').get(event.id).then(e => e!)
  const days = async () => (await readMonth(db, first, last, zone)).allDay.map(e => e.date).sort()
  return { db, commands, event, series, days }
}

test('moving one occurrence preserves both neighbours and skips it in upcoming events', async t => {
  const { commands, event, days, series } = await fixture(t)
  const moved = eventInput({ ...eventDraft(event), date: '2027-01-07', everyWeeks: '' }, zone)
  await changeEvent(commands, event, second, 'only', moved)
  assert.deepEqual(await days(), [first, '2027-01-07', third, last])
  assert.equal(nextEventOccurrence(await series(), second, zone)?.date, third)
  const live = await series()
  await changeEvent(commands, live, first, 'all', eventInput({ ...eventDraft(live), title: 'Updated' }, zone))
  assert.deepEqual(await days(), [first, '2027-01-07', third, last])
})

test('scope starting at the selected date splits the series and retains later exceptions', async t => {
  const { commands, event, series, days } = await fixture(t)
  await changeEvent(commands, event, third, 'only', null)
  const edited = eventInput({ ...eventDraft(event), date: second, title: 'New name' }, zone)
  await changeEvent(commands, await series(), second, 'future', edited)
  assert.deepEqual(await days(), [first, second, last])
  assert.equal((await series()).recurrence?.untilDate, '2027-01-05')
  const events = await readMonth(commands.db, second, last, zone)
  assert.deepEqual(events.allDay.map(e => e.title), ['New name', 'New name'])
})

test('deleting a single instance, a suffix or the whole series can be undone', async t => {
  const { commands, series, days } = await fixture(t)
  for (const scope of ['only', 'future', 'all'] as const) {
    const undo = await changeEvent(commands, await series(), second, scope, null)
    assert.deepEqual(await days(), scope === 'only' ? [first, third, last] : scope === 'future' ? [first] : [])
    assert.ok(undo)
    await undo()
    assert.deepEqual(await days(), [first, second, third, last])
  }
})

test('an invalid replacement rolls back the skip, and stale undo cannot overwrite another change', async t => {
  const { commands, event, series, days } = await fixture(t)
  const invalid = { ...eventInput(eventDraft(event), zone), title: '' }
  await assert.rejects(changeEvent(commands, event, second, 'only', invalid))
  assert.deepEqual(await days(), [first, second, third, last])
  const undo = await changeEvent(commands, event, second, 'only', null)
  assert.ok(undo)
  await commands.edit('events', event.id, { title: 'Edited elsewhere' })
  await assert.rejects(undo())
  await assert.rejects(changeEvent(commands, event, last, 'future', null))
  assert.equal((await series()).title, 'Edited elsewhere')
})

test('legacy all-day entries block time and a detached reminder stays visible without a conflict', async t => {
  const { db, commands, event } = await fixture(t)
  const input = eventInput({ ...eventDraft(event), date: second, busy: false, everyWeeks: '' }, zone)
  await changeEvent(commands, event, second, 'only', input)
  const timeline = await readTimeline(db, first, third, zone)
  assert.equal(timeline.allDay.length, 3)
  assert.equal(scheduleOverlaps(planningInterval(second, '10:00', 30, zone), timeline).length, 0)
  assert.equal(scheduleOverlaps(planningInterval(first, '10:00', 30, zone), timeline)[0]?.minutes, 30)
})

test('a moved reminder and its series exception survive sync to another local database', async t => {
  const { commands, event, db } = await fixture(t)
  const moved = eventInput({ ...eventDraft(event), date: '2027-01-07', busy: false, everyWeeks: '' }, zone)
  await changeEvent(commands, event, second, 'only', moved)
  const replica = new PlannerDatabase('event-replica-' + crypto.randomUUID())
  t.after(() => replica.delete())
  await new PlannerCommands(replica).initialize(zone)
  const stamp = Date.now()
  const changes = (await db.entity('events').toArray()).map(row => ({
    table: 'events' as const, recordId: row.id,
    doc: { data: prepareOutgoingRecord('events', row), deleted: false,
      deviceId: 'source', clientModifiedAt: stamp, serverUpdatedAt: stamp },
  }))
  const result = await applyRemoteChanges(replica, changes, { localDeviceId: 'replica' })
  assert.equal(result.error, null)
  assert.equal(result.appliedCount, 2)
  const timeline = await readTimeline(replica, first, last, zone)
  assert.deepEqual(timeline.allDay.map(e => e.date).sort(), [first, '2027-01-07', third, last])
  assert.equal(scheduleOverlaps(planningInterval('2027-01-07', '10:00', 30, zone), timeline).length, 0)
})

test('shortening a series cannot hide every remaining occurrence', async t => {
  const { commands, event, series, days } = await fixture(t)
  await changeEvent(commands, event, first, 'only', null)
  const live = await series()
  const edited = eventInput({ ...eventDraft(live), untilDate: first }, zone)
  await assert.rejects(changeEvent(commands, live, first, 'all', edited), { code: 'validation' })
  assert.deepEqual(await days(), [second, third, last])
})

test('overnight repeats use the original local start even when opened after midnight', async t => {
  const { commands, event, series } = await fixture(t)
  const timed = await commands.edit('events', event.id, {
    timing: { kind: 'timed', startInstant: resolveLocal(first, '23:00', zone),
      endInstant: resolveLocal('2026-12-31', '01:00', zone), endDayOffset: 1 },
  })
  const instance = eventsInRange([timed], '2027-01-07', '2027-01-07', zone)[0]!
  assert.ok(instance.timing.kind === 'timed')
  assert.equal(localDate(instance.timing.startInstant, zone), second)
  await changeEvent(commands, timed, instance.date, 'only', null)
  assert.equal(nextEventOccurrence(await series(), second, zone)?.date, third)
})
