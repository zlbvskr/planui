import { useCallback, useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { database } from '../data/client'
import { usePlannerCommands } from '../data/queries'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import { readBalanceSnapshot } from '../data/balance'
import { balanceFocusLists } from '../domain/balance'
import type { LifeArea } from '../domain/types'
import {
  DsBadge,
  DsButton,
  DsCard,
  DsChip,
  DsEmptyState,
  DsIcon,
  DsInspectorSlot,
  DsRow,
  useIsDesktopLayout,
} from '../ds/components'
import { useDismissMenu } from '../ds/useDismissMenu'
import { useNewItemIds } from '../ds/useNewItemIds'
import { useDragReorder } from '../drag/useDragReorder'
import { BalanceFocus } from './BalanceFocus'
import { BalanceSphereRow } from './BalanceSphereRow'
import { BalanceWheel } from './BalanceWheel'
import { SphereCreateOverlay } from './SphereCreateOverlay'
import { SphereSheet } from './SphereSheet'
import { saveTabScroll, usePersistedTabScroll } from '../ui/navigation-state'
import { BottomDockPortal } from '../ui/BottomDockContext'
import { showUndoToast } from '../ui/undo-toast'
import { t, useLocale, type TranslationKey } from '../i18n'
import './balance.css'

type BalanceMode = 'active' | 'archive'

const BALANCE_FILTER_OPTIONS: readonly { value: BalanceMode; labelKey: TranslationKey }[] = [
  { value: 'active', labelKey: 'filter.active' },
  { value: 'archive', labelKey: 'filter.archive' },
]

export function BalanceView({
  db = database,
  isActive = true,
  resetRequest = 0,
}: {
  db?: PlannerDatabase
  isActive?: boolean
  resetRequest?: number
}) {
  const locale = useLocale()
  const isDesktopLayout = useIsDesktopLayout()
  const cmd = usePlannerCommands(db)
  const result = useLiveQuery(() => attempt(() => readBalanceSnapshot(db)), [db])
  const [mode, setMode] = useState<BalanceMode>('active')
  const [filterMenuOpen, setFilterMenuOpen] = useState(false)
  const [selectedSheet, setSelectedSheet] = useState<{
    sphereId: string
    initialAction?: 'delete' | 'archive'
  } | null>(null)
  const [creating, setCreating] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState('')

  const filterAnchorRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const prevResetRequestRef = useRef(resetRequest)

  usePersistedTabScroll('balance', scrollRef, Boolean(result?.ok))

  const {
    dragState,
    registerEl: registerRowEl,
    start: startReorder,
    move: handleMoveReorder,
    end: handleEndReorder,
    cancel: handleCancelReorder,
  } = useDragReorder<undefined, HTMLLIElement>({
    axis: 'y',
    scrollerRef: scrollRef,
    siblingGap: 0,
    fallbackSize: 56,
    swapRatio: 0.52,
    onCommit: nextIds => {
      void commitReorder(nextIds)
    },
  })

  useEffect(() => {
    if (resetRequest !== prevResetRequestRef.current) {
      prevResetRequestRef.current = resetRequest
      setSelectedSheet(null)
      setCreating(false)
      setFilterMenuOpen(false)
      saveTabScroll('balance', 0)
      if (scrollRef.current) scrollRef.current.scrollTop = 0
    }
  }, [resetRequest])

  const closeFilterMenu = useCallback(() => setFilterMenuOpen(false), [])
  useDismissMenu(filterMenuOpen, filterAnchorRef, closeFilterMenu)

  const activeIds = result?.ok ? result.value.activeSpheres.map(s => s.id) : []
  const archivedIds = result?.ok ? result.value.archivedSpheres.map(s => s.id) : []
  const newActiveIds = useNewItemIds(activeIds, `${mode}:${result?.ok ? '1' : '0'}`)
  const newArchivedIds = useNewItemIds(archivedIds, `${mode}:${result?.ok ? '1' : '0'}`)

  if (!result) {
    return (
      <>
        <div className="section-scroll">
          <section className="balance-view" aria-label={t('nav.balance')}>
            <div className="balance-wheel-wrap">
              <div className="balance-wheel-placeholder" aria-hidden="true" />
            </div>
            <p className="ds-t-meta balance-status" role="status">{t('common.loading')}</p>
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
  if (!result.ok) return <p className="ds-field-error balance-status" role="alert">{result.error.message}</p>

  const snapshot = result.value

  const orderedActiveSpheres: LifeArea[] = dragState
    ? dragState.orderIds
        .map(id => snapshot.activeSpheres.find(s => s.id === id))
        .filter((s): s is LifeArea => Boolean(s))
    : snapshot.activeSpheres

  const focus = balanceFocusLists(orderedActiveSpheres, snapshot.latestBySphere, 3)
  const selectedSphere = selectedSheet
    ? snapshot.spheres.find(s => s.id === selectedSheet.sphereId) ?? null
    : null
  const nextOrder = snapshot.activeSpheres.reduce((max, s) => Math.max(max, s.order), -1) + 1
  const filterOption = BALANCE_FILTER_OPTIONS.find(o => o.value === mode)
  const filterLabel = t(filterOption?.labelKey ?? 'filter.active')

  function handleStartReorder(sphereId: string, pointerId: number, clientY: number) {
    if (snapshot.activeSpheres.length < 2) return
    startReorder({
      id: sphereId,
      pointerId,
      clientPos: clientY,
      initialIds: snapshot.activeSpheres.map(s => s.id),
      meta: undefined,
    })
  }

  async function commitReorder(nextIds: string[]) {
    setError('')
    const r = await attempt(() => cmd.reorderSpheres(nextIds))
    if (!r.ok) setError(r.error.message)
  }

  async function quickArchive(sphere: LifeArea) {
    const goalsCount = snapshot.goalCountsBySphere.get(sphere.id) ?? 0
    if (goalsCount > 0) {
      setSelectedSheet({ sphereId: sphere.id, initialAction: 'archive' })
      return
    }
    setBusyId(sphere.id)
    setError('')
    const r = await attempt(() => cmd.archiveSphere(sphere.id, null))
    setBusyId(null)
    if (!r.ok) setError(r.error.message)
  }

  async function handleSwipeDeleteSphere(sphere: LifeArea) {
    const historyCount = (snapshot.historyBySphere.get(sphere.id) ?? []).length
    const goalsCount = snapshot.goalCountsBySphere.get(sphere.id) ?? 0
    if (historyCount > 0 || goalsCount > 0) {
      setSelectedSheet({ sphereId: sphere.id, initialAction: 'delete' })
      return
    }
    setBusyId(sphere.id)
    setError('')
    const r = await attempt(() => cmd.deleteUnusedSphere(sphere.id, 'delete-unused-sphere'))
    setBusyId(null)
    if (!r.ok) {
      setError(r.error.message)
      return
    }
    showUndoToast({
      message: t('common.deletedToast', { title: r.value.sphere.name }),
      onUndo: async () => {
        const res = await attempt(() => cmd.restoreRecords(r.value.records))
        if (!res.ok) setError(res.error.message)
      },
    })
  }

  async function restoreSphere(id: string) {
    setBusyId(id)
    setError('')
    const r = await attempt(() => cmd.restoreSphere(id))
    setBusyId(null)
    if (!r.ok) setError(r.error.message)
  }

  return (
    <>
      <div className="section-scroll" ref={scrollRef}>
        <section className="balance-view" aria-label={t('nav.balance')}>
          {isDesktopLayout && (
            <div className="bento-inline-toolbar">
              <div className="bento-month-toolbar-group">
                {BALANCE_FILTER_OPTIONS.map(option => (
                  <DsChip
                    key={option.value}
                    active={mode === option.value}
                    onClick={() => setMode(option.value)}
                  >
                    {t(option.labelKey, undefined, locale)}
                  </DsChip>
                ))}
              </div>
              <DsChip active action onClick={() => setCreating(true)}>
                <DsIcon name="plus" size={14} />
                <span>{t('common.add', undefined, locale)}</span>
              </DsChip>
            </div>
          )}
          {error && (
            <p className="ds-field-error" role="alert">
              {error}
            </p>
          )}

          {mode === 'active' &&
            (orderedActiveSpheres.length === 0 ? (
              <DsEmptyState
                icon="balance"
                message={t('balance.emptySpheres')}
                actionLabel={t('balance.createAction')}
                onAction={() => setCreating(true)}
              />
            ) : (
              <>
                <BalanceWheel
                  spheres={orderedActiveSpheres}
                  latestBySphere={snapshot.latestBySphere}
                  selectedSphereId={selectedSheet?.sphereId ?? null}
                  defaultSphereId={isDesktopLayout ? undefined : (focus.boost[0] ?? focus.keep[0])?.sphere.id}
                  onSelect={sphereId => setSelectedSheet({ sphereId })}
                />

                {!isDesktopLayout && (
                  snapshot.latestBySphere.size === 0 ? (
                    <p className="ds-t-meta balance-rate-hint">{t('balance.rateHint')}</p>
                  ) : (
                    <BalanceFocus
                      boost={focus.boost}
                      keep={focus.keep}
                      onSelect={sphereId => setSelectedSheet({ sphereId })}
                    />
                  )
                )}

                <DsCard flush>
                  <ul className="balance-sphere-list" aria-label={t('balance.spheresAria')}>
                    {orderedActiveSpheres.map((sphere, idx) => {
                      const latest = snapshot.latestBySphere.get(sphere.id) ?? null
                      const goalsCount = snapshot.goalCountsBySphere.get(sphere.id) ?? 0
                      const historyCount = (snapshot.historyBySphere.get(sphere.id) ?? []).length
                      const canQuickDelete = historyCount === 0 && goalsCount === 0
                      const isReordering = dragState?.id === sphere.id
                      const isSettling = isReordering && Boolean(dragState?.settling)
                      return (
                        <BalanceSphereRow
                          key={sphere.id}
                          sphere={sphere}
                          index={idx + 1}
                          latest={latest}
                          goalsCount={goalsCount}
                          canQuickDelete={canQuickDelete}
                          canReorder={snapshot.activeSpheres.length >= 2}
                          isReordering={isReordering}
                          isSettling={isSettling}
                          entering={newActiveIds.has(sphere.id)}
                          reorderOffsetY={isReordering ? dragState.offset : 0}
                          onTap={() => setSelectedSheet({ sphereId: sphere.id })}
                          onSwipeLeft={() => {
                            if (busyId !== sphere.id) void handleSwipeDeleteSphere(sphere)
                          }}
                          onSwipeRight={() => {
                            if (busyId !== sphere.id) void quickArchive(sphere)
                          }}
                          onStartReorder={handleStartReorder}
                          onMoveReorder={handleMoveReorder}
                          onEndReorder={handleEndReorder}
                          onCancelReorder={handleCancelReorder}
                          registerRowEl={registerRowEl}
                        />
                      )
                    })}
                  </ul>
                </DsCard>
              </>
            ))}

          {mode === 'archive' &&
            (snapshot.archivedSpheres.length === 0 ? (
              <DsEmptyState icon="balance" message={t('balance.emptyArchive')} />
            ) : (
              <DsCard flush>
                <ul className="ds-row-list" aria-label={t('balance.archivedSpheresAria')}>
                  {snapshot.archivedSpheres.map(sphere => {
                    const historyCount = (snapshot.historyBySphere.get(sphere.id) ?? []).length
                    const goalsCount = snapshot.goalCountsBySphere.get(sphere.id) ?? 0
                    const isBusy = busyId === sphere.id
                    return (
                      <DsRow
                        key={sphere.id}
                        entering={newArchivedIds.has(sphere.id)}
                        title={sphere.name}
                        meta={t('balance.archivedMeta', { history: historyCount, goals: goalsCount })}
                        rightSwipeLabel={t('common.restore')}
                        onTap={() => setSelectedSheet({ sphereId: sphere.id })}
                        onSwipeRight={() => {
                          if (!isBusy) void restoreSphere(sphere.id)
                        }}
                      />
                    )
                  })}
                </ul>
              </DsCard>
            ))}
        </section>
      </div>

      {/* Single bottom layer above nav */}
      {!isDesktopLayout && (
        <BottomDockPortal active={isActive}>
          <div className="day-dock">
            <div className="ds-filter-dock">
              <div className="ds-filter-anchor" ref={filterAnchorRef}>
                <DsChip
                  active={mode !== 'active'}
                  aria-haspopup="menu"
                  aria-expanded={filterMenuOpen}
                  onClick={() => setFilterMenuOpen(open => !open)}
                >
                  <span>{filterLabel}</span>
                  <DsIcon name="chevronDown" size={14} />
                </DsChip>
                {filterMenuOpen && (
                  <div className="ds-filter-menu" role="menu" aria-label={t('balance.filterAria')}>
                    {BALANCE_FILTER_OPTIONS.map(option => (
                      <button
                        key={option.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={mode === option.value}
                        className="ds-filter-option"
                        onClick={() => {
                          setMode(option.value)
                          setFilterMenuOpen(false)
                        }}
                      >
                        <span>{t(option.labelKey)}</span>
                        {mode === option.value && <DsIcon name="check" size={16} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <DsButton
                variant="fab"
                aria-label={t('balance.addSphereAria')}
                onClick={() => setCreating(true)}
              >
                <DsIcon name="plus" size={22} />
              </DsButton>
            </div>
          </div>
        </BottomDockPortal>
      )}

      {isDesktopLayout && (
        <DsInspectorSlot active={isActive}>
          <section className="ds-stack-3" aria-label={t('nav.balance', undefined, locale)}>
            <div className="bento-inspector-head">
              <h2 className="ds-t-card">{t('nav.balance', undefined, locale)}</h2>
              <DsBadge tone="outline" numeric>{orderedActiveSpheres.length}</DsBadge>
            </div>
            {snapshot.latestBySphere.size === 0 ? (
              <p className="ds-t-meta balance-rate-hint">{t('balance.rateHint', undefined, locale)}</p>
            ) : (
              <BalanceFocus
                boost={focus.boost}
                keep={focus.keep}
                onSelect={sphereId => setSelectedSheet({ sphereId })}
              />
            )}
          </section>
        </DsInspectorSlot>
      )}

      {creating && (
        <SphereCreateOverlay
          db={db}
          nextOrder={nextOrder}
          close={() => setCreating(false)}
        />
      )}

      {selectedSphere && (
        <SphereSheet
          key={`${selectedSphere.id}-${selectedSheet?.initialAction ?? 'rate'}`}
          db={db}
          sphere={selectedSphere}
          activeSpheres={snapshot.activeSpheres}
          latest={snapshot.latestBySphere.get(selectedSphere.id) ?? null}
          history={snapshot.historyBySphere.get(selectedSphere.id) ?? []}
          goalCount={snapshot.goalCountsBySphere.get(selectedSphere.id) ?? 0}
          initialAction={selectedSheet?.initialAction}
          close={() => setSelectedSheet(null)}
        />
      )}
    </>
  )
}
