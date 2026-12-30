import { useEffect, useState } from 'react'

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia(query).matches
  })

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia(query)
    const update = () => setMatches(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [query])

  return matches
}

export type LayoutMode = 'mobile' | 'tablet' | 'desktop'

export function useLayoutMode(): LayoutMode {
  const isTabletUp = useMediaQuery('(min-width: 900px)')
  const isDesktop = useMediaQuery('(min-width: 1200px)')
  if (isDesktop) return 'desktop'
  if (isTabletUp) return 'tablet'
  return 'mobile'
}

export function useIsDesktopLayout(): boolean {
  return useMediaQuery('(min-width: 900px)')
}
