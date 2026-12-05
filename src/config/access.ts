/**
 * Single-owner access control for the client.
 *
 * To change the owner, update ALL of:
 *   1. this constant,
 *   2. `firestore.rules` (the `isOwnerAccount()` function).
 *
 * The client gate is a UX layer; `firestore.rules` is the real enforcement.
 */
export const OWNER_EMAIL = 'rzaliubovskyi@ukr.net'

export function isOwnerEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && email.trim().toLowerCase() === OWNER_EMAIL
}

export type AuthGateDecision = 'signed-out' | 'owner' | 'denied'

export function evaluateAuthUser(user: { email?: string | null } | null | undefined): AuthGateDecision {
  if (!user) return 'signed-out'
  return isOwnerEmail(user.email) ? 'owner' : 'denied'
}
