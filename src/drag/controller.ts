import { Temporal } from '@js-temporal/polyfill'
import { intervalHeight, coordinateToTime, TIME_GUTTER, PIXELS_PER_MINUTE } from '../time/timeline'
import type { DayLayout } from '../time/timeline'
import type { Interval } from '../time/intervals'
import { haptic } from '../ds/haptic'
import { prefersReducedMotion } from '../ds/motion'
import { formatNumericDate, t } from '../i18n'
import { formatClockTime } from '../settings/preferences'
import { dropInterval, dropLayout, edgeSpeed } from './geometry'
import type { DragSource } from './geometry'

export type DragPhase = 'idle' | 'armed' | 'dragging' | 'committed' | 'cancelled'
export type TimelinePort = {
  element: HTMLElement
  days: readonly DayLayout[]
  items: readonly (Interval & { id: string })[]
  zone: string
  minWidth?: number
  previewWidth?: (width: number | null) => void
  scroll: (delta: number) => void
}
type Session = {
  id: number
  x: number
  y: number
  startX: number
  startY: number
  source: DragSource
  grabMinutes: number
  dragging: boolean
  edgeHold: number
  lastSnappedStart: string | null
  lastTargetRect: { left: number; top: number; width: number; height: number } | null
}

const SETTLE_MS = 180

export class DragController {
  private session: Session | null = null
  private frame = 0
  private last = 0
  private pending = false
  private disposed = false
  private settleTimer: number | null = null
  private projection: { port: TimelinePort; scrollLeft: number } | null = null
  private ghost: HTMLDivElement
  private ghostText: HTMLSpanElement
  private targets: HTMLDivElement
  private caption: HTMLDivElement
  private phase: DragPhase = 'idle'

  constructor(
    private layer: HTMLElement,
    private options: {
      port: () => TimelinePort | null
      commit: (source: DragSource, interval: Interval) => Promise<unknown>
      phase: (phase: DragPhase) => void
      error: (text: string) => void
    },
  ) {
    this.ghost = document.createElement('div')
    this.ghost.className = 'drag-ghost'
    this.ghostText = document.createElement('span')
    this.ghostText.className = 'drag-ghost-text'
    this.ghost.append(this.ghostText)
    this.targets = document.createElement('div')
    this.targets.className = 'drag-targets'
    this.caption = document.createElement('div')
    this.caption.className = 'drag-caption'
    layer.append(this.targets, this.ghost, this.caption)
    this.hide()
    this.setPhase('idle')
    document.addEventListener('pointerdown', this.second, true)
    document.addEventListener('pointermove', this.move, true)
    document.addEventListener('pointerup', this.up, true)
    document.addEventListener('pointercancel', this.pointerCancel, true)
    layer.addEventListener('lostpointercapture', this.lost)
    document.addEventListener('visibilitychange', this.hidden)
    document.addEventListener('keydown', this.key)
    window.addEventListener('pagehide', this.cancel)
    window.addEventListener('blur', this.cancel)
  }

  private setPhase(phase: DragPhase) {
    this.phase = phase
    this.layer.dataset.phase = phase
    if (!this.disposed) this.options.phase(phase)
  }

  private clearSettleTimer() {
    if (this.settleTimer !== null) {
      window.clearTimeout(this.settleTimer)
      this.settleTimer = null
    }
  }

  start(event: PointerEvent, source: DragSource) {
    if (this.pending || this.session || !event.isPrimary || event.button !== 0 || this.disposed) return
    const port = this.options.port()
    if (!port) return
    let grabMinutes = 0
    if (source.originalStart) {
      const rect = port.element.getBoundingClientRect()
      const instant = coordinateToTime(port.days, port.element.scrollTop + event.clientY - rect.top, port.zone)
      if (!instant) return
      grabMinutes =
        Number(
          Temporal.Instant.from(instant).epochNanoseconds -
            Temporal.Instant.from(source.originalStart).epochNanoseconds,
        ) / 60e9
    }
    this.clearSettleTimer()
    delete this.ghost.dataset.settling
    // Allocate only in memory. The exact same id orders the preview and the committed placement.
    source = source.placementId ? source : { ...source, newPlacementId: crypto.randomUUID() }
    this.projection = { port, scrollLeft: port.element.scrollLeft }
    this.session = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      source,
      grabMinutes,
      dragging: false,
      edgeHold: 0,
      lastSnappedStart: source.originalStart ?? null,
      lastTargetRect: null,
    }
    try {
      this.layer.setPointerCapture(event.pointerId)
    } catch {
      this.cancel()
      return
    }
    haptic('tick')
    event.preventDefault()
    this.setPhase('armed')
    // Show lifted ghost immediately at pointer after 250ms long-press
    this.paint(this.session, port)
  }

  private second = (e: PointerEvent) => {
    if (this.session && e.pointerId !== this.session.id) this.cancel()
  }

  private move = (e: PointerEvent) => {
    const s = this.session
    if (!s || e.pointerId !== s.id) return
    s.x = e.clientX
    s.y = e.clientY
    if (!s.dragging && Math.hypot(s.x - s.startX, s.y - s.startY) >= 6) {
      s.dragging = true
      this.setPhase('dragging')
      this.last = performance.now()
      this.frame = requestAnimationFrame(this.tick)
    }
  }

  private bounds(port: TimelinePort) {
    const r = port.element.getBoundingClientRect()
    const layerRect = this.layer.getBoundingClientRect()
    return {
      left: Math.max(r.left, layerRect.left),
      right: Math.min(r.right, layerRect.right),
      top: Math.max(r.top, layerRect.top),
      bottom: Math.min(r.bottom, layerRect.bottom),
      rect: r,
      layerLeft: layerRect.left,
      layerTop: layerRect.top,
    }
  }

  private candidate(s: Session, port: TimelinePort) {
    const b = this.bounds(port)
    if (
      s.x < b.left ||
      s.x >= b.right ||
      s.x - b.rect.left + port.element.scrollLeft < TIME_GUTTER ||
      s.y < b.top ||
      s.y >= b.bottom
    ) {
      return null
    }
    // Ready ghost starts 24 px above the pointer. Existing blocks keep their temporal grab offset.
    return dropInterval(
      port.days,
      port.element.scrollTop + s.y - b.rect.top - (s.source.placementId ? 0 : 24),
      s.source.minutes,
      port.zone,
      s.grabMinutes,
    )
  }

  private tick = (now: number) => {
    const s = this.session
    const port = this.options.port()
    if (!s?.dragging || !port) {
      this.cancel()
      return
    }
    const b = this.bounds(port)
    const dt = Math.min(32, Math.max(0, now - this.last)) / 1000
    this.last = now
    const baseSpeed = s.x >= b.left && s.x <= b.right ? edgeSpeed(s.y, b.top, b.bottom, 0) : 0
    if (baseSpeed !== 0) {
      s.edgeHold += dt
      port.scroll(edgeSpeed(s.y, b.top, b.bottom, s.edgeHold) * dt)
    } else {
      s.edgeHold = 0
    }
    this.paint(s, this.options.port() ?? port)
    this.frame = requestAnimationFrame(this.tick)
  }

  private paint(s: Session, port: TimelinePort) {
    const interval = this.candidate(s, port)
    const b = this.bounds(port)
    if (s.dragging && interval && interval.startInstant !== s.lastSnappedStart) {
      s.lastSnappedStart = interval.startInstant
      haptic('tick')
    }
    this.ghost.hidden = false
    this.caption.hidden = false
    this.ghostText.textContent = s.source.title
    const ghostHeight = s.source.minutes * PIXELS_PER_MINUTE
    const ghostWidth = Math.max(72, Math.min(180, b.right - b.left - 80))
    this.ghost.style.height = `${ghostHeight}px`
    this.ghost.style.width = `${ghostWidth}px`
    this.ghost.style.setProperty('--ghost-lines', String(Math.max(1, Math.trunc((ghostHeight - 4) / 16))))
    this.ghost.style.transform = `translate3d(${s.x - b.layerLeft - 40}px,${s.y - b.layerTop - 24}px,0) scale(1.03)`
    this.ghost.dataset.valid = String(!!interval)
    const captionX = Math.max(b.left, Math.min(s.x - 80, b.right - 190)) - b.layerLeft
    const captionY = Math.max(b.top, s.y - 64) - b.layerTop
    this.caption.style.transform = `translate3d(${captionX}px,${captionY}px,0)`
    if (interval) {
      const zdt = Temporal.Instant.from(interval.startInstant).toZonedDateTimeISO(port.zone)
      this.caption.textContent = `${formatNumericDate(zdt.toPlainDate())} · ${formatClockTime(zdt.hour, zdt.minute)}`
    } else {
      this.caption.textContent = t('drag.outsideTimeline')
    }
    this.layer.dataset.start = interval?.startInstant ?? ''
    const projected = interval
      ? dropLayout(port.days, port.items, interval, s.source.placementId ?? s.source.newPlacementId)
      : null
    const fragments = projected?.fragments ?? []
    const projectedWidth = Math.max(port.element.clientWidth, projected?.minWidth ?? port.minWidth ?? 0)
    port.previewWidth?.(projectedWidth)
    const visible = fragments.find(f => {
      const top = b.rect.top + f.top - port.element.scrollTop
      return top + intervalHeight(f) > b.top && top < b.bottom
    })
    if (visible && port.previewWidth && visible.lanes > 1) {
      const width = (projectedWidth - TIME_GUTTER) / visible.lanes
      const left = TIME_GUTTER + width * visible.lane
      const right = left + width
      // Keep the resulting lane reachable when a drop adds another horizontal column.
      if (right > port.element.scrollLeft + port.element.clientWidth) {
        port.element.scrollLeft = right - port.element.clientWidth
      }
      if (left < port.element.scrollLeft) port.element.scrollLeft = left
    }
    let targetCount = 0
    s.lastTargetRect = null
    for (const f of fragments) {
      const top = b.rect.top + f.top - port.element.scrollTop
      const bottom = top + intervalHeight(f)
      if (bottom <= b.top || top >= b.bottom) continue
      const width = (projectedWidth - TIME_GUTTER) / f.lanes
      const left = b.rect.left + TIME_GUTTER + width * f.lane - port.element.scrollLeft
      const l = Math.max(left, b.left) - b.layerLeft
      const r = Math.min(left + width, b.right) - b.layerLeft
      if (r <= l) continue
      const clampedTop = Math.max(top, b.top) - b.layerTop
      const clampedBottom = Math.min(bottom, b.bottom) - b.layerTop
      const clampedHeight = Math.max(1, clampedBottom - clampedTop)
      if (!s.lastTargetRect) {
        s.lastTargetRect = { left: l, top: clampedTop, width: r - l, height: clampedHeight }
      }
      let node = this.targets.children[targetCount++] as HTMLDivElement | undefined
      if (!node) {
        node = document.createElement('div')
        node.className = 'drag-target'
        this.targets.append(node)
      }
      node.style.cssText = `transform:translate3d(${l}px,${clampedTop}px,0);width:${r - l}px;height:${clampedHeight}px`
    }
    while (this.targets.children.length > targetCount) this.targets.lastElementChild!.remove()
  }

  private playSettleGhost(rect: { left: number; top: number; width: number; height: number }) {
    if (prefersReducedMotion()) {
      this.hide()
      return
    }
    this.caption.hidden = true
    this.targets.replaceChildren()
    this.ghost.hidden = false
    this.ghost.dataset.settling = 'true'
    this.ghost.style.width = `${rect.width}px`
    this.ghost.style.height = `${rect.height}px`
    this.ghost.style.transform = `translate3d(${rect.left}px,${rect.top}px,0) scale(1)`
    this.clearSettleTimer()
    this.settleTimer = window.setTimeout(() => {
      this.settleTimer = null
      delete this.ghost.dataset.settling
      if (!this.session) this.hide()
    }, SETTLE_MS)
  }

  private up = (e: PointerEvent) => {
    const s = this.session
    if (!s || e.pointerId !== s.id) return
    s.x = e.clientX
    s.y = e.clientY
    const port = this.options.port()
    const interval = s.dragging && port ? this.candidate(s, port) : null
    const settleRect = interval ? s.lastTargetRect : null
    this.clearSession(!settleRect)
    if (!interval) {
      this.resetProjection(true)
      this.setPhase('cancelled')
      return
    }
    if (settleRect) {
      this.playSettleGhost(settleRect)
    }
    this.pending = true
    void this.options.commit(s.source, interval).then(
      async () => {
        // Retain width until the reactive query catches up, so scrollLeft is not clamped between frames.
        const deadline = performance.now() + 1000
        const id = s.source.placementId ?? s.source.newPlacementId
        while (!this.disposed && performance.now() < deadline) {
          const item = this.options.port()?.items.find(i => i.id === id)
          if (
            !this.projection?.port.previewWidth ||
            (item &&
              Temporal.Instant.compare(item.startInstant, interval.startInstant) === 0 &&
              Temporal.Instant.compare(item.endInstant, interval.endInstant) === 0)
          ) {
            break
          }
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        }
        this.resetProjection(false)
        this.pending = false
        this.setPhase('committed')
      },
      error => {
        this.clearSettleTimer()
        delete this.ghost.dataset.settling
        this.hide()
        this.resetProjection(true)
        this.pending = false
        if (!this.disposed) {
          this.options.error(error instanceof Error ? error.message : t('drag.moveError'))
        }
        this.setPhase('cancelled')
      },
    )
  }

  private pointerCancel = (e: PointerEvent) => {
    if (e.pointerId === this.session?.id) this.cancel()
  }

  private lost = (e: PointerEvent) => {
    if (e.pointerId === this.session?.id) this.cancel()
  }

  private hidden = () => {
    if (document.visibilityState === 'hidden') this.cancel()
  }

  private key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') this.cancel()
  }

  private hide() {
    this.ghost.hidden = true
    delete this.ghost.dataset.settling
    this.caption.hidden = true
    this.targets.replaceChildren()
    this.layer.dataset.start = ''
  }

  private clearSession(shouldHide = true) {
    const s = this.session
    this.session = null
    cancelAnimationFrame(this.frame)
    if (shouldHide) this.hide()
    if (s && this.layer.hasPointerCapture(s.id)) this.layer.releasePointerCapture(s.id)
  }

  private resetProjection(restore: boolean) {
    const p = this.projection
    if (p) {
      p.port.previewWidth?.(null)
      if (restore) p.port.element.scrollLeft = p.scrollLeft
    }
    this.projection = null
  }

  cancel = () => {
    this.clearSettleTimer()
    if (this.session) {
      this.clearSession(true)
      this.resetProjection(true)
      this.setPhase('cancelled')
    }
  }

  destroy() {
    this.disposed = true
    this.clearSettleTimer()
    this.cancel()
    this.resetProjection(false)
    document.removeEventListener('pointerdown', this.second, true)
    document.removeEventListener('pointermove', this.move, true)
    document.removeEventListener('pointerup', this.up, true)
    document.removeEventListener('pointercancel', this.pointerCancel, true)
    this.layer.removeEventListener('lostpointercapture', this.lost)
    document.removeEventListener('visibilitychange', this.hidden)
    document.removeEventListener('keydown', this.key)
    window.removeEventListener('pagehide', this.cancel)
    window.removeEventListener('blur', this.cancel)
    this.layer.replaceChildren()
  }

  getPhase() {
    return this.phase
  }
}
