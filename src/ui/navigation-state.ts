import { useEffect } from 'react'
import type { RefObject } from 'react'
import type { ProjectLocation } from '../domain/project-tree'

export type NavTabId = 'day' | 'month' | 'roadmap' | 'learning' | 'balance' | 'wishes'
export type NavRoute = { activeTab: NavTabId; assistantOpen: boolean }
type ScrollView = NavTabId | 'projects' | 'goals'

export type LearningLocation =
  | { kind: 'board' }
  | { kind: 'level'; trackId: string; levelId: string }

export type HeaderBackAction = {
  label: string
  onBack: () => void
  onLongPress?: () => void
}

export interface SavedDayAnchor {
  date: string
  offset: number
}

export interface PersistedNavState {
  activeTab: NavTabId
  projectsLocation: ProjectLocation
  learningLocation: LearningLocation
  wishesFolderId: string | null
  scrollByTab: Partial<Record<ScrollView, number>>
  dayAnchor: SavedDayAnchor | null
}

const STORAGE_KEY = 'planui:ui.nav.v1'
const LEGACY_STORAGE_KEY = 'planner.ui.nav.v1'
const VALID_TABS = new Set<NavTabId>(['day', 'month', 'roadmap', 'learning', 'balance', 'wishes'])
const SCROLL_VIEWS: readonly ScrollView[] = [...VALID_TABS, 'projects', 'goals']

const DEFAULT_NAV_STATE: PersistedNavState = {
  activeTab: 'day',
  projectsLocation: { kind: 'root' },
  learningLocation: { kind: 'board' },
  wishesFolderId: null,
  scrollByTab: {},
  dayAnchor: null,
}

type NavStorageLike = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>

function getSafeStorage(storage?: NavStorageLike | null): NavStorageLike | null {
  if (storage !== undefined) return storage
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage
    }
  } catch {
    // Private browsing or blocked storage
  }
  return null
}

function parseProjectLocation(raw: unknown): ProjectLocation {
  if (!raw || typeof raw !== 'object') return { kind: 'root' }
  const obj = raw as Record<string, unknown>
  if (obj.kind === 'root') return { kind: 'root' }
  if (
    (obj.kind === 'folders' || obj.kind === 'projects' || obj.kind === 'stages') &&
    typeof obj.id === 'string' &&
    obj.id.length > 0 &&
    obj.id.length <= 128
  ) {
    return { kind: obj.kind, id: obj.id }
  }
  return { kind: 'root' }
}

function parseLearningLocation(raw: unknown): LearningLocation {
  if (!raw || typeof raw !== 'object') return { kind: 'board' }
  const obj = raw as Record<string, unknown>
  if (
    obj.kind === 'level' &&
    typeof obj.trackId === 'string' &&
    obj.trackId.length > 0 &&
    obj.trackId.length <= 128 &&
    typeof obj.levelId === 'string' &&
    obj.levelId.length > 0 &&
    obj.levelId.length <= 128
  ) {
    return { kind: 'level', trackId: obj.trackId, levelId: obj.levelId }
  }
  return { kind: 'board' }
}

function parseDayAnchor(raw: unknown): SavedDayAnchor | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  if (
    typeof obj.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(obj.date) &&
    typeof obj.offset === 'number' &&
    Number.isFinite(obj.offset) &&
    obj.offset >= 0 &&
    obj.offset <= 20000
  ) {
    return { date: obj.date, offset: Math.round(obj.offset) }
  }
  return null
}

function parseScrollByTab(raw: unknown): Partial<Record<ScrollView, number>> {
  const out: Partial<Record<ScrollView, number>> = {}
  if (!raw || typeof raw !== 'object') return out
  const obj = raw as Record<string, unknown>
  for (const tab of SCROLL_VIEWS) {
    const val = obj[tab]
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      out[tab] = Math.round(val)
    }
  }
  return out
}

function parseTab(tab: unknown, legacyStrategy?: unknown): NavTabId | undefined {
  if (tab === 'strategy') return legacyStrategy === 'balance' ? 'balance' : 'roadmap'
  if (tab === 'projects' || tab === 'goals') return 'roadmap'
  return VALID_TABS.has(tab as NavTabId) ? tab as NavTabId : undefined
}

export function resolveNavRoute(hash: string, remembered: Pick<PersistedNavState, 'activeTab'>): NavRoute {
  const tab = hash.replace(/^#\/?/, '')
  return {
    activeTab: parseTab(tab, remembered.activeTab) ?? remembered.activeTab,
    assistantOpen: tab === 'assistant',
  }
}

export function loadNavState(
  storage?: NavStorageLike | null,
): PersistedNavState {
  const store = getSafeStorage(storage)
  if (!store) return { ...DEFAULT_NAV_STATE, scrollByTab: {} }
  try {
    let raw = store.getItem(STORAGE_KEY)
    if (!raw) {
      const legacy = store.getItem(LEGACY_STORAGE_KEY)
      if (legacy) {
        raw = legacy
        try {
          store.setItem(STORAGE_KEY, legacy)
          store.removeItem?.(LEGACY_STORAGE_KEY)
        } catch {
          // Ignore restricted storage
        }
      }
    }
    if (!raw) return { ...DEFAULT_NAV_STATE, scrollByTab: {} }
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_NAV_STATE, scrollByTab: {} }
    const activeTab = parseTab(parsed.activeTab, parsed.strategyView) ?? 'day'
    const wishesFolderId =
      typeof parsed.wishesFolderId === 'string' && parsed.wishesFolderId.length > 0
        ? parsed.wishesFolderId
        : null
    return {
      activeTab,
      projectsLocation: parsed.activeTab === 'strategy' || parsed.activeTab === 'goals'
        ? { kind: 'root' }
        : parseProjectLocation(parsed.projectsLocation),
      learningLocation: parseLearningLocation(parsed.learningLocation),
      wishesFolderId,
      scrollByTab: parseScrollByTab(parsed.scrollByTab),
      dayAnchor: parseDayAnchor(parsed.dayAnchor),
    }
  } catch {
    return { ...DEFAULT_NAV_STATE, scrollByTab: {} }
  }
}

export function saveNavPatch(
  patch: Partial<PersistedNavState>,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): PersistedNavState {
  const store = getSafeStorage(storage)
  const current = loadNavState(store)
  const next: PersistedNavState = {
    activeTab: patch.activeTab ?? current.activeTab,
    projectsLocation: patch.projectsLocation ?? current.projectsLocation,
    learningLocation: patch.learningLocation ?? current.learningLocation,
    wishesFolderId: patch.wishesFolderId !== undefined ? patch.wishesFolderId : current.wishesFolderId,
    scrollByTab: patch.scrollByTab ? { ...current.scrollByTab, ...patch.scrollByTab } : current.scrollByTab,
    dayAnchor: patch.dayAnchor !== undefined ? patch.dayAnchor : current.dayAnchor,
  }
  if (store) {
    try {
      store.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore quota / private mode failures
    }
  }
  return next
}

export function saveTabScroll(
  tab: ScrollView,
  scrollTop: number,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): void {
  const safeTop = Number.isFinite(scrollTop) && scrollTop > 0 ? Math.round(scrollTop) : 0
  saveNavPatch({ scrollByTab: { [tab]: safeTop } }, storage)
}

export function loadTabScroll(
  tab: ScrollView,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): number {
  return loadNavState(storage).scrollByTab[tab] ?? 0
}

/**
 * Persists and restores scrollTop for a tab's internal scroll container across PWA restarts.
 */
export function usePersistedTabScroll(
  tab: ScrollView,
  ref: RefObject<HTMLElement | null>,
  ready: boolean,
): void {
  useEffect(() => {
    if (!ready) return
    const el = ref.current
    if (!el) return

    const saved = loadTabScroll(tab)
    if (saved > 0) {
      el.scrollTop = saved
      // Re-apply on next animation frame in case async children expand scrollHeight
      requestAnimationFrame(() => {
        if (ref.current && Math.abs(ref.current.scrollTop - saved) > 2 && ref.current.scrollHeight > ref.current.clientHeight) {
          ref.current.scrollTop = saved
        }
      })
    }

    let timer: number | null = null
    const flush = () => {
      if (timer !== null) {
        window.clearTimeout(timer)
        timer = null
      }
      if (ref.current) {
        saveTabScroll(tab, ref.current.scrollTop)
      }
    }

    const onScroll = () => {
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(flush, 120)
    }

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush()
    }

    el.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      if (timer !== null) window.clearTimeout(timer)
      el.removeEventListener('scroll', onScroll)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [tab, ref, ready])
}
