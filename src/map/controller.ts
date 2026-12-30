import maplibregl, { type GeoJSONSource, type MapMouseEvent } from 'maplibre-gl';
import type { Feature } from 'geojson';
import type { Building, LngLat, Lot, Polygon, Road, Site, XY } from '../domain/types';
import { hash, MAX_SITE_M2, siteArea, siteProblem, zoningAreaAt } from '../data/land';
import { footprint } from '../generate/detail';
import { editRoad, moveBuilding } from '../generate/edit';
import { toUV } from '../generate/frame';
import { pointInPolygon } from '../geo/polygon';
import { GROUND } from '../scene/neighbourhood';
import { frameFor, type LocalFrame } from '../geo/projection';
import { applyEdit, notify, propose, set, useStore, type State } from '../state/store';
import { collection, FLAT, PLAN_SOURCES, planFeatures, planLayerSpecs, toFeature, toLine } from './planLayers';
import { BEFORE_LABELS, CITY_ZOOM_OFFSET, FLAG, INK, LABEL_LAYERS, mapStyle } from './style';
import { SolidLayer } from './solidLayer';
import { terrainPicture } from './terrainImage';

const OTTAWA: [number, number, number, number] = [-76.02, 45.18, -75.38, 45.52];
const EMPTY = collection([]);
const CLOSE_PX = 12;

maplibregl.addProtocol('ottawa', async ({ url }, abort) => {
  const m = /^ottawa:\/\/(.+)\/(\d+)\/(\d+)\/(\d+)$/.exec(url);
  if (!m) throw new Error('Bad tile address');
  const res = await fetch(`https://${m[1]}/${Number(m[2]) - CITY_ZOOM_OFFSET}/${m[3]}/${m[4]}`, { signal: abort.signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { data: await res.arrayBuffer() };
});

type Drag =
  | { kind: 'corner'; index: number }
  | { kind: 'building'; lot: Lot; from: XY; to: XY }
  | { kind: 'road'; road: Road; from: XY; to: XY };

/** Owns the MapLibre map. It reads the store, draws it, and turns gestures into store actions. */
export class MapController {
  readonly map: maplibregl.Map;
  private stop: () => void;
  private frame: LocalFrame | null = null;
  private sitePolygon: Polygon | null = null;
  private drag: Drag | null = null;
  private pointer: LngLat | null = null;
  private lookup: AbortController | null = null;
  private solid = new SolidLayer();
  private resize: ResizeObserver;

  constructor(private container: HTMLElement) {
    this.map = new maplibregl.Map({
      container,
      style: mapStyle,
      bounds: OTTAWA,
      fitBoundsOptions: { padding: this.padding(20) },
      attributionControl: { compact: true, customAttribution: 'Land data © City of Ottawa, LiDAR © Natural Resources Canada' },
      maxPitch: 75,
      minZoom: 8,
      maxZoom: 20.5,
      doubleClickZoom: false,
      canvasContextAttributes: { antialias: true },
    });
    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    this.map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
    this.map.on('error', (e) => console.warn('Map', e.error?.message ?? e));
    this.map.once('style.load', () => {
      this.addLayers();
      const s = useStore.getState();
      this.apply(s, null);
      this.bind();
    });
    this.stop = useStore.subscribe((s, before) => {
      if (this.map.getLayer('site-line')) this.apply(s, before);
    });
    this.resize = new ResizeObserver(() => this.map.resize());
    this.resize.observe(container);
  }

  destroy() {
    this.stop();
    this.resize.disconnect();
    this.map.remove();
  }

  /** Keeps the subject clear of the side sheet and the bottom ribbon. */
  private padding(extra = 60) {
    const wide = this.container.clientWidth > 820;
    return wide
      ? { left: 396 + extra, right: extra, top: 60 + extra, bottom: 90 + extra }
      : { left: 24, right: 24, top: 90, bottom: this.container.clientHeight * 0.52 };
  }

  flyTo(at: LngLat, zoom = 15.5) {
    this.map.flyTo({ center: at, zoom, padding: this.padding(0), duration: 1400 });
  }

  fit(ring: LngLat[], duration = 1100) {
    const box = new maplibregl.LngLatBounds();
    ring.forEach((p) => box.extend(p));
    const { view3d: solid, stage } = useStore.getState();
    const view3d = solid && stage !== 'land';
    const bearing = view3d ? this.wideBearing(ring) : 0;
    const camera = this.map.cameraForBounds(box, { padding: this.padding(view3d ? 0 : 50), maxZoom: 18, bearing });
    if (!camera) return;
    if (view3d) this.map.easeTo({ ...this.tiltedCamera(ring, bearing), duration });
    else this.map.easeTo({ ...camera, pitch: 0, duration });
  }

  /** `cameraForBounds` ignores the tilt, so this tries a camera, measures the site on screen and corrects it. */
  private tiltedCamera(ring: LngLat[], bearing: number) {
    const m = this.map;
    const view = { center: m.getCenter(), zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch(), padding: m.getPadding() };
    const pad = this.padding(0);
    const room = { left: pad.left + 20, right: this.container.clientWidth - pad.right - 40, top: pad.top + 50, bottom: this.container.clientHeight - pad.bottom - 24 };
    const none = { left: 0, right: 0, top: 0, bottom: 0 };
    let next = { center: new maplibregl.LngLatBounds(ring[0], ring[0]).getCenter(), zoom: 14, bearing, pitch: 58, padding: none };
    for (let i = 0; i < 6; i++) {
      m.jumpTo(next);
      const on = ring.map((p) => m.project(p));
      const [l, r] = [Math.min(...on.map((p) => p.x)), Math.max(...on.map((p) => p.x))];
      const [t, b] = [Math.min(...on.map((p) => p.y)), Math.max(...on.map((p) => p.y))];
      const grow = Math.log2(Math.min((room.right - room.left) / (r - l), (room.bottom - room.top) / (b - t)));
      const { width, height } = { width: this.container.clientWidth, height: this.container.clientHeight };
      // Put the middle of the site where the middle of the free space is.
      const shift: [number, number] = [width / 2 + (l + r) / 2 - (room.left + room.right) / 2, height / 2 + (t + b) / 2 - (room.top + room.bottom) / 2];
      next = { ...next, center: m.unproject(shift), zoom: Math.min(18.5, next.zoom + grow) };
    }
    m.jumpTo(view);
    return next;
  }

  /** The turn that lays the longer side of the site across the screen. */
  private wideBearing(ring: LngLat[]): number {
    const points = ring.map(frameFor(ring).toLocal);
    let best = { bearing: 0, need: Infinity };
    for (let bearing = -85; bearing <= 90; bearing += 5) {
      const a = (bearing * Math.PI) / 180;
      const across = points.map(([x, y]) => x * Math.cos(a) - y * Math.sin(a));
      const away = points.map(([x, y]) => x * Math.sin(a) + y * Math.cos(a));
      const need = Math.max((Math.max(...across) - Math.min(...across)) / 1.9, Math.max(...away) - Math.min(...away));
      if (need < best.need) best = { bearing, need };
    }
    return best.bearing;
  }

  // ── Layers ──────────────────────────────────────────────────────────

  private addLayers() {
    const m = this.map;
    const empty = { type: 'geojson', data: EMPTY } as const;
    for (const id of ['records', 'candidate', 'site', 'limits', 'streams', 'selection', 'draft', ...PLAN_SOURCES]) m.addSource(id, empty);
    const add = (l: maplibregl.LayerSpecification) => m.addLayer(l, BEFORE_LABELS);

    add({ id: 'records-fill', type: 'fill', source: 'records', paint: { 'fill-color': '#35564b', 'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.3, 0.12] } });
    add({ id: 'records-line', type: 'line', source: 'records', paint: { 'line-color': '#35564b', 'line-width': 1.2, 'line-opacity': 0.8 } });
    planLayerSpecs.forEach(add);
    m.addImage('hatch', hatch('#23718c'), { pixelRatio: 2 });
    add({ id: 'limits-fill', type: 'fill', source: 'limits', paint: { 'fill-pattern': 'hatch', 'fill-opacity': 0.55 } });
    add({ id: 'limits-line', type: 'line', source: 'limits', paint: { 'line-color': '#23718c', 'line-width': 1, 'line-dasharray': [3, 2] } });
    add({ id: 'streams', type: 'line', source: 'streams', paint: { 'line-color': '#2f86a6', 'line-width': 2 } });
    add({ id: 'candidate-fill', type: 'fill', source: 'candidate', paint: { 'fill-color': FLAG, 'fill-opacity': 0.13 } });
    add({ id: 'candidate-line', type: 'line', source: 'candidate', paint: { 'line-color': FLAG, 'line-width': 2.4 } });
    add({ id: 'site-line', type: 'line', source: 'site', paint: { 'line-color': FLAG, 'line-width': 2.4 } });
    m.addLayer(this.solid, BEFORE_LABELS);
    m.addLayer({ id: 'selection-fill', type: 'fill', source: 'selection', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': INK, 'fill-opacity': 0.1 } });
    m.addLayer({ id: 'selection-line', type: 'line', source: 'selection', layout: { 'line-join': 'round' }, paint: { 'line-color': INK, 'line-width': 2.6 } });
    m.addLayer({ id: 'draft-fill', type: 'fill', source: 'draft', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': FLAG, 'fill-opacity': 0.12 } });
    m.addLayer({ id: 'draft-line', type: 'line', source: 'draft', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': FLAG, 'line-width': 2.4 } });
    m.addLayer({ id: 'draft-corners', type: 'circle', source: 'draft', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 6, 'circle-color': '#ffffff', 'circle-stroke-color': FLAG, 'circle-stroke-width': 2.4 } });
  }

  private data(id: string, features: Feature[] | GeoJSON.FeatureCollection) {
    (this.map.getSource(id) as GeoJSONSource).setData(Array.isArray(features) ? collection(features) : features);
  }

  private show(ids: string[], on: boolean) {
    for (const id of ids) this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  }

  private apply(s: State, before: State | null) {
    const changed = (...keys: (keyof State)[]) => !before || keys.some((k) => s[k] !== before[k]);

    const tilted = (x: State) => x.view3d && x.stage !== 'land';
    if (changed('records')) {
      this.data('records', s.records.map((r, id) => ({ type: 'Feature', id, properties: { index: id }, geometry: { type: 'Polygon', coordinates: [[...r.ring, r.ring[0]]] } })));
    }
    if (changed('stage', 'site', 'tool')) this.show(['records-fill', 'records-line'], !s.site && s.tool !== 'draw');

    if (changed('site')) {
      this.frame = s.site ? frameFor(s.site.ring) : null;
      if (this.frame) this.solid.setOrigin(this.frame.origin);
      this.sitePolygon = s.site ? [s.site.ring.map(this.frame!.toLocal)] : null;
      this.data('site', s.site && this.frame ? [toFeature(this.frame, this.sitePolygon!)] : []);
      if (s.site) this.fit(s.site.ring);
    }
    if (changed('candidate')) {
      this.data('candidate', s.candidate ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...s.candidate.ring, s.candidate.ring[0]]] } }] : []);
      if (s.candidate && s.candidate.id !== before?.candidate?.id && s.candidate.origin !== 'drawn') this.fit(s.candidate.ring);
    }
    if (changed('candidate', 'draft', 'tool')) this.drawDraft();

    if (changed('analysis', 'programme', 'stage')) {
      const limits = s.analysis?.constraints.filter((c) => !s.programme.ignored.includes(c.id)) ?? [];
      this.data('limits', this.frame ? limits.flatMap((c) => c.polygons.map((p) => toFeature(this.frame!, p))) : []);
    }
    if (changed('analysis')) this.data('streams', this.frame ? (s.analysis?.watercourses ?? []).map((w) => toLine(this.frame!, w.path)) : []);
    if (changed('stage', 'view3d')) {
      this.show(['limits-fill'], s.stage === 'land');
      this.show(['limits-line', 'streams'], !tilted(s));
    }
    if (changed('overlay', 'analysis', 'stage')) this.drawTerrain(s);

    if (changed('basemap')) {
      this.show(['aerial'], s.basemap === 'aerial');
      for (const id of LABEL_LAYERS) this.map.setPaintProperty(id, 'text-halo-width', s.basemap === 'aerial' ? 2.2 : 1.4);
    }
    const planVisible = s.stage !== 'land';
    if (changed('plan', 'site')) this.drawPlan(s);
    if (changed('stage', 'view3d', 'plan')) {
      const flat = planLayerSpecs.map((l) => l.id).filter((id) => !FLAT.includes(id) );
      this.show(flat, planVisible);
      this.show(FLAT, planVisible && !s.view3d);
      this.map.setPaintProperty('plan-lots', 'fill-color', s.view3d ? GROUND.lot : ['get', 'colour']);
      this.map.setPaintProperty('plan-lot-lines', 'line-opacity', s.view3d ? 0.25 : 0.75);
      this.solid.show(planVisible && s.view3d, s.plan);
    }
    if (before && tilted(s) !== tilted(before) && s.site) this.fit(s.site.ring);
    if (changed('selection', 'plan')) this.drawSelection(s);
    if (changed('tool')) this.map.getCanvas().style.cursor = s.tool === 'select' ? '' : 'crosshair';
  }

  private drawPlan({ plan }: State) {
    const data = plan && this.frame && this.sitePolygon ? planFeatures(plan, this.sitePolygon, this.frame) : null;
    for (const id of ['ground', 'lots', 'lines', 'buildings', 'trees'] as const) this.data(id, data ? data[id] : EMPTY);
  }

  private drawTerrain(s: State) {
    const m = this.map;
    if (m.getLayer('terrain')) m.removeLayer('terrain');
    if (m.getSource('terrain')) m.removeSource('terrain');
    if (s.overlay === 'none' || !s.analysis?.terrain || !this.frame || !this.sitePolygon || s.stage !== 'land') return;
    const picture = terrainPicture(s.analysis.terrain, s.overlay, this.sitePolygon, this.frame);
    m.addSource('terrain', { type: 'image', url: picture.url, coordinates: picture.corners });
    m.addLayer({ id: 'terrain', type: 'raster', source: 'terrain', paint: { 'raster-fade-duration': 0 } }, 'limits-fill');
  }

  private drawSelection({ selection, plan }: State) {
    const f = this.frame;
    const features: Feature[] = [];
    if (selection && plan && f) {
      if (selection.kind === 'lot') {
        const lot = plan.lots.find((l) => l.id === selection.id);
        if (lot) {
          let building: Building = lot.building;
          if (this.drag?.kind === 'building') building = { ...building, centre: this.draggedCentre(this.drag) };
          features.push(toFeature(f, lot.polygon), toFeature(f, [footprint(building)]));
        }
      } else {
        const picked = plan.roads.find((r) => r.id === selection.id);
        if (picked) {
          const d = this.drag?.kind === 'road' ? this.drag : null;
          const [dx, dy] = d ? [d.to[0] - d.from[0], d.to[1] - d.from[1]] : [0, 0];
          plan.roads
            .filter((r) => r.kind === picked.kind && r.index === picked.index)
            .forEach((r) => features.push(toLine(f, r.path.map(([x, y]): XY => [x + dx, y + dy]))));
        }
      }
    }
    this.data('selection', features);
  }

  private drawDraft() {
    const { tool, draft, candidate } = useStore.getState();
    const corners = tool === 'draw' ? draft : candidate?.origin === 'drawn' ? candidate.ring : [];
    const features: Feature[] = corners.map((c, index) => ({ type: 'Feature', properties: { index }, geometry: { type: 'Point', coordinates: c } }));
    if (tool === 'draw' && draft.length) {
      const path = this.pointer ? [...draft, this.pointer] : draft;
      if (path.length > 1) features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: path } });
      if (path.length > 2) features.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...path, path[0]]] } });
    }
    this.data('draft', features);
  }

  // ── Gestures ────────────────────────────────────────────────────────

  private bind() {
    const m = this.map;
    m.on('click', this.onClick);
    m.on('dblclick', () => useStore.getState().tool === 'draw' && this.finishDrawing());
    m.on('mousemove', this.onMove);
    m.on('mousedown', this.onDown);
    m.on('mouseup', this.onUp);
  }

  private hovered: number | null = null;

  private onMove = (e: MapMouseEvent) => {
    const s = useStore.getState();
    const at: LngLat = [e.lngLat.lng, e.lngLat.lat];
    if (this.drag) return this.dragTo(at);
    if (s.tool === 'draw') {
      this.pointer = at;
      return this.drawDraft();
    }
    if (s.tool === 'add-road') return;
    let cursor = '';
    if (s.stage === 'land') {
      const corner = this.hit(e, ['draft-corners']);
      const record = corner ? undefined : this.hit(e, ['records-fill']);
      const id = (record?.id as number | undefined) ?? null;
      if (id !== this.hovered) {
        if (this.hovered !== null) setHover(this.map, this.hovered, false);
        if (id !== null) setHover(this.map, id, true);
        this.hovered = id;
      }
      cursor = corner ? 'move' : record ? 'pointer' : '';
    } else if (s.stage === 'design') {
      cursor = this.overSelection(e) ? 'move' : this.pick(e, s.advanced) ? 'pointer' : '';
    }
    this.map.getCanvas().style.cursor = cursor;
  };

  private hit(e: MapMouseEvent, layers: string[], pad = 0) {
    const { x, y } = e.point;
    return this.map.queryRenderedFeatures([[x - pad, y - pad], [x + pad, y + pad]], { layers })[0];
  }

  private pick(e: MapMouseEvent, advanced: boolean): { kind: 'lot' | 'road'; id: string } | null {
    const solid = this.solid.lotAt(e.point.x, e.point.y);
    if (solid) return { kind: 'lot', id: solid };
    const lot = this.hit(e, ['plan-lots']);
    if (lot) return { kind: 'lot', id: lot.properties.id };
    const { plan } = useStore.getState();
    if (!advanced || !plan || !this.frame) return null;
    const at = this.frame.toLocal([e.lngLat.lng, e.lngLat.lat]);
    if (!plan.rightOfWay.some((p) => pointInPolygon(at, p))) return null;
    let best: { id: string; d: number } | null = null;
    for (const r of plan.roads) {
      if (r.kind === 'connector') continue;
      for (let i = 1; i < r.path.length; i++) {
        const d = segmentDistance(at, r.path[i - 1], r.path[i]);
        if (!best || d < best.d) best = { id: r.id, d };
      }
    }
    return best && best.d < 14 ? { kind: 'road', id: best.id } : null;
  }

  private overSelection(e: MapMouseEvent): boolean {
    const { selection, plan, advanced, planState } = useStore.getState();
    if (!selection || !plan || !this.frame || planState !== 'ready') return false;
    if (selection.kind === 'lot') {
      const lot = plan.lots.find((l) => l.id === selection.id);
      return !!lot && pointInPolygon(this.frame.toLocal([e.lngLat.lng, e.lngLat.lat]), [footprint(lot.building)]);
    }
    const over = this.pick(e, advanced);
    const road = plan.roads.find((r) => r.id === selection.id);
    const other = over?.kind === 'road' ? plan.roads.find((r) => r.id === over.id) : null;
    return !!road && !!other && road.kind === other.kind && road.index === other.index;
  }

  private onDown = (e: MapMouseEvent) => {
    if (e.originalEvent.button !== 0) return;
    const s = useStore.getState();
    if (s.tool !== 'select') return;
    if (s.stage === 'land') {
      const corner = this.hit(e, ['draft-corners'], 4);
      if (corner && s.candidate) this.drag = { kind: 'corner', index: corner.properties.index };
    } else if (s.stage === 'design' && this.frame && s.plan && s.selection && this.overSelection(e)) {
      const from = this.frame.toLocal([e.lngLat.lng, e.lngLat.lat]);
      const { selection, plan } = s;
      if (selection.kind === 'lot') this.drag = { kind: 'building', lot: plan.lots.find((l) => l.id === selection.id)!, from, to: from };
      else this.drag = { kind: 'road', road: plan.roads.find((r) => r.id === selection.id)!, from, to: from };
    }
    if (this.drag) e.preventDefault();
  };

  private dragTo(at: LngLat) {
    const d = this.drag!;
    const s = useStore.getState();
    if (d.kind === 'corner') {
      if (!s.candidate) return;
      const ring = s.candidate.ring.map((p, i) => (i === d.index ? at : p));
      set({ candidate: { ...s.candidate, ring } });
    } else {
      d.to = this.frame!.toLocal(at);
      this.drawSelection(s);
    }
  }

  private draggedCentre = (d: Extract<Drag, { kind: 'building' }>): XY => [
    d.lot.building.centre[0] + d.to[0] - d.from[0],
    d.lot.building.centre[1] + d.to[1] - d.from[1],
  ];

  private dragged = false;

  private onUp = () => {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.kind === 'corner') {
      const { candidate } = useStore.getState();
      if (candidate) set({ candidate: { ...candidate, id: `drawn-${hash(candidate.ring)}` } });
      return;
    }
    if (Math.hypot(d.to[0] - d.from[0], d.to[1] - d.from[1]) < 0.3) return;
    this.dragged = true;
    setTimeout(() => (this.dragged = false));
    if (d.kind === 'building') applyEdit((plan, ctx) => moveBuilding(plan, ctx, d.lot.id, this.draggedCentre(d)));
    else {
      const { road } = d;
      applyEdit((plan, ctx) => {
        const a = toUV(plan.skeleton, d.from);
        const b = toUV(plan.skeleton, d.to);
        const kind = road.kind as 'street' | 'crossing';
        return editRoad(plan, ctx, { action: 'move', kind, index: road.index, by: kind === 'street' ? b[1] - a[1] : b[0] - a[0] });
      });
    }
    this.drawSelection(useStore.getState());
  };

  private onClick = (e: MapMouseEvent) => {
    if (this.dragged) return;
    const s = useStore.getState();
    const at: LngLat = [e.lngLat.lng, e.lngLat.lat];
    if (s.tool === 'draw') {
      const first = s.draft[0] && this.map.project(s.draft[0]);
      if (first && s.draft.length >= 3 && first.dist(e.point) < CLOSE_PX) return this.finishDrawing();
      const last = s.draft.length && this.map.project(s.draft[s.draft.length - 1]);
      // The second click of a double click lands on the same spot.
      if (last && last.dist(e.point) < 3) return;
      return set({ draft: [...s.draft, at] });
    }
    if (s.tool === 'add-road') {
      const added = applyEdit((plan, ctx) => editRoad(plan, ctx, { action: 'add', u: toUV(plan.skeleton, this.frame!.toLocal(at))[0] }));
      if (added) set({ tool: 'select' });
      return;
    }
    if (s.stage === 'design') {
      if (s.planState !== 'ready') return;
      return set({ selection: this.pick(e, s.advanced) });
    }
    if (s.stage === 'land' && !s.site) void this.pickLand(e, at, s.records);
  };

  private async pickLand(e: MapMouseEvent, at: LngLat, records: Site[]) {
    if (this.hit(e, ['draft-corners'])) return;
    const inside = records.filter((r) => pointInPolygon(at, [r.ring])).sort((a, b) => siteArea(a.ring) - siteArea(b.ring));
    if (inside[0]) return propose(inside[0]);
    if (this.map.getZoom() < 12) return;
    this.lookup?.abort();
    const run = (this.lookup = new AbortController());
    set({ picking: true });
    try {
      const zone = await zoningAreaAt(at, run.signal);
      if (run.signal.aborted) return;
      if (!zone) notify('No City land record or zoning area here.');
      else if (siteArea(zone.ring) > MAX_SITE_M2) notify('This zoning area is over 100 ha. Draw the part you want instead.');
      else propose(zone);
    } catch {
      if (!run.signal.aborted) notify('The City map service did not answer. Try again, or draw a boundary.', 'problem');
    } finally {
      if (run === this.lookup) set({ picking: false });
    }
  }

  finishDrawing() {
    const { draft } = useStore.getState();
    const problem = siteProblem(draft);
    if (problem) return notify(problem, 'problem');
    this.pointer = null;
    propose({ id: `drawn-${hash(draft)}`, name: 'Drawn site', origin: 'drawn', ring: draft });
  }
}

const setHover = (map: maplibregl.Map, id: number, hover: boolean) => map.setFeatureState({ source: 'records', id }, { hover });

function segmentDistance(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

function hatch(colour: string) {
  const size = 16;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  g.strokeStyle = colour;
  g.lineWidth = 2.4;
  for (const o of [-size, 0, size]) {
    g.beginPath();
    g.moveTo(o - 2, size + 2);
    g.lineTo(o + size + 2, -2);
    g.stroke();
  }
  return g.getImageData(0, 0, size, size);
}
