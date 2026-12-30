import type { Source } from '../domain/types';

/** Catalogue of the public data the app reads. Checked against the live services on 2026-12-30. */

const CITY = 'https://maps.ottawa.ca/arcgis/rest/services';

export interface Layer {
  url: string;
  fields: string[];
  source: Source;
  where?: string;
  /** Search distance around the site in metres. */
  margin: number;
  tolerance: number;
  geometry: boolean;
  /** Ask only for the area under the middle of the site, for layers that split the whole city. */
  middle: boolean;
}

const layer = (
  path: string,
  label: string,
  fields: string[],
  o: Partial<Pick<Layer, 'margin' | 'tolerance' | 'geometry' | 'where' | 'middle'>> & { edition?: string } = {},
): Layer => ({
  url: `${CITY}/${path}`,
  fields,
  source: { label, url: `${CITY}/${path}`, edition: o.edition },
  where: o.where,
  margin: o.margin ?? 0,
  tolerance: o.tolerance ?? 1,
  geometry: o.geometry ?? true,
  middle: o.middle ?? false,
});

export const LAYERS = {
  zoning: layer('Zoning_Bylaw_2026_50/MapServer/5', 'City of Ottawa, Zoning By-law 2026-50', [
    'ZN_CODE2',
    'ZNAME_EN',
    'URL_EN',
  ]),
  appeals: layer('Zoning_Bylaw_2026_50/MapServer/7', 'City of Ottawa, zoning under appeal', [
    'TITLE_EN',
    'OLT',
  ]),
  floodOverlay: layer('Zoning_Bylaw_2026_50/MapServer/1', 'City of Ottawa, flood plain overlay', ['LABEL']),
  flood100: layer('SurfaceWater/MapServer/28', 'City of Ottawa, 1 in 100 year flood extent', ['WATERCOURSE']),
  watercourses: layer(
    'SurfaceWater/MapServer/14',
    'City of Ottawa, watercourses',
    ['WATERCOURSE_TYPE', 'PERMANENCY', 'LABEL_WATERCOURSE'],
    { margin: 40 },
  ),
  waterbodies: layer('SurfaceWater/MapServer/6', 'City of Ottawa, water bodies', ['WATERBODY_TYPE'], {
    margin: 40,
  }),
  wetlandsSignificant: layer(
    'SurfaceWater/MapServer/23',
    'City of Ottawa, provincially significant wetlands',
    ['EVALUATED_WETLAND_NAME'],
    { margin: 120 },
  ),
  wetlandsOther: layer(
    'SurfaceWater/MapServer/22',
    'City of Ottawa, other evaluated wetlands',
    ['EVALUATED_WETLAND_NAME'],
    { margin: 40 },
  ),
  landCover: layer('Planning/MapServer/285', 'City of Ottawa, land cover', ['LABEL'], {
    // The road network is one 4 MB polygon and says nothing about the site.
    where: "CLASSDESC<>'Transportation'",
    tolerance: 3,
    edition: '2020',
  }),
  regulation: layer('Planning/MapServer/84', 'City of Ottawa, conservation authority regulation limits', [
    'CONSERVATION_AUTHORITY',
  ], { tolerance: 3 }),
  transect: layer('Planning/MapServer/279', 'City of Ottawa, transect policy areas', ['TRANSECT_EN'], {
    geometry: false,
    middle: true,
  }),
  urbanBoundary: layer('Planning/MapServer/167', 'City of Ottawa, urban boundary', ['DESIGN_EN'], {
    geometry: false,
  }),
  unstable: layer('OfficialPlan/MapServer/47', 'Official Plan Schedule C15, unstable slopes', ['DESIGN_EN'], {
    tolerance: 3,
  }),
  organic: layer('OfficialPlan/MapServer/49', 'Official Plan Schedule C15, organic soils', ['DESIGN_EN'], {
    tolerance: 5,
  }),
  designation: layer('OfficialPlan/MapServer/59', 'Official Plan, urban designations', ['DESIGN_EN'], {
    tolerance: 5,
  }),
  geology: layer(
    'Geoscience/MapServer/28',
    'Geological Survey of Canada, surficial geology (OF5311)',
    ['DEPOS_BED', 'DESCRIPT'],
    { tolerance: 8, edition: '2008' },
  ),
  drift: layer(
    'Geoscience/MapServer/8',
    'Geological Survey of Canada, depth to bedrock (OF5311)',
    ['DRIFT'],
    { geometry: false, edition: '2008' },
  ),
  roads: layer('Streets/MapServer/3', 'City of Ottawa, road centrelines', ['ROAD_NAME_FULL', 'SUBCLASS'], {
    margin: 250,
  }),
  sanitary: layer(
    'WaterandWastewaterInfrastructure/MapServer/8',
    'City of Ottawa, sanitary sewers',
    ['WIDTH'],
    { margin: 1000, tolerance: 5 },
  ),
  water: layer(
    'WaterandWastewaterInfrastructure/MapServer/35',
    'City of Ottawa, water mains',
    ['INTERNAL_DIAMETER'],
    { margin: 1000, tolerance: 5 },
  ),
  transit: layer('TransitServices/MapServer/0', 'City of Ottawa, transit stations', ['NAME'], { margin: 5000 }),
  schools: layer('Schools/MapServer/1', 'City of Ottawa, schools', ['NAME', 'CATEGORY'], { margin: 2500 }),
  parks: layer('Parks_Inventory/MapServer/24', 'City of Ottawa, parks and greenspace', ['NAME'], {
    margin: 800,
    tolerance: 5,
  }),
  buildings: layer('TopographicMapping/MapServer/3', 'City of Ottawa, building footprints', ['OBJECTID']),
  dcArea: layer('DevelopmentCharges/MapServer/2', 'City of Ottawa, development charge areas', ['NAME', 'AREA_NO'], {
    geometry: false,
    middle: true,
  }),
} satisfies Record<string, Layer>;

export type LayerKey = keyof typeof LAYERS;

/** Published City land records that can be picked directly on the map. */
export const LAND_RECORDS = {
  rural: layer('Planning/MapServer/19', 'City of Ottawa, Rural Residential Land Survey', [
    'OBJECTID',
    'DEV_STATUS_EN',
    'VILLAGE',
    'UNIT_TYPE',
    'UNIT_POTEN',
    'DEV_AREA',
  ], { edition: '2018 to 2020 update', tolerance: 2 }),
  expansion: layer('OfficialPlan/MapServer/52', 'Official Plan Schedule C17, urban expansion areas', [
    'OBJECTID',
    'DESIGN_EN',
  ], { tolerance: 2 }),
};

export const LIDAR: Source = {
  label: 'Natural Resources Canada, HRDEM LiDAR mosaic',
  url: 'https://open.canada.ca/data/dataset/0fe65119-e96e-4a57-8bfe-9d9245fba06b',
  edition: '1 m',
};

export const GEOCODER = `${CITY}/compositeLocator/GeocodeServer/findAddressCandidates`;
export const AERIAL = `${CITY}/Basemap_Imagery_2022/MapServer/tile`;
