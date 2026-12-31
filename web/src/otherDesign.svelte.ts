// The calculation of a design that is not the open one, for a panel that shows the two beside each other. It
// runs while the panel is open, with the tables that are loaded now. After it, each requirement that the design
// misses is compared with the error of the table, so the design has the verdict that it gets when you open it.
//
// Call once during component init.

import {
  selectionRun,
  withTableErrors,
  type CharacterizedDevice,
  type ConditionRun,
  type CornerSelection,
  type sheetFile,
} from '@gmid/mostab-core';
import { calculatedDesign, countedDesign, type Design } from './designresults';
import { errorHost, type ErrorQuestion } from './errorHost.svelte';
import type { Bench } from './families';
import { SheetEvaluator } from './sheetEvaluator.svelte';
import { solverSettings } from './solver.svelte';

export interface OtherDesignOpts {
  /** The sheet with its design. A new object asks for a new calculation. */
  readonly pair: () => sheetFile.Pair | undefined;
  /** The device that names the conditions. */
  readonly primary: () => CharacterizedDevice | undefined;
  readonly corners: () => CornerSelection;
  readonly bench: () => Bench;
}

export interface OtherDesign {
  /** The design with the results that it has so far. */
  readonly design: Design | undefined;
  readonly isCalculating: boolean;
}

export function otherDesign({ pair, primary, corners, bench }: OtherDesignOpts): OtherDesign {
  const evaluator = new SheetEvaluator('job');
  $effect(() => () => evaluator.dispose());
  const counted = $derived.by(() => {
    const shown = pair();
    return shown && countedDesign(shown);
  });
  const asked = $derived.by(() => {
    const device = primary();
    return device && counted && selectionRun(device, counted.counted.lines, corners());
  });
  /** Everything that the calculation reads. It is a new object when any of it changes, so an answer to
   *  this object is about the inputs as they are now. */
  const asking = $derived({
    asked,
    primary: primary(),
    settings: solverSettings(),
    tables: bench().revision,
  });
  let answer = $state.raw<{
    readonly to: unknown;
    readonly runs: ConditionRun[];
    readonly question?: ErrorQuestion;
  }>();
  $effect(() => {
    const to = asking;
    if (!to.asked?.keys.length || !to.primary) {
      evaluator.cancel('run');
      return;
    }
    const { doc, keys, base } = to.asked;
    const on = { bench: bench(), primary: to.primary };
    evaluator.request(
      { kind: 'run', doc, keys: [...keys], ...(base ? { base } : {}), settings: to.settings },
      { ...on, about: to },
      (runs, { about, job }) => (answer = { to: about, runs, question: { ...on, job, runs } }),
      () => (answer = { to, runs: [] }),
    );
  });
  /** The runs of the design. Undefined while they are calculated. */
  const runs = $derived(!asked?.keys.length ? [] : answer?.to === asking ? answer.runs : undefined);
  const errors = errorHost({
    evaluator,
    question: () => (runs ? answer?.question : undefined),
    shown: () => runs,
    first: () => asked?.base,
    paused: () => false,
    pointName: () => '',
    missesOnly: true,
  });
  const compared = $derived(
    asked && runs?.length
      ? withTableErrors(
          asked.doc,
          runs,
          ({ key }) =>
            (_, end) =>
              errors.forVerdict(runs, { key, ...(end ? { rangeEnd: end } : {}) }),
        )
      : [],
  );
  const design = $derived(
    counted && calculatedDesign(counted, compared, primary(), bench().isClosed, errors),
  );

  return {
    get design() {
      return design;
    },
    get isCalculating() {
      return runs === undefined;
    },
  };
}
