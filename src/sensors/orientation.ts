/**
 * Turns the browser's device-orientation events into "which way is the
 * screen facing in the sky", as a rotation matrix from screen coordinates to
 * the local ENU frame (x = East, y = North, z = Up).
 *
 * The maths, step by step (see docs/ORIENTATION.md for diagrams):
 *
 * 1. The W3C spec defines alpha, beta, gamma as intrinsic Z-X'-Y'' Tait–Bryan
 *    angles, so the device-to-Earth rotation is R = Rz(α) · Rx(β) · Ry(γ).
 *    When α is "absolute", Earth's frame is East-North-Up with α measured from
 *    magnetic north.
 * 2. If the screen is rotated (landscape), the screen axes are the device
 *    axes turned about z by the screen angle θ: R_screen = R · Rz(−θ).
 * 3. The compass gives magnetic north; the sky is laid out against true
 *    north. Rotating about Up by the magnetic declination δ corrects that:
 *    R_true = Rz(−δ) · R_screen. The same step applies any manual alignment
 *    the user makes by dragging.
 *
 * On iOS, alpha is relative to an arbitrary start heading; Safari instead
 * exposes `webkitCompassHeading`. We learn the offset between the two with a
 * circular moving average, which keeps the gyro's smoothness and the
 * compass's absolute reference.
 */
import { type Quat, mat3FromQuat, quatAngle, quatFromMat3, quatSlerp } from '../math/quat';
import { DEG, type Mat3, RAD, mulMat, rotationX, rotationY, rotationZ, wrap360 } from '../math/vec3';

/** Device-to-ENU rotation from W3C Euler angles (degrees). */
export function deviceRotationMatrix(alpha: number, beta: number, gamma: number): Mat3 {
  return mulMat(mulMat(rotationZ(alpha * DEG), rotationX(beta * DEG)), rotationY(gamma * DEG));
}

/** Accounts for the screen being rotated relative to the device's natural orientation. */
export function applyScreenOrientation(deviceToWorld: Readonly<Mat3>, screenAngleDeg: number): Mat3 {
  return mulMat(deviceToWorld, rotationZ(-screenAngleDeg * DEG));
}

/** Rotates the whole frame about Up so that headings increase by `deg` (clockwise from above). */
export function applyHeadingCorrection(m: Readonly<Mat3>, deg: number): Mat3 {
  return mulMat(rotationZ(-deg * DEG), m);
}

/**
 * Converts Safari's compass heading (clockwise from north) into the W3C
 * alpha convention (counter-clockwise), the offset we need to add to the
 * relative alpha to make it absolute.
 */
export function compassAlphaOffset(compassHeadingDeg: number, relativeAlphaDeg: number): number {
  return wrap360(360 - compassHeadingDeg - relativeAlphaDeg);
}

/** Exponential moving average for angles, done on the unit circle so 359° and 1° average to 0°. */
export class CircularAverage {
  private x = 0;
  private y = 0;
  private primed = false;

  constructor(private readonly weight: number) {}

  push(deg: number): number {
    const cx = Math.cos(deg * DEG);
    const cy = Math.sin(deg * DEG);
    if (!this.primed) {
      this.x = cx;
      this.y = cy;
      this.primed = true;
    } else {
      this.x += (cx - this.x) * this.weight;
      this.y += (cy - this.y) * this.weight;
    }
    return this.value;
  }

  get value(): number {
    return wrap360(Math.atan2(this.y, this.x) * RAD);
  }

  get ready(): boolean {
    return this.primed;
  }
}

export type OrientationStatus = 'idle' | 'starting' | 'active' | 'denied' | 'unsupported' | 'no-data';

export interface OrientationReading {
  /** Screen-to-true-ENU rotation (columns: screen right, screen up, out of the screen). */
  readonly matrix: Mat3;
  /** True if north is known from a compass, false if it is only relative. */
  readonly absolute: boolean;
  /** Compass accuracy in degrees when the platform reports it. */
  readonly accuracyDeg: number | null;
}

interface WebkitOrientationEvent extends DeviceOrientationEvent {
  readonly webkitCompassHeading?: number;
  readonly webkitCompassAccuracy?: number;
}

interface PermissionCapableOrientationEvent {
  requestPermission?: () => Promise<'granted' | 'denied' | 'prompt'>;
}

function currentScreenAngle(): number {
  // Older iOS Safari has no screen.orientation, only window.orientation.
  const angle = (screen as Partial<Screen>).orientation?.angle;
  if (typeof angle === 'number') return angle;
  const legacy = (window as unknown as { orientation?: number }).orientation;
  return typeof legacy === 'number' ? legacy : 0;
}

/**
 * Listens to device orientation and serves a smoothed reading on demand.
 * Smoothing happens in quaternion space with a time constant, so it is
 * frame-rate independent.
 */
export class OrientationSensor {
  status: OrientationStatus = 'idle';

  /** Magnetic declination to add, degrees east. */
  declinationDeg = 0;
  /** User's manual alignment, degrees, added on top of the declination. */
  manualOffsetDeg = 0;

  private target: Quat | null = null;
  private smoothed: Quat | null = null;
  private lastSmoothTime = 0;
  private absolute = false;
  private accuracy: number | null = null;
  private readonly iosOffset = new CircularAverage(0.04);
  private readonly listeners: (() => void)[] = [];
  private noDataTimer: ReturnType<typeof setTimeout> | undefined;

  /** Time constant of the smoothing filter in ms. Lower is snappier. */
  constructor(private readonly smoothingMs = 70) {}

  static isSupported(): boolean {
    return typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;
  }

  /**
   * Must be called from a user gesture (a tap) so that iOS can show its
   * permission prompt. Resolves with the resulting status.
   */
  async start(onStatus?: (s: OrientationStatus) => void): Promise<OrientationStatus> {
    const set = (s: OrientationStatus): OrientationStatus => {
      this.status = s;
      onStatus?.(s);
      return s;
    };
    if (!OrientationSensor.isSupported()) return set('unsupported');
    set('starting');

    const ctor = window.DeviceOrientationEvent as unknown as PermissionCapableOrientationEvent;
    if (typeof ctor.requestPermission === 'function') {
      try {
        if ((await ctor.requestPermission()) !== 'granted') return set('denied');
      } catch {
        return set('denied');
      }
    }

    // Prefer the absolute event (Chrome on Android); fall back to the
    // standard one, which is absolute on Firefox and relative on iOS.
    const absoluteSupported = 'ondeviceorientationabsolute' in window;
    const eventName = absoluteSupported ? 'deviceorientationabsolute' : 'deviceorientation';
    const handler = (e: Event): void => {
      this.handle(e as WebkitOrientationEvent, absoluteSupported);
      if (this.status !== 'active' && this.target) set('active');
    };
    window.addEventListener(eventName, handler);
    this.listeners.push(() => {
      window.removeEventListener(eventName, handler);
    });

    // Desktop browsers expose the API but never deliver real readings, and a
    // sandboxed frame may silently block them. Detect that and report it.
    return new Promise((resolve) => {
      this.noDataTimer = setTimeout(() => {
        resolve(this.target ? set('active') : set('no-data'));
      }, 1800);
      const check = setInterval(() => {
        if (this.target) {
          clearInterval(check);
          clearTimeout(this.noDataTimer);
          resolve(set('active'));
        }
      }, 50);
      this.listeners.push(() => {
        clearInterval(check);
      });
    });
  }

  stop(): void {
    clearTimeout(this.noDataTimer);
    for (const off of this.listeners.splice(0)) off();
    this.target = null;
    this.smoothed = null;
    this.status = 'idle';
  }

  private handle(e: WebkitOrientationEvent, fromAbsoluteEvent: boolean): void {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    let alpha = e.alpha;
    let absolute = fromAbsoluteEvent || e.absolute;

    if (typeof e.webkitCompassHeading === 'number' && e.webkitCompassHeading >= 0) {
      // iOS: learn the offset between relative alpha and the compass.
      const offset = this.iosOffset.push(compassAlphaOffset(e.webkitCompassHeading, e.alpha));
      alpha = e.alpha + offset;
      absolute = true;
      this.accuracy =
        typeof e.webkitCompassAccuracy === 'number' && e.webkitCompassAccuracy >= 0
          ? e.webkitCompassAccuracy
          : null;
    }

    this.absolute = absolute;
    const m = applyScreenOrientation(deviceRotationMatrix(alpha, e.beta, e.gamma), currentScreenAngle());
    this.target = quatFromMat3(m);
  }

  /** The smoothed reading at time `now` (ms), or null before the first event. */
  read(now: number = performance.now()): OrientationReading | null {
    if (!this.target) return null;
    if (!this.smoothed) {
      this.smoothed = this.target;
    } else {
      const dt = Math.max(0, now - this.lastSmoothTime);
      // Fast turns get less smoothing so the view does not lag behind the hand.
      const jump = quatAngle(this.smoothed, this.target);
      const tau = jump > 0.35 ? this.smoothingMs / 3 : this.smoothingMs;
      this.smoothed = quatSlerp(this.smoothed, this.target, 1 - Math.exp(-dt / tau));
    }
    this.lastSmoothTime = now;
    const heading = (this.absolute ? this.declinationDeg : 0) + this.manualOffsetDeg;
    return {
      matrix: applyHeadingCorrection(mat3FromQuat(this.smoothed), heading),
      absolute: this.absolute,
      accuracyDeg: this.accuracy,
    };
  }
}
