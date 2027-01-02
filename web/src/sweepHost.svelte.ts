// The sweep of one choice on a sheet panel: the condition that the chart is drawn at, whether each sample
// is also checked at the ends of the operating range, and the answer while it belongs to the chart.
//
// The sweep is calculated as soon as a choice is picked, and again after each change, behind the verdict.
//
// Call once during component init (it registers $effect).

import {
  conditionKeyId,
  sameCondition,
  SWEEP_POINTS,
  type ConditionKey,
  type ConditionRun,
  type ConditionSweep,
  type SheetVar,
  type SweepEnds,
} from '@gmid/mostab-core';
import type { Calculation, CalculationHost } from './calculationHost.svelte';
import type { Answered } from './sheetEvaluator.svelte';
import { solverSettings } from './solver.svelte';

/** The choices that a sweep or a map can move, and the ones that are picked, by name. */
export interface SweptChoices {
  readonly sweepable: readonly SheetVar[];
  /** The one that is swept, or '' for none, and the ends that it is swept between. */
  readonly active: string;
  readonly ends: SweepEnds | undefined;
  /** The ones that a map can move with it, and the one picked, or '' for none. */
  readonly sweepable2: readonly SheetVar[];
  readonly active2: string;
}
export interface SweepHostOpts {
  readonly calculation: CalculationHost;
  readonly choices: () => SweptChoices;
  /** The condition that the design is sized at, over all the runs. */
  readonly base: () => ConditionKey | undefined;
}

export interface SweepHost {
  readonly choices: SweptChoices;
  /** The condition of the chart, and its run. */
  readonly key: ConditionKey | undefined;
  readonly run: ConditionRun | undefined;
  /** Draws the chart at another condition, by its id (conditionKeyId). */
  pick(id: string): void;
  /** Whether each sample is also checked at the ends of the operating range. */
  range: boolean;
  /** Whether there is a design to sweep at the condition of the chart. */
  readonly ready: boolean;
  /** The sweep that the chart shows. */
  readonly swept: ConditionSweep | null;
  /** The found length that every sample keeps, and what is said of it. */
  readonly kept: ReturnType<Calculation['keptBy']>;
}

export function sweepHost(o: SweepHostOpts): SweepHost {
  const { calculation } = o;
  const { baseKey, keys, multi, rrCut, runs, single } = $derived(calculation);
  const choices = $derived(o.choices());
  const { active, active2, ends } = $derived(choices);
  const solver = $derived(solverSettings());

  // The chart is drawn at ONE condition: the one asked about, or — with several on the page —
  // the one picked beside the sweep control, the condition the design is sized at until another
  // is picked. Where the design is sized at that condition, each sample re-sizes it there with the
  // knob at its value. Where the panel holds a design at it (sized at the base, another
  // condition), each sample sizes the design at the base with the knob at its value and holds it
  // there, so the curves are that one design's margins at the
  // condition — the same question the condition rows answer, asked along the knob. A condition
  // that was not evaluated has no design to sweep and draws nothing; its row says why.
  let sweepPick = $state<string | null>(null);
  const sweepKey = $derived.by((): ConditionKey | undefined => {
    if (!multi) return single;
    const picked = runs.find((r) => conditionKeyId(r.key) === sweepPick)?.key;
    return picked ?? o.base() ?? runs[0]?.key;
  });
  /** Where each sample's design is sized, when that is not the chart's own condition. */
  const sweepBase = $derived(
    sweepKey && baseKey && !sameCondition(sweepKey, baseKey) ? baseKey : undefined,
  );
  // Whether each sample of the sweep is also asked at every corner of the operating range the
  // selection counts. Off by default: the range multiplies the work by the
  // number of its points, and a chart drawn with it off says the range was not checked.
  let sweepRange = $state(false);
  const sweepRun = $derived(sweepKey && runs.find((r) => sameCondition(r.key, sweepKey)));
  /** Whether there is a design to sweep: a run at the chart's condition (refused runs have none),
   *  or — when it is held — one sized at the nominal condition that was evaluated, and held
   *  here far enough to have run. A sized design that fails here still sweeps: along the knob it
   *  may come back. */
  const sweepReady = $derived.by((): boolean => {
    if (!sweepRun) return false;
    // Each sample of a sweep sizes its own design, so a run that exists — one whose own search
    // failed included — can be swept; only a refused run, which has no result, cannot.
    if (!sweepBase) return sweepRun.result !== undefined;
    const base = sweepBase;
    const sized = runs.find((r) => sameCondition(r.key, base));
    return sized?.state === 'evaluated' && sweepRun.result !== undefined;
  });
  let sweptAnswer = $state.raw<{
    answered: Answered<'sweep', number>;
    sweep: ConditionSweep | null;
  } | null>(null);
  $effect(() => {
    calculation.ask(
      'sweep',
      active && !active2 && sweepKey && sweepReady
        ? {
            kind: 'sweep',
            doc: rrCut,
            param: active,
            ends,
            at: sweepKey,
            ...(sweepBase ? { base: sweepBase } : {}),
            ...(multi ? { decidedAt: [...keys] } : {}),
            points: SWEEP_POINTS,
            range: sweepRange ? 'checked' : 'not-checked',
            settings: solver,
          }
        : undefined,
      (r) => (sweptAnswer = r && { answered: r.answered, sweep: r.result }),
      calculation.sheetSlot,
    );
  });
  // Shown only while it answers the chart now asked for: the same param of the same design, at the
  // same condition, sized in the same place — a sweep of the previous one stays off the chart rather
  // than being drawn under the new caption.
  const swept = $derived.by((): ConditionSweep | null => {
    const { job, about } = sweptAnswer?.answered ?? {};
    if (about !== calculation.sheetSlot) return null;
    if (!job || !sweepKey || job.param !== active || !sameCondition(job.at, sweepKey)) return null;
    if ((job.base === undefined) !== (sweepBase === undefined)) return null;
    if (job.range !== (sweepRange ? 'checked' : 'not-checked')) return null;
    return sweptAnswer?.sweep ?? null;
  });
  const kept = $derived(calculation.keptBy(sweptAnswer?.answered.job));

  return {
    get choices() {
      return choices;
    },
    get key() {
      return sweepKey;
    },
    get run() {
      return sweepRun;
    },
    pick: (id) => (sweepPick = id),
    get range() {
      return sweepRange;
    },
    set range(on) {
      sweepRange = on;
    },
    get ready() {
      return sweepReady;
    },
    get swept() {
      return swept;
    },
    get kept() {
      return kept;
    },
  };
}
