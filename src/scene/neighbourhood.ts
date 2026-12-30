import {
  AmbientLight,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshDepthMaterial,
  MeshLambertMaterial,
  PCFShadowMap,
  PlaneGeometry,
  RGBADepthPacking,
  Scene,
  ShadowMaterial,
  Shape,
  ShapeGeometry,
  type BufferGeometry,
  type Material,
  type Raycaster,
  type WebGLRenderer,
} from 'three';
import type { Lot, Plan, Polygon, XY } from '../domain/types';
import { isApartment } from '../domain/housing';
import { bounds, distance } from '../geo/polygon';
import { drawBuilding, lookOf } from './buildings';
import { Mesher } from './mesher';
import { broadleaf, car, conifer, person } from './planting';

const RISE = 0.55;
const FALL = 0.28;
const FOREVER = 1e6;
/** Above this many lots, rear windows are left out to keep updates quick. */
const FINE_LOTS = 700;

const LEAVES = ['#88a468', '#97b074', '#7c9a62', '#a0b47a', '#76966a'];
const NEEDLES = ['#5a7a62', '#4f6f5b'];
const PAINT = ['#dfe1e0', '#2d3336', '#8b9498', '#6e2f33', '#3a5470', '#b8bdbd', '#4b5548'];
const CLOTHES = ['#a9483b', '#3e5f7a', '#d8d2c4', '#5e7452', '#c09a4e', '#6a5570'];

export const GROUND = {
  site: '#ccd5b8', green: '#c5d0ae', park: '#a9c088', pond: '#b9c9a0', water: '#87aebb', lot: '#c7d3b0',
  row: '#ccd5b9', driveway: '#c4c1b9', sidewalk: '#e5e2da', pavement: '#9b9f9f', crosswalk: '#f5f5f2',
};

interface Standing { lot: Lot; key: string; birth: number; death: number }
interface Route { path: XY[]; length: number; offset: number; speed: number; start: number}

/** Adds growth to a material: `life` holds the times at which a thing appears and leaves. */
function growing<T extends Material>(material: T, time: { value: number }, instanced: boolean): T {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec2 life;\nuniform float uTime;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float grown = clamp((uTime - life.x) / ${RISE.toFixed(2)}, 0.0, 1.0);
        grown = 1.0 - pow(1.0 - grown, 3.0);
        grown *= 1.0 - smoothstep(0.0, ${FALL.toFixed(2)}, uTime - life.y);
        transformed${instanced ? '' : '.z'} *= max(grown, 0.0001);`,
      );
  };
  material.customProgramCacheKey = () => (instanced ? 'grow-all' : 'grow-up');
  return material;
}

/**
 * The 3D model of a plan, in local metres with z up. It is drawn on the map and on the homepage.
 * `setPlan` keeps buildings that did not change and grows the new ones from the ground.
 */
export class Neighbourhood {
  readonly scene = new Scene();
  private time = { value: 0 };
  private began = performance.now();
  private sun = new DirectionalLight('#fff1dc', 2.7);
  private standing: Standing[] = [];
  private owners: { from: number; id: string }[] = [];
  private buildings: Mesh | null = null;
  private trees = new Map<string, number>();
  private treeMeshes: InstancedMesh[] = [];
  private ground: Group | null = null;
  private floor: Mesh;
  private movers: { mesh: InstancedMesh; routes: Route[] }[] = [];
  private settled = 0;
  private shadowsAt = -1;
  private wall: MeshLambertMaterial;
  private wallShadow: MeshDepthMaterial;
  private leaf: MeshLambertMaterial;
  private leafShadow: MeshDepthMaterial;
  private treeShapes = [broadleaf(), conifer()];
  private carShape = car();
  private personShape = person();
  private plain = new MeshLambertMaterial({ vertexColors: true, flatShading: true });

  constructor(private options: { ground: boolean; still?: boolean }) {
    this.wall = growing(new MeshLambertMaterial({ vertexColors: true }), this.time, false);
    this.wallShadow = growing(new MeshDepthMaterial({ depthPacking: RGBADepthPacking }), this.time, false);
    this.leaf = growing(new MeshLambertMaterial({ vertexColors: true }), this.time, true);
    this.leafShadow = growing(new MeshDepthMaterial({ depthPacking: RGBADepthPacking }), this.time, true);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.autoUpdate = false;
    this.sun.shadow.normalBias = 0.25;
    this.sun.shadow.bias = -0.0006;
    const sky = new HemisphereLight('#eaf1f6', '#a9a78f', 2.1);
    // The model is z-up, and three.js assumes y-up.
    sky.position.set(0, 0, 1);
    this.scene.add(this.sun, this.sun.target, sky, new AmbientLight('#ffffff', 0.5));
    this.floor = new Mesh(new PlaneGeometry(1, 1), new ShadowMaterial({ opacity: 0.3, color: '#1b2733', depthWrite: false }));
    this.floor.receiveShadow = true;
    this.floor.renderOrder = 20;
    this.floor.position.z = 0.03;
    this.scene.add(this.floor);
  }

  static prepare(renderer: WebGLRenderer) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
  }

  private now() {
    return (performance.now() - this.began) / 1000;
  }

  setPlan(plan: Plan | null, animate = true) {
    const now = this.now();
    const still = !animate || !!this.options.still;
    const lots = plan?.lots ?? [];
    this.placeSun(plan);
    this.setBuildings(lots, now, still);
    this.setTrees(plan, now, still);
    if (this.options.ground) this.setGround(plan);
    this.setMovers(plan);
    this.settled = now + (still ? 0 : RISE + 0.5);
    this.shadowsAt = -1;
  }

  private placeSun(plan: Plan | null) {
    if (!plan) return;
    const b = bounds([...plan.open.map((o) => o.polygon), ...plan.lots.map((l) => l.polygon), ...plan.rightOfWay].flatMap((p) => p[0]));
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    const r = Math.hypot(b.maxX - b.minX, b.maxY - b.minY) / 2 + 30;
    this.sun.target.position.set(cx, cy, 0);
    this.sun.position.set(cx - r * 0.95, cy - r * 0.75, r * 1.05);
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -r;
    c.right = c.top = r;
    c.near = 1;
    c.far = r * 3.6;
    c.updateProjectionMatrix();
    this.floor.position.set(cx, cy, 0.03);
    this.floor.scale.set(r * 2.2, r * 2.2, 1);
  }

  private setBuildings(lots: Lot[], now: number, still: boolean) {
    const before = new Map(this.standing.filter((s) => s.death > now).map((s) => [s.key, s]));
    const next: Standing[] = [];
    const from = lots[0]?.front ?? [0, 0];
    const reach = Math.max(1, ...lots.map((l) => distance(l.front, from)));
    for (const lot of lots) {
      const b = lot.building;
      const key = [lot.type, ...b.centre.map((v) => Math.round(v * 5)), Math.round(b.width * 10), Math.round(b.depth * 10), b.storeys, Math.round(b.angle * 100)].join();
      const old = before.get(key);
      before.delete(key);
      next.push({ lot, key, death: FOREVER, birth: old && old.death === FOREVER ? old.birth : still ? -FOREVER : now + (0.35 * distance(lot.front, from)) / reach });
    }
    if (!still) for (const s of before.values()) next.push({ ...s, death: Math.min(s.death, now) });
    this.standing = next;

    const m = new Mesher();
    this.owners = [];
    for (const s of next) {
      if (s.death === FOREVER) this.owners.push({ from: m.vertices, id: s.lot.id });
      else this.owners.push({ from: m.vertices, id: '' });
      drawBuilding(m, s.lot, s.birth, s.death, next.length < FINE_LOTS);
    }
    this.buildings?.geometry.dispose();
    if (this.buildings) this.scene.remove(this.buildings);
    this.buildings = null;
    if (!m.vertices) return;
    this.buildings = new Mesh(m.build(), this.wall);
    this.buildings.customDepthMaterial = this.wallShadow;
    this.buildings.castShadow = this.buildings.receiveShadow = true;
    this.buildings.frustumCulled = false;
    this.scene.add(this.buildings);
  }

  private setTrees(plan: Plan | null, now: number, still: boolean) {
    for (const mesh of this.treeMeshes) {
      this.scene.remove(mesh);
      mesh.dispose();
      mesh.geometry.dispose();
    }
    this.treeMeshes = [];
    const born = new Map<string, number>();
    const groups: { x: number; y: number; r: number; birth: number; look: (n: number) => number }[][] = [[], []];
    for (const [x, y, r] of plan?.trees ?? []) {
      const key = `${Math.round(x)},${Math.round(y)}`;
      const birth = this.trees.get(key) ?? (still ? -FOREVER : now + 0.15);
      born.set(key, birth);
      const look = lookOf(x, y);
      groups[look(1) < 0.14 ? 1 : 0].push({ x, y, r, birth, look });
    }
    this.trees = born;
    const matrix = new Matrix4();
    const turn = new Matrix4();
    groups.forEach((list, kind) => {
      if (!list.length) return;
      const shape = this.treeShapes[kind].clone();
      const mesh = new InstancedMesh(shape, this.leaf, list.length);
      const life = new Float32Array(list.length * 2);
      list.forEach((t, i) => {
        const s = t.r * (kind ? 0.8 : 1);
        turn.makeScale(s, s, s * (0.95 + t.look(3) * 0.35));
        matrix.makeRotationZ(t.look(2) * 6.28).multiply(turn).setPosition(t.x, t.y, 0);
        mesh.setMatrixAt(i, matrix);
        const palette = kind ? NEEDLES : LEAVES;
        mesh.setColorAt(i, new Color(palette[Math.floor(t.look(4) * palette.length)]));
        life.set([t.birth, FOREVER], i * 2);
      });
      shape.setAttribute('life', new InstancedBufferAttribute(life, 2));
      mesh.customDepthMaterial = this.leafShadow;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.treeMeshes.push(mesh);
      this.scene.add(mesh);
    });
  }

  /** Flat ground for scenes that have no map under them. Layers are painted in order, not by depth. */
  private setGround(plan: Plan | null) {
    if (this.ground) {
      this.scene.remove(this.ground);
      this.ground.traverse((o) => o instanceof Mesh && (o.geometry.dispose(), (o.material as Material).dispose()));
    }
    this.ground = null;
    if (!plan) return;
    const group = new Group();
    let order = 0;
    const paint = (polygons: Polygon[], colour: string) => {
      order++;
      if (!polygons.length) return;
      const mesh = new Mesh(flat(polygons), new MeshBasicMaterial({ color: colour, depthWrite: false }));
      mesh.renderOrder = order;
      mesh.position.z = 0.01;
      group.add(mesh);
    };
    const kind = (k: string) => plan.open.filter((o) => o.kind === k).map((o) => o.polygon);
    paint(kind('green'), GROUND.green);
    paint(plan.lots.map((l) => l.polygon), GROUND.lot);
    paint(plan.rightOfWay, GROUND.row);
    paint(kind('park'), GROUND.park);
    paint(kind('pond'), GROUND.pond);
    paint(plan.open.flatMap((o) => o.water ?? []), GROUND.water);
    paint(plan.driveways, GROUND.driveway);
    paint(plan.sidewalks, GROUND.sidewalk);
    paint(plan.pavement, GROUND.pavement);
    paint(plan.crosswalks, GROUND.crosswalk);
    this.ground = group;
    this.scene.add(group);
  }

  private setMovers(plan: Plan | null) {
    for (const { mesh } of this.movers) {
      this.scene.remove(mesh);
      mesh.dispose();
    }
    this.movers = [];
    const roads = (plan?.roads ?? []).filter((r) => r.kind === 'street');
    const cars: Route[] = [];
    const people: Route[] = [];
    roads.forEach((r, i) => {
      const length = r.path.slice(1).reduce((s, p, k) => s + distance(r.path[k], p), 0);
      if (length < 50) return;
      const back = [...r.path].reverse();
      const n = Math.max(1, Math.round(length / 170));
      for (let k = 0; k < n; k++) {
        const look = lookOf(r.path[0][0] + k * 7, r.path[0][1] + i);
        cars.push({ path: k % 2 ? back : r.path, length, offset: 1.9, speed: 7 + look(1) * 3, start: look(2) * length });
        for (const p of [3, 4]) people.push({ path: p % 2 ? r.path : back, length, offset: r.pavement / 2 + 2.5, speed: 1.1 + look(p) * 0.5, start: look(p + 5) * length });
      }
    });
    // Parked cars belong to the lot, so they stay while the street around them changes.
    const parked = (plan?.lots ?? []).filter((l) => !isApartment(l.type) && lookOf(l.front[0], l.front[1])(9) < 0.5);
    const add = (shape: BufferGeometry, routes: Route[], palette: string[], extra = 0) => {
      const count = routes.length + extra;
      if (!count) return null;
      const mesh = new InstancedMesh(shape, this.plain, count);
      for (let i = 0; i < count; i++) mesh.setColorAt(i, new Color(palette[(i * 5 + (i >> 2)) % palette.length]));
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      this.movers.push({ mesh, routes });
      this.scene.add(mesh);
      return mesh;
    };
    const carMesh = add(this.carShape, cars, PAINT, parked.length);
    const m = new Matrix4();
    parked.forEach((l, i) => {
      const [ix, iy] = l.inward;
      const rel = (l.building.centre[0] - l.front[0]) * iy - (l.building.centre[1] - l.front[1]) * ix;
      const toWall = (l.building.centre[0] - l.front[0]) * ix + (l.building.centre[1] - l.front[1]) * iy - l.building.depth / 2;
      const a = rel - l.building.width / 2 + (l.type === 'town' || l.type === 'semi' ? 1.7 : 2.4);
      const at = Math.max(1.6, toWall - 3.1);
      m.makeRotationZ(Math.atan2(iy, ix)).setPosition(l.front[0] + iy * a + ix * at, l.front[1] - ix * a + iy * at, 0);
      carMesh?.setMatrixAt(cars.length + i, m);
    });
    add(this.personShape, people, CLOTHES);
    this.move(this.now());
  }

  private move(now: number) {
    const m = new Matrix4();
    const size = new Matrix4();
    for (const { mesh, routes } of this.movers) {
      routes.forEach((r, i) => {
        let s = (r.start + now * r.speed) % r.length;
        // Shrink at the ends of a route, where the mover starts over.
        const k = Math.max(0.001, Math.min(1, s / 6, (r.length - s) / 6));
        let j = 1;
        for (; j < r.path.length - 1; j++) {
          const d = distance(r.path[j - 1], r.path[j]);
          if (s <= d) break;
          s -= d;
        }
        const [a, b] = [r.path[j - 1], r.path[j]];
        const d = distance(a, b) || 1;
        const [ux, uy] = [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
        m.makeRotationZ(Math.atan2(uy, ux)).multiply(size.makeScale(k, k, k));
        m.setPosition(a[0] + ux * s + uy * r.offset, a[1] + uy * s - ux * r.offset, 0);
        mesh.setMatrixAt(i, m);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** Advances time. Call before each frame. */
  tick() {
    const now = this.now();
    this.time.value = now;
    const growing = now < this.settled;
    // Shadows follow the growth at a lower rate, then settle once.
    if (growing ? now - this.shadowsAt > 0.06 : this.shadowsAt < this.settled) {
      this.sun.shadow.needsUpdate = true;
      this.shadowsAt = growing ? now : Math.max(now, this.settled);
    }
    if (!this.options.still) this.move(now);
  }

  get lively() {
    return !this.options.still || this.now() < this.settled + 0.1;
  }

  lotAt(ray: Raycaster): string | null {
    if (!this.buildings) return null;
    const [hit] = ray.intersectObject(this.buildings);
    if (!hit?.face) return null;
    let id = '';
    for (const o of this.owners) {
      if (o.from > hit.face.a) break;
      id = o.id;
    }
    return id || null;
  }

  dispose() {
    this.setPlan(null, false);
    this.sun.shadow.map?.dispose();
    for (const x of [this.wall, this.wallShadow, this.leaf, this.leafShadow, this.plain, this.carShape, this.personShape, ...this.treeShapes]) x.dispose();
  }
}

function flat(polygons: Polygon[]): BufferGeometry {
  const shapes = polygons.map((p) => {
    const s = new Shape();
    p[0].forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
    p.slice(1).forEach((ring) => {
      const h = new Shape();
      ring.forEach(([x, y], i) => (i ? h.lineTo(x, y) : h.moveTo(x, y)));
      s.holes.push(h);
    });
    return s;
  });
  return new ShapeGeometry(shapes);
}
