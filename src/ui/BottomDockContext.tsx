import { createContext, useContext } from 'react'
import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'

export const BottomDockContext = createContext<HTMLElement | null>(null)

export function BottomDockPortal({ active = true, children }: { active?: boolean; children: ReactNode }) {
  const target = useContext(BottomDockContext)
  if (!target) {
    return active ? <div className="app-bottom-dock-pane">{children}</div> : null
  }
  return createPortal(
    <div className="app-bottom-dock-pane" hidden={!active}>
      {children}
    </div>,
    target,
  )
}
