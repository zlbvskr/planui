import assert from 'node:assert/strict'
import test from 'node:test'
import { withDbWriteLock } from '../data/coordination'
import { PlannerDatabase } from '../data/database'
import { prepareSafeUpdateActivation } from './update-policy'

const idleTabs = { otherTabsCount: 0, busyTabs: [] }

test('starting to edit during the tab probe prevents activation', async () => {
  let editing = false
  const result = await prepareSafeUpdateActivation({
    db: new PlannerDatabase(crypto.randomUUID()),
    selfTabId: 'here',
    isEditingFn: () => editing,
    probeTabsFn: async () => {
      editing = true
      return idleTabs
    },
  })
  assert.ok(!result.ok && result.reason === 'active-interaction')
})

test('a write started during the tab probe also prevents activation', async () => {
  const db = new PlannerDatabase(crypto.randomUUID())
  let release!: () => void
  const barrier = new Promise<void>(resolve => { release = resolve })
  let write: Promise<void> | undefined
  try {
    const result = await prepareSafeUpdateActivation({
      db,
      selfTabId: 'here',
      probeTabsFn: async () => {
        write = withDbWriteLock(db.name, () => barrier)
        return idleTabs
      },
    })
    assert.ok(!result.ok && result.reason === 'pending-write')
  } finally {
    release()
    await write
  }
})
