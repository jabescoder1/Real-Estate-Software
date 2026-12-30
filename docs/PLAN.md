# Groundplan: architecture and development plan

"Groundplan" is a working title. It lives in `src/ui/brand.ts` and `index.html`.

## What the prototype does

1. **Land.** Pick a published City of Ottawa land record, draw a boundary, or import a GeoJSON file.
2. **Analysis.** Read real terrain, canopy, water, flood, soil, servicing and zoning data for that land.
3. **Programme.** Set density with one slider, or set the housing mix directly.
4. **Plan.** Search many street and lot layouts, keep the best one, then edit it.
5. **Proforma.** Cost, revenue, profit and return, recalculated on every change.
6. **Compare.** Save proposals for the same land and read them side by side.

## Principles

- **No invented facts.** Every site fact is a `Fact` with a status: `verified` (read from a named
  source), `derived` (calculated from verified data), `estimate` (our assumption) or `unavailable`.
  A failed request shows as unavailable. It never falls back to a made-up value.
- **The domain code does not know about React or the map.** `geo`, `generate` and `finance` are plain
  functions with tests. The interface can change without touching them.
- **A plan is data.** A plan is its `Skeleton` (street geometry) plus lots, buildings, parks and roads in
  local metres. Editing, saving, undo, 2D, 3D and finance all read that one structure.

## Layout of the code

| Folder | Responsibility |
| --- | --- |
| `src/geo` | Local metric projection, polygon maths, ArcGIS REST client, LiDAR reader |
| `src/data` | Data source catalogue, land analysis, published cost and price inputs |
| `src/domain` | Shared types, housing catalogue, density curve, zoning rules |
| `src/generate` | Layout generator: skeleton, evaluation, search, detailing, edits |
| `src/finance` | Proforma |
| `src/state` | Application store, undo, saved proposals (IndexedDB) |
| `src/map` | MapLibre map, base style, plan layers, drawing and editing tools |
| `src/ui` | Panels and controls |

There is no server yet. Public data services allow browser access, so the prototype runs as static files.

## How layouts are generated

This is a constraint-based optimiser, not a language model.

1. Subtract water, wetlands, flood plain and their setbacks from the site.
2. For many combinations of street angle, curvature, offset and block length, lay out a street skeleton.
3. Fill each block with lots that match the requested mix. Reject lots that have no street frontage,
   cross a constraint, or cannot hold their building.
4. Score every candidate on homes, street length per home, street grade, park quality and wasted land.
5. Detail the winner: park, stormwater pond, sidewalks, driveways, trees.

## Stages

| Stage | Scope | State |
| --- | --- | --- |
| 1 | Map, land selection, analysis, density, 2D layouts, proforma, editing, comparison, 3D massing | This prototype |
| 2 | Full 3D walkthrough: detailed houses, road markings, vehicles, people, landscaping | Next |
| 3 | Plain-language briefs using a language model on top of the optimiser | Needs a server and an API key |
| 4 | Accounts, shared projects, PDF reports | Needs a server and a database |
| 5 | Legal parcels, sold prices, local cost data | Needs data licences |

## Known limits

- **Legal parcels are not open data in Ottawa.** The City's parcel service requires a token, and Teranet
  licenses ownership parcels. The app offers open City land records instead, and accepts imported boundaries.
- Layouts are concept level. They are not a draft plan of subdivision and are not engineered.
- Land price, luxury home prices, and several servicing rates have no open source. They are labelled
  as assumptions and can be edited.
