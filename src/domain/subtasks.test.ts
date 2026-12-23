import test from 'node:test'
import assert from 'node:assert/strict'
import { addSubtaskItem, collectSubtasks, toggleSubtaskItem } from './subtasks'

test('save includes the pending subtask once, with or without pressing plus', () => {
  const [direct] = collectSubtasks([], '  Last line ')
  assert.equal(direct?.title, 'Last line')
  const added = addSubtaskItem([], 'Last line')
  assert.deepEqual(collectSubtasks(added, ''), added)
  assert.deepEqual(collectSubtasks(added, '  '), added)
})

test('discarding a draft leaves the saved checklist unchanged', () => {
  const saved = addSubtaskItem([], 'Original', 'id')
  const draft = toggleSubtaskItem(saved, 'id')
  const result = collectSubtasks(draft, 'Another')
  assert.equal(result[0]?.done, true)
  assert.equal(result.length, 2)
  assert.deepEqual(saved, [{ title: 'Original', id: 'id', done: false }])
})
