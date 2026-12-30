import { Color, Fog, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Shape, ShapeGeometry, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { NearbyRoad, Plan } from '../domain/types';
import { bufferLines } from '../geo/polygon';
import { GROUND, Neighbourhood } from '../scene/neighbourhood';

const SKY = '#dfe8ea';

/** The 3D model on its own ground, without a map. */
export class HeroScene {
  private renderer: WebGLRenderer;
  private camera = new PerspectiveCamera(32, 1, 5, 3500);
  private controls: OrbitControls;
  private model: Neighbourhood;
  private frame = 0;
  private onScreen = true;
  private watch: IntersectionObserver;
  private size: ResizeObserver;

  constructor(private canvas: HTMLCanvasElement, roads: NearbyRoad[]) {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.renderer = new WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    Neighbourhood.prepare(this.renderer);
    this.model = new Neighbourhood({ ground: true, still });
    const { scene } = this.model;
    scene.background = new Color(SKY);
    scene.fog = new Fog(SKY, 700, 1900);

    const field = new Mesh(new PlaneGeometry(6000, 6000), new MeshBasicMaterial({ color: GROUND.site, depthWrite: false }));
    field.renderOrder = -2;
    scene.add(field);
    const shapes = bufferLines(roads.map((r) => r.path), 4.5).map((p) => {
      const s = new Shape();
      p[0].forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
      return s;
    });
    const nearby = new Mesh(new ShapeGeometry(shapes), new MeshBasicMaterial({ color: GROUND.pavement, depthWrite: false }));
    nearby.renderOrder = -1;
    scene.add(nearby);

    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enableZoom: false, enablePan: false, enableDamping: true, autoRotate: !still, minPolarAngle: 0.85, maxPolarAngle: 1.42 });
    this.controls.addEventListener('start', () => (this.controls.autoRotate = false));
    // A vertical swipe has to scroll the page.
    canvas.style.touchAction = 'pan-y';
    this.resize();
    this.size = new ResizeObserver(() => this.resize());
    this.size.observe(canvas);
    this.watch = new IntersectionObserver(([e]) => {
      this.onScreen = e.isIntersecting;
      cancelAnimationFrame(this.frame);
      if (this.onScreen) this.loop();
    });
    this.watch.observe(canvas);
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    const wide = w > 900;
    // On a wide page the model sits below the headline.
    if (wide) this.camera.setViewOffset(w, h, 0, -h * 0.065, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    if (this.camera.position.lengthSq() === 0) {
      this.camera.position.set(-395, -235, 98);
      this.controls.target.set(10, 25, 0);
      this.controls.update();
    }
  }

  setPlan(plan: Plan) {
    this.model.setPlan(plan);
  }

  private loop = () => {
    this.frame = requestAnimationFrame(this.loop);
    // Sway slowly from side to side, so the view stays composed.
    this.controls.autoRotateSpeed = 0.3 * Math.cos(performance.now() / 9000);
    this.controls.update();
    this.model.tick();
    this.renderer.render(this.model.scene, this.camera);
  };

  dispose() {
    cancelAnimationFrame(this.frame);
    this.watch.disconnect();
    this.size.disconnect();
    this.controls.dispose();
    this.model.dispose();
    this.renderer.dispose();
  }
}
