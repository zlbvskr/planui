import { useRef, type ReactNode, type RefObject } from 'react'
import type { Wish } from '../domain/types'
import { DsCard, DsIcon, DsIconButton } from '../ds/components'
import { trySetPointerCapture } from '../ds/gestures'
import { useDragReorder } from '../drag/useDragReorder'
import { t, useLocale } from '../i18n'

export type WishReorderRow = {
  registerEl: (el: HTMLLIElement | null) => void
  offset: number | undefined
  settling: boolean
  handle: ReactNode
}

export function WishPriorityList({ wishes, scrollerRef, busy, flat = false, onReorder, renderWish }: {
  wishes: readonly Wish[]
  scrollerRef: RefObject<HTMLDivElement | null>
  busy: boolean
  flat?: boolean
  onReorder: (ids: string[]) => void
  renderWish: (wish: Wish, reorder?: WishReorderRow) => ReactNode
}) {
  const locale = useLocale()
  const listRef = useRef<HTMLUListElement>(null)
  const pointer = useRef<number | null>(null)
  const { dragState, registerEl, start, move, end, cancel } = useDragReorder<undefined, HTMLLIElement>({
    axis: 'y', scrollerRef, siblingGap: 0, fallbackSize: 72, swapRatio: 0.55,
    commitOnRelease: true, onCommit: onReorder,
  })
  const active = wishes.filter(wish => !wish.purchasedAt)
  const activeIds = active.map(wish => wish.id)
  const byId = new Map(active.map(wish => [wish.id, wish]))
  const ordered = dragState
    ? [...dragState.orderIds.flatMap(id => byId.get(id) ?? []), ...wishes.filter(wish => !dragState.orderIds.includes(wish.id))]
    : wishes

  function cancelPointer(pointerId: number) {
    if (pointer.current !== pointerId) return
    pointer.current = null
    cancel(pointerId)
  }

  const listNode = (
    <ul
      ref={listRef}
      className="ds-row-list"
        onPointerMove={event => {
          if (pointer.current === event.pointerId) move(event.pointerId, event.clientY)
        }}
        onPointerUp={event => {
          if (pointer.current !== event.pointerId) return
          pointer.current = null
          end(event.pointerId)
        }}
        onPointerCancel={event => cancelPointer(event.pointerId)}
        onLostPointerCapture={event => cancelPointer(event.pointerId)}
      >
        {ordered.map(wish => {
          if (wish.purchasedAt || active.length < 2) return renderWish(wish)
          const dragging = dragState?.id === wish.id
          const label = t('wishes.reorderPriority', { title: wish.title }, locale)
          return renderWish(wish, {
            registerEl: el => registerEl(wish.id, el),
            offset: dragging ? dragState.offset : undefined,
            settling: dragging && dragState.settling,
            handle: (
              <DsIconButton
                className="wish-priority-handle"
                aria-label={label}
                title={label}
                aria-disabled={busy || undefined}
                onPointerDown={event => {
                  if (event.button !== 0 || !event.isPrimary || busy || dragState || pointer.current !== null) return
                  if (!trySetPointerCapture(listRef.current, event.pointerId)) return
                  pointer.current = event.pointerId
                  start({ id: wish.id, pointerId: event.pointerId, clientPos: event.clientY, initialIds: activeIds, meta: undefined })
                }}
                onKeyDown={event => {
                  if (busy || dragState || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
                  event.preventDefault()
                  const index = activeIds.indexOf(wish.id)
                  const next = index + (event.key === 'ArrowUp' ? -1 : 1)
                  if (next < 0 || next >= activeIds.length) return
                  const order = [...activeIds]
                  order.splice(index, 1)
                  order.splice(next, 0, wish.id)
                  onReorder(order)
                }}
              >
                <DsIcon name="grip" size={18} />
              </DsIconButton>
            ),
          })
        })}
      </ul>
  )

  return flat ? (
    <div className="ds-panel-inset">{listNode}</div>
  ) : (
    <DsCard flush className={dragState ? 'wish-priority-card' : undefined}>
      {listNode}
    </DsCard>
  )
}
