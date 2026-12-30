import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getDbClientId,
  hasActiveDbWrites,
  recordDbRestore,
  recordDbWrite,
  subscribeRemoteRestores,
  waitForIdleDbWrites,
  withDbWriteLock,
} from './coordination'

test('a write waiting for a Web Lock keeps the planner busy until it finishes', async () => {
  const name = crypto.randomUUID()
  let written = false
  let pending!: Promise<void>
  await navigator.locks.request(`planui:db-lock-v1:${name}`, async () => {
    pending = withDbWriteLock(name, async () => { written = true })
    assert.equal(hasActiveDbWrites(name), true)
    assert.equal(await waitForIdleDbWrites(name, 5), false)
    assert.equal(written, false)
  })
  assert.equal(await waitForIdleDbWrites(name), true)
  await pending
  assert.equal(written, true)
  assert.equal(hasActiveDbWrites(name), false)
})

test('a failed write releases the queue and allows the next edit', async () => {
  const name = crypto.randomUUID()
  const first = withDbWriteLock(name, async () => { throw new Error('cancelled') })
  const second = withDbWriteLock(name, async () => 'saved')
  await assert.rejects(first, /cancelled/)
  assert.equal(await second, 'saved')
  assert.equal(hasActiveDbWrites(name), false)
})

test('settings only report new remote restores once, never ordinary writes', { timeout: 5000 }, async t => {
  const db = { name: crypto.randomUUID() }
  const events = new EventTarget()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: events })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  const storageEvent = () => events.dispatchEvent(Object.assign(new Event('storage'), {
    key: `planui:db-sync-v1:${db.name}`,
    newValue: '{}',
  }))
  const epochs: number[] = []
  const unsubscribe = subscribeRemoteRestores(db, state => epochs.push(state.epoch))
  t.after(unsubscribe)
  recordDbWrite(db.name)
  storageEvent()
  assert.deepEqual(epochs, [])
  recordDbRestore(db.name, 'other-tab')
  storageEvent()
  recordDbWrite(db.name)
  storageEvent()
  recordDbRestore(db.name, getDbClientId(db))
  storageEvent()
  assert.deepEqual(epochs, [1])
  const delivered = new Promise<void>(resolve => {
    const stop = subscribeRemoteRestores(db, () => resolve())
    t.after(stop)
  })
  recordDbRestore(db.name, 'other-tab')
  await delivered
  storageEvent()
  assert.deepEqual(epochs, [1, 3])
})
