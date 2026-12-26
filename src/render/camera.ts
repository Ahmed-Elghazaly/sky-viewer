/**
 * A virtual camera looking out from the observer at the sky dome.
 *
 * The camera is defined by three orthonormal ENU vectors: `right`, `up` and
 * `forward` (the direction you are looking). Two projections are offered:
 *
 * - `perspective` (gnomonic / rectilinear): what a real phone camera does,
 *   so in sensor mode the overlay lines up with the real sky. Straight lines
 *   in space stay straight; distortion grows quickly beyond ~100° FOV.
 * - `stereographic`: conformal (shapes are preserved locally) and well
 *   behaved at very wide fields of view, so it is used for the drag-around
 *   explore mode, as planetarium software does.
 */
import { DEG, type Mat3, type Vec3, clamp, cross, normalize } from '../math/vec3';
import { horizontalToVector } from '../astro/coordinates';

export type Projection = 'perspective' | 'stereographic';

export interface ScreenPoint {
  x: number;
  y: number;
  /** Cosine of the angle from the view centre; >0 means in front of the camera. */
  depth: number;
}

export type GroundRegion =
  | { readonly kind: 'none' }
  | { readonly kind: 'all' }
  /** Ground is where a·x + b·y + c < 0 (screen pixels). */
  | { readonly kind: 'halfplane'; readonly a: number; readonly b: number; readonly c: number }
  /** Ground is inside (or outside) a circle in screen pixels. */
  | {
      readonly kind: 'circle';
      readonly cx: number;
      readonly cy: number;
      readonly r: number;
      readonly inside: boolean;
    };

export class Camera {
  width = 1;
  height = 1;
  fovDeg = 70;
  projection: Projection = 'stereographic';

  right: Vec3 = [1, 0, 0];
  up: Vec3 = [0, 0, 1];
  forward: Vec3 = [0, 1, 0];

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
  }

  /** Field of view across the shorter screen dimension. */
  setFov(deg: number): void {
    this.fovDeg = clamp(deg, 5, this.projection === 'perspective' ? 110 : 150);
  }

  /** Points the camera at an azimuth/altitude, with the horizon level. */
  lookAt(az: number, alt: number): void {
    const fwd = horizontalToVector(az, clamp(alt, -89.9, 89.9));
    const right = normalize(cross(fwd, [0, 0, 1]));
    this.forward = fwd;
    this.right = right;
    this.up = cross(right, fwd);
  }

  /**
   * Uses a screen-to-ENU rotation from the orientation sensor. The back
   * camera looks out of the back of the phone, i.e. along −z of the screen.
   */
  setFromScreenMatrix(m: Readonly<Mat3>): void {
    this.right = [m[0], m[3], m[6]];
    this.up = [m[1], m[4], m[7]];
    this.forward = [-m[2], -m[5], -m[8]];
  }

  /** Focal length in pixels for the current projection and FOV. */
  get focal(): number {
    const half = Math.min(this.width, this.height) / 2;
    const f = (this.fovDeg / 2) * DEG;
    return this.projection === 'perspective' ? half / Math.tan(f) : half / (2 * Math.tan(f / 2));
  }

  /** Degrees per pixel at the centre of the view. */
  get degreesPerPixel(): number {
    return this.fovDeg / Math.min(this.width, this.height);
  }

  /**
   * Projects an ENU direction into `out`. Returns false when the point is
   * behind the camera (or too close to the antipode for stereographic).
   * Hot path: takes components rather than a tuple to avoid allocation.
   */
  project(x: number, y: number, z: number, out: ScreenPoint): boolean {
    const r = this.right;
    const u = this.up;
    const f = this.forward;
    const cx = r[0] * x + r[1] * y + r[2] * z;
    const cy = u[0] * x + u[1] * y + u[2] * z;
    const cz = f[0] * x + f[1] * y + f[2] * z;
    out.depth = cz;
    let k: number;
    if (this.projection === 'perspective') {
      if (cz < 1e-3) return false;
      k = this.focal / cz;
    } else {
      if (cz < -0.95) return false;
      k = (2 * this.focal) / (1 + cz);
    }
    out.x = this.width / 2 + cx * k;
    out.y = this.height / 2 - cy * k;
    return true;
  }

  /** The ENU direction under a screen pixel. */
  unproject(sx: number, sy: number): Vec3 {
    const f = this.focal;
    const px = (sx - this.width / 2) / f;
    const py = -(sy - this.height / 2) / f;
    let c: Vec3;
    if (this.projection === 'perspective') {
      c = normalize([px, py, 1]);
    } else {
      // Inverse stereographic with the 2f scale used in project().
      const a = px / 2;
      const b = py / 2;
      const rho2 = a * a + b * b;
      c = [(2 * a) / (1 + rho2), (2 * b) / (1 + rho2), (1 - rho2) / (1 + rho2)];
    }
    const r = this.right;
    const u = this.up;
    const w = this.forward;
    return [
      r[0] * c[0] + u[0] * c[1] + w[0] * c[2],
      r[1] * c[0] + u[1] * c[1] + w[1] * c[2],
      r[2] * c[0] + u[2] * c[1] + w[2] * c[2],
    ];
  }

  /**
   * The part of the screen that shows the ground (below the horizon).
   *
   * The horizon is a great circle whose plane contains the observer, so
   * under the perspective projection it is a straight line and the ground
   * is a half-plane; under the stereographic projection it is a circle (or
   * a line). Both follow from the sign of n·d, where n is the zenith in
   * camera coordinates and d is the ray through a pixel.
   */
  groundRegion(): GroundRegion {
    const nx = this.right[2];
    const ny = this.up[2];
    const nz = this.forward[2];
    const f = this.focal;
    const w2 = this.width / 2;
    const h2 = this.height / 2;
    if (this.projection === 'perspective') {
      // d ∝ ((sx−w2)/f, −(sy−h2)/f, 1); ground where n·d < 0.
      const a = nx / f;
      const b = -ny / f;
      const c = nz - a * w2 - b * h2;
      if (Math.abs(a) < 1e-12 && Math.abs(b) < 1e-12) return c < 0 ? { kind: 'all' } : { kind: 'none' };
      return { kind: 'halfplane', a, b, c };
    }
    // Stereographic: with p = pixel offset / 2f, n·d < 0 ⇔ 2nx·px + 2ny·py + nz(1 − |p|²) < 0.
    const s = 2 * f;
    if (Math.abs(nz) < 1e-6) {
      // Degenerate circle: a straight line through the centre.
      return { kind: 'halfplane', a: nx / s, b: -ny / s, c: -(nx / s) * w2 + (ny / s) * h2 };
    }
    const cxN = nx / nz;
    const cyN = ny / nz;
    const r = Math.sqrt(cxN * cxN + cyN * cyN + 1) * s;
    return {
      kind: 'circle',
      cx: w2 + cxN * s,
      cy: h2 - cyN * s,
      r,
      // nz > 0 (looking above the horizon): ground lies outside the circle.
      inside: nz < 0,
    };
  }
}

/** True if a screen pixel lies in the ground region (used by tests and picking). */
export function isGroundPixel(region: GroundRegion, x: number, y: number): boolean {
  switch (region.kind) {
    case 'none':
      return false;
    case 'all':
      return true;
    case 'halfplane':
      return region.a * x + region.b * y + region.c < 0;
    case 'circle': {
      const d = Math.hypot(x - region.cx, y - region.cy);
      return region.inside ? d < region.r : d > region.r;
    }
  }
}
