import { useState } from 'react';
import { HOME_TYPES, HOMES, isApartment, activeMix } from '../domain/housing';
import type { Building, HomeType, Lot, Mix, Road } from '../domain/types';
import { livingArea } from '../finance/proforma';
import { changeBuilding, changeType, editRoad, regenerateBlock, removeLot } from '../generate/edit';
import { applyEdit, set, useStore } from '../state/store';
import { area } from '../geo/polygon';
import { Slider } from './bits';
import { count, decimal } from './format';

export function Inspector() {
  const { selection, plan, stage } = useStore();
  if (stage !== 'design' || !selection || !plan) return null;
  if (selection.kind === 'lot') {
    const lot = plan.lots.find((l) => l.id === selection.id);
    return lot ? <LotCard key={lot.id} lot={lot} /> : null;
  }
  const road = plan.roads.find((r) => r.id === selection.id);
  return road ? <RoadCard road={road} spine={plan.skeleton.spine} /> : null;
}

const Close = () => <button type="button" className="close" aria-label="Close" onClick={() => set({ selection: null })}>×</button>;

let shuffle = 1;

function LotCard({ lot }: { lot: Lot }) {
  const { programme, advanced } = useStore();
  const [block, setBlock] = useState<HomeType | 'mix'>('mix');
  const b = lot.building;
  const edit = (change: Partial<Building>) => applyEdit((plan, ctx) => changeBuilding(plan, ctx, lot.id, change), `${lot.id}:${Object.keys(change)[0]}`);
  // Resizing keeps the front of the house in place and grows it into the lot.
  const setDepth = (depth: number) => {
    const by = (depth - b.depth) / 2;
    edit({ depth, centre: [b.centre[0] + lot.inward[0] * by, b.centre[1] + lot.inward[1] * by] });
  };
  const only = (t: HomeType) => Object.fromEntries(HOME_TYPES.map((k) => [k, k === t ? 1 : 0])) as Mix;
  const apartment = isApartment(lot.type);
  return (
    <aside className="inspector" aria-label="Selected building">
      <Close />
      <h2><i className="swatch" style={{ background: HOMES[lot.type].colour }} />{HOMES[lot.type].label}</h2>
      <p>{decimal(lot.width)} m wide lot, {count(area(lot.polygon))} m². {apartment ? `${count(lot.units)} homes.` : `${count(livingArea(lot, programme))} sq ft home.`}</p>
      <label className="field">Building type
        <select value={lot.type} onChange={(e) => applyEdit((plan, ctx) => changeType(plan, ctx, lot.id, e.target.value as HomeType))}>
          {HOME_TYPES.map((t) => <option key={t} value={t}>{HOMES[t].label}</option>)}
        </select>
      </label>
      <Slider label="Width" value={b.width} min={4} max={Math.max(8, Math.ceil(lot.width))} step={0.2} format={(v) => `${decimal(v)} m`} onChange={(width) => edit({ width })} />
      <Slider label="Depth" value={b.depth} min={6} max={Math.max(12, Math.ceil(lot.depth) - 4)} step={0.2} format={(v) => `${decimal(v)} m`} onChange={setDepth} />
      <Slider label="Storeys" value={b.storeys} min={1} max={lot.type === 'condo' ? 30 : lot.type === 'lowrise' ? 6 : 3} step={1} format={String} onChange={(storeys) => edit({ storeys })} />
      {advanced && (
        <div className="actions">
          <button type="button" onClick={() => edit({ angle: b.angle + Math.PI / 36 })}>Turn left 5°</button>
          <button type="button" onClick={() => edit({ angle: b.angle - Math.PI / 36 })}>Turn right 5°</button>
        </div>
      )}
      <hr />
      <label className="field">Redraw this block with
        <select value={block} onChange={(e) => setBlock(e.target.value as HomeType | 'mix')}>
          <option value="mix">The current mix</option>
          {HOME_TYPES.map((t) => <option key={t} value={t}>{HOMES[t].label} only</option>)}
        </select>
      </label>
      <div className="actions">
        <button type="button" onClick={() => applyEdit((plan, ctx) => regenerateBlock(plan, ctx, lot.blockId, block === 'mix' ? activeMix(programme) : only(block), shuffle++))}>Redraw block</button>
        <button type="button" onClick={() => applyEdit((plan, ctx) => removeLot(plan, ctx, lot.id))}>Remove lot</button>
      </div>
    </aside>
  );
}

function RoadCard({ road, spine }: { road: Road; spine: number }) {
  const collector = road.kind === 'crossing' && road.index === spine;
  return (
    <aside className="inspector" aria-label="Selected street">
      <Close />
      <h2>{collector ? 'Collector street' : road.kind === 'crossing' ? 'Cross street' : 'Local street'}</h2>
      <p>{decimal(road.row)} m right of way with {decimal(road.pavement)} m of pavement. Drag the street to move it. The blocks beside it are laid out again.</p>
      {road.kind === 'crossing' && !collector && (
        <div className="actions"><button type="button" onClick={() => applyEdit((plan, ctx) => editRoad(plan, ctx, { action: 'remove', index: road.index }))}>Remove street</button></div>
      )}
    </aside>
  );
}
