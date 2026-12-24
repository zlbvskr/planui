import test from 'node:test'
import assert from 'node:assert/strict'
import { searchEntries } from './search'

test('search handles Ukrainian apostrophes and hyphens without changing stored titles', () => {
  const entries = [{ title: 'Код-рев’ю', meta: 'Здоровʼя' }, { title: 'Дім', keywords: 'обов’язкові' }]
  for (const query of ["КОД-РЕВ'Ю", 'код ревю', 'код‑ревʼю', 'код  рев’ю', 'здоровя']) {
    assert.deepEqual(searchEntries(entries, query), [entries[0]])
  }
  assert.deepEqual(searchEntries(entries, "обов'язкові"), [entries[1]])
  assert.equal(entries[0]?.title, 'Код-рев’ю')
  assert.deepEqual(searchEntries(entries, '-'), [entries[0]])
})

test('literal and normalized exact titles outrank partial matches before truncation', () => {
  const entries = [...Array(40).fill({ title: 'Код ревю завтра' }), { title: 'Код-рев’ю' }, { title: 'Код ревю' }]
  assert.deepEqual(searchEntries(entries, 'код ревю').slice(0, 2), [entries[41], entries[40]])
})
