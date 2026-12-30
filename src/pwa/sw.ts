import { useEffect, useState } from 'react'
import { database } from '../data/client'
import {
  broadcastAppUpdateActivated,
  hasActiveDbWrites,
  registerTabSession,
} from '../data/coordination'
import {
  getCurrentBuildInfo,
  parseRemoteBuildInfo,
  resolveAppAssetUrl,
  type AppBuildInfo,
} from './build-info'
import {
  activateWaitingWorker,
  runAppUpdateCheck,
  withTimeout,
  type RemoteBuildFetchResult,
  type UpdateCheckResult,
} from './update-check'
import {
  getActiveUiActivityKinds,
  getReloadBlocker,
  isDocumentActivelyEditing,
  prepareSafeUpdateActivation,
} from './update-policy'
import { t, type TranslationKey } from '../i18n'

export type PwaCheckStatus = UpdateCheckResult['status'] | 'idle' | 'checking' | 'downloading'

export type PwaUpdateState = {
  supported: boolean
  offlineReady: boolean
  needRefresh: boolean
  needReload: boolean
  updating: boolean
  checking: boolean
  checkStatus: PwaCheckStatus
  lastCheckedAt: number | null
  remoteBuild: AppBuildInfo | null
  errorKey: TranslationKey | null
  noticeKey: TranslationKey | null
}

const AUTO_CHECK_COOLDOWN_MS = 30_000
const REMOTE_FETCH_TIMEOUT_MS = 10_000

const selfTabId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
  ? crypto.randomUUID()
  : `tab-${Math.random().toString(36).slice(2)}`

let state: PwaUpdateState = {
  supported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
  offlineReady: false,
  needRefresh: false,
  needReload: false,
  updating: false,
  checking: false,
  checkStatus: 'idle',
  lastCheckedAt: null,
  remoteBuild: null,
  errorKey: null,
  noticeKey: null,
}

const listeners = new Set<(next: PwaUpdateState) => void>()
const trackedRegistrations = new WeakSet<ServiceWorkerRegistration>()
const trackedWorkers = new WeakSet<ServiceWorker>()

let registrationRef: ServiceWorkerRegistration | undefined
let initialized = false
let lastCheck: { at: number; result: UpdateCheckResult } | null = null
let activeCheckPromise: Promise<UpdateCheckResult> | null = null
let activeCheckManual = false

function setState(patch: Partial<PwaUpdateState>) {
  state = { ...state, ...patch }
  for (const listener of [...listeners]) listener(state)
}

function markWaiting() {
  setState({
    needRefresh: true,
    needReload: false,
    checking: false,
    checkStatus: 'update-available',
    errorKey: null,
    noticeKey: null,
  })
}

function markActivated(otherTab = false) {
  setState({
    offlineReady: true,
    needRefresh: false,
    needReload: true,
    remoteBuild: null,
    checking: false,
    checkStatus: 'update-available',
    noticeKey: otherTab ? 'sw.activatedOtherTab' : 'sw.activatedAvailable',
    errorKey: null,
  })
}

function trackWorker(reg: ServiceWorkerRegistration, worker: ServiceWorker | null) {
  if (!worker || trackedWorkers.has(worker)) return
  trackedWorkers.add(worker)
  const replacing = Boolean(reg.active && reg.active !== worker)
  const onStateChange = () => {
    if (worker.state === 'installed' && replacing) markWaiting()
    if (worker.state === 'activated') {
      if (replacing) markActivated()
      else setState({ offlineReady: true })
    }
    if (worker.state === 'activated' || worker.state === 'redundant') {
      worker.removeEventListener('statechange', onStateChange)
    }
  }
  worker.addEventListener('statechange', onStateChange)
  onStateChange()
}

function attachRegistrationListeners(reg: ServiceWorkerRegistration) {
  registrationRef = reg
  if (reg.active?.state === 'activated') setState({ offlineReady: true })
  else trackWorker(reg, reg.active)
  trackWorker(reg, reg.waiting)
  trackWorker(reg, reg.installing)
  if (trackedRegistrations.has(reg)) return
  trackedRegistrations.add(reg)
  reg.addEventListener('updatefound', () => trackWorker(reg, reg.installing))
}

async function resolveRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  if (!state.supported || getCurrentBuildInfo().buildId === 'dev') return undefined
  if (registrationRef) return registrationRef
  const scope = resolveAppAssetUrl('')
  const reg = await navigator.serviceWorker.getRegistration(scope)
  // getRegistration can return a parent site's worker on a shared origin.
  if (!reg || reg.scope !== scope) return undefined
  attachRegistrationListeners(reg)
  return reg
}

async function registerAppWorker(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.register(resolveAppAssetUrl('sw.js'), {
    scope: resolveAppAssetUrl(''),
    updateViaCache: 'none',
  })
  attachRegistrationListeners(reg)
  return reg
}

async function fetchRemoteBuild(): Promise<RemoteBuildFetchResult> {
  const url = new URL(resolveAppAssetUrl('version.json'))
  url.searchParams.set('_', String(Date.now()))
  const response = await fetch(url, {
    cache: 'no-store',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(REMOTE_FETCH_TIMEOUT_MS),
  })
  if (!response.ok || !response.headers.get('content-type')?.toLowerCase().includes('json')) {
    return { ok: false }
  }
  const build = parseRemoteBuildInfo(await response.json())
  return build ? { ok: true, build } : { ok: false }
}

async function refreshSwScript(): Promise<ServiceWorkerRegistration> {
  await fetch(resolveAppAssetUrl('sw.js'), {
    cache: 'reload',
    signal: AbortSignal.timeout(REMOTE_FETCH_TIMEOUT_MS),
  }).catch(() => {})
  return registerAppWorker()
}

const NETWORK_UPDATE_PARAM = 'planui-update'

async function verifyNetworkUpdate(build: AppBuildInfo): Promise<URL | null> {
  const url = new URL(window.location.href)
  url.searchParams.set(NETWORK_UPDATE_PARAM, build.buildId)
  const response = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(REMOTE_FETCH_TIMEOUT_MS),
  })
  if (!response.ok) return null
  const html = new DOMParser().parseFromString(await response.text(), 'text/html')
  return html.querySelector('meta[name="planui-build"]')?.getAttribute('content') === build.buildId
    ? url
    : null
}

export function subscribePwaUpdateState(listener: (next: PwaUpdateState) => void): () => void {
  listeners.add(listener)
  listener(state)
  return () => {
    listeners.delete(listener)
  }
}

export function usePwaUpdateState(): PwaUpdateState {
  const [snapshot, setSnapshot] = useState<PwaUpdateState>(state)
  useEffect(() => subscribePwaUpdateState(setSnapshot), [])
  return snapshot
}

function getTabBusySummary(): { busy: boolean; busyReason: string | null } {
  const kinds = getActiveUiActivityKinds()
  if (kinds.length > 0) return { busy: true, busyReason: kinds.join(',') }
  if (hasActiveDbWrites(database.name)) return { busy: true, busyReason: 'db-write' }
  if (isDocumentActivelyEditing()) return { busy: true, busyReason: 'editing' }
  return { busy: false, busyReason: null }
}

export function initAppServiceWorker(): void {
  if (initialized || typeof window === 'undefined') return
  initialized = true

  const page = new URL(window.location.href)
  if (page.searchParams.has(NETWORK_UPDATE_PARAM)) {
    page.searchParams.delete(NETWORK_UPDATE_PARAM)
    window.history.replaceState(window.history.state, '', page)
  }

  registerTabSession(database.name, selfTabId, getTabBusySummary, () => markActivated(true))

  if (getCurrentBuildInfo().buildId === 'dev') return
  if (state.supported) {
    let controller = navigator.serviceWorker.controller
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      const previous = controller
      controller = navigator.serviceWorker.controller
      if (previous && controller && previous !== controller) markActivated()
    })
    // Register once with the intended cache policy. Workbox still generates the
    // offline worker, but only an explicit action below can request activation.
    void registerAppWorker().catch(() => setState({ errorKey: 'sw.registerFailed' }))
  }

  const triggerAutoCheck = () => {
    if (navigator.onLine !== false) void checkForAppUpdate()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') triggerAutoCheck()
  })
  window.addEventListener('pageshow', event => {
    if (event.persisted) triggerAutoCheck()
  })
  window.addEventListener('online', () => {
    lastCheck = null
    triggerAutoCheck()
  })
}

function finishCheck(result: UpdateCheckResult): UpdateCheckResult {
  // A worker may have become ready or been activated in a different tab
  // while the manifest request was still in flight.
  if (state.needReload && !state.remoteBuild) {
    return { status: 'update-available', source: 'activated', remoteBuild: null }
  }
  if (result.source === 'activated') {
    markActivated()
  } else if (state.needRefresh || result.source === 'sw') {
    markWaiting()
    result = { status: 'update-available', source: 'sw', remoteBuild: result.remoteBuild }
  } else if (result.source === 'version') {
    setState({ needReload: true })
  }

  if (result.status === 'up-to-date' || result.status === 'update-available' || result.status === 'pending') {
    const showResult = activeCheckManual || result.status !== 'up-to-date' || state.checkStatus !== 'idle'
    setState({
      lastCheckedAt: Date.now(),
      checking: false,
      checkStatus: showResult ? result.status : state.checkStatus,
      remoteBuild: result.remoteBuild,
      errorKey: showResult ? null : state.errorKey,
    })
  } else if (activeCheckManual) {
    setState({
      checking: false,
      checkStatus: result.status,
      errorKey: result.status === 'error' ? 'sw.checkFailed' : null,
    })
  }
  return result
}

export async function checkForAppUpdate(options?: { manual?: boolean }): Promise<UpdateCheckResult> {
  const manual = options?.manual ?? false
  if (state.needRefresh || state.needReload) {
    return { status: 'update-available', remoteBuild: state.remoteBuild }
  }
  if (manual && !activeCheckManual) {
    activeCheckManual = true
    setState({ checking: true, checkStatus: 'checking', errorKey: null, noticeKey: null })
  }
  if (activeCheckPromise) return activeCheckPromise

  if (!manual && lastCheck && Date.now() - lastCheck.at < AUTO_CHECK_COOLDOWN_MS) {
    return lastCheck.result
  }

  activeCheckPromise = runAppUpdateCheck<ServiceWorkerRegistration>({
    isOnline: () => navigator.onLine !== false,
    hasController: () => Boolean(navigator.serviceWorker?.controller),
    currentBuild: getCurrentBuildInfo(),
    getRegistration: resolveRegistration,
    fetchRemoteBuild,
    refreshSwScript,
    onDownloading: () => {
      if (activeCheckManual) setState({ checking: true, checkStatus: 'downloading' })
    },
  })
    .catch((): UpdateCheckResult => ({ status: 'error', remoteBuild: null }))
    .then(result => {
      const finalResult = finishCheck(result)
      lastCheck = { at: Date.now(), result: finalResult }
      return finalResult
    })
    .finally(() => {
      activeCheckPromise = null
      activeCheckManual = false
    })
  return activeCheckPromise
}

type ApplyResult = { ok: true } | { ok: false; messageKey: TranslationKey; message: string }
let activeUpdate: Promise<ApplyResult> | null = null

async function applyUpdate(): Promise<ApplyResult> {
  setState({ updating: true, errorKey: null })
  const fail = (messageKey: TranslationKey): ApplyResult => {
    setState({ updating: false, errorKey: messageKey })
    return { ok: false, messageKey, message: t(messageKey) }
  }

  try {
    const reg = await withTimeout(resolveRegistration(), REMOTE_FETCH_TIMEOUT_MS, undefined)
      .catch(() => undefined)
    let networkUrl: URL | null = null
    if (!reg?.waiting && state.needReload && state.remoteBuild) {
      if (reg?.active || reg?.installing || navigator.serviceWorker?.controller) {
        setState({ updating: false, needReload: false, checkStatus: 'pending' })
        return { ok: false, messageKey: 'sw.releasePending', message: t('sw.releasePending') }
      }
      // Keep the existing registration and all offline caches intact. Only
      // navigate past the offline shell after verifying the deployed HTML.
      try {
        networkUrl = await verifyNetworkUpdate(state.remoteBuild)
      } catch {
        return fail('sw.offlineError')
      }
      if (!networkUrl && !reg?.waiting && state.remoteBuild) {
        setState({ needReload: false, remoteBuild: null, checkStatus: 'error' })
        return fail('sw.activateFailed')
      }
    }

    const check = await prepareSafeUpdateActivation({ db: database, selfTabId })
    if (!check.ok) return fail(check.messageKey)

    if (reg?.waiting) {
      if (!await activateWaitingWorker(reg.waiting)) return fail('sw.activateFailed')
      markActivated()
      broadcastAppUpdateActivated(database.name, selfTabId)
    } else if (state.needRefresh) {
      // The waiting worker disappeared before it could confirm activation.
      setState({ needRefresh: false, checkStatus: 'error' })
      return fail('sw.activateFailed')
    }

    const blocker = getReloadBlocker(database.name)
    if (blocker) return fail(blocker.messageKey)
    if (networkUrl && state.remoteBuild) window.location.replace(networkUrl)
    else window.location.reload()
    return { ok: true }
  } catch {
    return fail('sw.activateFailed')
  }
}

export function applySafeAppUpdate(): Promise<ApplyResult> {
  activeUpdate ??= applyUpdate().finally(() => { activeUpdate = null })
  return activeUpdate
}
