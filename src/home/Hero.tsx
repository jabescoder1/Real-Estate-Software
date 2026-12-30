import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { DEFAULT_PROGRAMME, densityLabel } from '../domain/housing';
import type { Analysis, Plan, Programme, Site } from '../domain/types';
import { calculate, DEFAULT_ASSUMPTIONS } from '../finance/proforma';
import { Planner } from '../generate/planner';
import { count, money } from '../ui/format';
import { HeroScene } from './HeroScene';
import sample from './sample.json';

const { site, analysis } = sample as unknown as { site: Site; analysis: Analysis };

export function Hero({ onStart }: { onStart: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<HeroScene | null>(null);
  const planner = useRef<Planner | null>(null);
  const [density, setDensity] = useState(38);
  const [result, setResult] = useState<{ plan: Plan; programme: Programme } | null>(null);
  const [flat, setFlat] = useState(false);

  useEffect(() => {
    try {
      scene.current = new HeroScene(canvas.current!, analysis.roads);
    } catch {
      setFlat(true); // No WebGL on this device. The page works without the model.
    }
    planner.current = new Planner(site.ring, analysis);
    return () => {
      scene.current?.dispose();
      planner.current?.stop();
    };
  }, []);

  const streets = useRef<Plan['skeleton'] | undefined>(undefined);
  useEffect(() => {
    const programme = { ...DEFAULT_PROGRAMME, density };
    const show = (plan: Plan) => {
      streets.current = plan.skeleton;
      setResult({ plan, programme });
      scene.current?.setPlan(plan);
    };
    const p = planner.current!;
    if (streets.current) p.preview(programme, streets.current).then(show, () => {});
    const timer = setTimeout(() => p.search(programme, 1, streets.current).then(show, () => {}), streets.current ? 350 : 0);
    return () => clearTimeout(timer);
  }, [density]);

  const budget = useMemo(() => result && calculate(result.plan, result.programme, analysis, DEFAULT_ASSUMPTIONS), [result]);
  return (
    <section className="hero">
      <canvas ref={canvas} hidden={flat} aria-label="3D model of a sample neighbourhood near Navan. Drag to look around." />
      <div className="hero-text">
        <h1>See what Ottawa land could become</h1>
        <div>
          <p>Choose a site, decide how dense it should be, and watch the neighbourhood and its budget take shape.</p>
          <button type="button" className="cta" onClick={onStart}>Choose your land</button>
        </div>
      </div>
      <div className="hero-bar">
        <label>
          <span>Density <b>{densityLabel(density)}</b></span>
          <input type="range" min={0} max={100} value={density} style={{ '--fill': `${density}%` } as CSSProperties} onChange={(e) => setDensity(Number(e.target.value))} aria-valuetext={densityLabel(density)} />
          <span className="ends"><i>Luxury homes</i><i>Condominiums</i></span>
        </label>
        <dl>
          <div><dt>Homes</dt><dd>{result ? count(result.plan.metrics.units) : '…'}</dd></div>
          <div><dt>Estimated cost</dt><dd>{budget ? money(budget.totalCost) : '…'}</dd></div>
          <div><dt>Estimated revenue</dt><dd>{budget ? money(budget.revenue) : '…'}</dd></div>
        </dl>
        <p>A 19.7 hectare field near Navan. Concept only, not a proposed development.</p>
      </div>
    </section>
  );
}
