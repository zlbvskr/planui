export type RebaseGuard = {
  targetTop: number
  oldTop: number
  until: number
}

export const TOUCH_EDGE_RECENTER_MARGIN = 480
export const REBASE_SETTLE_TOLERANCE = 600
export const REBASE_MIN_DELTA = 720

export function shouldDeferRecenter(params: {
  touching: boolean
  scrollTop: number
  maxScrollTop: number
}): boolean {
  if (!params.touching) return false
  if (params.maxScrollTop <= TOUCH_EDGE_RECENTER_MARGIN * 2) return false
  return (
    params.scrollTop > TOUCH_EDGE_RECENTER_MARGIN &&
    params.scrollTop < params.maxScrollTop - TOUCH_EDGE_RECENTER_MARGIN
  )
}

export function classifyPostRebaseScroll(
  guard: RebaseGuard,
  scrollTop: number,
  now: number,
): 'accept' | 'reject-stale' | 'expired' {
  if (now > guard.until) return 'expired'
  const distFromTarget = Math.abs(scrollTop - guard.targetTop)
  if (distFromTarget <= REBASE_SETTLE_TOLERANCE) return 'accept'
  const distFromOld = Math.abs(scrollTop - guard.oldTop)
  if (distFromOld < distFromTarget && distFromTarget > REBASE_MIN_DELTA) {
    return 'reject-stale'
  }
  return 'accept'
}
