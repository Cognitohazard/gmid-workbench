// The sheet panel's evaluations, as data: what to run, the function that runs it (runJob), and what
// answers the page's messages (jobRunner). The worker (sheet.worker.ts) answers them off the page's
// thread, and where no worker can be started the page answers them itself. The calculations are the
// core's; this file only maps each job to one core call.
//
// No DOM and no Svelte: the worker bundle imports this file.

import {
  choiceMap,
  devicePropertySensitivities,
  feasibleRange,
  foundFor,
  headerOf,
  inBlock,
  inMemory,
  inputRanges,
  keepAtMost,
  projectingResolver,
  runConditions,
  searchedRanges,
  searchLengths,
  sameCondition,
  sheetSensitivities,
  sweepAtCondition,
  sweepSheet,
  preflightCondition,
  tableErrorDevice,
  tableErrors,
  tableIn,
  validate,
  validateFile,
  valuesOf,
  worksOver,
  type AnyTable,
  type BlockSource,
  type CharacterizedDevice,
  type ChoiceMap,
  type ConditionKey,
  type ConditionRun,
  type ConditionSweep,
  type DeviceLookup,
  type DeviceTable,
  type FeasibleRange,
  type FindProgress,
  type FindResult,
  type InputRange,
  type LengthsSearch,
  type LinedSheet,
  type PointTableErrors,
  type ReadBetween,
  type Settings,
  type SheetDoc,
  type SheetRefHit,
  type SheetRefIndex,
  type SheetSensitivity,
  type SearchedRange,
  type PropertySensitivities,
  type TableErrorOf,
  type TableHeader,
  type WorksOver,
} from '@gmid/mostab-core';
import { describeBinding } from './families';
import { broughtUpToDate } from './earliertables';
import {
  checkedEntry,
  partReader,
  readFile,
  readTable,
  type CheckedEntry,
  type FileOrder,
  type FileReply,
  type ReadTable,
  type Values,
} from './filereading';

/** A job at every condition of a run. */
interface RunJob<K> {
  kind: K;
  doc: SheetDoc | LinedSheet;
  keys: ConditionKey[];
  base?: ConditionKey;
  settings: Settings;
}

/**
 * One evaluation the panel asks for. Each is exactly one core call:
 *  - `run`: the verdict — every asked condition, through `runConditions`. The errors of `errors` can still
 *    change a verdict that says so (`withTableErrors`);
 *  - `find`: the lengths that the sheet gives to the search, at the conditions of its run
 *    (`searchLengths`);
 *  - `findwhy`: the same lengths with all their reasons, which cost more evaluations;
 *  - `sweep`: the 1-D margin chart at one condition — the design sized there at every sample, or,
 *    given a different `base`, sized at `base` and held there (`sweepAtCondition`);
 *  - `map`: the map of two choices at the conditions of a run (`choiceMap`);
 *  - `place`: one design of that map at the same conditions, through `runConditions`. Its sheet has the
 *    two values typed;
 *  - `sens`: how each check and each result moves with each choice of the designer, at one condition
 *    (`sheetSensitivities`);
 *  - `searched`: where the feasible range of each choice is looked for, at the conditions of the run
 *    (`searchedRanges`). It takes one evaluation at most;
 *  - `feasible`: the feasible range of one choice at those conditions (`feasibleRange`);
 *  - `worksover`: how far one value from outside the circuit can go at those conditions, with the
 *    design held (`worksOver`);
 *  - `props`: how each result leans on each small-signal property of each device, at one
 *    condition, with the design held;
 *  - `errors`: how far the results at one condition can be off because of the spacing of the table
 *    points (`tableErrors`), at the centre of the condition or at the ends of the operating range;
 *  - `errordevice`: the device that causes most of one of those errors (`tableErrorDevice`);
 *  - `inputrange`: the input voltages at which every transistor stays in saturation, at one condition
 *    (`inputRanges`).
 * The last three are about the result of a `run`, which they take from the bench (JobBench.runs).
 * A condition is always read off the primary device, and every other binding is projected to it.
 * Every job carries the solver settings it runs under, so a changed setting is a different job.
 */
export type SheetJob =
  | RunJob<'run'>
  | RunJob<'find'>
  | RunJob<'findwhy'>
  | RunJob<'searched'>
  | (RunJob<'feasible'> & { param: string })
  | (RunJob<'worksover'> & { param: string })
  | (RunJob<'map'> & { param: string; param2: string })
  | RunJob<'place'>
  | {
      kind: 'sweep';
      doc: SheetDoc | LinedSheet;
      param: string;
      at: ConditionKey;
      base?: ConditionKey;
      points: number;
      /** Whether each sample is also asked at every point of the operating range. */
      range: 'checked' | 'not-checked';
      settings: Settings;
    }
  | {
      kind: 'sens';
      doc: SheetDoc | LinedSheet;
      at: ConditionKey;
      check?: string;
      settings: Settings;
    }
  | { kind: 'props'; doc: SheetDoc | LinedSheet; at: ConditionKey; settings: Settings }
  | {
      kind: 'errors';
      doc: SheetDoc | LinedSheet;
      at: ConditionKey;
      base: ConditionKey;
      points: 'centre' | 'ends';
      settings: Settings;
    }
  | {
      kind: 'errordevice';
      doc: SheetDoc | LinedSheet;
      at: ConditionKey;
      base: ConditionKey;
      /** The errors of the point, with the one asked about. */
      errors: PointTableErrors;
      of: TableErrorOf;
      settings: Settings;
    }
  | {
      kind: 'inputrange';
      doc: SheetDoc | LinedSheet;
      at: ConditionKey;
      base: ConditionKey;
      settings: Settings;
    };

export type JobKind = SheetJob['kind'];

/** The conditions a job evaluates at: every condition it asks about, and the one a run or a held
 *  sweep sizes its design at. A table at any other condition is never evaluated by it. */
export function jobConditions(job: SheetJob): ConditionKey[] {
  switch (job.kind) {
    case 'run':
    case 'find':
    case 'findwhy':
    case 'searched':
    case 'feasible':
    case 'worksover':
    case 'map':
    case 'place':
      return job.base ? [...job.keys, job.base] : [...job.keys];
    case 'sweep':
    case 'errors':
    case 'errordevice':
    case 'inputrange':
      return job.base ? [job.at, job.base] : [job.at];
    case 'sens':
    case 'props':
      return [job.at];
  }
}

/** What each kind of job answers with. */
export interface JobResults {
  run: ConditionRun[];
  find: FindResult;
  findwhy: FindResult;
  searched: Map<string, SearchedRange | undefined>;
  feasible: FeasibleRange;
  worksover: WorksOver;
  map: ChoiceMap;
  place: ConditionRun[];
  sweep: ConditionSweep | null;
  sens: SheetSensitivity[] | null;
  props: PropertySensitivities | null;
  errors: PointTableErrors[];
  errordevice: ReadBetween | undefined;
  inputrange: InputRange[];
}

/** What a job says while it runs: a search, each length that it evaluates, and a map, what it holds
 *  after each row. */
export interface JobSteps {
  find: FindProgress;
  findwhy: FindProgress;
  map: ChoiceMap;
}
export type JobStep = JobSteps[keyof JobSteps];

/** Everything a job reads besides itself: the device the panel belongs to, how a sheet's device
 *  binding is matched to a device, and the sheet library references resolve against. */
export interface JobBench {
  primary: CharacterizedDevice;
  deviceOf: DeviceLookup;
  refs: SheetRefIndex;
  /** The answered run that a job is about, where it is about one. */
  runs?: readonly ConditionRun[];
}

/** The last search that ran here. Its reasons are asked for after the verdict of what it found, and
 *  they reuse every length that it evaluated. */
let searched: LengthsSearch | undefined;

/** Run one job. Never throws on a well-formed job: the core calls it makes do not. `onStep` hears what
 *  the job says while it runs. */
export function runJob(
  job: SheetJob,
  { primary, deviceOf, refs, runs }: JobBench,
  onStep?: (step: JobStep) => void,
): JobResults[JobKind] {
  /** The table that the sheet itself is on at a condition, with what gives each transistor its own.
   *  Undefined where the device of the sheet has no table there. The sheet itself can be on none where
   *  each transistor has a finger width of its own. */
  const at = (key: ConditionKey) => {
    const own = preflightCondition(job.doc, primary, key, deviceOf, refs);
    if (own.issues.some((i) => !('block' in i && i.block !== undefined))) return undefined;
    return {
      table: valuesOf(own.primary),
      resolve: projectingResolver(deviceOf, key, primary),
    };
  };
  const { settings } = job;
  switch (job.kind) {
    case 'run':
      // The design's own run keeps every device's full operating point, for the panel to show. The panel
      // compares its misses with the table errors, which come after it (`errors`).
      return runConditions(job.doc, primary, job.keys, deviceOf, refs, job.base, {
        settings,
        operatingPoint: true,
        trial: true,
      });
    case 'find':
    case 'findwhy': {
      const asked = [job.doc, primary, job.keys, deviceOf, refs, job.base] as const;
      if (job.kind === 'find' || searched?.result.for !== foundFor(...asked, { settings }))
        searched = searchLengths(...asked, { settings, onProgress: onStep });
      return job.kind === 'find' ? searched.result : searched.reasons();
    }
    case 'searched':
      return searchedRanges(job.doc, primary, job.keys, deviceOf, refs, job.base, { settings });
    case 'feasible':
      return feasibleRange(job.param, job.doc, primary, job.keys, deviceOf, refs, job.base, {
        settings,
      });
    case 'worksover':
      return worksOver(job.param, job.doc, primary, job.keys, deviceOf, refs, job.base, {
        settings,
      });
    case 'map':
      return choiceMap(
        [job.param, job.param2],
        job.doc,
        primary,
        job.keys,
        deviceOf,
        refs,
        job.base,
        { settings, onRow: onStep },
      );
    case 'place':
      return runConditions(job.doc, primary, job.keys, deviceOf, refs, job.base, {
        settings,
        trial: true,
      });
    case 'sweep': {
      const here = at(job.at);
      if (!here) return null;
      if (job.base && !sameCondition(job.base, job.at))
        return sweepAtCondition(job.doc, job.param, primary, job.at, deviceOf, refs, {
          base: job.base,
          points: job.points,
          settings,
          windows: true,
          range: job.range,
        });
      const { table, resolve } = here;
      const sweep = sweepSheet(job.doc, job.param, table, job.points, resolve, undefined, {
        settings,
        windows: true,
        range: job.range,
      });
      return { ...sweep, key: job.at, base: job.at, design: 'sized' };
    }
    case 'sens': {
      const here = at(job.at);
      return here
        ? sheetSensitivities(job.doc, here.table, here.resolve, {
            refs,
            settings,
            ...(job.check !== undefined ? { check: job.check } : {}),
          })
        : null;
    }
    case 'props': {
      const here = at(job.at);
      return here
        ? devicePropertySensitivities(job.doc, here.table, here.resolve, {
            refs,
            settings,
          })
        : null;
    }
    case 'errors':
      return tableErrors(job.doc, primary, job.at, deviceOf, refs, job.base, {
        settings,
        runs,
        points: job.points,
      });
    case 'errordevice':
      return tableErrorDevice(
        job.doc,
        primary,
        job.at,
        deviceOf,
        refs,
        job.base,
        job.errors,
        job.of,
        { settings, runs },
      );
    case 'inputrange':
      return inputRanges(job.doc, primary, job.at, deviceOf, refs, job.base, { settings, runs });
  }
}

// ── Between the page and the worker ───────────────────────────────────────────────────────────

/** What the page sends. Before a job come the tables that the worker is to `keep`, which drops every
 *  other one, and then each table that the job evaluates and the worker does not hold, one to a
 *  message. `check` asks for what an entry says of a table (TableEntry), `renew` for the present form of a
 *  table that an earlier build stored, and `file` for the table of a file (filereading.ts). */
export type ToWorker =
  /** How much the worker keeps of what it reads from the tables [bytes]. */
  | { limit: number }
  | { keep: string[] }
  | { table: [uid: string, table: TableHeader, values: Values] }
  /** `name` is the file of the table, for the findings that name it. */
  | { check: [table: TableHeader, values: Values, name?: string] }
  | { renew: DeviceTable }
  | { file: FileOrder }
  | JobRequest;

/** A device with its tables replaced by their ids: the worker holds the tables themselves, sent
 *  once each, so a request carries only this outline. */
export interface DeviceOutline extends Omit<
  CharacterizedDevice,
  'conditions' | 'nominalPassedOver'
> {
  conditions: string[];
}

export interface JobRequest {
  id: number;
  job: SheetJob;
  /** Every table of the request's devices that the job does not evaluate (jobConditions, tablesRead),
   *  without its values. Projection reads that much of every condition of a device:
   *  `tableAt` matches identities, and `canProjectAt` compares axes. */
  headers: [string, TableHeader][];
  /** The sheet library, when it changed since the worker last received it. */
  refs?: [string, SheetRefHit][];
  /** The runs that the job is about, at the conditions it evaluates (JobBench.runs). */
  runs?: ConditionRun[];
  /** The primary device and every device a binding in the sheet names. */
  devices: DeviceOutline[];
  primary: string;
  /** Each binding string the sheet uses → the device it names on the bench (absent: none). */
  bindings: [string, string][];
  /** The bench's devices of each channel type in the primary's process, by binding (the lookup's
   *  byPolarity), for a block bound by its declared type; a device that answers alone is among
   *  `devices`, and its binding among `bindings`. */
  byPolarity?: ['n' | 'p', string[]][];
}

export type JobReply =
  | { id: number; ok: true; result: JobResults[JobKind] }
  /** `unread` is a table whose values could not be read. The calculation gives no result then, because it can
   *  have gone on without a value that is there. */
  | { id: number; ok: false; error: string; unread?: string };

/** What the worker says while job `id` runs, before its reply. */
export interface JobProgress {
  id: number;
  progress: JobStep;
}

/** The reply to job `id`: what `run` answers, or the error it threw. The one shape the worker and
 *  the page reply in, so the two paths cannot report a failure differently. */
export function jobReply(id: number, run: () => JobResults[JobKind]): JobReply {
  try {
    return { id, ok: true, result: run() };
  } catch (err) {
    return { id, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** What the worker says once, as soon as it has loaded: from then on it can run jobs here. */
export interface WorkerReady {
  ready: true;
  /** It can read a part of a file. Where it can't, the page gives it whole tables. */
  readsFiles: boolean;
}

/** The answer to `check`: what the entry of the table says now, or `unread` where its values are not the ones
 *  that were stored. */
export interface Checked {
  checked: CheckedEntry | 'unread';
}

/** The answer to `renew`. */
export interface Renewed {
  renewed: ReadTable;
}

/** Every answer to a message of the page. */
export type FromWorker = JobReply | JobProgress | Checked | Renewed | FileReply;

/** The block that `values` hold. */
function sourceIn(values: Values): BlockSource {
  if (values instanceof Uint8Array) return inMemory(values);
  const readPart = partReader()!;
  return { read: (from, to) => readPart(values, from, to), isInMemory: false };
}

/** What the entry of a table says, from its values alone. */
function checkedAgain(table: DeviceTable, name?: string): Checked['checked'] {
  try {
    // The import gave the table what a calculation has to know of all its values. A copy of the grid is
    // without it, so an earlier build's answers don't come back.
    const bare = { ...table, grid: { ...table.grid } };
    const { facts } = headerOf(bare);
    const { formerHash } = headerOf(table).facts;
    return {
      table: { ...headerOf(table), facts: { ...facts, formerHash } },
      warnings: validateFile(bare, name),
    };
  } catch {
    return 'unread';
  }
}

/** What answers the messages of the page. It holds the tables it was sent, by id, so a request carries
 *  only the sheet and an outline of the bench. `post` can hand arrays over in place of copying them. */
export function jobRunner(
  post: (m: FromWorker, handedOver?: Transferable[]) => void,
): (m: ToWorker) => void {
  const tables = new Map<string, DeviceTable>();
  let refs: SheetRefIndex = new Map();
  /** The table of which a part could not be read. */
  let unread: string | undefined;
  /** A table that is read until a part of any table can't be. */
  const tableWith = (uid: string, header: TableHeader, values: Values): DeviceTable => {
    const source = sourceIn(values);
    return tableIn(header, {
      ...source,
      read: (from, to) => {
        if (unread !== undefined) throw new Error('The calculation is stopped.');
        return source.read(from, to);
      },
      failed: () => (unread ??= uid),
    });
  };
  const run = (m: JobRequest): JobReply => {
    const reply = jobReply(m.id, () =>
      runJob(m.job, benchOf(m, tables, refs), (progress) => {
        if (unread === undefined) post({ id: m.id, progress });
      }),
    );
    if (unread === undefined) return reply;
    // What was calculated since then can rest on a value that is missing, also what the search keeps.
    searched = undefined;
    tables.clear();
    const failed = { id: m.id, ok: false, error: 'a table could not be read', unread } as const;
    unread = undefined;
    return failed;
  };
  return (m) => {
    if ('limit' in m) keepAtMost(m.limit);
    else if ('keep' in m) {
      const keep = new Set(m.keep);
      for (const uid of [...tables.keys()]) if (!keep.has(uid)) tables.delete(uid);
    } else if ('table' in m) tables.set(m.table[0], tableWith(...m.table));
    else if ('check' in m) {
      const [header, values, name] = m.check;
      post({ checked: checkedAgain(tableIn(header, sourceIn(values)), name) });
    } else if ('renew' in m) {
      const table = broughtUpToDate(m.renew);
      const renewed = readTable(inBlock(table), validate(table));
      post({ renewed }, [renewed.values.buffer]);
    } else if ('file' in m) readFile(m.file, post);
    else {
      if (m.refs) refs = new Map(m.refs);
      post(run(m));
    }
  };
}

/** The bench that a request describes, on the tables that were sent. */
function benchOf(
  m: JobRequest,
  tables: ReadonlyMap<string, DeviceTable>,
  refs: SheetRefIndex,
): JobBench {
  const headers = new Map(m.headers);
  const table = (uid: string): AnyTable => {
    const t = tables.get(uid) ?? headers.get(uid);
    if (!t) throw new Error(`sheet worker: table ${uid} was never sent`);
    return t;
  };
  const devices = new Map(
    m.devices.map((o): [string, CharacterizedDevice] => [
      o.deviceUid,
      {
        ...o,
        conditions: o.conditions.map(table),
      },
    ]),
  );
  const primary = devices.get(m.primary);
  if (!primary) throw new Error('sheet worker: the primary device was not sent');
  const bound = new Map(m.bindings);
  // Named the way the page's own lookup names a binding, so a message written here reads the same.
  const deviceOf = Object.assign(
    (binding: string): CharacterizedDevice | undefined => {
      const uid = bound.get(binding);
      return uid === undefined ? undefined : devices.get(uid);
    },
    {
      nameOf: describeBinding,
      ...(m.byPolarity
        ? {
            byPolarity: (t: 'n' | 'p'): readonly string[] =>
              m.byPolarity!.find(([k]) => k === t)?.[1] ?? [],
          }
        : {}),
    },
  );
  return { primary, deviceOf, refs, runs: m.runs };
}
