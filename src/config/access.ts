/**
 * Open multi-user access evaluation for the client.
 *
 * Any authenticated Firebase user can sign in and sync their own isolated
 * `/users/{uid}/...` namespace enforced by `firestore.rules`.
 */
export type AuthGateDecision = 'signed-out' | 'authenticated'

export function evaluateAuthUser(
  user: { uid?: string | null; email?: string | null } | null | undefined,
): AuthGateDecision {
  if (!user) return 'signed-out'
  return 'authenticated'
}
