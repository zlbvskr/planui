import type { PlannerDatabase } from '../data/database'
import { DATABASE_VERSION, getOpenedSchemaVersion } from '../data/database'
import {
  getDbLifecycleState,
  hasActiveDbWrites,
  probeOtherTabs,
  waitForIdleDbWrites,
} from '../data/coordination'
import type { DbVersionChangeInfo, OtherTabsProbe } from '../data/coordination'
import { t } from '../i18n'

export type UiActivityKind = 'drag' | 'paint' | 'import'

const activityTokens: Record<UiActivityKind, Set<symbol>> = {
  drag: new Set(),
  paint: new Set(),
  import: new Set(),
}

const activityListeners = new Set<() => void>()

function notifyActivityListeners() {
  for (const fn of [...activityListeners]) fn()
}

export function beginUiActivity(kind: UiActivityKind): () => void {
  const token = Symbol(kind)
  activityTokens[kind].add(token)
  notifyActivityListeners()
  return () => {
    if (activityTokens[kind].delete(token)) {
      notifyActivityListeners()
    }
  }
}

export function getActiveUiActivityKinds(): UiActivityKind[] {
  return (Object.keys(activityTokens) as UiActivityKind[]).filter(kind => activityTokens[kind].size > 0)
}

export function hasActiveUiActivity(): boolean {
  return getActiveUiActivityKinds().length > 0
}

export function subscribeUiActivity(listener: () => void): () => void {
  activityListeners.add(listener)
  return () => {
    activityListeners.delete(listener)
  }
}

export function isDocumentActivelyEditing(): boolean {
  if (typeof document === 'undefined') return false
  const el = document.activeElement
  if (!el || !(el instanceof HTMLElement)) return false
  if (el.isContentEditable) return true
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true
  if (el.tagName === 'INPUT') {
    const input = el as HTMLInputElement
    const nonTextTypes = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'range', 'color'])
    return !nonTextTypes.has(input.type)
  }
  return false
}

export type SchemaCompatibilityResult = {
  compatible: boolean
  reason: 'ok' | 'blocked' | 'client-older-than-db' | 'versionchange-upgrade' | 'incompatible-record-schema'
  canUpgradeClient: boolean
  message: string
}

export function evaluateClientSchemaCompatibility(input: {
  clientDbVersion: number
  openedDbVersion: number | null
  versionChange: DbVersionChangeInfo | null
  blocked: boolean
  settingsSchemaVersion?: number | null
}): SchemaCompatibilityResult {
  if (input.blocked) {
    return {
      compatible: false,
      reason: 'blocked',
      canUpgradeClient: false,
      message: t('update.dbBlocked'),
    }
  }
  if (input.openedDbVersion !== null && input.openedDbVersion > input.clientDbVersion) {
    return {
      compatible: false,
      reason: 'client-older-than-db',
      canUpgradeClient: true,
      message: t('update.clientOlder'),
    }
  }
  if (
    input.versionChange &&
    (input.versionChange.newVersion === null || input.versionChange.newVersion > input.versionChange.oldVersion)
  ) {
    return {
      compatible: false,
      reason: 'versionchange-upgrade',
      canUpgradeClient: true,
      message: t('update.versionChangeOtherTab'),
    }
  }
  if (typeof input.settingsSchemaVersion === 'number' && input.settingsSchemaVersion > 1) {
    return {
      compatible: false,
      reason: 'incompatible-record-schema',
      canUpgradeClient: true,
      message: t('update.schemaNewer'),
    }
  }
  return {
    compatible: true,
    reason: 'ok',
    canUpgradeClient: true,
    message: '',
  }
}

export async function inspectDbSchemaCompatibility(db: PlannerDatabase): Promise<SchemaCompatibilityResult> {
  const lifecycle = getDbLifecycleState(db)
  let settingsSchemaVersion: number | null = null
  if (db.isOpen()) {
    try {
      const row = await db.entity('settings').where('singleton').equals('app').first()
      if (row && typeof row.schemaVersion === 'number') {
        settingsSchemaVersion = row.schemaVersion
      }
    } catch {
      // If table cannot be read due to versionchange/close, lifecycle checks handle it below.
    }
  }
  return evaluateClientSchemaCompatibility({
    clientDbVersion: DATABASE_VERSION,
    openedDbVersion: getOpenedSchemaVersion(db),
    versionChange: lifecycle.versionChange,
    blocked: lifecycle.blocked,
    settingsSchemaVersion,
  })
}

export type PreActivationCheckResult =
  | { ok: true; otherIdleTabsCount: number; warning: string | null }
  | {
      ok: false
      reason: 'active-interaction' | 'pending-write' | 'other-tab-busy' | 'db-blocked' | 'incompatible'
      message: string
    }

export async function prepareSafeUpdateActivation(options: {
  db: PlannerDatabase
  selfTabId: string
  waitForWritesMs?: number
  probeTabsFn?: (dbName: string, selfTabId: string) => Promise<OtherTabsProbe>
  isEditingFn?: () => boolean
}): Promise<PreActivationCheckResult> {
  const isEditing = options.isEditingFn ?? isDocumentActivelyEditing
  if (hasActiveUiActivity() || isEditing()) {
    return {
      ok: false,
      reason: 'active-interaction',
      message: t('update.finishInteraction'),
    }
  }

  const idle = await waitForIdleDbWrites(options.db.name, options.waitForWritesMs ?? 2500)
  if (!idle || hasActiveDbWrites(options.db.name)) {
    return {
      ok: false,
      reason: 'pending-write',
      message: t('update.pendingWrite'),
    }
  }

  const probeFn = options.probeTabsFn ?? ((dbName, tabId) => probeOtherTabs(dbName, tabId))
  const tabsProbe = await probeFn(options.db.name, options.selfTabId)
  if (tabsProbe.busyTabs.length > 0) {
    return {
      ok: false,
      reason: 'other-tab-busy',
      message: t('update.otherTabBusy'),
    }
  }

  const compat = await inspectDbSchemaCompatibility(options.db)
  if (!compat.compatible && compat.reason === 'blocked') {
    return {
      ok: false,
      reason: 'db-blocked',
      message: compat.message,
    }
  }
  if (!compat.compatible && !compat.canUpgradeClient) {
    return {
      ok: false,
      reason: 'incompatible',
      message: compat.message,
    }
  }

  const warning =
    tabsProbe.otherTabsCount > 0
      ? t('update.appliedWithOtherTabs', { count: tabsProbe.otherTabsCount })
      : null

  return {
    ok: true,
    otherIdleTabsCount: tabsProbe.otherTabsCount,
    warning,
  }
}
