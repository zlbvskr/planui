import { StorageError } from '../data/errors'
import { t } from '../i18n'
import { getSyncStatus, setSyncStatusPatch, subscribeSyncStatus, type SyncStatusSnapshot } from './status'

type Message =
  | { type: 'dirty' | 'hello' }
  | { type: 'flush'; id: string }
  | { type: 'status'; state: SyncStatusSnapshot; accepted?: string; ready?: boolean }

// Only the tab holding the Web Lock talks to Firestore. Each tab does have its
// own sync status store and transaction hooks, despite sharing IndexedDB.
export function openSyncChannel(
  dbName: string,
  uid: string,
  onDirty: () => void,
  onFlush: () => void,
) {
  if (typeof BroadcastChannel === 'undefined') return null
  let channel: BroadcastChannel
  try {
    channel = new BroadcastChannel('planui:sync:' + JSON.stringify([dbName, uid]))
  } catch {
    return null
  }

  let leader = false
  let unsubscribe: (() => void) | undefined
  const pending = new Map<string, () => void>()
  function post(message: Message) {
    channel.postMessage(message)
  }
  function report(accepted?: string) {
    post({ type: 'status', state: getSyncStatus(), accepted })
  }

  channel.onmessage = ({ data }: MessageEvent<Message>) => {
    if (data.type === 'status') {
      if (leader) return
      setSyncStatusPatch(data.state)
      if (data.accepted) pending.get(data.accepted)?.()
      if (data.ready) {
        for (const id of pending.keys()) post({ type: 'flush', id })
      }
      return
    }
    if (!leader) return
    if (data.type === 'dirty') onDirty()
    if (data.type === 'hello') report()
    if (data.type === 'flush') {
      onFlush()
      report(data.id)
    }
  }
  post({ type: 'hello' })

  return {
    becomeLeader() {
      leader = true
      unsubscribe = subscribeSyncStatus(report)
      post({ type: 'status', state: getSyncStatus(), ready: true })
      // We may have acquired the lock while waiting for the old leader.
      if (pending.size) onFlush()
      for (const resolve of pending.values()) resolve()
    },
    notifyDirty() {
      post({ type: 'dirty' })
    },
    requestFlush() {
      const id = crypto.randomUUID()
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new StorageError('unavailable', t('sync.leaderUnavailable')))
        }, 8000)
        pending.set(id, () => {
          clearTimeout(timer)
          pending.delete(id)
          resolve()
        })
        post({ type: 'flush', id })
      })
    },
    close() {
      unsubscribe?.()
      for (const resolve of pending.values()) resolve()
      channel.close()
    },
  }
}
