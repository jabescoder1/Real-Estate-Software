import type { LngLat, Polygon, TerrainGrid } from '../domain/types';
import { slopeGrid } from '../geo/terrain';
import { inAny } from '../geo/polygon';
import type { LocalFrame } from '../geo/projection';

export type TerrainView = 'elevation' | 'slope' | 'cover';

/** Single-hue ramps from low to high, so that darker always means more. */
export const RAMPS: Record<TerrainView, string[]> = {
  elevation: ['#f3efe3', '#d9c9a5', '#b3965f', '#7d6135', '#46351c'],
  slope: ['#fbf0ea', '#f1c4ae', '#dd8a68', '#b34f30', '#6e2612'],
  cover: ['#eef4e8', '#c0d8ae', '#84b06c', '#477f3d', '#1f4c22'],
};

export interface TerrainPicture {
  url: string;
  /** Corners in the order the map expects: north-west, north-east, south-east, south-west. */
  corners: [LngLat, LngLat, LngLat, LngLat];
  min: number;
  max: number;
  unit: string;
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Draws measured LiDAR values, clipped to the site, with hill shading on elevation. */
export function terrainPicture(t: TerrainGrid, view: TerrainView, site: Polygon, frame: LocalFrame): TerrainPicture {
  const values = view === 'elevation' ? t.ground : view === 'slope' ? slopeGrid(t) : t.cover;
  const inside = new Uint8Array(values.length);
  const seen: number[] = [];
  for (let r = 0; r < t.rows; r++) {
    for (let c = 0; c < t.cols; c++) {
      const i = r * t.cols + c;
      if (Number.isNaN(values[i]) || !inAny([t.origin[0] + c * t.cell, t.origin[1] + r * t.cell], [site])) continue;
      inside[i] = 1;
      seen.push(values[i]);
    }
  }
  seen.sort((a, b) => a - b);
  const at = (q: number) => seen[Math.min(seen.length - 1, Math.floor(seen.length * q))] ?? 0;
  const min = view === 'elevation' ? at(0.005) : 0;
  const max = view === 'elevation' ? Math.max(at(0.995), min + 0.5) : view === 'slope' ? Math.max(8, at(0.98)) : Math.max(5, at(0.995));

  const canvas = document.createElement('canvas');
  canvas.width = t.cols;
  canvas.height = t.rows;
  const g = canvas.getContext('2d')!;
  const image = g.createImageData(t.cols, t.rows);
  const ramp = RAMPS[view].map(rgb);
  for (let r = 0; r < t.rows; r++) {
    for (let c = 0; c < t.cols; c++) {
      const i = r * t.cols + c;
      if (!inside[i]) continue;
      const k = Math.max(0, Math.min(0.9999, (values[i] - min) / (max - min))) * (ramp.length - 1);
      const from = ramp[Math.floor(k)];
      const to = ramp[Math.floor(k) + 1];
      const f = k % 1;
      let shade = 1;
      if (view === 'elevation' && c > 0 && r > 0 && c < t.cols - 1 && r < t.rows - 1) {
        const dx = t.ground[i + 1] - t.ground[i - 1];
        const dy = t.ground[i + t.cols] - t.ground[i - t.cols];
        const s = ((dx - dy) / (2 * t.cell)) * 2.2;
        if (!Number.isNaN(s)) shade = Math.max(0.72, Math.min(1.22, 1 + s));
      }
      // Rows run south to north in the grid and top to bottom in the image.
      const o = ((t.rows - 1 - r) * t.cols + c) * 4;
      for (let b = 0; b < 3; b++) image.data[o + b] = Math.min(255, (from[b] + (to[b] - from[b]) * f) * shade);
      image.data[o + 3] = 235;
    }
  }
  g.putImageData(image, 0, 0);
  const x0 = t.origin[0] - t.cell / 2;
  const y0 = t.origin[1] - t.cell / 2;
  const x1 = x0 + t.cols * t.cell;
  const y1 = y0 + t.rows * t.cell;
  return {
    url: canvas.toDataURL(),
    corners: [frame.toLngLat([x0, y1]), frame.toLngLat([x1, y1]), frame.toLngLat([x1, y0]), frame.toLngLat([x0, y0])],
    min,
    max,
    unit: view === 'slope' ? '%' : 'm',
  };
}
