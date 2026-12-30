import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';
import { AERIAL } from '../data/sources';

/** Map colours. The base stays quiet so that the plan is the strongest thing on screen. */
export const PAPER = '#eceeea';
export const INK = '#1b2224';
/** Red, as on a property plan. Only the site boundary uses it. */
export const FLAG = '#c9331e';

const FONT = ['Noto Sans Regular'];
const FONT_ITALIC = ['Noto Sans Italic'];

const byZoom = (...stops: number[]): ExpressionSpecification =>
  ['interpolate', ['exponential', 1.6], ['zoom'], ...stops] as unknown as ExpressionSpecification;

const road = (id: string, classes: string[], minzoom: number, width: ExpressionSpecification, casing: ExpressionSpecification): LayerSpecification[] =>
  (['casing', 'fill'] as const).map((part) => ({
    id: `${id}-${part}`,
    type: 'line',
    source: 'base',
    'source-layer': 'transportation',
    minzoom,
    filter: ['match', ['get', 'class'], classes, true, false],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': part === 'casing' ? '#bcc4ba' : '#ffffff', 'line-width': part === 'casing' ? casing : width },
  }));

const baseLayers: LayerSpecification[] = [
  {
    id: 'landcover',
    type: 'fill',
    source: 'base',
    'source-layer': 'landcover',
    paint: {
      'fill-color': ['match', ['get', 'class'], 'wood', '#d5decf', 'wetland', '#d6e0dc', 'farmland', '#e8ebe2', 'grass', '#dfe6d8', '#e4e8df'],
      'fill-opacity': 0.9,
    },
  },
  { id: 'park', type: 'fill', source: 'base', 'source-layer': 'park', paint: { 'fill-color': '#d9e3d1', 'fill-opacity': 0.6 } },
  { id: 'water', type: 'fill', source: 'base', 'source-layer': 'water', paint: { 'fill-color': '#bccfd6' } },
  { id: 'waterway', type: 'line', source: 'base', 'source-layer': 'waterway', minzoom: 11, paint: { 'line-color': '#bccfd6', 'line-width': byZoom(11, 0.6, 18, 5) } },
  {
    id: 'building',
    type: 'fill',
    source: 'base',
    'source-layer': 'building',
    minzoom: 13.5,
    paint: { 'fill-color': '#d9dcd6', 'fill-outline-color': '#c6cbc3' },
  },
  ...road('road-small', ['minor', 'service', 'track'], 12.5, byZoom(12.5, 0.5, 15, 2, 18, 12), byZoom(12.5, 1, 15, 3.2, 18, 14)),
  ...road('road-medium', ['secondary', 'tertiary'], 9.5, byZoom(9.5, 0.6, 14, 3.4, 18, 17), byZoom(9.5, 1.2, 14, 4.8, 18, 19)),
  ...road('road-large', ['motorway', 'trunk', 'primary'], 6, byZoom(6, 0.6, 12, 2.6, 18, 22), byZoom(6, 1.4, 12, 4, 18, 25)),
  {
    id: 'rail',
    type: 'line',
    source: 'base',
    'source-layer': 'transportation',
    minzoom: 12,
    filter: ['==', ['get', 'class'], 'rail'],
    paint: { 'line-color': '#b7bdb5', 'line-width': 1, 'line-dasharray': [4, 3] },
  },
  {
    id: 'boundary',
    type: 'line',
    source: 'base',
    'source-layer': 'boundary',
    filter: ['<=', ['get', 'admin_level'], 4],
    paint: { 'line-color': '#a9b0a7', 'line-width': 1, 'line-dasharray': [6, 3] },
  },
];

const NAME: ExpressionSpecification = ['coalesce', ['get', 'name:en'], ['get', 'name']];
const halo = { 'text-halo-color': '#f3f5f1', 'text-halo-width': 1.4 };

/** Drawn over the plan so that streets and places stay readable. */
const labelLayers: LayerSpecification[] = [
  {
    id: 'label-water',
    type: 'symbol',
    source: 'base',
    'source-layer': 'water_name',
    layout: { 'text-field': NAME, 'text-font': FONT_ITALIC, 'text-size': 12 },
    paint: { 'text-color': '#5f7f8b', ...halo },
  },
  {
    id: 'label-road',
    type: 'symbol',
    source: 'base',
    'source-layer': 'transportation_name',
    minzoom: 13,
    layout: { 'symbol-placement': 'line', 'text-field': NAME, 'text-font': FONT, 'text-size': byZoom(13, 10, 18, 13), 'symbol-spacing': 320 },
    paint: { 'text-color': '#66706a', ...halo },
  },
  {
    id: 'label-place',
    type: 'symbol',
    source: 'base',
    'source-layer': 'place',
    maxzoom: 15.5,
    filter: ['match', ['get', 'class'], ['city', 'town', 'village', 'suburb', 'neighbourhood', 'hamlet'], true, false],
    layout: {
      'text-field': NAME,
      'text-font': FONT,
      'text-size': ['match', ['get', 'class'], 'city', 18, 'town', 14, 'village', 13, 'suburb', 12.5, 11],
      'text-max-width': 8,
      'symbol-sort-key': ['get', 'rank'],
    },
    paint: { 'text-color': '#3f4a45', ...halo },
  },
];

export const LABEL_LAYERS = labelLayers.map((l) => l.id);
/** First label layer: everything the app draws goes under it. */
export const BEFORE_LABELS = labelLayers[0].id;

/** The City's tile grid starts at web mercator zoom 9, so levels are shifted by nine. */
export const CITY_ZOOM_OFFSET = 9;

export const mapStyle: StyleSpecification = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    base: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
    aerial: {
      type: 'raster',
      tiles: [`ottawa://${AERIAL.replace('https://', '')}/{z}/{y}/{x}`],
      tileSize: 256,
      minzoom: 9,
      maxzoom: 21,
      bounds: [-76.4, 44.94, -75.2, 45.56],
      attribution: 'Aerial 2022 © City of Ottawa',
    },
  },
  light: { anchor: 'map', position: [1.3, 215, 42], color: '#ffffff', intensity: 0.28 },
  sky: { 'sky-color': '#c9d8dd', 'horizon-color': '#eef1ee', 'fog-color': '#eceeea', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.7, 'fog-ground-blend': 0.85 },
  layers: [
    { id: 'paper', type: 'background', paint: { 'background-color': PAPER } },
    ...baseLayers,
    { id: 'aerial', type: 'raster', source: 'aerial', layout: { visibility: 'none' }, paint: { 'raster-saturation': -0.15 } },
    ...labelLayers,
  ],
};
