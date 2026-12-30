import type { Mix, Plan, Skeleton, XY } from '../domain/types';
import { activeMix, HOME_TYPES } from '../domain/housing';
import { distance, nearestOnLine, totalArea } from '../geo/polygon';
import { elevationAt } from '../geo/terrain';
import type { Context } from './context';
import { detailPlan } from './detail';
import { mulberry } from './random';
import { buildNetwork, chooseReserves, fillLots, trimStreets, uRange, type LotSeed, type Network } from './layout';

/**
 * Tries many street skeletons and keeps the one that scores best. Scores are in
 * thousands of dollars so that homes, streets and penalties share one scale.
 */

/** Rough contribution of one home toward land and streets. Used only to rank layouts. */
const HOME_VALUE = { estate: 380, detached: 190, semi: 150, town: 135, lowrise: 42, condo: 36 };
const STREET_COST = 4.4;
const COMFORTABLE_GRADE = 5;
/** Every candidate is tried up to this much land. */
const FULL_SEARCH_M2 = 200_000;

export class NoLayoutError extends Error {}

export interface SearchOptions {
  seed: number;
  /** Streets to hold on to. They change only when another layout is clearly better. */
  keep?: Skeleton;
  /** Checked between candidates. A cancelled search throws `Cancelled`. */
  cancelled?: () => boolean;
}

export class Cancelled extends Error {}
/** How much better, as a share of the kept layout's score, new streets have to be. */
const WORTH_MOVING = 0.08;

interface Params {
  theta: number;
  amplitude: number;
  phase: number;
  offset: number;
  blockLength: number;
  spineAt: number;
}

export async function generatePlan(ctx: Context, options: SearchOptions): Promise<Plan> {
  if (ctx.developable.length === 0) {
    throw new NoLayoutError('Water, wetland, flood or slope limits cover this whole site.');
  }
  const mix = activeMix(ctx.programme);
  const candidates = thin(enumerate(ctx, options.seed), totalArea(ctx.developable));
  let best: { sk: Skeleton; net: Network; seeds: LotSeed[]; score: number } | null = null;
  let pause = performance.now();
  for (let i = 0; i < candidates.length; i++) {
    const sk = candidates[i];
    const net = buildNetwork(ctx, sk);
    if (net.streets.some((s) => s.length)) {
      if (!sk.frontage) sk.reserves = chooseReserves(ctx, sk, net, totalArea(ctx.developable));
      const seeds = fillLots(ctx, sk, net, mix);
      const score = seeds.length ? scoreLayout(net, seeds, mix) : -Infinity;
      if (!best || score > best.score) best = { sk, net, seeds, score };
    }
    if (performance.now() - pause > 24) {
      await new Promise((resolve) => setTimeout(resolve));
      if (options.cancelled?.()) throw new Cancelled();
      pause = performance.now();
    }
  }
  if (options.keep) {
    const kept = layOut(ctx, options.keep);
    if (kept.seeds.length) {
      const score = scoreLayout(kept.net, kept.seeds, mix);
      if (!best || best.score < score + Math.abs(score) * WORTH_MOVING) best = { ...kept, score };
    }
  }
  if (!best || best.seeds.length === 0) {
    throw new NoLayoutError('No lot fits this shape. Try a larger area, or a denser housing mix.');
  }
  return detailPlan(ctx, best.sk, trimStreets(best.sk, best.net, best.seeds), best.seeds, candidates.length);
}

/** Large sites cost more per layout, so fewer are tried. The count depends on area alone, so results repeat. */
function thin<T>(all: T[], landM2: number): T[] {
  const keep = Math.max(12, Math.min(all.length, Math.round((all.length * FULL_SEARCH_M2) / landM2)));
  return keep >= all.length ? all : Array.from({ length: keep }, (_, i) => all[Math.floor((i * all.length) / keep)]);
}

/** Fill the lots along streets that are already chosen. */
function layOut(ctx: Context, streets: Skeleton): { sk: Skeleton; net: Network; seeds: LotSeed[] } {
  const net = buildNetwork(ctx, { ...streets, reserves: [] });
  const sk = { ...streets, reserves: streets.frontage ? [] : chooseReserves(ctx, streets, net, totalArea(ctx.developable)) };
  return { sk, net, seeds: fillLots(ctx, sk, net, activeMix(ctx.programme)) };
}

/** A plan on the given streets: after a street edit, or while a control is still moving. */
export function rebuildPlan(ctx: Context, streets: Skeleton): Plan {
  const { sk, net, seeds } = layOut(ctx, streets);
  if (seeds.length === 0) throw new NoLayoutError('That change leaves no room for lots.');
  return detailPlan(ctx, sk, trimStreets(sk, net, seeds), seeds, 1);
}

export function scoreLayout(net: Network, seeds: LotSeed[], mix: Mix): number {
  const units = seeds.reduce((s, l) => s + l.units, 0);
  let value = 0;
  let drift = 0;
  for (const t of HOME_TYPES) {
    const n = seeds.reduce((s, l) => s + (l.type === t ? l.units : 0), 0);
    value += n * HOME_VALUE[t];
    drift += Math.abs(n / units - mix[t]);
  }
  const grade = Math.max(0, (net.maxGradePct ?? 0) - COMFORTABLE_GRADE);
  const offsite = net.connectors.reduce((s, c) => s + c.offsite, 0);
  return (
    value * (1 - 0.25 * drift) -
    net.length * STREET_COST -
    offsite * STREET_COST * 2 -
    net.deadEnds.length * 120 -
    grade * 90
  );
}

function enumerate(ctx: Context, seed: number): Skeleton[] {
  const angles = candidateAngles(ctx);
  const style = ctx.programme.streetStyle;
  const landM2 = totalArea(ctx.developable);
  const amplitudes = style === 'grid' ? [0] : style === 'curved' ? [9, 14] : landM2 > 60000 ? [0, 9, 13] : [0];
  const random = mulberry(seed);
  const out: Skeleton[] = [];
  for (const theta of angles) {
    const small = frontageSkeleton(ctx, theta, seed);
    if (small) out.push(small);
    for (const amplitude of amplitudes) {
      for (const offset of [0, 4, 10]) {
        for (const blockLength of landM2 > 40000 ? [150, 200] : [120]) {
          for (const spineAt of [0.5, 0.25 + random() * 0.5]) {
            const sk = skeleton(ctx, {
              theta: theta + (seed > 1 ? (random() - 0.5) * 0.06 : 0),
              amplitude,
              phase: random() * Math.PI * 2,
              offset,
              blockLength,
              spineAt,
            }, seed);
            if (sk) out.push(sk);
          }
        }
      }
    }
  }
  return out;
}

export function rowDepth(ctx: Context): number {
  const mix = activeMix(ctx.programme);
  if (mix.estate > 0.55) return 42;
  if (mix.lowrise + mix.condo > 0.6) return 36;
  return mix.estate > 0.25 ? 36 : 31;
}

function vRange(ctx: Context, theta: number): { v0: number; v1: number } {
  const c = Math.cos(theta);
  const n = Math.sin(theta);
  const vs = ctx.developable.flatMap((p) => p[0].map(([x, y]) => -x * n + y * c));
  return { v0: Math.min(...vs), v1: Math.max(...vs) };
}

function skeleton(ctx: Context, p: Params, seed: number): Skeleton | null {
  const row = ctx.programme.localRow;
  const { v0, v1 } = vRange(ctx, p.theta);
  const u = uRange(ctx, p);
  const base = rowDepth(ctx);
  const height = v1 - v0 - p.offset;
  // n double rows, plus one row backing onto each outer edge.
  const n = Math.max(0, Math.round((height - row - 2 * base) / (2 * base + row)));
  const depth = Math.min(base * 1.3, (height - (n + 1) * row) / (2 * n + 2));
  if (depth < base * 0.78 || u.u1 - u.u0 < 40) return null;

  const bands = [{ v0: v0 + p.offset, depth }];
  const streets: number[] = [];
  let v = v0 + p.offset + depth;
  for (let i = 0; i <= n; i++) {
    streets.push(v + row / 2);
    v += row;
    bands.push({ v0: v, depth: i < n ? depth * 2 : depth });
    v += depth * 2;
  }

  const length = u.u1 - u.u0;
  // End cross streets sit one lot depth in from the edges so that streets form loops.
  const inset = Math.min(depth + row / 2 + 6, length * 0.2);
  const count = Math.max(1, Math.round((length - 2 * inset) / p.blockLength));
  const crossings =
    length < 110
      ? [u.u0 + length * p.spineAt]
      : Array.from({ length: count + 1 }, (_, i) => u.u0 + inset + ((length - 2 * inset) * i) / count);
  const target = u.u0 + length * p.spineAt;
  let spine = 0;
  crossings.forEach((c, i) => {
    if (Math.abs(c - target) < Math.abs(crossings[spine] - target)) spine = i;
  });
  return {
    theta: p.theta,
    amplitude: p.amplitude,
    wavelength: Math.max(360, length * 1.1),
    phase: p.phase,
    bands,
    streets,
    crossings,
    spine,
    localRow: row,
    frontage: false,
    reserves: [],
    seed,
  };
}

/** Infill sites: lots face the existing road, so no new street is needed. */
function frontageSkeleton(ctx: Context, theta: number, seed: number): Skeleton | null {
  const { v0, v1 } = vRange(ctx, theta);
  const depth = v1 - v0;
  if (depth < 16 || depth > 75) return null;
  const u = uRange(ctx, { theta });
  const c = Math.cos(theta);
  const n = Math.sin(theta);
  const front: XY = [((u.u0 + u.u1) / 2) * c - v0 * n, ((u.u0 + u.u1) / 2) * n + v0 * c];
  const near = ctx.roads.some((r) => r.path.length > 1 && nearestOnLine(front, r.path).distance < 30);
  if (!near) return null;
  return {
    theta,
    amplitude: 0,
    wavelength: 400,
    phase: 0,
    bands: [{ v0: v0 + 0.3, depth: Math.min(depth - 0.6, rowDepth(ctx) * 1.7) }],
    streets: [v0],
    crossings: [],
    spine: -1,
    localRow: ctx.programme.localRow,
    frontage: true,
    reserves: [],
    seed,
  };
}

/** Street directions worth trying: the longest edges, nearby roads, and the contours. */
function candidateAngles(ctx: Context): number[] {
  const ring = ctx.site[0];
  const edges = ring
    .map((p, i) => {
      const q = ring[(i + 1) % ring.length];
      return { angle: Math.atan2(q[1] - p[1], q[0] - p[0]), length: distance(p, q) };
    })
    .sort((a, b) => b.length - a.length)
    .slice(0, 4)
    .map((e) => e.angle);
  const downhill = slopeDirection(ctx);
  const raw = [...edges, ...(downhill === null ? [] : [downhill + Math.PI / 2])];
  const out: number[] = [];
  for (const a of raw.flatMap((x) => [x, x + Math.PI / 2, x + Math.PI, x + (3 * Math.PI) / 2])) {
    const turn = Math.atan2(Math.sin(a), Math.cos(a));
    // A half turn swaps which side the first row is on, which only matters for infill.
    const key = ctx.programme.streetStyle === 'grid' || totalArea(ctx.developable) < 12000 ? turn : mod(turn, Math.PI);
    if (!out.some((o) => Math.abs(angleGap(o, key)) < 0.07)) out.push(key);
  }
  return out.slice(0, 10);
}

const mod = (a: number, m: number) => ((a % m) + m) % m;
const angleGap = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

function slopeDirection(ctx: Context): number | null {
  if (!ctx.terrain) return null;
  const b = ctx.site[0];
  const cx = b.reduce((s, p) => s + p[0], 0) / b.length;
  const cy = b.reduce((s, p) => s + p[1], 0) / b.length;
  const r = Math.sqrt(totalArea([ctx.site])) / 3;
  const z = (dx: number, dy: number) => elevationAt(ctx.terrain!, [cx + dx * r, cy + dy * r]);
  const gx = z(1, 0) - z(-1, 0);
  const gy = z(0, 1) - z(0, -1);
  const drop = Math.hypot(gx, gy) / (2 * r);
  // Below 1.5% the ground does not favour any direction.
  return Number.isNaN(drop) || drop < 0.015 ? null : Math.atan2(gy, gx);
}
