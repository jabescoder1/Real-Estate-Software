import type { LngLat, Site } from '../domain/types';
import { describeZone } from '../domain/zoning';
import { outerRings, query, text } from '../geo/arcgis';
import { area, pointInPolygon, selfIntersects } from '../geo/polygon';
import { frameFor } from '../geo/projection';
import { GEOCODER, LAND_RECORDS, LAYERS } from './sources';

export const MIN_SITE_M2 = 600;
export const MAX_SITE_M2 = 1_000_000;
const OTTAWA = { west: -76.4, south: 44.95, east: -75.2, north: 45.56 };

export function siteArea(ring: LngLat[]): number {
  const frame = frameFor(ring);
  return area([ring.map(frame.toLocal)]);
}

/** Returns why a boundary cannot be used, or null when it can. */
export function siteProblem(ring: LngLat[]): string | null {
  if (ring.length < 3) return 'A boundary needs at least three corners.';
  if (ring.some(([x, y]) => x < OTTAWA.west || x > OTTAWA.east || y < OTTAWA.south || y > OTTAWA.north)) {
    return 'This land is outside Ottawa. The app only has data for the City of Ottawa.';
  }
  const local = ring.map(frameFor(ring).toLocal);
  if (selfIntersects(local)) return 'The boundary crosses itself. Move a corner to fix it.';
  const m2 = area([local]);
  if (m2 < MIN_SITE_M2) return `This is ${Math.round(m2)} m². The smallest site is ${MIN_SITE_M2} m².`;
  if (m2 > MAX_SITE_M2) {
    return `This is ${Math.round(m2 / 10000)} ha. The largest site is ${MAX_SITE_M2 / 10000} ha, so draw the part you want.`;
  }
  return null;
}

/** Every City land record, for the map and for picking. */
export async function loadRecords(): Promise<Site[]> {
  const [rural, expansion] = await Promise.all([
    query({ layer: LAND_RECORDS.rural.url, fields: LAND_RECORDS.rural.fields, tolerance: LAND_RECORDS.rural.tolerance }),
    query({ layer: LAND_RECORDS.expansion.url, fields: LAND_RECORDS.expansion.fields, tolerance: LAND_RECORDS.expansion.tolerance }),
  ]);
  const sites: Site[] = [];
  for (const f of rural) {
    const a = f.attributes;
    const id = text(a.OBJECTID);
    outerRings(f).forEach((ring, i) =>
      sites.push({
        id: `rural-${id}${i ? `-${i}` : ''}`,
        name: text(a.VILLAGE) ? `${capitals(text(a.VILLAGE))}, land record ${id}` : `Rural land record ${id}`,
        origin: 'city-record',
        ring,
        record: present({
          'Development status': text(a.DEV_STATUS_EN),
          'City unit potential': Number(a.UNIT_POTEN) > 0 ? text(a.UNIT_POTEN) : '',
          'Unit type': text(a.UNIT_TYPE),
        }),
        source: LAND_RECORDS.rural.source,
      }),
    );
  }
  for (const f of expansion) {
    const id = text(f.attributes.OBJECTID);
    outerRings(f).forEach((ring, i) =>
      sites.push({
        id: `expansion-${id}${i ? `-${i}` : ''}`,
        name: `Urban expansion area ${id}`,
        origin: 'city-record',
        ring,
        record: present({ Designation: text(f.attributes.DESIGN_EN) }),
        source: LAND_RECORDS.expansion.source,
      }),
    );
  }
  return sites.filter((s) => s.ring.length >= 3);
}

/** The zoning polygon under a point. It is a planning area, not a legal parcel. */
export async function zoningAreaAt(point: LngLat, signal?: AbortSignal): Promise<Site | null> {
  const [f] = await query({ layer: LAYERS.zoning.url, fields: ['OBJECTID', ...LAYERS.zoning.fields], point, tolerance: 0.5, signal });
  if (!f) return null;
  const rings = outerRings(f);
  const ring = rings.find((r) => pointInPolygon(point, [r])) ?? rings[0];
  if (!ring) return null;
  const code = text(f.attributes.ZN_CODE2);
  const name = text(f.attributes.ZNAME_EN);
  return {
    id: `zone-${text(f.attributes.OBJECTID)}`,
    name: `Zoning area ${code}`,
    origin: 'zoning-area',
    ring,
    record: { Zone: `${code}, ${name}`, Rule: describeZone(code, name).summary },
    source: LAYERS.zoning.source,
  };
}

export interface Place {
  label: string;
  at: LngLat;
}

export async function searchPlaces(input: string, signal: AbortSignal): Promise<Place[]> {
  const params = new URLSearchParams({ SingleLine: input, outSR: '4326', maxLocations: '5', f: 'json' });
  const res = await fetch(`${GEOCODER}?${params}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(body.error.message);
  const seen = new Set<string>();
  return (body.candidates ?? [])
    .map((c: { address: string; location: { x: number; y: number } }) => ({
      label: capitals(c.address),
      at: [c.location.x, c.location.y] as LngLat,
    }))
    .filter((p: Place) => !seen.has(p.label) && seen.add(p.label));
}

/** Reads the largest polygon from a GeoJSON file. */
export function siteFromGeoJson(source: string, fileName: string): Site {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    throw new Error('This file is not valid GeoJSON.');
  }
  const rings: LngLat[][] = [];
  const visit = (g: unknown) => {
    if (!g || typeof g !== 'object') return;
    const o = g as { type?: string; features?: unknown[]; geometry?: unknown; geometries?: unknown[]; coordinates?: unknown };
    if (o.features) o.features.forEach(visit);
    if (o.geometries) o.geometries.forEach(visit);
    if (o.geometry) visit(o.geometry);
    if (o.type === 'Polygon') rings.push((o.coordinates as LngLat[][])[0]);
    if (o.type === 'MultiPolygon') (o.coordinates as LngLat[][][]).forEach((p) => rings.push(p[0]));
  };
  visit(data);
  const clean = rings
    .filter((r) => Array.isArray(r) && r.length >= 4 && r.every((p) => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1])))
    .map((r) => r.slice(0, -1).map((p): LngLat => [p[0], p[1]]));
  if (clean.length === 0) throw new Error('No polygon found in this file.');
  // Projected coordinates are far outside the range of degrees.
  if (Math.abs(clean[0][0][0]) > 180) throw new Error('Coordinates must be longitude and latitude (WGS 84).');
  const ring = clean.sort((a, b) => siteArea(b) - siteArea(a))[0];
  return { id: `import-${hash(ring)}`, name: fileName.replace(/\.(geo)?json$/i, ''), origin: 'imported', ring };
}

/** The same boundary always gets the same id, so saved proposals are found again. */
export function hash(ring: LngLat[]): string {
  let h = 2166136261;
  for (const c of ring.flat()) h = Math.imul(h ^ Math.round(c * 1e6), 16777619);
  return (h >>> 0).toString(36);
}

const capitals = (s: string) => s.toLowerCase().replace(/(^|[\s,(-])\p{L}/gu, (c) => c.toUpperCase());
const present = (r: Record<string, string>) => Object.fromEntries(Object.entries(r).filter(([, v]) => v));
