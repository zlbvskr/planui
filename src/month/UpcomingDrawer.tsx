import type { PointerEvent as ReactPointerEvent, RefObject } from 'react'
import { Temporal } from '../calendar'
import type { Event } from '../domain/types'
import type { Result } from '../data/errors'
import { DsAnimatedNumber, DsButton, DsDetentDrawer, DsEmptyState, DsIcon } from '../ds/components'
import type { PanelDetent } from '../ds/gestures'
import { formatUpcomingEventWhen } from './monthScroll'
import { t, useLocale } from '../i18n'
import { useTimeFormat } from '../settings/preferences'

export function UpcomingEventRow({ event, onSelectDate }: {
  event: Event
  onSelectDate: (date: Temporal.PlainDate) => void
}) {
  const locale = useLocale()
  const timeFormat = useTimeFormat()
  return (
    <li>
      <button type="button" className="month-upcoming-row" onClick={() => onSelectDate(Temporal.PlainDate.from(event.date))}>
        <span className="data-dot" style={{ background: event.color }} />
        <span className="month-upcoming-line">
          <span className="ds-t-meta ds-num">{formatUpcomingEventWhen(event, locale, timeFormat)}</span>
          <span>{event.title}</span>
        </span>
        <DsIcon name="chevronRight" size={16} />
      </button>
    </li>
  )
}

export function UpcomingDrawerPanel({
  open,
  panelRef,
  bodyRef,
  drawerDragging,
  liveDrawerHeight,
  upcomingBodyLiveH,
  backdropProgress,
  drawerDetent,
  upcoming,
  visible,
  onShowMore,
  onBeginDrag,
  onMoveDrag,
  onEndDrag,
  onCancelDrag,
  onClose,
  onSelectDate,
  onNewEvent,
}: {
  open: boolean
  panelRef: RefObject<HTMLDivElement | null>
  bodyRef: RefObject<HTMLDivElement | null>
  drawerDragging: boolean
  liveDrawerHeight: number | null
  upcomingBodyLiveH: number | null
  backdropProgress: number
  drawerDetent: PanelDetent
  upcoming: Result<Event[]> | undefined
  visible: number
  onShowMore: () => void
  onBeginDrag: (e: ReactPointerEvent<HTMLElement>, source: 'bar' | 'body') => void
  onMoveDrag: (e: ReactPointerEvent<HTMLElement>) => void
  onEndDrag: (e: ReactPointerEvent<HTMLElement>, cancelled?: boolean) => void
  onCancelDrag: () => void
  onClose: () => void
  onSelectDate: (date: Temporal.PlainDate) => void
  onNewEvent?: () => void
}) {
  const locale = useLocale()

  return (
    <DsDetentDrawer
      open={open}
      detent={drawerDetent}
      liveBodyHeight={upcomingBodyLiveH}
      dragging={drawerDragging}
      settling={!drawerDragging && liveDrawerHeight !== null}
      backdropProgress={backdropProgress}
      panelRef={panelRef}
      scrollRef={bodyRef}
      panelClassName="month-upcoming-panel"
      scrollClassName="month-upcoming-body"
      ariaLabel={t('month.upcomingEventsAria', undefined, locale)}
      handleAriaLabel={t('day.collapseEvents', undefined, locale)}
      onStartDrag={onBeginDrag}
      onMoveDrag={onMoveDrag}
      onEndDrag={onEndDrag}
      onCancelDrag={onCancelDrag}
      onHandleTap={onClose}
      onBackdropTap={onClose}
      onEscape={onClose}
    >
      {!upcoming ? (
        <p role="status" className="ds-t-meta month-upcoming-empty">
          {t('common.loading', undefined, locale)}
        </p>
      ) : !upcoming.ok ? (
        <p role="alert" className="ds-field-error month-upcoming-empty">
          {upcoming.error.message}
        </p>
      ) : !upcoming.value.length ? (
        <DsEmptyState
          icon="calendar"
          message={t('month.noEvents', undefined, locale)}
          actionLabel={onNewEvent ? t('month.newEvent', undefined, locale) : undefined}
          onAction={onNewEvent ? () => { onClose(); onNewEvent() } : undefined}
        />
      ) : (
        <>
          <ul className="month-upcoming-list">
            {upcoming.value.slice(0, visible).map(event => (
              <UpcomingEventRow key={event.id} event={event} onSelectDate={onSelectDate} />
            ))}
          </ul>
          {visible < upcoming.value.length && (
            <div className="month-upcoming-more-wrap">
              <DsButton variant="secondary" onClick={onShowMore}>
                {t('common.showMore', undefined, locale)}
              </DsButton>
            </div>
          )}
        </>
      )}
    </DsDetentDrawer>
  )
}

export function UpcomingDrawerBar({
  showUpcomingBody,
  shiftsOpen,
  upcomingCount,
  onBeginDrag,
  onMoveDrag,
  onEndDrag,
  onCancelDrag,
  onToggle,
  onNewEvent,
}: {
  showUpcomingBody: boolean
  shiftsOpen: boolean
  upcomingCount: number
  onBeginDrag: (e: ReactPointerEvent<HTMLElement>, source: 'bar' | 'body') => void
  onMoveDrag: (e: ReactPointerEvent<HTMLElement>) => void
  onEndDrag: (e: ReactPointerEvent<HTMLElement>) => void
  onCancelDrag: () => void
  onToggle: () => void
  onNewEvent: () => void
}) {
  const locale = useLocale()

  return (
    <header
      className="month-upcoming-bar"
      data-expanded={showUpcomingBody && !shiftsOpen ? 'true' : undefined}
      data-hidden-for-shifts={shiftsOpen ? 'true' : undefined}
      aria-hidden={shiftsOpen || undefined}
    >
      {!showUpcomingBody && <span className="ready-grab-pill" aria-hidden="true" />}
      <button
        type="button"
        className="month-upcoming-handle"
        aria-expanded={showUpcomingBody}
        aria-label={t('month.eventsCountAria', { count: upcomingCount }, locale)}
        onPointerDown={e => onBeginDrag(e, 'bar')}
        onPointerMove={onMoveDrag}
        onPointerUp={onEndDrag}
        onPointerCancel={onCancelDrag}
        onClick={onToggle}
      >
        <span className="ready-toggle-copy">
          <span className="ready-toggle-label ds-t-body">{t('month.eventsTitle', undefined, locale)}</span>
          <span className="ready-count ds-t-meta ds-num">
            <span className="ready-count-sep" aria-hidden="true">·</span>
            <DsAnimatedNumber value={upcomingCount} />
          </span>
        </span>
      </button>
      <DsButton
        variant="fab"
        aria-label={t('month.newEvent', undefined, locale)}
        onClick={onNewEvent}
      >
        <DsIcon name="plus" size={22} />
      </DsButton>
    </header>
  )
}
