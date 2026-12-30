import type { Building, HomeType, Lot, Mix, Plan, Polygon, XY } from '../domain/types';
import {
  apartmentUnits,
  condoStoreys,
  HOMES,
  homeArea,
  isApartment,
  normaliseMix,
} from '../domain/housing';
import { area, subtract, union } from '../geo/polygon';
import type { Context } from './context';
import { buildingFits, houseDepth, makeLots, refresh } from './detail';
import { buildNetwork, fillLots } from './layout';
import { rebuildPlan } from './search';

/** Edits never change the plan they are given. A rejected edit explains itself. */
export type EditResult = { ok: true; plan: Plan } | { ok: false; reason: string };

const no = (reason: string): EditResult => ({ ok: false, reason });

function replaceLot(plan: Plan, ctx: Context, lot: Lot): EditResult {
  return {
    ok: true,
    plan: refresh({ ...plan, lots: plan.lots.map((l) => (l.id === lot.id ? { ...lot, edited: true } : l)) }, ctx),
  };
}

export function changeType(plan: Plan, ctx: Context, lotId: string, type: HomeType): EditResult {
  const lot = plan.lots.find((l) => l.id === lotId);
  if (!lot) return no('That lot no longer exists.');
  const spec = HOMES[type];
  const attached = type === 'town' || type === 'semi';
  const width = Math.min(spec.buildingWidth * (isApartment(type) ? 1 : 1.1), lot.width - (attached ? spec.sideYard : 2 * spec.sideYard));
  const minWidth = { estate: 12, detached: 7, semi: 5.5, town: 4.5, lowrise: 14, condo: 24 }[type];
  if (width < minWidth) {
    return no(`This lot is ${lot.width.toFixed(1)} m wide. ${spec.label} needs about ${(minWidth + 2 * spec.sideYard).toFixed(0)} m.`);
  }
  const storeys = type === 'condo' ? condoStoreys(ctx.programme) : spec.storeys;
  const area = homeArea(ctx.programme, type);
  for (const scale of [1, 0.85, 0.7]) {
    const depth = (isApartment(type) ? spec.buildingDepth : houseDepth(type, area, width, storeys)) * scale;
    const d = spec.frontSetback + depth / 2;
    const building: Building = {
      ...lot.building,
      width,
      depth,
      storeys,
      centre: [lot.front[0] + lot.inward[0] * d, lot.front[1] + lot.inward[1] * d],
    };
    if (buildingFits(building, lot.polygon)) {
      return replaceLot(plan, ctx, { ...lot, type, building, units: unitsIn(ctx, type, building) });
    }
  }
  return no(`${spec.label} does not fit on this lot.`);
}

export function changeBuilding(plan: Plan, ctx: Context, lotId: string, change: Partial<Building>): EditResult {
  const lot = plan.lots.find((l) => l.id === lotId);
  if (!lot) return no('That lot no longer exists.');
  const building = { ...lot.building, ...change };
  if (!buildingFits(building, lot.polygon)) return no('The building would cross its lot line.');
  return replaceLot(plan, ctx, { ...lot, building, units: unitsIn(ctx, lot.type, building) });
}

export const moveBuilding = (plan: Plan, ctx: Context, lotId: string, centre: XY) =>
  changeBuilding(plan, ctx, lotId, { centre });

const unitsIn = (ctx: Context, type: HomeType, b: Building) =>
  isApartment(type) ? apartmentUnits(b.width * b.depth, b.storeys, homeArea(ctx.programme, type)) : 1;

/** The lot becomes green space. */
export function removeLot(plan: Plan, ctx: Context, lotId: string): EditResult {
  const lot = plan.lots.find((l) => l.id === lotId);
  if (!lot) return no('That lot no longer exists.');
  return {
    ok: true,
    plan: refresh(
      {
        ...plan,
        lots: plan.lots.filter((l) => l.id !== lotId),
        open: [...plan.open, { id: `green-${lotId}`, kind: 'green', polygon: lot.polygon, areaM2: area(lot.polygon) }],
      },
      ctx,
    ),
  };
}

/** Lay out one block again, with its own mix, and leave the rest alone. */
export function regenerateBlock(plan: Plan, ctx: Context, blockId: string, mix: Mix, shuffle: number): EditResult {
  const net = buildNetwork(ctx, plan.skeleton);
  const seeds = fillLots(ctx, plan.skeleton, net, normaliseMix(mix), blockId, shuffle);
  const others = plan.lots.filter((l) => l.blockId !== blockId);
  const spaces = plan.open.filter((o) => o.kind !== 'green');
  const taken = union([
    ...plan.rightOfWay,
    ...spaces.map((o) => o.polygon),
    ...others.map((l) => l.polygon),
  ]);
  const lots = makeLots(ctx, plan.skeleton, seeds, subtract(ctx.developable, taken));
  if (lots.length === 0) return no('No lot of that type fits in this block.');
  const all = [...others, ...lots];
  return { ok: true, plan: refresh({ ...plan, lots: all, open: withGreen(ctx, plan, all) }, ctx) };
}

function withGreen(ctx: Context, plan: Plan, lots: Lot[]): Plan['open'] {
  const spaces = plan.open.filter((o) => o.kind !== 'green');
  const used: Polygon[] = union([
    ...plan.rightOfWay,
    ...spaces.map((o) => o.polygon),
    ...lots.map((l) => l.polygon),
  ]);
  const green = subtract([ctx.site], used)
    .filter((p) => area(p) > 6)
    .map((polygon, i) => ({ id: `green-${i}`, kind: 'green' as const, polygon, areaM2: area(polygon) }));
  return [...spaces, ...green];
}

export type RoadEdit =
  | { action: 'move'; kind: 'street' | 'crossing'; index: number; by: number }
  | { action: 'remove'; index: number }
  | { action: 'add'; u: number };

const MIN_CROSSING_GAP = 45;
const MIN_ROW_DEPTH = 22;

/** Street edits change the skeleton, so the blocks are laid out again. */
export function editRoad(plan: Plan, ctx: Context, edit: RoadEdit): EditResult {
  const sk = structuredClone(plan.skeleton);
  if (sk.frontage) return no('This site uses the existing road, so there is no new street to edit.');
  if (edit.action === 'move' && edit.kind === 'crossing') {
    sk.crossings[edit.index] += edit.by;
  } else if (edit.action === 'move') {
    const i = edit.index;
    sk.streets[i] += edit.by;
    sk.bands[i].depth += edit.by;
    sk.bands[i + 1].v0 += edit.by;
    sk.bands[i + 1].depth -= edit.by;
    const last = sk.bands.length - 1;
    const row = (b: number) => (b === 0 || b === last ? sk.bands[b].depth : sk.bands[b].depth / 2);
    if (row(i) < MIN_ROW_DEPTH || row(i + 1) < MIN_ROW_DEPTH) {
      return no('Lots beside this street would be too shallow.');
    }
  } else if (edit.action === 'remove') {
    if (sk.crossings.length <= 1) return no('A layout needs at least one cross street.');
    if (edit.index === sk.spine) return no('This is the collector road. Move it instead of removing it.');
    sk.crossings.splice(edit.index, 1);
    if (sk.spine > edit.index) sk.spine--;
  } else {
    const at = sk.crossings.findIndex((u) => u > edit.u);
    const index = at < 0 ? sk.crossings.length : at;
    sk.crossings.splice(index, 0, edit.u);
    if (index <= sk.spine) sk.spine++;
  }
  for (let i = 1; i < sk.crossings.length; i++) {
    if (sk.crossings[i] - sk.crossings[i - 1] < MIN_CROSSING_GAP) {
      return no(`Cross streets need at least ${MIN_CROSSING_GAP} m between them.`);
    }
  }
  try {
    return { ok: true, plan: rebuildPlan(ctx, sk) };
  } catch (error) {
    return no(error instanceof Error ? error.message : 'That street change does not work.');
  }
}
