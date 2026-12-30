import type {
  Analysis,
  Constraint,
  DcArea,
  Fact,
  FactGroup,
  Polygon,
  Site,
  Source,
  TerrainStats,
  XY,
  ZoneShare,
} from '../domain/types';
import { query, text, toPaths, toPolygons, type ArcFeature } from '../geo/arcgis';
import { readTerrain } from '../geo/lidar';
import {
  area,
  bufferLines,
  centroid,
  clipLine,
  distance,
  intersect,
  lineLength,
  nearestOnLine,
  offset,
  perimeter,
  pointInPolygon,
  totalArea,
  union,
} from '../geo/polygon';
import { frameFor } from '../geo/projection';
import { STEEP_PCT, steepCells, terrainStats } from '../geo/terrain';
import { describeZone } from '../domain/zoning';
import { LAYERS, LIDAR, type LayerKey } from './sources';

const M_PER_DEG_LAT = 111132;
const M_PER_DEG_LNG = 78300;

type Layers = Record<LayerKey, ArcFeature[] | null>;

/** Reads every source at once. A source that fails becomes null, never a guess. */
async function readLayers(site: Site, onProgress: () => void, signal?: AbortSignal): Promise<Layers> {
  const lngs = site.ring.map((p) => p[0]);
  const lats = site.ring.map((p) => p[1]);
  const frame = frameFor(site.ring);
  const middle = frame.toLngLat(centroid(site.ring.map(frame.toLocal)));
  const entries = await Promise.all(
    (Object.keys(LAYERS) as LayerKey[]).map(async (key) => {
      const l = LAYERS[key];
      const dx = l.margin / M_PER_DEG_LNG;
      const dy = l.margin / M_PER_DEG_LAT;
      try {
        const features = await query({
          layer: l.url,
          fields: l.fields,
          where: l.where,
          ...(l.middle
            ? { point: middle }
            : {
                envelope: [
                  Math.min(...lngs) - dx,
                  Math.min(...lats) - dy,
                  Math.max(...lngs) + dx,
                  Math.max(...lats) + dy,
                ] as [number, number, number, number],
              }),
          tolerance: l.tolerance,
          geometry: l.geometry,
          signal,
        });
        return [key, features] as const;
      } catch (error) {
        if (signal?.aborted) throw error;
        console.warn(`Source unavailable: ${l.source.label}`, error);
        return [key, null] as const;
      } finally {
        onProgress();
      }
    }),
  );
  return Object.fromEntries(entries) as Layers;
}

export const SOURCE_COUNT = Object.keys(LAYERS).length + 1;

export async function analyse(
  site: Site,
  onProgress: (done: number, total: number) => void = () => {},
  signal?: AbortSignal,
): Promise<Analysis> {
  const frame = frameFor(site.ring);
  const ring = site.ring.map(frame.toLocal);
  const poly: Polygon = [ring];
  const areaM2 = area(poly);
  let done = 0;
  const tick = () => onProgress(++done, SOURCE_COUNT);

  const [layers, terrain] = await Promise.all([
    readLayers(site, tick, signal),
    readTerrain(ring, frame, signal)
      .catch((error) => {
        if (signal?.aborted) throw error;
        console.warn('LiDAR unavailable', error);
        return null;
      })
      .finally(tick),
  ]);

  const polygons = (key: LayerKey) => (layers[key] ?? []).flatMap((f) => toPolygons(f, frame));
  const share = (polys: Polygon[]) => totalArea(intersect(union(polys), [poly])) / areaM2;
  const overlapping = (key: LayerKey) =>
    (layers[key] ?? [])
      .map((f) => ({ f, share: share(toPolygons(f, frame)) }))
      .filter((x) => x.share > 0.001)
      .sort((a, b) => b.share - a.share);

  const buildings = polygons('buildings').filter((b) => pointInPolygon(b[0][0], poly));
  const stats = terrain ? terrainStats(terrain, poly, buildings) : null;

  const facts: Record<FactGroup, Fact[]> = {
    Terrain: [],
    'Water and nature': [],
    Planning: [],
    'Servicing and access': [],
  };
  const add = (group: FactGroup, fact: Fact) => facts[group].push(fact);
  const missing = (group: FactGroup, id: string, label: string, source: Source) =>
    add(group, { id, label, value: 'Not available', detail: 'The source did not answer.', status: 'unavailable', source });

  // ── Terrain ───────────────────────────────────────────────────────────
  if (stats) addTerrainFacts(stats, (f) => add('Terrain', f));
  else missing('Terrain', 'elevation', 'Elevation and slope', LIDAR);

  let clay = false;
  if (layers.geology) {
    const soils = overlapping('geology');
    const main = soils[0];
    clay = soils.some((s) => /marine/i.test(text(s.f.attributes.DEPOS_BED)) && /clay/i.test(text(s.f.attributes.DESCRIPT)) && s.share > 0.05);
    if (main) {
      add('Terrain', {
        id: 'geology',
        label: 'Surface soil',
        value: text(main.f.attributes.DESCRIPT) || text(main.f.attributes.DEPOS_BED),
        detail: clay
          ? 'Marine clay covers part of this land. Ottawa marine clay can be sensitive. Expect geotechnical limits on grade raise, foundations and tree planting.'
          : `Covers ${pct(main.share)} of the site.`,
        status: 'verified',
        source: LAYERS.geology.source,
        impact: clay ? 'caution' : 'neutral',
      });
    }
  } else missing('Terrain', 'geology', 'Surface soil', LAYERS.geology.source);

  if (layers.drift?.length) {
    const depths = layers.drift.flatMap((f) => (text(f.attributes.DRIFT).match(/\d+(\.\d+)?/g) ?? []).map(Number));
    add('Terrain', {
      id: 'drift',
      label: 'Depth to bedrock',
      value: depths.length ? `${Math.min(...depths)} to ${Math.max(...depths)} m` : text(layers.drift[0].attributes.DRIFT),
      detail: 'Shallowest to deepest range mapped at and around the site.',
      status: 'verified',
      source: LAYERS.drift.source,
      impact: 'neutral',
    });
  } else missing('Terrain', 'drift', 'Depth to bedrock', LAYERS.drift.source);

  for (const [key, label, none] of [
    ['unstable', 'Unstable slopes', 'None mapped'],
    ['organic', 'Organic soils', 'None mapped'],
  ] as const) {
    if (!layers[key]) missing('Terrain', key, label, LAYERS[key].source);
    else {
      const s = share(polygons(key));
      add('Terrain', {
        id: key,
        label,
        value: s > 0.001 ? `${pct(s)} of site` : none,
        status: 'verified',
        source: LAYERS[key].source,
        impact: s > 0.001 ? 'severe' : 'good',
      });
    }
  }

  // ── Water and nature ──────────────────────────────────────────────────
  const constraints: Constraint[] = [];
  const near = (polys: Polygon[], setback: number) =>
    intersect(setback > 0 ? offset(union(polys), setback, true) : union(polys), [poly]);

  const floodPolys = [...polygons('flood100'), ...polygons('floodOverlay')];
  if (!layers.flood100 && !layers.floodOverlay) {
    missing('Water and nature', 'flood', 'Flood plain', LAYERS.flood100.source);
  } else {
    const inside = near(floodPolys, 0);
    const s = totalArea(inside) / areaM2;
    if (s > 0.001) {
      constraints.push({
        id: 'flood',
        label: 'Flood plain',
        kind: 'flood',
        polygons: inside,
        setback: 0,
        source: LAYERS.flood100.source,
        note: 'New homes are generally not permitted in the 1 in 100 year flood plain.',
      });
    }
    add('Water and nature', {
      id: 'flood',
      label: 'Flood plain (1 in 100 year)',
      value: s > 0.001 ? `${pct(s)} of site` : 'None mapped on site',
      detail: layers.flood100 && layers.floodOverlay ? undefined : 'One of two flood sources did not answer.',
      status: 'verified',
      source: LAYERS.flood100.source,
      impact: s > 0.001 ? 'severe' : 'good',
    });
  }

  const watercourses: Analysis['watercourses'] = [];
  if (!layers.watercourses) missing('Water and nature', 'streams', 'Watercourses', LAYERS.watercourses.source);
  else {
    // Flow lines through ponds and pipes are drafting aids, not open channels.
    const channels = layers.watercourses.filter(
      (f) => !/waterbody|piped|structure/i.test(text(f.attributes.WATERCOURSE_TYPE)),
    );
    let onSite = 0;
    for (const [id, label, setback, matches] of [
      ['stream-permanent', 'Permanent stream', 30, (p: string) => /permanent/i.test(p)],
      ['stream-intermittent', 'Intermittent stream', 15, (p: string) => p !== '' && !/permanent/i.test(p)],
      ['stream-other', 'Stream, permanence not recorded', 30, (p: string) => p === ''],
    ] as const) {
      const paths = channels
        .filter((f) => matches(text(f.attributes.PERMANENCY)))
        .flatMap((f) => toPaths(f, frame));
      if (paths.length === 0) continue;
      const inside = paths.flatMap((p) => clipLine(p, [poly]));
      inside.forEach((path) => watercourses.push({ label, path }));
      onSite += inside.reduce((s, p) => s + lineLength(p), 0);
      const zone = intersect(bufferLines(paths, setback), [poly]);
      if (totalArea(zone) < 50) continue;
      constraints.push({
        id,
        label,
        kind: 'water',
        polygons: zone,
        setback,
        source: LAYERS.watercourses.source,
        note: `The channel is mapped by the City. The ${setback} m setback is our screening estimate. A site study and the conservation authority set the real one.`,
      });
    }
    add('Water and nature', {
      id: 'streams',
      label: 'Watercourses on site',
      value: onSite > 5 ? `${Math.round(onSite)} m` : 'None mapped',
      detail: onSite > 5 ? 'Removed from the buildable area with a setback.' : undefined,
      status: 'verified',
      source: LAYERS.watercourses.source,
      impact: onSite > 5 ? 'caution' : 'good',
    });
  }

  const waterPolys = polygons('waterbodies');
  if (waterPolys.length) {
    const zone = near(waterPolys, 30);
    if (totalArea(zone) > 50) {
      constraints.push({
        id: 'waterbody',
        label: 'Pond or lake',
        kind: 'water',
        polygons: zone,
        setback: 30,
        source: LAYERS.waterbodies.source,
        note: 'The shoreline is mapped by the City. The 30 m setback is our screening estimate.',
      });
    }
  }

  if (!layers.wetlandsSignificant || !layers.wetlandsOther || !layers.landCover) {
    missing('Water and nature', 'wetland', 'Wetlands', LAYERS.wetlandsSignificant.source);
  } else {
    const psw = polygons('wetlandsSignificant');
    const other = polygons('wetlandsOther');
    const mapped = layers.landCover
      .filter((f) => /^wetland/i.test(text(f.attributes.LABEL)))
      .flatMap((f) => toPolygons(f, frame));
    const all = union([...psw, ...other, ...mapped]);
    const s = totalArea(intersect(all, [poly])) / areaM2;
    const zone = [
      { polys: [...psw, ...other], setback: 30 },
      { polys: mapped, setback: 0 },
    ].flatMap(({ polys, setback }) => (polys.length ? near(polys, setback) : []));
    const merged = union(zone);
    if (totalArea(merged) > 50) {
      constraints.push({
        id: 'wetland',
        label: 'Wetland',
        kind: 'wetland',
        polygons: merged,
        setback: psw.length || other.length ? 30 : 0,
        source: psw.length ? LAYERS.wetlandsSignificant.source : LAYERS.landCover.source,
        note: 'Evaluated wetlands carry a 30 m screening setback. Wetlands seen only in land cover mapping have none.',
      });
    }
    const pswNear = near(psw, 120).length > 0;
    add('Water and nature', {
      id: 'wetland',
      label: 'Wetlands',
      value: s > 0.001 ? `${pct(s)} of site` : 'None mapped on site',
      detail: pswNear
        ? 'A provincially significant wetland lies within 120 m. An environmental impact study is likely.'
        : undefined,
      status: 'verified',
      source: LAYERS.wetlandsSignificant.source,
      impact: s > 0.001 ? 'severe' : pswNear ? 'caution' : 'good',
    });
  }

  if (stats) {
    add('Water and nature', {
      id: 'canopy',
      label: 'Tree cover',
      value: pct(stats.canopyShare),
      detail: 'Share of the site with cover over 2 m tall, not counting buildings.',
      status: 'derived',
      source: LIDAR,
      impact: stats.canopyShare > 0.4 ? 'caution' : 'neutral',
    });
  } else missing('Water and nature', 'canopy', 'Tree cover', LIDAR);

  if (layers.landCover) {
    const byLabel = new Map<string, number>();
    for (const { f, share: s } of overlapping('landCover')) {
      const k = text(f.attributes.LABEL);
      byLabel.set(k, (byLabel.get(k) ?? 0) + s);
    }
    const top = [...byLabel].sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (top.length) {
      add('Water and nature', {
        id: 'landcover',
        label: 'Land cover',
        value: top.map(([k, s]) => `${k} ${pct(s)}`).join(', '),
        status: 'verified',
        source: LAYERS.landCover.source,
        impact: 'neutral',
      });
    }
  }

  if (!layers.regulation) {
    missing('Water and nature', 'regulated', 'Conservation authority', LAYERS.regulation.source);
  } else {
    const s = share(polygons('regulation'));
    add('Water and nature', {
      id: 'regulated',
      label: 'Conservation authority limits',
      value: s > 0.001 ? `${pct(s)} regulated` : 'Not regulated',
      detail:
        s > 0.001
          ? `${text(layers.regulation[0].attributes.CONSERVATION_AUTHORITY)} permit needed in the regulated part.`
          : undefined,
      status: 'verified',
      source: LAYERS.regulation.source,
      impact: s > 0.001 ? 'caution' : 'good',
    });
  }

  if (terrain && stats && stats.steepShare > 0.001) {
    const cells = union(steepCells(terrain, poly));
    const steep = intersect(cells, [poly]).filter((p) => area(p) > 150);
    if (steep.length) {
      constraints.push({
        id: 'steep',
        label: `Slope over ${STEEP_PCT}%`,
        kind: 'steep',
        polygons: steep,
        setback: 0,
        source: LIDAR,
        note: `Calculated from LiDAR. The ${STEEP_PCT}% limit is our screening estimate.`,
      });
    }
  }

  // ── Planning ──────────────────────────────────────────────────────────
  let zones: ZoneShare[] = [];
  if (!layers.zoning) missing('Planning', 'zoning', 'Zoning', LAYERS.zoning.source);
  else {
    const byCode = new Map<string, ZoneShare>();
    for (const { f, share: s } of overlapping('zoning')) {
      const code = text(f.attributes.ZN_CODE2);
      const hit = byCode.get(code);
      if (hit) hit.share += s;
      else {
        byCode.set(code, {
          code,
          name: text(f.attributes.ZNAME_EN),
          share: s,
          url: text(f.attributes.URL_EN) || undefined,
        });
      }
    }
    // Hand-drawn edges clip slivers of neighbouring zones; below 1% they are noise.
    zones = [...byCode.values()].filter((z) => z.share >= 0.01).sort((a, b) => b.share - a.share);
    for (const z of zones.slice(0, 4)) {
      const info = describeZone(z.code, z.name);
      add('Planning', {
        id: `zone-${z.code}`,
        label: zones.length > 1 ? `Zoning, ${pct(z.share)} of site` : 'Zoning',
        value: `${z.code}, ${z.name}`,
        detail: info.summary,
        status: 'verified',
        source: { ...LAYERS.zoning.source, url: z.url ?? LAYERS.zoning.source.url },
        impact: info.residential ? 'good' : 'severe',
      });
    }
  }
  if (layers.appeals) {
    const hit = overlapping('appeals')[0];
    add('Planning', {
      id: 'appeal',
      label: 'Site-specific zoning appeal',
      value: hit ? `Yes, ${text(hit.f.attributes.OLT) || 'case number not listed'}` : 'None mapped',
      detail: 'Some city-wide provisions of By-law 2026-50 are also under appeal.',
      status: 'verified',
      source: LAYERS.appeals.source,
      impact: hit ? 'caution' : 'good',
    });
  } else missing('Planning', 'appeal', 'Site-specific zoning appeal', LAYERS.appeals.source);

  const transect = layers.transect?.length ? text(layers.transect[0].attributes.TRANSECT_EN) : null;
  if (transect) {
    add('Planning', {
      id: 'transect',
      label: 'Official Plan transect',
      value: transect,
      detail: layers.urbanBoundary
        ? layers.urbanBoundary.length
          ? 'Inside or touching the urban boundary.'
          : 'Outside the urban boundary.'
        : undefined,
      status: 'verified',
      source: LAYERS.transect.source,
      impact: 'neutral',
    });
  } else if (!layers.transect) missing('Planning', 'transect', 'Official Plan transect', LAYERS.transect.source);

  if (layers.designation) {
    const top = overlapping('designation').slice(0, 2);
    if (top.length) {
      add('Planning', {
        id: 'designation',
        label: 'Official Plan designation',
        value: top.map(({ f }) => text(f.attributes.DESIGN_EN)).join(', '),
        status: 'verified',
        source: LAYERS.designation.source,
        impact: 'neutral',
      });
    }
  }
  if (layers.buildings) {
    add('Planning', {
      id: 'buildings',
      label: 'Existing buildings',
      value: buildings.length ? String(buildings.length) : 'None mapped',
      detail: buildings.length ? 'The layout assumes these are removed.' : undefined,
      status: 'verified',
      source: LAYERS.buildings.source,
      impact: buildings.length ? 'caution' : 'good',
    });
  } else missing('Planning', 'buildings', 'Existing buildings', LAYERS.buildings.source);

  // ── Servicing and access ──────────────────────────────────────────────
  const roads = (layers.roads ?? []).flatMap((f) =>
    toPaths(f, frame).map((path) => ({
      name: titleCase(text(f.attributes.ROAD_NAME_FULL)),
      roadClass: titleCase(text(f.attributes.SUBCLASS)),
      path,
    })),
  );
  const toSite = (path: XY[]) => distanceToRing(path, ring);
  if (!layers.roads) missing('Servicing and access', 'roads', 'Road frontage', LAYERS.roads.source);
  else {
    const touching = [...new Set(roads.filter((r) => toSite(r.path) < 25).map((r) => r.name))].filter(Boolean);
    add('Servicing and access', {
      id: 'roads',
      label: 'Public roads at the edge',
      value: touching.length ? touching.slice(0, 4).join(', ') : 'None within 25 m',
      status: 'derived',
      source: LAYERS.roads.source,
      impact: touching.length ? 'good' : 'severe',
    });
  }

  const pipe = (key: 'water' | 'sanitary', label: string): boolean | null => {
    const features = layers[key];
    if (!features) {
      missing('Servicing and access', key, label, LAYERS[key].source);
      return null;
    }
    const d = Math.min(Infinity, ...features.flatMap((f) => toPaths(f, frame)).map(toSite));
    add('Servicing and access', {
      id: key,
      label,
      value: d === Infinity ? 'None within 1 km' : d < 1 ? 'On site' : `${formatMetres(d)} away`,
      detail: 'Distance only. Spare capacity is not published.',
      status: 'derived',
      source: LAYERS[key].source,
      impact: d < 100 ? 'good' : d < 500 ? 'caution' : 'severe',
    });
    return d < 500;
  };
  const hasWater = pipe('water', 'Nearest water main');
  const hasSewer = pipe('sanitary', 'Nearest sanitary sewer');
  const serviced = hasWater === null || hasSewer === null ? null : hasWater && hasSewer;

  const points = (key: LayerKey) =>
    (layers[key] ?? [])
      .filter((f) => f.geometry?.x != null && f.geometry.y != null)
      .map((f) => {
        const at = frame.toLocal([f.geometry!.x!, f.geometry!.y!]);
        return { name: text(f.attributes.NAME), d: pointInPolygon(at, poly) ? 0 : nearestOnLine(at, [...ring, ring[0]]).distance };
      })
      .sort((a, b) => a.d - b.d);
  for (const [key, label, none] of [
    ['transit', 'Nearest transit station', 'None within 5 km'],
    ['schools', 'Nearest school', 'None within 2.5 km'],
  ] as const) {
    if (!layers[key]) {
      missing('Servicing and access', key, label, LAYERS[key].source);
      continue;
    }
    const hit = points(key)[0];
    add('Servicing and access', {
      id: key,
      label,
      value: hit ? `${hit.name}, ${formatMetres(hit.d)}` : none,
      detail: 'Straight line distance.',
      status: 'derived',
      source: LAYERS[key].source,
      impact: hit && hit.d < 1500 ? 'good' : 'neutral',
    });
  }
  if (layers.parks) {
    const d = Math.min(
      Infinity,
      ...polygons('parks').map((p) => toSite([...p[0], p[0][0]])),
    );
    add('Servicing and access', {
      id: 'parks',
      label: 'Nearest park',
      value: d === Infinity ? 'None within 800 m' : d < 5 ? 'At the site edge' : `${formatMetres(d)} away`,
      status: 'derived',
      source: LAYERS.parks.source,
      impact: d < 400 ? 'good' : 'neutral',
    });
  }

  return {
    siteId: site.id,
    fetchedAt: new Date().toISOString(),
    areaM2,
    perimeterM: perimeter(ring),
    facts: (Object.keys(facts) as FactGroup[]).map((group) => ({ group, items: facts[group] })),
    terrain: stats ? terrain : null,
    terrainStats: stats,
    constraints,
    zones,
    roads,
    buildings,
    watercourses,
    dcArea: dcArea(layers.dcArea),
    transect,
    serviced,
    clay,
  };
}

function addTerrainFacts(s: TerrainStats, add: (f: Fact) => void) {
  add({
    id: 'elevation',
    label: 'Elevation',
    value: `${s.min.toFixed(1)} to ${s.max.toFixed(1)} m`,
    detail: `${(s.max - s.min).toFixed(1)} m of relief above sea level datum.`,
    status: 'verified',
    source: LIDAR,
    impact: 'neutral',
  });
  add({
    id: 'slope',
    label: 'Average slope',
    value: `${s.meanSlopePct.toFixed(1)}%`,
    detail: `Nine tenths of the land is flatter than ${s.p90SlopePct.toFixed(1)}%.`,
    status: 'derived',
    source: LIDAR,
    impact: s.meanSlopePct < 5 ? 'good' : s.meanSlopePct < 12 ? 'caution' : 'severe',
  });
}

function dcArea(features: ArcFeature[] | null): DcArea {
  if (!features?.length) return 'unknown';
  const no = Number(features[0].attributes.AREA_NO);
  // Area 6 is the Greenbelt itself, which the fee schedule does not list separately.
  return no === 1 ? 'inside-greenbelt' : no === 2 ? 'outside-greenbelt' : no === 3 ? 'rural' : 'unknown';
}

function distanceToRing(path: XY[], ring: XY[]): number {
  const closed = [...ring, ring[0]];
  let d = Infinity;
  for (const p of path) {
    if (pointInPolygon(p, [ring])) return 0;
    d = Math.min(d, nearestOnLine(p, closed).distance);
  }
  if (path.length >= 2) for (const p of ring) d = Math.min(d, nearestOnLine(p, path).distance);
  else for (const p of ring) d = Math.min(d, distance(p, path[0]));
  return d;
}

const pct = (v: number) => (v > 0 && v < 0.01 ? 'under 1%' : `${Math.round(v * 100)}%`);
const formatMetres = (d: number) =>
  d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d / 5) * 5 || Math.round(d)} m`;
const titleCase = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
