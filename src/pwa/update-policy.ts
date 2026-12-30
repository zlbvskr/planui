import type { PlannerDatabase } from '../data/database'
import { DATABASE_VERSION, getOpenedSchemaVersion } from '../data/database'
import {
  getDbLifecycleState,
  hasActiveDbWrites,
  probeOtherTabs,
  waitForIdleDbWrites,
} from '../data/coordination'
import type { DbVersionChangeInfo, OtherTabsProbe } from '../data/coordination'
import { t, type TranslationKey } from '../i18n'

export type UiActivityKind = 'drag' | 'paint' | 'import'

const activityTokens: Record<UiActivityKind, Set<symbol>> = {
  drag: new Set(),
  paint: new Set(),
  import: new Set(),
}

export function beginUiActivity(kind: UiActivityKind): () => void {
  const token = Symbol(kind)
  activityTokens[kind].add(token)
  return () => {
    activityTokens[kind].delete(token)
  }
}

export function getActiveUiActivityKinds(): UiActivityKind[] {
  return (Object.keys(activityTokens) as UiActivityKind[]).filter(kind => activityTokens[kind].size > 0)
}

export function hasActiveUiActivity(): boolean {
  return getActiveUiActivityKinds().length > 0
}

export function isDocumentActivelyEditing(): boolean {
  if (typeof document === 'undefined') return false
  // Opening settings or moving focus to a button does not save an editor's draft.
  if (document.querySelector('[data-unsaved-changes="true"]')) return true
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
  const lifecycle = getDbLifecycleState(db)
  return evaluateClientSchemaCompatibility({
    clientDbVersion: DATABASE_VERSION,
    openedDbVersion: getOpenedSchemaVersion(db),
    versionChange: lifecycle.versionChange,
    blocked: lifecycle.blocked,
    settingsSchemaVersion,
  })
}

const blockerKeys = {
  'active-interaction': 'update.finishInteraction',
  'pending-write': 'update.pendingWrite',
  'other-tab-busy': 'update.otherTabBusy',
  'db-blocked': 'update.dbBlocked',
  incompatible: 'update.schemaNewer',
} as const satisfies Record<string, TranslationKey>

function blockUpdate(reason: keyof typeof blockerKeys) {
  const messageKey = blockerKeys[reason]
  return { ok: false, reason, messageKey, message: t(messageKey) } as const
}

export type PreActivationCheckResult =
  | { ok: true; otherIdleTabsCount: number; warning: string | null }
  | ReturnType<typeof blockUpdate>

export function getReloadBlocker(dbName: string, isEditing = isDocumentActivelyEditing) {
  if (hasActiveUiActivity() || isEditing()) return blockUpdate('active-interaction')
  if (hasActiveDbWrites(dbName)) return blockUpdate('pending-write')
  return null
}

export async function prepareSafeUpdateActivation(options: {
  db: PlannerDatabase
  selfTabId: string
  waitForWritesMs?: number
  probeTabsFn?: (dbName: string, selfTabId: string) => Promise<OtherTabsProbe>
  isEditingFn?: () => boolean
}): Promise<PreActivationCheckResult> {
  const isEditing = options.isEditingFn ?? isDocumentActivelyEditing
  const initial = getReloadBlocker(options.db.name, isEditing)
  if (initial?.reason === 'active-interaction') return initial

  const idle = await waitForIdleDbWrites(options.db.name, options.waitForWritesMs ?? 2500)
  if (!idle || hasActiveDbWrites(options.db.name)) return blockUpdate('pending-write')

  const probeFn = options.probeTabsFn ?? ((dbName, tabId) => probeOtherTabs(dbName, tabId))
  const tabsProbe = await probeFn(options.db.name, options.selfTabId)
  if (tabsProbe.busyTabs.length > 0) return blockUpdate('other-tab-busy')

  const compat = await inspectDbSchemaCompatibility(options.db)
  if (compat.reason === 'blocked') return blockUpdate('db-blocked')
  if (!compat.compatible && !compat.canUpgradeClient) return blockUpdate('incompatible')

  // The user may have started typing or saving while other tabs were responding.
  const blocker = getReloadBlocker(options.db.name, isEditing)
  if (blocker) return blocker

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
