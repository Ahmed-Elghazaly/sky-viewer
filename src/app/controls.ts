/**
 * Touch, mouse and keyboard input for the sky canvas.
 *
 * - One finger / mouse drag: look around (explore mode) or fine-tune north
 *   (sensor mode), with momentum after a flick.
 * - Two-finger pinch, mouse wheel, + and −: zoom.
 * - Tap / click without moving: select whatever is under the finger.
 * - Arrow keys: look around.
 */
import { clamp, wrap360 } from '../math/vec3';

export interface ViewState {
  az: number;
  alt: number;
  fov: number;
}

export interface ControlCallbacks {
  /** Pixel drag delta while dragging. */
  onDrag(dx: number, dy: number): void;
  /** Multiplicative zoom: >1 zooms in. */
  onZoom(factor: number): void;
  onTap(x: number, y: number): void;
}

const TAP_SLOP_PX = 8;

export class CanvasControls {
  private pointers = new Map<number, { x: number; y: number }>();
  private startX = 0;
  private startY = 0;
  private moved = false;
  private pinchDistance = 0;
  private lastMoveTime = 0;
  private velocity = { x: 0, y: 0 };

  constructor(
    private readonly el: HTMLElement,
    private readonly cb: ControlCallbacks,
  ) {
    el.addEventListener('pointerdown', this.down);
    el.addEventListener('pointermove', this.move);
    el.addEventListener('pointerup', this.up);
    el.addEventListener('pointercancel', this.up);
    el.addEventListener('wheel', this.wheel, { passive: false });
    el.tabIndex = 0;
    el.addEventListener('keydown', this.key);
  }

  /** Momentum left over from the last flick, decayed per frame; call every frame. */
  takeMomentum(dtMs: number): { dx: number; dy: number } {
    if (this.pointers.size > 0) return { dx: 0, dy: 0 };
    const decay = Math.exp(-dtMs / 260);
    const dx = this.velocity.x * dtMs;
    const dy = this.velocity.y * dtMs;
    this.velocity.x *= decay;
    this.velocity.y *= decay;
    if (Math.abs(this.velocity.x) < 0.005 && Math.abs(this.velocity.y) < 0.005) {
      this.velocity.x = 0;
      this.velocity.y = 0;
    }
    return { dx, dy };
  }

  stopMomentum(): void {
    this.velocity = { x: 0, y: 0 };
  }

  private readonly down = (e: PointerEvent): void => {
    this.el.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.stopMomentum();
    if (this.pointers.size === 1) {
      this.startX = e.clientX;
      this.startY = e.clientY;
      this.moved = false;
      this.lastMoveTime = e.timeStamp;
    } else if (this.pointers.size === 2) {
      this.pinchDistance = this.currentPinchDistance();
      this.moved = true; // a pinch is never a tap
    }
  };

  private readonly move = (e: PointerEvent): void => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.pointers.size >= 2) {
      const d = this.currentPinchDistance();
      if (this.pinchDistance > 0 && d > 0) this.cb.onZoom(d / this.pinchDistance);
      this.pinchDistance = d;
      return;
    }
    if (!this.moved && Math.hypot(e.clientX - this.startX, e.clientY - this.startY) < TAP_SLOP_PX) return;
    this.moved = true;
    this.cb.onDrag(dx, dy);
    const dt = Math.max(1, e.timeStamp - this.lastMoveTime);
    // Exponentially weighted velocity in px/ms for the flick.
    this.velocity.x = this.velocity.x * 0.6 + (dx / dt) * 0.4;
    this.velocity.y = this.velocity.y * 0.6 + (dy / dt) * 0.4;
    this.lastMoveTime = e.timeStamp;
  };

  private readonly up = (e: PointerEvent): void => {
    const had = this.pointers.delete(e.pointerId);
    if (!had) return;
    if (this.pointers.size === 0 && !this.moved && e.type === 'pointerup') {
      const rect = this.el.getBoundingClientRect();
      this.cb.onTap(e.clientX - rect.left, e.clientY - rect.top);
    }
    // A pause before lifting the finger means "stop here", not a flick.
    if (e.timeStamp - this.lastMoveTime > 80) this.stopMomentum();
    if (this.pointers.size < 2) this.pinchDistance = 0;
  };

  private readonly wheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.cb.onZoom(Math.exp(-e.deltaY * 0.0015));
  };

  private readonly key = (e: KeyboardEvent): void => {
    const step = 24;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => {
        this.cb.onDrag(step, 0);
      },
      ArrowRight: () => {
        this.cb.onDrag(-step, 0);
      },
      ArrowUp: () => {
        this.cb.onDrag(0, step);
      },
      ArrowDown: () => {
        this.cb.onDrag(0, -step);
      },
      '+': () => {
        this.cb.onZoom(1.15);
      },
      '=': () => {
        this.cb.onZoom(1.15);
      },
      '-': () => {
        this.cb.onZoom(1 / 1.15);
      },
    };
    const action = actions[e.key];
    if (action) {
      e.preventDefault();
      action();
    }
  };

  private currentPinchDistance(): number {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }
}

/** Applies a drag to an explore-mode view: the sky follows the finger. */
export function dragView(view: ViewState, dx: number, dy: number, degreesPerPixel: number): ViewState {
  // Near the zenith a sideways drag covers more azimuth for the same angle.
  const azScale = 1 / Math.max(Math.cos((view.alt * Math.PI) / 180), 0.25);
  return {
    az: wrap360(view.az - dx * degreesPerPixel * azScale),
    alt: clamp(view.alt + dy * degreesPerPixel, -20, 89.5),
    fov: view.fov,
  };
}

/** Eases from one view to another; returns the view at progress t (0..1). */
export function interpolateView(from: ViewState, to: ViewState, t: number): ViewState {
  const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2; // easeInOutCubic
  let dAz = wrap360(to.az - from.az);
  if (dAz > 180) dAz -= 360; // shortest way round
  return {
    az: wrap360(from.az + dAz * e),
    alt: from.alt + (to.alt - from.alt) * e,
    fov: from.fov + (to.fov - from.fov) * e,
  };
}
