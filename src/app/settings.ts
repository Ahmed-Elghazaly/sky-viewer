/**
 * User preferences that survive a reload. Stored in localStorage when
 * available; every read is defensive because sandboxed frames and private
 * browsing modes may throw or return stale shapes.
 */
import type { Layers } from '../render/SkyRenderer';
import type { ObserverLocation } from '../sensors/location';
import { isValidObserver } from '../astro/observer';

export interface Settings {
  layers: Layers;
  night: boolean;
  starlink: boolean;
  manualHeadingOffset: number;
  location: ObserverLocation | null;
}

export const DEFAULT_SETTINGS: Settings = {
  layers: { constellations: true, grid: false, milkyWay: true, satellites: true, labels: true },
  night: false,
  starlink: false,
  manualHeadingOffset: 0,
  location: null,
};

const KEY = 'sky-viewer:settings:v1';

export function loadSettings(storage: Pick<Storage, 'getItem'> | null = safeStorage()): Settings {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      layers: { ...DEFAULT_SETTINGS.layers, ...(parsed.layers ?? {}) },
      night: parsed.night === true,
      starlink: parsed.starlink === true,
      manualHeadingOffset: typeof parsed.manualHeadingOffset === 'number' ? parsed.manualHeadingOffset : 0,
      location: isValidObserver(parsed.location) ? { ...parsed.location, source: 'saved' } : null,
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(
  settings: Settings,
  storage: Pick<Storage, 'setItem'> | null = safeStorage(),
): void {
  try {
    storage?.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Storage full or blocked: preferences simply will not persist.
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
