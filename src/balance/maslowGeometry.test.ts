import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MASLOW_VIEWBOX,
  averageMaslowScore,
  buildMaslowEdgeFill,
  buildMaslowTiers,
  type Point,
} from './maslowGeometry'

function polygonArea(points: readonly Point[]): number {
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const curr = points[i]!
    const next = points[(i + 1) % points.length]!
    sum += curr.x * next.y - next.x * curr.y
  }
  return Math.abs(sum) / 2
}

test('all 5 Maslow tiers align on a continuous straight pyramid slope', () => {
  const tiers = buildMaslowTiers()
  assert.equal(tiers.length, 5)

  const { apexY, baseY, baseHalfWidth } = MASLOW_VIEWBOX
  const span = baseY - apexY

  for (const tier of tiers) {
    const expectedTop = baseHalfWidth * (tier.yTop - apexY) / span
    const expectedBot = baseHalfWidth * (tier.yBot - apexY) / span
    assert.ok(Math.abs(tier.halfTop - expectedTop) < 1e-9, `${tier.level} halfTop mismatch`)
    assert.ok(Math.abs(tier.halfBot - expectedBot) < 1e-9, `${tier.level} halfBot mismatch`)
    assert.ok(Math.abs(tier.area - (tier.halfTop + tier.halfBot) * tier.height) < 1e-9)
  }

  assert.equal(tiers[0]!.yTop, apexY)
  assert.equal(tiers[4]!.yBot, baseY)
})

test('edge-inward fill covers exact proportional area starting from outer sloped edges', () => {
  const tiers = buildMaslowTiers()
  const testScores = [1, 2, 5, 7, 9]

  for (const tier of tiers) {
    for (const score of testScores) {
      const progress = score / 10
      const fill = buildMaslowEdgeFill(tier, progress)
      assert.equal(fill.mode, 'split')

      const combinedArea = polygonArea(fill.leftPolygon) + polygonArea(fill.rightPolygon)
      const expectedArea = progress * tier.area
      assert.ok(
        Math.abs(combinedArea - expectedArea) < 1e-6,
        `${tier.level} at ${score}/10: got area ${combinedArea}, expected ${expectedArea}`,
      )

      for (const p of fill.leftPolygon) {
        assert.ok(p.x <= tier.cx + 1e-9, `${tier.level} left polygon crossed center`)
      }
      assert.ok(
        fill.leftPolygon.some(p => Math.abs(p.x - (tier.cx - tier.halfBot)) < 1e-9),
        `${tier.level} left polygon must anchor to outer left edge`,
      )

      for (const p of fill.rightPolygon) {
        assert.ok(p.x >= tier.cx - 1e-9, `${tier.level} right polygon crossed center`)
      }
      assert.ok(
        fill.rightPolygon.some(p => Math.abs(p.x - (tier.cx + tier.halfBot)) < 1e-9),
        `${tier.level} right polygon must anchor to outer right edge`,
      )

      assert.ok(fill.leftPath.startsWith('M '))
      assert.ok(fill.rightPath.startsWith('M '))
      assert.ok(fill.leftFrontier !== null)
      assert.ok(fill.rightFrontier !== null)
    }
  }
})

test('frontiers advance monotonically inward from outer edges toward center', () => {
  const tiers = buildMaslowTiers()

  for (const tier of tiers) {
    let prevLeftX2 = -Infinity
    let prevRightX2 = Infinity

    for (let score = 1; score <= 9; score++) {
      const fill = buildMaslowEdgeFill(tier, score / 10)
      assert.equal(fill.mode, 'split')
      assert.ok(fill.leftFrontier !== null && fill.rightFrontier !== null)

      assert.ok(fill.leftFrontier.x2 > prevLeftX2, `${tier.level} left frontier must move right`)
      assert.ok(fill.rightFrontier.x2 < prevRightX2, `${tier.level} right frontier must move left`)
      assert.ok(fill.leftFrontier.x2 < tier.cx)
      assert.ok(fill.rightFrontier.x2 > tier.cx)

      prevLeftX2 = fill.leftFrontier.x2
      prevRightX2 = fill.rightFrontier.x2
    }
  }
})

test('boundary states return empty at 0 and seamless full mode at 1', () => {
  const tier = buildMaslowTiers()[2]!

  const empty = buildMaslowEdgeFill(tier, 0)
  assert.equal(empty.mode, 'empty')
  assert.equal(empty.leftPath, '')
  assert.equal(empty.rightPath, '')
  assert.equal(empty.leftFrontier, null)
  assert.equal(empty.rightFrontier, null)
  assert.equal(empty.frontierOpacity, 0)

  const full = buildMaslowEdgeFill(tier, 1)
  assert.equal(full.mode, 'full')
  assert.equal(full.leftPath, '')
  assert.equal(full.rightPath, '')
  assert.equal(full.leftFrontier, null)
  assert.equal(full.rightFrontier, null)
  assert.equal(full.frontierOpacity, 0)
})

test('averageMaslowScore returns null when empty and rounds to one decimal', () => {
  assert.equal(averageMaslowScore({}), null)
  assert.equal(averageMaslowScore({ safety: 10, esteem: 5 }), 7.5)
  assert.equal(
    averageMaslowScore({
      selfActualization: 3,
      esteem: 5,
      belonging: 7,
      safety: 10,
      physiological: 6,
    }),
    6.2,
  )
  assert.equal(averageMaslowScore({ safety: 1, esteem: 2, belonging: 2 }), 1.7)
})
