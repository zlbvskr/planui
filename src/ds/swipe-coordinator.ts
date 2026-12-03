/**
 * Coordinates swipeable rows so only one row can be open or actively swiped at a time.
 */

export class SwipeCoordinator {
  private activeId: string | null = null
  private closeActive: (() => void) | null = null

  claim(id: string, close: () => void): void {
    if (this.activeId !== null && this.activeId !== id) {
      const prevClose = this.closeActive
      this.activeId = null
      this.closeActive = null
      prevClose?.()
    }
    this.activeId = id
    this.closeActive = close
  }

  release(id: string): void {
    if (this.activeId === id) {
      this.activeId = null
      this.closeActive = null
    }
  }

  closeAll(): void {
    if (this.activeId === null) return
    const prevClose = this.closeActive
    this.activeId = null
    this.closeActive = null
    prevClose?.()
  }

  getActiveId(): string | null {
    return this.activeId
  }
}

export const rowSwipeCoordinator = new SwipeCoordinator()
