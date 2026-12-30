import type { HomeType, Mix, Reserve, Skeleton, XY } from '../domain/types';
import {
  apartmentUnits,
  condoStoreys,
  HOME_TYPES,
  HOMES,
  homeArea,
  isApartment,
  lotWidth,
} from '../domain/housing';
import { distance, lineLength, nearestOnLine } from '../geo/polygon';
import { coverAt, elevationAt } from '../geo/terrain';
import type { Context } from './context';
import { along, toXY } from './frame';

/**
 * Turns a skeleton into a street network and a list of lots, using only the
 * bitmap of buildable land. It is cheap enough to run on every candidate.
 * Exact geometry is made later, in detail.ts, for the winner only.
 */

export const COLLECTOR_ROW = 22;
const STEP = 2;

export interface Span {
  u0: number;
  u1: number;
}

export interface Connector {
  path: XY[];
  road: string;
  /** Metres outside the site. */
  offsite: number;
  /** Set when a cross street is extended through an outer band. */
  through?: { crossing: number; band: number };
}

export interface Network {
  streets: Span[][];
  /** Cross streets that are built, by the band they pass through. */
  links: { crossing: number; band: number }[];
  connectors: Connector[];
  deadEnds: XY[];
  length: number;
  maxGradePct: number | null;
}

export interface LotSeed extends Span {
  blockId: string;
  type: HomeType;
  /** Street the lot faces, and which way the lot runs from it. */
  street: number;
  side: 1 | -1;
  vFront: number;
  depth: number;
  /** Building extent along the street. */
  b0: number;
  b1: number;
  storeys: number;
  units: number;
  outer: boolean;
}

interface Row extends Span {
  blockId: string;
  band: number;
  street: number;
  side: 1 | -1;
  vFront: number;
  depth: number;
  outer: boolean;
  distance: number;
}

export function rowOf(sk: Skeleton, crossing: number): number {
  return crossing === sk.spine ? COLLECTOR_ROW : sk.localRow;
}

function scan(from: number, to: number, ok: (u: number) => boolean, min: number, step = STEP): Span[] {
  const out: Span[] = [];
  let start: number | null = null;
  for (let u = from; u <= to + 1e-6; u += step) {
    if (ok(u)) start ??= u;
    else if (start !== null) {
      if (u - step - start >= min) out.push({ u0: start, u1: u - step });
      start = null;
    }
  }
  if (start !== null && to - start >= min) out.push({ u0: start, u1: to });
  return out;
}

export function uRange(ctx: Context, sk: Pick<Skeleton, 'theta'>): Span {
  const c = Math.cos(sk.theta);
  const n = Math.sin(sk.theta);
  const us = ctx.developable.flatMap((p) => p[0].map(([x, y]) => x * c + y * n));
  return { u0: Math.min(...us), u1: Math.max(...us) };
}

// ── Streets ─────────────────────────────────────────────────────────────

export function buildNetwork(ctx: Context, sk: Skeleton): Network {
  const empty: Network = { streets: [], links: [], connectors: [], deadEnds: [], length: 0, maxGradePct: null };
  if (sk.frontage) {
    const { u0, u1 } = uRange(ctx, sk);
    return { ...empty, streets: [[{ u0, u1 }]] };
  }
  const range = uRange(ctx, sk);
  const half = sk.localRow / 2 - 1;
  const spans = sk.streets.map((v) =>
    scan(range.u0, range.u1, (u) =>
      ctx.mask.has(toXY(sk, u, v)) && ctx.mask.has(toXY(sk, u, v - half)) && ctx.mask.has(toXY(sk, u, v + half)), 24),
  );

  // Group street pieces that cross streets join together, then keep the largest group.
  const nodes = spans.flatMap((list, street) => list.map((span) => ({ street, span, group: 0 })));
  nodes.forEach((n, i) => (n.group = i));
  const at = (street: number, u: number) =>
    nodes.find((n) => n.street === street && u >= n.span.u0 && u <= n.span.u1);
  const links: { crossing: number; band: number }[] = [];
  sk.crossings.forEach((u, crossing) => {
    for (let k = 0; k + 1 < sk.streets.length; k++) {
      const a = at(k, u);
      const b = at(k + 1, u);
      if (!a || !b || !clear(ctx, sk, u, sk.streets[k], sk.streets[k + 1])) continue;
      links.push({ crossing, band: k + 1 });
      const [from, to] = [b.group, a.group];
      if (from !== to) nodes.forEach((n) => n.group === from && (n.group = to));
    }
  });
  if (nodes.length === 0) return empty;
  const size = new Map<number, number>();
  for (const n of nodes) size.set(n.group, (size.get(n.group) ?? 0) + n.span.u1 - n.span.u0);
  const groups = [...size].sort((a, b) => b[1] - a[1]);
  const pick = (group: number) =>
    sk.streets.map((_, k) => nodes.filter((n) => n.street === k && n.group === group).map((n) => n.span));
  const connectors = findAccess(ctx, sk, pick(groups[0][0]));
  const keptGroups = new Set([groups[0][0]]);
  // A stream can split a site. A cut-off part is kept when it reaches a public road by itself.
  for (const [group, length] of groups.slice(1)) {
    if (length < 90) continue;
    const own = findAccess(ctx, sk, pick(group)).filter((c) => c.offsite <= JOIN_DISTANCE);
    if (own.length === 0) continue;
    keptGroups.add(group);
    connectors.push(own[0]);
  }
  const kept = nodes.filter((n) => keptGroups.has(n.group));
  const streets = sk.streets.map((_, k) => kept.filter((n) => n.street === k).map((n) => n.span));
  const keptLinks = links.filter(({ crossing, band }) => {
    const u = sk.crossings[crossing];
    return streets[band - 1].some((s) => u >= s.u0 && u <= s.u1);
  });
  const ends = kept.flatMap(({ street, span }) =>
    [span.u0, span.u1].flatMap((u, i) => {
      const us = keptLinks
        .filter((l) => l.band === street || l.band === street + 1)
        .map((l) => sk.crossings[l.crossing]);
      const stub = us.length ? Math.min(...us.map((c) => Math.abs(c - u))) : span.u1 - span.u0;
      const point = toXY(sk, u + (i === 0 ? 11 : -11), sk.streets[street]);
      const joined = connectors.some((c) => distance(c.path[0], toXY(sk, u, sk.streets[street])) < 15);
      return stub > 45 && !joined ? [point] : [];
    }),
  );

  const lines = [
    ...kept.map((n) => along(sk, n.span.u0, n.span.u1, sk.streets[n.street])),
    ...keptLinks.map((l) => crossingPath(sk, l.crossing, sk.streets[l.band - 1], sk.streets[l.band])),
  ];
  const length =
    lines.reduce((s, l) => s + lineLength(l), 0) + connectors.reduce((s, c) => s + lineLength(c.path), 0);
  return {
    streets,
    links: keptLinks,
    connectors,
    deadEnds: ends,
    length,
    maxGradePct: maxGrade(ctx, lines),
  };
}

export const crossingPath = (sk: Skeleton, crossing: number, v0: number, v1: number): XY[] => [
  toXY(sk, sk.crossings[crossing], v0),
  toXY(sk, sk.crossings[crossing], v1),
];

function clear(ctx: Context, sk: Skeleton, u: number, v0: number, v1: number): boolean {
  const n = Math.max(2, Math.ceil(Math.abs(v1 - v0) / 4));
  for (let i = 0; i <= n; i++) if (!ctx.mask.has(toXY(sk, u, v0 + ((v1 - v0) * i) / n))) return false;
  return true;
}

function maxGrade(ctx: Context, lines: XY[][]): number | null {
  if (!ctx.terrain) return null;
  let max = 0;
  for (const line of lines) {
    // Grade over 30 m: shorter runs mostly measure furrows and ditches.
    const pts: XY[] = [];
    let carry = 0;
    for (let i = 1; i < line.length; i++) {
      const d = distance(line[i - 1], line[i]);
      for (let s = carry; s < d; s += 30) {
        const t = s / d;
        pts.push([
          line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t,
          line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t,
        ]);
        carry = s + 30 - d;
      }
    }
    for (let i = 1; i < pts.length; i++) {
      const rise = Math.abs(elevationAt(ctx.terrain, pts[i]) - elevationAt(ctx.terrain, pts[i - 1]));
      const run = distance(pts[i], pts[i - 1]);
      if (run > 15 && !Number.isNaN(rise)) max = Math.max(max, (rise / run) * 100);
    }
  }
  return max;
}

function nearestRoad(ctx: Context, p: XY): { name: string; point: XY; distance: number } | null {
  let best: { name: string; point: XY; distance: number } | null = null;
  for (const r of ctx.roads) {
    if (r.path.length < 2) continue;
    const hit = nearestOnLine(p, r.path);
    if (!best || hit.distance < best.distance) best = { name: r.name, ...hit };
  }
  return best;
}

const JOIN_DISTANCE = 45;

/** Finds where the new streets can meet existing public roads. */
function findAccess(ctx: Context, sk: Skeleton, streets: Span[][]): Connector[] {
  const isKept = (k: number, u: number) => streets[k].some((s) => u >= s.u0 && u <= s.u1);
  const options: (Connector & { cost: number })[] = [];
  const offer = (inside: XY[], through?: Connector['through']) => {
    const from = inside[inside.length - 1];
    const road = nearestRoad(ctx, from);
    if (!road) return;
    options.push({
      path: [...inside, road.point],
      road: road.name || 'Unnamed road',
      offsite: road.distance,
      through,
      // The collector is the best place for an entrance.
      cost: road.distance + (through?.crossing === sk.spine ? -25 : 0),
    });
  };
  streets.forEach((list, k) =>
    list.forEach((s) => {
      offer([toXY(sk, s.u0, sk.streets[k])]);
      offer([toXY(sk, s.u1, sk.streets[k])]);
    }),
  );
  const last = sk.streets.length - 1;
  sk.crossings.forEach((u, crossing) => {
    for (const [k, dir, band] of [
      [0, -1, 0],
      [last, 1, last + 1],
    ] as const) {
      if (!isKept(k, u)) continue;
      let v = sk.streets[k];
      while (ctx.mask.has(toXY(sk, u, v + dir * 3))) v += dir * 3;
      offer([toXY(sk, u, sk.streets[k]), toXY(sk, u, v)], { crossing, band });
    }
  });
  if (options.length === 0) return [];
  options.sort((a, b) => a.cost - b.cost);
  const siteHa = ctx.developable.reduce((s, p) => s + Math.abs(p[0].length ? polygonHa(p[0]) : 0), 0);
  const want = siteHa < 2 ? 1 : siteHa < 15 ? 2 : 3;
  const chosen = [options[0]];
  for (const o of options.slice(1)) {
    if (chosen.length >= want) break;
    const end = o.path[o.path.length - 1];
    if (o.offsite > JOIN_DISTANCE) continue;
    if (chosen.every((c) => distance(c.path[c.path.length - 1], end) > 90)) chosen.push(o);
  }
  return chosen;
}

function polygonHa(ring: XY[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return Math.abs(a) / 2 / 10000;
}

// ── Rows of land that can hold lots ─────────────────────────────────────

function breaks(sk: Skeleton, net: Network, band: number): number[] {
  const set = new Set<number>();
  for (const l of net.links) if (l.band === band) set.add(l.crossing);
  for (const c of net.connectors) if (c.through?.band === band) set.add(c.through.crossing);
  return [...set].sort((a, b) => sk.crossings[a] - sk.crossings[b]);
}

function rows(ctx: Context, sk: Skeleton, net: Network): Row[] {
  const range = uRange(ctx, sk);
  const out: Row[] = [];
  const last = sk.bands.length - 1;
  const entry = net.connectors[0]?.path[0] ?? toXY(sk, range.u0, sk.streets[0] ?? 0);
  sk.bands.forEach((band, b) => {
    const outer = b === 0 || b === last;
    const cuts = breaks(sk, net, b);
    const sides: { side: 1 | -1; street: number; vFront: number; depth: number }[] = [];
    if (sk.frontage) sides.push({ side: 1, street: 0, vFront: band.v0, depth: band.depth });
    else {
      const depth = outer ? band.depth : band.depth / 2;
      if (b > 0) sides.push({ side: 1, street: b - 1, vFront: band.v0, depth });
      if (b < last) sides.push({ side: -1, street: b, vFront: band.v0 + band.depth, depth });
    }
    const reserved = sk.reserves.filter((r) => r.band === b);
    for (const { side, street, vFront, depth } of sides) {
      const ok = (u: number) =>
        net.streets[street]?.some((s) => u >= s.u0 - 1 && u <= s.u1 + 1) &&
        !reserved.some((r) => u > r.u0 && u < r.u1) &&
        [0.6, 0.3 * depth, 0.55 * depth, 0.8 * depth].every((d) =>
          ctx.mask.has(toXY(sk, u, vFront + side * d)),
        );
      const edges = [-Infinity, ...cuts, Infinity];
      for (let i = 0; i + 1 < edges.length; i++) {
        const lo = i === 0 ? range.u0 : sk.crossings[cuts[i - 1]] + rowOf(sk, cuts[i - 1]) / 2;
        const hi = i === cuts.length ? range.u1 : sk.crossings[cuts[i]] - rowOf(sk, cuts[i]) / 2;
        for (const s of scan(lo, hi, ok, 7, 1)) {
          const mid = toXY(sk, (s.u0 + s.u1) / 2, vFront);
          out.push({
            ...s,
            blockId: `b${b}-${i}`,
            band: b,
            street,
            side,
            vFront,
            depth,
            outer,
            distance: distance(mid, entry),
          });
        }
      }
    }
  });
  return out;
}

// ── Lots ────────────────────────────────────────────────────────────────

const MIN_GROUP: Record<HomeType, number> = { estate: 20, detached: 10.5, semi: 15, town: 20, lowrise: 26, condo: 44 };
const GROUND_ORDER: HomeType[] = ['lowrise', 'town', 'semi', 'detached', 'estate'];

export function fillLots(
  ctx: Context,
  sk: Skeleton,
  net: Network,
  mix: Mix,
  only?: string,
  shuffle = 0,
): LotSeed[] {
  const p = ctx.programme;
  let free = rows(ctx, sk, net).filter((r) => !only || r.blockId === only);
  if (free.length === 0) return [];
  const seeds: LotSeed[] = [];

  const condoFloors = condoStoreys(p);
  const condoW = lotWidth(p, 'condo');
  const condoBar = Math.min(HOMES.condo.buildingWidth, condoW - 2 * HOMES.condo.sideYard);
  const condoUnits = apartmentUnits(condoBar * HOMES.condo.buildingDepth, condoFloors, homeArea(p, 'condo'));
  const lowW = lotWidth(p, 'lowrise');
  const lowUnits = (w: number) =>
    apartmentUnits((w - 2 * HOMES.lowrise.sideYard) * HOMES.lowrise.buildingDepth, HOMES.lowrise.storeys, homeArea(p, 'lowrise'));

  // Street frontage each home needs, which converts shares of homes into metres.
  const need: Record<HomeType, number> = {
    estate: lotWidth(p, 'estate'),
    detached: lotWidth(p, 'detached'),
    semi: lotWidth(p, 'semi'),
    town: lotWidth(p, 'town') + 0.6,
    lowrise: lowW / lowUnits(lowW),
    condo: (2 * condoW) / condoUnits,
  };
  const frontage = free.reduce((s, r) => s + r.u1 - r.u0, 0);
  const homes = frontage / HOME_TYPES.reduce((s, t) => s + mix[t] * need[t], 0);

  // Towers first: they need the full depth of a band.
  const wanted = homes * mix.condo;
  let towers = Math.round(wanted / condoUnits);
  let floors = condoFloors;
  if (towers === 0 && wanted > condoUnits * 0.3) {
    towers = 1;
    floors = Math.max(5, Math.round((wanted / condoUnits) * condoFloors));
  }
  const byDistance = [...free].sort((a, b) => a.distance - b.distance);
  const placeTower = (r: Row, partner: Row | null): boolean => {
    const lo = partner ? Math.max(r.u0, partner.u0) : r.u0;
    const hi = partner ? Math.min(r.u1, partner.u1) : r.u1;
    if (hi - lo < MIN_GROUP.condo) return false;
    const w = hi - lo < condoW * 1.5 ? Math.min(hi - lo, condoW * 1.25) : condoW;
    const bar = Math.min(condoBar, w - 2 * HOMES.condo.sideYard);
    const cut = { u0: lo, u1: lo + w };
    const mid = lo + w / 2;
    seeds.push({
      ...cut,
      blockId: r.blockId,
      type: 'condo',
      street: r.street,
      side: r.side,
      vFront: r.vFront,
      depth: partner ? r.depth * 2 : r.depth,
      b0: mid - bar / 2,
      b1: mid + bar / 2,
      storeys: floors,
      units: apartmentUnits(bar * HOMES.condo.buildingDepth, floors, homeArea(p, 'condo')),
      outer: r.outer,
    });
    const used = partner ? [r, partner] : [r];
    free = free.flatMap((f) => (used.includes(f) ? remove(f, cut) : [f]));
    return true;
  };
  for (let guard = 0; towers > 0 && guard < 400; guard++) {
    const order = byDistance.flatMap((r) => free.filter((f) => f.vFront === r.vFront && f.side === r.side && f.u0 >= r.u0 - 0.1 && f.u1 <= r.u1 + 0.1));
    let placed = false;
    for (const r of order) {
      const partner = r.outer ? undefined : free.find((f) => f.blockId === r.blockId && f.side !== r.side && Math.min(f.u1, r.u1) - Math.max(f.u0, r.u0) >= MIN_GROUP.condo);
      if (r.outer || !partner) continue;
      if ((placed = placeTower(r, partner))) break;
    }
    // Shallow sites have no through lots; use the deepest single rows instead.
    if (!placed) for (const r of order) if (r.depth >= 28 && (placed = placeTower(r, null))) break;
    if (!placed) break;
    towers--;
  }

  // Everything else fills outward from the entrance, densest first.
  const left = free.reduce((s, r) => s + r.u1 - r.u0, 0);
  const groundShare = GROUND_ORDER.reduce((s, t) => s + mix[t] * need[t], 0);
  const budget = Object.fromEntries(
    HOME_TYPES.map((t) => [t, groundShare > 0 && t !== 'condo' ? (left * mix[t] * need[t]) / groundShare : 0]),
  ) as Record<HomeType, number>;
  let order = GROUND_ORDER.filter((t) => budget[t] > 0);
  if (shuffle && order.length > 1) order = [...order.slice(shuffle % order.length), ...order.slice(0, shuffle % order.length)];
  if (order.length === 0) order = ['lowrise'];
  free.sort((a, b) => a.distance - b.distance);
  if (shuffle % 2) free.reverse();

  for (const row of free) {
    let u = row.u0;
    while (row.u1 - u >= 7) {
      const room = row.u1 - u;
      const type =
        order.find((t) => budget[t] >= MIN_GROUP[t] * 0.6 && MIN_GROUP[t] <= room) ??
        [...order].reverse().find((t) => MIN_GROUP[t] <= room);
      if (!type) break;
      const next = order.filter((t) => t !== type && budget[t] >= MIN_GROUP[t] * 0.6);
      const minNext = next.length ? Math.min(...next.map((t) => MIN_GROUP[t])) : Infinity;
      let take = Math.min(room, Math.max(MIN_GROUP[type], budget[type]));
      if (room - take < minNext) take = room;
      const made = subdivide(ctx, type, { ...row, u0: u, u1: u + take });
      seeds.push(...made);
      budget[type] -= take;
      u += take;
    }
  }
  return seeds;
}

const remove = (r: Row, cut: Span): Row[] =>
  [
    { ...r, u1: cut.u0 },
    { ...r, u0: cut.u1 },
  ].filter((x) => x.u1 - x.u0 >= 7);

/** Divide a run of frontage into lots of one type. */
function subdivide(ctx: Context, type: HomeType, r: Row): LotSeed[] {
  const p = ctx.programme;
  const spec = HOMES[type];
  const length = r.u1 - r.u0;
  const base = {
    blockId: r.blockId,
    type,
    street: r.street,
    side: r.side,
    vFront: r.vFront,
    depth: r.depth,
    storeys: spec.storeys,
    units: 1,
    outer: r.outer,
  };
  const w = lotWidth(p, type);
  const out: LotSeed[] = [];

  if (type === 'town') {
    // Rows of three to six homes, with a gap between rows.
    const gap = 2 * spec.sideYard;
    const n = Math.floor((length + 0.01) / w);
    const groups = Math.max(1, Math.ceil(n / 6.5));
    const perGroup = Math.max(2, Math.min(6, Math.floor((length / groups - gap) / w)));
    const span = perGroup * w + gap;
    const pad = Math.max(0, (length / groups - span) / 2);
    for (let g = 0; g < groups; g++) {
      const start = r.u0 + (g * length) / groups;
      const end = start + length / groups;
      const first = start + pad + spec.sideYard;
      for (let i = 0; i < perGroup; i++) {
        const b0 = first + i * w;
        out.push({
          ...base,
          u0: i === 0 ? start : b0,
          u1: i === perGroup - 1 ? end : b0 + w,
          b0,
          b1: b0 + w,
        });
      }
    }
    return out;
  }

  if (type === 'semi') {
    const pairs = Math.max(1, Math.floor((length + 0.15 * w) / (2 * w)));
    const half = Math.min(length / pairs / 2, w * 1.3);
    for (let i = 0; i < pairs; i++) {
      const u0 = r.u0 + i * 2 * half;
      const mid = u0 + half;
      const bw = Math.min(spec.buildingWidth * 1.15, half - spec.sideYard);
      out.push({ ...base, u0, u1: mid, b0: mid - bw, b1: mid });
      out.push({ ...base, u0: mid, u1: mid + half, b0: mid, b1: mid + bw });
    }
    return out;
  }

  const n = Math.max(1, Math.floor((length + 0.12 * w) / w));
  const width = Math.min(length / n, w * 1.3);
  for (let i = 0; i < n; i++) {
    const u0 = r.u0 + i * width;
    const bw = isApartment(type)
      ? width - 2 * spec.sideYard
      : Math.min(spec.buildingWidth * 1.1, width - 2 * spec.sideYard);
    const mid = u0 + width / 2;
    out.push({
      ...base,
      u0,
      u1: u0 + width,
      b0: mid - bw / 2,
      b1: mid + bw / 2,
      units: isApartment(type) ? apartmentUnits(bw * spec.buildingDepth, spec.storeys, homeArea(p, type)) : 1,
    });
  }
  return out;
}

/** Cut back street ends that no lot uses. */
export function trimStreets(sk: Skeleton, net: Network, seeds: LotSeed[]): Network {
  if (sk.frontage) return net;
  const cutEnds: XY[] = [];
  const streets = net.streets.map((spans, k) =>
    spans.map((s) => {
      const used = [
        ...seeds.filter((l) => l.street === k && l.u1 > s.u0 && l.u0 < s.u1).flatMap((l) => [l.u0, l.u1]),
        ...net.links
          .filter((l) => l.band === k || l.band === k + 1)
          .map((l) => sk.crossings[l.crossing]),
        ...net.connectors
          .map((c) => c.path[0])
          .flatMap((p) => [s.u0, s.u1, ...sk.crossings].filter((u) => distance(p, toXY(sk, u, sk.streets[k])) < 1)),
      ].filter((u) => u >= s.u0 - 1 && u <= s.u1 + 1);
      if (used.length < 2) return s;
      const u0 = Math.max(s.u0, Math.min(...used));
      const u1 = Math.min(s.u1, Math.max(...used));
      if (u0 - s.u0 > 12) cutEnds.push(toXY(sk, s.u0 + 11, sk.streets[k]));
      if (s.u1 - u1 > 12) cutEnds.push(toXY(sk, s.u1 - 11, sk.streets[k]));
      return { u0: u0 - s.u0 > 12 ? u0 : s.u0, u1: s.u1 - u1 > 12 ? u1 : s.u1 };
    }),
  );
  return { ...net, streets, deadEnds: net.deadEnds.filter((d) => !cutEnds.some((c) => distance(c, d) < 1)) };
}

// ── Parks and ponds ─────────────────────────────────────────────────────

const POND_SHARE = 0.045;
const POND_FROM_M2 = 25000;

export function chooseReserves(ctx: Context, sk: Skeleton, net: Network, landM2: number): Reserve[] {
  if (sk.frontage || landM2 < 6000) return [];
  const out: Reserve[] = [];
  const last = sk.bands.length - 1;
  const range = uRange(ctx, sk);

  const windows = (areaM2: number, pick: (band: number) => boolean) =>
    sk.bands.flatMap((band, b) => {
      if (!pick(b)) return [];
      const cuts = breaks(sk, net, b);
      const edges = [range.u0, ...cuts.map((c) => sk.crossings[c]), range.u1];
      const found: (Reserve & { fill: number })[] = [];
      for (let i = 0; i + 1 < edges.length; i++) {
        const lo = edges[i] + (i > 0 ? rowOf(sk, cuts[i - 1]) / 2 : 0);
        const hi = edges[i + 1] - (i < cuts.length ? rowOf(sk, cuts[i]) / 2 : 0);
        const w = Math.min(hi - lo, areaM2 / band.depth);
        // A short leftover piece is no use as a park or pond.
        if (w < 14 || w < (0.6 * areaM2) / band.depth) continue;
        const steps = Math.max(1, Math.min(8, Math.floor((hi - lo - w) / 12)));
        for (let s = 0; s <= steps; s++) {
          const u0 = lo + ((hi - lo - w) * s) / steps;
          found.push({ kind: 'park', band: b, u0, u1: u0 + w, fill: coverage(ctx, sk, b, u0, u0 + w) });
        }
      }
      return found.filter((f) => f.fill > 0.8);
    });
  const clash = (r: Reserve) => out.some((o) => o.band === r.band && r.u0 < o.u1 && r.u1 > o.u0);
  const middle = (r: Reserve) =>
    toXY(sk, (r.u0 + r.u1) / 2, sk.bands[r.band].v0 + sk.bands[r.band].depth / 2);

  if (landM2 > POND_FROM_M2) {
    const best = windows(landM2 * POND_SHARE, () => true)
      .map((r) => ({ r, z: ctx.terrain ? elevationAt(ctx.terrain, middle(r)) : -Math.abs(r.u0) }))
      .filter((x) => !Number.isNaN(x.z))
      .sort((a, b) => a.z - b.z)[0];
    if (best) out.push({ kind: 'pond', band: best.r.band, u0: best.r.u0, u1: best.r.u1 });
  }

  const target = landM2 * ctx.programme.parkShare;
  const count = Math.max(1, Math.round(target / 12000));
  const centre = toXY(sk, (range.u0 + range.u1) / 2, (sk.streets[0] + sk.streets[sk.streets.length - 1]) / 2);
  const scale = Math.sqrt(landM2);
  for (let i = 0; i < count && target > 200; i++) {
    const inner = windows(target / count, (b) => last < 2 || (b > 0 && b < last));
    const best = inner
      .filter((r) => !clash(r))
      .map((r) => {
        const m = middle(r);
        const spread = out.filter((o) => o.kind === 'park').reduce((s, o) => s + 0.25 / (0.1 + distance(m, middle(o)) / scale), 0);
        const trees = ctx.terrain ? canopyShare(ctx, sk, r) : 0;
        return { r, score: r.fill + trees * 1.2 - (0.8 * distance(m, centre)) / scale - spread };
      })
      .sort((a, b) => b.score - a.score)[0];
    if (!best) break;
    out.push({ kind: 'park', band: best.r.band, u0: best.r.u0, u1: best.r.u1 });
  }
  return out;
}

function sampleCell(sk: Skeleton, band: number, u0: number, u1: number, test: (p: XY) => boolean): number {
  const { v0, depth } = sk.bands[band];
  let hit = 0;
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 5; j++) {
      if (test(toXY(sk, u0 + ((i + 0.5) * (u1 - u0)) / 5, v0 + ((j + 0.5) * depth) / 5))) hit++;
    }
  }
  return hit / 25;
}
const coverage = (ctx: Context, sk: Skeleton, band: number, u0: number, u1: number) =>
  sampleCell(sk, band, u0, u1, (p) => ctx.mask.has(p));
const canopyShare = (ctx: Context, sk: Skeleton, r: Reserve) =>
  sampleCell(sk, r.band, r.u0, r.u1, (p) => coverAt(ctx.terrain!, p) > 4);
