// The header of a table file as JSON: what it holds, and the check of each field when a file is opened. A field
// that a later build adds is passed over.
//
// Pure; zero DOM.

import { isBlockList, type BlockList } from '../grid';
import { hasCurrentFacts } from '../lookup';
import type {
  Axis,
  CsvMark,
  GridFacts,
  QAWarning,
  StoredRead,
  TableMeta,
  ValueFindings,
} from '../types';

/** A number, as text where JSON has no form for it. */
type JsonNumber = number | string;

export const inJson = (x: number): JsonNumber =>
  Object.is(x, -0) ? '-0' : Number.isFinite(x) ? x : String(x);

/** What the build that wrote the file found about the values as a whole, besides their hash. */
type Answers = Omit<GridFacts, 'valuesHash' | 'formerHash' | 'findings'>;

/** The header as a file holds it. */
export interface FileHeader {
  /** The lines of the CSV above the numbers, the last of which is the header row. */
  readonly lines: readonly string[];
  readonly csv?: CsvMark;
  readonly axes: readonly { readonly name: string; readonly values: readonly JsonNumber[] }[];
  /** The key of each column of the block, as the build that wrote the file read the header row. */
  readonly columns: readonly string[];
  readonly starts: readonly number[];
  readonly sums: readonly number[];
  readonly hash: string;
  readonly formerHash?: string;
  readonly facts: Omit<Answers, 'held'> &
    Pick<TableMeta, 'gateCapacitance'> & {
      readonly held: Readonly<Record<keyof GridFacts['held'], readonly (readonly JsonNumber[])[]>>;
    };
  readonly findings?: ValueFindings;
}

/** The header as the app uses it. */
interface ReadHeader extends Pick<
  FileHeader,
  'lines' | 'csv' | 'columns' | 'hash' | 'formerHash' | 'findings'
> {
  readonly axes: readonly Axis[];
  readonly parts: BlockList;
  /** Absent where they are those of a build with other rules. */
  readonly facts?: { readonly answers: Answers } & Pick<TableMeta, 'gateCapacitance'>;
}

type Json = Readonly<Record<string, unknown>>;
const isObject = (x: unknown): x is Json =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === 'string';
const isNumber = (x: unknown): x is number => typeof x === 'number';
const isBoolean = (x: unknown): x is boolean => typeof x === 'boolean';
const isListOf = <T>(x: unknown, is: (item: unknown) => item is T, length?: number): x is T[] =>
  Array.isArray(x) && (length === undefined || x.length === length) && x.every(is);
const numbersIn = (x: unknown): number[] =>
  isListOf(x, (n): n is JsonNumber => isNumber(n) || isText(n)) ? x.map(Number) : [];

/** Reads the header of a file. Nothing where it is not that of a table. */
export function readHeader(text: string): ReadHeader | undefined {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isObject(json)) return undefined;
  const { lines, csv, columns, starts, sums, hash, formerHash } = json;
  const axes = isListOf(json.axes, isObject) ? json.axes.map(axisIn) : [];
  if (
    !isListOf(lines, isText) ||
    !isListOf(columns, isText) ||
    !columns.length ||
    !isListOf(starts, isNumber) ||
    !isListOf(sums, isNumber) ||
    !isText(hash) ||
    !axes.length ||
    !axes.every((a) => a !== undefined)
  )
    return undefined;
  const parts = { starts: Float64Array.from(starts), sums: Uint32Array.from(sums) };
  if (!isBlockList(parts, axes, columns.length)) return undefined;
  const facts = factsIn(json.facts, sums.length / columns.length);
  const findings = findingsIn(json.findings);
  return {
    lines,
    axes,
    columns,
    parts,
    hash,
    ...(isText(formerHash) ? { formerHash } : {}),
    ...(isObject(csv) && isNumber(csv.size) && isNumber(csv.ends)
      ? { csv: { size: csv.size, ends: csv.ends } }
      : {}),
    ...(facts ? { facts } : {}),
    ...(findings ? { findings } : {}),
  };
}

function axisIn({ name, values }: Json): Axis | undefined {
  const numbers = Float64Array.from(numbersIn(values));
  const isAxis =
    isText(name) &&
    numbers.length > 0 &&
    numbers.every((x, i) => Number.isFinite(x) && (i === 0 || x > numbers[i - 1]));
  return isAxis ? { name, values: numbers } : undefined;
}

const isStoredRead = (x: unknown): x is StoredRead =>
  isObject(x) && isText(x.quantity) && isText(x.per) && isNumber(x.points);

/** The answers about the values, one for each of the `count` lengths. Nothing where another build has to give
 *  them again. */
function factsIn(json: unknown, count: number): ReadHeader['facts'] {
  if (!isObject(json) || !isNumber(json.version) || !isObject(json.held)) return undefined;
  const { version, storedReads, gdsFits, endsWeak, held, strongFirst, gateCapacitance } = json;
  const endsIn = (list: unknown): [number, number][] =>
    Array.isArray(list) ? list.map((ends) => numbersIn(ends) as [number, number]) : [];
  const [gm_id, vstar] = [held.gm_id, held.vstar].map(endsIn);
  if (
    !hasCurrentFacts({ facts: { version } }) ||
    !isListOf(storedReads, (l): l is StoredRead[] => isListOf(l, isStoredRead), count) ||
    !isListOf(gdsFits, isBoolean, count) ||
    !isListOf(endsWeak, isBoolean, count) ||
    !isBoolean(strongFirst) ||
    ![gm_id, vstar].every((l) => l.length === count && l.every((ends) => ends.length === 2))
  )
    return undefined;
  return {
    answers: { version, storedReads, gdsFits, endsWeak, held: { gm_id, vstar }, strongFirst },
    ...(gateCapacitance === 'channel' ? { gateCapacitance } : {}),
  };
}

const SEVERITIES: readonly unknown[] = ['info', 'warning', 'error'];
const isFinding = (x: unknown): x is QAWarning =>
  isObject(x) && isText(x.rule) && isText(x.message) && SEVERITIES.includes(x.severity);

function findingsIn(json: unknown): ValueFindings | undefined {
  if (!isObject(json) || !isNumber(json.version) || !isListOf(json.list, isFinding))
    return undefined;
  const { version, temp, list } = json;
  return { version, ...(isNumber(temp) ? { temp } : {}), list };
}
