// The list that says how a number was calculated, as data for SumList.svelte. The equation and its parts
// are those that the calculation gives (CalculatedValue), so no list writes an equation of its own.

import {
  UNIT_SPACE,
  acceptedTexts,
  andList,
  formatDisplay,
  PREFERRED,
  checkMarginText,
  kclLine,
  lengthEnd,
  lengthText,
  limitName,
  limitPlace,
  lineText,
  nonePasses,
  nodeOfName,
  plainNumber,
  namespaceUnit,
  sheetFile,
  toleranceText,
  type CalculatedPart,
  type CalculatedValue,
  type FallbackNote,
  type FindWords,
  type LengthFound,
  type LengthRead,
  type RequirementRead,
  type TableError,
} from '@gmid/mostab-core';
import { APPROX } from './approx';
import type { FieldView } from './filefields';
import { escapeHtml, htmlPlain, nameHtml, nodeName, qLabel } from './labels';
import { equationHtml } from './mathml';
import { NEAR_MISS } from './verdict';

/** How the cells of a column stand: a name in bold, words in grey that can take several lines, a typeset
 *  sum, or a number at the right. */
export type SumColumn = 'name' | 'words' | 'sum' | 'number';

/** Words that lead somewhere, with what follows them on the line. */
export interface SumLink {
  /** The words of the same sentence before them. The words after them then stand as they are written. */
  readonly beforeHtml?: string;
  readonly html: string;
  readonly open: (e: MouseEvent) => void;
  readonly restHtml?: string;
  /** The next name of the same words, which leads somewhere else. */
  readonly next?: string | SumLink;
}

/** A name with words about it in grey, as the head of a list has them. */
export interface SumName {
  readonly html: string;
  readonly wordsHtml: string;
}

/** A list with a head and one row for each part. Every text is safe HTML. */
export interface SumList {
  /** What the list is about, in its head: a name, words about it, and its number. */
  readonly nameHtml: string;
  readonly wordsHtml?: string;
  readonly totalHtml?: string;
  /** What the list comes down to, as a sentence. */
  readonly sentenceHtml?: string;
  /** The equations behind the number, as expressions that Equation.svelte draws. */
  readonly equations?: readonly string[];
  readonly columns: readonly SumColumn[];
  /** What each column says, where its numbers do not say it themselves. */
  readonly headsHtml?: readonly string[];
  /** One cell for each column. */
  readonly rows: readonly (readonly (string | SumLink | SumName)[])[];
  /** The places of the rows that divide the row above them further. */
  readonly under?: ReadonlySet<number>;
  /** The rows are still being calculated. */
  readonly isWaiting?: true;
  /** Sentences under the rows. What a number marked ≈ rests on has the colour of the mark. */
  readonly notes: readonly { readonly html: string; readonly isNear?: true }[];
  readonly link?: SumLink;
}

/** What a list takes from the screen: how it writes a number, and how the calculation got a part. */
export interface ListWords {
  readonly numberOf: (part: CalculatedPart) => string;
  readonly howOf: (name: string) => CalculatedValue | undefined;
}

/** The head of a list: the name and the number as they stand where it opens, and words such as the point
 *  that the number is of. `of` is the transistor that the number belongs to, so the rows can leave it
 *  out. */
export type ListHead = Pick<SumList, 'nameHtml' | 'wordsHtml' | 'totalHtml'> & {
  readonly of?: string;
};

/** A current density reads in µA/µm, which is the same number as in A/m. */
export const numberText = (v: number, unit: string | undefined, display?: string): string =>
  unit === 'A/m'
    ? `${plainNumber(v)}${UNIT_SPACE}µA/µm`
    : formatDisplay(v, unit, display, true, true);

// A list for each way to calculate -------------------------------------------------------------------

/** How a number was calculated: its equation with the number of each name, or the point at which the table
 *  was read. */
export function calculatedList(c: CalculatedValue, head: ListHead, words: ListWords): SumList {
  if (c.kind === 'sum') return capacitanceList(c);
  const { of, ...own } = head;
  const parts = c.kind === 'table' ? partsOfRead(c) : c.parts;
  const isOf = ({ name }: CalculatedPart): boolean =>
    !name.includes('.') || name.slice(0, name.lastIndexOf('.')) === of;
  const ownName = ofTransistor(parts.every(isOf) ? of : undefined);
  // The voltage of a node leads back to what gives each part of its sum.
  const isOfNode = c.kind === 'law' && c.law === 'KVL' && nodeOfName(c.name) !== undefined;
  const rows = parts.map((p) => {
    // A size has no other place that says where the table was read for it.
    const how = c.kind === 'size' || isOfNode ? words.howOf(p.name) : undefined;
    const source = isOfNode && !how ? 'typed' : sourceHtml(how, words, ownName);
    return [
      nameHtml(ownName(p.name)),
      p.expr === undefined ? source : shortHtml(p.expr),
      p.value === undefined ? '' : (how?.fallbacks?.length ? APPROX : '') + words.numberOf(p),
    ];
  });
  const hasWords = rows.some(([, source]) => source);
  const read = c.kind === 'size' ? parts.flatMap((p) => words.howOf(p.name)?.fallbacks ?? []) : [];
  const equation = equationOf(c);
  return {
    ...own,
    ...(equation === undefined ? {} : { equations: [joined(ownName(equation))] }),
    columns: hasWords ? ['name', 'words', 'number'] : ['name', 'number'],
    rows: hasWords ? rows : rows.map(([name, , number]) => [name, number]),
    notes: [
      ...sentences(c, words, of).map((html) => ({ html })),
      ...nearNotes([...(c.fallbacks ?? []), ...read]),
    ],
  };
}

/** Why there is no number, as a sentence. `words` are those of a hatched cell, "waits for gm/ID of M1". */
export const waitingText = (words: string): string =>
  words.startsWith('waits for ')
    ? `This ${words}.`
    : `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
/** The list of a hatched cell, which has that sentence alone. */
export const waitingList = (nameHtml: string, words: string): SumList => ({
  nameHtml,
  columns: [],
  rows: [],
  notes: [{ html: escapeHtml(waitingText(words)) }],
});

/** What gave a number, as a sentence for a place that has no list: "KCL at node tail sets it.". `of` is the
 *  transistor that the number belongs to. */
export function sourceText(c: CalculatedValue, of: string): string {
  const setBy = (names: readonly string[]): string =>
    `${andList(names)} ${names.length > 1 ? 'set' : 'sets'} it.`;
  const ownName = ofTransistor(of);
  const plain = (name: string): string => htmlPlain(nameHtml(ownName(name)));
  if (c.kind === 'table')
    return setBy([`The table at ${andList(Object.keys(c.read.at).map(plain))}`]);
  if ((c.kind === 'law' || c.kind === 'search') && c.law === 'KCL')
    return setBy([lineText(kclLine(c.node))]);
  if (c.parts.length) return setBy(c.parts.map((p) => plain(p.name)));
  const [why] = c.kind === 'law' ? withoutParts(c, of) : [];
  return why ? htmlPlain(why) : setBy(['Its equation']);
}

const joined = sheetFile.withJoinedNames;
const kclHtml = (node?: string): string => escapeHtml(lineText(kclLine(node)));

/** Takes the name of the transistor `of` off its own quantities, because the head has it. */
function ofTransistor(of: string | undefined): (text: string) => string {
  if (of === undefined) return (text) => text;
  const path = `${of.replaceAll('.', '\\.')}\\.`;
  const own = new RegExp(`(?<![\\w.])${path}(?=\\w+(?![\\w.]))`, 'g');
  return (text) => text.replace(own, '');
}

/** The equation of a value. One name alone is not one, because its row says the same, and neither is the
 *  number 0. */
function equationOf(c: CalculatedValue): string | undefined {
  if (c.kind === 'search') return c.sides.map(({ expr }) => expr).join(' == ');
  return c.equation === undefined || isPlain(c.equation) ? undefined : c.equation;
}

/** Whether an expression is one name or one number. */
const isPlain = (expr: string): boolean =>
  /^\s*[\w.]+\s*$/.test(expr) || nodeOfName(expr.trim()) !== undefined;

/** The rows of a read of the table: the numbers that a definition has, or the point of the read. */
const partsOfRead = ({ equation, parts, read }: CalculatedValue & { readonly kind: 'table' }) =>
  equation === undefined ? pointParts(read.at) : isPlain(equation) ? [] : parts;
/** The point at which the table was read, as the parts of a list. */
const pointParts = (at: Readonly<Record<string, number>>): CalculatedPart[] =>
  Object.entries(at).map(([name, value]) => ({ name, value, unit: namespaceUnit(name) }));
/** The same point in the words of one line: "gm/ID 16, L 1 µm, VDS 540.3 mV". */
const pointHtml = (at: Readonly<Record<string, number>>, { numberOf }: ListWords): string =>
  pointParts(at)
    .map((p) => `${qLabel(p.name)}${UNIT_SPACE}${numberOf(p)}`)
    .join(', ');

/** What gave a part of a size, in the words of one line. */
function sourceHtml(
  how: CalculatedValue | undefined,
  words: ListWords,
  ownName: (text: string) => string,
): string {
  if (!how) return '';
  switch (how.kind) {
    case 'table':
      return `table at ${pointHtml(how.read.at, words)}`;
    case 'law':
    case 'search':
      if (how.law === 'KCL') return kclHtml(how.node);
      return how.kind === 'law' ? shortHtml(ownName(how.equation)) : sideHtml(how, ownName);
    default:
      return shortHtml(ownName(how.equation));
  }
}

/** What a search made equal to the value itself. Empty where it looked for something else. */
function sideHtml(
  { name, sides }: CalculatedValue & { readonly kind: 'search' },
  ownName: (text: string) => string,
): string {
  const other = sides.find((_, i) => sides[1 - i].expr.trim() === name);
  return other ? shortHtml(ownName(other.expr)) : '';
}

/** The most characters of an expression that stands typeset among the words of a row. */
const MOST_IN_ROW = 40;
const shortHtml = (expr: string): string =>
  expr.length > MOST_IN_ROW ? 'your equation' : equationHtml(joined(expr));

/** What the equation of a list doesn't say: which law gives it, and what a search looked for. */
function sentences(c: CalculatedValue, words: ListWords, of: string | undefined): string[] {
  const ofParts = c.kind === 'size' ? c.parts.map((p) => words.howOf(p.name)) : [];
  const read = [c, ...ofParts].find((how) => how?.kind === 'table' && how.flows);
  const flows = (read ?? c).flows;
  if (!flows) return ofKind(c, words, of);
  const [from, to] = [flows.from, flows.to].map((node) => escapeHtml(nodeName(node)));
  const so = read ? ', so the drain and the source are exchanged in the table' : '';
  return [...ofKind(c, words, of), `The current flows from ${from} to ${to}${so}.`];
}

function ofKind(c: CalculatedValue, words: ListWords, of: string | undefined): string[] {
  const name = nameHtml(c.name);
  if (c.kind === 'table') return readSentences(c, words);
  if (c.kind === 'law') {
    if (c.law === 'KCL') return [`${kclHtml(c.node)} sets it.`];
    if (c.law === 'equal-halves') return ['The two halves of the circuit are equal.'];
    if (c.law === 'no-current' && c.parts.length) return [`No current flows into ${name}.`];
    return c.parts.length ? [] : withoutParts(c, of);
  }
  if (c.kind !== 'search') return [];
  const [left, right] = c.sides;
  const each = isPlain(left.expr) || isPlain(right.expr) ? undefined : left;
  const { unit } = c;
  const what = `${name} is the ${VALUE_WORDS[unit ?? ''] ?? 'value'} where`;
  const isOwnNode = c.law === 'KCL' && c.node === nodeOfName(c.name);
  const holds =
    c.law === 'KCL' ? `${kclHtml(isOwnNode ? undefined : c.node)} holds` : 'both sides are equal';
  const number = each && words.numberOf({ name: '', unit: each.unit, value: each.value });
  return [`${what} ${holds}.`, ...(number ? [`Each side is ${number}.`] : [])];
}

/** Where the numbers of a read of the table are from. */
function readSentences(
  { equation, parts, read }: CalculatedValue & { readonly kind: 'table' },
  words: ListWords,
): string[] {
  const { at, table, width, isDiode } = read;
  const from = `the table of ${escapeHtml(table)}`;
  // A number of the header has no point, and a stand-in for one that the table doesn't have is no read of it.
  if (equation !== undefined && isPlain(equation))
    return parts.length ? [`The header of ${from} gives it.`] : [];
  return [
    equation === undefined
      ? `Read from ${from} at this point.`
      : `Its parts are read from ${from} at ${pointHtml(at, words)}.`,
    ...(width === undefined ? [] : [`The transistor in the table is ${lengthText(width)} wide.`]),
    ...(isDiode ? [`The drain is on the gate, so ${qLabel('vds')} is ${qLabel('vgs')}.`] : []),
  ];
}

/** What a value that a search finds is called, by its unit. */
const VALUE_WORDS: Readonly<Record<string, string>> = {
  V: 'voltage',
  A: 'current',
  m: 'length',
  ohm: 'resistance',
};

type Law = CalculatedValue & { readonly kind: 'law' };
/** The terminals of a voltage that is 0 V because they are on one node. */
const ENDS: Readonly<Record<string, readonly string[]>> = {
  vgs: ['gate', 'source'],
  vds: ['drain', 'source'],
  vsb: ['source', 'body'],
};
/** Why a number that has no parts is zero. `of` is the transistor that it belongs to. */
function withoutParts({ name, law }: Law, of: string | undefined): string[] {
  if (law === 'no-current')
    return of === undefined ? [] : [`${escapeHtml(of)} carries no current.`];
  const [one, other] = ENDS[name] ?? [];
  return one ? [`The ${one} and the ${other} are on one node.`] : [];
}

// A length that the search found ------------------------------------------------------------------------

/** The two sides of a requirement: "9.211 mV", "± 0.1 mV" and "≤ 10 mV". */
export interface ComparedText {
  readonly value: string;
  /** The table error, where the requirement misses by less than that. */
  readonly error?: string;
  readonly limit: string;
}

/** What the list of a found length takes from the screen. */
export interface FoundWords {
  readonly nameHtml: string;
  readonly find: FindWords;
  /** The two numbers that a requirement compares. */
  readonly compared: (check: string, read: RequirementRead, error?: TableError) => ComparedText;
  /** Leads to the row of a requirement, where it has one. */
  readonly openCheck: (check: string) => SumLink['open'] | undefined;
}

const nearHtml = (text: string): string => `<span class="near">${escapeHtml(text)}</span>`;

/** Why the search took a length: the requirement that fails at the next stored length, with its numbers at
 *  both, or that the lengths end there. Where each length misses, it is what the found one and the next best
 *  one miss. The numbers are those of the search. */
export function foundList(found: LengthFound, w: FoundWords): SumList | undefined {
  const { value, prefer, misses, compared } = found;
  if (value === undefined) return undefined;
  const words = ({ length, by, read, tableError }: LengthRead): string | SumLink => {
    if (by.id === undefined || !read)
      return length === value
        ? 'passes'
        : escapeHtml(by.reason?.map(lineText).join(' ') ?? 'The design has no answer.');
    const isOne = w.find.keys.length < 2 && by.at.rangeEnd === undefined;
    const where = isOne ? '' : ` at ${escapeHtml(lineText(limitPlace(by, w.find)))}`;
    const { value: own, error, limit } = w.compared(by.id, read, tableError);
    const errorHtml = error === undefined ? '' : ` ${nearHtml(error)}`;
    const restHtml = `${escapeHtml(own)}${errorHtml} ${escapeHtml(limit)}${where}`;
    const nameHtml = escapeHtml(lineText(limitName(by, w.find)));
    const open = w.openCheck(by.id);
    return open ? { html: nameHtml, open, restHtml } : `${nameHtml} ${restHtml}`;
  };
  const marginHtml = ({ read, tableError }: LengthRead): string => {
    const text = read ? checkMarginText(read) : '';
    return tableError ? nearHtml(`${NEAR_MISS}${UNIT_SPACE}${text}`) : escapeHtml(text);
  };
  const rows = compared?.map((r) => [lengthText(r.length), words(r), marginHtml(r)]);
  const notes = misses ? nonePasses(found, w.find) : [];
  return {
    nameHtml: w.nameHtml,
    wordsHtml: misses ? 'the smallest miss' : `the ${PREFERRED[prefer]} that passes`,
    totalHtml: lengthText(value),
    columns: ['name', 'words', 'number'],
    rows: rows ?? [[lengthText(value), lengthEnd(found), '']],
    notes: notes.map((l) => ({ html: escapeHtml(lineText(l)) })),
  };
}

// How far a result can be from an exact limit ----------------------------------------------------------

/** What the tolerance of a requirement with = means: the lowest and the highest result that pass. The limit has a
 *  `number`, unless it is an expression or not typed yet. */
export function toleranceList(
  { labelHtml, text, units }: Pick<FieldView, 'labelHtml' | 'text' | 'units'>,
  tolPct: number,
  number: unknown,
): SumList {
  const head = { nameHtml: 'tolerance', wordsHtml: `of ${labelHtml}` };
  const within = toleranceText(tolPct);
  const list = { ...head, totalHtml: `± ${within}`, columns: ['words', 'number'] } as const;
  if (typeof number !== 'number') {
    const limit = escapeHtml(text) || 'the limit';
    return {
      ...list,
      rows: [],
      notes: [{ html: `A result within ${within} of ${limit} passes.` }],
    };
  }
  const [lowest, highest] = acceptedTexts(number, tolPct, units).map(escapeHtml);
  return {
    ...list,
    rows: [
      ['lowest', lowest],
      ['highest', highest],
    ],
    notes: [{ html: 'A result between these two passes.' }],
  };
}

// What a lesser form rests on ------------------------------------------------------------------------

/** What stands in the place of a quantity that no column gives. */
const lesserHtml = (note: FallbackNote): string => {
  const { quantity, missing, form, inNoTable, header, drawn } = note;
  if (inNoTable) return `No table has ${escapeHtml(quantity)}. The sum leaves it out.`;
  if (header ?? drawn) return `${escapeHtml(note.says)}.`;
  // A quantity that no column holds, such as a noise, has another equation without the missing column.
  if (missing.length && !missing.includes(quantity))
    return `The table has no ${andList(missing.map((m) => qLabel(m)))}, so ${qLabel(quantity)} is ${equationHtml(form)}.`;
  const lacks = `The table has no ${qLabel(quantity)}.`;
  return form === '0'
    ? `${lacks} The sum leaves it out.`
    : `${lacks} ${qLabel(form)} stands in its place.`;
};
const nearNotes = (lesser: readonly FallbackNote[]): SumList['notes'] =>
  [...new Set(lesser.map(lesserHtml))].map((note) => ({ html: APPROX + note, isNear: true }));

/** Whether a number rests on a lesser form of one of its parts. With a table, only a part on it counts. */
export const hasLesserForm = ({ parts }: CalculatedValue, table?: string): boolean =>
  parts.some((p) => p.fallbacks?.length && (table === undefined || p.table === table));

// The capacitance of a node --------------------------------------------------------------------------

const TERMINAL_WORDS = [
  ['g', 'gate'],
  ['d', 'drain'],
  ['s', 'source'],
  ['b', 'body'],
] as const;

/** What each part of the circuit adds to the capacitance of a node, the largest first. */
function capacitanceList({ name, unit = 'F', value = NaN, parts }: CalculatedValue): SumList {
  // Femto is the smallest prefix that a value takes by itself, and a small transistor adds less than 1 fF.
  const number = (v: number, isLesser: boolean): string =>
    (isLesser ? APPROX : '') +
    escapeHtml(
      formatDisplay(v, unit, Math.abs(v) < 1e-15 ? `f${unit}` : undefined, false, true, true),
    );
  const size = (v = 0): number => Math.abs(v);
  const lesser = parts.flatMap((p) => p.fallbacks ?? []);
  return {
    nameHtml: qLabel(name),
    wordsHtml: 'other nodes at AC ground',
    totalHtml: number(value, lesser.length > 0),
    columns: ['name', 'words', 'sum', 'number'],
    rows: [...parts]
      .sort((a, b) => size(b.value) - size(a.value))
      .map(({ name: of, terminals, term, value: v, fallbacks }) => [
        escapeHtml(of),
        TERMINAL_WORDS.flatMap(([t, word]) => (terminals?.includes(t) ? [word] : [])).join(', '),
        // A drawn capacitor adds its own value, so it needs no sum.
        terminals && term ? equationHtml(term) : '',
        v === undefined ? '' : number(v, !!fallbacks?.length),
      ]),
    notes: nearNotes(lesser),
  };
}
