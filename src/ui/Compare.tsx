import { useMemo } from 'react';
import { HOME_TYPES, HOMES } from '../domain/housing';
import type { Analysis, Proposal } from '../domain/types';
import { calculate, type Proforma } from '../finance/proforma';
import { deleteProposal, goTo, openProposal, renameProposal, useStore } from '../state/store';
import { count, decimal, hectares, money, percent } from './format';
import { MiniPlan } from './MiniPlan';

interface Column { p: Proposal; f: Proforma }
interface Measure { label: string; value: (c: Column) => number; show: (v: number) => string; best?: 'high' | 'low' }

const MEASURES: { group: string; rows: Measure[] }[] = [
  {
    group: 'Money',
    rows: [
      { label: 'Profit', value: (c) => c.f.profit, show: money, best: 'high' },
      { label: 'Margin on revenue', value: (c) => c.f.margin, show: (v) => percent(v, 1), best: 'high' },
      { label: 'Return on cost', value: (c) => c.f.roi, show: (v) => percent(v, 1), best: 'high' },
      { label: 'Total cost', value: (c) => c.f.totalCost, show: money },
      { label: 'Revenue', value: (c) => c.f.revenue, show: money },
      { label: 'Cost per home', value: (c) => c.f.costPerHome, show: money, best: 'low' },
      { label: 'Rent per year if all rented', value: (c) => c.f.rentalPotential, show: money },
    ],
  },
  {
    group: 'Design',
    rows: [
      { label: 'Homes', value: (c) => c.p.plan.metrics.units, show: count },
      { label: 'Homes per hectare', value: (c) => c.p.plan.metrics.unitsPerHa, show: (v) => decimal(v) },
      { label: 'Park', value: (c) => c.p.plan.metrics.parkArea, show: hectares },
      { label: 'Street length', value: (c) => c.p.plan.metrics.roadLength, show: (v) => `${count(v)} m` },
      { label: 'Street per home', value: (c) => c.p.plan.metrics.roadLength / Math.max(1, c.p.plan.metrics.units), show: (v) => `${decimal(v)} m`, best: 'low' },
    ],
  },
];

export function Compare({ analysis }: { analysis: Analysis }) {
  const { proposals, site } = useStore();
  const columns = useMemo(() => proposals.map((p) => ({ p, f: calculate(p.plan, p.programme, analysis, p.finance) })), [proposals, analysis]);
  if (columns.length === 0) {
    return (
      <main className="compare empty">
        <h1>No saved proposals yet</h1>
        <p>Save a proposal in Design, change the density or the mix, then save another. They will line up here for {site?.name}.</p>
        <button type="button" className="primary" onClick={() => goTo('design')}>Back to design</button>
      </main>
    );
  }
  return (
    <main className="compare">
      <header><h1>Compare proposals</h1><p>{site?.name}. Money figures are estimates. A dot marks the best value in a row.</p></header>
      <div className="compare-scroll">
        <table>
          <thead>
            <tr>
              <td />
              {columns.map(({ p }) => (
                <th key={p.id} scope="col">
                  <MiniPlan plan={p.plan} label={`Plan of ${p.name}`} />
                  <input defaultValue={p.name} aria-label="Proposal name" maxLength={40} onBlur={(e) => e.target.value !== p.name && void renameProposal(p.id, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
                  <div className="mix-bar" aria-hidden="true">
                    {HOME_TYPES.filter((t) => p.plan.metrics.unitsByType[t]).map((t) => <i key={t} title={`${HOMES[t].label}: ${p.plan.metrics.unitsByType[t]}`} style={{ background: HOMES[t].colour, flexGrow: p.plan.metrics.unitsByType[t] }} />)}
                  </div>
                  <div className="actions">
                    <button type="button" onClick={() => openProposal(p)}>Open</button>
                    <button type="button" className="link" onClick={() => void deleteProposal(p.id)}>Delete</button>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          {MEASURES.map(({ group, rows }) => (
            <tbody key={group}>
              <tr className="group"><th scope="rowgroup">{group}</th>{columns.map(({ p }) => <td key={p.id} />)}</tr>
              {rows.map((m) => {
                const values = columns.map(m.value);
                const best = m.best && columns.length > 1 ? (m.best === 'high' ? Math.max(...values) : Math.min(...values)) : null;
                return (
                  <tr key={m.label}>
                    <th scope="row">{m.label}</th>
                    {columns.map((c, i) => <td key={c.p.id} className={values[i] === best ? 'best' : ''}>{m.show(values[i])}{values[i] === best && <span className="sr">, best</span>}</td>)}
                  </tr>
                );
              })}
            </tbody>
          ))}
          <tbody>
            <tr className="group"><th scope="rowgroup">Homes by type</th>{columns.map(({ p }) => <td key={p.id} />)}</tr>
            {HOME_TYPES.filter((t) => columns.some((c) => c.p.plan.metrics.unitsByType[t])).map((t) => (
              <tr key={t}><th scope="row"><i className="swatch" style={{ background: HOMES[t].colour }} />{HOMES[t].label}</th>{columns.map((c) => <td key={c.p.id}>{c.p.plan.metrics.unitsByType[t] ? count(c.p.plan.metrics.unitsByType[t]) : 'None'}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
