import test from 'node:test'
import assert from 'node:assert/strict'
import {
  countProjectsByLifecycle,
  getProjectSectionModes,
  isProjectVisibleInFilter,
  matchesProjectFilter,
  orderProjectsForFilter,
} from './projectFilter'

const sample = [
  { id: 'q1', lifecycle: 'queued' as const, status: 'queued' as const, priority: 1 as const, order: 0 },
  { id: 'a2', lifecycle: 'active' as const, status: 'active' as const, priority: 2 as const, order: 1 },
  { id: 'a1', lifecycle: 'active' as const, status: 'active' as const, priority: 1 as const, order: 2 },
  { id: 'l1', lifecycle: 'limited' as const, status: 'active' as const, priority: 1 as const, order: 3 },
  { id: 'f1', lifecycle: 'frozen' as const, status: 'inactive' as const, priority: 3 as const, order: 4 },
  { id: 'c1', lifecycle: 'completed' as const, status: 'completed' as const, priority: 2 as const, order: 5 },
]

test('active filter shows active projects first and queued projects after them', () => {
  const ordered = orderProjectsForFilter(sample, 'active')
  assert.deepEqual(
    ordered.map(p => p.id),
    ['a1', 'a2', 'q1'],
  )
  assert.deepEqual(getProjectSectionModes('active'), ['active', 'queued'])
  assert.equal(isProjectVisibleInFilter(sample[0]!, 'active'), true)
  assert.equal(isProjectVisibleInFilter(sample[3]!, 'active'), false)
})

test('exact lifecycle counts remain distinct for filter chips', () => {
  const counts = countProjectsByLifecycle(sample)
  assert.deepEqual(counts, {
    active: 2,
    limited: 1,
    queued: 1,
    frozen: 1,
    completed: 1,
    all: 6,
  })
  assert.equal(matchesProjectFilter(sample[0]!, 'active'), false)
  assert.equal(matchesProjectFilter(sample[0]!, 'queued'), true)
})

test('other filters only display their own matching lifecycle', () => {
  assert.deepEqual(
    orderProjectsForFilter(sample, 'queued').map(p => p.id),
    ['q1'],
  )
  assert.deepEqual(
    orderProjectsForFilter(sample, 'limited').map(p => p.id),
    ['l1'],
  )
  assert.deepEqual(
    orderProjectsForFilter(sample, 'completed').map(p => p.id),
    ['c1'],
  )
  assert.deepEqual(getProjectSectionModes('queued'), ['queued'])
})
