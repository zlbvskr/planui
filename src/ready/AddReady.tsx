import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  DsBottomSheet,
  DsButton,
  DsCard,
  DsChip,
  DsCollapsible,
  DsDatePicker,
  DsField,
  DsIcon,
  DsRow,
  DsTextTabs,
  DsTimePicker,
} from '../ds/components'
import type { PlannerDatabase } from '../data/database'
import { usePlannerCommands } from '../data/queries'
import { attempt } from '../data/errors'
import { TaskEnergyField } from './TaskEnergyField'
import type { Task } from '../domain/types'
import type { TaskView } from '../data/task-board'
import { Temporal } from '@js-temporal/polyfill'
import { resolveLocal } from '../time/intervals'
import { formatNumericDate, useTimeFormat } from '../settings/preferences'
import { formatTimeForDisplay } from '../ds/pickerMath'
import { getIntlLocale, t, useLocale } from '../i18n'
import { today } from '../calendar'

const DURATION_PRESETS = [15, 30, 45, 60, 90] as const

export function AddReady({
  db,
  items,
  zone,
  defaultDate,
  defaultDurationMinutes = 30,
  close,
}: {
  db: PlannerDatabase
  items: TaskView[]
  zone?: string
  defaultDate?: string
  defaultDurationMinutes?: number
  close: () => void
}) {
  const locale = useLocale()
  const timeFormat = useTimeFormat()
  const [mode, setMode] = useState<'new' | 'existing'>('new')
  const [title, setTitle] = useState('')
  const [search, setSearch] = useState('')
  const [scheduleDate, setScheduleDate] = useState('')
  const [scheduleTime, setScheduleTime] = useState('09:00')
  const [energy, setEnergy] = useState<Task['energy']>(null)
  const [duration, setDuration] = useState(defaultDurationMinutes)
  const [projectId, setProjectId] = useState('')
  const [openPicker, setOpenPicker] = useState<'date' | 'time' | 'project' | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const commands = usePlannerCommands(db)

  const projects = useLiveQuery(
    async () => (await db.entity('projects').toArray()).filter(p => p.status === 'active'),
    [db],
  )
  const folders = useLiveQuery(() => db.entity('folders').toArray(), [db])
  const folderColors = useMemo(
    () => new Map((folders ?? []).map(f => [f.id, f.color])),
    [folders],
  )

  const modeOptions = [
    { value: 'new', label: t('ready.newTask', undefined, locale) },
    { value: 'existing', label: t('ready.fromProjects', undefined, locale) },
  ] as const

  const selectedProject = (projects ?? []).find(p => p.id === projectId)
  const effectiveDate = defaultDate ?? today().toString()
  const isDirty = mode === 'new' && (title.trim().length > 0 || Boolean(scheduleDate) || Boolean(projectId) || energy !== null)

  async function run(fn: () => Promise<unknown>, finish = false) {
    setBusy(true)
    setError('')
    const result = await attempt(fn)
    setBusy(false)
    if (!result.ok) setError(result.error.message)
    else if (finish) close()
  }

  async function handleSubmit() {
    if (!title.trim() || busy) return
    await run(async () => {
      const taskInput = {
        title,
        projectId: projectId || null,
        isReady: true,
        energy,
        defaultDurationMinutes: duration,
      }
      if (scheduleDate && zone) {
        const startInstant = resolveLocal(scheduleDate, scheduleTime, zone)
        const endInstant = Temporal.Instant.from(startInstant).add({ minutes: duration }).toString()
        return commands.createTaskAt(taskInput, {
          startInstant,
          endInstant,
          timeZone: zone,
        })
      }
      return commands.createTask(taskInput)
    }, true)
  }

  const intlLocale = getIntlLocale(locale)
  const filtered = items.filter(
    v =>
      !v.task.isReady &&
      `${v.task.title} ${v.context ?? ''}`.toLocaleLowerCase(intlLocale).includes(search.toLocaleLowerCase(intlLocale)),
  )

  const timeChipLabel = scheduleDate
    ? `${formatTimeForDisplay(scheduleTime, timeFormat)} · ${duration}\u00A0${t('unit.minutesShort', undefined, locale)}`
    : duration !== defaultDurationMinutes
      ? `${duration}\u00A0${t('unit.minutesShort', undefined, locale)}`
      : t('common.time', undefined, locale)

  return (
    <DsBottomSheet
      open
      title={t('ready.newTask', undefined, locale)}
      dirty={isDirty}
      onClose={() => {
        if (!busy) close()
      }}
    >
      <DsTextTabs
        ariaLabel={t('ready.addModeAria', undefined, locale)}
        options={modeOptions}
        value={mode}
        onChange={next => {
          setMode(next)
          setOpenPicker(null)
          setError('')
        }}
      />

      {mode === 'new' ? (
        <form
          className="ds-stack-2"
          onSubmit={e => {
            e.preventDefault()
            void handleSubmit()
          }}
        >
          <input
            type="text"
            className="ds-quick-input"
            aria-label={t('common.name', undefined, locale)}
            placeholder={t('ready.taskPlaceholder', undefined, locale)}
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

          <TaskEnergyField value={energy} onChange={setEnergy} />
          <div className="ds-quick-bar">
            <div className="ds-quick-chips">
              {zone && (
                <DsChip
                  active={Boolean(scheduleDate) || openPicker === 'date'}
                  onClick={() => setOpenPicker(p => (p === 'date' ? null : 'date'))}
                >
                  <DsIcon name="calendar" size={15} />
                  <span>
                    {scheduleDate
                      ? formatNumericDate(scheduleDate, { withYear: false })
                      : t('common.date', undefined, locale)}
                  </span>
                </DsChip>
              )}

              <DsChip
                active={Boolean(scheduleDate) || duration !== defaultDurationMinutes || openPicker === 'time'}
                onClick={() => setOpenPicker(p => (p === 'time' ? null : 'time'))}
              >
                <DsIcon name="clock" size={15} />
                <span className="ds-num">{timeChipLabel}</span>
              </DsChip>

              {(projects?.length ?? 0) > 0 && (
                <DsChip
                  active={Boolean(projectId) || openPicker === 'project'}
                  accentColor={selectedProject?.folderId ? folderColors.get(selectedProject.folderId) : undefined}
                  onClick={() => setOpenPicker(p => (p === 'project' ? null : 'project'))}
                >
                  <DsIcon name="projects" size={15} />
                  <span>{selectedProject?.title ?? t('common.project', undefined, locale)}</span>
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

          <DsCollapsible open={openPicker === 'date'}>
            <div className="ds-quick-popover">
              <DsDatePicker
                value={scheduleDate}
                allowClear
                onChange={iso => {
                  setScheduleDate(iso)
                  setOpenPicker(null)
                }}
                onClear={() => {
                  setScheduleDate('')
                  setOpenPicker(null)
                }}
              />
            </div>
          </DsCollapsible>

          <DsCollapsible open={openPicker === 'time'}>
            <div className="ds-quick-popover ds-stack-2">
              <div className="ds-chip-row-scroll" role="group" aria-label={t('common.duration', undefined, locale)}>
                {DURATION_PRESETS.map(mins => (
                  <DsChip key={mins} active={duration === mins} onClick={() => setDuration(mins)}>
                    <span className="ds-num">
                      {mins} {t('unit.minutesShort', undefined, locale)}
                    </span>
                  </DsChip>
                ))}
              </div>
              {zone && (
                <DsTimePicker
                  value={scheduleTime}
                  onChange={hhmm => {
                    setScheduleTime(hhmm)
                    if (!scheduleDate) setScheduleDate(effectiveDate)
                  }}
                />
              )}
            </div>
          </DsCollapsible>

          <DsCollapsible open={openPicker === 'project'}>
            <div className="ds-quick-popover">
              <div className="ds-chip-row" role="group" aria-label={t('common.project', undefined, locale)}>
                <DsChip
                  active={projectId === ''}
                  onClick={() => {
                    setProjectId('')
                    setOpenPicker(null)
                  }}
                >
                  {t('common.noProject', undefined, locale)}
                </DsChip>
                {(projects ?? []).map(project => {
                  const color = project.folderId ? folderColors.get(project.folderId) : undefined
                  return (
                    <DsChip
                      key={project.id}
                      active={projectId === project.id}
                      accentColor={color}
                      onClick={() => {
                        setProjectId(project.id)
                        setOpenPicker(null)
                      }}
                    >
                      {color && <span className="ds-chip-dot" style={{ background: color }} aria-hidden="true" />}
                      <span>{project.title}</span>
                    </DsChip>
                  )
                })}
              </div>
            </div>
          </DsCollapsible>

          {error && (
            <p className="ds-field-error" role="alert">
              {error}
            </p>
          )}
        </form>
      ) : (
        <div className="ds-stack-2">
          <DsField
            label={t('common.search', undefined, locale)}
            placeholder={t('ready.searchPlaceholder', undefined, locale)}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {error && (
            <p className="ds-field-error" role="alert">
              {error}
            </p>
          )}
          {filtered.length > 0 ? (
            <DsCard flush>
              <ul className="ds-row-list">
                {filtered.map(view => {
                  const meta = [
                    view.context,
                    `${view.task.defaultDurationMinutes}\u00A0${t('unit.minutesShort', undefined, locale)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                  return (
                    <DsRow
                      key={view.task.id}
                      title={view.task.title}
                      meta={meta}
                      stripeColor={view.color ?? undefined}
                      onTap={() => {
                        if (busy) return
                        void run(() => commands.markReady(view.task.id))
                      }}
                    />
                  )
                })}
              </ul>
            </DsCard>
          ) : (
            <p className="ds-t-meta">{t('ready.noAvailableTasks', undefined, locale)}</p>
          )}
        </div>
      )}
    </DsBottomSheet>
  )
}
