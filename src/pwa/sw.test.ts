import assert from 'node:assert/strict'
import test from 'node:test'
import { t } from '../i18n'
import { checkForAppUpdate, subscribePwaUpdateState, type PwaUpdateState } from './sw'

test('manual and background checks share the request, preserve failures and recover in the current language', async ctx => {
  Object.assign(globalThis, { __APP_BUILD_ID__: 'local' })
  ctx.after(() => { Reflect.deleteProperty(globalThis, '__APP_BUILD_ID__') })
  let snapshot!: PwaUpdateState
  ctx.after(subscribePwaUpdateState(next => { snapshot = next }))
  let available = false
  const fetch = ctx.mock.method(globalThis, 'fetch', async () => {
    if (!available) throw new Error('offline')
    return Response.json({ version: '1', buildId: 'local' })
  })

  const background = checkForAppUpdate()
  const manual = checkForAppUpdate({ manual: true })
  assert.equal(snapshot.checking, true)
  assert.equal((await manual).status, 'error')
  assert.deepEqual(await background, await manual)
  assert.equal(snapshot.checking, false)
  assert.equal(snapshot.lastCheckedAt, null)
  assert.equal(snapshot.errorKey, 'sw.checkFailed')
  assert.notEqual(t(snapshot.errorKey, undefined, 'uk'), t(snapshot.errorKey, undefined, 'en'))
  assert.equal((await checkForAppUpdate()).status, 'error')
  assert.equal(fetch.mock.callCount(), 1)

  available = true
  assert.equal((await checkForAppUpdate({ manual: true })).status, 'up-to-date')
  assert.equal(snapshot.errorKey, null)
  assert.equal(snapshot.checkStatus, 'up-to-date')
  assert.equal(typeof snapshot.lastCheckedAt, 'number')
  assert.equal(fetch.mock.callCount(), 2)
})
