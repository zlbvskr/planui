import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { DsBadge } from './DsBadge'
import { isTopmostDialog, trapDialogTab } from './DsBottomSheet'
import { DsIcon, type DsIconName } from './DsIcon'
import { t, useLocale } from '../i18n'

export interface CommandPaletteEntry {
  id: string
  group: 'nav' | 'actions' | 'tasks' | 'projects' | 'folders' | 'goals' | 'wishes' | 'events' | 'routines'
  title: string
  meta?: string
  badge?: string
  icon: DsIconName
  keywords?: string
  onSelect: () => void
}

const GROUP_ORDER: readonly CommandPaletteEntry['group'][] = [
  'nav',
  'actions',
  'tasks',
  'events',
  'routines',
  'projects',
  'folders',
  'goals',
  'wishes',
]

export function DsCommandPalette({
  open,
  entries,
  onClose,
}: {
  open: boolean
  entries: readonly CommandPaletteEntry[]
  onClose: () => void
}) {
  const locale = useLocale()
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (open) {
      previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setQuery('')
      setActiveIndex(0)
      requestAnimationFrame(() => inputRef.current?.focus())
    } else if (previousFocusRef.current) {
      const prev = previousFocusRef.current
      previousFocusRef.current = null
      if (prev.isConnected) prev.focus({ preventScroll: true })
    }
  }, [open])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) {
      return entries.slice(0, 24)
    }
    return entries
      .filter(entry => {
        const hay = `${entry.title} ${entry.meta ?? ''} ${entry.badge ?? ''} ${entry.keywords ?? ''}`.toLowerCase()
        return hay.includes(q)
      })
      .sort((a, b) => Number(b.title.toLowerCase() === q) - Number(a.title.toLowerCase() === q))
      .slice(0, 32)
  }, [entries, query])

  const grouped = useMemo(() => {
    return GROUP_ORDER.map(group => ({
      group,
      items: filtered.filter(item => item.group === group),
    })).filter(bucket => bucket.items.length > 0)
  }, [filtered])

  const flatItems = useMemo(() => grouped.flatMap(g => g.items), [grouped])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopmostDialog(dialogRef.current)) return
      if (event.key === 'Tab' && dialogRef.current) {
        trapDialogTab(event, dialogRef.current)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      } else if (event.key === 'ArrowDown') {
        event.preventDefault()
        setActiveIndex(idx => (flatItems.length ? (idx + 1) % flatItems.length : 0))
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        setActiveIndex(idx => (flatItems.length ? (idx - 1 + flatItems.length) % flatItems.length : 0))
      } else if (event.key === 'Enter' && flatItems[activeIndex]) {
        event.preventDefault()
        const target = flatItems[activeIndex]!
        onClose()
        target.onSelect()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, flatItems, activeIndex, onClose])

  useEffect(() => {
    if (open) dialogRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, activeIndex])

  if (!open) return null

  const groupLabel = (group: CommandPaletteEntry['group']): string => {
    switch (group) {
      case 'nav': return t('cmdPalette.groupNav', undefined, locale)
      case 'actions': return t('cmdPalette.groupActions', undefined, locale)
      case 'events': return t('month.eventsTitle', undefined, locale)
      case 'routines': return t('routines.title', undefined, locale)
      case 'tasks': return t('cmdPalette.groupTasks', undefined, locale)
      case 'projects': return t('cmdPalette.groupProjects', undefined, locale)
      case 'folders': return t('cmdPalette.groupFolders', undefined, locale)
      case 'goals': return t('cmdPalette.groupGoals', undefined, locale)
      case 'wishes': return t('cmdPalette.groupWishes', undefined, locale)
    }
  }

  let runningIndex = 0
  const node = (
    <div
      className="bento-cmdk-backdrop"
      role="presentation"
      onClick={e => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        className="bento-cmdk-dialog"
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t('cmdPalette.title', undefined, locale)}
      >
        <div className="bento-cmdk-input-row">
          <DsIcon name="search" size={17} />
          <input
            ref={inputRef}
            type="text"
            className="bento-cmdk-input"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={t('cmdPalette.placeholder', undefined, locale)}
            aria-label={t('cmdPalette.placeholder', undefined, locale)}
          />
          <button
            type="button"
            className="bento-kbd"
            aria-label={t('common.close', undefined, locale)}
            onClick={onClose}
          >
            <span className="bento-cmdk-esc">Esc</span>
            <span className="bento-cmdk-close"><DsIcon name="close" size={18} /></span>
          </button>
        </div>

        <div className="bento-cmdk-list" role="listbox">
          {grouped.length === 0 ? (
            <div className="bento-cmdk-empty">{t('cmdPalette.empty', undefined, locale)}</div>
          ) : (
            grouped.map(bucket => (
              <div key={bucket.group}>
                <div className="bento-cmdk-group-title">{groupLabel(bucket.group)}</div>
                {bucket.items.map(item => {
                  const index = runningIndex++
                  const active = index === activeIndex
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className="bento-cmdk-item"
                      data-active={active ? 'true' : undefined}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => {
                        onClose()
                        item.onSelect()
                      }}
                    >
                      <DsIcon name={item.icon} size={17} />
                      <span className="bento-cmdk-item-copy">
                        <span className="bento-cmdk-item-title">{item.title}</span>
                        {item.meta ? <span className="bento-cmdk-item-meta">{item.meta}</span> : null}
                      </span>
                      {item.badge ? <DsBadge tone="neutral">{item.badge}</DsBadge> : null}
                    </button>
                  )
                })}
              </div>
            ))
          )}
        </div>

        <div className="bento-cmdk-footer">
          <span>{t('cmdPalette.hint', undefined, locale)}</span>
          <span className="ds-num">{flatItems.length}</span>
        </div>
      </div>
    </div>
  )

  const portalRoot = document.getElementById('root') ?? document.body
  return createPortal(node, portalRoot)
}
