// A line that a designer types, read while it is still a text: the names that complete the word at
// the cursor, and the first mistake with its place and its corrections. Pure, deterministic, zero
// DOM. The names that the line can read come in as a list, so nothing here knows a table or a
// sheet. A name with a dot (`M1.gm`) is one word, and so is what a line reads of a node, `V(out)` or
// `C(out)`.

import {
  countRefusal,
  functionNames,
  nameRefusal,
  nodeOfCapacitance,
  nodeOfName,
  parse,
  syntaxAt,
  type ExprNode,
  type Refusal,
  type RefusedForm,
  type SyntaxProblem,
} from './index';
import { CONSTANTS } from '../constants';
import { readUnit, statedUnit } from './units';

/** A part of a line, as character positions from 0. `to` is the position after its last one. */
export interface TextSpan {
  readonly from: number;
  readonly to: number;
}

interface Token extends TextSpan {
  readonly kind: 'number' | 'name' | 'sign';
  /** Its characters. `V(out)` has no spaces here, also where the line has some. */
  readonly text: string;
}

const NUMBER = String.raw`(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?`;
// The letters of a name above U+0080 are letters of an alphabet, so the minus sign U+2212 is a sign.
const NAME = String.raw`[\p{L}_$][\p{L}\d_$]*(?:\.[\p{L}\d_$]*)*`;
const NODE_READ = String.raw`([VC])\s*\(\s*([A-Za-z_]\w*)\s*\)`;
const TOKEN = new RegExp(
  `(${NUMBER})|(?!(?:and|or|not)\\b)(${NODE_READ}|${NAME})|\\w+|\\|\\||&&|[=!]==|=[<>]|[<>=!]=|<<|>>|\\*\\*|\\S`,
  'gu',
);

/** The numbers, names and signs of a line. Letters after a number belong to it where the engine reads
 *  them as its prefix (`2k`) or refuses them as its unit (`1.5 V`), unless they are a known name. */
function tokensOf(line: string, known?: ReadonlySet<string>): Token[] {
  const out: Token[] = [];
  for (const m of line.matchAll(TOKEN)) {
    const kind = m[1] !== undefined ? 'number' : m[2] !== undefined ? 'name' : 'sign';
    const word = m[3] === undefined ? m[0] : `${m[3]}(${m[4]})`;
    const to = m.index + m[0].length;
    const last = out.at(-1);
    if (kind === 'name' && last?.kind === 'number') {
      const text = line.slice(last.from, to);
      const problem = syntaxAt(text);
      if (problem ? problem.refused && !known?.has(word) : last.to === m.index) {
        out[out.length - 1] = { kind: 'number', text, from: last.from, to };
        continue;
      }
    }
    out.push({ kind, text: word, from: m.index, to });
  }
  return out;
}

/** The names of quantities on a line, each one time in the order of the line. A name before a bracket
 *  is one only where `known` has it, because any other is a call. The same holds for a word directly
 *  after a number, such as `mega` in `10 mega`, because the line is wrong there. */
export function namesOn(line: string, known: ReadonlySet<string>): string[] {
  const tokens = tokensOf(line, known);
  const functions = functionNames();
  const isName = ({ kind, text }: Token, i: number): boolean =>
    kind === 'name' &&
    (known.has(text) ||
      (tokens[i + 1]?.text !== '(' &&
        tokens[i - 1]?.kind !== 'number' &&
        !functions.includes(text)));
  return [...new Set(tokens.filter(isName).map((t) => t.text))];
}

/** A name as a designer types it: the voltage of a node also by the node alone. */
const spoken = (name: string): string => nodeOfName(name) ?? name;

/** A name without what a designer leaves out or writes in another way: `gmId`, `gm_id` and `gm.id`
 *  are alike. */
const bare = (name: string): string => spoken(name).toLowerCase().replace(/[_.]/g, '');

/** Whether two names differ only in case, `_` or `.`, as `M1_gm` and `M1.gm` do. */
export const isAlike = (a: string, b: string): boolean => bare(a) === bare(b);

// --- the list at the cursor --------------------------------------------------

/** The names that complete the word at the cursor, best first, and the word that they replace. */
export interface Completions {
  readonly span: TextSpan;
  readonly names: readonly string[];
}

/** What a line reads of a node, with its bracket still open, or closed. */
const OPEN_NODE_READ = /(?<![\p{L}\d_$.])(([VC])\s*\(\s*)[A-Za-z_]?\w*\s*\)?/gu;
/** The node that a name reads the voltage or the capacitance of. */
const nodeIn = (name: string): string | undefined => nodeOfName(name) ?? nodeOfCapacitance(name);

/**
 * The names that start as the word before the cursor does. None before the second letter of a word,
 * unless the word has a dot: after `M8.` every name of M8 fits. After `V(` or `C(` every node fits, and
 * a node is found by its own name too. A name that is typed in full comes first, then the others in the order
 * of `names`, and a name that only fits without its `_` or its dot (`gmid` for `gm_id`) comes after
 * them.
 */
export function completionsAt(
  line: string,
  cursor: number,
  names: readonly string[],
): Completions | undefined {
  const read = [...line.matchAll(OPEN_NODE_READ)]
    .map(({ index, 0: text, 1: start, 2: letter }) => ({
      from: index,
      at: index + start.length,
      text,
      letter,
    }))
    .find(({ from, at, text }) => at <= cursor && cursor <= from + text.replace(/\)$/, '').length);
  if (read) {
    const { from, at, text, letter } = read;
    const node = line.slice(at, cursor).trim().toLowerCase();
    const found = names.filter(
      (n) => n[0] === letter && nodeIn(n)?.toLowerCase().startsWith(node),
    );
    return found.length ? { span: { from, to: from + text.length }, names: found } : undefined;
  }
  const word = tokensOf(line).find((t) => t.kind === 'name' && t.from < cursor && cursor <= t.to);
  if (!word) return undefined;
  const typed = line.slice(word.from, cursor);
  if (typed.length < 2 && !typed.includes('.')) return undefined;
  const start = typed.toLowerCase();
  const rank = (name: string): number =>
    name === typed
      ? 0
      : (nodeIn(name) ?? name).toLowerCase().startsWith(start)
        ? 1
        : !/[_.]/.test(typed) && bare(name).startsWith(start)
          ? 2
          : 3;
  const found = [0, 1, 2].flatMap((r) => names.filter((n) => rank(n) === r));
  return found.length ? { span: { from: word.from, to: word.to }, names: found } : undefined;
}

// --- the name that was meant -------------------------------------------------

/** How many letters differ between two words: added, left out, changed, or two exchanged. */
function lettersApart(a: string, b: string): number {
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = last;
    last = row;
  }
  return last[b.length];
}

/**
 * The one name of `names` that a wrong name can mean, or undefined where none or several can. The
 * voltage of a node with exactly this name comes first. A name that differs only in case, `_` or `.` goes before one with a doubled letter, and that one
 * before a name that is one letter away, then two. A word of four letters or fewer allows one
 * letter, and one of two letters none, because most short names are that close to each other. After
 * the dot of a part, such as `M1.gmm`, only the quantities of that part count.
 */
export function meantName(wrong: string, names: readonly string[]): string | undefined {
  const start = wrong.slice(0, wrong.lastIndexOf('.') + 1);
  const quantities = start ? names.filter((n) => n.startsWith(start)) : [];
  if (quantities.length) {
    const [quantity, ...others] = [wrong, ...quantities].map((n) => n.slice(start.length));
    const meant = meantName(quantity, others);
    return meant === undefined ? undefined : start + meant;
  }
  const w = bare(wrong);
  const single = (s: string): string => s.replace(/(.)\1+/g, '$1');
  const steps: ((name: string) => boolean)[] = [
    (n) => nodeOfName(n) === wrong,
    (n) => bare(n) === w,
    (n) => single(bare(n)) === single(w),
    (n) => w.length > 2 && lettersApart(w, bare(n)) === 1,
    (n) => w.length > 4 && lettersApart(w, bare(n)) === 2,
  ];
  for (const fits of steps) {
    const found = names.filter(fits);
    if (found.length) return found.length === 1 ? found[0] : undefined;
  }
  return undefined;
}

/** The name of `names` that a new name was probably meant to be (meantName). None where the two start
 *  with another letter or have other digits, because `p_out` and `R_out`, or `ro5` and `ro8`, are two
 *  quantities. */
export function nearName(name: string, names: readonly string[]): string | undefined {
  const digits = (s: string): string => s.replace(/\D/g, '');
  const isNear = (n: string): boolean =>
    bare(n)[0] === bare(name)[0] && digits(spoken(n)) === digits(name);
  const meant = meantName(name, names);
  return meant !== undefined && isNear(meant) ? meant : undefined;
}

// --- the first mistake -------------------------------------------------------

/** A corrected line, for a button. */
export interface Fix {
  /** The whole line with the correction. */
  readonly line: string;
  /** The part that the correction puts in. */
  readonly use: string;
}

/** The mistakes that only a line of a sheet can have (sheet/file/reads.ts):
 *
 *  - `unknown-quantity`: a transistor or a block without the quantity, such as `M1.gmm`;
 *  - `part`: a transistor or a block without a quantity, where `word` is one that it has;
 *  - `not-number`: a number with a word after it that is no unit and no name, such as `10 mega`;
 *  - `units`: units that don't fit, where `word` says which, such as `V plus A`;
 *  - `loop`: equations that read each other, where `word` says which, such as `a and b read each other`.
 *    It is empty in each of them but the first one, which has the message. */
export type MistakeOfLine = 'unknown-quantity' | 'part' | 'not-number' | 'units' | 'loop';

/** The mistakes that an expression has beside the forms that the parser refuses:
 *
 *  - `missing-times`: two values with nothing between them;
 *  - `function-input`: a function without its brackets, or with nothing in them;
 *  - `unknown-name`: a name that nothing defines;
 *  - `decimal-comma`: a number such as `2,5`;
 *  - `power`: a power written `**`;
 *  - `sign`: any other sign that the engine doesn't calculate, such as `%`;
 *  - `syntax`: a fault that the parser or the evaluator describes in `word`. */
export type MistakeOfExpression =
  | 'missing-times'
  | 'function-input'
  | 'unknown-name'
  | 'decimal-comma'
  | 'power'
  | 'sign'
  | 'syntax';

/** What keeps a line from being read: where, and each correction that is clear enough to offer. */
export interface Mistake {
  readonly kind: MistakeOfExpression | RefusedForm | MistakeOfLine;
  /** The parts of the line that the mistake is about. */
  readonly at: readonly TextSpan[];
  /** The text of the first part, or the description of a fault of syntax. */
  readonly word: string;
  readonly fixes: readonly Fix[];
}

/** `line` with `text` in place of each span; the spans are in order and apart. */
function replaced(line: string, spans: readonly TextSpan[], text: string): string {
  let out = '';
  let end = 0;
  for (const s of spans) {
    out += line.slice(end, s.from) + text;
    end = s.to;
  }
  return out + line.slice(end);
}

/** The correction that puts the choice `i` of `problem.use` into `line`, at each later place with the
 *  same problem too. An operator that is a word stands between spaces, and a product after `/` or
 *  beside `^` in brackets. */
function rewritten(line: string, { at, to, refused, use }: Refusal, i: number): Fix {
  const [before, after] = [line.slice(0, at), line.slice(to)];
  const factor = use![i].includes('*') && (/[/^]\s*$/.test(before) || /^\s*\^/.test(after));
  const put = factor ? `(${use![i]})` : use![i];
  const gap = (side: string, edge: RegExp): string => (edge.test(side) ? '' : ' ');
  const next =
    before +
    (refused === 'and' || refused === 'or' ? gap(before, /\s$/) : '') +
    put +
    (/^(?:and|or|not)$/.test(refused) ? gap(after, /^(?:\s|$)/) : '') +
    after;
  const left = syntaxAt(next);
  return left?.refused === refused && left.use?.[i] === use![i]
    ? { line: rewritten(next, left as Refusal, i).line, use: put }
    : { line: next, use: put };
}

// The signs that the engine calculates, and `&&` and `!`, which the parser refuses with its own reason.
const SIGNS: ReadonlySet<string> = new Set([
  ...['+', '-', '−', '*', '/', '^', '(', ')', ',', '?', ':', '<', '>', '>=', '<=', '==', '!='],
  ...['||', '&&', '!', 'and', 'or', 'not'],
]);

/** A pair of brackets, or the whole line, with the places of its commas among the tokens. */
interface Group {
  /** The function that reads what stands in the brackets. */
  readonly fn?: Token;
  readonly commas: number[];
  readonly isEmpty: boolean;
}

function groupsIn(tokens: readonly Token[], isCalled: (t: Token) => boolean): Group[] {
  const groups: Group[] = [{ commas: [], isEmpty: false }];
  const open = [groups[0]];
  for (const [i, { text }] of tokens.entries()) {
    if (text === ',') open.at(-1)!.commas.push(i);
    else if (text === ')' && open.length > 1) open.pop();
    else if (text === '(') {
      const fn = i > 0 && isCalled(tokens[i - 1]) ? tokens[i - 1] : undefined;
      const group = { fn, commas: [], isEmpty: tokens[i + 1]?.text === ')' };
      groups.push(group);
      open.push(group);
    }
  }
  return groups;
}

/** Whether a comma can stand between the values of a function. */
const takesSeveral = (fn: string): boolean =>
  countRefusal(fn, 1) !== undefined || countRefusal(fn, 2) === undefined;

/** Whether `1,000` is a thousand or one, which only the designer knows. */
const isThousand = (whole: string, rest: string): boolean =>
  /^[1-9]\d{0,2}$/.test(whole) && /^\d{3}(?!\d)/.test(rest);

/** The first sign of a line that the engine doesn't calculate, with each later one of the same kind. A
 *  comma between two numbers is the point of a decimal, unless it stands between the values of a
 *  function. */
function wrongSign(
  line: string,
  tokens: readonly Token[],
  groups: readonly Group[],
): Mistake | undefined {
  const commas = new Set(
    groups.flatMap(({ fn, commas }) => (fn && takesSeveral(fn.text) ? [] : commas)),
  );
  const around = (i: number): readonly (Token | undefined)[] => [tokens[i - 1], tokens[i + 1]];
  const isDecimal = (i: number): boolean =>
    around(i).every((t) => t?.kind === 'number') &&
    around(i)[0]!.to === tokens[i].from &&
    around(i)[1]!.from === tokens[i].to;
  const kindAt = (i: number): 'decimal-comma' | 'power' | 'sign' | undefined => {
    const { kind, text } = tokens[i];
    if (kind !== 'sign') return undefined;
    if (commas.has(i)) return isDecimal(i) ? 'decimal-comma' : 'sign';
    return text === '**' ? 'power' : SIGNS.has(text) ? undefined : 'sign';
  };
  const first = tokens.findIndex((_, i) => kindAt(i));
  if (first < 0) return undefined;
  const kind = kindAt(first)!;
  if (kind === 'sign') return { kind, at: [tokens[first]], word: tokens[first].text, fixes: [] };

  const all = [...tokens.keys()].filter((i) => kindAt(i) === kind);
  const isPower = kind === 'power';
  const put = isPower ? '^' : '.';
  const [before, after] = around(first);
  const isBetween = [before, after].every((t) => t && t.kind !== 'sign');
  const fixed = replaced(
    line,
    all.map((i) => tokens[i]),
    put,
  );
  const isClear = isPower || !all.some((i) => isThousand(tokens[i - 1].text, tokens[i + 1].text));
  return {
    kind,
    at: all.map((i) => (isPower ? tokens[i] : { from: tokens[i - 1].from, to: tokens[i + 1].to })),
    word: tokens[first].text,
    fixes:
      isClear && isRead(fixed)
        ? [{ line: fixed, use: isBetween ? before!.text + put + after!.text : put }]
        : [],
  };
}

/** Whether the parser reads a corrected line, or refuses it only for a mistake that has its own
 *  message. */
function isRead(line: string): boolean {
  const left = syntaxAt(line);
  return !left || left.refused !== undefined;
}

/** The unit of a name as text, or undefined where it is not known. */
type UnitOf = (name: string) => string | undefined;

/** What the parser gives for a name with a dot. */
interface Dotted {
  readonly type: 'MemberExpression';
  readonly object: Dotted | Extract<ExprNode, { type: 'Identifier' }>;
  readonly property: { readonly name: string };
}
const dotted = (n: Dotted['object']): string =>
  n.type === 'Identifier' ? n.name : `${dotted(n.object)}.${n.property.name}`;

/** The tree of an expression in which `M1.gm` is one name. */
function treeOf(expr: string): ExprNode {
  const read = (part: unknown): unknown => {
    if (Array.isArray(part)) return part.map(read);
    if (typeof part !== 'object' || part === null) return part;
    return (part as Partial<Dotted>).type === 'MemberExpression'
      ? { type: 'Identifier', name: dotted(part as Dotted) }
      : Object.fromEntries(Object.entries(part).map(([key, held]) => [key, read(held)]));
  };
  return read(parse(expr)) as ExprNode;
}

/** Why the units of an expression that parses refuse it. */
const unitRefusal = (expr: string, unitOf: UnitOf): Refusal | undefined =>
  readUnit(treeOf(expr), (name) => {
    const unit = unitOf(name);
    return unit === undefined ? undefined : statedUnit(name, unit);
  }).refused;

/** `line` with brackets around each of `groups`, which can hold one another. */
const inBrackets = (line: string, groups: readonly TextSpan[]): string =>
  line
    .split('')
    .map((c, i) => {
      const count = (at: (g: TextSpan) => number): number =>
        groups.filter((g) => at(g) === i).length;
      return '('.repeat(count((g) => g.from)) + c + ')'.repeat(count((g) => g.to - 1));
    })
    .join('');

const PARALLEL = '||';
/** The operators that a pair of brackets for `||` can keep out, from the ones that bind loosest. */
const SUMS = ['+', '-', '−'];
const PRODUCTS = ['*', '/'];
/** The signs that end the part of a line in which these brackets stand. */
const ENDS = /^(?:[,?:<>]|[<>=!]=|and|or)$/;

/** The part of a line in which brackets for the `||` at `sign` can stand, as its operators and the
 *  values between them. A value holds its own brackets and powers. */
function partsAround(
  tokens: readonly Token[],
  sign: number,
): (TextSpan & { readonly op?: string })[] {
  const parts: { from: number; to: number; op?: string }[] = [];
  const outer: (typeof parts)[] = [];
  let found: typeof parts | undefined;
  let now = parts;
  let power = false;
  for (const { text, from, to } of tokens) {
    if (text === ')' && outer.length) {
      if (now === found) return now;
      now = outer.pop()!;
      now.at(-1)!.to = to;
      continue;
    }
    if (ENDS.test(text)) {
      if (now === found) return now;
      now.length = 0;
      continue;
    }
    if (from === sign) found = now;
    const op = !power && [PARALLEL, ...SUMS, ...PRODUCTS].includes(text) ? text : undefined;
    const last = now.at(-1);
    if (op || !last || last.op) now.push({ from, to, ...(op ? { op } : {}) });
    else last.to = to;
    power = text === '^';
    if (text === '(') {
      outer.push(now);
      now = [];
    }
  }
  return found ?? [];
}

/**
 * The corrections of the `||` at `sign`, the first one of its part and beside another operator:
 * brackets around the two values next to it, or around what a product or a sum joins on each side of
 * it. `gm*ro5 || ro8` can be `gm*(ro5 || ro8)` or `(gm*ro5) || ro8`, and `gm*ro5 || 1/gm7` is
 * `gm*(ro5 || (1/gm7))`. Those that put resistances in parallel are offered, if they are two or
 * fewer. A number without a prefix, as in `ro/2 || ro8`, is a factor and no resistance.
 */
function bracketed(line: string, tokens: readonly Token[], sign: number, unitOf: UnitOf): Fix[] {
  const parts = partsAround(tokens, sign);
  const at = parts.findIndex((p) => p.from === sign);
  if (at < 0) return [];
  const span = (from: number, to: number): TextSpan => ({
    from: parts[from].from,
    to: parts[to].to,
  });
  const all = span(0, parts.length - 1);

  /** The correction in which the operators `left` and `right` stay outside the brackets. */
  const fix = (left: readonly string[], right: readonly string[]): Fix | undefined => {
    let from = at;
    let to = at;
    while (from > 0 && !left.includes(parts[from - 1].op ?? '')) from--;
    while (to < parts.length - 1 && !right.includes(parts[to + 1].op ?? '')) to++;
    const groups = from > 0 || to < parts.length - 1 ? [span(from, to)] : [];
    for (let i = from, side = from; i <= to + 1; i++)
      if (i > to || parts[i].op === PARALLEL) {
        if (i - side > 1) groups.push(span(side, i - 1));
        if (i - side === 1 && /^[\d.]+$/.test(line.slice(parts[side].from, parts[side].to))) return;
        side = i + 1;
      }
    const fixed = inBrackets(line, groups);
    const use = fixed.slice(all.from, fixed.length - (line.length - all.to));
    return syntaxAt(use) || unitRefusal(use, unitOf) ? undefined : { line: fixed, use };
  };

  const outside = [[...SUMS, ...PRODUCTS], SUMS, []];
  const fixes = outside.flatMap((l) => outside.flatMap((r) => fix(l, r) ?? []));
  const found = [...new Map(fixes.map((f) => [f.use, f])).values()];
  return found.length > 2 ? [] : found;
}

/**
 * The first mistake of a typed line that reads the quantities `names`, or undefined for a line whose
 * form and names the engine reads. `unitOf` gives the unit of a name, because `||` joins
 * resistances only. `isNew` tells whether a name that is not in `names` can be one that the designer
 * defines later, and is then no mistake.
 *
 * A sign that the engine doesn't calculate comes first. Then comes a place where a `*` is missing,
 * because the parser takes the two values there for two expressions. After these come what the parser
 * refuses, the names that nothing defines, the number of values that a function reads, and the units.
 */
export function mistakeIn(
  line: string,
  names: readonly string[],
  unitOf: UnitOf = () => undefined,
  isNew: (name: string) => boolean = () => false,
): Mistake | undefined {
  const known = new Set(names);
  const tokens = tokensOf(line, known);
  const functions = functionNames();
  const isFunction = (t: Token): boolean =>
    t.kind === 'name' && !known.has(t.text) && functions.includes(t.text);

  const groups = groupsIn(tokens, (t) => t.kind === 'name' && !known.has(t.text));
  const sign = wrongSign(line, tokens, groups);
  if (sign) return sign;

  const gaps: TextSpan[] = [];
  for (const [i, t] of tokens.entries()) {
    const next = tokens[i + 1];
    if (isFunction(t) && next?.text !== '(')
      return { kind: 'function-input', at: [t], word: t.text, fixes: [] };
    if (!next || !(t.kind !== 'sign' || t.text === ')')) continue;
    if (!(next.kind !== 'sign' || next.text === '(')) continue;
    // A name before a bracket is a call, unless it is a quantity.
    if (next.text === '(' && t.kind === 'name' && !known.has(t.text)) continue;
    gaps.push({ from: t.to, to: next.from });
    // `4kT` is 4*k*T, because `kT` has no value and each of its letters has one.
    if (next.kind === 'name' && !known.has(next.text) && [...next.text].every((c) => known.has(c)))
      for (let at = next.from + 1; at < next.to; at++) gaps.push({ from: at, to: at });
  }
  if (gaps.length) {
    const fixed = replaced(line, gaps, '*');
    return {
      kind: 'missing-times',
      // A gap without a space shows on the two characters beside it.
      at: gaps.map((g) => (g.from < g.to ? g : { from: g.from - 1, to: g.to + 1 })),
      word: '*',
      fixes: isRead(fixed) ? [{ line: fixed, use: '*' }] : [],
    };
  }

  /** The mistake of a form that the engine refuses. */
  const refusal = (p: Refusal): Mistake => {
    const at = { from: p.at, to: p.to };
    return {
      kind: p.refused,
      at: [at],
      word: line.slice(at.from, at.to),
      fixes:
        p.refused === 'mixed'
          ? bracketed(line, tokens, at.from, unitOf)
          : (p.use ?? []).map((_, i) => rewritten(line, p, i)),
    };
  };
  const isRefusal = (p: SyntaxProblem): p is Refusal => p.refused !== undefined;

  const problem = syntaxAt(line);
  if (problem) {
    if (isRefusal(problem)) return refusal(problem);
    const from = Math.min(problem.at ?? 0, Math.max(0, line.length - 1));
    return { kind: 'syntax', at: [{ from, to: from + 1 }], word: problem.problem, fixes: [] };
  }

  // `10k` stays 10 thousand beside the constant `k`.
  const twice = nameRefusal(line, (n) => known.has(n) && !Object.hasOwn(CONSTANTS, n));
  if (twice) return refusal(twice);

  const first = tokens.findIndex(
    (t, i) =>
      t.kind === 'name' &&
      !known.has(t.text) &&
      !isFunction(t) &&
      (tokens[i + 1]?.text === '(' || !isNew(t.text)),
  );
  if (first >= 0) {
    const word = tokens[first].text;
    const at = tokens.filter((t) => t.text === word);
    const meant = meantName(word, tokens[first + 1]?.text === '(' ? functions : names);
    return {
      kind: 'unknown-name',
      at,
      word,
      fixes: meant === undefined ? [] : [{ line: replaced(line, at, meant), use: meant }],
    };
  }

  for (const { fn, commas, isEmpty } of groups) {
    const wrong = fn && countRefusal(fn.text, isEmpty ? 0 : commas.length + 1);
    if (!wrong) continue;
    return isEmpty
      ? { kind: 'function-input', at: [fn], word: fn.text, fixes: [] }
      : { kind: 'syntax', at: [fn], word: wrong, fixes: [] };
  }

  const units = unitRefusal(line, unitOf);
  return units && refusal(units);
}
