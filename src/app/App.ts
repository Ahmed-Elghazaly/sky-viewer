/**
 * The application: owns the state, runs the frame loop and connects the
 * astronomy, sensors, renderer and interface. Each concern lives in its own
 * module; this file only decides *when* things happen.
 *
 * Update rates in the frame loop (see docs/ARCHITECTURE.md):
 *   every frame  camera, satellite directions (interpolated), drawing
 *   ~2 Hz        sky rotation matrix, Sun/Moon/planets, live card values
 *   ~1 Hz        full satellite observations (visibility, list, headline)
 *   on demand    pass predictions, the selected satellite's path
 */
import { computeBodies, moonPhaseAngle, nextRiseSet, type BodyState } from '../astro/bodies';
import {
  compassPoint,
  equatorialToEnuMatrix,
  horizontalToVector,
  vectorToHorizontal,
} from '../astro/coordinates';
import { magneticDeclination } from '../astro/geomag';
import { findPasses, isHighOrbit, type Pass } from '../astro/passes';
import {
  classifyVisibility,
  elementAgeDays,
  observeSatellite,
  observerToGeodetic,
  satelliteDirection,
  type SatelliteObservation,
  type SatelliteRecord,
  type SatelliteVisibility,
} from '../astro/satellites';
import { SatelliteTracker } from '../astro/tracker';
import { type SkyCatalog, loadCatalog } from '../data/catalog';
import { searchCities } from '../data/cities';
import { DEFAULT_GROUPS, STARLINK_GROUP, type SatelliteDataset, loadSatellites } from '../data/tleSource';
import { IDENTITY, type Mat3, type Vec3, clamp, mulVec } from '../math/vec3';
import {
  type Layers,
  type RenderBody,
  type RenderResult,
  type RenderSatellite,
  SkyRenderer,
  longSatName,
  prettySatName,
} from '../render/SkyRenderer';
import {
  type ObserverLocation,
  formatCoordinates,
  guessLocationFromTimeZone,
  locationFromCity,
  requestGpsLocation,
} from '../sensors/location';
import { OrientationSensor } from '../sensors/orientation';
import { DetailCard, type DetailContent } from '../ui/DetailCard';
import { ObjectList } from '../ui/ObjectList';
import { PanelManager, byId, byIdOf, h, setText, toast } from '../ui/dom';
import {
  formatAge,
  formatClock,
  formatCountdown,
  formatDate,
  formatDateTime,
  formatDirection,
  formatKm,
  formatMagnitude,
  formatWhen,
} from '../ui/format';
import { SimClock } from './clock';
import { CanvasControls, type ViewState, dragView, interpolateView } from './controls';
import { type SkyObject, bodyToObject, namedStars, satelliteToObject, visibilityText } from './objects';
import { type Settings, loadSettings, saveSettings } from './settings';
import catalogUrl from '../data/sky-catalog.json?url';

type Mode = 'explore' | 'sensor';

interface SatState {
  readonly record: SatelliteRecord;
  obs: SatelliteObservation | null;
  visibility: SatelliteVisibility;
}

const EXPLORE_FOV = 90;
const SENSOR_FOV = 62;

export class App {
  private readonly canvas = byIdOf('sky', HTMLCanvasElement);
  private readonly renderer = new SkyRenderer(this.canvas);
  private readonly clock = new SimClock();
  private readonly sensor = new OrientationSensor();
  private readonly settings: Settings = loadSettings();
  private readonly panels = new PanelManager((id) => {
    byId('sheet').hidden = id !== null || this.detail.key !== null;
  });
  private readonly list = new ObjectList((key) => {
    this.select(key, true);
  });
  private readonly detail = new DetailCard(
    () => {
      this.select(null);
    },
    () => {
      this.centreOnSelection();
    },
  );
  private controls: CanvasControls | null = null;

  private mode: Mode = 'explore';
  private view: ViewState = { az: 180, alt: 35, fov: EXPLORE_FOV };
  private flight: { from: ViewState; to: ViewState; start: number; duration: number } | null = null;
  private location: ObserverLocation;

  private catalog: SkyCatalog | null = null;
  private dataset: SatelliteDataset | null = null;
  private sats: SatState[] = [];
  private readonly tracker: SatelliteTracker;

  private eqToEnu: Mat3 = [...IDENTITY];
  private bodies: BodyState[] = [];
  private bodyDirections: RenderBody[] = [];
  private sunAlt = -30;
  private lastSkyUpdate = { real: 0, sim: Number.NaN };
  private lastObsUpdate = { real: 0, sim: Number.NaN };
  private obsCursor = 0;
  private selectedKey: string | null = null;
  private trail: { direction: Vec3; dtSeconds: number }[] = [];
  private trailFor = { key: '', sim: 0 };
  private passCache = new Map<string, Pass[]>();
  private lastFrame = performance.now();
  private lastUi = 0;
  private lastResult: RenderResult = { pickables: [], hovered: null };
  private headlinePass: { name: string; pass: Pass } | null = null;
  private cameraStream: MediaStream | null = null;

  constructor() {
    this.location = this.settings.location ?? guessLocationFromTimeZone();
    this.tracker = new SatelliteTracker([], observerToGeodetic(this.location));
    this.sensor.manualOffsetDeg = this.settings.manualHeadingOffset;
  }

  // ── Start-up ──────────────────────────────────────────────────────────────

  start(): void {
    this.resize();
    window.addEventListener('resize', () => {
      this.resize();
    });
    this.applyNight();
    this.bindUi();
    this.applyLocation(this.location, false);
    this.controls = new CanvasControls(this.canvas, {
      onDrag: (dx, dy) => {
        this.onDrag(dx, dy);
      },
      onZoom: (f) => {
        this.onZoom(f);
      },
      onTap: (x, y) => {
        this.onTap(x, y);
      },
    });
    requestAnimationFrame(this.frame);
    void this.loadData();
    this.restoreHotState();
  }

  private async loadData(): Promise<void> {
    const status = byId('load-status');
    const catalogPromise = loadCatalog(catalogUrl, (bytes) => {
      setText(status, `Loading the star catalog… ${Math.round(bytes / 1024)} KB`);
    })
      .then((catalog) => {
        this.catalog = catalog;
        this.renderer.setCatalog(catalog);
        this.refreshList();
      })
      .catch((err: unknown) => {
        console.error(err);
        toast('The star catalog could not be loaded, so only planets and satellites are shown.');
      });
    const satPromise = this.loadSatelliteData(this.settings.starlink);
    await Promise.all([catalogPromise, satPromise]);
    const nSats = this.sats.length;
    setText(
      status,
      `Ready: ${nSats.toLocaleString()} satellites, ${(this.catalog?.starCount ?? 0).toLocaleString()} stars, the Sun, Moon and planets.`,
    );
  }

  private async loadSatelliteData(withStarlink: boolean): Promise<void> {
    try {
      const groups = withStarlink ? [...DEFAULT_GROUPS, STARLINK_GROUP] : DEFAULT_GROUPS;
      const dataset = await loadSatellites({ groups });
      if (withStarlink && !dataset.records.some((r) => r.category === 'starlink')) {
        this.settings.starlink = false;
        byIdOf('layer-starlink', HTMLInputElement).checked = false;
        this.persist();
        toast('Starlink needs live orbit data, which this page cannot download right now.');
      }
      this.dataset = dataset;
      this.sats = dataset.records.map((record) => ({ record, obs: null, visibility: 'below' }));
      this.tracker.setRecords(dataset.records);
      this.passCache.clear();
      this.lastObsUpdate = { real: 0, sim: Number.NaN };
      this.updateDataNote();
      this.scheduleHeadline();
      if (dataset.source === 'snapshot') {
        toast(
          `Using saved orbit data from ${formatDate(dataset.fetchedAt)}, as live data could not be downloaded here.`,
          7000,
        );
      }
    } catch (err) {
      console.error(err);
      toast('Satellite data could not be loaded. Stars and planets still work.');
    }
  }

  private updateDataNote(): void {
    const d = this.dataset;
    if (!d) return;
    const when = `${formatDate(d.fetchedAt)} ${formatClock(d.fetchedAt)}`;
    const text: Record<SatelliteDataset['source'], string> = {
      live: `Orbit data downloaded live from CelesTrak at ${when}.`,
      cache: `Orbit data from CelesTrak, downloaded ${when} and cached on this device.`,
      'stale-cache': `Offline: using orbit data cached on ${when}. Satellite positions drift as it ages.`,
      snapshot: `Using the orbit snapshot bundled with the app (${formatDate(d.fetchedAt)}). Satellite positions drift by a few degrees per week as it ages; open the app online for live data.`,
    };
    setText(byId('data-note'), `${text[d.source]} Times are in your device's time zone.`);
  }

  // ── Interface wiring ──────────────────────────────────────────────────────

  private bindUi(): void {
    byId('start-sensors').addEventListener('click', () => {
      void this.enterSensorMode(true);
    });
    byId('start-explore').addEventListener('click', () => {
      this.dismissOnboarding();
      this.setMode('explore');
      this.maybeAskForGps();
    });
    byId('mode-btn').addEventListener('click', () => {
      if (this.mode === 'sensor') this.setMode('explore');
      else void this.enterSensorMode(false);
    });

    const sheetToggle = byId('sheet-toggle');
    sheetToggle.addEventListener('click', () => {
      const body = byId('sheet-body');
      body.hidden = !body.hidden;
      sheetToggle.setAttribute('aria-expanded', String(!body.hidden));
      if (!body.hidden) this.refreshList();
    });

    byId('location-btn').addEventListener('click', (e) => {
      this.renderCityList('');
      this.panels.toggle(byId('location-panel'), e.currentTarget as HTMLElement);
    });
    byId('time-btn').addEventListener('click', (e) => {
      this.panels.toggle(byId('time-panel'), e.currentTarget as HTMLElement);
    });
    byId('layers-btn').addEventListener('click', (e) => {
      this.panels.toggle(byId('layers-panel'), e.currentTarget as HTMLElement);
    });

    // Location panel.
    byId('gps-btn').addEventListener('click', () => {
      void this.useGps(true);
    });
    byIdOf('city-search', HTMLInputElement).addEventListener('input', (e) => {
      this.renderCityList((e.target as HTMLInputElement).value);
    });
    byIdOf('coords-form', HTMLFormElement).addEventListener('submit', (e) => {
      e.preventDefault();
      const lat = Number.parseFloat(byIdOf('lat-input', HTMLInputElement).value);
      const lon = Number.parseFloat(byIdOf('lon-input', HTMLInputElement).value);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        toast('Latitude must be between −90 and 90, and longitude between −180 and 180.');
        return;
      }
      this.applyLocation(
        {
          latitude: lat,
          longitude: lon,
          elevationM: 0,
          label: formatCoordinates(lat, lon),
          source: 'manual',
          accuracyM: null,
        },
        true,
      );
      this.panels.close();
    });

    // Time panel.
    const slider = byIdOf('time-slider', HTMLInputElement);
    slider.addEventListener('input', () => {
      this.clock.setTime(Date.now() + Number(slider.value) * 3_600_000);
      this.invalidateSky();
    });
    document.querySelectorAll<HTMLButtonElement>('[data-rate]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.clock.setRate(Number(btn.dataset.rate));
        this.syncRateButtons();
      });
    });
    byId('now-btn').addEventListener('click', () => {
      this.clock.goLive();
      slider.value = '0';
      this.syncRateButtons();
      this.invalidateSky();
    });

    // Layers panel.
    const layerKeys: (keyof Layers)[] = ['satellites', 'constellations', 'milkyWay', 'grid', 'labels'];
    for (const key of layerKeys) {
      const input = byIdOf(`layer-${key}`, HTMLInputElement);
      input.checked = this.settings.layers[key];
      input.addEventListener('change', () => {
        this.settings.layers[key] = input.checked;
        this.persist();
      });
    }
    const night = byIdOf('layer-night', HTMLInputElement);
    night.checked = this.settings.night;
    night.addEventListener('change', () => {
      this.settings.night = night.checked;
      this.applyNight();
      this.persist();
    });
    const starlink = byIdOf('layer-starlink', HTMLInputElement);
    starlink.checked = this.settings.starlink;
    starlink.addEventListener('change', () => {
      this.settings.starlink = starlink.checked;
      this.persist();
      toast(starlink.checked ? 'Downloading Starlink orbits…' : 'Starlink hidden.');
      void this.loadSatelliteData(starlink.checked);
    });
    const cameraToggle = byIdOf('layer-camera', HTMLInputElement);
    cameraToggle.addEventListener('change', () => {
      void this.setCameraFeed(cameraToggle.checked);
    });
    byId('calibration-reset').addEventListener('click', () => {
      this.sensor.manualOffsetDeg = 0;
      this.settings.manualHeadingOffset = 0;
      this.persist();
      this.updateCalibrationText();
    });

    // Let the platform's Markdown export include the whole object list.
    addEventListener('claude:export', (e) => {
      const detail = (e as CustomEvent<{ setRows?: (sel: string, rows: Record<string, string>[]) => void }>)
        .detail;
      detail.setRows?.('#object-list', this.list.exportRows());
    });
  }

  private syncRateButtons(): void {
    document.querySelectorAll<HTMLButtonElement>('[data-rate]').forEach((b) => {
      b.setAttribute('aria-pressed', String(Number(b.dataset.rate) === this.clock.rate));
    });
  }

  private renderCityList(query: string): void {
    const ul = byId('city-list');
    ul.replaceChildren(
      ...searchCities(query).map((city) => {
        const btn = h(
          'button',
          { type: 'button' },
          h('span', { className: 'obj-name' }, city.name),
          h('span', { className: 'obj-pos' }, city.country),
        );
        btn.addEventListener('click', () => {
          this.applyLocation(locationFromCity(city, 'manual'), true);
          this.panels.close();
        });
        return h('li', {}, btn);
      }),
    );
  }

  private dismissOnboarding(): void {
    byId('onboarding').hidden = true;
    setTimeout(() => {
      byId('hint').classList.add('faded');
    }, 6000);
  }

  private persist(): void {
    saveSettings(this.settings);
  }

  private applyNight(): void {
    document.documentElement.classList.toggle('night', this.settings.night);
  }

  // ── Location ──────────────────────────────────────────────────────────────

  private applyLocation(loc: ObserverLocation, save: boolean): void {
    this.location = loc;
    this.tracker.setObserver(observerToGeodetic(loc));
    this.passCache.clear();
    this.headlinePass = null;
    this.sensor.declinationDeg = magneticDeclination(loc.latitude, loc.longitude, new Date(this.clock.now()));
    // "≈" marks a location guessed from the time zone rather than measured.
    setText(byId('location-label'), loc.source === 'timezone' ? `≈ ${loc.label}` : loc.label);
    byId('location-btn').title =
      loc.source === 'timezone' ? `${loc.label}, estimated from your time zone` : loc.label;
    if (save) {
      this.settings.location = loc;
      this.persist();
    }
    this.invalidateSky();
    this.scheduleHeadline();
  }

  private maybeAskForGps(): void {
    if (this.location.source === 'timezone') void this.useGps(false);
  }

  private async useGps(explicit: boolean): Promise<void> {
    const btn = byIdOf('gps-btn', HTMLButtonElement);
    btn.disabled = true;
    try {
      const loc = await requestGpsLocation();
      this.applyLocation(loc, true);
      if (explicit) this.panels.close();
      toast(`Location set to ${loc.label}.`);
    } catch (err) {
      const code = err instanceof Error ? err.message : 'unavailable';
      const reason =
        code === 'denied'
          ? 'Location access is turned off for this page'
          : code === 'timeout'
            ? 'Your location took too long to arrive'
            : 'This page cannot read your location';
      toast(`${reason}, so I'm using ${this.location.label}. Tap the place name to change it.`, 7000);
    } finally {
      btn.disabled = false;
    }
  }

  // ── Modes ─────────────────────────────────────────────────────────────────

  private async enterSensorMode(fromOnboarding: boolean): Promise<void> {
    const startBtn = byIdOf('start-sensors', HTMLButtonElement);
    startBtn.disabled = true;
    const status = await this.sensor.start();
    startBtn.disabled = false;
    if (fromOnboarding) this.dismissOnboarding();
    if (status === 'active') {
      this.setMode('sensor');
      toast('Hold your phone up and point it at the sky.');
      this.maybeAskForGps();
      return;
    }
    this.sensor.stop();
    this.setMode('explore');
    const why: Record<string, string> = {
      denied: 'Motion access was not allowed',
      unsupported: 'This browser has no motion sensors',
      'no-data': 'This page cannot read motion sensors on this device',
    };
    toast(`${why[status] ?? 'Motion sensors are unavailable'}, so drag to look around instead.`, 7000);
    this.maybeAskForGps();
  }

  private setMode(mode: Mode): void {
    this.mode = mode;
    const sensor = mode === 'sensor';
    const btn = byId('mode-btn');
    btn.setAttribute('aria-pressed', String(sensor));
    btn.setAttribute('aria-label', sensor ? 'Stop using phone sensors' : 'Use phone sensors');
    btn.title = sensor ? 'Stop using phone sensors' : 'Use phone sensors';
    byId('reticle').hidden = !sensor;
    byId('calibration').hidden = !sensor;
    byId('camera-toggle-row').hidden = !sensor || !('mediaDevices' in navigator);
    setText(
      byId('hint'),
      sensor
        ? 'Point at anything to identify it. Drag sideways to fine-tune north.'
        : 'Drag to look around, pinch or scroll to zoom, tap anything to learn about it.',
    );
    byId('hint').classList.remove('faded');
    this.renderer.camera.projection = sensor ? 'perspective' : 'stereographic';
    this.view.fov = sensor ? SENSOR_FOV : EXPLORE_FOV;
    this.renderer.camera.setFov(this.view.fov);
    if (!sensor) {
      this.sensor.stop();
      void this.setCameraFeed(false);
    }
    this.updateCalibrationText();
  }

  private async setCameraFeed(on: boolean): Promise<void> {
    const video = byIdOf('camera-feed', HTMLVideoElement);
    const toggle = byIdOf('layer-camera', HTMLInputElement);
    if (!on) {
      this.cameraStream?.getTracks().forEach((t) => {
        t.stop();
      });
      this.cameraStream = null;
      video.hidden = true;
      toggle.checked = false;
      return;
    }
    try {
      this.cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      video.srcObject = this.cameraStream;
      video.hidden = false;
      await video.play();
    } catch {
      toggle.checked = false;
      video.hidden = true;
      toast('The camera is not available here, so the sky is drawn on its own.');
    }
  }

  private updateCalibrationText(): void {
    const off = Math.round(this.sensor.manualOffsetDeg);
    const decl = this.sensor.declinationDeg;
    setText(
      byId('calibration-value'),
      `Manual adjustment ${off >= 0 ? '+' : ''}${off}°. Magnetic declination here: ${Math.abs(decl).toFixed(1)}° ${decl >= 0 ? 'east' : 'west'} (applied automatically).`,
    );
  }

  // ── Input ─────────────────────────────────────────────────────────────────

  private onDrag(dx: number, dy: number): void {
    const cam = this.renderer.camera;
    if (this.mode === 'sensor') {
      // In sensor mode a sideways drag turns "north" so the overlay can be
      // lined up with the real sky when the compass is a little off.
      this.sensor.manualOffsetDeg =
        ((this.sensor.manualOffsetDeg - dx * cam.degreesPerPixel + 540) % 360) - 180;
      this.settings.manualHeadingOffset = this.sensor.manualOffsetDeg;
      this.updateCalibrationText();
      this.persist();
      return;
    }
    this.flight = null;
    this.view = dragView(this.view, dx, dy, cam.degreesPerPixel);
  }

  private onZoom(factor: number): void {
    this.flight = null;
    const cam = this.renderer.camera;
    cam.setFov(cam.fovDeg / factor);
    this.view.fov = cam.fovDeg;
  }

  private onTap(x: number, y: number): void {
    let best: { key: string; d: number } | null = null;
    for (const pk of this.lastResult.pickables) {
      const d = Math.hypot(pk.x - x, pk.y - y) - pk.r + pk.priority * 4;
      if (d < 26 && (!best || d < best.d)) best = { key: pk.key, d };
    }
    this.select(best?.key ?? null);
  }

  // ── Selection ─────────────────────────────────────────────────────────────

  private select(key: string | null, fromList = false): void {
    this.selectedKey = key;
    this.trail = [];
    this.trailFor = { key: '', sim: 0 };
    if (!key) {
      this.detail.hide();
      byId('sheet').hidden = this.panels.current !== null;
      return;
    }
    byId('sheet').hidden = true;
    this.updateDetail(true);
    if (fromList) this.centreOnSelection();
    if (key.startsWith('sat:')) this.computePassesFor(key);
  }

  private directionOf(key: string): Vec3 | null {
    if (key.startsWith('body:'))
      return this.bodyDirections.find((b) => `body:${b.id}` === key)?.direction ?? null;
    if (key.startsWith('sat:')) {
      const s = this.sats.find((x) => `sat:${x.record.noradId}` === key);
      return s
        ? satelliteDirection(s.record, new Date(this.clock.now()), observerToGeodetic(this.location))
        : null;
    }
    if (key.startsWith('star:') && this.catalog) {
      const i = Number(key.slice(5));
      const v = this.catalog.starVectors;
      return mulVec(this.eqToEnu, [v[i * 3] ?? 0, v[i * 3 + 1] ?? 0, v[i * 3 + 2] ?? 0]);
    }
    return null;
  }

  private centreOnSelection(): void {
    const key = this.selectedKey;
    if (!key) return;
    const dir = this.directionOf(key);
    if (!dir) return;
    if (this.mode === 'sensor') {
      const { az, alt } = vectorToHorizontal(dir);
      toast(`Turn towards the arrow: ${formatDirection(az, alt)}.`);
      return;
    }
    const { az, alt } = vectorToHorizontal(dir);
    this.flight = {
      from: { ...this.view },
      to: { az, alt: clamp(alt, -15, 89), fov: Math.min(this.view.fov, 70) },
      start: performance.now(),
      duration: 900,
    };
  }

  private computePassesFor(key: string): void {
    const sat = this.sats.find((s) => `sat:${s.record.noradId}` === key);
    if (!sat) return;
    if (isHighOrbit(sat.record)) {
      this.detail.showPasses(
        [],
        new Date(this.clock.now()),
        'This satellite is in a very high orbit and barely moves across the sky, so it has no passes.',
      );
      return;
    }
    const cached = this.passCache.get(key);
    if (cached) {
      this.detail.showPasses(
        cached,
        new Date(this.clock.now()),
        'No passes higher than 10° in the next 2 days.',
      );
      return;
    }
    this.detail.showPasses(null, new Date(this.clock.now()), '');
    // Defer so the card appears immediately; the search takes tens of ms.
    setTimeout(() => {
      const passes = findPasses(sat.record, this.location, new Date(this.clock.now()), {
        hours: 48,
        maxPasses: 4,
      });
      this.passCache.set(key, passes);
      if (this.selectedKey === key)
        this.detail.showPasses(
          passes,
          new Date(this.clock.now()),
          'No passes higher than 10° in the next 2 days.',
        );
    }, 30);
  }

  private updateDetail(force = false): void {
    const key = this.selectedKey;
    if (!key) return;
    const now = new Date(this.clock.now());
    let content: DetailContent | null = null;

    if (key.startsWith('sat:')) {
      const s = this.sats.find((x) => `sat:${x.record.noradId}` === key);
      const obs = s ? observeSatellite(s.record, now, observerToGeodetic(this.location)) : null;
      if (s && obs) {
        const vis = classifyVisibility(obs, this.sunAlt);
        content = {
          key,
          kind: s.record.category === 'station' ? 'Space station' : 'Satellite',
          title: longSatName(s.record.name),
          status:
            vis === 'below'
              ? `Below the horizon, in the ${compassPoint(obs.az)}.`
              : `${visibilityText(vis)}. ${capitalise(formatDirection(obs.az, obs.alt))}.`,
          facts: [
            ['Height above Earth', formatKm(obs.heightKm)],
            ['Distance from you', formatKm(obs.rangeKm)],
            ['Speed', `${Math.round(obs.speedKmS * 3600).toLocaleString()} km/h`],
            ['Over', formatCoordinates(obs.latitude, obs.longitude)],
            ['Catalog number', String(s.record.noradId)],
            ['Orbit data', formatAge(elementAgeDays(s.record, now))],
          ],
        };
      }
    } else if (key.startsWith('body:')) {
      const b = this.bodies.find((x) => `body:${x.id}` === key);
      if (b) {
        const obj = bodyToObject(b, moonPhaseAngle(now));
        const rs = nextRiseSet(b.id, now, this.location);
        const distance =
          b.id === 'Moon'
            ? formatKm(b.distanceAu * 149_597_870.7)
            : `${b.distanceAu.toFixed(b.distanceAu < 2 ? 3 : 2)} AU`;
        content = {
          key,
          kind: b.id === 'Sun' ? 'Star' : b.id === 'Moon' ? 'Moon' : 'Planet',
          title: b.id,
          status: `${obj.status}. ${capitalise(formatDirection(b.az, b.alt))}.`,
          facts: [
            ['Brightness (magnitude)', formatMagnitude(b.magnitude)],
            ['Distance', distance],
            ['Next rise', rs.rise ? formatWhen(rs.rise, now) : 'Not today'],
            ['Next set', rs.set ? formatWhen(rs.set, now) : 'Not today'],
            [
              'Apparent size',
              b.diameterDeg > 0.1
                ? `${(b.diameterDeg * 60).toFixed(1)} arcmin`
                : `${(b.diameterDeg * 3600).toFixed(1)} arcsec`,
            ],
            ['Lit', `${Math.round(b.phaseFraction * 100)}%`],
          ],
        };
      }
    } else if (key.startsWith('star:') && this.catalog) {
      const i = Number(key.slice(5));
      const dir = this.directionOf(key);
      const name = this.catalog.starNames.get(i) ?? 'Star';
      if (dir) {
        const { az, alt } = vectorToHorizontal(dir);
        content = {
          key,
          kind: 'Star',
          title: name,
          status: `${capitalise(formatDirection(az, alt))}.`,
          facts: [
            ['Brightness (magnitude)', formatMagnitude(this.catalog.starMagnitudes[i] ?? 0)],
            ['Colour index (B−V)', (this.catalog.starColors[i] ?? 0).toFixed(2)],
            ['Azimuth', `${Math.round(az)}° (${compassPoint(az)})`],
            ['Altitude', `${Math.round(alt)}°`],
          ],
        };
      }
    }
    if (content) this.detail.show(content);
    else if (force) this.select(null);
  }

  // ── Headline: the next good thing to see ──────────────────────────────────

  private headlineTimer: ReturnType<typeof setTimeout> | undefined;

  private scheduleHeadline(): void {
    clearTimeout(this.headlineTimer);
    this.headlineTimer = setTimeout(() => {
      this.computeHeadline();
    }, 400);
  }

  /** Finds the next pass of a space station that you can actually see. */
  private computeHeadline(): void {
    const stations = this.sats.filter((s) => s.record.category === 'station').slice(0, 3);
    const now = new Date(this.clock.now());
    let best: { name: string; pass: Pass } | null = null;
    for (const s of stations) {
      const passes = findPasses(s.record, this.location, now, {
        hours: 72,
        maxPasses: 12,
        minPeakAltDeg: 10,
      });
      const visible = passes.find((p) => p.visible);
      if (visible && (!best || visible.rise.time < best.pass.rise.time))
        best = { name: prettySatName(s.record.name), pass: visible };
    }
    this.headlinePass = best;
    this.updateHeadline();
  }

  private updateHeadline(): void {
    const now = new Date(this.clock.now());
    const above = this.sats.filter((s) => s.obs && s.obs.alt > 0);
    const visibleNow = above.filter((s) => s.visibility === 'visible');
    const planetsUp = this.bodies.filter((b) => b.alt > 0 && b.id !== 'Sun' && b.id !== 'Moon');
    const hp = this.headlinePass;
    let headline: string;
    if (hp && hp.pass.set.time > now && hp.pass.rise.time <= now) {
      headline = `${hp.name} is crossing your sky right now, peaking ${formatDirection(hp.pass.peak.az, hp.pass.peak.alt)}`;
    } else if (hp && hp.pass.rise.time > now) {
      const start = hp.pass.visibleFrom ?? hp.pass.rise.time;
      headline = `${hp.name} is visible ${formatWhen(start, now)} (${formatCountdown(start, now)}), up to ${Math.round(hp.pass.peak.alt)}° in the ${compassPoint(hp.pass.peak.az)}`;
    } else if (this.sats.length > 0) {
      headline = `${plural(above.length, 'satellite')} above you, ${visibleNow.length} visible to the eye`;
    } else {
      headline = 'Working out what is overhead…';
    }
    setText(byId('headline'), headline);
    const parts = [
      `${plural(above.length, 'satellite')} up`,
      planetsUp.length > 0 ? `${planetsUp.map((p) => p.id).join(', ')} up` : 'no planets up',
      'tap for the list',
    ];
    setText(byId('headline-sub'), parts.join(' · '));
  }

  // ── Frame loop ────────────────────────────────────────────────────────────

  private invalidateSky(): void {
    this.lastSkyUpdate = { real: 0, sim: Number.NaN };
    this.lastObsUpdate = { real: 0, sim: Number.NaN };
  }

  private readonly frame = (realNow: number): void => {
    const dt = Math.min(100, realNow - this.lastFrame);
    this.lastFrame = realNow;
    const t = this.clock.now();

    this.updateSky(t, realNow);
    this.updateObservations(t, realNow);
    this.updateCamera(realNow, dt);

    const geoDirs = this.settingsLayers().satellites ? this.tracker.directionsAt(t) : [];
    const satellites: RenderSatellite[] = this.sats.map((s, i) => ({
      key: `sat:${s.record.noradId}`,
      name: s.record.name,
      isStation: s.record.category === 'station',
      direction: geoDirs[i] ?? null,
      visibility: s.visibility,
    }));
    this.updateTrail(t);

    this.lastResult = this.renderer.render({
      eqToEnu: this.eqToEnu,
      sunAlt: this.sunAlt,
      bodies: this.bodyDirections,
      satellites,
      trail: this.trail,
      selectedKey: this.selectedKey,
      hoverEnabled: this.mode === 'sensor',
      layers: this.settingsLayers(),
      night: this.settings.night,
      overCamera: this.cameraStream !== null,
    });

    if (realNow - this.lastUi > 250) {
      this.lastUi = realNow;
      this.updateUiTick(t);
    }
    requestAnimationFrame(this.frame);
  };

  private settingsLayers(): Layers {
    return this.settings.layers;
  }

  private updateSky(t: number, realNow: number): void {
    const simMoved = Math.abs(t - this.lastSkyUpdate.sim);
    if (!(simMoved > 2000 || realNow - this.lastSkyUpdate.real > 500 || Number.isNaN(this.lastSkyUpdate.sim)))
      return;
    const date = new Date(t);
    this.eqToEnu = equatorialToEnuMatrix(date, this.location);
    this.bodies = computeBodies(date, this.location);
    this.bodyDirections = this.bodies.map((b) => ({ ...b, direction: horizontalToVector(b.az, b.alt) }));
    this.sunAlt = this.bodies.find((b) => b.id === 'Sun')?.alt ?? -30;
    this.lastSkyUpdate = { real: realNow, sim: t };
  }

  /** Refreshes full observations in chunks so even Starlink stays smooth. */
  private updateObservations(t: number, realNow: number): void {
    if (this.sats.length === 0) return;
    const jumped = Number.isNaN(this.lastObsUpdate.sim) || Math.abs(t - this.lastObsUpdate.sim) > 30_000;
    if (!jumped && realNow - this.lastObsUpdate.real < 1000) return;
    const date = new Date(t);
    const geo = observerToGeodetic(this.location);
    const budget = jumped ? this.sats.length : 600;
    for (let n = 0; n < Math.min(budget, this.sats.length); n++) {
      const s = this.sats[this.obsCursor % this.sats.length];
      this.obsCursor++;
      if (!s) continue;
      s.obs = observeSatellite(s.record, date, geo);
      s.visibility = s.obs ? classifyVisibility(s.obs, this.sunAlt) : 'below';
    }
    this.lastObsUpdate = { real: realNow, sim: t };
  }

  private updateCamera(realNow: number, dt: number): void {
    const cam = this.renderer.camera;
    if (this.mode === 'sensor') {
      const reading = this.sensor.read(realNow);
      if (reading) cam.setFromScreenMatrix(reading.matrix);
      return;
    }
    if (this.flight) {
      const p = clamp((realNow - this.flight.start) / this.flight.duration, 0, 1);
      this.view = interpolateView(this.flight.from, this.flight.to, p);
      if (p >= 1) this.flight = null;
    } else if (this.controls) {
      const m = this.controls.takeMomentum(dt);
      if (m.dx !== 0 || m.dy !== 0) this.view = dragView(this.view, m.dx, m.dy, cam.degreesPerPixel);
    }
    cam.setFov(this.view.fov);
    cam.lookAt(this.view.az, this.view.alt);
  }

  /** Path of the selected satellite: 4 minutes back, 8 minutes ahead. */
  private updateTrail(t: number): void {
    const key = this.selectedKey;
    if (!key?.startsWith('sat:')) {
      this.trail = [];
      return;
    }
    if (this.trailFor.key === key && Math.abs(t - this.trailFor.sim) < 4000) return;
    const s = this.sats.find((x) => `sat:${x.record.noradId}` === key);
    if (!s) return;
    const geo = observerToGeodetic(this.location);
    const base = Math.floor(t / 20_000) * 20_000;
    const trail: { direction: Vec3; dtSeconds: number }[] = [];
    for (let dtS = -240; dtS <= 480; dtS += 20) {
      const d = satelliteDirection(s.record, new Date(base + dtS * 1000), geo);
      if (d) trail.push({ direction: d, dtSeconds: dtS });
    }
    this.trail = trail;
    this.trailFor = { key, sim: t };
  }

  private updateUiTick(t: number): void {
    const date = new Date(t);
    setText(byId('time-label'), formatClock(date));
    byId('time-badge').hidden = this.clock.isLive;
    setText(byId('time-full'), `${formatDateTime(date)}${this.clock.isLive ? ' (now)' : ''}`);
    this.updateHeadline();
    this.updateDetail();

    // Sensor mode: name what is in the middle of the screen.
    const card = byId('hover-card');
    const hovered = this.mode === 'sensor' ? this.lastResult.hovered : null;
    card.hidden = !hovered;
    if (hovered) {
      setText(
        byId('hover-name'),
        hovered.key.startsWith('sat:') ? prettySatName(hovered.label) : hovered.label,
      );
      const dir = this.directionOf(hovered.key);
      setText(
        byId('hover-meta'),
        dir
          ? `${formatDirection(vectorToHorizontal(dir).az, vectorToHorizontal(dir).alt)} · tap for details`
          : '',
      );
    }
    if (!byId('sheet-body').hidden) this.refreshList();
    this.snapshotHotState();
  }

  private refreshList(): void {
    const now = new Date(this.clock.now());
    const phase = moonPhaseAngle(now);
    const objects: SkyObject[] = [
      ...this.bodies.map((b) => bodyToObject(b, phase)),
      ...this.sats.flatMap((s) => (s.obs ? [satelliteToObject(s.record, s.obs, s.visibility)] : [])),
      ...(this.catalog ? namedStars(this.catalog, this.eqToEnu) : []),
    ];
    this.list.render(objects);
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.renderer.resize(rect.width, rect.height, window.devicePixelRatio || 1);
  }

  // ── Surviving a republish of the hosted demo ──────────────────────────────

  private snapshotHotState(): void {
    hot()?.snapshot?.(() => ({ view: this.view, selectedKey: this.selectedKey }));
  }

  private restoreHotState(): void {
    const h = hot();
    const apply = (data: unknown): void => {
      const d = data as { view?: ViewState; selectedKey?: string | null } | null;
      if (d?.view && typeof d.view.az === 'number') this.view = { ...d.view };
      if (typeof d?.selectedKey === 'string') this.select(d.selectedKey);
    };
    if (h?.ready) h.ready(apply);
  }
}

interface HotApi {
  snapshot?: (fn: () => unknown) => void;
  ready?: (fn: (data: unknown) => void) => void;
}

function hot(): HotApi | undefined {
  return (globalThis as { claude?: { hot?: HotApi } }).claude?.hot;
}

const plural = (n: number, word: string): string => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
