import { describe, expect, it } from 'vitest';
import type { Polygon, XY } from '../src/domain/types';
import { queryUrl, toPolygons } from '../src/geo/arcgis';
import { area, clipLine, intersect, offset, pointInPolygon, selfIntersects, subtract, totalArea } from '../src/geo/polygon';
import { createFrame } from '../src/geo/projection';

const square = (x: number, y: number, s: number): Polygon => [[[x, y], [x + s, y], [x + s, y + s], [x, y + s]]];

describe('polygons', () => {
  it('cuts, joins and grows shapes', () => {
    expect(totalArea(intersect([square(0, 0, 10)], [square(5, 5, 10)]))).toBeCloseTo(25, 1);
    const ring = subtract([square(0, 0, 10)], [square(3, 3, 4)]);
    expect(area(ring[0])).toBeCloseTo(84, 1);
    expect(pointInPolygon([5, 5], ring[0])).toBe(false);
    expect(totalArea(offset([square(0, 0, 10)], -2))).toBeCloseTo(36, 1);
  });
  it('clips a line to a shape', () => {
    const [part] = clipLine([[-5, 5], [15, 5]], [square(0, 0, 10)]);
    expect(Math.abs(part[0][0] - part[part.length - 1][0])).toBeCloseTo(10, 1);
  });
  it('finds a boundary that crosses itself', () => {
    expect(selfIntersects([[0, 0], [10, 10], [10, 0], [0, 10]])).toBe(true);
    expect(selfIntersects(square(0, 0, 5)[0])).toBe(false);
  });
});

describe('projection', () => {
  it('returns to the same place and measures in metres', () => {
    const f = createFrame([-75.7, 45.4]);
    const p: XY = f.toLocal([-75.69, 45.41]);
    expect(p[1]).toBeCloseTo(1111.4, 0);
    expect(p[0]).toBeCloseTo(783, 0);
    expect(f.toLngLat(p)[0]).toBeCloseTo(-75.69, 9);
  });
});

describe('City map service', () => {
  it('asks for plain JSON in degrees', () => {
    const url = new URL(queryUrl({ layer: 'https://x/0', fields: ['A'], envelope: [-76, 45, -75, 46] }));
    expect(url.searchParams.get('f')).toBe('json');
    expect(url.searchParams.get('outSR')).toBe('4326');
  });
  it('keeps holes in Esri rings', () => {
    const f = createFrame([0, 0]);
    const d = 1e-4;
    const outer = [[0, 0], [0, 4 * d], [4 * d, 4 * d], [4 * d, 0], [0, 0]];
    const hole = [[d, d], [2 * d, d], [2 * d, 2 * d], [d, 2 * d], [d, d]];
    const polygons = toPolygons({ attributes: {}, geometry: { rings: [outer, hole] } }, f);
    expect(polygons).toHaveLength(1);
    expect(polygons[0]).toHaveLength(2);
  });
});
