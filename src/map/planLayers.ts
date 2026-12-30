import type { Feature, FeatureCollection, Position } from 'geojson';
import type { LayerSpecification } from 'maplibre-gl';
import type { Building, Lot, Plan, Polygon, XY } from '../domain/types';
import { HOMES, isApartment } from '../domain/housing';
import { STOREY_HEIGHT } from '../domain/zoning';
import { footprint } from '../generate/detail';
import { mulberry } from '../generate/random';
import type { LocalFrame } from '../geo/projection';

/** Turns a plan into map features. Colours and stacking order live in the layer list below. */

export const collection = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features });

export function toFeature(frame: LocalFrame, polygon: Polygon, properties: Record<string, unknown> = {}): Feature {
  const coordinates = polygon.map((ring) => {
    const out: Position[] = ring.map((p) => frame.toLngLat(p));
    out.push(out[0]);
    return out;
  });
  return { type: 'Feature', properties, geometry: { type: 'Polygon', coordinates } };
}

export const toLine = (frame: LocalFrame, path: XY[], properties: Record<string, unknown> = {}): Feature => ({
  type: 'Feature',
  properties,
  geometry: { type: 'LineString', coordinates: path.map((p) => frame.toLngLat(p)) },
});

const mixColour = (a: string, b: string, t: number) => {
  const part = (s: string, i: number) => parseInt(s.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(part(a, i) * (1 - t) + part(b, i) * t).toString(16).padStart(2, '0')).join('')}`;
};

export interface PlanData {
  ground: FeatureCollection;
  lots: FeatureCollection;
  lines: FeatureCollection;
  buildings: FeatureCollection;
  trees: FeatureCollection;
}

export function planFeatures(plan: Plan, site: Polygon, frame: LocalFrame): PlanData {
  const f = (polygons: Polygon[], kind: string) => polygons.map((p) => toFeature(frame, p, { kind }));
  const ground = [
    ...f([site], 'site'),
    ...plan.open.flatMap((o) => [...f([o.polygon], o.kind), ...f(o.water ?? [], 'water')]),
    ...f(plan.rightOfWay, 'row'),
    ...f(plan.sidewalks, 'sidewalk'),
    ...f(plan.pavement, 'pavement'),
    ...f(plan.crosswalks, 'crosswalk'),
  ];
  const lots = plan.lots.map((l) =>
    toFeature(frame, l.polygon, { id: l.id, colour: mixColour('#f6f7f2', HOMES[l.type].colour, 0.2) }),
  );
  const lines: Feature[] = [
    ...plan.driveways.map((d) => toFeature(frame, d, { kind: 'driveway' })),
    ...plan.roads.map((r) => toLine(frame, r.path, { kind: 'road', id: r.id, roadClass: r.roadClass })),
  ];
  const buildings: Feature[] = [];
  for (const l of plan.lots) {
    const colour = HOMES[l.type].colour;
    const shape = footprint(l.building);
    const drop = Math.min(9, l.building.storeys * 0.75);
    buildings.push(
      toFeature(frame, [shape.map(([x, y]): XY => [x + drop * 0.75, y - drop * 0.65])], { kind: 'shadow' }),
      toFeature(frame, [shape], { kind: 'body', id: l.id, colour }),
      ...roofLines(l).map((path) => toLine(frame, path, { kind: 'ridge' })),
    );
  }
  const trees = plan.trees.map(([x, y, r]): Feature => ({
    type: 'Feature',
    properties: { r },
    geometry: { type: 'Point', coordinates: frame.toLngLat([x, y]) },
  }));
  return { ground: collection(ground), lots: collection(lots), lines: collection(lines), buildings: collection(buildings), trees: collection(trees) };
}

const place = (b: Building, x: number, y: number): XY => {
  const c = Math.cos(b.angle);
  const s = Math.sin(b.angle);
  return [b.centre[0] + x * c - y * s, b.centre[1] + x * s + y * c];
};

/** Hip roof lines for houses, a parapet for apartment buildings. */
function roofLines(l: Lot): XY[][] {
  const b = l.building;
  const w = b.width / 2;
  const d = b.depth / 2;
  if (isApartment(l.type)) {
    const inner = footprint(b, 1.1);
    return [[...inner, inner[0]]];
  }
  const long = w >= d;
  const inset = Math.min(w, d);
  const a = long ? [-(w - inset), 0] : [0, -(d - inset)];
  const z = [-a[0], -a[1]];
  const corners = [[-w, -d], [w, -d], [w, d], [-w, d]];
  const nearest = long ? [a, z, z, a] : [a, a, z, z];
  return [
    [place(b, a[0], a[1]), place(b, z[0], z[1])],
    ...corners.map((c, i) => [place(b, c[0], c[1]), place(b, nearest[i][0], nearest[i][1])]),
  ];
}

// ── 3D ──────────────────────────────────────────────────────────────────

const WALLS = ['#f4f1ea', '#ece6da', '#e4e3de', '#dcd3c4', '#f1eeea', '#cfc9bf'];
const CARS = ['#2b3336', '#e9ebea', '#8d979b', '#7a2f35', '#34506b', '#c9ced0'];

/** Buildings, trees and parked cars as stacked blocks. */
export function massing(plan: Plan, frame: LocalFrame): FeatureCollection {
  const random = mulberry(plan.skeleton.seed + 91);
  const out: Feature[] = [];
  const block = (ring: XY[], base: number, height: number, colour: string, id?: string) =>
    out.push(toFeature(frame, [ring], { base, height, colour, ...(id ? { id } : {}) }));

  for (const l of plan.lots) {
    const b = l.building;
    const storey = STOREY_HEIGHT[l.type];
    const wall = WALLS[Math.floor(random() * WALLS.length)];
    const roof = mixColour(HOMES[l.type].colour, '#2a302e', 0.18);
    if (isApartment(l.type)) {
      for (let s = 0; s < b.storeys; s++) {
        const z = s * storey;
        // Glass set back behind a floor slab reads as rows of windows and balconies.
        block(footprint(b, s === 0 ? 1.4 : 0.9), z, z + storey - 0.55, s === 0 ? '#5d6f76' : '#8fa5ad', l.id);
        block(footprint(b), z + storey - 0.55, z + storey, wall, l.id);
      }
      const top = b.storeys * storey;
      block(footprint(b, 0.4), top, top + 0.9, roof, l.id);
      block(footprint({ ...b, width: b.width * 0.3, depth: b.depth * 0.4 }), top + 0.9, top + 3.4, '#b9bfbd', l.id);
    } else {
      const eaves = b.storeys * (storey - 0.9);
      block(footprint(b), 0, eaves, wall, l.id);
      const half = Math.min(b.width, b.depth) / 2;
      const steps = 7;
      const rise = half * 0.55;
      for (let s = 0; s < steps; s++) {
        block(footprint(b, -0.45 + ((half + 0.2) * s) / steps), eaves + (rise * s) / steps, eaves + (rise * (s + 1)) / steps, roof, l.id);
      }
      const [ix, iy] = l.inward;
      const along: XY = [iy, -ix];
      // The garage door sits where the driveway meets the house.
      const front = (b.centre[0] - l.front[0]) * ix + (b.centre[1] - l.front[1]) * iy - b.depth / 2;
      const rel = (b.centre[0] - l.front[0]) * along[0] + (b.centre[1] - l.front[1]) * along[1];
      const doorWidth = { estate: 5.4, detached: 4.8, semi: 2.7, town: 2.6 }[l.type as 'estate'];
      const at = (a: number, i: number): XY => [l.front[0] + along[0] * a + ix * i, l.front[1] + along[1] * a + iy * i];
      const box = (a: number, i: number, w: number, d: number) => [at(a - w / 2, i - d / 2), at(a + w / 2, i - d / 2), at(a + w / 2, i + d / 2), at(a - w / 2, i + d / 2)];
      const edge = rel - b.width / 2 + 0.6;
      block(box(edge + doorWidth / 2, front, doorWidth, 0.24), 0, 2.3, '#9aa3a1', l.id);
      const right = rel + b.width / 2;
      if (right - (edge + doorWidth) > 1.6) block(box(edge + doorWidth + 0.9, front, 0.95, 0.24), 0, 2.2, '#4a3f3a', l.id);
      for (let s = 1; s < b.storeys; s++) {
        for (let a = rel - b.width / 2 + 1.5; a < right - 0.9; a += 2.6) {
          block(box(a, front, 1.3, 0.2), s * (storey - 0.9) + 0.8, s * (storey - 0.9) + 2.2, '#5d6f76', l.id);
        }
      }
      if (front > 5.2 && random() < 0.45) {
        const colour = CARS[Math.floor(random() * CARS.length)];
        const lane = edge + Math.min(1.4, doorWidth / 2);
        block(box(lane, front - 3, 1.8, 4.4), 0.25, 0.95, colour);
        block(box(lane, front - 2.8, 1.6, 2.3), 0.95, 1.5, '#2f3a3f');
      }
    }
  }
  for (const [x, y, r] of plan.trees) {
    const ring = (radius: number, turn: number): XY[] =>
      Array.from({ length: 7 }, (_, i): XY => [x + radius * Math.cos((i / 7) * 2 * Math.PI + turn), y + radius * Math.sin((i / 7) * 2 * Math.PI + turn)]);
    const h = 2.4 + r * 1.9;
    const green = ['#7f9c69', '#8ba873', '#73915f'][Math.floor(random() * 3)];
    block(ring(0.22, 0), 0, h * 0.35, '#7b6a58');
    block(ring(r * 0.78, 0.2), h * 0.3, h * 0.5, mixColour(green, '#2f4a33', 0.18));
    block(ring(r, 0.6), h * 0.5, h * 0.78, green);
    block(ring(r * 0.62, 0), h * 0.78, h, mixColour(green, '#ffffff', 0.1));
  }
  return collection(out);
}

// ── Layers ──────────────────────────────────────────────────────────────

export const PLAN_SOURCES = ['ground', 'lots', 'lines', 'buildings', 'trees', 'massing'] as const;

const kindIs = (kind: string) => ['==', ['get', 'kind'], kind] as ['==', ['get', string], string];
const fill = (source: string, kind: string, colour: string, opacity = 1): LayerSpecification => ({
  id: `plan-${kind}`,
  type: 'fill',
  source,
  filter: kindIs(kind),
  paint: { 'fill-color': colour, 'fill-opacity': opacity },
});

/** `flat` layers hide in 3D and `solid` layers show only in 3D. The rest are always on. */
export const FLAT = ['plan-shadow', 'plan-body', 'plan-ridge', 'plan-trees'];
export const SOLID = ['plan-massing'];

/** Metres to pixels at Ottawa's latitude: the size on screen doubles with each zoom level. */
const metres = (value: unknown) => {
  const perMetre = (z: number) => 2 ** z / (78271.517 * Math.cos((45.35 * Math.PI) / 180));
  return ['interpolate', ['exponential', 2], ['zoom'], 12, ['*', value, perMetre(12)], 22, ['*', value, perMetre(22)]] as never;
};

export const planLayerSpecs: LayerSpecification[] = [
  fill('ground', 'site', '#dbe3cd'),
  fill('ground', 'green', '#d5dfc4'),
  fill('ground', 'park', '#bcd59f'),
  fill('ground', 'pond', '#cbdab8'),
  fill('ground', 'water', '#8dbdcf'),
  fill('ground', 'row', '#dde2d2'),
  { id: 'plan-lots', type: 'fill', source: 'lots', paint: { 'fill-color': ['get', 'colour'] } },
  fill('lines', 'driveway', '#d3d3cc'),
  fill('ground', 'sidewalk', '#f7f6f1'),
  fill('ground', 'pavement', '#b4b9b6'),
  fill('ground', 'crosswalk', '#ffffff'),
  { id: 'plan-lot-lines', type: 'line', source: 'lots', paint: { 'line-color': '#7f8a83', 'line-width': metres(0.22), 'line-opacity': 0.75 } },
  {
    id: 'plan-centreline',
    type: 'line',
    source: 'lines',
    filter: ['all', kindIs('road'), ['==', ['get', 'roadClass'], 'collector']],
    paint: { 'line-color': '#f3d470', 'line-width': metres(0.3) },
  },
  fill('buildings', 'shadow', '#1d2a26', 0.2),
  { id: 'plan-body', type: 'fill', source: 'buildings', filter: kindIs('body'), paint: { 'fill-color': ['get', 'colour'] } },
  { id: 'plan-ridge', type: 'line', source: 'buildings', filter: kindIs('ridge'), minzoom: 15, paint: { 'line-color': '#ffffff', 'line-opacity': 0.5, 'line-width': metres(0.28) } },
  {
    id: 'plan-trees',
    type: 'circle',
    source: 'trees',
    paint: {
      'circle-radius': metres(['get', 'r']),
      'circle-color': '#6d9159',
      'circle-opacity': 0.72,
      'circle-pitch-alignment': 'map',
      'circle-stroke-color': '#4f7242',
      'circle-stroke-width': metres(0.18),
      'circle-stroke-opacity': 0.6,
    },
  },
  {
    id: 'plan-massing',
    type: 'fill-extrusion',
    source: 'massing',
    layout: { visibility: 'none' },
    paint: {
      'fill-extrusion-color': ['get', 'colour'],
      'fill-extrusion-base': ['get', 'base'],
      'fill-extrusion-height': ['get', 'height'],
      'fill-extrusion-vertical-gradient': true,
    },
  },
];
