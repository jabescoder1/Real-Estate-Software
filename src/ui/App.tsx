import { useEffect, useRef } from 'react';
import { loadRecords } from '../data/land';
import { MapController } from '../map/controller';
import { redo, selectProforma, set, undo, useStore } from '../state/store';
import { Segmented } from './bits';
import { Compare } from './Compare';
import { DesignPanel } from './DesignPanel';
import { count, decimal, money, percent } from './format';
import { Inspector } from './Inspector';
import { LandPanel } from './LandPanel';
import { NumbersPanel } from './NumbersPanel';
import { TopBar } from './TopBar';

export function App({ onHome }: { onHome: () => void }) {
  const holder = useRef<HTMLDivElement>(null);
  const map = useRef<MapController | null>(null);
  const sheet = useRef<HTMLElement>(null);
  const { stage, analysis, site, candidate } = useStore();

  useEffect(() => {
    const controller = new MapController(holder.current!);
    map.current = controller;
    if (useStore.getState().recordsState !== 'ready') loadRecords().then(
      (records) => set({ records, recordsState: 'ready' }),
      () => set({ recordsState: 'failed' }),
    );
    return () => controller.destroy();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && (e.target as HTMLInputElement).type !== 'range';
      if (typing) return;
      const s = useStore.getState();
      if (e.key === 'Escape') set({ tool: 'select', draft: [], selection: null });
      else if (e.key === 'Enter' && s.tool === 'draw' && !(e.target instanceof HTMLButtonElement)) map.current?.finishDrawing();
      else if (e.key === 'Backspace' && s.tool === 'draw') set({ draft: s.draft.slice(0, -1) });
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => { sheet.current?.scrollTo(0, 0); }, [stage, site, candidate?.id]);

  return (
    <div className={`app stage-${stage}`}>
      <div ref={holder} className="map" aria-label="Map of Ottawa" />
      <TopBar onHome={onHome} onPlace={(at) => { if (stage !== 'land') return; map.current?.flyTo(at); }} />
      {stage !== 'compare' && (
        <section ref={sheet} className="sheet" aria-label={stage}>
          {stage === 'land' && <LandPanel onFinish={() => map.current?.finishDrawing()} />}
          {stage === 'design' && <DesignPanel />}
          {stage === 'numbers' && <NumbersPanel />}
        </section>
      )}
      {stage === 'compare' && analysis && <Compare analysis={analysis} />}
      {stage !== 'compare' && <MapTools onFit={() => site && map.current?.fit(site.ring)} />}
      <Inspector />
      {(stage === 'design' || stage === 'numbers') && <TitleBlock />}
      <Toast />
    </div>
  );
}

function MapTools({ onFit }: { onFit: () => void }) {
  const { basemap, view3d, stage, site, past, future, plan } = useStore();
  return (
    <div className="map-tools">
      {stage === 'design' && (
        <div className="segmented">
          <button type="button" disabled={!past.length} onClick={undo}>Undo</button>
          <button type="button" disabled={!future.length} onClick={redo}>Redo</button>
        </div>
      )}
      {site && <div className="segmented"><button type="button" onClick={onFit}>Fit site</button></div>}
      <Segmented label="Base map" value={basemap} options={[{ value: 'map', label: 'Map' }, { value: 'aerial', label: 'Aerial' }]} onChange={(v) => set({ basemap: v })} />
      {stage !== 'land' && plan && (
        <Segmented label="View" value={view3d ? '3d' : '2d'} options={[{ value: '2d', label: '2D' }, { value: '3d', label: '3D' }]} onChange={(v) => set({ view3d: v === '3d' })} />
      )}
    </div>
  );
}

/** Live results, laid out like the title block of a drawing. */
function TitleBlock() {
  const pf = useStore(selectProforma);
  const { plan, planState } = useStore();
  if (!plan || !pf) return planState === 'working' ? <div className="title-block"><p>Testing street layouts…</p></div> : null;
  const cells: [string, string, string?][] = [
    ['Homes', count(plan.metrics.units)],
    ['Homes per hectare', decimal(plan.metrics.unitsPerHa)],
    ['Total cost', money(pf.totalCost)],
    ['Revenue', money(pf.revenue)],
    [pf.profit < 0 ? 'Loss' : 'Profit', money(Math.abs(pf.profit)), pf.profit < 0 ? 'loss' : 'gain'],
    ['Margin', percent(pf.margin, 1), pf.profit < 0 ? 'loss' : 'gain'],
  ];
  return (
    <dl className={`title-block ${planState === 'working' ? 'working' : ''}`} aria-busy={planState === 'working'}>
      {cells.map(([label, value, tone]) => <div key={label} className={tone}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

function Toast() {
  const toast = useStore((s) => s.toast);
  return (
    <div className="toast-area" role="status">
      {toast && <div className={`toast ${toast.tone}`}>{toast.text}{toast.undo && <button type="button" className="link" onClick={undo}>Undo</button>}</div>}
    </div>
  );
}
