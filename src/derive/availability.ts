// What a table can compute, quantity by quantity, and what it lacks for the rest: read from the
// namespace's definitions and fallbacks (DERIVED_FORMS) and the table's own columns and headers,
// never from a second list. Every sentence the viewer, the sizer and the import say about a
// missing column is built here, so the app and a script say the same thing. Pure, DOM-free.

import type { DeviceTable, Grid } from '../types';
import { BASE_QUANTITIES } from '../namespace';
import {
  DERIVED_FORMS,
  compileExpr,
  derivedFallbacks,
  derivedForm,
  metaScalars,
  type FallbackNote,
} from './index';

/** The metadata header each scalar a definition may read comes from (see metaScalars). */
const SCALAR_HEADER: Readonly<Record<string, string>> = { w: '# W:' };

/** One standard quantity on one table: whether the table computes it, by which form, and, where
 *  it does not, the columns and headers it lacks for the quantity's own definition. */
export interface Availability {
  readonly key: string;
  readonly available: boolean;
  /** The form it is computed by, where it is: the stored column's name, or an expression. */
  readonly form?: string;
  /** The fallback it is computed by, where it is not its definition. */
  readonly fallback?: FallbackNote;
  /** What the table lacks for the definition: column names, and headers (`# W:`). Empty for an
   *  available quantity read by its definition. */
  readonly missing: readonly string[];
}

/** What a table holds for the derived layer: its columns, then its metadata scalars. */
const holder =
  (grid: Grid, scalars: Readonly<Record<string, number>>) =>
  (n: string): boolean =>
    grid.quantities.has(n) || Object.prototype.hasOwnProperty.call(scalars, n);

/** The names an expression reads that the table lacks, down to the stored columns and headers:
 *  a derived name the table cannot compute is followed into its definition. */
function lacks(
  names: readonly string[],
  has: (n: string) => boolean,
  seen = new Set<string>(),
): string[] {
  const out: string[] = [];
  for (const n of names) {
    if (has(n) || seen.has(n)) continue;
    const forms = DERIVED_FORMS.get(n);
    if (forms && derivedForm(n, has) !== undefined) continue;
    seen.add(n);
    const deeper = forms ? lacks(forms[0].compiled.names, has, seen) : [SCALAR_HEADER[n] ?? n];
    for (const d of deeper) if (!out.includes(d)) out.push(d);
  }
  return out;
}

/**
 * Every standard quantity a table can be asked for, in namespace order: its base columns (the
 * swept axes left out) and its derived quantities, each with whether the table computes it, the
 * form, and what it lacks. A derived quantity whose only computable form reads nothing (γ without
 * `sth`) counts as not computed, as plottableQuantities counts it.
 */
export function quantityAvailability(table: DeviceTable): Availability[] {
  const grid = table.grid;
  const scalars = metaScalars(table.meta);
  const has = holder(grid, scalars);
  const notes = derivedFallbacks(grid, scalars);
  const base = BASE_QUANTITIES.filter((q) => !q.axis).map((q): Availability =>
    grid.quantities.has(q.key)
      ? { key: q.key, available: true, form: q.key, missing: [] }
      : { key: q.key, available: false, missing: [q.key] },
  );
  const derived = [...DERIVED_FORMS.entries()]
    .filter(([key]) => !base.some((b) => b.key === key && b.available))
    .map(([key, forms]): Availability => {
      const form = derivedForm(key, has);
      const fallback = notes.find((n) => n.quantity === key);
      if (form && form.compiled.names.length > 0)
        return {
          key,
          available: true,
          form: form.compiled.src,
          ...(fallback ? { fallback } : {}),
          missing: fallback ? lacks(forms[0].compiled.names, has) : [],
        };
      return { key, available: false, missing: lacks(forms[0].compiled.names, has) };
    });
  return [...base.filter((b) => !DERIVED_FORMS.has(b.key) || b.available), ...derived];
}

/** What a table lacks, as a sentence names it: "a cgg column", "a # W: header", "cgg and cdd
 *  columns". */
export function lacksText(missing: readonly string[]): string {
  const list = (xs: readonly string[]): string =>
    xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
  const headers = missing.filter((m) => m.startsWith('#'));
  const columns = missing.filter((m) => !m.startsWith('#'));
  return [
    ...(columns.length ? [`the ${list(columns)} column${columns.length > 1 ? 's' : ''}`] : []),
    ...(headers.length ? [`the ${list(headers)} header${headers.length > 1 ? 's' : ''}`] : []),
  ].join(' and ');
}

/** The short form a readout puts beside a value it cannot show: "no cgg column", "no # W:
 *  header". */
export function missingShort(a: Availability): string {
  const headers = a.missing.filter((m) => m.startsWith('#'));
  const columns = a.missing.filter((m) => !m.startsWith('#'));
  return [
    ...(columns.length ? [`no ${columns.join(' or ')} column`] : []),
    ...(headers.length ? [`no ${headers.join(' or ')} header`] : []),
  ].join(', ');
}

/** Why a quantity cannot be drawn or sized on a table: "ft needs a cgg column, which this table
 *  lacks". Undefined for a quantity the table computes. */
export function unavailableText(a: Availability): string | undefined {
  if (a.available) return undefined;
  if (a.missing.length === 1 && a.missing[0] === a.key) return `the table has no ${a.key} column`;
  const header = a.missing.some((m) => m.startsWith('#'));
  return `${a.key} needs ${lacksText(a.missing)}, which this ${header ? 'file' : 'table'} lacks`;
}

/** The availability of one quantity on a table, by key; undefined for a key the namespace does
 *  not define. */
export function availabilityOf(table: DeviceTable, key: string): Availability | undefined {
  return quantityAvailability(table).find((a) => a.key === key);
}

/**
 * Why an expression cannot be drawn on a table, where the reason is a column or header it lacks:
 * "ft needs a cgg column, which this table lacks" for a name the namespace defines, and the same
 * sentence about the expression for any other. Undefined where the table holds everything the
 * expression reads, or the expression does not parse (its own error says why).
 */
export function expressionNeeds(table: DeviceTable, expr: string): string | undefined {
  let names: readonly string[];
  try {
    names = compileExpr(expr).names;
  } catch {
    return undefined;
  }
  const has = holder(table.grid, metaScalars(table.meta));
  const missing = lacks(names, has).filter(
    (m) => m.startsWith('#') || BASE_QUANTITIES.some((q) => q.key === m),
  );
  if (!missing.length) return undefined;
  const header = missing.some((m) => m.startsWith('#'));
  return `${expr.trim()} needs ${lacksText(missing)}, which this ${header ? 'file' : 'table'} lacks`;
}

/**
 * What each optional column, and each header a definition reads, that the table lacks takes
 * away: one sentence per missing input, naming the quantities that cannot be drawn or sized
 * without it. Inputs whose absence takes nothing away are not mentioned.
 */
export function missingInputNotes(table: DeviceTable): { missing: string; message: string }[] {
  const lost = new Map<string, string[]>();
  for (const a of quantityAvailability(table)) {
    if (a.available) continue;
    for (const m of a.missing) {
      // A base quantity's own absence is the column itself; it takes away only what reads it.
      if (m === a.key) continue;
      lost.set(m, [...(lost.get(m) ?? []), a.key]);
    }
  }
  return [...lost].map(([missing, keys]) => ({
    missing,
    message: `${missing.startsWith('#') ? `No ${missing} header` : `No ${missing} column`}: ${keys.join(', ')} cannot be drawn or sized`,
  }));
}
