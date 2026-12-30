import assert from 'node:assert/strict'
import test from 'node:test'
import { ringSectorPath } from './balance'
import { balanceQuestion, getDefaultLifeAreas } from './life-areas'

test('Every default life area has a distinct question even after a language change', () => {
  const names = getDefaultLifeAreas('uk')
  const translated = getDefaultLifeAreas('en')
  for (const locale of ['uk', 'en'] as const) {
    const questions = names.map(name => balanceQuestion(name, locale))
    assert.deepEqual(questions, translated.map(name => balanceQuestion(name, locale)))
    assert.equal(new Set(questions).size, names.length)
    assert.ok(questions.every(question => question.endsWith('?')))
  }
  assert.equal(balanceQuestion('  КАРʼЄРА ', 'uk'), balanceQuestion('Кар’єра', 'uk'))
})

test('The question for a custom area uses its current name', () => {
  assert.match(balanceQuestion('Волонтерство', 'uk'), /«Волонтерство».*\?$/)
  assert.match(balanceQuestion('Volunteering', 'en'), /Volunteering.*\?$/)
})

test('Rounded sector corners stay finite during growth and on narrow slices', () => {
  for (const [radius, angle] of [[32.5, 0.04], [120, Math.PI * 1.5]] as const) {
    const path = ringSectorPath(170, 170, 32, radius, 0, angle)
    assert.doesNotMatch(path, /NaN|Infinity/)
    assert.equal(path.match(/Q /g)?.length, 4)
    assert.ok(path.endsWith('Z'))
  }
})
