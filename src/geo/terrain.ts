import type { Polygon, TerrainGrid, TerrainStats, XY } from '../domain/types';
import { inAny } from './polygon';

const CANOPY_MIN_HEIGHT = 2;
export const STEEP_PCT = 25;

export function elevationAt(t: TerrainGrid, [x, y]: XY): number {
  const c = Math.round((x - t.origin[0]) / t.cell);
  const r = Math.round((y - t.origin[1]) / t.cell);
  return c < 0 || r < 0 || c >= t.cols || r >= t.rows ? NaN : t.ground[r * t.cols + c];
}

export function coverAt(t: TerrainGrid, [x, y]: XY): number {
  const c = Math.round((x - t.origin[0]) / t.cell);
  const r = Math.round((y - t.origin[1]) / t.cell);
  return c < 0 || r < 0 || c >= t.cols || r >= t.rows ? 0 : t.cover[r * t.cols + c] || 0;
}

/**
 * Slope in percent, measured across about 10 m. At 1 m spacing LiDAR picks up
 * plough furrows and ditches, which say nothing about building on the land.
 */
export function slopeGrid(t: TerrainGrid): Float32Array {
  const k = Math.max(1, Math.round(5 / t.cell));
  const out = new Float32Array(t.ground.length).fill(NaN);
  for (let r = k; r < t.rows - k; r++) {
    for (let c = k; c < t.cols - k; c++) {
      const i = r * t.cols + c;
      const dx = (t.ground[i + k] - t.ground[i - k]) / (2 * k * t.cell);
      const dy = (t.ground[i + k * t.cols] - t.ground[i - k * t.cols]) / (2 * k * t.cell);
      out[i] = Math.hypot(dx, dy) * 100;
    }
  }
  return out;
}

/** Returns null when less than half of the site has LiDAR coverage. */
export function terrainStats(
  t: TerrainGrid,
  site: Polygon,
  buildings: Polygon[],
): TerrainStats | null {
  const slope = slopeGrid(t);
  const slopes: number[] = [];
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let n = 0;
  let cells = 0;
  let canopy = 0;
  for (let r = 0; r < t.rows; r++) {
    for (let c = 0; c < t.cols; c++) {
      const p: XY = [t.origin[0] + c * t.cell, t.origin[1] + r * t.cell];
      if (!inAny(p, [site])) continue;
      cells++;
      const i = r * t.cols + c;
      const z = t.ground[i];
      if (Number.isNaN(z)) continue;
      n++;
      sum += z;
      if (z < min) min = z;
      if (z > max) max = z;
      if (!Number.isNaN(slope[i])) slopes.push(slope[i]);
      if (t.cover[i] > CANOPY_MIN_HEIGHT && !inAny(p, buildings)) canopy++;
    }
  }
  if (n === 0 || n < cells / 2) return null;
  slopes.sort((a, b) => a - b);
  return {
    min,
    max,
    mean: sum / n,
    meanSlopePct: slopes.reduce((s, v) => s + v, 0) / Math.max(1, slopes.length),
    p90SlopePct: slopes[Math.floor(slopes.length * 0.9)] ?? 0,
    steepShare: slopes.filter((s) => s > STEEP_PCT).length / Math.max(1, slopes.length),
    canopyShare: canopy / n,
    resolution: t.cell,
  };
}

/** Squares where the ground is too steep to build on without major works. */
export function steepCells(t: TerrainGrid, site: Polygon): Polygon[] {
  const slope = slopeGrid(t);
  const step = Math.max(1, Math.round(8 / t.cell));
  const size = step * t.cell;
  const out: Polygon[] = [];
  for (let r = 0; r + step <= t.rows; r += step) {
    for (let c = 0; c + step <= t.cols; c += step) {
      let steep = 0;
      for (let i = 0; i < step; i++) {
        for (let j = 0; j < step; j++) {
          if (slope[(r + i) * t.cols + c + j] > STEEP_PCT) steep++;
        }
      }
      if (steep < (step * step) / 2) continue;
      const x = t.origin[0] + (c - 0.5) * t.cell;
      const y = t.origin[1] + (r - 0.5) * t.cell;
      if (!inAny([x + size / 2, y + size / 2], [site])) continue;
      out.push([[[x, y], [x + size, y], [x + size, y + size], [x, y + size]]]);
    }
  }
  return out;
}
