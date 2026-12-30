import type {
  Building,
  HomeType,
  Lot,
  OpenSpace,
  Plan,
  PlanMetrics,
  Polygon,
  Road,
  Skeleton,
  XY,
} from '../domain/types';
import { HOME_TYPES, HOMES, homeArea, isApartment, SQFT_PER_M2 } from '../domain/housing';
import {
  area,
  bounds,
  bufferLines,
  centroid,
  distance,
  intersect,
  lineLength,
  offset,
  pointInPolygon,
  subtract,
  totalArea,
  union,
} from '../geo/polygon';
import { coverAt } from '../geo/terrain';
import type { Context } from './context';
import { along, cell, heading, toXY } from './frame';
import { COLLECTOR_ROW, crossingPath, rowOf, type LotSeed, type Network } from './layout';
import { mulberry } from './random';

/** Makes exact geometry for the winning layout: lots, buildings, streets, trees. */

const PAVEMENT = { local: 8.5, collector: 11 };
const SIDEWALK = { gap: 1.6, width: 1.8 };
const CURB_RADIUS = 6;
const BULB_RADIUS = 11;
/** Outer lots may run deeper to use land that would otherwise be a sliver. */
const OUTER_STRETCH = 1.55;
export const GARAGE_M2: Partial<Record<HomeType, number>> = { estate: 45, detached: 36, semi: 20, town: 18 };

export function detailPlan(
  ctx: Context,
  sk: Skeleton,
  net: Network,
  seeds: LotSeed[],
  candidates: number,
): Plan {
  const roads = roadList(sk, net);
  const bulbs = net.deadEnds.map((p) => circle(p, BULB_RADIUS));
  const rightOfWay = intersect(
    union([
      ...roads.flatMap((r) => bufferLines([r.path], r.row / 2, r.kind === 'connector' ? 'butt' : 'round')),
      ...net.deadEnds.map((p) => circle(p, BULB_RADIUS + 3)),
    ]),
    [ctx.site],
  );
  const pavement = curbReturns(
    union([...roads.flatMap((r) => bufferLines([r.path], r.pavement / 2)), ...bulbs]),
  );
  const walkOuter = offset(pavement, SIDEWALK.gap + SIDEWALK.width, true);
  const walkInner = offset(pavement, SIDEWALK.gap, true);
  const sidewalks = roads.length ? intersect(subtract(walkOuter, walkInner), rightOfWay) : [];

  const open = reserveSpaces(ctx, sk, rightOfWay);
  const taken = union([...rightOfWay, ...open.map((o) => o.polygon)]);
  const available = subtract(ctx.developable, taken);
  const lots = makeLots(ctx, sk, seeds, available);

  const used = union([...taken, ...lots.map((l) => l.polygon)]);
  subtract([ctx.site], used)
    .filter((p) => area(p) > 6)
    .forEach((polygon, i) => open.push({ id: `green-${i}`, kind: 'green', polygon, areaM2: area(polygon) }));

  const plan: Plan = {
    skeleton: sk,
    lots,
    roads,
    rightOfWay,
    pavement,
    sidewalks,
    driveways: [],
    crosswalks: crosswalks(sk, net),
    open,
    trees: [],
    developable: ctx.developable,
    accessPoints: net.connectors.map((c) => ({ at: c.path[c.path.length - 1], road: c.road })),
    metrics: {} as PlanMetrics,
  };
  return refresh(plan, ctx, { maxGradePct: net.maxGradePct, candidates });
}

/** Recalculate everything that follows from the lots. Call after any edit. */
export function refresh(
  plan: Plan,
  ctx: Context,
  keep: Pick<PlanMetrics, 'maxGradePct' | 'candidates'> = plan.metrics,
): Plan {
  const driveways = plan.lots.flatMap((l) => driveway(plan.skeleton, l));
  const next = { ...plan, driveways };
  const sum = (kind: OpenSpace['kind']) =>
    plan.open.reduce((s, o) => s + (o.kind === kind ? o.areaM2 : 0), 0);
  const unitsByType = Object.fromEntries(
    HOME_TYPES.map((t) => [t, plan.lots.reduce((s, l) => s + (l.type === t ? l.units : 0), 0)]),
  ) as Record<HomeType, number>;
  const units = HOME_TYPES.reduce((s, t) => s + unitsByType[t], 0);
  const siteArea = area(ctx.site);
  return {
    ...next,
    trees: plantTrees(ctx, next),
    metrics: {
      siteArea,
      developableArea: totalArea(ctx.developable),
      units,
      unitsByType,
      unitsPerHa: units / (siteArea / 10000),
      roadLength: plan.roads.reduce((s, r) => s + lineLength(r.path), 0),
      lotArea: plan.lots.reduce((s, l) => s + area(l.polygon), 0),
      roadArea: totalArea(plan.rightOfWay),
      parkArea: sum('park'),
      pondArea: sum('pond'),
      greenArea: sum('green'),
      maxGradePct: keep.maxGradePct,
      candidates: keep.candidates,
    },
  };
}

// ── Streets ─────────────────────────────────────────────────────────────

function roadList(sk: Skeleton, net: Network): Road[] {
  if (sk.frontage) return [];
  const roads: Road[] = [];
  net.streets.forEach((spans, index) =>
    spans.forEach((s, i) =>
      roads.push({
        id: `street-${index}-${i}`,
        kind: 'street',
        index,
        roadClass: 'local',
        path: along(sk, s.u0, s.u1, sk.streets[index]),
        row: sk.localRow,
        pavement: PAVEMENT.local,
      }),
    ),
  );
  const classOf = (crossing: number) => (crossing === sk.spine ? 'collector' : 'local') as Road['roadClass'];
  for (const { crossing, band } of net.links) {
    roads.push({
      id: `crossing-${crossing}-${band}`,
      kind: 'crossing',
      index: crossing,
      roadClass: classOf(crossing),
      path: crossingPath(sk, crossing, sk.streets[band - 1], sk.streets[band]),
      row: rowOf(sk, crossing),
      pavement: PAVEMENT[classOf(crossing)],
    });
  }
  net.connectors.forEach((c, i) => {
    const crossing = c.through?.crossing ?? -1;
    const cls = crossing >= 0 ? classOf(crossing) : 'local';
    roads.push({
      id: `connector-${i}`,
      kind: 'connector',
      index: crossing,
      roadClass: cls,
      path: c.path,
      row: cls === 'collector' ? COLLECTOR_ROW : sk.localRow,
      pavement: PAVEMENT[cls],
    });
  });
  return roads;
}

/** Closing the shape by the curb radius rounds the inside corners of intersections. */
const curbReturns = (polys: Polygon[]) => offset(offset(polys, CURB_RADIUS, true), -CURB_RADIUS, true);

function circle([x, y]: XY, r: number, n = 28): Polygon {
  return [
    Array.from({ length: n }, (_, i): XY => [
      x + r * Math.cos((2 * Math.PI * i) / n),
      y + r * Math.sin((2 * Math.PI * i) / n),
    ]),
  ];
}

function crosswalks(sk: Skeleton, net: Network): Polygon[] {
  if (sk.frontage || sk.spine < 0) return [];
  const u = sk.crossings[sk.spine];
  const half = PAVEMENT.collector / 2;
  const out: Polygon[] = [];
  const legs = [
    ...net.links.filter((l) => l.crossing === sk.spine).flatMap((l) => [
      { v: sk.streets[l.band - 1], dir: 1 },
      { v: sk.streets[l.band], dir: -1 },
    ]),
  ];
  for (const { v, dir } of legs) {
    const from = v + dir * (PAVEMENT.local / 2 + 2.2);
    for (let x = -half + 0.7; x < half - 0.4; x += 1.2) {
      out.push([cell(sk, u + x, u + x + 0.6, from, from + dir * 3)]);
    }
  }
  return out;
}

// ── Open space ──────────────────────────────────────────────────────────

function reserveSpaces(ctx: Context, sk: Skeleton, rightOfWay: Polygon[]): OpenSpace[] {
  return sk.reserves.flatMap((r, i) => {
    const band = sk.bands[r.band];
    const shape: Polygon = [cell(sk, r.u0, r.u1, band.v0, band.v0 + band.depth)];
    return subtract(intersect([shape], ctx.developable), rightOfWay)
      .filter((p) => area(p) > 60)
      .map((polygon, j) => ({
        id: `${r.kind}-${i}-${j}`,
        kind: r.kind,
        polygon,
        areaM2: area(polygon),
        ...(r.kind === 'pond'
          ? { water: offset(offset(offset([polygon], -5), -8, true), 8, true) }
          : {}),
      }));
  });
}

// ── Lots and buildings ──────────────────────────────────────────────────

export function makeLots(ctx: Context, sk: Skeleton, seeds: LotSeed[], available: Polygon[]): Lot[] {
  const counters = new Map<string, number>();
  const lots: Lot[] = [];
  for (const s of seeds) {
    const reach = s.depth * (s.outer && !isApartment(s.type) ? OUTER_STRETCH : 1);
    const shape: Polygon = [cell(sk, s.u0, s.u1, s.vFront, s.vFront + s.side * reach)];
    const piece = intersect([shape], available).sort((a, b) => area(b) - area(a))[0];
    if (!piece || area(piece) < 0.6 * (s.u1 - s.u0) * s.depth) continue;
    const building = placeBuilding(ctx, sk, s, piece);
    if (!building) continue;
    const mid = (s.u0 + s.u1) / 2;
    const facing = heading(sk, mid) + (s.side * Math.PI) / 2;
    const n = (counters.get(s.blockId) ?? 0) + 1;
    counters.set(s.blockId, n);
    const width = s.u1 - s.u0;
    lots.push({
      id: `${s.blockId}-${n}`,
      blockId: s.blockId,
      type: s.type,
      polygon: piece,
      front: toXY(sk, mid, s.vFront),
      inward: [Math.cos(facing), Math.sin(facing)],
      width,
      depth: area(piece) / width,
      building,
      units: s.units,
    });
  }
  return lots;
}

/** Footprint depth that gives the target floor area, including an attached garage. */
export function houseDepth(type: HomeType, areaSqft: number, width: number, storeys: number): number {
  const depth = (areaSqft / SQFT_PER_M2 + (GARAGE_M2[type] ?? 0)) / storeys / width;
  return Math.max(7, Math.min(20, depth));
}

function placeBuilding(ctx: Context, sk: Skeleton, s: LotSeed, lot: Polygon): Building | null {
  const spec = HOMES[s.type];
  const full = s.b1 - s.b0;
  const target = isApartment(s.type)
    ? spec.buildingDepth
    : houseDepth(s.type, homeArea(ctx.programme, s.type), full, s.storeys);
  const u = (s.b0 + s.b1) / 2;
  const angle = heading(sk, u);
  for (const [setback, dScale, wScale] of [
    [spec.frontSetback, 1, 1],
    [spec.frontSetback, 0.85, 1],
    [spec.frontSetback - 1.5, 0.75, 1],
    [spec.frontSetback, 0.85, 0.85],
    [spec.frontSetback - 1.5, 0.7, 0.75],
  ]) {
    const depth = Math.min(target * dScale, s.depth - setback - 3);
    if (depth < 6.5) continue;
    const building: Building = {
      centre: toXY(sk, u, s.vFront + s.side * (setback + depth / 2)),
      width: full * wScale,
      depth,
      angle,
      storeys: s.storeys,
    };
    if (buildingFits(building, lot)) return building;
  }
  return null;
}

export function footprint(b: Building, shrink = 0): XY[] {
  const c = Math.cos(b.angle);
  const s = Math.sin(b.angle);
  const w = b.width / 2 - shrink;
  const d = b.depth / 2 - shrink;
  return (
    [
      [-w, -d],
      [w, -d],
      [w, d],
      [-w, d],
    ] as XY[]
  ).map(([x, y]) => [b.centre[0] + x * c - y * s, b.centre[1] + x * s + y * c]);
}

/** Attached homes touch the lot line, so a small tolerance is allowed. */
export const buildingFits = (b: Building, lot: Polygon) =>
  footprint(b, 0.35).every((p) => pointInPolygon(p, lot));

function driveway(sk: Skeleton, lot: Lot): Polygon[] {
  const b = lot.building;
  const [ix, iy] = lot.inward;
  const along: XY = [iy, -ix];
  const at = (p: XY, a: number, i: number): XY => [p[0] + along[0] * a + ix * i, p[1] + along[1] * a + iy * i];
  // Distance from the street line back to the curb.
  const boulevard = sk.frontage ? 4 : sk.localRow / 2 - PAVEMENT.local / 2 + 0.3;
  const rel = (b.centre[0] - lot.front[0]) * along[0] + (b.centre[1] - lot.front[1]) * along[1];
  const inset = (b.centre[0] - lot.front[0]) * ix + (b.centre[1] - lot.front[1]) * iy;

  if (isApartment(lot.type)) {
    const side = lot.width / 2 - 3.6;
    const back = Math.min(lot.depth - 1.5, inset + b.depth / 2 + (lot.type === 'condo' ? 18 : 14));
    const start = inset + b.depth / 2 + 2;
    if (back - start < 5) return [];
    const lane = [at(lot.front, side - 3, -boulevard), at(lot.front, side + 3, -boulevard), at(lot.front, side + 3, start + 1), at(lot.front, side - 3, start + 1)];
    const court = [at(lot.front, -side, start), at(lot.front, side + 3, start), at(lot.front, side + 3, back), at(lot.front, -side, back)];
    return [...bridge(lane, lot, boulevard), ...intersect([[court]], [lot.polygon])];
  }
  const width = { estate: 6, detached: 5.4, semi: 3.2, town: 3 }[lot.type as 'estate' | 'detached' | 'semi' | 'town'];
  const edge = rel - b.width / 2 + 0.4;
  const to = inset - b.depth / 2;
  if (to < 1) return [];
  return [
    [
      [at(lot.front, edge, -boulevard), at(lot.front, edge + width, -boulevard), at(lot.front, edge + width, to), at(lot.front, edge, to)],
    ],
  ];
}

/** Keep a lane inside its lot, apart from the short run across the boulevard. */
function bridge(lane: XY[], lot: Lot, boulevard: number): Polygon[] {
  const [ix, iy] = lot.inward;
  const inside = intersect([[lane]], offset([lot.polygon], 0.1));
  const crossing: XY[] = [
    lane[0],
    lane[1],
    [lane[1][0] + ix * (boulevard + 0.2), lane[1][1] + iy * (boulevard + 0.2)],
    [lane[0][0] + ix * (boulevard + 0.2), lane[0][1] + iy * (boulevard + 0.2)],
  ];
  return union([...inside, [crossing]]);
}

// ── Trees ───────────────────────────────────────────────────────────────

function plantTrees(ctx: Context, plan: Plan): Plan['trees'] {
  const sk = plan.skeleton;
  const random = mulberry(sk.seed + 17);
  const trees: Plan['trees'] = [];
  const paved = [...plan.pavement, ...plan.driveways].map((poly) => ({ poly, box: bounds(poly[0]) }));
  const onPaving = (p: XY, pad: number) =>
    paved.some(
      ({ poly, box }) =>
        p[0] > box.minX - pad &&
        p[0] < box.maxX + pad &&
        p[1] > box.minY - pad &&
        p[1] < box.maxY + pad &&
        (pointInPolygon(p, poly) ||
          pointInPolygon([p[0] + pad, p[1]], poly) ||
          pointInPolygon([p[0] - pad, p[1]], poly) ||
          pointInPolygon([p[0], p[1] + pad], poly) ||
          pointInPolygon([p[0], p[1] - pad], poly)),
    );

  // Street trees, between the sidewalk and the lot line.
  for (const road of plan.roads) {
    if (road.kind === 'connector') continue;
    for (const side of [-1, 1]) {
      let next = 6;
      let walked = 0;
      for (let i = 1; i < road.path.length; i++) {
        const [a, b] = [road.path[i - 1], road.path[i]];
        const d = distance(a, b);
        const n: XY = [-(b[1] - a[1]) / d, (b[0] - a[0]) / d];
        while (next <= walked + d) {
          const t = (next - walked) / d;
          const off = side * (road.row / 2 - 0.9);
          const p: XY = [a[0] + (b[0] - a[0]) * t + n[0] * off, a[1] + (b[1] - a[1]) * t + n[1] * off];
          if (ctx.mask.has(p) && !onPaving(p, 1.2)) trees.push([p[0], p[1], 2 + random() * 0.9]);
          next += 10 + random() * 3;
        }
        walked += d;
      }
    }
  }

  for (const lot of plan.lots) {
    const count = lot.type === 'estate' ? 5 : lot.type === 'condo' ? 6 : lot.type === 'town' ? (random() < 0.6 ? 1 : 0) : 1 + Math.round(random());
    const [ix, iy] = lot.inward;
    const box = footprint({ ...lot.building, width: lot.building.width + 3, depth: lot.building.depth + 3 });
    for (let i = 0; i < count; i++) {
      const a = (random() - 0.5) * (lot.width - 2);
      const d = lot.depth * (0.72 + random() * 0.24);
      const p: XY = [lot.front[0] + iy * a + ix * d, lot.front[1] - ix * a + iy * d];
      if (pointInPolygon(p, lot.polygon) && !pointInPolygon(p, [box]) && !onPaving(p, 1.5)) {
        trees.push([p[0], p[1], 1.8 + random() * 1.6]);
      }
    }
  }

  for (const space of plan.open) {
    const b = bounds(space.polygon[0]);
    if (space.kind === 'green') {
      // Only trees that LiDAR shows standing today. Nothing is invented here.
      if (!ctx.terrain) continue;
      const step = Math.max(6, Math.sqrt(space.areaM2) / 45);
      for (let y = b.minY; y < b.maxY; y += step) {
        for (let x = b.minX; x < b.maxX; x += step) {
          const p: XY = [x + (random() - 0.5) * step, y + (random() - 0.5) * step];
          const h = coverAt(ctx.terrain, p);
          if (h > 3.5 && h < 40 && pointInPolygon(p, space.polygon)) trees.push([p[0], p[1], Math.min(4.5, 2 + h / 8)]);
        }
      }
      continue;
    }
    const water = space.water ?? [];
    const step = 9;
    const mid = centroid(space.polygon[0]);
    const reach = Math.sqrt(space.areaM2) / 2;
    for (let y = b.minY; y < b.maxY; y += step) {
      for (let x = b.minX; x < b.maxX; x += step) {
        const p: XY = [x + random() * step, y + random() * step];
        // Leave the middle of a park open for play.
        const edge = distance(p, mid) / reach;
        if (random() > (space.kind === 'park' ? Math.min(0.75, edge * 0.6) : 0.5)) continue;
        if (!pointInPolygon(p, space.polygon) || water.some((w) => pointInPolygon(p, w))) continue;
        if (!onPaving(p, 2)) trees.push([p[0], p[1], 2.4 + random() * 1.8]);
      }
    }
  }
  return trees;
}
