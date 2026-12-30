import { useEffect, useMemo, useRef, useState } from 'react'
import { prefersReducedMotion } from './motion'

export const ROW_ENTER_DURATION_MS = 220

const EMPTY_SET: ReadonlySet<string> = new Set()

/**
 * Pure diff helper: returns IDs that were newly inserted after the initial snapshot.
 * When `prevIds` is null (initial list load / scope switch), returns an empty set so
 * existing rows do not flash-animate on mount.
 */
export function computeNewItemIds(
  prevIds: ReadonlySet<string> | null,
  currentIds: readonly string[],
): Set<string> {
  const added = new Set<string>()
  if (prevIds === null) return added
  for (const id of currentIds) {
    if (!prevIds.has(id)) added.add(id)
  }
  return added
}

/**
 * Tracks newly inserted row IDs for `ROW_ENTER_DURATION_MS` (220ms) so lists can
 * animate new items with height growth + fade on their very first paint (zero flash),
 * without animating initial load or filter/folder switches.
 */
export function useNewItemIds(ids: readonly string[], scopeKey = ''): ReadonlySet<string> {
  const prevScopeRef = useRef<string>(scopeKey)
  const seenRef = useRef<Set<string> | null>(null)
  const [entering, setEntering] = useState<Set<string>>(() => new Set())
  const timersRef = useRef<Map<string, number>>(new Map())

  const idKey = ids.join('\u0001')

  // Compute newly inserted IDs synchronously before paint so data-entering="true"
  // is present on the very first frame the new row mounts.
  const synchronousAdded = useMemo(() => {
    if (prevScopeRef.current !== scopeKey) return EMPTY_SET
    if (seenRef.current === null || prefersReducedMotion()) return EMPTY_SET
    const added = computeNewItemIds(seenRef.current, ids)
    return added.size > 0 ? added : EMPTY_SET
  }, [idKey, scopeKey])

  useEffect(() => {
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey
      seenRef.current = new Set(ids)
      for (const t of timersRef.current.values()) window.clearTimeout(t)
      timersRef.current.clear()
      setEntering(prev => (prev.size === 0 ? prev : new Set()))
      return
    }

    if (seenRef.current === null) {
      seenRef.current = new Set(ids)
      return
    }

    const added = computeNewItemIds(seenRef.current, ids)
    seenRef.current = new Set(ids)

    if (added.size === 0 || prefersReducedMotion()) return

    setEntering(prev => {
      const next = new Set(prev)
      for (const id of added) next.add(id)
      return next
    })

    for (const id of added) {
      const existingTimer = timersRef.current.get(id)
      if (existingTimer !== undefined) window.clearTimeout(existingTimer)
      const timer = window.setTimeout(() => {
        timersRef.current.delete(id)
        setEntering(prev => {
          if (!prev.has(id)) return prev
          const next = new Set(prev)
          next.delete(id)
          return next
        })
      }, ROW_ENTER_DURATION_MS + 40)
      timersRef.current.set(id, timer)
    }
  }, [idKey, scopeKey])

  useEffect(() => {
    return () => {
      for (const t of timersRef.current.values()) window.clearTimeout(t)
      timersRef.current.clear()
    }
  }, [])

  return useMemo(() => {
    if (synchronousAdded.size === 0) return entering
    if (entering.size === 0) return synchronousAdded
    const merged = new Set(entering)
    for (const id of synchronousAdded) merged.add(id)
    return merged
  }, [entering, synchronousAdded])
}
