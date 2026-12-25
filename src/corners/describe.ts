// The words for one design across characterization conditions: the condition, the sized design at
// each point and over all of them, the margins, and why a condition was not run. Built from the
// corners module's own data and the sheet's text module (src/sheet/describe.ts), whose lines,
// helpers and verdict words this module uses; the sheet module never imports this one. A point's
// reason is never restated here: the "because" part is the sheet's own text for the item, and this
// module adds the place.
//
// A condition is always named plainly ("tt 27 °C"). What its table's file did not declare is said
// once, in a note (conditionNote), and every function whose sentences name a condition returns the
// notes of the conditions it names beside its lines, so a reader that shows a sentence alone still
// has the note with it.
//
// Pure; zero DOM.

import type { BindingNamer, SheetDoc } from '../sheet';
import {
  andLines,
  describe,
  designLine,
  designReason,
  entryReason,
  failedItem,
  incompleteText,
  lineText,
  nm,
  noDesignClause,
  deviceProblemText,
  fingerProblemText,
  upperFirst,
  pointedAt,
  quantityText,
  standardProblems,
  t,
  verdictReason,
  verdictText,
  withheldClause,
  withinErrorClause,
  VERDICT_WORDS,
  type FindingText,
  type Line,
  findingLines,
  checkMarginText,
} from '../sheet/describe';
import { fingerProblem } from '../sheet/devices';
import {
  pointerTo,
  type SizedVerdict,
  type Item,
  type ItemRef,
  type Verdict,
} from '../sheet/states';
import {
  conditionKeyId,
  conditionKeyOf,
  conditionOf,
  dimensionName,
  sameCondition,
  type CharacterizedDevice,
  type CheckWorstPoint,
  type CompliancePoint,
  type ConditionAggregate,
  type ConditionIssue,
  type ConditionKey,
  type ConditionRun,
} from './index';
import { CONDITION_SEP, temperatureText, valueIn } from '../condition';
import { UNIT_SPACE } from '../units';

/** Sentences, and the notes of the conditions they name (conditionNote), kept apart so a reader
 *  can show each note once. */
export interface Said {
  readonly lines: readonly Line[];
  readonly notes: readonly Line[];
}

/** Lines that keep their order, each once. */
const distinct = (ls: readonly Line[]): Line[] =>
  ls.filter((l, k, all) => all.findIndex((m) => lineText(m) === lineText(l)) === k);

// --- the condition -------------------------------------------------------------------------

/** The member of `device` at `key`, whose table's record says what its file declared. */
const memberAt = (device: CharacterizedDevice | undefined, key: ConditionKey) => {
  const at = conditionKeyOf(key);
  return device?.conditions.find((m) => sameCondition(conditionKeyOf(m.id), at));
};

/**
 * A condition in words: the corner as the file spells it, then the temperature ("ss · 125 °C",
 * "ss · −40 °C"), then any other dimension as its name and value ("tt · 27 °C, vdd 1.62"). A condition
 * with no corner reads its temperature alone, and one with no finite temperature its corner
 * alone. What the file did not declare is not marked here: it is the condition's note
 * (conditionNote), which every sentence naming the condition returns.
 */
export function conditionWords(device: CharacterizedDevice | undefined, key: ConditionKey): Line {
  const member = memberAt(device, key);
  const cond = member ? conditionOf(member.id) : key;
  const cornerV = valueIn(cond, 'corner');
  const corner = cornerV === undefined ? '' : String(cornerV).trim();
  const temp = valueIn(cond, 'temp');
  const finite = typeof temp === 'number' && Number.isFinite(temp);
  const head: Line =
    !corner && finite
      ? t`${temperatureText(temp)}`
      : !finite
        ? corner
          ? [nm(corner)]
          : []
        : t`${nm(corner)}${CONDITION_SEP}${temperatureText(temp)}`;
  const rest = Object.entries(cond).filter(
    ([n]) => dimensionName(n) !== 'corner' && dimensionName(n) !== 'temp',
  );
  return rest.reduce<Line>((line, [n, v]) => {
    const word = t`${nm(n.trim())}${UNIT_SPACE}${typeof v === 'string' ? nm(v.trim()) : String(v)}`;
    return line.length ? t`${line}, ${word}` : word;
  }, head);
}

/**
 * What the engine assumes of a condition because its table's file did not state it, one sentence
 * for each: "The engine assumes 27 °C, because the table of nmos_demo states no temperature." Read
 * from the record conditionLabel marks its label from (TableMeta.filled), so the note and the
 * label's mark agree. Empty for a condition its file declared in full, or one no table answers to.
 */
export function conditionNote(device: CharacterizedDevice | undefined, key: ConditionKey): Line[] {
  const member = memberAt(device, key);
  if (!member) return [];
  const filled = member.meta.filled ?? [];
  const cond = conditionOf(member.id);
  const of = nm(member.id.device);
  const out: Line[] = [];
  const temp = valueIn(cond, 'temp');
  if (filled.includes('temp') && typeof temp === 'number')
    out.push(
      t`The engine assumes ${temperatureText(temp)}, because the table of ${of} states no temperature.`,
    );
  const corner = valueIn(cond, 'corner');
  if (filled.includes('corner') && corner !== undefined)
    out.push(
      t`The engine assumes the corner ${nm(String(corner).trim())}, because the table of ${of} states no corner.`,
    );
  for (const [n, v] of Object.entries(cond)) {
    const name = dimensionName(n);
    if (name === 'corner' || name === 'temp' || !filled.some((f) => dimensionName(f) === name))
      continue;
    out.push(
      t`The engine assumes ${nm(n.trim())} ${typeof v === 'string' ? nm(v.trim()) : String(v)}, because the table of ${of} states no ${nm(n.trim())}.`,
    );
  }
  return out;
}

/** The notes of every condition `keys` names, each once. */
const notesOf = (device: CharacterizedDevice | undefined, keys: readonly ConditionKey[]): Line[] =>
  distinct(keys.flatMap((k) => conditionNote(device, k)));

// --- counts --------------------------------------------------------------------------------

/** "at 3 of 5 points", "at all 5 points", "at both points". */
const ofAll = (n: number, total: number, what: string): string =>
  n === total
    ? total === 2
      ? `at both ${what}`
      : `at all ${total} ${what}`
    : `at ${n} of ${total} ${what}`;

type Counts = ConditionAggregate['checkedPoints'];

/** The counts of the points, read in one order: compliant, non-compliant, no operating point,
 *  borderline, undetermined. */
const POINT_ORDER = [
  'compliant',
  'nonCompliant',
  'noOperatingPoint',
  'borderline',
  'undetermined',
] as const;
const POINT_WORD: Record<(typeof POINT_ORDER)[number], SizedVerdict> = {
  compliant: 'compliant',
  nonCompliant: 'non-compliant',
  noOperatingPoint: 'no-operating-point',
  borderline: 'borderline',
  undetermined: 'undetermined',
};

/** A verdict as a clause of the sized design: "is compliant", "has no operating point". */
const sizedClause = (v: SizedVerdict): { verb: 'is' | 'has'; word: string } =>
  v === 'no-operating-point'
    ? { verb: 'has', word: VERDICT_WORDS[v] }
    : { verb: 'is', word: VERDICT_WORDS[v] };

/** What one set of counts reads: its sentences, and a chip. */
export interface CountText {
  readonly lines: readonly Line[];
  readonly chip: string;
}

/**
 * The counts of the points (ConditionAggregate.checkedPoints) as sentences and a chip. One sentence over
 * the points the engine calculated, in the order compliant, non-compliant, no operating point,
 * borderline, undetermined, the first with its "of N points", zero counts left out; the points the engine did
 * not calculate in a sentence of their own. With one point in all there is no count to read: the
 * point's own sentence says it (pointText), and only the chip is given. It names no condition.
 *
 * The chip: with one point, its verdict word alone; otherwise the worst word present with its
 * count, in the order no operating point, non-compliant, undetermined, borderline; where no point is any of
 * those, how many are compliant, or that none was calculated.
 */
export function checkedPointsText(counts: Counts): CountText {
  const total = counts.total;
  const lines: Line[] = [];
  const present = POINT_ORDER.filter((k) => counts[k] > 0);
  if (total > 1) {
    if (present.length) {
      let last: 'is' | 'has' | undefined;
      const clauses = present.map((k, i) => {
        const { verb, word } = sizedClause(POINT_WORD[k]);
        const n = counts[k];
        const at = i === 0 ? ofAll(n, total, 'points') : `at ${n}`;
        const lead = verb === last ? '' : `${verb} `;
        last = verb;
        return t`${lead}${word} ${at}`;
      });
      lines.push(t`The sized design ${andLines(clauses)}.`);
      if (counts.notCalculated)
        lines.push(
          t`The engine did not calculate ${counts.notCalculated === 1 ? '1 point' : `${counts.notCalculated} points`}.`,
        );
    } else if (counts.notCalculated)
      lines.push(
        t`The engine did not calculate the sized design at any of the ${String(total)} points.`,
      );
  }
  return { lines, chip: countChip(counts, 'points') };
}

/** The chip of a set of verdict counts (checkedPointsText, endCountText). */
function countChip(counts: Counts, what: string): string {
  const total = counts.total;
  if (total === 0) return '';
  const worse = (['noOperatingPoint', 'nonCompliant', 'undetermined', 'borderline'] as const).find(
    (k) => counts[k] > 0,
  );
  const word = worse
    ? VERDICT_WORDS[POINT_WORD[worse]]
    : counts.compliant
      ? VERDICT_WORDS.compliant
      : VERDICT_WORDS['not-calculated'];
  if (total === 1) return word;
  const n = worse ? counts[worse] : counts.compliant || counts.notCalculated;
  return `${word} ${ofAll(n, total, what)}`;
}

/** The verdicts of one run's range ends as a fragment: "compliant at both range ends",
 *  "non-compliant at 1 of 2 range ends", "not calculated at all 4 range ends". Empty where the run
 *  has no range end. It names no condition. */
export function endCountText(run: ConditionRun): string {
  const ends = run.points.slice(1);
  const counts = {
    compliant: 0,
    nonCompliant: 0,
    noOperatingPoint: 0,
    borderline: 0,
    undetermined: 0,
    notCalculated: 0,
    total: ends.length,
  };
  for (const p of ends) {
    const v = p.verdict?.verdict;
    const k = POINT_ORDER.find((h) => POINT_WORD[h] === v);
    counts[k ?? 'notCalculated']++;
  }
  return countChip(counts, 'range ends');
}

// --- one point -----------------------------------------------------------------------------

/** A requirement's name as a reader reads it, with its block path, linked to its item. */
const requirementName = (r: ItemRef): Line => [
  nm(r.path.length ? `${r.path.join('.')}.${r.name}` : r.name, {
    kind: r.kind,
    path: r.path,
    name: r.name,
  }),
];

/** "offset-spec fails", "offset-spec and gain-spec fail", "3 critical requirements fail". */
function failsClause(failed: Verdict<string>['failed']): Line {
  const fails = failed.filter((f) => f.cause.kind === 'fails');
  if (fails.length >= 3) return t`${String(fails.length)} critical requirements fail`;
  return t`${andLines(fails.map(requirementName))} ${fails.length > 1 ? 'fail' : 'fails'}`;
}

/** The clause each failed item gives its verdict ("the engine found no solution for V_tail"),
 *  distinct, joined as a list. */
const failedClauses = (failed: Verdict<string>['failed']): Line =>
  andLines(distinct(failed.map((f) => withheldClause(pointerTo(f)))));

/** What a range end sets, in words: "sets CM_dc to 1 V", with the unit the sheet gives the param. */
function setsText(set: Readonly<Record<string, number>>, doc?: Pick<SheetDoc, 'params'>): Line {
  const unit = (n: string): string | undefined => doc?.params.find((p) => p.name === n)?.unit;
  const parts = Object.entries(set).map(([n, v]) => {
    return t`${nm(n)} to ${quantityText(v, unit(n))}`;
  });
  return t`sets ${andLines(parts)}`;
}

/** A verdict of the design at a place, with its reason: the subject ("The sized design", "The
 *  design") and the place ("at ss 125 °C", "there"). */
function verdictLines(subject: string, v: Verdict<SizedVerdict>, where: Line): Line[] {
  const { verb, word } = sizedClause(v.verdict);
  const head = t`${subject} ${verb} ${word} ${where}`;
  switch (v.verdict) {
    case 'compliant':
      return [t`${head}.`];
    case 'non-compliant':
      return [t`${head}, because ${failsClause(v.failed)}.`];
    case 'no-operating-point': {
      const first = v.failed[0];
      const line = first ? findingLines(describe(failedItem(first)))[0] : undefined;
      return line ? [t`${head}.`, line] : [t`${head}.`];
    }
    case 'borderline': {
      const hint = v.failed.map((f) => describe(failedItem(f)).fix).find((fix) => fix);
      const why = andLines(distinct(v.failed.map(withinErrorClause)));
      return [t`${head}, because ${why}.`, ...(hint ? [hint] : [])];
    }
    case 'undetermined':
      return v.failed.length
        ? [t`${head}, because ${failedClauses(v.failed)}.`]
        : [t`${head}.`, ...verdictText(v)];
  }
}

/** The run and its range end that a point belongs to. */
export interface PointPlace {
  readonly run: ConditionRun;
  /** The point's index in run.points: 0 is the centre. */
  readonly index: number;
  /** The device whose conditions name the place (conditionWords). */
  readonly device?: CharacterizedDevice;
  /** The sheet, for the units of what a range end sets. */
  readonly doc?: Pick<SheetDoc, 'params'>;
  /** How a device binding a block names is written (conditionIssueText); as stored without one. */
  readonly nameBinding?: BindingNamer;
  /** The items of the run that sized the design, for why a checked point waits on it
   *  (noDesignClause); without them, it is said to have no design. */
  readonly base?: readonly Item[];
}

/**
 * One point in sentences: what the design is there, and why, with the note of its condition.
 * - The condition the design is sized at: "The engine sized the design at tt 27 °C." and its verdict
 *   "there".
 * - A held centre: its verdict at the condition.
 * - A range end: what the end sets at the condition, and its verdict "there"; a range end the engine
 *   did not calculate, one sentence whose reason is the end's own item's.
 * - A point with no verdict: that the engine did not calculate or run it, and why.
 */
export function pointText(place: PointPlace): Said {
  const { run, index, device, doc, nameBinding, base } = place;
  const point: CompliancePoint | undefined = run.points[index];
  const notes = notesOf(device, [run.key]);
  if (!point) return { lines: [], notes: [] };
  const where = conditionWords(device, run.key);
  const v = point.verdict;
  const said = (lines: Line[]): Said => ({ lines: distinct(lines), notes });

  if (index === 0 && run.design === 'sized') {
    if (!v)
      return said([
        t`The engine did not calculate the design at ${where}.`,
        ...issueLines(run, device, nameBinding),
      ]);
    return said([
      t`The engine sized the design at ${where}.`,
      ...verdictLines('The design', v, t`there`),
    ]);
  }

  if (index === 0) {
    if (v) return said(verdictLines('The sized design', v, t`at ${where}`));
    return said(
      noDesignToCheck(run)
        ? [
            t`The engine did not calculate the sized design at ${where}, because ${noDesignClause(base)}.`,
          ]
        : issueLines(run, device, nameBinding),
    );
  }

  const name = point.rangeEnd ?? '';
  const end = run.result?.rangeEnds?.[index - 1];
  if (v)
    return said([
      t`At ${where}, range end ${nm(name)} ${setsText(end?.set ?? {}, doc)}.`,
      ...verdictLines('The sized design', v, t`there`),
    ]);
  // Not calculated: the reason is the end's own item's (endClause), or its list's text.
  const head = t`The engine did not calculate range end ${nm(name)} at ${where}`;
  const clause = endClause(run, index);
  if (clause) return said([t`${head}, because ${clause}.`]);
  if (end?.items?.length) return said([t`${head}.`, ...endLines(run, index)]);
  // A condition declined before anything ran: its range ends were never run.
  const ran = t`The engine did not run range end ${nm(name)} at ${where}`;
  return said(
    noDesignToCheck(run)
      ? [t`${ran}, because ${noDesignClause(base)}.`]
      : [t`${ran}.`, ...issueLines(run, device, nameBinding)],
  );
}

/** Why a range end that waits on another point is not calculated, as a clause: what the sized
 *  design is at the centre of a checked condition, else why the design point gives none. Undefined
 *  where the end's own list says it. */
function endClause(run: ConditionRun, index: number): Line | undefined {
  const own = run.result?.rangeEnds?.[index - 1]?.items;
  const design = run.result?.items;
  const [only] = own ?? [];
  const reason =
    own?.length === 1 && only.status === 'withheld' && design
      ? designReason(only.on, design)
      : undefined;
  // At a checked condition the end's list points at the held centre's, not the design point's: the
  // reason is what the sized design is there.
  const centre = run.points[0]?.verdict?.verdict;
  if (reason && run.design === 'checked' && (centre === 'undetermined' || centre === 'borderline'))
    return t`the sized design is ${VERDICT_WORDS[centre]} there`;
  if (reason && run.design === 'checked' && centre === 'no-operating-point')
    return t`the sized design has no operating point there`;
  return reason;
}

/** The text of the items a range end's own list says are not there. */
const endLines = (run: ConditionRun, index: number): Line[] => {
  const end = run.result?.rangeEnds?.[index - 1];
  const design = run.result?.items;
  return incompleteText(end?.items ?? [], {
    end: end?.name,
    ...(design ? { design } : {}),
  }).flatMap(findingLines);
};

/**
 * Why the design does not comply, or gives no answer, at one point, for a reader that shows the
 * place and the verdict beside it: the text of each failed item its verdict rests on, or what
 * stopped the engine before it reached a verdict. The first line says what happened, and the lines
 * after it are its detail and its fix. Empty at a point that complies.
 */
export function pointReason(place: PointPlace): Said {
  const { run, index, device, nameBinding, base } = place;
  const v = run.points[index]?.verdict;
  const said = (lines: readonly Line[]): Said => ({
    lines: distinct(lines),
    notes: notesOf(device, [run.key]),
  });
  if (v?.verdict === 'compliant') return said([]);
  if (v) {
    const at = index === 0 ? run.result : run.result?.rangeEnds?.[index - 1];
    return said(verdictReason(v, at?.items));
  }
  if (noDesignToCheck(run)) return said([upperFirst(t`${noDesignClause(base)}.`)]);
  if (index > 0 && run.result) {
    const clause = endClause(run, index);
    return said(clause ? [upperFirst(t`${clause}.`)] : endLines(run, index));
  }
  return said(issueLines(run, device, nameBinding));
}

/** Whether a condition was declined because the design was not evaluated where it is sized. */
const noDesignToCheck = (run: ConditionRun): boolean =>
  run.state === 'not-evaluated' &&
  run.issues.some((i) => i.kind === 'no-design' && i.reason === 'no-design-at-base');

// --- the margins ---------------------------------------------------------------------------

type At = { readonly key: ConditionKey; readonly rangeEnd?: string };

/** A point's place: "at ss 125 °C", "at ss 125 °C, range end cm-lo". */
const placeText = (device: CharacterizedDevice | undefined, at: At): Line =>
  at.rangeEnd === undefined
    ? t`at ${conditionWords(device, at.key)}`
    : t`at ${conditionWords(device, at.key)}, range end ${nm(at.rangeEnd)}`;

/** Several points as one place: the conditions joined under one range end where they share it
 *  ("at range end cm-lo in tt 27 °C, ss 125 °C and ff −40 °C"), else each point's place. */
function placesText(device: CharacterizedDevice | undefined, points: readonly At[]): Line {
  const ends = new Set(points.map((p) => p.rangeEnd));
  const [only] = ends;
  const conditions = andLines(points.map((p) => conditionWords(device, p.key)));
  if (points.length > 1 && ends.size === 1 && only !== undefined)
    return t`at range end ${nm(only)} in ${conditions}`;
  if (points.length > 1 && ends.size === 1) return t`at ${conditions}`;
  return andLines(points.map((p) => placeText(device, p)));
}

/** A sentence, or where it runs past the standard's length, its subject in one sentence and its
 *  margin in the next ("Its margin is 5.8 % at tt 27 °C, range end cm-lo."). */
function withMargin(subject: Line, margin: Line): Line[] {
  const whole = t`${subject}, with a margin of ${margin}.`;
  return standardProblems(whole).includes('more than 20 words')
    ? [t`${subject}.`, t`Its margin is ${margin}.`]
    : [whole];
}

/** What the points the margins were not read at are, after "The engine read margins at 6 of 9
 *  points.": not calculated, or calculated with no margin to read; one sentence for each kind. */
function unreadText(m: ConditionAggregate['marginPoints']): Line[] {
  const rest = m.total - m.read;
  if (rest <= 0) return [];
  if (m.notCalculated && m.unreadable)
    return [
      t`${String(m.notCalculated)} of the other points ${m.notCalculated === 1 ? 'is' : 'are'} not calculated.`,
      t`The engine read no margin at ${String(m.unreadable)} of the other points.`,
    ];
  if (m.notCalculated)
    return [
      rest === 1
        ? t`The other point is not calculated.`
        : t`The other ${String(rest)} points are not calculated.`,
    ];
  return [
    t`The engine read no margin at ${rest === 1 ? 'the other point' : `the other ${rest} points`}.`,
  ];
}

/**
 * The tightest critical requirement over every point, in sentences, with the notes of the conditions
 * they name. The checks that sit on their limit come first, grouped by the points they sit there
 * at; then the tightest of the others, or the one that fails worst, its margin in a sentence of its
 * own where one sentence would run past the standard's length. Where the margins were read at fewer
 * points than there are, it says how many and what the others are. Where no critical requirement has a
 * margin anywhere, it says why: the engine calculated no point, or every critical requirement is not
 * calculated.
 */
export function tightestText(agg: ConditionAggregate, device?: CharacterizedDevice): Said {
  const lines: Line[] = [];
  const named: ConditionKey[] = [];
  const groups = new Map<string, { ids: string[]; points: readonly At[] }>();
  for (const c of agg.onLimit) {
    const k = JSON.stringify(c.points.map((p) => [conditionKeyId(p.key), p.rangeEnd ?? null]));
    const g = groups.get(k);
    if (g) g.ids.push(c.id);
    else groups.set(k, { ids: [c.id], points: c.points });
  }
  for (const g of groups.values()) {
    const names = andLines(g.ids.map((id) => [nm(id)]));
    const places = placesText(device, g.points);
    named.push(...g.points.map((p) => p.key));
    lines.push(
      g.ids.length > 1
        ? t`${names} sit on their limits ${places}.`
        : t`${names} sits on its limit ${places}.`,
    );
  }
  const w = agg.worst;
  if (w) {
    named.push(w.key);
    const margin = t`${checkMarginText(w)} ${placeText(device, w)}`;
    const fails = w.status === 'fail';
    const subject = agg.onLimit.length
      ? fails
        ? t`Of the other critical requirements, ${nm(w.id)} fails worst`
        : t`Of the other critical requirements, ${nm(w.id)} is the tightest`
      : fails
        ? t`${nm(w.id)} fails worst`
        : t`The tightest critical requirement is ${nm(w.id)}`;
    lines.push(...withMargin(subject, margin));
  }
  const m = agg.marginPoints;
  if (!w && !agg.onLimit.length) {
    // No margin anywhere, said by what the points are: none calculated; some calculated and no
    // margin read at any; or margins read and no critical requirement has one.
    if (m.read + m.unreadable === 0)
      lines.push(
        t`No critical requirement has a margin at any point, because the engine calculated no point.`,
      );
    else if (m.read === 0) {
      lines.push(t`The engine read no margin at any point.`);
      if (m.notCalculated)
        lines.push(
          t`${String(m.notCalculated)} of the ${String(m.total)} points ${m.notCalculated === 1 ? 'is' : 'are'} not calculated.`,
        );
    } else
      lines.push(
        t`No critical requirement has a margin at any point, because every critical requirement is not calculated.`,
      );
  } else if (m.read < m.total)
    lines.push(
      t`The engine read margins at ${String(m.read)} of ${String(m.total)} points.`,
      ...unreadText(m),
    );
  return { lines, notes: notesOf(device, named) };
}

/** One check's tightest point as a cell fragment, with the note of its condition: "−59 % at tt
 *  27 °C", "−59 % at ss 125 °C, cm-lo". */
export function worstAtText(
  w: CheckWorstPoint,
  device?: CharacterizedDevice,
): { readonly line: Line; readonly notes: readonly Line[] } {
  const where = conditionWords(device, w.key);
  return {
    line:
      w.rangeEnd === undefined
        ? t`${checkMarginText(w)} at ${where}`
        : t`${checkMarginText(w)} at ${where}, ${nm(w.rangeEnd)}`,
    notes: notesOf(device, [w.key]),
  };
}

// --- why a condition was not run -----------------------------------------------------------

/**
 * Why a condition was not run, from the issue's data: its sentences, ending with the one action
 * where the designer can act, and the note of the condition. A run that did not complete and a
 * sheet that does not validate write no sentence here: their text is the items' own
 * (issueFindings).
 */
export function conditionIssueText(
  issue: ConditionIssue,
  key: ConditionKey,
  device?: CharacterizedDevice,
  design?: readonly Item[],
  nameBinding?: BindingNamer,
): Said {
  const where = conditionWords(device, key);
  // An issue about a device a block NAMES carries the binding the sheet stores; the caller says
  // how a reader meets it. Every other device field is the device's own name already.
  const bound = (binding: string): string => (nameBinding ? nameBinding(binding) : binding);
  const said = (lines: Line[]): Said => ({ lines, notes: notesOf(device, [key]) });
  const askedBy = 'isTransistor' in issue && issue.isTransistor ? 'Transistor' : 'Block';
  // A device problem in the words the verdict gives it too (deviceProblemText), then what it did,
  // and the blocks that are sized on the device where the sheet's own device is another.
  const sizedOn = (name: string): Line[] => {
    const blocks = 'blocks' in issue ? (issue.blocks ?? []) : [];
    if (!blocks.length) return [];
    const names = andLines(blocks.map((b) => [nm(b)]));
    return [
      blocks.length > 1
        ? t`${askedBy}s ${names} are sized on ${nm(name)}.`
        : t`${askedBy} ${names} is sized on ${nm(name)}.`,
    ];
  };
  const problemSaid = (
    problem: 'not-at-condition' | 'ambiguous' | 'incompatible',
    name: string,
    so: Line,
  ): Said => {
    const [what, fix] = deviceProblemText(problem, nm(name), where);
    return said([upperFirst(t`${what}, ${so}.`), ...sizedOn(name), fix]);
  };
  switch (issue.kind) {
    case 'absent-condition':
      return issue.missing === 'device'
        ? said([
            t`${askedBy} ${nm(issue.block ?? '')} names the device ${nm(bound(issue.device))}, and no table of ${nm(bound(issue.device))} is loaded.`,
            t`So the engine did not run this condition.`,
            t`Load a table of ${nm(bound(issue.device))} at ${where}.`,
          ])
        : problemSaid(
            'not-at-condition',
            issue.device,
            t`so the engine did not run this condition`,
          );
    case 'ambiguous-condition':
      return problemSaid('ambiguous', issue.device, t`so the engine did not run this condition`);
    case 'incompatible-table':
      return problemSaid(
        'incompatible',
        issue.device,
        t`so the engine runs none of its conditions`,
      );
    case 'finger-width': {
      const { blocks = [], loaded, finger, hasNoKey } = issue;
      const who = blocks.length ? andLines(blocks.map((b) => [nm(b)])) : t`The sheet`;
      const has = t`${who} ${blocks.length > 1 ? 'have' : 'has'}`;
      const of = { ...fingerProblem(finger, loaded, !hasNoKey), has };
      const [what, fix] = fingerProblemText(nm(issue.device), of, !hasNoKey);
      return said([t`${what}.`, t`So the engine did not run this condition.`, fix]);
    }
    case 'no-design':
      return issue.reason === 'no-design-at-base'
        ? said([
            t`The engine did not run ${where}, because ${noDesignClause(design)}.`,
            ...issue.on.flatMap((r) => {
              const i = design && pointedAt(r, design);
              return i ? [designLine(i)] : [];
            }),
          ])
        : said([
            t`No condition is chosen for sizing the design, so the engine did not run ${where}.`,
            t`Choose the condition at which the engine sizes the design.`,
          ]);
    case 'assumed-level': {
      const many = issue.names.length > 1;
      const names = andLines(issue.names.map(requirementName));
      return said([
        t`The engine does not check the sized design at ${where}, because ${names} ${many ? 'are' : 'is'} marked assumed.`,
        t`Write the ${many ? 'relations' : 'relation'} that ${many ? 'set' : 'sets'} ${names}, or mark ${many ? 'them' : 'it'} independent where nothing on the sheet sets ${many ? 'them' : 'it'}.`,
      ]);
    }
    case 'unrecorded-hold': {
      const names = andLines(issue.names.map(requirementName));
      return said([
        t`The check at ${where} holds ${names} at the gate voltage of the design run.`,
        t`The design run recorded no gate voltage for ${issue.names.length > 1 ? 'them' : 'it'}.`,
      ]);
    }
    case 'runtime-evaluation':
    case 'invalid-sheet-or-ref':
      return { lines: [], notes: [] };
  }
}

/** The items that validation refused, from the list the declined run carries. */
function refusedItems(run: ConditionRun): Item[] {
  if (run.state !== 'not-evaluated') return [];
  const on = run.issues.flatMap((i) => (i.kind === 'invalid-sheet-or-ref' ? i.on : []));
  return (run.items ?? []).filter((it) =>
    on.some(
      (r) => r.kind === it.kind && r.name === it.name && r.path.join('.') === it.path.join('.'),
    ),
  );
}

/** The text of a run's issues whose text is the items' own: a run that did not complete reads its
 *  incomplete items (incompleteText); a sheet that does not validate reads each item its findings
 *  are on, from the list the declined run carries (describe). Empty for the other issues. */
export function issueFindings(run: ConditionRun): FindingText[] {
  if (run.state !== 'not-evaluated') return [];
  if (run.issues.some((i) => i.kind === 'invalid-sheet-or-ref'))
    return refusedItems(run).map((it) => describe(it));
  if (run.issues.some((i) => i.kind === 'runtime-evaluation') && run.result?.items)
    return incompleteText(run.result.items);
  return [];
}

/** Every line of why a declined run was not run: the issues with a sentence of their own, then the
 *  items' own text. */
function issueLines(
  run: ConditionRun,
  device?: CharacterizedDevice,
  nameBinding?: BindingNamer,
): Line[] {
  if (run.state !== 'not-evaluated') return [];
  const own = run.issues.flatMap(
    (i) => conditionIssueText(i, run.key, device, run.items, nameBinding).lines,
  );
  const refused = refusedItems(run);
  const items = refused.length
    ? refused.flatMap((i) => {
        const why = i.status === 'failed' ? entryReason(i.cause) : undefined;
        return why ? [why] : findingLines(describe(i));
      })
    : issueFindings(run).flatMap(findingLines);
  return distinct([...own, ...items]);
}
