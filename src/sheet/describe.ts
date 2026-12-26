// Every text a reader sees about an item's cause, built from the cause's data in one place. The
// code that produces a result writes data, never these sentences, so the app and a script read the
// same words, and a change of wording is a change here alone.

import type { AxisGap, LevelRefusal, NetlistAbout, OutsideTable, PlacementFault } from '../types';
import { OP_SELECTORS } from '../device';
import { nodeCapacitanceName, nodeIn, nodeOfName, nodeVoltageName } from '../expr';
import { BASE_QUANTITIES, DERIVED_QUANTITIES } from '../namespace';
import { UNIT_SPACE, andList, spellUnit, withMinus } from '../units';
import { headroomLabel, leastHeadroomFor } from './lines';
import {
  apartText,
  checkMarginText,
  meantLength,
  millivoltText,
  quantityText,
  sideText,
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
import {
  BIAS_AXES,
  AXES_LOCATION,
  FORMAT_VERSION,
  GROUND,
  MIN_WIDTH_CHECK_ID,
  OWN_DEVICE,
  PATH_SEP,
  SIMPLIFICATION_NAMES,
  PROVIDE_SEP,
  addressOf,
  childPath,
  splitProvide,
  withAddresses,
  type CheckOp,
  type MissingEnd,
  type OtherValue,
  type SimplificationCost,
  type SimplificationRead,
  type SheetResult,
  type SimplifiedReport,
  type NodeInRange,
  type SourceRead,
  type SolveRange,
  type TreeSizings,
  withDots,
  type VoltageFrom,
} from './types';
import type {
  Attributes,
  CannotEvaluateData,
  Cause,
  CauseName,
  DesignVerdict,
  DidNotSettleData,
  NoPointData,
  SeveralPointsData,
  FailsData,
  HeldVoltage,
  SizedVerdict,
  Item,
  ItemRef,
  Law,
  LimitData,
  NotDeterminedData,
  NotReadData,
  NodeBeyond,
  OutsideRangeData,
  TypedValue,
  OutsideTableData,
  NoSolutionRead,
  SampleStop,
  SearchData,
  SearchEnd,
  SearchStep,
  StatementFalseData,
  UnevaluableAt,
  UnevaluablePoint,
  UnresolvedDevice,
  Verdict,
  WithheldOn,
} from './states';
import {
  heldIn,
  holdWaitsOn,
  isFingerProblem,
  isWithinTableError,
  pointerTo,
  rootsFirst,
} from './states';
import { endEntryNotWellFormed, isProof } from './verdict';
import { incompleteOn } from './states';
import { versionsRead } from './nodes';
import type { Blocker, StructureFinding, StructureProblem } from './gate';
import type { NoNumber } from './nonumber';
import type { OnePointReason } from './onepoint';
import type { ProofDirection, ProofGap, ProofReason, TableErrorReason } from './proof';
import type { StatementPlace } from './relations';
import type { NoMeanings } from './structure';
import type { CurrentReason, TableCheckRecord } from './tablecheck';
import { isRatio } from './laws';
import { MOST_POINTS } from './severalpoints';
import type { ErrorSource, ReadBetween } from './tableshift';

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
 *  (`unswept`), or one the sheet states no value on. The device is named by `ref`, else as the
 *  sheet's own. */
export const gapsMessage = (
  gaps: readonly AxisGap[],
  unswept: boolean,
  bySimplification: boolean,
  ref: ItemRef = { kind: 'device', path: [], name: 'givens' },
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
 *  sweep its givens use (SizingReport.unswept): why, as a paragraph that names the device by its
 *  block path. Empty when every device had the data it asked for. Consulted before any reading of
 *  the run's other failures: with a device missing, what the rest of the design then did is not a
 *  finding about the design. */
export function refusedIn(res: TreeSizings, path: readonly string[] = []): string[] {
  const s = res.sizing;
  return [
    ...(s?.unswept?.length
      ? [
          gapsMessage(
            s.gaps ?? gapsNamed(s.unswept.join(', ')),
            true,
            s.bySimplification === true,
            {
              kind: 'device',
              path,
              name: 'givens',
            },
          ),
        ]
      : []),
    ...(res.blocks ?? []).flatMap((c) => refusedIn(c, [...path, c.name])),
  ];
}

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
   *  words of the sentence. */
  readonly kind: 'text' | 'name' | 'expr' | 'value';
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
  'cannot-evaluate': 'cannot be calculated',
  'no-solution': 'no solution (proved)',
  'no-crossing': 'no solution found (not proved)',
  'none-in-range': 'no solution in the stated range',
  'no-point': 'no solution found',
  'several-points': 'several operating points',
  'did-not-settle': 'did not settle',
  limit: 'did not settle',
  'statement-false': 'statement is false',
  'outside-range': 'outside its range',
  fails: 'fails',
};

/** The word each verdict reads, in lower case as the item texts are: every design verdict, every
 *  verdict at a checked point, and `not-calculated` for a range end or a block that has no verdict, as
 *  the engine did not calculate it. A design and a checked point share the words `non-compliant` and
 *  `undetermined`. Every reader takes a verdict's word from here, and the words still open are
 *  changed here alone. */
export const VERDICT_WORDS: Readonly<
  Record<DesignVerdict | SizedVerdict | 'not-calculated', string>
> = {
  feasible: 'feasible',
  'non-compliant': 'non-compliant',
  infeasible: 'infeasible',
  borderline: 'borderline',
  undetermined: 'undetermined',
  compliant: 'compliant',
  'no-operating-point': 'no operating point',
  'not-calculated': 'not calculated',
};

/** What an item that is withheld reads (the word of a verdict not calculated, VERDICT_WORDS), and
 *  what a checked point or range end that was not run reads. */
export const WITHHELD_NAME = VERDICT_WORDS['not-calculated'];
export const NOT_ASKED_NAME = 'not run';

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
  /** The text without the lines that advise a change, where `fix` is given; the whole text where
   *  it is not. A reader that shows `fix` shows these lines before it. */
  readonly body: readonly Line[];
  readonly bodyLines: readonly string[];
  /** What the tool tried, where the text gives the reason without it. A reader shows it apart. */
  readonly tried?: readonly Line[];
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

/** A finding as one paragraph: its lines, then the fix it names, then what the tool tried. */
export const findingMessage = (f: FindingText): string =>
  [...findingLines(f), ...(f.tried ?? [])].map(lineText).join(' ');

const finding = (
  name: string,
  segments: readonly Line[],
  fix?: Line,
  tried?: readonly Line[],
): FindingText => {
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
    ...(tried ? { tried } : {}),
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
export function notSupportedLine(v: Verdict<string>): Line | undefined {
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
  W: { one: 'width', many: 'widths', unit: 'm' },
  id: { one: 'drain current', many: 'drain currents', unit: 'A', symbol: 'I_D' },
  gm: { one: 'transconductance', many: 'transconductances', unit: 'S' },
  gm_id: { one: 'gm/ID', many: 'values of gm/ID', unit: 'S/A' },
  vstar: { one: 'V*', many: 'values of V*', unit: 'V' },
};
const quantityWords = (q: string): QuantityWords =>
  QUANTITY_WORDS[q] ?? { one: q, many: `values of ${q}` };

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

const isOwnDevice = (device: string): boolean => device === '' || device === 'givens';

/** A device as a reader reads it, by the path a record names it with: the sheet's own, or the
 *  part a block is. */
const partName = (device: string): Line =>
  isOwnDevice(device)
    ? t`the device of this sheet`
    : t`transistor ${nm(device, { kind: 'device', path: device.split('.'), name: 'givens' })}`;

/** Any item as the subject of a sentence names it. */
const itemName = (r: ItemRef): Line => {
  if (r.kind === 'sheet') return r.path.length ? t`block ${blockSegment(r.path)}` : t`the sheet`;
  if (r.kind === 'device') {
    const own = r.name === '' || r.name === 'givens';
    return own && r.path.length ? partName(r.path.join('.')) : partName(r.name);
  }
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
const capitalized = (l: Line): Line => {
  const [first, ...rest] = l;
  return first?.kind === 'text'
    ? [{ kind: 'text', text: first.text.charAt(0).toUpperCase() + first.text.slice(1) }, ...rest]
    : l;
};

/** Whether a side is a single name, which a sentence can quote; a longer expression is named by
 *  its place, and shown once in its own line. */
const isName = (s: string): boolean => /^[A-Za-z_][\w.]*$/.test(s.trim());

/** The two sides of a relation as a sentence names them: each by its name where it is one, and
 *  both by their place where either is an expression. */
const sidesOf = (r: { lhs: string; rhs: string }): { lhs: Line; rhs: Line } =>
  isName(r.lhs) && isName(r.rhs)
    ? { lhs: nameText(r.lhs), rhs: nameText(r.rhs) }
    : { lhs: t`the left side`, rhs: t`the right side` };

/** What a proof takes of a transistor past an end of its table. Both lines are right too for a p-channel
 *  transistor, whose table can have negative voltages. */
const pastTableLines = (p?: Extract<ProofDirection, { shown: true }>): Line[] =>
  (p?.past ?? []).map(({ device, axis, end, side }) => {
    const [part, at] = [partName(device), quantityText(end, 'V')];
    const past = side === 'above' ? 'Above' : 'Below';
    return axis === 'vgs'
      ? t`${past} V_GS = ${at}, the current only falls, so ${part} has at most twice its current there.`
      : t`${past} V_SB = ${at}, the body effect only adds to the V_GS that ${part} needs for its gm/ID.`;
  });

/** Why a relation has no root in the range searched: the parts where a transistor is outside its region,
 *  and what the left side minus the right side does in the others. */
function noRootLines(
  d: SearchData & NoSolutionRead,
  p?: Extract<ProofDirection, { shown: true }>,
): Line[] {
  const { lhs, rhs } = sidesOf(d.relation);
  const U = unknownName(d);
  const [g0, g1] = d.ends.map((e) => e.lhs - e.rhs);
  const outside = p?.outside ?? [];
  const apart = d.relation.law ? t`the difference` : t`${lhs} minus ${rhs}`;
  const [from, to] = d.range.wiring?.range ?? d.searched;
  const left = outside.reduce((rest, { at }) => rest - (at[1] - at[0]), to - from);
  if (outside.length)
    return [
      ...outside.map(
        ({ device, at }) =>
          t`With ${U} ${spanText(at[0], at[1], d.unit)}, ${partName(device)} is outside its region.`,
      ),
      left <= 1e-9 * (to - from)
        ? t`That is the whole range, so no solution exists.`
        : t`In the rest of the range, ${apart} is never zero, so no solution exists.`,
    ];
  if (d.relation.law)
    return [t`The difference is never zero in this range, so no solution exists.`];
  const side = g0 > 0 ? 'above' : 'below';
  if (!p?.way) return [t`${lhs} minus ${rhs} stays ${side} zero, so no solution exists.`];
  const way = p.way === 'rising' ? 'rises' : 'falls';
  const only = t`${lhs} minus ${rhs} only ${way} with ${U}`;
  const grows = g0 > 0 === (p.way === 'rising') ? 'grows' : 'shrinks';
  return [
    g0 * g1 > 0 ? t`${only}, so its size only ${grows}.` : t`${only}.`,
    t`It is ${side} zero at both ends, so no solution exists.`,
  ];
}

/** A search's relation as the subject of a sentence: "the constraint of k_x". */
const relationName = (d: SearchData): Line =>
  d.relation.field === 'hold'
    ? t`the hold on ${unknownName(d)}`
    : d.relation.field === 'solveFor'
      ? t`the equation of ${unknownName(d)}`
      : t`the constraint of ${unknownName(d)}`;

/** The line that shows a relation once, where a sentence names its sides by their place. */
function relationLine(d: SearchData): Line[] {
  if (isName(d.relation.lhs) && isName(d.relation.rhs)) return [];
  const U = unknownName(d);
  const what =
    d.relation.field === 'hold'
      ? t`The hold on ${U}`
      : d.relation.field === 'solveFor'
        ? t`The equation of ${U}`
        : t`The constraint of ${U}`;
  return [
    t`${what} is ${ex(`${sideText(d.relation.lhs).trim()} = ${sideText(d.relation.rhs).trim()}`)}.`,
  ];
}

/** Whether a search stepped in from an end of its range, so it did not read the whole of it. */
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

const steppedIn = (d: SearchData & NoSolutionRead): boolean => farStep(d, 0) || farStep(d, 1);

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

/** The lines that say where a failed search searched. Where it read its whole range: one
 *  sentence. Where it stepped in from an end: the range, the stretch it searched, and why each
 *  end stepped in. */
function searchedLines(d: SearchData & NoSolutionRead): Line[] {
  const { span, what } = rangeGiven(d);
  const range = spanText(span[0], span[1], d.unit);
  if (!steppedIn(d))
    return [
      d.stage === 'physical' && d.range.wiring
        ? d.range.wires?.[0]
          ? t`The engine searched ${range}, the whole range node ${nm(d.range.wires[0])} can take.`
          : t`The engine searched the full physical range of ${unknownName(d)}, ${range}.`
        : t`The engine searched ${what}, ${range}.`,
    ];
  // Each end stepped in far enough to matter has its own line, which says where the search stopped;
  // a line of the stretch searched would repeat them.
  const lines: Line[] = [t`${what} is ${range}.`];
  d.ends.forEach((e, k) => {
    if (!farStep(d, k as 0 | 1)) return;
    const past = `${k === 0 ? 'Below' : 'Above'} ${apartText(e.x, span[k], d.unit)}`;
    lines.push(
      e.steppedOutside
        ? t`${past}, ${partName(e.steppedOutside.device)} is outside its table.`
        : t`${past}, ${relationName(d)} gives no number.`,
    );
  });
  return lines;
}

/** An end of the stretch searched: by where the search stopped where it stepped in far enough to
 *  matter, otherwise "the low end" or "the high end". */
const endPlace = (d: SearchData & NoSolutionRead, k: 0 | 1): string =>
  farStep(d, k)
    ? `at ${apartText(d.ends[k].x, rangeGiven(d).span[k], d.unit)}`
    : k === 0
      ? 'at the low end'
      : 'at the high end';

/** A side's values at the two ends of the stretch searched. */
const endValues = (
  d: SearchData & NoSolutionRead,
  side: Line,
  a: number,
  b: number,
  unit?: string,
): Line =>
  t`${side} is ${quantityText(a, unit)} ${endPlace(d, 0)} and ${quantityText(b, unit)} ${endPlace(d, 1)}.`;

/** The left side at each end, where the two sides read the same at one of them in every digit a
 *  message quotes: how far apart they are there, since their values would read as a solution.
 *  Undefined where the values tell the sides apart. */
function nearlyEqualLines(
  d: SearchData & NoSolutionRead,
  lhs: Line,
  rhs: Line,
  unit?: string,
): Line[] | undefined {
  const near = d.ends.map((e) => quantityText(e.lhs, unit) === quantityText(e.rhs, unit));
  if (!near.some(Boolean)) return undefined;
  return d.ends.map((e, k) => {
    const place = upperText(endPlace(d, k as 0 | 1));
    return near[k]
      ? t`${place}, ${lhs} is ${quantityText(Math.abs(e.lhs - e.rhs), unit, 2)} ${e.lhs > e.rhs ? 'above' : 'below'} ${rhs}.`
      : t`${place}, ${lhs} is ${quantityText(e.lhs, unit)}.`;
  });
}

/** The lines every failed search gives: what has no solution, the relation where its sides are
 *  expressions, where the engine searched, and what the two sides read at the ends. */
function searchLines(c: NotFoundCause): Line[] {
  const d = c.data;
  const { lhs, rhs } = sidesOf(d.relation);
  const { unit } = d.relation;
  const [lo, hi] = d.ends;
  const U = unknownName(d);
  const lines: Line[] = [];
  if (c.kind === 'none-in-range' && d.stage === 'sheet') {
    lines.push(
      t`No value of ${U} ${spanText(d.searched[0], d.searched[1], d.unit)} makes ${lhs} equal to ${rhs}.`,
      ...relationLine(d),
      t`This range is the search range on the sheet, and the engine did not search outside it.`,
    );
  } else {
    lines.push(t`No value of ${U} makes ${lhs} equal to ${rhs}.`, ...relationLine(d));
    const a = d.range.author;
    const w = d.range.wiring?.range;
    if (d.stage === 'physical' && a && w && (a[0] !== w[0] || a[1] !== w[1]))
      lines.push(
        t`The search range on the sheet, ${spanText(a[0], a[1], d.unit)}, holds no solution.`,
        t`The engine then searched the physical range.`,
      );
    lines.push(...searchedLines(d));
  }
  // Where the left side is the unknown itself, its values at the ends are the range again.
  if (d.relation.lhs.trim() !== d.unknown)
    lines.push(
      ...(nearlyEqualLines(d, lhs, rhs, unit) ?? [endValues(d, lhs, lo.lhs, hi.lhs, unit)]),
    );
  lines.push(
    d.relation.rhsFixed
      ? t`${rhs} is ${quantityText(lo.rhs, unit)}.`
      : lo.rhs === hi.rhs
        ? t`${rhs} is ${quantityText(lo.rhs, unit)} at both ends.`
        : endValues(d, rhs, lo.rhs, hi.rhs, unit),
  );
  return lines;
}

// ── The searches of a sheet file ──────────────────────────────────────────────────────────────
//
// A sheet file says nothing about searches. So a text names what the value has to meet in the circuit
// (Law), and no expression that only the calculation has.

/** The program, as the text of a sheet file and that of an earlier sheet name it. */
const programIn = (d: SearchData | undefined): string => (d?.relation.law ? 'tool' : 'engine');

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
  kind === 'gate' ? t`V_GS of transistor ${nm(part)}` : t`the voltage across ${nm(part)}`;

/** The two sides of a line, with a number in the unit of the other side. */
const lineSides = ({ left, right, unit }: LineLaw): Line[] =>
  [left, right].map((side) => [
    ex(unit && Number.isFinite(Number(side)) ? quantityText(Number(side), unit) : side),
  ]);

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

/** What a value has to do to a law, as a verb and its object: "meets KCL at node out". */
function taskOf(law: Law, d: Pick<SearchData, 'unknown'>): { verb: string; what: Line } {
  if (law.kind !== 'currents') return { verb: 'meet', what: lawLine(law, d.unknown) };
  if (law.node !== undefined) return { verb: 'meet', what: t`KCL at node ${nm(law.node)}` };
  return law.parts.length > 1
    ? { verb: 'balance', what: currentsOf(law) }
    : { verb: 'give', what: t`${nm(law.parts[0] ?? '')} the current that KCL needs` };
}

/** What a value of a choice meets, in the fewest words that name it: "Rin", "KCL at node out". */
function targetOf(law: Law, unknown: string): { verb: string; what: Line } {
  if (law.kind === 'line') {
    const name = [law.left, law.right].find(isNameOfValue);
    if (name !== undefined) return { verb: 'meet', what: [nm(name)] };
  }
  return taskOf(law, { unknown });
}

/** Whether one side of a line is a name, and no number or expression. */
const isNameOfValue = (side: string): boolean =>
  /^[A-Za-z_][\w.]*$/.test(side) || nodeOfName(side) !== undefined;

/** That other values of a choice meet the same target as the one that was found, with how to take one of
 *  them: "24.1 µA meets Rin too. Narrow the range to take it." Without a typed range, such as at an inner
 *  node, a requirement decides: "Add a requirement on V(out) to take it." Values at which everything holds
 *  stand alone. Where there are none, the first of the others stands there with what does not hold. A line
 *  that does not stand in the row of the choice names it (`isApart`): "Narrow the range of I1 to take it." */
export function otherValueLines(
  {
    others = [],
    target,
    param,
    author,
  }: Pick<SolveRange, 'others' | 'target' | 'param' | 'author'>,
  unit: string | undefined,
  isApart = false,
): Line[] {
  if (!target) return [];
  const { verb, what } =
    'kind' in target
      ? targetOf(target, param)
      : { verb: 'meet', what: t`${ex(target[0])} = ${ex(target[1])}` };
  const whole = others.filter((o) => !o.breaks);
  if (whole.length) {
    const values = withSharedUnit(whole.map((o) => quantityText(o.value, unit)));
    const isOne = values.length === 1;
    const advice = author
      ? t`Narrow the range${isApart ? t` of ${nm(param)}` : ''}`
      : t`Add a requirement on ${nm(param)}`;
    return [
      t`${andLines(values.map((v) => t`${v}`))} ${isOne ? `${verb}s` : verb} ${what} too.`,
      t`${advice} to take ${isOne ? 'it' : 'one of them'}.`,
    ];
  }
  const [first] = others;
  if (!first?.breaks) return [];
  return [
    t`${quantityText(first.value, unit)} ${verb}s ${what} too, but ${missText(first.breaks)}.`,
  ];
}

/** What does not hold at another value of a choice (OtherValue.breaks). */
function missText(b: NonNullable<OtherValue['breaks']>): Line {
  switch (b.kind) {
    case 'region': {
      const part = b.device === OWN_DEVICE ? partName(b.device) : nm(b.device);
      return t`${part} is not in ${b.region === 'triode' ? 'the triode region' : 'saturation'} there`;
    }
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
  }
}

/** That a choice is found outside the values that the designer accepts for it, with the end of its range
 *  that it misses, and with the line or the law that gives it. It is one sentence, because the line of the
 *  verdict has only the first one: "M1.id = 20 µA needs I_tail = 40 µA, but its range ends at 10 µA." */
function outsideRangeText(d: OutsideRangeData, ref?: ItemRef): Line[] {
  if (d.typed) return [contradictionText(d.typed, d, ref)];
  if (d.node) return beyondText(d, d.node, ref);
  const { value, unit, end, limit, law, proved = NaN } = d;
  const name = ref?.name ?? '';
  const isLow = end === 'min';
  // A line that only sets another quantity to the choice says nothing about its value.
  const isCopy = law?.kind === 'line' && [law.left, law.right].includes(name);
  const by =
    law?.kind !== 'currents'
      ? law && !isCopy && lawLine(law)
      : law.node !== undefined
        ? t`KCL at node ${nm(law.node)}`
        : t`KCL for ${currentsOf(law)}`;
  const number = apartText(value ?? proved, limit, unit);
  const size = t`${isLow ? 'at most' : 'at least'} ${number}`;
  const is =
    value !== undefined
      ? t`${nm(name, ref)} = ${number}`
      : t`${nm(name, ref)} ${by ? 'of' : 'must be'} ${size}`;
  const inside = ref?.path.length ? t` in block ${blockSegment(ref.path)}` : t``;
  const range = t`its range ${isLow ? 'starts' : 'ends'} at ${quantityText(limit, unit)}`;
  return [t`${by ? t`${by} needs ` : t``}${is}${inside}, but ${range}.`];
}

/** That the voltage of a node lies where the circuit cannot take it, and what gives the node that voltage:
 *  "V(mir) = −3.4 mV, but node mir can take only 0 V to 1.01 V." */
function beyondText(
  { limit, tableError }: OutsideRangeData,
  node: NodeBeyond,
  ref?: ItemRef,
): Line[] {
  const { volts, from } = node;
  const miss = quantityText(Math.abs(volts - limit), 'V', 2);
  return [
    canTakeLine(node, t`${nm(ref?.name ?? '', ref)}`),
    ...(from.gates.length ? needsLines([from], ref) : []),
    ...(tableError ? [missLine(miss, quantityText(tableError.error, 'V', 2))] : []),
  ];
}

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
function contradictionText(
  typed: readonly TypedValue[],
  { proved = NaN, unit }: OutsideRangeData,
  ref?: ItemRef,
): Line {
  const values = typed.map((x) => t`${nm(x.name)} = ${quantityText(x.value, x.unit, 4)}`);
  const part = t`${transistorOf(ref)}`;
  const needs = t`${unit === 'V' ? 'a V_DS of ' : ''}${quantityText(proved, unit)}`;
  return values.length > 1
    ? t`${andLines(values)} contradict each other, because ${part} would need ${needs}.`
    : t`${values[0]} is not possible, because ${part} would need ${needs}.`;
}

/** The transistor that an item is about, by its path from the top sheet. */
const transistorOf = (ref?: ItemRef): Segment => nm(ref?.path.join(PATH_SEP) ?? '', ref);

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
    const what = law.kind === 'gate' ? 'V_GS' : 'voltage';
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

/** Whether a table that goes further could hold the solution: the search came closest where the table
 *  ends, and what is missing there is small. A voltage can still move by the part of the range that the
 *  search left out. */
function tableCanHelp(d: SearchData & NoSolutionRead, law: Law): boolean {
  const k = closestEnd(law, d);
  const end = d.ends[k];
  const out = end.steppedOutside;
  // No table holds a drain-source voltage below zero.
  if (!out || (out.asked < 0 && out.held[0] === 0)) return false;
  if (law.kind === 'line') return true;
  const isNear = law.kind === 'currents' ? NEAR_BALANCE : Math.abs(rangeGiven(d).span[k] - end.x);
  return distance(law, end) <= isNear;
}

/** What the designer can change where no value of a sheet file is found, and undefined where the reason
 *  names no one change. Where the search held other voltages at trial values, these can be what took a
 *  transistor past the end of its table, so a wider table is no advice. */
function fileFix(d: SearchData & NoSolutionRead, law: Law, ref?: ItemRef): Line | undefined {
  if (d.ended.kind === 'flat' || d.ended.kind === 'hold-flat') return undefined;
  if (d.direction?.shown)
    return smallerGates(d.direction.currentSource?.takes, [], d.direction.source, ref);
  // A value inside the range that comes closest says that a wider one is no help.
  if (d.stage === 'sheet')
    return d.ends.includes(closestPoint(law, d))
      ? t`Widen the range of ${unknownName(d)}.`
      : undefined;
  if (d.given?.length) return separateFix(d.set, undeclared(d.separatedBy ?? [], d.declared, ref));
  const out = d.ends[closestEnd(law, d)].steppedOutside;
  if (out && tableCanHelp(d, law))
    return widerTable(out.device, out.quantity.toLowerCase(), out.held, out.asked < out.held[0]);
  if (d.range.from === 'table')
    return d.ends.includes(closestPoint(law, d)) ? beyondTable(d) : undefined;
  const why = d.direction?.shown === false ? d.direction.reason : undefined;
  if (why?.kind === 'table-error') return hintOf(why.source);
  return law.kind === 'currents' && law.node !== undefined
    ? t`Change a size or a current at node ${nm(law.node)}.`
    : undefined;
}

/** The quantity that a transistor is read at beyond its table, by its symbol, and the end that it passes:
 *  "V_DS of transistor M1 is 1.8 V, and its table ends at 1.5 V." Where a search stops at the end (`at`,
 *  the value that it stopped at), it is "below 0 V, and its table starts there". */
function pastTableEnd(d: OutsideTableData, ref: ItemRef | undefined, at?: string): Line {
  const { one, unit, symbol = one } = quantityWords(d.quantity.toLowerCase());
  const isBelow = d.asked < d.held[0];
  const end = quantityText(d.held[isBelow ? 0 : 1], unit);
  const ends = isBelow ? 'starts' : 'ends';
  const what = t`${symbol} of ${partOutside(d, ref)} is`;
  if (at === undefined) return t`${what} ${askedText(d)}, and its table ${ends} at ${end}`;
  return at === end
    ? t`${what} past the ${isBelow ? 'start' : 'end'} of its table`
    : t`${what} ${isBelow ? 'below' : 'above'} ${end}, and its table ${ends} there`;
}

/** The range that a value of a sheet file was searched in, and why the search stopped before an end of it. */
function fileRangeLines(d: SearchData & NoSolutionRead): Line[] {
  const { span } = rangeGiven(d);
  const wire = d.range.wires?.[0];
  const what =
    d.stage === 'physical' && wire
      ? t`all that node ${nm(wire)} can take`
      : d.stage === 'table'
        ? heldInTable(d)
        : t`the range of ${unknownName(d)} in the sheet`;
  const a = d.range.author;
  return [
    ...(d.stage === 'physical' && a && (a[0] !== span[0] || a[1] !== span[1])
      ? [t`No solution lies ${spanText(a[0], a[1], d.unit)}, the range in the sheet.`]
      : []),
    d.between
      ? t`The tool read ${String(d.between.length + 2)} values ${spanText(span[0], span[1], d.unit)}, ${what}.`
      : t`It searched ${spanText(span[0], span[1], d.unit)}, ${what}.`,
    ...d.ends.flatMap((e, k): Line[] => {
      if (!farStep(d, k as 0 | 1)) return [];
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
    }),
  ];
}

/** The current source that alone keeps a node within its range where a search misses. */
const currentSourceOf = (d: ProofDirection | undefined): SourceRead | undefined =>
  d?.shown
    ? d.currentSource
    : d?.reason.kind === 'table-error'
      ? d.reason.currentSource
      : undefined;

/** The lines about a search that only a current source stops. Its own text says that and leaves them out. */
function triedLines(f: Finding): Line[] | undefined {
  if (f.kind !== 'no-solution' && f.kind !== 'no-crossing') return undefined;
  const { relation, direction } = f.data;
  return relation.law && currentSourceOf(direction) ? searchedText(f, relation.law) : undefined;
}

type NotFoundCause = Extract<Cause, { kind: 'no-solution' | 'no-crossing' | 'none-in-range' }>;

/** Why no value was found for an unknown of a sheet file. */
function notFoundText(c: NotFoundCause, law: Law, ref?: ItemRef): Line[] {
  const d = c.data;
  const source = currentSourceOf(d.direction);
  if (!source) return searchedText(c, law);
  const { x, lhs, rhs } = d.ends[closestEnd(law, d)];
  const reason = d.direction?.shown === false ? d.direction.reason : undefined;
  return [
    ...sourceLines({ name: source.name }, ref),
    t`At ${unknownName(d)} = ${quantityText(x, d.unit)}, ${offText(law, lhs, rhs)}.`,
    ...(reason?.kind === 'table-error' ? tableErrorLines(d, reason) : []),
  ];
}

/** What a search that found no value tried, and how close it came. */
function searchedText(c: NotFoundCause, law: Law): Line[] {
  const d = c.data;
  const U = unknownName(d);
  const { verb, what } = taskOf(law, d);
  const at = ({ x }: SearchEnd): Line => t`${U} = ${quantityText(x, d.unit)}`;
  const off = ({ lhs, rhs }: SearchEnd): Line => offText(law, lhs, rhs);
  // Only a proof covers every value.
  const lines = [
    c.kind === 'no-solution'
      ? t`No ${U} ${verb}s ${what}.`
      : t`The tool found no ${U} that ${verb}s ${what}.`,
  ];
  if (d.ended.kind === 'flat')
    return [...lines, t`${U} does not change it.`, t`At ${at(d.ends[0])}, ${off(d.ends[0])}.`];
  // The two ends of a typed range say nothing about the values between them. The closer one comes first,
  // because the reason of a search around this one quotes only one of them.
  if (d.stage === 'sheet' && !d.between) {
    const k = closestEnd(law, d);
    lines.push(...[d.ends[k], d.ends[1 - k]].map((e) => t`At ${at(e)}, ${off(e)}.`));
  } else {
    const p = closestPoint(law, d);
    lines.push(t`It is closest at ${at(p)}, where ${off(p)}.`);
  }
  lines.push(...fileRangeLines(d));
  if (d.ended.kind === 'step')
    lines.push(
      t`The difference changes its sign at ${U} = ${quantityText(d.ended.at.x, d.unit)} without reaching zero.`,
    );
  const proof = d.direction?.shown ? d.direction : undefined;
  if (c.kind === 'no-solution') lines.push(...pastTableLines(proof), ...noRootLines(d, proof));
  // What the circuit or the table leaves open is for the designer to know. Any other gap in a proof is not.
  else if (
    d.direction?.shown === false &&
    ['free-node', 'table-error'].includes(d.direction.reason.kind)
  )
    lines.push(...proofReasonLines(d, d.direction.reason));
  const fix = c.kind === 'none-in-range' ? fileFix(d, law) : undefined;
  if (fix) lines.push(advice(fix));
  return [...lines, ...setLines(d), ...givenLines(d), ...nestedLines(d)];
}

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
      : t`The ${programIn(d)} kept ${nameText(o.name)} at ${quantityText(o.value, o.unit)} during this search.`,
  );

/** The words for a device quantity a proof names, by its key. */
const proofQuantity = (q: string): string =>
  q === 'id/W' ? 'current density' : quantityWords(q).one;

/** One table check a proof rests on, in one line. */
const checkLine = (c: TableCheckRecord): Line =>
  t`${upperFirst(partName(c.device))} was checked at every table point in its drain-current range, and between them.`;

/** That the tables do not decide a miss, because their own error can be as large, and which transistors
 *  are read between two stored lengths. */
function tableErrorLines({ relation }: SearchData, r: TableErrorReason): Line[] {
  const { miss = 0, error, gap, lengths } = r;
  const by = offByText(relation, miss);
  return [
    gap?.why === 'no-result'
      ? t`It misses by ${by}, but the tool found no value for the error of the tables there.`
      : missLine(by, error === undefined ? undefined : offByText(relation, error)),
    ...noErrorLines(gap),
    ...betweenLengthsLines(lengths),
  ];
}

/** Which transistors are read between two stored lengths. */
const betweenLengthsLines = (lengths: TableErrorReason['lengths']): Line[] =>
  groupsOf(lengths).map(([[{ at, points }], devices]) => {
    const [l, a, b] = [at, ...points].map((x) => quantityText(x, 'm'));
    const parts =
      devices.length > 1
        ? andLines(devices.map((device) => t`${nm(device)}`))
        : upperFirst(partName(devices[0]));
    return t`${parts} ${devices.length > 1 ? 'have' : 'has'} an L of ${l}, between the stored ${a} and ${b}.`;
  });

/** How far something misses, beside the error of the tables there. */
const missLine = (by: string, error: string | undefined): Line =>
  error === undefined
    ? t`It misses by ${by}, and the error of the tables there can be as large.`
    : t`It misses by ${by}, and the error of the tables there is up to ${error}.`;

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
    case 'supply':
      return [t`The sheet does not give the voltage of a supply.`];
    case 'limit':
      return [t`The tool reached its calculation limit before it could check this.`];
    default:
      return [];
  }
}

/** The reads at each length, with their transistors. */
function groupsOf(lengths: TableErrorReason['lengths']) {
  const by = new Map<number, TableErrorReason['lengths'][number][]>();
  for (const read of lengths) by.set(read.at, [...(by.get(read.at) ?? []), read]);
  return [...by.values()].map((reads) => [reads, reads.map((r) => r.device)] as const);
}

/** What to add to a table, so that a number is not read between the stored points `reads` of it. A length between
 *  two stored ones may not help, because a model can change at some lengths. The length of the read does. */
export function addToTable(axis: string, reads: readonly ReadBetween[]): Line {
  const { symbol, unit } = quantityWords(axis);
  const distinctOf = (values: readonly number[]): Line[] =>
    [...new Set(values)].sort((a, b) => a - b).map((x) => t`${quantityText(x, unit)}`);
  if (axis === 'l') {
    const at = distinctOf(reads.map((r) => r.at));
    return t`add ${at.length > 1 ? 'the lengths' : 'a length of'} ${andLines(at)} to the table`;
  }
  const steps = new Set(reads.map((r) => r.points.join()));
  return steps.size === 1
    ? t`add a ${nm(symbol ?? axis)} step between ${andLines(distinctOf(reads[0].points))} to the table`
    : t`add ${nm(symbol ?? axis)} steps to the table`;
}

/** What settles a miss that the tables leave open, or that rests on a length between two stored ones. */
export function simulateHint({ axis, reads, simulate }: ErrorSource): Line {
  if (!simulate) return addToTable(axis, reads);
  if (simulate === 'design') return t`simulate the design to find out`;
  const { device, at } = simulate;
  const part = device === '' || device === OWN_DEVICE ? partName(device) : [nm(device)];
  return t`simulate ${part} at L = ${quantityText(at, 'm')} to find out`;
}

/** That hint as the fix of a finding. */
const hintOf = (source: ErrorSource | undefined): Line | undefined =>
  source && capitalized(t`${simulateHint(source)}.`);

/** That nothing shows which way a relation moves with its unknown. */
const notOneWay = (d: SearchData): Line =>
  t`The engine did not show that ${sidesOf(d.relation).lhs} minus ${sidesOf(d.relation).rhs} only rises or only falls.`;

/** Why the table of a transistor doesn't show what a proof needs. */
function tableReasonLines(r: CurrentReason): Line[] {
  const part = partName(r.device);
  switch (r.kind) {
    case 'table-reach': {
      const w = quantityWords(r.axis);
      return [
        r.asked[0] === r.asked[1]
          ? t`${upperFirst(part)} needs a ${w.one} of ${quantityText(r.asked[0], w.unit)}.`
          : t`${upperFirst(part)} needs ${w.many} ${spanText(r.asked[0], r.asked[1], w.unit)}.`,
        t`Its table holds ${w.many} ${spanText(r.held[0], r.held[1], w.unit)}.`,
      ];
    }
    case 'table-shape':
      return [t`On the table of ${part}, the check does not read the axis ${nm(r.axis)}.`];
    case 'table-mixed': {
      const a = quantityWords(r.axis);
      const [v0, v1] = r.example.values;
      const vgs = r.example.at.vgs;
      const moves = t`it ${v1 > v0 ? 'rises' : 'falls'} from ${quantityText(v0, 'A')} to ${quantityText(v1, 'A')}`;
      const between = `${a.many} of ${quantityText(r.example.from, a.unit)} and ${quantityText(r.example.to, a.unit)}`;
      return [
        t`On the table of ${part}, the drain current both rises and falls along the ${a.one}.`,
        ...(vgs === undefined
          ? [t`Between ${between}, ${moves}.`]
          : [
              t`At a gate-source voltage of ${quantityText(vgs, 'V')}, ${moves}.`,
              t`That is between ${between}.`,
            ]),
      ];
    }
    case 'table-id-not-positive':
      return [
        t`On the table of ${part}, the drain current is not positive at a point the check reads.`,
      ];
  }
}

/** Why a search over the physical range is not a proof: the first condition that failed. */
function proofReasonLines(d: SearchData, r: ProofReason): Line[] {
  const U = unknownName(d);
  const { lhs, rhs } = sidesOf(d.relation);
  const oneWay = (why?: OnePointReason): Line[] =>
    why?.kind === 'table' && why.why.kind !== 'wrong-way'
      ? tableReasonLines(why.why)
      : [notOneWay(d)];
  switch (r.kind) {
    case 'both-ways': {
      const moving =
        r.device !== undefined && r.quantity !== undefined
          ? t`the ${proofQuantity(r.quantity)} of ${partName(r.device)}`
          : t`${lhs} minus ${rhs}`;
      return [
        t`The engine did not show which way ${moving} moves with ${U}.`,
        t`This is in the part of the range ${spanText(r.at[0], r.at[1], d.unit)}.`,
      ];
    }
    case 'near-zero':
      return [
        t`At ${U} = ${quantityText(r.at, d.unit)}, ${lhs} minus ${rhs} is too near zero.`,
        t`The engine could not show its sign there.`,
      ];
    case 'limit':
      return [
        t`The engine reached its calculation limit before it read the part of the range ${spanText(r.at[0], r.at[1], d.unit)}.`,
      ];
    case 'root':
      return [
        t`The relation has a solution with ${U} ${spanText(r.at[0], r.at[1], d.unit)}.`,
        t`The search did not land on it.`,
      ];
    case 'jump':
      return [t`The ${r.form} in ${ex(r.expr)} can jump as ${U} moves.`];
    case 'no-rule':
      return 'form' in r
        ? [t`The engine has no rule for the ${r.form} in ${ex(r.expr)}.`]
        : [
            t`The engine has no rule for how the ${proofQuantity(r.quantity)} of ${partName(r.device)} moves with ${U}.`,
          ];
    case 'sign':
      return [t`The engine did not show that ${ex(r.expr)} keeps one sign across the range.`];
    case 'unknown-name':
      return [t`The engine cannot follow ${nm(r.name)}.`];
    case 'table-turns':
      return [
        t`On the table of ${partName(r.device)}, the ${proofQuantity(r.quantity)} does not move one way with the gate-source voltage.`,
        t`This is at gate-source voltages ${spanText(r.vgs[0], r.vgs[1], 'V')}.`,
        t`One value of it can then stand for more than one gate voltage.`,
      ];
    case 'table-reach':
    case 'table-shape':
    case 'table-id-not-positive':
      return tableReasonLines(r);
    case 'circuit':
      return oneWay(r.why);
    case 'free-node': {
      const U = nameText(r.name);
      const by = r.source;
      const what =
        r.part !== undefined
          ? t`The part ${nm(r.part)}, which is not supported,`
          : by && t`${by.kind === 'I' ? 'Current' : 'Voltage'} source ${nm(by.name)}`;
      return [
        what
          ? t`${what} can take node ${nm(r.wire)} ${r.side} the other nodes.`
          : t`Nothing in the circuit stops node ${nm(r.wire)} from going ${r.side} the other nodes.`,
        t`A solution can then have ${U} outside the range that was searched.`,
      ];
    }
    case 'table-error':
      return tableErrorLines(d, r);
    case 'inner-range':
      return [
        t`${nameText(r.name)} is not the voltage of a node, so the engine has no physical range for it.`,
        t`The engine cannot show that no value of ${nameText(r.name)} outside its search range solves the pair.`,
      ];
    case 'group':
      // A member of a set that failed says it beside the set (setLines), with the fix.
      return d.set && d.set.length > 1
        ? []
        : [
            t`${U} is found together with ${andLines(r.members.filter((m) => m !== d.unknown).map((m) => [nm(m)]))} by repetition.`,
          ];
    case 'earlier':
      return [t`The relation reads ${nm(r.name)}, which is not shown to have only one solution.`];
    case 'landed': {
      const N = nm(r.name);
      switch (r.why) {
        case 'tolerance':
          return [
            t`The relation reads ${N}, which the engine found within its search tolerance.`,
            t`Within that tolerance the relation changes sign, so the engine could not exclude a root.`,
          ];
        case 'end':
          return [
            t`The relation reads ${N}, which the engine took at an end of its range by its tolerance.`,
            t`The engine has no bracket around that root, so it could not exclude a root of the relation.`,
          ];
        case 'chain':
          return [
            t`The relation reads ${N}, whose own search read other values that the engine found.`,
            t`The engine does not bound how far their search tolerance moves ${N}.`,
          ];
        case 'corner':
          return [
            t`At a value of ${N} within its search tolerance, a device is outside its table or not sized.`,
          ];
        case 'budget':
          return [
            t`The engine reached its calculation limit before it read ${N} at both ends of its search tolerance.`,
          ];
        case 'circuit':
          return [
            t`The engine did not show which way the relation moves as ${N} moves within its search tolerance.`,
            ...(r.circuit?.kind === 'table' ? oneWay(r.circuit) : []),
          ];
        case 'many':
          return [
            t`The relation reads ${N} and other values that the engine found, more than it checks at their search tolerance.`,
          ];
      }
      break;
    }
    case 'block-search':
      return [t`The relation reads ${nm(r.name)}, which is solved inside its block.`];
    case 'block':
      return [t`The search runs inside a block, whose inputs its parent may still be finding.`];
  }
}

/** For the outer search of a pair: that the engine searched for the inner member at each trial
 *  value of this one. */
function nestedLines(d: SearchData): Line[] {
  if (!d.nested) return [];
  const [outer, inner] = [unknownName(d), nameText(d.nested.inner)];
  return [
    ...(d.relation.law
      ? [
          t`${outer} and ${inner} depend on each other, so each try of ${outer} takes a whole search for ${inner}.`,
        ]
      : [
          t`${outer} and ${inner} depend on each other.`,
          t`At each value of ${outer} that the engine tried, it searched for ${inner}.`,
        ]),
    ...(d.nested.swapped
      ? [
          t`The ${programIn(d)} also searched the pair with ${inner} outside and ${outer} inside, and found nothing that way either.`,
        ]
      : []),
  ];
}

function noSolutionText(c: NotFoundCause, ref?: ItemRef): Line[] {
  const d = c.data;
  if (d.relation.law) return notFoundText(c, d.relation.law, ref);
  const { lhs, rhs } = sidesOf(d.relation);
  const U = unknownName(d);
  const e = d.ended;
  const span = spanText(d.ends[0].x, d.ends[1].x, d.unit);
  if (e.kind === 'flat') {
    const [lo, hi] = d.ends;
    const { unit } = d.relation;
    // Each side can move with the unknown while the two keep the same distance, as in x = x + 1.
    const apart = quantityText(Math.abs(lo.lhs - lo.rhs), unit);
    return [
      ...(lo.lhs === hi.lhs
        ? [
            t`${lhs} does not change with ${U}.`,
            ...relationLine(d),
            t`${lhs} is ${quantityText(lo.lhs, unit)} at both ends and the middle of the range ${span}.`,
          ]
        : [
            t`No value of ${U} brings ${lhs} closer to ${rhs}.`,
            ...relationLine(d),
            t`They are ${apart} apart at both ends and the middle of the range ${span}.`,
          ]),
      advice(
        t`Change ${relationName(d)} so that ${U} changes the difference between its two sides.`,
      ),
    ];
  }
  if (e.kind === 'hold-flat')
    return [
      t`${lhs} does not change with ${U} ${span}.`,
      t`The hold on ${U} does not determine ${U}.`,
    ];
  const lines = searchLines(c);
  if (e.kind === 'step')
    lines.push(
      t`${lhs} jumps past ${rhs} at ${U} = ${quantityText(e.at.x, d.unit)} without reaching it.`,
    );
  if (c.kind === 'no-solution') {
    const proof = d.direction?.shown ? d.direction : undefined;
    lines.push(...pastTableLines(proof), ...noRootLines(d, proof));
    if (d.direction?.shown) {
      if (d.direction.nested)
        lines.push(
          t`This holds for every value of ${nameText(d.direction.nested.inner)} that solves its own relation.`,
        );
      lines.push(...d.direction.checks.map(checkLine));
      if (d.direction.fullCircuit) lines.push(t`This proof is about the full circuit.`);
    }
  } else if (c.kind === 'no-crossing') {
    lines.push(t`This is not a proof.`);
    if (d.direction && !d.direction.shown) lines.push(...proofReasonLines(d, d.direction.reason));
    else if (e.kind === 'sign' && c.data.notProof === 'not-monotonic') lines.push(notOneWay(d));
  } else if (d.range.from === 'table') lines.push(advice(beyondTable(d)));
  else if (d.stage === 'sheet') lines.push(advice(t`Widen the search range of ${U}.`));
  return [...lines, ...setLines(d, ref), ...givenLines(d), ...nestedLines(d)];
}

/** What separates a set whose members depend on each other. The engine never applies it, so the app puts
 *  the button for it behind this sentence. */
export const SEPARATED_TEXT = 'With drain effects ignored, they no longer depend on each other.';

const separatingLines = (names: readonly string[]): Line[] =>
  names.length ? [t`${SEPARATED_TEXT}`] : [];

const simplificationLines = (d: DidNotSettleData, ref?: ItemRef): Line[] =>
  separatingLines(undeclared(d.simplifications, d.declared, ref));

/** A sentence's opening words, with the first letter upper case. */
const upperText = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** That no operating point was found, that no input gives the voltage that a circuit has to hold, or that nothing
 *  chooses one of several operating points, for the line that starts with the word of the verdict. Undefined where the verdict rests on something else too, and where
 *  its word says all of it (VERDICT_WORDS). */
export function noPointLine(v: Verdict<string>): Line | undefined {
  const causes = v.failed.map(({ cause }) => cause);
  const several = causes.find((c) => c.kind === 'several-points');
  if (several) return severalPointsClause(several.data);
  const point = causes.find((c) => c.kind === 'no-point' || heldIn(c).length);
  if (!point || !v.failed.every((f) => f.kind === 'search' && f.cause.kind !== 'outside-range'))
    return undefined;
  // A part of the circuit that has no solution by itself says more than one that has to hold a voltage.
  const held = causes.every((c) => heldIn(c).length) ? heldIn(point) : [];
  const isShown = isProof(point);
  const [one] = held;
  const but = isWithinTableError(point) ? t`, but the table error allows one` : [];
  if (!one) return isShown ? undefined : t`no operating point found${but}`;
  if (held.length > 1 || !one.by)
    return t`no operating point ${isShown ? '' : 'found '}with ${heldText(held, '=')}${but}`;
  const by = unknownName({ path: one.path, unknown: one.by });
  return t`no ${by} ${isShown ? 'gives' : 'found for'} ${heldText([one], '=')}${but}`;
}

/** Some node voltages with their values, for example "V(out) at 0.4 V". */
const heldText = (
  of: readonly Pick<HeldVoltage, 'path' | 'name' | 'value'>[],
  is: 'at' | '=' = 'at',
): Line =>
  andLines(
    of.map(
      ({ path, name, value }) =>
        t`${unknownName({ path, unknown: name })} ${is} ${quantityText(value, 'V')}`,
    ),
  );

/** That no values of some node voltages together are an operating point. A voltage that the sheet requires says more
 *  than the names of all of them. */
function noPointText(d: NoPointData): Line[] {
  const { members, direction, range, held = [], past, outside, othersFound } = d;
  const names = members.slice(0, 3).map(unknownName);
  if (members.length > 3) names.push(t`${String(members.length - 3)} more`);
  const [low, high] = range.map((v) => quantityText(v, 'V'));
  const others = othersFound ? [t`The other nodes have their voltages.`] : [];
  if (outside) {
    const { one, unit } = quantityWords(outside.quantity);
    const isBelow = outside.asked < outside.held[0];
    const end = t`${isBelow ? 'below' : 'above'} ${quantityText(nearEnd(outside), unit)}`;
    return [
      t`Where every transistor is inside its table, KCL has no solution${held.length ? t` with ${heldText(held)}` : []}.`,
      t`The ${one} of ${partOutside(outside)} may have to be ${end}, where its table ${isBelow ? 'starts' : 'ends'}.`,
      ...others,
    ];
  }
  const tried = [
    held.length
      ? t`KCL has no solution with ${heldText(held)}.`
      : t`KCL has no solution for ${andLines(names)} together.`,
    t`The tool went through every value${held.length ? t` of ${andLines(names)}` : []} from ${low} to ${high}.`,
    ...others,
  ];
  const reached = held.length === 1 ? atEndsLine(held[0]) : undefined;
  return [
    ...(reached ? [reached] : tried),
    ...(past
      ? [
          t`With ${heldText(past.values)} there is a solution, but the source ${unknownName({ path: past.source.path, unknown: past.source.name })} would then need less than 0 V across it.`,
        ]
      : []),
    ...(direction?.shown ? [] : allowedLines(direction?.reason)),
  ];
}

/** That a circuit can have another operating point, because not every one of these voltages was tried. */
export const untriedLine = (names: readonly Pick<SearchData, 'path' | 'unknown'>[]): Line =>
  t`Not every value of ${andLines(names.map(unknownName))} was tried. Another operating point is possible.`;

/** How many operating points a circuit has, and why none of them is taken. */
const severalPointsClause = (d: Omit<SeveralPointsData, 'members'>): Line =>
  d.untried
    ? t`another operating point is possible`
    : t`${String(d.points)} operating points${notTakenClause(d)}`;

/** Why the voltages of a circuit are not known, where it has several operating points or can have several. */
const severalPointsText = (d: SeveralPointsData): Line[] =>
  d.untried
    ? [
        t`The tool found one operating point, and it does not meet every requirement.`,
        untriedLine(d.members),
      ]
    : [t`The circuit has ${severalPointsClause(d)}.`];

/** Why none of several operating points is taken, as the end of a sentence. */
export function notTakenClause({
  points,
  passing,
  unknown,
}: Omit<SeveralPointsData, 'members'>): Line {
  if (points > MOST_POINTS) return t`, and the tool compares at most ${String(MOST_POINTS)}`;
  if (unknown) return t`, and ${String(unknown)} could not be calculated`;
  if (!passing) return [];
  if (passing.fits === points) return t`, and each meets every requirement`;
  const fits = String(passing.fits);
  return passing.by === 'region'
    ? t`, and ${fits} have every transistor in its stated region`
    : t`, and ${fits} meet every requirement`;
}

/** What chooses one of several operating points that meet every requirement. `on` is a voltage that is not the same at
 *  each of them. Undefined where more than a requirement is missing. */
export const choosesText = (
  { points, unknown, untried }: Omit<SeveralPointsData, 'members'>,
  on: Line,
): Line | undefined =>
  unknown || untried || points > MOST_POINTS
    ? undefined
    : t`Add a requirement on ${on} to choose one.`;

/** How far the input of a feedback loop can move the voltage that the loop has to hold. */
function atEndsLine({ path, name, by, atEnds }: NonNullable<NoPointData['held']>[number]) {
  if (!by || !atEnds) return undefined;
  const [output, input] = [name, by].map((unknown) => unknownName({ path, unknown }));
  const [low, high] = atEnds.map(
    (of) => t`${quantityText(of.output, 'V')} with ${input} at ${quantityText(of.input, 'V')}`,
  );
  return t`${output} is ${high}, and ${low}.`;
}

/** That the error of the tables allows a solution, or why it was not compared. */
function allowedLines(reason: TableErrorReason | undefined): Line[] {
  const { gap, lengths = [] } = reason ?? {};
  if (reason && !gap)
    return [t`The error of the tables allows a solution.`, ...betweenLengthsLines(lengths)];
  const why = noErrorLines(gap);
  return [
    t`The error of the tables may still allow a solution.`,
    ...(why.length ? why : [t`The tool did not compare it here.`]),
  ];
}

function didNotSettleText(d: DidNotSettleData, ref?: ItemRef): Line[] {
  const names = andLines(d.members.map(unknownName));
  const why = d.why;
  const program = programIn(d.members[0]);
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
      ...(m?.relation.law
        ? [
            t`${names} depend on one another, and the tool could not settle them.`,
            t`After ${why.sweeps === 1 ? 'one pass' : `${String(why.sweeps)} passes`} they still move. ${moved} moved by ${by} in the last one.`,
          ]
        : [
            t`${names} read each other, and the engine could not settle them.`,
            why.sweeps === 1
              ? t`The engine searched each of them once, and they still moved.`
              : t`The engine searched them in turn ${String(why.sweeps)} times, and they still moved.`,
            t`In the last pass, ${moved} moved by ${by}.`,
          ]),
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
      t`One search found no solution while the ${program} kept the others fixed.`,
      ...inner.slice(0, 1),
      ...simplificationLines(d, ref),
    ];
  }
  if (why.kind === 'verification') {
    const off = why.off.map((o) => {
      const m = d.members.find((x) => x.unknown === o.name);
      const law = m?.relation.law;
      if (law) {
        const { verb, what } = taskOf(law, m);
        const met = t`When the tool checked the solution, ${member(o.name)} did not ${verb} ${what}`;
        return o.lhs === undefined || o.rhs === undefined
          ? t`${met}.`
          : t`${met}, because ${offText(law, o.lhs, o.rhs)}.`;
      }
      if (o.lhs === undefined || o.rhs === undefined) {
        const { lhs, rhs } = m ? sidesOf(m.relation) : { lhs: [], rhs: [] };
        const none = o.lhs === undefined ? lhs : rhs;
        return none.length
          ? t`When the engine checked the solution for ${member(o.name)}, ${none} gave no number.`
          : t`When the engine checked the solution for ${member(o.name)}, a side gave no number.`;
      }
      const gap = quantityText(Math.abs(o.lhs - o.rhs), m?.relation.unit);
      return t`When the engine checked the solution, the two sides for ${member(o.name)} differed by ${gap}.`;
    });
    return [
      ...pair,
      ...(off.length
        ? off
        : [t`When the ${program} checked the solution, its two sides differed.`]),
    ];
  }
  return d.members[0]
    ? unevaluableLines(d.members[0], why.at)
    : [t`A relation of the search gives no number where the engine tried it.`];
}

/** What stopped the points a search tried: one reason for each item that failed there and its
 *  cause, in that cause's own first lines, after the values of the unknown it was found at. */
function stoppedBy(m: SearchData, points: readonly UnevaluablePoint[]): Line[] {
  const groups = new Map<string, { xs: number[]; lines: Line[] }>();
  for (const p of points)
    for (const f of p.failed) {
      const lines = linesOf(f.cause, f.ref).slice(0, 2);
      const key = `${f.ref.kind}:${itemName(f.ref)}:${lines.map(lineText).join('\n')}`;
      const g = groups.get(key) ?? { xs: [], lines };
      if (!g.xs.includes(p.x)) g.xs.push(p.x);
      groups.set(key, g);
    }
  return [...groups.values()].flatMap(({ xs, lines: [first, ...rest] }) =>
    first
      ? [
          t`At ${unknownName(m)} = ${andLines([...xs].sort((a, b) => a - b).map((x) => t`${quantityText(x, m.unit)}`))}, ${lowerFirst(first)}`,
          ...rest.map(upperFirst),
        ]
      : [],
  );
}

/** Where a search found its relation giving no number, and what it searched. */
function unevaluableLines(m: SearchData, at: UnevaluableAt): Line[] {
  if (m.relation.law) return notCalculableLines(m, m.relation.law, at);
  const { lhs, rhs } = sidesOf(m.relation);
  const span = spanText(m.searched[0], m.searched[1], m.unit);
  if (at.where === 'nowhere')
    return [
      setting(t`The engine searched ${unknownName(m)} ${span}.`),
      ...relationLine(m).map(setting),
      t`${relationName(m)} gives no number at any value that the engine tried.`,
      ...nestedLines(m),
      ...stoppedBy(m, at.points),
    ];
  if (at.where === 'one-point') {
    const x = quantityText(at.end.x, m.unit);
    const { steppedOutside: outside, steppedCause: cause, steppedBy: by } = at.end;
    const why = outside ? outsideTableText(outside, by) : cause ? linesOf(cause, by) : [];
    const past = at.stepped[0]?.side === 'below' ? 'Below' : 'Above';
    return [
      t`${relationName(m)} gives a number only at ${unknownName(m)} = ${x}.`,
      ...relationLine(m),
      t`The engine searched ${unknownName(m)} ${span}.`,
      ...(why.length ? [t`${past} ${x}, ${lowerFirst(why[0])}`, ...why.slice(1, 2)] : []),
      ...nestedLines(m),
    ];
  }
  return [
    t`${lhs} crosses ${rhs} between ${quantityText(at.between[0], m.unit)} and ${quantityText(at.between[1], m.unit)}.`,
    ...relationLine(m),
    t`${relationName(m)} gives no number at the values that the engine tried there.`,
    ...nestedLines(m),
    ...stoppedBy(m, at.points),
  ];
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
  if (cause.kind === 'outside-table') return [t`At ${U}, ${pastTableEnd(cause.data, ref)}.`];
  const [first, ...rest] = linesOf(cause, ref).slice(0, 2);
  return first ? [t`At ${U}, ${lowerFirst(first)}`, ...rest.map(upperFirst)] : [];
}

/** Where a search of a sheet file could not calculate what the value has to meet. */
function notCalculableLines(m: SearchData, law: Law, at: UnevaluableAt): Line[] {
  const U = unknownName(m);
  const { verb, what } = taskOf(law, m);
  if (at.where === 'crossing') {
    const [low, high] = at.between.map((x) => quantityText(x, m.unit));
    return [
      t`A ${U} between ${low} and ${high} ${verb}s ${what}.`,
      t`The tool could not calculate the circuit at the values that it tried there.`,
      ...furthestStop(m, at.points),
      ...nestedLines(m),
    ];
  }
  const span = spanText(m.searched[0], m.searched[1], m.unit);
  if (at.where === 'nowhere')
    return [
      t`The tool could not calculate the circuit at any ${U} that it tried, ${span}.`,
      ...furthestStop(m, at.points),
      ...nestedLines(m),
    ];
  const { x, lhs, rhs, steppedOutside: outside, steppedCause: cause, steppedBy: by } = at.end;
  const only = quantityText(x, m.unit);
  const why = outside ? t`${pastTableEnd(outside, by, only)}.` : cause && linesOf(cause, by)[0];
  const past = at.stepped[0]?.side === 'below' ? 'Below' : 'Above';
  return [
    t`The tool found no ${U} that ${verb}s ${what}.`,
    t`It could calculate the circuit only at ${U} = ${only}, where ${offText(law, lhs, rhs)}.`,
    ...(why ? [t`${past} ${only}, ${lowerFirst(why)}`] : []),
    ...nestedLines(m),
  ];
}

function limitText(d: LimitData, ref?: ItemRef): Line[] {
  const m = d.members[0];
  if (!m)
    return [
      d.limit === 'evaluations'
        ? t`The engine stopped after ${String(d.count)} calculations, because it reached its limit.`
        : t`A search stopped after ${String(d.count)} trial values, because it reached its limit.`,
    ];
  return d.limit === 'evaluations'
    ? [
        ...(m.relation.law
          ? [
              t`The tool stopped at its limit of ${String(d.count)} calculations, while it searched for ${unknownName(m)}.`,
            ]
          : [
              t`The engine stopped after ${String(d.count)} calculations, because it reached its limit.`,
              t`The last search was for ${unknownName(m)}.`,
            ]),
        ...nestedLines(m),
        advice(t`Raise the calculation limit in the solver settings.`),
      ]
    : [
        t`The search for ${unknownName(m)} stopped after ${String(d.count)} trial values, because it reached its limit.`,
        ...nestedLines(m),
        advice(t`Narrow the search range of ${unknownName(m)}.`),
        ...setLines({ ...m, set: d.set }, ref),
      ];
}

function statementFalseText(d: StatementFalseData): Line[] {
  const at = d.balance
    ? t`At the design point, ${ex(d.statement)} is ${quantityText(d.balance.reads, 'A')} and not zero.`
    : t`At the design point, ${ex(d.statement)} gives no number.`;
  return [
    t`The sheet sets ${inBlock(d.param, d.path)} by the statement that ${ex(d.statement)} is zero.`,
    at,
  ];
}

function notReadText(d: NotReadData, ref?: ItemRef): Line[] {
  // A device with no table to size on: what is wrong with it, as the verdict says it.
  if (d.device) {
    // A transistor is named by its name alone, and no block.
    const who =
      ref && (ref.kind === 'sheet' && ref.path.length ? [blockSegment(ref.path)] : itemName(ref));
    const has = who && t`${who} has`;
    const [why] = UNRESOLVED_TEXT[d.device.problem](nm(d.device.name), { ...d.device, has });
    return [upperFirst(t`${why}.`)];
  }
  const where = d.where.replace(/"/g, '');
  if (d.why === 'format' && d.field) return keyLines(keyHolder(d), d.field);
  const reason =
    d.why === 'format'
      ? d.declared !== undefined
        ? t`The sheet declares format version ${JSON.stringify(d.declared)}.`
        : t`The file is not in a sheet format that this app reads.`
      : d.why === 'reference'
        ? where && d.field?.value !== undefined
          ? t`Block ${nm(where)} refers to the sheet ${val(d.field.value)}, and the library holds no sheet of that name.`
          : where
            ? t`Block ${nm(where)} refers to a sheet, and the library holds no sheet of that name.`
            : t`The sheet refers to a sheet, and the library holds no sheet of that name.`
        : where
          ? t`The entry ${nm(where)} holds a value that is not valid.`
          : t`An entry of the sheet holds a value that is not valid.`;
  // A field of one entry that is not well formed: the entry, as its rule knows it.
  // A block that refers to a sheet the library does not hold: the block and the reference.
  if (d.why === 'reference' && where) return [reason];
  if (d.why === 'field' && d.entry && where)
    return (d.field && fieldLines(d.entry, where, d.field)) || [entryLine(d.entry, where)];
  const reads =
    d.why === 'format'
      ? [
          t`This app reads format version ${versionsRead(d.declared, !!where)} and sheets with no version.`,
        ]
      : [];
  return [t`The engine cannot read the sheet.`, reason, ...reads];
}

/** What holds a key that the format of the sheet does not read: a block, a param or the sheet. */
const keyHolder = (d: NotReadData): Line =>
  d.entry === 'block'
    ? t`block ${nm(d.where)}`
    : d.entry === 'param'
      ? [nm(d.where)]
      : t`the sheet`;

/** A key that the format of the sheet does not read. */
function keyLines(holder: Line, f: NonNullable<NotReadData['field']>): Line[] {
  const [key, two] = [nm(f.name), String(FORMAT_VERSION)];
  return f.problem === 'earlier-key'
    ? [t`${holder} has the key ${key}, and no sheet format reads it.`]
    : [
        t`${holder} has the key ${key}, and only format version ${two} reads it.`,
        t`The sheet gives no format version.`,
      ];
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
      entry === 'range-end' && where === AXES_LOCATION
        ? capitalized(t`${axisEnd(f)} is ${written}.`)
        : entry === 'range-end'
          ? t`Range end ${nm(where)} sets ${nm(f.key ?? '')} to ${written}.`
          : t`The sheet writes ${f.name} as ${written}.`,
      refusedLine(f.refused),
    ];
  }
  if (
    entry === 'param' &&
    f.name === 'class' &&
    f.problem === 'solved' &&
    f.relation !== undefined &&
    typeof f.value === 'string'
  )
    return f.relation === 'designConstraint'
      ? [
          t`${nm(where)} is marked ${f.value} and also has a constraint.`,
          t`Remove the mark or the constraint.`,
        ]
      : [
          t`${nm(where)} is marked ${f.value} and is also solved by a solve-for entry.`,
          t`Remove the mark or the solve-for entry.`,
        ];
  if (entry === 'param' && SEARCH_FIELDS.has(f.name)) return searchFieldLines(where, f);
  if (entry === 'simplification') return declarationLines(where, f);
  if (entry === 'device') return deviceFieldLines(where, f);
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

/** The fields that give a choice to the search, or say where and in which order it looks. */
const SEARCH_FIELDS: ReadonlySet<string> = new Set(['prefer', 'range', 'findOrder']);

/** What is wrong with a field that gives a choice to the search (SEARCH_FIELDS). */
function searchFieldLines(where: string, f: NonNullable<NotReadData['field']>): Line[] | undefined {
  const n = nm(where);
  switch (f.problem) {
    case 'preferred-end':
      return [t`The preferred end of ${n} is ${val(f.value)}, and it must be min or max.`];
    case 'solved':
      return [t`${n} has a preferred end, and the engine already solves it.`];
    case 'not-a-choice':
      return [t`${n} has a preferred end, and the sheet does not mark it as a choice.`];
    case 'not-a-length':
      return [t`${n} has a preferred end, and it is not the length of a device.`];
    case 'empty-range':
      return [t`The range of ${n} holds no value.`];
    case 'find-order':
      return [t`The sheet does not name each value to find once in ${nm('findOrder')}.`];
    default:
      return undefined;
  }
}

/** The change that corrects a field that gives a choice to the search (searchFieldLines). */
function searchFieldFix(where: string, f: NonNullable<NotReadData['field']>): Line | undefined {
  const n = nm(where);
  switch (f.problem) {
    case 'preferred-end':
      return t`Set ${nm('prefer')} of ${n} to min or max.`;
    case 'solved':
    case 'not-a-length':
      return t`Remove ${nm('prefer')} from ${n}.`;
    case 'not-a-choice':
      return t`Give ${n} the role choice, or remove ${nm('prefer')}.`;
    case 'empty-range':
      return t`Give ${n} a range whose minimum is not above its maximum.`;
    case 'find-order':
      return t`List each value that has a preferred end once in ${nm('findOrder')}.`;
    default:
      return undefined;
  }
}

/** The device a finding about its givens is located at (`givens`, or `bias.givens` in a block). */
const deviceAt = (where: string): Line => partName(where.replace(/\.?givens$/, ''));

/** What the validation says of an entry whose finding holds no data on what is wrong with it, where
 *  the item's own line says only that the entry is not well formed. */
export const entryReason = (c: Cause): Line | undefined => {
  if (c.kind !== 'not-read' || c.data.why !== 'field' || !c.data.entry || c.data.field)
    return undefined;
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
        (c.data.why === 'netlist'
          ? !!c.data.netlist?.length
          : c.data.why === 'decision-missing'
            ? !!c.data.sizes?.length
            : c.data.why === 'decision-twice'
              ? !!c.data.statements?.length
              : c.data.why === 'range-missing');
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

/** The names a finding about a device's pair of quantities holds. */
const pairOf = (f: NonNullable<NotReadData['field']>): string[] =>
  Array.isArray(f.value) ? f.value.map(String) : [];

/** What is wrong with a device's givens: the quantities bound on it, its diode flag, or the region
 *  it declares. */
function deviceFieldLines(where: string, f: NonNullable<NotReadData['field']>): Line[] | undefined {
  const device = deviceAt(where);
  switch (f.problem) {
    case 'pair': {
      const set = pairOf(f);
      const names = andLines(set.map((k) => [nm(k)]));
      if (set.length === 2) return [t`${names} both set the operating point of ${device}.`];
      return [
        set.length
          ? t`The sheet sets ${set.length === 1 ? 'only ' : ''}${names} to size ${device}.`
          : t`The sheet sets no quantity that sizes ${device}.`,
        t`The engine sizes a device from exactly two quantities.`,
      ];
    }
    case 'flag':
      return [t`The diode flag of ${device} is ${val(f.value)}, and it must be true or false.`];
    case 'region':
      return [
        t`The region of ${device} is ${val(f.value)}, and it must be saturation, triode or none.`,
      ];
    case 'diode':
      return [
        t`${device} is diode-connected, so it declares no region.`,
        t`Its drain is at its gate voltage.`,
      ];
    default:
      return undefined;
  }
}

/** The change that makes a device's givens well formed. */
function deviceFieldFix(f: NonNullable<NotReadData['field']>): Line | undefined {
  switch (f.problem) {
    case 'pair': {
      const set = pairOf(f);
      const names = set.map((k) => [nm(k)]);
      const isPoint = (k: string): boolean => (OP_SELECTORS as readonly string[]).includes(k);
      const sizes = t`${nm('id')}, ${nm('gm')} or ${nm('W')}`;
      if (!set.length) return t`Set ${nm('gm_id')} and one of ${sizes}.`;
      if (set.length > 2) return t`Keep two of ${andLines(names)}.`;
      if (set.length === 2) return t`Replace one of them with ${sizes}.`;
      return isPoint(set[0])
        ? t`Set ${sizes} as well.`
        : t`Set one more quantity, such as ${nm('gm_id')}.`;
    }
    case 'flag':
      return t`Set the diode flag to true or false.`;
    case 'region':
      return t`Set the region to saturation, triode or none.`;
    case 'diode':
      return t`Remove the region.`;
    default:
      return undefined;
  }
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
    case 'sign':
      return t`${n} is ${v}, and a sign convention must be +1 or −1.`;
    case 'convention':
      return t`The sign convention of ${n} is ${v}, and the only one known is axis-sign.`;
    case 'unknown-name':
      if (entry === 'range-end')
        return t`Range end ${n} sets ${key}, which is not an input of this sheet.`;
      if (entry === 'block')
        return t`Block ${n} sets ${key}, but its sheet has no input of that name.`;
      return undefined;
    case 'solved':
      return entry === 'range-end'
        ? t`Range end ${n} sets ${key}, which the engine solves.`
        : undefined;
    case 'syntax':
      if (entry !== 'range-end' || !has) return undefined;
      return where === AXES_LOCATION
        ? capitalized(t`${axisEnd(f)} is ${ex(writtenValue(f.value))}, which has a syntax error.`)
        : t`Range end ${n} sets ${key} to ${ex(writtenValue(f.value))}, which has a syntax error.`;
    case 'operator':
      return entry === 'check' && has
        ? t`Check ${n} compares its two sides with ${v}. A check compares with >=, <= or ==.`
        : undefined;
    case 'duplicate':
      return entry === 'check' ? t`Two checks have the scripting name ${n}.` : undefined;
    case 'no-sheet':
      return undefined;
    case 'not-evaluated':
    case 'not-typed':
    case 'triode':
    case 'reserved':
      return undefined;
  }
}

/** What is wrong with a declared simplification, where the finding says (see
 *  simplificationProblems): a name the engine does not know or does not evaluate yet, a typed drain
 *  voltage that reads a value that is not typed or does not parse, or a bare declaration over a
 *  device declared in triode. Each with its fix. */
function declarationLines(where: string, f: NonNullable<NotReadData['field']>): Line[] {
  const on = declaredOn(where);
  switch (f.problem) {
    case 'unknown-name':
      return [
        t`The simplification ${val(f.value)}, declared on ${on}, is not one that the engine knows.`,
        advice(t`Declare ${SIMPLIFICATION_LIST}.`),
      ];
    case 'not-evaluated':
      return [
        t`The engine does not evaluate the simplification ${val(f.value)}, declared on ${on}, yet.`,
        t`Remove it, or declare ${SIMPLIFICATION_LIST}.`,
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

/** The simplifications the engine evaluates, as a sentence lists them. */
const SIMPLIFICATION_LIST = SIMPLIFICATION_NAMES.join(' or ');

function entryLine(entry: NonNullable<NotReadData['entry']>, where: string): Line {
  const n = nm(where);
  switch (entry) {
    case 'param':
      return t`The entry of ${n} is not well formed.`;
    case 'selector':
      return t`The axis-sign selector ${n} is not well formed.`;
    case 'check':
      return t`The entry of check ${n} is not well formed.`;
    case 'tolerance':
      return t`The tolerance of check ${n} is not a number of zero or more.`;
    case 'device':
      return t`The entry of ${deviceAt(where)} is not well formed.`;
    case 'block':
      return where.trim() && where !== 'blocks'
        ? t`The entry of block ${n} is not well formed.`
        : t`A block of the sheet has no name.`;
    case 'expression':
      return t`The expression of ${n} is not well formed.`;
    case 'simplification':
      return t`A simplification declared on ${declaredOn(where)} is not well formed.`;
    case 'range-end':
      return where === 'operatingRange'
        ? t`A range end of the operating range is not well formed.`
        : where === AXES_LOCATION
          ? t`The operating axes are not well formed.`
          : t`Range end ${n} is not well formed.`;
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

function notDeterminedText(d: NotDeterminedData, ref?: ItemRef): Line[] {
  const head = setting(t`The statements of the sheet do not determine one design.`);
  const each = (f: (n: Segment) => Line): Line[] => d.names.map((n) => f(nm(n)));
  switch (d.why) {
    case 'decision-missing':
      // A voltage the sheet types, with no word on whether the designer chose it.
      if (d.sizes?.length)
        return d.names.flatMap((n) => [
          t`${nm(n)} sets a voltage of ${andLines(d.sizes!.map(deviceAt))}.`,
          t`The sheet does not mark ${nm(n)} as independent or assumed.`,
        ]);
      return [head, ...each((n) => t`No statement sets ${n}.`)];
    case 'not-found':
      return each((n) => t`No search has found a value for ${n}.`);
    // A solved or held param with no range: in the words of the warnings about what reads it.
    case 'range-missing':
      if (d.missing) return d.missing.map((m) => t`${nm(m.name)} has no ${m.end}.`);
      return each((n) => t`${n} has no range to search.`);
    case 'decision-twice':
      return [
        head,
        ...d.names.map((n) => {
          const fields = d.statements?.find((x) => x.name === n)?.fields;
          return fields?.length
            ? t`${nm(n)} has ${andLines(fields.map((f) => [{ kind: 'text', text: FIELD_WORD[f] }]))}, and only one may set it.`
            : t`More than one statement sets ${nm(n)}.`;
        }),
      ];
    case 'assumed-level':
      return [
        head,
        ...each(
          (n) =>
            t`${n} is an assumed voltage, and the engine runs no condition on an assumed voltage.`,
        ),
      ];
    case 'range-outside':
      return [
        head,
        ...(d.ranges?.length
          ? d.ranges.flatMap((r) => [
              t`The search range of ${nm(r.name)} is ${spanText(r.search[0], r.search[1], r.unit)}.`,
              t`The nodes around it permit ${spanText(r.wires[0], r.wires[1], r.unit)}.`,
            ])
          : each(
              (n) =>
                t`The search range of ${n} lies outside the range that the nodes around it permit.`,
            )),
      ];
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
    case 'wiring':
    case 'duplicate':
    case 'left':
    case 'many':
    case 'one-way':
    case 'one-terminal':
    case 'pick':
      return [head, ...(d.structure ?? []).flatMap(structureLines)];
    case 'file':
      return (d.structure ?? []).flatMap(structureLines);
    case 'netlist':
      // A selector its tables contradict, alone, opens with what is wrong rather than the
      // sheet's general sentence; its fix follows separately.
      if (d.netlist?.length === 1 && d.netlist[0].problem === 'selector')
        return selectorLead(d.netlist[0], ref?.path ?? []);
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
    case 'wiring':
      return f.relations.length > 2
        ? t`Remove one of ${names(f.relations, 'and')}, or write one of them in terms of the others.`
        : t`Remove ${names(f.relations, 'or')}, or write one of them in terms of the other.`;
    case 'duplicate':
      return (f.places?.length ?? 0) + (f.equationPlaces?.length ?? 0) > 2
        ? t`Keep one declaration of ${names(f.names, 'and')}, and remove or rename the others.`
        : t`Keep one declaration of ${names(f.names, 'and')}, and remove or rename the other.`;
    case 'file':
      return t`Correct the entry in the sheet file, or remove it.`;
    case 'left':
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
      case 'wiring':
        return t`The wiring sets a node voltage on the loop through ${names} twice.`;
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
      case 'left':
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
    p.why === 'wiring'
      ? [t`${read} close the loop, and no value that the tool solves can make them agree.`]
      : p.why === 'unresolved'
        ? meantSlope(p.names)
        : p.why === 'one-terminal'
          ? [NODE_RULE]
          : [];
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
 *  named as the sheet at `at` (the item's path) names them: its own device as `givens`, a part by
 *  its name there; a reader is given them by their path from the top. */
function netlistLines(n: NetlistAbout, at: readonly string[] = []): Line[] {
  const wires = (n.wires ?? []).map((w) => [nm(w)]);
  const parts = (n.devices ?? []).map((d) =>
    partName(d === '' || d === 'givens' ? at.join('.') : [...at, d].join('.')),
  );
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
    case 'diode-flag':
      return n.diodeFlag === false
        ? [t`The nodes of ${part} put its gate on its drain, but its diode flag is off.`]
        : n.diodeFlag === true
          ? [t`The diode flag of ${part} is on, but its nodes do not put its gate on its drain.`]
          : [t`The nodes of ${part} and its diode flag disagree.`];
    case 'placement':
      return n.placement
        ? placementLines(n.placement, part)
        : [t`The wiring of ${part} is not well formed.`];
    case 'level-refused':
      return n.refused?.length
        ? [
            t`The sheet cannot impose ${ex(n.level ?? '')} on node ${wire}.`,
            ...refusedLines(n.refused),
          ]
        : [
            t`The sheet imposes ${ex(n.level ?? '')} on node ${wire}, but a node voltage can read only numbers, specs and choices.`,
          ];
    case 'level-gate':
      return [
        t`The sheet cannot impose ${ex(n.level ?? '')} on node ${wire}, because that value is an ideal bias for the gate of ${part} only.`,
      ];
    case 'one-way':
      return [upperFirst(t`${oneWayClause(n, parts)}.`)];
    case 'not-finite':
      return [
        t`The value of ${componentIn(n, at)} is ${ex(n.value ?? '')}, which gives no finite number.`,
      ];
    case 'unbalanced':
      return [
        t`The currents of ${andLines(parts)} do not balance at node ${wire}, so these values are not a solution of the circuit.`,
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
    case 'selector':
      // Devices on tables of opposite sign: no one value is right for both.
      if (n.tables && new Set(n.tables.map((x) => x.sign)).size > 1)
        return [
          t`The axis-sign selector ${nm(n.param ?? '')} is read by devices on tables of opposite sign.`,
          ...n.tables.map((x) =>
            upperFirst(
              t`${partName(x.device === 'givens' ? at.join('.') : [...at, x.device].join('.'))} is sized on table ${nm(x.table)}, whose sign is ${x.sign === 1 ? '+1' : '−1'}.`,
            ),
          ),
        ];
      // A table that records no direction: the typed value stands, and no sign is right for it.
      return [
        t`The axis-sign selector ${nm(n.param ?? '')} cannot be read from the table of ${part}.`,
        t`Its gate voltages run both ways.`,
      ];
  }
}

/** A verdict's clause for a selector its tables contradict: that its devices' tables run opposite
 *  ways, or that its table runs both ways. Undefined for any other cause. */
function selectorClause(c: Cause): Line | undefined {
  if (c.kind !== 'not-determined' || c.data.why !== 'netlist') return undefined;
  const n = c.data.netlist?.find((x) => x.problem === 'selector');
  if (!n) return undefined;
  const s = nm(n.param ?? '');
  return n.tables && new Set(n.tables.map((x) => x.sign)).size > 1
    ? t`the devices that read the axis-sign selector ${s} are sized on tables of opposite sign`
    : t`the axis-sign selector ${s} cannot be read from its table`;
}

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

/** A selector its tables contradict, as the one problem of an item: what is wrong, in one line. */
function selectorLead(n: NetlistAbout, at: readonly string[]): Line[] {
  const s = nm(n.param ?? '');
  const part = (device: string): Line =>
    partName(device === 'givens' ? at.join('.') : [...at, device].join('.'));
  if (n.tables && new Set(n.tables.map((x) => x.sign)).size > 1)
    return [
      t`${s} has no one value; ${andLines(
        n.tables.map((x) => [
          ...part(x.device),
          ...t` is on ${nm(x.table)} at ${x.sign === 1 ? '+1' : '−1'}`,
        ]),
      )}.`,
    ];
  return [
    t`The axis-sign selector ${s} cannot be read from the table of ${part(n.devices?.[0] ?? 'givens')}.`,
    t`Its gate voltages run both ways.`,
  ];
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
    case 'diode-flag':
      return t`Remove the diode flag, because the nodes give the connection.`;
    case 'level-gate':
      return LEVEL_FIX;
    case 'not-finite':
      return t`Change the value of ${componentIn(n, at)}, or a value that it reads.`;
    case 'one-way':
      return t`Correct the nodes of the transistors there, or connect the part that ${n.way === 'in' ? 'takes' : 'brings'} the current.`;
    case 'selector':
      return selectorFix(n, at);
    default:
      return undefined;
  }
}

/** What may set the voltage that a sheet imposes on a node. */
const LEVEL_FIX = t`Write the node voltage as a number, or from values marked independent.`;

/** The change that resolves a selector its tables contradict. */
function selectorFix(n: NetlistAbout, at: readonly string[]): Line | undefined {
  const s = nm(n.param ?? '');
  if (n.tables && new Set(n.tables.map((x) => x.sign)).size > 1)
    return t`Size the devices that read ${s} on tables of one convention, or give each its own selector.`;
  const device = n.devices?.[0];
  if (device === undefined) return undefined;
  const part = partName(device === 'givens' ? at.join('.') : [...at, device].join('.'));
  return t`Load a table of ${part} whose gate voltages run one way.`;
}

/** Why a level cannot hold a wire, from its data: one line for each reason, then what to do. A
 *  param a hold re-solves at a device's gate is followed by its own action, holding the gate wire
 *  the hold keeps; where every reason is one of those, it is the whole of what to do. */
function refusedLines(rs: readonly LevelRefusal[]): Line[] {
  const lines = rs.flatMap(refusalLines);
  const onlyHeld = rs.every((r) => r.reason === 'class' && r.cls === 'hold' && r.device);
  return onlyHeld ? lines : [...lines, LEVEL_FIX];
}

/** One reason a level cannot hold a wire, as the clause after "because". */
function refusalClause(r: LevelRefusal): Line {
  switch (r.reason) {
    case 'class':
      switch (r.cls) {
        case 'assumed':
          return t`${nm(r.name)} is marked assumed`;
        case 'solved':
          return t`the engine solves ${nm(r.name)}`;
        case 'hold':
          return t`the engine calculates ${nm(r.name)} again`;
        case 'unclassified':
          return t`${nm(r.name)} has no mark`;
      }
      break;
    case 'unresolved':
      return t`${nm(r.name)} names nothing on the sheet`;
    case 'cycle':
      return t`${andLines(r.via.map((v) => [nm(v)]))} read each other`;
    case 'device':
      return t`it reads a quantity of ${partName(r.device)}`;
    case 'node':
      return t`it reads ${nm(nodeVoltageName(r.node))}`;
    case 'capacitance':
      return t`it reads ${nm(nodeCapacitanceName(r.node))}`;
    case 'equation':
      return t`it reads equation ${nm(r.name)}`;
    case 'analysis':
      return t`it reads analysis ${nm(r.name)}`;
  }
}

/** The lines of one reason a level cannot hold a wire. */
function refusalLines(r: LevelRefusal): Line[] {
  switch (r.reason) {
    case 'class':
      switch (r.cls) {
        case 'assumed':
          return [
            t`${nm(r.name)} is marked assumed, and an imposed node voltage cannot read an assumed value.`,
          ];
        case 'solved':
          return [
            t`The node voltage reads ${nm(r.name)}, which the engine solves, so it is derived.`,
          ];
        case 'hold':
          return [
            t`The node voltage reads ${nm(r.name)}, which the engine calculates again in a corner check, so it is derived.`,
            // A hold that balances currents keeps no gate: no wire to hold instead.
            ...(r.device !== undefined
              ? [t`Hold the gate node of ${partName(r.device)} at the expression of its hold.`]
              : []),
          ];
        case 'unclassified':
          return [
            t`${nm(r.name)} has no mark, and an imposed node voltage reads only values marked independent.`,
          ];
      }
      break;
    case 'unresolved':
      return [t`${nm(r.name)} names nothing on the sheet.`];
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
    case 'analysis':
      return [
        t`The node voltage reads analysis ${nm(r.name)}, and a node voltage cannot read an analysis.`,
      ];
  }
}

/** Each terminal, as a sentence names it. */
const TERMINAL_WORD = { d: 'drain', g: 'gate', s: 'source', b: 'body' } as const;

/** A placement that is not well formed, by its fault. */
function placementLines(f: PlacementFault, part: Line): Line[] {
  const which = (index: number | undefined): Line =>
    index === undefined ? t`The wiring of ${part}` : t`Placement ${String(index + 1)} of ${part}`;
  switch (f.fault) {
    case 'shape':
      return [
        t`The wiring of ${part} is not well formed.`,
        f.none
          ? t`A transistor's wiring is one placement of drain, gate, source and body nodes, a list of placements, or none.`
          : t`A transistor's wiring is one placement of drain, gate, source and body nodes, or a list of placements.`,
      ];
    case 'unknown-key':
      return [
        t`${which(f.index)} names ${nm(f.key)}, which a placement does not have.`,
        t`A placement names only the drain, gate, source and body nodes.`,
      ];
    case 'no-wire':
      return [
        t`${which(f.index)} names no node for the ${TERMINAL_WORD[f.terminal]}.`,
        t`Each terminal needs a node.`,
      ];
    case 'intent':
      return [
        t`${which(f.index)} sets its intent to ${val(f.value)}.`,
        t`The only intent that a placement can set is off, for a device meant to be off.`,
      ];
    case 'mixed-diode':
      return [
        t`Some placements of ${part} put the gate on the drain node and some do not.`,
        t`Put the diode-connected placements and the others in separate blocks.`,
      ];
  }
}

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

/** Each field that states a relation, as a sentence names it. */
const FIELD_WORD = {
  designConstraint: 'a constraint',
  solveFor: 'a solve-for entry',
  hold: 'a hold',
} as const;

/** What gave no number where the engine read it: a part read beyond its table, with the record,
 *  or another item. */
function byLines(d: CannotEvaluateData): Line[] {
  if (d.outside) return outsideTableText(d.outside).slice(0, 2);
  if (!d.by) return [];
  return [
    d.by.kind === 'device'
      ? t`${itemName(d.by)} cannot be sized.`
      : t`${itemName(d.by)} gives no number.`,
  ];
}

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
            : t`The sheet asks for a ${w.one} of ${quantityText(g.asked, w.unit)}.`
          : undefined;
    return [holds || t`The table holds no sweep of the ${w.one}.`, ...(asks ? [asks] : [])];
  });
}

/** The change that lets a device be sized: the values its givens must state, or the table that
 *  holds the values they ask for. */
function gapsFix(gaps: readonly AxisGap[], why: 'no-sweep' | 'no-bias'): Line {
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
    return t`State the ${w.one} that the table holds, ${quantityText(only.held?.[0] ?? 0, w.unit)}.`;
  }
  return t`Load a table that holds ${andLines(
    gaps.map((g) => {
      const w = quantityWords(g.axis);
      return g.asked === undefined
        ? t`a sweep of the ${w.one}`
        : t`a ${w.one} of ${quantityText(g.asked, w.unit)}`;
    }),
  )}.`;
}

function cannotEvaluateText(d: CannotEvaluateData, ref?: ItemRef): Line[] {
  const subject: Line = ref ? writtenName(ref) : [nm(d.name)];
  if (ref?.kind === 'device') {
    const sized = t`${subject} cannot be sized.`;
    if (d.why === 'no-sweep' || d.why === 'no-bias')
      return [sized, ...gapLines(d.gaps ?? gapsNamed(d.name), d.why, subject, d.bySimplification)];
    if (d.why === 'illegal-pair')
      return [sized, t`The two quantities bound on it do not determine its size.`];
    if (d.sizing) {
      const { quantity, value, isGiven } = d.sizing;
      const { one: word, unit } = quantityWords(quantity);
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
                ? [readsNoNumber(given, d.notFinite, d.slopeEnd)]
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
      ...unevaluableLines(m, d.unevaluable.at),
      ...setLines({ ...m, set: d.unevaluable.set }, ref),
      ...givenLines(m),
    ];
  }
  // A hold that gives no number where the design is sized, and what gave none there.
  if (d.hold)
    return [
      t`The sheet sets ${inBlock(d.hold.param, d.hold.path)} by the statement that ${ex(d.hold.statement)} is zero.`,
      t`At the design point, ${ex(d.hold.statement)} gives no number.`,
      ...byLines(d),
    ];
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
    if (d.region.headroom) {
      const why =
        d.region.missing === 'device'
          ? t`${device} is not sized`
          : t`its ${QUANTITY_WORDS[d.region.missing]?.one ?? nm(d.region.missing)} gives no number`;
      return [t`The headroom of ${device} is not calculated, because ${why}.`];
    }
    return d.region.missing === 'device'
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
    case 'illegal-pair':
      return [head, t`The two quantities bound on the device do not determine its size.`];
    case 'not-finite':
      if (d.notFinite?.length) return [head, readsNoNumber(subject, d.notFinite, d.slopeEnd)];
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
 *  slope of gm without one. */
const readsNoNumber = (
  subject: Line,
  names: readonly string[],
  end: CannotEvaluateData['slopeEnd'],
): Line => {
  const read = t`${subject} reads ${andLines(names.map((n) => nameText(n)))}`;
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

/** The end of the table nearer to the point a read asks for. */
const nearEnd = (d: OutsideTableData): number => (d.asked < d.held[0] ? d.held[0] : d.held[1]);

/** The point a read asks for, with one more digit where three read it the same as the end of the
 *  table. */
const askedText = (d: OutsideTableData): string =>
  apartText(d.asked, nearEnd(d), quantityWords(d.quantity).unit);

/** How far past an end of the table a read is, where the point it asks for and that end read the
 *  same in every digit a message quotes; undefined where the two read apart. */
function pastEnd(
  d: OutsideTableData,
): { by: string; side: 'above' | 'below'; end: 'high' | 'low'; at: string } | undefined {
  const { unit } = quantityWords(d.quantity);
  const low = d.asked < d.held[0];
  const near = nearEnd(d);
  const at = quantityText(near, unit);
  if (askedText(d) !== quantityText(near, unit, 4)) return undefined;
  const by = quantityText(Math.abs(d.asked - near), unit, 2);
  return low ? { by, side: 'below', end: 'low', at } : { by, side: 'above', end: 'high', at };
}

/** A part that is read beyond its table. The record names the device as its own sheet does (`givens`).
 *  A device item of a block, read in its parent's list, names that block. */
function partOutside({ device }: OutsideTableData, ref?: ItemRef): Line {
  const path = ref?.kind === 'device' ? ref.path : [];
  const own = device === '' || device === 'givens';
  return partName(path.length && own ? path.join('.') : device);
}

/** A part read beyond its table. In its parent's list, a param of a block that sets the reading names
 *  that block. */
function outsideTableText(d: OutsideTableData, ref?: ItemRef): Line[] {
  const w = quantityWords(d.quantity);
  const [lo, hi] = d.held;
  const path = ref?.kind === 'device' ? ref.path : [];
  const part = partOutside(d, ref);
  const past = pastEnd(d);
  const setter = setterText(d, path);
  if (d.L !== undefined)
    return [
      t`${w.one} of ${part} is ${askedText(d)}.`,
      t`The table has ${toText(lo, hi, w.unit)} at L = ${quantityText(d.L, 'm')}.`,
      ...(setter ? [advice(t`Change ${setter} to a value in this range.`)] : []),
    ];
  return [
    past
      ? t`${part} asks for a ${w.one} ${past.by} ${past.side} the ${past.end} end of the table.`
      : t`${part} asks for a ${w.one} of ${askedText(d)}.`,
    t`The table holds ${w.many} ${spanText(lo, hi, w.unit)}.`,
    ...(setter
      ? [
          advice(
            meantLine(d, path) ?? t`Change ${setter}, or load a table that holds this ${w.one}.`,
          ),
        ]
      : []),
  ];
}

/** What to change where a part is read beyond its table: the value that sets the reading, or the
 *  voltages of the nodes that do. */
const setterText = (d: OutsideTableData, path: readonly string[]): Line | undefined =>
  d.setBy
    ? path.length < (d.setAbove ?? 0)
      ? t`${nm(d.setBy)} in a parent sheet`
      : inBlock(d.setBy, path.slice(0, path.length - (d.setAbove ?? 0)))
    : d.nodes?.reduce<Line>(
        (said, w, i) =>
          t`${said}${i ? ' or' : 'the voltage'} of node ${nm(w.replaceAll(PROVIDE_SEP, PATH_SEP))}`,
        [],
      );

/** What to change where the designer typed a length without its prefix (meantLength). */
function meantLine(d: OutsideTableData, path: readonly string[]): Line | undefined {
  const meant = d.setBy && d.quantity === 'l' ? meantLength(d.asked, d.held) : undefined;
  return meant && t`Change ${setterText(d, path) ?? []} to ${meant.text}.`;
}

/** What a check requires, by its operator; an operator no entry lists is quoted as written. */
export const requires = (op: string): Line =>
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
  if (tableError && isBorderline(d)) {
    const { margin, error } = withinTexts({ ...d, limit: d.rhs, error: tableError });
    const isPart = tableError.gaps?.some((g) => g.why === 'no-result');
    return [
      t`The margin is ${margin}, and its table error is ${isPart ? 'at least ' : ''}${error}.`,
    ];
  }
  return Math.abs(d.rhs) > 0 ? [t`The margin is ${checkMarginText(d)}.`] : [];
}

/** Whether a requirement that fails misses by less than the error of the table. */
const isBorderline = (data: FailsData): boolean => isWithinTableError({ kind: 'fails', data });

/** That a requirement fails, or that it misses by less than the error of the table. */
const failsClause = (d: FailsData): string =>
  isBorderline(d) ? 'misses by less than the error of the table' : 'fails';

/**
 * A check in one line, as a verdict's lead reads it: the check, its value against its
 * limit, and the margin — "offset 16.17 mV against at most 10 mV, margin −62 %". `side` writes a
 * value of the check's sides (a reader passes its display unit); the check is a named segment the
 * reader shows by its label. The full statement (failsText) stays the item's own text.
 */
export function failsBrief(d: FailsData, ref: ItemRef, side: (v: number) => string): Line {
  const margin = Math.abs(d.rhs) > 0 ? t`, margin ${checkMarginText(d)}` : t``;
  return t`${itemName(ref)} ${side(d.lhs)} against ${requires(d.text.op)} ${side(d.rhs)}${margin}`;
}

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

/** The part that a check of a device tests: `device` in the sheet that holds the check, or the sheet's
 *  own. */
const checkedPart = (ref: Pick<ItemRef, 'path'> | undefined, device = OWN_DEVICE): Line => {
  const own = device === OWN_DEVICE || device === '';
  return partName([...(ref?.path ?? []), ...(own ? [] : [device])].join(PATH_SEP));
};

function failsText(d: FailsData, ref?: ItemRef): Line[] {
  // The check of a region requirement: its sides are the engine's, from the region, so the text
  // names the part it tests. A sheet's own check of the same name has no region here, and reads as
  // any other check does.
  if (d.region) {
    const part = checkedPart(ref);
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
    const { range, nodes = [], name, current = 0, turns } = d.currentSource;
    const missing = quantityText(-d.margin, 'V', isBorderline(d) ? 2 : undefined);
    const error = quantityText(d.tableError?.error ?? 0, 'V', 2);
    const isTurned = isBorderline(d) && turns !== undefined;
    const miss = isTurned
      ? [
          t`The current of ${nm(name, ref)} is ${quantityText(current, 'A', 3)}, and the error of the tables there is up to ${quantityText(turns, 'A', 3)}.`,
          t`So the current can flow in either direction.`,
        ]
      : isBorderline(d)
        ? [missLine(missing, error)]
        : [];
    if (!range)
      return [
        ...sourceLines(d.currentSource, ref),
        ...(miss.length ? miss : [t`That is ${missing} too little.`]),
      ];
    const node = nameIn(range.node, ref);
    const gates = nodes.filter((from) => from.gates.length);
    return [
      canTakeLine({ ...range, node }, t`${nm(nodeVoltageName(node))}`),
      ...needsLines(gates, ref),
      ...miss,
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

/** That a current source would need less than 0 V across it, and what sets the voltages of its two nodes. */
function sourceLines({ name, current, turns, nodes = [] }: SourceRead, ref?: ItemRef): Line[] {
  return [
    t`${sourceName(name, ref)} would need less than 0 V across it.`,
    ...(current === undefined || turns !== undefined
      ? []
      : [t`Its current is ${quantityText(current, 'A')}, so it flows the other way.`]),
    ...needsLines(nodes, ref),
  ];
}

/** What sets the voltages of some nodes: "M1 needs a V_GS of 0.668 V and node vdd is at 1 V." */
function needsLines(nodes: readonly VoltageFrom[], ref?: ItemRef): Line[] {
  const needs = nodes.flatMap(({ gates }) =>
    gates.map((g) => t`${gateOf(g.part, nodes, ref)} needs a V_GS of ${quantityText(g.vgs, 'V')}`),
  );
  const at = new Map(nodes.map(({ node, volts }) => [node, volts]));
  at.delete(GROUND);
  const known = [...at].map(
    ([node, v]) => t`node ${nm(nameIn(node, ref))} is at ${quantityText(v, 'V')}`,
  );
  const all = [...needs, ...known];
  return all.length ? [t`${capitalized(andLines(all))}.`] : [];
}

/** What makes the V_GS smaller that take a voltage too far: a larger value of what the lines of the
 *  transistors state. With a transistor between two stored lengths, a simulation of it can say more than the
 *  tables. */
function smallerGates(
  takes: SourceRead['takes'] = [],
  nodes: readonly VoltageFrom[],
  source?: ErrorSource,
  ref?: ItemRef,
): Line | undefined {
  if (!takes.length) return hintOf(source);
  const of = new Map(
    takes.map(({ part, quantity, first }) => [
      first ?? part,
      t`the ${quantityWords(quantity).one} of ${first ? nm(first) : gateOf(part, nodes, ref)}`,
    ]),
  );
  const hint = source ? t`, or ${simulateHint(source)}` : t``;
  return t`Raise ${[...of.values()].reduce((a, b) => t`${a} or ${b}`)}${hint}.`;
}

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
  const fix = fixOf(f, ref);
  const isProved = f.kind === 'no-point' && f.data.direction?.shown;
  const name = isWithinTableError(f)
    ? VERDICT_WORDS.borderline
    : CAUSE_NAMES[isProved ? 'no-solution' : f.kind];
  return finding(name, linesOf(f, ref).map(upperFirst), fix && upperFirst(fix), triedLines(f));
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
    case 'cannot-evaluate':
      return cannotEvaluateText(c.data, ref);
    case 'no-solution':
    case 'no-crossing':
    case 'none-in-range':
      return noSolutionText(c, ref);
    case 'no-point':
      return noPointText(c.data);
    case 'several-points':
      return severalPointsText(c.data);
    case 'did-not-settle':
      return didNotSettleText(c.data, ref);
    case 'limit':
      return limitText(c.data, ref);
    case 'statement-false':
      return statementFalseText(c.data);
    case 'outside-range':
      return outsideRangeText(c.data, ref);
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
  switch (c.kind) {
    case 'no-solution':
    case 'no-crossing':
    case 'none-in-range':
      return searchFix(c, ref);
    case 'did-not-settle': {
      const d = c.data;
      const left = undeclared(d.simplifications, d.declared, ref);
      if (left.length) return SEPARATE_FIX;
      if (d.why.kind === 'member') return fixOf(d.why.failure, ref);
      if (d.why.kind === 'unevaluable') return unevaluableFix(d.why.at);
      return undefined;
    }
    case 'limit': {
      const m = c.data.members[0];
      if (c.data.limit === 'evaluations')
        return t`Raise the calculation limit in the solver settings.`;
      return m ? t`Narrow the search range of ${unknownName(m)}.` : undefined;
    }
    case 'no-point': {
      const { direction, outside } = c.data;
      if (outside) {
        const { device, quantity, held, asked } = outside;
        const isBelow = asked < held[0];
        // At the same current, a wider transistor needs a smaller V_GS.
        return quantity === 'vgs' && !isBelow
          ? t`Make ${partName(device)} wider, or load a table of it that goes above ${quantityText(held[1], 'V')}.`
          : widerTable(device, quantity, held, isBelow);
      }
      return direction?.shown === false ? hintOf(direction.reason.source) : undefined;
    }
    case 'several-points':
      return choosesText(c.data, unknownName(c.data.members[0]));
    case 'statement-false':
    case 'not-supported':
      return undefined;
    // The designer chooses between the range and the statement that gives the value.
    case 'outside-range': {
      const { typed, node, tableError } = c.data;
      if (tableError) return hintOf(tableError.source);
      if (node) return smallerGates(node.takes, [node.from], node.source, ref);
      return (
        typed &&
        t`Change one of ${typed.length > 2 ? 'them' : 'the two'}, or swap the drain and the source of ${transistorOf(ref)}.`
      );
    }
    // The designer chooses which requirement or decision to change. A region requirement that the
    // sheet does not state is the engine's default, so its fix says where the sheet states one.
    case 'fails':
      if (isBorderline(c.data)) return hintOf(c.data.tableError?.source);
      if (c.data.currentSource) {
        const { takes, nodes = [], proved } = c.data.currentSource;
        return smallerGates(takes, nodes, proved?.source, ref);
      }
      return c.data.regionByDefault ? defaultRegionFix(checkedPart(ref)) : undefined;
    case 'not-read':
      return notReadFix(c.data);
    case 'not-determined':
      return notDeterminedFix(c.data, ref?.path ?? []);
    case 'outside-table':
      return outsideFix(c.data, ref);
    case 'cannot-evaluate':
      return cannotEvaluateFix(c.data, ref);
  }
}

/** To load a table of a transistor that goes further than what its table holds of a quantity. */
function widerTable(
  device: string,
  quantity: string,
  held: readonly [number, number],
  isBelow: boolean,
): Line {
  const w = quantityWords(quantity);
  const end = quantityText(held[isBelow ? 0 : 1], w.unit);
  return t`Load a table of ${partName(device)} that holds ${w.many} ${isBelow ? 'below' : 'above'} ${end}.`;
}

/** A failed search's fix: a relation that does not read its unknown is rewritten; a search that
 *  stepped in because a part left its table needs that part's table to reach; a range the author
 *  typed is widened or moved; a length the table does not hold needs a table that holds it. The
 *  wiring's range, where the circuit can put the wire nowhere else, names no change, and nor does
 *  a search proved to have no solution. */
function searchFix(c: NotFoundCause, ref?: ItemRef): Line | undefined {
  const d = c.data;
  const U = unknownName(d);
  if (d.relation.law) return fileFix(d, d.relation.law, ref);
  if (d.ended.kind === 'flat')
    return t`Change ${relationName(d)} so that ${U} changes the difference between its two sides.`;
  // A hold that reads its unknown too weakly to settle it: no one change is named by the data.
  if (d.ended.kind === 'hold-flat') return undefined;
  if (c.kind === 'no-solution') return d.direction?.shown ? hintOf(d.direction.source) : undefined;
  const authors = d.stage === 'sheet' || d.range.from === 'author';
  // The voltages that a table lacks can hide a solution. Otherwise the search stepped past the end of a
  // table. The end of the table, and the side, say where the new table has to reach.
  const why = d.direction?.shown === false ? d.direction.reason : undefined;
  if (why?.kind === 'table-reach' && [...BIAS_AXES, 'vgs'].includes(why.axis)) {
    const [below, above] = [why.held[0] - why.asked[0], why.asked[1] - why.held[1]];
    return widerTable(why.device, why.axis, why.held, below > above);
  }
  if (why?.kind === 'table-error') return hintOf(why.source);
  const out = d.ends.find((e) => e.steppedOutside)?.steppedOutside;
  if (out)
    return widerTable(out.device, out.quantity.toLowerCase(), out.held, out.asked < out.held[0]);
  if (d.range.from === 'table') return beyondTable(d);
  if (c.kind === 'none-in-range' && authors) return t`Widen the search range of ${U}.`;
  if (authors) return t`Move or widen the search range of ${U}.`;
  return separateFix(d.set, undeclared(d.separatedBy ?? [], d.declared, ref));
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
const unevaluableFix = (at: UnevaluableAt): Line | undefined => {
  if (at.where === 'one-point' || !at.points.length) return undefined;
  const [stop] = furthestOf(at.points).failed;
  if (stop?.cause.kind === 'cannot-evaluate' && stop.cause.data.operation)
    return fixOf(stop.cause, stop.ref);
  const fixes = at.points.map((p) => {
    for (const f of p.failed) {
      const fix = fixOf(f.cause, f.ref);
      if (fix) return fix;
    }
    return undefined;
  });
  const [first] = fixes;
  return first && fixes.every((f) => f && lineText(f) === lineText(first)) ? first : undefined;
};

function notReadFix(d: NotReadData): Line | undefined {
  if (d.device) return UNRESOLVED_TEXT[d.device.problem](nm(d.device.name), d.device)[1];
  const where = d.where.replace(/"/g, '');
  if (d.why === 'format')
    switch (d.field?.problem) {
      case 'earlier-key':
        return t`Write the nodes of ${keyHolder(d)} under the key ${nm('nodes')}, and remove ${nm(d.field.name)}.`;
      case 'later-key':
        return t`Set the key ${nm('formatVersion')} of the sheet to ${String(FORMAT_VERSION)}.`;
      // A sheet in a format this app does not read: whether a newer app or a damaged file wrote
      // it, the data do not say, so no change is named.
      default:
        return undefined;
    }
  if (d.why === 'reference')
    return where
      ? t`Change the reference of block ${nm(where)} to a sheet that the library holds.`
      : undefined;
  const f = d.field;
  // The line that says why an expression is refused says what to write.
  if (d.why !== 'field' || !d.entry || !f || f.refused) return undefined;
  const n = nm(where);
  if (d.entry === 'device') return deviceFieldFix(f);
  if (d.entry === 'param' && SEARCH_FIELDS.has(f.name)) return searchFieldFix(where, f);
  if (d.entry === 'param' && f.name === 'class' && f.problem === 'solved')
    return f.relation === 'designConstraint'
      ? t`Remove the mark or the constraint.`
      : t`Remove the mark or the solve-for entry.`;
  if (d.entry === 'simplification')
    switch (f.problem) {
      case 'unknown-name':
        return t`Declare ${SIMPLIFICATION_LIST}.`;
      case 'not-evaluated':
        return t`Remove it, or declare ${SIMPLIFICATION_LIST}.`;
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
  if (f.problem === 'sign') return t`Set ${n} to +1 or −1.`;
  if ((d.entry === 'range-end' || d.entry === 'block') && f.key !== undefined)
    switch (f.problem) {
      case 'unknown-name':
        return t`Correct the name ${nm(f.key)}, or remove it from ${d.entry === 'block' ? t`block ${n}` : t`range end ${n}`}.`;
      case 'solved':
        return t`Remove ${nm(f.key)} from range end ${n}.`;
      case 'syntax':
        return where === AXES_LOCATION
          ? t`Correct ${axisEnd(f)}.`
          : t`Correct the expression of ${nm(f.key)}.`;
    }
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
    case 'decision-missing':
      if (d.sizes?.length)
        return t`Mark ${names} independent where you choose it, or assumed where the circuit sets it.`;
      return d.names.length
        ? t`Set ${names} by a typed value, a tie to another device, an equation or a range.`
        : undefined;
    case 'not-found':
      return t`Change a requirement or another choice, or type a value for ${names}.`;
    case 'range-missing':
      if (d.missing) return missingEndFix(d.missing);
      return d.names.length
        ? t`Give ${names} a range, with its minimum below its maximum.`
        : undefined;
    case 'decision-twice':
      return d.names.length ? t`Keep one statement that sets ${names}.` : undefined;
    case 'assumed-level':
      return d.names.length
        ? t`Derive ${names} from the sheet, or class it independent where nothing on the sheet sets it.`
        : undefined;
    case 'range-outside': {
      const r = d.ranges?.[0];
      return r
        ? t`Move the search range of ${nm(r.name)} inside ${spanText(r.wires[0], r.wires[1], r.unit)}.`
        : undefined;
    }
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
    case 'wiring':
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

/** A part read beyond its table: change the value that sets the reading, where the data name it,
 *  or load a table that holds the point. */
function outsideFix(d: OutsideTableData, ref?: ItemRef): Line {
  const w = quantityWords(d.quantity);
  const path = ref?.kind === 'device' ? ref.path : [];
  const part = partOutside(d, ref);
  const past = pastEnd(d);
  const holds = past ? `a ${w.one} ${past.side} ${past.at}` : `a ${w.one} of ${askedText(d)}`;
  const setter = setterText(d, path);
  const meant = meantLine(d, path);
  if (meant) return meant;
  if (d.L !== undefined)
    return t`Change ${setter ?? t`the ${w.one} of ${part}`} to a value ${spanText(...d.held, w.unit)}.`;
  return setter
    ? t`Change ${setter}, or load a table of ${part} that holds ${holds}.`
    : t`Load a table of ${part} that holds ${holds}.`;
}

function cannotEvaluateFix(d: CannotEvaluateData, ref?: ItemRef): Line | undefined {
  // The line that says why an expression is refused says what to write.
  if (d.syntax?.refused) return undefined;
  if (d.slopeEnd) return slopeEndFix(d.slopeEnd);
  const subject: Line = ref ? itemName(ref) : [nm(d.name)];
  const sweeps = (): Line =>
    t`Load a table that sweeps ${andLines(d.name.split(', ').map((a) => [nm(a)]))}.`;
  if (ref?.kind === 'device') {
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
    return undefined;
  }
  if (d.unevaluable)
    return (
      unevaluableFix(d.unevaluable.at) ??
      separateFix(
        d.unevaluable.set,
        undeclared(d.unevaluable.member.separatedBy ?? [], d.unevaluable.member.declared, ref),
      )
    );
  if (d.hold) return d.outside ? outsideFix(d.outside) : undefined;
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

/** Why the block or the transistor `block`, or the sheet's own device without one, has no table to size on, and what
 *  to do: the message of the evaluation. */
export const noTableMessage = (
  block: string | undefined,
  d: Omit<NonNullable<NotReadData['device']>, 'binding'>,
): string => {
  const [why, fix] = UNRESOLVED_TEXT[d.problem](nm(d.name), d);
  const what =
    block === undefined
      ? t`The device of this sheet is not sized`
      : t`${d.isTransistor ? 'Transistor' : 'Block'} ${nm(block)} is not calculated`;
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
    case 'several-fingers':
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
      why === 'unresolved' || why === 'one-way' || why === 'one-terminal'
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
      if (r.device)
        return noTableClause(r.device, r.isTransistor ? t`transistor ${blockSegment(r.path)}` : n);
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
      if (r.kind === 'device') return t`${n} cannot be sized`;
      return r.kind === 'sheet' ? t`${n} is not calculated` : t`${n} gives no number`;
    case 'outside-table':
      return t`${n} is outside its table`;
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
    case 'statement-false':
      return t`the statement on ${n} is false`;
    case 'outside-range':
      return r.kind === 'device'
        ? t`typed values contradict each other at ${n}`
        : t`${n} is outside its range`;
    case 'fails':
      return t`${n} fails`;
  }
}

/** What a text about another point reads of the run of the design point: its items and its verdict. */
export type DesignRun = Readonly<Pick<SheetResult, 'items' | 'designPoint'>>;

/** The item of the design point's list a pointer names. */
export const pointedAt = (r: ItemRef, design: readonly Item[] = []): Item | undefined =>
  design.find(
    (i) =>
      i.kind === r.kind &&
      i.name === r.name &&
      i.path.length === r.path.length &&
      i.path.every((p, k) => p === r.path[k]),
  );

/** The clause every text that says the design point gives no design to run on is written with:
 *  a range end not calculated or not run, a checked condition not run, and the condition issue. Given
 *  the run of the design point, it says what its verdict shows: that it has no design only where that
 *  is proved, else that it is undetermined. */
export const noDesignClause = (design?: DesignRun): Line => {
  const v = design ? (design.designPoint?.verdict ?? 'undetermined') : 'infeasible';
  if (v === 'infeasible' || v === 'no-operating-point') return t`the design point has no design`;
  if (v === 'undetermined' || v === 'borderline') return t`the design point is ${VERDICT_WORDS[v]}`;
  // A verdict decided without every value (a requirement that fails decides it): name none.
  return t`the design point has values the engine could not calculate`;
};

/** Why a range end is not calculated, from the design point's items its pointers name: the design
 *  point has no design (noDesignClause) where one of them failed for a cause other than
 *  not-determined; else its statements do not determine one design; else it rests on an assumed
 *  level. Undefined where none of these is what the items say. */
export function designReason(on: readonly WithheldOn[], design: DesignRun): Line | undefined {
  const items = on.flatMap((r) => {
    const i = r.frame === 'design' ? pointedAt(r, design.items) : undefined;
    return i ? [i] : [];
  });
  const determined = (i: Item): boolean =>
    i.status === 'failed' && i.cause.kind === 'not-determined';
  const assumed = (i: Item): boolean =>
    determined(i) &&
    i.status === 'failed' &&
    i.cause.kind === 'not-determined' &&
    i.cause.data.why === 'assumed-level';
  if (items.some((i) => i.status === 'failed' && !determined(i))) return noDesignClause(design);
  if (items.some((i) => determined(i) && !assumed(i)))
    return t`the statements of the sheet do not determine one design`;
  if (items.some(assumed)) return t`the design point rests on an assumed voltage`;
  return undefined;
}

/** A line as the clause after "At the design point,": its first word in lower case where it opens
 *  with plain text; a name keeps its case. */
const lowerFirst = (l: Line): Line => {
  const [first, ...rest] = l;
  if (first?.kind !== 'text' || !first.text) return l;
  return [
    { kind: 'text', text: first.text.charAt(0).toLowerCase() + first.text.slice(1) },
    ...rest,
  ];
};

/** The one line a range end that is not calculated gives for a failed item of the design point it
 *  waits on: that item's first specific sentence, after "At the design point, ". A design on an
 *  assumed level says the value is one; a finding that the statements do not determine one design
 *  gives the sentence after its heading; any other cause, the clause that names what failed. The
 *  details stay on the design point. */
export function designLine(i: Item): Line {
  const ref = { kind: i.kind, path: i.path, name: i.name };
  if (i.status === 'failed' && i.cause.kind === 'not-determined') {
    if (i.cause.data.why === 'assumed-level')
      return t`At the design point, ${itemName(ref)} is an assumed voltage.`;
    // A level that cannot hold a wire: the level and wire, with its reason, or how many it has.
    const [first] = i.cause.data.netlist ?? [];
    if (first?.problem === 'level-refused' && first.refused?.length) {
      const head = t`the sheet cannot impose ${ex(first.level ?? '')} on node ${nm(first.wires?.[0] ?? '')}`;
      return first.refused.length > 1
        ? t`At the design point, ${head}, for ${String(first.refused.length)} reasons.`
        : t`At the design point, ${head}, because ${refusalClause(first.refused[0])}.`;
    }
    const specific = i.cause.data.why !== 'not-found' && describe(i).segments[1];
    if (specific) return t`At the design point, ${lowerFirst(specific)}`;
  }
  const on = i.status === 'failed' ? pointerTo(i) : { ...ref, cause: 'cannot-evaluate' as const };
  return t`At the design point, ${withheldClause(on)}.`;
}

/** Whether a pointer in the list of a block names an item outside it, by its name in the list around it. */
const isNamedOutside = (r: WithheldOn): boolean => r.frame === 'parent' || r.frame === 'run';

/** The lines of a range end the engine does not calculate. With the design point's list: the reason,
 *  then one line for each failed item its pointers name. Without it: one line, with no reason, as
 *  what the pointer names cannot be told from the pointer alone. */
function notCalculatedText(
  on: readonly WithheldOn[],
  end: string | undefined,
  design: DesignRun | undefined,
): Line[] {
  const who = end === undefined ? t`This range end` : t`Range end ${nm(end)}`;
  const reason = design ? designReason(on, design) : undefined;
  const head = reason
    ? t`${who} is not calculated, because ${reason}.`
    : t`${who} is not calculated.`;
  if (!design) return [head];
  const clauses = on.flatMap((r): Line[] => {
    const own = pointedAt(r, design.items);
    return own?.status === 'failed' ? [designLine(own)] : [];
  });
  return distinctLines([head, ...clauses]);
}

/** What each kind of item is called where a sentence counts several. */
const COUNTED: Readonly<Record<Item['kind'], readonly [one: string, many: string]>> = {
  value: ['value', 'values'],
  search: ['value', 'values'],
  requirement: ['requirement', 'requirements'],
  device: ['transistor', 'transistors'],
  sheet: ['block', 'blocks'],
  part: ['part', 'parts'],
};

/** For each reason that items wait: how many wait for it, by what they are ("9 values and 2
 *  requirements are not calculated, because …"). An item that waits on several failed items counts
 *  under the first. A block that waits counts as one, with all in it that waits for the same
 *  reason. */
export function waitingLines(items: readonly Item[]): Line[] {
  // A block waits on its parent in the parent's words; counted here, it waits on the same item
  // as everything else that does, where the pointer says which.
  // What each one waits for in the count is the text of its own item.
  const reasonOf = ([{ blockers: _, ...on }]: readonly WithheldOn[]): Line =>
    withheldClause(on.cause ? { ...on, frame: undefined } : on);
  const pathOf = (i: Item): string => i.path.map((n) => n + PATH_SEP).join('');
  const blocks = items.flatMap((i): [Item, string, string][] =>
    i.kind === 'sheet' && i.path.length && i.status === 'withheld' && i.on[0]
      ? [[i, pathOf(i), lineText(reasonOf(i.on))]]
      : [],
  );
  const byReason = new Map<string, { reason: Line; counts: Map<string, number> }>();
  for (const i of items) {
    if (i.status !== 'withheld' || !i.on[0]) continue;
    const reason = reasonOf(i.on);
    const key = lineText(reason);
    if (blocks.some(([b, path, why]) => b !== i && why === key && pathOf(i).startsWith(path)))
      continue;
    const g = byReason.get(key) ?? { reason, counts: new Map<string, number>() };
    const word = COUNTED[i.kind][1];
    g.counts.set(word, (g.counts.get(word) ?? 0) + 1);
    byReason.set(key, g);
  }
  return [...byReason.values()].map(({ reason, counts }) => {
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    const what = Object.values(COUNTED)
      .filter(([, many], k, all) => counts.has(many) && all.findIndex((w) => w[1] === many) === k)
      .map(([one, many]) => t`${String(counts.get(many))} ${counts.get(many) === 1 ? one : many}`);
    return t`${andLines(what)} ${total === 1 ? 'is' : 'are'} not calculated, because ${reason}.`;
  });
}

/** What describe is told of a range end that is not calculated: the end's name, and the run of the
 *  design point, whose items its pointers name. */
export interface DescribeOptions {
  readonly end?: string;
  readonly design?: DesignRun;
  /** The list the item is read in, whose items its pointers name: a withheld item's fix is the
   *  fix of the failed item it waits on, found here. Without it a withheld item names no fix. */
  readonly list?: readonly Item[];
}

/** The fix of the first failed item that `on` points at and whose data name one: in the design
 *  point's list for a pointer to it, in `list` for any other. A pointer to the parent sheet names
 *  none, and neither does one to an item outside the block: the list around it holds that item. */
function rootFix(
  on: readonly WithheldOn[],
  list: readonly Item[] | undefined,
  design: readonly Item[] | undefined,
  rooted: (r: Item) => Item = (r) => r,
): Line | undefined {
  for (const r of on) {
    const [first] = findingsOn(r.blockers ?? []);
    if (first) return upperFirst(structureFix(first));
    if (isNamedOutside(r)) continue;
    const among = r.frame === 'design' ? design : list;
    const root = among && pointedAt(r, among);
    // An item of the list read in a block is named by its path from the top, as describe names it.
    const named = root && r.frame !== 'design' ? rooted(root) : root;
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
    return item.attributes?.kind === 'imposed'
      ? imposedText(item, item.attributes)
      : item.attributes?.kind === 'search' && item.attributes.nested
        ? nestedText(item, item.attributes.nested)
        : finding('', []);
  // A range end the engine does not calculate: the design point gives no design, and its items say
  // why.
  if (
    item.status === 'withheld' &&
    item.kind === 'sheet' &&
    !item.path.length &&
    item.on.some((r) => r.frame === 'design')
  )
    return finding(
      WITHHELD_NAME,
      notCalculatedText(item.on, end, design),
      rootFix(item.on, list, design?.items),
    );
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
      rootFix(item.on, list, design?.items, rooted),
    );
  const text = textOf(item.cause, rooted(item));
  return isOfSimplified(item.cause) ? ofSimplified(text) : text;
}

/** Whether a cause is a proof about the simplified circuit. */
const isOfSimplified = (c: Cause): boolean =>
  isProof(c) && 'circuit' in c.data && c.data.circuit === 'simplified';

/** A finding about the simplified circuit, for a reader that shows the full circuit too: its first line says
 *  which circuit it is about. */
function ofSimplified({ name, segments, fix }: FindingText): FindingText {
  const [first, ...rest] = segments;
  return finding(name, first ? [t`${WITH_IGNORED}, ${lowerFirst(first)}`, ...rest] : [], fix);
}

/** What a reader has to know of a verdict that rests on the simplified circuit alone. */
export const simplifiedHint = (v: Verdict<string>): readonly Line[] =>
  v.circuit
    ? [t`Drain effects are ignored here.`, t`With them, the tool found no design and no proof.`]
    : [];

/** What an item the run imposed at a given value instead of solving reads. */
export const IMPOSED_NAME = 'imposed';

/** What a solved param found in a pair by a search inside a search reads. */
export const NESTED_NAME = 'nested search';

function nestedText(r: ItemRef, pair: { outer: string; inner: string }): FindingText {
  const named = (n: string): Line => inBlock(n, r.path, { kind: 'search', path: r.path, name: n });
  return finding(NESTED_NAME, [
    t`${named(pair.outer)} and ${named(pair.inner)} depend on each other.`,
    t`The engine found them by a search inside a search.`,
    t`At each value of ${named(pair.outer)} that it tried, it searched for ${named(pair.inner)}.`,
  ]);
}

function imposedText(r: ItemRef, a: Extract<Attributes, { kind: 'imposed' }>): FindingText {
  const n = inBlock(r.name, r.path, { kind: r.kind, path: r.path, name: r.name });
  const relation = a.relation?.field === 'solveFor' ? 'the equation' : 'the constraint';
  return finding(IMPOSED_NAME, [
    t`${n} has the imposed value ${quantityText(a.value, a.unit)}.`,
    a.relation
      ? t`The engine did not check ${relation} of ${n} at this value.`
      : t`The tool did not check what the sheet requires of ${n} at this value.`,
  ]);
}

/** Whether the sheet at `within` says in full why an item in it failed. A block has an input that the sheet
 *  gives no number, and the reason is an expression of that sheet. Or typed values contradict each other or
 *  leave a current source too little voltage, and they can be anywhere from the top sheet down. */
export const parentSaysWhy = (
  f: ItemRef & { readonly cause: Cause },
  within: readonly string[] = [],
): boolean =>
  f.cause.kind === 'outside-range'
    ? !within.length && !!f.cause.data.typed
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
        : (selectorClause(f.cause) ?? balanceClause(f.cause) ?? withheldClause(pointerTo(f)));

/** What misses by less than the error of the table: a requirement, or a value that no search found. */
export const withinErrorClause = (f: FailedAt): Line =>
  f.cause.kind === 'fails'
    ? t`${itemName(f)} ${failsClause(f.cause.data)}`
    : t`${withheldClause(pointerTo(f))}, but the error of the table allows one`;

/** The failed items that say why a sample has no design (SampleStop), the cause of the others first:
 *  a hold that waits on another of them says nothing of its own. */
const stopRoots = (s: SampleStop): SampleStop['failed'] =>
  rootsFirst(s.failed).filter((f) => !holdWaitsOn(f, s.failed));

/** Why a sample of a sweep has no design to measure, as a clause after a place or "because": the
 *  first item that failed. Undefined where the sample names none. */
export function stopClause(s: SampleStop): Line | undefined {
  const [f] = stopRoots(s);
  if (!f) return undefined;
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

/** Why a verdict is what it is, where a line says more than its word: for each value the run held
 *  instead of solving, that the verdict is undetermined because of it. With `lead: false` the
 *  lines leave out "The verdict is undetermined, because", for a reader that names the verdict
 *  itself, and leave each failed item to that item's own text. */
export function verdictText(
  v: Verdict<string>,
  within: readonly string[] = [],
  { lead = true }: { lead?: boolean } = {},
): readonly Line[] {
  // A block's verdict names what it rests on by its path from the top, as describe does.
  const rooted = <R extends ItemRef>(r: R): R =>
    within.length ? { ...r, path: [...within, ...r.path] } : r;
  const held = (v.imposed ?? []).map(rooted);
  const lines: Line[] = [];
  if (held.length) {
    const names = andLines(held.map((r) => inBlock(r.name, r.path, r)));
    const are = held.length > 1 ? 'are' : 'is';
    lines.push(
      lead
        ? t`The verdict is ${VERDICT_WORDS.undetermined}, because ${names} ${are} imposed and not solved.`
        : t`${names} ${are} imposed and not solved.`,
    );
  }
  // An undetermined verdict gives one clause for each failed item it rests on: a range end's own
  // item by the end's name.
  // Without the lead, a reader that names the verdict itself gives a top-level item's own text, so
  // only an item inside a block (told in full in that block) and the entry of a range end
  // (isEndEntry) are said here, as a sentence of their own.
  // A block whose device has no table to size on: one clause for each device and reason, naming
  // every block sized on it and the one fix. What follows from those blocks is withheld, and says
  // so in its own list; it names no fix of its own.
  const unresolved = new Map<string, { of: Unresolved; blocks: string[] }>();
  for (const f of v.verdict === 'undetermined' ? v.failed.map(rooted) : []) {
    const d = unresolvedDevice(f);
    if (!d) continue;
    const k = `${d.problem}\u0000${d.name}\u0000${d.finger ?? ''}`;
    const at = unresolved.get(k) ?? { of: d, blocks: [] };
    at.blocks.push(f.path.join('.'));
    unresolved.set(k, at);
  }
  for (const { of, blocks } of unresolved.values()) {
    const { problem, isTransistor } = of;
    // The sheet's own device has no block path: it is "this sheet", said first.
    const own = blocks.includes('');
    const named = blocks.filter((b) => b !== '');
    const word = isTransistor ? 'transistor' : 'block';
    const blockWords =
      named.length > 1
        ? t`${word}s ${andLines(named.map((b) => [nm(b)]))}`
        : named.length
          ? t`${word} ${nm(named[0])}`
          : t``;
    const who = own ? (named.length ? t`this sheet and ${blockWords}` : t`this sheet`) : blockWords;
    const which = blocks.length > 1 ? t`${who} are` : t`${who} is`;
    const [why, fix] = UNRESOLVED_TEXT[problem](nm(of.name), {
      ...of,
      blocks: blocks.length,
      has: blocks.length > 1 ? t`${who} have` : t`${who} has`,
    });
    // A block that declares a type no single loaded device has is not sized on any: it declares it.
    const typed = problem === 'no-type' || problem === 'unchosen';
    const rel = typed
      ? named.length > 1
        ? t`${blockWords} declare that type`
        : t`${blockWords} declares that type`
      : t`${which} sized on it`;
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
      if (saidTogether(f) || holdWaitsOn(f, v.failed)) continue;
      if (!lead && !isEndEntry(f) && (!f.path.length || parentSaysWhy(f, within))) continue;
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
 *  imposed or could not size, then the text of each other failed item with its detail and its fix.
 *  `items` are the items of the run, or of the range end, that the verdict is about. */
export const verdictReason = (
  v: Verdict<string>,
  items: readonly Item[] | undefined,
): readonly Line[] =>
  distinctLines([
    ...verdictText(v, [], { lead: false }),
    ...v.failed
      .filter((f) => !saidTogether(f) && !holdWaitsOn(f, v.failed))
      .flatMap((f) => findingLines(describe(failedItem(f), [], { end: f.end, list: items }))),
    ...simplifiedHint(v),
  ]);

/** Why a verdict is what it is, for a place with room for a few lines: the whole reason where it
 *  takes `chars` characters or fewer, else one cause and its fix. `cut` says that the run's own
 *  text gives more, and `fix` that a fix is part of the text. Empty where the verdict names no
 *  item. */
export function verdictBrief(
  v: Verdict<string>,
  items: readonly Item[] | undefined,
  chars: number,
): { text: string; fix: boolean; cut: boolean } {
  const roots = rootsFirst(v.failed).filter((f) => !holdWaitsOn(f, v.failed));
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
export const failedItem = (f: Verdict<string>['failed'][number]): Item => ({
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
  'several-fingers': (d, of) => fingerProblemText(d, of, false),
  'finger-not-loaded': fingerProblemText,
};

/** What the text of a device that gives no table reads beside its name. */
interface UnresolvedOf extends Pick<Unresolved, 'candidates' | 'finger'> {
  /** How many blocks are on the device. */
  readonly blocks?: number;
  /** The blocks that the finger width is about, with the verb. */
  readonly has?: Line;
}

/** Why no table is that of the finger width of some transistors, and the fix. `hasKey` says whether the
 *  sheet states a finger width, with or without a value. The app has no field to add one. */
export function fingerProblemText(
  device: Segment,
  { candidates = [], finger, has = t`it has` }: UnresolvedOf,
  hasKey = true,
): [what: Line, fix: Line] {
  const loaded = t`${device} has tables for ${andLines(candidates.map((c) => t`${c}`))}`;
  if (finger === undefined) {
    // A finger width that names a choice without a value is open with the tables of one width too.
    const remove = candidates.length > 1 ? t`, or remove the tables of the other widths` : t``;
    return [
      t`${has} no finger width, and ${loaded}`,
      hasKey
        ? t`Type the finger width of the sheet or of each transistor${remove}.`
        : t`Remove the tables of the other widths.`,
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

/** What a checked point or range end that was not run is shown: its own word, and why. */
export const notAskedText = (
  what: 'range end' | 'checked point',
  name: string,
  design?: DesignRun,
): FindingText =>
  finding(NOT_ASKED_NAME, [
    what === 'range end'
      ? t`The engine did not run range end ${nm(name)}, because ${noDesignClause(design)}.`
      : t`The engine did not run the condition ${nm(name)}, because ${noDesignClause(design)}.`,
  ]);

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

/** A relation's field as a sentence names it. */
const relationOf = (field: string): string =>
  field === 'solveFor' ? 'the equation' : field === 'hold' ? 'the hold' : 'the constraint';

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

/** A solved param by the path EvaluateOptions.imposed names it with. */
const imposedName = (key: string): Line => {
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
  t`${WITH_IGNORED}, no current depends on ${imposedName(name)}.`;

/**
 * Every statement about a sheet's simplified circuit (SimplifiedReport). Each says which circuit it
 * is about. Where every solved param was found there: their values, how each declaration reads its
 * devices, that the values are not the design, and each relation of the top sheet that the full
 * circuit holds outside its tolerance at those values. Otherwise: each search or device that failed
 * there, with its own text and its fix. The verdict never reads any of this. With `tables`, the
 * values found and each relation's miss are left to a view that shows them as tables. With `rows`,
 * the view has a row for each declaration and for each value, found or not, so no sentence repeats them.
 * With `decides`, the verdict rests on a proof of this circuit (Verdict.circuit) and says what the tool
 * found for the full circuit, so no sentence here says anything of it.
 */
export function simplifiedText(
  r: SimplifiedReport,
  opts: { tables?: boolean; rows?: boolean; decides?: boolean } = {},
): FindingText {
  // The report opens by naming each declaration it reads under, by its label.
  const lines: Line[] = r.declared.length && !opts.rows ? [t`${underText(r.declared)}.`] : [];
  const close = opts.decides ? [] : [t`The full circuit is solved apart from this.`];
  // Where the full circuit's own searches started: from the values found here, or, where this
  // circuit found none to start from, from the middle of each range.
  const st = r.start;
  const names = (ns: readonly string[]): Line => andLines(ns.map((n) => [nm(n)]));
  // What each member of a group of the full circuit was held at while another was searched: its
  // value here where the full circuit's wiring allows it, else the middle of its range, and why.
  // Only a member of a group is held while another is searched, so only those are named.
  const from = st ? st.from.filter((n) => st.grouped.includes(n)) : [];
  const middle = st ? st.middle.filter((n) => st.grouped.includes(n)) : [];
  const fromMiddle: Line[] = !st?.grouped.length
    ? []
    : !from.length
      ? [
          t`On the full circuit, each member of a group was kept at the middle of its range until found.`,
        ]
      : !middle.length
        ? [
            t`On the full circuit, each member of a group was kept at its simplified value until it was found.`,
          ]
        : [
            from.length > 1
              ? t`On the full circuit, ${names(from)} were kept at their simplified values until found.`
              : t`On the full circuit, ${names(from)} was kept at its simplified value until found.`,
            middle.length > 1
              ? t`On the full circuit, ${names(middle)} were kept at the middle of their ranges until found.`
              : t`On the full circuit, ${names(middle)} was kept at the middle of its range until found.`,
          ];
  // A device the full circuit cannot size at the simplified values sends every member to the
  // middle; the wires that refused some of them are then not why.
  const unsized = (st?.unsized ?? []).map(({ device }) =>
    isOwnDevice(device) ? partName(device) : [nm(device)],
  );
  if (unsized.length)
    fromMiddle.push(
      t`The full circuit cannot size ${andLines(unsized)} at these values, so its search did not start from them.`,
    );
  else
    for (const f of (st?.refused ?? []).filter((f) => st?.grouped.includes(f.name)))
      fromMiddle.push(
        t`On the simplified circuit, ${nm(f.name)} is ${quantityText(f.value, f.unit)}, ${f.side} node ${nm(f.wire)} at ${quantityText(f.at, f.unit)}.`,
        t`The full circuit's wiring puts it ${f.side === 'below' ? 'above' : 'below'} that node, so it was kept at the middle of its range.`,
      );
  if (r.outcome === 'not-separated') {
    for (const g of r.together ?? [])
      lines.push(t`With the declared simplifications, ${names(g)} still read each other.`);
    if (r.separatedBy?.length)
      // Each engine-evaluated simplification is the bare form here: the one the sheet can declare.
      lines.push(t`Declaring ${simplificationPhrase('own-gate')} on the sheet separates them.`);
    lines.push(t`The engine did not search the simplified circuit.`);
    lines.push(...fromMiddle, ...close);
    return finding(SIMPLIFIED_NAME, unlinked(lines));
  }
  // The sheet's own solved params, searched one at a time in the analysis's order.
  if ((r.order?.length ?? 0) > 1)
    lines.push(t`On the simplified circuit, the engine searched ${names(r.order ?? [])} in turn.`);
  if (r.outcome === 'order-failed') {
    for (const c of r.changed ?? []) {
      const own = r.items.find((i) => i.kind === 'search' && !i.path.length && i.name === c.name);
      const field =
        own?.status === 'failed' && own.cause.kind === 'did-not-settle'
          ? own.cause.data.members.find((m) => m.unknown === c.name)?.relation.field
          : undefined;
      lines.push(
        t`On the simplified circuit, ${relationOf(field ?? 'designConstraint')} of ${nm(c.name)} no longer held when read again after the last search.`,
      );
    }
    lines.push(t`The simplified solution is not used.`);
    lines.push(...fromMiddle, ...close);
    return finding(SIMPLIFIED_NAME, unlinked(lines.map(upperFirst)));
  }
  if (r.outcome === 'found') {
    // A view that shows the values itself leaves their sentences out.
    const values = Object.entries(opts.tables || opts.rows ? {} : r.values).map(
      ([k, v]) => t`${imposedName(k)} = ${quantityText(v, r.units?.[k])}`,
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
    lines.push(...fromMiddle);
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
    const missed = opts.tables ? [] : cost.filter((c) => Math.abs(c.lhs - c.rhs) > c.tolerance);
    if (missed.some((c) => c.relation.law))
      lines.push(t`The full circuit does not meet its equations at these values.`);
    const large = missed.filter((c) => !isSmallMiss(c));
    for (const { name, field, relation, lhs, rhs, unit } of large.length ? large : missed)
      lines.push(
        relation.law
          ? t`${offText(relation.law, lhs, rhs, true)}.`
          : t`At these values on the full circuit, ${relationOf(field)} of ${nm(name)} on this sheet is off by ${quantityText(lhs - rhs, unit)}.`,
      );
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
  lines.push(...fromMiddle, ...close);
  return finding(SIMPLIFIED_NAME, unlinked(distinctLines(lines.map(upperFirst))));
}

/** Lines whose names link to no item: every item of a result is the full circuit's, so a name in a
 *  statement about the simplified circuit is plain text, never a way to the full circuit's card. */
function unlinked(lines: readonly Line[]): Line[] {
  return lines.map((l) => l.map(({ ref: _ref, ...s }) => s));
}
