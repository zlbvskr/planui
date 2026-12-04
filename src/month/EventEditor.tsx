import { useId, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Temporal } from '@js-temporal/polyfill'
import type { PlannerDatabase } from '../data/database'
import type { Event } from '../domain/types'
import { usePlannerCommands } from '../data/queries'
import { attempt } from '../data/errors'
import { eventDraft, eventEndDate, eventInput } from '../time/events'
import type { EventDraft } from '../time/events'
import { resolveLocal } from '../time/intervals'
import type { DSTChoice } from '../time/intervals'
import {
  DsBottomSheet,
  DsButton,
  DsChip,
  DsColorDots,
  DsDateField,
  DsField,
  DsFormGroup,
  DsFormRow,
  DsIcon,
  DsSwitch,
  DsTimeField,
} from '../ds/components'
import { DS_ACCENTS } from '../ds/tokens'
import { showUndoToast } from '../ui/undo-toast'
import { formatNumericDate, t, useLocale } from '../i18n'

export function EventEditor({
  db,
  id,
  date,
  zone,
  close,
}: {
  db: PlannerDatabase
  id?: string
  date: string
  zone: string
  close: () => void
}) {
  const locale = useLocale()
  const result = useLiveQuery(() => attempt(async () => (id ? await db.entity('events').get(id) : null)), [db, id])

  if (!result) {
    return (
      <DsBottomSheet
        open
        title={id ? t('common.edit', undefined, locale) : t('month.newEvent', undefined, locale)}
        onClose={close}
      >
        <p className="ds-t-meta" role="status">{t('common.loading', undefined, locale)}</p>
      </DsBottomSheet>
    )
  }

  if (!result.ok) {
    return (
      <DsBottomSheet
        open
        title={id ? t('common.edit', undefined, locale) : t('month.newEvent', undefined, locale)}
        onClose={close}
      >
        <p className="ds-field-error" role="alert">{result.error.message}</p>
      </DsBottomSheet>
    )
  }

  if (id && !result.value) {
    return (
      <DsBottomSheet
        open
        title={t('common.edit', undefined, locale)}
        onClose={close}
      >
        <p className="ds-t-meta" role="status">{t('event.deleted', undefined, locale)}</p>
      </DsBottomSheet>
    )
  }

  return (
    <EventFormSheet
      db={db}
      event={result.value ?? undefined}
      date={date}
      zone={zone}
      close={close}
    />
  )
}

function EventFormSheet({
  db,
  event,
  date,
  zone,
  close,
}: {
  db: PlannerDatabase
  event?: Event
  date: string
  zone: string
  close: () => void
}) {
  const locale = useLocale()
  const formId = useId()
  const commands = usePlannerCommands(db)
  const [initialDraft] = useState<EventDraft>(() =>
    event
      ? eventDraft(event)
      : {
          title: '',
          date,
          color: DS_ACCENTS[1].hex,
          allDay: false,
          start: '09:00',
          end: '09:30',
          endDayOffset: 0,
          everyWeeks: '',
          untilDate: '',
          startChoice: 'reject',
          endChoice: 'reject',
        },
  )
  const [draft, setDraft] = useState<EventDraft>(initialDraft)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)

  const edit = (patch: Partial<EventDraft>) => {
    setDraft(d => ({ ...d, ...patch }))
    setError('')
  }
  const timeZone = event?.timeZone ?? zone

  const isDirty =
    draft.title !== initialDraft.title ||
    draft.date !== initialDraft.date ||
    draft.color !== initialDraft.color ||
    draft.allDay !== initialDraft.allDay ||
    draft.start !== initialDraft.start ||
    draft.end !== initialDraft.end ||
    draft.endDayOffset !== initialDraft.endDayOffset || draft.startChoice !== initialDraft.startChoice || draft.endChoice !== initialDraft.endChoice ||
    draft.everyWeeks !== initialDraft.everyWeeks || draft.untilDate !== initialDraft.untilDate

  async function save() {
    setError('')
    let input
    try {
      input = eventInput(draft, timeZone)
    } catch (cause) {
      setError(cause instanceof RangeError ? cause.message : t('event.checkFields', undefined, locale))
      return
    }
    setBusy(true)
    const result = await attempt(() =>
      event ? commands.edit('events', event.id, input) : commands.create('events', input),
    )
    setBusy(false)
    if (result.ok) close()
    else setError(result.error.message)
  }

  const endDate = eventEndDate(draft.date, draft.endDayOffset)
  function dstOffsets(key: 'start' | 'end'): string[] {
    try {
      const day = key === 'start' ? draft.date : endDate
      const a = resolveLocal(day, draft[key], timeZone, 'earlier')
      const b = resolveLocal(day, draft[key], timeZone, 'later')
      if (a !== b) return [a, b].map(i => Temporal.Instant.from(i).toZonedDateTimeISO(timeZone).offset)
    } catch {
      /* Explicit validation on submit. */
    }
    return []
  }

  const startOffsets = !draft.allDay ? dstOffsets('start') : []
  const endOffsets = !draft.allDay ? dstOffsets('end') : []

  return (
    <DsBottomSheet
      open
      title={t(event?.recurrence ? 'event.series' : event ? 'common.edit' : 'month.newEvent')}
      dirty={isDirty}
      onClose={() => {
        if (!busy) close()
      }}
      footer={
        <DsButton
          type="submit"
          form={formId}
          variant="primary"
          disabled={busy || !draft.title.trim()}
        >
          {busy
            ? t('common.saving', undefined, locale)
            : event
              ? t('common.save', undefined, locale)
              : t('common.create', undefined, locale)}
        </DsButton>
      }
    >
      <form
        id={formId}
        className="ds-stack-2"
        data-event-busy={busy}
        onSubmit={e => {
          e.preventDefault()
          void save()
        }}
      >
        <DsFormGroup>
          <div className="ds-form-row-input-wrap">
            <input
              type="text"
              className="ds-form-row-input"
              aria-label={t('common.name', undefined, locale)}
              placeholder={t('event.titlePlaceholder', undefined, locale)}
              required
              maxLength={1000}
              disabled={busy}
              value={draft.title}
              onChange={e => edit({ title: e.target.value })}
            />
          </div>
        </DsFormGroup>

        <DsFormGroup>
          <DsDateField
            label={t('common.date', undefined, locale)}
            value={draft.date}
            onChange={iso => edit({ date: iso, startChoice: 'reject', endChoice: 'reject' })}
          />
          <DsFormRow label={t('event.allDay', undefined, locale)}>
            <DsSwitch
              checked={draft.allDay}
              disabled={busy}
              ariaLabel={t('event.allDay', undefined, locale)}
              onChange={checked => edit({ allDay: checked })}
            />
          </DsFormRow>
          {!draft.allDay && (
            <>
              <DsFormRow label={t('event.endNextDay')}>
                <DsSwitch
                  checked={draft.endDayOffset === 1}
                  disabled={busy}
                  ariaLabel={t('event.endNextDay')}
                  onChange={checked => edit({ endDayOffset: checked ? 1 : 0, endChoice: 'reject' })}
                />
              </DsFormRow>
              <DsTimeField
                label={t('common.start', undefined, locale)}
                value={draft.start}
                onChange={hhmm => edit({ start: hhmm, startChoice: 'reject' })}
              />
              <DsTimeField
                label={draft.endDayOffset ? t('event.endOnDate', { date: formatNumericDate(Temporal.PlainDate.from(endDate), { withYear: true }) }) : t('common.end')}
                value={draft.end}
                onChange={hhmm => edit({ end: hhmm, endChoice: 'reject' })}
              />
            </>
          )}
        </DsFormGroup>

        {startOffsets.length > 0 && (
          <div className="ds-field">
            <span className="ds-field-label">{t('event.startOccurrence', undefined, locale)}</span>
            <div className="ds-chip-row">
              <DsChip
                active={draft.startChoice === 'earlier'}
                onClick={() => edit({ startChoice: 'earlier' as DSTChoice })}
              >
                {t('common.firstOccurrence', { offset: startOffsets[0]! }, locale)}
              </DsChip>
              <DsChip
                active={draft.startChoice === 'later'}
                onClick={() => edit({ startChoice: 'later' as DSTChoice })}
              >
                {t('common.secondOccurrence', { offset: startOffsets[1]! }, locale)}
              </DsChip>
            </div>
          </div>
        )}

        {endOffsets.length > 0 && (
          <div className="ds-field">
            <span className="ds-field-label">{t('event.endOccurrence', undefined, locale)}</span>
            <div className="ds-chip-row">
              <DsChip
                active={draft.endChoice === 'earlier'}
                onClick={() => edit({ endChoice: 'earlier' as DSTChoice })}
              >
                {t('common.firstOccurrence', { offset: endOffsets[0]! }, locale)}
              </DsChip>
              <DsChip
                active={draft.endChoice === 'later'}
                onClick={() => edit({ endChoice: 'later' as DSTChoice })}
              >
                {t('common.secondOccurrence', { offset: endOffsets[1]! }, locale)}
              </DsChip>
            </div>
          </div>
        )}

        <DsFormGroup>
          <DsFormRow label={t('event.repeat')}>
            <DsSwitch checked={Boolean(draft.everyWeeks)} disabled={busy} ariaLabel={t('event.repeat')}
              onChange={checked => edit({ everyWeeks: checked ? '1' : '', untilDate: checked ? draft.untilDate : '' })} />
          </DsFormRow>
          {draft.everyWeeks !== '' && <div className="ds-form-group-pad ds-stack-1">
            <DsField label={t('event.everyWeeks')} type="number" min={1} step={1} required value={draft.everyWeeks.trim()}
              onChange={event => edit({ everyWeeks: event.target.value || ' ' })} />
            <DsDateField label={t('event.repeatUntil')} placeholder={t('goals.noDate')} allowClear value={draft.untilDate}
              onChange={untilDate => edit({ untilDate })} />
            {!draft.allDay && <p className="ds-t-meta">{t('event.repeatDST')}</p>}
          </div>}
        </DsFormGroup>

        <DsFormGroup title={t('common.color', undefined, locale)}>
          <div className="ds-form-row">
            <DsIcon name="palette" size={18} />
            <div style={{ flex: 1, minWidth: 0, overflowX: 'auto' }}>
              <DsColorDots value={draft.color} onChange={color => edit({ color })} />
            </div>
          </div>
        </DsFormGroup>

        {error && (
          <p className="ds-field-error" role="alert">
            {error}
          </p>
        )}

        {event && !deleting && (
          <DsButton variant="danger" disabled={busy} onClick={() => setDeleting(true)}>
            {t('common.delete', undefined, locale)}
          </DsButton>
        )}

        {event && deleting && (
          <div className="ds-stack-1">
            <p className="ds-t-meta">{t(event.recurrence ? 'event.deleteSeriesConfirm' : 'event.deleteConfirm', { title: event.title }, locale)}</p>
            <DsButton
              variant="danger"
              disabled={busy}
              onClick={() => {
                setBusy(true)
                void attempt(() => commands.deleteEvent(event.id, 'delete-event')).then(r => {
                  setBusy(false)
                  if (r.ok) {
                    close()
                    showUndoToast({
                      message: t('common.deletedToast', { title: r.value.event.title }, locale),
                      onUndo: async () => {
                        await commands.restoreRecords(r.value.records)
                      },
                    })
                  } else {
                    setError(r.error.message)
                  }
                })
              }}
            >
              {t('common.confirmDelete', undefined, locale)}
            </DsButton>
            <DsButton variant="secondary" disabled={busy} onClick={() => setDeleting(false)}>
              {t('common.cancel', undefined, locale)}
            </DsButton>
          </div>
        )}
      </form>
    </DsBottomSheet>
  )
}
