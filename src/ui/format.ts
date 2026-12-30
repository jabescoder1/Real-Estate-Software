const trim = (n: number, digits: number) => n.toLocaleString('en-CA', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** $179.5M, $412K, −$3.2M */
export function money(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  if (a >= 9.995e8) return `${sign}$${trim(a / 1e9, 2)}B`;
  if (a >= 9.995e5) return `${sign}$${trim(a / 1e6, a >= 1e8 ? 0 : 1)}M`;
  if (a >= 1000) return `${sign}$${trim(a / 1000, 0)}K`;
  return `${sign}$${trim(a, 0)}`;
}
export const percent = (v: number, digits = 0) => `${v < 0 ? '−' : ''}${trim(Math.abs(v) * 100, digits)}%`;
export const count = (v: number) => trim(v, 0);
export const hectares = (m2: number) => (m2 < 10000 ? `${count(m2)} m²` : `${trim(m2 / 10000, m2 < 1e5 ? 2 : m2 < 1e6 ? 1 : 0)} ha`);
export const decimal = (v: number, digits = 1) => trim(v, digits);
