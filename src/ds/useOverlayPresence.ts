import { useEffect, useState } from 'react'
import { resolveMotionDuration } from './motion'

/** Retain the last visible content while a dismissed overlay fades out. */
export function useOverlayPresence<T>(content: T | null) {
  const [retained, setRetained] = useState(content)
  useEffect(() => {
    if (content !== null) {
      setRetained(content)
      return
    }
    if (retained === null) return
    const timer = window.setTimeout(() => setRetained(null), resolveMotionDuration('small', 'close'))
    return () => window.clearTimeout(timer)
  }, [content, retained])
  return content ?? retained
}
