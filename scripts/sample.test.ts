import { readFileSync, writeFileSync } from 'node:fs';
import { it, vi } from 'vitest';
import { analyse } from '../src/data/analyse';
import { FEATURED } from '../src/data/featured';
import type { Polygon } from '../src/domain/types';
import { DEFAULT_PROGRAMME } from '../src/domain/housing';
import { calculate, DEFAULT_ASSUMPTIONS } from '../src/finance/proforma';
import { createContext } from '../src/generate/context';
import { generatePlan } from '../src/generate/search';
import { count, money } from '../src/ui/format';
import { respond } from '../tests/support';

/** Writes the land data that the homepage model uses, from recorded City responses. Run: npm run sample */
it('writes the homepage sample', async () => {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const body = respond(String(input instanceof Request ? input.url : input));
    if (!body) throw new Error('offline');
    return new Response(JSON.stringify(body));
  });
  const { site } = FEATURED[0];
  const a = await analyse(site);
  const round = (p: Polygon) => p.map((r) => r.map(([x, y]) => [+x.toFixed(1), +y.toFixed(1)]));
  const analysis = {
    ...a,
    facts: [],
    buildings: [],
    watercourses: [],
    constraints: a.constraints.map((c) => ({ ...c, polygons: c.polygons.map(round) })),
    roads: a.roads.map((r) => ({ ...r, path: r.path.map(([x, y]) => [+x.toFixed(1), +y.toFixed(1)]) })),
  };
  writeFileSync('src/home/sample.json', `${JSON.stringify({ site, analysis })}\n`);
});

/** Figures for "One site, four plans". scripts/pictures.mts draws the same plans. */
it('writes the four plans', async () => {
  const { site, analysis } = JSON.parse(readFileSync('src/home/sample.json', 'utf8'));
  const about: [number, string, string][] = [
    [6, 'Luxury homes', 'Large detached houses on wide lots.'],
    [38, 'Suburban', 'Houses and semis, with some townhouses.'],
    [66, 'Townhouse community', 'Townhouses with low-rise apartments.'],
    [98, 'Condominiums', 'Towers and apartments around a central park.'],
  ];
  const plans = [];
  for (const [density, label, text] of about) {
    const programme = { ...DEFAULT_PROGRAMME, density };
    const plan = await generatePlan(createContext(site.ring, analysis, programme), { seed: 1 });
    const p = calculate(plan, programme, analysis, DEFAULT_ASSUMPTIONS);
    plans.push({ density, image: `plan-${density}`, label, about: text, homes: count(plan.metrics.units), cost: money(p.totalCost), profit: money(p.profit) });
  }
  writeFileSync('src/home/images/plans.json', `${JSON.stringify(plans, null, 2)}\n`);
}, 60_000);
