import { tryReleasePointerCapture, trySetPointerCapture } from '../ds/gestures'
import { t } from '../i18n'

export type PaintPhase = 'idle' | 'painting' | 'pending' | 'committed' | 'cancelled'

export type CellBox = {
  date: string
  left: number
  top: number
  right: number
  bottom: number
}

export function hitCell(cells: readonly CellBox[], x: number, y: number): string | null {
  for (const cell of cells) {
    if (x >= cell.left && x <= cell.right && y >= cell.top && y <= cell.bottom) {
      return cell.date
    }
  }
  return null
}

/** Sample along the pointer trajectory so fast drags never skip intermediate cells. */
export function traceGridCells(
  cells: readonly CellBox[],
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): string[] {
  if (!cells.length) return []
  const dx = toX - fromX
  const dy = toY - fromY
  const dist = Math.hypot(dx, dy)
  const step = 3
  const steps = Math.max(1, Math.ceil(dist / step))
  const seen = new Set<string>()
  const visited: string[] = []
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const date = hitCell(cells, fromX + dx * t, fromY + dy * t)
    if (date && !seen.has(date)) {
      seen.add(date)
      visited.push(date)
    }
  }
  return visited
}

export function measureGridCells(grid: HTMLElement): CellBox[] {
  const buttons = grid.querySelectorAll<HTMLElement>('[data-date]')
  const cells: CellBox[] = []
  for (const button of buttons) {
    const date = button.dataset.date
    if (!date) continue
    const rect = button.getBoundingClientRect()
    cells.push({ date, left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom })
  }
  return cells
}

type Session = {
  pointerId: number
  lastX: number
  lastY: number
  visited: string[]
  seen: Set<string>
}

export type MonthPaintOptions = {
  isEnabled: () => boolean
  measure?: () => CellBox[]
  commit: (dates: string[]) => Promise<unknown>
  onPreview: (dates: string[]) => void
  onPhase: (phase: PaintPhase) => void
  onError: (message: string) => void
}

export class MonthPaintController {
  private session: Session | null = null
  private phase: PaintPhase = 'idle'
  private pending = false
  private disposed = false

  constructor(private grid: HTMLElement, private options: MonthPaintOptions) {
    this.setPhase('idle')
    grid.addEventListener('pointerdown', this.onDown)
    document.addEventListener('pointerdown', this.onSecondPointer, true)
    document.addEventListener('pointermove', this.onMove, true)
    document.addEventListener('pointerup', this.onUp, true)
    document.addEventListener('pointercancel', this.onPointerCancel, true)
    grid.addEventListener('lostpointercapture', this.onLostCapture)
    document.addEventListener('visibilitychange', this.onVisibilityChange)
    document.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('pagehide', this.cancel)
    window.addEventListener('blur', this.cancel)
  }

  private setPhase(phase: PaintPhase) {
    this.phase = phase
    this.grid.dataset.paintPhase = phase
    if (!this.disposed) this.options.onPhase(phase)
  }

  private getCells(): CellBox[] {
    return this.options.measure ? this.options.measure() : measureGridCells(this.grid)
  }

  private onDown = (event: PointerEvent) => {
    if (this.disposed || this.pending || this.session || !this.options.isEnabled()) return
    if (!event.isPrimary || event.button !== 0) return
    const target = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-date]') : null
    const cells = this.getCells()
    const initialDate = target?.dataset.date ?? hitCell(cells, event.clientX, event.clientY)
    if (!initialDate) return

    this.session = {
      pointerId: event.pointerId,
      lastX: event.clientX,
      lastY: event.clientY,
      visited: [initialDate],
      seen: new Set([initialDate]),
    }

    if (!trySetPointerCapture(this.grid, event.pointerId)) {
      this.cancel()
      return
    }

    event.preventDefault()
    this.setPhase('painting')
    this.options.onPreview([initialDate])
  }

  private onSecondPointer = (event: PointerEvent) => {
    if (this.session && event.pointerId !== this.session.pointerId) {
      this.cancel()
    }
  }

  private appendTrace(session: Session, toX: number, toY: number) {
    const cells = this.getCells()
    const crossed = traceGridCells(cells, session.lastX, session.lastY, toX, toY)
    session.lastX = toX
    session.lastY = toY
    let changed = false
    for (const date of crossed) {
      if (!session.seen.has(date)) {
        session.seen.add(date)
        session.visited.push(date)
        changed = true
      }
    }
    if (changed && !this.disposed) {
      this.options.onPreview([...session.visited])
    }
  }

  private onMove = (event: PointerEvent) => {
    const s = this.session
    if (!s || event.pointerId !== s.pointerId) return
    this.appendTrace(s, event.clientX, event.clientY)
  }

  private onUp = (event: PointerEvent) => {
    const s = this.session
    if (!s || event.pointerId !== s.pointerId) return
    this.appendTrace(s, event.clientX, event.clientY)
    const dates = [...s.visited]
    this.clearSession()
    if (!dates.length) {
      this.options.onPreview([])
      this.setPhase('cancelled')
      return
    }
    this.pending = true
    this.setPhase('pending')
    void this.options.commit(dates).then(
      () => {
        this.pending = false
        if (!this.disposed) {
          this.options.onPreview([])
          this.setPhase('committed')
        }
      },
      (error: unknown) => {
        this.pending = false
        if (!this.disposed) {
          this.options.onPreview([])
          this.options.onError(error instanceof Error ? error.message : t('month.applyShiftsError'))
          this.setPhase('cancelled')
        }
      },
    )
  }

  private onPointerCancel = (event: PointerEvent) => {
    if (event.pointerId === this.session?.pointerId) this.cancel()
  }

  private onLostCapture = (event: PointerEvent) => {
    if (event.pointerId === this.session?.pointerId) this.cancel()
  }

  private onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') this.cancel()
  }

  private onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && this.session) {
      event.stopImmediatePropagation()
      this.cancel()
    }
  }

  private clearSession() {
    const s = this.session
    this.session = null
    if (s) {
      tryReleasePointerCapture(this.grid, s.pointerId)
    }
  }

  cancel = () => {
    if (!this.session) return
    this.clearSession()
    if (!this.disposed) {
      this.options.onPreview([])
      this.setPhase('cancelled')
    }
  }

  destroy() {
    this.disposed = true
    this.clearSession()
    this.grid.removeEventListener('pointerdown', this.onDown)
    document.removeEventListener('pointerdown', this.onSecondPointer, true)
    document.removeEventListener('pointermove', this.onMove, true)
    document.removeEventListener('pointerup', this.onUp, true)
    document.removeEventListener('pointercancel', this.onPointerCancel, true)
    this.grid.removeEventListener('lostpointercapture', this.onLostCapture)
    document.removeEventListener('visibilitychange', this.onVisibilityChange)
    document.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('pagehide', this.cancel)
    window.removeEventListener('blur', this.cancel)
  }

  getPhase() {
    return this.phase
  }
}
