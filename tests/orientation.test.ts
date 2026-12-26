import { describe, expect, it } from 'vitest';
import { vectorToHorizontal } from '../src/astro/coordinates';
import { Camera } from '../src/render/camera';
import {
  CircularAverage,
  applyHeadingCorrection,
  applyScreenOrientation,
  compassAlphaOffset,
  deviceRotationMatrix,
} from '../src/sensors/orientation';

/** Where the back camera points for a given device orientation. */
function pointing(alpha: number, beta: number, gamma: number, screenAngle = 0, heading = 0) {
  const m = applyHeadingCorrection(
    applyScreenOrientation(deviceRotationMatrix(alpha, beta, gamma), screenAngle),
    heading,
  );
  const cam = new Camera();
  cam.setFromScreenMatrix(m);
  return { ...vectorToHorizontal(cam.forward), up: cam.up, right: cam.right };
}

describe('device orientation to sky direction', () => {
  it('phone flat on a table, screen up: the camera looks at the ground', () => {
    expect(pointing(0, 0, 0).alt).toBeCloseTo(-90, 6);
  });

  it('phone upright facing north: camera looks at the northern horizon', () => {
    const p = pointing(0, 90, 0);
    expect(p.alt).toBeCloseTo(0, 6);
    expect(p.az).toBeCloseTo(0, 6);
    // and the top of the screen points at the zenith
    expect(p.up[2]).toBeCloseTo(1, 6);
  });

  it('alpha turns counter-clockwise: alpha 90 faces west', () => {
    expect(pointing(90, 90, 0).az).toBeCloseTo(270, 6);
    expect(pointing(270, 90, 0).az).toBeCloseTo(90, 6);
  });

  it('tilting the phone back (beta > 90) looks up into the sky', () => {
    const p = pointing(0, 135, 0);
    expect(p.alt).toBeCloseTo(45, 6);
    expect(p.az).toBeCloseTo(0, 6);
  });

  it('in landscape the screen axes rotate with the screen but the view direction does not', () => {
    // Device rolled 90° to its left side (gamma −90) and pointed north at the horizon.
    const portrait = pointing(0, 0, -90);
    const landscape = pointing(0, 0, -90, 90);
    expect(landscape.az).toBeCloseTo(portrait.az, 6);
    expect(landscape.alt).toBeCloseTo(portrait.alt, 6);
    // In landscape the screen's up should now be the world's up.
    expect(landscape.up[2]).toBeCloseTo(1, 6);
  });

  it('declination turns the view east: magnetic north + 5° east = true azimuth 5°', () => {
    expect(pointing(0, 90, 0, 0, 5).az).toBeCloseTo(5, 6);
    expect(pointing(0, 90, 0, 0, -12).az).toBeCloseTo(348, 6);
  });

  it('keeps a valid view through gimbal lock (beta exactly 90, any gamma)', () => {
    for (const gamma of [-60, 0, 45]) {
      const p = pointing(30, 90, gamma);
      expect(Number.isFinite(p.az) && Number.isFinite(p.alt)).toBe(true);
    }
  });
});

describe('iOS compass offset', () => {
  it('turns a clockwise compass heading into the counter-clockwise alpha convention', () => {
    // Facing east (heading 90) with a relative alpha of 0 means absolute alpha should be 270.
    expect(compassAlphaOffset(90, 0)).toBeCloseTo(270, 9);
    expect(compassAlphaOffset(90, 30)).toBeCloseTo(240, 9);
  });

  it('averages angles across the 0/360 seam', () => {
    const avg = new CircularAverage(0.5);
    avg.push(350);
    expect(avg.push(10)).toBeCloseTo(0, 6);
  });
});
