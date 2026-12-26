import { describe, expect, it } from 'vitest';
import { mat3FromQuat, quatFromMat3, quatSlerp } from '../src/math/quat';
import {
  DEG,
  IDENTITY,
  angleBetween,
  mulMat,
  mulVec,
  rotationX,
  rotationY,
  rotationZ,
  slerpUnit,
  transpose,
  wrap180,
  wrap360,
} from '../src/math/vec3';

const close = (a: readonly number[], b: readonly number[], eps = 1e-9): void => {
  a.forEach((v, i) => {
    expect(v).toBeCloseTo(b[i] ?? Number.NaN, -Math.log10(eps));
  });
};

describe('vec3 / mat3', () => {
  it('rotates about z counter-clockwise (x towards y)', () => {
    close(mulVec(rotationZ(90 * DEG), [1, 0, 0]), [0, 1, 0]);
  });

  it('rotates about x (y towards z) and y (z towards x)', () => {
    close(mulVec(rotationX(90 * DEG), [0, 1, 0]), [0, 0, 1]);
    close(mulVec(rotationY(90 * DEG), [0, 0, 1]), [1, 0, 0]);
  });

  it('multiplies matrices in the usual order', () => {
    const m = mulMat(rotationZ(30 * DEG), rotationX(40 * DEG));
    const v: [number, number, number] = [0.3, -0.2, 0.9];
    close(mulVec(m, v), mulVec(rotationZ(30 * DEG), mulVec(rotationX(40 * DEG), v)));
  });

  it('has an orthonormal inverse equal to its transpose', () => {
    const m = mulMat(rotationY(0.7), rotationZ(-1.1));
    close(mulMat(m, transpose(m)), IDENTITY);
  });

  it('slerps along the great circle at constant speed', () => {
    const mid = slerpUnit([1, 0, 0], [0, 1, 0], 0.5);
    close(mid, [Math.SQRT1_2, Math.SQRT1_2, 0]);
    expect(angleBetween([1, 0, 0], slerpUnit([1, 0, 0], [0, 1, 0], 0.25))).toBeCloseTo(Math.PI / 8, 12);
  });

  it('wraps angles', () => {
    expect(wrap360(-10)).toBe(350);
    expect(wrap360(720)).toBe(0);
    expect(wrap180(190)).toBe(-170);
    expect(wrap180(180)).toBe(180);
  });
});

describe('quaternions', () => {
  it('round-trips matrices, including near-180° rotations', () => {
    for (const m of [rotationZ(0.3), mulMat(rotationX(2.9), rotationY(-0.4)), rotationY(Math.PI - 1e-6)]) {
      close(mat3FromQuat(quatFromMat3(m)), m, 1e-6);
    }
  });

  it('slerps halfway between two rotations', () => {
    const a = quatFromMat3(rotationZ(0));
    const b = quatFromMat3(rotationZ(80 * DEG));
    close(mat3FromQuat(quatSlerp(a, b, 0.5)), rotationZ(40 * DEG), 1e-9);
  });

  it('takes the short way round when quaternions have opposite signs', () => {
    const a = quatFromMat3(rotationZ(10 * DEG));
    const b = quatFromMat3(rotationZ(20 * DEG)).map((x) => -x) as [number, number, number, number];
    close(mat3FromQuat(quatSlerp(a, b, 0.5)), rotationZ(15 * DEG), 1e-9);
  });
});
