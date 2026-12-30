import { get as idbGet, set as idbSet } from 'idb-keyval';
import { create } from 'zustand';
import { analyse, SOURCE_COUNT } from '../data/analyse';
import { siteProblem } from '../data/land';
import { DEFAULT_PROGRAMME } from '../domain/housing';
import type { Analysis, LngLat, Plan, Programme, Proposal, Site, Skeleton } from '../domain/types';
import { calculate, DEFAULT_ASSUMPTIONS, type Assumptions, type Proforma } from '../finance/proforma';
import { contextFor, type Context } from '../generate/context';
import type { EditResult } from '../generate/edit';
import { Planner, Superseded } from '../generate/planner';

export type Stage = 'land' | 'design' | 'numbers' | 'compare';
export type Overlay = 'none' | 'elevation' | 'slope' | 'cover';
export type Tool = 'select' | 'draw' | 'add-road';
export type Selection = { kind: 'lot'; id: string } | { kind: 'road'; id: string } | null;

interface Snapshot {
  programme: Programme;
  seed: number;
  plan: Plan | null;
  edited: boolean;
}

export interface Toast {
  text: string;
  tone: 'info' | 'problem';
  undo?: boolean;
}

export interface State {
  stage: Stage;
  advanced: boolean;
  basemap: 'map' | 'aerial';
  view3d: boolean;
  tool: Tool;
  overlay: Overlay;
  toast: Toast | null;

  records: Site[];
  recordsState: 'loading' | 'ready' | 'failed';
  /** Land that is outlined but not analysed yet. */
  candidate: Site | null;
  picking: boolean;
  draft: LngLat[];

  site: Site | null;
  analysis: Analysis | null;
  analysisState: 'idle' | 'working' | 'ready' | 'failed';
  progress: [done: number, total: number];

  programme: Programme;
  seed: number;
  plan: Plan | null;
  /** The programme that `plan` was drawn for. It trails `programme` for a moment during a drag. */
  planned: Programme | null;
  planState: 'idle' | 'working' | 'ready' | 'failed';
  planError: string | null;
  /** The plan has manual edits that a new layout would replace. */
  edited: boolean;
  selection: Selection;
  past: Snapshot[];
  future: Snapshot[];

  assumptions: Assumptions;
  proposals: Proposal[];
}

const initialLand = {
  site: null,
  analysis: null,
  analysisState: 'idle' as const,
  progress: [0, SOURCE_COUNT] as [number, number],
  plan: null,
  planned: null,
  planState: 'idle' as const,
  planError: null,
  edited: false,
  selection: null,
  past: [],
  future: [],
  proposals: [],
  overlay: 'none' as const,
};

export const useStore = create<State>()(() => ({
  stage: 'land',
  advanced: false,
  basemap: 'map',
  view3d: true,
  tool: 'select',
  toast: null,
  records: [],
  recordsState: 'loading',
  candidate: null,
  picking: false,
  draft: [],
  programme: DEFAULT_PROGRAMME,
  seed: 1,
  assumptions: DEFAULT_ASSUMPTIONS,
  ...initialLand,
}));

const { getState: read, setState: write } = useStore;
export const set = write;

// ── Messages ────────────────────────────────────────────────────────────

let toastTimer: ReturnType<typeof setTimeout>;
export function notify(text: string, tone: Toast['tone'] = 'info', undo = false) {
  clearTimeout(toastTimer);
  write({ toast: { text, tone, undo } });
  toastTimer = setTimeout(() => write({ toast: null }), undo ? 8000 : 5000);
}

// ── Land ────────────────────────────────────────────────────────────────

export function goTo(stage: Stage) {
  const s = read();
  if (stage !== 'land' && !s.analysis) return;
  if (stage === 'numbers' && !s.plan) return;
  write({ stage, tool: 'select', selection: null, draft: [], toast: null, overlay: stage === 'land' ? s.overlay : 'none' });
  if (stage === 'design' && !s.plan && s.planState !== 'working') void regenerate();
}

export function propose(site: Site) {
  write({ candidate: site, tool: 'select', draft: [] });
}

export function startDrawing() {
  write({ tool: 'draw', draft: [], candidate: null, selection: null });
}

export function clearLand() {
  analysisRun?.abort();
  planRun++;
  write({ ...initialLand, candidate: null, tool: 'select', draft: [], stage: 'land' });
}

let analysisRun: AbortController | null = null;

export async function analyseSite(site: Site) {
  const problem = siteProblem(site.ring);
  if (problem) return notify(problem, 'problem');
  analysisRun?.abort();
  planRun++;
  const run = (analysisRun = new AbortController());
  write({ ...initialLand, site, candidate: null, analysisState: 'working', stage: 'land', tool: 'select', seed: 1,
    programme: { ...read().programme, ignored: [] } });
  void loadProposals(site.id);
  try {
    const analysis = await analyse(site, (done, total) => run === analysisRun && write({ progress: [done, total] }), run.signal);
    if (run !== analysisRun) return;
    const answered = analysis.facts.some((g) => g.items.some((f) => f.status !== 'unavailable'));
    write({ analysis: answered ? analysis : null, analysisState: answered ? 'ready' : 'failed' });
  } catch {
    if (run === analysisRun && !run.signal.aborted) write({ analysisState: 'failed' });
  }
}

// ── Plan ────────────────────────────────────────────────────────────────

let planRun = 0;
let land: { analysis: Analysis; context: (p: Programme) => Context; planner: Planner } | null = null;

/** Everything that depends only on the chosen land. */
function currentLand() {
  const { site, analysis } = read();
  if (!site || !analysis) return null;
  if (land?.analysis !== analysis) {
    land?.planner.stop();
    land = { analysis, context: contextFor(site.ring, analysis), planner: new Planner(site.ring, analysis) };
  }
  return land;
}

export const planContext = () => currentLand()?.context(read().programme) ?? null;

const snapshot = ({ programme, seed, plan, edited }: Snapshot): Snapshot => ({ programme, seed, plan, edited });
const HISTORY = 40;

/** Searches for the best layout. With `keep`, streets stay put unless a new layout is clearly better. */
export async function regenerate(before: Snapshot = snapshot(read()), keep?: Skeleton) {
  const run = ++planRun;
  const target = currentLand();
  if (!target) return;
  write({ planState: 'working', planError: null, selection: null });
  const { programme, seed } = read();
  try {
    const plan = await target.planner.search(programme, seed, keep);
    if (run !== planRun) return;
    write((s) => ({
      plan,
      planned: programme,
      planState: 'ready',
      edited: false,
      past: before.plan ? [...s.past, before].slice(-HISTORY) : s.past,
      future: [],
    }));
    if (before.edited) notify('The homes were laid out again, which replaced your manual edits.', 'info', true);
  } catch (error) {
    if (run !== planRun || error instanceof Superseded) return;
    write({ plan: null, planState: 'failed', planError: error instanceof Error ? error.message : 'No layout was found.' });
  }
}

let programmeTimer: ReturnType<typeof setTimeout>;
let beforeChange: Snapshot | null = null;
/** These change homes but not where streets can go, so they can be previewed on the current streets. */
const PREVIEW = new Set<keyof Programme>(['density', 'customMix', 'homeArea', 'lotWidth', 'condoStoreys', 'parkShare']);

/** Shows the change at once on the current streets, then looks for better streets when the control rests. */
export function changeProgramme(change: Partial<Programme>) {
  const s = read();
  beforeChange ??= snapshot(s);
  planRun++;
  const programme = { ...s.programme, ...change };
  write({ programme, planState: 'working', selection: null });
  const streets = (Object.keys(change) as (keyof Programme)[]).every((k) => PREVIEW.has(k)) ? (s.plan ?? beforeChange.plan)?.skeleton : undefined;
  if (streets) {
    currentLand()
      ?.planner.preview(programme, streets)
      // An older preview may still arrive during a drag. It is newer than what is on screen, so it is shown.
      .then((plan) => read().planState === 'working' && beforeChange && write({ plan, planned: programme }))
      .catch(() => {});
  }
  clearTimeout(programmeTimer);
  programmeTimer = setTimeout(() => {
    const before = beforeChange!;
    beforeChange = null;
    void regenerate(before, streets);
  }, 350);
}

export function anotherLayout() {
  const before = snapshot(read());
  write({ seed: before.seed + 1 });
  void regenerate(before);
}

let lastEdit = { key: '', at: 0 };

/**
 * Runs one edit. A refused edit leaves the plan alone and says why.
 * Repeats of the same `gesture`, such as steps of one slider drag, undo together.
 */
export function applyEdit(run: (plan: Plan, ctx: Context) => EditResult, gesture = ''): boolean {
  const s = read();
  const ctx = planContext();
  if (!s.plan || !ctx || s.planState === 'working') return false;
  const result = run(s.plan, ctx);
  if (!result.ok) {
    notify(result.reason, 'problem');
    return false;
  }
  const { selection } = s;
  const alive =
    selection &&
    (selection.kind === 'lot'
      ? result.plan.lots.some((l) => l.id === selection.id)
      : result.plan.roads.some((r) => r.id === selection.id));
  const now = performance.now();
  const repeat = gesture !== '' && gesture === lastEdit.key && now - lastEdit.at < 900;
  lastEdit = { key: gesture, at: now };
  write({
    plan: result.plan,
    edited: true,
    past: repeat ? s.past : [...s.past, snapshot(s)].slice(-HISTORY),
    future: [],
    selection: alive ? selection : null,
  });
  return true;
}

function step(from: 'past' | 'future', to: 'past' | 'future') {
  const s = read();
  const target = s[from][s[from].length - 1];
  if (!target) return;
  clearTimeout(programmeTimer);
  beforeChange = null;
  lastEdit = { key: '', at: 0 };
  planRun++;
  write({
    ...target,
    [from]: s[from].slice(0, -1),
    [to]: [...s[to], snapshot(s)],
    planned: target.programme,
    planState: 'ready',
    planError: null,
    selection: null,
    toast: null,
  } as Partial<State>);
}
export const undo = () => step('past', 'future');
export const redo = () => step('future', 'past');

// ── Money ───────────────────────────────────────────────────────────────

let proforma: { key: unknown[]; value: Proforma } | null = null;
/** For use as a store selector: the result keeps its identity until an input changes. */
export function selectProforma(s: State): Proforma | null {
  if (!s.plan || !s.analysis) return null;
  const key = [s.plan, s.planned ?? s.programme, s.analysis, s.assumptions];
  if (!proforma || key.some((k, i) => k !== proforma!.key[i])) {
    proforma = { key, value: calculate(s.plan, key[1] as Programme, s.analysis, s.assumptions) };
  }
  return proforma.value;
}

// ── Proposals ───────────────────────────────────────────────────────────

const storageKey = (siteId: string) => `proposals:${siteId}`;

async function loadProposals(siteId: string) {
  try {
    const saved = (await idbGet<Proposal[]>(storageKey(siteId))) ?? [];
    if (read().site?.id === siteId) write({ proposals: saved });
  } catch {
    /* Private windows can refuse storage. Proposals then last for the visit. */
  }
}

async function storeProposals(proposals: Proposal[]) {
  const { site } = read();
  write({ proposals });
  if (!site) return;
  try {
    await idbSet(storageKey(site.id), proposals);
  } catch {
    notify('This browser refused to store the proposal. It will be lost when you close the page.', 'problem');
  }
}

export function saveProposal() {
  const { plan, planState, site, programme, assumptions, proposals } = read();
  if (!plan || !site || planState !== 'ready') return;
  const used = new Set(proposals.map((p) => p.name));
  const name = Array.from({ length: 99 }, (_, i) => `Proposal ${i + 1}`).find((n) => !used.has(n))!;
  void storeProposals([
    ...proposals,
    { id: crypto.randomUUID?.() ?? String(Date.now()), siteId: site.id, name, savedAt: new Date().toISOString(), programme, plan, finance: assumptions },
  ]);
  notify(`Saved as ${name}. Open Compare to see it beside others.`);
}

export const renameProposal = (id: string, name: string) =>
  storeProposals(read().proposals.map((p) => (p.id === id ? { ...p, name: name.trim() || p.name } : p)));
export const deleteProposal = (id: string) => storeProposals(read().proposals.filter((p) => p.id !== id));

export function openProposal(p: Proposal) {
  const s = read();
  planRun++;
  write({
    programme: p.programme,
    plan: p.plan,
    planned: p.programme,
    assumptions: p.finance,
    seed: p.plan.skeleton.seed,
    planState: 'ready',
    planError: null,
    edited: p.plan.lots.some((l) => l.edited),
    past: [...s.past, snapshot(s)].slice(-HISTORY),
    future: [],
    selection: null,
    stage: 'design',
  });
}

export const changeAssumptions = (assumptions: Assumptions) => write({ assumptions });
