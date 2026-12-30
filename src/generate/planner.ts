import type { Analysis, LngLat, Plan, Programme, Skeleton } from '../domain/types';
import type { Reply, Request } from './worker';
import LayoutWorker from './worker?worker&inline';

/** A newer request replaced this one. */
export class Superseded extends Error {}

type Job = Exclude<Request, { kind: 'land' }>;
interface Waiting {
  job: Job;
  resolve: (p: Plan) => void;
  reject: (e: Error) => void;
}

/** Sends layout requests for one site to a worker. Only the newest waiting request is kept. */
export class Planner {
  private worker = new LayoutWorker();
  private running: Waiting | null = null;
  private next: Waiting | null = null;
  private id = 0;

  constructor(ring: LngLat[], analysis: Analysis) {
    this.worker.postMessage({ kind: 'land', ring, analysis } satisfies Request);
    this.worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      const done = this.running;
      if (done?.job.id !== data.id) return;
      this.running = null;
      if ('plan' in data) done.resolve(data.plan);
      else done.reject(new Error(data.error));
      if (this.next) this.start(this.next);
    };
    this.worker.onerror = (e) => {
      this.running?.reject(new Error(e.message || 'The layout generator stopped.'));
      this.running = null;
    };
  }

  /** Quick: homes only, on streets that are already chosen. */
  preview = (programme: Programme, streets: Skeleton) => this.send({ kind: 'preview', id: ++this.id, programme, streets });

  search = (programme: Programme, seed: number, keep?: Skeleton) => this.send({ kind: 'search', id: ++this.id, programme, seed, keep });

  stop() {
    this.worker.terminate();
    this.running?.reject(new Superseded());
    this.next?.reject(new Superseded());
    this.running = this.next = null;
  }

  private send(job: Job): Promise<Plan> {
    return new Promise((resolve, reject) => {
      const waiting = { job, resolve, reject };
      // A search can be interrupted. A preview is quick, so it finishes and the newest request waits.
      if (this.running?.job.kind === 'search') {
        this.running.reject(new Superseded());
        this.running = null;
      }
      if (!this.running) return this.start(waiting);
      this.next?.reject(new Superseded());
      this.next = waiting;
    });
  }

  private start(waiting: Waiting) {
    this.next = null;
    this.running = waiting;
    this.worker.postMessage(waiting.job);
  }
}
