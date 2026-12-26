// Runs a sheet panel's evaluations off the page's thread. A composed sheet with an operating
// range takes seconds per run, a sweep is dozens of runs and a map of two choices hundreds; on the
// page's thread each one froze the whole app on open and after every edit.
//
// One evaluator per panel, one worker per evaluator. The panel asks for the latest version of
// each kind of job (sheetjobs.ts); a newer request of a kind replaces a queued older one. The
// worker runs one job at a time, verdict first, so the answers of one kind arrive in the order
// they were asked for. A request that supersedes the job the worker is RUNNING cancels it: a run
// in progress cannot be interrupted from inside, so the worker is terminated and a fresh one
// picks up what is still wanted, its table cache re-sent as the next jobs need it. Cancelling
// costs a restart, so a job gets a short grace first: one that finishes within it is delivered
// (it is still newer than what the panel shows, which keeps a slider drag live), and only one
// still running after it is cancelled.
//
// The page holds no values of the tables. Before a job goes to the worker, the page hands over the file of each
// table that the worker does not have yet (tablevalues.svelte.ts). The worker reads the parts that the
// calculation needs, and keeps them up to its share of one limit.
//
// When no worker can be started at all, the same jobs run on the page instead. The page is less
// responsive then, but the answers are the same.

import { tick, untrack } from 'svelte';
import {
  keepAtMost,
  sameCondition,
  tablesRead,
  type CharacterizedDevice,
  type ConditionRun,
  type AnyTable,
  type DeviceTable,
  type SheetRefHit,
  type SheetRefIndex,
  type TableHeader,
} from '@gmid/mostab-core';
import SheetWorker from './sheet.worker.ts?worker&inline';
import { tableUid } from './dashboard';
import { devicesOf, type Bench } from './families';
import {
  blockBytes,
  closeValues,
  files,
  plainHeader,
  heldTable,
  unread,
} from './tablevalues.svelte';
import type { ReadTable, Values } from './filereading';
import {
  jobConditions,
  jobRunner,
  type Checked,
  type DeviceOutline,
  type FromWorker,
  type JobKind,
  type JobReply,
  type JobRequest,
  type JobResults,
  type JobStep,
  type JobSteps,
  type SheetJob,
  type ToWorker,
  type WorkerReady,
} from './sheetjobs';

/** The order queued jobs run in: the verdict first, because everything on the panel reads it. While a
 *  length is searched, that is the verdict's numbers at the earlier length. The reasons of a found
 *  length wait until everything else on the panel is there. The device of an error is asked for by a
 *  click, so it comes before the errors still to calculate. A click also asks for the feasible range of
 *  a choice, how far a value from outside can go, and the map. The input range is one row and the errors
 *  are many jobs, so the row comes first. */
const PRIORITY: readonly JobKind[] = [
  'run',
  'find',
  'searched',
  'sens',
  'props',
  'sweep',
  'findwhy',
  'errordevice',
  'feasible',
  'worksover',
  'place',
  'map',
  'inputrange',
  'errors',
];

/** How long a superseded job may keep running before it is cancelled, in ms, counted from when
 *  its worker had loaded. About what an ordinary sheet takes, and well under the seconds a large
 *  one does. */
const GRACE_MS = 150;

export type JobOf<K extends JobKind> = Extract<SheetJob, { kind: K }>;

/** The request an answer belongs to, delivered with it: the job as it was asked for, and what the
 *  caller said the request is about (`about`, see SheetEvaluator.request). A caller reads whether
 *  an answer still belongs on screen from this, and from nothing it remembered on the side. */
export interface Answered<K extends JobKind, A = unknown> {
  job: JobOf<K>;
  about: A;
}

interface Pending {
  kind: JobKind;
  job: SheetJob;
  /** Identity of the request — job plus everything it reads — so asking again for exactly the
   *  same thing neither re-runs nor cancels it. */
  key: string;
  /** What the caller says the request is about; delivered back, never read here. */
  about: unknown;
  bench: Bench;
  primary: CharacterizedDevice;
  refs: SheetRefIndex;
  runs?: readonly ConditionRun[];
  deliver: (result: unknown, answered: Answered<JobKind>) => void;
  fail: (error: string) => void;
  onProgress?: (step: JobStep) => void;
}

interface Running extends Pending {
  id: number;
  /** Whether the worker has it. Until then the page reads its tables. */
  sent: boolean;
  /** The tables whose files were opened again for it, after a read of them failed. */
  reopened: string[];
  /** When its grace period began: when it was sent, or when the worker loaded if that was later. */
  started: number;
  /** A newer request of the same kind is queued behind it. */
  superseded: boolean;
}

/** What takes the messages of the page: a worker, or the page itself (pagePort). */
export interface Port extends Pick<Worker, 'postMessage' | 'terminate'> {
  /** Whether it can read parts of a file, known once it has loaded. */
  readonly readsFiles: Promise<boolean>;
}

/** The work of the worker done on the page, one message in each task, so that the page can redraw
 *  between them. */
export function pagePort(hear: (m: FromWorker) => void): Port {
  const run = jobRunner(hear);
  let open = true;
  return {
    postMessage: (m: ToWorker) => void setTimeout(() => open && run(m), 0),
    terminate: () => (open = false),
    readsFiles: Promise.resolve(false),
  };
}

/** `values` as `port` can read them. */
const readableBy = async (port: Port, values: Values): Promise<Values> =>
  values instanceof Blob && !(await port.readsFiles)
    ? new Uint8Array(await values.arrayBuffer())
    : values;

/** Starts a worker. `hear` gets what it says, and `ended` hears that it stopped by itself, with whether it had
 *  loaded. Throws where no worker can be started. */
function startWorker(
  hear: (m: FromWorker) => void,
  ended: (e: ErrorEvent, hadLoaded: boolean) => void,
  loaded: () => void = () => {},
): Port {
  const w = new SheetWorker();
  const { promise, resolve } = Promise.withResolvers<boolean>();
  let hasLoaded = false;
  w.onmessage = ({ data }: MessageEvent<FromWorker | WorkerReady>) => {
    if (!('ready' in data)) return hear(data);
    hasLoaded = true;
    resolve(data.readsFiles);
    loaded();
  };
  w.onerror = (e) => ended(e, hasLoaded);
  return {
    postMessage: w.postMessage.bind(w) as Port['postMessage'],
    terminate: () => w.terminate(),
    readsFiles: promise,
  };
}

/** A worker of its own for one piece of work, or the page where no worker can be started. `stopped` hears
 *  that the worker ended by itself. */
export function startPort(hear: (m: FromWorker) => void, stopped: (e: Error) => void): Port {
  try {
    return startWorker(hear, (e) => stopped(new Error(e.message)));
  } catch {
    return pagePort(hear);
  }
}

/** One piece of work about one table in a worker of its own: `ask` posts it, and `answer` picks what the
 *  worker says of it. Rejects when the table cannot be read or the worker stops. */
function askOnce<T>(
  ask: (port: Port) => Promise<void>,
  answer: (m: FromWorker) => T | undefined,
): Promise<T> {
  let port: Port | undefined;
  return new Promise<T>((resolve, reject) => {
    port = startPort((m) => {
      const a = answer(m);
      if (a !== undefined) resolve(a);
    }, reject);
    ask(port).catch(reject);
  }).finally(() => port?.terminate());
}

/** What a table says of itself, found again from `values` off the page's thread. */
export const checkValues = (t: AnyTable, values: Values): Promise<Checked['checked']> =>
  askOnce(
    async (port) => {
      const check = [plainHeader(t), await readableBy(port, values)] as [TableHeader, Values];
      port.postMessage({ check } satisfies ToWorker);
    },
    (m) => ('checked' in m ? m.checked : undefined),
  );

/** The same for a table on the bench. `t` can have another identity than the table `at` whose values it has. */
export async function checkTable(t: AnyTable, at: AnyTable = t): Promise<Checked['checked']> {
  const { table, values } = await heldTable(at);
  return checkValues({ ...plainHeader(t), parts: table.parts }, values);
}

/** The present form of a table that an earlier build stored, made off the page's thread. */
export const renewTable = (renew: DeviceTable): Promise<ReadTable> =>
  askOnce(
    async (port) => port.postMessage({ renew } satisfies ToWorker),
    (m) => ('renewed' in m ? m.renewed : undefined),
  );

/** How much the calculations of the page keep of what they read from the tables [bytes]. */
const LIMIT = 2 ** 31;
/** The workers that calculate now. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing that is rendered reads it
const calculating = new Set<Port>();

/** Gives each worker that calculates, and the page, an equal share of the limit. A worker that is busy gets
 *  its new share after its calculation. */
function shareLimit(change: () => void): void {
  change();
  const limit = LIMIT / (calculating.size + 1);
  keepAtMost(limit);
  for (const port of calculating) port.postMessage({ limit } satisfies ToWorker);
}

function plainRefs(refs: SheetRefIndex): [string, SheetRefHit][] {
  return [...refs].map(([k, hit]) => [
    k,
    'doc' in hit ? { doc: $state.snapshot(hit.doc) } : { ambiguous: [...hit.ambiguous] },
  ]);
}

/** A number per object the page has built (a sheet library, the answer of a run), so a request can
 *  name the one it means without serializing it. */
const ids = new WeakMap<object, number>();
let nextId = 0;
const idOf = (of: object): number => {
  let id = ids.get(of);
  if (id === undefined) ids.set(of, (id = ++nextId));
  return id;
};

export class SheetEvaluator {
  /** Which tables the worker keeps between jobs: every table of the devices the sheet reads, or
   *  only the ones the job evaluates. */
  readonly #keeps: 'devices' | 'job';
  #worker: Port | null = null;
  /** No worker could be started here, so jobs run on the page. */
  #inline = false;
  /** The tables that the current worker holds or is about to get, by id, each with its sending. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never rendered
  #given = new Map<string, Promise<void>>();
  /** The sheet library the current worker holds. */
  #refsSent: SheetRefIndex | null = null;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping; #busy is what renders
  #queue = new Map<JobKind, Pending>();
  #running: Running | null = null;
  /** The last answer delivered of each kind, with the request it answers. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never rendered
  #done = new Map<JobKind, { key: string; result: unknown }>();
  #seq = 0;
  #disposed = false;
  /** Which kinds of job are waiting or running, in PRIORITY order — the panel's busy indicator.
   *  Reassigned only when the set changes, so a request that changes nothing does not make the
   *  panel update. */
  #busy = $state.raw<readonly JobKind[]>([]);

  constructor(keeps: 'devices' | 'job' = 'devices') {
    this.#keeps = keeps;
  }

  /** Whether a job of `kind` (or, with no kind, any job) is waiting or running. */
  busy(kind?: JobKind): boolean {
    return kind === undefined ? this.#busy.length > 0 : this.#busy.includes(kind);
  }

  /**
   * Ask for `job`, replacing any earlier request of its kind that has not started. `deliver`
   * receives the answer with the request it answers (Answered): the job, and `ctx.about` — what
   * the caller says this request is about, which it compares with what it shows now. Answers of
   * one kind arrive in the order they were asked for, so the last one delivered is always the
   * latest that finished; a job that was cancelled (superseded past its grace, or withdrawn) is
   * never delivered. A request whose answer was the last one delivered is answered again at once
   * from that answer, so asking for the same thing again (after an unrelated change, or after
   * going back to an earlier value) does not run it twice. An answer that serves a later request
   * with the same key is delivered as that request's. `fail` is called for a job that could not
   * run at all (the core itself never throws).
   */
  request<K extends JobKind, A = undefined>(
    job: JobOf<K>,
    ctx: {
      bench: Bench;
      primary: CharacterizedDevice;
      refs: SheetRefIndex;
      runs?: readonly ConditionRun[];
      about?: A;
      /** Hears what the job says while it runs. */
      onProgress?: (step: K extends keyof JobSteps ? JobSteps[K] : never) => void;
    },
    deliver: (result: JobResults[K], answered: Answered<K, A>) => void,
    fail: (error: string) => void = () => {},
  ): void {
    if (this.#disposed) return;
    const snap = $state.snapshot(job) as SheetJob;
    const key = `${JSON.stringify(snap)}|${ctx.bench.revision}|${idOf(ctx.refs)}|${ctx.runs ? idOf(ctx.runs) : ''}`;
    const { about, onProgress, ...bench } = ctx;
    const done = this.#done.get(job.kind);
    if (done?.key === key) {
      // This request was already answered. Withdraw any newer request of this kind, so that its
      // answer cannot arrive after this one.
      this.cancel(job.kind);
      deliver(done.result as JobResults[K], { job: snap as JobOf<K>, about: about as A });
      return;
    }
    const p: Pending = {
      kind: job.kind,
      job: snap,
      key,
      about,
      ...bench,
      onProgress: onProgress as Pending['onProgress'],
      deliver: deliver as unknown as Pending['deliver'],
      fail,
    };
    const running = this.#running;
    if (running?.kind === job.kind && running.key === key) {
      // The running job already answers this request. Send its answer to this caller, as this
      // request's, and drop any request of this kind queued since, because this one replaces it.
      running.deliver = p.deliver;
      running.fail = p.fail;
      running.about = p.about;
      running.onProgress = p.onProgress;
      running.superseded = false;
      this.#queue.delete(job.kind);
      this.#mark();
      return;
    }
    const isQueued = this.#queue.get(job.kind)?.key === key;
    this.#queue.set(job.kind, p);
    if (isQueued) return;
    if (running?.kind === job.kind) this.#supersede(running);
    this.#settle();
  }

  /** Withdraw the request of `kind`, because its answer is no longer needed. If that job is
   *  running, its worker is stopped. */
  cancel(kind: JobKind): void {
    this.#queue.delete(kind);
    if (this.#running?.kind === kind) this.#abandon(this.#running);
    this.#settle();
  }

  /** A newer request of the running job's kind is queued. Cancel the running job when its grace
   *  period ends, unless it has finished, or been requested again, by then. */
  #supersede(job: Running): void {
    if (job.superseded) return; // its cancellation is already timed
    if (!job.sent) return this.#abandon(job);
    job.superseded = true;
    const kill = (): void => {
      if (this.#running !== job || !job.superseded) return;
      // The grace period restarts when a new worker finishes loading, so check it again.
      const left = GRACE_MS - (performance.now() - job.started);
      if (left > 0) {
        setTimeout(kill, left);
        return;
      }
      this.#restart();
      this.#settle();
    };
    kill();
  }

  /** Give back the memory of the worker while there is nothing to run. The next job starts
   *  another. Several callers share a worker, so it stops only after each of them had its turn to ask. */
  release(): void {
    void tick().then(() => {
      if (!this.#running && !this.#queue.size) this.#restart();
    });
  }

  /** Stop all work, because the panel has been closed. */
  dispose(): void {
    this.#disposed = true;
    this.#queue.clear();
    this.#restart();
    this.#mark();
  }

  /** Leave the running job. One that the worker does not have yet costs nothing: the worker keeps the
   *  tables that it got for it. */
  #abandon(job: Running): void {
    if (job.sent) this.#restart();
    else this.#running = null;
  }

  /** Stop the running job by terminating the worker it runs in; the next pump starts another. */
  #restart(): void {
    this.#running = null;
    this.#stopWorker();
  }

  #stopWorker(): void {
    const worker = this.#worker;
    worker?.terminate();
    if (worker && calculating.has(worker)) shareLimit(() => calculating.delete(worker));
    this.#worker = null;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never rendered
    this.#given = new Map();
    this.#refsSent = null;
  }

  /** Start the next job if nothing is running, then bring the busy indicator up to date. */
  #settle(): void {
    this.#pump();
    this.#mark();
  }

  #mark(): void {
    const busy = PRIORITY.filter((k) => this.#queue.has(k) || this.#running?.kind === k);
    // Read untracked: a job is asked for inside an effect, which would otherwise run again each time
    // the busy state changes, and so ask again without end for a job that keeps failing.
    if (busy.join() !== untrack(() => this.#busy).join()) this.#busy = busy;
  }

  #port(): Port {
    return (this.#worker ??= this.#inline ? this.#onPage() : this.#spawn());
  }

  #onPage(): Port {
    const port = pagePort((m) => this.#hear(port, m));
    return port;
  }

  #spawn(): Port {
    // If the worker stops with an error, its job is lost. If it stopped before it finished
    // loading, this browser cannot run the worker, so every later job runs on the page. If it
    // stopped later (for example, out of memory), the job is reported as failed and the other
    // jobs continue.
    const ended = (e: ErrorEvent, hadLoaded: boolean): void => {
      e.preventDefault();
      if (port !== this.#worker) return;
      const job = this.#running;
      this.#restart();
      if (!hadLoaded) this.#inline = true;
      if (job) {
        // Run the job on the page instead, unless a newer request of its kind replaced it.
        if (this.#inline) {
          if (!this.#queue.has(job.kind)) this.#queue.set(job.kind, job);
        } else job.fail(e.message || 'the evaluation worker stopped');
      }
      this.#settle();
    };
    // Start the job's grace period once the worker has loaded, so that time is not counted.
    const loaded = (): void => {
      if (port === this.#worker && this.#running) this.#running.started = performance.now();
    };
    let port: Port;
    try {
      port = startWorker((m) => this.#hear(port, m), ended, loaded);
    } catch {
      this.#inline = true;
      return this.#onPage();
    }
    shareLimit(() => calculating.add(port));
    return port;
  }

  #hear(port: Port, m: FromWorker): void {
    const job = this.#running;
    if (port !== this.#worker || !job || !('id' in m) || m.id !== job.id) return; // a job since abandoned
    if ('progress' in m) job.onProgress?.(m.progress);
    else if (!m.ok && m.unread !== undefined) {
      this.#stopWorker();
      void this.#reopen(job, m.unread, m.error);
    } else this.#finish(job, m);
  }

  #finish(job: Running, r: JobReply): void {
    this.#running = null;
    if (r.ok) {
      this.#done.set(job.kind, { key: job.key, result: r.result });
      job.deliver(r.result, { job: job.job as JobOf<JobKind>, about: job.about });
    } else job.fail(r.error);
    this.#settle();
  }

  /** A part of the table `uid` could not be read. Its file can have a new date or another place, so the job runs
   *  once more where the same table is there. */
  async #reopen(job: Running, uid: string, error: string): Promise<void> {
    const isAgain = job.reopened.includes(uid);
    if (!isAgain && (await files.again(uid))) {
      if (this.#running !== job) return;
      job.reopened.push(uid);
      job.sent = false;
      void this.#send(job, this.#port());
      return;
    }
    if (!unread.has(uid)) closeValues(uid, isAgain ? 'damaged' : 'lost');
    await this.#endUnread(job, error);
  }

  /** End a job for which a table could not be read. The bench now leaves that table out, so a caller whose
   *  request reads the bench asks again first. */
  async #endUnread(job: Running, error: string): Promise<void> {
    await tick();
    if (this.#running === job) this.#finish(job, { id: job.id, ok: false, error });
  }

  #pump(): void {
    if (this.#running || this.#disposed) return;
    const kind = PRIORITY.find((k) => this.#queue.has(k));
    if (kind === undefined) return;
    const p = this.#queue.get(kind) as Pending;
    this.#queue.delete(kind);
    const id = ++this.#seq;
    const started = performance.now();
    this.#running = { ...p, id, sent: false, reopened: [], started, superseded: false };
    void this.#send(this.#running, this.#port());
  }

  /** Give the worker the tables that `job` evaluates and it does not hold yet, and then the job. */
  async #send(job: Running, port: Port): Promise<void> {
    const { request, evaluated, keep } = this.#message(job);
    // The worker keeps only the tables of the devices this sheet reads, so a panel holds a copy
    // of what it evaluates rather than of the whole bench.
    for (const uid of [...this.#given.keys()]) if (!keep.has(uid)) this.#given.delete(uid);
    port.postMessage({ keep: [...keep] } satisfies ToWorker);
    try {
      for (const t of evaluated) {
        await this.#give(port, t);
        if (this.#running !== job) return; // withdrawn, or replaced by a newer request
      }
    } catch (err) {
      return this.#endUnread(job, (err as Error).message);
    }
    if (this.#refsSent !== job.refs) {
      request.refs = plainRefs(job.refs);
      this.#refsSent = job.refs;
    }
    job.sent = true;
    job.started = performance.now();
    port.postMessage(request);
  }

  #give(port: Port, t: AnyTable): Promise<void> {
    const given = this.#given;
    const uid = tableUid(t);
    let giving = given.get(uid);
    if (!giving) {
      const give = async (): Promise<void> => {
        const { table, values } = await heldTable(t);
        const readable = port.readsFiles.then((can) => (can ? values : blockBytes(t)));
        port.postMessage({ table: [uid, table, await readable] } satisfies ToWorker);
      };
      giving = give();
      giving.catch(() => given.delete(uid));
      given.set(uid, giving);
    }
    return giving;
  }

  /** The request for `p`: its job, an outline of the devices it reads, the tables that it evaluates,
   *  and which tables the worker keeps for it. */
  #message(p: Running): { request: JobRequest; evaluated: AnyTable[]; keep: Set<string> } {
    const { devices, bindings, byPolarity } = devicesOf(p.job.doc, {
      primary: p.primary,
      deviceOf: p.bench.deviceOf,
      refs: p.refs,
    });
    const outlines = [...devices.values()].map((d): DeviceOutline => ({
      // The members the nominal rule set aside are for the bench's own display (the QA list), not for a run.
      ...$state.snapshot({
        ...d,
        conditions: [],
        nominalPassedOver: undefined,
      }),
      conditions: d.conditions.map(tableUid),
    }));
    // The job evaluates each device's table at each condition it asks about and of each finger width in
    // the sheet, so a job at one condition of a nine-condition device reads one table, not nine.
    const conditions = jobConditions(p.job);
    const evaluated = tablesRead(p.job.doc, p.primary, conditions, p.bench.deviceOf, {
      refs: p.refs,
      ...(p.job.kind === 'sweep' ? { sweep: p.job.param } : {}),
    });
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- scratch for one message
    const full = new Set(evaluated.map(tableUid));
    const headers = [...devices.values()].flatMap((d) =>
      d.conditions.flatMap((t): [string, TableHeader][] => {
        const uid = tableUid(t);
        return full.has(uid) ? [] : [[uid, plainHeader(t)]];
      }),
    );
    return {
      evaluated,
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- scratch for one message
      keep: this.#keeps === 'job' ? full : new Set(outlines.flatMap((o) => o.conditions)),
      request: {
        id: p.id,
        job: p.job,
        headers,
        devices: outlines,
        primary: p.primary.deviceUid,
        bindings: [...bindings],
        ...(byPolarity ? { byPolarity } : {}),
        ...(p.runs
          ? { runs: p.runs.filter((r) => conditions.some((k) => sameCondition(k, r.key))) }
          : {}),
      },
    };
  }
}
