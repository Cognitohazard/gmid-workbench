// The sentences under the chart of a sweep: why a stretch is hatched, and why the curve of a result has a
// gap. A reason is a clause that the core builds from the result (gapGroups), so it reads as the verdict of
// a single run does.
import {
  UNIT_SPACE,
  capitalized,
  gapGroups,
  lengthText,
  lineText,
  stopLines,
  type ConditionSweep,
  type Line,
  type SampleStop,
  type SweepCurve,
} from '@gmid/mostab-core';

/** One sentence: its text, then the reason that ends it, where it gives one. */
export interface Sentence {
  readonly text: string;
  readonly clause?: Line;
  /** The sample the reason is read from: its item's own text opens with "why". */
  readonly stop?: SampleStop;
  /** Where that sample is, for a sentence about more than one: "VD = 1.225 V". */
  readonly at?: string;
}

/** How the panel names what a sweep holds. */
export interface SweepNames {
  /** The swept parameter. */
  readonly param: string;
  /** One of its values, with its unit. */
  readonly value: (v: number) => string;
  /** The condition where the design was sized. */
  readonly sizedAt: string;
}

/** A length that the search found and that every sample of a sweep or a map keeps. */
export interface KeptLength {
  readonly name: string;
  readonly value: number;
}

/** A parameter at one of its values, kept on one line. */
const pointText = (name: string, value: string): string =>
  `${name}${UNIT_SPACE}=${UNIT_SPACE}${value}`;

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

const textLine = (text: string): Line => [{ kind: 'text', text }];

/** The text that opens with a sentence's "why": the one of its item, less the line that repeats the
 *  sentence's reason. A sentence about several samples first names the one that the text describes. */
export const whyLines = (s: Sentence): readonly Line[] => {
  const said = s.clause && `${lineText(capitalized(s.clause))}.`;
  const lines = s.stop ? stopLines(s.stop).filter((l) => lineText(l) !== said) : [];
  return s.at && lines.length ? [textLine(`This is the reason at ${s.at}.`), ...lines] : lines;
};

/** The failed items of a sample that a result waits on, among those that the sample's verdict rests
 *  on; undefined where it waits on none of them. */
function stopOn(stop: SampleStop | null | undefined, on: SweepCurve['on'][number] | undefined) {
  const failed = stop?.failed.filter(
    (f) =>
      !on || (f.kind === on.kind && f.name === on.name && f.path.join('.') === on.path.join('.')),
  );
  return failed?.length ? { failed } : undefined;
}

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

/** That a sweep or a map does not find the length again at each value. `isCurrent`: it belongs to the
 *  design as set. */
export function keptSentence({ name, value }: KeptLength, isCurrent: boolean): string {
  const stays = `${name} stays at ${lengthText(value)} here`;
  return isCurrent
    ? `${stays}, the length found for the design as set. After an edit, it is found again.`
    : `${stays}. This length is out of date.`;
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

/** Why the chart is hatched, with the stretches of one reason together. */
export function hatchedSentences(
  s: ConditionSweep,
  hatched: readonly Hatch[],
  n: SweepNames,
): Sentence[] {
  const groups = new Map<
    string,
    { text: string; clause?: Line; stop?: SampleStop; at?: string; spans: Span[] }
  >();
  for (const h of hatched) {
    for (const { clause, unsized, spans } of reasonSpans(h.from, h.to, (i) => ({
      stop: s.stops[i],
    }))) {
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
        ...(stop && clause ? { stop, at: pointText(n.param, n.value(s.x[spans[0].i])) } : {}),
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

/** Where the curve of one result has a gap that the hatch does not cover, and why. */
export function gapSentences(
  s: ConditionSweep,
  curve: SweepCurve,
  hatched: readonly Hatch[],
  n: SweepNames,
): Sentence[] {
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
    const stop = stopOn(s.stops[spans[0].i], on);
    const oneSample = spans.length === 1 && spans[0].i === spans[0].j;
    // "r gives no number" says that the curve of r has a gap, and not why.
    const own = on?.kind === 'value' && !on.path.length && on.name === curve.name;
    return {
      text: `The curve has a gap ${where}, ${own ? 'where ' : `because ${unsized ? `at ${n.sizedAt} ` : ''}`}`,
      clause,
      ...(stop
        ? { stop, ...(oneSample ? {} : { at: pointText(n.param, n.value(s.x[spans[0].i])) }) }
        : {}),
    };
  });
}
