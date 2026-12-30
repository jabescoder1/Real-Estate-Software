import type { Analysis, HomeType, Plan, Source } from './types';

/**
 * Standards from By-law 2026-50, Part 8, Tables 801A and 801B, as published on
 * ottawa.ca on 2026-12-30. Provisions marked OLT-26-000364 are under appeal.
 */
export const BYLAW: Source = {
  label: 'By-law 2026-50, Part 8, Tables 801A and 801B',
  url: 'https://ottawa.ca/en/living-ottawa/laws-licences-and-permits/laws/laws-z/zoning-law-law-no-2026-50/part-8-neighbourhood-zones',
  edition: 'read 2026-12-30',
};

interface Neighbourhood {
  height: number | null;
  storeys?: number;
  /** Homes per 100 m² of lot, and the cap per building. */
  density?: { per100: number; perBuilding: number };
}
const NEIGHBOURHOOD: Record<string, Neighbourhood> = {
  N1: { height: 11, storeys: 3, density: { per100: 0.8, perBuilding: 4 } },
  N2: { height: 11, storeys: 3, density: { per100: 1.5, perBuilding: 6 } },
  N3: { height: 11, storeys: 3, density: { per100: 2.5, perBuilding: 12 } },
  N4: { height: 14.5 },
  N5: { height: 30 },
  N6: { height: null },
};

interface Subzone {
  lotWidth: number;
  attachedWidth: number;
}
const SUBZONE: Record<string, Subzone> = {
  A: { lotWidth: 6, attachedWidth: 4.5 },
  B: { lotWidth: 7.5, attachedWidth: 4.5 },
  C: { lotWidth: 10, attachedWidth: 6 },
  D: { lotWidth: 15, attachedWidth: 7.5 },
  E: { lotWidth: 18, attachedWidth: 9 },
  F: { lotWidth: 24.5, attachedWidth: 9 },
};

export interface ZoneInfo {
  residential: boolean;
  summary: string;
  rules: (Neighbourhood & Partial<Subzone>) | null;
}

/** Codes look like "N3C[2496] H(20)": zone, subzone, [exception], height suffix. */
export function describeZone(code: string, name: string): ZoneInfo {
  const m = /^(N[1-6])([A-F])?(?=$|[^A-Z0-9])/.exec(code.trim());
  if (m) {
    const base = NEIGHBOURHOOD[m[1]];
    const sub = m[2] ? SUBZONE[m[2]] : undefined;
    const suffix = /H\((\d+(?:\.\d+)?)\)/.exec(code);
    const height = suffix ? Number(suffix[1]) : base.height;
    const parts = ['Homes are permitted.'];
    if (height) parts.push(`Height limit ${height} m.`);
    if (sub) parts.push(`Minimum lot width ${sub.lotWidth} m.`);
    if (/\[/.test(code)) parts.push('A site exception applies. Read it before relying on these limits.');
    return { residential: true, summary: parts.join(' '), rules: { ...base, height, ...sub } };
  }
  if (/^DR/.test(code)) {
    return {
      residential: false,
      summary: 'Land held for future development. A rezoning is needed before new homes.',
      rules: null,
    };
  }
  if (/village residential|rural residential|unserviced|mixed-use|mixed use|corridor|mainstreet|hub/i.test(name)) {
    return {
      residential: true,
      summary: 'Homes are generally permitted in some form. The app does not hold the detailed limits for this zone.',
      rules: null,
    };
  }
  return {
    residential: false,
    summary: 'Not a residential zone. New homes would need a rezoning.',
    rules: null,
  };
}

export interface ZoningCheck {
  id: string;
  label: string;
  result: 'pass' | 'fail' | 'unknown';
  detail: string;
}

export const STOREY_HEIGHT: Record<HomeType, number> = {
  estate: 4.2,
  detached: 3.9,
  semi: 3.9,
  town: 3.6,
  lowrise: 3.3,
  condo: 3.15,
};

/** Compares a plan with the main zone. It is a screen, not a legal review. */
export function checkZoning(plan: Plan, analysis: Analysis): ZoningCheck[] {
  const main = analysis.zones[0];
  if (!main) {
    return [{ id: 'zone', label: 'Zoning', result: 'unknown', detail: 'No zoning was returned for this land.' }];
  }
  const info = describeZone(main.code, main.name);
  const checks: ZoningCheck[] = [
    {
      id: 'use',
      label: 'Homes permitted',
      result: info.residential ? 'pass' : 'fail',
      detail: `${main.code}. ${info.summary}`,
    },
  ];
  if (analysis.serviced === false) {
    checks.push({
      id: 'services',
      label: 'Municipal services',
      result: 'fail',
      detail:
        'No water main and sanitary sewer within 500 m. Lots this size need both, so services must be extended or lots made much larger for wells and septic systems.',
    });
  }
  if (plan.accessPoints.length === 0 && !plan.skeleton.frontage) {
    checks.push({ id: 'access', label: 'Road access', result: 'fail', detail: 'No public road was found near this site.' });
  }
  const rules = info.rules;
  if (!rules) return checks;

  if (rules.height) {
    const tallest = Math.max(0, ...plan.lots.map((l) => l.building.storeys * STOREY_HEIGHT[l.type]));
    checks.push({
      id: 'height',
      label: 'Building height',
      result: tallest <= rules.height ? 'pass' : 'fail',
      detail: `Tallest about ${tallest.toFixed(0)} m, limit ${rules.height} m.`,
    });
  }
  if (rules.lotWidth && rules.attachedWidth) {
    const short = plan.lots.filter(
      (l) => l.width + 0.05 < (l.type === 'town' || l.type === 'semi' ? rules.attachedWidth! : rules.lotWidth!),
    ).length;
    checks.push({
      id: 'width',
      label: 'Lot width',
      result: short === 0 ? 'pass' : 'fail',
      detail: short === 0 ? `All lots meet ${rules.lotWidth} m.` : `${short} lots are narrower than the minimum.`,
    });
  }
  if (rules.density) {
    const over = plan.lots.filter((l) => {
      if (l.units <= 4) return false;
      return l.units > rules.density!.perBuilding || l.units > (l.width * l.depth * rules.density!.per100) / 100;
    }).length;
    checks.push({
      id: 'units',
      label: 'Homes per building',
      result: over === 0 ? 'pass' : 'fail',
      detail:
        over === 0
          ? `Within ${rules.density.perBuilding} per building.`
          : `${over} buildings exceed ${rules.density.perBuilding} homes or the density limit.`,
    });
  }
  return checks;
}
