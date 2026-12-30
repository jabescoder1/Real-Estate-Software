import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { analyse } from '../src/data/analyse';
import { siteFromGeoJson, siteProblem } from '../src/data/land';
import { activeMix, DEFAULT_PROGRAMME, HOME_TYPES, mixForDensity, setShare } from '../src/domain/housing';
import type { Analysis, Plan, Programme } from '../src/domain/types';
import { checkZoning } from '../src/domain/zoning';
import { calculate, DEFAULT_ASSUMPTIONS } from '../src/finance/proforma';
import { createContext } from '../src/generate/context';
import { buildingFits } from '../src/generate/detail';
import { changeType, editRoad, moveBuilding, regenerateBlock, removeLot } from '../src/generate/edit';
import { Cancelled, generatePlan, rebuildPlan } from '../src/generate/search';
import { area, intersect, totalArea } from '../src/geo/polygon';
import { FEATURED } from '../src/data/featured';
import { NAVAN, orleans, respond } from './support';

/** Real responses from the City, recorded for one site near Navan. LiDAR is offline here. */
let analysis: Analysis;
const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

beforeAll(async () => {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const body = respond(String(input instanceof Request ? input.url : input));
    if (!body) throw new Error('offline');
    return new Response(JSON.stringify(body));
  });
  analysis = await analyse(NAVAN);
});
afterAll(() => {
  vi.unstubAllGlobals();
  warn.mockRestore();
});

const programme = (change: Partial<Programme> = {}): Programme => ({ ...DEFAULT_PROGRAMME, ...change });
const make = async (change: Partial<Programme> = {}, seed = 1) => {
  const p = programme(change);
  const ctx = createContext(NAVAN.ring, analysis, p);
  return { p, ctx, plan: await generatePlan(ctx, { seed }) };
};

describe('analysis', () => {
  it('reads zoning and streams, and names a source for each fact', () => {
    expect(analysis.zones[0].code).toBe('DR3');
    expect(analysis.serviced).toBe(false);
    expect(analysis.constraints.map((c) => c.id)).toContain('stream-intermittent');
    for (const f of analysis.facts.flatMap((g) => g.items)) expect(f.source, f.id).toBeTruthy();
  });
  it('reports a source that fails as unavailable instead of guessing', () => {
    expect(analysis.terrain).toBeNull();
    const elevation = analysis.facts[0].items.find((f) => f.id === 'elevation');
    expect(elevation?.status).toBe('unavailable');
  });
});

describe('a serviced site in the suburbs', () => {
  it('reads pipes, stream and fee area, and lays out homes beside the stream', async () => {
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const body = respond(String(input instanceof Request ? input.url : input), orleans);
      if (!body) throw new Error('offline');
      return new Response(JSON.stringify(body));
    });
    const { site } = FEATURED.find((f) => f.place === 'Orléans')!;
    const a = await analyse(site);
    expect(a.serviced).toBe(true);
    expect(a.dcArea).toBe('outside-greenbelt');
    expect(a.constraints.find((c) => c.id === 'stream-permanent')?.setback).toBe(30);
    const ctx = createContext(site.ring, a, DEFAULT_PROGRAMME);
    const plan = await generatePlan(ctx, { seed: 1 });
    expectSound(plan, ctx.developable);
    expect(plan.accessPoints.length).toBeGreaterThan(0);
  });
});

describe('housing mix', () => {
  it('moves from luxury homes to condominiums', () => {
    expect(mixForDensity(0).estate).toBe(1);
    expect(mixForDensity(100).condo).toBeGreaterThan(0.8);
  });
  it('always adds up to one', () => {
    let m = mixForDensity(45);
    for (const t of HOME_TYPES) m = setShare(m, t, 0.5);
    expect(HOME_TYPES.reduce((s, t) => s + m[t], 0)).toBeCloseTo(1, 9);
  });
});

function expectSound(plan: Plan, developable: Plan['developable']) {
  expect(plan.lots.length).toBeGreaterThan(5);
  for (const l of plan.lots) {
    expect(buildingFits(l.building, l.polygon), `building on ${l.id}`).toBe(true);
    expect(totalArea(intersect([l.polygon], developable)) / area(l.polygon), `limits on ${l.id}`).toBeGreaterThan(0.99);
    expect(totalArea(intersect([l.polygon], plan.rightOfWay)), `street on ${l.id}`).toBeLessThan(1);
  }
  const sum = plan.lots.reduce((s, l) => s + area(l.polygon), 0);
  // Lots that overlapped would cover less ground together than the sum of their areas.
  expect(totalArea(intersect(plan.lots.map((l) => l.polygon), plan.developable))).toBeGreaterThan(sum * 0.985);
}

describe('layout', () => {
  it.each([0, 38, 65, 100])('draws a sound plan at density %i', async (density) => {
    const { plan, ctx } = await make({ density });
    expectSound(plan, ctx.developable);
  });
  it('gives more homes at higher density, and the same plan for the same input', async () => {
    const [low, mid, high, again] = await Promise.all([make({ density: 5 }), make({ density: 45 }), make({ density: 90 }), make({ density: 45 })]);
    expect(mid.plan.metrics.units).toBeGreaterThan(low.plan.metrics.units);
    expect(high.plan.metrics.units).toBeGreaterThan(mid.plan.metrics.units);
    expect(again.plan.lots).toEqual(mid.plan.lots);
  });
  it('follows a custom mix', async () => {
    const only = { estate: 0, detached: 0, semi: 0, town: 1, lowrise: 0, condo: 0 };
    const { plan, p } = await make({ customMix: only });
    expect(activeMix(p).town).toBe(1);
    expect(plan.metrics.unitsByType.town / plan.metrics.units).toBeGreaterThan(0.85);
  });
});

describe('edits', () => {
  it('changes, moves, removes and redraws without touching the original', async () => {
    const { plan, ctx, p } = await make();
    const lot = plan.lots.find((l) => l.type === 'detached')!;
    const before = structuredClone(lot);
    const changed = changeType(plan, ctx, lot.id, 'town');
    expect(changed.ok && changed.plan.lots.find((l) => l.id === lot.id)?.type).toBe('town');
    expect(changeType(plan, ctx, lot.id, 'condo').ok).toBe(false);
    expect(moveBuilding(plan, ctx, lot.id, [lot.building.centre[0] + 60, lot.building.centre[1]]).ok).toBe(false);
    const removed = removeLot(plan, ctx, lot.id);
    expect(removed.ok && removed.plan.metrics.units).toBe(plan.metrics.units - 1);
    const block = regenerateBlock(plan, ctx, lot.blockId, { ...activeMix(p), town: 5 }, 1);
    expect(block.ok).toBe(true);
    if (block.ok) expectSound(block.plan, ctx.developable);
    expect(lot).toEqual(before);
  });
  it('moves a street and rejects one that leaves lots too shallow', async () => {
    const { plan, ctx } = await make();
    const moved = editRoad(plan, ctx, { action: 'move', kind: 'crossing', index: plan.skeleton.spine, by: 6 });
    expect(moved.ok).toBe(true);
    if (moved.ok) expectSound(moved.plan, ctx.developable);
    expect(editRoad(plan, ctx, { action: 'move', kind: 'street', index: 0, by: 500 }).ok).toBe(false);
  });
});

describe('proforma', () => {
  it('adds up and reacts to assumptions', async () => {
    const { plan, p } = await make();
    const base = calculate(plan, p, analysis, DEFAULT_ASSUMPTIONS);
    const sum = (lines: { amount: number }[]) => lines.reduce((s, l) => s + l.amount, 0);
    expect(sum(base.costs)).toBeCloseTo(base.totalCost, 0);
    expect(sum(base.revenueLines)).toBeCloseTo(base.revenue, 0);
    for (const l of base.costs) if (l.children) expect(sum(l.children)).toBeCloseTo(l.amount, 0);
    expect(base.profit).toBeCloseTo(base.revenue - base.totalCost, 0);
    const cut = calculate(plan, p, analysis, { ...DEFAULT_ASSUMPTIONS, dcCut: true });
    expect(cut.profit).toBeGreaterThan(base.profit);
    const rent = calculate(plan, p, analysis, { ...DEFAULT_ASSUMPTIONS, overrides: { rentShare: 100 } });
    expect(rent.sales).toBe(0);
    expect(rent.rentalNet).toBeGreaterThan(0);
  });
  it('finds the land price that leaves the target margin', async () => {
    const { plan, p } = await make();
    const overrides = { targetMargin: 5 };
    const first = calculate(plan, p, analysis, { overrides, dcCut: false });
    const perAcre = first.residualLand / (plan.metrics.siteArea / 4046.86);
    const atPrice = calculate(plan, p, analysis, { overrides: { ...overrides, landPerAcre: perAcre }, dcCut: false });
    expect(atPrice.margin).toBeCloseTo(0.05, 3);
  });
});

describe('zoning and input checks', () => {
  it('flags reserve land and missing services', async () => {
    const { plan } = await make();
    const failed = checkZoning(plan, analysis).filter((c) => c.result === 'fail').map((c) => c.id);
    expect(failed).toEqual(expect.arrayContaining(['use', 'services']));
  });
  it('accepts a boundary file and refuses land outside Ottawa', () => {
    const ring = [...NAVAN.ring, NAVAN.ring[0]];
    const site = siteFromGeoJson(JSON.stringify({ type: 'Polygon', coordinates: [ring] }), 'field.geojson');
    expect(site.name).toBe('field');
    expect(siteProblem(site.ring)).toBeNull();
    expect(siteProblem([[-79.4, 43.6], [-79.39, 43.6], [-79.39, 43.61]])).toMatch(/outside Ottawa/);
    expect(() => siteFromGeoJson('{', 'x')).toThrow(/not valid/);
  });
});

describe('live changes', () => {
  it('previews a new density on the same streets', async () => {
    const { plan } = await make({ density: 30 });
    const next = rebuildPlan(createContext(NAVAN.ring, analysis, programme({ density: 60 })), plan.skeleton);
    expect(next.skeleton.streets).toEqual(plan.skeleton.streets);
    expect(next.metrics.units).toBeGreaterThan(plan.metrics.units);
    for (const l of next.lots) expect(buildingFits(l.building, l.polygon)).toBe(true);
  });

  it('keeps the streets for a small change of density', async () => {
    const { plan } = await make({ density: 38 });
    const ctx = createContext(NAVAN.ring, analysis, programme({ density: 40 }));
    const next = await generatePlan(ctx, { seed: 1, keep: plan.skeleton });
    expect(next.skeleton.streets).toEqual(plan.skeleton.streets);
  });

  it('plans new streets when towers need larger blocks', async () => {
    const { plan } = await make({ density: 38 });
    const p = programme({ density: 95 });
    const fresh = await generatePlan(createContext(NAVAN.ring, analysis, p), { seed: 1 });
    const next = await generatePlan(createContext(NAVAN.ring, analysis, p), { seed: 1, keep: plan.skeleton });
    console.log('UNITS', fresh.metrics.units, next.metrics.units, rebuildPlan(createContext(NAVAN.ring, analysis, p), plan.skeleton).metrics.units);
    expect(next.metrics.units).toBeGreaterThan(fresh.metrics.units * 0.85);
  });

  it('stops a search that is no longer wanted', async () => {
    const ctx = createContext(NAVAN.ring, analysis, programme());
    await expect(generatePlan(ctx, { seed: 1, cancelled: () => true })).rejects.toBeInstanceOf(Cancelled);
  });
});
