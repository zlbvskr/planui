import assert from 'node:assert/strict'
import test from 'node:test'
import { layoutMissionMap, traceMissionPath } from './mission-map-layout'

test('mission map places dependents in successive layers and lays out ties deterministically', () => {
  const edges = [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }, { from: 'c', to: 'd' }]
  const layout = layoutMissionMap(['d', 'b', 'c', 'a'], edges)
  assert.deepEqual(layout, layoutMissionMap(['a', 'b', 'd', 'c'], [...edges].reverse()))
  assert.ok(layout.positions.get('a')!.y < layout.positions.get('b')!.y)
  assert.equal(layout.positions.get('b')!.y, layout.positions.get('c')!.y)
  assert.notEqual(layout.positions.get('b')!.x, layout.positions.get('c')!.x)
  assert.ok(layout.positions.get('c')!.y < layout.positions.get('d')!.y)
})

test('folder projection can contain reciprocal project links without breaking the layout or path', () => {
  const edges = [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }, { from: 'b', to: 'c' }]
  const layout = layoutMissionMap(['a', 'b', 'c', 'isolated'], edges)
  assert.equal(layout.positions.size, 4)
  assert.equal(layout.positions.get('a')!.y, layout.positions.get('b')!.y)
  assert.ok(layout.positions.get('c')!.y > layout.positions.get('b')!.y)
  assert.deepEqual(traceMissionPath('c', edges), { incoming: new Set(['b', 'a']), outgoing: new Set() })
  assert.deepEqual(traceMissionPath('a', edges).outgoing, new Set(['b', 'c']))
})
