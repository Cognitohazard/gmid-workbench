// Full mostab import: parse → canonicalize → validate (QA) → pack the columns. parseMostabCsv
// deliberately stops at parsing, so this is the single seam every consumer should
// use — canonicalization and QA can't be forgotten. A signed PMOS dump is FLAGGED
// by QA warnings, never sniffed-and-repaired: magnitude-canonicalization only runs
// when the SOURCE declares its polarity (`# polarity: p`), which the parser records
// as meta.polarity.signedInput. With that declaration the fold runs BEFORE QA, so a
// properly-declared signed PMOS table folds to magnitudes (and records its polarity)
// and raises no sign warnings; an UNDECLARED signed dump stays signed and QA warns.
// Pure, deterministic, zero DOM imports.

import type { DeviceTable, ImportError, ImportHints, ImportResult, QAWarning } from '../types';
import { mostabHeaderKeys, parseMostabCsv, type Bytes } from '../parse';
import { REQUIRED_KEYS } from '../namespace';
import { packGrid } from '../grid';
import { withGateCapacitance } from '../derive';
import { canonicalizeTable, validate } from '../qa';
import { andList } from '../units';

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

/**
 * Import mostab CSV text/bytes into a Dataset: parse, canonicalize every table,
 * reject any table missing a required column, and attach the QA warnings. A file is refused with
 * every independent defect it has: the required columns it lacks, then what stopped the parser.
 * Optional axes (l, vds, vsb) are NOT required here — a consumer that needs a particular
 * axis (e.g. a family chart over l) handles its absence itself.
 */
export function importMostab(input: string | Bytes, hints?: ImportHints): ImportResult {
  const parsed = parseMostabCsv(input, hints);
  const keys = mostabHeaderKeys(input);
  const missing = keys.length ? missingRequired(keys) : [];
  if (!parsed.ok || missing.length) {
    const others = parsed.ok ? [] : parsed.errors;
    return {
      ok: false,
      errors: [
        ...missing,
        ...others.filter((e) => keys.includes('vgs') || !keys.length || !WITHOUT_VGS.has(e.kind)),
      ],
    };
  }
  // canonicalizeTable folds the value columns to magnitudes only when the source
  // declared a signed polarity (meta.polarity.signedInput, set by the parser from
  // `# polarity: p`); otherwise it is a no-op and the QA pass below FLAGS a signed
  // PMOS dump rather than silently folding an undeclared one.
  const tables = parsed.dataset.tables.map((t) => withGateCapacitance(canonicalizeTable(t)));

  const warnings = [
    ...parsed.dataset.warnings,
    ...tables.flatMap((t) => validateFile(t, hints?.filename)),
  ];
  // The checks read every value, so the columns are packed after them.
  const packed = tables.map((t) => ({ ...t, grid: packGrid(t.grid) }));
  return { ok: true, dataset: { tables: packed, warnings } };
}

/**
 * A table's QA as its import reports it: `validate`, with each warning that a condition
 * dimension was left out naming the file, since that is a fact about the file. For a table whose
 * condition was changed after it was read (`withCondition`), the same findings its file would
 * have raised under that condition.
 */
export function validateFile(table: DeviceTable, filename?: string): QAWarning[] {
  return validate(table).map((w) =>
    w.rule === 'condition-left-out' && filename
      ? { ...w, message: `${filename}: ${w.message}` }
      : w,
  );
}
