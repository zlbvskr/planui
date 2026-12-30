import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { database } from '../data/client'
import { usePlannerCommands } from '../data/queries'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import { readWishesSnapshot } from '../data/wishes'
import { buildMissionGraph } from '../domain/mission-graph'
import { formatWishPrice, fromMinorUnits, wishFolderPath, wishFolderTotals } from '../domain/wishes'
import type { Wish, WishFolder } from '../domain/types'
import {
  DsBadge,
  DsButton,
  DsCard,
  DsChip,
  DsEmptyState,
  DsLoading,
  DsIcon,
  DsIconButton,
  DsInspectorSlot,
  DsRow,
  DsStackTransition,
  useIsDesktopLayout,
} from '../ds/components'
import { useDismissMenu } from '../ds/useDismissMenu'
import { InlineContentsButton } from '../ds/InlineContentsButton'
import { useEdgeSwipeBack } from '../ds/useEdgeSwipeBack'
import { useNewItemIds } from '../ds/useNewItemIds'
import {
  pluralWishes,
  wishFolderDotColor,
} from './wishHelpers'
import { WishRow } from './WishRow'
import { WishPriorityList } from './WishPriorityList'
import { WishCreateSheet } from './WishCreateSheet'
import { WishEditorOverlay } from './WishEditorOverlay'
import { WishFolderOverlay } from './WishFolderOverlay'
import { loadNavState, saveNavPatch, saveTabScroll, usePersistedTabScroll, type HeaderBackAction } from '../ui/navigation-state'
import { historyStack, type HistoryEntry } from '../ui/history-stack'
import { showUndoToast } from '../ui/undo-toast'
import { BottomDockPortal } from '../ui/BottomDockContext'
import { t, useLocale, type TranslationKey } from '../i18n'
import { useCurrency } from '../settings/preferences'
import { useToday } from '../useToday'
import './wishes.css'

type WishFilter = 'active' | 'received' | 'all' | 'available' | 'waiting' | 'locked'
type SeasonFilter = 'all' | NonNullable<Wish['seasonTag']>

const WISH_FILTER_OPTIONS: readonly { value: WishFilter; labelKey: TranslationKey }[] = [
  { value: 'active', labelKey: 'filter.active' },
  { value: 'available', labelKey: 'mission.state.available' },
  { value: 'waiting', labelKey: 'mission.state.waiting' },
  { value: 'locked', labelKey: 'mission.state.locked' },
  { value: 'received', labelKey: 'filter.received' },
  { value: 'all', labelKey: 'filter.all' },
]

const STANDALONE_WISH_ACCENT = '#A8A8AE'

export function WishesView({
  db = database,
  onHeaderBackChange,
  isActive = true,
  resetRequest = 0,
  openWishId,
  onOpened,
}: {
  db?: PlannerDatabase
  onHeaderBackChange?: (back: HeaderBackAction | null) => void
  isActive?: boolean
  resetRequest?: number
  openWishId?: string
  onOpened?: () => void
}) {
  const locale = useLocale()
  const isDesktopLayout = useIsDesktopLayout()
  useCurrency()
  const commands = usePlannerCommands(db)
  const result = useLiveQuery(() => attempt(() => readWishesSnapshot(db)), [db])
  const [filter, setFilter] = useState<WishFilter>('active')
  const [season, setSeason] = useState<SeasonFilter>('all')
  const [filterMenuOpen, setFilterMenuOpen] = useState(false)
  const [openFolderId, setOpenFolderId] = useState<string | null>(() => loadNavState().wishesFolderId)
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(new Set())
  const [createOpen, setCreateOpen] = useState(false)
  const [editWish, setEditWish] = useState<Wish | null>(null)
  const [editFolder, setEditFolder] = useState<{ folder: WishFolder; initialDelete: boolean } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [reordering, setReordering] = useState(false)
  const reorderPending = useRef(false)
  const [actionError, setActionError] = useState('')
  const filterAnchorRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const prevResetRequestRef = useRef(resetRequest)
  const [suppressNavAnim, setSuppressNavAnim] = useState(false)
  const prevNavKeyRef = useRef<string | null>(null)
  const pushedHistoryIds = useRef<string[]>([])

  useEffect(() => {
    if (resetRequest !== prevResetRequestRef.current) {
      prevResetRequestRef.current = resetRequest
      setFilterMenuOpen(false)
      setFilter('active')
      setSeason('all')
      setCreateOpen(false)
      setEditWish(null)
      setEditFolder(null)
      setSuppressNavAnim(false)
      setOpenFolderId(null)
      setCollapsedFolders(new Set())
      saveNavPatch({ wishesFolderId: null })
      saveTabScroll('wishes', 0)
      if (scrollRef.current) scrollRef.current.scrollTop = 0
    }
  }, [resetRequest])

  const closeFilterMenu = useCallback(() => setFilterMenuOpen(false), [])
  useDismissMenu(filterMenuOpen, filterAnchorRef, closeFilterMenu)

  const snapshot = result?.ok ? result.value : null
  const date = useToday(snapshot?.timeZone ?? 'UTC').toString()
  const graph = useMemo(() => snapshot && buildMissionGraph(snapshot, date), [snapshot, date])
  const folderMap = useMemo(() => new Map(snapshot?.folders.map(folder => [folder.id, folder])), [snapshot])
  const path = useMemo(() => wishFolderPath(folderMap, openFolderId), [folderMap, openFolderId])
  const headerFolder = path.at(-1)
  const navigate = useCallback((id: string | null, suppress = false) => {
    setSuppressNavAnim(suppress)
    setOpenFolderId(id)
  }, [])
  useEffect(() => {
    if (!isActive || !openWishId || !snapshot) return
    const wish = snapshot.wishes.find(item => item.id === openWishId)
    if (wish) {
      setFilter('active')
      setSeason('all')
      navigate(wish.wishFolderId)
      setEditWish(wish)
    }
    onOpened?.()
  }, [isActive, openWishId, snapshot, onOpened, navigate])

  const goBack = useCallback(() => navigate(headerFolder?.parentFolderId ?? null), [navigate, headerFolder?.parentFolderId])

  const parentFolder = path.length >= 2 ? path[path.length - 2] : null

  useEffect(() => {
    if (!onHeaderBackChange) return
    if (headerFolder) {
      onHeaderBackChange({
        label: parentFolder ? parentFolder.title : t('nav.wishes', undefined, locale),
        onBack: goBack,
        onLongPress: () => setEditFolder({ folder: headerFolder, initialDelete: false }),
      })
    } else {
      onHeaderBackChange(null)
    }
  }, [onHeaderBackChange, headerFolder, parentFolder, goBack, locale])

  useEffect(() => () => onHeaderBackChange?.(null), [onHeaderBackChange])

  const resolvedFolderId = headerFolder ? headerFolder.id : null
  const isLoaded = Boolean(result?.ok)

  useEffect(() => {
    if (!isLoaded) return
    saveNavPatch({ wishesFolderId: resolvedFolderId })
  }, [isLoaded, resolvedFolderId])

  useEffect(() => {
    const desired: HistoryEntry[] = isActive ? path.map((folder, index) => ({
      id: `wishes:level:${index + 1}`, kind: 'level',
      onPop: ({ fromSystemSwipe }) => navigate(folder.parentFolderId, fromSystemSwipe),
    })) : []
    const desiredIds = new Set(desired.map(entry => entry.id))
    historyStack.removeMany(pushedHistoryIds.current.filter(id => !desiredIds.has(id)))
    if (!historyStack.adoptLevels(desired)) {
      for (const entry of desired) historyStack.push(entry.id, entry.kind, entry.onPop)
    }
    pushedHistoryIds.current = desired.map(entry => entry.id)
  }, [isActive, path, navigate])

  useEffect(() => () => historyStack.removeMany(pushedHistoryIds.current), [])

  usePersistedTabScroll('wishes', scrollRef, isLoaded)

  useEdgeSwipeBack(scrollRef, isActive && resolvedFolderId !== null, goBack)

  const navKey = resolvedFolderId ? `folder:${resolvedFolderId}` : 'root'
  const navDepth = path.length

  useEffect(() => {
    if (!isLoaded) return
    if (prevNavKeyRef.current !== null && prevNavKeyRef.current !== navKey) {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = 0
        saveTabScroll('wishes', 0)
      }
    }
    prevNavKeyRef.current = navKey
  }, [isLoaded, navKey])

  const allWishIds = result?.ok ? result.value.wishes.map(w => w.id) : []
  const allFolderIds = result?.ok ? result.value.folders.map(f => f.id) : []
  const newWishIds = useNewItemIds(allWishIds, `${navKey}:${filter}`)
  const newFolderIds = useNewItemIds(allFolderIds, `${navKey}:${filter}`)

  if (!result) {
    return (
      <>
        <div className="section-scroll wish-scroll">
          <section className="wish-view" aria-label={t('nav.wishes')}>
            <DsLoading label={t('common.loading')} />
          </section>
        </div>
        {!isDesktopLayout && (
          <BottomDockPortal active={isActive}>
            <div className="day-dock">
              <div className="ds-filter-dock" aria-hidden="true" />
            </div>
          </BottomDockPortal>
        )}
      </>
    )
  }
  if (!result.ok) return <p className="ds-field-error wish-status" role="alert">{result.error.message}</p>
  if (!graph) return null

  const data = result.value
  const foldersSorted = data.folders
  const totals = wishFolderTotals(data.wishes, folderMap)
  const folderIndexById = new Map(foldersSorted.map((f, i) => [f.id, i]))
  const currentFolder = headerFolder ?? null
  const activeFolderId = currentFolder?.id ?? null
  const childFolders = foldersSorted.filter(folder => folder.parentFolderId === activeFolderId)
  const currentFolderColor = currentFolder
    ? wishFolderDotColor(folderIndexById.get(currentFolder.id) ?? 0)
    : STANDALONE_WISH_ACCENT

  const nextWishOrder = data.wishes.reduce((max, w) => Math.max(max, w.order), -1) + 1
  const nextFolderOrder = data.folders.reduce((max, f) => Math.max(max, f.order), -1) + 1

  async function togglePurchased(wish: Wish) {
    setBusyId(wish.id)
    setActionError('')
    const r = await attempt(() =>
      wish.purchasedAt ? commands.restoreWish(wish.id) : commands.purchaseWish(wish.id),
    )
    setBusyId(null)
    if (!r.ok) setActionError(r.error.message)
  }

  async function deleteWishQuick(wish: Wish) {
    setBusyId(wish.id)
    setActionError('')
    const r = await attempt(() => commands.deleteWish(wish.id, 'delete-wish'))
    setBusyId(null)
    if (!r.ok) {
      setActionError(r.error.message)
      return
    }
    showUndoToast({
      message: t('common.deletedToast', { title: r.value.wish.title }),
      onUndo: async () => {
        const res = await attempt(() => commands.restoreRecords(r.value.records))
        if (!res.ok) setActionError(res.error.message)
      },
    })
  }

  async function handleSwipeDeleteFolder(folder: WishFolder) {
    const hasWishes = data.wishes.some(w => w.wishFolderId === folder.id) || foldersSorted.some(child => child.parentFolderId === folder.id)
    if (hasWishes) {
      setEditFolder({ folder, initialDelete: true })
      return
    }
    setBusyId(folder.id)
    setActionError('')
    const r = await attempt(() => commands.removeContainer('wishFolders', folder.id))
    setBusyId(null)
    if (!r.ok) {
      setActionError(r.error.message)
      return
    }
    showUndoToast({
      message: t('common.deletedToast', { title: r.value.entity.title }),
      onUndo: async () => {
        const res = await attempt(() => commands.restoreRecords(r.value.records))
        if (!res.ok) setActionError(res.error.message)
      },
    })
  }

  const filterMatches = (wish: Wish) => {
    if (season !== 'all' && (wish.seasonTag ?? 'any') !== season) return false
    if (filter === 'all') return true
    if (filter === 'active') return !wish.purchasedAt
    if (filter === 'received') return Boolean(wish.purchasedAt)
    return graph.wish(wish.id).state === filter
  }

  const sortWishes = (list: Wish[]) =>
    [...list].sort((a, b) => {
      const doneDiff = Number(Boolean(a.purchasedAt)) - Number(Boolean(b.purchasedAt))
      return doneDiff !== 0 ? doneDiff : a.order - b.order
    })

  const rootStandaloneWishes = sortWishes(
    data.wishes.filter(w => w.wishFolderId === null && filterMatches(w)),
  )

  const receivedAllWishes = sortWishes(data.wishes.filter(filterMatches))

  const folderWishes = currentFolder
    ? sortWishes(data.wishes.filter(w => w.wishFolderId === currentFolder.id && filterMatches(w)))
    : []

  const filterOption = WISH_FILTER_OPTIONS.find(o => o.value === filter)
  const filterLabel = [t(filterOption?.labelKey ?? 'filter.active'), season !== 'all' && t(`wishes.season.${season}`)].filter(Boolean).join(' · ')
  const filtered = season !== 'all' || !['active', 'all'].includes(filter)
    || (filter === 'active' && data.wishes.some(wish => wish.wishFolderId === activeFolderId && wish.purchasedAt))
  const showAll = () => {
    setSeason('all')
    setFilter('all')
  }
  const emptyWishes = (
    <DsEmptyState
      icon="wishes"
      title={!filtered && !currentFolder ? t('nav.wishes', undefined, locale) : undefined}
      message={filter === 'received' && season === 'all' ? t('wishes.emptyReceived') : filtered ? t('wishes.emptyFiltered') : t('wishes.empty')}
      actionLabel={filtered ? t('filters.showAll') : t('wishes.createAction')}
      onAction={filtered ? showAll : () => setCreateOpen(true)}
    />
  )

  const settingsButton = (title: string, onClick: () => void) => (
    <DsIconButton
      variant="ghost"
      className="wish-settings"
      aria-label={t('wishes.itemSettings', { title })}
      onClick={onClick}
    >
      <DsIcon name="more" size={20} />
    </DsIconButton>
  )

  const folderTotal = (id: string) => [...(totals.get(id) ?? [])]
    .map(([currency, amount]) => formatWishPrice({ currency, amount: fromMinorUnits(amount) })).join(' · ')

  async function reorderWishes(ids: string[]) {
    if (reorderPending.current) return
    reorderPending.current = true
    setReordering(true)
    setActionError('')
    const saved = await attempt(() => commands.reorderWishes(ids))
    reorderPending.current = false
    setReordering(false)
    if (!saved.ok) setActionError(saved.error.message)
  }

  const renderWishRows = (wishes: Wish[], accentColor?: string, flat = false) => (
    <WishPriorityList
      wishes={wishes}
      scrollerRef={scrollRef}
      busy={reordering || busyId !== null}
      flat={flat}
      onReorder={ids => void reorderWishes(ids)}
      renderWish={(wish, reorder) => {
        const isBusy = busyId === wish.id
        const rowAccent = accentColor ?? (wish.wishFolderId
          ? wishFolderDotColor(folderIndexById.get(wish.wishFolderId) ?? 0)
          : STANDALONE_WISH_ACCENT)

        return (
          <WishRow
            key={wish.id}
            wish={wish}
            accentColor={rowAccent}
            mission={graph.wish(wish.id)}
            busy={isBusy}
            entering={newWishIds.has(wish.id)}
            collapseOnComplete={filter !== 'all' && filter !== 'received'}
            reorder={reorder}
            onToggleCheck={() => {
              if (!isBusy) void togglePurchased(wish)
            }}
            onEdit={() => setEditWish(wish)}
            onDelete={() => {
              if (!isBusy) void deleteWishQuick(wish)
            }}
          />
        )
      }}
    />
  )

  const renderFolderRows = (folders: readonly WishFolder[], nestedContainer = false) => folders.length > 0 && filter !== 'received' && (() => {
    const listMarkup = (
      <ul className="ds-row-list wish-folder-list">
        {folders.map(folder => {
          const wishes = sortWishes(data.wishes.filter(wish => wish.wishFolderId === folder.id && filterMatches(wish)))
          const nested = foldersSorted.filter(child => child.parentFolderId === folder.id)
          const expanded = !collapsedFolders.has(folder.id)
          const contentsId = `wish-folder-contents-${folder.id}`
          const color = wishFolderDotColor(folderIndexById.get(folder.id) ?? 0)
          const edit = () => setEditFolder({ folder, initialDelete: false })
          return (
            <DsRow
              key={folder.id}
              dotColor={color}
              entering={newFolderIds.has(folder.id)}
              title={folder.title}
              meta={[pluralWishes(wishes.length, locale), folderTotal(folder.id)].filter(Boolean).join(' · ')}
              onTap={() => navigate(folder.id)}
              onLongPress={edit}
              trailingAction={<>
                <InlineContentsButton title={folder.title} expanded={expanded} controls={contentsId} onToggle={() => {
                  setCollapsedFolders(previous => {
                    const next = new Set(previous)
                    if (next.has(folder.id)) next.delete(folder.id)
                    else next.add(folder.id)
                    return next
                  })
                }} />
                {settingsButton(folder.title, edit)}
              </>}
              onSwipeLeft={() => { if (busyId !== folder.id) void handleSwipeDeleteFolder(folder) }}
            >
              <div id={contentsId} className="inline-contents wish-folder-contents" hidden={!expanded}>
                {expanded && (nested.length || wishes.length ? (
                  <div className="inline-preview-groups">
                    {renderFolderRows(nested, true)}
                    {renderWishGroups(wishes, color, true)}
                  </div>
                ) : <p className="ds-t-meta wish-folder-empty">{t('wishes.emptyFolder', undefined, locale)}</p>)}
              </div>
            </DsRow>
          )
        })}
      </ul>
    )
    return nestedContainer ? <div className="ds-panel-inset">{listMarkup}</div> : <DsCard flush>{listMarkup}</DsCard>
  })()

  const renderWishGroups = (wishes: Wish[], accentColor?: string, flat = false) => {
    const general = wishes.filter(wish => wish.kind !== 'obligation')
    const obligations = wishes.filter(wish => wish.kind === 'obligation')
    return <>
      {general.length > 0 && renderWishRows(general, accentColor, flat)}
      {obligations.length > 0 && <section className="wish-obligations-section ds-stack-1" aria-label={t('wishes.obligations')}>
        <h2 className="ds-t-meta wish-section-heading">{t('wishes.obligations')}</h2>
        {renderWishRows(obligations, accentColor, flat)}
      </section>}
    </>
  }

  return (
    <>
      <DsStackTransition
        navKey={navKey}
        depth={navDepth}
        suppressAnimation={suppressNavAnim}
      >
        <div ref={scrollRef} className="section-scroll wish-scroll">
          <section className="wish-view" aria-label={t('nav.wishes')}>
            {isDesktopLayout && (
              <div className="bento-inline-toolbar">
                <div className="bento-month-toolbar-group">
                  {(['active', 'available', 'received', 'all'] as const).map(value => {
                    const opt = WISH_FILTER_OPTIONS.find(o => o.value === value)
                    if (!opt) return null
                    return (
                      <DsChip
                        key={value}
                        active={filter === value}
                        onClick={() => setFilter(value)}
                      >
                        {t(opt.labelKey, undefined, locale)}
                      </DsChip>
                    )
                  })}
                  <span className="bento-toolbar-sep" aria-hidden="true" />
                  {(['all', 'winter', 'warm'] as const).map(value => (
                    <DsChip
                      key={value}
                      active={season === value && value !== 'all'}
                      onClick={() => setSeason(value)}
                    >
                      {t(`wishes.season.${value}`, undefined, locale)}
                    </DsChip>
                  ))}
                </div>
                <DsChip active action onClick={() => setCreateOpen(true)}>
                  <DsIcon name="plus" size={14} />
                  <span>{t('common.add', undefined, locale)}</span>
                </DsChip>
              </div>
            )}
            {actionError && (
              <p role="alert" className="ds-field-error">
                {actionError}
              </p>
            )}

            {/* FOLDER LEVEL */}
            {currentFolder && (
              <>
                <div className="wish-folder-header">
                  <span
                    className="wish-folder-dot"
                    style={{ background: currentFolderColor }}
                    aria-hidden="true"
                  />
                  <div className="wish-folder-heading">
                    <h2 className="ds-t-card">{currentFolder.title}</h2>
                    {([pluralWishes(folderWishes.length, locale), folderTotal(currentFolder.id)].filter(Boolean).join(' · ')) && (
                      <p className="ds-t-meta ds-num">
                        {[pluralWishes(folderWishes.length, locale), folderTotal(currentFolder.id)].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </div>
                  {settingsButton(currentFolder.title, () => setEditFolder({ folder: currentFolder, initialDelete: false }))}
                </div>
                {renderFolderRows(childFolders)}
                {folderWishes.length > 0 ? (
                  renderWishGroups(folderWishes, currentFolderColor)
                ) : (filter === 'received' || childFolders.length === 0) && (
                  emptyWishes
                )}
              </>
            )}

            {/* ROOT LEVEL */}
            {!currentFolder && (
              <>
                {renderFolderRows(childFolders)}

                {filter === 'received' ? (
                  receivedAllWishes.length > 0 ? (
                    renderWishGroups(receivedAllWishes)
                  ) : (
                    emptyWishes
                  )
                ) : (
                  <>
                    {rootStandaloneWishes.length > 0 && renderWishGroups(rootStandaloneWishes, STANDALONE_WISH_ACCENT)}
                    {(childFolders.length === 0 || (filtered && !receivedAllWishes.length)) && rootStandaloneWishes.length === 0 && emptyWishes}
                  </>
                )}
              </>
            )}
          </section>
        </div>
      </DsStackTransition>

      {/* Single bottom layer above nav */}
      {!isDesktopLayout && (
        <BottomDockPortal active={isActive}>
          <div className="day-dock">
            <div className="ds-filter-dock">
              <div className="ds-filter-anchor" ref={filterAnchorRef}>
                <DsChip
                  active={filter !== 'active' || season !== 'all'}
                  aria-haspopup="menu"
                  aria-expanded={filterMenuOpen}
                  onClick={() => setFilterMenuOpen(open => !open)}
                >
                  <span>{filterLabel}</span>
                  <DsIcon name="chevronDown" size={14} />
                </DsChip>
                {filterMenuOpen && (
                  <div className="ds-filter-menu" role="menu" aria-label={t('wishes.filterAria')}>
                    <div className="wish-filter-group" role="group" aria-label={t('wishes.missionStateFilter')}>
                      {WISH_FILTER_OPTIONS.map(option => (
                      <button
                        key={option.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={filter === option.value}
                        className="ds-filter-option"
                        onClick={() => {
                          setFilter(option.value)
                          setFilterMenuOpen(false)
                        }}
                      >
                        <span>{t(option.labelKey)}</span>
                        {filter === option.value && <DsIcon name="check" size={16} />}
                      </button>
                      ))}
                    </div>
                    <div className="wish-filter-group" role="group" aria-label={t('wishes.seasonFilter')}>
                      {(['all', 'any', 'winter', 'warm'] as const).map(value => (
                        <button key={value} type="button" role="menuitemradio" className="ds-filter-option" aria-checked={season === value} onClick={() => {
                          setSeason(value)
                          setFilterMenuOpen(false)
                        }}>
                          <span>{t(`wishes.season.${value}`)}</span>
                          {season === value && <DsIcon name="check" size={16} />}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <DsButton
                variant="fab"
                aria-label={t('common.add')}
                onClick={() => setCreateOpen(true)}
              >
                <DsIcon name="plus" size={22} />
              </DsButton>
            </div>
          </div>
        </BottomDockPortal>
      )}

      {isDesktopLayout && (
        <DsInspectorSlot active={isActive}>
          <section className="ds-stack-3" aria-label={t('nav.wishes', undefined, locale)}>
            <div className="bento-inspector-head">
              <h2 className="ds-t-card">{currentFolder?.title ?? t('nav.wishes', undefined, locale)}</h2>
              <DsBadge tone="outline" numeric>
                {data.wishes.filter(w => !w.purchasedAt).length}
              </DsBadge>
            </div>
            <div className="ds-panel-inset">
              <div className="bento-inspector-metrics">
                <div className="bento-metric-cell">
                  <span className="ds-t-tertiary">{t('mission.state.available', undefined, locale)}</span>
                  <strong className="ds-t-card ds-num">
                    {data.wishes.filter(w => !w.purchasedAt && graph.wish(w.id).state === 'available').length}
                  </strong>
                </div>
                <div className="bento-metric-cell">
                  <span className="ds-t-tertiary">{t('filter.received', undefined, locale)}</span>
                  <strong className="ds-t-card ds-num">
                    {data.wishes.filter(w => Boolean(w.purchasedAt)).length}
                  </strong>
                </div>
              </div>
            </div>
            {foldersSorted.length > 0 && (
              <div className="ds-panel-inset ds-stack-1">
                <span className="ds-t-tertiary">{t('shell.foldersHeading', undefined, locale)}</span>
                <div className="ds-divider-list">
                  {foldersSorted.slice(0, 6).map(folder => (
                    <button
                      key={folder.id}
                      type="button"
                      className="bento-inspector-milestone-btn"
                      onClick={() => navigate(folder.id)}
                    >
                      <span className="bento-inspector-milestone-title">
                        {folder.title}
                      </span>
                      <span className="ds-t-meta ds-num bento-inspector-milestone-meta">{folderTotal(folder.id) || pluralWishes(data.wishes.filter(w => w.wishFolderId === folder.id && !w.purchasedAt).length, locale)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <p className="ds-t-meta">{t('inspector.wishesHint', undefined, locale)}</p>
          </section>
        </DsInspectorSlot>
      )}

      {createOpen && <WishCreateSheet
        links={data}
        db={db}
        folders={foldersSorted}
        initialFolderId={activeFolderId}
        nextWishOrder={nextWishOrder}
        nextFolderOrder={nextFolderOrder}
        onClose={() => setCreateOpen(false)}
      />}

      {editWish && (
        <WishEditorOverlay
          key={editWish.id}
          db={db}
          wish={editWish}
          folders={foldersSorted}
          links={data}
          mission={graph.wish(editWish.id)}
          close={() => setEditWish(null)}
        />
      )}

      {editFolder && (
        <WishFolderOverlay
          key={`${editFolder.folder.id}-${editFolder.initialDelete}`}
          db={db}
          folder={editFolder.folder}
          initialDelete={editFolder.initialDelete}
          folders={foldersSorted}
          onError={setActionError}
          onDeleted={() => {
            if (openFolderId === editFolder.folder.id) navigate(editFolder.folder.parentFolderId)
          }}
          close={() => setEditFolder(null)}
        />
      )}
    </>
  )
}
