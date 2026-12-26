// Full mostab import: parse → canonicalize → validate (QA) → pack the columns. parseMostabCsv
// deliberately stops at parsing, so this is the single seam every consumer should
// use — canonicalization and QA can't be forgotten. A signed PMOS dump is FLAGGED
// by QA warnings, never sniffed-and-repaired: magnitude-canonicalization only runs
// when the SOURCE declares its polarity (`# polarity: p`), which the parser records
// as meta.polarity.signedInput. With that declaration the fold runs BEFORE QA, so a
// properly-declared signed PMOS table folds to magnitudes (and records its polarity)
// and raises no sign warnings; an UNDECLARED signed dump stays signed and QA warns.
// Pure, deterministic, zero DOM imports.

import type {
  AnyTable,
  CsvMark,
  DeviceTable,
  ImportError,
  ImportHints,
  ImportResult,
  TableHeader,
  TableStart,
  QAWarning,
} from '../types';
import { parseMostabCsv, parseMostabStart, type Bytes, type StartResult } from '../parse';
import { REQUIRED_KEYS } from '../namespace';
import { blockOf, gridIn } from '../grid';
import { withGateCapacitance } from '../derive';
import { formerHash } from '../formerhash';
import { sumOf } from '../hash';
import { factsOf, headerOf } from '../lookup';
import { canonicalizeTable, findingsIn, validate } from '../qa';
import { andList } from '../units';
import type { WithConditionResult } from '../condition';

/** The error of a file whose header lacks a required column; empty when none is missing. */
function missingRequired(keys: readonly string[]): ImportError[] {
  const missing = REQUIRED_KEYS.filter((k) => !keys.includes(k));
  if (!missing.length) return [];
  const none = `${missing.slice(0, -1).join(', ')}${missing.length > 1 ? ' or ' : ''}${missing.at(-1)}`;
  return [
    {
      kind: 'missing-required',
      message: `The file has no ${none} column. A table needs the columns ${andList(REQUIRED_KEYS)}.`,
    },
  ];
}

/** What the parser finds in a file with no vgs column because of that alone: no axis to sweep, and
 *  rows that repeat a point. */
const WITHOUT_VGS: ReadonlySet<string> = new Set([
  'no-axes',
  'incomplete-grid',
  'duplicate-grid-point',
]);

/** Every independent error of a file: the required columns that it lacks, then those `found` in it. */
function allErrors(keys: readonly string[], found: readonly ImportError[]): ImportError[] {
  const hasVgs = keys.includes('vgs') || !keys.length;
  return [
    ...(keys.length ? missingRequired(keys) : []),
    ...found.filter((e) => hasVgs || !WITHOUT_VGS.has(e.kind)),
  ];
}

const columnKeys = ({ grid }: TableStart): string[] => [
  ...grid.axes.map((a) => a.name),
  ...grid.quantities.keys(),
];

/**
 * The table of a file as the start of the file describes it, for a screen that asks about the table before
 * the whole file is read. `importMostab` refuses each file that this refuses.
 */
export function importStart(input: string | Bytes, hints?: ImportHints): StartResult {
  const start = parseMostabStart(input, hints);
  if (!start.ok) return { ...start, errors: allErrors(start.keys, start.errors) };
  const keys = columnKeys(start.table);
  const errors = allErrors(keys, []);
  return errors.length ? { ok: false, errors, keys, isCut: false } : start;
}

/** How much of each end of a CSV its mark reads [bytes]. */
export const CSV_END = 2 ** 16;

/** What tells a CSV from another version of itself. A new sweep has other header lines or other numbers at its
 *  end, and often the same size. */
export function csvMarkOf(file: Bytes): CsvMark {
  const size = file.length;
  const ends = new Uint8Array(2 * CSV_END);
  ends.set(file.subarray(0, Math.min(CSV_END, size)));
  ends.set(file.subarray(Math.max(0, size - CSV_END), size), CSV_END);
  return { size, ends: sumOf(ends) };
}

/** What an import does besides the reading. */
export interface ImportOptions {
  /** Gives a table another identity before its data is checked, because the checks read it. */
  readonly change?: (table: DeviceTable) => WithConditionResult<DeviceTable>;
  /** Hears which share of the columns is packed. This is the longer part of the work on a large file. */
  readonly onPacked?: (share: number) => void;
}

/**
 * Import mostab CSV text/bytes into a Dataset: parse, canonicalize every table,
 * reject any table missing a required column, and attach the QA warnings. A file is refused with
 * every independent defect it has: the required columns it lacks, then what stopped the parser.
 * Optional axes (l, vds, vsb) are NOT required here — a consumer that needs a particular
 * axis (e.g. a family chart over l) handles its absence itself.
 */
export function importMostab(
  input: string | Bytes,
  hints?: ImportHints,
  { change = (table) => ({ ok: true, table }), onPacked }: ImportOptions = {},
): ImportResult {
  const parsed = parseMostabCsv(input, hints);
  if (!parsed.ok) {
    const start = parseMostabStart(input, hints);
    const keys = start.ok ? columnKeys(start.table) : start.keys;
    return { ok: false, errors: allErrors(keys, parsed.errors) };
  }
  const tables: DeviceTable[] = [];
  for (const t of parsed.dataset.tables) {
    const missing = allErrors(columnKeys(t), []);
    if (missing.length) return { ok: false, errors: missing };
    // canonicalizeTable folds the value columns to magnitudes only when the source
    // declared a signed polarity (meta.polarity.signedInput, set by the parser from
    // `# polarity: p`); otherwise it is a no-op and the QA pass below FLAGS a signed
    // PMOS dump rather than silently folding an undeclared one.
    const changed = change(withGateCapacitance(canonicalizeTable(t)));
    if (!changed.ok)
      return { ok: false, errors: [{ kind: 'bad-identity', message: changed.error }] };
    tables.push(changed.table);
  }

  const mark = typeof input === 'string' ? {} : { csv: csvMarkOf(input) };
  const packed = tables.map((t) => inBlock({ ...t, ...mark }, onPacked));
  const warnings = [
    ...parsed.dataset.warnings,
    ...packed.flatMap((t) => validateFile(t, hints?.filename)),
  ];
  return { ok: true, dataset: { tables: packed, warnings } };
}

/** The same table with its columns in one block (blockOf), and with everything that takes a read of all its
 *  values. `onPacked` hears which share of the columns is packed. */
export function inBlock(t: DeviceTable, onPacked?: (share: number) => void): DeviceTable {
  const { axes, quantities } = t.grid;
  const facts = { ...factsOf(t), formerHash: formerHash(t), findings: findingsIn(t) };
  const block = blockOf(axes, quantities.values(), (n) => onPacked?.(n / quantities.size));
  return { ...t, grid: gridIn(axes, quantities.keys(), { block, facts }) };
}

/** What a table says of itself, with everything that takes a read of all its values found again. For a table
 *  whose answers an earlier build found (hasCurrentFacts), and for one at another temperature
 *  (hasCurrentFindings). */
export function headerAgain(t: DeviceTable): TableHeader {
  // A copy of the grid is without the answers that the table came with.
  const bare = withGateCapacitance({ ...t, grid: { ...t.grid } });
  const { meta, facts } = headerOf(bare);
  const now = headerOf(t);
  return {
    ...now,
    meta,
    facts: { ...facts, formerHash: now.facts.formerHash, findings: findingsIn(bare) },
  };
}

/**
 * A table's QA as its import reports it: `validate`, with each warning that a condition
 * dimension was left out naming the file, since that is a fact about the file. For a table whose
 * condition was changed after it was read (`withCondition`), the same findings its file would
 * have raised under that condition.
 */
export function validateFile(table: AnyTable, filename?: string): QAWarning[] {
  return validate(table).map((w) =>
    w.rule === 'condition-left-out' && filename
      ? { ...w, message: `${filename}: ${w.message}` }
      : w,
  );
}
