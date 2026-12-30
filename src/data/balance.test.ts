import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { exportJSON, parseBackup } from '../backup/json'
import { applyRemoteChanges } from '../sync/apply-remote'
import { prepareOutgoingRecord } from '../sync/types'
import { readBalanceSnapshot } from './balance'
import { PlannerCommands } from './commands'
import { PlannerDatabase } from './database'
import { SETTINGS_SYNC_ID } from './sync-tracking'

test('Maslow ratings stay independent of the wheel and survive backup and sync', async t => {
  const db = new PlannerDatabase('balance-' + crypto.randomUUID())
  const replica = new PlannerDatabase('balance-' + crypto.randomUUID())
  t.after(async () => {
    await db.delete()
    await replica.delete()
  })
  const commands = new PlannerCommands(db)
  await commands.initialize('UTC')
  const initial = await readBalanceSnapshot(db)
  assert.deepEqual(initial.maslowScores, {})
  await commands.assessBalance(initial.activeSpheres[0]!.id, 6, '')

  await Promise.all([commands.assessMaslow('safety', 1), commands.assessMaslow('esteem', 10)])
  await assert.rejects(commands.assessMaslow('safety', 11), { code: 'validation' })
  await commands.assessMaslow('belonging', 7)
  await commands.assessMaslow('belonging', null)
  const scores = { safety: 1, esteem: 10 }
  const snapshot = await readBalanceSnapshot(db)
  assert.deepEqual(snapshot.maslowScores, scores)
  assert.equal(snapshot.entries.length, 1)
  assert.equal(snapshot.entries[0]!.score, 6)
  const settings = parseBackup(await exportJSON(db)).data.settings[0]!
  assert.deepEqual(settings.maslowScores, scores)

  await new PlannerCommands(replica).initialize('UTC')
  const stamp = Date.now() + 1
  const result = await applyRemoteChanges(replica, [{
    table: 'settings',
    recordId: SETTINGS_SYNC_ID,
    doc: {
      data: prepareOutgoingRecord('settings', settings),
      deleted: false, deviceId: 'source', clientModifiedAt: stamp, serverUpdatedAt: stamp,
    },
  }], { localDeviceId: 'replica' })
  assert.equal(result.error, null)
  assert.deepEqual((await readBalanceSnapshot(replica)).maslowScores, scores)
})
