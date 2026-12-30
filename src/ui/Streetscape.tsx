import { HOME_TYPES, HOMES } from '../domain/housing';
import type { HomeType, Mix } from '../domain/types';

const WIDTH = 332;
const GROUND = 104;
const WALL = '#f3f0e9';
const GLASS = '#8fa3aa';
const INK = '#3a4346';
/** Roof or trim, matching the 3D model. */
const ROOF: Record<HomeType, string> = { estate: '#5f666b', detached: '#6f6a64', semi: '#666d73', town: '#8a5b4a', lowrise: '#596063', condo: '#596063' };
const DOOR = '#4a3b33';

const SIZE: Record<HomeType, number> = { estate: 78, detached: 44, semi: 50, town: 66, lowrise: 72, condo: 50 };

/** Which buildings line the street, so that their share of the row follows the mix. */
function row(mix: Mix): HomeType[] {
  const out: HomeType[] = [];
  const used = Object.fromEntries(HOME_TYPES.map((t) => [t, 0])) as Mix;
  let x = 0;
  for (let i = 0; i < 12; i++) {
    const total = out.length + 1;
    const next = HOME_TYPES.filter((t) => x + SIZE[t] <= WIDTH - 8).sort((a, b) => mix[b] - used[b] / total - (mix[a] - used[a] / total))[0];
    if (!next || mix[next] < 0.02) break;
    out.push(next);
    used[next]++;
    x += SIZE[next] + 9;
  }
  return out.sort((a, b) => HOME_TYPES.indexOf(a) - HOME_TYPES.indexOf(b));
}

const Window = ({ x, y, w = 5, h = 7 }: { x: number; y: number; w?: number; h?: number }) => <rect x={x} y={y} width={w} height={h} fill={GLASS} />;

const Tree = ({ x, r }: { x: number; r: number }) => (
  <g><rect x={x - 0.8} y={GROUND - r * 1.4} width="1.6" height={r * 1.4} fill="#7b6a58" /><circle cx={x} cy={GROUND - r * 1.9} r={r} fill="#8fae7b" /></g>
);

function House({ type, x }: { type: HomeType; x: number }) {
  const w = SIZE[type];
  const c = ROOF[type];
  const line = { stroke: INK, strokeWidth: 0.7, strokeLinejoin: 'round' as const };
  if (type === 'estate') {
    const y = GROUND - 28;
    return (
      <g {...line}>
        <rect x={x} y={y + 10} width={24} height={18} fill={WALL} /><path d={`M${x - 3} ${y + 10}h30l-6-9h-18z`} fill={c} />
        <rect x={x + 24} y={y} width={w - 24} height={28} fill={WALL} /><path d={`M${x + 21} ${y}h${w - 18}l-12-13h-${w - 42}z`} fill={c} />
        <path d={`M${x + 38} ${y}l9-10 9 10z`} fill={WALL} />
        <g stroke="none"><rect x={x + 3} y={y + 16} width="18" height="12" fill="#c9cec9" /><Window x={x + 29} y={y + 4} /><Window x={x + 44} y={y + 4} w={6} /><Window x={x + 64} y={y + 4} /><Window x={x + 29} y={y + 16} w={8} h={8} /><rect x={x + 44} y={y + 15} width="6" height="13" fill={DOOR} /><Window x={x + 60} y={y + 16} w={9} h={8} /></g>
      </g>
    );
  }
  if (type === 'detached') {
    const y = GROUND - 28;
    return (
      <g {...line}>
        <rect x={x} y={y} width={w} height={28} fill={WALL} /><path d={`M${x - 3} ${y}L${x + w / 2} ${y - 16}L${x + w + 3} ${y}z`} fill={c} />
        <g stroke="none"><rect x={x + 4} y={y + 15} width="17" height="13" fill="#c9cec9" /><Window x={x + 7} y={y + 4} /><Window x={x + 20} y={y + 4} /><Window x={x + 32} y={y + 4} /><rect x={x + 28} y={y + 16} width="6" height="12" fill={DOOR} /></g>
      </g>
    );
  }
  if (type === 'semi') {
    const y = GROUND - 27;
    return (
      <g {...line}>
        {[0, 1].map((i) => {
          const a = x + (i * w) / 2;
          return (
            <g key={i}>
              <rect x={a} y={y} width={w / 2} height={27} fill={WALL} /><path d={`M${a} ${y}l${w / 4} -13 ${w / 4} 13z`} fill={c} />
              <g stroke="none"><Window x={a + 5} y={y + 4} /><Window x={a + 14} y={y + 4} /><rect x={a + 4} y={y + 15} width="10" height="12" fill="#c9cec9" /><rect x={a + 16.5} y={y + 15} width="5" height="12" fill={DOOR} /></g>
            </g>
          );
        })}
      </g>
    );
  }
  if (type === 'town') {
    const y = GROUND - 39;
    const n = 4;
    return (
      <g {...line}>
        {Array.from({ length: n }, (_, i) => {
          const a = x + (i * w) / n;
          return (
            <g key={i}>
              <rect x={a} y={y} width={w / n} height={39} fill={i % 2 ? '#e3d6c8' : WALL} /><path d={`M${a} ${y}l${w / n / 2} -8 ${w / n / 2} 8z`} fill={c} />
              <g stroke="none"><Window x={a + 5} y={y + 4} w={7} /><Window x={a + 5} y={y + 15} w={7} /><rect x={a + 3} y={y + 28} width="6" height="11" fill="#c9cec9" /><rect x={a + 10.5} y={y + 28} width="4" height="11" fill={DOOR} /></g>
            </g>
          );
        })}
      </g>
    );
  }
  const floors = type === 'lowrise' ? 4 : 9;
  const h = type === 'lowrise' ? 11 : 9.4;
  const y = GROUND - floors * h;
  const bays = type === 'lowrise' ? 6 : 4;
  return (
    <g {...line}>
      <rect x={x} y={y} width={w} height={floors * h} fill={WALL} /><rect x={x - 1.5} y={y - 3.5} width={w + 3} height="3.5" fill={c} />
      {type === 'condo' && <rect x={x + w * 0.35} y={y - 9} width={w * 0.3} height="5.5" fill={WALL} />}
      <g stroke="none">
        {Array.from({ length: floors * bays }, (_, i) => {
          const f = Math.floor(i / bays);
          const step = (w - 6) / bays;
          return <Window key={i} x={x + 4 + (i % bays) * step} y={y + 2.6 + f * h} w={step - 2.4} h={h - 4.6} />;
        })}
        <rect x={x + w / 2 - 4} y={GROUND - 8} width="8" height="8" fill={c} />
      </g>
    </g>
  );
}

/** A street elevation that follows the housing mix. */
export function Streetscape({ mix }: { mix: Mix }) {
  const types = row(mix);
  const total = types.reduce((s, t) => s + SIZE[t], 0) + 9 * (types.length - 1);
  const gap = types.length > 1 ? Math.min(22, 9 + (WIDTH - 8 - total) / (types.length - 1)) : 0;
  let x = (WIDTH - total - (gap - 9) * (types.length - 1)) / 2;
  const names = [...new Set(types)].map((t) => HOMES[t].plural).join(', ');
  return (
    <svg className="streetscape" viewBox={`0 0 ${WIDTH} 116`} role="img" aria-label={`Street view with ${names}`}>
      {x > 22 && <><Tree x={9} r={7} /><Tree x={WIDTH - 9} r={8} /></>}
      {types.map((t, i) => {
        const at = x;
        x += SIZE[t] + gap;
        return (
          <g key={i}>
            <House type={t} x={at} />
            {i < types.length - 1 && gap > 11 && <Tree x={at + SIZE[t] + gap / 2} r={5.5} />}
          </g>
        );
      })}
      <path d={`M0 ${GROUND}H${WIDTH}`} stroke="#3a4346" strokeWidth="1.4" />
      <path d={`M0 ${GROUND + 7}H${WIDTH}`} stroke="#3a4346" strokeWidth="0.7" opacity="0.35" />
    </svg>
  );
}
