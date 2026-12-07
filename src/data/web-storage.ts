/**
 * Safe wrappers around browser Web Storage (localStorage / sessionStorage)
 * that tolerate private browsing, disabled storage, quota limits, and SSR,
 * plus one-time migration from legacy unprefixed/planner keys to `planui:*`.
 */

export function readLocalItem(key: string): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writeLocalItem(key: string, value: string): boolean {
  if (typeof window === 'undefined') return false
  try {
    window.localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

export function removeLocalItem(key: string): boolean {
  if (typeof window === 'undefined') return false
  try {
    window.localStorage.removeItem(key)
    return true
  } catch {
    return false
  }
}

export function migrateLocalItem(
  newKey: string,
  legacyKeys: readonly string[],
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): string | null {
  const store = storage !== undefined
    ? storage
    : typeof window !== 'undefined'
      ? (() => {
          try {
            return window.localStorage
          } catch {
            return null
          }
        })()
      : null
  if (!store) return null
  try {
    const existing = store.getItem(newKey)
    if (existing !== null) return existing
    for (const legacyKey of legacyKeys) {
      const legacyVal = store.getItem(legacyKey)
      if (legacyVal !== null) {
        try {
          store.setItem(newKey, legacyVal)
          store.removeItem(legacyKey)
        } catch {
          // Ignore quota/restricted storage errors while still returning migrated value
        }
        return legacyVal
      }
    }
    return null
  } catch {
    return null
  }
}

export function readSessionItem(key: string): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.sessionStorage.getItem(key)
  } catch {
    return null
  }
}

export function writeSessionItem(key: string, value: string): boolean {
  if (typeof window === 'undefined') return false
  try {
    window.sessionStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

export function migrateSessionItem(newKey: string, legacyKeys: readonly string[]): string | null {
  if (typeof window === 'undefined') return null
  try {
    const existing = window.sessionStorage.getItem(newKey)
    if (existing !== null) return existing
    for (const legacyKey of legacyKeys) {
      const legacyVal = window.sessionStorage.getItem(legacyKey)
      if (legacyVal !== null) {
        try {
          window.sessionStorage.setItem(newKey, legacyVal)
          window.sessionStorage.removeItem(legacyKey)
        } catch {
          // Ignore restricted storage
        }
        return legacyVal
      }
    }
    return null
  } catch {
    return null
  }
}
