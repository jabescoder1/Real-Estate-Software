import { useMemo, useRef } from 'react';
import { FEATURED } from '../data/featured';
import { siteArea, siteFromGeoJson, siteProblem } from '../data/land';
import type { Analysis, Fact, Site } from '../domain/types';
import { intersect, offset, totalArea, union } from '../geo/polygon';
import { frameFor } from '../geo/projection';
import { RAMPS, terrainPicture, type TerrainView } from '../map/terrainImage';
import { analyseSite, clearLand, goTo, notify, propose, set, startDrawing, useStore, type Overlay } from '../state/store';
import { Section, Segmented, SourceLink, StatusKey, StatusMark } from './bits';
import { decimal, hectares, percent } from './format';

const ORIGIN: Record<Site['origin'], string> = {
  'city-record': 'City land record. Its outline comes from the City and is not a legal survey.',
  'zoning-area': 'Zoning area. It can hold many properties and is not a legal parcel.',
  drawn: 'Drawn by you. Drag a corner on the map to adjust it.',
  imported: 'Imported from your file.',
};

export function LandPanel({ onFinish }: { onFinish: () => void }) {
  const { site, candidate, tool, analysisState } = useStore();
  if (tool === 'draw') return <Drawing onFinish={onFinish} />;
  if (candidate) return <Candidate site={candidate} />;
  if (!site) return <Choose />;
  if (analysisState === 'working') return <Working site={site} />;
  if (analysisState === 'failed') return <Failed site={site} />;
  return <Report site={site} />;
}

function Choose() {
  const { recordsState, picking, records } = useStore();
  const file = useRef<HTMLInputElement>(null);
  const read = async (f: File | undefined) => {
    if (!f) return;
    try {
      const site = siteFromGeoJson(await f.text(), f.name);
      const problem = siteProblem(site.ring);
      if (problem) notify(problem, 'problem');
      else propose(site);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'This file could not be read.', 'problem');
    }
  };
  return (
    <>
      <header className="sheet-head">
        <h1>Choose land in Ottawa</h1>
        <p>Click a green area on the map, or draw your own boundary. Zoom in and click elsewhere to use a zoning area.</p>
      </header>
      <div className="actions">
        <button type="button" className="primary" onClick={startDrawing}>Draw a boundary</button>
        <button type="button" onClick={() => file.current?.click()}>Import GeoJSON</button>
        <input ref={file} type="file" accept=".json,.geojson,application/geo+json" hidden onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      <h2 className="rule">Start with an example</h2>
      <ul className="examples">
        {FEATURED.map(({ place, about, site }) => (
          <li key={site.id}>
            <button type="button" onClick={() => propose(site)}>
              <Outline site={site} />
              <span><strong>{place}</strong><small>{about}, {hectares(siteArea(site.ring))}</small></span>
            </button>
          </li>
        ))}
      </ul>
      <p className="note" aria-live="polite">
        {picking ? 'Looking up this spot…'
          : recordsState === 'loading' ? 'Loading City land records…'
          : recordsState === 'failed' ? 'City land records did not load. You can still draw a boundary.'
          : `${records.length} City land records are on the map. Ottawa does not publish legal property parcels, so ownership lines are not shown.`}
      </p>
    </>
  );
}

function Outline({ site }: { site: Site }) {
  const pts = site.ring.map(frameFor(site.ring).toLocal);
  const r = Math.max(...pts.flat().map(Math.abs)) * 1.12;
  return (
    <svg className="outline" viewBox={`${-r} ${-r} ${2 * r} ${2 * r}`} aria-hidden="true">
      <path d={`M${pts.map(([x, y]) => `${x} ${-y}`).join('L')}Z`} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Drawing({ onFinish }: { onFinish: () => void }) {
  const draft = useStore((s) => s.draft);
  return (
    <>
      <header className="sheet-head">
        <h1>Draw a boundary</h1>
        <p>Click each corner on the map. Click the first corner again, or press Enter, to finish.</p>
      </header>
      <dl className="figures">
        <div><dt>Corners</dt><dd>{draft.length}</dd></div>
        <div><dt>Area</dt><dd>{draft.length > 2 ? hectares(siteArea(draft)) : 'None yet'}</dd></div>
      </dl>
      <div className="actions">
        <button type="button" className="primary" disabled={draft.length < 3} onClick={onFinish}>Finish</button>
        <button type="button" disabled={!draft.length} onClick={() => set({ draft: draft.slice(0, -1) })}>Remove last corner</button>
        <button type="button" onClick={() => set({ tool: 'select', draft: [] })}>Cancel</button>
      </div>
    </>
  );
}

function Candidate({ site }: { site: Site }) {
  const problem = siteProblem(site.ring);
  return (
    <>
      <header className="sheet-head">
        <h1>{site.name}</h1>
        <p>{ORIGIN[site.origin]}</p>
      </header>
      <dl className="figures">
        <div><dt>Area</dt><dd>{hectares(siteArea(site.ring))}</dd></div>
        <div><dt>Corners</dt><dd>{site.ring.length}</dd></div>
      </dl>
      <Record site={site} />
      {problem && <p className="warning">{problem}</p>}
      <div className="actions">
        <button type="button" className="primary" disabled={!!problem} onClick={() => void analyseSite(site)}>Analyse this land</button>
        <button type="button" onClick={() => set({ candidate: null })}>Choose other land</button>
      </div>
    </>
  );
}

const Record = ({ site }: { site: Site }) =>
  site.record && Object.keys(site.record).length > 0 ? (
    <dl className="rows">
      {Object.entries(site.record).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      {site.source && <div><dt>Source</dt><dd><SourceLink source={site.source} /></dd></div>}
    </dl>
  ) : null;

function Working({ site }: { site: Site }) {
  const [done, total] = useStore((s) => s.progress);
  return (
    <>
      <header className="sheet-head">
        <h1>Reading the land</h1>
        <p>{site.name}, {hectares(siteArea(site.ring))}</p>
      </header>
      <progress value={done} max={total} aria-label="Analysis progress" />
      <p className="note" aria-live="polite">{done} of {total} public sources have answered.</p>
      <div className="actions"><button type="button" onClick={clearLand}>Cancel</button></div>
    </>
  );
}

const Failed = ({ site }: { site: Site }) => (
  <>
    <header className="sheet-head">
      <h1>No data came back</h1>
      <p>None of the public sources answered, so there is nothing to report. Check your connection and try again.</p>
    </header>
    <div className="actions">
      <button type="button" className="primary" onClick={() => void analyseSite(site)}>Try again</button>
      <button type="button" onClick={clearLand}>Choose other land</button>
    </div>
  </>
);

/** Land that no mapped limit covers. */
export function buildableArea(site: Site, analysis: Analysis, ignored: string[] = []): number {
  const poly = [site.ring.map(frameFor(site.ring).toLocal)];
  const limits = analysis.constraints.filter((c) => !ignored.includes(c.id)).flatMap((c) => c.polygons);
  return analysis.areaM2 - totalArea(intersect(offset(union(limits), 0), [poly]));
}

const OVERLAYS: { value: Overlay; label: string }[] = [
  { value: 'none', label: 'Limits' },
  { value: 'elevation', label: 'Elevation' },
  { value: 'slope', label: 'Slope' },
  { value: 'cover', label: 'Trees' },
];

function Report({ site }: { site: Site }) {
  const { analysis, overlay } = useStore();
  const free = useMemo(() => (analysis ? buildableArea(site, analysis) : 0), [site, analysis]);
  if (!analysis) return null;
  const all = analysis.facts.flatMap((g) => g.items);
  const issues = [...all.filter((f) => f.impact === 'severe'), ...all.filter((f) => f.impact === 'caution')].slice(0, 5);
  const strengths = all.filter((f) => f.impact === 'good').slice(0, 4);
  return (
    <>
      <header className="sheet-head">
        <h1>{site.name}</h1>
        <p>{ORIGIN[site.origin]}</p>
      </header>
      <dl className="figures">
        <div><dt>Area</dt><dd>{hectares(analysis.areaM2)}</dd></div>
        <div><dt>Free of mapped limits</dt><dd>{percent(free / analysis.areaM2)}</dd></div>
      </dl>
      <div className="land-bar" role="img" aria-label={`${percent(free / analysis.areaM2)} of the land is free of mapped limits`}>
        <i style={{ flexGrow: free }} /><i className="limited" style={{ flexGrow: Math.max(0, analysis.areaM2 - free) }} />
      </div>
      <Segmented label="Show on map" value={overlay} options={analysis.terrain ? OVERLAYS : OVERLAYS.slice(0, 1)} onChange={(v) => set({ overlay: v })} />
      <OverlayKey site={site} analysis={analysis} overlay={overlay} />
      <div className="actions stick">
        <button type="button" className="primary" onClick={() => goTo('design')}>Design a neighbourhood</button>
        <button type="button" onClick={clearLand}>Change land</button>
      </div>
      {issues.length > 0 && <Brief title="Needs attention" facts={issues} tone="bad" />}
      {strengths.length > 0 && <Brief title="In its favour" facts={strengths} tone="good" />}
      <h2 className="rule">Full report</h2>
      <StatusKey show={['verified', 'derived', 'unavailable']} />
      {analysis.facts.map(({ group, items }) => (
        <Section key={group} title={group} open={false} aside={`${items.length} facts`}>
          <ul className="facts">{items.map((f) => <FactRow key={f.id} fact={f} />)}</ul>
        </Section>
      ))}
      {analysis.constraints.length > 0 && (
        <Section title="Limits on building" open={false} aside={`${analysis.constraints.length} mapped`}>
          <ul className="facts">
            {analysis.constraints.map((c) => (
              <li key={c.id}>
                <StatusMark status={c.setback > 0 || c.kind === 'steep' ? 'estimate' : 'verified'} />
                <div><span className="fact-label">{c.label}</span><strong>{hectares(totalArea(c.polygons))} set aside</strong><small>{c.note}</small><SourceLink source={c.source} /></div>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {site.record && <Section title="Land record" open={false}><Record site={site} /></Section>}
      <p className="note">A screening report from public maps. It does not replace a survey, a planner or a geotechnical study.</p>
    </>
  );
}

const Brief = ({ title, facts, tone }: { title: string; facts: Fact[]; tone: 'good' | 'bad' }) => (
  <section className={`brief brief-${tone}`}>
    <h2>{title}</h2>
    <ul>{facts.map((f) => <li key={f.id}><span>{f.label}</span><strong>{f.value}</strong></li>)}</ul>
  </section>
);

const FactRow = ({ fact }: { fact: Fact }) => (
  <li>
    <StatusMark status={fact.status} />
    <div>
      <span className="fact-label">{fact.label}</span>
      <strong>{fact.value}</strong>
      {fact.detail && <small>{fact.detail}</small>}
      {fact.source && <SourceLink source={fact.source} />}
    </div>
  </li>
);

function OverlayKey({ site, analysis, overlay }: { site: Site; analysis: Analysis; overlay: Overlay }) {
  const range = useMemo(() => {
    if (overlay === 'none' || !analysis.terrain) return null;
    const frame = frameFor(site.ring);
    return terrainPicture(analysis.terrain, overlay, [site.ring.map(frame.toLocal)], frame);
  }, [site, analysis, overlay]);
  if (!range) {
    return (
      <p className="map-key">
        <i className="hatch" /> {analysis.constraints.length ? analysis.constraints.map((c) => c.label).join(', ') : 'No limits are mapped on this land.'}
      </p>
    );
  }
  const about = { elevation: 'Height above sea level', slope: 'Steepness of the ground', cover: 'Height of trees and structures' }[overlay as TerrainView];
  return (
    <div className="map-key ramp">
      <span>{about}, LiDAR</span>
      <i style={{ background: `linear-gradient(90deg, ${RAMPS[overlay as TerrainView].join(',')})` }} />
      <span className="ends"><b>{decimal(range.min)} {range.unit}</b><b>{decimal(range.max)} {range.unit}</b></span>
    </div>
  );
}
