import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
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
import { selectAssistantProfile } from '../assistant/settings'
import { selectBackupProfile } from '../backup/backup-reminder'
import { database, ensureInitialized, isDevDemo, selectDatabase } from '../data/client'
import { waitForIdleDbWrites } from '../data/coordination'
import { readLocalItem, removeLocalItem, writeLocalItem } from '../data/web-storage'
import { DsButton, DsLoading } from '../ds/components'
import { t, useLocale } from '../i18n'
import { firebaseAuth } from '../lib/firebase'
import { getFirstSignInCoordinator, getSyncEngine, setSyncStatusPatch } from '../sync'
import { prepareProfile, type LocalProfile } from './profiles'

const LOCAL_MODE_KEY = 'planui:auth.localMode.v1'

export interface AuthContextValue {
  user: User | null
  loading: boolean
  localMode: boolean
  authError: string | null
  signIn: () => Promise<void>
  signOut: () => Promise<void>
  continueLocal: () => void
  clearAuthError: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const locale = useLocale()
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [profileChoice, setProfileChoice] = useState<LocalProfile | null>(null)
  const [openingProfile, setOpeningProfile] = useState(false)
  const [localMode, setLocalMode] = useState<boolean>(() => isDevDemo || readLocalItem(LOCAL_MODE_KEY) === '1')
  const [authError, setAuthError] = useState<string | null>(null)

  useEffect(() => {
    if (isDevDemo) {
      selectAssistantProfile('demo')
      selectBackupProfile('demo')
      setLoading(false)
      return
    }
    let active = true
    let pageUid: string | null | undefined
    const unsubscribe = onAuthStateChanged(firebaseAuth, nextUser => {
      const nextUid = nextUser?.uid ?? null
      if (pageUid === nextUid) return
      if (pageUid !== undefined) {
        // Start with a fresh module graph and empty React/undo state. Outstanding
        // writes still belong to the old profile until the navigation completes.
        active = false
        setLoading(true)
        setProfileChoice(null)
        getFirstSignInCoordinator().reset()
        getSyncEngine().stop()
        void waitForIdleDbWrites(database.name).then(() => window.location.reload())
        return
      }
      pageUid = nextUid
      setUser(evaluateAuthUser(nextUser) === 'authenticated' ? nextUser : null)
      if (nextUser) {
        setLocalMode(false)
        removeLocalItem(LOCAL_MODE_KEY)
      }
      void prepareProfile(nextUid).then(profile => {
        if (!active) return
        if (profile.finishGuestChoice) {
          setProfileChoice(profile)
          return
        }
        selectDatabase(profile.name)
        setLoading(false)
      }).catch(() => {
        if (active) setAuthError(t('error.storageUnavailable'))
      })
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  async function finishGuestChoice(copy: boolean) {
    if (!profileChoice || openingProfile || !user) return
    setOpeningProfile(true)
    setAuthError(null)
    try {
      await profileChoice.finishGuestChoice?.(copy)
      if (user.uid !== firebaseAuth.currentUser?.uid) return
      selectDatabase(profileChoice.name)
      setProfileChoice(null)
      setLoading(false)
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : t('error.storageUnavailable'))
    } finally {
      setOpeningProfile(false)
    }
  }

  useEffect(() => {
    if (loading || isDevDemo) return
    const coordinator = getFirstSignInCoordinator()
    let active = true
    void ensureInitialized().then(() => {
      if (active) return coordinator.onAuthUserChanged(user)
    }).catch(() => {
      if (active) setSyncStatusPatch({ status: 'error', error: t('error.storageUnavailable') })
    })

    const syncNetworkStatus = () => {
      const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false
      const engine = getSyncEngine()
      if (online && user && coordinator.getState().phase === 'error') {
        void coordinator.onAuthUserChanged(user)
      } else if (engine.isRunning) {
        engine.notifyOnlineChange()
      } else {
        setSyncStatusPatch({ status: online ? 'idle' : 'offline' })
      }
    }

    syncNetworkStatus()
    window.addEventListener('online', syncNetworkStatus)
    window.addEventListener('offline', syncNetworkStatus)

    return () => {
      active = false
      window.removeEventListener('online', syncNetworkStatus)
      window.removeEventListener('offline', syncNetworkStatus)
    }
  }, [loading, user])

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
    removeLocalItem(LOCAL_MODE_KEY)
    try {
      await firebaseSignOut(firebaseAuth)
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : String(error))
    }
  }, [])

  const continueLocal = useCallback(() => {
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
      localMode,
      authError,
      signIn,
      signOut,
      continueLocal,
      clearAuthError,
    }),
    [user, loading, localMode, authError, signIn, signOut, continueLocal, clearAuthError],
  )

  if (loading) {
    return (
      <div className="auth-gate-screen">
        <div className="auth-gate-inner ds-stack-3">
          {profileChoice ? (
            <>
              <h1 className="ds-t-screen">{t('auth.copyGuestTitle', undefined, locale)}</h1>
              <p className="ds-t-meta">{user?.email || user?.displayName}</p>
              <p className="ds-t-body">{t('auth.copyGuestBody', undefined, locale)}</p>
              <DsButton disabled={openingProfile} onClick={() => void finishGuestChoice(false)}>
                {t('auth.keepSeparate', undefined, locale)}
              </DsButton>
              <DsButton variant="secondary" disabled={openingProfile} onClick={() => void finishGuestChoice(true)}>
                {t('auth.copyGuest', undefined, locale)}
              </DsButton>
              <DsButton variant="secondary" disabled={openingProfile} onClick={() => void signOut()}>
                {t('sync.cancelAndSignOut', undefined, locale)}
              </DsButton>
            </>
          ) : !authError && <DsLoading label={t('common.loading', undefined, locale)} />}
          {authError && (
            <>
              <p role="alert" className="ds-field-error">{authError}</p>
              <DsButton onClick={() => window.location.reload()}>{t('sync.retry', undefined, locale)}</DsButton>
            </>
          )}
        </div>
      </div>
    )
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider')
  }
  return ctx
}
