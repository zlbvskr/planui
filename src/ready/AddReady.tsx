import { useId, useState } from 'react'
import {
  DsBottomSheet,
  DsChip,
  DsCollapsible,
  DsDatePicker,
  DsIcon,
  DsPrimaryButton,
  DsTimePicker,
} from '../ds/components'
import type { PlannerDatabase } from '../data/database'
import { usePlannerCommands } from '../data/queries'
import { attempt } from '../data/errors'
import { TaskFocusFields, type TaskFocus } from './TaskFocusFields'
import { TaskSubtasksEditor } from './TaskSubtasksEditor'
import type { TaskSubtask } from '../domain/types'
import { Temporal } from '@js-temporal/polyfill'
import { resolveLocal } from '../time/intervals'
import { formatNumericDate, useTimeFormat } from '../settings/preferences'
import { formatTimeForDisplay } from '../ds/pickerMath'
import { t, useLocale } from '../i18n'
import { today } from '../calendar'

const DURATION_PRESETS = [15, 30, 45, 60, 90] as const

export function AddReady({
  db,
  zone,
  defaultDate,
  defaultDurationMinutes = 30,
  close,
}: {
  db: PlannerDatabase
  zone?: string
  defaultDate?: string
  defaultDurationMinutes?: number
  close: () => void
}) {
  const locale = useLocale()
  const formId = useId()
  const timeFormat = useTimeFormat()
  const [title, setTitle] = useState('')
  const [scheduleDate, setScheduleDate] = useState('')
  const [scheduleTime, setScheduleTime] = useState('09:00')
  const [focus, setFocus] = useState<TaskFocus>({ context: '', stepSize: null })
  const [subtasks, setSubtasks] = useState<TaskSubtask[]>([])
  const [duration, setDuration] = useState(defaultDurationMinutes)
  const [openPicker, setOpenPicker] = useState<'date' | 'time' | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const commands = usePlannerCommands(db)

  const effectiveDate = defaultDate ?? today().toString()
  const isDirty = Boolean(title.trim() || scheduleDate || focus.context.trim() || focus.stepSize) || subtasks.length > 0 || duration !== defaultDurationMinutes

  async function handleSubmit() {
    if (!title.trim() || busy) return
    setBusy(true)
    setError('')
    const result = await attempt(async () => {
      const taskInput = {
        title,
        isReady: true,
        context: focus.context.trim() || null,
        stepSize: focus.stepSize,
        subtasks: subtasks.filter(s => s.title.trim().length > 0),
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
    })
    setBusy(false)
    if (result.ok) close()
    else setError(result.error.message)
  }

  const hasCustomTime = Boolean(scheduleDate) || duration !== defaultDurationMinutes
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
      footer={
        <DsPrimaryButton
          type="submit"
          form={formId}
          disabled={busy || !title.trim()}
        >
          {busy ? t('common.saving', undefined, locale) : t('common.create', undefined, locale)}
        </DsPrimaryButton>
      }
    >
      <form
        id={formId}
        className="ds-stack-3"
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

        <TaskFocusFields value={focus} onChange={setFocus} disabled={busy} />

        <TaskSubtasksEditor value={subtasks} onChange={setSubtasks} disabled={busy} />

        <div className="ds-quick-chips">
          {zone && (
            <DsChip
              active={Boolean(scheduleDate) || openPicker === 'date'}
              onClick={() => setOpenPicker(p => (p === 'date' ? null : 'date'))}
              onClear={
                scheduleDate
                  ? () => {
                      setScheduleDate('')
                      setOpenPicker(null)
                    }
                  : undefined
              }
              clearLabel={t('common.clearSelection', { label: t('common.date', undefined, locale) }, locale)}
            >
              <DsIcon name="calendar" size={16} />
              <span className="ds-num">
                {scheduleDate
                  ? formatNumericDate(scheduleDate, { withYear: false })
                  : t('common.date', undefined, locale)}
              </span>
            </DsChip>
          )}

          <DsChip
            active={hasCustomTime || openPicker === 'time'}
            onClick={() => setOpenPicker(p => (p === 'time' ? null : 'time'))}
            onClear={
              hasCustomTime
                ? () => {
                    setDuration(defaultDurationMinutes)
                    setScheduleDate('')
                    setOpenPicker(null)
                  }
                : undefined
            }
            clearLabel={t('common.clearSelection', { label: t('common.time', undefined, locale) }, locale)}
          >
            <DsIcon name="clock" size={16} />
            <span className="ds-num">{timeChipLabel}</span>
          </DsChip>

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

        {error && (
          <p className="ds-field-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </DsBottomSheet>
  )
}
