import assert from 'node:assert/strict'
import test from 'node:test'
import { openSyncChannel } from './tab-channel'

test('a follower relays edits and manual sync to its own account leader', async t => {
  const name = crypto.randomUUID()
  const messages: string[] = []
  function join(uid: string, tab: string) {
    const channel = openSyncChannel(name, uid,
      () => messages.push(tab + ':dirty'),
      () => messages.push(tab + ':flush'),
    )
    assert.ok(channel)
    t.after(() => channel.close())
    return channel
  }

  join('first', 'first-leader').becomeLeader()
  join('second', 'second-leader').becomeLeader()
  const first = join('first', 'first-follower')
  const second = join('second', 'second-follower')
  first.notifyDirty()
  await first.requestFlush()
  await second.requestFlush()
  assert.deepEqual(messages, ['first-leader:dirty', 'first-leader:flush', 'second-leader:flush'])
})

test('a pending sync request survives leadership transfer', async t => {
  let flushes = 0
  const tab = openSyncChannel(crypto.randomUUID(), 'account', () => {}, () => { flushes++ })
  assert.ok(tab)
  t.after(() => tab.close())
  const request = tab.requestFlush()
  tab.becomeLeader()
  await request
  assert.equal(flushes, 1)
})
