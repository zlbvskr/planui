import test from 'node:test'
import assert from 'node:assert/strict'
import { loadNavState, resolveNavRoute, saveNavPatch } from './navigation-state'

test('old strategy routes select their segment and Month has a separate route', () => {
  const remembered = { activeTab: 'day' as const, strategyView: 'goals' as const }
  assert.deepEqual(resolveNavRoute('#/balance', remembered), { activeTab: 'strategy', strategyView: 'balance', assistantOpen: false })
  assert.deepEqual(resolveNavRoute('#/goals', { ...remembered, strategyView: 'balance' }), { activeTab: 'strategy', strategyView: 'goals', assistantOpen: false })
  assert.equal(resolveNavRoute('#/month', remembered).activeTab, 'month')
  assert.deepEqual(resolveNavRoute('#/assistant', remembered), { ...remembered, assistantOpen: true })
})

test('saved legacy tabs migrate to Strategy without losing their scroll offsets', () => {
  let serialized = JSON.stringify({ activeTab: 'balance', scrollByTab: { goals: 40, balance: 80 } })
  const storage = { getItem: () => serialized, setItem: (_: string, data: string) => { serialized = data } }
  assert.equal(loadNavState(storage).strategyView, 'balance')
  assert.equal(loadNavState(storage).activeTab, 'strategy')
  saveNavPatch({ activeTab: 'month' }, storage)
  assert.equal(loadNavState(storage).activeTab, 'month')
  assert.equal(loadNavState(storage).strategyView, 'balance')
  assert.deepEqual(loadNavState(storage).scrollByTab, { goals: 40, balance: 80 })
})
