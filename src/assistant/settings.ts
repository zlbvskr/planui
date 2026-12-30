import { useSyncExternalStore } from 'react'
import { migrateLocalItem, readLocalItem, removeLocalItem, writeLocalItem } from '../data/web-storage'

export const DEFAULT_ASSISTANT_MODEL = 'gemini-3.5-flash-lite'

const keys = {
  enabled: 'planui:assistant.enabled.v1',
  apiKey: 'planui:assistant.apiKey.v1',
  model: 'planui:assistant.model.v1',
  activeThread: 'planui:assistant.activeThreadId.v1',
}
let profile = 'guest'

function key(field: keyof typeof keys) {
  return `${keys[field]}:${profile}`
}

const listeners = new Set<() => void>()
const profileListeners = new Set<() => void>()

export function onAssistantProfileChange(listener: () => void): () => void {
  profileListeners.add(listener)
  return () => {
    profileListeners.delete(listener)
  }
}

export function selectAssistantProfile(name: string, legacyOwner?: string): void {
  // Attribute old unscoped preferences to the owner recorded in IndexedDB,
  // even when the browser first starts up signed into a different account.
  if (legacyOwner) {
    for (const legacyKey of Object.values(keys)) {
      migrateLocalItem(`${legacyKey}:${legacyOwner}`, [legacyKey])
    }
  }
  const changed = profile !== name
  profile = name
  current = readSnapshot()
  if (changed) {
    for (const listener of [...profileListeners]) listener()
  }
  emit()
}

export interface AssistantSettings {
  enabled: boolean
  apiKey: string
  model: string
}

function readSnapshot(): AssistantSettings {
  return {
    enabled: readLocalItem(key('enabled')) === '1',
    apiKey: (readLocalItem(key('apiKey')) ?? '').trim(),
    model: (readLocalItem(key('model')) ?? '').trim() || DEFAULT_ASSISTANT_MODEL,
  }
}

let current: AssistantSettings = readSnapshot()

function emit(): void {
  for (const listener of [...listeners]) listener()
}

export function getAssistantSettings(): AssistantSettings {
  return current
}

export function setAssistantSettings(patch: Partial<AssistantSettings>): void {
  if (patch.enabled !== undefined) {
    if (patch.enabled) writeLocalItem(key('enabled'), '1')
    else removeLocalItem(key('enabled'))
  }
  if (patch.apiKey !== undefined) {
    const trimmed = patch.apiKey.trim()
    if (trimmed) writeLocalItem(key('apiKey'), trimmed)
    else removeLocalItem(key('apiKey'))
  }
  if (patch.model !== undefined) {
    const trimmed = patch.model.trim()
    if (trimmed && trimmed !== DEFAULT_ASSISTANT_MODEL) writeLocalItem(key('model'), trimmed)
    else removeLocalItem(key('model'))
  }
  current = readSnapshot()
  emit()
}

export function clearAssistantApiKey(): void {
  setAssistantSettings({ apiKey: '' })
}

export function subscribeAssistantSettings(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useAssistantSettings(): AssistantSettings {
  return useSyncExternalStore(
    subscribeAssistantSettings,
    getAssistantSettings,
    getAssistantSettings,
  )
}

export function getLastActiveThreadId(): string | null {
  const val = readLocalItem(key('activeThread'))?.trim()
  return val ? val : null
}

export function setLastActiveThreadId(threadId: string | null): void {
  if (threadId) writeLocalItem(key('activeThread'), threadId)
  else removeLocalItem(key('activeThread'))
}
