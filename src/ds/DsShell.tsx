import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { isTopmostDialog, trapDialogTab } from './DsBottomSheet'
import { useOverlayPresence } from './useOverlayPresence'
import { DsIcon, type DsIconName } from './DsIcon'
import { DsIconButton } from './DsPrimitives'
import { useLayoutMode, type LayoutMode } from './useMediaQuery'
import type { NavTabId } from '../ui/navigation-state'
import type { ResolvedTheme } from '../settings/preferences'
import { t, useLocale } from '../i18n'

interface InspectorContextValue {
  hostEl: HTMLDivElement | null
  layoutMode: LayoutMode
  assistantDocked: boolean
  setTaskVisible?: (visible: boolean) => void
}

const InspectorRailContext = createContext<InspectorContextValue>({
  hostEl: null,
  layoutMode: 'mobile',
  assistantDocked: false,
})

// Trigger on selection so tapping a previously hidden task also reveals it.
export function useInspectorTask() {
  const { setTaskVisible } = useContext(InspectorRailContext)
  const [id, setId] = useState<string | null>(null)
  const guard = useRef<((action: () => void) => void) | null>(null)
  const select = useCallback((next: string | null, onSelected?: () => void) => {
    if (next) setTaskVisible?.(true)
    const apply = () => {
      setId(next)
      onSelected?.()
    }
    if (next !== id && guard.current) guard.current(apply)
    else apply()
  }, [id, setTaskVisible])
  // Actions already confirmed inside the editor must not prompt twice.
  const close = useCallback(() => {
    setId(null)
    setTaskVisible?.(false)
  }, [setTaskVisible])
  return [id, select, guard, close] as const
}

export function useDesktopInspectorAvailable(): boolean {
  const ctx = useContext(InspectorRailContext)
  return ctx.layoutMode !== 'mobile' && ctx.hostEl !== null
}

/**
 * Portals view-specific contextual inspector UI into the Desktop Bento right rail.
 * Only renders when `active` is true and the desktop Bento shell inspector host is mounted.
 */
export function DsInspectorSlot({
  active,
  children,
}: {
  active: boolean
  children: ReactNode
}) {
  const { hostEl, layoutMode } = useContext(InspectorRailContext)
  if (!active || layoutMode === 'mobile' || !hostEl) return null
  return createPortal(children, hostEl)
}

export interface BentoNavItem {
  id: NavTabId
  label: string
  icon: DsIconName
  count?: number
}

export interface BentoFolderLink {
  id: string
  title: string
  color: string
  projectCount: number
}

export function DsShell({
  activeTab,
  navItems,
  folders,
  resolvedTheme,
  centerTitle,
  centerSubtitle,
  centerActions,
  syncSlot,
  assistantDocked,
  assistantBusy = false,
  assistantHasPlan = false,
  assistantSlot,
  tabletInspectorOpen,
  setTaskVisible,
  updateReady,
  onToggleTabletInspector,
  onSelectTab,
  onSelectFolder,
  onQuickNew,
  onOpenSearch,
  onToggleTheme,
  onOpenAssistant,
  onOpenSettings,
  mobileShell,
  children,
}: {
  activeTab: NavTabId
  navItems: readonly BentoNavItem[]
  folders: readonly BentoFolderLink[]
  resolvedTheme: ResolvedTheme
  centerTitle: ReactNode
  centerSubtitle?: string
  centerActions?: ReactNode
  syncSlot?: ReactNode
  assistantDocked: boolean
  assistantBusy?: boolean
  assistantHasPlan?: boolean
  assistantSlot?: ReactNode
  tabletInspectorOpen: boolean
  setTaskVisible: (visible: boolean) => void
  updateReady: boolean
  onToggleTabletInspector: () => void
  onSelectTab: (tab: NavTabId) => void
  onSelectFolder: (folderId: string) => void
  onQuickNew: () => void
  onOpenSearch: () => void
  onToggleTheme: () => void
  onOpenAssistant: () => void
  onOpenSettings: () => void
  mobileShell: ReactNode
  children: ReactNode
}) {
  const locale = useLocale()
  const layoutMode = useLayoutMode()
  const [hostEl, setHostEl] = useState<HTMLDivElement | null>(null)
  const isDesktop = layoutMode === 'desktop'
  const isTablet = layoutMode === 'tablet'

  const hasInspector = activeTab !== 'balance'
  const modal = isTablet && ((hasInspector && tabletInspectorOpen) || assistantDocked)
  const showTabletInspector = useOverlayPresence(modal || null)
  const panelRef = useRef<HTMLElement>(null)
  const lastTrigger = useRef<HTMLElement | null>(null)
  const dismiss = useRef(onToggleTabletInspector)
  dismiss.current = onToggleTabletInspector

  useLayoutEffect(() => {
    if (!modal || !panelRef.current) return
    const panel = panelRef.current
    const trigger = lastTrigger.current
    panel.focus({ preventScroll: true })
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isTopmostDialog(panel)) return
      if (event.key === 'Tab') trapDialogTab(event, panel)
      if (event.key === 'Escape') {
        event.preventDefault()
        dismiss.current()
      }
    }
    window.addEventListener('keydown', keyDown)
    return () => {
      window.removeEventListener('keydown', keyDown)
      // Remove inert before returning focus, even if another sheet just closed.
      queueMicrotask(() => {
        if (trigger?.isConnected && !document.querySelector('[aria-modal="true"][role="dialog"]:not([data-state="closing"])')) {
          trigger.focus({ preventScroll: true })
        }
      })
    }
  }, [modal])

  if (layoutMode === 'mobile') {
    return (
      <InspectorRailContext.Provider value={{ hostEl: null, layoutMode: 'mobile', assistantDocked: false }}>
        {mobileShell}
      </InspectorRailContext.Provider>
    )
  }

  const showInspectorColumn = (isDesktop && hasInspector) || modal || assistantDocked

  const inspectorNode = (
    <aside ref={panelRef} className="bento-inspector" role={modal ? 'dialog' : undefined}
      aria-modal={modal || undefined} tabIndex={modal ? -1 : undefined} aria-label={t('shell.inspector', undefined, locale)}>
      {modal && !assistantDocked && (
        <div className="bento-tablet-dismiss">
          <DsIconButton variant="subtle" aria-label={t('common.close', undefined, locale)} onClick={onToggleTabletInspector}>
            <DsIcon name="close" size={18} />
          </DsIconButton>
        </div>
      )}
      {assistantSlot ? (
        <div className="bento-inspector-assistant" hidden={!assistantDocked}>{assistantSlot}</div>
      ) : null}
      <div
        ref={setHostEl}
        className="bento-inspector-host"
        hidden={assistantDocked}
      />
    </aside>
  )

  return (
    <InspectorRailContext.Provider value={{ hostEl, layoutMode, assistantDocked, setTaskVisible }}>
      <div
        className="bento-shell"
        onFocusCapture={event => {
          if (!modal && event.target instanceof HTMLElement && event.currentTarget.contains(event.target)) {
            lastTrigger.current = event.target
          }
        }}
        data-mode={layoutMode}
        data-assistant-docked={assistantDocked ? 'true' : 'false'}
        data-has-inspector={showInspectorColumn ? 'true' : 'false'}
      >
        <aside inert={modal} className="bento-sidebar" aria-label="Navigation">
          <div className="bento-brand-row">
            <div className="bento-brand">
              <span className="bento-brand-mark" aria-hidden="true">
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
                  <rect x="2" y="2" width="5" height="12" rx="1.5" fill="currentColor" />
                  <rect x="9" y="2" width="5" height="5" rx="1.5" fill="currentColor" opacity="0.85" />
                  <rect x="9" y="9" width="5" height="5" rx="1.5" fill="currentColor" opacity="0.55" />
                </svg>
              </span>
              <span className="bento-brand-name">PlanUI</span>
            </div>
            {syncSlot}
          </div>

          <button
            type="button"
            className="bento-search-trigger"
            onClick={onOpenSearch}
            aria-label={`${t('shell.quickSearch', undefined, locale)} (Ctrl+K)`}
          >
            <DsIcon name="search" size={15} />
            <span className="bento-search-trigger-label">{t('shell.quickSearch', undefined, locale)}</span>
            <kbd className="bento-kbd">Ctrl K</kbd>
          </button>

          <button
            type="button"
            className="bento-primary-cta"
            onClick={onQuickNew}
          >
            <DsIcon name="plus" size={16} />
            <span>{t('shell.newTask', undefined, locale)}</span>
          </button>

          <div className="bento-sidebar-scroll">
            <nav className="bento-nav" aria-label={t('cmdPalette.groupNav', undefined, locale)}>
              {navItems.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className="bento-nav-item"
                  aria-current={activeTab === item.id ? 'page' : undefined}
                  onClick={() => onSelectTab(item.id)}
                >
                  <DsIcon name={item.icon} size={18} />
                  <span className="bento-nav-item-label">{item.label}</span>
                  {item.count !== undefined && item.count > 0 ? (
                    <span className="bento-nav-item-count ds-num">{item.count}</span>
                  ) : null}
                </button>
              ))}
            </nav>

            <div className="bento-folders-section">
              <div className="bento-section-title">{t('shell.foldersHeading', undefined, locale)}</div>
              {folders.length === 0 ? (
                <div className="ds-t-tertiary" style={{ padding: '4px 10px', fontSize: '0.75rem' }}>
                  {t('shell.noFolders', undefined, locale)}
                </div>
              ) : (
                folders.map(folder => (
                  <button
                    key={folder.id}
                    type="button"
                    className="bento-folder-btn"
                    onClick={() => onSelectFolder(folder.id)}
                  >
                    <span className="bento-folder-dot" style={{ background: folder.color }} aria-hidden="true" />
                    <span className="bento-folder-title">{folder.title}</span>
                    {folder.projectCount > 0 ? (
                      <span className="bento-nav-item-count ds-num">{folder.projectCount}</span>
                    ) : null}
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="bento-sidebar-footer">
            <button
              type="button"
              className="bento-assistant-btn"
              aria-pressed={assistantDocked}
              onClick={onOpenAssistant}
            >
              <DsIcon name="assistant" size={16} />
              <span className="bento-nav-item-label">{t('shell.assistant', undefined, locale)}</span>
              {assistantBusy ? (
                <span
                  className="bento-assistant-status-dot"
                  data-busy="true"
                  aria-label={t('assistant.runningBackground', undefined, locale)}
                />
              ) : assistantHasPlan ? (
                <span
                  className="bento-assistant-status-dot"
                  aria-label={t('assistant.planTitle', undefined, locale)}
                />
              ) : null}
            </button>

            <div className="bento-footer-tools">
              <button
                type="button"
                className="bento-tool-pill"
                onClick={onToggleTheme}
                aria-label={resolvedTheme === 'dark' ? t('shell.switchToLight', undefined, locale) : t('shell.switchToDark', undefined, locale)}
              >
                <DsIcon name={resolvedTheme === 'dark' ? 'moon' : 'sun'} size={14} />
                <span>{resolvedTheme === 'dark' ? t('shell.themeDark', undefined, locale) : t('shell.themeLight', undefined, locale)}</span>
              </button>

              <DsIconButton
                variant="subtle"
                data-update-ready={updateReady || undefined}
                aria-label={[t('shell.settings', undefined, locale), updateReady && t('sw.updateReady', undefined, locale)].filter(Boolean).join(' · ')}
                onClick={onOpenSettings}
              >
                <DsIcon name="gear" size={16} />
              </DsIconButton>
            </div>
          </div>
        </aside>

        <div inert={modal} className="bento-center">
          <header className="bento-center-header">
            <div className="bento-center-title-wrap">
              <div className="bento-center-title">{centerTitle}</div>
              {centerSubtitle ? (
                <div className="bento-center-subtitle">{centerSubtitle}</div>
              ) : null}
            </div>
            <div className="bento-center-actions">
              {centerActions}
              {isTablet && hasInspector ? (
                <DsIconButton
                  variant="subtle"
                  aria-label={t('shell.toggleInspector', undefined, locale)}
                  aria-pressed={tabletInspectorOpen}
                  onClick={onToggleTabletInspector}
                >
                  <DsIcon name="panelRight" size={17} />
                </DsIconButton>
              ) : null}
            </div>
          </header>

          <div className="bento-center-body">{children}</div>
        </div>

        {isDesktop && showInspectorColumn ? inspectorNode : null}
        {isTablet ? (
          <div
            className="bento-inspector-backdrop ds-overlay-fade"
            data-state={modal ? 'open' : 'closing'}
            hidden={!showTabletInspector}
            inert={!modal}
            role="presentation"
            onClick={e => {
              if (e.target === e.currentTarget) onToggleTabletInspector()
            }}
          >
            {inspectorNode}
          </div>
        ) : null}
      </div>
    </InspectorRailContext.Provider>
  )
}
