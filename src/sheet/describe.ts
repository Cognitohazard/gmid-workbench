// Every text a reader sees about an item's cause, built from the cause's data in one place. The
// code that produces a result writes data, never these sentences, so the app and a script read the
// same words, and a change of wording is a change here alone.

import type { AxisGap, LevelRefusal, NetlistAbout, OutsideTable, PastTypedRange } from '../types';
import { nodeCapacitanceName, nodeIn, nodeOfName, nodeVoltageName } from '../expr';
import { BASE_QUANTITIES, DERIVED_QUANTITIES } from '../namespace';
import { BARE_UNITS, UNIT_SPACE, andList, formatQuantity, spellUnit, withMinus } from '../units';
import { headroomLabel, leastHeadroomFor } from './lines';
import {
  apartText,
  checkMarginText,
  differenceText,
  marginText,
  meantLength,
  millivoltText,
  numberText,
  quantityText,
  apartTexts,
  typedTexts,
  withSharedUnit,
  withinTexts,
} from './quantity';

export {
  checkMarginText,
  marginText,
  millivoltText,
  quantityText,
  rangeText,
  residualText,
  sharePercentText,
  shortNumber,
  withinTexts,
  type WithinError,
} from './quantity';
import { namespaceUnit } from '../namespace';
import {
  BIAS_AXES,
  GROUND,
  MIN_WIDTH_CHECK_ID,
  PATH_SEP,
  PROVIDE_SEP,
  SIMPLIFICATION_NAMES,
  addressOf,
  childPath,
  devicesIn,
  splitProvide,
  withAddresses,
  type CheckOp,
  type AgainstPath,
  type CurrentPath,
  type MissingEnd,
  type OtherTransistors,
  type OtherValue,
  type SimplificationCost,
  type SimplificationRead,
  type SheetResult,
  type SimplifiedReport,
  type NodeInRange,
  type SourceRead,
  type SolveRange,
  type TreeReports,
  withDots,
  type VoltageFrom,
} from './types';
import { stepsSaid, type Field, type Worded, type Step } from './fields';
import {
  isAtStart,
  outsideBy,
  type NodeAt,
  type OutsideTableData,
  type SetOutside,
} from './outsidetable';
import type {
  CannotEvaluateData,
  CurrentTurn,
  Cause,
  CauseName,
  DesignVerdict,
  DidNotSettleData,
  NoPointData,
  NearPoint,
  WithNearPoint,
  SeveralPointsData,
  FailsData,
  HeldValue,
  Item,
  ItemRef,
  Law,
  LimitData,
  NotDeterminedData,
  NotReadData,
  BeyondData,
  ImpossibleData,
  NegativeData,
  NoRoomAt,
  OutsideRangeData,
  OutsideValue,
  PastLimit,
  NoSolutionData,
  NoSolutionRead,
  SampleStop,
  SearchData,
  SearchEnd,
  SearchStep,
  TopologyVerdict,
  UnevaluableAt,
  UnevaluablePoint,
  UnresolvedDevice,
  Verdict,
  WithheldOn,
} from './states';
import {
  ALMOST_NONE,
  heldIn,
  isFingerProblem,
  isInLimit,
  isInRegions,
  isWithinTableError,
  isMeasured,
  pointerTo,
  rootsFirst,
  transistorRef,
  pathOfItem,
  readsOutside,
  isOfPart,
} from './states';
import { endEntryNotWellFormed, isProof } from './verdict';
import { incompleteOn } from './states';
import type { Blocker, StructureFinding, StructureProblem } from './gate';
import type { NoNumber } from './nonumber';
import type {
  ClosestBalance,
  FlowAt,
  Helps,
  UntriedReason,
  ProofDirection,
  ProofGap,
  ProofReason,
  TableErrorReason,
  TurnedDevice,
} from './proof';
import type { StatementPlace } from './relations';
import type { NoMeanings } from './meaning';
import { isRatio } from './laws';
import { MOST_POINTS } from './severalpoints';
import type { ErrorSource, MarginError, ReadBetween } from './tableshift';

// ── Numbers, units and names as a message quotes them ────────────────────────────────────────

/** A wire's name as a message quotes it. */
export const wireName = (w: string): string => `node ${w}`;

/** The ends of a stretch that were stepped in, low end first. */
export const stepsOf = (ends: readonly [SearchEnd, SearchEnd]): SearchStep[] => [
  ...(ends[0].stepped !== undefined
    ? [
        {
          side: 'below' as const,
          x: ends[0].x,
          reason: ends[0].stepped,
          ...(ends[0].steppedBy ? { by: ends[0].steppedBy } : {}),
        },
      ]
    : []),
  ...(ends[1].stepped !== undefined
    ? [
        {
          side: 'above' as const,
          x: ends[1].x,
          reason: ends[1].stepped,
          ...(ends[1].steppedBy ? { by: ends[1].steppedBy } : {}),
        },
      ]
    : []),
];

/** A cause as one paragraph: the lines a reader is shown for it, then its fix. A result's message
 *  strings are these, so a script reads the words the panel shows. A statement of the sheet that
 *  cannot be read or leaves the design open keeps the words of the finding that raised it, so
 *  validation and evaluation state it once (withoutRestated). `ref` is the item that has it, where it
 *  is not of the sheet's own. */
export const causeMessage = (c: Cause, ref?: ItemRef): string =>
  c.kind === 'not-read' || c.kind === 'not-determined'
    ? c.data.message
    : findingMessage(textOf(c, ref));

/** Why a device was not sized on its table as a paragraph: an axis the table does not sweep
 *  (`unswept`), or one the sheet states no value on. `ref` names the device. */
export const gapsMessage = (
  gaps: readonly AxisGap[],
  unswept: boolean,
  bySimplification: boolean,
  ref: ItemRef,
): string =>
  findingMessage(
    textOf(
      {
        kind: 'cannot-evaluate',
        data: {
          why: unswept ? 'no-sweep' : 'no-bias',
          name: gaps.map((g) => g.axis).join(', '),
          reason: '',
          gaps,
          ...(bySimplification ? { bySimplification: true as const } : {}),
        },
      },
      ref,
    ),
  );

/** Every device, anywhere in one evaluation's tree, that was refused because its table lacks a
 *  sweep its line uses (SizingReport.unswept): why, as a paragraph that names the device by its
 *  path. Empty when every device had the data it asked for. Consulted before any reading of
 *  the run's other failures: with a device missing, what the rest of the design then did is not a
 *  finding about the design. */
export const refusedIn = (res: TreeReports): string[] =>
  devicesIn(res, ({ sizing }, device) =>
    sizing?.unswept?.length
      ? [
          gapsMessage(
            sizing.gaps ?? gapsNamed(sizing.unswept.join(', ')),
            true,
            sizing.bySimplification === true,
            transistorRef(device),
          ),
        ]
      : [],
  );

/** One read beyond a table as a paragraph, with the device named by the path the record gives. */
export const outsideMessage = (r: OutsideTable): string =>
  causeMessage({ kind: 'outside-table', data: r });

// ── What a reader is shown: short names and detail lines ──────────────────────────────────────
//
// The texts follow one standard: each detail line is one fact made from data, at most 20 words, in
// the active voice, with no bracketed aside and no dash clause; a name from the sheet is written as
// the sheet writes it, with no quotation marks; a number is in engineering notation with an SI
// prefix and its unit, to three significant digits; a range reads "from 0 V to 0.9 V", in one
// prefix; a search line gives the value of the quantity the designer wrote, not the difference the
// engine searches; the last line is an action only where a specific one exists, and begins with a
// verb.
//
// A line is a list of segments: plain text, a name from the sheet, or an expression from the
// sheet. The panel sets names and expressions in code font; `lineText` gives the plain string a
// script or a test reads. The standard's checks read the text segments only, and a name or an
// expression counts as one word.

/** One piece of a line: the engine's own words, a name the sheet writes, or an expression the
 *  sheet writes. */
export interface Segment {
  /** `value`: a value as the sheet writes it (a number, a word, a reference), set apart from the
   *  words of the sentence. `equation`: an expression of the calculation, and `symbol`: that of a quantity, such
   *  as `V_GS`. A screen can typeset both. */
  readonly kind: 'text' | 'name' | 'expr' | 'value' | 'equation' | 'symbol';
  readonly text: string;
  /** For a name that names an item of the result: that item, so a reader can link to it. */
  readonly ref?: ItemRef;
}

/** A detail line, as segments. */
export type Line = readonly Segment[];

/** A name from the sheet, as a segment. A number of a design has its address in place of a name. */
export const nm = (text: string, ref?: ItemRef): Segment => ({
  kind: 'name',
  text: addressOf(text),
  ...(ref ? { ref } : {}),
});
/** An expression from the sheet, as a segment. */
const ex = (text: string): Segment => ({ kind: 'expr', text: withAddresses(text.trim()) });
/** The symbol of a quantity, as a segment. */
export const sym = (text: string): Segment => ({ kind: 'symbol', text });

type Part = string | Segment | Line;

const isSegment = (p: Part): p is Segment => typeof p === 'object' && !Array.isArray(p);

/** Builds a line: the template's own text is text, an interpolated string is text, and a segment
 *  or a line is spliced in as it is. Neighbouring text segments are joined. */
export function t(strings: TemplateStringsArray, ...parts: Part[]): Line {
  const out: Segment[] = [];
  const push = (s: Segment): void => {
    if (!s.text) return;
    const last = out[out.length - 1];
    if (s.kind === 'text' && last?.kind === 'text')
      out[out.length - 1] = { kind: 'text', text: last.text + s.text };
    else out.push(s);
  };
  strings.forEach((str, k) => {
    push({ kind: 'text', text: str });
    if (k < parts.length) {
      const p = parts[k] as Part | undefined | null;
      // A part the data left out (a word looked up for a value no table lists) adds nothing,
      // rather than stopping the text.
      if (p === undefined || p === null) return;
      if (typeof p === 'string') push({ kind: 'text', text: p });
      else if (isSegment(p)) push(p);
      else p.forEach(push);
    }
  });
  return out;
}

/** The plain string of a line, for a script, a log or a test. */
export const lineText = (line: Line): string => line.map((s) => s.text).join('');

/** Lines joined as a list reads: "a, b and c". */
export const andLines = (ls: readonly Line[]): Line =>
  ls.reduce<Line>(
    (acc, l, k) => (k === 0 ? l : t`${acc}${k === ls.length - 1 ? ' and ' : ', '}${l}`),
    [],
  );

/** What a detail line breaks of the message standard; empty for a line that keeps it. The checks
 *  read the text segments only, and a name or an expression counts as one word. The tests read
 *  every text through this. */
export function standardProblems(line: string | Line): string[] {
  const segs: Line = typeof line === 'string' ? [{ kind: 'text', text: line }] : line;
  // A name or an expression stands as one word that no pattern reads.
  const text = segs.map((s) => (s.kind === 'text' ? s.text : 'N')).join('');
  const out: string[] = [];
  const has = (re: RegExp, what: string): void => {
    if (re.test(text)) out.push(what);
  };
  // A word holds a letter or a digit; a separator such as "·" or a dash is not one.
  const words = text
    .trim()
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w));
  if (words.length > 20) out.push('more than 20 words');
  const label = /^[^\s:]+(?: [^\s:]+){0,3}:\s/;
  has(label, 'opens with a label and a colon');
  if (!label.test(text)) has(/:\s/, 'a colon inside the line');
  has(/\d(\.\d+)?e[-+]?\d/, 'a raw exponent');
  // Significant digits, counted without leading zeros and an integer's trailing zeros: 0.0643
  // has three, 10000 has one.
  for (const n of text.match(/\d+(?:\.\d+)?/g) ?? []) {
    const digits = n.includes('.')
      ? n.replace('.', '').replace(/^0+/, '')
      : n.replace(/^0+/, '').replace(/0+$/, '');
    if (digits.length > 4) {
      out.push('more than four significant digits');
      break;
    }
  }
  has(/["“”]/, 'a quotation mark');
  has(/\([^)]*\s[^)]*\)/, 'a bracketed aside');
  has(/\s[—–]\s|\s-\s/, 'a dash clause');
  has(/\w__\w/, 'a name in the code spelling');
  // "bracket" is the search's word; a square bracket is the reader's.
  has(
    /\b(lhs|rhs|givens|param|override|probe|clamp|crossing|finite|resolve)\b|(?<!square )\bbracket\b/,
    'a word of the code',
  );
  has(/\[[^\]]*,[^\]]*\]/, 'a range in square brackets');
  const range = /from (-?[\d.]+) ([^\s\d.,]*) to (-?[\d.]+) ([^\s\d.,]*)/.exec(text);
  if (range && range[2] !== range[4]) out.push('two prefixes in one range');
  return out;
}

/** The short name of each cause: one table, so a change of wording is here alone. Two causes share
 *  "did not settle"; their first detail line tells them apart, and the data keep the two kinds. */
export const CAUSE_NAMES: { readonly [C in CauseName]: string } = {
  'not-read': 'sheet not read',
  'not-supported': 'not supported',
  'not-determined': 'design not determined',
  'outside-table': 'outside the table',
  exchanged: 'drain and source swapped',
  'turns-round': 'current turns round',
  'cannot-evaluate': 'cannot be calculated',
  'no-solution': 'no solution (proved)',
  'no-crossing': 'no solution found (not proved)',
  'none-in-range': 'no solution in the stated range',
  'no-point': 'no solution found',
  'several-points': 'several operating points',
  'did-not-settle': 'did not settle',
  limit: 'did not settle',
  'outside-range': 'outside its range',
  impossible: 'not possible',
  fails: 'fails',
};

/** The word each verdict reads, in lower case as the item texts are, and `not-calculated` for a range end
 *  or a block that has no verdict, as the engine did not calculate it. Every reader takes a verdict's word
 *  from here. */
export const VERDICT_WORDS: Readonly<
  Record<DesignVerdict | TopologyVerdict | 'not-calculated', string>
> = {
  compliant: 'compliant',
  borderline: 'borderline',
  'non-compliant': 'non-compliant',
  'no-operating-point': 'no operating point',
  undetermined: 'undetermined',
  feasible: 'feasible',
  infeasible: 'infeasible',
  'not-calculated': 'not calculated',
};

/** What an item that is withheld reads (the word of a verdict not calculated, VERDICT_WORDS). */
export const WITHHELD_NAME = VERDICT_WORDS['not-calculated'];

/** A finding as this module reads it: a kind and its data. The causes are the first family; a
 *  later family joins this union and the table in textOf, and nothing else changes. */
export type Finding = Cause;

/** What a reader is shown for a finding: a short name, and the detail lines under it, as segments
 *  and as the plain strings `lineText` gives. */
export interface FindingText {
  readonly name: string;
  readonly segments: readonly Line[];
  readonly lines: readonly string[];
  /** What the designer changes to resolve the finding, in one sentence built from its data (see
   *  fixOf), as segments and as plain text. Absent where the data cannot name a change: a finding
   *  that is ok, a check that fails (the change is a design choice), and a cause whose data name
   *  no single change. A finding's own lines may already end in advice of the same kind, in other
   *  words: a reader that shows this field in its own place shows it instead of that line. */
  readonly fix?: Line;
  readonly fixText?: string;
  /** The same change as fields: a number in it stands alone, and a change without one is one field of words. */
  readonly change?: readonly Field[];
  /** The text without the lines that advise a change, where `fix` is given; the whole text where
   *  it is not. A reader that shows `fix` shows these lines before it. */
  readonly body: readonly Line[];
  readonly bodyLines: readonly string[];
  /** The finding as values, where it has a value and a limit. */
  readonly brief?: Brief;
  /** The list behind it, where a search or a node gives more numbers than its line. */
  readonly why?: Why;
  /** The range that a search went through. */
  readonly searched?: SearchBar;
  /** The reason of a finding that is no value with a limit, where the reason has numbers. It is what keeps a search
   *  from any number, "the table of M1 holds only V_SB = 0 V", or typed values that contradict each other. */
  readonly because?: Worded;
}

/** The list behind a finding: one sentence, the equation that has no solution, and the numbers in it. */
export interface Why {
  readonly name: Line;
  /** What is said of it, such as `no value fits`. */
  readonly words: string;
  readonly sentence: Line;
  /** The two sides of the equation, as expressions of the sheet. */
  readonly equation?: readonly [left: string, right: string];
  readonly rows: readonly WhyRow[];
  /** What keeps a search from being a proof. */
  readonly notes?: readonly Line[];
}

/** One number of such a list. */
export interface WhyRow {
  readonly name: Line;
  readonly words?: Line;
  readonly value: string;
}

/** The range that a search went through, for a reader that draws it. */
export interface SearchBar {
  readonly name: Line;
  readonly range: readonly [number, number];
  /** The two ends with their unit. */
  readonly ends: readonly [string, string];
  /** The parts that the tool could not calculate. */
  readonly open: readonly (readonly [number, number])[];
  /** The side past which the proof shows that the solution would lie. */
  readonly beyond?: 'below' | 'above';
}

/** The lines of a finding's text that advise a change. A finding that names its fix gives its text
 *  without them, and without a line that is the fix, as `body`, so a reader that shows the fix reads
 *  the advice once. */
const ADVICE = new WeakSet<Line>();
const advice = (l: Line): Line => {
  ADVICE.add(l);
  return l;
};

/** The lines that say what the engine did, or what kind of finding this is, before the line that
 *  gives the cause. A reader with room for one sentence passes over them (see verdictBrief). */
const SETTING = new WeakSet<Line>();
const setting = (l: Line): Line => {
  SETTING.add(l);
  return l;
};

/** A finding's lines as a reader shows them: where it names its fix, the text without its own
 *  advice and then the fix, so the change reads once; else its whole text. The app and a script
 *  read a finding through this one rule. */
export const findingLines = (f: FindingText): readonly Line[] =>
  f.fix ? [...f.body, f.fix] : f.segments;

/** A finding as one paragraph: its lines, then the fix it names. */
export const findingMessage = (f: FindingText): string => findingLines(f).map(lineText).join(' ');

export const finding = (name: string, segments: readonly Line[], fix?: Line): FindingText => {
  const body = fix
    ? segments.filter((l) => !ADVICE.has(l) && lineText(l) !== lineText(fix))
    : segments;
  return {
    name,
    segments,
    lines: segments.map(lineText),
    body,
    bodyLines: body.map(lineText),
    ...(fix ? { fix, fixText: lineText(fix) } : {}),
  };
};

/** The SI prefix of each engineering group a range is quoted in. */
const SI_PREFIX: Record<number, string> = {
  [-15]: 'f',
  [-12]: 'p',
  [-9]: 'n',
  [-6]: 'µ',
  [-3]: 'm',
  3: 'k',
  6: 'M',
  9: 'G',
  12: 'T',
};

/** A range as a reader reads one: "from 0.05 V to 0.7 V". Both ends take the prefix of the
 *  larger, and the smaller is rounded to the larger's last digit, so one range never reads in two
 *  prefixes. A pure number and a ratio of like units keep their own forms. */
const toText = (lo: number, hi: number, unit?: string): string => {
  const big = Math.max(Math.abs(lo), Math.abs(hi));
  if (!unit || unit === '1' || /^(\w+)\/\1$/.test(unit) || big === 0 || !Number.isFinite(big))
    return `${quantityText(lo, unit)} to ${quantityText(hi, unit)}`;
  const shownBig = Number(big.toPrecision(3));
  // The prefix: none from a tenth up to one, else the engineering group of the larger end.
  const exp3 = shownBig >= 0.1 && shownBig < 1 ? 0 : Math.floor(Math.log10(shownBig) / 3) * 3;
  const decimals = Math.max(0, 2 - Math.floor(Math.log10(shownBig / 10 ** exp3)));
  const num = (x: number): string => {
    const n = Number((x / 10 ** exp3).toFixed(decimals));
    return withMinus(String(n === 0 ? 0 : n));
  };
  // An end that is not zero never reads as zero: beside a far larger one it takes its own prefix.
  if (
    [lo, hi].some(
      (x) => x !== 0 && Number(x / 10 ** exp3).toFixed(decimals) === (0).toFixed(decimals),
    )
  )
    return `${quantityText(lo, unit)} to ${quantityText(hi, unit)}`;
  const prefix = exp3 === 0 ? '' : (SI_PREFIX[exp3] ?? '');
  return `${num(lo)}${UNIT_SPACE}${prefix}${unit} to ${num(hi)}${UNIT_SPACE}${prefix}${unit}`;
};

/** The range as `toText` writes it, after "from". */
const spanText = (lo: number, hi: number, unit?: string): string => `from ${toText(lo, hi, unit)}`;

/** A block by its path, naming its sheet item. */
const blockSegment = (path: readonly string[]): Segment =>
  nm(path.join('.'), { kind: 'sheet', path, name: '' });

/** A name with the blocks it belongs to after it: "V_ref in block bias". The name links to the
 *  item it is, where the caller knows which. */
const inBlock = (name: string, path: readonly string[], ref?: ItemRef): Line =>
  path.length ? t`${nm(name, ref)} in block ${blockSegment(path)}` : [nm(name, ref)];

/** The names of parts of the circuit, each with its link: all of them, or where there are more than
 *  seven, the first five and how many more. */
const partNames = (parts: readonly ItemRef[]): Line[] => {
  const names = parts.map((p): Line => [nm([...p.path, p.name].join('.'), p)]);
  return names.length > 7 ? [...names.slice(0, 5), t`${String(names.length - 5)} more`] : names;
};

/** That parts are not supported, as a clause: "Q1, Q2 and XA are not supported". */
const notSupported = (parts: readonly ItemRef[]): Line =>
  t`${andLines(partNames(parts))} ${parts.length > 1 ? 'are' : 'is'} not supported`;

/** The parts that keep a design from a verdict, for the line that starts with the word of the verdict:
 *  "not supported: Q1, Q2, XA". Undefined where the verdict rests on no part. */
export function notSupportedLine(v: Verdict): Line | undefined {
  const parts = v.failed.filter((f) => f.kind === 'part');
  return parts.length
    ? partNames(parts).reduce<Line>(
        (l, name, k) => t`${l}${k ? ', ' : ' '}${name}`,
        t`not supported:`,
      )
    : undefined;
}

/** An unknown as a reader reads it. */
export const unknownName = (d: Pick<SearchData, 'path' | 'unknown'>): Line =>
  inBlock(d.unknown, d.path, { kind: 'search', path: d.path, name: d.unknown });

interface QuantityWords {
  readonly one: string;
  readonly many: string;
  readonly unit?: string;
  readonly symbol?: string;
}

/** The plain words and the unit for each quantity a table is read at or a device is sized by:
 *  one table, so a sentence can say "a length of 5 µm" and "the table holds lengths". The reasons of
 *  a sheet file have the symbol, where it differs from the words. */
const QUANTITY_WORDS: Record<string, QuantityWords> = {
  vgs: { one: 'gate-source voltage', many: 'gate-source voltages', unit: 'V', symbol: 'V_GS' },
  vds: { one: 'drain-source voltage', many: 'drain-source voltages', unit: 'V', symbol: 'V_DS' },
  vsb: { one: 'source-body voltage', many: 'source-body voltages', unit: 'V', symbol: 'V_SB' },
  l: { one: 'length', many: 'lengths', unit: 'm', symbol: 'L' },
  W: { one: 'width', many: 'widths', unit: 'm', symbol: 'W' },
  id: { one: 'drain current', many: 'drain currents', unit: 'A', symbol: 'I_D' },
  gm: { one: 'transconductance', many: 'transconductances', unit: 'S', symbol: 'gm' },
  gm_id: { one: 'gm/ID', many: 'values of gm/ID', symbol: 'gm/ID' },
  vstar: { one: 'V*', many: 'values of V*', unit: 'V' },
};
const quantityWords = (q: string): QuantityWords =>
  QUANTITY_WORDS[q] ?? {
    ...{ one: q, many: `values of ${q}`, unit: namespaceUnit(q) },
    ...(SYMBOLS.has(q) ? { symbol: SYMBOLS.get(q) } : {}),
  };
/** The symbols of the quantities that have no plain words. */
const SYMBOLS: ReadonlyMap<string, string> = new Map([
  // A capacitance or a charge, such as C_gd.
  ...BASE_QUANTITIES.filter(({ unit }) => unit === 'F' || unit === 'C').map(
    ({ key }) => [key, `${key[0].toUpperCase()}_${key.slice(1)}`] as const,
  ),
  ['id_w', 'I_D/W'],
  ['gm_gds', 'gm/gds'],
  ['ft', 'f_T'],
  ['ro', 'r_o'],
]);

/** The device quantities a table holds or the namespace derives, by key. */
const DEVICE_KEYS = new Set([...BASE_QUANTITIES, ...DERIVED_QUANTITIES].map((q) => q.key));

/** A device quantity in a sentence: its plain words where the table has them, else its symbol. */
const deviceQuantity = (key: string): Line =>
  QUANTITY_WORDS[key] ? t`the ${QUANTITY_WORDS[key].one}` : [nm(key)];

/** A name as a reader reads it: a block's output in plain words ("the drain current of part in",
 *  "V_b of block pbias"), anything else as the sheet writes it. */
export const nameText = (n: string): Line => {
  const parts = n.trim().split('__');
  if (parts.length < 2 || parts.some((p) => !p)) return [nm(n.trim())];
  const last = parts.pop() as string;
  const where = parts.join('.');
  if (DEVICE_KEYS.has(last)) return t`${deviceQuantity(last)} of transistor ${nm(where)}`;
  return t`${nm(last)} of block ${nm(where)}`;
};

/** A transistor as a reader reads it, by its path. */
const partName = (device: string): Line => t`transistor ${partLink(device)}`;
const partLink = (device: string): Segment => nm(device, transistorRef(device));

/** Any item as the subject of a sentence names it. */
const itemName = (r: ItemRef): Line => {
  if (r.kind === 'sheet') return r.path.length ? t`block ${blockSegment(r.path)}` : t`the sheet`;
  if (r.kind === 'transistor') return partName(pathOfItem(r));
  const ref: ItemRef = { kind: r.kind, path: r.path, name: r.name };
  const of = headroomFor(r);
  if (of) return t`the ${nm(headroomLabel([...r.path, ...of]), ref)}`;
  return inBlock(r.name, r.path, ref);
};

/** For a least headroom: the transistor that it is for, or none where it is for a whole sheet. */
const headroomFor = (r: ItemRef): readonly string[] | undefined => {
  const of = r.kind === 'requirement' ? leastHeadroomFor(r.name) : undefined;
  return of === undefined ? undefined : of ? [of] : [];
};

/** What the expression of an item belongs to, as the subject of a sentence: the item itself, and the
 *  limit of a least headroom. */
const writtenName = (r: ItemRef): Line => {
  const of = headroomFor(r);
  if (!of) return itemName(r);
  const whose = of.length ? [nm([...r.path, ...of].join(PATH_SEP))] : inEach(r.path);
  return t`the headroom asked of ${whose}`;
};
const inEach = (path: readonly string[]): Line =>
  path.length ? t`each transistor in block ${blockSegment(path)}` : t`each transistor`;

/** The first letter of a sentence made capital where the engine's own word opens it ("Transistor in",
 *  "The device"); a name from the sheet keeps the case the sheet writes it in. */
export const upperFirst = (l: Line): Line =>
  l[0]?.kind === 'text' && /^(the|transistor|block|neither|no|more) /.test(l[0].text)
    ? capitalized(l)
    : l;

/** A line with its first letter a capital, whatever the word. A name that opens it stays as it is
 *  written. */
export const capitalized = (l: Line): Line => {
  const [first, ...rest] = l;
  return first?.kind === 'text'
    ? [{ kind: 'text', text: first.text.charAt(0).toUpperCase() + first.text.slice(1) }, ...rest]
    : l;
};

/** Whether a side is a single name, which a sentence can quote; a longer expression is named by
 *  its place, and shown once in its own line. */
const isName = (s: string): boolean => /^[A-Za-z_][\w.]*$/.test(s.trim());

/** Whether the search stepped end `k` in from the range by more than a thousandth of the range: a
 *  step that small sits at the numerical edge of the range, says nothing a designer can use, and
 *  reads as the range end. The data keep the true numbers. */
const farStep = (d: SearchData & NoSolutionRead, k: 0 | 1): boolean => {
  const e = d.ends[k];
  if (e.stepped === undefined) return false;
  const { span } = rangeGiven(d);
  return (
    Math.abs(e.x - span[k]) > 1e-3 * Math.abs(span[1] - span[0]) &&
    quantityText(e.x, d.unit, 4) !== quantityText(span[k], d.unit, 4)
  );
};

/** The words for the quantity that a search without a typed range ran over. */
const searchedWords = ({ range }: SearchData): QuantityWords =>
  quantityWords(range.quantity ?? 'l');

/** What such a search ran over. */
const heldInTable = (d: SearchData): Line => t`the ${searchedWords(d).many} that the table holds`;

/** To let such a search go further. A table limits a length and a gm/ID, and it does not limit a voltage
 *  that no transistor has across it, such as a supply. */
const beyondTable = (d: SearchData): Line =>
  d.range.quantity === 'vds'
    ? t`Give ${unknownName(d)} a range that goes further.`
    : t`Load a table that holds a wider range of ${searchedWords(d).many}.`;

/** The range a failed search was given, and how the reader names it. */
function rangeGiven(d: SearchData): { span: [number, number]; what: Line } {
  const w = d.range.wiring?.range;
  const wire = d.range.wires?.[0];
  if (d.stage === 'physical' && w)
    return {
      span: [w[0], w[1]],
      what: wire
        ? t`the range node ${nm(wire)} can take`
        : t`the physical range of ${unknownName(d)}`,
    };
  if (d.stage === 'table') return { span: [d.searched[0], d.searched[1]], what: heldInTable(d) };
  return { span: [d.searched[0], d.searched[1]], what: t`the search range on the sheet` };
}

// ── The searches of a sheet file ──────────────────────────────────────────────────────────────
//
// A sheet file says nothing about searches. So a text names what the value has to meet in the circuit
// (Law), and no expression that only the calculation has.

/** The program, as the text of a sheet file and that of an earlier sheet name it. */

/** The voltage of a node by its path from the top sheet, such as `V(out)` and `bias.V(x)`. */
const voltageOf = (node: string): string => {
  const at = node.lastIndexOf(PATH_SEP) + 1;
  return `${node.slice(0, at)}V(${node.slice(at)})`;
};

/** The voltage from one node to another one, where none is ground: "V(inp) − V(tail)". */
const voltageBetween = ([high, low]: readonly [string, string]): Line =>
  high && low
    ? t`${nm(voltageOf(high))} − ${nm(voltageOf(low))}`
    : low
      ? t`−${nm(voltageOf(low))}`
      : [nm(voltageOf(high))];

type VoltageLaw = Extract<Law, { kind: 'gate' | 'drop' }>;
type CurrentLaw = Extract<Law, { kind: 'currents' }>;
type LineLaw = Extract<Law, { kind: 'line' }>;

const ownVoltage = ({ kind, part }: VoltageLaw): Line =>
  kind === 'gate' ? t`${sym('V_GS')} of transistor ${nm(part)}` : t`the voltage across ${nm(part)}`;

/** The two sides of a line. A side that is only a number has the unit of the other side, and it is written as
 *  the numbers of the sentence around it are. */
const lineSides = ({ left, right, unit }: LineLaw): Line[] =>
  [left, right].map((side) => {
    if (!side.trim() || !Number.isFinite(Number(side))) return [ex(side)];
    return t`${unit ? quantityText(Number(side), unit) : side.trim()}`;
  });

/** What a law says, solved for `unknown` where that is one of its nodes. */
export function lawLine(law: Exclude<Law, CurrentLaw>, unknown = ''): Line {
  if (law.kind === 'line') {
    const [left, right] = lineSides(law);
    return t`${left} = ${right}`;
  }
  const [high, low] = law.nodes;
  const own = ownVoltage(law);
  if (high && low && voltageOf(low) === unknown)
    return t`${nm(unknown)} = ${nm(voltageOf(high))} − ${own}`;
  if (high && low && voltageOf(high) === unknown)
    return t`${nm(unknown)} = ${nm(voltageOf(low))} + ${own}`;
  return t`${voltageBetween(law.nodes)} = ${own}`;
}

/** KCL, with its node where all of its currents are at one: "KCL at node out". */
export const kclLine = (node?: string): Line =>
  node === undefined ? t`KCL` : t`KCL at node ${nm(node)}`;

/** What a value has to do to a law, as a verb and its object: "meets KCL at node out", "gives M1 the V_GS that it
 *  needs". */
function taskOf(law: Law): { verb: string; what: Line } {
  if (law.kind === 'line') return { verb: 'meet', what: lawLine(law) };
  if (law.kind !== 'currents')
    return {
      verb: 'give',
      what: t`${nm(law.part)} the ${law.kind === 'gate' ? sym('V_GS') : 'voltage'} that it needs`,
    };
  if (law.node !== undefined) return { verb: 'meet', what: kclLine(law.node) };
  return law.parts.length > 1
    ? { verb: 'balance', what: currentsOf(law) }
    : { verb: 'give', what: t`${nm(law.parts[0] ?? '')} the current that KCL needs` };
}

/** What a value of a choice meets, in the fewest words that name it: "Rin", "KCL at node out". */
function targetOf(law: Law): { verb: string; what: Line } {
  if (law.kind === 'line') {
    const name = [law.left, law.right].find(isNameOfValue);
    if (name !== undefined) return { verb: 'meet', what: [nm(name)] };
  }
  return taskOf(law);
}

/** Whether one side of a line is a name, and no number or expression. */
const isNameOfValue = (side: string): boolean =>
  /^[A-Za-z_][\w.]*$/.test(side) || nodeOfName(side) !== undefined;

/** What each value that a search can find does, as a verb and its object: it meets a result, a law, or both sides of the
 *  relation that the sheet writes itself. Undefined where the search has no other value. */
export function targetOfSearch({
  target,
}: Pick<SolveRange, 'target'>): { verb: string; what: Line } | undefined {
  if (!target) return undefined;
  return 'kind' in target
    ? targetOf(target)
    : { verb: 'meet', what: t`${ex(target[0])} = ${ex(target[1])}` };
}

/** The most other values that a line names. */
const MOST_NAMED = 3;

/** That other values of a choice meet the same target as the one that was found, with how to take one of
 *  them: "24.1 µA meets Rin too. Narrow the range to take it." Without a typed range, such as at an inner
 *  node, a requirement decides: "Add a requirement on V(out) to take it." Values at which everything holds
 *  stand alone, and three of them at most: "1.5, 2.5, 3.5 and 5 more meet y too." Where there are none, the
 *  first of the others stands there with what does not hold. The voltage of a node can also differ between
 *  the operating points of one circuit, so its line says that the sizes differ. A line that does not stand in
 *  the row of the choice names it (`isApart`): "Narrow the range of I1 to take it." */
export function otherValueLines(
  {
    others = [],
    hasMoreOthers,
    target,
    param,
    author,
    wires,
  }: Pick<SolveRange, 'others' | 'hasMoreOthers' | 'target' | 'param' | 'author' | 'wires'>,
  unit: string | undefined,
  isApart = false,
): Line[] {
  const task = targetOfSearch({ target });
  if (!task) return [];
  const { verb, what } = task;
  const start = (of: readonly OtherValue[]): Line =>
    wires?.length && of.every((o) => o.hasOtherSizes) ? t`With other sizes, ` : t``;
  const whole = others.filter((o) => !o.breaks);
  if (whole.length) {
    const named = whole.slice(0, MOST_NAMED).map((o) => quantityText(o.value, unit));
    const rest = whole.length - named.length;
    const values = [
      ...withSharedUnit(named),
      ...(hasMoreOthers ? ['more'] : rest ? [`${rest} more`] : []),
    ];
    const isOne = values.length === 1;
    const advice = author
      ? t`Narrow the range${isApart ? t` of ${nm(param)}` : ''}`
      : t`Add a requirement on ${nm(param)}`;
    return [
      t`${start(whole)}${andLines(values.map((v) => t`${v}`))} ${isOne ? `${verb}s` : verb} ${what} too.`,
      t`${advice} to take ${isOne ? 'it' : 'one of them'}.`,
    ];
  }
  const [first] = others;
  if (!first?.breaks) return [];
  return [
    t`${start([first])}${quantityText(first.value, unit)} ${verb}s ${what} too, but ${missText(first.breaks)}.`,
  ];
}

/** What the goal of a sheet makes least, by its short name. */
export const COST_NAME = 'current × area';

const COUNTS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];
/** How many transistors have the same values, and which of them is used: the one that the goal prefers, or without a goal
 *  the one with the lowest V_GS. `hasMore` says that there are more of them than `n`. */
export function usedOf(
  n: number,
  { hasGoal, hasMore }: { readonly hasGoal: boolean; readonly hasMore?: boolean },
): { readonly count: string; readonly used: string } {
  const count = COUNTS[n] ?? String(n);
  const least = `${n === 2 && !hasMore ? 'smaller' : 'smallest'} ${COST_NAME}`;
  return {
    count: `${hasMore ? `More than ${count.toLowerCase()}` : count} transistors`,
    used: `The one with the ${hasGoal ? least : 'lowest V_GS'} is used.`,
  };
}

/** That several transistors have the two quantities that set one, and which of them the sheet uses: "Two transistors have
 *  ro = 50 kΩ and id = 20 µA. The one with the smaller current × area is used. Type a range for gm_id to take the other
 *  one." Where nothing holds at another one, the first of them stands there with what does not hold. */
export function otherTransistorLines(
  { stated, values, hasMore }: OtherTransistors,
  hasGoal: boolean,
): Line[] {
  const have = andLines(
    Object.entries(stated).map(([q, v]) => t`${nm(q)} = ${quantityText(v, namespaceUnit(q))}`),
  );
  const whole = values.filter((o) => !o.breaks);
  if (whole.length) {
    const isPair = whole.length === 1 && !hasMore;
    const { count, used } = usedOf(whole.length + 1, { hasGoal, hasMore });
    // The gm/ID tells them apart, except where it is what they have in common.
    const by = 'gm_id' in stated || ('gm' in stated && 'id' in stated) ? 'vgs' : 'gm_id';
    return [
      t`${count} have ${have}. ${used}`,
      t`Type a range for ${nm(by)} to take ${isPair ? 'the other one' : 'another one'}.`,
    ];
  }
  const [first] = values;
  if (!first?.breaks) return [];
  return [t`Another transistor has ${have} too, but ${missText(first.breaks)}.`];
}

/** What does not hold at another value of a choice (OtherValue.breaks). */
function missText(b: NonNullable<OtherValue['breaks']>): Line {
  switch (b.kind) {
    case 'region':
      return t`${nm(b.device)} is not in ${b.region === 'triode' ? 'the triode region' : 'saturation'} there`;
    case 'source':
      return t`${lowerFirst(sourceName(b.source))} would need less than 0 V across it there`;
    case 'range':
      return t`${nm(b.param)} is ${quantityText(b.value, b.unit)} there, and its range ${b.end === 'min' ? 'starts' : 'ends'} at ${quantityText(b.limit, b.unit)}`;
    case 'requirement': {
      const { text, lhs, rhs, unit, minWidth, transistor } = b.data;
      if (minWidth || transistor !== undefined || !isNameOfValue(text.lhs))
        return t`${itemName(b.at)} fails there`;
      return t`${nm(childPath(b.at.path.join(PATH_SEP), text.lhs))} is ${quantityText(lhs, unit)} there, and its limit is ${quantityText(rhs, unit)}`;
    }
    case 'no-number': {
      if (b.isOutside) return t`${nm(pathOfItem(b.at))} is outside its table there`;
      const what = itemName(b.at);
      return b.at.kind === 'search'
        ? t`the tool finds no ${what} there`
        : t`${what} has no number there`;
    }
    case 'several-points':
      return t`the circuit has several operating points there`;
    case 'left':
      return t`the circuit leaves this operating point by itself`;
  }
}

/** That a choice or an input is found outside its limit: its values, and what gives them. */
function outsideRangeText(d: OutsideRangeData, ref?: ItemRef): Line[] {
  const { searched, limit, end } = d;
  return [
    t`${briefLine(rangeBrief(d, ref))}.`,
    outsideRangeSentence(d, ref),
    ...(d.supply !== undefined && searched
      ? [t`The tool ${openLimitLine(searched, { [end]: limit }, t`its range`, unitBeside(d))}`]
      : []),
  ];
}

/** The unit in such a line. A gm/ID and a ratio have none, as in their fields. */
const unitBeside = ({ unit }: OutsideRangeData): string | undefined =>
  unit === 'S/A' || (unit && BARE_UNITS.has(unit)) ? undefined : unit;

/** A value beside the end of its typed range, or an input beside its supply: "I_tail 40 µA / 10 µA, the end of its
 *  range". */
function rangeBrief(d: OutsideRangeData, ref?: ItemRef): Brief {
  const { value, proved = NaN, end, limit, tableError, supply } = d;
  const unit = unitBeside(d);
  const isLow = end === 'min';
  const number = apartText(value ?? proved, limit, unit);
  const margin = -Math.abs((value ?? proved) - limit);
  const within =
    tableError && isWithinTableError({ kind: 'outside-range', data: d })
      ? withinTexts({ margin, limit, unit, error: tableError })
      : undefined;
  const { name = '', path = [] } = ref ?? {};
  return {
    name: ref ? itemName(ref) : [],
    value: value === undefined ? `${isLow ? 'at most' : 'at least'} ${number}` : number,
    // The designer typed this number, so a digit of it that is left out would read as another one.
    limit: quantityText(limit, unit, 4),
    ...(supply === undefined
      ? { limitIs: `the ${isLow ? 'start' : 'end'} of its range` }
      : {
          limitIs: supply === GROUND ? 'ground' : `the supply ${supply}`,
          limitName: `limit, ${supply}`,
        }),
    ...(within ? { difference: within.margin, error: within.error } : {}),
    ...(path.length ? { row: { device: [...path, name].join(PATH_SEP), name: [nm(name)] } } : {}),
  };
}

/** A typed value that its range does not hold. */
export function typedOutsideText(ref: ItemRef, about: PastTypedRange): FindingText {
  const brief = rangeBrief(about, ref);
  return { ...finding('', [t`${briefLine(brief)}.`]), brief };
}

/** What gives such a value: "M1.id = 20 µA needs I_tail = 40 µA." */
function outsideRangeSentence(d: OutsideRangeData, ref?: ItemRef): Line {
  const { value, proved = NaN, limit, end } = d;
  if (d.supply !== undefined) return pastSupplySentence(d, ref);
  const by = giverOf(d, ref);
  const unit = unitBeside(d);
  const number = apartText(value ?? proved, limit, unit);
  const is = value === undefined ? `of ${end === 'min' ? 'at most' : 'at least'}` : '=';
  return t`${by ? t`${setterLine(by)} needs` : 'The other values of the design give'} ${ref ? itemName(ref) : []} ${is} ${number}.`;
}

/** The law that gives a value, where it says more than the value itself: a line that only sets another quantity to the
 *  choice does not, and a sum of voltages stands in its place. */
const giverOf = ({ law, equation }: OutsideRangeData, ref?: ItemRef): Law | undefined =>
  equation !== undefined ||
  (law?.kind === 'line' && [law.left, law.right].includes(ref?.name ?? ''))
    ? undefined
    : law;

/** The numbers behind it. */
function outsideRangeWhy(d: OutsideRangeData, ref?: ItemRef): Why {
  const { name, value, limitIs = '' } = rangeBrief(d, ref);
  const { equation, parts = [], end, limit, searched, supply } = d;
  const unit = unitBeside(d);
  const by = giverOf(d, ref);
  return {
    name,
    words: supply === undefined ? 'outside its range' : 'outside its limit',
    sentence: outsideRangeSentence(d, ref),
    ...(equation !== undefined
      ? { equation: [ref?.name ?? '', equation] as const }
      : by?.kind === 'line' && !isNumber(by.right)
        ? { equation: [by.left, by.right] as const }
        : {}),
    rows: [
      ...parts.flatMap((p) =>
        p.value === undefined
          ? []
          : [{ name: nameText(p.name), value: numberText(p.value, p.unit) }],
      ),
      { name, value },
      {
        ...(supply === undefined
          ? { name: t`range of ${name}`, words: t`${end === 'min' ? 'starts' : 'ends'} at` }
          : { name: t`limit of ${name}`, words: t`${limitIs}` }),
        value: quantityText(limit, unit, 4),
      },
      ...(searched
        ? [
            {
              name: t`${name} searched`,
              words: t`from its range, as far as the tables go`,
              value: toText(...searched, unit),
            },
          ]
        : []),
    ],
  };
}

/** The most characters of a sum of voltages that a sentence gives. */
const MOST_IN_SENTENCE = 40;

/** An input past a supply, with the sum of voltages that gives it: "V(cas) = M2.vgs + V(x) = 1.3 V, but the supply vdd
 *  is 1.2 V." */
function pastSupplySentence(d: OutsideRangeData, ref?: ItemRef): Line {
  const { value = NaN, unit, limit, equation } = d;
  const by = giverOf(d, ref);
  const isShort = equation !== undefined && equation.length <= MOST_IN_SENTENCE;
  const sum = isShort ? t`${{ ...ex(equation), kind: 'equation' as const }} = ` : [];
  const inside = ref?.path.length ? t` in block ${blockSegment(ref.path)}` : t``;
  return t`${by ? t`${setterLine(by)} needs ` : t``}${nm(ref?.name ?? '', ref)} = ${sum}${apartText(value, limit, unit)}${inside}, ${supplyIs(d)}.`;
}

/** What gives a value, as the subject of a sentence: "V(out) = 0.4 V" or "KCL at node out". */
const setterLine = (law: Law): Line =>
  law.kind !== 'currents'
    ? lawLine(law)
    : law.node !== undefined
      ? kclLine(law.node)
      : t`KCL for ${currentsOf(law)}`;

/** The supply that an input is past, as the end of a sentence. */
const supplyIs = ({ supply = '', end, limit, unit }: OutsideRangeData): Line =>
  supply === GROUND
    ? t`which is ${end === 'min' ? 'below' : 'above'} ground`
    : t`but the supply ${nm(supply)} is ${quantityText(limit, unit, 4)}`;

/** The same without the number: "above the supply vdd". */
const pastLimit = ({ supply, end }: OutsideRangeData): Line | undefined => {
  if (supply === undefined) return undefined;
  const side = end === 'min' ? 'below' : 'above';
  return supply === GROUND ? t`${side} ground` : t`${side} the supply ${nm(supply)}`;
};

/** What a value is that the circuit cannot take. */
const impossibleText = (d: ImpossibleData, ref?: ItemRef): Line[] =>
  d.why === 'negative' ? [contradictionText(d, ref).line] : beyondText(d, ref);

/** That the voltage of a node lies where the circuit cannot take it. */
function beyondText(d: BeyondData, ref?: ItemRef): Line[] {
  const { held = [] } = d;
  return [
    t`${briefLine(beyondBrief(d, ref))}.`,
    beyondSentence(d, ref),
    ...(held.length === 1 ? nearestLines(held[0]) : []),
    ...notCalculatedLines(held),
  ];
}

/** Such a voltage beside the end of what its node can take: "V(mir) −3.4 mV / 0 V, the lowest it can take". */
function beyondBrief({ node, limit, tableError }: BeyondData, ref?: ItemRef): Brief {
  const isMost = node.most !== undefined && limit === node.most;
  const [value, least] = pairText(node.volts, limit, 'V');
  return {
    name: [nm(ref?.name ?? '', ref)],
    value,
    limit: least,
    limitIs: `the ${isMost ? 'highest' : 'lowest'} it can take`,
    ...(tableError
      ? {
          difference: voltsApart(node.volts, limit),
          error: quantityText(tableError.error, 'V', 2),
        }
      : {}),
  };
}

/** What gives the node that voltage. */
function beyondSentence({ node, limit }: BeyondData, ref?: ItemRef): Line {
  const { from } = node;
  const how = node.most !== undefined && limit === node.most ? 'too high' : 'too low';
  const own = nm(ref?.name ?? '', ref);
  if (!from.gates.length) return t`The sheet sets ${own} ${how} for the circuit.`;
  const by = [
    ...(from.node === GROUND ? [] : [[nm(voltageOf(nameIn(from.node, ref)))]]),
    ...from.gates.map(({ part }) => t`${sym('V_GS')} of ${partLink(nameIn(part, ref))}`),
  ];
  return t`${andLines(by)} ${by.length > 1 ? 'take' : 'takes'} ${own} ${how} for the circuit.`;
}

/** The numbers behind such a voltage. */
function beyondWhy(d: BeyondData, ref?: ItemRef): Why {
  const { node } = d;
  const { least, most, from } = node;
  const [low, high] = [least, most].map((v) =>
    v === undefined ? undefined : quantityText(v, 'V'),
  );
  const name = [nm(ref?.name ?? '', ref)];
  return {
    name,
    words: 'no value fits',
    sentence: beyondSentence(d, ref),
    rows: [
      ...gateRows(from, ref),
      { name, value: numberText(node.volts, 'V') },
      {
        name: t`${name} can take`,
        value:
          low === undefined
            ? `at most ${high}`
            : high === undefined
              ? `at least ${low}`
              : `${low} to ${high}`,
      },
    ],
  };
}

/** The V_GS of each transistor behind the voltage of a node, and the voltage that they start from. */
const gateRows = ({ node, volts, gates }: VoltageFrom, ref?: ItemRef): WhyRow[] => [
  ...(gates.length && node !== GROUND
    ? [{ name: [nm(voltageOf(nameIn(node, ref)))], value: numberText(volts, 'V') }]
    : []),
  ...gates.map(({ part, vgs }) => ({
    name: t`${sym('V_GS')} of ${partLink(nameIn(part, ref))}`,
    value: numberText(vgs, 'V'),
  })),
];

/** That a node lies past an end of the range that it can take. `name` is its voltage. */
function canTakeLine({ node, volts, least, most }: NodeInRange, name: Line): Line {
  const limit = (most !== undefined && volts > most ? most : least) ?? NaN;
  const [low, high] = [least, most].map((v) => quantityText(v ?? NaN, 'V'));
  // A supply can be so low that no voltage is left. The end that this one misses says enough.
  const isRange = least !== undefined && most !== undefined && least <= most;
  const end = limit === most ? t`at most ${high}` : t`at least ${low}`;
  const range = isRange ? t`only ${low} to ${high}` : end;
  return t`${name} = ${apartText(volts, limit, 'V')}, but node ${nm(node)} can take ${range}.`;
}

/** That the typed values give a transistor a negative current or a negative V_DS: "M1.id = 20 µA and
 *  I_tail = 10 µA contradict each other, because M2 would need −10 µA." They have four digits, because two of
 *  them can differ by little. */
function contradictionText({ typed, value, unit, flows }: NegativeData, ref?: ItemRef): Worded {
  const texts = typed.map((x) => quantityText(x.value, x.unit, 4));
  const values = typed.map((x, k) => t`${nm(x.name)} = ${texts[k]}`);
  const part = t`${transistorOf(ref)}`;
  const flow =
    flows &&
    t`the current of ${part} can only flow from node ${nm(flows.from)} to node ${nm(flows.to)}`;
  // The current or the V_DS that the transistor would need. A designer who thinks of an NMOS transistor reads a V_DS of
  // 0.15 V as a normal one, so it has its sign.
  const isVoltage = unit === 'V';
  const needed = `${isVoltage && value > 0 ? '+' : ''}${quantityText(value, unit)}`;
  const needs = t`${part} would need${isVoltage ? t` a ${sym('V_DS')} of` : ''}`;
  const why = flow ?? t`${needs} ${needed}`;
  return {
    line:
      values.length > 1
        ? t`${andLines(values)} contradict each other, because ${why}.`
        : t`${values[0]} is not possible, because ${why}.`,
    fields: [
      ...typed.map((x, k) => ({ name: t`typed ${nm(x.name)}`, value: t`${texts[k]}` })),
      flow ? { value: flow } : { name: needs, value: t`${needed}`, isMiss: true },
    ],
  };
}

/** The transistor that an item is about, by its path from the top sheet. */
const transistorOf = (ref?: ItemRef): Segment => nm(ref ? pathOfItem(ref) : '', ref);

const currentsOf = ({ parts }: CurrentLaw): Line =>
  t`the ${parts.length > 1 ? 'currents' : 'current'} of ${andLines(parts.map((p) => [nm(p)]))}`;

/** How far apart two currents are, by their ratio, which is above one. */
const factorText = (ratio: number): string => (ratio >= 1000 ? 'over 1000' : quantityText(ratio));
const percentText = (ratio: number): string => `${quantityText((ratio - 1) * 100, undefined, 2)} %`;

/** What a law needs at one value of the unknown and what the circuit gives there, as a clause. Where no
 *  other words name the law, `isAlone` names its transistors or its two sides. */
function offText(law: Law, lhs: number, rhs: number, isAlone = false): Line {
  if (law.kind === 'line') {
    const [left, right] = lineSides(law);
    const [a, b] = [lhs, rhs].map((x) => quantityText(x, law.unit));
    if (law.isRatio) return t`${left} is ${quantityText(lhs / rhs)} times ${right}`;
    if (a === b) {
      const ratio = lhs / rhs;
      const by =
        (law.unit ?? '1') === '1' && ratio > 0
          ? percentText(Math.max(ratio, 1 / ratio))
          : quantityText(Math.abs(lhs - rhs), law.unit);
      return t`${isAlone ? t`${left} and ${right}` : t`the two sides`} differ by ${by}`;
    }
    if (Number.isFinite(Number(law.right))) return t`${left} is ${a}`;
    return Number.isFinite(Number(law.left))
      ? t`${right} is ${b}`
      : t`${left} is ${a}, and ${right} is ${b}`;
  }
  if (law.kind !== 'currents') {
    const [gets, needs] = [law.sign * lhs, law.sign * rhs];
    const [a, b] = [gets, needs].map((x) => quantityText(x, 'V'));
    const what = law.kind === 'gate' ? sym('V_GS') : 'voltage';
    const part = law.nodes.includes(law.part) ? partName(law.part) : nm(law.part);
    return a === b
      ? t`${part} gets a ${what} ${quantityText(Math.abs(gets - needs), 'V', 2)} ${gets > needs ? 'above' : 'below'} the one that it needs`
      : t`${part} needs a ${what} of ${b} and gets ${a}`;
  }
  const { node, into, parts } = law;
  const what =
    node !== undefined
      ? t`the currents at node ${nm(node)}`
      : isAlone
        ? currentsOf(law)
        : parts.length > 1
          ? t`the currents`
          : t`its current`;
  const are = parts.length > 1 ? 'are' : 'is';
  if (rhs === 0) return t`${what} ${are} ${quantityText(Math.abs(lhs), 'A')} from balance`;
  const ratio = lhs / rhs;
  if (!(ratio > 0)) return t`${what} ${parts.length > 1 ? 'do' : 'does'} not balance`;
  const factor = Math.max(ratio, 1 / ratio);
  const isNear = factor < 1.01;
  if (node === undefined || into === undefined)
    return t`${what} ${are} ${isNear ? percentText(factor) : `a factor of ${factorText(factor)}`} from balance`;
  const [one, other] = ratio > 1 === into ? ['enters', 'leaves'] : ['leaves', 'enters'];
  return isNear
    ? t`${percentText(factor)} more current ${one} node ${nm(node)} than ${other} it`
    : t`${factorText(factor)} times as much current ${one} node ${nm(node)} as ${other} it`;
}

/** How far a circuit is from a law at one end of a search. A balance is as far as its ratio. */
function distance(law: Law, { lhs, rhs }: SearchEnd): number {
  const byRatio = (law.kind === 'currents' && rhs !== 0) || (law.kind === 'line' && law.isRatio);
  if (!byRatio) return Math.abs(lhs - rhs);
  return lhs / rhs > 0 ? Math.abs(Math.log(lhs / rhs)) : Infinity;
}

/** The end of a search at which the circuit is closest to the law. */
const closestEnd = (law: Law, { ends }: NoSolutionRead): 0 | 1 =>
  distance(law, ends[1]) < distance(law, ends[0]) ? 1 : 0;

/** The point nearest to the law, of all that a search read: its two ends, and those between them. */
const closestPoint = (law: Law, d: NoSolutionRead): SearchEnd =>
  (d.between ?? []).reduce(
    (best, p) => (distance(law, p) < distance(law, best) ? p : best),
    d.ends[closestEnd(law, d)],
  );

/** The balance of currents at the end of a table that a larger table can still bring to one. */
const NEAR_BALANCE = Math.log(1.5);

/** The end of a search at which a table ends, where one that goes further could hold the solution: the search came
 *  closest there, and what is missing is small. A voltage can still move by the part of the range that the search
 *  left out. */
function endsAtTable(
  d: SearchData & NoSolutionRead,
  law: Law,
):
  | { readonly k: 0 | 1; readonly out: OutsideTable; readonly needs?: readonly OutsideTable[] }
  | undefined {
  const k = closestEnd(law, d);
  const end = d.ends[k];
  const { steppedOutside: out, needs } = end;
  if (!out || (isPastZero(out) && !needsOtherBody(out))) return undefined;
  const isNear = law.kind === 'currents' ? NEAR_BALANCE : Math.abs(rangeGiven(d).span[k] - end.x);
  return law.kind === 'line' || distance(law, end) <= isNear ? { k, out, needs } : undefined;
}

/** The advice about a node that only output resistances hold. */
export const ADD_FEEDBACK = t`Add feedback.`;
const FEEDBACK_FIX: Worded = {
  line: ADD_FEEDBACK,
  fields: [{ value: t`Add feedback`, action: 'feedback' }],
};

/** Steps of what to change as a sentence and as fields. */
const stepsFix = (steps: readonly Step[]): Worded => {
  const { line, fields } = stepsSaid(steps);
  return { line: capitalized(t`${line}.`), fields };
};

/** A sentence as a part of a line: "Raise V(vinp)." reads "raise V(vinp)". */
export function clauseOf(sentence: Line): Line {
  const line = lowerFirst(sentence);
  const last = line[line.length - 1];
  return last?.kind === 'text'
    ? [...line.slice(0, -1), { ...last, text: last.text.replace(/\.$/, '') }]
    : line;
}

/** What to change, with its fields where it was written with them. Words without a number are one field. */
const saidOf = (fix: Line | Worded): Worded =>
  'line' in fix ? fix : { line: fix, fields: [{ value: clauseOf(fix) }] };

/** The search for the voltage of such a node, where a cause says that it found none. */
function withoutLoop(c: Cause): Pick<SearchData, 'path' | 'unknown'> | undefined {
  switch (c.kind) {
    case 'no-solution':
    case 'no-crossing':
    case 'none-in-range':
      return c.data.needsFeedback && c.data;
    case 'no-point':
      return c.data.members.find(({ needsFeedback }) => needsFeedback);
    default:
      return undefined;
  }
}

/** The node of the top sheet that needs a feedback loop, where a verdict rests on a search that found no voltage
 *  for it. A node inside a block is not given, because the sheet can't state its loop. */
export function nodeWithoutLoop({ failed }: Verdict): string | undefined {
  for (const { path, cause } of failed) {
    const search = withoutLoop(cause);
    if (search && !path.length && !search.path.length) return nodeOfName(search.unknown);
  }
  return undefined;
}

/** What the designer can change where no value of a sheet file is found, and undefined where the reason
 *  names no one change. Where the search held other voltages at trial values, these can be what took a
 *  transistor past the end of its table, so a wider table is no advice. */
function fileFix(
  d: SearchData & NoSolutionRead,
  law: Law,
  ref?: ItemRef,
): Line | Worded | undefined {
  if (d.ended.kind === 'flat') return undefined;
  if (d.ended.kind === 'between-lengths') {
    const target = targetIn(d);
    return target && stepsFix([{ name: t`require at least`, value: t`${target.text}` }]);
  }
  if (d.direction?.shown)
    return isInRegions(d) ? undefined : changeFix(d.helps, d.direction.source);
  if (d.given?.length) return separateFix(d.set, undeclared(d.separatedBy ?? [], d.declared, ref));
  const past = endsAtTable(d, law);
  if (past) {
    const { out, needs = [] } = past;
    return pastTableFix([out, ...needs], needs, isWiderBetter(d.helps, out));
  }
  // Its table has no such V_SB, however far the search is from its law there.
  const body = d.ends[closestEnd(law, d)].steppedOutside;
  if (body && needsOtherBody(body)) return furtherTableFix(body);
  if (d.range.from === 'table')
    return d.ends.includes(closestPoint(law, d)) ? beyondTable(d) : undefined;
  const why = d.direction?.shown === false ? d.direction.reason : undefined;
  return why?.kind === 'table-error' ? hintOf(why.source) : undefined;
}

/** The range that an input was searched in, where the designer states one end of its limit. `its` is that range. */
function openLimitLine(
  span: readonly [number, number],
  { min, max }: PastLimit['limit'],
  its: Line,
  unit?: string,
): Line {
  const [low, high] = span.map((v) => quantityText(v, unit));
  const at = (end: number | undefined, does: string): Line =>
    end === undefined ? t`where the tables end` : t`where ${its} ${does}`;
  return t`searched from ${low}, ${at(min, 'starts')}, to ${high}, ${at(max, 'ends')}.`;
}

/** The current source that alone keeps a node within its range where a search misses. */
const currentSourceOf = (d: ProofDirection | undefined): SourceRead | undefined =>
  d?.shown
    ? d.currentSource
    : d?.reason.kind === 'table-error'
      ? d.reason.currentSource
      : undefined;

type NotFoundCause = Extract<Cause, { kind: 'no-solution' | 'no-crossing' | 'none-in-range' }>;
const isNotFound = (c: Cause): c is NotFoundCause =>
  c.kind === 'no-solution' || c.kind === 'no-crossing' || c.kind === 'none-in-range';

/** What a search that found no value comes down to: one sentence, and what keeps it from being a proof. */
function notFoundText(c: NotFoundCause): Line[] {
  const d = c.data;
  const { law } = d.relation;
  const brief = searchBrief(c);
  return [
    ...(brief ? [t`${briefLine(brief)}.`] : []),
    searchSentence(c, law),
    ...openLines(c),
    ...setLines(d),
  ];
}

/** What keeps a search from being a proof. */
const openLines = (c: NotFoundCause): Line[] => {
  const d = c.data;
  return [
    ...(d.ended.kind === 'step'
      ? [
          t`The difference changes its sign at ${unknownName(d)} = ${quantityText(d.ended.at.x, d.unit)} without reaching zero.`,
        ]
      : []),
    ...(c.kind === 'no-solution' ? [] : steppedLines(d, d.relation.law)),
    ...(d.direction?.shown === false ? openReasonLines(d, d.direction.reason, searchBrief(c)) : []),
  ];
};

/** That no stored length gives the quantity or the equation `name` its target exactly. */
const stepsClause = (name: string, target: string | Line): Line =>
  t`a found ${sym('L')} comes in steps, so ${ex(name)} can't be exactly ${target}`;
export const stepsText = (name: string, target: string | Line): Line =>
  t`${capitalized(stepsClause(name, target))}.`;

/** A number that no stored length gives a quantity or an equation exactly. */
export interface ExactTarget {
  readonly name: string;
  readonly value: number;
  /** The number with its unit. */
  readonly text: string;
}

/** The target of a search, if it is a number above zero that stays the same at each length, as in `M1.gm_gds = 60`. The
 *  number can have a name in the sheet. */
function targetIn({ relation: { law }, ends }: SearchData & NoSolutionRead) {
  const [value, other] = ends.map(({ rhs }) => rhs);
  if (law.kind !== 'line' || value !== other || !(value > 0)) return undefined;
  return { name: law.left, value, text: numberText(value, law.unit, 6) };
}

/** The number of the top sheet that a search misses only because a length comes in steps. */
export function missedTarget(
  f: Pick<ItemRef, 'path'> & { readonly cause: Cause },
): ExactTarget | undefined {
  if (f.path.length || !isNotFound(f.cause)) return undefined;
  const { data } = f.cause;
  return data.ended.kind === 'between-lengths' ? targetIn(data) : undefined;
}

/** These numbers in a result, each once. */
export function targetsBetweenLengths({ items = [] }: Pick<SheetResult, 'items'>): ExactTarget[] {
  const targets = items.flatMap((i) => (i.status === 'failed' && missedTarget(i)) || []);
  // Values that depend on one another have one reason.
  return targets.filter(({ name }, i) => targets.findIndex((of) => of.name === name) === i);
}

/** Why no value fits, or that none was found where nothing proves that there is none. */
function searchSentence(c: NotFoundCause, law: Law): Line {
  const d = c.data;
  const U = unknownName(d);
  const { verb, what } = taskOf(law);
  const isShown = c.kind === 'no-solution';
  if (d.ended.kind === 'between-lengths') {
    if (law.kind !== 'line')
      return t`A found ${sym('L')} comes in steps, so no length in the table ${verb}s ${what}.`;
    return stepsText(law.left, targetIn(d)?.text ?? [ex(law.right)]);
  }
  if (d.ended.kind === 'flat')
    return isShown ? t`${U} does not change it, so no value fits.` : t`${U} does not change it.`;
  if (!isShown) return t`The tool found no ${U} that ${verb}s ${what}.`;
  if (isInLimit(d)) return capitalized(t`${noneInLimit(d).line}.`);
  if (leftOut(d).length) return leftOutText(d);
  const away = beyondOf(d, law);
  const source = currentSourceOf(d.direction);
  const end = source && t`, and the source ${nm(source.name)} needs at least 0 V.`;
  if (!away) return t`No ${U} ${verb}s ${what}${end ?? '.'}`;
  const further = t`${away === 'below' ? 'A higher' : 'A lower'} ${U} ${furtherText(d, law)}`;
  return t`${further}${end ?? ', so no value fits.'}`;
}

/** The side of the range on which the relation would hold, where the proof shows it: the search came closest at an
 *  end of the range, and into the range the relation moves away. */
function beyondOf(d: SearchData & NoSolutionRead, law: Law): 'below' | 'above' | undefined {
  const { direction: p, ended } = d;
  if (!p?.shown || ended.kind !== 'sign' || d.range.wiring?.limit || leftOut(d).length)
    return undefined;
  const best = closestPoint(law, d);
  const isTooMuch = best.lhs > best.rhs;
  if (best === d.ends[0] && p.atLow === (isTooMuch ? 'rising' : 'falling')) return 'below';
  return best === d.ends[1] && p.atHigh === (isTooMuch ? 'falling' : 'rising')
    ? 'above'
    : undefined;
}

/** The parts of the range that a proof leaves out, because a transistor is outside its region there. */
function leftOut({ direction, range, searched }: SearchData) {
  const [from, to] = range.wiring?.range ?? searched;
  const outside = direction?.shown ? (direction.outside ?? []) : [];
  return outside.filter(({ at }) => at[1] - at[0] > ALMOST_NONE * (to - from));
}

/** That no value fits in the part of the range that has every transistor in its region. */
function leftOutText(d: SearchData): Line {
  const U = unknownName(d);
  const [{ device, region = 'saturation', at }, ...more] = leftOut(d);
  const [from, to] = d.range.wiring?.range ?? d.searched;
  const isAbove = at[1] === to;
  if (more.length || isAbove === (at[0] === from))
    return t`Where every transistor is in its region, no ${U} fits.`;
  const [side, other] = isAbove ? ['above', 'lower'] : ['below', 'higher'];
  return t`${partLink(device)} leaves ${region} ${side} ${U} = ${numberText(at[isAbove ? 0 : 1], d.unit, 3)}, and no ${other} ${U} fits.`;
}

/** What a step into the range from the end where a search came closest does: "leaves less V_GS for in". */
function furtherText(d: SearchData & NoSolutionRead, law: Law): Line {
  if (law.kind === 'line') {
    const [left, right] = lineSides(law);
    return t`takes ${left} further from ${right}`;
  }
  if (law.kind === 'currents')
    return t`takes the currents${law.node === undefined ? '' : t` at node ${nm(law.node)}`} further from balance`;
  const [near, far] = closestEnd(law, d) ? [d.ends[1], d.ends[0]] : d.ends;
  // A p-channel transistor has a negative V_GS.
  const [gets, needs, then] = [near.lhs, near.rhs, far.lhs].map((v) => v * Math.sign(near.rhs));
  const isLess = gets < needs;
  const part = nm(law.part);
  // What the part needs moves too, so what it gets can move the other way.
  if (then < gets !== isLess) return t`takes ${ownVoltage(law)} further from what it needs`;
  if (law.kind === 'gate')
    return isLess
      ? t`leaves less ${sym('V_GS')} for ${part}`
      : t`gives ${part} even more ${sym('V_GS')}`;
  return t`leaves ${isLess ? 'less' : 'even more'} voltage across ${part}`;
}

/** Where the search stopped before an end of its range, and why. */
function steppedLines(d: SearchData & NoSolutionRead, law: Law): Line[] {
  const { span } = rangeGiven(d);
  // The values of the finding say it of this one.
  const said = endsAtTable(d, law)?.k;
  return d.ends.flatMap((e, k): Line[] => {
    if (k === said || !farStep(d, k as 0 | 1)) return [];
    const at = apartText(e.x, span[k], d.unit);
    const past = `${k === 0 ? 'Below' : 'Above'} ${at}`;
    const { steppedOutside: out, steppedCause: cause } = e;
    if (out) return [t`${past}, ${pastTableEnd(out, e.steppedBy, at)}.`];
    const [why] = cause ? linesOf(cause, e.steppedBy) : [];
    return [
      why
        ? t`${past}, ${lowerFirst(why)}`
        : t`${past}, the tool cannot calculate what ${unknownName(d)} has to meet.`,
    ];
  });
}

/** Two numbers of one unit that a reader compares, with the digits that keep them apart. */
const pairText = (a: number, b: number, unit: string | undefined): [string, string] =>
  apartTexts(a, b, 3, (v, digits) => numberText(v, unit, digits));

/** A search as values: what the circuit gives and what its law asks for, where the two are closest. There are none
 *  where other searched values stood at a trial value, because the numbers would then be those of the trial. */
function searchBrief(c: NotFoundCause): Brief | undefined {
  const d = c.data;
  const { law } = d.relation;
  if (d.ended.kind === 'between-lengths') return undefined;
  if (d.given?.length || d.needsFeedback || heldIn(c).length) return undefined;
  if (isInRegions(d) || d.range.wiring?.limit) return undefined;
  const p = closestPoint(law, d);
  const past = c.kind === 'no-solution' ? undefined : endsAtTable(d, law);
  if (past) {
    const at = apartText(p.x, rangeGiven(d).span[past.k], d.unit);
    return {
      ...pastEndBrief(past.out),
      with: { name: unknownName(d), value: `${past.k ? 'above' : 'below'} ${at}` },
    };
  }
  const reason = d.direction?.shown === false ? d.direction.reason : undefined;
  // The error stands beside the difference, so it needs the same unit.
  const isInVolts =
    law.kind === 'line' ? law.unit === 'V' && !law.isRatio : law.kind !== 'currents';
  const hasError = isInVolts && reason?.kind === 'table-error' && !reason.gap;
  return {
    ...lawBrief(law, p, d.flows),
    ...(hasError && reason.error !== undefined && reason.at === undefined
      ? { error: quantityText(reason.error, 'V', 2) }
      : {}),
    ...(d.ended.kind === 'flat' ? {} : { at: [placeOf(d, p)] }),
  };
}

/** The value of the unknown at a point of a search. A step at the edge of the range reads as the end of it. */
function placeOf(d: SearchData & NoSolutionRead, p: SearchEnd): Place {
  const k = d.ends.indexOf(p) as -1 | 0 | 1;
  const isAtEdge = k >= 0 && p.stepped !== undefined && !farStep(d, k as 0 | 1);
  const x = isAtEdge ? rangeGiven(d).span[k as 0 | 1] : p.x;
  return { name: unknownName(d), value: numberText(x, d.unit, 3) };
}
const atText = (d: SearchData & NoSolutionRead, p: SearchEnd): Line => placesLine([placeOf(d, p)]);

/** The two sides of a law with their difference. */
function lawBrief(
  law: Law,
  { lhs, rhs }: SearchEnd,
  flows: NoSolutionRead['flows'],
): Pick<Brief, 'name' | 'value' | 'limit' | 'limitName' | 'difference' | 'row'> {
  if (law.kind === 'currents') return balanceBrief(law, { lhs, rhs }, flows);
  if (law.kind !== 'line') {
    const [gets, needs] = [law.sign * lhs, law.sign * rhs];
    const [value, limit] = pairText(gets, needs, 'V');
    const own = {
      name: law.kind === 'gate' ? t`${sym('V_GS')} of ${partLink(law.part)}` : ownVoltage(law),
      value,
      limit,
      difference: voltsApart(gets, needs),
    };
    return law.kind === 'gate' ? { ...own, row: { device: law.part, name: [sym('V_GS')] } } : own;
  }
  const [left, right] = lineSides(law);
  const isTurned = isNumber(law.left) && !isNumber(law.right);
  const [name, a, b] = isTurned ? [right, rhs, lhs] : [left, lhs, rhs];
  const [value, limit] = pairText(a, b, law.unit);
  return {
    name,
    value,
    limit,
    difference: law.unit === 'V' ? voltsApart(a, b) : shareText(a, b),
  };
}

/** That currents do not balance, with the numbers where they are known. */
function balanceBrief(
  law: CurrentLaw,
  { lhs, rhs }: Pick<SearchEnd, 'lhs' | 'rhs'>,
  flows: NoSolutionRead['flows'],
): Pick<Brief, 'name' | 'value' | 'limit' | 'limitName' | 'difference'> {
  const { node } = law;
  if (node === undefined || !flows) {
    const verb = node === undefined && law.parts.length > 1 ? 'are' : 'is';
    const by = rhs === 0 ? `off by ${quantityText(Math.abs(lhs), 'A')}` : balanceText(lhs / rhs);
    return { name: node === undefined ? currentsOf(law) : kclLine(node), value: `${verb} ${by}` };
  }
  return flowsBrief(node, flows);
}

/** The current that enters a node beside the one that leaves it, with the side that has too little first. `error` is
 *  how far the difference can be off. */
function flowsBrief(
  node: string,
  flows: readonly FlowAt[],
  error = 0,
): Pick<Brief, 'name' | 'value' | 'limit' | 'limitName' | 'difference' | 'error'> {
  const [enters, leaves] = [1, -1].map((way) =>
    flows.reduce((sum, f) => sum + Math.max(0, way * f.into), 0),
  );
  const [less, more] = [Math.min(enters, leaves), Math.max(enters, leaves)];
  const [value, limit] = pairText(less, more, 'A');
  const margin = less - more;
  const within =
    error > -margin ? withinTexts({ margin, limit: more, unit: 'A', error: { error } }) : undefined;
  return {
    name: t`current ${less === enters ? 'into' : 'out of'} node ${nm(node)}`,
    value,
    limit,
    limitName: `current ${less === enters ? 'out of' : 'into'} it`,
    difference: within?.margin ?? shareText(less, more),
    ...(within ? { error: within.error } : {}),
  };
}

/** Whether a side of a line is only a number. */
const isNumber = (side: string): boolean => Number.isFinite(Number(side));

/** How far a voltage is from another one. */
const voltsApart = (volts: number, limit: number): string => {
  const by = volts - limit;
  return Math.abs(by) < 1
    ? millivoltText(by, true)
    : `${by > 0 ? '+' : ''}${numberText(by, 'V', 3)}`;
};

/** How far a value is from another one, as a part of it. */
const shareText = (value: number, limit: number): string | undefined =>
  limit === 0 ? undefined : marginText((value - limit) / Math.abs(limit));

/** How far currents are from balance, from their ratio. */
function balanceText(ratio: number): string {
  if (!(ratio > 0)) return 'not in balance';
  const factor = Math.max(ratio, 1 / ratio);
  return `off by ${factor < 1.01 ? percentText(factor) : `a factor of ${factorText(factor)}`}`;
}

/** The list behind a search that found no value: the law that it had to meet, and the numbers of the line above. */
function searchWhy(c: NotFoundCause): Why {
  const d = c.data;
  const { law } = d.relation;
  const equation = equationOf(law, d);
  const notes = openLines(c);
  const past = c.kind === 'no-solution' ? undefined : endsAtTable(d, law);
  return {
    name: unknownName(d),
    words: c.kind === 'no-solution' ? 'no value fits' : 'no value found',
    sentence: searchSentence(c, law),
    ...(equation ? { equation } : {}),
    rows: [
      ...lawRows(d, law),
      ...(past?.needs?.length ? outsideRows(past.needs, undefined, true) : []),
      rangeRow(d),
      ...(d.direction?.shown ? provedRows(d, d.direction) : []),
      ...(d.given ?? []).map((o) => ({
        name: nameText(o.name),
        words: t`${o.start ? 'held at its value on the simplified circuit' : 'held during this search'}`,
        value: numberText(o.value, o.unit),
      })),
    ],
    ...(notes.length ? { notes } : {}),
  };
}

/** What a law says, as the two sides of an equation of the sheet. A balance of currents has its parts as rows. */
function equationOf(law: Law, d: SearchData): Why['equation'] {
  if (law.kind === 'line') return [law.left, law.right];
  if (law.kind !== 'gate') return undefined;
  const [high, low] = law.nodes.map((node) => (node ? voltageOf(node) : ''));
  const own = `${law.part}.vgs`;
  const U = [...d.path, d.unknown].join(PATH_SEP);
  if (low === U) return [low, high ? `${high} - ${own}` : `-${own}`];
  if (high === U) return [high, low ? `${low} + ${own}` : own];
  return [own, high && low ? `${high} - ${low}` : high || `-${low}`];
}

/** The numbers of a law where the search came closest. */
function lawRows(d: SearchData & NoSolutionRead, law: Law): WhyRow[] {
  const p = closestPoint(law, d);
  const at = t`at ${atText(d, p)}`;
  if (law.kind === 'currents') return flowRows(law.node ?? '', d.flows ?? [], at);
  if (law.kind === 'line')
    return lineSides(law).flatMap((name, k) =>
      Number.isFinite(Number(k ? law.right : law.left))
        ? []
        : [{ name, words: at, value: numberText(k ? p.rhs : p.lhs, law.unit) }],
    );
  const own = law.kind === 'gate' ? t`${sym('V_GS')} of ${partLink(law.part)}` : ownVoltage(law);
  const [gets, needs] = [law.sign * p.lhs, law.sign * p.rhs];
  const U = [...d.path, d.unknown].join(PATH_SEP);
  const k = law.nodes.findIndex((node) => node && voltageOf(node) === U);
  const other = k < 0 ? '' : law.nodes[1 - k];
  return [
    ...(other
      ? [{ name: [nm(voltageOf(other))], value: numberText(k ? p.x + gets : p.x - gets, 'V') }]
      : [{ name: own, words: t`from the circuit`, value: numberText(gets, 'V') }]),
    { name: own, words: other ? at : t`that it needs`, value: numberText(needs, 'V') },
  ];
}

/** The current of each part at a node. */
const flowRows = (node: string, flows: readonly FlowAt[], at: Line): WhyRow[] =>
  flows.map(({ part, into }) => ({
    name: t`current of ${nm(part)}`,
    words: t`${into < 0 ? 'out of' : 'into'} node ${nm(node)} ${at}`,
    value: numberText(Math.abs(into), 'A'),
  }));

/** The range that a value was searched in. */
function rangeRow(d: SearchData): WhyRow {
  const { span } = rangeGiven(d);
  const U = unknownName(d);
  const value = toText(span[0], span[1], d.unit);
  const { below, above, limit } = d.range.wiring ?? {};
  if (d.stage === 'physical' && limit) {
    const isOpen = limit.min === undefined || limit.max === undefined;
    const words = t`${limit.min === undefined ? 'up to its limit' : 'from its limit'}, as far as the tables go`;
    return isOpen ? { name: t`${U} searched`, words, value } : { name: t`limit of ${U}`, value };
  }
  if (d.stage === 'physical' && below !== undefined && above !== undefined)
    return { name: t`${U} can take`, words: t`${nm(below)} to ${nm(above)}`, value };
  return d.stage === 'table'
    ? { name: t`${U} searched`, words: t`as far as the table goes`, value }
    : { name: t`${U} searched`, words: t`its typed range`, value };
}

/** What a proof leaves out or takes from the end of a table. */
const provedRows = (
  d: SearchData & NoSolutionRead,
  { past = [] }: Extract<ProofDirection, { shown: true }>,
): WhyRow[] => [
  ...leftOut(d).map(({ device, region = 'saturation', at: [from, to] }) => ({
    name: t`${partLink(device)} is out of ${region}`,
    words: t`with ${unknownName(d)} from`,
    value: toText(from, to, d.unit),
  })),
  ...past.map(({ device, axis, end, side }) => ({
    name: t`${sym(quantityWords(axis).symbol ?? axis)} of ${partLink(device)}`,
    words: t`past the end of its table`,
    value: `${side} ${quantityText(end, 'V')}`,
  })),
];

/** The range that a search went through, for the bar under the line. There is none where other searched values stood
 *  at a trial value. */
function searchBar(c: NotFoundCause): SearchBar | undefined {
  const d = c.data;
  if (d.given?.length || d.range.wiring?.limit) return undefined;
  const { span } = rangeGiven(d);
  const open = d.direction?.shown
    ? []
    : ([0, 1] as const)
        .filter((k) => farStep(d, k))
        .map((k): [number, number] => (k ? [d.ends[1].x, span[1]] : [span[0], d.ends[0].x]));
  const beyond = beyondOf(d, d.relation.law);
  return {
    name: unknownName(d),
    ends: [quantityText(span[0], d.unit), quantityText(span[1], d.unit)],
    range: span,
    open,
    ...(beyond ? { beyond } : {}),
  };
}

/** The same for the voltage of one node by itself. */
const nodeBar = ({ members: [node], range, closest }: NoPointData): SearchBar | undefined =>
  closest && range
    ? {
        name: unknownName(node),
        ends: [quantityText(range[0], 'V'), quantityText(range[1], 'V')],
        range,
        open: [],
      }
    : undefined;

/** For a member of a set that failed where the others were held: that they read each other. */
const setLines = (d: SearchData, ref?: ItemRef): Line[] =>
  d.set && d.set.length > 1
    ? [
        t`${andLines(d.set.map(unknownName))} depend on each other.`,
        ...separatingLines(undeclared(d.separatedBy ?? [], d.declared, ref)),
      ]
    : [];

/** The other members of a set, where the engine held each during the search. */
const givenLines = (d: SearchData): Line[] =>
  (d.given ?? []).map((o) =>
    o.start === 'simplified'
      ? t`The engine kept ${nameText(o.name)} at ${quantityText(o.value, o.unit)}, its value on the simplified circuit, during this search.`
      : t`The tool kept ${nameText(o.name)} at ${quantityText(o.value, o.unit)} during this search.`,
  );

/** That the tables do not decide a miss, because their own error can be as large, and which transistors
 *  are read between two stored lengths. */
function tableErrorLines(d: SearchData, r: TableErrorReason, values?: Brief): Line[] {
  const { relation } = d;
  const { miss = 0, at, error: e, gap, lengths } = r;
  const by = offByText(relation, miss);
  const error = e === undefined ? undefined : offByText(relation, e);
  const missed = (): Line[] => {
    if (gap?.why === 'no-result')
      return [
        t`It misses by ${by}, but the tool found no value for the error of the tables there.`,
      ];
    if (at !== undefined)
      return [missLine(by, error, t`${unknownName(d)} = ${quantityText(at, d.unit)}`)];
    if (!values || gap) return [missLine(by, error)];
    // The values of the finding have the miss.
    if (values.error) return [];
    return [t`The error of the tables there ${error ? `is up to ${error}` : 'can be as large'}.`];
  };
  return [...missed(), ...noErrorLines(gap), ...betweenLengthsLines(lengths)];
}

/** Which transistors are read between two stored lengths. */
export const betweenLengthsLines = (
  lengths: readonly Pick<ReadBetween, 'device' | 'at' | 'points'>[],
): Line[] =>
  groupsOf(lengths).map(([[{ at, points }], devices]) => {
    const [l, a, b] = [at, ...points].map((x) => quantityText(x, 'm'));
    const parts =
      devices.length > 1
        ? andLines(devices.map((device) => t`${nm(device)}`))
        : upperFirst(partName(devices[0]));
    return t`${parts} ${devices.length > 1 ? 'have' : 'has'} an L of ${l}, between the stored ${a} and ${b}.`;
  });

/** How far something misses, beside the error of the tables there. `where` names the place, where the sentence before
 *  it is about another one. */
function missLine(by: string, error: string | undefined, where?: Line): Line {
  const misses = where ? t`At ${where}, it misses by ${by}` : t`It misses by ${by}`;
  return error === undefined
    ? t`${misses}, and the error of the tables there can be as large.`
    : t`${misses}, and the error of the tables there is up to ${error}.`;
}

/** How far a relation misses. A relation that is a ratio has it on the logarithm of that ratio. */
function offByText(relation: SearchData['relation'], by: number): string {
  const { law, unit } = relation;
  if (law?.kind === 'gate' || law?.kind === 'drop') return quantityText(by, 'V', 2);
  if (!isRatio(relation)) return quantityText(by, law?.kind === 'line' ? law.unit : unit, 2);
  const factor = Math.exp(by);
  return factor < 2 ? percentText(factor) : `a factor of ${factorText(factor)}`;
}

/** Why a proof is not compared with the error of the tables. */
function noErrorLines(gap: ProofGap | undefined): Line[] {
  switch (gap?.why) {
    case 'two-points':
      return [t`A table with only two ${quantityWords(gap.axis).many} does not show its error.`];
    case 'first-step': {
      const at = t`${quantityWords(gap.axis).one} of ${quantityText(gap.step, 'V')}`;
      return [
        t`${upperFirst(partName(gap.devices[0]))} is read below the first stored ${at}.`,
        t`The table does not show its error there.`,
      ];
    }
    case 'no-axis':
      return [
        t`The table of ${partName(gap.device)} has only one ${quantityWords(gap.axis).one}, so it does not show its error.`,
      ];
    case 'size':
      return [t`The width of ${partName(gap.device)} comes from a table, so it can be off too.`];
    case 'source':
      return [
        t`The sheet does not give every source, so a node can lie outside the searched range.`,
      ];
    case 'limit':
      return [t`The tool reached its calculation limit before it could check this.`];
    default:
      return [];
  }
}

/** The reads at each length and between the same stored ones, with their transistors. */
function groupsOf<R extends Pick<ReadBetween, 'device' | 'at' | 'points'>>(lengths: readonly R[]) {
  const by = new Map<string, R[]>();
  for (const read of lengths) {
    const id = [read.at, ...read.points].join();
    by.set(id, [...(by.get(id) ?? []), read]);
  }
  return [...by.values()].map((reads) => [reads, reads.map((r) => r.device)] as const);
}

/** What to add to a table, so that a number is not read between the stored points `reads` of it. A length between
 *  two stored ones may not help, because a model can change at some lengths. The length of the read does. */
export function addToTable(axis: string, reads: readonly ReadBetween[]): Line {
  return t`add ${stepToAdd(axis, reads)} to the table`;
}

function stepToAdd(axis: string, reads: readonly ReadBetween[]): Line {
  const { symbol, unit } = quantityWords(axis);
  const distinctOf = (values: readonly number[]): Line[] =>
    [...new Set(values)].sort((a, b) => a - b).map((x) => t`${quantityText(x, unit)}`);
  if (axis === 'l') {
    const at = distinctOf(reads.map((r) => r.at));
    return t`${at.length > 1 ? 'the lengths' : 'a length of'} ${andLines(at)}`;
  }
  const steps = new Set(reads.map((r) => r.points.join()));
  return steps.size === 1
    ? t`a ${nm(symbol ?? axis)} step between ${andLines(distinctOf(reads[0].points))}`
    : t`${nm(symbol ?? axis)} steps`;
}

/** What settles a miss that the tables leave open, or that rests on a length between two stored ones. */
export function simulateHint({ axis, reads, simulate }: ErrorSource): Worded {
  if (!simulate)
    return {
      line: addToTable(axis, reads),
      fields: [{ name: t`add to the table`, value: stepToAdd(axis, reads) }],
    };
  const isDesign = simulate === 'design';
  const what = isDesign
    ? t`the design`
    : t`${nm(simulate.device)} at L = ${quantityText(simulate.at, 'm')}`;
  return simulateWords(what, isDesign);
}
/** To simulate the design or some of its transistors, which settles what the tables leave open. */
export const simulateWords = (what: Line, isDesign = false): Worded => ({
  line: t`simulate ${what} to find out`,
  fields: [{ name: t`simulate`, value: what, ...(isDesign ? { action: 'simulate' } : {}) }],
});

/** That hint as the fix of a finding. */
function hintOf(source: ErrorSource | undefined): Worded | undefined {
  if (!source) return undefined;
  const { line, fields } = simulateHint(source);
  return { line: capitalized(t`${line}.`), fields };
}

/** What the circuit or a table leaves open, so that a search over the physical range is no proof. Any other gap
 *  in a proof is not for the designer to know. */
const openReasonLines = (d: SearchData, r: ProofReason, values?: Brief): Line[] =>
  r.kind === 'table-error'
    ? tableErrorLines(d, r, values)
    : r.kind === 'free-node' || r.kind === 'turned'
      ? untriedLines(r)
      : [];

function untriedLines(r: UntriedReason): Line[] {
  if (r.kind === 'turned')
    return [
      r.flows
        ? againstText(r.flows, false, t`The current of ${partName(r.device)}`)
        : t`The current of ${partName(r.device)} may also flow the other way, and that was not tried.`,
      t`To try ${r.flows?.isOneWay ? 'the other way' : 'both ways'}, ${bothWaysText([r])}.`,
    ];
  const by = r.source;
  const what =
    r.part !== undefined
      ? t`The part ${nm(r.part)}, which is not supported,`
      : by && t`${by.kind === 'I' ? 'Current' : 'Voltage'} source ${nm(by.name)}`;
  return [
    what
      ? t`${what} can take node ${nm(r.wire)} ${r.side} the other nodes.`
      : t`Nothing in the circuit stops node ${nm(r.wire)} from going ${r.side} the other nodes.`,
    t`A solution can then have ${nameText(r.name)} outside the range that was searched.`,
  ];
}

/** What separates a set whose members depend on each other. The engine never applies it, so the app puts
 *  the button for it behind this sentence. */
export const SEPARATED_TEXT = 'With drain effects ignored, they no longer depend on each other.';

const separatingLines = (names: readonly string[]): Line[] =>
  names.length ? [t`${SEPARATED_TEXT}`] : [];

const simplificationLines = (d: DidNotSettleData, ref?: ItemRef): Line[] =>
  separatingLines(undeclared(d.simplifications, d.declared, ref));

const ALLOWS_ONE: Step = {
  after: ', but',
  name: t`the table error`,
  value: t`allows one`,
};

/** Words without a number, as a clause. */
const wordsSaid = (line: Line): Worded => ({ line, fields: [{ value: line }] });

/** That no search has a result, although the table error allows one, for the line that starts with the word of a
 *  borderline verdict (stopOf). `where` names a point beside the one where the design is sized. */
export function nearProofSaid(v: Verdict, where?: string): Worded {
  if (where !== undefined)
    return stepsSaid([
      { name: t`no operating point found at`, value: t`${where}`, isMiss: true },
      ALLOWS_ONE,
    ]);
  const none = v.failed.find((f) => !isMeasured(f.cause));
  const wiring = none?.cause.kind === 'no-crossing' ? none.cause.data.range.wiring : undefined;
  const what = t`no ${none ? nm(none.name, pointerTo(none)) : 'design'} found`;
  return (
    noPointSaid(v) ??
    stepsSaid([
      wiring?.limit
        ? { name: what, value: limitRange(wiring.limit), isMiss: true }
        : { value: what, isMiss: true },
      ALLOWS_ONE,
    ])
  );
}
export const nearProofLine = (v: Verdict, where?: string): Line => nearProofSaid(v, where).line;

/** That no operating point was found, that no input gives the voltage that a circuit has to hold, that the current
 *  of a transistor turns round on the way to a range end, or that nothing chooses one of several operating points,
 *  for the line that starts with the word of the verdict. Undefined where the verdict rests on something else too,
 *  and where its word says all of it (VERDICT_WORDS). */
export function noPointSaid(v: Verdict): Worded | undefined {
  const causes = v.failed.map(({ cause }) => cause);
  const turns = causes.flatMap((c) => (c.kind === 'turns-round' ? c.data : []));
  if (turns.length && causes.every((c) => c.kind === 'turns-round'))
    return wordsSaid(t`the ${turnRound(turns)}`);
  const several = causes.find((c) => c.kind === 'several-points');
  if (several?.data.pastLimit) {
    const { limit, near } = several.data.pastLimit;
    const none = t`no ${unknownName(several.data.members[0])} found`;
    return stepsSaid([
      { name: none, value: limitRange(limit), isMiss: true },
      ...(near ? [ALLOWS_ONE] : []),
    ]);
  }
  if (several) return several.data.near ? undefined : wordsSaid(severalPointsClause(several.data));
  const [only, ...more] = causes;
  // The proof is about one input, whose limit says more than the rest.
  if (only?.kind === 'no-solution' && isInLimit(only.data) && !more.length)
    return noneInLimit(only.data);
  const point = causes.find((c) => c.kind === 'no-point' || heldIn(c).length);
  const isOfPoint = ({ kind, cause: c }: Verdict['failed'][number]): boolean =>
    c.kind === 'no-point' || (kind === 'search' && c.kind !== 'outside-range');
  if (!point || !v.failed.every(isOfPoint)) return undefined;
  // A part of the circuit that has no solution by itself says more than one that has to hold a voltage.
  const held = causes.every((c) => heldIn(c).length) ? heldIn(point) : [];
  const isShown = isProof(point);
  const [one] = held;
  const but = isWithinTableError(point) ? [ALLOWS_ONE] : [];
  if (!one)
    return isShown
      ? undefined
      : stepsSaid([{ value: t`no operating point found`, isMiss: true }, ...but]);
  const none =
    held.length > 1 || !one.by
      ? t`no operating point ${isShown ? '' : 'found '}with`
      : t`no ${unknownName({ path: one.path, unknown: one.by })} ${isShown ? 'gives' : 'found for'}`;
  const all = heldSteps(held.length > 1 || !one.by ? held : [one]);
  return stepsSaid([
    ...all.map((step, k) =>
      k ? step : { ...step, name: t`${none}${step.name ? t` ${step.name}` : ''}` },
    ),
    ...but,
  ]);
}
export const noPointLine = (v: Verdict): Line | undefined => noPointSaid(v)?.line;

/** The voltages in the limit of an input: "between 0 V and 1.2 V", or "above 1 V" where only one end is stated. */
const limitRange = ({ min, max }: PastLimit['limit']): Line => {
  const [low, high] = [min, max].map((v) => v !== undefined && quantityText(v, 'V', 4));
  if (low && high) return t`between ${low} and ${high}`;
  return low ? t`above ${low}` : t`below ${high || ''}`;
};

/** That no voltage inside the limit of an input meets what the circuit asks: "no V(cas) between 0 V and 1.2 V gives
 *  V(x) = 0.3 V". */
function noneInLimit(d: NoSolutionData): Worded {
  const { law } = d.relation;
  const limit = limitRange(d.range.wiring!.limit!);
  const none = t`no ${unknownName(d)}`;
  const isLine = law.kind === 'line';
  const [name, value] = isLine
    ? lineSides(law)
    : [t``, law.kind === 'currents' ? setterLine(law) : lawLine(law, d.unknown)];
  const does = isLine ? 'gives' : 'meets';
  const asked = isLine ? t`${name} = ${value}` : value;
  return {
    line: t`${none} ${limit} ${does} ${asked}`,
    fields: [
      { name: t`${none} ${does}${isLine ? t` ${name}` : ''}`, value, isMiss: true },
      { name: t`searched`, value: limit },
    ],
  };
}

/** Some values with their numbers, for example "V(out) at 0.4 V" or "M5.id = 100 µA". Without a number, it is the
 *  other value that each one has to equal, or the value that the sheet requires. */
const heldText = (of: readonly HeldValue[], is: 'at' | '=' = 'at'): Line =>
  stepsSaid(heldSteps(of, is)).line;
const heldSteps = (of: readonly HeldValue[], is: 'at' | '=' = '='): Step[] =>
  of.map(({ path, name, value, unit, equals }, k): Step => {
    const own = unknownName({ path, unknown: name });
    const join = k && ({ after: k === of.length - 1 ? ' and' : ',' } as const);
    if (equals !== undefined)
      return { ...join, name: own, is: ' = ', value: unknownName({ path, unknown: equals }) };
    if (value === undefined) return { ...join, value: t`the required ${own}` };
    const number = t`${quantityText(value, unit)}`;
    return { ...join, name: own, is: ` ${unit === 'V' ? is : '='} `, value: number, isMiss: true };
  });

/** That no values of some node voltages together are an operating point. A voltage that the sheet requires says more
 *  than the names of all of them. */
function noPointText(d: NoPointData): Line[] {
  const near = nearestOf(d);
  if (near.length) return near;
  const { outside, closest } = d;
  const brief = outside ? pastEndBrief(outside) : closest && closestBrief(closest, isNear(d));
  return [...(brief ? [t`${briefLine(brief)}.`] : []), noPointSentence(d), ...noPointNotes(d)];
}

/** Whether only the error of the tables can give these voltages a solution. */
const isNear = (d: NoPointData): boolean => isWithinTableError({ kind: 'no-point', data: d });

/** The currents at a node that has no voltage. */
const closestBrief = ({ node, volts, flows, error }: ClosestBalance, isNear: boolean): Brief => ({
  ...flowsBrief(node, flows, isNear ? error : undefined),
  at: [voltsAt(node, volts)],
});
const voltsAt = (node: string, volts: number): Place => ({
  name: [nm(voltageOf(node))],
  value: numberText(volts, 'V', 3),
});

/** How far the circuit goes to the one value that the sheet requires of these voltages. */
function nearestOf({ held = [], direction }: NoPointData): Line[] {
  const near = held.length === 1 ? nearestLines(held[0]) : [];
  const { lengths = [] } = direction && !direction.shown ? direction.reason : {};
  return near.length ? [...near, ...betweenLengthsLines(lengths)] : [];
}

/** What follows the sentence: a solution outside the range or the tables, and what the error of the tables allows. */
function noPointNotes(d: NoPointData): Line[] {
  const { direction, range, held = [], past, outside, notSearched, unreached, closest } = d;
  const error = closest && closestBrief(closest, isNear(d)).error;
  // Only a typed range was tried, so the error of the tables decides nothing.
  const isTyped = !range && d.members.some(isInTypedRange);
  return [
    ...(past
      ? [
          t`With ${heldText(past.values.map((v) => ({ ...v, unit: 'V' })))} there is a solution, but the source ${unknownName({ path: past.source.path, unknown: past.source.name })} would then need less than 0 V across it.`,
        ]
      : []),
    ...(unreached
      ? outsideTableText(unreached)
      : notSearched
        ? untriedLines(notSearched)
        : outside || direction?.shown || isTyped
          ? []
          : allowedLines(direction?.reason, error)),
    ...notCalculatedLines(held),
  ];
}

/** The one sentence of it. */
function noPointSentence({ members, held = [], outside, range }: NoPointData): Line {
  const reached = held.length === 1 ? atEndsLine(held[0]) : undefined;
  if (reached && !outside) return reached;
  const names = shortened(members.map(unknownName));
  const together = names.length > 1 ? ' together' : '';
  const what = held.length ? t`with ${heldText(held)}` : t`for ${andLines(names)}${together}`;
  return outside
    ? t`Where every transistor is inside its table, there is no solution ${what}.`
    : t`${range ? 'KCL has' : 'KCL and the lines of the sheet have'} no solution ${what}.`;
}

/** The ranges that such a search went through. */
function noPointWhy(d: NoPointData): Why {
  const { members, range, widths, othersFound, closest } = d;
  const [low, high] = range ?? [NaN, NaN];
  const near = nearestOf(d);
  const notes = near.length ? near : noPointNotes(d);
  return {
    ...(members.length === 1
      ? { name: unknownName(members[0]), words: 'no value fits' }
      : { name: t`node voltages`, words: 'no values fit' }),
    sentence: noPointSentence(d),
    rows: [
      ...(closest
        ? flowRows(
            closest.node,
            closest.flows,
            t`at ${placesLine([voltsAt(closest.node, closest.volts)])}`,
          )
        : []),
      ...members.map(({ searched: [from, to] = [low, high], unit = 'V', ...m }) => ({
        name: t`${unknownName(m)} searched`,
        value: toText(from, to, unit),
      })),
      ...(widths?.devices ?? []).map((device) => ({
        name: t`W of ${partLink(device)} searched`,
        value: toText(...widths!.range, 'm'),
      })),
      ...(othersFound ? [{ name: t`the other nodes`, value: 'found' }] : []),
    ],
    ...(notes.length ? { notes } : {}),
  };
}

/** That nothing says what the other requirements do beside values that a design just misses. */
const notCalculatedLines = (held: readonly HeldValue[]): Line[] =>
  held.some(({ nearest }) => nearest === null)
    ? [t`The other requirements are not calculated.`]
    : [];

/** How far a circuit goes towards a value that its design misses by less than the error of the tables. Empty where
 *  that is not known. */
export function nearestLines({ path, name, unit, value = NaN, ...of }: HeldValue): Line[] {
  const { nearest, inputs = [] } = of;
  if (nearest === undefined || nearest === null) return [];
  const own = unknownName({ path, unknown: name });
  const ends = inputs.map(
    ({ path, name: unknown, value, end }) =>
      t`${unknownName({ path, unknown })} ${end === 'max' ? 'up' : 'down'} to ${quantityText(value, 'V')}`,
  );
  const [given, asked] = [apartText(nearest, value, unit), apartText(value, nearest, unit)];
  // Two values that read the same are told by how far they are apart.
  const further = `${quantityText(Math.abs(value - nearest), unit, 2)} ${nearest > value ? 'less' : 'more'}`;
  return [
    t`The circuit gives ${own} ${nearest > value ? 'down' : 'up'} to ${given}${ends.length ? t` with ${andLines(ends)}` : []}.`,
    t`The table error allows ${asked === given ? further : asked}.`,
  ];
}

/** The value beside which a requirement was judged, in place of the one that the design misses (FailsData.at). */
const placeBeside = ({ path, name, unit, value = NaN, nearest }: HeldValue): Place => ({
  name: unknownName({ path, unknown: name }),
  value: apartText(nearest ?? value, value, unit),
});
export const besideText = (held: HeldValue): Line => placesLine([placeBeside(held)]);

/** That a circuit can have another operating point, because not every one of these voltages was tried. */
export const untriedLine = (
  names: readonly Pick<SearchData, 'path' | 'unknown'>[],
  outside?: OutsideTable,
): Line =>
  outside
    ? t`Another operating point is possible where ${outsideName(outside)} is ${beyondEnd(outside)}, outside its table.`
    : t`Not every value of ${andLines(names.map(unknownName))} was tried. Another operating point is possible.`;

/** How many of the values that are found together a text names. */
const MOST_TOGETHER = 4;

/** The first of some names, and how many more there are. */
const shortened = (names: readonly Line[]): Line[] => {
  const more = names.length - MOST_TOGETHER;
  return more > 0 ? [...names.slice(0, MOST_TOGETHER), t`${String(more)} more`] : [...names];
};

/** Whether a param was searched for in a range that the sheet types, and the circuit does not limit it. */
const isInTypedRange = ({ range }: Partial<Pick<SearchData, 'range'>>): boolean =>
  !!range?.author && range.from === 'author';

/** Whether the circuit is at none of the operating points that were found, or everything holds at none of them, and
 *  there can be others. */
export const isOtherNeeded = (d: Omit<SeveralPointsData, 'members'>): boolean =>
  !!d.isUntried && (!d.passing || !!d.isLeft) && !d.unknown && d.points <= MOST_POINTS;

/** What the only operating point that the circuit can be at has, and that the circuit leaves it. */
export const leftClause = ({ passing }: Pick<SeveralPointsData, 'passing'>): Line =>
  t`${passing?.by === 'region' ? 'has every transistor in its stated region' : 'passes'}, and the circuit can leave it`;

/** How many operating points a circuit has, and why none of them is taken. */
function severalPointsClause(d: Omit<SeveralPointsData, 'members'>): Line {
  if (d.points === 1) return t`another operating point is possible`;
  const standing = standingOf(d);
  return t`${String(d.points)} operating points${standing ? t`, and ${standing}` : ''}`;
}

/** What another operating point misses by less than the error of the tables. */
const nearPointClause = ({ misses }: NearPoint): Line =>
  misses.length === 1
    ? withinErrorClause(misses[0])
    : t`${andLines(misses.map(missName))} miss by less than the error of the table`;

/** Where the other point is: its first voltage that tells the two apart. */
export const nearPointPlace = ({ near, members }: WithNearPoint): Place => ({
  name: t`another operating point, ${unknownName(members[0])}`,
  value: quantityText(near.at, 'V'),
});
export const nearPointText = (of: WithNearPoint): Line => placesLine([nearPointPlace(of)]);

/** Why the voltages of a circuit are not known, where it has several operating points or can have several, or why
 *  the tables leave one of them open. */
const severalPointsText = (d: SeveralPointsData): Line[] => {
  const { onlyAt, members, near, pastLimit: past } = d;
  if (past) {
    const input = unknownName(members[0]);
    const at = t`At ${input} = ${apartText(past.volts, (past.limit.max ?? past.limit.min)!, 'V')}`;
    const own =
      past.law?.kind === 'line'
        ? t`${at}, the circuit gives ${lawLine(past.law)}.`
        : t`${at}, the circuit has a solution.`;
    if (!past.near) return [own];
    const { volts, margin, rhs, tableError } = past.near;
    const texts = withinTexts({ margin, limit: rhs, error: tableError! });
    return [own, missLine(texts.margin, texts.error, t`${input} = ${quantityText(volts, 'V')}`)];
  }
  if (near)
    return [
      t`At another operating point, with ${unknownName(members[0])} = ${quantityText(near.at, 'V')}, ${nearPointClause(near)}.`,
    ];
  const at =
    onlyAt === undefined ? [] : t`, at ${unknownName(members[0])} = ${quantityText(onlyAt, 'V')}`;
  if (!d.untried) return [t`The circuit has ${severalPointsClause(d)}${at}.`];
  const found =
    d.points === 1
      ? t`one operating point, and ${d.isLeft ? 'the circuit can leave it' : 'it misses a requirement or a typed range'}`
      : !isOtherNeeded(d)
        ? t`${severalPointsClause(d)}${at}`
        : d.isLeft
          ? t`${String(d.points)} operating points. Only one of them ${leftClause(d)}`
          : t`${String(d.points)} operating points, and none of them passes`;
  return [t`The tool found ${found}.`, untriedLine(d.untried, d.outside)];
};

/** Why none of several operating points is taken, as a clause. */
export function standingOf(d: Omit<SeveralPointsData, 'members'>): Line | undefined {
  const { points, passing, unknown } = d;
  if (points > MOST_POINTS) return t`the tool compares at most ${String(MOST_POINTS)}`;
  if (unknown) return t`${String(unknown)} could not be calculated`;
  if (isOtherNeeded(d)) return t`another one is possible`;
  if (!passing) return undefined;
  if (passing.fits === points) return t`each passes`;
  const [fits, have, pass] =
    passing.fits === 1 ? ['only one', 'has', 'passes'] : [String(passing.fits), 'have', 'pass'];
  return passing.by === 'region'
    ? t`${fits} ${have} every transistor in its stated region`
    : t`${fits} ${pass}`;
}

/** What chooses one of several operating points that pass. `on` is a voltage that is not the same at each of them.
 *  Undefined where more than this is missing. If only one of them passes, a further requirement would not lead the
 *  search there. */
export function chooseFix(d: Omit<SeveralPointsData, 'members'>, on: Line): Worded | undefined {
  if (!d.near && (d.unknown || isOtherNeeded(d) || d.points > MOST_POINTS || d.passing?.fits === 1))
    return undefined;
  const { line, fields } = chooseHint(on);
  return { line: capitalized(t`${line}.`), fields };
}

/** The requirement that chooses one of several operating points. A near one misses it clearly, or it passes. */
export const chooseHint = (on: Line): Worded => ({
  line: t`add a requirement on ${on} to choose one`,
  fields: [{ name: t`choose one with a requirement on`, value: on }],
});

/** How far the input of a feedback loop can move the voltage that the loop has to hold. */
function atEndsLine({ path, name, by, atEnds }: NonNullable<NoPointData['held']>[number]) {
  if (!by || !atEnds) return undefined;
  const [output, input] = [name, by].map((unknown) => unknownName({ path, unknown }));
  const [low, high] = atEnds.map(
    (of) => t`${quantityText(of.output, 'V')} with ${input} at ${quantityText(of.input, 'V')}`,
  );
  return t`${output} is ${high}, and ${low}.`;
}

/** That the error of the tables, which is up to `error`, allows a solution, or why it was not compared. */
function allowedLines(reason: TableErrorReason | undefined, error?: string): Line[] {
  const { gap, lengths = [] } = reason ?? {};
  if (reason && !gap)
    return [
      error === undefined
        ? t`The error of the tables allows a solution.`
        : t`The error of the tables there is up to ${error}, which allows a solution.`,
      ...betweenLengthsLines(lengths),
    ];
  const why = noErrorLines(gap);
  return [
    t`The error of the tables may still allow a solution.`,
    ...(why.length ? why : [t`The tool did not compare it here.`]),
  ];
}

function didNotSettleText(d: DidNotSettleData, ref?: ItemRef): Line[] {
  const names = andLines(d.members.map(unknownName));
  const why = d.why;
  const pair = d.members.length > 1 ? [t`${names} depend on each other.`] : [];
  // A member the data name, or the name alone where the list does not hold it.
  const member = (name: string): Line => {
    const m = d.members.find((x) => x.unknown === name);
    return m ? unknownName(m) : [nm(name)];
  };
  if (why.kind === 'sweeps') {
    const m = d.members.find((x) => x.unknown === why.moved.name);
    // The opening says what happened; how many passes and the last move are the detail under it.
    const moved = member(why.moved.name);
    const by = quantityText(why.moved.by, m?.unit);
    return [
      t`${names} depend on one another, and the tool could not settle them.`,
      t`After ${why.sweeps === 1 ? 'one pass' : `${String(why.sweeps)} passes`} they still move. ${moved} moved by ${by} in the last one.`,
      ...(why.lost === undefined
        ? []
        : [
            t`The search of ${member(why.lost)} then found nothing beside the new values of the others.`,
          ]),
      ...simplificationLines(d, ref),
    ];
  }
  if (why.kind === 'member') {
    const inner = linesOf(why.failure);
    return [
      ...pair,
      t`One search found no solution while the tool kept the others fixed.`,
      ...inner.slice(0, 1),
      ...simplificationLines(d, ref),
    ];
  }
  if (why.kind === 'verification') {
    const off = why.off.flatMap((o) => {
      const m = d.members.find((x) => x.unknown === o.name);
      if (!m) return [];
      const { law } = m.relation;
      const { verb, what } = taskOf(law);
      const met = t`When the tool checked the solution, ${unknownName(m)} did not ${verb} ${what}`;
      return [
        o.lhs === undefined || o.rhs === undefined
          ? t`${met}.`
          : t`${met}, because ${offText(law, o.lhs, o.rhs)}.`,
      ];
    });
    return [
      ...pair,
      ...(off.length ? off : [t`When the tool checked the solution, its two sides differed.`]),
    ];
  }
  return d.members[0]
    ? notCalculableLines(d.members[0], d.members[0].relation.law, why.at)
    : [t`A relation of the search gives no number where the engine tried it.`];
}

/** The trial value at which the calculation of a circuit came furthest, of those that stopped it. The bias
 *  of a transistor comes before its size, so a trial value that stops at a size came further. */
function furthestOf(points: readonly UnevaluablePoint[]): UnevaluablePoint {
  const AXES: readonly string[] = [...BIAS_AXES, 'vgs', 'l'];
  const isAtBias = ({ failed }: UnevaluablePoint): boolean =>
    failed.some(({ cause: c }) => c.kind === 'outside-table' && AXES.includes(c.data.quantity));
  const tried = [...points].sort((a, b) => a.x - b.x);
  const middle = tried[Math.floor(tried.length / 2)];
  return isAtBias(middle) ? (tried.find((p) => !isAtBias(p)) ?? middle) : middle;
}

/** What stopped the calculation of a sheet file at the trial value where it came furthest, in the words of
 *  the first cause there. */
function furthestStop(m: SearchData, points: readonly UnevaluablePoint[]): Line[] {
  const at = furthestOf(points);
  const [stop] = at.failed;
  if (!stop) return [];
  const U = t`${unknownName(m)} = ${quantityText(at.x, m.unit)}`;
  const { cause, ref } = stop;
  const gap = gapThatStops(stop);
  if (gap)
    return [
      t`At ${U}, ${gapName(gap, ref)} is ${gapText(gap)}.`,
      ...gapLines([gap], 'no-sweep', writtenName(ref)),
    ];
  if (cause.kind === 'outside-table') return [t`At ${U}, ${pastTableEnd(cause.data, ref)}.`];
  const [first, ...rest] = linesOf(cause, ref).slice(0, 2);
  return first ? [t`At ${U}, ${lowerFirst(first)}`, ...rest.map(upperFirst)] : [];
}

/** The voltage that stops a calculation, where the table holds only one value of it. */
const gapThatStops = (stop: UnevaluablePoint['failed'][number] | undefined): AxisGap | undefined =>
  stop?.cause.kind === 'cannot-evaluate' ? singleGaps(stop.cause.data)[0] : undefined;

/** What stops the calculation at the values of a search. */
const stopAt = (at: UnevaluableAt): UnevaluablePoint['failed'][number] | undefined =>
  at.where !== 'one-point'
    ? furthestOf(at.points).failed[0]
    : at.end.steppedCause && at.end.steppedBy
      ? { ref: at.end.steppedBy, cause: at.end.steppedCause }
      : undefined;

/** The reason with its numbers where it is no value with a limit: typed values that contradict each other, or why the
 *  values of a search cannot be calculated, "the table of M1 holds only V_SB = 0 V". */
function becauseOf(c: Cause, ref?: ItemRef): Worded | undefined {
  if (c.kind === 'impossible' && c.data.why === 'negative') return contradictionText(c.data, ref);
  const at = c.kind === 'cannot-evaluate' ? c.data.unevaluable?.at : undefined;
  const stop = at && stopAt(at);
  const gap = gapThatStops(stop);
  if (!stop || !gap) return undefined;
  const { unit } = quantityWords(gap.axis);
  const only = symbolOf({ quantity: gap.axis });
  return stepsSaid([
    {
      name: t`the table of ${partLink(pathOfItem(stop.ref))} holds only ${only}`,
      is: ' = ',
      value: t`${quantityText(gap.held![0], unit)}`,
    },
  ]);
}

/** The transistor outside its table that keeps a search from a number at every value that it tried, where it is the
 *  least outside. */
function stopOutside(m: SearchData, at: UnevaluableAt): Brief | undefined {
  if (at.where !== 'nowhere') return undefined;
  const outside = ({ x, failed: [stop] }: UnevaluablePoint) =>
    stop?.cause.kind === 'outside-table' ? { x, of: stop.ref, d: stop.cause.data } : undefined;
  const furthest = outside(furthestOf(at.points));
  if (!furthest) return undefined;
  const isSame = (a: typeof furthest): boolean =>
    pathOfItem(a.of) === pathOfItem(furthest.of) && a.d.quantity === furthest.d.quantity;
  const { x, of, d } = at.points
    .flatMap((p) => outside(p) ?? [])
    .reduce((a, b) => (isSame(b) && outsideBy(b.d) < outsideBy(a.d) ? b : a), furthest);
  const own = outsideBrief(d, of);
  return own && { ...own, at: [{ name: unknownName(m), value: numberText(x, m.unit, 3) }] };
}

/** The list behind it. */
const notCalculableWhy = (m: SearchData): Why => ({
  name: unknownName(m),
  words: 'not calculated',
  sentence: nowhereSentence(m),
  rows: [rangeRow(m)],
});

const nowhereSentence = (m: SearchData): Line =>
  t`The tool could not calculate the circuit at any ${unknownName(m)} that it tried, ${spanText(...m.searched, m.unit)}.`;

/** Where a search of a sheet file could not calculate what the value has to meet. */
function notCalculableLines(m: SearchData, law: Law, at: UnevaluableAt): Line[] {
  const U = unknownName(m);
  const { verb, what } = taskOf(law);
  if (at.where === 'crossing') {
    const [low, high] = at.between.map((x) => quantityText(x, m.unit));
    return [
      t`A ${U} between ${low} and ${high} ${verb}s ${what}.`,
      t`The tool could not calculate the circuit at the values that it tried there.`,
      ...furthestStop(m, at.points),
    ];
  }
  if (at.where === 'nowhere') {
    const brief = stopOutside(m, at);
    return brief
      ? [t`${briefLine(brief)}.`, nowhereSentence(m)]
      : [nowhereSentence(m), ...furthestStop(m, at.points)];
  }
  const { x, lhs, rhs, steppedOutside: outside, steppedCause: cause, steppedBy: by } = at.end;
  const only = quantityText(x, m.unit);
  const gap = gapThatStops(stopAt(at));
  const why = outside
    ? t`${pastTableEnd(outside, by, only)}.`
    : gap
      ? gapLines([gap], 'no-sweep', [])[0]
      : cause && linesOf(cause, by)[0];
  const past = at.stepped[0]?.side === 'below' ? 'Below' : 'Above';
  return [
    t`The tool found no ${U} that ${verb}s ${what}.`,
    t`It could calculate the circuit only at ${U} = ${only}, where ${offText(law, lhs, rhs)}.`,
    ...(why ? [t`${past} ${only}, ${lowerFirst(why)}`] : []),
  ];
}

function limitText(d: LimitData, ref?: ItemRef): Line[] {
  const m = d.members[0];
  if (d.limit === 'ranges' || d.limit === 'statement' || d.limit === 'landing') {
    const all = andLines(shortened(d.members.map(unknownName)));
    const valuesAt = (at: readonly number[]): Line =>
      andLines(
        shortened(d.members.map((u, i) => t`${unknownName(u)} = ${quantityText(at[i], u.unit)}`)),
      );
    const [first, ...rest] = d.stop ? linesOf(d.stop.cause, d.stop.ref).slice(0, 2) : [];
    const reason =
      first && (d.at ? upperFirst(first) : t`At ${valuesAt(d.stop!.at)}, ${lowerFirst(first)}`);
    return [
      ...(d.at
        ? [
            t`The search found ${valuesAt(d.at)} together.`,
            t`The sheet can't be calculated at these values.`,
          ]
        : d.limit === 'ranges'
          ? [t`The search for ${all} together reached its limit before it had tried every value.`]
          : [
              t`The tool can't search for ${all} together.`,
              ...(d.expr === undefined
                ? []
                : [t`It can't calculate ${nm(d.expr)} over a range of values.`]),
            ]),
      ...(reason ? [reason, ...rest.map(upperFirst)] : []),
      ...separatingLines(undeclared(d.separatedBy ?? [], d.declared, ref)),
    ];
  }
  if (!m)
    return [
      d.limit === 'evaluations'
        ? t`The engine stopped after ${String(d.count)} calculations, because it reached its limit.`
        : t`A search stopped after ${String(d.count)} trial values, because it reached its limit.`,
    ];
  return d.limit === 'evaluations'
    ? [
        t`The tool stopped at its limit of ${String(d.count)} calculations, while it searched for ${unknownName(m)}.`,
        advice(t`Raise the calculation limit in the solver settings.`),
      ]
    : [
        t`The search for ${unknownName(m)} stopped after ${String(d.count)} trial values, because it reached its limit.`,
        advice(t`Narrow the search range of ${unknownName(m)}.`),
        ...setLines({ ...m, set: d.set }, ref),
      ];
}

function notReadText(d: NotReadData, ref?: ItemRef): Line[] {
  // A device with no table to size on: what is wrong with it, as the verdict says it.
  if (d.device) {
    // A transistor is named by its name alone, and no block.
    const who = ref && (ref.kind === 'transistor' ? [transistorOf(ref)] : itemName(ref));
    const has = who && t`${who} has`;
    const [why] = UNRESOLVED_TEXT[d.device.problem](nm(d.device.name), { ...d.device, has });
    return [upperFirst(t`${why}.`)];
  }
  const where = d.where.replace(/"/g, '');
  const reason = where
    ? t`The entry ${nm(where)} holds a value that is not valid.`
    : t`An entry of the sheet holds a value that is not valid.`;
  // A field of one entry that is not well formed: the entry, as its rule knows it.
  if (d.entry && where)
    return (d.field && fieldLines(d.entry, where, d.field)) || [entryLine(d.entry, where)];
  return [t`The engine cannot read the sheet.`, reason];
}

/** What is wrong with one entry of the sheet, as far as its rule's finding says. The finding does
 *  not hold the value it refused, so the line says what kind of entry is not well formed; the one
 *  rule that refuses only a value (a tolerance that is not a number of zero or more) says that. */
/** A value the sheet wrote, as a sentence quotes it. */
const writtenValue = (v: unknown): string =>
  typeof v === 'string' ? v : (JSON.stringify(v) ?? String(v));

/** A value as the sheet writes it, as a segment set apart from the words of the sentence. */
const val = (v: unknown): Segment => ({ kind: 'value', text: writtenValue(v) });

/** The words for a field a param holds. */
const PARAM_FIELD: Readonly<Record<string, string>> = {
  value: 'value',
  min: 'minimum',
  max: 'maximum',
};

/** The end of an operating range that a field of the operating axes is. */
const axisEnd = ({ name, key = '' }: NonNullable<NotReadData['field']>): Line =>
  t`the ${name === 'hi' ? 'high' : 'low'} end of ${nm(key)}`;

/** The lines of one field of an entry that is not well formed: a class on a param the engine solves
 *  names the conflict, with the relation that solves it, and its fix; a name that belongs to a check
 *  the engine adds says what that check tests; an expression that the engine refuses says what to
 *  write; any other field gives its one line. */
function fieldLines(
  entry: NonNullable<NotReadData['entry']>,
  where: string,
  f: NonNullable<NotReadData['field']>,
): Line[] | undefined {
  if (f.refused) {
    const written = ex(writtenValue(f.value));
    return [
      entry === 'range-end'
        ? capitalized(t`${axisEnd(f)} is ${written}.`)
        : t`The sheet writes ${f.name} as ${written}.`,
      refusedLine(f.refused),
    ];
  }
  if (f.problem === 'empty-range') return [t`The range of ${nm(where)} holds no value.`];
  if (entry === 'simplification') return declarationLines(where, f);
  if (f.problem === 'reserved' && entry === 'param')
    return [
      t`The word ${nm(where)} is a logical operator in an expression, so no value can have it as its name.`,
    ];
  // A check that the engine adds. The location is the path of the device's sheet, then the id.
  if (f.problem === 'reserved') {
    const part = checkedPart({ path: where.split('.').slice(0, -1) });
    return [
      t`Check ${nm(where)} has the scripting name of a check that the engine adds.`,
      f.value === MIN_WIDTH_CHECK_ID
        ? t`That check tests the width of ${part}.`
        : t`That check tests the region of ${part}.`,
    ];
  }
  const line = fieldLine(entry, where, f);
  return line && [line];
}

/** What the validation says of an entry whose finding holds no data on what is wrong with it, where
 *  the item's own line says only that the entry is not well formed. */
export const entryReason = (c: Cause): Line | undefined => {
  if (c.kind !== 'not-read' || !c.data.entry || c.data.field) return undefined;
  const said = upperFirst(t`${c.data.message}`);
  return /[.!?]$/.test(c.data.message) ? said : t`${said}.`;
};

/** The message of a validation finding from the text of its cause: what is wrong, then the fix,
 *  without the line that says only what kind of finding it is. `ref` is the item it is about, and
 *  the text opens with the block that holds it where no line names that block. Undefined where the
 *  cause holds no data on the problem, so its text says less than the validation does. */
export function validationText(c: Cause, ref: ItemRef): string | undefined {
  const told =
    c.kind === 'not-read'
      ? c.data.field !== undefined
      : c.kind === 'not-determined' &&
        (c.data.why === 'netlist' ? !!c.data.netlist?.length : c.data.why === 'range-missing');
  if (!told) return undefined;
  const lines = findingLines(textOf(c, ref)).filter((l) => !SETTING.has(l));
  const at = ref.path.join('.');
  const named = lines.some(
    (l) =>
      l.some((s) => s.kind === 'name' && (s.text === at || s.text.startsWith(`${at}.`))) ||
      lineText(l).startsWith(`Block ${at}: `),
  );
  return [
    ...(at && !named ? [t`The problem is in block ${blockSegment(ref.path)}.`] : []),
    ...lines,
  ]
    .map(lineText)
    .join(' ');
}

/** What is wrong with one field of an entry, where the finding says which field and what it holds;
 *  undefined where no sentence says this field's problem, so the entry's general line stands. */
function fieldLine(
  entry: NonNullable<NotReadData['entry']>,
  where: string,
  f: NonNullable<NotReadData['field']>,
): Line | undefined {
  const n = nm(where);
  const has = f.value !== undefined;
  const v = val(f.value);
  const key = nm(f.key ?? '');
  switch (f.problem) {
    case 'not-a-number':
      if (entry === 'tolerance') {
        if (!has) return undefined;
        // A number below zero: what it is, and what a tolerance must be. Anything else: not a number.
        return typeof f.value === 'number' && Number.isFinite(f.value)
          ? t`The tolerance of check ${n} is ${quantityText(f.value)}${UNIT_SPACE}%, and a tolerance must be zero or more.`
          : t`The engine cannot read the tolerance of check ${n}, because its value ${v} is not a number.`;
      }
      if (entry === 'param')
        return has
          ? t`The engine cannot read ${n}, because its ${PARAM_FIELD[f.name] ?? f.name} ${v} is not a number.`
          : t`The engine cannot read ${n}, because it has no ${PARAM_FIELD[f.name] ?? f.name}.`;
      return undefined;
    case 'unknown-name':
      if (entry === 'block')
        return t`Block ${n} sets ${key}, but its sheet has no input of that name.`;
      return undefined;
    case 'syntax':
      if (entry !== 'range-end' || !has) return undefined;
      return capitalized(
        t`${axisEnd(f)} is ${ex(writtenValue(f.value))}, which has a syntax error.`,
      );
    case 'operator':
      return entry === 'check' && has
        ? t`Check ${n} compares its two sides with ${v}. A check compares with >=, <= or ==.`
        : undefined;
    case 'duplicate':
      return entry === 'check' ? t`Two checks have the scripting name ${n}.` : undefined;
    case 'no-sheet':
      return t`Block ${n} refers to the sheet ${v}, and the library holds no sheet of that name.`;
    case 'not-typed':
    case 'triode':
    case 'reserved':
    case 'empty-range':
      return undefined;
  }
}

/** What is wrong with a declared simplification, where the finding says (see
 *  simplificationProblems): a name that the engine does not know, a typed drain voltage that reads a
 *  value that is not typed or does not parse, or a bare declaration over a device declared in triode.
 *  Each with its fix. */
function declarationLines(where: string, f: NonNullable<NotReadData['field']>): Line[] {
  const on = declaredOn(where);
  switch (f.problem) {
    case 'unknown-name':
      return [
        t`The simplification ${val(f.value)}, declared on ${on}, is not one that the tool knows.`,
        advice(t`Declare ${SIMPLIFICATION_NAMES.join(' or ')}.`),
      ];
    case 'not-typed':
      return [
        t`The drain voltage of the simplification declared on ${on} reads ${nm(f.key ?? '')}, which is not typed.`,
        advice(t`Type it from numbers, constants and typed inputs.`),
      ];
    case 'triode':
      return [
        t`The simplification declared on ${on} puts the drain of ${f.key ? partName(f.key) : t`the device of this sheet`} at its gate voltage.`,
        t`That device is declared in triode.`,
        advice(t`Type the drain voltage in the simplification.`),
      ];
    case 'syntax':
      return [t`The drain voltage of the simplification declared on ${on} has a syntax error.`];
    default:
      return [entryLine('simplification', where)];
  }
}

/** Where a simplification is declared, by the location its finding gives: the sheet, or a block's
 *  entry. */
const declaredOn = (where: string): Line =>
  where === 'simplifications' ? t`the sheet` : t`block ${nm(where)}`;

function entryLine(entry: NonNullable<NotReadData['entry']>, where: string): Line {
  const n = nm(where);
  switch (entry) {
    case 'param':
      return t`The entry of ${n} is not well formed.`;
    case 'check':
      return t`The entry of check ${n} is not well formed.`;
    case 'tolerance':
      return t`The tolerance of check ${n} is not a number of zero or more.`;
    case 'device':
      return t`The entry of ${partName(where)} is not well formed.`;
    case 'block':
      return where.trim() && where !== 'blocks'
        ? t`The entry of block ${n} is not well formed.`
        : t`A block of the sheet has no name.`;
    case 'expression':
      return t`The expression of ${n} is not well formed.`;
    case 'simplification':
      return t`A simplification declared on ${declaredOn(where)} is not well formed.`;
    case 'range-end':
      return t`The operating range is not well formed.`;
  }
}

type Reversed = NonNullable<NotDeterminedData['reversed']>;

/** The two ends of an operating axis with a word between them, high end first: each by the param
 *  that gives it where one does, else by which end it is. */
const axisEnds = (d: Reversed, between: string): Line => {
  const [hi, lo] = [d.hi, d.lo].map(({ expression }): Line | undefined => {
    const name = expression.trim();
    return isName(name) ? [nm(name, { kind: 'value', path: [], name })] : undefined;
  });
  const high = hi ?? t`the high end of ${nm(d.param)}`;
  return t`${high} ${between} ${lo ?? (hi ? t`the low end of ${nm(d.param)}` : 'its low end')}`;
};

/** A corner of an axis whose high end lies below its low end: that first, in a few words, then the
 *  two values. */
const reversedLines = (d: Reversed): Line[] => [
  upperFirst(t`${axisEnds(d, 'is below')}.`),
  t`At this corner, ${nm(d.param)} would run from ${quantityText(d.lo.value, d.unit)} down to ${quantityText(d.hi.value, d.unit)}.`,
];

/** That the way that the sheet draws some transistors leaves a node no voltage. */
function noRoomLine({ name, devices, below, above }: NoRoomAt): Line {
  const at = ({ wire, v }: NoRoomAt['below']): Line =>
    wire === GROUND
      ? t`${quantityText(0, 'V')}`
      : t`${nm(nodeVoltageName(wire))} = ${quantityText(v, 'V')}`;
  return t`As the sheet draws ${andLines(devices.map((x) => [nm(x.device)]))}, ${nm(name)} would have to be above ${at(below)} and below ${at(above)}.`;
}

function notDeterminedText(d: NotDeterminedData, ref?: ItemRef): Line[] {
  const head = setting(t`The statements of the sheet do not determine one design.`);
  const each = (f: (n: Segment) => Line): Line[] => d.names.map((n) => f(nm(n)));
  switch (d.why) {
    case 'not-found':
      return each((n) => t`No search has found a value for ${n}.`);
    // A value to find with no range: in the words of the warnings about what reads it.
    case 'range-missing':
      if (d.missing) return d.missing.map((m) => t`${nm(m.name)} has no ${m.end}.`);
      if (d.noRoom) return d.noRoom.map(noRoomLine);
      return each((n) => t`${n} has no range to search.`);
    case 'beyond-wires': {
      const { value, unit, wires } = d.beyond as NonNullable<typeof d.beyond>;
      return [
        ...each((n) => t`The statements of the sheet set ${n} to ${quantityText(value, unit)}.`),
        t`The nodes around it permit ${spanText(wires[0], wires[1], unit)}.`,
      ];
    }
    case 'loop':
      return [
        head,
        t`${upperFirst(ref ? itemName(ref) : t`the transistor`)} depends on its own operating point.`,
        t`No statement solves this loop.`,
      ];
    case 'operating-range':
      if (d.unrecorded?.length && d.names.length)
        return [
          head,
          t`Range end ${nm(d.names[0])} holds ${andLines(d.unrecorded.map((n) => [nm(n)]))} at the value of the design run.`,
          t`The design run recorded no value for ${d.unrecorded.length > 1 ? 'them' : 'it'}.`,
        ];
      if (d.outside)
        return [
          t`The operating range of ${nm(d.outside.param)} does not hold its value, ${quantityText(d.outside.value, d.outside.unit)}.`,
        ];
      return d.reversed ? reversedLines(d.reversed) : [head];
    case 'under':
    case 'cycle':
    case 'unresolved':
    case 'duplicate':
    case 'left':
    case 'many':
    case 'one-way':
    case 'one-terminal':
    case 'pick':
      return [head, ...(d.structure ?? []).flatMap(structureLines)];
    case 'no-current':
    case 'file':
      return (d.structure ?? []).flatMap(structureLines);
    case 'netlist':
      // Each finding of the netlist check gives its own lines, in the order raised. The statements of
      // the sheet are not at fault where currents do not balance at the solution, or where a component
      // has no finite value.
      if (d.netlist?.length)
        return [
          ...(d.netlist.every(({ problem }) => problem === 'unbalanced' || problem === 'not-finite')
            ? []
            : [head]),
          ...distinctLines(
            d.netlist.flatMap((n) => {
              const lines = netlistLines(n, ref?.path ?? []);
              // One finding has its fix as the fix of the item; several have each its own here.
              const fix = d.netlist!.length > 1 ? netlistFix(n, ref?.path ?? []) : undefined;
              return fix ? [...lines, fix] : lines;
            }),
          ),
        ];
      return [
        head,
        d.names.length
          ? t`The netlist check reports a problem at ${andLines(d.names.map((n) => [nm(n.replace(/"/g, ''))]))}.`
          : t`The netlist check reports a problem in the wiring of the sheet.`,
      ];
  }
}

/** The problems the structure gate found, as one message: each one's sentence, then its fix. */
export const structureMessage = (fs: readonly StructureFinding[]): string =>
  fs
    .flatMap(structureLines)
    .map((l) => lineText(upperFirst(l)))
    .join(' ');

/** The gate's findings with their fixes, in the words the text module gives them: what a cause's
 *  data carries, so a reader without the text module has the fix too. */
export const structureProblems = (fs: readonly StructureFinding[]): StructureProblem[] =>
  fs.map((f) => ({ ...f, fix: lineText(upperFirst(structureFix(f))) }));

/** A name that stands for nothing, as the designer writes it. A sheet file writes `M1.gm`. */
const nameWritten = (n: string, noMeaning?: NoMeanings): Segment =>
  nm(noMeaning?.[n] ? withDots(n) : n);

/** Why a name that an expression of `sheet` reads stands for nothing: no entry defines it, or it reads a
 *  node or a part that is not there (NoMeaning). */
const notDefinedLine = (n: string, noMeaning?: NoMeanings, sheet = 'the sheet'): Line => {
  const node = withDots(nodeIn(n) ?? n);
  const [part] = splitProvide(n) ?? [''];
  switch (noMeaning?.[n]) {
    case 'no-part':
      return t`${sheet} has no transistor or block named ${nm(part)}`;
    case 'no-column':
      return t`${nm(part)} has no quantity or table column of that name`;
    case 'no-value':
      return t`block ${nm(part)} gives no value of that name`;
    case 'ground':
      return t`ground has no capacitance of its own`;
    case 'no-node':
      return t`${sheet} has no node ${nm(node)}`;
    case 'no-circuit':
      return t`${sheet} has no circuit, so the tool does not know what is on node ${nm(node)}`;
    default:
      return t`${sheet} does not define ${nm(n)}`;
  }
};

/** What gives a value to names that the sheet does not define, as the start of a sentence. A name
 *  that is read from a block, such as `load__gm`, is defined only by a value the block provides. A name
 *  that reads a node or a part of a sheet file needs another one, or the circuit. */
const defineLine = (ns: readonly string[], noMeaning?: NoMeanings): Line => {
  const own = ns.filter((n) => !splitProvide(n) && !noMeaning?.[n]);
  const isWithoutCircuit = ns.some((n) => noMeaning?.[n] === 'no-circuit');
  return capitalized(
    andLines([
      ...(own.length ? [t`define ${andLines(own.map((n) => [nm(n)]))}`] : []),
      ...(isWithoutCircuit ? [t`add the circuit to the sheet`] : []),
      ...ns.flatMap((n) => {
        const [part, of] = splitProvide(n) ?? ['', n];
        switch (noMeaning?.[n]) {
          case 'no-circuit':
            return [];
          case 'no-node':
          case 'ground':
            return [t`name another node in ${nameWritten(n, noMeaning)}`];
          case 'no-part':
            return [t`add a part named ${nm(part)}`];
          case 'no-column':
            return [t`load a table with that column`];
          case 'no-value':
            return [t`add ${nm(withDots(of))} to the sheet of block ${nm(part)}`];
          case undefined:
            return part ? [t`provide ${nm(of)} from a block named ${nm(part)}`] : [];
        }
      }),
    ]),
  );
};

/** What the designer does to remove one problem of the structure gate. */
function structureFix(f: StructureFinding): Line {
  const names = (ns: readonly string[], join: 'and' | 'or'): Line =>
    ns.reduce<Line>(
      (acc, n, k) =>
        k === 0 ? [nm(n)] : t`${acc}${k === ns.length - 1 ? ` ${join} ` : ', '}${nm(n)}`,
      [],
    );
  switch (f.why) {
    case 'unresolved':
      if (!f.relations.length)
        return f.noMeaning
          ? t`${defineLine(f.names, f.noMeaning)}, or remove the requirement.`
          : t`${defineLine(f.names)}.`;
      return f.column && !f.names.some(splitProvide)
        ? t`${defineLine(f.names, f.noMeaning)}, change ${names(f.relations, 'or')}, or evaluate on a table with a column of that name.`
        : t`${defineLine(f.names, f.noMeaning)}, or change ${names(f.relations, 'or')}.`;
    case 'under':
      return f.names.length > 1
        ? t`Give each of ${names(f.names, 'and')} a relation that moves with it, or type their values.`
        : t`Give ${names(f.names, 'and')} a relation that moves with it, or type its value.`;
    case 'cycle':
      return f.names.length > 1
        ? t`Give ${names(f.names, 'or')} a value, or let a constraint solve one of them.`
        : t`Give ${names(f.names, 'or')} an expression that does not read itself, or let a constraint solve it.`;
    case 'duplicate':
      return (f.places?.length ?? 0) + (f.equationPlaces?.length ?? 0) > 2
        ? t`Keep one declaration of ${names(f.names, 'and')}, and remove or rename the others.`
        : t`Keep one declaration of ${names(f.names, 'and')}, and remove or rename the other.`;
    case 'file':
      return t`Correct the entry in the sheet file, or remove it.`;
    case 'no-current':
      return t`Type ${nm('W')}.`;
    case 'left':
      if (f.off) return t`Type its voltage.`;
      return f.names.length > 1 ? t`Give each of them a value.` : t`Give it a value.`;
    case 'many': {
      const [first] = f.statements ?? [];
      const it = first ? placeLine(first) : names(f.names.slice(0, 1), 'and');
      return f.names.length > 1 ? t`Remove ${it}, or another one of them.` : t`Remove ${it}.`;
    }
    case 'one-way':
    case 'one-terminal':
      return netlistFix(f.netlist!, [])!;
    case 'pick':
      if (f.areLengths) return f.names.length > 2 ? t`Type the others.` : t`Type the other.`;
      return f.names.length > 1
        ? t`Give each of them a value, or a statement that sets it.`
        : t`Give it a value, or a statement that sets it.`;
  }
}

/** What a list in a text shows: all of it, or where there are more than seven, the first five and how
 *  many more. */
export const shortList = <T>(all: readonly T[]): { shown: readonly T[]; more: number } => {
  const shown = all.length > 7 ? all.slice(0, 5) : all;
  return { shown, more: all.length - shown.length };
};

/** Statements in a sentence, as many as a list shows. */
const someOf = (places: readonly StatementPlace[], lineOf = placeLine): Line => {
  const { shown, more } = shortList(places);
  return andLines([...shown.map(lineOf), ...(more ? [t`${String(more)} more`] : [])]);
};

/** The two parts of the name of a statement, such as `gm_id` of `M1`. A value of the top sheet and the
 *  voltage of a node have no second part. */
export function placeWords({ sheet, list, name, key }: StatementPlace): {
  what: string;
  of?: string;
} {
  const inside = sheet.split(PATH_SEP).filter(Boolean);
  const words = (what: string, whose: readonly string[]) =>
    whose.length ? { what, of: whose.join('.') } : { what };
  /** The words for a value that can be the number at an address, such as `ref.L`. */
  const ofAddress = (value: string, whose: readonly string[]) => {
    const address = addressOf(value);
    // A number and an expression stay as they are.
    const isAddress = address !== value || isName(value);
    if (!isAddress || nodeOfName(address) !== undefined) return words(address, whose);
    const [, part, own = address] = /^(.+)[.:]([^.:]+)$/.exec(address) ?? [];
    const of = part === undefined ? whose : [...whose, part];
    // A component has one number, so its name says which one it is.
    return part !== undefined && own === 'value' ? { what: of.join('.') } : words(own, of);
  };
  if (list === 'params') return ofAddress(name, inside);
  if (key !== undefined) return ofAddress(key, [...inside, name]);
  if (list === 'imposed' && nodeOfName(name) === undefined)
    return words(nodeVoltageName(name), inside);
  // A requirement can also name an expression.
  if (!isName(name)) return words(withDots(name), inside);
  // A current that the sheet requires is named after its transistor, such as `M1__id`.
  const parts = name.split(PROVIDE_SEP);
  return words(parts.pop() as string, [...inside, ...parts]);
}

/** A statement of a sheet file as a sentence names it, such as "gm/ID of M1" or "V(out)". */
export function placeLine(place: StatementPlace): Line {
  const { what, of } = placeWords(place);
  if (of === undefined) return [nm(what)];
  return t`${what === 'gm_id' ? 'gm/ID' : deviceQuantity(what)} of ${nm(of)}`;
}

/** The entry of a part, as a sentence names it. */
function partEntryLine({ sheet, list, name }: StatementPlace): Line {
  if (!name) return t`an entry of ${list}`;
  const noun = list === 'transistors' ? 'transistor' : list === 'blocks' ? 'block' : 'component';
  return t`the entry of ${noun} ${nm(sheet + name)}`;
}

/** What another name of the slope of gm stands for, where `names` holds one that is read of a
 *  transistor. Some texts call the slope gm2, which is also the gm of a second transistor. */
export const meantSlope = (names: readonly string[]): Line[] =>
  names.some((n) => n.endsWith(`${PROVIDE_SEP}gm2`))
    ? [t`${nm('dgm')} of a transistor is the slope of gm along V_GS.`]
    : [];

/** That some switches are off, each with its on-resistance where it is known. */
const offClause = (off: NonNullable<StructureFinding['off']>): Line => {
  const each = off.map(({ device, ohms }): Line => {
    return ohms === undefined ? [nm(device)] : t`${nm(device)} (${quantityText(ohms, 'Ω')})`;
  });
  if (off.length > 1) return t`${andLines(each)} are off`;
  const [{ device, ohms }] = off;
  return ohms === undefined
    ? t`${nm(device)} is off`
    : t`${nm(device)} is off (${quantityText(ohms, 'Ω')})`;
};

/** One problem the structure gate found: what it is, then its fix. */
function structureLines(p: StructureFinding): Line[] {
  const names = andLines(p.names.map((n) => [nameWritten(n, p.noMeaning)]));
  const read = andLines(p.relations.map((n) => [nm(n)]));
  const places = someOf(p.statements ?? []);
  const several = p.names.length > 1;
  const what = ((): Line => {
    switch (p.why) {
      case 'unresolved':
        if (p.noMeaning) {
          const how = p.relations.length
            ? t`${read} ${p.relations.length > 1 ? 'read' : 'reads'}`
            : t`A requirement names`;
          return t`${how} ${names}, and ${notDefinedLine(p.names[0], p.noMeaning)}.`;
        }
        return p.relations.length
          ? t`Nothing defines ${names}, which ${read} ${p.relations.length > 1 ? 'read' : 'reads'}.`
          : t`Nothing defines ${names}.`;
      case 'under':
        return p.names.length > 1
          ? t`Nothing determines ${names}, since no relation moves with them.`
          : t`Nothing determines ${names}, since no relation moves with it.`;
      case 'cycle':
        return p.names.length > 1
          ? t`${names} are defined in terms of each other.`
          : t`${names} is defined in terms of itself.`;
      case 'duplicate': {
        const params = p.places ?? [];
        const equations = p.equationPlaces ?? [];
        const positions = (at: readonly number[]): string =>
          `${at.length > 1 ? 'positions' : 'position'} ${andList(at.map(String))}`;
        if (params.length && equations.length)
          return t`The params list declares ${names} at ${positions(params)} and the equations list declares it at ${positions(equations)}, so no one value is the value of ${names}.`;
        const at = params.length ? params : equations;
        const count = at.length === 2 ? 'twice' : `${at.length} times`;
        return t`The ${params.length ? 'params' : 'equations'} list declares ${names} ${count}, at ${positions(at)}, so no one value is the value of ${names}.`;
      }
      case 'file':
        return t`${p.message!}`;
      case 'no-current': {
        const [{ sheet, name, key = '' }] = p.statements!;
        const quantity = key === 'gm' ? key : quantityWords(key).one;
        return t`${nm(sheet + name)} carries no current, so ${nm(quantity)} can't set ${nm('W')}.`;
      }
      case 'left':
        if (p.off) return t`${offClause(p.off)}, so ${places} holds its charge.`;
        return upperFirst(t`${places} ${several ? 'are' : 'is'} left to set.`);
      case 'many':
        return several
          ? t`One of ${places} is one too many, because the others already give it.`
          : upperFirst(t`${places} is one too many, because the circuit already gives it.`);
      case 'one-way':
      case 'one-terminal':
        return capitalized(t`${nodeClause(p.netlist!)}.`);
      case 'pick':
        if (p.areLengths) return t`${names} are open, and the tool can find only one of them.`;
        return t`No statement gives ${places}, and the tool does not pick ${several ? 'values' : 'a value'} from the requirements yet.`;
    }
  })();
  // A line of its own: what closes a loop and why no search can help, or what a name may stand for.
  const how =
    p.why === 'unresolved' ? meantSlope(p.names) : p.why === 'one-terminal' ? [NODE_RULE] : [];
  // What the reader of a sheet file says of an entry says what to correct too.
  return p.why === 'file' ? [what] : [what, ...how, advice(structureFix(p))];
}

/** Each line once, in the order given: findings whose data say the same give one sentence. */
const distinctLines = (ls: readonly Line[]): Line[] =>
  ls.filter((l, k) => ls.findIndex((m) => lineText(m) === lineText(l)) === k);

/** The clause of a node whose currents all flow one way, with the parts that carry them. */
const oneWayClause = (
  { wires = [], devices = [], way }: NetlistAbout,
  parts: readonly Line[] = devices.map((d) => [nm(d)]),
): Line =>
  t`the current of ${andLines(parts)} ${way === 'in' ? 'arrives at' : 'leaves'} node ${nm(wires[0])}, but nothing ${way === 'in' ? 'takes it from there' : 'brings it there'}`;

/** What a node has to have. */
const NODE_RULE = t`A node joins two terminals or more, or the sheet imposes its voltage, or it is a port.`;

/** The component that a finding is about, by its path from the top. */
const componentIn = ({ devices = [] }: NetlistAbout, at: readonly string[]): Line =>
  t`component ${nm([...at, devices[0]].join('.'))}`;

const oneTerminalClause = ({ wires = [] }: NetlistAbout): Line =>
  t`only one terminal names node ${nm(wires[0])}`;

/** Why the count of a sheet file asks for no voltage of a node. */
const nodeClause = (n: NetlistAbout): Line =>
  n.problem === 'one-terminal' ? oneTerminalClause(n) : oneWayClause(n);

/** A problem of the netlist check, with the wires and the devices it is about. Its devices are
 *  named as the sheet at `at` (the item's path) names them; a reader is given them by their path from
 *  the top. */
function netlistLines(n: NetlistAbout, at: readonly string[] = []): Line[] {
  const wires = (n.wires ?? []).map((w) => [nm(w)]);
  const parts = (n.devices ?? []).map((d) => partName([...at, d].join(PATH_SEP)));
  const wire = wires[0] ?? [];
  const part = parts[0] ?? t`a device`;
  switch (n.problem) {
    case 'short':
      return [t`${part} has its drain and its source on node ${wire}, which shorts it.`];
    case 'wire-name':
      return [
        t`The node name ${wire} is not valid.`,
        t`A node name is an identifier of letters, digits and underscores.`,
      ];
    case 'one-terminal':
      return [capitalized(t`${oneTerminalClause(n)}.`), NODE_RULE];
    case 'level-unnamed':
      return [
        t`The sheet imposes a voltage on node ${wire}, but no terminal, component or port names it.`,
      ];
    case 'unwired':
      return [t`The sheet names no nodes for ${andLines(parts)}.`];
    case 'no-terminal':
      return [
        t`The wiring of ${part} names no node for the ${TERMINAL_WORD[n.terminal ?? 'd']}.`,
        t`Each terminal needs a node.`,
      ];
    case 'level-refused':
      return n.refused?.length
        ? [
            t`The sheet cannot impose ${ex(n.level ?? '')} on node ${wire}.`,
            ...n.refused.flatMap(refusalLines),
            LEVEL_FIX,
          ]
        : [
            t`The sheet imposes ${ex(n.level ?? '')} on node ${wire}, but a node voltage can read only numbers, specs and choices.`,
          ];
    case 'one-way':
      return [upperFirst(t`${oneWayClause(n, parts)}.`)];
    case 'not-finite':
      return [
        t`The value of ${componentIn(n, at)} is ${ex(n.value ?? '')}, which gives no finite number.`,
      ];
    case 'unbalanced':
      return [
        t`The currents${parts.length ? t` of ${andLines(parts)}` : ''} do not balance at ${balanceAt(n)}, so these values are not a solution of the circuit.`,
      ];
    case 'other':
      // Its clauses, each as a sentence.
      if (n.said)
        return n.said
          .replace(/"/g, '')
          .split(/ — |; /)
          .map((c) => capitalized(t`${c.trim()}${/[.!?]$/.test(c.trim()) ? '' : '.'}`));
      return n.where
        ? [t`The netlist check reports a problem at ${nm(n.where.replace(/"/g, ''))}.`]
        : [t`The netlist check reports a problem in the wiring of the sheet.`];
  }
}

/** The node whose currents do not balance, or the nodes that resistors join and whose currents do not together. */
const balanceAt = ({ wires = [] }: NetlistAbout): Line =>
  wires.length > 1
    ? t`nodes ${andLines(wires.map((w) => [nm(w)]))} together`
    : t`node ${andLines(wires.map((w) => [nm(w)]))}`;

/** A verdict's clause for nodes whose currents do not balance at the solution. Undefined for any other
 *  cause. */
function balanceClause(c: Cause): Line | undefined {
  if (c.kind !== 'not-determined' || c.data.why !== 'netlist') return undefined;
  const off = (c.data.netlist ?? []).flatMap((n) =>
    n.problem === 'unbalanced' ? (n.wires ?? []).map((w) => [nm(w)]) : [],
  );
  return off.length
    ? t`the currents at ${off.length > 1 ? 'nodes' : 'node'} ${andLines(off)} do not balance`
    : undefined;
}

/** The change that resolves one finding of the netlist check, where its data name one. */
function netlistFix(n: NetlistAbout, at: readonly string[] = []): Line | undefined {
  const wire = nm(n.wires?.[0] ?? '');
  switch (n.problem) {
    case 'short':
      return t`Put the drain and the source on different nodes.`;
    case 'wire-name':
      return t`Rename node ${wire}.`;
    case 'one-terminal':
      return t`Correct the name ${wire}, or connect a second terminal to the node.`;
    case 'level-unnamed':
      return t`Correct the name ${wire}, or remove its voltage.`;
    case 'unwired':
      return t`Give each transistor its nodes, or declare that the sheet is not a circuit.`;
    case 'not-finite':
      return t`Change the value of ${componentIn(n, at)}, or a value that it reads.`;
    case 'one-way':
      return t`Correct the nodes of the transistors there, or connect the part that ${n.way === 'in' ? 'takes' : 'brings'} the current.`;
    default:
      return undefined;
  }
}

/** What may set the voltage that a sheet imposes on a node. */
const LEVEL_FIX = t`Write the node voltage as a number, or from values that you type.`;

/** The lines of one reason a level cannot hold a wire. */
function refusalLines(r: LevelRefusal): Line[] {
  switch (r.reason) {
    case 'cycle': {
      const names = andLines(r.via.map((v) => [nm(v)]));
      return [
        r.via.length > 2
          ? t`${names} read each other in a loop, so the node voltage never gives a number.`
          : t`${names} read each other, so the node voltage never gives a number.`,
      ];
    }
    case 'device':
      return [
        t`The node voltage reads a quantity of ${partName(r.device)}, and a node voltage derived from a device is never imposed.`,
      ];
    case 'node':
      return [
        t`The node voltage reads ${nm(nodeVoltageName(r.node))}, and an imposed voltage reads typed values only.`,
      ];
    case 'capacitance':
      return [
        t`The node voltage reads ${nm(nodeCapacitanceName(r.node))}, and an imposed voltage reads typed values only.`,
      ];
    case 'equation':
      return [
        t`The node voltage reads equation ${nm(r.name)}, and a node voltage cannot read an equation.`,
      ];
  }
}

/** Each terminal, as a sentence names it. */
const TERMINAL_WORD = { d: 'drain', g: 'gate', s: 'source', b: 'body' } as const;

const SIDE_WORD = { lhs: 'left', rhs: 'right' } as const;

/** The parser's reasons that a plain sentence says, by the start of its words. A reason with no
 *  entry gives no line. */
const SYNTAX_REASONS: readonly (readonly [RegExp, Line])[] = [
  [/^Unclosed \(/, t`A parenthesis is not closed.`],
  [/^Unclosed \[/, t`A square bracket is not closed.`],
  [/^Unclosed quote/, t`A quotation mark is not closed.`],
  [/^Expected \)/, t`A parenthesis is not closed.`],
  [/^Unexpected "\)"/, t`A closing parenthesis has no parenthesis that it closes.`],
  [/^Expected expression after/, t`An operator has nothing after it.`],
  [/^Variable names cannot start with a number/, t`A name starts with a digit.`],
];
/** Whether a syntax error's position is past the expression's last character: the parser ran out
 *  of text, so no character of it is at fault. */
const atEnd = (x: { at?: number; expression: string }): boolean =>
  x.at !== undefined && x.at >= x.expression.trimEnd().length;

const syntaxReason = (problem: string): Line | undefined =>
  SYNTAX_REASONS.find(([re]) => re.test(problem))?.[1];

/** Why the engine refuses an expression, with what to write (SyntaxProblem.problem): each part between
 *  backticks as an expression. */
const refusedLine = (problem: string): Line =>
  problem.split('`').map((text, k) => (k % 2 ? ex(text) : { kind: 'text', text }));

/** The axes a record names without what the table holds on them. */
const gapsNamed = (names: string): AxisGap[] => names.split(', ').map((axis) => ({ axis }));

/** Whether the value asked for on an axis reads the same as the one value the table holds there, in
 *  every digit a message quotes. */
const justOff = (g: AxisGap): boolean => {
  const { unit } = quantityWords(g.axis);
  return (
    g.asked !== undefined &&
    g.held !== undefined &&
    quantityText(g.asked, unit, 4) === quantityText(g.held[0], unit, 4)
  );
};
const offBy = (g: AxisGap): string =>
  quantityText(Math.abs((g.asked ?? 0) - (g.held?.[0] ?? 0)), quantityWords(g.axis).unit, 2);

/** What each axis a device was not sized at asks for and what its table holds there. `subject` is
 *  the device. */
function gapLines(
  gaps: readonly AxisGap[],
  why: 'no-sweep' | 'no-bias',
  subject: Line,
  bySimplification?: true,
): Line[] {
  return gaps.flatMap((g): Line[] => {
    const w = quantityWords(g.axis);
    const at = g.held && quantityText(g.held[0], w.unit);
    const holds = !g.held
      ? g.noColumn && t`The table has no column for the ${w.one}.`
      : g.noColumn
        ? t`The table has no column for the ${w.one}, so it holds only ${at as string}.`
        : g.held[0] === g.held[1]
          ? t`The table holds only one ${w.one}, ${at as string}.`
          : t`The table holds ${w.many} ${spanText(g.held[0], g.held[1], w.unit)}.`;
    if (why === 'no-bias')
      return [
        t`The sheet states no ${w.one}.`,
        ...(holds ? [holds] : [t`The engine sizes a transistor at one ${w.one}.`]),
      ];
    const asks = bySimplification
      ? t`The simplification reads it at a drain voltage equal to its gate voltage.`
      : g.diode
        ? t`A diode connection reads it at a drain voltage equal to its gate voltage.`
        : g.asked !== undefined
          ? justOff(g)
            ? t`The sheet asks for a ${w.one} ${offBy(g)} ${g.asked < (g.held?.[0] ?? 0) ? 'below' : 'above'} it.`
            : // The value itself stands beside the one that the table holds.
              g.held
              ? undefined
              : t`The sheet asks for a ${w.one} of ${quantityText(g.asked, w.unit)}.`
          : undefined;
    return [holds || t`The table holds no sweep of the ${w.one}.`, ...(asks ? [asks] : [])];
  });
}

/** The change that lets a device be sized: the values its line must state, or the table that
 *  holds the values they ask for. */
function gapsFix(gaps: readonly AxisGap[], why: 'no-sweep' | 'no-bias'): Line | Worded {
  if (why === 'no-bias') {
    const names = andLines(gaps.map((g) => [nm(g.axis)]));
    return gaps.length === 1 && gaps[0].axis === 'vds'
      ? t`Give ${names}, or mark the device as diode-connected.`
      : gaps.every((g) => g.axis !== 'vds')
        ? t`Give ${names} a value that the table holds.`
        : t`Give ${names}.`;
  }
  const [only] = gaps;
  if (gaps.length === 1 && justOff(only)) {
    const w = quantityWords(only.axis);
    const held = t`${quantityText(only.held?.[0] ?? 0, w.unit)}`;
    return stepsFix([{ name: t`state the ${w.one} that the table holds`, is: ', ', value: held }]);
  }
  if (gaps.some(({ asked }) => asked === undefined))
    return t`Load a table that holds a sweep of the ${andLines(gaps.map((g) => t`${quantityWords(g.axis).one}`))}.`;
  const isFurther = gaps.every(
    ({ asked = 0, held: [only] = [0] }) => Math.abs(asked) >= Math.abs(only),
  );
  return stepsFix(
    gaps.map((g, k): Step => {
      const symbol = symbolOf({ quantity: g.axis });
      return {
        ...(k ? { after: k === gaps.length - 1 ? ' and' : ',' } : {}),
        name: k ? [symbol] : t`${LOAD_TABLE} ${isFurther ? 'to' : 'that holds'} ${symbol}`,
        is: ' = ',
        value: t`${gapText(g)}`,
        action: 'load',
      };
    }),
  );
}

/** The voltages that a transistor needs and of which its table holds only one other value. */
const singleGaps = ({ why, gaps = [] }: CannotEvaluateData): AxisGap[] =>
  why === 'no-sweep'
    ? gaps.filter((g) => g.asked !== undefined && g.held && g.held[0] === g.held[1] && !justOff(g))
    : [];
const gapName = ({ axis }: AxisGap, ref: ItemRef): Line =>
  t`${symbolOf({ quantity: axis })} of ${partLink(pathTo(ref).join(PATH_SEP))}`;
const gapText = ({ axis, asked = NaN }: AxisGap): string =>
  quantityText(asked, quantityWords(axis).unit);

/** Such a voltage beside the only one in its table: "V_SB of M1 300 mV / 0 V, the only one in its table". */
const gapBrief = (gap: AxisGap, ref: ItemRef): Brief => ({
  name: gapName(gap, ref),
  value: gapText(gap),
  limit: quantityText(gap.held![0], quantityWords(gap.axis).unit),
  limitIs: 'the only one in its table',
  row: { device: pathTo(ref).join(PATH_SEP), name: [symbolOf({ quantity: gap.axis })] },
});

/** The list behind a transistor or a search that is not calculated. Undefined where one sentence says it all. */
function notEvaluatedWhy(d: CannotEvaluateData, ref?: ItemRef): Why | undefined {
  const gaps = ref?.kind === 'transistor' ? singleGaps(d) : [];
  const lines = cannotEvaluateText(d, ref).slice(gaps.length).map(upperFirst);
  const [sentence, ...notes] = lines;
  if (gaps.length)
    return {
      name: gapName(gaps[0], ref!),
      words: 'outside its table',
      sentence,
      rows: gaps.map((gap) => {
        const { value, limit } = gapBrief(gap, ref!);
        return { name: gapName(gap, ref!), words: t`its table holds only ${limit!}`, value };
      }),
      ...(notes.length ? { notes } : {}),
    };
  if (!notes.length) return undefined;
  const isTransistor = ref?.kind === 'transistor';
  return {
    name: isTransistor ? [partLink(pathOfItem(ref))] : ref ? itemName(ref) : [nm(d.name)],
    words: 'not calculated',
    sentence,
    rows: [],
    notes,
  };
}

function cannotEvaluateText(d: CannotEvaluateData, ref?: ItemRef): Line[] {
  const subject: Line = ref ? writtenName(ref) : [nm(d.name)];
  if (ref?.kind === 'transistor') {
    const sized = t`${subject} cannot be sized.`;
    if (d.why === 'no-sweep' || d.why === 'no-bias') {
      const single = singleGaps(d).map((gap) => t`${briefLine(gapBrief(gap, ref))}.`);
      const lines = gapLines(d.gaps ?? gapsNamed(d.name), d.why, subject, d.bySimplification);
      return [...(single.length ? single : [sized]), ...lines];
    }
    if (d.sizing) {
      const { quantity, value, isGiven, flows } = d.sizing;
      const { one: word, unit } = quantityWords(quantity);
      if (flows)
        return [
          t`${subject} cannot be sized, because its current is set to flow from ${wayText(flows)}, and ${nm(voltageOf(flows.from))} is below ${nm(voltageOf(flows.to))}.`,
        ];
      return [
        isGiven
          ? t`${subject} cannot be sized, because its ${word} is ${quantityText(value, unit)}.`
          : Number.isFinite(value)
            ? t`${subject} cannot be sized, because the ${word} its table gives there is not positive.`
            : t`${subject} cannot be sized, because its table gives no ${word} there.`,
      ];
    }
    // A given that gives no number, and why, as for an equation.
    if (d.given) {
      const given: Line = [nm(d.given.quantity)];
      return [
        t`${subject} cannot be sized, because ${given} gives no number.`,
        ...(d.why === 'syntax'
          ? syntaxLines(given, d.syntax)
          : d.why === 'not-defined'
            ? [
                t`${given} reads ${nameWritten(d.name, d.noMeaning)}, and ${notDefinedLine(d.name, d.noMeaning)}.`,
                ...meantSlope([d.name]),
              ]
            : d.why === 'no-column'
              ? [
                  t`The table of ${d.by ? itemName(d.by) : subject} holds no column for ${nm(d.name)}.`,
                ]
              : d.notFinite?.length
                ? [readsNoNumber(given, d.notFinite, d)]
                : d.operation
                  ? [operationLine(given, d.operation)]
                  : []),
      ];
    }
    return [sized];
  }
  // A search whose relation gives no number where it searched, and what gave none there.
  if (d.unevaluable) {
    const m = d.unevaluable.member;
    return [
      ...notCalculableLines(m, m.relation.law, d.unevaluable.at),
      ...setLines({ ...m, set: d.unevaluable.set }, ref),
      ...givenLines(m),
    ];
  }
  // A block that is not evaluated, because a value its parent sets for it gives no number.
  if (d.inputs?.length) {
    // The block, by its path where the item has one, else by the name the data hold.
    const block: Line =
      ref?.kind === 'sheet' && ref.path.length
        ? t`Block ${blockSegment(ref.path)}`
        : d.why === 'not-finite'
          ? t`Block ${nm(d.name)}`
          : t`This block`;
    return [
      t`${block} is not calculated, because ${parentGivesNo(d.inputs)}.`,
      ...(d.why === 'not-defined'
        ? [t`${capitalized(notDefinedLine(d.name, d.noMeaning, 'the parent sheet'))}.`]
        : []),
      ...(d.why === 'syntax'
        ? syntaxLines(t`the expression for ${nm(d.inputs[0])}`, d.syntax)
        : []),
      ...(d.operation
        ? [operationLine(t`the expression for ${nm(d.inputs[0])}`, d.operation)]
        : []),
    ];
  }
  // A range end whose `set` gives no number against the design run.
  if (d.rangeEnd && d.why === 'syntax') {
    if (d.syntax?.refused)
      return [
        t`Range end ${nm(d.rangeEnd.name)} sets ${nm(d.rangeEnd.param)} to ${ex(d.rangeEnd.expression)}.`,
        refusedLine(d.syntax.problem),
      ];
    const why = d.syntax ? syntaxReason(d.syntax.problem) : undefined;
    return [
      t`Range end ${nm(d.rangeEnd.name)} sets ${nm(d.rangeEnd.param)} to ${ex(d.rangeEnd.expression)}, which has a syntax error.`,
      ...(d.syntax?.at !== undefined
        ? [
            atEnd(d.syntax)
              ? t`The error is at the end of the expression.`
              : t`The error is at character ${String(d.syntax.at + 1)}.`,
          ]
        : []),
      ...(why ? [why] : []),
    ];
  }
  if (d.rangeEnd && d.why === 'not-defined')
    return [
      t`Range end ${nm(d.rangeEnd.name)} sets ${nm(d.rangeEnd.param)} to ${ex(d.rangeEnd.expression)}.`,
      capitalized(t`${notDefinedLine(d.name, d.noMeaning)}.`),
    ];
  if (d.rangeEnd)
    return [
      t`At the design point, ${ex(d.rangeEnd.expression)} gives no number.`,
      t`Range end ${nm(d.rangeEnd.name)} sets ${nm(d.rangeEnd.param)} to ${ex(d.rangeEnd.expression)}.`,
    ];
  // A region check: the engine wrote its two sides from the region the device must operate in.
  if (d.region) {
    const device = checkedPart(ref, d.region.device);
    if (d.region.device !== undefined) {
      const why =
        d.region.missing === 'transistor'
          ? t`${device} is not sized`
          : t`its ${QUANTITY_WORDS[d.region.missing]?.one ?? nm(d.region.missing)} gives no number`;
      return [t`The headroom of ${device} is not calculated, because ${why}.`];
    }
    return d.region.missing === 'transistor'
      ? [t`The engine cannot test the region of ${device}, because ${device} is not sized.`]
      : [
          t`The engine cannot test the region of ${device}.`,
          t`${deviceQuantity(d.region.missing)} of ${device} gives no number.`,
          ...(d.region.byDefault ? [defaultRegionLine(device)] : []),
        ];
  }
  // A check that reads a name no entry declares: one sentence for each side that does.
  if (d.sides && (d.sides.lhs || d.sides.rhs))
    return (['lhs', 'rhs'] as const).flatMap((s) => {
      const n = d.sides?.[s];
      return n
        ? [
            t`The ${SIDE_WORD[s]} side of ${subject} reads ${nameWritten(n, d.noMeaning)}, and ${notDefinedLine(n, d.noMeaning)}.`,
            ...meantSlope([n]),
          ]
        : [];
    });
  // A check names the side that does not parse, or that gave no number.
  if (d.why === 'syntax' && d.side && d.side !== 'both')
    return syntaxLines(t`The ${SIDE_WORD[d.side]} side of ${subject}`, d.syntax);
  const head =
    d.side === 'both'
      ? t`neither side of ${subject} gives a number.`
      : d.side
        ? t`The ${SIDE_WORD[d.side]} side of ${subject} gives no number.`
        : t`${subject} gives no number.`;
  switch (d.why) {
    case 'not-defined':
      return [
        ...(ref && ref.name !== d.name
          ? [
              t`${subject} reads ${nameWritten(d.name, d.noMeaning)}, and ${notDefinedLine(d.name, d.noMeaning)}.`,
            ]
          : [head, t`The sheet does not define ${nm(d.name)}.`]),
        ...meantSlope([d.name]),
      ];
    case 'syntax':
      return [
        head,
        ...syntaxLines(
          ref?.kind === 'search' ? t`One side of the relation of ${subject}` : subject,
          d.syntax,
        ),
      ];
    case 'no-column':
      return [
        head,
        d.by
          ? t`The table of ${itemName(d.by)} holds no column for ${nm(d.name)}.`
          : t`The table holds no column for ${nm(d.name)}.`,
      ];
    case 'no-sweep':
      return [head, t`The table holds no sweep of ${nm(d.name)}.`];
    case 'no-bias':
      return [head, t`The sheet gives no value for ${nm(d.name)}.`];
    case 'not-finite':
      if (d.notFinite?.length) return [head, readsNoNumber(subject, d.notFinite, d)];
      return [head, ...(d.operation ? [operationLine(subject, d.operation)] : [])];
  }
}

/** Where the parser stops in an expression, and why, as far as each is known; or why the engine
 *  refuses the expression. */
const syntaxLines = (subject: Line, s: CannotEvaluateData['syntax']): Line[] => {
  if (s && !s.expression.trim()) return [t`${subject} is empty.`];
  if (s?.refused) return [t`${subject} is written as ${ex(s.expression)}.`, refusedLine(s.problem)];
  const why = s ? syntaxReason(s.problem) : undefined;
  return [
    s?.at !== undefined && !atEnd(s)
      ? t`${subject} has a syntax error at character ${String(s.at + 1)} of ${ex(s.expression)}.`
      : s
        ? t`${subject} has a syntax error in ${ex(s.expression)}.`
        : t`${subject} has a syntax error.`,
    ...(s && atEnd(s) ? [t`The error is at the end of the expression.`] : []),
    ...(why ? [why] : []),
  ];
};

/** Why a requirement or an imposed voltage of a sheet file is not read. */
export const wrongText = (
  at: StatementPlace,
  { isLeft, ...syntax }: NonNullable<CannotEvaluateData['syntax']> & { readonly isLeft?: true },
): string => {
  const value = at.list === 'required' ? t`The required value of ${placeLine(at)}` : placeLine(at);
  return syntaxLines(isLeft ? t`A requirement` : value, syntax)
    .map(lineText)
    .join(' ');
};

/** The names an expression reads that have no number themselves, with the end of the table that leaves a
 *  slope of gm without one, or the transistor that has no current. */
const readsNoNumber = (
  subject: Line,
  names: readonly string[],
  { slopeEnd: end, noCurrent, noEnd }: Pick<CannotEvaluateData, 'slopeEnd' | 'noCurrent' | 'noEnd'>,
): Line => {
  const read = t`${subject} reads ${andLines(names.map((n) => nameText(n)))}`;
  if (noEnd)
    return t`${read}. The current of ${partName(noEnd.device)} flows against its drawing, and nothing says if column ${nm(noEnd.name)} belongs to the drain or to the source.`;
  if (noCurrent) {
    const which = noCurrent.device ? t`this transistor` : partName('');
    return noCurrent.isBelowTable
      ? t`${read}, and ${which} is off at a ${quantityWords('vgs').one} below its table.`
      : t`${read}, and ${which} carries no current.`;
  }
  if (!end) return t`${read}, which ${names.length > 1 ? 'give' : 'gives'} no number.`;
  const vgs = quantityWords('vgs').one;
  const at = quantityText(end.vgs, 'V');
  const whose = end.device ? t`its ${vgs} of ${at}` : t`the ${vgs} of ${partName('')}, ${at},`;
  return t`${read}, and ${whose} is too close to the ${end.end === 'high' ? 'end' : 'start'} of table ${nm(end.table)} at ${quantityText(end.at, 'V')}.`;
};

/** The table to load where a device is too close to an end of its own for a slope of gm. */
const slopeEndFix = (d: NonNullable<CannotEvaluateData['slopeEnd']>): Line =>
  t`Load a table of ${partName(d.device)} that holds a ${quantityWords('vgs').one} ${d.end === 'high' ? 'above' : 'below'} ${quantityText(d.at, 'V')}.`;

/** What to change where an operation gives no number: the name it fails on, or what reads it. */
const operationFix = (subject: Line, o: NoNumber): Line =>
  isName(o.part) ? t`Change ${nameText(o.part)} or ${subject}.` : t`Change ${subject}.`;

/** The operation inside an expression that gives no number (NoNumber). */
function operationLine(subject: Line, o: NoNumber): Line {
  const part = isName(o.part) ? nameText(o.part) : [ex(o.part)];
  switch (o.kind) {
    case 'zero-divisor':
      return Number(o.part) === 0
        ? t`${subject} divides by zero.`
        : t`${subject} divides by ${part}, which is zero.`;
    case 'negative-root':
      return t`${subject} takes the square root of ${part}, which is negative.`;
    case 'log':
      return t`${subject} takes the logarithm of ${part}, which is not above zero.`;
    case 'power':
      return t`${subject} raises ${part}, which is negative, to a power that is not a whole number.`;
    case 'part':
      return t`In ${subject}, ${part} gives no number.`;
  }
}

// A value outside the table of a transistor

/** Whether a read lies below its table. */
const isBelow = ({ asked, held }: OutsideTable): boolean => asked < held[0];
/** The end of the table nearer to the point a read asks for. */
const nearEnd = (d: OutsideTable): number => d.held[isBelow(d) ? 0 : 1];

/** Whether a voltage lies on the other side of 0 V than the table. */
const isPastZero = (d: OutsideTable): boolean => d.asked * (d.held[0] + d.held[1]) < 0;

/** The point a read asks for and that end, with the digits that keep them apart. */
const askedPair = (d: OutsideTable): [asked: string, end: string] =>
  pairText(d.asked, nearEnd(d), quantityWords(d.quantity.toLowerCase()).unit);
const nearEndText = (d: OutsideTable): string =>
  quantityText(nearEnd(d), quantityWords(d.quantity.toLowerCase()).unit);
const symbolOf = ({ quantity }: Pick<OutsideTable, 'quantity'>): Segment => {
  const { symbol } = quantityWords(quantity.toLowerCase());
  return symbol ? sym(symbol) : nm(quantity);
};
/** Which end of its table a read lies past. */
const beyondEnd = (d: OutsideTable, above = 'above'): string =>
  `${isBelow(d) ? 'below' : above} ${nearEndText(d)}`;

/** The names that lead to a transistor from the list that `ref` is read in; none for any other item. */
const pathTo = (ref?: ItemRef): readonly string[] =>
  ref?.kind === 'transistor' ? [...ref.path, ref.name] : [];
/** A transistor that is read beyond its table: by its item where the item is its own, else by the path in the
 *  record. */
const deviceOutside = ({ device }: OutsideTable, ref?: ItemRef): string =>
  pathTo(ref).join(PATH_SEP) || device;
/** What it is read at, by its name: "V_DS of M1". */
const outsideName = (d: OutsideTable, ref?: ItemRef): Line =>
  t`${symbolOf(d)} of ${partLink(deviceOutside(d, ref))}`;

/** Such a value beside the end of the table: "gm/ID of in 36 / 28.8, the end of its table at L = 500 nm".
 *  Undefined where the drawing is what is wrong, and where the table has values on both sides. */
function outsideBrief(d: OutsideTableData, ref?: ItemRef): Brief | undefined {
  if ((d.flows && !d.isExchanged) || (d.asked >= d.held[0] && d.asked <= d.held[1]))
    return undefined;
  const [value, limit] = askedPair(d);
  const isAtPoint = d.gmId && d.quantity !== 'gm_id';
  const end = isAtPoint
    ? `the ${isBelow(d) ? 'least' : 'most'} in its table`
    : `the ${isAtStart(d) ? 'start' : 'end'} of its table`;
  const beside = isAtPoint && d.beside !== undefined && t`this ${symbolOf({ quantity: d.beside })}`;
  return {
    name: outsideName(d, ref),
    value,
    limit,
    limitIs: end,
    ...(d.L === undefined
      ? {}
      : {
          at: [{ name: [sym('L')], value: quantityText(d.L, 'm'), ...(beside ? { beside } : {}) }],
        }),
    row: { device: deviceOutside(d, ref), name: [symbolOf(d)] },
  };
}

/** The same where only the end of the table is known, because the value was searched for: "V_DS of in over 1.8 V, the
 *  end of its table". */
const pastEndBrief = (d: OutsideTable): Brief => ({
  name: outsideName(d),
  value: beyondEnd(d, 'over'),
  limitIs: `the ${isAtStart(d) ? 'start' : 'end'} of its table`,
  row: { device: d.device, name: [symbolOf(d)] },
});

/** That a transistor is read beyond its table, in a sentence: "V_DS of M1 is 2 V, and its table ends at 1.8 V". Where a
 *  search stops at the end (`at`, the value that it stopped at), it is "below 0 V, and its table starts there". */
function pastTableEnd(d: OutsideTableData, ref?: ItemRef, at?: string): Line {
  const what = t`${outsideName(d, ref)} is`;
  const ends = isAtStart(d) ? 'starts' : 'ends';
  const [asked, near] = askedPair(d);
  if (at === undefined) return t`${what} ${asked}, and its table ${ends} at ${near}`;
  const end = nearEndText(d);
  return at === end
    ? t`${what} past the ${isAtStart(d) ? 'start' : 'end'} of its table`
    : t`${what} ${beyondEnd(d)}, and its table ${ends} there`;
}

/** The sentence about a transistor that is read beyond its table. */
function outsideSentence(d: OutsideTableData, ref?: ItemRef): Line {
  if (d.flows) {
    const { from, to } = d.flows;
    return d.isExchanged
      ? t`With the current from node ${nm(from)} to node ${nm(to)}, ${pastTableEnd(d, ref)}.`
      : t`${outsideName(d, ref)} is ${askedPair(d)[0]}, so the current flows from node ${nm(from)} to node ${nm(to)}.`;
  }
  return d.L === undefined ? t`${pastTableEnd(d, ref)}.` : reachText(d, d.L);
}

/** What the table reaches at a length. Where the size of the transistor or the shape of the curve matters, it is the
 *  end that the value lies past, with its gm/ID. */
function reachText({ asked, held, quantity, gmId, beside }: OutsideTableData, L: number): Line {
  const { unit } = quantityWords(quantity);
  const at = quantityText(L, 'm');
  const end = asked < held[0] ? 0 : 1;
  if (!gmId || quantity === 'gm_id' || (asked >= held[0] && asked <= held[1]))
    return t`The table has ${toText(...held, unit)} at L = ${at}.`;
  const { one, symbol = one } = quantityWords(beside ?? '');
  const where = beside === undefined ? '' : ` and this ${symbol}`;
  const most = t`${end ? 'at most' : 'at least'} ${quantityText(held[end], unit)}`;
  return t`At L = ${at}${where} the table has ${most}, at gm/ID ${quantityText(gmId[end])}.`;
}

/** A part read beyond its table: its values, or in sentences where it has none. */
function outsideTableText(d: OutsideTableData, ref?: ItemRef): Line[] {
  const brief = outsideBrief(d, ref);
  if (d.flows && !d.isExchanged)
    return [outsideSentence(d, ref), t`The sheet draws it the other way.`];
  if (!brief) return [t`${outsideName(d, ref)} is ${askedPair(d)[0]}.`, outsideSentence(d, ref)];
  return [
    t`${briefLine(brief)}.`,
    ...(d.flows
      ? [t`The current flows from node ${nm(d.flows.from)} to node ${nm(d.flows.to)}.`]
      : []),
  ];
}

/** The list behind it: the nodes that give the voltage, and what the table holds. */
function outsideWhy(d: OutsideTableData, ref?: ItemRef): Why | undefined {
  if (!outsideBrief(d, ref)) return undefined;
  const given = (d.between ?? []).filter(({ node }) => node !== GROUND);
  const voltage = ({ node }: NodeAt): string => (node === GROUND ? '' : voltageOf(withDots(node)));
  const [high, low] = (d.between ?? []).map(voltage);
  return {
    name: outsideName(d, ref),
    words: 'outside its table',
    sentence: outsideSentence(d, ref),
    ...(given.length
      ? {
          equation: [
            `${deviceOutside(d, ref)}.${d.quantity}`,
            high && low ? `${high} - ${low}` : high || `-${low}`,
          ] as const,
        }
      : {}),
    rows: [
      ...given.flatMap((x) =>
        x.volts === undefined ? [] : [{ name: [nm(voltage(x))], value: numberText(x.volts, 'V') }],
      ),
      ...outsideRows([d, ...(d.also ?? [])], ref),
    ],
  };
}

/** Each value beyond a table, with the end of that table. `isSearched` says that a search goes as far as the value. */
const outsideRows = (
  reads: readonly (OutsideTable & Pick<OutsideTableData, 'L'>)[],
  ref?: ItemRef,
  isSearched = false,
): WhyRow[] =>
  reads.map((d) => {
    const { unit } = quantityWords(d.quantity);
    const value = numberText(d.asked, unit);
    return {
      name: outsideName(d, ref),
      words:
        d.L === undefined
          ? t`its table ${isAtStart(d) ? 'starts' : 'ends'} at ${nearEndText(d)}`
          : t`at L = ${quantityText(d.L, 'm')}, its table has ${toText(...d.held, unit)}`,
      value: isSearched ? `${isBelow(d) ? 'down' : 'up'} to ${value}` : value,
    };
  });

/** What removes the reads past the end of a table that stop a search. Another table helps only where each of them is a
 *  voltage. For any other quantity, it is the typed value that sets it. `needs` is what the new table has to hold. */
function pastTableFix(
  reads: readonly SetOutside[],
  needs: readonly OutsideTable[] = reads,
  isWider = false,
): Line | Worded | undefined {
  const other = reads.find((d) => !isVoltage(d));
  return other
    ? outsideFix(other, transistorRef(other.device))
    : furtherTableFix(reads.find(needsOtherBody) ?? reads[0], needs, isWider);
}

/** Whether a wider transistor makes a search end inside its table: its W is typed, and its V_GS follows from its
 *  current. */
const isWiderBetter = (helps: readonly Helps[] = [], { device }: OutsideTable): boolean =>
  helps.some((h) => 'part' in h && h.way === 'raise' && h.quantity === 'W' && h.part === device);

/** What makes a table hold what a search or a set of voltages asks for past its end `out`. `needs` is what is read at
 *  the end of the searched range. `isWider` says that a wider transistor needs no such table. */
function furtherTableFix(
  out: OutsideTable,
  needs: readonly OutsideTable[] = [],
  isWider = false,
): Worded {
  if (needsOtherBody(out)) return otherBodyFix(out.device, tableTo(out, []));
  // A table holds the voltages down to 0 V, and none on the other side.
  const within = needs
    .filter(isVoltage)
    .map((x) => (isPastZero(x) ? { ...x, asked: 0 } : x))
    .filter(({ asked, held }) => asked < held[0] || asked > held[1]);
  const load = tableTo(out, within);
  // At the same current, a wider transistor needs a smaller V_GS.
  return isWider && out.quantity === 'vgs' && !isBelow(out)
    ? stepsFix([{ value: t`make ${partLink(out.device)} wider` }, ...orElse(load)])
    : stepsFix(load);
}

const LOAD_TABLE = 'load a table';

/** Such steps after another one. */
const orElse = ([first, ...more]: readonly Step[]): Step[] => [
  { ...first, after: ', or' },
  ...more,
];

/** To load a table that holds each of the voltages `needs`, the farthest one of each table and quantity. Without them,
 *  it is one that goes past the end that `out` is beyond. */
function tableTo(out: OutsideTable, needs: readonly OutsideTable[]): Step[] {
  if (!needs.length)
    return [
      {
        name: t`${LOAD_TABLE} that goes ${isBelow(out) ? 'below' : 'over'} ${symbolOf(out)}`,
        is: ' = ',
        value: t`${nearEndText(out)}`,
        action: 'load',
      },
    ];
  const [first, ...more] = farthestSteps(needs);
  return [
    { ...first, name: t`${LOAD_TABLE} to ${first.name ?? []}`, action: 'load' },
    ...more.map((x) => ({ ...x, action: 'load' as const })),
  ];
}

/** The farthest one of `reads` for each table and quantity: "V_DS = 1.98 V and V_GS = 1.9 V". */
function farthestSteps(reads: readonly OutsideTable[]): Step[] {
  const groups = new Map<string, OutsideTable[]>();
  for (const x of reads) {
    const id = [x.quantity, ...x.held, isBelow(x)].join();
    groups.set(id, [...(groups.get(id) ?? []), x]);
  }
  const all = [...groups.values()].map((of) => ({
    farthest: of.reduce((a, b) => (outsideBy(b) > outsideBy(a) ? b : a)),
    devices: [...new Set(of.map(({ device }) => device))],
  }));
  const isOne = all.every(({ devices }) => devices.join() === all[0].devices.join());
  return all.map(({ farthest, devices }, k) => ({
    ...(k ? { after: k === all.length - 1 ? (' and' as const) : (',' as const) } : {}),
    name: [symbolOf(farthest)],
    is: ' = ',
    value: t`${askedPair(farthest)[0]}${isOne ? '' : t` for ${andLines(devices.map((x) => [partLink(x)]))}`}`,
  }));
}

/** A part read beyond its table: to change the typed value that sets the reading, or to load a table that holds the
 *  point. */
function outsideFix(d: OutsideTableData, ref?: ItemRef): Line | Worded | undefined {
  const meant = meantFix(d, pathTo(ref));
  if (meant) return meant;
  if (d.flows && !d.isExchanged) return swapFix(transistorOf(ref), d.flows);
  const setter = setterText(d, pathTo(ref));
  if (isVoltage(d)) {
    const also = (d.also ?? []).filter(isVoltage);
    const load = also.length ? tableTo(d, [d, ...also]) : [tableForThis(d)];
    if (needsOtherBody(d)) return otherBodyFix(deviceOutside(d, ref), load);
    // No table holds a V_DS on the other side of 0 V.
    if (d.quantity !== 'vds' || !isPastZero(d))
      return stepsFix(setter ? [{ name: t`change`, value: setter }, ...orElse(load)] : load);
    const nodes = (d.between ?? []).filter(({ node }) => node !== GROUND);
    const by = setter ? [setter] : nodes.map(({ node }) => [nm(voltageOf(withDots(node)))]);
    return by.length ? stepsFix([{ name: t`change`, value: orLines(by) }]) : undefined;
  }
  const change: Step = {
    name: t`${isBelow(d) ? 'raise' : 'lower'}`,
    value: outsideName(d, ref),
  };
  if (d.quantity === 'l') return stepsFix([change, ...orElse([tableForThis(d)])]);
  return setter && stepsFix([change]);
}

/** To load a table that holds this one value, which stands in the finding. */
const tableForThis = (d: OutsideTableData): Step => ({
  value: t`${LOAD_TABLE}`,
  said: t`${LOAD_TABLE} to ${symbolOf(d)} = ${askedPair(d)[0]}`,
  action: 'load',
});

/** The V_DS, V_SB or V_GS of a transistor, which a table sweeps. */
const isVoltage = ({ quantity }: OutsideTable): boolean =>
  quantity === 'vgs' || (BIAS_AXES as readonly string[]).includes(quantity);
const otherBodyFix = (device: string, load: readonly Step[]): Worded =>
  stepsFix([
    { name: t`connect the body of ${partLink(device)} to`, value: t`another node` },
    ...orElse(load),
  ]);

/** What sets a reading that the designer typed. */
const setterText = (d: OutsideTableData, path: readonly string[]): Line | undefined => {
  if (!d.setBy) return undefined;
  return path.length < (d.setAbove ?? 0)
    ? t`${nm(d.setBy)} in a parent sheet`
    : inBlock(d.setBy, path.slice(0, path.length - (d.setAbove ?? 0)));
};

/** What to change where the designer typed a length without its prefix (meantLength). */
function meantFix(d: OutsideTableData, path: readonly string[]): Worded | undefined {
  const meant = d.setBy && d.quantity === 'l' ? meantLength(d.asked, d.held) : undefined;
  return (
    meant &&
    stepsFix([{ name: t`change ${setterText(d, path) ?? []} to`, value: t`${meant.text}` }])
  );
}

/** What a check requires, by its operator; an operator no entry lists is quoted as written. */
const requires = (op: string): Line =>
  op in REQUIRES ? t`${REQUIRES[op as CheckOp]}` : t`a value related by ${ex(op)} to`;

const REQUIRES: Record<CheckOp, string> = {
  '>=': 'at least',
  '<=': 'at most',
  '==': 'a value equal to',
};

/** A failed check's margin: a signed percentage of its limit, or, for a limit of zero, of which
 *  no percentage can be taken, the margin itself in the check's unit. */
/** The margin as a percentage of the limit; none against a limit of zero, where it would only
 *  repeat the value the line before gives. */
function marginLine(d: FailsData): Line[] {
  const { tableError } = d;
  if (tableError && isBorderline(d)) return [withinLine({ ...d, limit: d.rhs, tableError })];
  return Math.abs(d.rhs) > 0 ? [t`The margin is ${checkMarginText(d)}.`] : [];
}

/** A margin that is smaller than its table error, and that error. */
function withinLine({
  tableError,
  ...of
}: Omit<Parameters<typeof withinTexts>[0], 'error'> & { readonly tableError: MarginError }): Line {
  const { margin, error } = withinTexts({ ...of, error: tableError });
  const isPart = tableError.gaps?.some((g) => g.why === 'no-result');
  return t`The margin is ${margin}, and its table error is ${isPart ? 'at least ' : ''}${error}.`;
}

/** Whether a requirement that fails misses by less than the error of the table. */
const isBorderline = (data: FailsData): boolean => isWithinTableError({ kind: 'fails', data });

/** What an item that misses is called: a requirement, or a typed value that does not hold at another operating point. */
const missName = (f: FailedAt): Line =>
  isTypedMiss(f) ? t`the typed ${typedName(f)}` : itemName(f);

/** Whether a miss is that of a typed value (statementsMissed). */
export const isTypedMiss = ({ kind }: ItemRef): boolean => kind === 'value';

/** The name of a typed value: `gm/ID of M1`, `drain current of M1` or `V(out)`. */
export function typedName({ path, name }: ItemRef): Line {
  const sheet = path.map((p) => p + PATH_SEP).join('');
  const { what, of } = placeWords({ sheet, list: 'required', name });
  return of === undefined ? [nm(what)] : t`${QUANTITY_WORDS[what]?.one ?? nm(what)} of ${nm(of)}`;
}

/** That a requirement fails, or that it misses by less than the error of the table. */
const failsClause = (d: FailsData): string =>
  isBorderline(d) ? 'misses by less than the error of the table' : 'fails';

/** A value that says where a finding was read. */
export interface Place {
  readonly name: Line;
  readonly value: string;
  /** Another quantity that is the same there, such as `this W`. */
  readonly beside?: Line;
}

/** Such places as a line has them: `V(tail) = 0 V`. */
export const placesLine = (places: readonly Place[]): Line =>
  places.flatMap(({ name, value, beside }, k) => [
    ...(k ? t`, ` : []),
    ...t`${name} = ${value}${beside ? t` and ${beside}` : ''}`,
  ]);

/** A finding as values, for a reader that shows it in one line (briefLine) or as fields (fieldsOf): what has the value,
 *  the value, its limit and the difference of the two. */
export interface Brief {
  readonly name: Line;
  /** The value, or in a few words that there is none, such as `carries no current`. */
  readonly value: string;
  readonly limit?: string;
  /** What the limit is, such as `the lowest it can take`. Absent where the name of the finding says it. */
  readonly limitIs?: string;
  /** The words above the limit where it stands in a field, such as `current out of it`. Absent where they are those of
   *  `limitIs`, and where the finding needs the limit. */
  readonly limitName?: string;
  /** For a requirement: its sign, such as `≥`, and whether it only advises. */
  readonly required?: { readonly sign: string; readonly isAdvisory: boolean };
  /** Absent for a typed value, which can be off to both sides, and against a limit of zero, of which no
   *  percentage can be taken. */
  readonly difference?: string | undefined;
  /** The error of the tables, where the value misses its limit by less than it. */
  readonly error?: string;
  /** Where the value was read, such as `V(tail) = 0 V`. */
  readonly at?: readonly Place[];
  /** The part of a searched range that needs such a value, such as `V(out) below 1.08 V`. A bar of that range says it
   *  too. */
  readonly with?: Place;
  /** For a value of a transistor or of a block: the path of the transistor or of the value, and the name for its row. */
  readonly row?: { readonly device: string; readonly name: Line };
}

/** The values of a finding that has a value and a limit, and undefined for any other one. `side` writes the value
 *  and the limit of a requirement, because a reader can have a display unit for it. */
export function briefOf(
  c: Finding,
  ref: ItemRef,
  side?: (v: number, of: 'value' | 'limit') => string,
): Brief | undefined {
  if (isNotFound(c)) return searchBrief(c);
  if (c.kind === 'outside-table') return outsideBrief(c.data, ref);
  if (c.kind === 'outside-range') return rangeBrief(c.data, ref);
  if (c.kind === 'cannot-evaluate') {
    const { unevaluable: of } = c.data;
    const [gap] = of || ref.kind !== 'transistor' ? [] : singleGaps(c.data);
    return of ? stopOutside(of.member, of.at) : gap && gapBrief(gap, ref);
  }
  if (c.kind === 'no-point') {
    const { outside, unreached, closest } = c.data;
    if (outside) return pastEndBrief(outside);
    return unreached ? outsideBrief(unreached) : closest && closestBrief(closest, isNear(c.data));
  }
  if (c.kind === 'impossible' && c.data.why === 'wiring') return beyondBrief(c.data, ref);
  if (c.kind !== 'fails') return undefined;
  const d = c.data;
  const across = d.currentSource && acrossBrief(d, d.currentSource, ref);
  if (across) return across;
  if (d.needsLoadAt !== undefined) return { name: idleName(ref), value: 'carries no current' };
  if (isTypedMiss(ref)) {
    const { value, typed } = typedTexts(d);
    return {
      name: typedName(ref),
      value,
      limit: typed,
      limitIs: 'the typed value',
      limitName: 'typed',
    };
  }
  const written = side ?? ((v: number): string => quantityText(v, d.unit));
  return {
    name: itemName(ref),
    value: written(d.lhs, 'value'),
    limit: written(d.rhs, 'limit'),
    difference: differenceText(d),
    required: { sign: SIGNS[d.text.op], isAdvisory: !d.hard },
    ...(d.at ? { at: [placeBeside(d.at)] } : {}),
  };
}

/** The sign of a requirement as a reader sees it. */
export const SIGNS: Readonly<Record<CheckOp, string>> = { '>=': '≥', '<=': '≤', '==': '=' };

/** Such values as one line of text: "GBW 8.484 MHz / 100 MHz −92 %". No line break parts the numbers. */
export const briefLine = (b: Brief): Line => {
  const { name, value, limit, limitIs, difference, error, at } = b;
  const against = [
    limit && `/${UNIT_SPACE}${limit}`,
    limit && difference,
    error && `±${UNIT_SPACE}${error}`,
  ]
    .map((part) => (part ? `${UNIT_SPACE}${part}` : ''))
    .join('');
  const of = limitIs ? `, ${limitIs}` : '';
  const part = b.with && t`, with ${b.with.name} ${b.with.value}`;
  return t`${name} ${value}${against}${of}${at?.length ? t` at ${placesLine(at)}` : []}${part ?? []}`;
};

/** Why a device whose sheet states no region has a region check at all. */
const defaultRegionLine = (part: Line): Line =>
  t`The sheet states no region for ${part}, so the tool requires saturation.`;

/** How a sheet asks for something other than the default region requirement. */
const defaultRegionFix = (part: Line): Line =>
  t`Set ${nm('region')} of ${part} to triode or none if the design does not need saturation.`;

/** Whether a finding is about a region requirement that the sheet does not state. */
export const isDefaultRegion = (c: Cause): boolean =>
  c.kind === 'fails'
    ? c.data.regionByDefault === true
    : c.kind === 'cannot-evaluate' && c.data.region?.byDefault === true;

/** Where the region check `ref` comes from on a device whose sheet states no region, and what
 *  changes it: for a reader that shows the check apart from its full text. `cause` is what is
 *  wrong with the check, where something is. */
export const defaultRegionText = (ref: ItemRef, cause?: Cause): readonly Line[] => {
  const part = checkedPart(ref);
  return [defaultRegionLine(part), (cause && fixOf(cause, ref)) ?? defaultRegionFix(part)];
};

/** The transistor that a check tests: `device` in the sheet that holds the check, or the one whose own
 *  check it is. */
const checkedPart = (ref: Pick<ItemRef, 'path'> | undefined, device?: string): Line => {
  const path = [...(ref?.path ?? []), ...(device ? [device] : [])];
  return path.length ? partName(path.join(PATH_SEP)) : t`the transistor`;
};

/** The transistor that a region check tests, by its name alone. */
const idleName = (ref: ItemRef | undefined): Line =>
  ref?.path.length ? [nm(ref.path.join(PATH_SEP))] : t`the transistor`;

/** The value beside which a requirement was judged, where its design has no operating point (FailsData.at). */
export function judgedLines(d: FailsData, ref?: ItemRef): Line[] {
  const what = d.region ? t`The region check of ${checkedPart(ref)}` : ref ? itemName(ref) : t`It`;
  return d.at ? [t`${what} is calculated at ${besideText(d.at)}.`] : [];
}

const failsText = (d: FailsData, ref?: ItemRef): Line[] => [
  ...failedLines(d, ref),
  ...judgedLines(d, ref),
];

function failedLines(d: FailsData, ref?: ItemRef): Line[] {
  // The check of a region requirement: its sides are the engine's, from the region, so the text
  // names the part it tests. A sheet's own check of the same name has no region here, and reads as
  // any other check does.
  if (d.region) {
    const part = checkedPart(ref);
    if (d.needsLoadAt !== undefined) return [t`${idleName(ref)} carries no current.`];
    return [
      t`The region check of ${part} ${failsClause(d)}.`,
      t`The drain-source voltage of ${part} is ${quantityText(d.lhs, d.unit)}, and ${d.region === 'triode' ? 'the triode region' : 'saturation'} needs ${requires(d.text.op)} ${quantityText(d.rhs, d.unit)}.`,
      ...marginLine(d),
      ...(d.regionByDefault ? [defaultRegionLine(part)] : []),
    ];
  }
  if (d.minWidth) {
    return [
      t`${upperFirst(checkedPart(ref))} is too narrow to be drawn.`,
      t`It is ${quantityText(d.lhs, d.unit)} wide, and the smallest width of its table is ${quantityText(d.rhs, d.unit)}.`,
      ...marginLine(d),
    ];
  }
  // Two headrooms that round to the same number of millivolts are written with more digits.
  if (d.transistor !== undefined) {
    const [here, least] = [millivoltText(d.lhs), millivoltText(d.rhs)];
    const text = here === least ? apartText(d.lhs, d.rhs, 'V') : here;
    return [
      t`The headroom of ${checkedPart(ref, d.transistor)} is ${text}, and it must be ${requires(d.text.op)} ${least}.`,
      ...(isBorderline(d) ? marginLine(d) : []),
    ];
  }
  if (d.currentSource) {
    const { range, nodes = [], name, current, turns } = d.currentSource;
    const across = acrossBrief(d, d.currentSource, ref);
    if (across)
      return [
        capitalized(t`${briefLine(across)}.`),
        ...(current === undefined
          ? []
          : [t`Its current is ${quantityText(current, 'A')}, so it flows the other way.`]),
        ...needsLines(nodes, ref),
      ];
    const error = d.tableError?.error ?? 0;
    if (!range)
      return [
        t`${sourceName(name, ref)} would need less than 0 V across it.`,
        ...needsLines(nodes, ref),
        t`The current of ${nm(name, ref)} is ${quantityText(current ?? 0, 'A', 3)}, and the error of the tables there is up to ${quantityText(turns ?? 0, 'A', 3)}.`,
        t`So the current can flow in either direction.`,
      ];
    const node = nameIn(range.node, ref);
    const gates = nodes.filter((from) => from.gates.length);
    return [
      canTakeLine({ ...range, node }, t`${nm(nodeVoltageName(node))}`),
      ...needsLines(gates, ref),
      ...(isBorderline(d)
        ? [missLine(quantityText(-d.margin, 'V', 2), quantityText(error, 'V', 2))]
        : []),
    ];
  }
  const check: Line = ref ? itemName(ref) : t`the check`;
  const left = isName(d.text.lhs) ? nameText(d.text.lhs) : t`the left side of ${check}`;
  return [
    t`${check} ${failsClause(d)}.`,
    t`${left} is ${quantityText(d.lhs, d.unit)}, and ${check} requires ${requires(d.text.op)} ${quantityText(d.rhs, d.unit)}.`,
    ...marginLine(d),
  ];
}

/** A current source, with the block that it is in. */
const sourceName = (name: string, ref?: ItemRef): Line =>
  t`The source ${nm(name, ref)}${ref?.path.length ? t` in block ${blockSegment(ref.path)}` : t``}`;

/** The voltage across a current source beside the 0 V that it needs. There are no such values where the current can
 *  turn round, or where the source stands for a part outside the circuit. */
function acrossBrief(d: FailsData, source: SourceRead, ref?: ItemRef): Brief | undefined {
  if (source.range || (source.turns !== undefined && isBorderline(d))) return undefined;
  const [value, limit] = pairText(d.lhs, d.rhs, 'V');
  const { tableError } = d;
  return {
    name: acrossName(source, ref),
    value,
    limit,
    limitIs: 'the lowest it can take',
    ...(d.at ? { at: [placeBeside(d.at)] } : {}),
    ...(tableError && isBorderline(d) ? { error: quantityText(tableError.error, 'V', 2) } : {}),
  };
}
const acrossName = ({ name }: SourceRead, ref?: ItemRef): Line =>
  t`voltage across ${nm(nameIn(name, ref), ref)}`;

/** The numbers behind such a voltage. */
function acrossWhy(d: FailsData, source: SourceRead, ref?: ItemRef): Why {
  const { nodes = [], current } = source;
  const set = nodes.filter(({ node, gates }) => node !== GROUND || gates.length);
  return {
    name: acrossName(source, ref),
    words: 'too low',
    sentence: t`${sourceName(source.name, ref)} needs at least 0 V across it.`,
    rows: [
      ...set.flatMap((from) =>
        from.gates.length
          ? gateRows(from, ref)
          : [{ name: [nm(voltageOf(nameIn(from.node, ref)))], value: numberText(from.volts, 'V') }],
      ),
      ...(current === undefined
        ? []
        : [
            {
              name: t`current of ${nm(nameIn(source.name, ref), ref)}`,
              value: numberText(current, 'A'),
            },
          ]),
      { name: acrossName(source, ref), value: numberText(d.lhs, 'V') },
    ],
  };
}

/** What sets the voltages of some nodes: "M1 needs a V_GS of 0.668 V and node vdd is at 1 V." */
function needsLines(nodes: readonly VoltageFrom[], ref?: ItemRef): Line[] {
  const needs = nodes.flatMap(({ gates }) =>
    gates.map(
      (g) => t`${gateOf(g.part, nodes, ref)} needs a ${sym('V_GS')} of ${quantityText(g.vgs, 'V')}`,
    ),
  );
  const at = new Map(nodes.map(({ node, volts }) => [node, volts]));
  at.delete(GROUND);
  const known = [...at].map(
    ([node, v]) => t`node ${nm(nameIn(node, ref))} is at ${quantityText(v, 'V')}`,
  );
  const all = [...needs, ...known];
  return all.length ? [t`${capitalized(andLines(all))}.`] : [];
}

/** What lets a current flow that the sheet draws the other way: the other drawing of its transistor, or its mark. */
const swapFix = (transistor: Segment, flows: AgainstPath | undefined): Line =>
  t`Swap the drain and the source of ${transistor}${flows?.isOneWay ? '' : ', or mark it as conducting both ways'}.`;

/** What lets the currents of some transistors flow either way: their mark, or the other drawing of one that can't
 *  have it. */
function bothWaysText(turned: readonly TurnedDevice[]): Line {
  const namesOf = (isOneWay: boolean): Line[] => {
    const of = turned.filter(({ flows }) => !!flows?.isOneWay === isOneWay);
    return [...new Set(of.map(({ device }) => device))].map((x) => [nm(x)]);
  };
  const [marked, swapped] = [namesOf(false), namesOf(true)];
  return andLines([
    ...(marked.length ? [t`mark ${andLines(marked)} as conducting both ways`] : []),
    ...swapped.map((name) => t`swap the drain and the source of ${name}`),
  ]);
}

/** What lets the currents of some transistors turn round. */
const turnFix = (turned: readonly TurnedDevice[]): Line =>
  t`If ${new Set(turned.map(({ device }) => device)).size > 1 ? 'their currents' : 'its current'} can turn round, ${bothWaysText(turned)}.`;

/** The way that a current flows, in the names of the nodes: "out to in". */
const wayText = ({ from, to }: CurrentPath): Line => t`${nm(from)} to ${nm(to)}`;

/** That the current of a transistor flows against the way that the sheet draws it, or may do so. `current` is the
 *  current as the text names it. */
export const againstText = (
  flows: CurrentPath,
  isKnown: boolean,
  current: Line = t`Its current`,
): Line =>
  isKnown
    ? t`${current} flows from ${wayText(flows)}, and the sheet draws it the other way.`
    : t`${current} may also flow from ${wayText(flows)}, and that was not tried.`;

/** Where the current of a transistor turns round inside an operating range. `current` is the current as the text names
 *  it. */
export function turnText({ flows, turns }: CurrentTurn, current: Line = t`Its current`): Line {
  const is = ({ param, unit }: OutsideValue, value: number): Line =>
    t`${nm(param)}${UNIT_SPACE}=${UNIT_SPACE}${withMinus(formatQuantity(value, unit))}`;
  if ('with' in turns) {
    const at = turns.with.flatMap((x, i) => [...(i ? t`, ` : []), ...is(x, x.value)]);
    return t`${current} flows from ${wayText(flows)} at ${at}.`;
  }
  return 'at' in turns
    ? t`${current} turns round at ${is(turns, turns.at)}.`
    : t`${current} turns round between ${is(turns, turns.between[0])} and ${withMinus(formatQuantity(turns.between[1], turns.unit))}.`;
}

/** Why an end of an operating range has no design, where the currents of some transistors turn round on the way to
 *  it: that first, then where each one turns. */
function turnsText(turns: readonly CurrentTurn[]): Line[] {
  return [
    t`The ${turnRound(turns)}.`,
    ...turns.map((turn) => turnText(turn, t`The current of ${nm(turn.device)}`)),
  ];
}
const turnRound = (turns: readonly CurrentTurn[]): Line => {
  const many = turns.length > 1;
  const names = andLines(turns.map(({ device }): Line => [nm(device)]));
  return t`${many ? 'currents' : 'current'} of ${names} ${many ? 'turn' : 'turns'} round`;
};

/** The changes that make a miss smaller, in one sentence: "Raise V(vinp) or gm/ID of in." Where none is known, a
 *  simulation of a transistor between two stored lengths can say more than the tables. */
function changeFix(helps: readonly Helps[] = [], source?: ErrorSource): Worded | undefined {
  if (!helps.length) return hintOf(source);
  const each = helps.map((h) => ({
    way: h.way,
    what:
      'node' in h
        ? [nm(voltageOf(h.node))]
        : t`${sym(quantityWords(h.quantity).symbol ?? h.quantity)} of ${partLink(h.first ?? h.part)}`,
  }));
  const names = each.map(({ what }) => lineText(what));
  const ways = (['raise', 'lower'] as const).flatMap((way): Step[] => {
    const of = each.filter((e, k) => e.way === way && names.indexOf(names[k]) === k);
    return of.length ? [{ name: t`${way}`, value: orLines(of.map(({ what }) => what)) }] : [];
  });
  return stepsFix(ways.map((way, k) => (k ? { ...way, after: ' or' } : way)));
}
const orLines = (of: readonly Line[]): Line => of.reduce((a, b) => t`${a} or ${b}`);

/** The same for typed quantities of the block that `ref` is about, where a larger value of each makes a V_GS smaller. */
const raiseFix = (takes: SourceRead['takes'] = [], source?: ErrorSource, ref?: ItemRef) =>
  changeFix(
    takes.map(({ part, first, ...of }) => ({
      way: 'raise',
      part: nameIn(part, ref),
      ...(first === undefined ? {} : { first }),
      ...of,
    })),
    source,
  );

/** A name in the block that `ref` is about, with the path of that block before it. */
const nameIn = (name: string, ref?: ItemRef): string => [...(ref?.path ?? []), name].join(PATH_SEP);

/** A transistor of the sheet that `ref` is about, told apart from a node of the same name. */
function gateOf(part: string, nodes: readonly VoltageFrom[], ref?: ItemRef): Line {
  const name = nameIn(part, ref);
  return nodes.some(({ node }) => node === part) ? partName(name) : t`${nm(name)}`;
}

/** Every text a reader sees for one finding, from its kind and data alone, and the item it is
 *  about where the caller has it. */
export function textOf(f: Finding, ref?: ItemRef): FindingText {
  const change = changeOf(f, ref);
  const { line: fix, fields } = change ? saidOf(change) : {};
  const isProved = f.kind === 'no-point' && f.data.direction?.shown;
  const name = isWithinTableError(f)
    ? VERDICT_WORDS.borderline
    : CAUSE_NAMES[isProved ? 'no-solution' : f.kind];
  const brief = ref && briefOf(f, ref);
  const why = whyOf(f, ref);
  const searched = isNotFound(f) ? searchBar(f) : f.kind === 'no-point' && nodeBar(f.data);
  const because = becauseOf(f, ref);
  return {
    ...finding(name, linesOf(f, ref).map(upperFirst), fix && upperFirst(fix)),
    ...(fields ? { change: fields } : {}),
    ...(brief ? { brief } : {}),
    ...(why ? { why } : {}),
    ...(searched ? { searched } : {}),
    ...(because ? { because } : {}),
  };
}

function whyOf(c: Cause, ref?: ItemRef): Why | undefined {
  if (isNotFound(c)) return searchWhy(c);
  switch (c.kind) {
    case 'outside-table':
      return outsideWhy(c.data, ref);
    case 'outside-range':
      return outsideRangeWhy(c.data, ref);
    case 'no-point':
      return noPointWhy(c.data);
    case 'impossible':
      return c.data.why === 'wiring' ? beyondWhy(c.data, ref) : undefined;
    case 'cannot-evaluate': {
      const { unevaluable: of } = c.data;
      if (of && stopOutside(of.member, of.at)) return notCalculableWhy(of.member);
      return of || ref?.kind === 'transistor' ? notEvaluatedWhy(c.data, ref) : undefined;
    }
    case 'fails': {
      const { currentSource: source } = c.data;
      return source && acrossBrief(c.data, source) ? acrossWhy(c.data, source, ref) : undefined;
    }
    default:
      return undefined;
  }
}

function linesOf(c: Cause, ref?: ItemRef): Line[] {
  switch (c.kind) {
    case 'not-read':
      return notReadText(c.data, ref);
    case 'not-supported':
      return [
        ...(ref ? [t`${notSupported([ref])}.`] : []),
        t`Its currents are not known, so what depends on them is not calculated.`,
      ];
    case 'not-determined':
      return notDeterminedText(c.data, ref);
    case 'outside-table':
      return outsideTableText(c.data, ref);
    case 'exchanged':
      return [
        t`The current of transistor ${transistorOf(ref)} flows from node ${nm(c.data.from)} to node ${nm(c.data.to)}.`,
        t`The sheet draws it the other way.`,
      ];
    case 'turns-round':
      return turnsText(c.data);
    case 'cannot-evaluate':
      return cannotEvaluateText(c.data, ref);
    case 'no-solution':
    case 'no-crossing':
    case 'none-in-range':
      return notFoundText(c);
    case 'no-point':
      return noPointText(c.data);
    case 'several-points':
      return severalPointsText(c.data);
    case 'did-not-settle':
      return didNotSettleText(c.data, ref);
    case 'limit':
      return limitText(c.data, ref);
    case 'outside-range':
      return outsideRangeText(c.data, ref);
    case 'impossible':
      return impossibleText(c.data, ref);
    case 'fails':
      return failsText(c.data, ref);
  }
}

// ── Fixes ─────────────────────────────────────────────────────────────────────────────────────

/** What the designer changes to resolve a finding, from its kind and data alone: one sentence, or
 *  undefined where the data cannot name a change. A cause that only follows from another item
 *  (a value that gives no number because one it reads gives none, a block its parent gives no
 *  value) names none: the item it follows from has the fix. A check that fails names none: which
 *  requirement to relax, or which decision to move, is the designer's choice, and the data hold
 *  no single one. A search proved to have no solution names none: no change to the search
 *  finds one. Where the error of the table leaves a miss open, or a proof rests on a length between
 *  two stored ones, the fix is what settles it (simulateHint). */
export function fixOf(c: Cause, ref?: ItemRef): Line | undefined {
  const fix = changeOf(c, ref);
  return fix && saidOf(fix).line;
}

/** The same, with the fields of a change that has a number or that an app can help with. */
function changeOf(c: Cause, ref?: ItemRef): Line | Worded | undefined {
  if (withoutLoop(c)) return FEEDBACK_FIX;
  switch (c.kind) {
    case 'no-solution':
    case 'no-crossing':
    case 'none-in-range':
      return fileFix(c.data, c.data.relation.law, ref);
    case 'did-not-settle': {
      const d = c.data;
      const left = undeclared(d.simplifications, d.declared, ref);
      if (left.length) return SEPARATE_FIX;
      if (d.why.kind === 'member') return changeOf(d.why.failure, ref);
      if (d.why.kind === 'unevaluable') return unevaluableFix(d.why.at);
      return undefined;
    }
    case 'limit': {
      const m = c.data.members[0];
      if (c.data.limit === 'evaluations')
        return t`Raise the calculation limit in the solver settings.`;
      if (c.data.limit === 'ranges') {
        // A range of a node voltage says what the designer accepts, so it comes last.
        const u = c.data.members.find((of) => of.unit !== 'V') ?? m;
        return u.range.author
          ? t`Narrow the range of ${unknownName(u)}.`
          : t`Type a range for ${unknownName(u)}.`;
      }
      if (c.data.limit !== 'probes') return undefined;
      return m ? t`Narrow the search range of ${unknownName(m)}.` : undefined;
    }
    case 'no-point': {
      const { direction, outside, closest } = c.data;
      if (outside) return furtherTableFix(outside);
      return direction?.shown === false
        ? hintOf(direction.reason.source)
        : changeFix(closest?.helps);
    }
    case 'several-points':
      return chooseFix(c.data, unknownName(c.data.members[0]));
    case 'not-supported':
      return undefined;
    case 'outside-range':
      if (isWithinTableError(c)) return hintOf(c.data.tableError?.source);
      // A value that the tool found fits where the range holds it. A limit alone gives no design.
      return c.data.supply === undefined && c.data.value !== undefined
        ? stepsFix([{ value: t`widen its range` }])
        : undefined;
    case 'impossible': {
      const d = c.data;
      if (d.why === 'negative') {
        const one =
          d.typed.length > 1 ? t`one of ${d.typed.length > 2 ? 'them' : 'the two'}` : t`it`;
        const swap = t`swap the drain and the source of ${transistorOf(ref)}`;
        return stepsFix([
          { value: t`change ${one}` },
          ...(d.flows ? [] : [{ after: ', or', value: swap } as const]),
        ]);
      }
      const { node, tableError } = d;
      if (node.exchanged)
        return swapFix(nm(nameIn(node.exchanged.device, ref)), node.exchanged.flows);
      return tableError ? hintOf(tableError.source) : raiseFix(node.takes, node.source, ref);
    }
    // The designer chooses which requirement or decision to change. A region requirement that the
    // sheet does not state is the engine's default, so its fix says where the sheet states one.
    case 'fails':
      if (isBorderline(c.data)) return hintOf(c.data.tableError?.source);
      if (c.data.currentSource) {
        const { takes, proved } = c.data.currentSource;
        return raiseFix(takes, proved?.source, ref);
      }
      if (c.data.needsLoadAt !== undefined)
        return t`Connect a load to ${nm(nodeVoltageName(c.data.needsLoadAt))}, or set the region of ${idleName(ref)} to triode.`;
      return c.data.regionByDefault ? defaultRegionFix(checkedPart(ref)) : undefined;
    case 'not-read':
      return notReadFix(c.data);
    case 'not-determined':
      return notDeterminedFix(c.data, ref?.path ?? []);
    case 'outside-table':
      return outsideFix(c.data, ref);
    case 'exchanged':
      return swapFix(transistorOf(ref), c.data);
    case 'turns-round':
      return capitalized(t`${bothWaysText(c.data)}.`);
    case 'cannot-evaluate':
      return cannotEvaluateFix(c.data, ref);
  }
}

/** The simplifications a fix may ask the designer to declare: those that separate the set, less
 *  any the sheet already declares. None for a set inside a block: the engine starts only the top
 *  sheet's own searches from the simplified circuit, so no declaration changes how a block's set is
 *  solved, and one on a parent may already cover it. */
const undeclared = (
  by: readonly string[],
  declared: readonly string[] | undefined,
  ref: ItemRef | undefined,
): string[] => (ref?.path.length ? [] : by.filter((s) => !declared?.includes(s)));

/** For a search in a set whose members read each other: the simplification that would find them
 *  apart, where the analysis names one. */
const separateFix = (
  set: readonly unknown[] | undefined,
  by: readonly string[] | undefined,
): Line | undefined => (set && set.length > 1 && by?.length ? SEPARATE_FIX : undefined);

const SEPARATE_FIX = t`Ignore the drain effects of the sheet, so that the tool solves that circuit first.`;

/** Where a relation gives no number at the points a search tried: the fix the items that gave
 *  none there name, where every such point names the same one; none where they differ, as no one
 *  change is then shown to clear them all. An operation with no number, such as a division by zero, is an
 *  exception. It has to change, whatever stopped the other points. */
const unevaluableFix = (at: UnevaluableAt): Line | Worded | undefined => {
  if (at.where === 'one-point') {
    const gap = gapThatStops(stopAt(at));
    return gap && withSweepFix([gap], []);
  }
  if (!at.points.length) return undefined;
  const [stop] = furthestOf(at.points).failed;
  if (stop?.cause.kind === 'cannot-evaluate' && stop.cause.data.operation)
    return changeOf(stop.cause, stop.ref);
  // A table that holds the voltages at each of the points lets the search go through its range.
  const reads = at.points.map((p) => readsOutside(p.failed));
  if (reads.every((of) => of.length)) return pastTableFix(reads.flat());
  const gaps = at.points.flatMap((p) => gapThatStops(p.failed[0]) ?? []);
  if (gaps.length && at.points.every((p, i) => reads[i].length || gapThatStops(p.failed[0])))
    return withSweepFix(gaps, reads.flat());
  const fixes = at.points.map((p) => {
    for (const f of p.failed) {
      const fix = changeOf(f.cause, f.ref);
      if (fix) return saidOf(fix);
    }
    return undefined;
  });
  const [first] = fixes;
  return first && fixes.every((f) => f && lineText(f.line) === lineText(first.line))
    ? first
    : undefined;
};

/** To load a table that sweeps each voltage of `gaps`, and that holds what is read past its other ends. */
function withSweepFix(
  gaps: readonly AxisGap[],
  reads: readonly SetOutside[],
): Line | Worded | undefined {
  const axes = [...new Set(gaps.map(({ axis }) => axis))];
  const isColumn = !gaps.some(({ noColumn }) => noColumn);
  const other = reads.find((d) => !isVoltage(d));
  if (other) return outsideFix(other, transistorRef(other.device));
  const swept = t`${isColumn ? 'more values of ' : ''}${andLines(axes.map((quantity) => [symbolOf({ quantity })]))}`;
  const far = reads.filter(({ quantity }) => !axes.includes(quantity));
  const [first, ...more] = farthestSteps(far);
  const load = t`${LOAD_TABLE} with ${swept}`;
  return stepsFix(
    first
      ? [{ ...first, name: t`${load} that goes to ${first.name ?? []}`, action: 'load' }, ...more]
      : [{ value: load, action: 'load' }],
  );
}

function notReadFix(d: NotReadData): Line | undefined {
  if (d.device) return UNRESOLVED_TEXT[d.device.problem](nm(d.device.name), d.device)[1];
  const where = d.where.replace(/"/g, '');
  const f = d.field;
  // The line that says why an expression is refused says what to write.
  if (!d.entry || !f || f.refused) return undefined;
  const n = nm(where);
  if (f.problem === 'no-sheet')
    return t`Change the reference of block ${n} to a sheet that the library holds.`;
  if (f.problem === 'empty-range')
    return t`Give ${n} a range whose minimum is not above its maximum.`;
  if (d.entry === 'simplification')
    switch (f.problem) {
      case 'not-typed':
        return t`Type it from numbers, constants and typed inputs.`;
      case 'triode':
        return t`Type the drain voltage in the simplification.`;
      default:
        return undefined;
    }
  if (d.entry === 'tolerance' && f.problem === 'not-a-number')
    return t`Give check ${n} a tolerance of zero or more.`;
  if (d.entry === 'param' && f.problem === 'not-a-number')
    return t`Give ${n} a number as its ${PARAM_FIELD[f.name] ?? f.name}.`;
  if (d.entry === 'block' && f.key !== undefined && f.problem === 'unknown-name')
    return t`Correct the name ${nm(f.key)}, or remove it from block ${n}.`;
  if (d.entry === 'range-end' && f.problem === 'syntax') return t`Correct ${axisEnd(f)}.`;
  if (d.entry === 'check' && f.problem === 'operator')
    return t`Give check ${n} one of these three comparisons.`;
  if (d.entry === 'check' && f.problem === 'duplicate')
    return t`Give each check its own scripting name.`;
  if (f.problem === 'reserved')
    return d.entry === 'param'
      ? t`Give ${n} a different name.`
      : t`Give check ${n} a different scripting name.`;
  return undefined;
}

/** What the unit of a value says that it is, for the quantities that nothing in a circuit or a table
 *  gives a range. A ratio has no unit. */
const QUANTITY_OF_UNIT: Readonly<Record<string, string>> = {
  m: 'a width',
  A: 'a current',
  Ω: 'a resistance',
  1: 'a ratio',
};

/** How to complete ranges that have only one end, and why each needs the other one. */
function missingEndFix(missing: readonly MissingEnd[]): Line {
  const kinds = [...new Set(missing.map(({ unit = '1' }) => QUANTITY_OF_UNIT[spellUnit(unit)]))];
  const kind = kinds.length === 1 ? kinds[0] : undefined;
  const many = missing.length > 1;
  return t`Type ${many ? 'each of them' : 'one'}, because the tool has no range of its own for ${kind ?? (many ? 'them' : 'it')}.`;
}

function notDeterminedFix(d: NotDeterminedData, at: readonly string[] = []): Line | undefined {
  const names = andLines(d.names.map((n) => [nm(n)]));
  switch (d.why) {
    case 'not-found':
      return t`Change a requirement or another choice, or type a value for ${names}.`;
    case 'range-missing':
      if (d.missing) return missingEndFix(d.missing);
      if (d.noRoom) return turnFix(d.noRoom.flatMap(({ devices }) => devices));
      return d.names.length
        ? t`Give ${names} a range, with its minimum below its maximum.`
        : undefined;
    case 'beyond-wires':
      return t`Change the statement of ${names}, or a value that it reads.`;
    case 'netlist':
      return d.netlist?.length === 1 ? netlistFix(d.netlist[0], at) : undefined;
    case 'loop':
      return undefined;
    case 'operating-range':
      if (d.outside) return t`Change the operating range of ${nm(d.outside.param)}, or its value.`;
      return d.reversed && t`Set ${axisEnds(d.reversed, 'above')}.`;
    // The structure gate: one problem names its own change; several name no single one.
    case 'under':
    case 'cycle':
    case 'unresolved':
    case 'duplicate':
    case 'left':
    case 'many':
    case 'one-way':
    case 'one-terminal':
    case 'pick':
      return d.structure?.length === 1 ? structureFix(d.structure[0]) : undefined;
    // The message of the reader says what to correct.
    case 'file':
      return undefined;
  }
}

/** Whether a transistor has its body on the end that acts as its drain, because its current flows against the
 *  drawing. Its source is then beyond its body. */
export const needsOtherBody = ({
  isExchanged,
  quantity,
  asked,
  held,
}: Pick<OutsideTable, 'isExchanged' | 'quantity' | 'asked' | 'held'>): boolean =>
  !!isExchanged && quantity.toLowerCase() === 'vsb' && asked < held[0];

function cannotEvaluateFix(d: CannotEvaluateData, ref?: ItemRef): Line | Worded | undefined {
  // The line that says why an expression is refused says what to write.
  if (d.syntax?.refused) return undefined;
  if (d.slopeEnd) return slopeEndFix(d.slopeEnd);
  const subject: Line = ref ? itemName(ref) : [nm(d.name)];
  const sweeps = (): Line =>
    t`Load a table that sweeps ${andLines(d.name.split(', ').map((a) => [nm(a)]))}.`;
  if (ref?.kind === 'transistor') {
    if (d.why === 'no-sweep' && d.bySimplification)
      return t`Type the drain voltage in the simplification.`;
    if (d.why === 'no-sweep' || d.why === 'no-bias')
      return gapsFix(d.gaps ?? gapsNamed(d.name), d.why);
    if (d.given && d.why === 'not-defined')
      return t`${defineLine([d.name], d.noMeaning)}, or change ${nm(d.given.quantity)} of ${subject}.`;
    if (d.given && d.why === 'syntax')
      return t`Correct the syntax of ${nm(d.given.quantity)} of ${subject}.`;
    if (d.given && d.why === 'no-column')
      return t`Load a table that holds a column for ${nm(d.name)}.`;
    if (d.given && d.operation)
      return operationFix(t`${nm(d.given.quantity)} of ${subject}`, d.operation);
    const { against, isStated, quantity, value = 0 } = d.sizing ?? {};
    if (!isStated || quantity !== 'id' || value >= 0) return undefined;
    return against
      ? t`Change the sign of its current, or mark ${transistorOf(ref)} as conducting both ways.`
      : t`Change the sign of its current.`;
  }
  if (d.unevaluable)
    return (
      unevaluableFix(d.unevaluable.at) ??
      separateFix(
        d.unevaluable.set,
        undeclared(d.unevaluable.member.separatedBy ?? [], d.unevaluable.member.declared, ref),
      )
    );
  if (d.inputs?.length)
    return d.why === 'not-defined'
      ? d.noMeaning
        ? t`Change the expression for ${nm(d.inputs[0])} in the parent sheet.`
        : t`Define ${nm(d.name)} in the parent sheet.`
      : d.operation || d.why === 'syntax'
        ? t`Change the expression for ${nm(d.inputs[0])} in the parent sheet.`
        : undefined;
  if (d.rangeEnd && d.why === 'syntax')
    return t`Correct the expression that range end ${nm(d.rangeEnd.name)} sets ${nm(d.rangeEnd.param)} to.`;
  if (d.rangeEnd && d.why === 'not-defined')
    return t`${defineLine([d.name], d.noMeaning)}, or change the expression that range end ${nm(d.rangeEnd.name)} sets ${nm(d.rangeEnd.param)} to.`;
  if (d.region?.byDefault && d.region.missing === 'vdsat')
    return t`Load a table that holds a column for ${nm('vdsat')}, or set ${nm('region')} of ${checkedPart(ref, d.region.device)} to none.`;
  if (d.rangeEnd || d.region) return undefined;
  if (d.sides && (d.sides.lhs || d.sides.rhs)) {
    const undefinedNames = [d.sides.lhs, d.sides.rhs].filter((n): n is string => !!n);
    return t`${defineLine(undefinedNames, d.noMeaning)}, or change ${subject}.`;
  }
  switch (d.why) {
    case 'not-defined':
      return t`${defineLine([d.name], d.noMeaning)}, or change ${subject}.`;
    case 'syntax':
      return d.side && d.side !== 'both'
        ? t`Correct the ${SIDE_WORD[d.side]} side of check ${subject}.`
        : t`Correct the syntax of ${subject}.`;
    case 'no-column':
      return t`Load a table that holds a column for ${nm(d.name)}.`;
    case 'no-sweep':
      return sweeps();
    case 'not-finite':
      if (d.noCurrent?.isBelowTable)
        return t`Load a table of ${partName(d.noCurrent.device)} that holds this ${quantityWords('vgs').one}.`;
      if (d.noEnd)
        return t`Swap the drain and the source of ${partName(d.noEnd.device)}, or change ${subject}.`;
      return d.operation && operationFix(subject, d.operation);
    default:
      return undefined;
  }
}

/** The clause of a block that waits on its parent: the inputs it is given no value for, where
 *  they are known. */
const parentGivesNo = (inputs: readonly string[] | undefined): Line =>
  inputs?.length
    ? t`its parent sheet gives it no value for ${andLines(inputs.map((n) => [nm(n)]))}`
    : t`its parent sheet gives it no value`;

/** Why the transistor `at`, or the sheet's own device without one, has no table to size on, and what
 *  to do: the message of the evaluation. */
export const noTableMessage = (
  at: string | undefined,
  d: Omit<NonNullable<NotReadData['device']>, 'binding'>,
): string => {
  const [why, fix] = UNRESOLVED_TEXT[d.problem](nm(d.name), d);
  const what =
    at === undefined
      ? t`The device of this sheet is not sized`
      : t`Transistor ${nm(at)} is not calculated`;
  return lineText(t`${what}, because ${why}. ${fix}`);
};

/** The clause of an item whose device gives no table to size it on. */
const noTableClause = (why: UnresolvedDevice, n: Line): Line => {
  switch (why) {
    case 'not-loaded':
    case 'not-at-condition':
    case 'no-type':
      return t`${n} has no table`;
    case 'ambiguous':
      return t`${n} has more than one table for the condition`;
    case 'unchosen':
      return t`${n} names no device, and more than one is loaded`;
    case 'incompatible':
      return t`the tables of ${n} do not sweep the same axes`;
    case 'other-type':
      return t`${n} has a table of the other channel type`;
    case 'finger-open':
      return t`${n} has no finger width`;
    case 'finger-not-loaded':
      return t`${n} has no table for its finger width`;
  }
};

/** What a value of a sheet file waits for, as the findings of the count that say it. */
const findingsOn = (blockers: readonly Blocker[]): StructureFinding[] => {
  const together = (why: 'mistake' | 'left' | 'many' | 'pick'): StructureFinding[] => {
    const statements = blockers.flatMap((b) => (b.why === why ? [b.at] : []));
    const names = statements.map((at) => lineText(placeLine(at)));
    return statements.length
      ? [{ why: why === 'mistake' ? 'file' : why, names, relations: [], statements }]
      : [];
  };
  return [
    ...together('mistake'),
    ...blockers.flatMap(({ why, at, names = [], netlist }): StructureFinding[] =>
      why === 'unresolved' || why === 'no-current' || why === 'one-way' || why === 'one-terminal'
        ? [{ why, names, relations: [lineText(placeLine(at))], statements: [at], netlist }]
        : [],
    ),
    ...(['left', 'many', 'pick'] as const).flatMap(together),
  ];
};

/** The clause of an item that a sheet file does not determine: what is left to set, to correct or to take
 *  away before it has a value. */
const blockersClause = (blockers: readonly Blocker[]): Line =>
  andLines(
    findingsOn(blockers).map(({ why, names, statements, netlist }) => {
      if (why === 'unresolved') return t`nothing defines ${andLines(names.map((n) => [nm(n)]))}`;
      if (why === 'one-way' || why === 'one-terminal') return nodeClause(netlist!);
      if (why === 'no-current')
        return t`${placeLine(statements![0])} can't set the width without a current`;
      const isOne = statements?.length === 1;
      if (why === 'file')
        return t`${someOf(statements ?? [], partEntryLine)} ${isOne ? 'has a mistake' : 'have mistakes'}`;
      const places = someOf(statements ?? []);
      const [is, it] = isOne ? ['is', 'a value'] : ['are', 'values'];
      if (why === 'left') return t`${places} ${is} left to set`;
      return why === 'many'
        ? t`${places} ${is} one too many`
        : t`no statement gives ${places} ${it}`;
    }),
  );

/** Why a name of a sheet file has no number, from what it waits for (SheetResult.waitsFor). */
export const waitsText = (blockers: readonly Blocker[]): string =>
  lineText(t`Not calculated, because ${blockersClause(blockers)}.`);

/** The clause a withheld item's sentence gives for the failed item it depends on: one for each
 *  cause, so the not-proved cause never reads as a proof. */
export function withheldClause(r: WithheldOn): Line {
  if (r.blockers?.length) return blockersClause(r.blockers);
  if (r.frame === 'parent') return parentGivesNo(r.inputs);
  if (r.frame === 'design') return withheldClause({ ...r, frame: undefined });
  const n = itemName(r);
  if (r.unfound) return t`no value was found for ${n}`;
  switch (r.cause) {
    case 'not-read':
      if (r.device) return noTableClause(r.device, n);
      return r.kind !== 'sheet'
        ? t`the engine cannot read ${n}`
        : r.path.length
          ? t`the engine cannot read block ${nm(r.path.join('.'))}`
          : t`the engine cannot read the sheet`;
    case 'not-supported':
      return notSupported([r]);
    case 'not-determined':
      return r.kind === 'sheet'
        ? t`the statements of ${n} do not determine one design`
        : t`the statements do not determine ${n}`;
    case 'cannot-evaluate':
      if (r.kind === 'search') return t`the engine could not calculate ${n}`;
      if (r.kind === 'transistor') return t`${n} cannot be sized`;
      return r.kind === 'sheet' ? t`${n} is not calculated` : t`${n} gives no number`;
    case 'outside-table':
      return t`${n} is outside its table`;
    case 'exchanged':
      return t`the drain and the source of ${n} are swapped`;
    case 'turns-round':
      return t`a current turns round`;
    case 'no-solution':
      return t`${n} has no solution`;
    case 'no-crossing':
      return t`the engine found no solution for ${n}`;
    case 'none-in-range':
      return t`${n} has no solution in its search range`;
    case 'no-point':
      return t`the tool found no solution for ${n}`;
    case 'several-points':
      return t`${n} has several solutions`;
    case 'did-not-settle':
      return t`${n} did not settle`;
    case 'limit':
      return t`the engine reached its calculation limit`;
    case 'outside-range':
      return t`${n} is outside its range`;
    case 'impossible':
      return r.kind === 'transistor'
        ? t`typed values contradict each other at ${n}`
        : t`the circuit cannot take this ${n}`;
    case 'fails':
      return t`${n} fails`;
  }
}

/** What a text about another point reads of the run of the design point: its items and its verdict. */
export type DesignRun = Readonly<Pick<SheetResult, 'items' | 'designPoint'>>;

/** The item of a list that a pointer names. */
export const pointedAt = (r: ItemRef, list: readonly Item[] = []): Item | undefined =>
  list.find(
    (i) =>
      i.kind === r.kind &&
      i.name === r.name &&
      i.path.length === r.path.length &&
      i.path.every((p, k) => p === r.path[k]),
  );

/** The clause every text that says the design point gives no design to run on is written with:
 *  a range end not calculated or not run, a checked condition not run, and the condition issue. Given
 *  the run of the design point, it says what its verdict shows: that it has no operating point only where
 *  that is proved, else that it is undetermined. */
export const noDesignClause = (design?: DesignRun): Line => {
  if (!design) return t`the design point has no design`;
  const v = design.designPoint?.verdict ?? 'undetermined';
  if (v === 'no-operating-point') return t`the design has no operating point`;
  if (v === 'undetermined' || v === 'borderline') return t`the design point is ${VERDICT_WORDS[v]}`;
  // A verdict decided without every value (a requirement that fails decides it): name none.
  return t`the design point has values the engine could not calculate`;
};

/** A line as a clause after a name: its first word in lower case where it opens with plain text; a name keeps
 *  its case. */
export const lowerFirst = (l: Line): Line => {
  const [first, ...rest] = l;
  // An abbreviation and a symbol keep their capital, as in "KCL has no solution" and "W of M1".
  if (first?.kind !== 'text' || !/^(A |[A-Z][a-z])/.test(first.text)) return l;
  return [
    { kind: 'text', text: first.text.charAt(0).toLowerCase() + first.text.slice(1) },
    ...rest,
  ];
};

/** Whether a pointer in the list of a block names an item outside it, by its name in the list around it. */
const isNamedOutside = (r: WithheldOn): boolean => r.frame === 'parent' || r.frame === 'run';

/** What describe is told of a range end that is not calculated: the end's name, and the run of the
 *  design point, whose verdict it names. */
export interface DescribeOptions {
  readonly end?: string;
  readonly design?: DesignRun;
  /** The list the item is read in, whose items its pointers name: a withheld item's fix is the
   *  fix of the failed item it waits on, found here. Without it a withheld item names no fix. */
  readonly list?: readonly Item[];
}

/** The fix of the first failed item that `on` points at in `list` and whose data name one. A pointer
 *  to the parent sheet names none, and neither does one to an item outside the block: the list
 *  around it holds that item. */
function rootFix(
  on: readonly WithheldOn[],
  list: readonly Item[] | undefined,
  rooted: (r: Item) => Item,
): Line | undefined {
  for (const r of on) {
    const [first] = findingsOn(r.blockers ?? []);
    if (first) return upperFirst(structureFix(first));
    if (isNamedOutside(r)) continue;
    const root = pointedAt(r, list);
    // An item of the list read in a block is named by its path from the top, as describe names it.
    const named = root && rooted(root);
    const fix = named?.status === 'failed' ? fixOf(named.cause, named) : undefined;
    if (fix) return upperFirst(fix);
  }
  return undefined;
}

/** What a reader is shown for one item: nothing for an item that is ok; for a failed one, its
 *  cause's text; for a withheld one, one sentence for each failed item it depends on. `within`
 *  is the path of the block whose own list the item is read in, where it is one. */
export function describe(
  item: Item,
  within: readonly string[] = [],
  { end, design, list }: DescribeOptions = {},
): FindingText {
  if (item.status === 'ok')
    return item.attributes?.kind === 'search' && item.attributes.foundWith
      ? foundTogetherText(item, item.attributes.foundWith)
      : finding('', []);
  // A range end that waits for the design point, which gives the reason in full.
  if (item.status === 'withheld' && item.on.some((r) => r.frame === 'design')) {
    const who = end === undefined ? t`This range end` : t`Range end ${nm(end)}`;
    return finding(WITHHELD_NAME, [
      t`${who} is not calculated, because ${noDesignClause(design)}.`,
    ]);
  }
  // An item read in a block's own list is named by its path from the top, as the parent's list
  // names it: the block's own sheet item as the block, its device as the part.
  const rooted = <R extends ItemRef>(r: R): R =>
    within.length ? { ...r, path: [...within, ...r.path] } : r;
  if (item.status === 'withheld' && !item.on.length)
    return finding(WITHHELD_NAME, [upperFirst(t`${itemName(rooted(item))} is not calculated.`)]);
  if (item.status === 'withheld')
    return finding(
      WITHHELD_NAME,
      item.on
        .map((r) =>
          // A block's own sheet item, read in the block's own list, waits on its parent.
          r.frame === 'parent' && item.kind === 'sheet' && item.path.length === 0
            ? within.length
              ? t`Block ${blockSegment(within)} is not calculated, because ${parentGivesNo(r.inputs)}.`
              : t`This block is not calculated, because ${parentGivesNo(r.inputs)}.`
            : upperFirst(
                t`${itemName(rooted(item))} is not calculated, because ${withheldClause(isNamedOutside(r) ? r : rooted(r))}.`,
              ),
        )
        .filter((l, k, all) => all.findIndex((m) => lineText(m) === lineText(l)) === k),
      rootFix(item.on, list, rooted),
    );
  const text = textOf(item.cause, rooted(item));
  return isOfSimplified(item.cause) ? ofSimplified(text) : text;
}

/** Whether a cause is a proof about the simplified circuit. */
const isOfSimplified = (c: Cause): boolean =>
  isProof(c) && 'circuit' in c.data && c.data.circuit === 'simplified';

/** A finding about the simplified circuit, for a reader that shows the full circuit too: its first line says
 *  which circuit it is about. */
function ofSimplified({ name, segments, fix, brief }: FindingText): FindingText {
  const [values, sentence, ...others] = segments;
  // The words about the circuit begin a sentence, so the values come after it.
  const [first, ...rest] = brief && sentence ? [sentence, values, ...others] : segments;
  return finding(name, first ? [t`${WITH_IGNORED}, ${lowerFirst(first)}`, ...rest] : [], fix);
}

/** The words of the hint that the app links to the setting. */
export const IGNORED_HERE = 'ignored here';
/** What a reader has to know of a verdict that rests on the simplified circuit alone. */
export const simplifiedHint = (v: Verdict): readonly Line[] =>
  v.circuit
    ? [t`Drain effects are ${IGNORED_HERE}.`, t`With them, the tool found no design and no proof.`]
    : [];

/** What a value that was found together with others reads. */
export const FOUND_TOGETHER_NAME = 'found together';

function foundTogetherText(r: ItemRef, others: readonly string[]): FindingText {
  const names = [r.name, ...others].map((n) =>
    inBlock(n, r.path, { kind: 'search', path: r.path, name: n }),
  );
  return finding(FOUND_TOGETHER_NAME, [
    t`${andLines(shortened(names))} depend on ${names.length === 2 ? 'each other' : 'one another'}, so the tool found them together.`,
  ]);
}

/** Whether the sheet at `within` says in full why an item in it failed. A block has an input that the sheet
 *  gives no number, and the reason is an expression of that sheet. Or typed values contradict each other or
 *  leave a current source too little voltage, and they can be anywhere from the top sheet down. */
export const parentSaysWhy = (
  f: ItemRef & { readonly cause: Cause },
  within: readonly string[] = [],
): boolean =>
  f.cause.kind === 'impossible'
    ? !within.length && f.cause.data.why === 'negative'
    : f.cause.kind === 'fails'
      ? !within.length && !!f.cause.data.currentSource
      : f.kind === 'sheet' &&
        f.path.length === within.length + 1 &&
        f.cause.kind === 'cannot-evaluate' &&
        !!f.cause.data.inputs?.length;

/** Why a check is not calculated, for a row that names the check already: the lines of its item
 *  without the check's name, from "Not calculated, because". */
export function rowReason(item: Item, list?: readonly Item[]): string {
  const NAME = '\u0000';
  const own = (r: ItemRef | undefined): boolean =>
    r?.kind === item.kind && r.name === item.name && r.path.join('.') === item.path.join('.');
  const lines = describe(item, [], { list }).body.map((l) =>
    lineText(l.map((seg) => (own(seg.ref) ? { ...seg, text: NAME } : seg)))
      .replace(new RegExp(`[Tt]he ${NAME}`), NAME)
      .replace(` of ${NAME}`, '')
      .replace(`${NAME} is not calculated`, 'Not calculated')
      .replace(NAME, item.kind === 'requirement' ? 'The check' : 'The value'),
  );
  // The row says which item gives no number, so only the cause is new.
  const isKnown = lines.length > 1 && /^The (check|value) gives no number\.$/.test(lines[0]);
  const [first = '', ...rest] = isKnown ? lines.slice(1) : lines;
  // The text of an entry the engine cannot read names the check itself ("Check gain compares …").
  const named = `Check ${item.name} `;
  const said = first.startsWith(named) ? `The check ${first.slice(named.length)}` : first;
  const lead = said.startsWith('Not calculated')
    ? said
    : `Not calculated, because ${said.charAt(0).toLowerCase()}${said.slice(1)}`;
  return [lead, ...rest].join(' ');
}

type FailedAt = Verdict['failed'][number];

/** Whether a failed item is the entry of a range end, which no list of the design point holds. */
const isEndEntry = (f: FailedAt): boolean =>
  f.end !== undefined && endEntryNotWellFormed([failedItem(f)]) !== undefined;

/** A failed item as a clause, after "because" or a place: "the engine found no solution for V_tail",
 *  and "… at range end cm-lo" for one that is read there. */
const failedClause = (f: FailedAt): Line => {
  if (f.end === undefined) return ownClause(f);
  return isEndEntry(f)
    ? t`the entry of range end ${nm(f.end)} is not well formed`
    : t`${ownClause(f)} at range end ${nm(f.end)}`;
};

/** "x has no range to search", or "x has no minimum" where the range has the other end. */
const rangeMissingClause = (d: NotDeterminedData, path: FailedAt['path']): Line => {
  const where = path.length ? t` in block ${blockSegment(path)}` : '';
  return d.missing
    ? andLines(d.missing.map((m) => t`${nm(m.name)}${where} has no ${m.end}`))
    : t`${andLines(d.names.map((n) => [nm(n)]))}${where} ${d.names.length > 1 ? 'have' : 'has'} no range to search`;
};

const ownClause = (f: FailedAt): Line =>
  isWithinTableError(f.cause)
    ? withinErrorClause(f)
    : f.cause.kind === 'not-determined' && f.cause.data.why === 'range-missing'
      ? rangeMissingClause(f.cause.data, f.path)
      : isOfSimplified(f.cause)
        ? t`${lowerFirst([{ kind: 'text', text: WITH_IGNORED }])}, ${withheldClause(pointerTo(f))}`
        : (balanceClause(f.cause) ?? supplyClause(f) ?? withheldClause(pointerTo(f)));

/** That an input is past a supply: "V(cas) is above the supply vdd". */
function supplyClause(f: FailedAt): Line | undefined {
  const past = f.cause.kind === 'outside-range' && pastLimit(f.cause.data);
  return past ? t`${itemName(f)} is ${past}` : undefined;
}

/** What misses by less than the error of the table: a requirement, a value with a range, the voltage of a
 *  node, or a value that no search found. */
export function withinErrorClause(f: FailedAt): Line {
  const by = 'by less than the error of the table';
  switch (f.cause.kind) {
    case 'fails':
      return t`${missName(f)} ${failsClause(f.cause.data)}`;
    case 'outside-range': {
      const past = supplyClause(f);
      return past ? t`${past} ${by}` : t`${itemName(f)} misses its range ${by}`;
    }
    case 'impossible':
      return t`${itemName(f)} misses what the circuit can take ${by}`;
    case 'several-points':
      return f.cause.data.near
        ? t`${nearPointClause(f.cause.data.near)} at another operating point`
        : withheldClause(pointerTo(f));
    default:
      return t`${withheldClause(pointerTo(f))}, but the error of the table allows one`;
  }
}

/** The failed items that say why a sample has no design (SampleStop), the cause of the others first. */
const stopRoots = (s: SampleStop): SampleStop['failed'] => rootsFirst(s.failed);

/** Why a sample of a sweep has no design to measure, as a clause after a place or "because": the
 *  first item that failed. Undefined where the sample names none. */
export function stopClause(s: SampleStop): Line | undefined {
  const [f] = stopRoots(s);
  if (!f) return undefined;
  const missed = missedTarget(f);
  if (missed) return stepsClause(missed.name, missed.text);
  const d = unresolvedDevice(f);
  return d ? UNRESOLVED_TEXT[d.problem](nm(d.name), d)[0] : failedClause(f);
}

/** The text of each item that a sample without a design rests on, with its fix. */
export const stopLines = (s: SampleStop): readonly Line[] =>
  distinctLines(stopRoots(s).flatMap((f) => findingLines(stopText(f))));

const stopText = (f: SampleStop['failed'][number]): FindingText =>
  describe({ ...f, status: 'failed' }, [], f.end ? { end: f.end } : {});

/** Why samples of a sweep have no value: the different reasons as clauses, each with its number of
 *  samples and the first of them, the most common reason first. A sample is named
 *  by what its result waits on (`on`), else by why it has no design (`stop`). One that gives neither
 *  is not counted. */
export function gapGroups<
  G extends { readonly on?: WithheldOn | null; readonly stop?: SampleStop | null },
>(gaps: readonly G[]): { readonly clause: Line; readonly count: number; readonly first: G }[] {
  const groups = new Map<string, { clause: Line; count: number; first: G }>();
  for (const g of gaps) {
    const clause = g.on ? withheldClause(g.on) : g.stop ? stopClause(g.stop) : undefined;
    if (!clause) continue;
    const key = `${!g.on && g.stop?.unsized ? 'unsized ' : ''}${lineText(clause)}`;
    const same = groups.get(key);
    if (same) same.count++;
    else groups.set(key, { clause, count: 1, first: g });
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

/** Why a verdict is undetermined: a line for each failed item that it rests on. With `lead: false`
 *  the lines leave out "The verdict is undetermined, because", for a reader that names the verdict
 *  itself, and leave each failed item to that item's own text. */
export function verdictText(
  v: Verdict,
  within: readonly string[] = [],
  { lead = true }: { lead?: boolean } = {},
): readonly Line[] {
  // A block's verdict names what it rests on by its path from the top, as describe does.
  const rooted = <R extends ItemRef>(r: R): R =>
    within.length ? { ...r, path: [...within, ...r.path] } : r;
  const lines: Line[] = [];
  // An undetermined verdict gives one clause for each failed item it rests on: a range end's own
  // item by the end's name.
  // Without the lead, a reader that names the verdict itself gives the own text of a top-level item and of one with
  // values, so only another item of a transistor or inside a block (told in full there) and the entry of a range end
  // (isEndEntry) are said here, as a sentence of their own.
  // A transistor with no table to size on: one clause for each table and reason, naming every
  // transistor sized on it and the one fix. What follows from those is withheld, and names no fix of
  // its own.
  const unresolved = new Map<string, { of: Unresolved; on: string[] }>();
  for (const f of v.verdict === 'undetermined' ? v.failed.map(rooted) : []) {
    const d = unresolvedDevice(f);
    if (!d) continue;
    const k = `${d.problem}\u0000${d.name}\u0000${d.finger ?? ''}`;
    const at = unresolved.get(k) ?? { of: d, on: [] };
    at.on.push(pathOfItem(f));
    unresolved.set(k, at);
  }
  for (const { of, on } of unresolved.values()) {
    const { problem } = of;
    const isMany = on.length > 1;
    const who = t`${isMany ? 'transistors' : 'transistor'} ${andLines(on.map((d) => [nm(d)]))}`;
    const [why, fix] = UNRESOLVED_TEXT[problem](nm(of.name), {
      ...of,
      blocks: on.length,
      has: t`${who} ${isMany ? 'have' : 'has'}`,
    });
    // A transistor that declares a type no single loaded device has is not sized on any: it declares it.
    const typed = problem === 'no-type' || problem === 'unchosen';
    const rel = typed
      ? t`${who} ${isMany ? 'declare' : 'declares'} that type`
      : t`${who} ${isMany ? 'are' : 'is'} sized on it`;
    // What is wrong with a finger width names its transistors already.
    const what = isFingerProblem(problem) ? why : t`${why}, and ${rel}`;
    lines.push(
      lead
        ? t`The verdict is ${VERDICT_WORDS.undetermined}, because ${what}. ${fix}`
        : upperFirst(t`${what}. ${fix}`),
    );
  }
  if (v.verdict === 'undetermined')
    for (const f of rootsFirst(v.failed).map(rooted)) {
      if (saidTogether(f)) continue;
      if (
        !lead &&
        !isEndEntry(f) &&
        (!isOfPart(f) || parentSaysWhy(f, within) || describe(failedItem(f)).brief)
      )
        continue;
      const clause = failedClause(f);
      lines.push(
        lead
          ? t`The verdict is ${VERDICT_WORDS.undetermined}, because ${clause}.`
          : upperFirst(t`${clause}.`),
      );
    }
  const parts = v.verdict === 'undetermined' ? v.failed.filter((f) => f.kind === 'part') : [];
  if (parts.length) {
    const clause = notSupported(parts.map(rooted));
    lines.push(
      lead ? t`The verdict is ${VERDICT_WORDS.undetermined}, because ${clause}.` : t`${clause}.`,
    );
  }
  return distinctLines(lines);
}

/** Whether the verdict tells a failed item in one line with others like it: a block with no table to
 *  size on, or a part that is not supported. */
const saidTogether = (f: ItemRef & { readonly cause: Cause }): boolean =>
  f.kind === 'part' || unresolvedDevice(f) !== undefined;

/** Everything a verdict rests on, in full, for a reader that names the verdict itself: what the run
 *  could not size, then the text of each other failed item with its detail and its fix.
 *  `items` are the items of the run, or of the range end, that the verdict is about. */
export const verdictReason = (v: Verdict, items: readonly Item[] | undefined): readonly Line[] =>
  distinctLines([
    ...verdictText(v, [], { lead: false }),
    ...v.failed
      .filter((f) => !saidTogether(f))
      .flatMap((f) => findingLines(describe(failedItem(f), [], { end: f.end, list: items }))),
    ...simplifiedHint(v),
  ]);

/** A finding that a verdict rests on, with the item that it is about. */
export type VerdictFinding = Pick<
  Verdict['failed'][number],
  'kind' | 'path' | 'name' | 'cause' | 'end'
> & {
  readonly text: FindingText;
};

/** The findings that a verdict rests on and that have values, as a line or in a list behind them, with the one that the
 *  others follow from first. A requirement is not among them, because it has a row of its own. Several searches
 *  that stop at one transistor are one finding about it. */
export const findingsOf = (v: Verdict, items?: readonly Item[]): VerdictFinding[] => {
  const told = new Set<string>();
  return rootsFirst(v.failed).flatMap(({ kind, path, name, cause, end }): VerdictFinding[] => {
    // The voltage across a current source has no row of its own.
    const isOfSource = cause.kind === 'fails' && cause.data.currentSource;
    if (kind === 'requirement' && !isOfSource) return [];
    const at = { kind, path, name, cause };
    const text = describe(failedItem(at), [], { end, list: items });
    if (!text.why && !text.because) return [];
    const row = text.brief?.row && `${text.brief.row.device} ${lineText(briefLine(text.brief))}`;
    if (row !== undefined && told.has(row)) return [];
    if (row !== undefined) told.add(row);
    return [{ ...at, ...(end === undefined ? {} : { end }), text }];
  });
};

/** Why a verdict is what it is, for a place with room for a few lines: the whole reason where it
 *  takes `chars` characters or fewer, else one cause and its fix. `cut` says that the run's own
 *  text gives more, and `fix` that a fix is part of the text. Empty where the verdict names no
 *  item. */
export function verdictBrief(
  v: Verdict,
  items: readonly Item[] | undefined,
  chars: number,
): { text: string; fix: boolean; cut: boolean } {
  const roots = rootsFirst(v.failed);
  // A requirement with no number follows from the item that it reads, so another item comes first.
  const first = roots.find((f) => f.kind !== 'requirement') ?? roots[0];
  // A block with no table to size on is the root of what else gives no number, and its line holds
  // its fix.
  const unloaded = v.failed.some(unresolvedDevice);
  if (!first || unloaded || first.kind === 'part') {
    const [line, ...rest] = verdictText(v, [], { lead: false });
    return { text: line ? lineText(line) : '', fix: unloaded, cut: rest.length > 0 };
  }
  const said = describe(failedItem(first), [], { end: first.end, list: items });
  const whole = [...findingLines(said), ...simplifiedHint(v)].map(lineText).join(' ');
  if (roots.length === 1 && whole.length <= chars)
    return { text: whole, fix: said.fix !== undefined, cut: false };
  const causes = said.body.filter((l) => !SETTING.has(l));
  const [cause] = causes.length ? causes : said.body;
  return {
    text: [cause, said.fix].flatMap((l) => (l ? [lineText(l)] : [])).join(' '),
    fix: said.fix !== undefined,
    cut: roots.length > 1 || causes.length > 1,
  };
}

/** A failed item of a verdict as the item it is, for its own text. */
export const failedItem = (f: Verdict['failed'][number]): Item => ({
  kind: f.kind,
  path: f.path,
  name: f.name,
  status: 'failed',
  cause: f.cause,
});

/** The device a failed block names that has no table to size on, as the resolver names it: the
 *  one cause whose fix is loading a table (see NotReadData.device). */
export const unloadedDevice = (f: { readonly cause: Cause }): string | undefined => {
  const d = unresolvedDevice(f);
  return d?.problem === 'not-loaded' ||
    d?.problem === 'not-at-condition' ||
    d?.problem === 'no-type'
    ? d.name
    : undefined;
};

/** The device a failed block names that gives no table here, and why (NotReadData.device). */
export const unresolvedDevice = (f: { readonly cause: Cause }): Unresolved | undefined =>
  f.cause.kind === 'not-read' ? f.cause.data.device : undefined;

/** A device that gives no table, and why. */
type Unresolved = Omit<NonNullable<NotReadData['device']>, 'binding'>;

/** What a device that gives no table is, and its one fix, as the condition issue says them. */
const UNRESOLVED_TEXT: Record<
  UnresolvedDevice,
  (device: Segment, of: UnresolvedOf) => [what: Line, fix: Line]
> = {
  'not-loaded': (d) => [t`no table of ${d} is loaded`, t`Load a table of ${d}.`],
  // A block that declares its channel type and names no device: the device is "a p-channel
  // device", which the process holds none of, or several of.
  'no-type': (d) => [
    t`no ${d} is loaded`,
    t`Load a ${d.text.replace(/ device( of this process)?$/, '')} table.`,
  ],
  unchosen: (d, { candidates = [], blocks = 1 }) => [
    t`more than one ${d} is loaded`,
    t`Bind ${blocks > 1 ? 'them' : 'it'} to one of: ${andLines(candidates.map((c) => [nm(c)]))}.`,
  ],
  'not-at-condition': (d) => deviceProblemText('not-at-condition', d, t`this condition`),
  ambiguous: (d) => deviceProblemText('ambiguous', d, t`this condition`),
  incompatible: (d) => deviceProblemText('incompatible', d, t`this condition`),
  'other-type': (d, { blocks = 1 }) => [
    t`the table of ${d} is of the other channel type`,
    t`Give ${blocks > 1 ? 'them' : 'it'} a device of ${blocks > 1 ? 'their' : 'its'} own channel type.`,
  ],
  'finger-open': fingerProblemText,
  'finger-not-loaded': fingerProblemText,
};

/** What the text of a device that gives no table reads beside its name. */
interface UnresolvedOf extends Pick<Unresolved, 'candidates' | 'finger'> {
  /** How many blocks are on the device. */
  readonly blocks?: number;
  /** The blocks that the finger width is about, with the verb. */
  readonly has?: Line;
}

/** Why no table is that of the finger width of some transistors, and the fix. */
export function fingerProblemText(
  device: Segment,
  { candidates = [], finger, has = t`it has` }: UnresolvedOf,
): [what: Line, fix: Line] {
  const loaded = t`${device} has tables for ${andLines(candidates.map((c) => t`${c}`))}`;
  if (finger === undefined) {
    // A finger width that names a choice without a value is open with the tables of one width too.
    const remove = candidates.length > 1 ? t`, or remove the tables of the other widths` : t``;
    return [
      t`${has} no finger width, and ${loaded}`,
      t`Type the finger width of the sheet or of each transistor${remove}.`,
    ];
  }
  const width = quantityText(finger, 'm');
  return [
    t`${has} a finger width of ${width}, and ${loaded}`,
    t`Load tables of ${device} for ${width}, or type a finger width that is loaded.`,
  ];
}

/** What is wrong with a loaded device at a condition (`at`), and its one fix: the one wording the
 *  verdict (verdictText) and the condition issue (conditionIssueText) both give. Any number of
 *  tables above one may claim a condition, so the wording counts none. */
export function deviceProblemText(
  problem: 'not-at-condition' | 'ambiguous' | 'incompatible',
  device: Segment,
  at: Line,
): [what: Line, fix: Line] {
  switch (problem) {
    case 'not-at-condition':
      return [
        t`the device ${device} has no table at ${at}`,
        t`Load a table of ${device} at ${at}.`,
      ];
    case 'ambiguous':
      return [
        t`more than one table of the device ${device} claims ${at}`,
        t`Remove all but one of them.`,
      ];
    case 'incompatible':
      return [
        t`the tables of the device ${device} do not sweep the same axes`,
        t`Load tables of ${device} that sweep the same axes.`,
      ];
  }
}

/** Why a run is not complete (incompleteOn): the finding of each failed item whose number it does
 *  not have, in the list's order; a withheld item follows from one of them. The list of a range end
 *  that is not calculated gives that end's own text (`options` as describe takes them). A list
 *  with nothing incomplete gives nothing; one that is incomplete and gives no text reads that the
 *  evaluation did not complete, as a refusal with no reason is indistinguishable from a verdict.
 *  Each reader renders the findings. */
export function incompleteText(
  items: readonly Item[],
  options: DescribeOptions = {},
): FindingText[] {
  const [only] = items;
  if (
    items.length === 1 &&
    only.kind === 'sheet' &&
    only.status === 'withheld' &&
    only.on.some((r) => r.frame === 'design')
  )
    return [describe(only, [], options)];
  const missing = incompleteOn(items);
  if (!missing.length) return [];
  const waitedOn = (part: Item): boolean =>
    missing.some((i) => i.status === 'withheld' && i.on.some((o) => pointedAt(o, [part])));
  const why = [
    ...missing.filter((i) => i.status === 'failed'),
    ...items.filter((i) => i.kind === 'part' && waitedOn(i)),
  ].map((i) => describe(i));
  return why.length ? why : [finding('', [t`The evaluation did not complete.`])];
}

/** Why a run is not complete, as one paragraph: the sentences of incompleteText. */
export const incompleteReason = (
  items: readonly Item[] | undefined,
  options: DescribeOptions = {},
): string =>
  distinctLines(incompleteText(items ?? [], options).flatMap(findingLines))
    .map(lineText)
    .join(' ');

/** incompleteText as one string, where one is needed (a thrown error, a refusal to a script): each
 *  finding's name, then each of its lines, one to a line; empty where nothing is incomplete. */
export const incompleteMessage = (items: readonly Item[], options: DescribeOptions = {}): string =>
  incompleteText(items, options)
    .flatMap((f) => (f.name ? [f.name, ...f.lines] : f.lines))
    .join('\n');

// ── The simplified circuit ───────────────────────────────────────────────────────────────────

/** What a reader is shown for the simplified circuit's report. */
export const SIMPLIFIED_NAME = 'simplified circuit';

/** A simplification as the opening of a sentence about the circuit it gives. */

/** The one label of a declared simplification: its name, and as its detail the drain voltage each
 *  covered transistor that is not diode-connected is held at, its own gate voltage (the bare form)
 *  or a typed one. Every control, mark, report and sentence that names a declaration reads it from
 *  here, through simplificationLabel. */
export const SIMPLIFICATION_LABEL = {
  name: 'Drain effects ignored',
  held: 'V_DS held at',
  gate: 'V_GS',
  typed: 'a value',
} as const;

/** How a sentence says that it is about the simplified circuit. */
const WITH_IGNORED = `With ${SIMPLIFICATION_LABEL.name.toLowerCase()}`;

/** A declaration by its label: "Drain effects ignored (V_DS held at V_GS)", or for the typed form
 *  the drain voltage it holds ("… (V_DS held at 0.9 V)"), "a value" where none is known yet.
 *  `lower` starts it lower case, for use inside a sentence. */
export function simplificationLabel(vds: 'own-gate' | number | 'typed', lower = false): string {
  const L = SIMPLIFICATION_LABEL;
  const name = lower ? L.name.charAt(0).toLowerCase() + L.name.slice(1) : L.name;
  return `${name} (${L.held} ${heldAt(vds)})`;
}

/** What a declaration holds the drain at, as its label's detail ends: V_GS, a typed voltage in
 *  volts as it is typed ("0.9 V"), or "a value" where none is known yet. */
const heldAt = (vds: 'own-gate' | number | 'typed'): string =>
  vds === 'own-gate'
    ? SIMPLIFICATION_LABEL.gate
    : typeof vds === 'number' && Number.isFinite(vds)
      ? `${withMinus(String(Number(vds.toPrecision(4))))}${UNIT_SPACE}V`
      : SIMPLIFICATION_LABEL.typed;

/** A declaration by its label inside an engine sentence, which takes no bracketed aside: "drain
 *  effects ignored and V_DS held at V_GS". */
export function simplificationPhrase(vds: 'own-gate' | number | 'typed'): string {
  const L = SIMPLIFICATION_LABEL;
  return `${L.name.charAt(0).toLowerCase() + L.name.slice(1)} and ${L.held} ${heldAt(vds)}`;
}

/** The declarations a report reads under, by the label of each, as a sentence: "The simplified
 *  circuit has drain effects ignored and V_DS held at V_GS". */
const underText = (declared: readonly SimplificationRead[]): string => {
  const words = [...new Set(declared.map((d) => simplificationPhrase(d.vds)))];
  const all =
    words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0];
  return `The simplified circuit has ${all}`;
};

/** Where a declaration reads the devices it covers, as a sentence. */
const readAtText = (d: SimplificationRead, nearer: boolean): Line => {
  const covered = d.isTransistor
    ? [nm(d.at.join(PATH_SEP))]
    : d.at.length
      ? t`each transistor in block ${blockSegment(d.at)} and below`
      : nearer
        ? t`each transistor that no nearer declaration covers`
        : t`each transistor`;
  // A p-channel transistor has its drain below its source, so the distance has no sign.
  const drain =
    d.vds === 'own-gate'
      ? 'at its own gate voltage'
      : `${quantityText(Math.abs(d.vds), 'V')} from its source`;
  return t`On the simplified circuit, ${covered} has its drain ${drain}.`;
};

/** Whether a cause, anywhere in its data, holds a read of a drain voltage beyond a table. */
const readsDrainOutside = (x: unknown): boolean =>
  typeof x === 'object' && x !== null
    ? ((x as { quantity?: unknown }).quantity === 'vds' &&
        Array.isArray((x as { held?: unknown }).held)) ||
      Object.values(x).some(readsDrainOutside)
    : false;

/** A cause that gives the size alone of each V_DS that a table does not hold. A field that types V_DS shows
 *  no sign, so its message has none either. */
const withDrainSizes = <T>(x: T): T => {
  if (Array.isArray(x)) return x.map(withDrainSizes) as T;
  if (typeof x !== 'object' || x === null) return x;
  const all = Object.fromEntries(Object.entries(x).map(([k, v]) => [k, withDrainSizes(v)])) as T;
  const { quantity, asked, held } = all as Partial<OutsideTable>;
  return quantity === 'vds' && asked !== undefined && held && held[1] <= 0
    ? { ...all, asked: -asked, held: [-held[1], -held[0]] }
    : all;
};

/** A solved param by the path solvedValuesIn names it with. */
const solvedName = (key: string): Line => {
  const parts = key.split('.');
  const name = parts.pop() as string;
  return inBlock(name, parts, { kind: 'search', path: parts, name });
};

/** Whether the full circuit misses a law by so little that a larger miss beside it says all that matters: by
 *  less than 1 mV for a voltage, and by less than 0.1 % for anything else. */
function isSmallMiss({ relation: { law }, lhs, rhs }: SimplificationCost): boolean {
  if (!law) return false;
  const isVoltage = law.kind === 'gate' || law.kind === 'drop';
  return Math.abs(lhs - rhs) < 1e-3 * (isVoltage ? 1 : Math.max(Math.abs(lhs), Math.abs(rhs)));
}

/** Why the simplified circuit has no value for a voltage (SimplifiedReport.undetermined). */
export const undeterminedText = (name: string): Line =>
  t`${WITH_IGNORED}, no current depends on ${solvedName(name)}.`;

/**
 * Every statement about a sheet's simplified circuit (SimplifiedReport). Each says which circuit it
 * is about. Where every solved param was found there: their values, how each declaration reads its
 * devices, that the values are not the design, and each relation of the top sheet that the full
 * circuit holds outside its tolerance at those values. Otherwise: each search or device that failed
 * there, with its own text and its fix. The verdict never reads any of this. With `rows`,
 * the view has a row for each declaration and for each value, found or not, so no sentence repeats them.
 * With `decides`, the verdict rests on a proof of this circuit (Verdict.circuit) and says what the tool
 * found for the full circuit, so no sentence here says anything of it.
 */
export function simplifiedText(
  r: SimplifiedReport,
  opts: { rows?: boolean; decides?: boolean } = {},
): FindingText {
  // The report opens by naming each declaration it reads under, by its label.
  const lines: Line[] = r.declared.length && !opts.rows ? [t`${underText(r.declared)}.`] : [];
  const close = opts.decides ? [] : [t`The full circuit is solved apart from this.`];
  const st = r.start;
  const names = (ns: readonly string[]): Line => andLines(ns.map((n) => [nm(n)]));
  // The voltages that were searched for in turn, because the search for all of them together gave no answer. Each was
  // held at its value here where the full circuit's wiring allows it, else at the middle of its range.
  const from = st ? st.from.filter((n) => st.grouped.includes(n)) : [];
  const middle = st ? st.middle.filter((n) => st.grouped.includes(n)) : [];
  const kept = (ns: readonly string[]): Line =>
    ns.length > 1
      ? t`Until each was found, ${names(ns)} were kept`
      : t`Until it was found, ${names(ns)} was kept`;
  const inTurn: Line[] = st?.grouped.length
    ? [
        t`On the full circuit, the search for ${andLines(shortened(st.grouped.map((n) => [nm(n)])))} together gave no answer.`,
        t`So they were searched for in turn.`,
        t`${kept(from)} at ${from.length > 1 ? 'the simplified values' : 'its simplified value'}.`,
        ...(middle.length
          ? [
              t`${kept(middle)} at the middle of ${middle.length > 1 ? 'their ranges' : 'its range'}.`,
            ]
          : []),
        ...(st.refused ?? [])
          .filter((f) => st.grouped.includes(f.name))
          .flatMap((f) => [
            t`On the simplified circuit, ${nm(f.name)} is ${quantityText(f.value, f.unit)}, ${f.side} node ${nm(f.wire)} at ${quantityText(f.at, f.unit)}.`,
            t`The full circuit's wiring puts it ${f.side === 'below' ? 'above' : 'below'} that node, so it was kept at the middle of its range.`,
          ]),
      ]
    : [];
  // A device that the full circuit cannot size at the simplified values leaves nothing to start from.
  const unsized = (st?.unsized ?? []).map(({ device }) => [nm(device)]);
  if (unsized.length && !st!.settled)
    inTurn.push(
      t`The full circuit cannot size ${andLines(unsized)} at these values, so its search did not start from them.`,
    );
  if (r.outcome === 'not-separated') {
    for (const g of r.together ?? [])
      lines.push(t`With the declared simplifications, ${names(g)} still read each other.`);
    if (r.separatedBy?.length)
      // Each engine-evaluated simplification is the bare form here: the one the sheet can declare.
      lines.push(t`Declaring ${simplificationPhrase('own-gate')} on the sheet separates them.`);
    lines.push(t`The engine did not search the simplified circuit.`);
    lines.push(...inTurn, ...close);
    return finding(SIMPLIFIED_NAME, unlinked(lines));
  }
  // The sheet's own solved params, searched one at a time in the analysis's order.
  if ((r.order?.length ?? 0) > 1)
    lines.push(t`On the simplified circuit, the engine searched ${names(r.order ?? [])} in turn.`);
  if (r.outcome === 'order-failed') {
    for (const c of r.changed ?? [])
      lines.push(
        t`On the simplified circuit, the constraint of ${nm(c.name)} no longer held when read again after the last search.`,
      );
    lines.push(t`The simplified solution is not used.`);
    lines.push(...inTurn, ...close);
    return finding(SIMPLIFIED_NAME, unlinked(lines.map(upperFirst)));
  }
  if (r.outcome === 'found') {
    // A view that shows the values itself leaves their sentences out.
    const values = Object.entries(opts.rows ? {} : r.values).map(
      ([k, v]) => t`${solvedName(k)} = ${quantityText(v, r.units?.[k])}`,
    );
    // Three values to a line, so a sheet that solves many reads one sentence at a time.
    for (let k = 0; k < values.length; k += 3)
      lines.push(
        k === 0
          ? t`The simplified circuit has ${andLines(values.slice(k, k + 3))}.`
          : t`The simplified circuit also has ${andLines(values.slice(k, k + 3))}.`,
      );
    if (!opts.rows) lines.push(...(r.undetermined ?? []).map(undeterminedText));
    if (!opts.rows) lines.push(...r.declared.map((d) => readAtText(d, r.declared.length > 1)));
    lines.push(t`A diode-connected transistor is the same on both circuits.`);
    lines.push(t`These values are not the design, which is solved on the full circuit.`);
    lines.push(...inTurn);
    if (st) {
      const times = st.repetitions === 1 ? '1 repetition' : `${st.repetitions} repetitions`;
      if (!st.settled) lines.push(t`The full circuit did not find every value.`);
      else if (st.repetitions !== undefined) lines.push(t`The full circuit settled in ${times}.`);
    }
    const cost = r.cost ?? [];
    // A device the full circuit cannot size at these values leaves the relations that read it
    // without a cost, so nothing is said to hold.
    for (const u of r.unread ?? []) {
      lines.push(t`At these values the full circuit cannot size ${partName(u.device)}.`);
      if (u.outside) lines.push(...outsideTableText(u.outside));
    }
    if (
      !r.unread?.length &&
      cost.length &&
      cost.every((c) => Math.abs(c.lhs - c.rhs) <= c.tolerance)
    )
      lines.push(t`The full circuit meets its equations at these values too.`);
    const missed = cost.filter((c) => Math.abs(c.lhs - c.rhs) > c.tolerance);
    if (missed.length) lines.push(t`The full circuit does not meet its equations at these values.`);
    const large = missed.filter((c) => !isSmallMiss(c));
    for (const { relation, lhs, rhs } of large.length ? large : missed)
      lines.push(t`${offText(relation.law, lhs, rhs, true)}.`);
    return finding(SIMPLIFIED_NAME, unlinked(lines.map(upperFirst)));
  }
  const ownGate = r.declared.some((d) => d.vds === 'own-gate');
  for (const i of r.items) {
    if (i.status !== 'failed') continue;
    const ref = { kind: i.kind, path: i.path, name: i.name };
    const what = withheldClause(pointerTo(i));
    lines.push(t`${what} on the simplified circuit.`);
    // A cause without a reason of its own would only say this again.
    const again = lineText(upperFirst(t`${what}.`));
    const cause = opts.rows ? withDrainSizes(i.cause) : i.cause;
    lines.push(...textOf(cause, ref).segments.filter((l) => lineText(l) !== again));
    // A proof on this circuit is about this circuit: the full circuit keeps couplings it drops.
    if (i.cause.kind === 'no-solution' && !opts.decides)
      lines.push(
        t`This proves nothing about the full circuit, which has the couplings this one drops.`,
      );
    // A device read at its own gate voltage past the drain voltages its table holds: the fix is
    // a typed drain voltage.
    if (ownGate && readsDrainOutside(i.cause)) lines.push(t`Type a V_DS in that range.`);
  }
  // Only the voltage that nothing sets could bring the balance. So where there is one, the balance is at its node.
  const free = (r.undetermined ?? []).flatMap(
    (n) => nodeOfName(n.split(PATH_SEP).pop() ?? '') ?? [],
  );
  for (const { path, law } of r.unmet ?? []) {
    const at = path.length ? t` in block ${blockSegment(path)}` : t``;
    const node = free.length === 1 ? free[0] : law.kind === 'currents' ? law.node : undefined;
    const what =
      node !== undefined
        ? t`the currents at ${nm(node)}${at} can't balance`
        : law.kind === 'currents'
          ? t`${currentsOf(law)}${at} can't balance`
          : t`${lawLine(law)}${at} can't hold`;
    lines.push(t`${WITH_IGNORED}, ${what}.`);
  }
  if (!r.unmet && !r.items.some((i) => i.status === 'failed'))
    lines.push(t`The engine found no design on the simplified circuit.`);
  lines.push(...inTurn, ...close);
  return finding(SIMPLIFIED_NAME, unlinked(distinctLines(lines.map(upperFirst))));
}

/** Lines whose names link to no item: every item of a result is the full circuit's, so a name in a
 *  statement about the simplified circuit is plain text, never a way to the full circuit's card. */
function unlinked(lines: readonly Line[]): Line[] {
  return lines.map((l) => l.map(({ ref: _ref, ...s }) => s));
}
