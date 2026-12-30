import type { Skeleton, XY } from '../domain/types';

/** Conversions between the skeleton's (u, v) frame and local metres. */
type Curve = Pick<Skeleton, 'theta' | 'amplitude' | 'wavelength' | 'phase'>;

export const bend = (s: Curve, u: number) =>
  s.amplitude === 0 ? 0 : s.amplitude * Math.sin((2 * Math.PI * u) / s.wavelength + s.phase);

export function toXY(s: Curve, u: number, v: number): XY {
  const w = v + bend(s, u);
  const c = Math.cos(s.theta);
  const n = Math.sin(s.theta);
  return [u * c - w * n, u * n + w * c];
}

export function toUV(s: Curve, [x, y]: XY): XY {
  const c = Math.cos(s.theta);
  const n = Math.sin(s.theta);
  const u = x * c + y * n;
  return [u, -x * n + y * c - bend(s, u)];
}

/** Direction of the street at u, in radians. */
export function heading(s: Curve, u: number): number {
  const k = (2 * Math.PI) / s.wavelength;
  const slope = s.amplitude === 0 ? 0 : s.amplitude * k * Math.cos(k * u + s.phase);
  return s.theta + Math.atan(slope);
}

/** A line of constant v, with enough points to follow the bend. */
export function along(s: Curve, u0: number, u1: number, v: number, step = 8): XY[] {
  if (s.amplitude === 0) return [toXY(s, u0, v), toXY(s, u1, v)];
  const n = Math.max(1, Math.ceil(Math.abs(u1 - u0) / step));
  return Array.from({ length: n + 1 }, (_, i) => toXY(s, u0 + ((u1 - u0) * i) / n, v));
}

export function cell(s: Curve, u0: number, u1: number, v0: number, v1: number): XY[] {
  const a = along(s, u0, u1, v0);
  const b = along(s, u1, u0, v1);
  return [...a, ...b];
}
