import test from 'node:test'
import assert from 'node:assert/strict'
import { computeVisualViewportBounds } from './useVisualViewport'

test('computeVisualViewportBounds returns inactive on desktop', () => {
  assert.deepEqual(
    computeVisualViewportBounds({
      isMobile: false,
      innerHeight: 900,
      vvHeight: 900,
      vvOffsetTop: 0,
      baselineHeight: 900,
      textFocused: false,
    }),
    { active: false, top: 0, height: 0, keyboardOpen: false },
  )
})

test('computeVisualViewportBounds reports closed keyboard when viewport matches baseline', () => {
  assert.deepEqual(
    computeVisualViewportBounds({
      isMobile: true,
      innerHeight: 844,
      vvHeight: 844,
      vvOffsetTop: 0,
      baselineHeight: 844,
      textFocused: false,
    }),
    { active: true, top: 0, height: 844, keyboardOpen: false },
  )
})

test('computeVisualViewportBounds tracks iOS scrolled visual viewport with keyboard open', () => {
  assert.deepEqual(
    computeVisualViewportBounds({
      isMobile: true,
      innerHeight: 812,
      vvHeight: 410,
      vvOffsetTop: 96,
      baselineHeight: 812,
      textFocused: true,
    }),
    { active: true, top: 96, height: 410, keyboardOpen: true },
  )
})

test('computeVisualViewportBounds detects Android Chrome resizes-content keyboard', () => {
  assert.deepEqual(
    computeVisualViewportBounds({
      isMobile: true,
      innerHeight: 430,
      vvHeight: 430,
      vvOffsetTop: 0,
      baselineHeight: 840,
      textFocused: true,
    }),
    { active: true, top: 0, height: 430, keyboardOpen: true },
  )
})
