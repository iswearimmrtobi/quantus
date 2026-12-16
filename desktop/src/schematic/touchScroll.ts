/**
 * WebKitGTK makes wheel events of a finger swiped on the touch screen, and goes on sending them
 * after the finger is lifted, as the page's own kinetic scrolling. The canvas pans by the finger
 * itself; taken as wheel events too, they move the drawing a second time, the other way, and after
 * the finger is gone it leaps off. This tells such wheel events from a real wheel or touchpad.
 */

/** How long after a finger's last touch, ms, a wheel event is still taken for its scrolling. */
export const TOUCH_SCROLL = 300;

export class TouchScrollGuard {
  /** The fingers down. */
  private down = new Set<number>();
  /** Until when (event time, ms) wheel events belong to a touch. */
  private until = -Infinity;

  /** A pointer event on the canvas. */
  pointer(event: { type: string; pointerType: string; pointerId: number; timeStamp: number }): void {
    if (event.pointerType !== 'touch') return;
    if (event.type === 'pointerdown') this.down.add(event.pointerId);
    else if (event.type === 'pointerup' || event.type === 'pointercancel') this.down.delete(event.pointerId);
    this.until = Math.max(this.until, event.timeStamp + TOUCH_SCROLL);
  }

  /**
   * Whether the wheel event at `time` comes of a touch, and is to be dropped: while a finger is
   * down, and after, as long as such events follow each other closely (a fling dies out slowly).
   */
  wheel(time: number): boolean {
    if (!this.down.size && time > this.until) return false;
    this.until = time + TOUCH_SCROLL;
    return true;
  }
}
