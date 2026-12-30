import type { LngLat, XY } from '../domain/types';

/**
 * A flat metric frame around one site. Over a few kilometres the error against
 * the ellipsoid is well below the accuracy of the source data.
 */
export interface LocalFrame {
  origin: LngLat;
  toLocal(p: LngLat): XY;
  toLngLat(p: XY): LngLat;
}

export function createFrame(origin: LngLat): LocalFrame {
  const phi = (origin[1] * Math.PI) / 180;
  const perLat = 111132.92 - 559.82 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi);
  const perLng = 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi);
  return {
    origin,
    toLocal: ([lng, lat]) => [(lng - origin[0]) * perLng, (lat - origin[1]) * perLat],
    toLngLat: ([x, y]) => [origin[0] + x / perLng, origin[1] + y / perLat],
  };
}

export function frameFor(ring: LngLat[]): LocalFrame {
  const lngs = ring.map((p) => p[0]);
  const lats = ring.map((p) => p[1]);
  return createFrame([
    (Math.min(...lngs) + Math.max(...lngs)) / 2,
    (Math.min(...lats) + Math.max(...lats)) / 2,
  ]);
}
