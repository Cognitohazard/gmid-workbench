// Reads the data of a file in an earlier format. A part with a key that no such format has, or with a
// value of the wrong kind, is left out, and its path is noted: a sheet that lost a requirement or a typed
// value is not opened. Pure; zero DOM.

import {
  CHECK_KINDS,
  CHECK_OPS,
  ELEMENT_KEYS,
  FILE_VERSION,
  MAX_BLOCK_DEPTH,
  TERMINALS,
  childPath,
  isObject,
  type SheetAxis,
  type SheetCheck,
  type SheetElement,
  type SheetEquation,
  type SheetSimplification,
} from '../../types';
import {
  GIVEN_EXPRESSIONS,
  GIVEN_FLAGS,
  GIVEN_WORDS,
  OLD_CLASSES,
  OLD_VERSION,
  formatOf,
  type OldBlock,
  type OldGivens,
  type OldRangeEnd,
  type OldSheet,
  type OldValue,
} from './oldsheet';

type Raw = Record<string, unknown>;

// ---------------------------------------------------------------------------------------------
// The names that keys had before
// ---------------------------------------------------------------------------------------------

/** The first names of some keys, and of the kinds of a requirement. */
const SHEET_KEYS: Readonly<Record<string, string>> = {
  uses: 'blocks',
  provide: 'provides',
  rows: 'equations',
  rules: 'checks',
  bind: 'givens',
  edges: 'operatingRange',
};
const VALUE_KEYS: Readonly<Record<string, string>> = { pin: 'designConstraint' };
const KINDS: Readonly<Record<string, string>> = {
  invariant: 'physical',
  requirement: 'spec',
  guardrail: 'advisory',
};
const named = (names: Readonly<Record<string, string>>, name: string): string =>
  Object.hasOwn(names, name) ? names[name] : name;

/** An object with each key under its later name. `both` notes a key that the object has under both. */
function withKeys(raw: Raw, names: Readonly<Record<string, string>>, both: string[], at = ''): Raw {
  // A file can have the key `__proto__`, which an assignment would lose.
  return Object.fromEntries(
    Object.entries(raw).flatMap(([key, value]) => {
      const now = named(names, key);
      if (now === key || !Object.hasOwn(raw, now)) return [[now, value]];
      both.push(`${at}${key} and ${now}`);
      return [];
    }),
  );
}

/** A sheet with its keys, those of its values and the kinds of its requirements under their later names.
 *  The sheets of its blocks stay as they are. `both` names each key that is written under both names. */
export function inLaterNames(raw: Raw): { sheet: Raw; both: string[] } {
  const both: string[] = [];
  const sheet = withKeys(raw, SHEET_KEYS, both);
  if (Array.isArray(sheet.params))
    sheet.params = sheet.params.map((p: unknown, i) =>
      isObject(p) ? withKeys(p, VALUE_KEYS, both, `params[${i}].`) : p,
    );
  if (Array.isArray(sheet.checks))
    sheet.checks = sheet.checks.map((c: unknown) =>
      isObject(c) && typeof c.kind === 'string' ? { ...c, kind: named(KINDS, c.kind) } : c,
    );
  return { sheet, both };
}

// ---------------------------------------------------------------------------------------------
// Whether the data is a sheet
// ---------------------------------------------------------------------------------------------

const NOT_A_SHEET = 'The file is not a sheet. Load a sheet file.';

/** Why the data can't be read as a sheet at all: it has nothing that a sheet has, or the sheet or one of
 *  its blocks is in a format that this app doesn't read or has one key under two names. */
export function refusalOf(raw: unknown, path = '', depth = 0): string | undefined {
  if (!isObject(raw)) return path ? undefined : NOT_A_SHEET;
  const which = path ? `Block ${path}` : 'The sheet';
  if (formatOf(raw) === 'unknown') {
    // A block of an earlier sheet can't be a sheet file, and neither can the sheet around it.
    const isRead = path !== '' || raw.formatVersion === FILE_VERSION;
    const versions = isRead ? String(OLD_VERSION) : `${OLD_VERSION} or ${FILE_VERSION}`;
    return (
      `${which} has format version ${JSON.stringify(raw.formatVersion)}. This app reads format ` +
      `version ${versions} and sheets with no version. Save the sheet in format version ` +
      `${versions}, or use a version of the app that reads it.`
    );
  }
  const { sheet, both } = inLaterNames(raw);
  if (both.length)
    return `${which} has both ${both[0]}, which are two names of one key. Keep one of them.`;
  const lists = ['params', 'equations', 'checks', 'blocks', 'givens'];
  if (!path && !lists.some((key) => sheet[key] !== undefined)) return NOT_A_SHEET;
  if (depth > MAX_BLOCK_DEPTH || !Array.isArray(sheet.blocks)) return undefined;
  for (const block of sheet.blocks) {
    if (!isObject(block)) continue;
    const name = typeof block.name === 'string' && block.name ? block.name : '?';
    const refused = refusalOf(block.doc, childPath(path, name), depth + 1);
    if (refused) return refused;
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Reading it
// ---------------------------------------------------------------------------------------------

/** The keys of a sheet. */
const KEYS: ReadonlySet<string> = new Set([
  'title', 'description', 'polarity', 'params', 'givens', 'equations', 'checks', 'blocks',
  'provides', 'operatingRange', 'operatingAxes', 'formatVersion', 'simplifications', 'findOrder',
  'nodes', 'levels', 'elements', 'ports', 'analyses', 'feedback',
]); // prettier-ignore

/** What a value has to be. */
type Test = (value: unknown) => boolean;

const isNumber: Test = (x) => typeof x === 'number' && Number.isFinite(x);
const isText: Test = (x) => typeof x === 'string';
const isWord: Test = (x) => typeof x === 'string' && x !== '';
const isMap: Test = (x) => isObject(x);
const oneOf =
  (words: ReadonlySet<string>): Test =>
  (x) =>
    typeof x === 'string' && words.has(x);

const VALUE: Readonly<Record<keyof OldValue, Test>> = {
  name: isText,
  value: isNumber,
  min: isNumber,
  max: isNumber,
  unit: isText,
  role: oneOf(new Set(['spec', 'choice'])),
  note: isText,
  label: isWord,
  displayUnit: isWord,
  solveFor: isWord,
  designConstraint: (x) => isObject(x) && isText(x.lhs) && isText(x.rhs),
  hold: isWord,
  class: oneOf(OLD_CLASSES),
  convention: oneOf(new Set(['axis-sign'])),
  prefer: oneOf(new Set(['min', 'max'])),
  range: isMap,
  found: (x) => isObject(x) && isNumber(x.value) && isText(x.for),
};
const EQUATION: Readonly<Record<string, Test>> = {
  name: isText,
  expr: isText,
  unit: isText,
  note: isText,
};
const CHECK: Readonly<Record<string, Test>> = {
  id: isWord,
  kind: oneOf(CHECK_KINDS),
  lhs: isText,
  op: oneOf(CHECK_OPS),
  rhs: isText,
  tolPct: isNumber,
  justification: isText,
  note: isText,
  label: isWord,
  unit: isWord,
  displayUnit: isWord,
};
const BLOCK: Readonly<Record<string, Test>> = { name: isWord, ref: isText, device: isText };
const PLACE: Readonly<Record<string, Test>> = {
  ...Object.fromEntries(TERMINALS.map((key) => [key, isText])),
  intent: () => true,
};
const isEnd: Test = (x) => isText(x) || isNumber(x);
const AXIS: Readonly<Record<string, Test>> = { param: isWord, lo: isEnd, hi: isEnd, note: isText };
const RANGE_END: Readonly<Record<string, Test>> = { name: isWord, set: isMap, note: isText };
const RANGE: Readonly<Record<string, Test>> = { min: isNumber, max: isNumber };
const FOUND: Readonly<Record<string, Test>> = { value: isNumber, for: isText };

/** The entries of `raw` that pass the test of their key. The path of each other one goes to `lost`. */
function kept(raw: Raw, test: (key: string) => Test | undefined, at: string, lost: string[]): Raw {
  return Object.fromEntries(
    Object.entries(raw).filter(([key, value]) => {
      if (value === undefined) return false;
      const isKept = !!test(key)?.(value);
      if (!isKept) lost.push(`${at}${key}`);
      return isKept;
    }),
  );
}

const inTests =
  (tests: Readonly<Record<string, Test>>) =>
  (key: string): Test | undefined =>
    Object.hasOwn(tests, key) ? tests[key] : undefined;

/** The entries of a list that have each of the keys in `needed`, each without its damaged keys. */
function entries(
  list: unknown,
  tests: Readonly<Record<string, Test>>,
  needed: readonly string[],
  at: string,
  lost: string[],
): { entry: Raw; at: string; index: number }[] {
  return listed(list, at, lost).flatMap((raw, index) => {
    const place = `${at}[${index}]`;
    if (!isObject(raw) || !needed.every((key) => tests[key](raw[key]))) {
      lost.push(place);
      return [];
    }
    return [{ entry: kept(raw, inTests(tests), `${place}.`, lost), at: `${place}.`, index }];
  });
}

function listed(list: unknown, at: string, lost: string[]): readonly unknown[] {
  if (Array.isArray(list)) return list;
  if (list !== undefined) lost.push(at);
  return [];
}

/** The texts of a list. */
const texts = (list: unknown, at: string, lost: string[]): string[] =>
  listed(list, at, lost).filter((x, i): x is string => {
    if (typeof x !== 'string') lost.push(`${at}[${i}]`);
    return typeof x === 'string';
  });

/** The entries of a map whose values pass a test. */
function map<T>(
  raw: unknown,
  test: Test,
  at: string,
  lost: string[],
): Record<string, T> | undefined {
  if (isObject(raw)) return kept(raw, () => test, `${at}.`, lost) as Record<string, T>;
  if (raw !== undefined) lost.push(at);
  return undefined;
}

const hasKey =
  (keys: ReadonlySet<string>) =>
  (key: string): Test | undefined =>
    keys.has(key) ? () => true : undefined;

/** The nodes of a transistor, once or in several places. */
function nodesIn(raw: unknown, at: string, lost: string[]): OldBlock['nodes'] {
  if (raw === undefined) return undefined;
  const place = (x: Raw, path: string) => {
    lost.push(...TERMINALS.filter((key) => x[key] === undefined).map((key) => `${path}.${key}`));
    return kept(x, inTests(PLACE), `${path}.`, lost);
  };
  if (isObject(raw)) return place(raw, at) as unknown as OldBlock['nodes'];
  if (Array.isArray(raw) && raw.every(isObject))
    return raw.map((x, i) => place(x, `${at}[${i}]`)) as unknown as OldBlock['nodes'];
  lost.push(at);
  return undefined;
}

/** The simplifications of a sheet or a block: a name, or a name with a typed drain voltage. */
function simplificationsIn(list: unknown, at: string, lost: string[]) {
  return listed(list, at, lost).flatMap((raw, i): SheetSimplification[] => {
    if (typeof raw === 'string') return [raw as SheetSimplification];
    const vds = isObject(raw) && isNumber(raw.vds) ? String(raw.vds) : isObject(raw) && raw.vds;
    if (!isObject(raw) || !isText(raw.name) || !(vds === undefined || isText(vds))) {
      lost.push(`${at}[${i}]`);
      return [];
    }
    const said = kept({ ...raw, vds }, hasKey(new Set(['name', 'vds'])), `${at}[${i}].`, lost);
    return [said as unknown as SheetSimplification];
  });
}

/** The givens of the sheet's own transistor. One without a length says nothing that can be used. */
function givensIn(raw: unknown, lost: string[]): OldGivens | undefined {
  if (raw === undefined) return undefined;
  if (!isObject(raw) || !isText(raw.L)) {
    lost.push('givens');
    return undefined;
  }
  const test = (key: string): Test | undefined => {
    if (key === 'L' || GIVEN_EXPRESSIONS.has(key) || GIVEN_WORDS.has(key)) return isText;
    return GIVEN_FLAGS.has(key) ? (x) => typeof x === 'boolean' : undefined;
  };
  return kept({ L: raw.L, ...raw }, test, 'givens.', lost) as unknown as OldGivens;
}

/** A block with its sheet, or with the name of one in the library. */
function blockIn(raw: unknown, i: number, depth: number, lost: string[]): OldBlock[] {
  const path = `blocks[${i}]`;
  if (!isObject(raw) || !isWord(raw.name) || (raw.doc === undefined && !isText(raw.ref))) {
    lost.push(path);
    return [];
  }
  const inside: string[] = [];
  const doc = readOld(raw.doc, inside, depth + 1);
  if (raw.doc !== undefined && !doc) lost.push(`${path}.doc`);
  lost.push(...inside.map((x) => `${path}.doc.${x}`));
  const at = `${path}.`;
  // A sheet without a netlist has the gate connections in `wiring`, and its converted sheet has none.
  const { params, nodes, ports, simplifications, doc: _, wiring: __, ...rest } = raw;
  const set = map<string>(params, isText, `${at}params`, lost);
  const block = {
    ...kept(rest, inTests(BLOCK), at, lost),
    ...(doc ? { doc } : {}),
    ...(set && Object.keys(set).length ? { params: set } : {}),
    ...defined({
      nodes: nodesIn(nodes, `${at}nodes`, lost),
      ports: map<string | null>(ports, (x) => x === null || isText(x), `${at}ports`, lost),
      simplifications: full(simplificationsIn(simplifications, `${at}simplifications`, lost)),
    }),
  } as OldBlock;
  return block.doc || block.ref !== undefined ? [block] : [];
}

const full = <T>(list: T[]): T[] | undefined => (list.length ? list : undefined);
const defined = <T extends object>(held: T): Partial<T> =>
  Object.fromEntries(Object.entries(held).filter(([, x]) => x !== undefined)) as Partial<T>;

/**
 * The sheet that some data describes, or undefined for data that is no object. `lost` gets the path of
 * each part that is left out, such as `params[2].min`. A requirement without an `id` gets one from its
 * place in the list.
 */
export function readOld(raw: unknown, lost: string[], depth = 0): OldSheet | undefined {
  if (!isObject(raw) || depth > MAX_BLOCK_DEPTH) return undefined;
  const o = inLaterNames(raw).sheet;
  kept(o, hasKey(KEYS), '', lost);
  const word = (key: string, test: Test): Raw => {
    if (o[key] === undefined) return {};
    if (test(o[key])) return { [key]: o[key] };
    lost.push(key);
    return {};
  };
  const textList = (key: string): string[] | undefined => {
    const list = texts(o[key], key, lost);
    return Array.isArray(o[key]) ? list : undefined;
  };
  const params = entries(o.params, VALUE, ['name', 'value'], 'params', lost).map(
    ({ entry, at }) => {
      const range = isObject(entry.range) && kept(entry.range, inTests(RANGE), `${at}range.`, lost);
      const found = isObject(entry.found) && kept(entry.found, inTests(FOUND), `${at}found.`, lost);
      const { range: _, found: __, ...rest } = entry;
      return {
        ...rest,
        ...(range && Object.keys(range).length ? { range } : {}),
        ...(found ? { found } : {}),
      } as unknown as OldValue;
    },
  );
  const equations = entries(o.equations, EQUATION, ['name', 'expr'], 'equations', lost);
  const checks = entries(o.checks, CHECK, ['lhs', 'op', 'rhs', 'kind'], 'checks', lost);
  const ends = entries(o.operatingRange, RANGE_END, ['name', 'set'], 'operatingRange', lost);
  const axes = entries(o.operatingAxes, AXIS, ['param', 'lo', 'hi'], 'operatingAxes', lost);
  const elements = listed(o.elements, 'elements', lost).flatMap((e, i) => {
    if (isObject(e)) return [kept(e, hasKey(ELEMENT_KEYS), `elements[${i}].`, lost)];
    lost.push(`elements[${i}]`);
    return [];
  });
  // Nothing calculates an analysis, so a damaged one is no loss.
  const analyses = entries(o.analyses, { name: isText }, ['name'], 'analyses', []);
  return {
    title: 'Sheet',
    ...word('title', isWord),
    ...word('description', isText),
    ...word('polarity', oneOf(new Set(['n', 'p']))),
    ...word('formatVersion', isNumber),
    params,
    equations: equations.map(({ entry }) => entry as unknown as SheetEquation),
    checks: checks.map(
      ({ entry, index }) => ({ id: `check-${index + 1}`, ...entry }) as unknown as SheetCheck,
    ),
    ...defined({
      givens: givensIn(o.givens, lost),
      blocks: full(listed(o.blocks, 'blocks', lost).flatMap((b, i) => blockIn(b, i, depth, lost))),
      provides: full(textList('provides') ?? []),
      operatingRange: full(
        ends.map(({ entry, at }) => {
          const set = map<string>(entry.set, isText, `${at}set`, lost);
          return { ...entry, set } as unknown as OldRangeEnd;
        }),
      ),
      operatingAxes: full(
        axes.map(({ entry }) => {
          const [lo, hi] = [String(entry.lo), String(entry.hi)];
          return { ...entry, lo, hi } as unknown as SheetAxis;
        }),
      ),
      nodes: o.nodes === 'none' ? 'none' : nodesIn(o.nodes, 'nodes', lost),
      levels: map<string>(o.levels, isText, 'levels', lost),
      elements: Array.isArray(o.elements) ? (elements as unknown as SheetElement[]) : undefined,
      ports: textList('ports'),
      analyses: full(analyses.map(({ entry }) => entry as unknown as { name: string })),
      feedback: map<string>(o.feedback, isText, 'feedback', lost),
      simplifications: full(simplificationsIn(o.simplifications, 'simplifications', lost)),
      findOrder: textList('findOrder'),
    }),
  };
}
