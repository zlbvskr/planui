import test from 'node:test'
import assert from 'node:assert/strict'
import { goalRateLabel } from './goals'

const goal = { horizon: 'vector' as const, startDate: '2026-11-09', deadline: '2027-04-13', completedAt: null }
const measure = { kind: 'numeric' as const, unit: 'книг', current: 9, target: 16 }
const today = '2026-12-24'

test('pace reflects remaining units and actual dates', () => {
  const label = goalRateLabel(goal, measure, today, 'uk')
  assert.match(label!, /7 до 13 квітня.*16\sднів/)
  assert.match(goalRateLabel(goal, { ...measure, current: 11 }, today, 'uk')!, /22\sдні/)
  assert.match(goalRateLabel({ ...goal, deadline: '2026-12-25' }, measure, today, 'en')!, /7 per day/)
})

test('no pace for open-ended, completed, overdue or binary goals', () => {
  assert.equal(goalRateLabel({ ...goal, deadline: null }, measure, today), null)
  assert.equal(goalRateLabel(goal, { ...measure, current: 16 }, today), null)
  assert.equal(goalRateLabel(goal, measure, '2027-04-15'), null)
  assert.equal(goalRateLabel(goal, { kind: 'boolean', current: true }, today), null)
})
