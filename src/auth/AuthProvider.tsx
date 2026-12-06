import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth'
import { evaluateAuthUser } from '../config/access'
import { readLocalItem, removeLocalItem, writeLocalItem } from '../data/web-storage'
import { firebaseAuth } from '../lib/firebase'
import { getFirstSignInCoordinator, getSyncEngine, setSyncStatusPatch } from '../sync'

const LOCAL_MODE_KEY = 'planui:auth.localMode.v1'

export interface AuthContextValue {
  user: User | null
  loading: boolean
  accessDenied: boolean
  deniedEmail: string | null
  localMode: boolean
  authError: string | null
  signIn: () => Promise<void>
  signOut: () => Promise<void>
  continueLocal: () => void
  clearAuthError: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const isDevDemo = import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('demo') === '1'
  const [user, setUser] = useState<User | null>(() => {
    const current = firebaseAuth.currentUser
    return evaluateAuthUser(current) === 'owner' ? current : null
  })
  const [loading, setLoading] = useState<boolean>(() => !isDevDemo && firebaseAuth.currentUser === null)
  const [accessDenied, setAccessDenied] = useState(false)
  const [deniedEmail, setDeniedEmail] = useState<string | null>(null)
  const [localMode, setLocalMode] = useState<boolean>(() => isDevDemo || readLocalItem(LOCAL_MODE_KEY) === '1')
  const [authError, setAuthError] = useState<string | null>(null)
  const rejectingNonOwnerRef = useRef(false)

  useEffect(() => {
    const coordinator = getFirstSignInCoordinator()

    const syncNetworkStatus = () => {
      const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false
      const engine = getSyncEngine()
      if (engine.isRunning) {
        engine.notifyOnlineChange()
      } else {
        setSyncStatusPatch({ status: online ? 'idle' : 'offline' })
      }
    }

    syncNetworkStatus()
    window.addEventListener('online', syncNetworkStatus)
    window.addEventListener('offline', syncNetworkStatus)

    const unsubAuth = onAuthStateChanged(firebaseAuth, nextUser => {
      const decision = evaluateAuthUser(nextUser)

      if (decision === 'denied' && nextUser) {
        rejectingNonOwnerRef.current = true
        setUser(null)
        setAccessDenied(true)
        setDeniedEmail(nextUser.email ?? null)
        setAuthError(null)
        setLoading(false)
        void coordinator.onAuthUserChanged(null)
        void firebaseSignOut(firebaseAuth).catch(() => undefined)
        return
      }

      if (decision === 'owner' && nextUser) {
        rejectingNonOwnerRef.current = false
        setUser(nextUser)
        setAccessDenied(false)
        setDeniedEmail(null)
        setAuthError(null)
        setLocalMode(false)
        removeLocalItem(LOCAL_MODE_KEY)
        setLoading(false)
        void coordinator.onAuthUserChanged(nextUser)
        return
      }

      // Signed out
      setUser(null)
      setLoading(false)
      if (rejectingNonOwnerRef.current) {
        rejectingNonOwnerRef.current = false
      }
      void coordinator.onAuthUserChanged(null)
    })

    return () => {
      window.removeEventListener('online', syncNetworkStatus)
      window.removeEventListener('offline', syncNetworkStatus)
      unsubAuth()
    }
  }, [])

  const signIn = useCallback(async () => {
    setAuthError(null)
    const provider = new GoogleAuthProvider()
    provider.setCustomParameters({ prompt: 'select_account' })
    try {
      await signInWithPopup(firebaseAuth, provider)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      if (!msg.includes('popup-closed-by-user') && !msg.includes('cancelled-popup-request')) {
        setAuthError(msg)
      }
    }
  }, [])

  const signOut = useCallback(async () => {
    setAuthError(null)
    setAccessDenied(false)
    setDeniedEmail(null)
    setLocalMode(true)
    writeLocalItem(LOCAL_MODE_KEY, '1')
    try {
      await firebaseSignOut(firebaseAuth)
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : String(error))
    }
  }, [])

  const continueLocal = useCallback(() => {
    setAccessDenied(false)
    setDeniedEmail(null)
    setAuthError(null)
    setLocalMode(true)
    writeLocalItem(LOCAL_MODE_KEY, '1')
  }, [])

  const clearAuthError = useCallback(() => {
    setAuthError(null)
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      accessDenied,
      deniedEmail,
      localMode,
      authError,
      signIn,
      signOut,
      continueLocal,
      clearAuthError,
    }),
    [user, loading, accessDenied, deniedEmail, localMode, authError, signIn, signOut, continueLocal, clearAuthError],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider')
  }
  return ctx
}
