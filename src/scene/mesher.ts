import { BufferAttribute, BufferGeometry, Color } from 'three';
import type { XY } from '../domain/types';

type P3 = [number, number, number];

const cache = new Map<string, [number, number, number]>();
function rgb(hex: string): [number, number, number] {
  let c = cache.get(hex);
  if (!c) {
    const { r, g, b } = new Color(hex);
    cache.set(hex, (c = [r, g, b]));
  }
  return c;
}

/**
 * Collects flat-shaded faces in one mesh. Shapes are described in a building's own frame:
 * x along the street, y into the lot, z up.
 */
export class Mesher {
  private position: number[] = [];
  private normal: number[] = [];
  private colour: number[] = [];
  private life: number[] = [];
  private cos = 1;
  private sin = 0;
  private at: XY = [0, 0];
  private times: [birth: number, death: number] = [-1e6, 1e6];

  place(at: XY, angle: number, birth: number, death: number) {
    this.at = at;
    this.cos = Math.cos(angle);
    this.sin = Math.sin(angle);
    this.times = [birth, death];
  }

  get vertices() {
    return this.position.length / 3;
  }

  /** Corners run counter-clockwise when seen from outside. */
  face(points: P3[], hex: string) {
    const [a, b, c] = points;
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let nx = u[1] * v[2] - u[2] * v[1];
    let ny = u[2] * v[0] - u[0] * v[2];
    let nz = u[0] * v[1] - u[1] * v[0];
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const [r, g, bl] = rgb(hex);
    for (let i = 1; i + 1 < points.length; i++) {
      for (const p of [points[0], points[i], points[i + 1]]) {
        this.position.push(this.at[0] + p[0] * this.cos - p[1] * this.sin, this.at[1] + p[0] * this.sin + p[1] * this.cos, p[2]);
        this.normal.push(nx * this.cos - ny * this.sin, nx * this.sin + ny * this.cos, nz);
        this.colour.push(r, g, bl);
        this.life.push(this.times[0], this.times[1]);
      }
    }
  }

  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, side: string, top = side) {
    this.face([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], side);
    this.face([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], side);
    this.face([[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]], side);
    this.face([[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]], side);
    this.face([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], top);
  }

  /** Pitched roof. The ridge runs along `ridge`, and `hip` pulls its ends in from the walls. */
  roof(x0: number, x1: number, y0: number, y1: number, z: number, rise: number, ridge: 'x' | 'y', hip: number, over: number, roof: string, wall: string) {
    const swap = ridge === 'y';
    const q = (a: number, b: number, c: number): P3 => (swap ? [b, a, c] : [a, b, c]);
    const add = (pts: P3[], hex: string) => this.face(swap ? pts.reverse() : pts, hex);
    const [a0, a1, b0, b1] = swap ? [y0, y1, x0, x1] : [x0, x1, y0, y1];
    const mid = (b0 + b1) / 2;
    // The overhang drops below the wall top along the same slope.
    const drop = (rise * over) / ((b1 - b0) / 2);
    const [A0, A1, B0, B1, Z] = [a0 - over, a1 + over, b0 - over, b1 + over, z - drop];
    const r0 = hip > 0 ? a0 + hip : A0;
    const r1 = hip > 0 ? a1 - hip : A1;
    const top = z + rise;
    add([q(A0, B0, Z), q(A1, B0, Z), q(r1, mid, top), q(r0, mid, top)], roof);
    add([q(A1, B1, Z), q(A0, B1, Z), q(r0, mid, top), q(r1, mid, top)], roof);
    if (hip > 0) {
      add([q(A1, B0, Z), q(A1, B1, Z), q(r1, mid, top)], roof);
      add([q(A0, B1, Z), q(A0, B0, Z), q(r0, mid, top)], roof);
    } else {
      add([q(a1, b0, z), q(a1, b1, z), q(a1, mid, top)], wall);
      add([q(a0, b1, z), q(a0, b0, z), q(a0, mid, top)], wall);
    }
    // Eaves, seen from below and from the street.
    add([q(A0, B1, Z), q(A1, B1, Z), q(A1, B0, Z), q(A0, B0, Z)], wall);
  }

  /** A framed opening on a wall. `side` names the wall by the way it faces. */
  opening(side: 'front' | 'back' | 'left' | 'right', wall: number, centre: number, z: number, w: number, h: number, pane: string, frame = '#f4f3ef', bar = false) {
    const panel = (grow: number, out: number, hex: string, x0 = -w / 2 - grow, x1 = w / 2 + grow) => {
      const z0 = z - grow;
      const z1 = z + h + grow;
      if (side === 'front') this.face([[centre + x0, wall - out, z0], [centre + x1, wall - out, z0], [centre + x1, wall - out, z1], [centre + x0, wall - out, z1]], hex);
      else if (side === 'back') this.face([[centre + x1, wall + out, z0], [centre + x0, wall + out, z0], [centre + x0, wall + out, z1], [centre + x1, wall + out, z1]], hex);
      else if (side === 'right') this.face([[wall + out, centre + x0, z0], [wall + out, centre + x1, z0], [wall + out, centre + x1, z1], [wall + out, centre + x0, z1]], hex);
      else this.face([[wall - out, centre + x1, z0], [wall - out, centre + x0, z0], [wall - out, centre + x0, z1], [wall - out, centre + x1, z1]], hex);
    };
    panel(0.1, 0.07, frame);
    panel(0, 0.13, pane);
    if (bar) panel(0, 0.18, frame, -0.04, 0.04);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.normal), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.colour), 3));
    g.setAttribute('life', new BufferAttribute(new Float32Array(this.life), 2));
    return g;
  }
}
