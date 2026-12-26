/**
 * Draws the sky on a 2-D canvas, back to front:
 *
 *   sky gradient → Milky Way → grid → constellation lines → stars →
 *   Sun, Moon, planets → satellites (+ trail of the selected one) →
 *   ground and horizon → labels → selection marker or off-screen pointer.
 *
 * Canvas 2D (rather than WebGL) is plenty for ~5,000 stars, keeps the code
 * approachable, and works everywhere. The hot loops avoid allocation:
 * catalog vectors live in Float32Arrays and are rotated with one combined
 * matrix per frame.
 */
import { applyRefraction, compassPoint, horizontalToVector } from '../astro/coordinates';
import type { BodyState, SolarSystemBodyId } from '../astro/bodies';
import type { SatelliteVisibility } from '../astro/satellites';
import type { SkyCatalog } from '../data/catalog';
import { DEG, type Mat3, type Vec3, clamp, dot, normalize } from '../math/vec3';
import { Camera, type ScreenPoint } from './camera';
import { type RGB, bvToRgb, limitingMagnitude, rgba, skyBrightness, skyColors, toNight } from './colors';

export interface Layers {
  constellations: boolean;
  grid: boolean;
  milkyWay: boolean;
  satellites: boolean;
  labels: boolean;
}

export interface RenderBody extends BodyState {
  readonly direction: Vec3;
}

export interface RenderSatellite {
  readonly key: string;
  readonly name: string;
  readonly isStation: boolean;
  readonly direction: Vec3 | null;
  readonly visibility: SatelliteVisibility;
}

export interface SceneFrame {
  readonly eqToEnu: Mat3;
  readonly sunAlt: number;
  readonly bodies: readonly RenderBody[];
  readonly satellites: readonly RenderSatellite[];
  /** Path of the selected satellite: directions with their offset from now in seconds. */
  readonly trail: readonly { direction: Vec3; dtSeconds: number }[];
  readonly selectedKey: string | null;
  readonly hoverEnabled: boolean;
  readonly layers: Layers;
  readonly night: boolean;
  /** Transparent background so a live camera feed shows through. */
  readonly overCamera: boolean;
}

export interface Pickable {
  readonly key: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly r: number;
  /** Lower wins ties when two objects overlap. */
  readonly priority: number;
}

export interface RenderResult {
  readonly pickables: readonly Pickable[];
  /** Object nearest the screen centre (for "point to identify"), if any. */
  readonly hovered: Pickable | null;
}

const BODY_COLORS: Record<SolarSystemBodyId, RGB> = {
  Sun: [255, 236, 190],
  Moon: [236, 236, 228],
  Mercury: [205, 190, 170],
  Venus: [255, 246, 220],
  Mars: [255, 138, 92],
  Jupiter: [246, 222, 186],
  Saturn: [236, 214, 160],
  Uranus: [170, 226, 232],
  Neptune: [140, 170, 255],
};

const ACCENT: RGB = [255, 112, 92];
const SAT_COLORS: Record<SatelliteVisibility, RGB> = {
  visible: [240, 252, 255],
  sunlit: [150, 214, 255],
  eclipsed: [112, 126, 160],
  below: [90, 96, 120],
};

const STAR_BUCKETS = [-0.3, 0.0, 0.3, 0.6, 0.9, 1.2, 1.6];

interface StarLabel {
  readonly x: number;
  readonly y: number;
  readonly name: string;
  readonly mag: number;
}

export class SkyRenderer {
  readonly camera = new Camera();
  private readonly ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private sprites = new Map<string, HTMLCanvasElement>();
  private spriteMode: 'day' | 'night' | null = null;
  private readonly p: ScreenPoint = { x: 0, y: 0, depth: 0 };
  private readonly q: ScreenPoint = { x: 0, y: 0, depth: 0 };
  private labelBoxes: [number, number, number, number][] = [];
  private night = false;
  /** Scratch vector reused in the star loop to avoid per-star allocation. */
  private readonly scratch: Vec3 = [0, 0, 0];
  /** Per-star index into STAR_BUCKETS, computed once per catalog. */
  private starBuckets = new Uint8Array(0);
  private fontFamily = 'Inter, system-ui, sans-serif';

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private catalog: SkyCatalog | null = null,
  ) {
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
    if (catalog) this.setCatalog(catalog);
  }

  setCatalog(catalog: SkyCatalog): void {
    this.catalog = catalog;
    this.starBuckets = new Uint8Array(catalog.starCount);
    for (let i = 0; i < catalog.starCount; i++) {
      const bv = catalog.starColors[i] ?? 0.6;
      let best = 0;
      STAR_BUCKETS.forEach((b, j) => {
        if (Math.abs(b - bv) < Math.abs((STAR_BUCKETS[best] ?? 0) - bv)) best = j;
      });
      this.starBuckets[i] = best;
    }
  }

  /** Matches the backing store to the CSS size and device pixel ratio. */
  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    this.dpr = Math.min(dpr, 2.5); // beyond ~2.5× the extra pixels cost more than they show
    this.canvas.width = Math.round(cssWidth * this.dpr);
    this.canvas.height = Math.round(cssHeight * this.dpr);
    this.camera.resize(cssWidth, cssHeight);
  }

  private tone(c: RGB): RGB {
    return this.night ? toNight(c) : c;
  }

  private color(c: RGB, a = 1): string {
    return rgba(this.tone(c), a);
  }

  /** Soft round sprites, pre-rendered once per colour so stars are a cheap drawImage. */
  private sprite(key: string, c: RGB): HTMLCanvasElement {
    let s = this.sprites.get(key);
    if (!s) {
      s = document.createElement('canvas');
      s.width = s.height = 64;
      const g = s.getContext('2d');
      if (g) {
        const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
        const t = this.tone(c);
        grad.addColorStop(0, rgba([255, 255, 255], 1));
        grad.addColorStop(0.18, rgba(t, 0.95));
        grad.addColorStop(0.45, rgba(t, 0.28));
        grad.addColorStop(1, rgba(t, 0));
        g.fillStyle = grad;
        g.fillRect(0, 0, 64, 64);
      }
      this.sprites.set(key, s);
    }
    return s;
  }

  private ensureSprites(night: boolean): void {
    const mode = night ? 'night' : 'day';
    if (this.spriteMode !== mode) {
      this.sprites.clear();
      this.spriteMode = mode;
    }
  }

  render(frame: SceneFrame): RenderResult {
    const { ctx, camera } = this;
    this.night = frame.night;
    this.ensureSprites(frame.night);
    this.labelBoxes = [];
    const pickables: Pickable[] = [];
    const w = camera.width;
    const h = camera.height;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const brightness = skyBrightness(frame.sunAlt);
    if (!frame.overCamera) this.drawSkyBackground(frame.sunAlt);
    if (frame.layers.milkyWay) this.drawMilkyWay(frame.eqToEnu, brightness);
    if (frame.layers.grid) this.drawGrid();
    if (frame.layers.constellations) this.drawConstellations(frame.eqToEnu, brightness);
    // Stars draw first but label last, so planet and satellite labels win any overlap.
    const starLabels = this.drawStars(frame.eqToEnu, brightness, pickables);
    this.drawBodies(frame, pickables);
    if (frame.layers.satellites) this.drawSatellites(frame, pickables);
    if (frame.layers.labels) {
      this.drawStarLabels(starLabels, brightness);
      if (frame.layers.constellations) this.drawConstellationLabels(frame.eqToEnu, brightness);
    }
    this.drawGround(frame.overCamera);

    const hovered = frame.hoverEnabled ? this.findHovered(pickables) : null;
    const selected = frame.selectedKey ? (pickables.find((p) => p.key === frame.selectedKey) ?? null) : null;
    if (selected) this.drawSelection(selected, true);
    if (hovered && hovered.key !== frame.selectedKey) this.drawSelection(hovered, false);
    if (frame.selectedKey && !selected) this.drawOffscreenPointer(frame);
    return { pickables, hovered };
  }

  // ── Background ────────────────────────────────────────────────────────────

  private drawSkyBackground(sunAlt: number): void {
    const { ctx, camera } = this;
    const { zenith, horizon } = skyColors(sunAlt);
    const w = camera.width;
    const h = camera.height;
    // A vertical-in-the-world gradient: find where the horizon and a point
    // 35° above it land on screen, below the view direction.
    const fwd = camera.forward;
    const az = Math.atan2(fwd[0], fwd[1]) / DEG;
    const a = this.p;
    const b = this.q;
    const okA = camera.project(...horizontalToVector(az, 0), a);
    const okB = camera.project(...horizontalToVector(az, 35), b);
    if (okA && okB && Math.hypot(b.x - a.x, b.y - a.y) > 1) {
      const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
      grad.addColorStop(0, this.color(horizon));
      grad.addColorStop(1, this.color(zenith));
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = this.color(fwd[2] > 0 ? zenith : horizon);
    }
    ctx.fillRect(0, 0, w, h);
  }

  private drawMilkyWay(m: Readonly<Mat3>, brightness: number): void {
    const cat = this.catalog;
    if (!cat) return;
    const fade = 1 - brightness;
    if (fade < 0.05) return;
    const { ctx, camera } = this;
    const v = cat.milkyWayVectors;
    const sprite = this.sprite('mw', [196, 210, 255]);
    // Each sample covers ~1.5° (jittered at build time); sprites ~5° across
    // overlap generously so the samples merge into one soft glow. Both
    // projections map one radian at the view centre to `focal` pixels.
    const size = 5 * DEG * camera.focal;
    const p = this.p;
    for (let i = 0, n = cat.milkyWayLevels.length; i < n; i++) {
      const x = v[i * 3] ?? 0;
      const y = v[i * 3 + 1] ?? 0;
      const z = v[i * 3 + 2] ?? 0;
      const ex = m[0] * x + m[1] * y + m[2] * z;
      const ey = m[3] * x + m[4] * y + m[5] * z;
      const ez = m[6] * x + m[7] * y + m[8] * z;
      if (ez < -0.05 || !camera.project(ex, ey, ez, p)) continue;
      if (p.x < -size || p.y < -size || p.x > camera.width + size || p.y > camera.height + size) continue;
      const level = cat.milkyWayLevels[i] ?? 1;
      ctx.globalAlpha = (0.016 + level * 0.012) * fade;
      ctx.drawImage(sprite, p.x - size / 2, p.y - size / 2, size, size);
    }
    ctx.globalAlpha = 1;
  }

  /** Draws a polyline of ENU directions, breaking it where it leaves the view. */
  private strokePath(points: readonly Vec3[]): void {
    const { ctx, camera } = this;
    const p = this.p;
    let drawing = false;
    let lastX = 0;
    let lastY = 0;
    const maxJump = Math.max(camera.width, camera.height);
    ctx.beginPath();
    for (const v of points) {
      if (!camera.project(v[0], v[1], v[2], p)) {
        drawing = false;
        continue;
      }
      if (drawing && Math.hypot(p.x - lastX, p.y - lastY) < maxJump) ctx.lineTo(p.x, p.y);
      else ctx.moveTo(p.x, p.y);
      drawing = true;
      lastX = p.x;
      lastY = p.y;
    }
    ctx.stroke();
  }

  private drawGrid(): void {
    const { ctx } = this;
    ctx.strokeStyle = this.color([150, 170, 230], 0.16);
    ctx.lineWidth = 1;
    for (const alt of [15, 30, 45, 60, 75]) {
      const pts: Vec3[] = [];
      for (let az = 0; az <= 360; az += 3) pts.push(horizontalToVector(az, alt));
      this.strokePath(pts);
    }
    for (let az = 0; az < 360; az += 30) {
      const pts: Vec3[] = [];
      for (let alt = 0; alt <= 88; alt += 3) pts.push(horizontalToVector(az, alt));
      this.strokePath(pts);
    }
  }

  private drawConstellations(m: Readonly<Mat3>, brightness: number): void {
    const cat = this.catalog;
    if (!cat) return;
    const { ctx, camera } = this;
    const alpha = 0.34 * (1 - brightness * 0.6);
    ctx.strokeStyle = this.color([140, 170, 255], alpha);
    ctx.lineWidth = 1;
    const p = this.p;
    const q = this.q;
    ctx.beginPath();
    for (const strip of cat.lineStrips) {
      let prevOk = false;
      for (let i = 0; i < strip.length; i += 3) {
        const x = strip[i] ?? 0;
        const y = strip[i + 1] ?? 0;
        const z = strip[i + 2] ?? 0;
        const ok = camera.project(
          m[0] * x + m[1] * y + m[2] * z,
          m[3] * x + m[4] * y + m[5] * z,
          m[6] * x + m[7] * y + m[8] * z,
          p,
        );
        if (ok && prevOk) {
          // Shorten each segment slightly so lines do not touch the stars.
          const dx = p.x - q.x;
          const dy = p.y - q.y;
          const len = Math.hypot(dx, dy);
          if (len > 10 && len < camera.width * 1.5) {
            const k = 4 / len;
            ctx.moveTo(q.x + dx * k, q.y + dy * k);
            ctx.lineTo(p.x - dx * k, p.y - dy * k);
          }
        }
        prevOk = ok;
        q.x = p.x;
        q.y = p.y;
      }
    }
    ctx.stroke();
  }

  private drawConstellationLabels(m: Readonly<Mat3>, brightness: number): void {
    const cat = this.catalog;
    const { ctx, camera } = this;
    if (!cat || camera.fovDeg > 130) return;
    const p = this.p;
    ctx.font = `500 13px ${this.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const c of cat.constellations) {
      const [x = 0, y = 0, z = 0] = c.vector;
      const ez = m[6] * x + m[7] * y + m[8] * z;
      if (ez < 0.02) continue;
      if (!camera.project(m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, ez, p)) continue;
      if (!this.onScreen(p.x, p.y, 0)) continue;
      const text = c.name;
      if (this.claimLabel(p.x, p.y, ctx.measureText(text).width, 16)) {
        ctx.fillStyle = this.color([150, 175, 255], 0.55 * (1 - brightness * 0.5));
        ctx.fillText(text, p.x, p.y);
      }
    }
  }

  /** Draws the stars and returns the named ones that are on screen, for labelling. */
  private drawStars(m: Readonly<Mat3>, brightness: number, pickables: Pickable[]): StarLabel[] {
    const cat = this.catalog;
    if (!cat) return [];
    const { ctx, camera } = this;
    const limit = limitingMagnitude(brightness, camera.fovDeg);
    const zoom = clamp(70 / camera.fovDeg, 0.7, 2.2);
    const v = cat.starVectors;
    const p = this.p;
    const visibleFloor = 0.28; // keep stars faintly visible by day: the app is for finding things
    const named: StarLabel[] = [];
    const sprites = STAR_BUCKETS.map((b) => this.sprite(`star${b}`, bvToRgb(b)));
    const e = this.scratch;

    for (let i = 0; i < cat.starCount; i++) {
      const mag = cat.starMagnitudes[i] ?? 6;
      if (mag > limit) break; // catalog is sorted brightest first
      const x = v[i * 3] ?? 0;
      const y = v[i * 3 + 1] ?? 0;
      const z = v[i * 3 + 2] ?? 0;
      e[0] = m[0] * x + m[1] * y + m[2] * z;
      e[1] = m[3] * x + m[4] * y + m[5] * z;
      e[2] = m[6] * x + m[7] * y + m[8] * z;
      if (e[2] < -0.03) continue; // below the horizon
      applyRefraction(e);
      if (!camera.project(e[0], e[1], e[2], p)) continue;
      if (!this.onScreen(p.x, p.y, 8)) continue;

      // Size and opacity follow magnitude (a logarithmic brightness scale).
      const r = clamp((4.6 - mag) * 0.62 + 0.9, 0.9, 6.5) * zoom;
      const alpha = clamp((limit - mag) / 1.6, 0.2, 1) * Math.max(1 - brightness * 0.8, visibleFloor);
      const sprite = sprites[this.starBuckets[i] ?? 0];
      if (!sprite) continue;
      const size = r * 4.2;
      ctx.globalAlpha = alpha;
      ctx.drawImage(sprite, p.x - size / 2, p.y - size / 2, size, size);

      const name = cat.starNames.get(i);
      if (name) {
        named.push({ x: p.x, y: p.y, name, mag });
        pickables.push({ key: `star:${i}`, label: name, x: p.x, y: p.y, r: Math.max(r, 4), priority: 3 });
      }
    }
    ctx.globalAlpha = 1;
    return named;
  }

  private drawStarLabels(named: readonly StarLabel[], brightness: number): void {
    const { ctx, camera } = this;
    ctx.font = `400 13px ${this.fontFamily}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const maxLabelMag = camera.fovDeg < 40 ? 3 : camera.fovDeg < 80 ? 1.6 : 1.0;
    for (const s of named) {
      if (s.mag > maxLabelMag) continue;
      const tw = ctx.measureText(s.name).width;
      if (this.claimLabel(s.x + 8 + tw / 2, s.y, tw, 15)) {
        ctx.fillStyle = this.color([214, 222, 245], 0.7 * Math.max(1 - brightness * 0.6, 0.4));
        ctx.fillText(s.name, s.x + 8, s.y);
      }
    }
  }

  // ── Solar system ──────────────────────────────────────────────────────────

  private drawBodies(frame: SceneFrame, pickables: Pickable[]): void {
    const { ctx, camera } = this;
    const p = this.p;
    const sun = frame.bodies.find((b) => b.id === 'Sun');
    // Brightest first so faint planets' labels yield to the Moon's.
    const ordered = [...frame.bodies].sort((a, b) => a.magnitude - b.magnitude);
    for (const body of ordered) {
      const d = body.direction;
      if (!camera.project(d[0], d[1], d[2], p) || !this.onScreen(p.x, p.y, 60)) continue;
      const realR = (body.diameterDeg / 2) * DEG * camera.focal;
      const color = BODY_COLORS[body.id];
      let r: number;
      if (body.id === 'Sun') {
        r = Math.max(realR, 9);
        const glow = ctx.createRadialGradient(p.x, p.y, r * 0.5, p.x, p.y, r * 7);
        glow.addColorStop(0, this.color([255, 240, 200], 0.65));
        glow.addColorStop(1, this.color([255, 200, 150], 0));
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = this.color(color);
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (body.id === 'Moon') {
        r = Math.max(realR, 11);
        this.drawMoon(p.x, p.y, r, body, sun);
      } else {
        r = clamp(3.6 - body.magnitude * 0.45, 2.2, 5.5);
        const sprite = this.sprite(`body${body.id}`, color);
        ctx.drawImage(sprite, p.x - r * 2.6, p.y - r * 2.6, r * 5.2, r * 5.2);
        ctx.fillStyle = this.color(color);
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 0.75, 0, Math.PI * 2);
        ctx.fill();
        if (body.id === 'Saturn') {
          ctx.strokeStyle = this.color(color, 0.85);
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, r * 1.9, r * 0.6, -0.35, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      const key = `body:${body.id}`;
      pickables.push({ key, label: body.id, x: p.x, y: p.y, r: Math.max(r, 6), priority: 1 });
      if (frame.layers.labels || key === frame.selectedKey) {
        this.drawLabel(body.id, p.x, p.y, r, color, 15, 600, key === frame.selectedKey);
      }
    }
  }

  /** The Moon with its real phase, the bright limb turned towards the Sun. */
  private drawMoon(x: number, y: number, r: number, moon: RenderBody, sun: RenderBody | undefined): void {
    const { ctx, camera } = this;
    let angle = 0;
    if (sun) {
      // Direction towards the Sun along the sky at the Moon's position,
      // projected to the screen to get the bright limb's orientation.
      const m = moon.direction;
      const s = sun.direction;
      const t = normalize([s[0] - dot(s, m) * m[0], s[1] - dot(s, m) * m[1], s[2] - dot(s, m) * m[2]]);
      const q = this.q;
      if (camera.project(m[0] + t[0] * 0.01, m[1] + t[1] * 0.01, m[2] + t[2] * 0.01, q)) {
        angle = Math.atan2(q.y - y, q.x - x);
      }
    }
    const k = clamp(moon.phaseFraction, 0, 1);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    // Earthshine: the unlit part glows faintly.
    ctx.fillStyle = this.color([70, 78, 104], 0.55);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    // Lit part: the sunward semicircle plus or minus half an ellipse.
    const rx = r * Math.abs(2 * k - 1);
    ctx.fillStyle = this.color([244, 242, 232]);
    ctx.beginPath();
    ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2, false);
    if (k >= 0.5) ctx.ellipse(0, 0, rx, r, 0, Math.PI / 2, (3 * Math.PI) / 2, false);
    else ctx.ellipse(0, 0, rx, r, 0, Math.PI / 2, -Math.PI / 2, true);
    ctx.fill();
    ctx.restore();
    // A soft halo.
    const halo = ctx.createRadialGradient(x, y, r, x, y, r * 3.2);
    halo.addColorStop(0, this.color([220, 226, 255], 0.18 * k));
    halo.addColorStop(1, this.color([220, 226, 255], 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(x, y, r * 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // ── Satellites ────────────────────────────────────────────────────────────

  private drawSatellites(frame: SceneFrame, pickables: Pickable[]): void {
    const { ctx, camera } = this;
    const p = this.p;
    if (frame.trail.length > 1) this.drawTrail(frame.trail);

    for (const sat of frame.satellites) {
      const d = sat.direction;
      if (!d || d[2] < -0.02) continue;
      if (!camera.project(d[0], d[1], d[2], p) || !this.onScreen(p.x, p.y, 20)) continue;
      const selected = sat.key === frame.selectedKey;
      const color = sat.isStation && sat.visibility !== 'eclipsed' ? ACCENT : SAT_COLORS[sat.visibility];
      const r = sat.isStation ? 4.2 : sat.visibility === 'visible' ? 2.8 : 2.2;
      if (sat.visibility === 'visible' || sat.isStation) {
        const sprite = this.sprite(`sat${sat.isStation ? 'st' : sat.visibility}`, color);
        ctx.drawImage(sprite, p.x - r * 3, p.y - r * 3, r * 6, r * 6);
      }
      ctx.fillStyle = this.color(color);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      if (sat.isStation) {
        ctx.strokeStyle = this.color(color, 0.8);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 4, 0, Math.PI * 2);
        ctx.stroke();
      }
      pickables.push({
        key: sat.key,
        label: sat.name,
        x: p.x,
        y: p.y,
        r: r + 2,
        priority: sat.isStation ? 0 : 2,
      });
      if (selected || (frame.layers.labels && (sat.isStation || sat.visibility === 'visible'))) {
        this.drawLabel(
          prettySatName(sat.name),
          p.x,
          p.y,
          r + 3,
          color,
          13,
          sat.isStation ? 600 : 500,
          selected,
        );
      }
    }
  }

  private drawTrail(trail: SceneFrame['trail']): void {
    const { ctx, camera } = this;
    const p = this.p;
    const past = trail.filter((t) => t.dtSeconds <= 0).map((t) => t.direction);
    const future = trail.filter((t) => t.dtSeconds >= 0).map((t) => t.direction);
    ctx.lineWidth = 2;
    ctx.strokeStyle = this.color(ACCENT, 0.35);
    ctx.setLineDash([]);
    this.strokePath(past);
    ctx.strokeStyle = this.color(ACCENT, 0.85);
    ctx.setLineDash([6, 6]);
    this.strokePath(future);
    ctx.setLineDash([]);
    // Minute ticks along the future path, so you can see where it will be when.
    ctx.font = `500 13px ${this.fontFamily}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const t of trail) {
      if (t.dtSeconds <= 0 || t.dtSeconds % 60 !== 0 || t.direction[2] < 0) continue;
      if (!camera.project(t.direction[0], t.direction[1], t.direction[2], p) || !this.onScreen(p.x, p.y, 0))
        continue;
      ctx.fillStyle = this.color(ACCENT);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2);
      ctx.fill();
      const text = `+${t.dtSeconds / 60} min`;
      if (this.claimLabel(p.x + 8 + ctx.measureText(text).width / 2, p.y, ctx.measureText(text).width, 15)) {
        ctx.fillStyle = this.color(ACCENT, 0.9);
        ctx.fillText(text, p.x + 8, p.y);
      }
    }
  }

  // ── Ground ────────────────────────────────────────────────────────────────

  private drawGround(overCamera: boolean): void {
    const { ctx, camera } = this;
    const w = camera.width;
    const h = camera.height;
    const region = camera.groundRegion();
    if (!overCamera && region.kind !== 'none') {
      ctx.save();
      ctx.beginPath();
      if (region.kind === 'all') {
        ctx.rect(0, 0, w, h);
      } else if (region.kind === 'halfplane') {
        // Clip the screen rectangle against a·x + b·y + c < 0.
        const corners: [number, number][] = [
          [0, 0],
          [w, 0],
          [w, h],
          [0, h],
        ];
        const poly: [number, number][] = [];
        for (let i = 0; i < 4; i++) {
          const a = corners[i] ?? [0, 0];
          const b = corners[(i + 1) % 4] ?? [0, 0];
          const fa = region.a * a[0] + region.b * a[1] + region.c;
          const fb = region.a * b[0] + region.b * b[1] + region.c;
          if (fa < 0) poly.push(a);
          if (fa < 0 !== fb < 0) {
            const t = fa / (fa - fb);
            poly.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
          }
        }
        poly.forEach(([x, y], i) => {
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.closePath();
      } else if (region.inside) {
        ctx.arc(region.cx, region.cy, region.r, 0, Math.PI * 2);
      } else {
        ctx.rect(0, 0, w, h);
        ctx.arc(region.cx, region.cy, region.r, 0, Math.PI * 2, true);
      }
      ctx.fillStyle = this.color([10, 13, 24], 0.94);
      ctx.fill('evenodd');
      ctx.restore();
    }

    // Horizon line and compass points.
    const pts: Vec3[] = [];
    for (let az = 0; az <= 360; az += 2) pts.push(horizontalToVector(az, 0));
    ctx.strokeStyle = this.color([150, 170, 230], 0.5);
    ctx.lineWidth = 1.2;
    this.strokePath(pts);

    const p = this.p;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (let az = 0; az < 360; az += 45) {
      const label = compassPoint(az);
      const v = horizontalToVector(az, 0);
      if (!camera.project(v[0], v[1], v[2], p) || !this.onScreen(p.x, p.y, -10)) continue;
      const major = az % 90 === 0;
      ctx.font = `${major ? 700 : 500} ${major ? 16 : 13}px ${this.fontFamily}`;
      ctx.fillStyle = this.color(az === 0 ? ACCENT : [214, 222, 245], major ? 0.95 : 0.7);
      ctx.fillText(label, p.x, p.y - 6);
    }
  }

  // ── Selection and labels ──────────────────────────────────────────────────

  private findHovered(pickables: readonly Pickable[]): Pickable | null {
    const cx = this.camera.width / 2;
    const cy = this.camera.height / 2;
    const radius = 38;
    let best: Pickable | null = null;
    let bestScore = Infinity;
    for (const pk of pickables) {
      const d = Math.hypot(pk.x - cx, pk.y - cy);
      if (d > radius + pk.r) continue;
      const score = d + pk.priority * 12;
      if (score < bestScore) {
        bestScore = score;
        best = pk;
      }
    }
    return best;
  }

  private drawSelection(pk: Pickable, selected: boolean): void {
    const { ctx } = this;
    const r = pk.r + (selected ? 10 : 8);
    ctx.strokeStyle = this.color(selected ? ACCENT : [255, 255, 255], selected ? 0.95 : 0.6);
    ctx.lineWidth = selected ? 2 : 1.5;
    // Four corner brackets read as "targeted" without hiding the object.
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      ctx.beginPath();
      ctx.arc(pk.x, pk.y, r, a - 0.42, a + 0.42);
      ctx.stroke();
    }
  }

  /** When the selected object is off screen, an arrow at the edge points the way. */
  private drawOffscreenPointer(frame: SceneFrame): void {
    const target = this.selectedDirection(frame);
    if (!target) return;
    const { ctx, camera } = this;
    const cx = dot(camera.right, target);
    const cy = dot(camera.up, target);
    const cz = dot(camera.forward, target);
    const ang = Math.atan2(-cy, cx); // screen angle, y down
    const w = camera.width;
    const h = camera.height;
    const inset = 44;
    // Intersect the ray from the centre with the inset screen rectangle.
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    const sx = dx !== 0 ? (w / 2 - inset) / Math.abs(dx) : Infinity;
    const sy = dy !== 0 ? (h / 2 - inset) / Math.abs(dy) : Infinity;
    const s = Math.min(sx, sy);
    const x = w / 2 + dx * s;
    const y = h / 2 + dy * s;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.fillStyle = this.color(ACCENT);
    ctx.beginPath();
    ctx.moveTo(16, 0);
    ctx.lineTo(-8, -11);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-8, 11);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    const away = Math.round(Math.acos(clamp(cz, -1, 1)) / DEG);
    ctx.font = `600 13px ${this.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = this.color(ACCENT);
    const lx = clamp(x - dx * 34, 50, w - 50);
    const ly = clamp(y - dy * 26, 20, h - 20);
    ctx.fillText(`${away}°`, lx, ly);
  }

  private selectedDirection(frame: SceneFrame): Vec3 | null {
    const key = frame.selectedKey;
    if (!key) return null;
    if (key.startsWith('body:')) return frame.bodies.find((b) => `body:${b.id}` === key)?.direction ?? null;
    if (key.startsWith('sat:')) return frame.satellites.find((s) => s.key === key)?.direction ?? null;
    if (key.startsWith('star:') && this.catalog) {
      const i = Number(key.slice(5));
      const v = this.catalog.starVectors;
      const x = v[i * 3] ?? 0;
      const y = v[i * 3 + 1] ?? 0;
      const z = v[i * 3 + 2] ?? 0;
      const m = frame.eqToEnu;
      return [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
    }
    return null;
  }

  /** Labels an object, trying right, left, then above it; `force` always places it. */
  private drawLabel(
    text: string,
    x: number,
    y: number,
    r: number,
    color: RGB,
    size: number,
    weight: number,
    force: boolean,
  ): void {
    const { ctx } = this;
    ctx.font = `${weight} ${size}px ${this.fontFamily}`;
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width;
    const spots: { x: number; y: number; align: CanvasTextAlign; cx: number }[] = [
      { x: x + r + 6, y, align: 'left', cx: x + r + 6 + tw / 2 },
      { x: x - r - 6, y, align: 'right', cx: x - r - 6 - tw / 2 },
      { x, y: y - r - size, align: 'center', cx: x },
    ];
    let spot = spots.find((s) => this.claimLabel(s.cx, s.y, tw, size + 2)) ?? null;
    if (!spot && force) {
      spot = spots[0] ?? null;
      if (spot) this.claimLabel(spot.cx, spot.y, tw, size + 2, true);
    }
    if (!spot) return;
    ctx.textAlign = spot.align;
    ctx.fillStyle = this.color([4, 7, 20], 0.55);
    ctx.fillText(text, spot.x + 1, spot.y + 1);
    ctx.fillStyle = this.color(color);
    ctx.fillText(text, spot.x, spot.y);
  }

  /** Greedy label placement: a label is drawn only if its box is free. */
  private claimLabel(cx: number, cy: number, w: number, h: number, force = false): boolean {
    const box: [number, number, number, number] = [cx - w / 2 - 2, cy - h / 2, cx + w / 2 + 2, cy + h / 2];
    const overlaps = this.labelBoxes.some(
      (b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1],
    );
    if (overlaps && !force) return false;
    this.labelBoxes.push(box);
    return true;
  }

  private onScreen(x: number, y: number, margin: number): boolean {
    return x > -margin && y > -margin && x < this.camera.width + margin && y < this.camera.height + margin;
  }
}

const FRIENDLY_NAMES: Record<string, string> = {
  ISS: 'ISS',
  CSS: 'Tiangong',
  HST: 'Hubble',
};

/** "ISS (ZARYA)" → "ISS", "CSS (TIANHE)" → "Tiangong"; keeps sky labels short. */
export function prettySatName(name: string): string {
  const short = name.replace(/\s*[([].*[)\]]\s*$/, '').trim();
  return FRIENDLY_NAMES[short] ?? (short.length > 0 ? short : name);
}

const LONG_NAMES: Record<string, string> = {
  ISS: 'International Space Station',
  Tiangong: 'Tiangong space station',
  Hubble: 'Hubble Space Telescope',
};

/** The name to use as a title, where there is room. */
export function longSatName(name: string): string {
  const short = prettySatName(name);
  return LONG_NAMES[short] ?? short;
}
