import { useEffect } from 'react';
import { BRAND } from '../ui/brand';
import { Hero } from './Hero';
import plans from './images/plans.json';
import './home.css';

const image = import.meta.glob<string>('./images/*.webp', { eager: true, import: 'default' });
const src = (name: string) => image[`./images/${name}.webp`];

const homes: { image: string; label: string; about: string; homes: string; cost: string; profit: string }[] = plans;

const STEPS = [
  {
    image: 'land',
    title: 'Pick the land',
    text: 'Select a City land record on the map, draw your own boundary or import a file. The report covers elevation, slope, trees, streams, flood plain, soil, zoning and the nearest water and sewer pipes.',
  },
  {
    image: 'design',
    title: 'Shape the neighbourhood',
    text: 'Move one slider from luxury homes to condominiums, or set the exact mix. Streets, lots, a park and a stormwater pond are laid out around the streams and slopes, and the 3D model updates as you go.',
  },
  {
    image: 'numbers',
    title: 'Check the budget',
    text: 'Land, construction, servicing, City fees, sales and rent are added up for the plan on screen. Every input shows where it came from, and you can replace any of them with your own.',
  },
  {
    image: 'compare',
    title: 'Compare the options',
    text: 'Save as many proposals as you like for the same site. Homes, cost, profit and park land line up side by side, so the trade-offs are easy to discuss.',
  },
];

const SOURCES: [what: string, where: string, how: string][] = [
  ['Terrain and tree height', 'Natural Resources Canada LiDAR, 1 metre grid', 'Measured'],
  ['Zoning, flood plain, streams, roads and pipes', 'City of Ottawa map services', 'Read live'],
  ['City fees', 'Development charge schedule, April 2026', 'Published'],
  ['Construction costs', 'Altus Group 2026 Canadian Cost Guide', 'Published range'],
  ['Home prices and rents', 'Ottawa Real Estate Board and CMHC, autumn 2026', 'City average'],
  ['Land price, luxury home price', 'No public source', 'Assumption you can change'],
];

export function Home({ onStart }: { onStart: () => void }) {
  useEffect(() => {
    document.documentElement.classList.add('scrolls');
    return () => document.documentElement.classList.remove('scrolls');
  }, []);
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  return (
    <div className="home">
      <header className="home-head">
        <span className="home-mark">{BRAND}</span>
        <nav aria-label="Page">
          <button type="button" onClick={() => jump('how')}>How it works</button>
          <button type="button" onClick={() => jump('plans')}>One site, four plans</button>
          <button type="button" onClick={() => jump('data')}>Data</button>
        </nav>
        <button type="button" className="cta small" onClick={onStart}>Open the planner</button>
      </header>
      <Hero onStart={onStart} />

      <section className="lead" id="how">
        <h2>The first look at a site, before you pay for the full study</h2>
        <p>{BRAND} is for landowners, builders and anyone curious about a piece of land. It answers the early questions: what is there, what could fit, and whether it is worth going further.</p>
      </section>

      <ol className="steps">
        {STEPS.map((s) => (
          <li key={s.title}>
            <img src={src(s.image)} alt={`The planner: ${s.title.toLowerCase()}`} loading="lazy" width={1600} height={1000} />
            <div><h3>{s.title}</h3><p>{s.text}</p></div>
          </li>
        ))}
      </ol>

      <section className="plans" id="plans">
        <h2>One site, four plans</h2>
        <p>The same field near Navan at four densities. The figures are estimates at average Ottawa prices.</p>
        <ul>
          {homes.map((h) => (
            <li key={h.image}>
              <img src={src(h.image)} alt={`${h.label} plan in 3D`} loading="lazy" width={1200} height={900} />
              <h3>{h.label}</h3>
              <p>{h.about}</p>
              <dl>
                <div><dt>Homes</dt><dd>{h.homes}</dd></div>
                <div><dt>Cost</dt><dd>{h.cost}</dd></div>
                <div><dt>{h.profit.startsWith('−') ? 'Loss' : 'Profit'}</dt><dd>{h.profit.replace('−', '')}</dd></div>
              </dl>
            </li>
          ))}
        </ul>
      </section>

      <section className="data" id="data">
        <div>
          <h2>Real data, with the gaps shown</h2>
          <p>Facts about the land come from public sources, and each one links back to its source. When a source does not answer, the report says so.</p>
          <p>Ottawa does not publish legal property lines. The planner uses City land records and boundaries you draw, which are not a survey.</p>
        </div>
        <table>
          <thead><tr><th scope="col">Information</th><th scope="col">Source</th><th scope="col">Basis</th></tr></thead>
          <tbody>{SOURCES.map(([a, b, c]) => <tr key={a}><th scope="row">{a}</th><td>{b}</td><td>{c}</td></tr>)}</tbody>
        </table>
      </section>

      <section className="closing" style={{ backgroundImage: `url(${src('closing')})` }}>
        <div>
          <h2>Start with a piece of land</h2>
          <button type="button" className="cta" onClick={onStart}>Open the planner</button>
        </div>
      </section>

      <footer>
        <span className="home-mark">{BRAND}</span>
        <p>Prototype. Plans and budgets are concepts for early discussion. They do not replace a survey, a planner, an engineer or an appraiser.</p>
        <p>Contains information from the City of Ottawa and Natural Resources Canada. Base map by OpenFreeMap, © OpenMapTiles, data from OpenStreetMap.</p>
      </footer>
    </div>
  );
}
