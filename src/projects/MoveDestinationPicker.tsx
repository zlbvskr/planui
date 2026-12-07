import { useMemo, useState } from 'react'
import type { ProjectKind } from '../domain/project-tree'
import type { Dataset } from '../domain/types'
import { DsIcon } from '../ds/components'
import { haptic } from '../ds/haptic'
import { t, useLocale } from '../i18n'
import { buildMoveDestinationTree } from './moveTree'
import { pluralProjects } from './projectHelpers'

export function MoveDestinationPicker({
  data,
  kind,
  itemId,
  value,
  onChange,
  disabled = false,
}: {
  data: Dataset
  kind: Exclude<ProjectKind, 'folders'>
  itemId: string
  value: string
  onChange: (next: string) => void
  disabled?: boolean
}) {
  const locale = useLocale()
  const [query, setQuery] = useState('')

  const totalOptionsCount = useMemo(() => {
    if (kind === 'projects') return data.folders.length
    const activeProjects = data.projects.filter(p => p.status !== 'completed')
    if (kind === 'stages') return activeProjects.length
    return activeProjects.length + data.stages.filter(s => activeProjects.some(p => p.id === s.projectId)).length
  }, [data.folders.length, data.projects, data.stages, kind])

  const tree = useMemo(
    () => buildMoveDestinationTree(data, kind, itemId, query),
    [data, kind, itemId, query],
  )

  const select = (next: string) => {
    if (disabled) return
    haptic('tick')
    onChange(next)
  }

  return (
    <div className="ds-stack-2" role="radiogroup" aria-label={t('projects.moveTargetAria', undefined, locale)}>
      {totalOptionsCount > 5 && (
        <input
          type="search"
          className="ds-input proj-move-search"
          aria-label={t('common.search', undefined, locale)}
          placeholder={t('projects.moveSearchPlaceholder', undefined, locale)}
          disabled={disabled}
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
      )}

      {tree.kind === 'projects' ? (
        <div className="ds-stack-2">
          {!query.trim() && (
            <div className="ds-panel-inset">
              <button
                type="button"
                role="radio"
                aria-checked={value === ''}
                disabled={disabled}
                className="proj-move-row"
                data-selected={value === '' ? 'true' : undefined}
                onClick={() => select('')}
              >
                <span className="proj-move-row-main">
                  <DsIcon name="projects" size={16} />
                  <span className="proj-move-row-title">{t('common.noFolder', undefined, locale)}</span>
                </span>
                <span className="proj-move-row-end">
                  {tree.rootSelected && (
                    <span className="proj-move-badge">{t('projects.moveCurrentBadge', undefined, locale)}</span>
                  )}
                  {value === '' && <DsIcon name="check" size={16} />}
                </span>
              </button>
            </div>
          )}

          {tree.folders.length > 0 ? (
            <div className="proj-move-group">
              <div className="proj-move-group-head">
                <span className="ds-field-label">{t('projects.moveFoldersGroup', undefined, locale)}</span>
              </div>
              <div className="ds-panel-inset">
                <div className="proj-move-list">
                  {tree.folders.map(folder => {
                    const selected = value === folder.value
                    return (
                      <button
                        key={folder.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={disabled}
                        className="proj-move-row"
                        data-selected={selected ? 'true' : undefined}
                        onClick={() => select(folder.value)}
                      >
                        <span className="proj-move-row-main">
                          <span className="proj-move-dot" style={{ background: folder.color }} aria-hidden="true" />
                          <span className="proj-move-row-copy">
                            <span className="proj-move-row-title">{folder.title}</span>
                            <span className="ds-t-meta ds-num">{pluralProjects(folder.projectCount)}</span>
                          </span>
                        </span>
                        <span className="proj-move-row-end">
                          {folder.isCurrent && (
                            <span className="proj-move-badge">{t('projects.moveCurrentBadge', undefined, locale)}</span>
                          )}
                          {selected && <DsIcon name="check" size={16} />}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          ) : (
            query.trim() && <p className="ds-t-meta">{t('projects.moveNoMatches', undefined, locale)}</p>
          )}
        </div>
      ) : (
        <div className="ds-stack-2">
          {tree.includeRootOption && !query.trim() && (
            <div className="ds-panel-inset">
              <button
                type="button"
                role="radio"
                aria-checked={value === ''}
                disabled={disabled}
                className="proj-move-row"
                data-selected={value === '' ? 'true' : undefined}
                onClick={() => select('')}
              >
                <span className="proj-move-row-main">
                  <DsIcon name="day" size={16} />
                  <span className="proj-move-row-title">{t('common.noProject', undefined, locale)}</span>
                </span>
                <span className="proj-move-row-end">
                  {tree.rootIsCurrent && (
                    <span className="proj-move-badge">{t('projects.moveCurrentBadge', undefined, locale)}</span>
                  )}
                  {value === '' && <DsIcon name="check" size={16} />}
                </span>
              </button>
            </div>
          )}

          {tree.groups.length > 0 ? (
            tree.groups.map(group => (
              <div key={group.folderId ?? '__unfoldered'} className="proj-move-group">
                <div className="proj-move-group-head">
                  {group.color && (
                    <span className="proj-move-dot" style={{ background: group.color }} aria-hidden="true" />
                  )}
                  <span className="ds-field-label">
                    {group.title ?? t('common.noFolder', undefined, locale)}
                  </span>
                </div>

                <div className="ds-panel-inset">
                  <div className="proj-move-list">
                    {group.projects.map(project => {
                      const projectSelected = value === project.value
                      return (
                        <div key={project.value} className="proj-move-project-block">
                          <button
                            type="button"
                            role="radio"
                            aria-checked={projectSelected}
                            disabled={disabled}
                            className="proj-move-row"
                            data-selected={projectSelected ? 'true' : undefined}
                            onClick={() => select(project.value)}
                          >
                            <span className="proj-move-row-main">
                              <span className="proj-move-row-copy">
                                <span className="proj-move-row-title">{project.title}</span>
                                {(project.status !== 'active' || (tree.kind === 'tasks' && project.stages.length > 0)) && (
                                  <span className="ds-t-meta">
                                    {[
                                      project.status !== 'active'
                                        ? t(`projects.status.${project.status}`, undefined, locale)
                                        : null,
                                      tree.kind === 'tasks' && project.stages.length > 0
                                        ? t('projects.moveDirectProject', undefined, locale)
                                        : null,
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </span>
                                )}
                              </span>
                            </span>
                            <span className="proj-move-row-end">
                              {project.isCurrent && (
                                <span className="proj-move-badge">
                                  {t('projects.moveCurrentBadge', undefined, locale)}
                                </span>
                              )}
                              {projectSelected && <DsIcon name="check" size={16} />}
                            </span>
                          </button>

                          {project.stages.length > 0 && (
                            <div className="proj-move-stages">
                              {project.stages.map(stage => {
                                const stageSelected = value === stage.value
                                const stageLabel =
                                  stage.number !== null
                                    ? `${String(stage.number).padStart(2, '0')} ${stage.title}`
                                    : stage.title
                                return (
                                  <button
                                    key={stage.value}
                                    type="button"
                                    role="radio"
                                    aria-checked={stageSelected}
                                    disabled={disabled}
                                    className="proj-move-row proj-move-stage-row"
                                    data-selected={stageSelected ? 'true' : undefined}
                                    onClick={() => select(stage.value)}
                                  >
                                    <span className="proj-move-row-main">
                                      <span className="proj-move-branch" aria-hidden="true" />
                                      <span className="proj-move-row-title">{stageLabel}</span>
                                    </span>
                                    <span className="proj-move-row-end">
                                      {stage.isCurrent && (
                                        <span className="proj-move-badge">
                                          {t('projects.moveCurrentBadge', undefined, locale)}
                                        </span>
                                      )}
                                      {stageSelected && <DsIcon name="check" size={16} />}
                                    </span>
                                  </button>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            ))
          ) : (
            <p className="ds-t-meta">{t('projects.moveNoMatches', undefined, locale)}</p>
          )}
        </div>
      )}
    </div>
  )
}
