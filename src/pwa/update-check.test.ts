import test from 'node:test'
import assert from 'node:assert/strict'
import {
  formatBuildLabel,
  isRemoteBuildNewer,
  parseRemoteBuildInfo,
  resolveAppAssetUrl,
  type AppBuildInfo,
} from './build-info'
import {
  activateWaitingWorker,
  runAppUpdateCheck,
  waitForRegistrationUpdate,
  type SwRegistrationLike,
  type SwWorkerLike,
} from './update-check'

function createMockWorker(initialState = 'installing'): SwWorkerLike & { setState: (next: string) => void } {
  const listeners = new Set<() => void>()
  let state = initialState
  return {
    get state() {
      return state
    },
    addEventListener(_type, listener) {
      listeners.add(listener)
    },
    removeEventListener(_type, listener) {
      listeners.delete(listener)
    },
    setState(next: string) {
      state = next
      for (const listener of [...listeners]) listener()
    },
  }
}

function createMockRegistration(options?: {
  waiting?: SwWorkerLike | null
  installing?: SwWorkerLike | null
  onUpdate?: (reg: SwRegistrationLike & { emitUpdateFound: () => void }) => Promise<void> | void
}): SwRegistrationLike & { emitUpdateFound: () => void; updateCalls: number } {
  const listeners = new Set<() => void>()
  let updateCalls = 0
  const reg: SwRegistrationLike & { emitUpdateFound: () => void; updateCalls: number } = {
    installing: options?.installing ?? null,
    waiting: options?.waiting ?? null,
    get updateCalls() {
      return updateCalls
    },
    addEventListener(_type, listener) {
      listeners.add(listener)
    },
    removeEventListener(_type, listener) {
      listeners.delete(listener)
    },
    emitUpdateFound() {
      for (const listener of [...listeners]) listener()
    },
    async update() {
      updateCalls += 1
      await options?.onUpdate?.(reg)
    },
  }
  return reg
}

const currentBuild: AppBuildInfo = {
  version: '0.1.0',
  buildId: 'abc1234-1',
  builtAt: '2026-12-30T04:00:00.000Z',
  commit: 'abc1234',
}

const newerBuild: AppBuildInfo = {
  version: '0.1.0',
  buildId: 'def5678-2',
  builtAt: '2026-12-30T05:00:00.000Z',
  commit: 'def5678',
}

test('parseRemoteBuildInfo validates required fields and normalizes optional fields', () => {
  assert.deepEqual(
    parseRemoteBuildInfo({
      version: ' 0.2.0 ',
      buildId: ' sha-9 ',
      builtAt: '2026-12-30T06:00:00.000Z',
      commit: '1234567',
    }),
    {
      version: '0.2.0',
      buildId: 'sha-9',
      builtAt: '2026-12-30T06:00:00.000Z',
      commit: '1234567',
    },
  )
  assert.deepEqual(
    parseRemoteBuildInfo({ version: '0.2.0', buildId: 'sha-9', builtAt: '', commit: null }),
    { version: '0.2.0', buildId: 'sha-9', builtAt: null, commit: null },
  )
  assert.equal(parseRemoteBuildInfo({ version: '0.2.0' }), null)
  assert.equal(parseRemoteBuildInfo(null), null)
  assert.equal(parseRemoteBuildInfo('bad'), null)
})

test('isRemoteBuildNewer ignores dev builds and missing remote build info', () => {
  assert.equal(isRemoteBuildNewer({ ...currentBuild, buildId: 'dev' }, newerBuild), false)
  assert.equal(isRemoteBuildNewer(currentBuild, { ...newerBuild, buildId: 'dev' }), false)
  assert.equal(isRemoteBuildNewer(currentBuild, null), false)
  assert.equal(isRemoteBuildNewer(currentBuild, currentBuild), false)
  assert.equal(isRemoteBuildNewer(currentBuild, newerBuild), true)
})

test('an older manifest or another ID with the same build time cannot cause a downgrade', () => {
  assert.equal(isRemoteBuildNewer(newerBuild, currentBuild), false)
  assert.equal(isRemoteBuildNewer(currentBuild, { ...newerBuild, builtAt: currentBuild.builtAt }), false)
  assert.equal(isRemoteBuildNewer(currentBuild, { ...newerBuild, builtAt: '2026-12-30T06:00:00+03:00' }), false)
})

test('resolveAppAssetUrl handles root, GitHub Pages subpath, and relative bases', () => {
  assert.equal(
    resolveAppAssetUrl('version.json', '/', 'https://example.com/day'),
    'https://example.com/version.json',
  )
  assert.equal(
    resolveAppAssetUrl('version.json', '/planui/', 'https://zlbvskr.github.io/planui/#/day'),
    'https://zlbvskr.github.io/planui/version.json',
  )
  assert.equal(
    resolveAppAssetUrl('./version.json', './', 'https://zlbvskr.github.io/planui/#/day'),
    'https://zlbvskr.github.io/planui/version.json',
  )
})

test('formatBuildLabel formats version with optional commit', () => {
  assert.equal(formatBuildLabel(currentBuild), 'v0.1.0 · abc1234')
  assert.equal(formatBuildLabel({ ...currentBuild, commit: null }), 'v0.1.0')
})

test('runAppUpdateCheck short-circuits when offline', async () => {
  let called = false
  const result = await runAppUpdateCheck({
    isOnline: () => false,
    hasController: () => true,
    currentBuild,
    getRegistration: async () => {
      called = true
      return undefined
    },
    fetchRemoteBuild: async () => {
      called = true
      return { ok: true, build: newerBuild }
    },
    refreshSwScript: async () => undefined,
  })
  assert.deepEqual(result, { status: 'offline', remoteBuild: null })
  assert.equal(called, false)
})

test('runAppUpdateCheck returns up-to-date when build matches and no worker is installing', async () => {
  const reg = createMockRegistration()
  const result = await runAppUpdateCheck({
    isOnline: () => true,
    hasController: () => true,
    currentBuild,
    getRegistration: async () => reg,
    fetchRemoteBuild: async () => ({ ok: true, build: currentBuild }),
    refreshSwScript: async () => reg,
  })
  assert.deepEqual(result, { status: 'up-to-date', remoteBuild: null })
  assert.equal(reg.updateCalls, 1)
})

test('runAppUpdateCheck waits for installing worker to reach waiting state and signals downloading', async () => {
  const worker = createMockWorker('installing')
  let downloadingCalled = false
  const reg = createMockRegistration({
    onUpdate(r) {
      r.installing = worker
      r.emitUpdateFound()
      setTimeout(() => {
        r.waiting = worker
        r.installing = null
        worker.setState('installed')
      }, 10)
    },
  })

  const result = await runAppUpdateCheck({
    isOnline: () => true,
    hasController: () => true,
    currentBuild,
    getRegistration: async () => reg,
    fetchRemoteBuild: async () => ({ ok: true, build: newerBuild }),
    refreshSwScript: async () => reg,
    onDownloading: () => {
      downloadingCalled = true
    },
    timeoutMs: 500,
  })

  assert.equal(downloadingCalled, true)
  assert.deepEqual(result, { status: 'update-available', source: 'sw', remoteBuild: newerBuild })
})

test('runAppUpdateCheck rescues stale cached SW on iOS when version.json is newer', async () => {
  let refreshedCalled = false
  const firstReg = createMockRegistration()
  const secondReg = createMockRegistration({
    onUpdate(r) {
      r.waiting = createMockWorker('installed')
    },
  })

  const result = await runAppUpdateCheck({
    isOnline: () => true,
    hasController: () => true,
    currentBuild,
    getRegistration: async () => firstReg,
    fetchRemoteBuild: async () => ({ ok: true, build: newerBuild }),
    refreshSwScript: async () => {
      refreshedCalled = true
      return secondReg
    },
  })

  assert.equal(refreshedCalled, true)
  assert.deepEqual(result, { status: 'update-available', source: 'sw', remoteBuild: newerBuild })
})

test('runAppUpdateCheck falls back to version source when newer build exists and SW still finds nothing', async () => {
  const reg = createMockRegistration()
  const result = await runAppUpdateCheck({
    isOnline: () => true,
    hasController: () => true,
    currentBuild,
    getRegistration: async () => reg,
    fetchRemoteBuild: async () => ({ ok: true, build: newerBuild }),
    refreshSwScript: async () => reg,
  })

  assert.deepEqual(result, { status: 'update-available', source: 'version', remoteBuild: newerBuild })
})

test('a new manifest alone cannot replace an active offline shell until its worker is ready', async () => {
  const reg = Object.assign(createMockRegistration(), { active: createMockWorker('activated') })
  const options = {
    isOnline: () => true,
    hasController: () => true,
    currentBuild,
    getRegistration: async () => reg,
    fetchRemoteBuild: async () => ({ ok: true as const, build: newerBuild }),
    refreshSwScript: async () => reg,
  }
  assert.deepEqual(await runAppUpdateCheck(options), { status: 'pending', remoteBuild: newerBuild })
  reg.waiting = createMockWorker('installed')
  assert.deepEqual(await runAppUpdateCheck(options),
    { status: 'update-available', source: 'sw', remoteBuild: newerBuild })
})

test('a stalled worker refresh does not keep checking forever', async () => {
  const reg = Object.assign(createMockRegistration(), { active: createMockWorker('activated') })
  const result = await runAppUpdateCheck({
    isOnline: () => true,
    hasController: () => true,
    currentBuild,
    getRegistration: async () => reg,
    fetchRemoteBuild: async () => ({ ok: true, build: newerBuild }),
    refreshSwScript: () => new Promise(() => {}),
    timeoutMs: 5,
  })
  assert.equal(result.status, 'pending')
})

test('runAppUpdateCheck returns error when both SW update and version.json fail', async () => {
  const reg = createMockRegistration({
    async onUpdate() {
      throw new Error('network failed')
    },
  })
  const result = await runAppUpdateCheck({
    isOnline: () => true,
    hasController: () => true,
    currentBuild,
    getRegistration: async () => reg,
    fetchRemoteBuild: async () => ({ ok: false }),
    refreshSwScript: async () => reg,
  })

  assert.deepEqual(result, { status: 'error', remoteBuild: null })
})

test('runAppUpdateCheck returns up-to-date in dev mode when no SW and version.json unavailable', async () => {
  const result = await runAppUpdateCheck({
    isOnline: () => true,
    hasController: () => false,
    currentBuild: { version: '0.1.0', buildId: 'dev', builtAt: null, commit: null },
    getRegistration: async () => undefined,
    fetchRemoteBuild: async () => ({ ok: false }),
    refreshSwScript: async () => undefined,
  })

  assert.deepEqual(result, { status: 'up-to-date', remoteBuild: null })
})

test('checking an already waiting or installing worker does not start another download', async () => {
  const pending = createMockRegistration({ waiting: createMockWorker('installed') })
  assert.equal(await waitForRegistrationUpdate(pending, { hasController: true }), 'waiting')
  assert.equal(pending.updateCalls, 0)
  const worker = createMockWorker()
  const installing = createMockRegistration({ installing: worker })
  const result = waitForRegistrationUpdate(installing, { hasController: true, timeoutMs: 100 })
  worker.setState('installed')
  assert.equal(await result, 'waiting')
  assert.equal(installing.updateCalls, 0)
})

test('the update timeout also covers a stalled registration.update()', async () => {
  const reg = createMockRegistration({ onUpdate: () => new Promise(() => {}) })
  assert.equal(await waitForRegistrationUpdate(reg, { timeoutMs: 10 }), 'timeout')
})

test('activation sends one message and waits for confirmation before allowing a reload', async () => {
  const messages: unknown[] = []
  const worker = Object.assign(createMockWorker('installed'), {
    postMessage: (message: unknown) => { messages.push(message) },
  })
  let done = false
  const activation = activateWaitingWorker(worker, 500).then(ok => { done = true; return ok })
  worker.setState('activating')
  await Promise.resolve()
  assert.equal(done, false)
  worker.setState('activated')
  assert.equal(await activation, true)
  assert.deepEqual(messages, [{ type: 'SKIP_WAITING' }])
})

test('discarded workers and missing activation signals do not authorize reloading', async () => {
  const worker = Object.assign(createMockWorker('installed'), { postMessage() {} })
  assert.equal(await activateWaitingWorker(worker, 5), false)
  const activation = activateWaitingWorker(worker, 100)
  worker.setState('redundant')
  assert.equal(await activation, false)
})

test('a timed out or discarded install cannot be reported as up to date', async () => {
  for (const state of ['installing', 'redundant']) {
    const reg = createMockRegistration({ installing: createMockWorker(state) })
    const result = await runAppUpdateCheck({
      isOnline: () => true,
      hasController: () => true,
      currentBuild,
      getRegistration: async () => reg,
      fetchRemoteBuild: async () => ({ ok: false }),
      refreshSwScript: async () => reg,
      timeoutMs: 5,
    })
    assert.equal(result.status, 'error')
  }
})

test('failure of one update source does not hide results from the other', async () => {
  const reg = createMockRegistration({ waiting: createMockWorker('installed') })
  const options = {
    isOnline: () => true,
    hasController: () => true,
    currentBuild,
    getRegistration: async () => reg,
    fetchRemoteBuild: async () => ({ ok: true as const, build: newerBuild }),
    refreshSwScript: async () => reg,
  }
  const unavailable = async (): Promise<never> => { throw new Error('unavailable') }
  assert.deepEqual(await runAppUpdateCheck({ ...options, fetchRemoteBuild: unavailable }),
    { status: 'update-available', source: 'sw', remoteBuild: null })
  assert.deepEqual(await runAppUpdateCheck({ ...options, getRegistration: unavailable }),
    { status: 'update-available', source: 'version', remoteBuild: newerBuild })
})
