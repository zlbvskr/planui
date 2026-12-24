import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { database } from '../data/client'
import { usePlannerCommands } from '../data/queries'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import { readGoalsSnapshot } from '../data/goals'
import { GoalContents } from './GoalContents'
import type { GoalView } from '../data/goals'
import type { BalanceAssessment, LifeArea } from '../domain/types'
import { DsAnimatedNumber, DsBadge, DsButton, DsChip, DsLoading, DsEmptyState, DsIcon, DsInspectorSlot, useIsDesktopLayout } from '../ds/components'
import { useDismissMenu } from '../ds/useDismissMenu'
import { useNewItemIds } from '../ds/useNewItemIds'
import { useToday } from '../useToday'
import { GoalsTimeline } from './GoalsTimeline'
import { GoalEditor } from './GoalEditor'
import { GoalCard } from './GoalCard'
import { saveTabScroll, usePersistedTabScroll } from '../ui/navigation-state'
import { showUndoToast } from '../ui/undo-toast'
import { BottomDockPortal } from '../ui/BottomDockContext'
import { formatNumericDate, t, useLocale, type TranslationKey } from '../i18n'
import './goals.css'

type GoalFilter = 'active' | 'completed' | 'all'

const GOAL_FILTER_OPTIONS: readonly { value: GoalFilter; labelKey: TranslationKey }[] = [
  { value: 'active', labelKey: 'filter.active' },
  { value: 'completed', labelKey: 'filter.completed' },
  { value: 'all', labelKey: 'filter.all' },
]

const DEFAULT_SPHERE_COLOR = '#A8A8AE'

export function GoalsView({
  db = database,
  timeZone,
  isActive = true,
  resetRequest = 0,
  openGoalId,
  onOpened,
}: {
  db?: PlannerDatabase
  timeZone: string
  isActive?: boolean
  resetRequest?: number
  openGoalId?: string
  onOpened?: () => void
}) {
  const locale = useLocale()
  const isDesktopLayout = useIsDesktopLayout()
  const commands = usePlannerCommands(db)
  const today = useToday(timeZone).toString()
  const result = useLiveQuery(() => attempt(() => readGoalsSnapshot(db)), [db])
  const [filter, setFilter] = useState<GoalFilter>('active')
  const [filterMenuOpen, setFilterMenuOpen] = useState(false)
  const [todayInView, setTodayInView] = useState(true)
  const [scrollToTodayRequest, setScrollToTodayRequest] = useState(0)
  const [editor, setEditor] = useState<{ goalId?: string; initialDelete?: boolean } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')
  const filterAnchorRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const prevResetRequestRef = useRef(resetRequest)

  usePersistedTabScroll('goals', scrollRef, Boolean(result?.ok))

  useEffect(() => {
    if (resetRequest !== prevResetRequestRef.current) {
      prevResetRequestRef.current = resetRequest
      setEditor(null)
      setFilterMenuOpen(false)
      setScrollToTodayRequest(c => c + 1)
      saveTabScroll('goals', 0)
      if (scrollRef.current) scrollRef.current.scrollTop = 0
    }
  }, [resetRequest])

  const closeFilterMenu = useCallback(() => setFilterMenuOpen(false), [])
  useDismissMenu(filterMenuOpen, filterAnchorRef, closeFilterMenu)

  const snapshot = result?.ok ? result.value : null

  useEffect(() => {
    if (!isActive || !openGoalId || !snapshot) return
    if (snapshot.views.some(view => view.goal.id === openGoalId)) {
      setFilter('active')
      setEditor({ goalId: openGoalId })
    }
    onOpened?.()
  }, [isActive, openGoalId, snapshot, onOpened])

  const visible = useMemo(() => {
    if (!snapshot) return []
    return snapshot.views.filter(v => {
      if (filter === 'active') return !v.goal.archivedAt && !v.goal.completedAt
      if (filter === 'completed') return Boolean(v.goal.completedAt)
      return !v.goal.archivedAt || Boolean(v.goal.completedAt)
    })
  }, [snapshot, filter])

  const newGoalIds = useNewItemIds(
    visible.map(v => v.goal.id),
    `${filter}:${snapshot ? '1' : '0'}`,
  )

  const dated = useMemo(() => visible.filter(v => v.goal.deadline !== null), [visible])

  const sphereGroups = useMemo(() => {
    if (!snapshot) return []
    const bySphere = new Map<string, GoalView[]>()
    for (const view of visible) {
      if (view.goal.deadline) continue
      const list = bySphere.get(view.goal.sphereId)
      if (list) list.push(view)
      else bySphere.set(view.goal.sphereId, [view])
    }

    const orderedSpheres: LifeArea[] = [
      ...snapshot.activeSpheres,
      ...snapshot.spheres.filter(s => Boolean(s.archivedAt)),
    ]

    const groups: Array<{
      id: string
      name: string
      color: string
      latestBalance: BalanceAssessment | null
      items: GoalView[]
    }> = []

    const seenSphereIds = new Set<string>()
    for (const sphere of orderedSpheres) {
      const items = bySphere.get(sphere.id)
      if (!items || items.length === 0) continue
      seenSphereIds.add(sphere.id)
      groups.push({
        id: sphere.id,
        name: sphere.name,
        color: sphere.color,
        latestBalance: snapshot.latestBalanceBySphere.get(sphere.id) ?? null,
        items,
      })
    }

    for (const [sphereId, items] of bySphere.entries()) {
      if (seenSphereIds.has(sphereId) || items.length === 0) continue
      groups.push({
        id: sphereId,
        name: t('common.other', undefined, locale),
        color: DEFAULT_SPHERE_COLOR,
        latestBalance: null,
        items,
      })
    }

    return groups
  }, [snapshot, visible, locale])

  if (!result) {
    return (
      <>
        <div className="section-scroll">
          <section className="goals-view" aria-label={t('nav.goals')}>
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
  if (!result.ok) return <p className="ds-field-error goals-status" role="alert">{result.error.message}</p>
  if (!snapshot) return null

  const filteredOut = filter === 'completed' || (filter === 'active' && snapshot.views.some(view => view.goal.completedAt))
  const editingGoal = editor?.goalId ? snapshot.goals.find(g => g.id === editor.goalId) : undefined
  const filterOption = GOAL_FILTER_OPTIONS.find(o => o.value === filter)
  const filterLabel = t(filterOption?.labelKey ?? 'filter.active')

  async function toggleComplete(view: GoalView) {
    setBusyId(view.goal.id)
    setActionError('')
    const r = await attempt(async () => {
      if (view.goal.completedAt) {
        if (view.goal.archivedAt) await commands.restoreGoal(view.goal.id)
        return commands.reopenGoal(view.goal.id)
      }
      return commands.completeGoal(view.goal.id)
    })
    setBusyId(null)
    if (!r.ok) setActionError(r.error.message)
  }

  async function deleteGoalQuick(view: GoalView) {
    setBusyId(view.goal.id)
    setActionError('')
    const r = await attempt(() => commands.removeContainer('goals', view.goal.id))
    setBusyId(null)
    if (!r.ok) {
      setActionError(r.error.message)
      return
    }
    showUndoToast({
      message: t('common.deletedToast', { title: r.value.entity.title }),
      onUndo: async () => {
        const restored = await attempt(() => commands.restoreRecords(r.value.records))
        if (!restored.ok) setActionError(restored.error.message)
      },
    })
  }

  return (
    <>
      <div className="section-scroll" ref={scrollRef}>
        <section className="goals-view" aria-label={t('nav.goals')}>
          {isDesktopLayout && (
            <div className="bento-inline-toolbar">
              <div className="bento-month-toolbar-group">
                {GOAL_FILTER_OPTIONS.map(option => (
                  <DsChip
                    key={option.value}
                    active={filter === option.value}
                    onClick={() => setFilter(option.value)}
                  >
                    {t(option.labelKey, undefined, locale)}
                  </DsChip>
                ))}
                {dated.length > 0 && !todayInView && (
                  <DsChip onClick={() => setScrollToTodayRequest(c => c + 1)}>
                    {t('common.today', undefined, locale)}
                  </DsChip>
                )}
              </div>
              <DsChip active action onClick={() => setEditor({})}>
                <DsIcon name="plus" size={14} />
                <span>{t('common.add', undefined, locale)}</span>
              </DsChip>
            </div>
          )}
          {actionError && <p className="ds-field-error" role="alert">{actionError}</p>}

          {dated.length > 0 && (
            <GoalsTimeline
              views={dated}
              today={today}
              scrollToTodayRequest={scrollToTodayRequest}
              onTodayInViewChange={setTodayInView}
              onSelect={goalId => setEditor({ goalId })}
              renderContents={view => <GoalContents view={view} snapshot={snapshot} today={today} />}
            />
          )}

          {sphereGroups.length > 0 && (
            <div className="goals-groups" aria-label={t('goals.listBySphereAria')}>
              {sphereGroups.map(group => (
                <section
                  key={group.id}
                  className="goals-sphere-group"
                  aria-label={group.name}
                  data-sphere-group-id={group.id}
                >
                  <header className="goals-sphere-header">
                    <span className="goals-sphere-title-wrap">
                      <span
                        className="goals-sphere-dot"
                        style={{ background: group.color }}
                        aria-hidden="true"
                      />
                      <h2 className="goals-sphere-name">{group.name}</h2>
                    </span>
                    {group.latestBalance && (
                      <span
                        className="goals-sphere-score ds-num"
                        style={{
                          background: `color-mix(in srgb, ${group.color} 18%, var(--ds-surface-2))`,
                          borderColor: `color-mix(in srgb, ${group.color} 36%, transparent)`,
                          color: 'var(--ds-text)',
                        }}
                        aria-label={t('goals.balanceScoreAria', { score: group.latestBalance.score })}
                      >
                        <DsAnimatedNumber value={group.latestBalance.score} />
                      </span>
                    )}
                  </header>

                  <ul className="goals-card-list">
                    {group.items.map(view => (
                      <GoalCard
                        key={view.goal.id}
                        view={view}
                        sphereColor={group.color}
                        today={today}
                        timeZone={timeZone}
                        busy={busyId === view.goal.id}
                        entering={newGoalIds.has(view.goal.id)}
                        collapseOnComplete={filter === 'active' || filter === 'completed'}
                        contents={<GoalContents view={view} snapshot={snapshot} today={today} />}
                        onTap={() => setEditor({ goalId: view.goal.id })}
                        onSwipeLeft={() => {
                          if (busyId !== view.goal.id) void deleteGoalQuick(view)
                        }}
                        onSwipeRight={() => {
                          if (busyId !== view.goal.id) void toggleComplete(view)
                        }}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}

          {visible.length === 0 && (
            <DsEmptyState
              icon="goals"
              message={filter === 'completed' ? t('goals.emptyCompleted') : filteredOut ? t('goals.noActive') : t('goals.empty')}
              actionLabel={filteredOut ? t('filters.showAll') : t('goals.createAction', undefined, locale)}
              onAction={filteredOut ? () => setFilter('all') : () => setEditor({})}
            />
          )}
        </section>
      </div>

      {/* Single bottom layer above nav */}
      {!isDesktopLayout && (
        <BottomDockPortal active={isActive}>
          <div className="day-dock">
            <div className="ds-filter-dock">
              <div className="goals-dock-left">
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
                    <div className="ds-filter-menu" role="menu" aria-label={t('goals.filterAria')}>
                      {GOAL_FILTER_OPTIONS.map(option => (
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

                {dated.length > 0 && !todayInView && (
                  <DsChip onClick={() => setScrollToTodayRequest(c => c + 1)}>
                    {t('common.today')}
                  </DsChip>
                )}
              </div>

              <DsButton
                variant="fab"
                aria-label={t('goals.addAria')}
                onClick={() => setEditor({})}
              >
                <DsIcon name="plus" size={22} />
              </DsButton>
            </div>
          </div>
        </BottomDockPortal>
      )}

      {isDesktopLayout && (
        <DsInspectorSlot active={isActive}>
          <section className="ds-stack-3" aria-label={t('inspector.quickSummary', undefined, locale)}>
            <div className="bento-inspector-head">
              <h2 className="ds-t-card">{t('nav.goals', undefined, locale)}</h2>
              <DsBadge tone="outline" numeric>{visible.length}</DsBadge>
            </div>
            <div className="ds-panel-inset">
              <div className="bento-inspector-metrics">
                <div className="bento-metric-cell">
                  <span className="ds-t-tertiary">{t('filter.active', undefined, locale)}</span>
                  <strong className="ds-t-card ds-num">
                    {snapshot.views.filter(v => !v.goal.archivedAt && !v.goal.completedAt).length}
                  </strong>
                </div>
                <div className="bento-metric-cell">
                  <span className="ds-t-tertiary">{t('filter.completed', undefined, locale)}</span>
                  <strong className="ds-t-card ds-num">
                    {snapshot.views.filter(v => Boolean(v.goal.completedAt)).length}
                  </strong>
                </div>
              </div>
            </div>
            {dated.length > 0 && (
              <div className="ds-panel-inset ds-stack-1">
                <span className="ds-t-tertiary">{t('common.deadline', undefined, locale)}</span>
                <div className="ds-divider-list">
                  {dated.slice(0, 5).map(view => (
                    <button
                      key={view.goal.id}
                      type="button"
                      className="bento-inspector-milestone-btn"
                      onClick={() => setEditor({ goalId: view.goal.id })}
                    >
                      <span className="bento-inspector-milestone-title">
                        {view.goal.title}
                      </span>
                      <span className="ds-t-meta ds-num bento-inspector-milestone-meta">{view.goal.deadline && formatNumericDate(view.goal.deadline, { withYear: true })}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <p className="ds-t-meta">{t('inspector.goalsHint', undefined, locale)}</p>
          </section>
        </DsInspectorSlot>
      )}

      {editor !== null && (
        <GoalEditor
          key={`${editor.goalId ?? 'new'}-${editor.initialDelete ? 'del' : 'edit'}`}
          db={db}
          goal={editingGoal}
          spheres={snapshot.spheres}
          folders={snapshot.folders}
          projects={snapshot.projects}
          today={today}
          initialDelete={editor.initialDelete}
          close={() => setEditor(null)}
        />
      )}
    </>
  )
}
