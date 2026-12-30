import { isRemoteBuildNewer, type AppBuildInfo } from './build-info'

export type SwWorkerLike = {
  state: string
  addEventListener: (type: 'statechange', listener: () => void) => void
  removeEventListener: (type: 'statechange', listener: () => void) => void
}

export type SwRegistrationLike = {
  active?: SwWorkerLike | null
  installing: SwWorkerLike | null
  waiting: SwWorkerLike | null
  update: () => Promise<unknown>
  addEventListener?: (type: 'updatefound', listener: () => void) => void
  removeEventListener?: (type: 'updatefound', listener: () => void) => void
}

export type SwInstallOutcome = 'waiting' | 'activated' | 'redundant' | 'timeout' | 'none'

export type RemoteBuildFetchResult =
  | { ok: true; build: AppBuildInfo | null }
  | { ok: false }

export type UpdateCheckResult = {
  status: 'offline' | 'up-to-date' | 'update-available' | 'pending' | 'error'
  source?: 'sw' | 'version' | 'activated'
  remoteBuild: AppBuildInfo | null
}

const DEFAULT_WAIT_TIMEOUT_MS = 25_000

export async function withTimeout<T>(operation: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      operation,
      new Promise<T>(resolve => { timer = setTimeout(() => resolve(fallback), timeoutMs) }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

function waitForWorker(
  worker: SwWorkerLike,
  timeoutMs: number,
  installed: 'waiting' | 'activated' | null,
  onDownloading?: () => void,
): Promise<SwInstallOutcome> {
  return new Promise(resolve => {
    const finish = (outcome: SwInstallOutcome) => {
      clearTimeout(timer)
      worker.removeEventListener('statechange', onStateChange)
      resolve(outcome)
    }
    const onStateChange = () => {
      if (worker.state === 'installed' && installed) finish(installed)
      else if (worker.state === 'activated') finish('activated')
      else if (worker.state === 'redundant') finish('redundant')
    }
    const timer = setTimeout(() => finish('timeout'), timeoutMs)
    worker.addEventListener('statechange', onStateChange)
    if (worker.state === 'installing') onDownloading?.()
    onStateChange()
  })
}

export async function activateWaitingWorker(
  worker: SwWorkerLike & { postMessage: (message: { type: 'SKIP_WAITING' }) => void },
  timeoutMs = DEFAULT_WAIT_TIMEOUT_MS,
): Promise<boolean> {
  worker.postMessage({ type: 'SKIP_WAITING' })
  return await waitForWorker(worker, timeoutMs, null) === 'activated'
}

export async function waitForRegistrationUpdate(
  reg: SwRegistrationLike,
  options?: {
    hasController?: boolean
    onDownloading?: () => void
    timeoutMs?: number
  },
): Promise<SwInstallOutcome> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS
  const deadline = Date.now() + timeoutMs
  const installed = options?.hasController || reg.active ? 'waiting' : 'activated'
  let foundWorker: SwWorkerLike | null = reg.installing
  if (!reg.waiting && !foundWorker) {
    const onUpdateFound = () => {
      if (reg.installing) foundWorker = reg.installing
    }
    reg.addEventListener?.('updatefound', onUpdateFound)
    try {
      const completed = await withTimeout(reg.update().then(() => true), timeoutMs, false)
      if (!completed && !reg.waiting) return 'timeout'
    } finally {
      reg.removeEventListener?.('updatefound', onUpdateFound)
    }
  }

  if (reg.waiting) return installed
  const worker = reg.installing ?? foundWorker
  if (!worker) return 'none'
  return waitForWorker(worker, Math.max(0, deadline - Date.now()), installed, options?.onDownloading)
}

export async function runAppUpdateCheck<TReg extends SwRegistrationLike>(deps: {
  isOnline: () => boolean
  hasController: () => boolean
  currentBuild: AppBuildInfo
  getRegistration: () => Promise<TReg | undefined>
  fetchRemoteBuild: () => Promise<RemoteBuildFetchResult>
  refreshSwScript: (reg: TReg) => Promise<TReg | undefined>
  onDownloading?: () => void
  timeoutMs?: number
}): Promise<UpdateCheckResult> {
  if (!deps.isOnline()) {
    return { status: 'offline', remoteBuild: null }
  }

  const timeoutMs = deps.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS
  const [remoteRes, reg] = await Promise.all([
    withTimeout<RemoteBuildFetchResult>(deps.fetchRemoteBuild(), timeoutMs, { ok: false })
      .catch(() => ({ ok: false } as const)),
    withTimeout(deps.getRegistration(), timeoutMs, undefined).catch(() => undefined),
  ])
  const remote = remoteRes.ok ? remoteRes.build : null
  const newer = isRemoteBuildNewer(deps.currentBuild, remote) ? remote : null
  if (reg) {
    const hasController = deps.hasController()
    const check = (registration: TReg) => waitForRegistrationUpdate(registration, {
      hasController,
      onDownloading: deps.onDownloading,
      timeoutMs,
    }).catch(() => 'error' as const)

    let registration: TReg = reg
    let outcome = await check(registration)
    if (newer && !registration.waiting && (outcome === 'none' || outcome === 'error')) {
      const refreshed = await withTimeout(deps.refreshSwScript(reg), timeoutMs, undefined)
        .catch(() => undefined)
      if (refreshed) {
        registration = refreshed
        outcome = await check(registration)
      }
    }

    if (outcome === 'waiting' || (registration.waiting && (registration.active || hasController))) {
      return { status: 'update-available', source: 'sw', remoteBuild: newer }
    }
    if (outcome === 'activated' && hasController) {
      return { status: 'update-available', source: 'activated', remoteBuild: null }
    }
    // A fresh page served over the network would revert to the previous shell
    // on the very next navigation if the old worker still owns this scope.
    if (newer && (registration.active || registration.installing)) {
      return { status: 'pending', remoteBuild: newer }
    }
    if (!newer) {
      const failed = outcome === 'timeout' || outcome === 'redundant' || (outcome === 'error' && !remote)
      return { status: failed ? 'error' : 'up-to-date', remoteBuild: null }
    }
  }

  if (newer) return { status: 'update-available', source: 'version', remoteBuild: newer }
  if (!remote && deps.currentBuild.buildId !== 'dev') return { status: 'error', remoteBuild: null }
  return { status: 'up-to-date', remoteBuild: null }
}
