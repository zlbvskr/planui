import { useMemo, useState } from 'react'
import { BLOCKER_ENTITY_KINDS } from '../domain/schemas'
import { findBlockerEntity, hasProjectBlockerCycle } from '../domain/blockers'
import type { BlockerEntityKind, Dataset, ProjectBlockerRef } from '../domain/types'
import { DsCollapsible, DsIcon, DsIconButton, DsSegmented, DsTextArea } from '../ds/components'
import { haptic } from '../ds/haptic'
import { t, useLocale } from '../i18n'

type BlockerCandidate = {
  id: string
  title: string
  meta?: string
  color?: string
}

export function ProjectBlockerField({
  data,
  currentProjectId,
  blockerText,
  blockerRef,
  disabled = false,
  onChange,
}: {
  data: Dataset
  currentProjectId?: string
  blockerText: string | null
  blockerRef: ProjectBlockerRef | null
  disabled?: boolean
  onChange: (next: { blocker: string | null; blockerRef: ProjectBlockerRef | null }) => void
}) {
  const locale = useLocale()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [tab, setTab] = useState<BlockerEntityKind>(blockerRef?.kind ?? 'projects')
  const [query, setQuery] = useState('')

  const selectedEntity = useMemo(
    () => (blockerRef ? findBlockerEntity(data, blockerRef) : null),
    [data, blockerRef],
  )

  const candidates = useMemo<Record<BlockerEntityKind, BlockerCandidate[]>>(() => {
    const sphereById = new Map(data.spheres.map(s => [s.id, s]))
    const folderById = new Map(data.folders.map(f => [f.id, f]))
    const projectById = new Map(data.projects.map(p => [p.id, p]))
    const stageById = new Map(data.stages.map(s => [s.id, s]))

    const goals: BlockerCandidate[] = data.goals
      .filter(g => !g.completedAt && !g.archivedAt)
      .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))
      .map(goal => ({
        id: goal.id,
        title: goal.title,
        meta: sphereById.get(goal.sphereId)?.name,
        color: sphereById.get(goal.sphereId)?.color,
      }))

    const projects: BlockerCandidate[] = data.projects
      .filter(project => {
        if (project.status === 'completed') return false
        if (currentProjectId) {
          if (project.id === currentProjectId) return false
          if (hasProjectBlockerCycle(data.projects, currentProjectId, { kind: 'projects', id: project.id })) {
            return false
          }
        }
        return true
      })
      .sort((a, b) => a.priority - b.priority || a.order - b.order || a.title.localeCompare(b.title))
      .map(project => {
        const folder = project.folderId ? folderById.get(project.folderId) : null
        return {
          id: project.id,
          title: project.title,
          meta: [folder?.title, project.status !== 'active' ? t(`projects.status.${project.status}`, undefined, locale) : null]
            .filter(Boolean)
            .join(' · ') || undefined,
          color: folder?.color,
        }
      })

    const tasks: BlockerCandidate[] = data.tasks
      .filter(task => {
        if (task.completedAt !== null) return false
        if (currentProjectId && task.projectId === currentProjectId) return false
        return true
      })
      .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))
      .map(task => {
        const project = task.projectId ? projectById.get(task.projectId) : null
        const stage = task.stageId ? stageById.get(task.stageId) : null
        const folder = project?.folderId ? folderById.get(project.folderId) : null
        return {
          id: task.id,
          title: task.title,
          meta: [project?.title, stage?.title].filter(Boolean).join(' · ') || undefined,
          color: folder?.color,
        }
      })

    return { goals, projects, tasks }
  }, [data, currentProjectId, locale])

  const activeList = candidates[tab]
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const filteredList = normalizedQuery
    ? activeList.filter(
        item =>
          item.title.toLocaleLowerCase().includes(normalizedQuery) ||
          (item.meta?.toLocaleLowerCase().includes(normalizedQuery) ?? false),
      )
    : activeList

  const tabOptions = BLOCKER_ENTITY_KINDS.map(kind => ({
    value: kind,
    label: `${t(`projects.blockerTab.${kind}`, undefined, locale)} (${candidates[kind].length})`,
  }))

  return (
    <div className="ds-field">
      <span className="ds-field-label">{t('projects.blocker', undefined, locale)}</span>

      {blockerRef && selectedEntity ? (
        <div className="proj-blocker-selected">
          <div className="proj-blocker-selected-copy">
            <span className="proj-blocker-kind-tag">
              {t(`projects.blockerKind.${blockerRef.kind}`, undefined, locale)}
            </span>
            <span className="proj-blocker-selected-title">{selectedEntity.title}</span>
            <span className="ds-t-meta">{t('projects.blockerAutoUnblockHint', undefined, locale)}</span>
          </div>
          <div className="proj-blocker-selected-actions">
            <DsIconButton
              variant="ghost"
              className="proj-blocker-clear-btn"
              aria-label={t('common.clearSelection', { label: t('projects.blocker', undefined, locale) }, locale)}
              disabled={disabled}
              onClick={() => {
                haptic('tick')
                onChange({ blocker: blockerText, blockerRef: null })
              }}
            >
              <DsIcon name="close" size={16} />
            </DsIconButton>
          </div>
        </div>
      ) : null}

      <button
        type="button"
        className="ds-select-trigger"
        aria-expanded={pickerOpen}
        disabled={disabled}
        onClick={() => {
          haptic('tick')
          setPickerOpen(prev => !prev)
        }}
      >
        <span className={`ds-select-value ${blockerRef ? '' : 'is-placeholder'}`.trim()}>
          {blockerRef
            ? t('projects.blockerChange', undefined, locale)
            : t('projects.blockerChoose', undefined, locale)}
        </span>
        <span className="ds-select-chevron" aria-hidden="true">
          <DsIcon name="chevronDown" size={18} />
        </span>
      </button>

      <DsCollapsible open={pickerOpen}>
        <div className="proj-blocker-picker ds-stack-2">
          <DsSegmented<BlockerEntityKind>
            ariaLabel={t('projects.blocker', undefined, locale)}
            options={tabOptions}
            value={tab}
            disabled={disabled}
            onChange={next => {
              setTab(next)
              setQuery('')
            }}
          />

          {activeList.length > 4 && (
            <input
              type="search"
              className="ds-input proj-move-search"
              aria-label={t('common.search', undefined, locale)}
              placeholder={t('projects.blockerSearchPlaceholder', undefined, locale)}
              disabled={disabled}
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
          )}

          {filteredList.length > 0 ? (
            <div className="proj-blocker-list" role="listbox" aria-label={t(`projects.blockerTab.${tab}`, undefined, locale)}>
              {filteredList.map(item => {
                const isSelected = blockerRef?.kind === tab && blockerRef.id === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={disabled}
                    className="proj-move-row"
                    data-selected={isSelected ? 'true' : undefined}
                    onClick={() => {
                      haptic('tick')
                      onChange({ blocker: null, blockerRef: { kind: tab, id: item.id } })
                      setPickerOpen(false)
                      setQuery('')
                    }}
                  >
                    <span className="proj-move-row-main">
                      {item.color && (
                        <span className="proj-move-dot" style={{ background: item.color }} aria-hidden="true" />
                      )}
                      <span className="proj-move-row-copy">
                        <span className="proj-move-row-title">{item.title}</span>
                        {item.meta && <span className="ds-t-meta">{item.meta}</span>}
                      </span>
                    </span>
                    {isSelected && <DsIcon name="check" size={16} />}
                  </button>
                )
              })}
            </div>
          ) : (
            <p className="ds-t-meta proj-blocker-empty">
              {normalizedQuery
                ? t('projects.moveNoMatches', undefined, locale)
                : t(`projects.blockerEmpty.${tab}`, undefined, locale)}
            </p>
          )}
        </div>
      </DsCollapsible>

      {!blockerRef && (
        <DsTextArea
          label=""
          aria-label={t('projects.blocker', undefined, locale)}
          placeholder={t('projects.blockerManualPlaceholder', undefined, locale)}
          rows={2}
          maxLength={280}
          disabled={disabled}
          value={blockerText ?? ''}
          onChange={event => onChange({ blocker: event.target.value || null, blockerRef: null })}
        />
      )}
    </div>
  )
}
