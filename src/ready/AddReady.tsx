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
import { blurActiveTextInput, shouldAutoFocusOnOpen } from '../ds/useVisualViewport'
import type { PlannerDatabase } from '../data/database'
import { usePlannerCommands } from '../data/queries'
import { attempt } from '../data/errors'
import { TaskFocusFields, type TaskFocus } from './TaskFocusFields'
import { collectSubtasks } from '../domain/subtasks'
import { TaskSubtasksEditor } from './TaskSubtasksEditor'
import type { TaskSubtask } from '../domain/types'
import { localPlanningInput, planningInterval } from '../time/planning'
import { ScheduleNotice, useScheduleReview } from './ScheduleNotice'
import { formatNumericDate, useTimeFormat } from '../settings/preferences'
import { formatTimeForDisplay } from '../ds/pickerMath'
import { t, useLocale } from '../i18n'
import { today } from '../calendar'
import { getUndoToast, showUndoToast } from '../ui/undo-toast'

const DURATION_PRESETS = [15, 30, 45, 60, 90] as const

export function AddReady({
  db,
  zone,
  defaultDate,
  defaultDurationMinutes = 30,
  stepMinutes = 15,
  close,
}: {
  db: PlannerDatabase
  zone?: string
  defaultDate?: string
  defaultDurationMinutes?: number
  stepMinutes?: number
  close: () => void
}) {
  const locale = useLocale()
  const formId = useId()
  const timeFormat = useTimeFormat()
  const [title, setTitle] = useState('')
  const [scheduleDate, setScheduleDate] = useState('')
  const [suggestion, setSuggestion] = useState<ReturnType<typeof localPlanningInput>>()
  const [scheduleTime, setScheduleTime] = useState('09:00')
  const [focus, setFocus] = useState<TaskFocus>({ context: '', stepSize: null })
  const [newSubtask, setNewSubtask] = useState('')
  const [subtasks, setSubtasks] = useState<TaskSubtask[]>([])
  const [duration, setDuration] = useState(defaultDurationMinutes)
  const [openPicker, setOpenPicker] = useState<'date' | 'time' | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const commands = usePlannerCommands(db)

  const suggested = suggestion?.date === scheduleDate && suggestion.time === scheduleTime
  const choice = suggested ? suggestion.choice : 'reject'
  const review = useScheduleReview(db, scheduleDate, scheduleTime, duration, zone, stepMinutes, undefined, choice)
  const effectiveDate = defaultDate ?? today().toString()
  const isDirty = Boolean(title.trim() || scheduleDate || focus.context.trim() || focus.stepSize) || subtasks.length > 0 || Boolean(newSubtask.trim()) || duration !== defaultDurationMinutes

  async function handleSubmit() {
    if (!title.trim() || busy || review.pending) return
    setBusy(true)
    setError('')
    const result = await attempt(async () => {
      const taskInput = {
        title,
        isReady: true,
        context: focus.context.trim() || null,
        stepSize: focus.stepSize,
        subtasks: collectSubtasks(subtasks, newSubtask),
        defaultDurationMinutes: duration,
      }
      if (scheduleDate && zone) {
        const interval = planningInterval(scheduleDate, scheduleTime, duration, zone, choice)
        return commands.runAtomic(async () => {
          await review.verify(interval, suggested && !review.overlaps.length)
          return commands.createTaskAt(taskInput, interval)
        })
      }
      return commands.createTask(taskInput)
    })
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    close()
    if (!getUndoToast()?.onUndo) {
      showUndoToast({
        message: scheduleDate && zone
          ? t('ready.scheduledNotice', { date: formatNumericDate(scheduleDate), time: formatTimeForDisplay(scheduleTime, timeFormat) }, locale)
          : t('ready.addedNotice', undefined, locale),
        durationMs: 3000,
        multiline: true,
      })
    }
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
        <>
          <ScheduleNotice review={review} disabled={busy} select={slot => {
            const next = localPlanningInput(slot.startInstant, slot.timeZone)
            setSuggestion(next)
            setScheduleTime(next.time)
            setError('')
            setOpenPicker(null)
          }} />
          <DsPrimaryButton
            type="submit"
            form={formId}
            disabled={busy || review.pending || !title.trim()}
          >
            {busy ? t('common.saving', undefined, locale) : t(review.overlaps.length ? 'schedule.confirmOverlap' : 'common.create', undefined, locale)}
          </DsPrimaryButton>
        </>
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
          autoFocus={shouldAutoFocusOnOpen()}
          enterKeyHint="done"
          disabled={busy}
          value={title}
          onChange={e => {
            setTitle(e.target.value)
            setError('')
          }}
        />

        <TaskFocusFields value={focus} onChange={setFocus} disabled={busy} />

        <TaskSubtasksEditor value={subtasks} onChange={setSubtasks} draft={newSubtask} setDraft={setNewSubtask} disabled={busy} />

        <div className="quick-schedule">
          <div className="ds-quick-chips">
            {zone && (
              <DsChip
                active={Boolean(scheduleDate) || openPicker === 'date'}
                onClick={() => {
                  if (openPicker !== 'date') blurActiveTextInput()
                  setOpenPicker(p => (p === 'date' ? null : 'date'))
                }}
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
              onClick={() => {
                if (openPicker !== 'time') blurActiveTextInput()
                setOpenPicker(p => (p === 'time' ? null : 'time'))
              }}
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
                anchorDate={effectiveDate}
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
              <div className="ds-chip-row quick-durations" role="group" aria-label={t('common.duration', undefined, locale)}>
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
        </div>

        {error && (
          <p className="ds-field-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </DsBottomSheet>
  )
}
