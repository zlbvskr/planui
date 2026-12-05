import { useEffect, useState } from 'react'
import { onAuthStateChanged, type User } from 'firebase/auth'
import { firebaseAuth } from './firebase'

export function useAuthUser(): { user: User | null; ready: boolean } {
  const [state, setState] = useState<{ user: User | null; ready: boolean }>(() => ({
    user: firebaseAuth.currentUser,
    ready: firebaseAuth.currentUser !== null,
  }))

  useEffect(() => {
    const unsub = onAuthStateChanged(firebaseAuth, nextUser => {
      setState({ user: nextUser, ready: true })
    })
    return unsub
  }, [])

  return state
}
