import { describe, expect, it } from 'vitest';
import { horizontalToVector, vectorToHorizontal } from '../src/astro/coordinates';
import { Camera, isGroundPixel, type Projection, type ScreenPoint } from '../src/render/camera';

function camera(projection: Projection, az: number, alt: number, fov = 80): Camera {
  const c = new Camera();
  c.resize(400, 800);
  c.projection = projection;
  c.setFov(fov);
  c.lookAt(az, alt);
  return c;
}

describe.each<Projection>(['perspective', 'stereographic'])('%s camera', (projection) => {
  it('projects the view direction to the centre of the screen', () => {
    const c = camera(projection, 120, 30);
    const p: ScreenPoint = { x: 0, y: 0, depth: 0 };
    expect(c.project(...horizontalToVector(120, 30), p)).toBe(true);
    expect(p.x).toBeCloseTo(200, 6);
    expect(p.y).toBeCloseTo(400, 6);
  });

  it('puts higher objects higher on screen and east to the right when facing south', () => {
    const c = camera(projection, 180, 20);
    const a: ScreenPoint = { x: 0, y: 0, depth: 0 };
    const b: ScreenPoint = { x: 0, y: 0, depth: 0 };
    c.project(...horizontalToVector(180, 30), a);
    c.project(...horizontalToVector(180, 20), b);
    expect(a.y).toBeLessThan(b.y);
    // Facing south, east (az 170) is on your left, west (190) on your right.
    c.project(...horizontalToVector(170, 20), a);
    c.project(...horizontalToVector(190, 20), b);
    expect(a.x).toBeLessThan(b.x);
  });

  it('unproject inverts project', () => {
    const c = camera(projection, 33, 47, 100);
    const p: ScreenPoint = { x: 0, y: 0, depth: 0 };
    for (const [az, alt] of [
      [33, 47],
      [10, 60],
      [60, 30],
    ] as const) {
      expect(c.project(...horizontalToVector(az, alt), p)).toBe(true);
      const back = vectorToHorizontal(c.unproject(p.x, p.y));
      expect(back.az).toBeCloseTo(az, 6);
      expect(back.alt).toBeCloseTo(alt, 6);
    }
  });

  it('spans the requested field of view across the short side', () => {
    const c = camera(projection, 0, 0, 60);
    const p: ScreenPoint = { x: 0, y: 0, depth: 0 };
    c.project(...horizontalToVector(30, 0), p); // half the FOV to the right
    expect(p.x).toBeCloseTo(400, 4);
  });

  it('reports the ground region consistently with unproject', () => {
    for (const [az, alt] of [
      [0, 10],
      [90, -20],
      [200, 70],
      [300, 0.5],
    ] as const) {
      const c = camera(projection, az, alt, 100);
      const region = c.groundRegion();
      for (let x = 5; x < 400; x += 39) {
        for (let y = 5; y < 800; y += 53) {
          const ground = c.unproject(x, y)[2] < 0;
          expect(isGroundPixel(region, x, y)).toBe(ground);
        }
      }
    }
  });
});

it('refuses to project points behind a perspective camera', () => {
  const c = camera('perspective', 0, 0);
  expect(c.project(...horizontalToVector(180, 0), { x: 0, y: 0, depth: 0 })).toBe(false);
});
