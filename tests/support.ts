import { readFileSync } from 'node:fs';
import type { Site } from '../src/domain/types';

type Recorded = [Record<string, unknown>, unknown];
const load = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8')) as { layers: Record<string, Recorded[]> };
const fixture = load('navan');
/** A shorter recording for the Orléans example: roads, stream, zoning and pipes. */
export const orleans = load('orleans');

/** Answers an ArcGIS query from the recorded responses. */
export function respond(url: string, { layers } = fixture): object | null {
  const path = /services\/(.+\/MapServer\/\d+)\/query/.exec(url)?.[1];
  if (!path || !(path in layers)) return null;
  return {
    features: layers[path].map(([attributes, g]) => ({ attributes, geometry: geometry(g) })),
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
