import ClipperLib from 'clipper-lib';
import type { Polygon, Ring, XY } from '../domain/types';

/** Clipper works on integers, so coordinates are scaled to millimetres. */
const SCALE = 1000;

type IntPath = { X: number; Y: number }[];

const toPath = (ring: Ring): IntPath =>
  ring.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
const fromPath = (path: IntPath): Ring => path.map((p) => [p.X / SCALE, p.Y / SCALE]);

function treeToPolygons(tree: ClipperLib.PolyTree): Polygon[] {
  return ClipperLib.JS.PolyTreeToExPolygons(tree).map((ex) => [
    fromPath(ex.outer as IntPath),
    ...(ex.holes as IntPath[]).map(fromPath),
  ]);
}

function boolean(type: ClipperLib.ClipType, subject: Polygon[], clip: Polygon[]): Polygon[] {
  const c = new ClipperLib.Clipper();
  // Orient rings so the non-zero rule treats holes as holes.
  const add = (polys: Polygon[], role: ClipperLib.PolyType) => {
    for (const poly of polys) {
      poly.forEach((ring, i) => {
        if (ring.length < 3) return;
        const path = toPath(ring);
        if (ClipperLib.Clipper.Orientation(path) !== (i === 0)) path.reverse();
        c.AddPath(path, role, true);
      });
    }
  };
  add(subject, ClipperLib.PolyType.ptSubject);
  add(clip, ClipperLib.PolyType.ptClip);
  const tree = new ClipperLib.PolyTree();
  const fill = ClipperLib.PolyFillType.pftNonZero;
  c.Execute(type, tree, fill, fill);
  return treeToPolygons(tree);
}

export const union = (polys: Polygon[]) => boolean(ClipperLib.ClipType.ctUnion, polys, []);
export const intersect = (a: Polygon[], b: Polygon[]) =>
  boolean(ClipperLib.ClipType.ctIntersection, a, b);
export const subtract = (a: Polygon[], b: Polygon[]) =>
  b.length === 0 ? a : boolean(ClipperLib.ClipType.ctDifference, a, b);

/** Grow (positive) or shrink (negative) polygons by `distance` metres. */
export function offset(polys: Polygon[], distance: number, round = false): Polygon[] {
  if (polys.length === 0) return [];
  const co = new ClipperLib.ClipperOffset(2, 0.05 * SCALE);
  const join = round ? ClipperLib.JoinType.jtRound : ClipperLib.JoinType.jtMiter;
  for (const poly of polys) {
    poly.forEach((ring, i) => {
      if (ring.length < 3) return;
      const path = toPath(ring);
      if (ClipperLib.Clipper.Orientation(path) !== (i === 0)) path.reverse();
      co.AddPath(path, join, ClipperLib.EndType.etClosedPolygon);
    });
  }
  const tree = new ClipperLib.PolyTree();
  co.Execute(tree, distance * SCALE);
  return treeToPolygons(tree);
}

/** Turn lines into bands of the given half width. */
export function bufferLines(lines: XY[][], half: number, cap: 'round' | 'butt' = 'round'): Polygon[] {
  if (lines.length === 0) return [];
  const co = new ClipperLib.ClipperOffset(2, 0.05 * SCALE);
  const end = cap === 'round' ? ClipperLib.EndType.etOpenRound : ClipperLib.EndType.etOpenButt;
  for (const line of lines) {
    if (line.length >= 2) co.AddPath(toPath(line), ClipperLib.JoinType.jtRound, end);
  }
  const tree = new ClipperLib.PolyTree();
  co.Execute(tree, half * SCALE);
  return treeToPolygons(tree);
}

/** Keep the parts of a line that fall inside the polygons. */
export function clipLine(line: XY[], area: Polygon[]): XY[][] {
  const c = new ClipperLib.Clipper();
  c.AddPath(toPath(line), ClipperLib.PolyType.ptSubject, false);
  for (const poly of area) {
    for (const ring of poly) c.AddPath(toPath(ring), ClipperLib.PolyType.ptClip, true);
  }
  const tree = new ClipperLib.PolyTree();
  const fill = ClipperLib.PolyFillType.pftEvenOdd;
  c.Execute(ClipperLib.ClipType.ctIntersection, tree, fill, fill);
  return (ClipperLib.Clipper.OpenPathsFromPolyTree(tree) as IntPath[]).map(fromPath);
}

export function ringArea(ring: Ring): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return a / 2;
}

export function area(poly: Polygon): number {
  return poly.reduce((sum, ring, i) => sum + (i === 0 ? 1 : -1) * Math.abs(ringArea(ring)), 0);
}

export const totalArea = (polys: Polygon[]) => polys.reduce((s, p) => s + area(p), 0);

export function perimeter(ring: Ring): number {
  return ring.reduce((s, p, i) => s + distance(p, ring[(i + 1) % ring.length]), 0);
}

export const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function lineLength(line: XY[]): number {
  let s = 0;
  for (let i = 1; i < line.length; i++) s += distance(line[i - 1], line[i]);
  return s;
}

export function pointInPolygon([x, y]: XY, poly: Polygon): boolean {
  let inside = false;
  for (const ring of poly) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

export const inAny = (p: XY, polys: Polygon[]) => polys.some((poly) => pointInPolygon(p, poly));

export function centroid(ring: Ring): XY {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    a += f;
    cx += (ring[j][0] + ring[i][0]) * f;
    cy += (ring[j][1] + ring[i][1]) * f;
  }
  return Math.abs(a) < 1e-9 ? ring[0] : [cx / (3 * a), cy / (3 * a)];
}

export function bounds(points: XY[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

/** Closest point on a line to `p`, with its distance. */
export function nearestOnLine(p: XY, line: XY[]): { point: XY; distance: number } {
  let best = { point: line[0], distance: Infinity };
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1];
    const dx = line[i][0] - ax;
    const dy = line[i][1] - ay;
    const len = dx * dx + dy * dy || 1e-9;
    const t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / len));
    const q: XY = [ax + t * dx, ay + t * dy];
    const d = distance(p, q);
    if (d < best.distance) best = { point: q, distance: d };
  }
  return best;
}

export function selfIntersects(ring: Ring): boolean {
  const n = ring.length;
  const cross = (o: XY, a: XY, b: XY) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const a = ring[i];
      const b = ring[i + 1];
      const c = ring[j];
      const d = ring[(j + 1) % n];
      if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return true;
    }
  }
  return false;
}
