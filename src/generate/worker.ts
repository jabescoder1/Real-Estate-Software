import type { Analysis, LngLat, Plan, Programme, Skeleton } from '../domain/types';
import { contextFor, type Context } from './context';
import { generatePlan, rebuildPlan } from './search';

/** Runs the layout generator off the main thread, so that the 3D view stays smooth. */

export type Request =
  | { kind: 'land'; ring: LngLat[]; analysis: Analysis }
  | { kind: 'preview'; id: number; programme: Programme; streets: Skeleton }
  | { kind: 'search'; id: number; programme: Programme; seed: number; keep?: Skeleton };
export type Reply = { id: number; plan: Plan } | { id: number; error: string };

let context: ((p: Programme) => Context) | null = null;
let latest = 0;

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  if (data.kind === 'land') {
    context = contextFor(data.ring, data.analysis);
    return;
  }
  latest = data.id;
  let reply: Reply;
  try {
    const ctx = context!(data.programme);
    const plan =
      data.kind === 'preview'
        ? rebuildPlan(ctx, data.streets)
        : await generatePlan(ctx, { seed: data.seed, keep: data.keep, cancelled: () => latest !== data.id });
    reply = { id: data.id, plan };
  } catch (error) {
    reply = { id: data.id, error: error instanceof Error ? error.message : 'No layout was found.' };
  }
  self.postMessage(reply);
};
