import test from 'node:test'
import assert from 'node:assert/strict'
import { HistoryStackController } from '../ui/history-stack'
import { registerTaskBack } from './task-navigation'

test('Back waits for the inline editor, including after the first prompt is cancelled', () => {
  const target = new EventTarget()
  const stack = new HistoryStackController({ target, history: null })
  const back = () => target.dispatchEvent(new Event('popstate'))
  const prompts: Array<() => void> = []
  let closed = false
  const remove = registerTaskBack(stack, 'task', proceed => {
    prompts.push(() => {
      closed = true
      proceed()
      remove()
    })
  })
  back()
  assert.equal(closed, false)
  assert.equal(stack.size, 1)
  prompts.pop() // Keep editing
  back()
  assert.equal(prompts.length, 1)
  assert.equal(closed, false)
  prompts[0]!()
  assert.equal(closed, true)
  assert.equal(stack.size, 0)
  stack.dispose()
})

test('Back closes a clean editor without consuming the previous project level', () => {
  const target = new EventTarget()
  const stack = new HistoryStackController({ target, history: null })
  stack.push('project', 'level', () => assert.fail('unexpected navigation'))
  const remove = registerTaskBack(stack, 'task', proceed => proceed())
  target.dispatchEvent(new Event('popstate'))
  remove()
  assert.equal(stack.size, 1)
  assert.equal(stack.peek()?.id, 'project')
  stack.dispose()
})
