import type { Feature, FeatureCollection, Position } from 'geojson';
import type { LayerSpecification } from 'maplibre-gl';
import type { Building, Lot, Plan, Polygon, XY } from '../domain/types';
import { HOMES, isApartment } from '../domain/housing';
import { footprint } from '../generate/detail';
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

// ── Layers ──────────────────────────────────────────────────────────────

export const PLAN_SOURCES = ['ground', 'lots', 'lines', 'buildings', 'trees'] as const;

const kindIs = (kind: string) => ['==', ['get', 'kind'], kind] as ['==', ['get', string], string];
const fill = (source: string, kind: string, colour: string, opacity = 1): LayerSpecification => ({
  id: `plan-${kind}`,
  type: 'fill',
  source,
  filter: kindIs(kind),
  paint: { 'fill-color': colour, 'fill-opacity': opacity },
});

/** Layers that the 3D model replaces. The rest are the ground in both views. */
export const FLAT = ['plan-shadow', 'plan-body', 'plan-ridge', 'plan-trees'];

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
];
