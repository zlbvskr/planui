import type { ReactNode } from 'react'

export type DsBadgeTone =
  | 'neutral'
  | 'solid'
  | 'success'
  | 'warning'
  | 'danger'
  | 'memory'
  | 'locked'
  | 'outline'

export function DsBadge({
  tone = 'neutral',
  dotColor,
  numeric = false,
  className = '',
  children,
}: {
  tone?: DsBadgeTone
  dotColor?: string
  numeric?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <span
      className={`ds-badge ${numeric ? 'ds-num' : ''} ${className}`.trim()}
      data-tone={tone}
    >
      {dotColor ? (
        <span
          className="ds-badge-dot"
          aria-hidden="true"
          style={{ background: dotColor }}
        />
      ) : null}
      <span className="ds-badge-label">{children}</span>
    </span>
  )
}
