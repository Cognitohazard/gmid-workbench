// The sentences under a sweep and a map: where the design passes, what stops it past each edge, and
// why a sample or a cell has no value. A reason is a clause that the core builds from the result
// (stopClause, gapGroups), so it reads as the verdict of a single run does.
import {
  VERDICT_WORDS,
  gapGroups,
  lineText,
  stopClause,
  stopLines,
  upperFirst,
  type ConditionSweep,
  type Line,
  type SampleStop,
  type SheetSweep2,
  type SweepCurve,
  type SweepWindow,
} from '@gmid/mostab-core';

/** One sentence: its text, then the reason that ends it, where it gives one. */
export interface Sentence {
  readonly text: string;
  readonly clause?: Line;
  /** The sample the reason is read from: its item's own text opens with "why". */
  readonly stop?: SampleStop;
}

/** How the panel names what a sweep holds. */
export interface SweepNames {
  /** The swept parameter. */
  readonly param: string;
  /** One of its values, with its unit. */
  readonly value: (v: number) => string;
  /** A check, by its id. */
  readonly check: (id: string) => string;
  /** The sized design that a corner check keeps. */
  readonly hardware: string;
  /** The condition where that design was sized. */
  readonly sizedAt: string;
}

/** A stretch of the swept parameter. */
interface Span {
  readonly lo: number;
  readonly hi: number;
}

/** A stretch that the chart hatches, with the first and the last of its samples. */
export interface Hatch extends Span {
  readonly from: number;
  readonly to: number;
}
const isHatched = (hatched: readonly Hatch[], i: number): boolean =>
  hatched.some((h) => i >= h.from && i <= h.to);

export const sentenceText = (s: Sentence): string =>
  s.clause ? `${s.text}${lineText(s.clause)}.` : s.text;

/** The text that opens with a sentence's "why": its item's own, less the line that repeats the
 *  sentence's reason. */
export const whyLines = (s: Sentence): readonly Line[] => {
  const said = s.clause && `${lineText(upperFirst(s.clause))}.`;
  return s.stop ? stopLines(s.stop).filter((l) => lineText(l) !== said) : [];
};

const listText = (items: readonly string[]): string =>
  items.length > 1
    ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
    : (items[0] ?? '');
const spansText = (spans: readonly Span[], n: SweepNames): string =>
  listText(
    spans.map((s) =>
      s.lo === s.hi ? `at ${n.value(s.lo)}` : `from ${n.value(s.lo)} to ${n.value(s.hi)}`,
    ),
  );

/** The reasons that these samples give, as text. */
const clauseTexts = (stops: readonly (SampleStop | undefined)[]): ReadonlySet<string> =>
  new Set(gapGroups(stops.map((stop) => ({ stop }))).map((g) => lineText(g.clause)));

/** `lead`, then why there is no design: the design has none here, or none where it is sized. */
const stopSentence = (lead: string, stop: SampleStop | undefined, n: SweepNames): Sentence => {
  const clause = stop && stopClause(stop);
  if (!clause) return { text: `${lead}, there is no design.` };
  return {
    text: stop.unsized
      ? `${lead}, there is no design to check, because at ${n.sizedAt} `
      : `${lead}, `,
    clause,
    stop,
  };
};

/** `n` of `of` samples or cells: "at 16 of the 61 swept values", "at every swept value". */
const shareText = (n: number, of: number, one: string): string =>
  n === of ? `every ${one}` : `${n} of the ${of} ${one}s`;

/** What stops a window at each edge that lies inside the range: the checks that fail there, or why
 *  there is no design. */
const edgeSentences = (w: SweepWindow, n: SweepNames): Sentence[] =>
  (
    [
      ['Below', w.lo, w.below, w.belowStop],
      ['Above', w.hi, w.above, w.aboveStop],
    ] as const
  ).flatMap(([side, at, failing, stop]) => {
    if (!failing) return [];
    const lead = `${side} ${n.value(at)}`;
    return failing.length
      ? [
          {
            text: `${lead}, ${listText(failing.map(n.check))} ${failing.length > 1 ? 'fail' : 'fails'}.`,
          },
        ]
      : [stopSentence(lead, stop, n)];
  });

/** The check that fails at the most samples, and the most common reason for no design where the
 *  chart has no hatch: the hatch has its own sentence. */
function blockerSentences(s: ConditionSweep, hatched: readonly Hatch[], n: SweepNames): Sentence[] {
  const fails = new Map<string, number>();
  for (const id of s.failing.flat()) fails.set(id, (fails.get(id) ?? 0) + 1);
  const [check] = [...fails].sort((a, b) => b[1] - a[1]);
  const [gap] = gapGroups(
    s.stops.map((stop, i) => ({ stop: isHatched(hatched, i) ? null : stop })),
  );
  const share = (count: number): string => shareText(count, s.x.length, 'swept value');
  return [
    ...(check ? [{ text: `${n.check(check[0])} fails at ${share(check[1])}.` }] : []),
    ...(gap?.first.stop ? [stopSentence(`At ${share(gap.count)}`, gap.first.stop, n)] : []),
  ];
}

/** Where the sheet is feasible, or the sized design compliant, and what stops it past each edge.
 *  Where no value passes, what stops the most values. */
export function windowSentences(
  s: ConditionSweep,
  windows: readonly SweepWindow[],
  hatched: readonly Hatch[],
  n: SweepNames,
): Sentence[] {
  const held = s.design === 'checked';
  if (!windows.length) {
    const range = spansText([{ lo: s.x[0], hi: s.x[s.x.length - 1] }], n);
    return [
      {
        text: held
          ? `No value of ${n.param} ${range} keeps ${n.hardware} ${VERDICT_WORDS.compliant}.`
          : `No value of ${n.param} ${range} gives a ${VERDICT_WORDS.feasible} design.`,
      },
      ...blockerSentences(s, hatched, n),
    ];
  }
  return [
    {
      text: held
        ? `With ${n.hardware}, the design is ${VERDICT_WORDS.compliant} for ${n.param} ${spansText(windows, n)}.`
        : `The sheet is ${VERDICT_WORDS.feasible} for ${n.param} ${spansText(windows, n)}.`,
    },
    ...windows.flatMap((w) => edgeSentences(w, n)),
  ];
}

/** The samples from `from` to `to` that `gap` gives a reason for or marks as open, as stretches of
 *  one reason each, the stretches of the same reason together. */
function reasonSpans(
  from: number,
  to: number,
  gap: (i: number) => Parameters<typeof gapGroups>[0][number] | undefined,
): { clause?: Line; unsized: boolean; spans: { i: number; j: number }[] }[] {
  const out = new Map<
    string,
    { clause?: Line; unsized: boolean; spans: { i: number; j: number }[] }
  >();
  let last: string | undefined;
  for (let i = from; i <= to; i++) {
    const g = gap(i);
    if (!g) {
      last = undefined;
      continue;
    }
    const clause = gapGroups([g])[0]?.clause;
    const unsized = !g.on && !!g.stop?.unsized;
    const key = `${unsized} ${clause ? lineText(clause) : ''}`;
    const same = out.get(key);
    if (same && last === key) same.spans[same.spans.length - 1].j = i;
    else if (same) same.spans.push({ i, j: i });
    else out.set(key, { ...(clause ? { clause } : {}), unsized, spans: [{ i, j: i }] });
    last = key;
  }
  return [...out.values()];
}

/** Why the chart is hatched, for each stretch whose reason no window edge beside it gives. */
export function hatchedSentences(
  s: ConditionSweep,
  windows: readonly SweepWindow[],
  hatched: readonly Hatch[],
  n: SweepNames,
): Sentence[] {
  const groups = new Map<
    string,
    { text: string; clause?: Line; stop?: SampleStop; spans: Span[] }
  >();
  for (const h of hatched) {
    const told = clauseTexts(
      windows.flatMap((w) => [
        w.hi === h.lo ? w.aboveStop : undefined,
        w.lo === h.hi ? w.belowStop : undefined,
      ]),
    );
    for (const { clause, unsized, spans } of reasonSpans(h.from, h.to, (i) => ({
      stop: s.stops[i],
    }))) {
      if (clause && told.has(lineText(clause))) continue;
      const text = clause
        ? `, because ${unsized ? `at ${n.sizedAt} ` : ''}`
        : s.design === 'checked'
          ? ', where the check gives no result.'
          : ', where there is no design.';
      const key = text + (clause ? lineText(clause) : '');
      const stop = s.stops[spans[0].i];
      const g = groups.get(key) ?? {
        text,
        ...(clause ? { clause } : {}),
        ...(stop && clause ? { stop } : {}),
        spans: [],
      };
      // The hatch runs on to the neighbour that has a design, so the outer ends are the span's own.
      for (const { i, j } of spans)
        g.spans.push({ lo: i === h.from ? h.lo : s.x[i], hi: j === h.to ? h.hi : s.x[j] });
      groups.set(key, g);
    }
  }
  return [...groups.values()].map(({ text, spans, ...reason }) => ({
    text: `The chart is hatched ${spansText(spans, n)}${text}`,
    ...reason,
  }));
}

/** Where the curve of one result has a gap that the hatch does not cover, and why. The text behind
 *  the reason is left out where a window edge gives the same reason with its text. */
export function gapSentences(
  s: ConditionSweep,
  curve: SweepCurve,
  windows: readonly SweepWindow[],
  hatched: readonly Hatch[],
  n: SweepNames,
): Sentence[] {
  const told = clauseTexts(windows.flatMap((w) => [w.belowStop, w.aboveStop]));
  return reasonSpans(0, s.x.length - 1, (i) =>
    curve.y[i] === null && !isHatched(hatched, i)
      ? { on: curve.on[i], stop: s.stops[i] }
      : undefined,
  ).map(({ clause, unsized, spans }) => {
    const where = spansText(
      spans.map(({ i, j }) => ({ lo: s.x[i], hi: s.x[j] })),
      n,
    );
    if (!clause) return { text: `The curve has a gap ${where}, where ${curve.name} has no value.` };
    const on = curve.on[spans[0].i];
    // The item the result waits on, among those that the sample's verdict rests on: its own text.
    const failed = s.stops[spans[0].i]?.failed.filter(
      (f) =>
        !on || (f.kind === on.kind && f.name === on.name && f.path.join('.') === on.path.join('.')),
    );
    // "r gives no number" says that the curve of r has a gap, and not why.
    const own = on?.kind === 'value' && !on.path.length && on.name === curve.name;
    return {
      text: `The curve has a gap ${where}, ${own ? 'where ' : `because ${unsized ? `at ${n.sizedAt} ` : ''}`}`,
      clause,
      ...(failed?.length && !told.has(lineText(clause)) ? { stop: { failed } } : {}),
    };
  });
}

/** The most reasons a map's caption names. */
const MAP_REASONS = 3;

/** Why cells of a map have no value: how many cells each of the most common reasons takes. On a map
 *  of one result these are the cells where it has no value, else those with no design. */
export function mapSentences(map: SheetSweep2): Sentence[] {
  const open = map.stops.flatMap((row, yi) =>
    row
      .map((stop, xi) => ({ stop, on: map.value?.on[yi][xi], z: map.value?.z[yi][xi] }))
      .filter((c) => (map.value ? c.z === null : c.stop)),
  );
  const groups = gapGroups(open).slice(0, MAP_REASONS);
  const rest = open.length - groups.reduce((sum, g) => sum + g.count, 0);
  const cells = map.x.length * map.y.length;
  return [
    ...groups.map(({ clause, count }) => ({
      text: `In ${shareText(count, cells, 'cell')}, `,
      clause,
    })),
    ...(rest
      ? [
          {
            text: `In ${rest} other ${rest === 1 ? 'cell' : 'cells'}, the reason is different. Point at a cell to read its reason.`,
          },
        ]
      : []),
  ];
}
