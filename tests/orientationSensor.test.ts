import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { vectorToHorizontal } from '../src/astro/coordinates';
import { Camera } from '../src/render/camera';
import { OrientationSensor } from '../src/sensors/orientation';

/** A stand-in for the browser's window: an EventTarget with the orientation API. */
function fakeWindow(options: { absoluteEvent: boolean; permission?: 'granted' | 'denied' }) {
  const win = new EventTarget() as EventTarget & Record<string, unknown>;
  const ctor: Record<string, unknown> = {};
  if (options.permission) ctor.requestPermission = () => Promise.resolve(options.permission);
  win.DeviceOrientationEvent = ctor;
  if (options.absoluteEvent) win.ondeviceorientationabsolute = null;
  vi.stubGlobal('window', win);
  vi.stubGlobal('screen', { orientation: { angle: 0 } });
  return win;
}

function orientationEvent(type: string, fields: Record<string, unknown>): Event {
  return Object.assign(new Event(type), { absolute: false, ...fields });
}

function azimuthOf(sensor: OrientationSensor): number {
  const reading = sensor.read(0);
  if (!reading) throw new Error('no reading');
  const cam = new Camera();
  cam.setFromScreenMatrix(reading.matrix);
  return vectorToHorizontal(cam.forward).az;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('OrientationSensor', () => {
  it('uses the absolute event on Android and applies declination', async () => {
    const win = fakeWindow({ absoluteEvent: true });
    const sensor = new OrientationSensor();
    sensor.declinationDeg = 5;
    const started = sensor.start();
    win.dispatchEvent(
      orientationEvent('deviceorientationabsolute', { alpha: 180, beta: 90, gamma: 0, absolute: true }),
    );
    await vi.advanceTimersByTimeAsync(100);
    expect(await started).toBe('active');
    expect(azimuthOf(sensor)).toBeCloseTo(185, 6);
    expect(sensor.read(0)?.absolute).toBe(true);
    sensor.stop();
  });

  it('turns iOS relative alpha into a true heading via webkitCompassHeading', async () => {
    const win = fakeWindow({ absoluteEvent: false, permission: 'granted' });
    const sensor = new OrientationSensor();
    const started = sensor.start();
    await vi.advanceTimersByTimeAsync(0);
    // Relative alpha is arbitrary (here 40°); the compass says the camera faces east.
    win.dispatchEvent(
      orientationEvent('deviceorientation', {
        alpha: 40,
        beta: 90,
        gamma: 0,
        webkitCompassHeading: 90,
        webkitCompassAccuracy: 10,
      }),
    );
    await vi.advanceTimersByTimeAsync(100);
    expect(await started).toBe('active');
    expect(azimuthOf(sensor)).toBeCloseTo(90, 4);
    expect(sensor.read(0)?.accuracyDeg).toBe(10);
  });

  it('reports a refused iOS permission', async () => {
    fakeWindow({ absoluteEvent: false, permission: 'denied' });
    expect(await new OrientationSensor().start()).toBe('denied');
  });

  it('detects browsers that expose the API but never send readings', async () => {
    const win = fakeWindow({ absoluteEvent: false });
    const sensor = new OrientationSensor();
    const started = sensor.start();
    // Desktop Chrome sends one event with null angles.
    win.dispatchEvent(orientationEvent('deviceorientation', { alpha: null, beta: null, gamma: null }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(await started).toBe('no-data');
  });

  it('applies the manual alignment on top of the compass', async () => {
    const win = fakeWindow({ absoluteEvent: true });
    const sensor = new OrientationSensor();
    sensor.manualOffsetDeg = -10;
    const started = sensor.start();
    win.dispatchEvent(
      orientationEvent('deviceorientationabsolute', { alpha: 0, beta: 90, gamma: 0, absolute: true }),
    );
    await vi.advanceTimersByTimeAsync(100);
    await started;
    expect(azimuthOf(sensor)).toBeCloseTo(350, 6);
  });

  it('smooths towards new readings over time rather than jumping', async () => {
    const win = fakeWindow({ absoluteEvent: true });
    const sensor = new OrientationSensor(100);
    const started = sensor.start();
    const send = (alpha: number) => {
      win.dispatchEvent(
        orientationEvent('deviceorientationabsolute', { alpha, beta: 90, gamma: 0, absolute: true }),
      );
    };
    send(0);
    await vi.advanceTimersByTimeAsync(100);
    await started;
    sensor.read(0);
    send(350); // camera turns 10° east
    const cam = new Camera();
    const reading = sensor.read(50);
    if (!reading) throw new Error('no reading');
    cam.setFromScreenMatrix(reading.matrix);
    const az = vectorToHorizontal(cam.forward).az;
    expect(az).toBeGreaterThan(0.5);
    expect(az).toBeLessThan(9.5);
  });
});
