/** Local metres: x east, y north, relative to the site origin. */
export type XY = [number, number];
export type LngLat = [number, number];
export type Ring = XY[];
/** Outer ring first, then holes. Rings are open: the first point is not repeated. */
export type Polygon = Ring[];

// ── Facts ───────────────────────────────────────────────────────────────

/**
 * verified    read directly from a named public source
 * derived     calculated from verified data
 * estimate    our assumption; no public source backs the exact number
 * unavailable the source did not answer or does not cover this land
 */
export type FactStatus = 'verified' | 'derived' | 'estimate' | 'unavailable';

export interface Source {
  label: string;
  url: string;
  /** Date or edition of the data, when published. */
  edition?: string;
}

export interface Fact {
  id: string;
  label: string;
  value: string;
  detail?: string;
  status: FactStatus;
  source?: Source;
  /** How much this matters for building here. */
  impact?: 'good' | 'neutral' | 'caution' | 'severe';
}

// ── Site ────────────────────────────────────────────────────────────────

export type SiteOrigin = 'city-record' | 'zoning-area' | 'drawn' | 'imported';

export interface Site {
  id: string;
  name: string;
  origin: SiteOrigin;
  /** Open outer ring. */
  ring: LngLat[];
  /** Attributes published with a City record. */
  record?: Record<string, string>;
  source?: Source;
}

// ── Terrain ─────────────────────────────────────────────────────────────

export interface TerrainGrid {
  cols: number;
  rows: number;
  /** Cell size in metres. */
  cell: number;
  /** Local position of the centre of cell (0,0), the south-west corner. */
  origin: XY;
  /** Bare earth elevation in metres; NaN where there is no data. */
  ground: Float32Array;
  /** Height above ground of trees and buildings in metres. */
  cover: Float32Array;
}

export interface TerrainStats {
  min: number;
  max: number;
  mean: number;
  meanSlopePct: number;
  p90SlopePct: number;
  steepShare: number;
  /** Share of the site under cover taller than 2 m, excluding known buildings. */
  canopyShare: number;
  resolution: number;
}

// ── Constraints and analysis ────────────────────────────────────────────

export interface Constraint {
  id: string;
  label: string;
  kind: 'water' | 'wetland' | 'flood' | 'steep';
  polygons: Polygon[];
  setback: number;
  source: Source;
  note: string;
}

export interface ZoneShare {
  code: string;
  name: string;
  share: number;
  url?: string;
}

export interface NearbyRoad {
  name: string;
  roadClass: string;
  path: XY[];
}

export type DcArea = 'inside-greenbelt' | 'outside-greenbelt' | 'rural' | 'unknown';

export interface Analysis {
  siteId: string;
  fetchedAt: string;
  areaM2: number;
  perimeterM: number;
  facts: { group: FactGroup; items: Fact[] }[];
  terrain: TerrainGrid | null;
  terrainStats: TerrainStats | null;
  constraints: Constraint[];
  zones: ZoneShare[];
  roads: NearbyRoad[];
  buildings: Polygon[];
  watercourses: { label: string; path: XY[] }[];
  dcArea: DcArea;
  transect: string | null;
  serviced: boolean | null;
  clay: boolean;
}

export type FactGroup = 'Terrain' | 'Water and nature' | 'Planning' | 'Servicing and access';

// ── Housing programme ───────────────────────────────────────────────────

export type HomeType = 'estate' | 'detached' | 'semi' | 'town' | 'lowrise' | 'condo';
/** Share of homes by type; sums to 1. */
export type Mix = Record<HomeType, number>;

export interface Programme {
  /** 0 to 100. */
  density: number;
  /** When set, replaces the mix that the density slider implies. */
  customMix: Mix | null;
  parkShare: number;
  lotWidth: Partial<Record<HomeType, number>>;
  homeArea: Partial<Record<HomeType, number>>;
  condoStoreys: number | null;
  streetStyle: 'auto' | 'grid' | 'curved';
  localRow: number;
  keepWoodland: boolean;
  /** Constraint ids the user has chosen to build over. */
  ignored: string[];
}

// ── Plan ────────────────────────────────────────────────────────────────

/** A band of land between two parallel streets, in the skeleton's (u, v) frame. */
export interface Band {
  v0: number;
  depth: number;
}

/** A stretch of a band set aside before lots are laid out. */
export interface Reserve {
  kind: 'park' | 'pond';
  band: number;
  u0: number;
  u1: number;
}

/**
 * Street geometry. (u, v) is a frame rotated by `theta` around the site origin.
 * `amplitude` bends the streets: v is shifted by amplitude × sin(2πu / wavelength + phase).
 * Street i runs between band i and band i + 1.
 */
export interface Skeleton {
  theta: number;
  amplitude: number;
  wavelength: number;
  phase: number;
  bands: Band[];
  /** v of each long street centreline. */
  streets: number[];
  /** u of each cross street centreline. */
  crossings: number[];
  /** Index into `crossings` of the collector road. */
  spine: number;
  localRow: number;
  /** Lots face an existing public road and no street is built. */
  frontage: boolean;
  reserves: Reserve[];
  seed: number;
}

export interface Lot {
  id: string;
  blockId: string;
  type: HomeType;
  polygon: Polygon;
  /** Midpoint of the street frontage and the direction that points into the lot. */
  front: XY;
  inward: XY;
  width: number;
  depth: number;
  building: Building;
  units: number;
  edited?: boolean;
}

export interface Building {
  centre: XY;
  /** Size along the street and into the lot. */
  width: number;
  depth: number;
  /** Radians, direction of the width axis. */
  angle: number;
  storeys: number;
}

export interface Road {
  id: string;
  roadClass: 'local' | 'collector';
  kind: 'street' | 'crossing' | 'connector';
  index: number;
  path: XY[];
  row: number;
  pavement: number;
}

export interface OpenSpace {
  id: string;
  kind: 'park' | 'pond' | 'green';
  /** Open water inside a pond block. */
  water?: Polygon[];
  polygon: Polygon;
  areaM2: number;
}

export interface Plan {
  skeleton: Skeleton;
  lots: Lot[];
  roads: Road[];
  rightOfWay: Polygon[];
  pavement: Polygon[];
  sidewalks: Polygon[];
  driveways: Polygon[];
  crosswalks: Polygon[];
  open: OpenSpace[];
  /** Trees as [x, y, canopy radius]. */
  trees: [number, number, number][];
  developable: Polygon[];
  accessPoints: { at: XY; road: string }[];
  metrics: PlanMetrics;
}

export interface PlanMetrics {
  siteArea: number;
  developableArea: number;
  units: number;
  unitsByType: Record<HomeType, number>;
  unitsPerHa: number;
  roadLength: number;
  lotArea: number;
  roadArea: number;
  parkArea: number;
  pondArea: number;
  greenArea: number;
  maxGradePct: number | null;
  candidates: number;
}

export interface Proposal {
  id: string;
  siteId: string;
  name: string;
  savedAt: string;
  programme: Programme;
  plan: Plan;
  finance: import('../finance/proforma').Assumptions;
}
