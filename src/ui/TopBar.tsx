import { useEffect, useRef, useState } from 'react';
import { searchPlaces, type Place } from '../data/land';
import type { LngLat } from '../domain/types';
import { goTo, set, useStore, type Stage } from '../state/store';
import { Segmented } from './bits';
import { BRAND } from './brand';

const STAGES: { id: Stage; label: string }[] = [
  { id: 'land', label: 'Land' },
  { id: 'design', label: 'Design' },
  { id: 'numbers', label: 'Numbers' },
  { id: 'compare', label: 'Compare' },
];

export function TopBar({ onPlace }: { onPlace: (at: LngLat) => void }) {
  const { stage, analysis, plan, advanced, proposals } = useStore();
  const open: Record<Stage, boolean> = { land: true, design: !!analysis, numbers: !!plan, compare: !!analysis };
  return (
    <header className="topbar">
      <span className="wordmark">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8l12-4 6 11-8 6-10-3z" /></svg><span>{BRAND}</span>
      </span>
      <nav aria-label="Steps">
        <ol>
          {STAGES.map((s) => (
            <li key={s.id}>
              <button type="button" aria-current={stage === s.id ? 'step' : undefined} disabled={!open[s.id]} onClick={() => goTo(s.id)}>
                {s.label}{s.id === 'compare' && proposals.length > 0 && <sup>{proposals.length}</sup>}
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <Search onPlace={onPlace} />
      <Segmented label="Mode" value={advanced ? 'advanced' : 'simple'} options={[{ value: 'simple', label: 'Simple' }, { value: 'advanced', label: 'Advanced' }]}
        onChange={(v) => set((s) => ({ advanced: v === 'advanced', tool: 'select', selection: s.selection?.kind === 'road' ? null : s.selection }))} />
    </header>
  );
}

function Search({ onPlace }: { onPlace: (at: LngLat) => void }) {
  const [text, setText] = useState('');
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [failed, setFailed] = useState(false);
  const chosen = useRef('');
  useEffect(() => {
    setFailed(false);
    if (text.trim().length < 4 || text === chosen.current) return setPlaces(null);
    const abort = new AbortController();
    const timer = setTimeout(() => {
      searchPlaces(text.trim(), abort.signal).then(setPlaces, () => { if (!abort.signal.aborted) { setPlaces([]); setFailed(true); } });
    }, 300);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [text]);
  const pick = (p: Place) => {
    chosen.current = p.label;
    setText(p.label);
    setPlaces(null);
    onPlace(p.at);
  };
  return (
    <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); if (places?.[0]) pick(places[0]); }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setPlaces(null); }}>
      <input type="search" value={text} placeholder="Find an Ottawa address" aria-label="Find an Ottawa address" onChange={(e) => setText(e.target.value)} />
      {places && (
        <ul>
          {places.map((p) => <li key={p.label}><button type="button" onClick={() => pick(p)}>{p.label}</button></li>)}
          {places.length === 0 && <li className="none">{failed ? 'Address search did not answer.' : 'No Ottawa address matches.'}</li>}
        </ul>
      )}
    </form>
  );
}
