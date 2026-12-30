import type { Analysis, DcArea, HomeType, Source } from '../domain/types';

/**
 * Cost and price inputs. `published` inputs come from a named source and are
 * used as printed or as the middle of the printed range. `assumption` inputs
 * have no open source; the interface marks them and invites the user to replace them.
 */

const ALTUS: Source = {
  label: 'Altus Group, 2026 Canadian Cost Guide, Ottawa',
  url: 'https://bomaottawa.org/files/Atlus%202026%20Canadian%20Cost%20Guide.pdf',
  edition: '2026',
};
const OREB: Source = {
  label: 'Ottawa Real Estate Board, November 2026',
  url: 'https://www.oreb.ca/newsroom/ottawas-november-market-remains-balanced-with-buyers-holding-the-edge/',
  edition: 'published 2026-12-07',
};
const CMHC: Source = {
  label: 'CMHC rental survey, October 2026, as reported by CBC',
  url: 'https://ca.news.yahoo.com/rental-vacancies-rising-ottawa-affordability-090000784.html',
  edition: 'October 2026',
};
export const DC_SCHEDULE: Source = {
  label: 'City of Ottawa development charges, April 1, 2026',
  url: 'https://ottawa.ca/en/planning-development-and-construction/residential-property-regulations/development-application-review-process/development-application-submission/fees-and-funding-programs/development-charges',
  edition: 'effective 2026-04-01',
};
export const DC_CUT: Source = {
  label: 'CBC, July 2026, proposed 54% cut',
  url: 'https://ca.news.yahoo.com/fee-homes-could-fall-much-080000722.html',
  edition: 'July 2026',
};
export const DC_CUT_SHARE = 0.54;

/** Dollars per home, from the City's fee schedule. Apartment figures are for two or more bedrooms. */
export const DEVELOPMENT_CHARGES: Record<Exclude<DcArea, 'unknown'>, { single: number; town: number; apartment: number }> = {
  'inside-greenbelt': { single: 57827, town: 46181, apartment: 31870 },
  'outside-greenbelt': { single: 64634, town: 50703, apartment: 34752 },
  rural: { single: 49342, town: 38683, apartment: 26830 },
};

export function developmentCharge(area: DcArea, type: HomeType): number {
  const t = DEVELOPMENT_CHARGES[area === 'unknown' ? 'outside-greenbelt' : area];
  if (type === 'town') return t.town;
  return type === 'lowrise' || type === 'condo' ? t.apartment : t.single;
}

export type InputGroup = 'Land' | 'Construction' | 'Streets and services' | 'Fees and finance' | 'Sale prices' | 'Rental';

export interface CostInput {
  label: string;
  group: InputGroup;
  unit: '$' | '$/acre' | '$/sq ft' | '$/m' | '$/m²' | '%' | 'years' | '$/month';
  value: number;
  basis: 'published' | 'assumption';
  source?: Source;
  note: string;
  step: number;
}

const input = (
  label: string,
  group: InputGroup,
  unit: CostInput['unit'],
  value: number,
  step: number,
  note: string,
  source?: Source,
): CostInput => ({ label, group, unit, value, step, note, source, basis: source ? 'published' : 'assumption' });

const LAND_PER_ACRE: Record<DcArea, number> = {
  'inside-greenbelt': 2_500_000,
  'outside-greenbelt': 450_000,
  rural: 110_000,
  unknown: 450_000,
};

export function defaultInputs(site: Pick<Analysis, 'dcArea'>) {
  return {
    landPerAcre: input('Land price', 'Land', '$/acre', LAND_PER_ACRE[site.dcArea], 5000,
      'Placeholder by area. No open source publishes raw land prices. Enter your asking or appraised price.'),
    closing: input('Purchase and closing costs', 'Land', '%', 2.5, 0.1, 'Land transfer tax, legal and survey costs, as a share of land price.'),

    buildEstate: input('Luxury detached', 'Construction', '$/sq ft', 320, 5,
      'Between the guide’s production range (160 to 230) and custom range (500 to 1,000).'),
    buildDetached: input('Detached house', 'Construction', '$/sq ft', 195, 5, 'Middle of 160 to 230, unfinished basement.', ALTUS),
    buildSemi: input('Semi-detached', 'Construction', '$/sq ft', 185, 5, 'Between the guide’s detached and townhouse ranges.'),
    buildTown: input('Townhouse', 'Construction', '$/sq ft', 170, 5, 'Middle of 150 to 190, unfinished basement.', ALTUS),
    buildLowrise: input('Low-rise apartments', 'Construction', '$/sq ft', 260, 5, 'Middle of 230 to 290, wood frame up to 6 storeys.', ALTUS),
    buildCondo: input('Condominium, up to 12 storeys', 'Construction', '$/sq ft', 290, 5, 'Middle of 260 to 320.', ALTUS),
    buildTower: input('Condominium, 13 storeys and up', 'Construction', '$/sq ft', 315, 5, 'Middle of 300 to 330.', ALTUS),
    parkingUnder: input('Underground parking', 'Construction', '$/sq ft', 240, 5, 'Middle of 200 to 280. Applied to condominiums.', ALTUS),
    parkingSurface: input('Surface parking', 'Construction', '$/sq ft', 18.5, 0.5, 'Middle of 12 to 25. Applied to low-rise apartments.', ALTUS),

    roadLocal: input('Local street', 'Streets and services', '$/m', 3850, 50, 'Middle of 3,300 to 4,400 for an 8 m road.', ALTUS),
    roadCollector: input('Collector street', 'Streets and services', '$/m', 4150, 50, 'Middle of 3,400 to 4,900 for a 9 m road.', ALTUS),
    servicingHome: input('Lot servicing, houses', 'Streets and services', '$', 29100, 100, 'Per home. Middle of 24,800 to 33,400, published for row townhouses and applied to all houses.', ALTUS),
    servicingApartment: input('Site servicing, apartments', 'Streets and services', '$', 9000, 100, 'Per home.'),
    grading: input('Clearing and grading', 'Streets and services', '$/m²', 11, 0.5, 'Raised automatically on sloping sites.'),
    park: input('Park construction', 'Streets and services', '$/m²', 65, 5, 'Base park works.'),
    pond: input('Stormwater pond', 'Streets and services', '$/m²', 130, 5, 'Excavation, inlet and planting.'),

    soft: input('Design, permits and management', 'Fees and finance', '%', 11, 0.5, 'Share of construction and servicing.'),
    contingency: input('Contingency', 'Fees and finance', '%', 7, 0.5, 'Share of construction and servicing.'),
    interest: input('Loan interest', 'Fees and finance', '%', 6.5, 0.1, 'Annual rate on costs, half drawn on average, for up to 3 years.'),
    selling: input('Sales and marketing', 'Fees and finance', '%', 4.5, 0.1, 'Share of sales.'),
    targetMargin: input('Target margin', 'Fees and finance', '%', 15, 1, 'Used for the land value calculation.'),

    premium: input('New home premium', 'Sale prices', '%', 10, 1, 'Added to resale prices, because new homes usually sell for more.'),
    priceEstate: input('Luxury detached', 'Sale prices', '$', 2_050_000, 10000, 'No open source for this segment. Get a local appraisal.'),
    priceDetached: input('Detached house', 'Sale prices', '$', 799_655, 5000, 'Average single-family resale price, city wide.', OREB),
    priceSemi: input('Semi-detached', 'Sale prices', '$', 640_000, 5000, 'Set between the detached and townhouse figures.'),
    priceTown: input('Townhouse', 'Sale prices', '$', 533_200, 5000, 'Benchmark townhouse resale price, city wide.', OREB),
    priceLowrise: input('Low-rise apartment', 'Sale prices', '$', 371_800, 5000, 'Benchmark apartment resale price, city wide.', OREB),
    priceCondo: input('Condominium', 'Sale prices', '$', 371_800, 5000, 'Benchmark apartment resale price, city wide.', OREB),
    priceArea: input('Value of extra floor area', 'Sale prices', '$/sq ft', 230, 10, 'Applied when a house is larger or smaller than the standard size.'),

    rentShare: input('Homes kept as rentals', 'Rental', '%', 0, 5, 'The rest are sold.'),
    rentHouse: input('House and townhouse rent', 'Rental', '$/month', 2140, 20, 'Average for purpose-built townhouses with 3 or more bedrooms.', {
      ...CMHC, label: 'CMHC rental survey, October 2026, as cited by The Campbell-Maric Group',
      url: 'https://yourhomeinottawa.ca/journal/ottawa-rental-market-2026-rent-or-sell/',
    }),
    rentLowrise: input('Low-rise apartment rent', 'Rental', '$/month', 2040, 20, 'Average 2-bedroom, purpose built. New leases run higher.', CMHC),
    rentCondo: input('Condominium rent', 'Rental', '$/month', 2409, 20, 'Average 2-bedroom condominium.', CMHC),
    vacancy: input('Vacancy', 'Rental', '%', 3.8, 0.1, 'Purpose-built rentals, city wide.', CMHC),
    operating: input('Operating costs', 'Rental', '%', 34, 1, 'Share of rent collected.'),
    capRate: input('Capitalisation rate', 'Rental', '%', 4.75, 0.05, 'Converts net rental income to a building value.'),
  } satisfies Record<string, CostInput>;
}

export type InputKey = keyof ReturnType<typeof defaultInputs>;
export type Inputs = Record<InputKey, CostInput>;
