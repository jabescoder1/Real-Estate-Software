import type { Analysis, HomeType, Lot, Plan, Programme } from '../domain/types';
import { HOME_TYPES, HOMES, homeArea, isApartment, SQFT_PER_M2 } from '../domain/housing';
import { defaultInputs, DC_CUT_SHARE, developmentCharge, type InputKey } from '../data/costs';
import { GARAGE_M2 } from '../generate/detail';
import { lineLength } from '../geo/polygon';

export interface Assumptions {
  overrides: Partial<Record<InputKey, number>>;
  /** Apply the 54% development charge cut that Council approved in July 2026. */
  dcCut: boolean;
}
export const DEFAULT_ASSUMPTIONS: Assumptions = { overrides: {}, dcCut: false };

export interface Line {
  id: string;
  label: string;
  amount: number;
  children?: Line[];
}

export interface Proforma {
  costs: Line[];
  totalCost: number;
  sales: number;
  /** Value of homes kept as rentals, from net income and the capitalisation rate. */
  rentalValue: number;
  revenue: number;
  revenueLines: Line[];
  profit: number;
  /** Profit as a share of revenue. */
  margin: number;
  /** Profit as a share of cost. */
  roi: number;
  /** Net rent per year from homes kept as rentals. */
  rentalNet: number;
  /** Gross rent per year if every home were rented. */
  rentalPotential: number;
  /** Land price that would leave the target margin. Negative means the scheme cannot pay for land. */
  residualLand: number;
  years: number;
  costPerHome: number;
}

const M2_PER_ACRE = 4046.86;
const PARKING_SQFT = 350;
const CONDO_PARKING_RATIO = 0.7;
const LOWRISE_PARKING_RATIO = 1;
/** Large projects are built in phases, and early sales repay early loans. */
const MAX_LOAN_YEARS = 3;

/** Finished floor area of one home, measured from its building so that resizing a house counts. */
export function livingArea(lot: Lot, programme: Programme): number {
  if (isApartment(lot.type)) return homeArea(programme, lot.type);
  const b = lot.building;
  return Math.max(500, (b.width * b.depth * b.storeys - (GARAGE_M2[lot.type] ?? 0)) * SQFT_PER_M2);
}

const PRICE: Record<HomeType, InputKey> = {
  estate: 'priceEstate',
  detached: 'priceDetached',
  semi: 'priceSemi',
  town: 'priceTown',
  lowrise: 'priceLowrise',
  condo: 'priceCondo',
};
const BUILD: Record<HomeType, InputKey> = {
  estate: 'buildEstate',
  detached: 'buildDetached',
  semi: 'buildSemi',
  town: 'buildTown',
  lowrise: 'buildLowrise',
  condo: 'buildCondo',
};
const RENT: Record<HomeType, InputKey> = {
  estate: 'rentHouse',
  detached: 'rentHouse',
  semi: 'rentHouse',
  town: 'rentHouse',
  lowrise: 'rentLowrise',
  condo: 'rentCondo',
};

export function calculate(
  plan: Plan,
  programme: Programme,
  analysis: Pick<Analysis, 'dcArea' | 'terrainStats'>,
  assumptions: Assumptions,
): Proforma {
  const defaults = defaultInputs(analysis);
  const v = (k: InputKey) => assumptions.overrides[k] ?? defaults[k].value;
  const share = (k: InputKey) => v(k) / 100;
  const { metrics } = plan;
  const units = metrics.units;

  // Homes
  const build: Record<string, number> = {};
  const sale: Record<string, number> = {};
  let parking = 0;
  let rentYear = 0;
  for (const lot of plan.lots) {
    const area = livingArea(lot, programme);
    const apartment = isApartment(lot.type);
    const rate = lot.type === 'condo' && lot.building.storeys > 12 ? v('buildTower') : v(BUILD[lot.type]);
    // Apartment rates apply to the whole building, including corridors and lobbies.
    const gross = apartment ? lot.building.width * lot.building.depth * lot.building.storeys * SQFT_PER_M2 : area;
    build[lot.type] = (build[lot.type] ?? 0) + gross * rate;
    if (lot.type === 'condo') parking += lot.units * CONDO_PARKING_RATIO * PARKING_SQFT * v('parkingUnder');
    if (lot.type === 'lowrise') parking += lot.units * LOWRISE_PARKING_RATIO * PARKING_SQFT * v('parkingSurface');
    // The estate price is already a new-build figure; the others are resale prices.
    const base = v(PRICE[lot.type]) * (lot.type === 'estate' ? 1 : 1 + share('premium'));
    const extra = (area - HOMES[lot.type].homeArea) * v('priceArea');
    sale[lot.type] = (sale[lot.type] ?? 0) + lot.units * Math.max(base * 0.4, base + extra);
    rentYear += lot.units * v(RENT[lot.type]) * 12;
  }
  const sum = (r: Record<string, number>) => Object.values(r).reduce((s, x) => s + x, 0);
  const construction = sum(build) + parking;

  // Streets and services
  const length = (cls: 'local' | 'collector') =>
    plan.roads.reduce((s, r) => s + (r.roadClass === cls ? lineLength(r.path) : 0), 0);
  const slope = analysis.terrainStats?.meanSlopePct ?? 0;
  const slopeFactor = 1 + Math.max(0, slope - 2) * 0.12;
  const apartments = metrics.unitsByType.lowrise + metrics.unitsByType.condo;
  const streets = length('local') * v('roadLocal') + length('collector') * v('roadCollector');
  const servicing = (units - apartments) * v('servicingHome') + apartments * v('servicingApartment');
  const grading = (metrics.lotArea + metrics.roadArea) * v('grading') * slopeFactor;
  const greens = metrics.parkArea * v('park') + metrics.pondArea * v('pond');
  const infrastructure = streets + servicing + grading + greens;

  // Fees
  const hard = construction + infrastructure;
  const charges =
    HOME_TYPES.reduce((s, t) => s + metrics.unitsByType[t] * developmentCharge(analysis.dcArea, t), 0) *
    (assumptions.dcCut ? 1 - DC_CUT_SHARE : 1);
  const soft = hard * share('soft');
  const contingency = hard * share('contingency');

  // Revenue
  const kept = share('rentShare');
  const sales = sum(sale) * (1 - kept);
  const rentalNet = rentYear * kept * (1 - share('vacancy')) * (1 - share('operating'));
  const rentalValue = rentalNet / Math.max(0.01, share('capRate'));
  const revenue = sales + rentalValue;
  const selling = sales * share('selling');

  // Finance: half of the cost is drawn on average over the life of the project.
  const land = (metrics.siteArea / M2_PER_ACRE) * v('landPerAcre');
  const closing = land * share('closing');
  const years = Math.min(9, 1.75 + units / 110);
  const financeFactor = share('interest') * Math.min(years, MAX_LOAN_YEARS) * 0.5;
  const before = hard + charges + soft + contingency;
  const finance = (land + closing + before) * financeFactor;

  const totalCost = land + closing + before + selling + finance;
  const profit = revenue - totalCost;
  const residualLand =
    (revenue * (1 - share('targetMargin')) - selling - before * (1 + financeFactor)) /
    ((1 + share('closing')) * (1 + financeFactor));

  const byType = (r: Record<string, number>, prefix: string, scale = 1): Line[] =>
    HOME_TYPES.filter((t) => r[t]).map((t) => ({ id: `${prefix}-${t}`, label: HOMES[t].label, amount: r[t] * scale }));

  return {
    costs: [
      {
        id: 'land',
        label: 'Land',
        amount: land + closing,
        children: [
          { id: 'land-price', label: 'Purchase price', amount: land },
          { id: 'land-closing', label: 'Closing costs', amount: closing },
        ],
      },
      {
        id: 'construction',
        label: 'Home construction',
        amount: construction,
        children: [...byType(build, 'build'), ...(parking ? [{ id: 'parking', label: 'Apartment parking', amount: parking }] : [])],
      },
      {
        id: 'infrastructure',
        label: 'Streets and services',
        amount: infrastructure,
        children: [
          { id: 'streets', label: 'Streets', amount: streets },
          { id: 'servicing', label: 'Water, sewer and power to lots', amount: servicing },
          { id: 'grading', label: 'Clearing and grading', amount: grading },
          { id: 'greens', label: 'Parks and stormwater pond', amount: greens },
        ],
      },
      { id: 'charges', label: 'City development charges', amount: charges },
      {
        id: 'soft',
        label: 'Design, permits and contingency',
        amount: soft + contingency,
        children: [
          { id: 'soft-costs', label: 'Design, permits and management', amount: soft },
          { id: 'contingency', label: 'Contingency', amount: contingency },
        ],
      },
      { id: 'selling', label: 'Sales and marketing', amount: selling },
      { id: 'finance', label: 'Loan interest', amount: finance },
    ],
    totalCost,
    sales,
    rentalValue,
    revenue,
    revenueLines: [
      ...byType(sale, 'sale', 1 - kept),
      ...(rentalValue > 0 ? [{ id: 'rental-value', label: 'Value of rental homes', amount: rentalValue }] : []),
    ],
    profit,
    margin: revenue > 0 ? profit / revenue : 0,
    roi: totalCost > 0 ? profit / totalCost : 0,
    rentalNet,
    rentalPotential: rentYear * (1 - share('vacancy')),
    residualLand,
    years,
    costPerHome: units > 0 ? totalCost / units : 0,
  };
}


