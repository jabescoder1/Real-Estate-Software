import type { Feature } from 'geojson';
import { HOMES } from '../domain/housing';
import { footprint } from '../generate/detail';
import { frameFor } from '../geo/projection';
import { toFeature, toLine } from '../map/planLayers';
import { useStore } from '../state/store';

/** Downloads the plan in longitude and latitude, for GIS and CAD software. */
export function exportPlan() {
  const { plan, site } = useStore.getState();
  if (!plan || !site) return;
  const f = frameFor(site.ring);
  const features: Feature[] = [
    toFeature(f, [site.ring.map(f.toLocal)], { layer: 'site', name: site.name }),
    ...plan.open.map((o) => toFeature(f, o.polygon, { layer: o.kind })),
    ...plan.rightOfWay.map((p) => toFeature(f, p, { layer: 'right-of-way' })),
    ...plan.pavement.map((p) => toFeature(f, p, { layer: 'pavement' })),
    ...plan.sidewalks.map((p) => toFeature(f, p, { layer: 'sidewalk' })),
    ...plan.roads.map((r) => toLine(f, r.path, { layer: 'road-centreline', class: r.roadClass, rightOfWay: r.row })),
    ...plan.lots.flatMap((l) => [
      toFeature(f, l.polygon, { layer: 'lot', id: l.id, homeType: HOMES[l.type].label, homes: l.units }),
      toFeature(f, [footprint(l.building)], { layer: 'building', lot: l.id, storeys: l.building.storeys }),
    ]),
  ];
  const text = JSON.stringify({ type: 'FeatureCollection', name: 'Concept plan, not a survey', features });
  const url = URL.createObjectURL(new Blob([text], { type: 'application/geo+json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${site.name.replace(/[^\p{L}\p{N}]+/gu, '-')}-plan.geojson`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
