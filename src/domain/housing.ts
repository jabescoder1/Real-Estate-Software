import type { HomeType, Mix, Programme } from './types';

export interface HomeSpec {
  label: string;
  plural: string;
  /** Default lot size in metres. */
  lotWidth: number;
  /** Building size along the street and into the lot. */
  buildingWidth: number;
  buildingDepth: number;
  storeys: number;
  frontSetback: number;
  sideYard: number;
  /** Finished floor area per home in square feet. */
  homeArea: number;
  colour: string;
}

export const SQFT_PER_M2 = 10.7639;
/** Share of an apartment building's floor area that is inside homes. */
export const APARTMENT_EFFICIENCY = 0.83;

/** Ordered from least to most dense. */
export const HOME_TYPES: HomeType[] = ['estate', 'detached', 'semi', 'town', 'lowrise', 'condo'];

export const HOMES: Record<HomeType, HomeSpec> = {
  estate: {
    label: 'Luxury detached',
    plural: 'luxury detached homes',
    lotWidth: 25,
    buildingWidth: 18,
    buildingDepth: 14,
    storeys: 2,
    frontSetback: 9,
    sideYard: 3,
    homeArea: 3800,
    colour: '#2f5d62',
  },
  detached: {
    label: 'Detached house',
    plural: 'detached houses',
    lotWidth: 12.2,
    buildingWidth: 9.8,
    buildingDepth: 13,
    storeys: 2,
    frontSetback: 6,
    sideYard: 1.2,
    homeArea: 2200,
    colour: '#5b8e7d',
  },
  semi: {
    label: 'Semi-detached',
    plural: 'semi-detached homes',
    lotWidth: 8.6,
    buildingWidth: 7.4,
    buildingDepth: 13,
    storeys: 2,
    frontSetback: 6,
    sideYard: 1.2,
    homeArea: 1850,
    colour: '#a3b86c',
  },
  town: {
    label: 'Townhouse',
    plural: 'townhouses',
    lotWidth: 6.1,
    buildingWidth: 6.1,
    buildingDepth: 13,
    storeys: 3,
    frontSetback: 5.5,
    sideYard: 1.5,
    homeArea: 1650,
    colour: '#e0a23b',
  },
  lowrise: {
    label: 'Low-rise apartments',
    plural: 'low-rise apartments',
    lotWidth: 34,
    buildingWidth: 28,
    buildingDepth: 15,
    storeys: 4,
    frontSetback: 4.5,
    sideYard: 3,
    homeArea: 850,
    colour: '#cf6f3c',
  },
  condo: {
    label: 'Condominium tower',
    plural: 'condominiums',
    lotWidth: 62,
    buildingWidth: 48,
    buildingDepth: 20,
    storeys: 8,
    frontSetback: 5,
    sideYard: 6,
    homeArea: 750,
    colour: '#8c3f4d',
  },
};

export const isApartment = (t: HomeType) => t === 'lowrise' || t === 'condo';

const mix = (m: Partial<Mix>): Mix => ({
  estate: 0,
  detached: 0,
  semi: 0,
  town: 0,
  lowrise: 0,
  condo: 0,
  ...m,
});

/** Share of homes by type at points along the density slider. */
const CURVE: [number, Mix][] = [
  [0, mix({ estate: 1 })],
  [20, mix({ estate: 0.3, detached: 0.7 })],
  [40, mix({ detached: 0.6, semi: 0.2, town: 0.2 })],
  [60, mix({ detached: 0.15, semi: 0.15, town: 0.6, lowrise: 0.1 })],
  [80, mix({ town: 0.4, lowrise: 0.35, condo: 0.25 })],
  [100, mix({ lowrise: 0.1, condo: 0.9 })],
];

export function mixForDensity(density: number): Mix {
  const d = Math.max(0, Math.min(100, density));
  const i = Math.max(1, CURVE.findIndex(([at]) => at >= d));
  const [a, from] = CURVE[i - 1];
  const [b, to] = CURVE[i];
  const t = (d - a) / (b - a);
  const out = mix({});
  for (const k of HOME_TYPES) out[k] = from[k] * (1 - t) + to[k] * t;
  return out;
}

export function normaliseMix(m: Mix): Mix {
  const total = HOME_TYPES.reduce((s, k) => s + Math.max(0, m[k]), 0);
  if (total <= 0) return mix({ detached: 1 });
  const out = mix({});
  for (const k of HOME_TYPES) out[k] = Math.max(0, m[k]) / total;
  return out;
}

export const activeMix = (p: Programme): Mix => normaliseMix(p.customMix ?? mixForDensity(p.density));

/** Change one share and scale the others so the total stays at 1. */
export function setShare(m: Mix, type: HomeType, share: number): Mix {
  const next = Math.max(0, Math.min(1, share));
  const rest = 1 - m[type];
  const out = mix({});
  const others = HOME_TYPES.filter((k) => k !== type);
  for (const k of others) {
    out[k] = rest > 1e-6 ? (m[k] / rest) * (1 - next) : (1 - next) / others.length;
  }
  out[type] = next;
  return out;
}

export function densityLabel(density: number): string {
  if (density < 12) return 'Estate';
  if (density < 32) return 'Low';
  if (density < 52) return 'Suburban';
  if (density < 70) return 'Compact';
  if (density < 88) return 'Urban';
  return 'High-rise';
}

export const lotWidth = (p: Programme, t: HomeType) => p.lotWidth[t] ?? HOMES[t].lotWidth;
export const homeArea = (p: Programme, t: HomeType) => p.homeArea[t] ?? HOMES[t].homeArea;

export function condoStoreys(p: Programme): number {
  return p.condoStoreys ?? Math.round(6 + Math.max(0, (p.density - 70) / 30) * 8);
}

export function apartmentUnits(footprintM2: number, storeys: number, areaSqft: number): number {
  return Math.max(1, Math.round((footprintM2 * storeys * APARTMENT_EFFICIENCY * SQFT_PER_M2) / areaSqft));
}

export const DEFAULT_PROGRAMME: Programme = {
  density: 38,
  customMix: null,
  parkShare: 0.05,
  lotWidth: {},
  homeArea: {},
  condoStoreys: null,
  streetStyle: 'auto',
  localRow: 18,
  keepWoodland: false,
  ignored: [],
};
