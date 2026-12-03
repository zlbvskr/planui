import { useCallback, useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { database } from '../data/client'
import { usePlannerCommands } from '../data/queries'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import { readWishesSnapshot } from '../data/wishes'
import type { Wish, WishFolder } from '../domain/types'
import {
  DsButton,
  DsCard,
  DsChip,
  DsEmptyState,
  DsIcon,
  DsRow,
  DsStackTransition,
} from '../ds/components'
import { useDismissMenu } from '../ds/useDismissMenu'
import { useEdgeSwipeBack } from '../ds/useEdgeSwipeBack'
import { DsBackRow } from '../ds/DsBackRow'
import { useNewItemIds } from '../ds/useNewItemIds'
import {
  formatWishMeta,
  pluralWishes,
  wishFolderDotColor,
  wishProgressPercent,
} from './wishHelpers'
import { WishCreateSheet } from './WishCreateSheet'
import { WishEditorOverlay } from './WishEditorOverlay'
import { WishFolderOverlay } from './WishFolderOverlay'
import { loadNavState, saveNavPatch, saveTabScroll, usePersistedTabScroll, type HeaderBackAction } from '../ui/navigation-state'
import { historyStack } from '../ui/history-stack'
import { showUndoToast } from '../ui/undo-toast'
import { BottomDockPortal } from '../ui/BottomDockContext'
import { t, useLocale, type TranslationKey } from '../i18n'
import { useCurrency } from '../settings/preferences'
import './wishes.css'

type WishFilter = 'active' | 'received' | 'all'

const WISH_FILTER_OPTIONS: readonly { value: WishFilter; labelKey: TranslationKey }[] = [
  { value: 'active', labelKey: 'filter.active' },
  { value: 'received', labelKey: 'filter.received' },
  { value: 'all', labelKey: 'filter.all' },
]

const STANDALONE_WISH_ACCENT = '#A8A8AE'

export function WishesView({
  db = database,
  onHeaderBackChange,
  isActive = true,
  resetRequest = 0,
}: {
  db?: PlannerDatabase
  onHeaderBackChange?: (back: HeaderBackAction | null) => void
  isActive?: boolean
  resetRequest?: number
}) {
  useLocale()
  useCurrency()
  const commands = usePlannerCommands(db)
  const result = useLiveQuery(() => attempt(() => readWishesSnapshot(db)), [db])
  const [filter, setFilter] = useState<WishFilter>('active')
  const [filterMenuOpen, setFilterMenuOpen] = useState(false)
  const [openFolderId, setOpenFolderId] = useState<string | null>(() => loadNavState().wishesFolderId)
  const [createOpen, setCreateOpen] = useState(false)
  const [editWish, setEditWish] = useState<Wish | null>(null)
  const [editFolder, setEditFolder] = useState<{ folder: WishFolder; initialDelete: boolean } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')
  const filterAnchorRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const prevResetRequestRef = useRef(resetRequest)
  const [suppressNavAnim, setSuppressNavAnim] = useState(false)
  const prevNavKeyRef = useRef<string | null>(null)

  useEffect(() => {
    if (resetRequest !== prevResetRequestRef.current) {
      prevResetRequestRef.current = resetRequest
      setFilterMenuOpen(false)
      setCreateOpen(false)
      setEditWish(null)
      setEditFolder(null)
      setSuppressNavAnim(false)
      setOpenFolderId(null)
      saveNavPatch({ wishesFolderId: null })
      saveTabScroll('wishes', 0)
      if (scrollRef.current) scrollRef.current.scrollTop = 0
    }
  }, [resetRequest])

  const closeFilterMenu = useCallback(() => setFilterMenuOpen(false), [])
  useDismissMenu(filterMenuOpen, filterAnchorRef, closeFilterMenu)

  const headerFolder =
    result?.ok && openFolderId
      ? result.value.folders.find(f => f.id === openFolderId) ?? null
      : null

  useEffect(() => {
    if (!onHeaderBackChange) return
    if (headerFolder) {
      onHeaderBackChange({
        label: headerFolder.title,
        onBack: () => {
          setSuppressNavAnim(false)
          setOpenFolderId(null)
        },
        onLongPress: () => setEditFolder({ folder: headerFolder, initialDelete: false }),
      })
    } else {
      onHeaderBackChange(null)
    }
  }, [onHeaderBackChange, headerFolder?.id, headerFolder?.title])

  useEffect(() => () => onHeaderBackChange?.(null), [onHeaderBackChange])

  const resolvedFolderId = headerFolder ? headerFolder.id : null
  const isLoaded = Boolean(result?.ok)

  useEffect(() => {
    if (!isLoaded) return
    saveNavPatch({ wishesFolderId: resolvedFolderId })
  }, [isLoaded, resolvedFolderId])

  useEffect(() => {
    if (!isActive || !resolvedFolderId) return
    const entryId = `wishes:folder:${resolvedFolderId}`
    historyStack.push(entryId, 'level', ({ fromSystemSwipe }) => {
      setSuppressNavAnim(fromSystemSwipe)
      setOpenFolderId(null)
    })
    return () => {
      historyStack.remove(entryId)
    }
  }, [isActive, resolvedFolderId])

  usePersistedTabScroll('wishes', scrollRef, isLoaded)

  useEdgeSwipeBack(scrollRef, isActive && openFolderId !== null, () => {
    setSuppressNavAnim(false)
    setOpenFolderId(null)
  })

  const navKey = resolvedFolderId ? `folder:${resolvedFolderId}` : 'root'
  const navDepth = resolvedFolderId ? 1 : 0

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
            <p className="ds-t-meta wish-status" role="status">{t('common.loading')}</p>
          </section>
        </div>
        <BottomDockPortal active={isActive}>
          <div className="day-dock">
            <div className="ds-filter-dock" aria-hidden="true" />
          </div>
        </BottomDockPortal>
      </>
    )
  }
  if (!result.ok) return <p className="ds-field-error wish-status" role="alert">{result.error.message}</p>

  const snapshot = result.value
  const foldersSorted = [...snapshot.folders].sort((a, b) => a.order - b.order)
  const folderIndexById = new Map(foldersSorted.map((f, i) => [f.id, i]))
  const currentFolder = openFolderId ? foldersSorted.find(f => f.id === openFolderId) ?? null : null
  const activeFolderId = currentFolder ? currentFolder.id : null
  const currentFolderColor = currentFolder
    ? wishFolderDotColor(folderIndexById.get(currentFolder.id) ?? 0)
    : STANDALONE_WISH_ACCENT

  const nextWishOrder = snapshot.wishes.reduce((max, w) => Math.max(max, w.order), -1) + 1
  const nextFolderOrder = snapshot.folders.reduce((max, f) => Math.max(max, f.order), -1) + 1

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
    const hasWishes = snapshot.wishes.some(w => w.wishFolderId === folder.id)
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

  const filterMatches = (wish: Wish) =>
    filter === 'active' ? !wish.purchasedAt : filter === 'received' ? Boolean(wish.purchasedAt) : true

  const sortWishes = (list: Wish[]) =>
    [...list].sort((a, b) => {
      const doneDiff = Number(Boolean(a.purchasedAt)) - Number(Boolean(b.purchasedAt))
      return doneDiff !== 0 ? doneDiff : a.order - b.order
    })

  const rootStandaloneWishes = sortWishes(
    snapshot.wishes.filter(w => w.wishFolderId === null && filterMatches(w)),
  )

  const receivedAllWishes = sortWishes(snapshot.wishes.filter(w => Boolean(w.purchasedAt)))

  const folderWishes = currentFolder
    ? sortWishes(snapshot.wishes.filter(w => w.wishFolderId === currentFolder.id && filterMatches(w)))
    : []

  const filterOption = WISH_FILTER_OPTIONS.find(o => o.value === filter)
  const filterLabel = t(filterOption?.labelKey ?? 'filter.active')

  const renderWishRows = (wishes: Wish[], accentColor?: string) => (
    <DsCard flush>
      <ul className="ds-row-list">
        {wishes.map(wish => {
          const isBusy = busyId === wish.id
          const progress = wishProgressPercent(wish)
          const rowAccent =
            accentColor ??
            (wish.wishFolderId !== null
              ? wishFolderDotColor(folderIndexById.get(wish.wishFolderId) ?? 0)
              : STANDALONE_WISH_ACCENT)

          return (
            <DsRow
              key={wish.id}
              checkbox
              done={Boolean(wish.purchasedAt)}
              entering={newWishIds.has(wish.id)}
              collapseOnComplete={filter === 'active'}
              collapseOnSwipeLeft
              title={wish.title}
              meta={formatWishMeta(wish)}
              bottomProgress={
                progress !== null
                  ? { value: progress, color: rowAccent, label: t('wishes.savedPercent', { percent: progress }) }
                  : undefined
              }
              onToggleCheck={() => {
                if (!isBusy) void togglePurchased(wish)
              }}
              onTap={() => setEditWish(wish)}
              onLongPress={() => setEditWish(wish)}
              onSwipeLeft={() => {
                if (!isBusy) void deleteWishQuick(wish)
              }}
              /* Swipe right intentionally disabled in Wishes */
            />
          )
        })}
      </ul>
    </DsCard>
  )

  return (
    <>
      <DsStackTransition
        navKey={navKey}
        depth={navDepth}
        suppressAnimation={suppressNavAnim}
      >
        <div ref={scrollRef} className="section-scroll wish-scroll">
          <section className="wish-view" aria-label={t('nav.wishes')}>
            {actionError && (
              <p role="alert" className="ds-field-error">
                {actionError}
              </p>
            )}

            {/* FOLDER LEVEL */}
            {currentFolder && (
              <>
                {!onHeaderBackChange && (
                  <DsBackRow
                    label={currentFolder.title}
                    onBack={() => {
                      setSuppressNavAnim(false)
                      setOpenFolderId(null)
                    }}
                    onLongPress={() => setEditFolder({ folder: currentFolder, initialDelete: false })}
                  />
                )}
                {folderWishes.length > 0 ? (
                  renderWishRows(folderWishes, currentFolderColor)
                ) : (
                  <DsEmptyState
                    icon="wishes"
                    message={filter === 'received' ? t('wishes.emptyReceived') : t('wishes.empty')}
                    actionLabel={filter === 'received' ? undefined : t('wishes.createAction')}
                    onAction={filter === 'received' ? undefined : () => setCreateOpen(true)}
                  />
                )}
              </>
            )}

            {/* ROOT LEVEL */}
            {!currentFolder && (
              <>
                {filter !== 'received' && foldersSorted.length > 0 && (
                  <DsCard flush>
                    <ul className="ds-row-list">
                      {foldersSorted.map((folder, index) => {
                        const count = snapshot.wishes.filter(
                          w => w.wishFolderId === folder.id && filterMatches(w),
                        ).length
                        const isEmptyFolder = !snapshot.wishes.some(w => w.wishFolderId === folder.id)
                        return (
                          <DsRow
                            key={folder.id}
                            dotColor={wishFolderDotColor(index)}
                            entering={newFolderIds.has(folder.id)}
                            collapseOnSwipeLeft={isEmptyFolder}
                            title={folder.title}
                            meta={pluralWishes(count)}
                            onTap={() => {
                              setSuppressNavAnim(false)
                              setOpenFolderId(folder.id)
                            }}
                            onLongPress={() => setEditFolder({ folder, initialDelete: false })}
                            onSwipeLeft={() => {
                              if (busyId !== folder.id) void handleSwipeDeleteFolder(folder)
                            }}
                          />
                        )
                      })}
                    </ul>
                  </DsCard>
                )}

                {filter === 'received' ? (
                  receivedAllWishes.length > 0 ? (
                    renderWishRows(receivedAllWishes)
                  ) : (
                    <DsEmptyState icon="wishes" message={t('wishes.emptyReceived')} />
                  )
                ) : (
                  <>
                    {rootStandaloneWishes.length > 0 && renderWishRows(rootStandaloneWishes, STANDALONE_WISH_ACCENT)}
                    {foldersSorted.length === 0 && rootStandaloneWishes.length === 0 && (
                      <DsEmptyState
                        icon="wishes"
                        message={t('wishes.empty')}
                        actionLabel={t('wishes.createAction')}
                        onAction={() => setCreateOpen(true)}
                      />
                    )}
                  </>
                )}
              </>
            )}
          </section>
        </div>
      </DsStackTransition>

      {/* Single bottom layer above nav */}
      <BottomDockPortal active={isActive}>
        <div className="day-dock">
          <div className="ds-filter-dock">
            <div className="ds-filter-anchor" ref={filterAnchorRef}>
              <DsChip
                active={filter !== 'active'}
                aria-haspopup="menu"
                aria-expanded={filterMenuOpen}
                onClick={() => setFilterMenuOpen(open => !open)}
              >
                <span>{filterLabel}</span>
                <DsIcon name="chevronDown" size={14} />
              </DsChip>
              {filterMenuOpen && (
                <div className="ds-filter-menu" role="menu" aria-label={t('wishes.filterAria')}>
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
              )}
            </div>

            <DsButton
              variant="circle-primary"
              aria-label={t('common.add')}
              onClick={() => setCreateOpen(true)}
            >
              <DsIcon name="plus" />
            </DsButton>
          </div>
        </div>
      </BottomDockPortal>

      <WishCreateSheet
        open={createOpen}
        db={db}
        folders={foldersSorted}
        initialFolderId={activeFolderId}
        nextWishOrder={nextWishOrder}
        nextFolderOrder={nextFolderOrder}
        onClose={() => setCreateOpen(false)}
      />

      {editWish && (
        <WishEditorOverlay
          key={editWish.id}
          db={db}
          wish={editWish}
          folders={foldersSorted}
          initialFolderId={activeFolderId}
          nextOrder={nextWishOrder}
          close={() => setEditWish(null)}
        />
      )}

      {editFolder && (
        <WishFolderOverlay
          key={`${editFolder.folder.id}-${editFolder.initialDelete}`}
          db={db}
          folder={editFolder.folder}
          initialDelete={editFolder.initialDelete}
          wishCount={snapshot.wishes.filter(w => w.wishFolderId === editFolder.folder.id).length}
          nextOrder={nextFolderOrder}
          onDeleted={() => {
            if (openFolderId === editFolder.folder.id) setOpenFolderId(null)
          }}
          close={() => setEditFolder(null)}
        />
      )}
    </>
  )
}
