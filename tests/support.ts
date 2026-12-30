import { readFileSync } from 'node:fs';
import type { Site } from '../src/domain/types';

type Recorded = [Record<string, unknown>, unknown];
const fixture = JSON.parse(readFileSync(new URL('./fixtures/navan.json', import.meta.url), 'utf8')) as {
  layers: Record<string, Recorded[]>;
};

/** Answers an ArcGIS query from the recorded responses. */
export function respond(url: string): object | null {
  const path = /services\/(.+\/MapServer\/\d+)\/query/.exec(url)?.[1];
  if (!path || !(path in fixture.layers)) return null;
  return {
    features: fixture.layers[path].map(([attributes, g]) => ({ attributes, geometry: geometry(g) })),
  };
}

function geometry(g: unknown) {
  if (!Array.isArray(g)) return undefined;
  if (typeof g[0] === 'number') return { x: g[0], y: g[1] };
  const rings = g as number[][][];
  const first = rings[0][0];
  const last = rings[0][rings[0].length - 1];
  return first[0] === last[0] && first[1] === last[1] ? { rings } : { paths: rings };
}

const ring = (fixture.layers['Planning/MapServer/19'][0][1] as [number, number][][])[0];
export const NAVAN: Site = { id: 'navan', name: 'Navan', origin: 'city-record', ring: ring.slice(0, -1) };
