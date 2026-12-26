// What a sheet panel calculates: which jobs run and when, which answer still belongs to the sheet, the
// table errors of the result, and the jobs that stopped on an error.
//
// The jobs run in two workers. The first one gives the verdict and what the screen waits for. The second
// one gives what is calculated after the result is on the screen. The last answer stays until the next
// one arrives.
//
// The parts of the panel read the results here (Calculation). They start no job: a host that the panel
// creates asks for each (CalculationHost), because the job of a part would go to the worker before the
// verdict.
//
// Call once during component init (it registers $effect).

import {
  addressOf,
  aggregateConditionRuns,
  conditionLabelIn,
  conditionTextIn,
  finds,
  openLength,
  paramLabelOf,
  sameCondition,
  selectedRange,
  selectionRun,
  sheetFile,
  stopOf,
  withFound,
  withTableErrors,
  type CharacterizedDevice,
  type ConditionAggregate,
  type ConditionIssue,
  type ConditionKey,
  type ConditionRun,
  type CornerSelection,
  type DesignVerdict,
  type LinedSheet,
  type Settings,
  type SheetResult,
  type SheetVar,
  type Verdict,
} from '@gmid/mostab-core';
import { untrack } from 'svelte';
import { designVerdict } from './designresults';
import { errorHost, type ErrorHost, type ErrorPoint, type ErrorQuestion } from './errorHost.svelte';
import type { Bench } from './families';
import type { FileHost } from './fileHost.svelte';
import { openEntries, type OpenEntries } from './filerows';
import { lengthSearch, type LengthSearchHost } from './lengthSearch.svelte';
import { rangeQueue, type RangeQueue } from './rangeQueue.svelte';
import { SheetEvaluator, type Answered, type JobOf } from './sheetEvaluator.svelte';
import type { JobKind, JobResults } from './sheetjobs';
import { solverSettings } from './solver.svelte';
import { keptSentence, type KeptLength } from './sweepwords';
import { shownAs, type ShownVerdict } from './verdict';

/** The jobs that a panel asks for itself. The other jobs are asked for, and their failures said, by the
 *  table errors (errorHost). */
export type PanelJob = Exclude<JobKind, 'errors' | 'errordevice'>;

/** What each kind of job gives, as the subject of a sentence. */
const JOB_WORDS: Record<PanelJob, string> = {
  run: 'The evaluation of this sheet',
  sweep: 'The sweep',
  map: 'The map',
  place: 'The design at a place on the map',
  sens: 'The calculation of the changes for 1\u00a0%',
  searched: 'The preparation of the range of each choice',
  feasible: 'The search for the values that a choice can have',
  worksover: 'The search for how far a value from outside the circuit can go',
  props: 'The readout of the device properties',
  find: 'The search for a length',
};

export interface CalculationOpts {
  readonly bench: () => Bench;
  /** The open sheet. */
  readonly files: FileHost;
  /** A point of a run as the panel names it. */
  readonly pointName: (key: ConditionKey, rangeEnd: string | undefined) => string;
}

/** What a run of the sheet reads. It is a new object when any of it changes, so an answer that was asked
 *  about this object is about the inputs as they are now. */
export interface RunInputs {
  readonly slot: number;
  /** The sheet as every evaluation reads it: its operating range cut to the selection. */
  readonly doc: LinedSheet;
  readonly keys: readonly ConditionKey[];
  readonly base: ConditionKey | undefined;
  readonly settings: Settings;
  readonly primary: CharacterizedDevice | undefined;
  readonly tables: string;
}

/** What the panel and its parts read of the calculation. */
export interface Calculation {
  /** Whether a job of this kind waits or runs in the first worker. */
  busy(kind: JobKind): boolean;
  /** The jobs that stopped before they gave an answer, each as the sentences of its line in the error
   *  banner. An entry stays until a job of its kind answers, or is no longer asked for. */
  readonly stoppedLines: readonly string[];

  /** The length that the sheet leaves open to the search. */
  readonly search: LengthSearchHost;
  /** The numbers on screen are not the design's: a length is being found, or the design at the length
   *  just found is being calculated. They are then grey, with no mark of pass or fail and no verdict. */
  readonly waiting: boolean;
  /** The found length that every sample of a sweep and every design of a map keeps, because the search does
   *  not run again at each value, and what is said of it. It is read from the sheet that the sweep or the
   *  map was made from. */
  keptBy(
    job:
      | {
          readonly doc: Pick<LinedSheet, 'params'>;
          readonly param: string;
          readonly param2?: string;
        }
      | undefined,
  ): { length?: KeptLength; note: string };

  /** Which sheet the panel holds: a new number each time a sheet is picked into it, while an edit keeps
   *  it. A verdict belongs on screen only while it answers this sheet, so picking another sheet does not
   *  show the previous one's verdict while the new one is evaluated — however the two are titled. */
  readonly sheetSlot: number;
  /** Says that another sheet is picked into the panel. */
  changeSheet(): void;
  /** The sheet as every text on the panel reads it. Each length that is left to the tool is at the value
   *  that the panel shows for it. */
  readonly shownSheet: LinedSheet;
  /** A param as every evaluation reads it: a length given to the search is at the value the panel shows
   *  for it, and at no number where none was found. */
  shownParam(name: string): SheetVar | undefined;
  /** The resolved tree with its operating range cut to the bench's corner selection, the sheet the sweep
   *  and the map read. */
  readonly rrCut: LinedSheet;

  /** A condition as the panel names it: the primary device's table there says which of its corner and
   *  temperature its file declared, and a filled-in one is marked. condLabel is the key attributes and
   *  stored selections compare (`ss@-40`); condText is what a reader reads. */
  condLabel(key: ConditionKey): string;
  condText(key: ConditionKey): string;
  /** Every condition the primary device holds, in load order. */
  readonly conditions: readonly ConditionKey[];
  readonly nominalKey: ConditionKey | undefined;
  /** The corner run that the selection asks for (core selectionRun): the sheet with its range cut to the
   *  selection, the conditions named, and the base the design is sized at. A named condition that is no
   *  longer loaded stays in the list: it is answered as its own not-evaluated row, where pruning it would
   *  silently narrow the question. */
  readonly asked: CornerRun | undefined;
  readonly keys: readonly ConditionKey[];
  /** Where the design is sized. */
  readonly baseKey: ConditionKey | undefined;
  /** Several conditions asked about: one design, sized at the base, held at the rest. */
  readonly multi: boolean;
  /** The one condition asked about, when there is one. */
  readonly single: ConditionKey | undefined;
  /** One condition asked about, with the design sized at another and held there — the same two-condition
   *  question several conditions are, with one of them asked. */
  readonly holding: boolean;

  readonly inputs: RunInputs;
  /** The last answer of a run. It is a new object for each answer. */
  readonly lastAnswer: object | null;
  /** The runs of the last answer about this sheet. Each requirement that fails is compared with its table
   *  error, as far as the errors are known. Until then the verdict of a point says that it can change
   *  (Compared.notCompared). */
  readonly runs: readonly ConditionRun[];
  /** Nothing to show yet: the first verdict for this sheet is still being evaluated. */
  readonly firstRun: boolean;
  /** Whether that run is about several conditions: several are asked about, or one is and the design is
   *  sized at another. */
  readonly several: boolean;
  /** The run where the design is sized, else the first. */
  readonly homeRun: ConditionRun | undefined;
  /** The run whose numbers the detail of the panel belongs to: the one that SIZED the design — the run
   *  of the design point, evaluated or not, so its diagnostics are the ones on screen when it did not
   *  complete. Only a set with nowhere to size (several conditions, none nominal) has no such run, and
   *  then the first row stands in. Holding the nominal design at one condition asks about THAT condition,
   *  so its corner check is the detail. */
  readonly refRun: ConditionRun | undefined;
  readonly refKey: ConditionKey | undefined;
  /** The reference run's numbers. Absent when a condition was refused before the engine ran — and then
   *  NOTHING fabricates one: the panel shows what it could not evaluate instead. */
  readonly result: SheetResult | undefined;
  /** The run on the screen, while it is of the inputs as they are now. */
  readonly answeredRun: ErrorQuestion | undefined;
  /** Whether the point on the screen gives no design to step around: a change taken there would describe
   *  values the engine did not determine. The same holds where a search has no result and the table error
   *  alone allows one. */
  readonly undecided: boolean;
  /** `answeredRun` of a design whose verdict is decided, so that a requirement can end a range. */
  readonly decidedRun: ErrorQuestion | undefined;

  /** What is wrong in the sheet file, else what it leaves open. While there is one, it has no result. */
  readonly openItems: OpenEntries | undefined;
  /** The verdict of the sheet over every point that is checked, and how many of them comply. Both are of
   *  the last complete run, so the badge, the line under the title and the count change together. */
  readonly agg: ConditionAggregate;
  /** The issues of a condition that has no result for want of a table that the bench holds, but whose file
   *  is not open. */
  closedIn(run: ConditionRun): readonly ConditionIssue[];
  /** Whether the design waits for such a table where it is sized. */
  readonly isClosed: boolean;
  /** Whether the verdict comes from the result, and that result is older than the values on the screen. */
  readonly isOld: boolean;
  /** Whether the calculation of the present values stopped on an error, so they have no verdict. */
  readonly isUnanswered: boolean;
  /** The verdict of the design, one word over every point that is checked. While the numbers wait for a
   *  length they are not the design's, so there is no verdict. */
  readonly sheetVerdict: DesignVerdict | undefined;
  /** Whether that verdict still waits for the table error of the requirements that decide it. */
  readonly isComparing: boolean;
  /** The verdict in the badge and in the line under the title. */
  readonly badgeVerdict: ShownVerdict;
  /** The verdict of the condition where the design is sized, with the items it rests on. */
  readonly shownVerdict: Verdict | undefined;

  /** The table errors: how far each number can be off because of the spacing of the table points. An old
   *  mark never stands beside a new number. */
  readonly errors: ErrorHost;
  /** The point whose numbers the detail shows. */
  readonly shownPoint: ErrorPoint | undefined;
  /** How far each value from outside the circuit can go. */
  readonly outsideRanges: RangeQueue<JobResults['worksover']>;
}

/** Requests `job` from the first worker and passes its answer to `answer`, with the request it answers, from
 *  which a caller tells whether the answer still belongs on the screen. `about` is what the request is about
 *  beyond its job (see SheetEvaluator.request). Without a job, it withdraws the request and clears the
 *  answer. */
type Ask<J extends PanelJob> = <K extends J, A = undefined>(
  kind: K,
  job: JobOf<K> | undefined,
  answer: (r: { result: JobResults[K]; answered: Answered<K, A> } | null) => void,
  about?: A,
) => void;

/** The calculation with its workers, for the hosts that ask for more jobs. */
export interface CalculationHost extends Calculation {
  /** The first worker, and the second one, which calculates what comes after the result. */
  readonly evaluator: SheetEvaluator;
  readonly background: SheetEvaluator;
  /** Only for the kinds that no host asks for otherwise: a worker keeps one request of each kind, and a new
   *  one replaces it. */
  readonly ask: Ask<'sweep'>;
  /** Says that a job stopped on an error, and that one of its kind gave an answer or is asked for again. */
  failed(kind: PanelJob, error: string): void;
  answered(kind: PanelJob): void;
}

type CornerRun = ReturnType<typeof selectionRun<LinedSheet>>;

export function calculationHost({
  bench: benchOf,
  files,
  pointName,
}: CalculationOpts): CalculationHost {
  const bench = $derived(benchOf());
  const primary = $derived(bench.primary);
  const cfg = $derived(files.counted.lines);

  const evaluator = new SheetEvaluator();
  $effect(() => () => evaluator.dispose());
  // The solver settings are part of each job, so a changed setting is a new job and everything on the panel
  // is evaluated again.
  const solver = $derived(solverSettings());

  let jobErrors = $state.raw<Partial<Record<PanelJob, string>>>({});
  const failed = (kind: PanelJob, e: string): void => {
    jobErrors = {
      ...untrack(() => jobErrors),
      [kind]: `${JOB_WORDS[kind]} stopped on an error in the app: “${e}”. Change a value or reload the page to run it again.`,
    };
  };
  const stoppedLines = $derived(Object.values(jobErrors));
  const answered = (kind: PanelJob): void =>
    untrack(() => {
      if (!(kind in jobErrors)) return;
      const { [kind]: _over, ...rest } = jobErrors;
      jobErrors = rest;
    });

  // ── The length that the sheet leaves open to the search. A search reads the sheet as it is written, and
  // every other evaluation reads it with the length that belongs to it now (search.doc).
  /** The sheet as the search reads it. A length that the designer has just left to the tool has no number
   *  in a sheet file, so it keeps the one from before that change until the search has ended. */
  const askedSheet = $derived.by((): LinedSheet => {
    const before = files.before?.design;
    const open = openLength(cfg);
    if (!before || !open || open.found) return cfg;
    const was = sheetFile.heldAt(before, addressOf(open.name)).value;
    if (typeof was !== 'number') return cfg;
    return { ...cfg, params: cfg.params.map((p) => (p === open ? { ...p, value: was } : p)) };
  });
  const search = lengthSearch({
    evaluator,
    sheet: () => askedSheet,
    question: () => {
      if (!primary) return undefined;
      const run = selectionRun(primary, askedSheet, selection);
      return run.keys.length
        ? { doc: run.doc, keys: run.keys, base: run.base, settings: solver, bench, primary }
        : undefined;
    },
    store: ({ length, for: inputs }) => {
      const values = length?.value === undefined ? {} : { [length.name]: length.value };
      files.keepFound({ for: inputs, values });
    },
    failed,
    answered,
  });
  const waiting = $derived(
    search.state === 'finding' || (search.state === 'found' && evaluator.busy('run')),
  );

  const keptBy: CalculationHost['keptBy'] = (job) => {
    const { open } = search;
    const p = job?.doc.params.find((q) => q.name === open);
    const value = p && (finds(p) ? p.found?.value : p.value);
    if (!open || open === job?.param || open === job?.param2 || !Number.isFinite(value))
      return { note: '' };
    const length = { name: paramLabelOf(cfg, open), value: value! };
    const isCurrent = search.state === 'found' && length.value === shownParam(open)?.value;
    return { length, note: keptSentence(length, isCurrent) };
  };

  const ask: Ask<'run' | 'sweep'> = (kind, job, answer, about) => {
    if (!job || !primary) {
      evaluator.cancel(kind);
      answered(kind);
      answer(null);
      return;
    }
    evaluator.request(
      job,
      { bench, primary, about },
      (result, from) => {
        answered(kind);
        answer({ result, answered: from });
      },
      (e) => failed(kind, e),
    );
  };

  let sheetSlot = $state(0);
  const shownSheet = $derived(withFound(search.doc));
  /** The sheet that every question is asked of: with the lengths that belong to it now, and with its
   *  whole operating range. */
  const sheet = $derived(search.doc);
  const shownParam = (name: string): SheetVar | undefined =>
    shownSheet.params.find((p) => p.name === name);
  const rrCut = $derived(selectedRange(shownSheet, bench.corners));

  // ── Conditions. The panel answers whether the design complies where it is sized, and whether that
  // one design complies everywhere it is promised to work — each answer stamped with the condition it
  // belongs to. Every run fixes ONE
  // (corner, temperature) key and projects the primary and every named child to it, because a
  // verdict assembled from a tt input pair and an ss tail describes a chip that does not exist.
  const conditions = $derived<readonly ConditionKey[]>(primary?.keys ?? []);
  const nominalKey = $derived(primary?.nominal);
  /** The bench's corner selection: which conditions, operating axes and named range ends every
   *  panel asks about, and where the design is sized. Bench state, never written into the sheet. */
  const selection = $derived<CornerSelection>(bench.corners);
  const asked = $derived(primary ? selectionRun<LinedSheet>(primary, sheet, selection) : undefined);
  const keys = $derived<readonly ConditionKey[]>(asked?.keys ?? []);
  const baseKey = $derived(asked?.base);
  const cut = $derived(asked?.doc ?? sheet);
  const multi = $derived(keys.length > 1);
  const single = $derived(keys.length === 1 ? keys[0] : undefined);
  const holding = $derived(
    single !== undefined && baseKey !== undefined && !sameCondition(single, baseKey),
  );

  // ONE run per condition, through the core's single transition: it preflights the devices,
  // refuses before the engine ever sees a missing or ambiguous table, and only calls a run
  // evaluated when it stands. The sheet is resolved and validated once for the set.
  //
  // One DESIGN across a set. A single condition is its own question: the design is sized there,
  // whichever condition it is, and every one-condition tool works on it. Several
  // conditions are asked about one design — sized at the nominal condition and held at every
  // other, same widths, lengths, currents and gate biases, operating point re-settled — and the
  // nominal condition's run comes back first even when it was not asked for: the design is
  // sized there, so its home is always on the page, and the verdict of the design point is its verdict.
  //
  // The answer is kept with the request it answers, and shown while that request was about the
  // sheet in this panel now: the same sheet slot, and the same title — a slot is minted where a
  // sheet is picked here, and the title still catches a sheet replaced from outside the panel. So
  // picking another sheet does not show the previous one's verdict while the new one is
  // evaluated, while an edit keeps the last verdict on screen until the next arrives.
  const inputs = $derived<RunInputs>({
    slot: sheetSlot,
    doc: cut,
    keys,
    base: baseKey,
    settings: solver,
    primary,
    tables: bench.revision,
  });
  let lastAnswer = $state.raw<{
    runs: ConditionRun[];
    answered: Answered<'run', RunInputs>;
  } | null>(null);
  $effect(() => {
    const base = baseKey;
    ask(
      'run',
      keys.length
        ? { kind: 'run', doc: cut, keys: [...keys], ...(base ? { base } : {}), settings: solver }
        : undefined,
      (r) => {
        lastAnswer = r && { runs: r.result, answered: r.answered };
      },
      inputs,
    );
  });
  const calculatedRuns = $derived(
    primary &&
      lastAnswer &&
      lastAnswer.answered.about.slot === sheetSlot &&
      lastAnswer.answered.job.doc.title === cfg.title
      ? lastAnswer.runs
      : [],
  );
  const runs = $derived(
    withTableErrors(
      rrCut,
      calculatedRuns,
      ({ key }) =>
        (_, end) =>
          errors.forVerdict(calculatedRuns, { key, ...(end ? { rangeEnd: end } : {}) }),
    ),
  );
  const openItems = $derived(openEntries(files.rows));
  /** Whether the last answer is of the sheet when values were left to set, and all of them are set now. */
  const wasOpen = $derived(
    !openItems &&
      runs.some((r) =>
        r.result?.verdict?.failed.some(({ cause }) => cause.kind === 'not-determined'),
      ),
  );
  const firstRun = $derived((runs.length === 0 || wasOpen) && evaluator.busy('run'));
  const several = $derived(runs.length > 1);
  const homeRun = $derived(runs.find((r) => r.design === 'sized') ?? runs[0]);
  const refRun = $derived.by((): ConditionRun | undefined =>
    holding && single ? runs.find((r) => sameCondition(r.key, single)) : homeRun,
  );
  const refKey = $derived(refRun?.key);
  const result = $derived<SheetResult | undefined>(refRun?.result);

  // ── What is calculated after the result is on the screen, in the second worker, and only for a result
  // of the inputs as they are now.
  const background = new SheetEvaluator('job');
  $effect(() => () => background.dispose());
  const answeredRun = $derived(
    primary && calculatedRuns.length && lastAnswer?.answered.about === inputs
      ? { bench, primary, job: lastAnswer.answered.job, runs: calculatedRuns }
      : undefined,
  );
  const undecided = $derived.by(() => {
    const v = waiting ? undefined : refRun?.points[0].verdict;
    return v?.verdict === 'undetermined' || (v?.verdict === 'borderline' && stopOf(v) !== null);
  });
  const decidedRun = $derived(result && !waiting && !undecided ? answeredRun : undefined);

  // ── The verdict on the screen, as the core gives it: one word over every point that is checked
  // (ConditionAggregate.verdict), in the badge, in the line under the title and in what is exported.
  const agg = $derived(aggregateConditionRuns(runs));
  const closedIn = (r: ConditionRun): readonly ConditionIssue[] =>
    (r.state === 'not-evaluated' ? r.issues : []).filter(
      (i) =>
        i.kind === 'absent-condition' &&
        i.missing === 'condition' &&
        bench.isClosed(i.device, r.key),
    );
  const isClosed = $derived(!!homeRun && closedIn(homeRun).length > 0);
  const isOld = $derived(!firstRun && !waiting && !openItems && runs.length > 0 && !answeredRun);
  const isUnanswered = $derived(isOld && !evaluator.busy('run'));
  const decided = $derived(
    waiting
      ? undefined
      : (designVerdict(openItems, agg.verdict) ??
          (isClosed ? { verdict: 'undetermined' as const } : undefined)),
  );
  const sheetVerdict = $derived(decided?.verdict);
  const isComparing = $derived(decided?.notCompared === true);
  const badgeVerdict = $derived(isUnanswered ? 'not-calculated' : shownAs(decided));
  const shownVerdict = $derived(waiting ? undefined : homeRun?.result?.verdict);

  const errors = errorHost({
    evaluator: background,
    question: () => answeredRun,
    first: () => refKey,
    paused: () => waiting,
    pointName,
  });
  const shownPoint = $derived<ErrorPoint | undefined>(refKey && { key: refKey });
  const outsideRanges = rangeQueue({
    kind: 'worksover',
    background,
    question: () => decidedRun,
    failed,
    answered,
  });

  return {
    evaluator,
    background,
    busy: (kind) => evaluator.busy(kind),
    ask,
    failed,
    answered,
    get stoppedLines() {
      return stoppedLines;
    },
    search,
    get waiting() {
      return waiting;
    },
    keptBy,
    get sheetSlot() {
      return sheetSlot;
    },
    changeSheet: () => (sheetSlot += 1),
    get shownSheet() {
      return shownSheet;
    },
    shownParam,
    get rrCut() {
      return rrCut;
    },
    condLabel: (key) => conditionLabelIn(primary, key),
    condText: (key) => conditionTextIn(primary, key),
    get conditions() {
      return conditions;
    },
    get nominalKey() {
      return nominalKey;
    },
    get asked() {
      return asked;
    },
    get keys() {
      return keys;
    },
    get baseKey() {
      return baseKey;
    },
    get multi() {
      return multi;
    },
    get single() {
      return single;
    },
    get holding() {
      return holding;
    },
    get inputs() {
      return inputs;
    },
    get lastAnswer() {
      return lastAnswer;
    },
    get runs() {
      return runs;
    },
    get firstRun() {
      return firstRun;
    },
    get several() {
      return several;
    },
    get homeRun() {
      return homeRun;
    },
    get refRun() {
      return refRun;
    },
    get refKey() {
      return refKey;
    },
    get result() {
      return result;
    },
    get answeredRun() {
      return answeredRun;
    },
    get undecided() {
      return undecided;
    },
    get decidedRun() {
      return decidedRun;
    },
    get openItems() {
      return openItems;
    },
    get agg() {
      return agg;
    },
    closedIn,
    get isClosed() {
      return isClosed;
    },
    get isOld() {
      return isOld;
    },
    get isUnanswered() {
      return isUnanswered;
    },
    get sheetVerdict() {
      return sheetVerdict;
    },
    get isComparing() {
      return isComparing;
    },
    get badgeVerdict() {
      return badgeVerdict;
    },
    get shownVerdict() {
      return shownVerdict;
    },
    errors,
    get shownPoint() {
      return shownPoint;
    },
    outsideRanges,
  };
}
