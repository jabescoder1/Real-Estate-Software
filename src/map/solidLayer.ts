import maplibregl, { type CustomLayerInterface } from 'maplibre-gl';
import { Matrix4, PerspectiveCamera, Raycaster, Vector3, WebGLRenderer } from 'three';
import type { LngLat, Plan } from '../domain/types';
import { Neighbourhood } from '../scene/neighbourhood';

/** Draws the 3D neighbourhood inside the map, with the map's own camera. */
export class SolidLayer implements CustomLayerInterface {
  readonly id = 'plan-solid';
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;
  readonly model = new Neighbourhood({ ground: false, still: matchMedia('(prefers-reduced-motion: reduce)').matches });
  private camera = new PerspectiveCamera();
  private renderer: WebGLRenderer | null = null;
  private map: maplibregl.Map | null = null;
  private place = new Matrix4();
  private visible = false;
  private plan: Plan | null = null;
  private drawn: Plan | null = null;

  onAdd(map: maplibregl.Map, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map;
    this.renderer = new WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true });
    this.renderer.autoClear = false;
    Neighbourhood.prepare(this.renderer);
  }

  setOrigin(origin: LngLat) {
    const at = maplibregl.MercatorCoordinate.fromLngLat(origin, 0);
    const s = at.meterInMercatorCoordinateUnits();
    this.place.makeTranslation(at.x, at.y, at.z).scale(new Vector3(s, -s, s));
  }

  /** The model is only built while it is on screen. */
  show(visible: boolean, plan: Plan | null) {
    const appearing = visible && !this.visible;
    this.visible = visible;
    this.plan = plan;
    if (visible && this.drawn !== plan) {
      this.model.setPlan(plan, true);
      this.drawn = plan;
    }
    if (appearing || visible) this.map?.triggerRepaint();
  }

  render(gl: WebGLRenderingContext | WebGL2RenderingContext, { defaultProjectionData }: maplibregl.CustomRenderMethodInput) {
    if (!this.visible || !this.renderer || !this.plan) return;
    this.camera.projectionMatrix.fromArray(defaultProjectionData.mainMatrix as unknown as number[]).multiply(this.place);
    // MapLibre narrows the depth range to keep 3D in front of its flat layers. The shadow pass needs the
    // full range, or everything is in shade, so the narrowing moves into the camera.
    const reach = (gl.getParameter(gl.DEPTH_RANGE) as Float32Array)[1];
    this.camera.projectionMatrix.premultiply(new Matrix4().set(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, reach, reach - 1, 0, 0, 0, 1));
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.model.tick();
    this.renderer.resetState();
    gl.depthRange(0, 1);
    this.renderer.render(this.model.scene, this.camera);
    this.renderer.resetState();
    if (this.model.lively) this.map!.triggerRepaint();
  }

  /** The building under a point on the canvas. */
  lotAt(x: number, y: number): string | null {
    if (!this.visible || !this.map) return null;
    const { clientWidth, clientHeight } = this.map.getCanvas();
    const nx = (x / clientWidth) * 2 - 1;
    const ny = 1 - (y / clientHeight) * 2;
    const from = new Vector3(nx, ny, -1).applyMatrix4(this.camera.projectionMatrixInverse);
    const to = new Vector3(nx, ny, 1).applyMatrix4(this.camera.projectionMatrixInverse);
    return this.model.lotAt(new Raycaster(from, to.sub(from).normalize()));
  }

  onRemove() {
    this.model.dispose();
    this.renderer?.dispose();
  }
}
