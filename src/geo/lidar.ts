import { fromUrl, type GeoTIFF } from 'geotiff';
import proj4 from 'proj4';
import type { TerrainGrid, XY } from '../domain/types';
import { bounds } from './polygon';
import type { LocalFrame } from './projection';

/**
 * Reads the federal 1 m LiDAR mosaic (HRDEM) straight from its public bucket.
 * The files are cloud optimised, so only the tiles that cover the site are downloaded.
 */

const CRS =
  '+proj=lcc +lat_0=49 +lon_0=-95 +lat_1=49 +lat_2=77 +x_0=0 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs';
const BUCKET = 'https://canelevation-dem.s3.ca-central-1.amazonaws.com/hrdem-mosaic-1m';

/** Mosaic tiles that cover Ottawa. They meet at x = 1,500,000, which runs through Kanata. */
const TILES = [
  { id: '8_2', minX: 1_000_000, maxX: 1_500_000, maxY: 0 },
  { id: '9_2', minX: 1_500_000, maxX: 2_000_000, maxY: 0 },
];

const cache = new Map<string, Promise<GeoTIFF>>();
function openTile(id: string, kind: 'dtm' | 'dsm'): Promise<GeoTIFF> {
  const url = `${BUCKET}/${id}-mosaic-1m-${kind}.tif`;
  let hit = cache.get(url);
  if (!hit) {
    hit = fromUrl(url);
    hit.catch(() => cache.delete(url));
    cache.set(url, hit);
  }
  return hit;
}

interface Mosaic {
  data: Float32Array;
  width: number;
  height: number;
  minX: number;
  maxY: number;
  step: number;
}

async function readMosaic(
  kind: 'dtm' | 'dsm',
  box: { minX: number; minY: number; maxX: number; maxY: number },
  level: number,
  signal?: AbortSignal,
): Promise<Mosaic> {
  const step = 2 ** level;
  const minX = Math.floor(box.minX / step) * step;
  const maxY = Math.ceil(box.maxY / step) * step;
  const width = Math.ceil((box.maxX - minX) / step) + 1;
  const height = Math.ceil((maxY - box.minY) / step) + 1;
  const data = new Float32Array(width * height).fill(NaN);

  await Promise.all(
    TILES.map(async (tile) => {
      const from = Math.max(0, (tile.minX - minX) / step);
      const to = Math.min(width, (tile.maxX - minX) / step);
      if (from >= to) return;
      const tiff = await openTile(tile.id, kind);
      const image = await tiff.getImage(level);
      const left = (minX - tile.minX) / step + from;
      const top = (tile.maxY - maxY) / step;
      const raster = (await image.readRasters({
        window: [left, top, left + (to - from), top + height],
        interleave: true,
        signal,
      })) as unknown as Float32Array;
      const w = to - from;
      for (let r = 0; r < height; r++) {
        for (let c = 0; c < w; c++) {
          const v = raster[r * w + c];
          if (v > -1000) data[r * width + from + c] = v;
        }
      }
    }),
  );
  return { data, width, height, minX, maxY, step };
}

function sample(m: Mosaic, x: number, y: number): number {
  const c = Math.floor((x - m.minX) / m.step);
  const r = Math.floor((m.maxY - y) / m.step);
  return c < 0 || r < 0 || c >= m.width || r >= m.height ? NaN : m.data[r * m.width + c];
}

/** Sample ground and cover on a grid aligned to the site's local frame. */
export async function readTerrain(
  ring: XY[],
  frame: LocalFrame,
  signal?: AbortSignal,
): Promise<TerrainGrid> {
  const margin = 30;
  const b = bounds(ring);
  const spanX = b.maxX - b.minX + margin * 2;
  const spanY = b.maxY - b.minY + margin * 2;
  // About 260 cells on the long side keeps downloads small and detail high.
  const cell = Math.max(1, Math.ceil(Math.max(spanX, spanY) / 260));
  const level = Math.max(0, Math.floor(Math.log2(cell)));
  const cols = Math.ceil(spanX / cell);
  const rows = Math.ceil(spanY / cell);
  const origin: XY = [b.minX - margin + cell / 2, b.minY - margin + cell / 2];

  const convert = proj4('EPSG:4326', CRS);
  const xs = new Float64Array(cols * rows);
  const ys = new Float64Array(cols * rows);
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const [x, y] = convert.forward(
        frame.toLngLat([origin[0] + c * cell, origin[1] + r * cell]) as [number, number],
      );
      const i = r * cols + c;
      xs[i] = x;
      ys[i] = y;
      if (x < box.minX) box.minX = x;
      if (x > box.maxX) box.maxX = x;
      if (y < box.minY) box.minY = y;
      if (y > box.maxY) box.maxY = y;
    }
  }

  const [dtm, dsm] = await Promise.all([
    readMosaic('dtm', box, level, signal),
    readMosaic('dsm', box, level, signal),
  ]);
  const ground = new Float32Array(cols * rows);
  const cover = new Float32Array(cols * rows);
  for (let i = 0; i < ground.length; i++) {
    ground[i] = sample(dtm, xs[i], ys[i]);
    const top = sample(dsm, xs[i], ys[i]);
    cover[i] = Math.max(0, top - ground[i]);
  }
  return { cols, rows, cell, origin, ground, cover };
}
