import assert from 'node:assert/strict'
import test from 'node:test'
import { sheetBackdropProgress } from './gestures'
import { computeDrawerBackdropProgress, computeDrawerDetents } from './useBottomDrawer'

test('Dimming follows the visible fraction on both opening and closing frames', () => {
  const detents = computeDrawerDetents(800, 48)
  for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
    const height = detents.collapsed + fraction * (detents.half - detents.collapsed)
    for (const expanded of [true, false]) {
      assert.ok(Math.abs(computeDrawerBackdropProgress(height, expanded, detents) - fraction) < 1e-9)
    }
    assert.equal(sheetBackdropProgress((1 - fraction) * 400, 400), fraction)
  }
  assert.equal(computeDrawerBackdropProgress(detents.full, true, detents), 1)
  assert.equal(computeDrawerBackdropProgress(detents.collapsed - 10, false, detents), 0)
  assert.equal(sheetBackdropProgress(450, 400), 0)
})
