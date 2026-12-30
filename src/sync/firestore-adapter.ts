import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  startAfter,
  Timestamp,
  where,
  writeBatch,
  type DocumentData,
  type Firestore,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore'
import { stageReplacement } from './replacement'
import { ASSISTANT_TABLE_NAMES } from '../data/assistant-schema'
import { SYNC_TABLE_NAMES, type SyncTableName } from '../data/sync-tracking'
import { firestoreDb, handleFirestoreError, OperationType } from './firebase'
import {
  SYNC_PUSH_BATCH_LIMIT,
  type CloudSyncDoc,
  type DocTransactionDecision,
  type DocTransactionResult,
  type FirestoreSyncAdapter,
  type PullDocEvent,
} from './types'

const FETCH_PAGE_SIZE = 500

function extractServerMillis(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (value && typeof value === 'object' && typeof (value as Timestamp).toMillis === 'function') {
    return (value as Timestamp).toMillis()
  }
  return null
}

function parseCloudDoc(raw: Record<string, unknown> | undefined): CloudSyncDoc | null {
  if (!raw) return null
  return {
    data:
      raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)
        ? (raw.data as Record<string, unknown>)
        : null,
    deleted: raw.deleted === true,
    clientModifiedAt: typeof raw.clientModifiedAt === 'number' ? raw.clientModifiedAt : 0,
    deviceId: typeof raw.deviceId === 'string' ? raw.deviceId : '',
    serverUpdatedAt: extractServerMillis(raw.serverUpdatedAt),
  }
}

export function createFirestoreSyncAdapter(firestore: Firestore = firestoreDb): FirestoreSyncAdapter {
  return {
    async runDocTransaction(
      uid: string,
      table: SyncTableName,
      recordId: string,
      resolver: (cloudDoc: CloudSyncDoc | null) => Promise<DocTransactionDecision> | DocTransactionDecision,
    ): Promise<DocTransactionResult> {
      const docPath = `users/${uid}/${table}/${recordId}`
      const docRef = doc(firestore, 'users', uid, table, recordId)
      try {
        const txResult = await runTransaction(firestore, async tx => {
          const snap = await tx.get(docRef)
          const cloudDoc = snap.exists()
            ? parseCloudDoc(snap.data() as Record<string, unknown>)
            : null
          const decision = await resolver(cloudDoc)
          if (decision.action === 'write') {
            tx.set(docRef, {
              ...decision.payload,
              serverUpdatedAt: serverTimestamp(),
            })
            return { outcome: 'committed' as const, payload: decision.payload }
          }
          if (decision.action === 'cloud-wins') {
            return {
              outcome: 'cloud-wins' as const,
              serverVersion: decision.serverVersion,
              cloudDoc: decision.cloudDoc,
            }
          }
          return {
            outcome: 'skipped' as const,
            serverVersion: decision.serverVersion,
          }
        })

        if (txResult.outcome !== 'committed') {
          return txResult
        }

        const committedSnap = await getDoc(docRef)
        const serverVersion =
          extractServerMillis(committedSnap.data()?.serverUpdatedAt) ?? Date.now()
        return {
          outcome: 'committed',
          serverVersion,
          payload: txResult.payload,
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, docPath)
      }
    },

    subscribeTableSince(
      uid: string,
      table: SyncTableName,
      sinceServerMs: number,
      onBatch: (events: PullDocEvent[], maxServerMs: number | null, serverConfirmed: boolean) => void,
      onError: (error: unknown) => void,
    ): () => void {
      const colPath = `users/${uid}/${table}`
      const colRef = collection(firestore, 'users', uid, table)
      const cursor = Math.max(0, sinceServerMs)
      const q = query(
        colRef,
        where('serverUpdatedAt', '>', Timestamp.fromMillis(cursor)),
        orderBy('serverUpdatedAt', 'asc'),
      )

      return onSnapshot(
        q,
        { includeMetadataChanges: true },
        snapshot => {
          const events: PullDocEvent[] = []
          let maxServerMs: number | null = null
          for (const change of snapshot.docChanges()) {
            if (change.type === 'removed') continue
            const raw = change.doc.data() as Record<string, unknown>
            const serverMs = extractServerMillis(raw.serverUpdatedAt)
            // Skip unacknowledged local pending writes where serverTimestamp() is not yet resolved
            if (serverMs === null) continue
            if (maxServerMs === null || serverMs > maxServerMs) {
              maxServerMs = serverMs
            }
            const parsed = parseCloudDoc(raw)
            if (!parsed) continue
            events.push({
              table,
              recordId: change.doc.id,
              doc: parsed,
            })
          }
          const serverConfirmed = !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites
          onBatch(events, maxServerMs, serverConfirmed)
        },
        error => {
          try {
            handleFirestoreError(error, OperationType.LIST, colPath)
          } catch (structuredError) {
            onError(structuredError)
          }
        },
      )
    },

    async hasCloudData(uid: string): Promise<boolean> {
      for (const table of SYNC_TABLE_NAMES) {
        const colPath = `users/${uid}/${table}`
        const colRef = collection(firestore, 'users', uid, table)
        try {
          const q = query(colRef, where('deleted', '==', false), limit(1))
          // An offline cache miss is not proof that the user's cloud is empty.
          const snap = await getDocsFromServer(q)
          if (!snap.empty) {
            return true
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.LIST, colPath)
        }
      }
      return false
    },

    async fetchAllCloudDocs(uid: string): Promise<PullDocEvent[]> {
      const allEvents: PullDocEvent[] = []
      for (const table of SYNC_TABLE_NAMES) {
        const colPath = `users/${uid}/${table}`
        const colRef = collection(firestore, 'users', uid, table)
        let cursorDoc: QueryDocumentSnapshot<DocumentData> | null = null
        try {
          while (true) {
            const q: Query<DocumentData> = cursorDoc
              ? query(colRef, orderBy(documentId()), startAfter(cursorDoc), limit(FETCH_PAGE_SIZE))
              : query(colRef, orderBy(documentId()), limit(FETCH_PAGE_SIZE))
            const snap: QuerySnapshot<DocumentData> = await getDocsFromServer(q)
            if (snap.empty) break
            for (const docSnap of snap.docs) {
              const parsed = parseCloudDoc(docSnap.data() as Record<string, unknown>)
              if (!parsed) continue
              allEvents.push({
                table,
                recordId: docSnap.id,
                doc: parsed,
              })
            }
            if (snap.docs.length < FETCH_PAGE_SIZE) break
            cursorDoc = snap.docs[snap.docs.length - 1] ?? null
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.LIST, colPath)
        }
      }
      return allEvents
    },

    async replaceCloudAtomically(uid, writes, active) {
      if (!writes.length) return
      // One server commit, including tombstones. Never fall back to clearing
      // collections if the transaction exceeds the service's limits.
      await runTransaction(firestore, async tx => {
        const ref = (item: typeof writes[number]) => doc(firestore, 'users', uid, item.table, item.recordId)
        await stageReplacement(writes, async item => {
          const snap = await tx.get(ref(item))
          return parseCloudDoc(snap.data())
        }, item => {
          tx.set(ref(item), { ...item.payload, serverUpdatedAt: serverTimestamp() })
        }, active)
      })
    },

    async deleteAllUserCloudData(uid: string): Promise<number> {
      let deletedCount = 0
      for (const table of SYNC_TABLE_NAMES) {
        const colPath = `users/${uid}/${table}`
        const colRef = collection(firestore, 'users', uid, table)
        try {
          while (true) {
            const q = query(colRef, limit(SYNC_PUSH_BATCH_LIMIT))
            const snap = await getDocs(q)
            if (snap.empty) break
            const batch = writeBatch(firestore)
            for (const docSnap of snap.docs) {
              batch.delete(docSnap.ref)
            }
            await batch.commit()
            deletedCount += snap.docs.length
            if (snap.docs.length < SYNC_PUSH_BATCH_LIMIT) break
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, colPath)
        }
      }
      return deletedCount
    },

    async deleteAssistantCloudData(uid: string): Promise<number> {
      let deletedCount = 0
      for (const table of ASSISTANT_TABLE_NAMES) {
        const colPath = `users/${uid}/${table}`
        const colRef = collection(firestore, 'users', uid, table)
        try {
          while (true) {
            const q = query(colRef, limit(SYNC_PUSH_BATCH_LIMIT))
            const snap = await getDocs(q)
            if (snap.empty) break
            const batch = writeBatch(firestore)
            for (const docSnap of snap.docs) {
              batch.delete(docSnap.ref)
            }
            await batch.commit()
            deletedCount += snap.docs.length
            if (snap.docs.length < SYNC_PUSH_BATCH_LIMIT) break
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, colPath)
        }
      }
      return deletedCount
    },
  }
}
