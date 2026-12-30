import { useState } from 'react';
import { DC_CUT, DC_SCHEDULE, defaultInputs, type CostInput, type InputGroup, type InputKey } from '../data/costs';
import type { Line } from '../finance/proforma';
import { changeAssumptions, saveProposal, selectProforma, useStore } from '../state/store';
import { Section, SourceLink, StatusMark, Toggle } from './bits';
import { count, decimal, money, percent } from './format';

export function NumbersPanel() {
  const pf = useStore(selectProforma);
  const { analysis, assumptions, advanced, plan } = useStore();
  if (!pf || !analysis || !plan) return null;
  const target = assumptions.overrides.targetMargin ?? defaultInputs(analysis).targetMargin.value;
  return (
    <>
      <header className="sheet-head">
        <h1>{pf.profit >= 0 ? `${money(pf.profit)} profit` : `${money(-pf.profit)} loss`}</h1>
        <p>{verdict(pf.margin, target)} Every figure here is an estimate.</p>
      </header>
      <Balance cost={pf.totalCost} revenue={pf.revenue} />
      <dl className="figures three">
        <div><dt>Margin</dt><dd>{percent(pf.margin, 1)}</dd></div>
        <div><dt>Return on cost</dt><dd>{percent(pf.roi, 1)}</dd></div>
        <div><dt>Cost per home</dt><dd>{money(pf.costPerHome)}</dd></div>
      </dl>
      <Lines title="Costs" total={pf.totalCost} lines={pf.costs} />
      <Lines title="Revenue" total={pf.revenue} lines={pf.revenueLines} />
      <Section title="Land and rent">
        <dl className="rows">
          <div><dt>Land price that would leave a {decimal(target, 0)}% margin</dt><dd>{pf.residualLand > 0 ? money(pf.residualLand) : 'None. This plan cannot pay for land.'}</dd></div>
          <div><dt>Rent per year if every home were rented</dt><dd>{money(pf.rentalPotential)}</dd></div>
          {pf.rentalNet > 0 && <div><dt>Net rent per year from homes you keep</dt><dd>{money(pf.rentalNet)}</dd></div>}
          <div><dt>Assumed time to build and sell</dt><dd>{decimal(pf.years)} years</dd></div>
        </dl>
      </Section>
      <Inputs advanced={advanced} />
      <div className="actions"><button type="button" className="primary" onClick={saveProposal}>Save proposal</button></div>
      <p className="note">A concept budget before tax. It leaves out HST, off-site upgrades and site-specific studies. Check each input with a quantity surveyor and an appraiser before you rely on it.</p>
    </>
  );
}

const verdict = (margin: number, target: number) =>
  margin * 100 >= target ? `This plan meets the ${decimal(target, 0)}% target margin.`
    : margin >= 0 ? `This plan makes money but falls short of the ${decimal(target, 0)}% target margin.`
    : 'At these prices the plan costs more than it earns.';

/** Two bars on one scale. The gap between their ends is the profit or loss. */
function Balance({ cost, revenue }: { cost: number; revenue: number }) {
  const max = Math.max(cost, revenue);
  return (
    <div className="balance">
      {[['Cost', cost, 'cost'], ['Revenue', revenue, 'revenue']].map(([label, v, c]) => (
        <div key={label}><span>{label}</span><i className={String(c)} style={{ width: `${((v as number) / max) * 100}%` }} /><b>{money(v as number)}</b></div>
      ))}
    </div>
  );
}

function Lines({ title, total, lines }: { title: string; total: number; lines: Line[] }) {
  const max = Math.max(...lines.map((l) => l.amount), 1);
  return (
    <section>
      <h2 className="rule">{title}<b>{money(total)}</b></h2>
      <ul className="lines">
        {lines.map((l) => {
          const row = (
            <><span>{l.label}</span><b>{money(l.amount)}</b><em>{percent(l.amount / total)}</em><i style={{ width: `${(l.amount / max) * 100}%` }} /></>
          );
          return (
            <li key={l.id}>
              {l.children?.length ? (
                <details>
                  <summary className="line">{row}</summary>
                  <ul>{l.children.map((c) => <li key={c.id} className="line sub"><span>{c.label}</span><b>{money(c.amount)}</b><em>{percent(c.amount / total)}</em></li>)}</ul>
                </details>
              ) : <div className="line">{row}</div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const GROUPS: InputGroup[] = ['Land', 'Construction', 'Streets and services', 'Fees and finance', 'Sale prices', 'Rental'];
const SIMPLE: InputKey[] = ['landPerAcre', 'premium', 'contingency', 'rentShare'];

function Inputs({ advanced }: { advanced: boolean }) {
  const { analysis, assumptions } = useStore();
  const inputs = Object.entries(defaultInputs(analysis!)) as [InputKey, CostInput][];
  const changed = Object.keys(assumptions.overrides).length;
  const put = (key: InputKey, v: number | null) => {
    const overrides = { ...assumptions.overrides };
    if (v === null) delete overrides[key];
    else overrides[key] = v;
    changeAssumptions({ ...assumptions, overrides });
  };
  const field = ([key, i]: [InputKey, CostInput]) => <Input key={key} input={i} value={assumptions.overrides[key]} onChange={(v) => put(key, v)} />;
  return (
    <>
      <h2 className="rule">Assumptions{changed > 0 && <button type="button" className="link" onClick={() => changeAssumptions({ ...assumptions, overrides: {} })}>Reset {changed} changed</button>}</h2>
      <Toggle label="Apply the 54% development charge cut" checked={assumptions.dcCut} onChange={(dcCut) => changeAssumptions({ ...assumptions, dcCut })}
        detail={<>Reported as approved in July 2026. We could not confirm that it is in force, so it is off. <SourceLink source={DC_CUT} /></>} />
      {!advanced && (
        <>
          {inputs.filter(([k]) => SIMPLE.includes(k)).map(field)}
          <p className="note">Turn on Advanced to see and change all {inputs.length} inputs with their sources.</p>
        </>
      )}
      {advanced && GROUPS.map((g) => (
        <Section key={g} title={g} open={g === 'Land'}>
          {inputs.filter(([, i]) => i.group === g).map(field)}
          {g === 'Fees and finance' && <p className="input-note"><StatusMark status="verified" /> Development charges per home come from the <SourceLink source={DC_SCHEDULE} />.</p>}
        </Section>
      ))}
    </>
  );
}

function Input({ input, value, onChange }: { input: CostInput; value: number | undefined; onChange: (v: number | null) => void }) {
  const current = value ?? input.value;
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text === null) return;
    const n = Number(text.replace(/[^0-9.]/g, ''));
    setText(null);
    if (text.trim() && Number.isFinite(n) && n !== input.value) onChange(input.unit === '%' ? Math.min(100, n) : n);
    else onChange(null);
  };
  const [before, after] = input.unit === '%' || input.unit === 'years' ? ['', input.unit] : ['$', input.unit.slice(1)];
  return (
    <div className="input">
      <label>
        <span>{input.label}</span>
        <span className="box">
          {before}
          <input inputMode="decimal" value={text ?? (current >= 1000 ? count(current) : String(current))} onFocus={(e) => { setText(String(current)); const el = e.target; requestAnimationFrame(() => el.select()); }}
            onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
          {after}
        </span>
      </label>
      <p className="input-note">
        <StatusMark status={value === undefined && input.source ? 'verified' : 'estimate'} />
        <span>{value !== undefined ? <>Your figure. <button type="button" className="link" onClick={() => onChange(null)}>Use {input.unit === '%' ? `${input.value}%` : `$${input.value.toLocaleString('en-CA')}`}</button></>
          : <>{input.source ? 'Published. ' : 'Assumption. '}{input.note} {input.source && <SourceLink source={input.source} />}</>}</span>
      </p>
    </div>
  );
}
