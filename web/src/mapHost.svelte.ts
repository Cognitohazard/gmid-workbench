// The map of two choices on a sheet panel: calculated when the designer asks for it, and kept while it
// belongs to the sheet. And the design at one place of it.
//
// A map holds for any value of its two choices, so writing a place of it into the sheet keeps it. Any
// other change clears it. After a stop, the rows that are finished stay.
//
// A map takes from tens of seconds to minutes, so it has a worker of its own: the feasible ranges and
// the table errors do not wait for it. The worker ends when the map is cleared.
//
// Call once during component init (it registers $effect).

import {
  finds,
  withParams,
  type ChoiceMap,
  type ConditionRun,
  type LinedSheet,
} from '@gmid/mostab-core';
import { untrack } from 'svelte';
import type { CalculationHost, RunInputs } from './calculationHost.svelte';
import type { ErrorQuestion } from './errorHost.svelte';
import { SheetEvaluator } from './sheetEvaluator.svelte';

/** The names of the two choices, the one across first. */
export type MapAxes = readonly [string, string];

export interface MapHostOpts {
  readonly calculation: CalculationHost;
  readonly axes: () => MapAxes | undefined;
  /** The sheet as the designer wrote it. */
  readonly sheet: () => LinedSheet;
  /** The sheet with the ends that a sweep has, on each value that has no range of its own. */
  readonly withSweepEnds: (doc: LinedSheet) => LinedSheet;
  /** Types numbers in place of values of the sheet, and gives what puts back the ones before. */
  readonly write: (values: Readonly<Record<string, number>>) => () => void;
}

export interface MapHost {
  /** Whether a map can be calculated now. */
  readonly ready: boolean;
  /** Whether no map can be drawn because the design has no verdict. A map can still be drawn where only
   *  the length that was not found is missing, and the map moves that length. */
  readonly unmapped: boolean;
  /** The result that colours the map, the gate area, or '' for nothing. */
  colour: string;
  /** The map as far as it is calculated. */
  readonly map: ChoiceMap | undefined;
  /** The sheet that it was calculated for. */
  readonly doc: LinedSheet | undefined;
  readonly running: boolean;
  draw(): void;
  stop(): void;
  /** The runs of the design at a place, where it was the last one calculated. */
  runsAt(x: number, y: number): readonly ConditionRun[] | undefined;
  /** Calculate the design at a place, and then call `done`. A later call replaces one that runs, except
   *  that a call without `done` never replaces one with it. */
  calculate(x: number, y: number, done?: () => void): void;
  /** Write the two values of a place into the sheet. A choice that was found is typed from then on. */
  use(x: number, y: number): void;
  /** The place that was written last, while the sheet still has it. */
  readonly used: { readonly x: number; readonly y: number } | undefined;
  /** Put back what the sheet had before that. */
  undo(): void;
}

/** What a map belongs to. */
interface Subject {
  readonly inputs: string;
  /** The range typed for each choice that is given to the search. */
  readonly ranges: readonly (string | undefined)[];
  readonly on: readonly unknown[];
}

function subjectOf({ doc, keys, base, settings, primary, tables }: RunInputs, axes: MapAxes) {
  const values = Object.fromEntries([
    ...doc.params.filter(finds).map((p) => [p.name, p.found?.value ?? p.value] as const),
    ...axes.map((name) => [name, 0] as const),
  ]);
  const range = (name: string): string | undefined => {
    const p = doc.params.find((q) => q.name === name);
    return p && finds(p) ? JSON.stringify(p.range ?? null) : undefined;
  };
  return {
    inputs: JSON.stringify([axes, withParams(doc, values), keys, base, settings]),
    ranges: axes.map(range),
    on: [primary, tables],
  } satisfies Subject;
}

/** Whether a map of `was` is one of `now`. A choice that was found and is typed now keeps its map. */
const holdsFor = (was: Subject, now: Subject | undefined): boolean =>
  now !== undefined &&
  was.inputs === now.inputs &&
  was.on.every((v, i) => v === now.on[i]) &&
  now.ranges.every((r, i) => r === undefined || r === was.ranges[i]);

interface Drawn {
  readonly subject: Subject;
  readonly question: ErrorQuestion;
  readonly axes: MapAxes;
}

export function mapHost(o: MapHostOpts): MapHost {
  const evaluator = new SheetEvaluator('job');
  $effect(() => () => evaluator.dispose());

  const { failed, answered } = o.calculation;
  const axes = $derived(o.axes());
  const unmapped = $derived.by(() => {
    const { undecided, search } = o.calculation;
    if (!undecided) return false;
    const missing = search.found?.none && search.open;
    return !missing || !axes?.includes(missing);
  });
  const question = $derived.by(() => {
    const { result, waiting, answeredRun } = o.calculation;
    return result && !waiting && !unmapped ? answeredRun : undefined;
  });
  const subject = $derived(axes && subjectOf(o.calculation.inputs, axes));
  let colour = $state('');

  let drawn = $state.raw<Drawn>();
  let map = $state.raw<ChoiceMap>();
  let running = $state(false);
  let last = $state.raw<{ x: number; y: number; runs: readonly ConditionRun[] }>();
  /** The place that is calculated now, and what follows once it is. */
  let next: { x: number; y: number; done?: () => void } | undefined;
  let written = $state.raw<{ takeBack: () => void; axes: MapAxes; x: number; y: number }>();
  /** An edit since, or another pair of choices, ends the offer to undo. */
  const used = $derived.by(() => {
    if (!written || written.axes.join() !== axes?.join()) return undefined;
    const { x, y } = written;
    const has = (name: string, v: number): boolean =>
      o.sheet().params.find((p) => p.name === name)?.value === v;
    return has(written.axes[0], x) && has(written.axes[1], y) ? written : undefined;
  });
  const holds = $derived(drawn !== undefined && holdsFor(drawn.subject, subject));

  const stop = (): void => {
    evaluator.cancel('map');
    answered('map');
    running = false;
  };
  $effect(() => {
    if (holds) return;
    untrack(() => {
      if (!drawn) return;
      stop();
      evaluator.cancel('place');
      evaluator.release();
      drawn = map = last = next = undefined;
    });
  });

  return {
    get ready() {
      return question !== undefined && axes !== undefined;
    },
    get unmapped() {
      return unmapped;
    },
    get colour() {
      return colour;
    },
    set colour(name) {
      colour = name;
    },
    get map() {
      return holds ? map : undefined;
    },
    get doc() {
      return holds ? drawn?.question.job.doc : undefined;
    },
    get running() {
      return holds && running;
    },
    draw: () => {
      if (!question || !axes || !subject) return;
      const { bench, primary, job } = question;
      drawn = { subject, question, axes };
      map = last = next = undefined;
      running = true;
      answered('map');
      evaluator.request<'map'>(
        { ...job, doc: o.withSweepEnds(job.doc), kind: 'map', param: axes[0], param2: axes[1] },
        { bench, primary, onProgress: (m) => (map = m) },
        (m) => {
          map = m;
          running = false;
        },
        (e) => {
          running = false;
          failed('map', e);
        },
      );
    },
    stop,
    runsAt: (x, y) => (last?.x === x && last.y === y ? last.runs : undefined),
    calculate: (x, y, done) => {
      if (!drawn || running) return;
      if (last?.x === x && last.y === y) return done?.();
      // A pointer at rest, on this place or on another one, never replaces a click.
      if (next?.done && !done) return;
      if (next?.x === x && next.y === y) return void (next.done = done);
      const { question: q, axes: names } = drawn;
      const place = (next = { x, y, done });
      evaluator.request<'place'>(
        {
          ...q.job,
          kind: 'place',
          doc: withParams(q.job.doc, { [names[0]]: x, [names[1]]: y }),
        },
        { bench: q.bench, primary: q.primary },
        (runs) => {
          answered('place');
          last = { x, y, runs };
          if (next === place) next = undefined;
          place.done?.();
        },
        (e) => {
          if (next === place) next = undefined;
          failed('place', e);
        },
      );
    },
    use: (x, y) => {
      if (!axes) return;
      written = { takeBack: o.write({ [axes[0]]: x, [axes[1]]: y }), axes, x, y };
    },
    get used() {
      return used;
    },
    undo: () => {
      used?.takeBack();
      written = undefined;
    },
  };
}
