import type { LngLat, Polygon, XY } from '../domain/types';
import { ringArea } from './polygon';
import type { LocalFrame } from './projection';

/** Minimal client for the query endpoint of an ArcGIS REST map service. */

export interface ArcFeature {
  attributes: Record<string, string | number | null>;
  geometry?: { rings?: number[][][]; paths?: number[][][]; x?: number; y?: number };
}

export interface QueryOptions {
  layer: string;
  fields: string[];
  where?: string;
  /** west, south, east, north */
  envelope?: [number, number, number, number];
  point?: LngLat;
  geometry?: boolean;
  /** Simplification tolerance in metres. */
  tolerance?: number;
  limit?: number;
  signal?: AbortSignal;
}

export class ArcGisError extends Error {}

const DEG_PER_METRE = 1 / 111132;
/** The City server queues requests, and some have taken over 25 seconds. */
const TIMEOUT_MS = 60000;

export function queryUrl(o: QueryOptions): string {
  const params = new URLSearchParams({
    where: o.where ?? '1=1',
    outFields: o.fields.join(','),
    outSR: '4326',
    inSR: '4326',
    returnGeometry: String(o.geometry ?? true),
    geometryPrecision: '6',
    // GeoJSON output fails on some City layers; Esri JSON works on all of them.
    f: 'json',
  });
  if (o.envelope) {
    params.set('geometry', o.envelope.map((v) => v.toFixed(6)).join(','));
    params.set('geometryType', 'esriGeometryEnvelope');
    params.set('spatialRel', 'esriSpatialRelIntersects');
  } else if (o.point) {
    params.set('geometry', o.point.map((v) => v.toFixed(6)).join(','));
    params.set('geometryType', 'esriGeometryPoint');
    params.set('spatialRel', 'esriSpatialRelIntersects');
  }
  if (o.tolerance) params.set('maxAllowableOffset', String(o.tolerance * DEG_PER_METRE));
  if (o.limit) params.set('resultRecordCount', String(o.limit));
  return `${o.layer}/query?${params}`;
}

export async function query(o: QueryOptions): Promise<ArcFeature[]> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout;
  const res = await fetch(queryUrl(o), { signal });
  if (!res.ok) throw new ArcGisError(`HTTP ${res.status}`);
  const body = await res.json();
  // ArcGIS reports failures with HTTP 200 and an error object.
  if (body.error) throw new ArcGisError(body.error.message || `Error ${body.error.code}`);
  if (!Array.isArray(body.features)) throw new ArcGisError('Unexpected response');
  return body.features;
}

const open = <T extends number[]>(ring: T[]): T[] => {
  const a = ring[0];
  const b = ring[ring.length - 1];
  return ring.length > 1 && a[0] === b[0] && a[1] === b[1] ? ring.slice(0, -1) : ring;
};

/** Esri polygons list rings flat: clockwise rings are outer, the others are holes. */
export function toPolygons(f: ArcFeature, frame: LocalFrame): Polygon[] {
  const rings = (f.geometry?.rings ?? [])
    .map((r) => open(r).map((c) => frame.toLocal([c[0], c[1]])))
    .filter((r) => r.length >= 3);
  const polygons: Polygon[] = [];
  const holes: XY[][] = [];
  for (const ring of rings) (ringArea(ring) < 0 ? polygons.push([ring]) : holes.push(ring));
  if (polygons.length === 0) return holes.map((r) => [r]);
  for (const hole of holes) {
    const owner =
      polygons.length === 1 ? polygons[0] : (polygons.find((p) => contains(p[0], hole[0])) ?? polygons[0]);
    owner.push(hole);
  }
  return polygons;
}

function contains(ring: XY[], [x, y]: XY): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function toPaths(f: ArcFeature, frame: LocalFrame): XY[][] {
  return (f.geometry?.paths ?? []).map((p) => p.map((c) => frame.toLocal([c[0], c[1]])));
}

export function outerRings(f: ArcFeature): LngLat[][] {
  const rings = (f.geometry?.rings ?? []).map((r) => open(r).map((c): LngLat => [c[0], c[1]]));
  const outer = rings.filter((r) => ringArea(r) < 0);
  return outer.length ? outer : rings;
}

export const text = (v: string | number | null | undefined) => (v == null ? '' : String(v).trim());
