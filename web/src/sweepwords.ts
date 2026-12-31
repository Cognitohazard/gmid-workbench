// The parts of a sweep that its chart marks, the rows under the chart that give their reasons, and why the
// curve of a result has a gap elsewhere. The core builds each reason from the result (sampleReason, gapGroups),
// so it reads as the verdict of a single run does.
import {
  UNIT_SPACE,
  VERDICT_WORDS,
  capitalized,
  gapGroups,
  lengthText,
  lineText,
  lowerFirst,
  sampleReason,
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

/** How the chart marks a part without a design that passes: a cross-hatch where it is proved that no operating
 *  point exists, dots where the design is non-compliant and no line shows it, and a hatch where nothing is
 *  proved. */
export type PartMark = 'cross' | 'dots' | 'hatch';

/** A part that the chart marks, with the first and the last of its samples. The mark goes from `lo` to `hi`. */
export interface MarkedPart extends Span {
  readonly from: number;
  readonly to: number;
  readonly mark: PartMark;
  /** What the part is, on the chart and in its row. */
  readonly label: string;
}
const isMarked = (parts: readonly MarkedPart[], i: number): boolean =>
  parts.some((p) => i >= p.from && i <= p.to);

/** The parts of a sweep that its chart marks, in the order of the axis. `showsMiss` says at which samples a line of
 *  the margin chart is below 0. A non-compliant sample there needs no mark.
 *
 *  A hatch goes on to the calculated samples beside it. A proof holds only at its samples, so its mark ends at them,
 *  and dots go on only to a sample that is non-compliant too. A sample without a
 *  design is hatched too where a part of the circuit with its own bias still has a margin. One with a design that lacks
 *  only some margin is not. */
export function markedParts(
  s: Pick<ConditionSweep, 'x' | 'verdicts' | 'checks' | 'outside' | 'designed'>,
  showsMiss: (i: number) => boolean,
): MarkedPart[] {
  const requirements = s.checks.filter((c) => c.kind === 'spec' && !c.rangeEnd);
  const markOf = (i: number): PartMark | undefined => {
    const v = s.verdicts[i];
    if (v === 'no-operating-point') return 'cross';
    if (v === 'non-compliant') return showsMiss(i) ? undefined : 'dots';
    if (v === 'compliant') return undefined;
    return !s.designed[i] || requirements.every((c) => c.marginPct[i] == null)
      ? 'hatch'
      : undefined;
  };
  const last = s.x.length - 1;
  const parts: MarkedPart[] = [];
  for (let from = 0; from <= last; from++) {
    const mark = markOf(from);
    if (!mark) continue;
    let to = from;
    while (to < last && markOf(to + 1) === mark) to++;
    const reaches = (i: number): boolean =>
      i >= 0 &&
      i <= last &&
      (mark === 'hatch' || (mark === 'dots' && s.verdicts[i] === 'non-compliant'));
    const isBeyond = s.outside.slice(from, to + 1).some((o) => o.length > 0);
    parts.push({
      from,
      to,
      lo: s.x[reaches(from - 1) ? from - 1 : from],
      hi: s.x[reaches(to + 1) ? to + 1 : to],
      mark,
      label:
        mark === 'cross'
          ? VERDICT_WORDS['no-operating-point']
          : mark === 'dots'
            ? VERDICT_WORDS['non-compliant']
            : isBeyond
              ? 'beyond the table'
              : VERDICT_WORDS['not-calculated'],
    });
    from = to;
  }
  return parts;
}

/** A row under the chart: the samples of a marked part that share one reason. */
export interface PartRow extends Span {
  readonly mark: PartMark;
  readonly label: string;
  readonly reason: Line;
  /** The rest of the reason with its numbers, at the sample that is nearest to a design. */
  readonly why: readonly Line[];
  readonly at: number;
}

/** The rows of the marked parts. A row of a hatched part gives the ends of the hatch, and every other row the first
 *  and the last sample with its reason. */
export function partRows(
  s: ConditionSweep,
  parts: readonly MarkedPart[],
  sizedAt: string,
): PartRow[] {
  const noReason = s.design === 'checked' ? 'The check gives no result.' : 'There is no design.';
  const reasonAt = (i: number): Line => {
    const { reason } = sampleReason(s, i);
    if (!reason) return textLine(noReason);
    return s.stops[i]?.unsized ? [...textLine(`At ${sizedAt}, `), ...lowerFirst(reason)] : reason;
  };
  // The voltages of a sample can be known where a source below 0 V leaves it no operating point.
  const designs = s.x.filter((_, i) => s.designed[i] && !s.stops[i]);
  /** The end of a row that is nearest to a design outside it, or its first sample. */
  const nearestOf = (from: number, to: number): number => {
    const [lo, hi] = [s.x[from], s.x[to]];
    const below = lo - Math.max(...designs.filter((x) => x < lo));
    const above = Math.min(...designs.filter((x) => x > hi)) - hi;
    return above < below ? to : from;
  };
  return parts.flatMap((p) => {
    const rows: PartRow[] = [];
    for (let from = p.from; from <= p.to; from++) {
      const reason = reasonAt(from);
      let to = from;
      while (to < p.to && lineText(reasonAt(to + 1)) === lineText(reason)) to++;
      const at = nearestOf(from, to);
      const isHatch = p.mark === 'hatch';
      rows.push({
        mark: p.mark,
        label: p.label,
        lo: isHatch && from === p.from ? p.lo : s.x[from],
        hi: isHatch && to === p.to ? p.hi : s.x[to],
        reason,
        why: sampleReason(s, at).lines,
        at: s.x[at],
      });
      from = to;
    }
    return rows;
  });
}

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

/** The samples, of `count`, that `gap` gives a reason for or marks as open, as stretches of
 *  one reason each, the stretches of the same reason together. */
function reasonSpans(
  count: number,
  gap: (i: number) => Parameters<typeof gapGroups>[0][number] | undefined,
): { clause?: Line; unsized: boolean; spans: { i: number; j: number }[] }[] {
  const out = new Map<
    string,
    { clause?: Line; unsized: boolean; spans: { i: number; j: number }[] }
  >();
  let last: string | undefined;
  for (let i = 0; i < count; i++) {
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

/** Where the curve of one result has a gap that no mark covers, and why. */
export function gapSentences(
  s: ConditionSweep,
  curve: SweepCurve,
  parts: readonly MarkedPart[],
  n: SweepNames,
): Sentence[] {
  return reasonSpans(s.x.length, (i) =>
    curve.y[i] === null && !isMarked(parts, i) ? { on: curve.on[i], stop: s.stops[i] } : undefined,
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
