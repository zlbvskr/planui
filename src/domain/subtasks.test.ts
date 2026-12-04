import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addSubtaskItem,
  countSubtasks,
  removeSubtaskItem,
  renameSubtaskItem,
  subtasksEqual,
  toggleSubtaskItem,
} from './subtasks'

test('subtask pure helpers add, toggle, rename, remove, and count accurately', () => {
  const id1 = '00000000-0000-4000-8000-000000000001'
  const id2 = '00000000-0000-4000-8000-000000000002'

  assert.deepEqual(countSubtasks([]), { done: 0, total: 0 })

  const step1 = addSubtaskItem([], '  Купити матеріали  ', id1)
  assert.equal(step1.length, 1)
  assert.equal(step1[0]?.title, 'Купити матеріали')
  assert.equal(step1[0]?.done, false)

  // Blank titles are ignored
  assert.equal(addSubtaskItem(step1, '   ', id2).length, 1)

  const step2 = addSubtaskItem(step1, 'Перевірити макет', id2)
  assert.deepEqual(countSubtasks(step2), { done: 0, total: 2 })

  const toggled = toggleSubtaskItem(step2, id1)
  assert.equal(toggled[0]?.done, true)
  assert.equal(toggled[1]?.done, false)
  assert.deepEqual(countSubtasks(toggled), { done: 1, total: 2 })

  const renamed = renameSubtaskItem(toggled, id2, 'Затвердити макет')
  assert.equal(renamed[1]?.title, 'Затвердити макет')
  assert.equal(subtasksEqual(toggled, renamed), false)
  assert.equal(subtasksEqual(renamed, [...renamed]), true)

  const removed = removeSubtaskItem(renamed, id1)
  assert.equal(removed.length, 1)
  assert.equal(removed[0]?.id, id2)
  assert.deepEqual(countSubtasks(removed), { done: 0, total: 1 })
})
