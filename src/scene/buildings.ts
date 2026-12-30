import type { HomeType, Lot } from '../domain/types';
import { STOREY_HEIGHT } from '../domain/zoning';
import type { Mesher } from './mesher';

/** Building shapes for each home type. Materials follow what is common in Ottawa suburbs. */

const BRICK = ['#96624f', '#a5735c', '#7f5447', '#b39a80', '#a08d7a', '#8b8078'];
const SIDING = ['#e6e2d8', '#d5d3cb', '#c3c7c5', '#b7b2a6', '#8d979a', '#6f7a80', '#dcd5c5'];
const ROOF = ['#6b6e70', '#77716a', '#616870', '#80776c', '#6e6862'];
const DOOR = ['#2e3b40', '#5b2f2b', '#3b4a3d', '#7a5a3c', '#22282b'];
const GLASS = '#5c727c';
const GLASS_DARK = '#46585f';
const TRIM = '#f1efe9';

type Look = (n: number) => number;
/** The same lot always gets the same look, so a street does not flicker while the plan changes. */
export function lookOf(x: number, y: number): Look {
  const h = Math.imul(Math.round(x * 4) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(Math.round(y * 4), 0xc2b2ae35);
  return (n) => {
    let t = Math.imul(h ^ (n * 0x27d4eb2f), 0x165667b1);
    t = Math.imul(t ^ (t >>> 15), 0x85ebca6b);
    return ((t ^ (t >>> 13)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(list: T[], v: number) => list[Math.floor(v * list.length) % list.length];

/** `fine` adds side and rear windows. Large plans leave them out. */
export function drawBuilding(m: Mesher, lot: Lot, birth: number, death: number, fine: boolean) {
  const b = lot.building;
  // Turn the building so that its front faces the street.
  const into = -Math.sin(b.angle) * lot.inward[0] + Math.cos(b.angle) * lot.inward[1];
  m.place(b.centre, into >= 0 ? b.angle : b.angle + Math.PI, birth, death);
  const look = lookOf(lot.front[0], lot.front[1]);
  const w = b.width / 2;
  const d = b.depth / 2;
  const storey = STOREY_HEIGHT[lot.type] - 0.75;
  SHAPES[lot.type](m, { w, d, storeys: b.storeys, storey, look, fine });
}

interface Size { w: number; d: number; storeys: number; storey: number; look: Look; fine: boolean }

function garageDoor(m: Mesher, x: number, y: number, w: number) {
  m.opening('front', y, x, 0.05, w, 2.2, '#dcdad3', TRIM);
  m.opening('front', y, x, 1.68, w - 0.5, 0.32, GLASS, '#dcdad3');
}

function sideWindows(m: Mesher, s: Size) {
  if (!s.fine) return;
  for (let f = 0; f < s.storeys; f++) {
    const z = f * s.storey + 0.95;
    const n = Math.max(2, Math.round((s.w * 2) / 3.4));
    for (let i = 0; i < n; i++) m.opening('back', s.d, -s.w + ((i + 0.5) * 2 * s.w) / n, z, f ? 1.2 : 1.7, f ? 1.3 : 1.5, GLASS);
  }
}

function detached(m: Mesher, s: Size) {
  const { w, d, storeys, storey, look, fine } = s;
  const base = pick(BRICK, look(1));
  const upper = look(2) < 0.45 ? base : pick(SIDING, look(3));
  const roof = pick(ROOF, look(4));
  const flip = look(5) < 0.5 ? -1 : 1;
  const top = storeys * storey;
  const front = -d + 1.5;
  const garage = Math.min(5.4, w * 1.05);
  const wide = garage + 0.6;
  // Main house, set back behind the garage.
  m.box(-w, w, front, d, 0, storey, base);
  if (storeys > 1) m.box(-w, w, front, d, storey, top, upper);
  const hip = look(6) < 0.55;
  m.roof(-w, w, front, d, top, Math.min(3.6, (d - 0.7) * 0.5), 'x', hip ? Math.min(w * 0.75, d * 0.8) : 0, 0.45, roof, upper);
  // Garage and the gabled room above it. The driveway meets the left side of the lot.
  const gx = -w + wide / 2;
  m.box(gx - wide / 2, gx + wide / 2, -d, front + 0.2, 0, storey, base);
  garageDoor(m, gx, -d, garage - 0.4);
  if (storeys > 1 && flip > 0) {
    m.box(gx - wide / 2, gx + wide / 2, -d + 0.3, front + 0.2, storey, top, upper);
    m.roof(gx - wide / 2, gx + wide / 2, -d + 0.3, front + d * 0.7, top, wide * 0.32, 'y', 0, 0.35, roof, upper);
    m.opening('front', -d + 0.3, gx, storey + 0.8, 2.1, 1.5, GLASS, TRIM, true);
  } else {
    m.roof(gx - wide / 2, gx + wide / 2, -d, front + 0.6, storey, wide * 0.26, 'y', 0, 0.35, roof, upper);
    if (storeys > 1) m.opening('front', front, gx, storey + 1.15, 1.5, 1.2, GLASS, TRIM, true);
  }
  // Porch, door and the windows beside it.
  const px0 = gx + wide / 2 + 0.15;
  const px1 = w - 0.1;
  if (px1 - px0 > 2) {
    const door = px0 + 0.85;
    m.box(px0, px1, front - 1.3, front, 0, 0.3, '#c9c5bb');
    m.box(px0, px1, front - 1.35, front, storey - 0.35, storey - 0.12, TRIM, roof);
    m.box(px1 - 0.22, px1, front - 1.3, front - 1.08, 0.3, storey - 0.35, TRIM);
    m.opening('front', front, door, 0.32, 0.95, 2.05, pick(DOOR, look(7)));
    if (px1 - door > 2) m.opening('front', front, (door + 0.7 + px1) / 2, 0.95, Math.min(1.7, px1 - door - 1.1), 1.35, GLASS, TRIM, true);
    for (let f = 1; f < storeys; f++) m.opening('front', front, (px0 + px1) / 2, f * storey + 0.85, Math.min(1.9, px1 - px0 - 0.8), 1.35, GLASS, TRIM, true);
  }
  sideWindows(m, { ...s, d });
  if (fine) for (let f = 0; f < storeys; f++) {
    m.opening('left', -w, d * 0.35, f * storey + 1, 0.9, 1.2, GLASS);
    m.opening('right', w, -d * 0.05, f * storey + 1, 0.9, 1.2, GLASS);
  }
}

function estate(m: Mesher, s: Size) {
  const { w, d, storeys, storey, look, fine } = s;
  const base = pick(['#a89c8c', '#8f8a82', '#9a6f5b', '#b8ab97'], look(1));
  const wing = pick(['#e8e4da', '#d9d5cb', base], look(2));
  const roof = pick(ROOF, look(4));
  const top = storeys * storey;
  const split = -w + w * 0.72;
  // Garage wing, one storey, on the driveway side.
  m.box(-w, split, -d, d * 0.35, 0, storey, wing);
  m.roof(-w, split, -d, d * 0.35, storey, 2, 'y', 0, 0.5, roof, wing);
  garageDoor(m, -w + (split + w) / 2, -d, Math.min(5.2, split + w - 0.9));
  // Main volume with a projecting entrance bay.
  const front = -d + 1.8;
  m.box(split, w, front, d, 0, top, base);
  m.roof(split, w, front, d, top, Math.min(4.2, (d - 0.9) * 0.55), 'x', Math.min((w - split) * 0.34, d), 0.6, roof, base);
  const bx = split + (w - split) * 0.33;
  m.box(bx - 2.1, bx + 2.1, front - 1.2, front + 0.3, 0, top, wing);
  m.roof(bx - 2.1, bx + 2.1, front - 1.2, front + d * 0.6, top, 1.9, 'y', 0, 0.4, roof, wing);
  m.opening('front', front - 1.2, bx, 0.3, 1.5, 2.35, pick(DOOR, look(7)));
  m.opening('front', front - 1.2, bx, storey + 0.4, 1.9, 1.9, GLASS, TRIM, true);
  m.box(bx - 2.3, bx + 2.3, front - 2.4, front - 1.2, 0, 0.25, '#c9c5bb');
  const from = bx + 2.6;
  const n = Math.max(1, Math.floor((w - from) / 2.7));
  for (let f = 0; f < storeys; f++) for (let i = 0; i < n; i++) m.opening('front', front, from + ((i + 0.5) * (w - from)) / n, f * storey + 0.7, 1.5, 1.75, GLASS, TRIM, true);
  m.box(w - 1.4, w - 0.4, d * 0.2, d * 0.2 + 1.2, top, top + 4.3, base);
  sideWindows(m, s);
  if (fine) for (let f = 0; f < storeys; f++) for (const y of [-d * 0.2, d * 0.5]) m.opening('right', w, y, f * storey + 0.8, 1.2, 1.5, GLASS);
}

/** Attached homes have straight sides, so that neighbours join into one row. */
function attached(m: Mesher, s: Size, brick: string, upper: string, roof: string) {
  const { w, d, storeys, storey, look } = s;
  const top = storeys * storey;
  const front = -d + 0.9;
  m.box(-w, w, front, d, 0, storey, brick);
  m.box(-w, w, front, d, storey, top, upper);
  m.roof(-w, w, front, d, top, Math.min(3, d * 0.42), 'x', 0, 0.02, roof, upper);
  const garage = Math.min(2.7, w * 0.95);
  const gx = -w + garage / 2 + 0.35;
  // A bay over the garage breaks up the row.
  m.box(-w + 0.12, gx + garage / 2 + 0.2, -d, front, 0, top - (storeys > 2 ? 0 : 0.1), look(8) < 0.5 ? brick : upper);
  m.roof(-w + 0.12, gx + garage / 2 + 0.2, -d, front + d * 0.55, top - 0.1, (garage + 0.5) * 0.42, 'y', 0, 0.2, roof, upper);
  garageDoor(m, gx, -d, garage - 0.25);
  const rx = (gx + garage / 2 + 0.2 + w) / 2;
  const rw = w - (gx + garage / 2 + 0.2);
  m.opening('front', front, rx, 0.25, Math.min(0.95, rw - 0.5), 2.05, pick(DOOR, look(7)));
  m.box(rx - rw / 2, rx + rw / 2, front - 0.85, front, storey - 0.32, storey - 0.16, TRIM, roof);
  for (let f = 1; f < storeys; f++) {
    m.opening('front', -d, gx, f * storey + 0.75, 1.75, 1.4, GLASS, TRIM, true);
    m.opening('front', front, rx, f * storey + 0.75, Math.min(1.3, rw - 0.6), 1.4, GLASS);
  }
  sideWindows(m, s);
}

const semi = (m: Mesher, s: Size) => attached(m, s, pick(BRICK, s.look(1)), pick(SIDING, s.look(3)), pick(ROOF, 0.3));
const town = (m: Mesher, s: Size) => attached(m, s, pick([BRICK[0], BRICK[2], BRICK[4]], s.look(1)), pick([SIDING[0], SIDING[2], SIDING[4], SIDING[5]], s.look(3)), ROOF[2]);

function lowrise(m: Mesher, s: Size) {
  const { w, d, storeys, look } = s;
  const h = s.storey + 0.45;
  const brick = pick(BRICK, look(1));
  const light = pick([SIDING[0], SIDING[1], SIDING[6]], look(2));
  const top = storeys * h;
  m.box(-w, w, -d, d, 0, h * Math.max(1, storeys - 1), brick);
  m.box(-w, w, -d, d, h * Math.max(1, storeys - 1), top, light);
  m.box(-w - 0.25, w + 0.25, -d - 0.25, d + 0.25, top, top + 0.35, '#5a5e5f', '#b5b5af');
  m.box(-w * 0.2, w * 0.2, -d * 0.4, d * 0.4, top + 0.35, top + 2.4, '#8d9291');
  const bays = Math.max(3, Math.round((2 * w) / 4.4));
  const step = (2 * w) / bays;
  const middle = Math.floor(bays / 2);
  for (const side of ['front', 'back'] as const) {
    const y = side === 'front' ? -d : d;
    const out = side === 'front' ? -1 : 1;
    for (let f = 0; f < storeys; f++) {
      for (let i = 0; i < bays; i++) {
        const x = -w + (i + 0.5) * step;
        if (f === 0 && i === middle && side === 'front') {
          m.opening('front', y, x, 0.1, 2.4, 2.5, GLASS_DARK, TRIM, true);
          m.box(x - 1.8, x + 1.8, y - 1.8, y, h - 0.35, h - 0.1, '#5a5e5f');
          continue;
        }
        m.opening(side, y, x, f * h + 0.55, step * 0.52, h - 1.15, GLASS, TRIM, true);
        if (f > 0 && i % 2 === 0) {
          const [y0, y1] = out < 0 ? [y - 1.35, y] : [y, y + 1.35];
          m.box(x - step * 0.42, x + step * 0.42, y0, y1, f * h, f * h + 0.16, '#d9d7d0');
          m.box(x - step * 0.42, x + step * 0.42, out < 0 ? y0 : y1 - 0.06, out < 0 ? y0 + 0.06 : y1, f * h + 0.16, f * h + 1.1, '#9fb0b4');
        }
      }
    }
  }
  for (let f = 0; f < storeys; f++) for (const y of [-d * 0.45, d * 0.45]) {
    m.opening('left', -w, y, f * h + 0.7, 1.7, h - 1.4, GLASS);
    m.opening('right', w, y, f * h + 0.7, 1.7, h - 1.4, GLASS);
  }
}

function condo(m: Mesher, s: Size) {
  const { w, d, storeys, look } = s;
  const h = s.storey + 0.45;
  const slab = pick(['#eceae4', '#dedbd3', '#e9e4da'], look(1));
  const accent = pick([BRICK[0], '#4b5357', '#b9a88f', BRICK[2]], look(2));
  const glass = pick(['#7b939c', '#6d868f', '#829aa0'], look(3));
  const podium = Math.min(2, storeys);
  // Podium in masonry with a glazed ground floor.
  m.box(-w, w, -d, d, 0, podium * h, accent, '#a9b49a');
  const shops = Math.max(4, Math.round((2 * w) / 6));
  for (let i = 0; i < shops; i++) {
    const x = -w + ((i + 0.5) * 2 * w) / shops;
    m.opening('front', -d, x, 0.2, (2 * w) / shops - 1.1, h - 0.8, GLASS_DARK, TRIM);
    m.opening('front', -d, x, h + 0.5, (2 * w) / shops - 1.8, h - 1, GLASS, TRIM, true);
    m.opening('back', d, x, h + 0.5, (2 * w) / shops - 1.8, h - 1, GLASS, TRIM, true);
  }
  const tw = w * 0.9;
  const td = d * 0.86;
  const core = tw * (0.12 + look(4) * 0.1);
  for (let f = podium; f < storeys; f++) {
    const z = f * h;
    m.box(-tw + 0.5, tw - 0.5, -td + 0.5, td - 0.5, z, z + h - 0.3, glass);
    m.box(-tw, tw, -td - 0.7, td + 0.7, z + h - 0.3, z + h, slab);
    // Balcony rails between the solid bays.
    for (const y of [-td - 0.68, td + 0.62]) {
      m.box(-tw + 0.4, -core - 1, y, y + 0.06, z, z + 1, '#b4c4c8');
      m.box(core + 1, tw - 0.4, y, y + 0.06, z, z + 1, '#b4c4c8');
    }
  }
  const top = storeys * h;
  if (storeys > podium) {
    m.box(-core, core, -td - 0.85, td + 0.85, podium * h, top + 0.8, accent);
    for (const x of [-tw, tw - 1.1]) m.box(x, x + 1.1, -td * 0.4, td * 0.4, podium * h, top + 0.3, accent);
    for (let f = podium; f < storeys; f++) {
      m.opening('front', -td - 0.85, 0, f * h + 0.6, core * 1.1, h - 1.2, GLASS, TRIM);
      m.opening('back', td + 0.85, 0, f * h + 0.6, core * 1.1, h - 1.2, GLASS, TRIM);
    }
    m.box(-tw * 0.45, tw * 0.45, -td * 0.55, td * 0.55, top, top + 3.2, '#8d9698', '#c3c6c2');
  }
}

const SHAPES: Record<HomeType, (m: Mesher, s: Size) => void> = { estate, detached, semi, town, lowrise, condo };
