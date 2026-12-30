import { useMemo } from 'react';
import { HOMES } from '../domain/housing';
import type { Plan, Polygon } from '../domain/types';
import { footprint } from '../generate/detail';
import { bounds } from '../geo/polygon';

const path = (polygons: Polygon[]) =>
  polygons.flatMap((p) => p.map((ring) => `M${ring.map(([x, y]) => `${x.toFixed(1)} ${(-y).toFixed(1)}`).join('L')}Z`)).join('');

/** A small drawing of a plan, north up. */
export function MiniPlan({ plan, label }: { plan: Plan; label: string }) {
  const { box, parts } = useMemo(() => {
    const all = [...plan.open.map((o) => o.polygon), ...plan.lots.map((l) => l.polygon), ...plan.rightOfWay];
    const b = bounds(all.flatMap((p) => p[0]));
    const byColour = new Map<string, Polygon[]>();
    for (const l of plan.lots) {
      const c = HOMES[l.type].colour;
      byColour.set(c, [...(byColour.get(c) ?? []), [footprint(l.building)]]);
    }
    return {
      box: `${b.minX - 6} ${-b.maxY - 6} ${b.maxX - b.minX + 12} ${b.maxY - b.minY + 12}`,
      parts: [
        ['#d8e1c9', plan.open.filter((o) => o.kind === 'green').map((o) => o.polygon)],
        ['#bcd59f', plan.open.filter((o) => o.kind === 'park').map((o) => o.polygon)],
        ['#cbdab8', plan.open.filter((o) => o.kind === 'pond').map((o) => o.polygon)],
        ['#8dbdcf', plan.open.flatMap((o) => o.water ?? [])],
        ['#eef0e9', plan.lots.map((l) => l.polygon)],
        ['#c3c8c4', plan.pavement],
        ...byColour,
      ].map(([fill, polys]) => [fill, path(polys as Polygon[])] as [string, string]),
    };
  }, [plan]);
  return (
    <svg className="mini-plan" viewBox={box} role="img" aria-label={label}>
      {parts.map(([fill, d], i) => <path key={i} d={d} fill={fill} fillRule="evenodd" />)}
    </svg>
  );
}
