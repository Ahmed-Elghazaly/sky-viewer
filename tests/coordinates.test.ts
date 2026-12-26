import * as Astronomy from 'astronomy-engine';
import { describe, expect, it } from 'vitest';
import {
  applyRefraction,
  compassPoint,
  equatorialToEnuMatrix,
  equatorialToVector,
  horizontalToVector,
  refractionDeg,
  vectorToHorizontal,
} from '../src/astro/coordinates';
import { angleBetween, mulVec, type Vec3 } from '../src/math/vec3';

const cairo = { latitude: 30.0444, longitude: 31.2357, elevationM: 23 };

describe('horizontal coordinates', () => {
  it('maps the cardinal directions onto ENU axes', () => {
    const near = (v: Vec3, w: Vec3): void => {
      expect(angleBetween(v, w)).toBeLessThan(1e-9);
    };
    near(horizontalToVector(0, 0), [0, 1, 0]); // north
    near(horizontalToVector(90, 0), [1, 0, 0]); // east
    near(horizontalToVector(180, 0), [0, -1, 0]); // south
    near(horizontalToVector(0, 90), [0, 0, 1]); // zenith
  });

  it('round-trips azimuth and altitude', () => {
    for (const [az, alt] of [
      [12, 34],
      [271.5, -5],
      [359.9, 80],
    ] as const) {
      const h = vectorToHorizontal(horizontalToVector(az, alt));
      expect(h.az).toBeCloseTo(az, 9);
      expect(h.alt).toBeCloseTo(alt, 9);
    }
  });

  it('names compass points', () => {
    expect(compassPoint(0)).toBe('N');
    expect(compassPoint(44)).toBe('NE');
    expect(compassPoint(200)).toBe('SSW');
    expect(compassPoint(359)).toBe('N');
  });
});

describe('equatorial to horizontal rotation', () => {
  it('agrees with Astronomy Engine for Sirius to within 0.01°', () => {
    // Sirius, J2000: RA 6h45m08.9s, Dec −16°42′58″.
    const ra = (6 + 45 / 60 + 8.9 / 3600) * 15;
    const dec = -(16 + 42 / 60 + 58 / 3600);
    const date = new Date('2026-12-19T20:00:00Z');
    const ours = vectorToHorizontal(mulVec(equatorialToEnuMatrix(date, cairo), equatorialToVector(ra, dec)));

    // Reference: precess J2000 → of-date with Astronomy Engine, then horizon with no refraction.
    const observer = new Astronomy.Observer(cairo.latitude, cairo.longitude, cairo.elevationM);
    const vecJ2000 = new Astronomy.Vector(...equatorialToVector(ra, dec), Astronomy.MakeTime(date));
    const ofDate = Astronomy.RotateVector(Astronomy.Rotation_EQJ_EQD(date), vecJ2000);
    const sph = Astronomy.SphereFromVector(ofDate);
    const ref = Astronomy.Horizon(date, observer, sph.lon / 15, sph.lat);

    expect(Math.abs(ours.alt - ref.altitude)).toBeLessThan(0.01);
    expect(Math.abs(((ours.az - ref.azimuth + 540) % 360) - 180)).toBeLessThan(0.01);
  });

  it('puts Polaris at roughly the observer latitude', () => {
    const polaris = equatorialToVector(37.95, 89.264);
    const { alt } = vectorToHorizontal(
      mulVec(equatorialToEnuMatrix(new Date('2026-06-01T00:00:00Z'), cairo), polaris),
    );
    expect(Math.abs(alt - cairo.latitude)).toBeLessThan(1);
  });
});

describe('refraction', () => {
  it('lifts objects on the horizon by about half a degree and fades with height', () => {
    expect(refractionDeg(0)).toBeGreaterThan(0.45);
    expect(refractionDeg(0)).toBeLessThan(0.52);
    expect(refractionDeg(45)).toBeLessThan(0.02);
    expect(refractionDeg(90)).toBeLessThan(0.001);
    expect(refractionDeg(-5)).toBe(0);
  });

  it('keeps azimuth while raising altitude', () => {
    const v = horizontalToVector(123, 1);
    const before = vectorToHorizontal(v);
    const after = vectorToHorizontal(applyRefraction([...v]));
    expect(after.az).toBeCloseTo(before.az, 9);
    expect(after.alt - before.alt).toBeCloseTo(refractionDeg(1), 6);
  });
});
