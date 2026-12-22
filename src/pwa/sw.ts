import { useEffect, useState } from 'react'
import { registerSW } from 'virtual:pwa-register'
import { database } from '../data/client'
import {
  broadcastAppUpdateActivated,
  hasActiveDbWrites,
  registerTabSession,
} from '../data/coordination'
import {
  getActiveUiActivityKinds,
  hasActiveUiActivity,
  isDocumentActivelyEditing,
  prepareSafeUpdateActivation,
  subscribeUiActivity,
} from './update-policy'
import { t } from '../i18n'

export type PwaUpdateState = {
  supported: boolean
  offlineReady: boolean
  needRefresh: boolean
  needReload: boolean
  updating: boolean
  error: string | null
  notice: string | null
}

const selfTabId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
  ? crypto.randomUUID()
  : `tab-${Math.random().toString(36).slice(2)}`

let state: PwaUpdateState = {
  supported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
  offlineReady: false,
  needRefresh: false,
  needReload: false,
  updating: false,
  error: null,
  notice: null,
}

const listeners = new Set<(next: PwaUpdateState) => void>()
let updateServiceWorkerFn: ((reloadPage?: boolean) => Promise<void>) | null = null
let registrationRef: ServiceWorkerRegistration | undefined
let userInitiatedUpdate = false
let initialized = false

function setState(patch: Partial<PwaUpdateState>) {
  state = { ...state, ...patch }
  for (const listener of [...listeners]) listener(state)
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

  registerTabSession(
    database.name,
    selfTabId,
    getTabBusySummary,
    () => {
      setState({
        needReload: true,
        needRefresh: false,
        notice: t('sw.activatedOtherTab'),
      })
    },
  )

  if (!('serviceWorker' in navigator)) {
    setState({ supported: false })
    return
  }

  subscribeUiActivity(() => {
    if (userInitiatedUpdate && state.needReload && !hasActiveUiActivity() && !hasActiveDbWrites(database.name)) {
      window.location.reload()
    }
  })

  try {
    updateServiceWorkerFn = registerSW({
      immediate: true,
      onOfflineReady() {
        setState({ offlineReady: true, error: null })
      },
      onNeedRefresh() {
        setState({ needRefresh: true, error: null })
      },
      onNeedReload() {
        if (userInitiatedUpdate && !hasActiveUiActivity() && !isDocumentActivelyEditing() && !hasActiveDbWrites(database.name)) {
          window.location.reload()
          return
        }
        // Never auto-reload mid-input, drag, shift paint, write, or JSON import.
        userInitiatedUpdate = false
        setState({
          needReload: true,
          needRefresh: false,
          updating: false,
          notice: t('sw.activatedAvailable'),
        })
      },
      onRegisteredSW(_swUrl, registration) {
        registrationRef = registration
        if (registration?.active) setState({ offlineReady: true })
        if (registration?.waiting) {
          setState({ needRefresh: true })
        }
      },
      onRegisterError() {
        setState({ error: t('sw.registerFailed') })
      },
    })
  } catch {
    setState({ error: t('sw.unavailable') })
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
      void checkForAppUpdate()
    }
  })
}

export async function checkForAppUpdate(): Promise<void> {
  if (!registrationRef) return
  try {
    await registrationRef.update()
    if (registrationRef.waiting) {
      setState({ needRefresh: true })
    }
  } catch {
    // Ignore transient network errors while offline or in preview.
  }
}

export async function applySafeAppUpdate(): Promise<{ ok: true } | { ok: false; message: string }> {
  setState({ updating: true, error: null })
  const check = await prepareSafeUpdateActivation({
    db: database,
    selfTabId,
  })
  if (!check.ok) {
    setState({ updating: false, error: check.message })
    return { ok: false, message: check.message }
  }

  if (state.needReload) {
    broadcastAppUpdateActivated(database.name, selfTabId)
    window.location.reload()
    return { ok: true }
  }

  if (state.needRefresh && updateServiceWorkerFn) {
    userInitiatedUpdate = true
    broadcastAppUpdateActivated(database.name, selfTabId)
    try {
      await updateServiceWorkerFn(true)
      // Fallback: if browser controllerchange already happened without triggering onNeedReload,
      // check once after a short delay while respecting active write/UI guards.
      window.setTimeout(() => {
        if (!userInitiatedUpdate) return
        if (!hasActiveUiActivity() && !isDocumentActivelyEditing() && !hasActiveDbWrites(database.name)) {
          window.location.reload()
        } else {
          userInitiatedUpdate = false
          setState({ updating: false, needReload: true })
        }
      }, 1500)
      return { ok: true }
    } catch {
      userInitiatedUpdate = false
      const message = t('sw.activateFailed')
      setState({ updating: false, error: message })
      return { ok: false, message }
    }
  }

  setState({ updating: false })
  window.location.reload()
  return { ok: true }
}
