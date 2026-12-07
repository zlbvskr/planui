import type { CSSProperties } from 'react'
import { t, useLocale } from '../i18n'
import { DsIcon } from './DsIcon'
import { DsIconButton } from './DsPrimitives'

export function InlineContentsButton({ title, expanded, controls, onToggle, className = '', style }: {
  title: string
  expanded: boolean
  controls: string
  onToggle: () => void
  className?: string
  style?: CSSProperties
}) {
  const locale = useLocale()
  return (
    <DsIconButton
      className={`inline-contents-button ${className}`}
      style={style}
      aria-label={t(expanded ? 'common.collapseContents' : 'common.expandContents', { title }, locale)}
      aria-expanded={expanded}
      aria-controls={controls}
      onClick={onToggle}
    >
      <DsIcon name="chevronDown" size={18} />
    </DsIconButton>
  )
}
