import { Temporal } from '@js-temporal/polyfill'
import type { TimelineItem } from '../data/timeline'
import { headerDateLabel } from '../calendar'
import { DsBottomSheet, DsCard, DsRow } from '../ds/components'
import type { TimelineViewDay } from './TimelineDaySection'
import { formatCompactRange } from './timelineFormat'
import { t, useLocale } from '../i18n'
import { useTimeFormat } from '../settings/preferences'

export function TimelineSheets({
  agenda,
  onCloseAgenda,
  listedDay,
  zone,
  timedItems,
  detail,
  onCloseDetail,
  onSetDetail,
  onOpenItem,
  onEvent,
  onCompleteTask,
}: {
  agenda: string | null
  onCloseAgenda: () => void
  listedDay: TimelineViewDay | undefined
  zone: string
  timedItems: TimelineItem[]
  detail: { title: string; text: string; context?: string | null } | null
  onCloseDetail: () => void
  onSetDetail: (detail: { title: string; text: string; context?: string | null }) => void
  onOpenItem: (item: TimelineItem) => void
  onEvent?: (id: string, date: string) => void
  onCompleteTask?: (id: string) => void
}) {
  const locale = useLocale()
  const timeFormat = useTimeFormat()

  return (
    <>
      <DsBottomSheet
        open={agenda !== null}
        title={agenda ? headerDateLabel(Temporal.PlainDate.from(agenda), locale) : t('timeline.entriesTitle', undefined, locale)}
        onClose={onCloseAgenda}
      >
        {!listedDay || (!listedDay.dayMark && !listedDay.shifts.length && !listedDay.items.length && !listedDay.allDay.length) ? (
          <p className="ds-t-meta">{t('timeline.noEntries', undefined, locale)}</p>
        ) : (
          <DsCard flush>
            <ul className="ds-row-list">
              {listedDay.dayMark && (
                <DsRow
                  key={`mark:${listedDay.dayMark.id}`}
                  stripeColor={listedDay.dayMark.color}
                  title={listedDay.dayMark.label}
                  meta={t('shiftTemplate.kindDayMark', undefined, locale)}
                />
              )}
              {listedDay.shifts.map(shift => (
                <DsRow
                  key={shift.id}
                  stripeColor={shift.color ?? '#8FB89A'}
                  title={shift.title}
                  meta={formatCompactRange(shift.startInstant, shift.endInstant, zone, timeFormat)}
                  onTap={() => {
                    onCloseAgenda()
                    const orig = timedItems.find(t => t.id === shift.id)
                    if (orig) onOpenItem(orig)
                  }}
                />
              ))}
              {listedDay.allDay.map(e => (
                <DsRow
                  key={e.id}
                  stripeColor={e.color}
                  title={e.title}
                  onTap={() => {
                    onCloseAgenda()
                    if (onEvent) onEvent(e.id, e.date)
                    else onSetDetail({ title: e.title, text: headerDateLabel(Temporal.PlainDate.from(e.date), locale) })
                  }}
                />
              ))}
              {listedDay.items.map(item => (
                <DsRow
                  key={item.id}
                  checkbox={item.kind === 'task' && Boolean(item.taskId)}
                  stripeColor={item.color ?? undefined}
                  title={item.title}
                  meta={[formatCompactRange(item.startInstant, item.endInstant, zone, timeFormat), item.context].filter(Boolean).join(' · ')}
                  onToggleCheck={
                    item.kind === 'task' && item.taskId && onCompleteTask
                      ? () => {
                          onCloseAgenda()
                          onCompleteTask(item.taskId!)
                        }
                      : undefined
                  }
                  onTap={() => {
                    onCloseAgenda()
                    const orig = timedItems.find(t => t.id === item.id)
                    if (orig) onOpenItem(orig)
                  }}
                />
              ))}
            </ul>
          </DsCard>
        )}
      </DsBottomSheet>

      <DsBottomSheet open={detail !== null} title={detail?.title ?? t('timeline.entryTitle', undefined, locale)} onClose={onCloseDetail}>
        <p className="ds-t-body ds-num">{detail?.text}</p>
        {detail?.context && <p className="ds-t-meta">{detail.context}</p>}
      </DsBottomSheet>
    </>
  )
}
