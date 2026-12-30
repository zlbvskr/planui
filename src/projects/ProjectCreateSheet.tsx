import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { commands } from '../data/client'
import { attempt } from '../data/errors'
import type { ProjectKind, ProjectLocation } from '../domain/project-tree'
import { collectSubtasks } from '../domain/subtasks'
import { TaskSubtasksEditor } from '../ready/TaskSubtasksEditor'
import type { Dataset, TaskSubtask } from '../domain/types'
import {
  DsBottomSheet,
  DsChip,
  DsCollapsible,
  DsColorDots,
  DsDateField,
  DsDatePicker,
  DsFormGroup,
  DsIcon,
  DsPrimaryButton,
  DsSegmented,
} from '../ds/components'
import { DS_ACCENTS } from '../ds/tokens'
import { blurActiveTextInput, shouldAutoFocusOnOpen } from '../ds/useVisualViewport'
import { formatNumericDate } from '../settings/preferences'
import { t, useLocale } from '../i18n'

import { defaultProjectStatusFields, ProjectStatusFields } from './ProjectStatusFields'
import { ProjectMissionFields, projectMissionValues, StageMissionFields, stageMissionValues, TaskMissionFields, taskMissionValues } from './MissionFields'

const DURATION_PRESETS = [15, 30, 45, 60, 90] as const

export function ProjectCreateSheet({
  open,
  data,
  location,
  goalId,
  onCreated,
  onClose,
}: {
  open: boolean
  data: Dataset
  location: ProjectLocation
  goalId?: string
  onCreated?: (kind: ProjectKind, id: string) => void
  onClose: () => void
}) {
  const locale = useLocale()
  const formId = useId()
  const dismissRef = useRef<() => void>(null)
  /* Consistent order everywhere: primary item first, container/secondary second */
  const options = useMemo<readonly { value: ProjectKind; label: string }[]>(() => {
    if (location.kind === 'root' && !goalId) {
      return [
        { value: 'projects', label: t('projects.project', undefined, locale) },
        { value: 'folders', label: t('common.folder', undefined, locale) },
      ]
    }
    if (location.kind === 'folders' || goalId) {
      return [{ value: 'projects', label: t('projects.project', undefined, locale) }]
    }
    if (location.kind === 'stages') return [{ value: 'tasks', label: t('projects.task', undefined, locale) }]
    return [
      { value: 'tasks', label: t('projects.task', undefined, locale) },
      { value: 'stages', label: t('projects.stage', undefined, locale) },
    ]
  }, [location.kind, locale, goalId])

  const defaultFolderColor = DS_ACCENTS[data.folders.length % DS_ACCENTS.length]!.hex
  const [kind, setKind] = useState<ProjectKind>(options[0]!.value)
  const [title, setTitle] = useState('')
  const [folderColor, setFolderColor] = useState<string>(defaultFolderColor)
  const [folderId, setFolderId] = useState<string>(location.kind === 'folders' ? location.id : '')
  const [statusFields, setStatusFields] = useState(defaultProjectStatusFields)
  const [deadline, setDeadline] = useState('')
  const [projectMission, setProjectMission] = useState(() => projectMissionValues())
  const [stageMission, setStageMission] = useState(() => stageMissionValues())
  const [taskMission, setTaskMission] = useState(() => taskMissionValues())
  const [newSubtask, setNewSubtask] = useState('')
  const [subtasks, setSubtasks] = useState<TaskSubtask[]>([])
  const [duration, setDuration] = useState(30)
  const [openPicker, setOpenPicker] = useState<'folder' | 'deadline' | 'duration' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setKind(options[0]!.value)
      setTitle('')
      setFolderColor(DS_ACCENTS[data.folders.length % DS_ACCENTS.length]!.hex)
      setFolderId(location.kind === 'folders' ? location.id : '')
      setDeadline('')
      setStatusFields(defaultProjectStatusFields)
      setDuration(30)
      setProjectMission(projectMissionValues())
      setStageMission(stageMissionValues())
      setTaskMission(taskMissionValues())
      setSubtasks([])
      setNewSubtask('')
      setOpenPicker(null)
      setError('')
    }
  }, [open, location.kind, location.kind === 'folders' ? location.id : ''])

  const sheetTitle =
    kind === 'projects'
      ? t('projects.newProject', undefined, locale)
      : kind === 'folders'
        ? t('projects.newFolder', undefined, locale)
        : kind === 'stages'
          ? t('projects.newStage', undefined, locale)
          : t('projects.newTask', undefined, locale)

  const placeholder =
    kind === 'projects'
      ? t('projects.projectPlaceholder', undefined, locale)
      : kind === 'folders'
        ? t('projects.folderPlaceholder', undefined, locale)
        : kind === 'stages'
          ? t('projects.stagePlaceholder', undefined, locale)
          : t('projects.taskPlaceholder', undefined, locale)

  const selectedFolder = data.folders.find(f => f.id === folderId)
  const isDirty = title.trim().length > 0 || Boolean(deadline) || statusFields !== defaultProjectStatusFields || subtasks.length > 0 || Boolean(newSubtask.trim()) ||
    JSON.stringify(projectMission) !== JSON.stringify(projectMissionValues()) || JSON.stringify(stageMission) !== JSON.stringify(stageMissionValues()) ||
    JSON.stringify(taskMission) !== JSON.stringify(taskMissionValues())

  async function save() {
    if (!title.trim() || busy) return
    setBusy(true)
    setError('')
    const r = await attempt(async () => {
      if (kind === 'folders') {
        return commands.create('folders', { title, color: folderColor })
      }
      if (kind === 'projects') {
        return commands.runAtomic(async () => {
          const project = await commands.create('projects', {
            title,
            ...statusFields,
            ...projectMission,
            folderId: location.kind === 'folders' ? location.id : (folderId || null),
            deadline: deadline || null,
          })
          if (goalId) await commands.linkGoalProject(goalId, project.id)
          return project
        })
      }
      let projectId: string
      if (location.kind === 'projects') {
        projectId = location.id
      } else {
        const stage = data.stages.find(s => s.id === location.id)
        if (!stage) throw new Error(t('projects.stageNotFound'))
        projectId = stage.projectId
      }
      if (kind === 'stages') {
        return commands.create('stages', { title, projectId, deadline: deadline || null, ...stageMission })
      }
      return commands.createTask({
        title,
        projectId,
        stageId: location.kind === 'stages' ? location.id : null,
        defaultDurationMinutes: duration,
        ...taskMission,
        subtasks: collectSubtasks(subtasks, newSubtask),
        deadline: deadline || null,
      })
    })
    setBusy(false)
    if (r.ok) {
      onCreated?.(kind, r.value.id)
      dismissRef.current?.()
    } else setError(r.error.message)
  }

  return (
    <DsBottomSheet
      dismissRef={dismissRef}
      open={open}
      title={sheetTitle}
      dirty={isDirty}
      onClose={() => {
        if (!busy) onClose()
      }}
      footer={
        <DsPrimaryButton type="submit" form={formId} disabled={busy || !title.trim()}>
          {busy ? t('common.saving', undefined, locale) : t('common.create', undefined, locale)}
        </DsPrimaryButton>
      }
    >
      <form
        id={formId}
        className="ds-stack-3"
        onSubmit={e => {
          e.preventDefault()
          void save()
        }}
      >
        {options.length > 1 && (
          <DsSegmented
            options={options}
            value={kind}
            disabled={busy}
            onChange={next => {
              setKind(next)
              setOpenPicker(null)
              setError('')
            }}
            ariaLabel={t('common.type', undefined, locale)}
          />
        )}

        <input
          type="text"
          className="ds-quick-input"
          aria-label={t('common.name', undefined, locale)}
          placeholder={placeholder}
          required
          maxLength={1000}
          autoFocus={shouldAutoFocusOnOpen()}
          enterKeyHint="done"
          disabled={busy}
          value={title}
          onChange={e => {
            setTitle(e.target.value)
            setError('')
          }}
        />

        {kind === 'folders' && (
          <div className="ds-field">
            <span className="ds-field-label">{t('common.color', undefined, locale)}</span>
            <DsColorDots
              value={folderColor}
              onChange={setFolderColor}
              ariaLabel={t('projects.folderColorAria', undefined, locale)}
            />
          </div>
        )}

        {kind === 'projects' && (
          <>
            {location.kind === 'root' && data.folders.length > 0 && (
              <>
                <div className="ds-quick-chips">
                  <DsChip
                    active={Boolean(folderId) || openPicker === 'folder'}
                    onClick={() => {
                      if (openPicker !== 'folder') blurActiveTextInput()
                      setOpenPicker(p => (p === 'folder' ? null : 'folder'))
                    }}
                    onClear={
                      folderId
                        ? () => {
                            setFolderId('')
                            setOpenPicker(null)
                          }
                        : undefined
                    }
                    clearLabel={t('common.clearSelection', { label: t('common.folder', undefined, locale) }, locale)}
                  >
                    {selectedFolder ? (
                      <span className="ds-chip-dot" style={{ background: selectedFolder.color }} aria-hidden="true" />
                    ) : (
                      <DsIcon name="projects" size={16} />
                    )}
                    <span>{selectedFolder?.title ?? t('common.folder', undefined, locale)}</span>
                  </DsChip>
                </div>

                <DsCollapsible open={openPicker === 'folder'}>
                  <div className="ds-quick-popover">
                    <div className="ds-chip-row" role="group" aria-label={t('common.folder', undefined, locale)}>
                      <DsChip
                        active={folderId === ''}
                        onClick={() => {
                          setFolderId('')
                          setOpenPicker(null)
                        }}
                      >
                        {t('common.noFolder', undefined, locale)}
                      </DsChip>
                      {data.folders.map(folder => (
                        <DsChip
                          key={folder.id}
                          active={folderId === folder.id}
                          onClick={() => {
                            setFolderId(folder.id)
                            setOpenPicker(null)
                          }}
                        >
                          <span className="ds-chip-dot" style={{ background: folder.color }} aria-hidden="true" />
                          <span>{folder.title}</span>
                        </DsChip>
                      ))}
                    </div>
                  </div>
                </DsCollapsible>
              </>
            )}

            <DsFormGroup>
              <DsDateField
                label={t('common.deadline', undefined, locale)}
                placeholder={t('common.noDeadline', undefined, locale)}
                allowClear
                value={deadline}
                onChange={setDeadline}
              />
              <DsDateField
                label={t('projects.startDate', undefined, locale)}
                value={statusFields.startDate ?? ''}
                allowClear
                onChange={startDate => setStatusFields(prev => ({ ...prev, startDate: startDate || null }))}
              />
            </DsFormGroup>

            <ProjectStatusFields
              value={statusFields}
              onChange={setStatusFields}
              data={data}
              disabled={busy}
            />
            <ProjectMissionFields data={data} value={projectMission} onChange={setProjectMission} disabled={busy} />
          </>
        )}

        {(kind === 'tasks' || kind === 'stages') && (
          <>
            <div className="ds-quick-chips">
              <DsChip
                active={Boolean(deadline) || openPicker === 'deadline'}
                onClick={() => {
                  if (openPicker !== 'deadline') blurActiveTextInput()
                  setOpenPicker(p => (p === 'deadline' ? null : 'deadline'))
                }}
                onClear={
                  deadline
                    ? () => {
                        setDeadline('')
                        setOpenPicker(null)
                      }
                    : undefined
                }
                clearLabel={t('common.clearSelection', { label: t('common.deadline', undefined, locale) }, locale)}
              >
                <DsIcon name="calendar" size={16} />
                <span className="ds-num">
                  {deadline
                    ? formatNumericDate(deadline, { withYear: false })
                    : t('common.deadline', undefined, locale)}
                </span>
              </DsChip>

              {kind === 'tasks' && (
                <DsChip
                  active={duration !== 30 || openPicker === 'duration'}
                  onClick={() => {
                    if (openPicker !== 'duration') blurActiveTextInput()
                    setOpenPicker(p => (p === 'duration' ? null : 'duration'))
                  }}
                  onClear={
                    duration !== 30
                      ? () => {
                          setDuration(30)
                          setOpenPicker(null)
                        }
                      : undefined
                  }
                  clearLabel={t('common.clearSelection', { label: t('common.duration', undefined, locale) }, locale)}
                >
                  <DsIcon name="clock" size={16} />
                  <span className="ds-num">
                    {duration}
                    {'\u00A0'}
                    {t('unit.minutesShort', undefined, locale)}
                  </span>
                </DsChip>
              )}
            </div>

            <DsCollapsible open={openPicker === 'deadline'}>
              <div className="ds-quick-popover">
                <DsDatePicker
                  value={deadline}
                  allowClear
                  onChange={iso => {
                    setDeadline(iso)
                    setOpenPicker(null)
                  }}
                  onClear={() => {
                    setDeadline('')
                    setOpenPicker(null)
                  }}
                />
              </div>
            </DsCollapsible>

            {kind === 'tasks' && (
              <>
                <DsCollapsible open={openPicker === 'duration'}>
                  <div className="ds-quick-popover">
                    <div className="ds-chip-row-scroll" role="group" aria-label={t('common.duration', undefined, locale)}>
                      {DURATION_PRESETS.map(mins => (
                        <DsChip
                          key={mins}
                          active={duration === mins}
                          onClick={() => {
                            setDuration(mins)
                            setOpenPicker(null)
                          }}
                        >
                          <span className="ds-num">
                            {mins} {t('unit.minutesShort', undefined, locale)}
                          </span>
                        </DsChip>
                      ))}
                    </div>
                  </div>
                </DsCollapsible>

                <TaskMissionFields data={data} value={taskMission} onChange={setTaskMission} disabled={busy} />
                <TaskSubtasksEditor value={subtasks} onChange={setSubtasks} draft={newSubtask} setDraft={setNewSubtask} disabled={busy} />
              </>
            )}
            {kind === 'stages' && <StageMissionFields data={data} value={stageMission} onChange={setStageMission} disabled={busy} />}
          </>
        )}

        {error && (
          <p role="alert" className="ds-field-error">
            {error}
          </p>
        )}
      </form>
    </DsBottomSheet>
  )
}
