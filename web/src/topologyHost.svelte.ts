// The question of a sheet about its topology: whether its circuit can meet the critical requirements with some
// numbers in the ranges of the choices. The designs that were tried are the open one and the last one that met
// every requirement of the same question. No number is searched here, so a miss leaves the question open.
//
// Call once during component init (it registers $effect).

import {
  checkLabelOf,
  foundFor,
  gateArea,
  supplyCurrent,
  topologyVerdict,
} from '@gmid/mostab-core';
import type { Calculation } from './calculationHost.svelte';
import { decidesVerdict } from './designresults';
import type { Bench } from './families';
import type { FileHost } from './fileHost.svelte';
import { escapeHtml } from './labels';
import { inLine, keyOf, type ResultWords } from './resultWords.svelte';
import {
  choiceRowsOf,
  isAskedFor,
  choiceNames,
  numbersOf,
  stillOpen,
  targetsOf,
  topologyReason,
  withoutEnd,
  type EarlierDesign,
} from './topologyrows';
import type { ShownTopology } from './verdict';
import type { VerdictWords } from './verdictWords.svelte';

export interface TopologyHostOpts {
  readonly bench: () => Bench;
  /** The open sheet. */
  readonly files: FileHost;
  readonly calculation: Calculation;
  readonly words: ResultWords;
  readonly verdict: VerdictWords;
}

export type TopologyHost = ReturnType<typeof topologyHost>;

export function topologyHost({ bench, files, calculation, words, verdict }: TopologyHostOpts) {
  const { condText } = calculation;
  const { badgeVerdict, answeredRun, runs, homeRun, agg, keys, baseKey } = $derived(calculation);

  const choices = $derived(choiceRowsOf(files.counted));
  const targets = $derived(targetsOf(files.rows));
  const open = $derived(stillOpen(files.rows, choices));
  const outside = $derived(choices.filter(({ choice }) => !choice.isInRange));
  /** The fields that this side shows. */
  const fields = $derived([
    ...targets.map(({ field }) => field),
    ...choices.flatMap(({ choice, value, min, max }) => (choice.isHeld ? [value] : [min, max])),
  ]);

  /** The targets that decide the verdict of the open design, as its own line names them. */
  const missedHtml = $derived(
    words.missed
      .filter((miss) => decidesVerdict(miss, badgeVerdict))
      .map(({ ref }) => escapeHtml(checkLabelOf(words.shownSheet, keyOf(ref)))),
  );

  /** What the targets are asked of, as one text: the sheet, its tables and its conditions, without the choices. */
  const question = $derived.by((): string | undefined => {
    const { primary, doc, keys, base, settings } = calculation.inputs;
    if (!primary || !keys.length || open.stops) return undefined;
    const asked = { settings, hasOwn: choiceNames(choices) };
    return foundFor(doc, primary, keys, bench().deviceOf, base, asked);
  });

  /** The last design that met its question. The app keeps it while the sheet is open. */
  let last = $state.raw<EarlierDesign & { readonly question: string }>();
  $effect(() => {
    if (!answeredRun || badgeVerdict !== 'compliant' || outside.length || !question) return;
    const { file, lines } = files.counted;
    const result = homeRun?.result;
    last = {
      question,
      numbers: numbersOf(choices, result?.values),
      current: result && supplyCurrent(file, lines, result),
      area: result && gateArea(lines, result),
    };
  });
  const earlier = $derived(
    last && last.question === question && isAskedFor(last.numbers, choices) ? last : undefined,
  );

  const shown = $derived.by((): ShownTopology => {
    const isKnown = badgeVerdict !== 'calculating' && badgeVerdict !== 'not-calculated';
    if (!isKnown && !earlier) return badgeVerdict;
    return topologyVerdict([
      ...(isKnown ? [{ verdict: badgeVerdict, isInRanges: !outside.length }] : []),
      ...(earlier ? [{ verdict: 'compliant', isInRanges: true } as const] : []),
    ]);
  });
  const reasonHtml = $derived(
    topologyReason({
      design: badgeVerdict,
      missedHtml,
      outsideHtml: outside.map(({ nameHtml }) => nameHtml),
      open: open.choices,
      hasTarget: targets.length > 0,
      earlier,
    }),
  );
  /** Where the question was asked, after the verdict: at several conditions or at one. */
  const place = $derived.by((): string => {
    if (runs.length > 1) return ` at ${runs.length} conditions`;
    const at = agg.base ?? homeRun?.key ?? baseKey ?? keys[0];
    return at ? ` at ${inLine(condText(at))}` : '';
  });

  return {
    get choices() {
      return choices;
    },
    get targets() {
      return targets;
    },
    /** Whether a field stands on this side. */
    has: (id: string): boolean => fields.some((field) => field.id === id),
    /** What is still open in the sheet. */
    get open() {
      return open;
    },
    /** The ranges that lack an end that they need. */
    get endless() {
      return withoutEnd(choices);
    },
    get verdict() {
      return shown;
    },
    /** Whether the verdict is of the inputs before the last change. */
    get isUpdating() {
      return verdict.isUpdating && !earlier;
    },
    get reasonHtml() {
      return reasonHtml;
    },
    get place() {
      return place;
    },
  };
}
