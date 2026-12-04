import { useEffect, useMemo, useState } from 'react'
import { commands } from '../data/client'
import { attempt } from '../data/errors'
import type { ProjectKind, ProjectLocation } from '../domain/project-tree'
import { TaskEnergyField } from '../ready/TaskEnergyField'
import type { Dataset, Task } from '../domain/types'
import {
  DsBottomSheet,
  DsButton,
  DsChip,
  DsCollapsible,
  DsColorDots,
  DsDatePicker,
  DsIcon,
  DsTextTabs,
} from '../ds/components'
import { DS_ACCENTS } from '../ds/tokens'
import { formatNumericDate } from '../settings/preferences'
import { t, useLocale } from '../i18n'

import { defaultProjectStatusFields, ProjectStatusFields } from './ProjectStatusFields'

const DURATION_PRESETS = [15, 30, 45, 60, 90] as const

export function ProjectCreateSheet({
  open,
  data,
  location,
  onClose,
}: {
  open: boolean
  data: Dataset
  location: ProjectLocation
  onClose: () => void
}) {
  const locale = useLocale()
  /* Consistent order everywhere: primary item first, container/secondary second */
  const options = useMemo<readonly { value: ProjectKind; label: string }[]>(() => {
    if (location.kind === 'root') {
      return [
        { value: 'projects', label: t('projects.project', undefined, locale) },
        { value: 'folders', label: t('common.folder', undefined, locale) },
      ]
    }
    if (location.kind === 'folders') {
      return [{ value: 'projects', label: t('projects.project', undefined, locale) }]
    }
    return [
      { value: 'tasks', label: t('projects.task', undefined, locale) },
      { value: 'stages', label: t('projects.stage', undefined, locale) },
    ]
  }, [location.kind, locale])

  const defaultFolderColor = DS_ACCENTS[data.folders.length % DS_ACCENTS.length]!.hex
  const [kind, setKind] = useState<ProjectKind>(options[0]!.value)
  const [title, setTitle] = useState('')
  const [folderColor, setFolderColor] = useState<string>(defaultFolderColor)
  const [folderId, setFolderId] = useState<string>(location.kind === 'folders' ? location.id : '')
  const [statusFields, setStatusFields] = useState(defaultProjectStatusFields)
  const [deadline, setDeadline] = useState('')
  const [isReady, setReady] = useState(false)
  const [energy, setEnergy] = useState<Task['energy']>(null)
  const [duration, setDuration] = useState(30)
  const [openPicker, setOpenPicker] = useState<'color' | 'folder' | 'deadline' | 'duration' | null>(null)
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
      setReady(false)
      setEnergy(null)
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
  const isDirty = title.trim().length > 0 || Boolean(deadline) || statusFields !== defaultProjectStatusFields || isReady || energy !== null

  async function save() {
    if (!title.trim() || busy) return
    setBusy(true)
    setError('')
    const r = await attempt(async () => {
      if (kind === 'folders') {
        return commands.create('folders', { title, color: folderColor })
      }
      if (kind === 'projects') {
        return commands.create('projects', {
          title,
          ...statusFields,
          folderId: location.kind === 'folders' ? location.id : (folderId || null),
          deadline: deadline || null,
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
        return commands.create('stages', { title, projectId, deadline: deadline || null })
      }
      return commands.createTask({
        title,
        projectId,
        stageId: location.kind === 'stages' ? location.id : null,
        defaultDurationMinutes: duration,
        isReady,
        energy,
        deadline: deadline || null,
      })
    })
    setBusy(false)
    if (r.ok) onClose()
    else setError(r.error.message)
  }

  return (
    <DsBottomSheet
      open={open}
      title={sheetTitle}
      dirty={isDirty}
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <form
        className="ds-stack-2"
        onSubmit={e => {
          e.preventDefault()
          void save()
        }}
      >
        {options.length > 1 && (
          <DsTextTabs
            options={options}
            value={kind}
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
          autoFocus
          enterKeyHint="done"
          disabled={busy}
          value={title}
          onChange={e => {
            setTitle(e.target.value)
            setError('')
          }}
        />

        <div className="ds-quick-bar">
          <div className="ds-quick-chips">
            {kind === 'folders' && (
              <DsChip
                active={openPicker === 'color'}
                accentColor={folderColor}
                onClick={() => setOpenPicker(p => (p === 'color' ? null : 'color'))}
              >
                <span className="ds-chip-dot" style={{ background: folderColor }} aria-hidden="true" />
                <span>{t('common.color', undefined, locale)}</span>
              </DsChip>
            )}

            {kind === 'projects' && location.kind === 'root' && data.folders.length > 0 && (
              <DsChip
                active={Boolean(folderId) || openPicker === 'folder'}
                accentColor={selectedFolder?.color}
                onClick={() => setOpenPicker(p => (p === 'folder' ? null : 'folder'))}
              >
                {selectedFolder ? (
                  <span className="ds-chip-dot" style={{ background: selectedFolder.color }} aria-hidden="true" />
                ) : (
                  <DsIcon name="projects" size={15} />
                )}
                <span>{selectedFolder?.title ?? t('common.folder', undefined, locale)}</span>
              </DsChip>
            )}

            {kind !== 'folders' && (
              <DsChip
                active={Boolean(deadline) || openPicker === 'deadline'}
                onClick={() => setOpenPicker(p => (p === 'deadline' ? null : 'deadline'))}
              >
                <DsIcon name="calendar" size={15} />
                <span className="ds-num">
                  {deadline
                    ? formatNumericDate(deadline, { withYear: false })
                    : t('common.deadline', undefined, locale)}
                </span>
              </DsChip>
            )}

            {kind === 'tasks' && (
              <DsChip
                active={duration !== 30 || openPicker === 'duration'}
                onClick={() => setOpenPicker(p => (p === 'duration' ? null : 'duration'))}
              >
                <DsIcon name="clock" size={15} />
                <span className="ds-num">
                  {duration}
                  {'\u00A0'}
                  {t('unit.minutesShort', undefined, locale)}
                </span>
              </DsChip>
            )}
          </div>

          <DsButton
            type="submit"
            variant="circle-primary"
            disabled={busy || !title.trim()}
            aria-label={t('common.create', undefined, locale)}
          >
            <DsIcon name="arrowUp" size={20} />
          </DsButton>
        </div>

        <DsCollapsible open={openPicker === 'color' && kind === 'folders'}>
          <div className="ds-quick-popover">
            <DsColorDots
              value={folderColor}
              onChange={hex => {
                setFolderColor(hex)
                setOpenPicker(null)
              }}
              ariaLabel={t('projects.folderColorAria', undefined, locale)}
            />
          </div>
        </DsCollapsible>

        <DsCollapsible open={openPicker === 'folder' && kind === 'projects'}>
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
                  accentColor={folder.color}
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

        <DsCollapsible open={openPicker === 'deadline' && kind !== 'folders'}>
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

        <DsCollapsible open={openPicker === 'duration' && kind === 'tasks'}>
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

        {kind === 'tasks' && <>
          <label className="proj-check-option"><input type="checkbox" checked={isReady} onChange={e => setReady(e.target.checked)} />{t('ready.inReady')}</label>
          <TaskEnergyField value={energy} onChange={setEnergy} />
        </>}
        {kind === 'projects' && <ProjectStatusFields value={statusFields} onChange={setStatusFields} />}

        {error && (
          <p role="alert" className="ds-field-error">
            {error}
          </p>
        )}
      </form>
    </DsBottomSheet>
  )
}
