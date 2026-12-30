import type { Analysis, LngLat, NearbyRoad, Polygon, Programme, TerrainGrid, XY } from '../domain/types';
import { area, bounds, intersect, offset, pointInPolygon, subtract, union } from '../geo/polygon';
import { frameFor } from '../geo/projection';
import { coverAt } from '../geo/terrain';

/** Fast inside test: a bitmap of the buildable land. */
export interface Mask {
  has(p: XY): boolean;
}

export interface Context {
  site: Polygon;
  developable: Polygon[];
  mask: Mask;
  terrain: TerrainGrid | null;
  roads: NearbyRoad[];
  programme: Programme;
}

const MIN_PIECE_M2 = 250;

export function createContext(ring: LngLat[], analysis: Analysis, programme: Programme): Context {
  const frame = frameFor(ring);
  const site: Polygon = [ring.map(frame.toLocal)];
  const blocked = analysis.constraints
    .filter((c) => !programme.ignored.includes(c.id))
    .flatMap((c) => c.polygons);
  if (programme.keepWoodland && analysis.terrain) blocked.push(...woodland(analysis.terrain, site));
  const developable = subtract([site], union(blocked)).filter((p) => area(p) >= MIN_PIECE_M2);
  return {
    site,
    developable,
    mask: rasterise(developable),
    terrain: analysis.terrain,
    roads: analysis.roads,
    programme,
  };
}

/** Builds contexts for one site and reuses the buildable land until an input to it changes. */
export function contextFor(ring: LngLat[], analysis: Analysis): (programme: Programme) => Context {
  let last: { key: string; value: Context } | null = null;
  return (programme) => {
    const key = `${programme.keepWoodland}|${programme.ignored.join()}`;
    if (last?.key !== key) last = { key, value: createContext(ring, analysis, programme) };
    else if (last.value.programme !== programme) last.value = { ...last.value, programme };
    return last.value;
  };
}

/** A grid test for "is this point inside", accurate to about a metre on the largest sites. */
export function rasterise(polys: Polygon[]): Mask {
  if (polys.length === 0) return { has: () => false };
  const b = bounds(polys.flatMap((p) => p[0]));
  const cell = Math.max(0.5, Math.max(b.maxX - b.minX, b.maxY - b.minY) / 900);
  const cols = Math.ceil((b.maxX - b.minX) / cell) + 1;
  const rows = Math.ceil((b.maxY - b.minY) / cell) + 1;
  const bits = new Uint8Array(cols * rows);
  // Scanline fill, so cost does not depend on how many vertices the setbacks have.
  for (let r = 0; r < rows; r++) {
    const y = b.minY + r * cell;
    for (const poly of polys) {
      const xs: number[] = [];
      for (const ring of poly) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const [xi, yi] = ring[i];
          const [xj, yj] = ring[j];
          if (yi > y !== yj > y) xs.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
        }
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const from = Math.ceil((xs[k] - b.minX) / cell);
        const to = Math.floor((xs[k + 1] - b.minX) / cell);
        for (let c = from; c <= to; c++) bits[r * cols + c] = 1;
      }
    }
  }
  return {
    has([x, y]) {
      const c = Math.round((x - b.minX) / cell);
      const r = Math.round((y - b.minY) / cell);
      return c >= 0 && r >= 0 && c < cols && r < rows && bits[r * cols + c] === 1;
    },
  };
}

/** Stands of trees over 5 m tall and larger than a quarter hectare. */
function woodland(t: TerrainGrid, site: Polygon): Polygon[] {
  const size = Math.max(10, t.cell * 2);
  const b = bounds(site[0]);
  const cells: Polygon[] = [];
  for (let y = b.minY; y < b.maxY; y += size) {
    for (let x = b.minX; x < b.maxX; x += size) {
      let tall = 0;
      for (let i = 0; i < 9; i++) {
        const p: XY = [x + (((i % 3) + 0.5) * size) / 3, y + ((Math.floor(i / 3) + 0.5) * size) / 3];
        if (coverAt(t, p) > 5) tall++;
      }
      if (tall >= 6 && pointInPolygon([x + size / 2, y + size / 2], site)) {
        cells.push([[[x, y], [x + size, y], [x + size, y + size], [x, y + size]]]);
      }
    }
  }
  const joined = offset(offset(union(cells), 6, true), -6, true);
  return intersect(joined, [site]).filter((p) => area(p) > 2500);
}
