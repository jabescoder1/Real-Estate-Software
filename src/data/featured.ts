import type { Site } from '../domain/types';
import { LAND_RECORDS } from './sources';

/** City land records that make good first examples. Outlines were read from the City on 2026-12-30. */
export const FEATURED: { place: string; about: string; site: Site }[] = [
  {
    place: 'Navan',
    about: 'Open field, rural land record',
    site: {
      id: 'rural-125',
      name: 'Navan, land record 125',
      origin: 'city-record',
      ring: [
        [-75.433814, 45.424978], [-75.430515, 45.425878], [-75.430089, 45.425874], [-75.429581, 45.425719], [-75.427233, 45.421405], [-75.427789, 45.42129], [-75.427583, 45.420898], [-75.428439, 45.420696], [-75.428563, 45.420937], [-75.42912, 45.420792], [-75.428997, 45.420521], [-75.431052, 45.42],
      ],
      record: { 'Land record': 'Rural Residential Land Survey' },
      source: LAND_RECORDS.rural.source,
    },
  },
  {
    place: 'Orléans',
    about: 'Wooded, urban expansion area',
    site: {
      id: 'expansion-10',
      name: 'Orléans urban expansion area',
      origin: 'city-record',
      ring: [
        [-75.457208, 45.504766], [-75.456066, 45.503027], [-75.456925, 45.502676],
        [-75.458605, 45.502408], [-75.461313, 45.506478], [-75.458901, 45.507283],
      ],
      record: { 'Land record': 'Official Plan Schedule C17' },
      source: LAND_RECORDS.expansion.source,
    },
  },
  {
    place: 'Leitrim',
    about: 'Urban expansion area',
    site: {
      id: 'expansion-15',
      name: 'Leitrim urban expansion area',
      origin: 'city-record',
      ring: [
        [-75.590797, 45.304571], [-75.593853, 45.303326], [-75.595209, 45.304854],
        [-75.586676, 45.308336], [-75.585701, 45.306648],
      ],
      record: { 'Land record': 'Official Plan Schedule C17' },
      source: LAND_RECORDS.expansion.source,
    },
  },
];
