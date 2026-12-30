// The names of the points and checks of a result as a sheet panel writes them, and why a point or a design has
// its verdict. The sentences are those of the core (verdictText, describe). A check of this sheet has its label
// there, and a value has the name of its row.
//
// Call once during component init.

import {
  sameCondition,
  hasDesign,
  noLengthClause,
  rangeEndNames,
  pointCheck,
  pointReason,
  headroomOfRuns,
  missedChecks,
  RANGE_END_SEP,
  verdictText,
  PATH_SEP,
  unresolvedDevice,
  defaultRegionText,
  isDefaultRegion,
  describe as describeItem,
  briefLine,
  capitalized,
  findingsOf,
  briefOf,
  MIN_WIDTH_CHECK_ID,
  REGION_CHECK_ID,
  failedItem,
  findingLines,
  widthsOf,
  parentSaysWhy,
  checkLabelOf,
  checkUnitOf,
  checkDisplayUnit,
  checkSideText,
  lineText,
  nearPointText,
  isTypedMiss,
  typedName,
  waitsForPoint,
  type FindWords,
  type RangeEndReport,
  type CheckResult,
  type ConditionKey,
  type ConditionIssue,
  type ConditionRun,
  type MissedCheck,
  type CompliancePoint,
  type Cause,
  type Item,
  sheetFile,
  type FailsData,
  type ItemRef,
  type Line,
  type Brief,
  type Segment,
  type Verdict,
  isOfPart,
  VERDICT_WORDS,
} from '@gmid/mostab-core';
import { APPROX } from './approx';
import type { Calculation } from './calculationHost.svelte';
import { closedIn } from './designresults';
import type { CheckMarks, ErrorMark, ErrorPoint, Marked } from './errorHost.svelte';
import { describeBinding, type Bench } from './families';
import type { FileHost } from './fileHost.svelte';
import { checkAt as checkAtPoint, type FileValues } from './filevalues';
import { escapeHtml, symbolHtml } from './labels';
import { equationHtml } from './mathml';
import type { SheetTables } from './sheetTables.svelte';
import { passes, pointWord } from './verdict';
import { andWords, capital } from './words';

/** Every condition a run evaluates: those asked about, and the one the design is sized at,
 *  which several conditions, or one held, always run as well. */
export const runSet = (ks: readonly ConditionKey[], base: ConditionKey | undefined) =>
  base && !ks.some((k) => sameCondition(k, base)) ? [...ks, base] : ks;

/** A line of the core's text. A number in it can have the mark of its table error, and what it is of. */
export type MarkedLine = readonly (Segment & {
  readonly mark?: ErrorMark;
  readonly about?: string;
})[];

export const marksIn = (l: MarkedLine): ErrorMark[] => l.flatMap((s) => s.mark ?? []);

/** An item of a list by its reference. */
export const itemAt = (items: readonly Item[] | undefined, ref: ItemRef): Item | undefined =>
  items?.find(
    (i) =>
      i.kind === ref.kind &&
      i.name === ref.name &&
      i.path.length === ref.path.length &&
      i.path.every((x, k) => x === ref.path[k]),
  );

/** Only the first of lines that read the same. */
export const distinct = <T>(of: readonly T[], lineOf: (x: T) => Line): T[] => {
  const texts = of.map((x) => lineText(lineOf(x)));
  return of.filter((_, k) => texts.indexOf(texts[k]) === k);
};

/** One line of a reason. */
export interface ReasonLine {
  readonly line: Line;
  /** Whether the line is a finding's detail rather than its opening sentence. The verdict's lead never
   *  reaches into those, so they sit behind its "why" (leadCount). */
  readonly isDetail?: true;
}

export const detailOf = (line: Line): ReasonLine => ({ line, isDetail: true });

/** Whether a reason gives every line of a failed item. An item of a transistor or of a block is told in
 *  full at the row of that part, except a block that waits on an input from this sheet. */
export const toldInFull = (f: ItemRef & { cause: Cause; end?: string }): boolean =>
  f.end === undefined && (!isOfPart(f) || parentSaysWhy(f));

/** The key a row on screen is found by, for a name in an item text that names it. */
export const itemKey = (ref: ItemRef): string =>
  ref.path.length ? `block:${ref.path.join('/')}` : `${ref.kind}::${ref.name}`;

/** What the row for saturation is found by: the check of the sheet's own transistor, whichever
 *  transistor the row shows. */
export const SATURATION: ItemRef = { kind: 'requirement', path: [], name: REGION_CHECK_ID };

/** What the row for the smallest width is found by. */
const SMALLEST_WIDTH: ItemRef = { kind: 'requirement', path: [], name: MIN_WIDTH_CHECK_ID };

/** What follows the name of a width that is too small, at a corner that has no other miss. */
export const SAME_WIDTH = ', the same at every corner';

/** The tree key of a check that an item names. */
export const keyOf = (ref: ItemRef): string => [...ref.path, ref.name].join(PATH_SEP);

/** A condition inside the line, whose values have the dots between them. */
export const inLine = (text: string): string => text.replace(/\s·\s/g, ', ');

export const notOpen = (closed: readonly ConditionIssue[]): string =>
  closed.length === 1
    ? `the table of ${devicesOf(closed)} is not open`
    : `the tables of ${devicesOf(closed)} are not open`;

export const devicesOf = (issues: readonly ConditionIssue[]): string =>
  andWords(
    issues
      .flatMap((i) => ('device' in i ? [i.device] : []))
      .filter((x, k, all) => all.indexOf(x) === k),
  );

export type ResultWords = ReturnType<typeof resultWords>;

export function resultWords(o: {
  readonly bench: () => Bench;
  /** The open sheet. */
  readonly files: FileHost;
  readonly calculation: Calculation;
  readonly tables: SheetTables;
  /** The numbers of the sheet at their places in the Design tab. */
  readonly values: () => FileValues;
}) {
  const bench = $derived(o.bench());
  const primary = $derived(bench.primary);
  const { files, tables } = o;
  const { errors, search, condText } = o.calculation;
  const { waiting, shownSheet, rrCut, keys, baseKey, multi } = $derived(o.calculation);
  const { runs, several, refKey, result } = $derived(o.calculation);
  const { outsideFields } = $derived(tables);

  /** A check as its marks name and write it. */
  const checkAs = (id: string): Marked => {
    const c = files.counted.lines.checks.find((q) => q.id === id);
    return {
      what: `the ${escapeHtml(checkLabelOf(shownSheet, id))}`,
      unit: checkUnitOf(shownSheet, id),
      display: c && checkDisplayUnit(shownSheet, c),
    };
  };
  /** A check of this sheet at one point of a run. */
  const checkAt = (at: ErrorPoint, id: string): CheckResult | undefined =>
    checkAtPoint(runs, at, id);
  /** The value that a requirement of this sheet limits, at a point. It is marked ≈ where it rests on a
   *  lesser form. */
  const limitedText = (id: string, v: number, at: ErrorPoint): string => {
    const lhs = files.counted.lines.checks.find((c) => c.id === id)?.lhs;
    const isLesser = lhs !== undefined && o.values().isLesser(lhs, at.key);
    return (isLesser ? APPROX : '') + checkSideText(shownSheet, id, v);
  };
  /** A line that quotes a check of this sheet at a point, with the marks of its value and of its
   *  limit after each. A line that quotes them in other words stays as it is. */
  const withMarks = (l: Line, point: ErrorPoint | undefined, place: string): MarkedLine => {
    const k = l.findIndex((s) => s.ref?.kind === 'requirement' && !s.ref.path.length);
    const check = point && k >= 0 ? checkAt(point, l[k].ref!.name) : undefined;
    if (!check) return l;
    const marks = errors.check(place, point, check, checkAs(check.id));
    const label = checkLabelOf(shownSheet, check.id);
    const out: (Segment & { mark?: ErrorMark; about?: string })[] = l.slice(0, k + 1);
    let rest = l.slice(k + 1);
    const [value, limit] = [check.lhsValue, check.rhsValue].map((v) =>
      checkSideText(shownSheet, check.id, v),
    );
    for (const [text, shown, mark, about] of [
      [value, limitedText(check.id, check.lhsValue, point!), marks.lhs, label],
      [limit, limit, marks.rhs, `the limit of ${label}`],
    ] as const) {
      const i = rest.findIndex((s) => s.kind === 'text' && s.text.includes(text));
      if (i < 0) return l;
      const start = rest[i].text.indexOf(text);
      out.push(...rest.slice(0, i), {
        kind: 'text',
        text: rest[i].text.slice(0, start) + shown,
        mark,
        about,
      });
      rest = [
        { kind: 'text', text: rest[i].text.slice(start + text.length) },
        ...rest.slice(i + 1),
      ];
    }
    return [...out, ...rest];
  };
  /** A margin that is smaller than its table error, and that error, for a check of any depth. Text
   *  that gives both takes the margin from here, because its digits keep it the smaller one. */
  const withinAt = (point: ErrorPoint, id: string): CheckMarks['within'] => {
    const check = checkAt(point, id);
    // The errors are by tree key, and the outcome of a block's check carries its id in the block.
    return check && errors.check('', point, { ...check, id }, checkAs(id)).within;
  };
  /** Whether a field says why this item failed: a transistor that reads the value typed there. */
  const saidAtField = (f: ItemRef & { cause: Cause }): boolean => {
    const { cause } = f;
    if (f.kind !== 'transistor' || cause.kind !== 'outside-table') return false;
    const device = keyOf(f);
    return [...outsideFields.values()].some(
      (o) => o.quantity === cause.data.quantity && o.reads.some((x) => x.device === device),
    );
  };
  /** A verdict without the failed items whose reason a field gives. */
  const untoldAtField = (v: Verdict | undefined): Verdict | undefined =>
    v && { ...v, failed: v.failed.filter((f) => f.end !== undefined || !saidAtField(f)) };
  /** The words for a named segment where the panel has other ones, as HTML: a check of this sheet has its
   *  label, and a value has the name of its row. */
  const labelOf = ({ kind, ref, text }: Line[number]): string | undefined => {
    if (kind === 'text') return undefined;
    if (kind === 'equation') return equationHtml(sheetFile.withJoinedNames(text));
    if (kind === 'symbol') return symbolHtml(text);
    if (ref?.kind === 'requirement' && !ref.path.length && text === ref.name) {
      const label = checkLabelOf(shownSheet, ref.name);
      return label === text ? undefined : escapeHtml(label);
    }
    return files.rows.wordsFor(text);
  };
  /** Why a verdict is what it is: the core's lines for it, then, for a verdict a failed
   *  requirement decides, that requirement's own text — read at the range end it failed at, where
   *  it failed at one. */
  const reasonOf = (
    v: Verdict | undefined,
    items: readonly Item[] | undefined,
    ends: readonly RangeEndReport[] = [],
    said: (f: ItemRef) => boolean = () => false,
  ): readonly ReasonLine[] => {
    if (!v) return [];
    // The panel names the verdict itself, in its lead word, so the core's lines come without it.
    const lines: ReasonLine[] = verdictText(v, [], { lead: false }).map((line) => ({ line }));
    /** For a requirement that the sheet does not state, where it comes from and what changes it. */
    const origins: Line[] = [];
    /** Whether a line already names this item. */
    const names = (f: ItemRef) =>
      lines.some(({ line }) =>
        line.some((seg) => seg.ref && itemKey(seg.ref) === itemKey(f) && seg.ref.name === f.name),
      );
    for (const f of v.failed) {
      // A device with no table to size on is said, with the blocks on it and its fix, in the
      // verdict's own line (verdictText); its items are not said again.
      if (unresolvedDevice(f)) continue;
      const list = f.end === undefined ? items : ends.find((e) => e.name === f.end)?.items;
      // The items are those of the full circuit, and a verdict on the simplified circuit has its own cause.
      const item = v.circuit ? failedItem(f) : itemAt(list, f);
      if (said(f)) {
        if (item?.status === 'failed' && isDefaultRegion(item.cause))
          origins.push(...defaultRegionText(item, item.cause));
        continue;
      }
      // An item the list does not hold still has its clause: the core's own sentence for it.
      if (!item) {
        lines.push(...verdictText({ ...v, failed: [f] }).map((line) => ({ line })));
        continue;
      }
      // A requirement of this sheet that fails leads in one line, in its words and its display
      // unit; the names a script reads open with its row's note. The check of a current source has no
      // row, so its own text stands here.
      if (
        !f.path.length &&
        f.end === undefined &&
        item.status === 'failed' &&
        item.cause.kind === 'fails' &&
        !item.cause.data.currentSource &&
        item.kind === 'requirement'
      ) {
        lines.push({ line: briefLine(briefIn(item, item.cause.data)) });
        if (isDefaultRegion(item.cause)) origins.push(...defaultRegionText(item, item.cause));
        continue;
      }
      const found = describeItem(item, [], { end: f.end });
      const text = findingLines(found);
      // An item of a transistor or of a block without values is told in full at the row of that part. Here it is
      // named once: by the verdict line where that line names it, else by the first line of its own text, whose
      // name links to the row.
      if (isOfPart(f) && !parentSaysWhy(f) && !found.brief) {
        if (!names(f) && text.length) lines.push({ line: text[0] });
        if (item.status === 'failed' && isDefaultRegion(item.cause))
          origins.push(...defaultRegionText(item, item.cause));
        continue;
      }
      // A finding's first line says what happened; the lines after it are its detail.
      lines.push(...text.map((line, k) => (k ? detailOf(line) : { line })));
    }
    return distinct([...lines, ...origins.map(detailOf)], ({ line }) => line);
  };

  // ── What the panel says of the open length. The engine only knows that a length has no value; why it has
  // none is the search's own answer.
  /** What the words of a found length name their items from. */
  const findWords = $derived<FindWords>({
    doc: shownSheet,
    keys: multi && baseKey ? runSet(keys, baseKey) : keys,
    device: primary,
  });
  /** The search that found no length, with why. */
  const unfound = $derived(waiting || !search.found?.none ? undefined : search.found);
  const unfoundText = $derived(unfound && lineText(noLengthClause(unfound, findWords)));
  /** The headroom of each transistor that must be in saturation, the least first, over every point
   *  measured. */
  const headrooms = $derived(refKey ? headroomOfRuns(runs, refKey) : []);
  /** The width of each transistor against the smallest width of its table, the smallest margin first.
   *  The sizes are the same at every point measured. */
  const widths = $derived(result ? widthsOf(result) : []);
  /** The same, for a check by its tree key. */
  const sharedRowOf = (id: string): ItemRef | undefined =>
    headrooms.some((d) => d.id === id)
      ? SATURATION
      : widths.some((d) => d.id === id)
        ? SMALLEST_WIDTH
        : undefined;
  /** Whether a check by its tree key is that of a transistor's width. */
  const ofWidth = (id: string): boolean => sharedRowOf(id) === SMALLEST_WIDTH;

  // ── Range ends, in words. Every place a range end is shown names it the one way the core puts
  // it (rangeEndNames): the quantity and value its `set` fixes and which end of the claimed range
  // it is, read from the run on screen — never the end's bare name.
  const endNames = $derived(rangeEndNames(rrCut, result?.rangeEnds ?? []));
  const endName = (name: string): string => endNames.get(name) ?? name;
  /** A point as a reader is told it: its condition, then the range end or the design's own
   *  operating point. */
  const pointName = (key: ConditionKey, rangeEnd: string | undefined): string =>
    `${condText(key)}, ${rangeEnd === undefined ? 'with its design values' : endName(rangeEnd)}`;
  /** The run that sized the design: what a checked condition with no design to check waits on. */
  const sizedRun = $derived(runs.find((r) => r.design === 'sized')?.result);
  /** Whether there is a sized design. Without one no number has a table error. */
  const sizedDesign = $derived(!!sizedRun?.items && hasDesign(sizedRun.items));
  /** Why a point does not comply or gives no answer, the first line first. A range end with a verdict at the
   *  condition shown leaves out what a row says, and every other point reads the core's text for it. */
  const pointLines = (r: ConditionRun, pt: CompliancePoint): readonly Line[] => {
    const here = refKey !== undefined && sameCondition(r.key, refKey);
    const e = here ? result?.rangeEnds?.find((x) => x.name === pt.rangeEnd) : undefined;
    if (e?.verdict) return passes(e) ? [] : reasonOf(e.verdict, e.items).map(({ line }) => line);
    // No length was found for the design, which the verdict says.
    if (e && unfound) return [];
    const closed = closedIn(r, bench.isClosed);
    if (r.state === 'not-evaluated' && closed.length) {
      const text = `${capital(notOpen(closed))}, so this condition has no result.`;
      const others = r.issues.filter((i) => !closed.includes(i));
      const line: Line = [{ kind: 'text', text }];
      return others.length ? [line, ...linesFor({ ...r, issues: others }, 0)] : [line];
    }
    return linesFor(r, r.points.indexOf(pt));
  };
  /** The reason that stands beside a point in the list of the corners and in their table. A point that waits for
   *  another one has none, because the other one gives it. */
  const ownLines = (r: ConditionRun, pt: CompliancePoint): readonly Line[] =>
    waitsForPoint(r, r.points.indexOf(pt)) ? [] : pointLines(r, pt);
  /** The reason in one line, for a place beside other values: the values of the finding where it has them. */
  const shortReason = (r: ConditionRun, pt: CompliancePoint): Line | undefined => {
    const [first] = ownLines(r, pt);
    const brief = first && pt.verdict && findingsOf(pt.verdict)[0]?.text.brief;
    return brief ? briefLine(brief) : first;
  };
  /** The core's text for a point of a run. */
  const linesFor = (run: ConditionRun, index: number): readonly Line[] =>
    pointReason({
      run,
      index,
      device: primary,
      doc: shownSheet,
      nameBinding: describeBinding,
      base: sizedRun,
    }).lines;
  /** Where a check is tightest, as its column writes it: the condition, and the range end when it
   *  is one. */
  const worstAt = (key: ConditionKey, rangeEnd: string | undefined): string =>
    rangeEnd === undefined ? condText(key) : `${condText(key)}, ${endName(rangeEnd)}`;
  /** Where the headroom of a transistor is least. The one condition on the page is not repeated. */
  const headroomAt = ({ key, rangeEnd }: { key: ConditionKey; rangeEnd?: string }): string =>
    several ? worstAt(key, rangeEnd) : rangeEnd === undefined ? 'design point' : endName(rangeEnd);
  /** A check id as shown: one qualified by a range end (`CM_dc=lo@sr-spec`) names the end. */
  const checkIdText = (id: string): string => {
    const at = id.indexOf(RANGE_END_SEP);
    return at < 0
      ? checkLabelOf(shownSheet, id)
      : `${checkLabelOf(shownSheet, id.slice(at + RANGE_END_SEP.length))} at ${endName(id.slice(0, at))}`;
  };

  // ── The line under the title, for a design with a decided verdict: values, and no sentence.
  /** Every requirement and advisory target that is missed, the one to name first at the front. */
  const missed = $derived(missedChecks(runs));
  /** A check by its tree key, as a name in a text links to its row or to the card of its block. */
  const checkRef = (id: string): ItemRef => {
    const path = id.split(PATH_SEP);
    const name = path.pop() ?? id;
    return sharedRowOf(id) ?? { kind: 'requirement', path, name };
  };
  /** Where a value of the line was read. The one condition on the page is not repeated. */
  const lineAt = ({ key, rangeEnd }: ErrorPoint): string | undefined =>
    several
      ? inLine(worstAt(key, rangeEnd))
      : rangeEnd === undefined
        ? undefined
        : endName(rangeEnd);
  /** The table error of a miss at its point. */
  const missMarks = (m: MissedCheck, place: string): CheckMarks => {
    const id = keyOf(m.ref);
    if (m.otherPoint && m.fails) {
      const { lhs: lhsValue, rhs: rhsValue, margin: rawMargin } = m.fails;
      const check = { ...m.fails, id, lhsValue, rhsValue, rawMargin, status: 'fail' as const };
      const as = isTypedMiss(m.ref)
        ? { what: escapeHtml(lineText(typedName(m.ref))), unit: m.fails.unit }
        : checkAs(id);
      return errors.check(place, { ...m.at, listed: m.otherPoint.near.point }, check, as);
    }
    const check = m.fails?.at ? undefined : checkAt(m.at, id);
    return check ? errors.check(place, m.at, { ...check, id }, checkAs(id)) : {};
  };
  /** A requirement that fails, as values in the display unit of this sheet. `at` says where it was read, so that a
   *  value from a lesser form has its mark. */
  const briefIn = (ref: ItemRef, data: FailsData, at?: ErrorPoint): Brief => {
    const id = keyOf(ref);
    return briefOf({ kind: 'fails', data }, ref, (v, of) =>
      at && of === 'value' ? limitedText(id, v, at) : checkSideText(shownSheet, id, v),
    )!;
  };
  /** A miss as values, by the label of its check. `place` names the corner where a reader gives it. The other
   *  operating point that misses it stands before the corner, and the value beside a required one after it. */
  const briefOfMiss = ({ ref, fails, at, otherPoint }: MissedCheck, place?: string): Brief => {
    const own = fails
      ? briefIn(ref, fails, at)
      : { name: [], value: VERDICT_WORDS['not-calculated'] };
    const isByLabel = !fails || (fails.needsLoadAt === undefined && !isTypedMiss(ref));
    const places: Line[] = [
      ...(otherPoint ? [nearPointText(otherPoint)] : []),
      ...(place === undefined
        ? []
        : [[{ kind: 'text', text: otherPoint ? `at ${place}` : place } as const]]),
      ...('at' in own && own.at ? [own.at] : []),
    ];
    const comma = { kind: 'text', text: ', ' } as const;
    return {
      ...own,
      ...(isByLabel
        ? { name: [{ kind: 'text', text: checkLabelOf(shownSheet, keyOf(ref)) }] }
        : {}),
      ...(places.length ? { at: places.flatMap((p, k) => (k ? [comma, ...p] : p)) } : {}),
    };
  };
  /** The critical check that a corner misses. Where it misses several, the core tells which one binds. Without an
   *  operating point there, it is the worst one beside the required value. */
  const missAt = (r: ConditionRun | undefined, pt: CompliancePoint | undefined) => {
    if (!r || !pt) return undefined;
    const binding = pointCheck(r, r.points.indexOf(pt));
    return missedChecks([{ ...r, points: [pt] }]).find(
      (m) => m.critical && (binding ? keyOf(m.ref) === binding.id : m.fails?.at),
    );
  };
  /** The end of a statement about a point of the line: ` at ss, −40 °C` where the sheet is checked at several. */
  const atPoint = (at: ErrorPoint): string => {
    const where = lineAt(at);
    return where === undefined ? '' : ` at ${where}`;
  };
  /** One point's verdict, with why in a sentence. */
  const pointText = (r: ConditionRun, pt: CompliancePoint): string => {
    const why = shortReason(r, pt);
    return `${capital(pointWord(pt))}.${why ? ` ${lineText(capitalized(why))}` : ''}`;
  };

  /** Whose hardware the row measured: the run that sized the design, or that design checked at
   *  another condition, named by where it was sized. */
  const sizedWords = (r: ConditionRun): string =>
    r.design === 'sized' || !baseKey ? 'sized here' : `sized at ${condText(baseKey)}`;
  /** The unit a value of this sheet is calculated in, by its name. */
  const unitOf = (name: string): string | undefined =>
    (
      files.counted.lines.equations.find((q) => q.name === name) ??
      files.counted.lines.params.find((q) => q.name === name)
    )?.unit ?? files.rows.reader.unitOf(name);

  return {
    sizedWords,
    unitOf,
    pointText,
    shortReason,
    /** The sheet that the names are from. */
    get shownSheet() {
      return shownSheet;
    },
    checkAt,
    limitedText,
    briefIn,
    briefOfMiss,
    withMarks,
    withinAt,
    saidAtField,
    untoldAtField,
    labelOf,
    reasonOf,
    sharedRowOf,
    ofWidth,
    endName,
    pointName,
    pointLines,
    ownLines,
    worstAt,
    headroomAt,
    checkIdText,
    checkRef,
    lineAt,
    missMarks,
    missAt,
    atPoint,
    get findWords() {
      return findWords;
    },
    get unfound() {
      return unfound;
    },
    get unfoundText() {
      return unfoundText;
    },
    get headrooms() {
      return headrooms;
    },
    get widths() {
      return widths;
    },
    get endNames() {
      return endNames;
    },
    get sizedDesign() {
      return sizedDesign;
    },
    get missed() {
      return missed;
    },
  };
}
