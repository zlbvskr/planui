import type { Dataset } from '../domain/types'
import { tableNames } from '../domain/schemas'
import { StorageError } from './errors'
import { t } from '../i18n'

export interface NamedDatabase {
  readonly name: string
}

export type DbSyncState = {
  epoch: number
  writeSeq: number
  lastRestoreClientId: string | null
}

export type DbVersionChangeInfo = {
  oldVersion: number
  newVersion: number | null
  detectedAt: number
}

export type DbLifecycleState = {
  versionChange: DbVersionChangeInfo | null
  blocked: boolean
}

export type TabPresenceInfo = {
  tabId: string
  updatedAt: number
  busy: boolean
  busyReason: string | null
}

export type OtherTabsProbe = {
  otherTabsCount: number
  busyTabs: TabPresenceInfo[]
}

const STORAGE_PREFIX = 'planui:db-sync-v1:'
const LEGACY_STORAGE_PREFIXES = ['planner-db-sync-v1:'] as const
const LEGACY_DB_NAMES = ['personal-planner', 'planner-pwa'] as const
const LOCK_PREFIX = 'planui:db-lock-v1:'
const CHANNEL_PREFIX = 'planui:db-channel-v1:'
const TABS_STORAGE_PREFIX = 'planui:tabs-v1:'
const TABS_CHANNEL_PREFIX = 'planui:tabs-channel-v1:'
const TAB_TTL_MS = 20_000

const memoryStates = new Map<string, DbSyncState>()
const lockQueues = new Map<string, Promise<void>>()
const activeDbWrites = new Map<string, number>()
const idleWriteWaiters = new Map<string, Set<() => void>>()
const dbClientIds = new WeakMap<NamedDatabase, string>()
const dbSessionEpochs = new WeakMap<NamedDatabase, number>()
const dbLifecycleStates = new WeakMap<NamedDatabase, DbLifecycleState>()
const dbLifecycleListeners = new WeakMap<NamedDatabase, Set<(state: DbLifecycleState) => void>>()

export function getDbClientId(db: NamedDatabase): string {
  let id = dbClientIds.get(db)
  if (!id) {
    id = crypto.randomUUID()
    dbClientIds.set(db, id)
  }
  return id
}

export function initDbSessionEpoch(db: NamedDatabase): number {
  getDbClientId(db)
  const existing = dbSessionEpochs.get(db)
  if (existing !== undefined) return existing
  const epoch = getDbSyncState(db.name).epoch
  dbSessionEpochs.set(db, epoch)
  return epoch
}

export function getDbSessionEpoch(db: NamedDatabase): number {
  return initDbSessionEpoch(db)
}

export function syncDbSessionEpoch(db: NamedDatabase): number {
  const epoch = getDbSyncState(db.name).epoch
  dbSessionEpochs.set(db, epoch)
  return epoch
}

export function getDbLifecycleState(db: NamedDatabase): DbLifecycleState {
  return dbLifecycleStates.get(db) ?? { versionChange: null, blocked: false }
}

function setDbLifecycleState(db: NamedDatabase, next: DbLifecycleState) {
  dbLifecycleStates.set(db, next)
  const listeners = dbLifecycleListeners.get(db)
  if (listeners) {
    for (const listener of listeners) listener(next)
  }
}

export function markDbVersionChange(db: NamedDatabase, info: DbVersionChangeInfo) {
  const current = getDbLifecycleState(db)
  setDbLifecycleState(db, { ...current, versionChange: info, blocked: false })
}

export function markDbBlocked(db: NamedDatabase, blocked: boolean) {
  const current = getDbLifecycleState(db)
  if (current.blocked === blocked) return
  setDbLifecycleState(db, { ...current, blocked })
}

export function subscribeDbLifecycle(db: NamedDatabase, listener: (state: DbLifecycleState) => void): () => void {
  let listeners = dbLifecycleListeners.get(db)
  if (!listeners) {
    listeners = new Set()
    dbLifecycleListeners.set(db, listeners)
  }
  listeners.add(listener)
  listener(getDbLifecycleState(db))
  return () => {
    listeners?.delete(listener)
  }
}

function readStoredState(dbName: string): DbSyncState | null {
  try {
    if (typeof localStorage === 'undefined') return null
    let raw = localStorage.getItem(`${STORAGE_PREFIX}${dbName}`)
    if (!raw) {
      for (const prefix of LEGACY_STORAGE_PREFIXES) {
        const candidates = [`${prefix}${dbName}`, ...LEGACY_DB_NAMES.map(legacy => `${prefix}${legacy}`)]
        for (const key of candidates) {
          const legacyRaw = localStorage.getItem(key)
          if (legacyRaw) {
            raw = legacyRaw
            try {
              localStorage.setItem(`${STORAGE_PREFIX}${dbName}`, legacyRaw)
              localStorage.removeItem(key)
            } catch {
              // Ignore restricted storage
            }
            break
          }
        }
        if (raw) break
      }
    }
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<DbSyncState>
    if (
      typeof parsed.epoch !== 'number' ||
      !Number.isInteger(parsed.epoch) ||
      parsed.epoch < 0 ||
      typeof parsed.writeSeq !== 'number' ||
      !Number.isInteger(parsed.writeSeq) ||
      parsed.writeSeq < 0
    ) {
      return null
    }
    return {
      epoch: parsed.epoch,
      writeSeq: parsed.writeSeq,
      lastRestoreClientId: typeof parsed.lastRestoreClientId === 'string' ? parsed.lastRestoreClientId : null,
    }
  } catch {
    return null
  }
}

function writeStoredState(dbName: string, state: DbSyncState) {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(`${STORAGE_PREFIX}${dbName}`, JSON.stringify(state))
  } catch {
    // Safari private mode / restricted storage: in-memory state + DB revision still protect this tab.
  }
}

function mergeStates(a: DbSyncState | null, b: DbSyncState | null): DbSyncState {
  if (!a && !b) return { epoch: 0, writeSeq: 0, lastRestoreClientId: null }
  if (!a) return b!
  if (!b) return a
  if (b.epoch > a.epoch) return b
  if (a.epoch > b.epoch) return a
  return b.writeSeq >= a.writeSeq ? b : a
}

export function getDbSyncState(dbName: string): DbSyncState {
  const merged = mergeStates(memoryStates.get(dbName) ?? null, readStoredState(dbName))
  memoryStates.set(dbName, merged)
  return { ...merged }
}

function saveDbSyncState(dbName: string, next: DbSyncState) {
  memoryStates.set(dbName, next)
  writeStoredState(dbName, next)
}

function broadcastRestore(dbName: string, state: DbSyncState) {
  try {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel(`${CHANNEL_PREFIX}${dbName}`)
    try {
      channel.postMessage({ type: 'restored', dbName, ...state })
    } finally {
      channel.close()
    }
  } catch {
    // Ignore when BroadcastChannel is unavailable.
  }
}

export function subscribeRemoteRestores(db: NamedDatabase, onRestore: (state: DbSyncState) => void): () => void {
  const selfClientId = getDbClientId(db)
  const dbName = db.name
  let channel: BroadcastChannel | null = null
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(`${CHANNEL_PREFIX}${dbName}`)
      channel.addEventListener('message', event => {
        const msg = event.data as Partial<DbSyncState> & { type?: string }
        if (msg?.type === 'restored' && typeof msg.epoch === 'number') {
          if (msg.lastRestoreClientId === selfClientId) return
          const next = mergeStates(memoryStates.get(dbName) ?? null, {
            epoch: msg.epoch,
            writeSeq: typeof msg.writeSeq === 'number' ? msg.writeSeq : 0,
            lastRestoreClientId: typeof msg.lastRestoreClientId === 'string' ? msg.lastRestoreClientId : null,
          })
          memoryStates.set(dbName, next)
          onRestore(next)
        }
      })
    }
  } catch {
    channel = null
  }

  const onStorage = (event: StorageEvent) => {
    if (event.key !== `${STORAGE_PREFIX}${dbName}` || !event.newValue) return
    const current = getDbSyncState(dbName)
    if (current.lastRestoreClientId === selfClientId) return
    onRestore(current)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage)
  }

  return () => {
    try { channel?.close() } catch { /* noop */ }
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage)
  }
}

export function recordDbWrite(dbName: string) {
  const current = getDbSyncState(dbName)
  saveDbSyncState(dbName, { ...current, writeSeq: current.writeSeq + 1 })
}

export function recordDbRestore(dbName: string, clientId: string): DbSyncState {
  const current = getDbSyncState(dbName)
  const next: DbSyncState = {
    epoch: current.epoch + 1,
    writeSeq: current.writeSeq + 1,
    lastRestoreClientId: clientId,
  }
  saveDbSyncState(dbName, next)
  broadcastRestore(dbName, next)
  return next
}

export function getActiveDbWriteCount(dbName: string): number {
  return activeDbWrites.get(dbName) ?? 0
}

export function hasActiveDbWrites(dbName: string): boolean {
  return getActiveDbWriteCount(dbName) > 0 || lockQueues.has(dbName)
}

export async function waitForIdleDbWrites(dbName: string, timeoutMs = 4000): Promise<boolean> {
  if (!hasActiveDbWrites(dbName)) return true
  return new Promise<boolean>(resolve => {
    let timer: ReturnType<typeof setTimeout> | null = null
    let waiters = idleWriteWaiters.get(dbName)
    if (!waiters) {
      waiters = new Set()
      idleWriteWaiters.set(dbName, waiters)
    }
    const done = (ok: boolean) => {
      if (timer) clearTimeout(timer)
      waiters?.delete(check)
      resolve(ok)
    }
    const check = () => {
      if (!hasActiveDbWrites(dbName)) done(true)
    }
    waiters.add(check)
    timer = setTimeout(() => done(!hasActiveDbWrites(dbName)), timeoutMs)
  })
}

function notifyIdleWaiters(dbName: string) {
  if (hasActiveDbWrites(dbName)) return
  const waiters = idleWriteWaiters.get(dbName)
  if (!waiters) return
  for (const fn of [...waiters]) fn()
}

/**
 * Serializes top-level mutations per database across concurrent calls in the same JS heap
 * and across browser tabs when Web Locks API is available.
 * Never call inside an already open Dexie transaction.
 */
export async function withDbWriteLock<T>(dbName: string, operation: () => Promise<T>): Promise<T> {
  const runInQueue = async () => {
    const previous = lockQueues.get(dbName) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const chained = previous.catch(() => undefined).then(() => gate)
    lockQueues.set(dbName, chained)
    await previous.catch(() => undefined)
    activeDbWrites.set(dbName, (activeDbWrites.get(dbName) ?? 0) + 1)
    try {
      return await operation()
    } finally {
      const remaining = Math.max(0, (activeDbWrites.get(dbName) ?? 1) - 1)
      if (remaining === 0) activeDbWrites.delete(dbName)
      else activeDbWrites.set(dbName, remaining)
      release()
      if (lockQueues.get(dbName) === chained) lockQueues.delete(dbName)
      notifyIdleWaiters(dbName)
    }
  }

  if (typeof navigator !== 'undefined' && typeof navigator.locks?.request === 'function') {
    return navigator.locks.request(`${LOCK_PREFIX}${dbName}`, { mode: 'exclusive' }, () => runInQueue())
  }
  return runInQueue()
}

function readTabRegistry(dbName: string, nowMs = Date.now()): Record<string, TabPresenceInfo> {
  try {
    if (typeof localStorage === 'undefined') return {}
    const raw = localStorage.getItem(`${TABS_STORAGE_PREFIX}${dbName}`)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, Partial<TabPresenceInfo>>
    if (!parsed || typeof parsed !== 'object') return {}
    const clean: Record<string, TabPresenceInfo> = {}
    for (const [id, entry] of Object.entries(parsed)) {
      if (
        entry &&
        typeof entry.tabId === 'string' &&
        typeof entry.updatedAt === 'number' &&
        nowMs - entry.updatedAt <= TAB_TTL_MS
      ) {
        clean[id] = {
          tabId: entry.tabId,
          updatedAt: entry.updatedAt,
          busy: entry.busy === true,
          busyReason: typeof entry.busyReason === 'string' ? entry.busyReason : null,
        }
      }
    }
    return clean
  } catch {
    return {}
  }
}

function writeTabRegistryEntry(dbName: string, info: TabPresenceInfo | null, removeId?: string) {
  try {
    if (typeof localStorage === 'undefined') return
    const next = readTabRegistry(dbName)
    if (removeId) delete next[removeId]
    if (info) next[info.tabId] = info
    localStorage.setItem(`${TABS_STORAGE_PREFIX}${dbName}`, JSON.stringify(next))
  } catch {
    // Ignore restricted localStorage.
  }
}

export function registerTabSession(
  dbName: string,
  tabId: string,
  getBusyState: () => { busy: boolean; busyReason: string | null },
  onExternalUpdateMessage?: () => void,
): () => void {
  const publish = () => {
    const { busy, busyReason } = getBusyState()
    writeTabRegistryEntry(dbName, { tabId, updatedAt: Date.now(), busy, busyReason })
  }
  publish()

  const heartbeat = typeof setInterval !== 'undefined' ? setInterval(publish, 5000) : null
  let channel: BroadcastChannel | null = null
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(`${TABS_CHANNEL_PREFIX}${dbName}`)
      channel.addEventListener('message', event => {
        const msg = event.data as { type?: string; from?: string }
        if (!msg || msg.from === tabId) return
        if (msg.type === 'tab-ping') {
          const { busy, busyReason } = getBusyState()
          channel?.postMessage({
            type: 'tab-pong',
            from: tabId,
            tabId,
            updatedAt: Date.now(),
            busy,
            busyReason,
          })
        } else if (msg.type === 'sw-update-activated') {
          onExternalUpdateMessage?.()
        }
      })
    }
  } catch {
    channel = null
  }

  const cleanupEntry = () => writeTabRegistryEntry(dbName, null, tabId)
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', cleanupEntry)
    window.addEventListener('beforeunload', cleanupEntry)
  }

  return () => {
    if (heartbeat) clearInterval(heartbeat)
    try { channel?.close() } catch { /* noop */ }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', cleanupEntry)
      window.removeEventListener('beforeunload', cleanupEntry)
    }
    cleanupEntry()
  }
}

export function broadcastAppUpdateActivated(dbName: string, fromTabId: string) {
  try {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel(`${TABS_CHANNEL_PREFIX}${dbName}`)
    try {
      channel.postMessage({ type: 'sw-update-activated', from: fromTabId })
    } finally {
      channel.close()
    }
  } catch {
    // Ignore when BroadcastChannel is unavailable.
  }
}

export async function probeOtherTabs(dbName: string, selfTabId: string, timeoutMs = 120): Promise<OtherTabsProbe> {
  const peers = new Map<string, TabPresenceInfo>()
  const stored = readTabRegistry(dbName)
  for (const [id, entry] of Object.entries(stored)) {
    if (id !== selfTabId) peers.set(id, entry)
  }

  if (typeof BroadcastChannel !== 'undefined') {
    await new Promise<void>(resolve => {
      let channel: BroadcastChannel | null = null
      let timer: ReturnType<typeof setTimeout> | null = null
      const finish = () => {
        if (timer) clearTimeout(timer)
        try { channel?.close() } catch { /* noop */ }
        resolve()
      }
      try {
        channel = new BroadcastChannel(`${TABS_CHANNEL_PREFIX}${dbName}`)
        channel.addEventListener('message', event => {
          const msg = event.data as Partial<TabPresenceInfo> & { type?: string; from?: string }
          if (msg?.type === 'tab-pong' && typeof msg.tabId === 'string' && msg.tabId !== selfTabId) {
            peers.set(msg.tabId, {
              tabId: msg.tabId,
              updatedAt: typeof msg.updatedAt === 'number' ? msg.updatedAt : Date.now(),
              busy: msg.busy === true,
              busyReason: typeof msg.busyReason === 'string' ? msg.busyReason : null,
            })
          }
        })
        channel.postMessage({ type: 'tab-ping', from: selfTabId })
        timer = setTimeout(finish, timeoutMs)
      } catch {
        finish()
      }
    })
  }

  const others = [...peers.values()]
  return {
    otherTabsCount: others.length,
    busyTabs: others.filter(tab => tab.busy),
  }
}

export function computeDatasetDigest(dataset: Dataset): string {
  // Deterministic FNV-1a 32-bit digest over table row counts, ids, and updatedAt timestamps.
  let hash = 0x811c9dc5
  const feed = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i)
      hash = Math.imul(hash, 0x01000193)
    }
  }
  for (const name of tableNames) {
    const rows = dataset[name]
    feed(`${name}:${rows.length};`)
    const sorted = [...rows].sort((a, b) => a.id.localeCompare(b.id))
    for (const row of sorted) {
      feed(`${row.id}@${row.updatedAt};`)
    }
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function formatRestoreRevision(dbName: string, dataset: Dataset): string {
  const sync = getDbSyncState(dbName)
  return `${sync.epoch}:${sync.writeSeq}:${computeDatasetDigest(dataset)}`
}

export function assertMatchingRevision(dbName: string, dataset: Dataset, expectedRevision: string) {
  const actual = formatRestoreRevision(dbName, dataset)
  if (actual !== expectedRevision) {
    throw new StorageError(
      'conflict',
      t('backup.dbChangedSinceOpen'),
    )
  }
}
