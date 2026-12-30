import { useMemo } from 'react';
import { activeMix, condoStoreys, densityLabel, HOME_TYPES, HOMES, homeArea, lotWidth, setShare } from '../domain/housing';
import type { HomeType, Mix, Programme } from '../domain/types';
import { checkZoning } from '../domain/zoning';
import { anotherLayout, changeProgramme, goTo, saveProposal, set, useStore } from '../state/store';
import { Section, Segmented, Slider, Toggle } from './bits';
import { count, decimal, hectares, percent } from './format';
import { exportPlan } from './exportPlan';
import { Streetscape } from './Streetscape';

export function DesignPanel() {
  const { programme, plan, planState, planError, analysis, advanced, tool, seed } = useStore();
  const mix = activeMix(programme);
  const custom = programme.customMix;
  const checks = useMemo(() => (plan && analysis ? checkZoning(plan, analysis) : []), [plan, analysis]);
  if (!analysis) return null;
  const setMix = (t: HomeType, v: number) => changeProgramme({ customMix: setShare(custom ?? mix, t, v) });

  return (
    <>
      <header className="sheet-head tight">
        <h1>{custom ? 'Custom mix' : densityLabel(programme.density)}</h1>
        <p>{describe(mix)}</p>
      </header>
      <Streetscape mix={mix} />
      <div className={`density ${custom ? 'muted' : ''}`}>
        <input type="range" min={0} max={100} step={1} value={programme.density} aria-label="Density"
          aria-valuetext={`${densityLabel(programme.density)}, ${programme.density} of 100`}
          style={{ '--fill': `${programme.density}%` } as React.CSSProperties}
          onChange={(e) => changeProgramme({ density: Number(e.target.value), customMix: null })} />
        <div className="density-scale" aria-hidden="true"><span>Luxury homes</span><span>Houses</span><span>Townhouses</span><span>Condos</span></div>
      </div>
      {planState === 'failed' && <p className="warning">{planError}</p>}
      <MixBar mix={mix} />
      <div className="actions">
        <button type="button" className="primary" disabled={planState !== 'ready'} onClick={saveProposal}>Save proposal</button>
        <button type="button" disabled={planState === 'working'} onClick={anotherLayout} title={`Layout ${seed}`}>Try another layout</button>
      </div>
      <p className="note">{advanced
        ? 'Click a building or a street to edit it. Drag what you selected to move it.'
        : 'Click a building on the map to change it. Drag it to move it. Turn on Advanced to edit streets.'}</p>

      <Section title="Housing mix" open={!!custom} aside={custom ? 'Custom' : 'From density'}>
        {HOME_TYPES.map((t) => (
          <Slider key={t} label={HOMES[t].label} swatch={HOMES[t].colour} value={Math.round(mix[t] * 100)} min={0} max={100} step={1}
            format={(v) => `${v}%`} onChange={(v) => setMix(t, v / 100)} />
        ))}
        {custom && <button type="button" className="link" onClick={() => changeProgramme({ customMix: null })}>Follow the density slider again</button>}
      </Section>

      <Section title="Streets and parks" aside={`${percent(programme.parkShare)} park`}>
        <Segmented label="Street style" value={programme.streetStyle} onChange={(streetStyle) => changeProgramme({ streetStyle })}
          options={[{ value: 'auto', label: 'Best fit' }, { value: 'grid', label: 'Straight' }, { value: 'curved', label: 'Curved' }]} />
        <Slider label="Park land" value={programme.parkShare * 100} min={0} max={20} step={1} format={(v) => `${v}%`} onChange={(v) => changeProgramme({ parkShare: v / 100 })} />
        <Toggle label="Keep existing woodland" detail="Leaves tree stands over 5 m tall, found by LiDAR, out of the layout."
          checked={programme.keepWoodland} onChange={(keepWoodland) => changeProgramme({ keepWoodland })} />
        {advanced && (
          <>
            <Slider label="Local street width" value={programme.localRow} min={14} max={24} step={0.5} format={(v) => `${decimal(v)} m`}
              onChange={(localRow) => changeProgramme({ localRow })} reset={programme.localRow === 18 ? undefined : () => changeProgramme({ localRow: 18 })} />
            <button type="button" className={tool === 'add-road' ? 'on' : ''} disabled={planState !== 'ready'} onClick={() => set({ tool: tool === 'add-road' ? 'select' : 'add-road', selection: null })}>
              {tool === 'add-road' ? 'Click the map to place it, or press Esc' : 'Add a cross street'}
            </button>
          </>
        )}
      </Section>

      {advanced && <Sizes programme={programme} mix={mix} />}
      {advanced && analysis.constraints.length > 0 && (
        <Section title="Limits on building" open={false} aside={`${analysis.constraints.length - programme.ignored.length} applied`}>
          {analysis.constraints.map((c) => (
            <Toggle key={c.id} label={c.label} detail={programme.ignored.includes(c.id) ? 'Off. The plan may build here, which needs a study and approval.' : c.note}
              checked={!programme.ignored.includes(c.id)}
              onChange={(on) => changeProgramme({ ignored: on ? programme.ignored.filter((i) => i !== c.id) : [...programme.ignored, c.id] })} />
          ))}
        </Section>
      )}

      {plan && (
        <Section title="Zoning check" aside={checks.some((c) => c.result === 'fail') ? 'Needs approvals' : 'No conflict found'} open={advanced}>
          <ul className="checks">
            {checks.map((c) => (
              <li key={c.id} className={c.result}>
                <b>{c.result === 'pass' ? 'Meets' : c.result === 'fail' ? 'Conflict' : 'Unknown'}</b>
                <div><strong>{c.label}</strong><small>{c.detail}</small></div>
              </li>
            ))}
          </ul>
          <p className="note">A quick screen against By-law 2026-50, not a legal review.</p>
        </Section>
      )}

      {plan && advanced && (
        <Section title="Land use" open={false} aside={hectares(plan.metrics.siteArea)}>
          <dl className="rows">
            <Row label="Lots" value={hectares(plan.metrics.lotArea)} />
            <Row label="Streets" value={`${hectares(plan.metrics.roadArea)}, ${count(plan.metrics.roadLength)} m long`} />
            <Row label="Park" value={hectares(plan.metrics.parkArea)} />
            <Row label="Stormwater pond" value={hectares(plan.metrics.pondArea)} />
            <Row label="Other green space" value={hectares(plan.metrics.greenArea)} />
            <Row label="Steepest street" value={plan.metrics.maxGradePct === null ? 'No terrain data' : `${decimal(plan.metrics.maxGradePct)}%`} />
            <Row label="Layouts tested" value={count(plan.metrics.candidates)} />
          </dl>
          <button type="button" onClick={() => exportPlan()}>Export plan as GeoJSON</button>
        </Section>
      )}
      <div className="actions"><button type="button" disabled={!plan} onClick={() => goTo('numbers')}>See the numbers</button></div>
    </>
  );
}

const Row = ({ label, value }: { label: string; value: string }) => <div><dt>{label}</dt><dd>{value}</dd></div>;

function describe(mix: Mix): string {
  const top = HOME_TYPES.filter((t) => mix[t] >= 0.05).sort((a, b) => mix[b] - mix[a]).slice(0, 3).map((t) => HOMES[t].plural);
  const text = top.length > 1 ? `${top.slice(0, -1).join(', ')} and ${top[top.length - 1]}` : (top[0] ?? '');
  return text ? `${text[0].toUpperCase()}${text.slice(1)}` : 'No homes';
}

/** Counts of homes in the plan, with the same colours as the map. */
function MixBar({ mix }: { mix: Mix }) {
  const plan = useStore((s) => s.plan);
  const n = plan?.metrics.unitsByType;
  const shown = HOME_TYPES.filter((t) => (n ? n[t] > 0 : mix[t] > 0.005));
  return (
    <div className="mix">
      <div className="mix-bar" aria-hidden="true">
        {shown.map((t) => <i key={t} title={HOMES[t].label} style={{ background: HOMES[t].colour, flexGrow: n ? n[t] : mix[t] }} />)}
      </div>
      <ul>
        {shown.map((t) => (
          <li key={t}><i className="swatch" style={{ background: HOMES[t].colour }} />{HOMES[t].label}<b>{n ? count(n[t]) : percent(mix[t])}</b></li>
        ))}
      </ul>
    </div>
  );
}

const LOT_RANGE: Record<HomeType, [number, number]> = { estate: [18, 45], detached: [9, 18], semi: [7, 12], town: [5, 9], lowrise: [24, 50], condo: [45, 90] };
const AREA_RANGE: Record<HomeType, [number, number]> = { estate: [2600, 7000], detached: [1400, 3400], semi: [1200, 2600], town: [1000, 2400], lowrise: [450, 1300], condo: [400, 1300] };

function Sizes({ programme, mix }: { programme: Programme; mix: Mix }) {
  const without = (r: Partial<Record<HomeType, number>>, t: HomeType) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== t));
  return (
    <Section title="Lot and home sizes" open={false}>
      {HOME_TYPES.filter((t) => mix[t] > 0.005).map((t) => (
        <fieldset key={t}>
          <legend><i className="swatch" style={{ background: HOMES[t].colour }} />{HOMES[t].label}</legend>
          <Slider label="Lot width" value={lotWidth(programme, t)} min={LOT_RANGE[t][0]} max={LOT_RANGE[t][1]} step={0.1} format={(v) => `${decimal(v)} m`}
            onChange={(v) => changeProgramme({ lotWidth: { ...programme.lotWidth, [t]: v } })}
            reset={t in programme.lotWidth ? () => changeProgramme({ lotWidth: without(programme.lotWidth, t) }) : undefined} />
          <Slider label="Home size" value={homeArea(programme, t)} min={AREA_RANGE[t][0]} max={AREA_RANGE[t][1]} step={50} format={(v) => `${count(v)} sq ft`}
            onChange={(v) => changeProgramme({ homeArea: { ...programme.homeArea, [t]: v } })}
            reset={t in programme.homeArea ? () => changeProgramme({ homeArea: without(programme.homeArea, t) }) : undefined} />
          {t === 'condo' && (
            <Slider label="Storeys" value={condoStoreys(programme)} min={5} max={30} step={1} format={(v) => String(v)}
              onChange={(v) => changeProgramme({ condoStoreys: v })} reset={programme.condoStoreys === null ? undefined : () => changeProgramme({ condoStoreys: null })} />
          )}
        </fieldset>
      ))}
    </Section>
  );
}
