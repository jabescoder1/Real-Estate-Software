import type { ReactNode } from 'react';
import type { FactStatus, Source } from '../domain/types';

/** Each status has its own shape, so it reads without colour. */
export const STATUS: Record<FactStatus, { label: string; about: string }> = {
  verified: { label: 'Verified', about: 'Read from a named public source' },
  derived: { label: 'Calculated', about: 'Worked out from verified data' },
  estimate: { label: 'Estimate', about: 'Our assumption, which you can change' },
  unavailable: { label: 'Not available', about: 'The source did not answer or has no data here' },
};

export function StatusMark({ status }: { status: FactStatus }) {
  return (
    <svg className={`mark mark-${status}`} viewBox="0 0 14 14" role="img" aria-label={STATUS[status].label}>
      <title>{`${STATUS[status].label}. ${STATUS[status].about}.`}</title>
      {status === 'verified' && (<><circle cx="7" cy="7" r="6.5" /><path d="M4 7.2l2.1 2.1L10.2 5" /></>)}
      {status === 'derived' && <circle cx="7" cy="7" r="5.2" />}
      {status === 'estimate' && <path d="M7 1.4L12.8 12H1.2z" />}
      {status === 'unavailable' && <path d="M3 3l8 8M11 3l-8 8" />}
    </svg>
  );
}

export function StatusKey({ show = ['verified', 'derived', 'estimate', 'unavailable'] }: { show?: FactStatus[] }) {
  return (
    <ul className="status-key">
      {show.map((s) => (
        <li key={s}><StatusMark status={s} />{STATUS[s].label}</li>
      ))}
    </ul>
  );
}

export const SourceLink = ({ source }: { source: Source }) => (
  <a className="source" href={source.url} target="_blank" rel="noreferrer">
    {source.label}{source.edition ? `, ${source.edition}` : ''}
  </a>
);

export function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Slider({ label, value, min, max, step, format, onChange, reset, swatch }: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  /** Shown when the value differs from the standard one. */
  reset?: () => void;
  swatch?: string;
}) {
  return (
    <label className="slider">
      <span className="slider-label">
        {swatch && <i className="swatch" style={{ background: swatch }} />}
        {label}
      </span>
      <span className="slider-value">
        {reset && <button type="button" className="link" onClick={(e) => { e.preventDefault(); reset(); }}>Reset</button>}
        {format(value)}
      </span>
      <input type="range" min={min} max={max} step={step} value={value}
        style={{ '--fill': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))} aria-valuetext={format(value)} />
    </label>
  );
}

export function Section({ title, aside, children, open = true }: { title: string; aside?: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details className="section" open={open}>
      <summary><h3>{title}</h3>{aside && <span className="aside">{aside}</span>}</summary>
      <div className="section-body">{children}</div>
    </details>
  );
}

export const Toggle = ({ label, detail, checked, onChange }: { label: string; detail?: ReactNode; checked: boolean; onChange: (v: boolean) => void }) => (
  <label className="toggle">
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    <span>{label}{detail && <small>{detail}</small>}</span>
  </label>
);
