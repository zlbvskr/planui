import { useSyncExternalStore } from 'react'
import { readLocalItem, removeLocalItem, writeLocalItem } from '../data/web-storage'

export const DEFAULT_ASSISTANT_MODEL = 'gemini-3.5-flash-lite'

const ENABLED_KEY = 'planui:assistant.enabled.v1'
const API_KEY_KEY = 'planui:assistant.apiKey.v1'
const MODEL_KEY = 'planui:assistant.model.v1'
const ACTIVE_THREAD_KEY = 'planui:assistant.activeThreadId.v1'

export interface AssistantSettings {
  enabled: boolean
  apiKey: string
  model: string
}

function readSnapshot(): AssistantSettings {
  return {
    enabled: readLocalItem(ENABLED_KEY) === '1',
    apiKey: (readLocalItem(API_KEY_KEY) ?? '').trim(),
    model: (readLocalItem(MODEL_KEY) ?? '').trim() || DEFAULT_ASSISTANT_MODEL,
  }
}

let current: AssistantSettings = readSnapshot()
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of [...listeners]) listener()
}

export function getAssistantSettings(): AssistantSettings {
  return current
}

export function setAssistantSettings(patch: Partial<AssistantSettings>): void {
  if (patch.enabled !== undefined) {
    if (patch.enabled) writeLocalItem(ENABLED_KEY, '1')
    else removeLocalItem(ENABLED_KEY)
  }
  if (patch.apiKey !== undefined) {
    const trimmed = patch.apiKey.trim()
    if (trimmed) writeLocalItem(API_KEY_KEY, trimmed)
    else removeLocalItem(API_KEY_KEY)
  }
  if (patch.model !== undefined) {
    const trimmed = patch.model.trim()
    if (trimmed && trimmed !== DEFAULT_ASSISTANT_MODEL) writeLocalItem(MODEL_KEY, trimmed)
    else removeLocalItem(MODEL_KEY)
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
  const val = readLocalItem(ACTIVE_THREAD_KEY)?.trim()
  return val ? val : null
}

export function setLastActiveThreadId(threadId: string | null): void {
  if (threadId) writeLocalItem(ACTIVE_THREAD_KEY, threadId)
  else removeLocalItem(ACTIVE_THREAD_KEY)
}
