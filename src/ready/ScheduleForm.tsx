import { useId, useState } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import type { PlannerDatabase } from '../data/database'
import { TaskEnergyField } from './TaskEnergyField'
import type { AppSettings, Task } from '../domain/types'
import type { TaskView } from '../data/task-board'
import { usePlannerCommands } from '../data/queries'
import { attempt } from '../data/errors'
import { localPlanningInput, planningInterval } from '../time/planning'
import { resolveLocal } from '../time/intervals'
import type { DSTChoice } from '../time/intervals'
import {
  DsBottomSheet,
  DsButton,
  DsChip,
  DsDateField,
  DsField,
  DsFieldPair,
  DsFormGroup,
  DsFormRow,
  DsTimeField,
} from '../ds/components'
import { t, useLocale } from '../i18n'

export function ScheduleForm({
  db,
  zone,
  instant,
  task,
  taskId,
  placementId,
  settings,
  close,
  done,
}: {
  db: PlannerDatabase
  zone: string
  instant: string
  task?: TaskView
  taskId?: string
  placementId?: string
  settings?: AppSettings
  close: () => void
  done: (instant: string) => void
}) {
  const locale = useLocale()
  const formId = useId()
  const initial = localPlanningInput(instant, zone)
  const initialDuration = String(
    (placementId ? task?.placement?.durationMinutes : undefined) ??
      task?.task.defaultDurationMinutes ??
      settings?.defaultDurationMinutes ??
      30,
  )
  const [date, setDate] = useState(initial.date)
  const [time, setTime] = useState(initial.time)
  const [choice, setChoice] = useState<DSTChoice>(initial.choice)
  const [title, setTitle] = useState('')
  const [energy, setEnergy] = useState<Task['energy']>(null)
  const [duration, setDuration] = useState(initialDuration)
  const [defaultDuration, setDefaultDuration] = useState(String(settings?.defaultDurationMinutes ?? 30))
  const [step, setStep] = useState(String(settings?.timeStepMinutes ?? 15))
  const [error, setError] = useState('')
  const [settingMessage, setSettingMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const commands = usePlannerCommands(db)
  const stepMinutes = settings?.timeStepMinutes ?? 15

  const isDirty =
    title.trim().length > 0 || energy !== null ||
    date !== initial.date ||
    time !== initial.time ||
    duration !== initialDuration

  let offsets: string[] = []
  try {
    const early = resolveLocal(date, time, zone, 'earlier')
    const late = resolveLocal(date, time, zone, 'later')
    if (early !== late) {
      offsets = [early, late].map(i => Temporal.Instant.from(i).toZonedDateTimeISO(zone).offset)
    }
  } catch {
    /* Submit reports invalid local time. */
  }

  async function save() {
    setBusy(true)
    setError('')
    let interval
    try {
      interval = planningInterval(date, time, Number(duration), zone, choice)
    } catch (cause) {
      setBusy(false)
      setError(cause instanceof Error ? cause.message : t('timeline.jumpCheckDateTime', undefined, locale))
      return
    }
    const result = await attempt(async () => {
      if (placementId) await commands.rescheduleTask(placementId, interval)
      else if (taskId) await commands.scheduleTask(taskId, interval)
      else await commands.createTaskAt({ title, energy, defaultDurationMinutes: Number(duration) }, interval)
      return interval.startInstant
    })
    setBusy(false)
    if (result.ok) {
      done(result.value)
      close()
    } else {
      setError(result.error.message)
    }
  }

  const changeTime = (minutes: number) => {
    try {
      const i = planningInterval(date, time, 1, zone, choice)
      const next = localPlanningInput(Temporal.Instant.from(i.startInstant).add({ minutes }).toString(), zone)
      setDate(next.date)
      setTime(next.time)
      setChoice(next.choice)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('schedule.checkTime', undefined, locale))
    }
  }

  return (
    <DsBottomSheet
      open
      title={
        placementId
          ? t('schedule.changeTime', undefined, locale)
          : taskId
            ? t('schedule.plan', undefined, locale)
            : t('schedule.timedTask', undefined, locale)
      }
      dirty={isDirty}
      onClose={() => {
        if (!busy) close()
      }}
      footer={
        <DsButton
          type="submit"
          form={formId}
          variant="primary"
          disabled={busy || (!taskId && !title.trim()) || (Boolean(taskId) && !task)}
        >
          {busy
            ? t('common.saving', undefined, locale)
            : placementId
              ? t('common.save', undefined, locale)
              : taskId
                ? t('schedule.plan', undefined, locale)
                : t('common.create', undefined, locale)}
        </DsButton>
      }
    >
      <form
        id={formId}
        className="ds-stack-2"
        onSubmit={e => {
          e.preventDefault()
          void save()
        }}
      >
        {taskId ? (
          <p className="ds-t-card schedule-task-title">
            {task?.task.title ?? t('schedule.taskUnavailable', undefined, locale)}
          </p>
        ) : (
          <DsFormGroup>
            <div className="ds-form-row-input-wrap">
              <input
                type="text"
                className="ds-form-row-input"
                aria-label={t('common.name', undefined, locale)}
                placeholder={t('ready.taskPlaceholder', undefined, locale)}
                required
                maxLength={1000}
                value={title}
                onChange={e => setTitle(e.target.value)}
              />
            </div>
          </DsFormGroup>
        )}

        {!taskId && <TaskEnergyField value={energy} onChange={setEnergy} />}

        <DsFormGroup>
          <DsDateField
            label={t('common.date', undefined, locale)}
            value={date}
            onChange={iso => {
              setDate(iso)
              setChoice('reject')
              setError('')
            }}
          />
          <DsTimeField
            label={t('common.time', undefined, locale)}
            value={time}
            onChange={hhmm => {
              setTime(hhmm)
              setChoice('reject')
              setError('')
            }}
          />
          <DsFormRow label={t('schedule.durationLabel', undefined, locale)}>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              required
              className="ds-form-row-inline-num"
              value={duration}
              onChange={e => setDuration(e.target.value)}
            />
          </DsFormRow>
        </DsFormGroup>

        <div className="ds-chip-row">
          <DsChip
            disabled={busy}
            aria-label={t('schedule.earlierByAria', { step: stepMinutes }, locale)}
            onClick={() => changeTime(-stepMinutes)}
          >
            {t('schedule.minusStep', { step: stepMinutes }, locale)}
          </DsChip>
          <DsChip
            disabled={busy}
            aria-label={t('schedule.laterByAria', { step: stepMinutes }, locale)}
            onClick={() => changeTime(stepMinutes)}
          >
            {t('schedule.plusStep', { step: stepMinutes }, locale)}
          </DsChip>
        </div>

        {offsets.length > 0 && (
          <div className="ds-field">
            <span className="ds-field-label">{t('common.timeOccurrence', undefined, locale)}</span>
            <div className="ds-chip-row" role="group" aria-label={t('common.timeOccurrence', undefined, locale)}>
              <DsChip active={choice === 'earlier'} onClick={() => setChoice('earlier')}>
                {t('common.firstOccurrence', { offset: offsets[0]! }, locale)}
              </DsChip>
              <DsChip active={choice === 'later'} onClick={() => setChoice('later')}>
                {t('common.secondOccurrence', { offset: offsets[1]! }, locale)}
              </DsChip>
            </div>
          </div>
        )}

        {error && (
          <p className="ds-field-error" role="alert">
            {error}
          </p>
        )}
      </form>

      <details className="planning-settings">
        <summary className="ds-t-meta">{t('schedule.defaultParams', undefined, locale)}</summary>
        <form
          className="ds-stack-2"
          style={{ paddingTop: 12 }}
          onSubmit={e => {
            e.preventDefault()
            setBusy(true)
            setSettingMessage('')
            void attempt(() =>
              commands.updatePlanningSettings({
                defaultDurationMinutes: Number(defaultDuration),
                timeStepMinutes: Number(step),
              }),
            ).then(r => {
              setBusy(false)
              setSettingMessage(r.ok ? t('common.savedNotice', undefined, locale) : r.error.message)
            })
          }}
        >
          <DsFieldPair>
            <DsField
              label={t('schedule.durationLabel', undefined, locale)}
              type="number"
              required
              min={1}
              max={10080}
              value={defaultDuration}
              onChange={e => setDefaultDuration(e.target.value)}
            />
            <DsField
              label={t('schedule.stepLabel', undefined, locale)}
              type="number"
              required
              min={1}
              max={60}
              value={step}
              onChange={e => setStep(e.target.value)}
            />
          </DsFieldPair>
          <DsButton type="submit" variant="secondary" disabled={busy}>
            {t('schedule.saveParams', undefined, locale)}
          </DsButton>
          {settingMessage && (
            <p className="ds-t-meta" role="status">
              {settingMessage}
            </p>
          )}
        </form>
      </details>
    </DsBottomSheet>
  )
}
