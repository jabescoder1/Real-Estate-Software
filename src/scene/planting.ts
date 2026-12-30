import { BufferAttribute, BufferGeometry, Color, IcosahedronGeometry, Matrix4, CylinderGeometry, ConeGeometry } from 'three';

type Part = [geometry: BufferGeometry, colour: string, shade: number, centre?: [number, number, number]];

/** Merges parts into one mesh, darker toward the bottom so that crowns read as round. */
function merge(parts: Part[]): BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const colour: number[] = [];
  for (const [source, hex, shade, centre] of parts) {
    const g = source.index ? source.toNonIndexed() : source;
    g.computeVertexNormals();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    g.computeBoundingBox();
    const { min, max } = g.boundingBox!;
    const c = new Color(hex);
    for (let i = 0; i < p.count; i++) {
      position.push(p.getX(i), p.getY(i), p.getZ(i));
      if (centre) {
        // Round shading, so a crown does not show its flat faces.
        const [x, y, z] = [p.getX(i) - centre[0], p.getY(i) - centre[1], p.getZ(i) - centre[2]];
        const d = Math.hypot(x, y, z) || 1;
        normal.push(x / d, y / d, z / d);
      } else normal.push(n.getX(i), n.getY(i), n.getZ(i));
      const k = 1 - shade * (1 - (p.getZ(i) - min.z) / (max.z - min.z || 1));
      colour.push(c.r * k, c.g * k, c.b * k);
    }
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  out.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3));
  out.setAttribute('color', new BufferAttribute(new Float32Array(colour), 3));
  return out;
}

const upright = (g: BufferGeometry, z: number) => g.applyMatrix4(new Matrix4().makeRotationX(Math.PI / 2)).translate(0, 0, z);

function blob(radius: number, x: number, y: number, z: number, detail = 1) {
  const g = new IcosahedronGeometry(radius, detail);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    // The same corner must move the same way in every face that shares it.
    const k = 1 + 0.09 * Math.sin(p.getX(i) * 9.1 + p.getY(i) * 7.3 + p.getZ(i) * 5.7 + x * 3);
    p.setXYZ(i, p.getX(i) * k + x, p.getY(i) * k + y, p.getZ(i) * k + z);
  }
  return g;
}

/** Trees with a crown radius of 1, scaled per tree. */
export const broadleaf = () =>
  merge([
    [upright(new CylinderGeometry(0.07, 0.11, 1.3, 5, 1, true), 0.65), '#6f6051', 0.2],
    [blob(0.74, 0, 0, 1.95, 2), '#ffffff', 0.34, [0, 0, 1.75]],
    [blob(0.52, 0.42, 0.18, 1.6), '#f6f6f6', 0.34, [0.1, 0, 1.6]],
    [blob(0.5, -0.4, -0.24, 1.7), '#f0f0f0', 0.34, [-0.1, 0, 1.6]],
    [blob(0.46, -0.1, 0.42, 1.5), '#f4f4f4', 0.34, [0, 0.1, 1.5]],
    [blob(0.42, 0.18, -0.4, 2.2), '#ffffff', 0.3, [0, 0, 1.9]],
  ]);

export const conifer = () =>
  merge([
    [upright(new CylinderGeometry(0.08, 0.1, 0.6, 5, 1, true), 0.3), '#6f6051', 0.2],
    [upright(new ConeGeometry(0.8, 1.7, 8, 1), 1.25), '#dfe6e2', 0.4],
    [upright(new ConeGeometry(0.62, 1.5, 8, 1), 2.05), '#e8eeea', 0.35],
    [upright(new ConeGeometry(0.4, 1.2, 8, 1), 2.8), '#f3f7f4', 0.3],
  ]);

function block(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, inset = 0): BufferGeometry {
  const a = [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0];
  const b = [x0 + inset, y0 + inset * 0.4, z1, x1 - inset, y0 + inset * 0.4, z1, x1 - inset, y1 - inset * 0.4, z1, x0 + inset, y1 - inset * 0.4, z1];
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([...a, ...b]), 3));
  g.setIndex([0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 4, 5, 6, 4, 6, 7]);
  return g;
}

/** Cars point along +x. White parts take the colour of each car. */
export const car = () =>
  merge([
    [block(-2.2, 2.2, -0.9, 0.9, 0.35, 0.95, 0.12), '#ffffff', 0.1],
    [block(-1.5, 0.9, -0.8, 0.8, 0.95, 1.5, 0.42), '#3a4448', 0],
    [block(-1.8, 1.8, -0.82, 0.82, 0.05, 0.36), '#23282a', 0],
  ]);

export const person = () =>
  merge([
    [block(-0.13, 0.13, -0.2, 0.2, 0, 0.85, 0.02), '#39424a', 0],
    [block(-0.16, 0.16, -0.26, 0.26, 0.85, 1.48, 0.03), '#ffffff', 0],
    [new IcosahedronGeometry(0.15, 1).translate(0, 0, 1.66), '#b98d72', 0],
  ]);
