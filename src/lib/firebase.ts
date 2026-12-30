import { getApps, initializeApp, type FirebaseApp } from 'firebase/app'
import { browserLocalPersistence, getAuth, setPersistence, type Auth } from 'firebase/auth'
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  type Firestore,
} from 'firebase/firestore'
import rawConfig from '../../firebase-applet-config.json'

function readEnvOverride(key: string): string | undefined {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env
  const val = env?.[key]?.trim()
  return val && val.length > 0 ? val : undefined
}

const firebaseConfig = {
  apiKey: readEnvOverride('VITE_FIREBASE_API_KEY') ?? rawConfig.apiKey,
  authDomain: readEnvOverride('VITE_FIREBASE_AUTH_DOMAIN') ?? rawConfig.authDomain,
  projectId: readEnvOverride('VITE_FIREBASE_PROJECT_ID') ?? rawConfig.projectId,
  storageBucket: readEnvOverride('VITE_FIREBASE_STORAGE_BUCKET') ?? rawConfig.storageBucket,
  messagingSenderId: readEnvOverride('VITE_FIREBASE_MESSAGING_SENDER_ID') ?? rawConfig.messagingSenderId,
  appId: readEnvOverride('VITE_FIREBASE_APP_ID') ?? rawConfig.appId,
}

const firestoreDatabaseId =
  readEnvOverride('VITE_FIREBASE_DATABASE_ID') ?? rawConfig.firestoreDatabaseId

export const firebaseApp: FirebaseApp =
  getApps().length > 0 ? getApps()[0]! : initializeApp(firebaseConfig)

export const firebaseAuth: Auth = getAuth(firebaseApp)

if (typeof window !== 'undefined') {
  void setPersistence(firebaseAuth, browserLocalPersistence).catch(() => undefined)
}

function initMemoryFirestore(app: FirebaseApp, databaseId?: string): Firestore {
  try {
    return initializeFirestore(
      app,
      { localCache: memoryLocalCache() },
      databaseId,
    )
  } catch {
    return databaseId ? getFirestore(app, databaseId) : getFirestore(app)
  }
}

export const firestoreDb: Firestore = initMemoryFirestore(firebaseApp, firestoreDatabaseId)
