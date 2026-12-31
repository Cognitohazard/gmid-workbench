// Derived-quantity evaluation. Resolves the canonical base/axis namespace into
// engine scopes and dogfoods the expression engine to compute derived columns
// (gm/ID, fT, V*, FOMs, …). Pure, deterministic, zero DOM imports.

import type {
  CompiledExpr,
  DerivedFallback,
  DeviceTable,
  Grid,
  GridColumns,
  GridHeader,
  Scope,
  StoredRead,
  AnyTable,
  TableMeta,
  Value,
} from '../types';
import {
  BASE_KEYS,
  DERIVED_QUANTITIES,
  OTHER_END,
  ZERO_AT_REST_KEYS,
  columnAffixedAs,
  isPassthroughKey,
  passthroughName,
} from '../namespace';
import { DEFAULT_CORNER, DEFAULT_TEMP_C, GAMMA_DEFAULT_LABEL, thermalScalars } from '../constants';
import { unreadHeader } from '../parse';
import { columnOf, givesQuantity, joinedReads, storedReads } from '../read';
import { UNIT_SPACE } from '../units';
import { createEngine, namesOf, parse, nameRefusal, refusal } from '../expr';
import { quantityUnit, readUnit } from '../expr/units';

// Compile each standard derived definition once, shared across all calls.
const ENGINE = createEngine();

/** One way to compute a derived quantity: its definition, or one of its declared fallbacks. */
export interface DerivedForm {
  readonly compiled: CompiledExpr;
  /** The fallback this form is; absent on the definition itself. */
  readonly fallback?: DerivedFallback;
}

/**
 * Every standard derived quantity's forms, compiled once against the shared engine — key → its
 * definition followed by its fallbacks, in order of preference. The single compile of the
 * namespace: other modules (lookup, the sizer) evaluate these instead of compiling their own.
 */
export const DERIVED_FORMS: ReadonlyMap<string, readonly DerivedForm[]> = new Map(
  DERIVED_QUANTITIES.map(
    (q) =>
      [
        q.key,
        [
          { compiled: ENGINE.compile(q.expr) },
          ...(q.fallbacks ?? []).map((f) => ({ compiled: ENGINE.compile(f.expr), fallback: f })),
        ],
      ] as const,
  ),
);

/**
 * The form a table computes derived quantity `key` by, given what `has` holds (its stored columns
 * and scalars): the first, in order of preference, whose free names all resolve — a derived name
 * resolving when some form of it does. Undefined when `key` is not a derived quantity or no form
 * is computable. It depends on which names are present and nothing else, so a table reads a
 * quantity one way at every point, over the whole grid and at one operating point alike.
 * Constants never appear among the free names; no definition reads itself, so recursion bottoms
 * out.
 */
export function derivedForm(key: string, has: (name: string) => boolean): DerivedForm | undefined {
  return DERIVED_FORMS.get(key)?.find((f) =>
    f.compiled.names.every((n) => has(n) || derivedForm(n, has) !== undefined),
  );
}

/** Number of grid samples (= length of every column). */
const gridSize = (grid: Grid): number => grid.shape.reduce((a, b) => a * b, 1);

/** What a grid holds for the derived layer: what a read of it gives (quantitiesOf), then the scalars
 *  passed in. */
export const tableHolds =
  (grid: GridColumns, scalars: Readonly<Record<string, number>>) =>
  (name: string): boolean =>
    givesQuantity(grid, name) || Object.prototype.hasOwnProperty.call(scalars, name);

/**
 * A Scope over a grid: resolve a name to its full-length flat column.
 *
 * Resolution order: stored quantities (base + axis coordinates) first,
 * then standard derived quantities by name — a derived key (e.g. "ft", "vstar",
 * "gm_id") resolves by evaluating, against this same scope, the form this grid computes it by
 * (see derivedForm), so derived names are usable anywhere in an expression ("ft", "ft*2",
 * "gm_id-1"), not just as a whole-expression lookup — then any scalar `scalars` passed in
 * (device-metadata scalars such as width `w`, see metaScalars). Stored columns always win, so
 * real data shadows a same-named derived or scalar. A derived quantity the grid cannot compute
 * by any form is evaluated by its definition, whose error names the missing column. Unknown
 * names return undefined (the engine then tries its constant map, else errors).
 *
 * A pass-through column is read under the name it is read by everywhere (passthroughName): one
 * called like an expression constant only as `table__<column>`, so `k` keeps meaning Boltzmann's
 * constant here too — in an author's expression and in every definition that reads it.
 *
 * `scalars` omitted is a scope with no metadata: T is the engine's 27 °C and there is no width.
 * That is a default the caller owns saying — a table-backed caller passes metaScalars(table.meta),
 * whose own missing temperature tableFallbacks reports. The same holds for evalColumn,
 * deriveColumn and derivedFallbacks.
 */
export function tableScope(grid: Grid, scalars: Record<string, number> = {}): Scope {
  const has = tableHolds(grid, scalars);
  const scope: Scope = {
    resolve(name: string): Value | undefined {
      const stored = columnOf(grid, name);
      if (stored && (!isPassthroughKey(name) || passthroughName(name) === name)) return stored;
      const forms = DERIVED_FORMS.get(name);
      if (forms) {
        const form = derivedForm(name, has) ?? forms[0];
        return asColumn(form.compiled.eval(scope), gridSize(grid));
      }
      if (name in scalars) return scalars[name];
      const column = columnAffixedAs(name);
      return column === undefined ? undefined : columnOf(grid, column);
    },
  };
  return scope;
}

/**
 * The scalar counterpart of tableScope, over the values at ONE operating point: a value present
 * wins, then the form of a derived quantity those values can compute (see derivedForm), then the
 * engine's constants. It is what the forward lookup and the sizer re-derivation evaluate
 * definitions against, so a definition that reads another derived name — the γ-model keys read
 * `gamma` — sees the same value at a point as over the whole table, and a point without `gmb`
 * reads the same fallback the table does.
 */
export function pointScope(values: Record<string, number>): Scope {
  const has = (n: string): boolean => Object.prototype.hasOwnProperty.call(values, n);
  const scope: Scope = {
    resolve(name: string): Value | undefined {
      if (has(name)) return values[name];
      return derivedForm(name, has)?.compiled.eval(scope);
    },
  };
  return scope;
}

/** How the values at one operating point give a derived quantity: the form that they can compute (derivedForm),
 *  and the number of each name in it that is no constant. Undefined for a quantity that they hold. */
export function definitionAt(
  values: Readonly<Record<string, number>>,
  key: string,
): { readonly expr: string; readonly reads: Readonly<Record<string, number>> } | undefined {
  const has = (n: string): boolean => Object.hasOwn(values, n);
  const form = has(key) ? undefined : derivedForm(key, has);
  if (!form) return undefined;
  const { src: expr } = form.compiled;
  const scope = pointScope(values);
  const reads = namesOf(expr).flatMap((n) => {
    const value = scope.resolve(n);
    return typeof value === 'number' ? [[n, value] as const] : [];
  });
  return { expr, reads: Object.fromEntries(reads) };
}

/**
 * A derived quantity a table computes by a fallback rather than its definition: the quantity, the
 * column(s) it lacks, the form used instead, and what that costs. A result evaluated on the table
 * carries these, so a lesser form is never chosen without saying so.
 *
 * The same record carries a value a table's figures are read under in place of a header it did
 * not declare (`header` set): the corner taken as `tt`, the temperature taken as 27 °C, which kT
 * reads (see identityNotes). `missing` then names the identity field, and the note rides every
 * sizing on the table exactly as a column fallback does.
 */
export interface FallbackNote {
  readonly quantity: string;
  readonly missing: readonly string[];
  readonly form: string;
  readonly says: string;
  /** The metadata header whose absence this note stands for (`# temp:`); absent on a column
   *  fallback. */
  readonly header?: string;
  /** The value that header held when it was present but could not be read (`125C`); absent when
   *  the file had no such header. */
  readonly unread?: string;
  /** Set where the read between table points draws this quantity through its own column instead of
   *  through a ratio: the ratio, and how many points of the table hold no positive value of it
   *  (see storedReads). */
  readonly drawn?: { readonly points: number; readonly ratio: string };
  /** Set where no table has a column for the quantity, so `missing` names none. */
  readonly inNoTable?: true;
}

/**
 * Every derived quantity this grid computes by a fallback, in namespace order — decided once per
 * table, by its columns (and `scalars`, its metadata; see metaScalars). A base quantity the table
 * stores (a `gamma` column) is read as stored and owes no note; a quantity it cannot compute by
 * any form is not read at all, so it owes none either. A fallback whose note is owed only where
 * something reads the quantity is left to readerNotes. Omit `scalars` and a form reading the width
 * is judged as if the table had none (see tableScope).
 */
export function derivedFallbacks(
  grid: GridColumns,
  scalars: Record<string, number> = {},
): FallbackNote[] {
  const has = tableHolds(grid, scalars);
  return fallbacksWith(has, (q) => BASE_KEYS.has(q) && grid.quantities.has(q), false);
}

/** The fallbacks at one operating point whose note is owed only where something reads the quantity, such as
 *  the stand-in for the slope of the flicker noise. `has` tells what the point holds (see derivedForm). */
export const fallbacksWhereRead = (has: (name: string) => boolean): FallbackNote[] =>
  fallbacksWith(has, has, true);

const fallbacksWith = (
  has: (name: string) => boolean,
  isStored: (name: string) => boolean,
  whereRead: boolean,
): FallbackNote[] =>
  [...DERIVED_FORMS.keys()].flatMap((quantity) => {
    const f = isStored(quantity) ? undefined : derivedForm(quantity, has)?.fallback;
    return f && !!f.whereRead === whereRead
      ? [{ quantity, missing: f.without, form: f.expr, says: f.says }]
      : [];
  });

/**
 * The notes a table owes every figure read on it for the identity fields its file did not
 * declare (TableMeta.filled), corner first, then temperature:
 *  - a corner taken as `tt`: the table is grouped, labelled and projected as that condition of
 *    its device, so a result read on it is a tt result by default, not by statement;
 *  - a temperature taken as 27 °C: T, U_T and so kT take it.
 * A header that was present but could not be read (`# temp: 125C`, see unreadHeader) is named
 * as such, with what it held, rather than as missing. Empty on a table that declares both.
 */
export function identityNotes(meta: TableMeta): FallbackNote[] {
  const out: FallbackNote[] = [];
  if (meta.filled?.includes('corner'))
    out.push({
      quantity: 'corner',
      missing: ['corner'],
      header: '# corner:',
      form: DEFAULT_CORNER,
      says:
        'the table is grouped, labelled and projected as that corner of its device, so a ' +
        'result read on it is that corner’s by default, not by statement',
    });
  if (meta.filled?.includes('temp')) {
    const unread = unreadHeader(meta, 'temp');
    out.push({
      quantity: 'T',
      missing: ['temp'],
      header: unread ? `# ${unread[0]}:` : '# temp:',
      ...(unread ? { unread: unread[1] } : {}),
      form: `${DEFAULT_TEMP_C}${UNIT_SPACE}°C`,
      says:
        'kT is taken at that temperature, so the thermal noise, the γ read back from sth, ' +
        'kT/C and the gm/ID ceiling assume it',
    });
  }
  return out;
}

/** What the ratio each quantity is drawn through between table points is called (READ_PER). */
const RATIO_NAME: Readonly<Record<string, string>> = { gm: 'gm/ID', gds: 'gm/gds' };

/** One note for each quantity read between table points from its own column, because the ratio it is
 *  otherwise drawn through has no value at some point of the table. */
const drawnNotes = (reads: readonly StoredRead[]): FallbackNote[] =>
  reads.map(({ quantity, points }) => ({
    quantity,
    missing: [],
    form: 'a curve through its own column between table points',
    drawn: { points, ratio: RATIO_NAME[quantity] },
    says: `${RATIO_NAME[quantity]} between table points is less exact`,
  }));

/**
 * Everything a figure read on `table` falls back on: the derived quantities it computes by a
 * lesser form (derivedFallbacks, against its metadata scalars) and the identity fields its file
 * did not declare (identityNotes) — the corner a result is that corner's by default, the 27 °C
 * its kT is taken at. What a sizing carries and what a device's noise line states.
 */
export function tableFallbacks(table: AnyTable): FallbackNote[] {
  return [
    ...derivedFallbacks(table.grid, metaScalars(table.meta)),
    ...drawnNotes(table.facts ? joinedReads(table.facts) : storedReads(table.grid)),
    ...identityNotes(table.meta),
  ];
}

/** A fallback note as one sentence: the quantity, the form it was read by, the column (or header)
 *  that forced it, and what that costs. The words a sizing's warnings and a panel's tooltip carry. */
export function fallbackMessage(n: FallbackNote): string {
  const why =
    n.header && n.unread !== undefined
      ? `its ${n.header} header reads "${n.unread}", which could not be read`
      : n.header
        ? `the table has no ${n.header} header`
        : n.drawn
          ? `the table holds ${n.drawn.points} point${n.drawn.points === 1 ? '' : 's'} above vds = 0 where ${n.drawn.ratio} is not a positive number`
          : n.inNoTable
            ? 'no table holds it'
            : `the table has no ${n.missing.join(' or ')} column`;
  return `${n.quantity} is read as ${n.form} because ${why} — ${n.says}`;
}

/**
 * Where a table's thermal-noise figures come from. Every γ-model key (`svth_m`, `vnth_m`, and an
 * author's own math reading `gamma`) reads `gamma`, so this is one fact per table, decided by which
 * columns it stores and nothing else:
 *  - `column`: the table stores a `gamma` column, which wins as any stored column does;
 *  - `measured`: it stores `sth`, so γ is that drain noise read back through Sid = 4kTγ·(gm + gmb)
 *    at the table's temperature, and the γ-model keys equal the measured `svth`/`vnth` point for
 *    point;
 *  - `estimated`: it stores neither, and γ is GAMMA_DEFAULT.
 * Reported rather than hidden because the two readings can differ by a factor of two on real
 * data (a short-channel NMOS runs near γ = 2), and a noise figure has to say which it is. The
 * forms that stand in for a missing `gmb` are a separate fact, in derivedFallbacks.
 */
export type NoiseSource = 'column' | 'measured' | 'estimated';

export function noiseSource(grid: GridHeader): NoiseSource {
  if (grid.quantities.has('gamma')) return 'column';
  // A form that reads the table is a measurement; the last one reads nothing and is the stand-in.
  const form = derivedForm('gamma', (n) => grid.quantities.has(n));
  return form && form.compiled.names.length > 0 ? 'measured' : 'estimated';
}

/** A noise source in the words a result or a panel states it in, after "noise: " — `measured`,
 *  or `estimated, γ = 1.0` with the default the estimate used. */
export function noiseSourceLabel(source: NoiseSource): string {
  if (source === 'measured') return 'measured';
  if (source === 'column') return 'γ from the table';
  return `estimated, γ = ${GAMMA_DEFAULT_LABEL}`;
}

/**
 * A device's thermal noise in one line, after "noise: " — its source (noiseSourceLabel), then, for
 * each column a figure fell back for, every quantity that did: `measured · no gmb column: gamma,
 * svth_m, vnth_m`. Every fallback that fired is named, noise figure or not, since this line is
 * where a sheet's panel says them. The γ stand-in is stated once, by the `estimated` label, so its
 * own note is not repeated.
 */
export function noiseLabel(source: NoiseSource, fallbacks: readonly FallbackNote[] = []): string {
  const byColumn = new Map<string, string[]>();
  const assumed = new Set<string>();
  const drawn = new Set<string>();
  for (const f of fallbacks) {
    if (f.header) {
      // A value taken in place of a header: stated as the value assumed — the temperature as the
      // one the figures are read at, any other field by its name.
      assumed.add(
        f.quantity === 'T' ? `at ${f.form} (assumed)` : `${f.quantity} ${f.form} (assumed)`,
      );
      continue;
    }
    if (f.drawn) {
      drawn.add(f.quantity);
      continue;
    }
    if (source === 'estimated' && f.quantity === 'gamma') continue;
    const column = f.missing.join(' or ');
    const qs = byColumn.get(column) ?? [];
    if (!qs.includes(f.quantity)) qs.push(f.quantity);
    byColumn.set(column, qs);
  }
  return [
    noiseSourceLabel(source),
    ...[...byColumn].map(([column, qs]) => `no ${column} column: ${qs.join(', ')}`),
    ...(drawn.size ? [`read from its own column: ${[...drawn].join(', ')}`] : []),
    ...assumed,
  ].join(' · ');
}

/** A test of whether a name is one of `roots` or a derived quantity some form of which reads one —
 *  a fact about the static namespace, so decided once per name. */
export function derivedFrom(roots: readonly string[]): (name: string) => boolean {
  const known = new Map<string, boolean>(roots.map((r) => [r, true]));
  const reads = (name: string): boolean => {
    let hit = known.get(name);
    if (hit === undefined) {
      hit = DERIVED_FORMS.get(name)?.some((f) => namesOf(f.compiled.src).some(reads)) ?? false;
      known.set(name, hit);
    }
    return hit;
  };
  return reads;
}

/** Whether a quantity is one of the drain or of the source, or is defined through one. */
export const throughAnEnd = derivedFrom([...OTHER_END.keys()]);

/** Whether a quantity comes from the current of a transistor, such as its gm or its gm/ID. Without a current it is zero
 *  or has no value. The on-resistance and the capacitances don't need one. */
export const needsCurrent = derivedFrom([...ZERO_AT_REST_KEYS]);

const throughGamma = derivedFrom(['gamma']);

/**
 * Whether an expression reads the thermal-noise factor γ: `gamma` itself, or a derived quantity
 * defined through it (the γ-model keys svth_m and vnth_m). What such an expression gives is the
 * table's own noise or the estimate depending on the table (noiseSource), so wherever it is shown
 * it has to say which.
 */
export const readsGamma = (src: string): boolean => namesOf(src).some(throughGamma);

const FORM_ORDER: readonly string[] = [...DERIVED_FORMS.keys()];

/** The sentences of `fallbacks` (fallbackMessage), each once, grouped by quantity in namespace
 *  order — what a tooltip spells out behind noiseLabel, over one device or several. */
export function fallbackSentences(fallbacks: readonly FallbackNote[]): string[] {
  const ordered = [...fallbacks].sort(
    (a, b) => FORM_ORDER.indexOf(a.quantity) - FORM_ORDER.indexOf(b.quantity),
  );
  return [...new Set(ordered.map(fallbackMessage))];
}

/** Broadcast a scalar engine result into a full-length grid column. */
function asColumn(v: Value, size: number): Float64Array {
  if (v instanceof Float64Array) return v;
  const out = new Float64Array(size);
  out.fill(v);
  return out;
}

// Memoize compiled expressions by source string. A CompiledExpr is immutable and its
// eval(scope) is pure, so sharing one per distinct source is safe — it collapses the
// per-sample re-parse that a sheet sweep (now over a composed child tree) would otherwise
// repeat for every identical string. The Map is unbounded, but sheet/derive expression
// strings are a small, author-fixed set, so it cannot grow without bound in practice.
const COMPILE_CACHE = new Map<string, CompiledExpr>();

/** Compile an expression (shared engine), memoized by source string for repeated evaluation. */
export function compileExpr(src: string): CompiledExpr {
  let compiled = COMPILE_CACHE.get(src);
  if (compiled === undefined) {
    compiled = ENGINE.compile(src);
    COMPILE_CACHE.set(src, compiled);
  }
  return compiled;
}

/** Evaluate an already-compiled expression over `grid`, returning a full column. `scalars` as in
 *  tableScope: omitted, the expression reads 27 °C and no width. Throws ExprError where the
 *  expression puts columns that are not resistances in parallel, such as `cgs || cgd`, and where a
 *  prefix or an operator is also a column (nameRefusal). */
export function evalColumn(
  grid: Grid,
  compiled: CompiledExpr,
  scalars: Record<string, number> = {},
): Float64Array {
  const { src } = compiled;
  const scope = tableScope(grid, scalars);
  const refused =
    nameRefusal(src, (name) => scope.resolve(name) !== undefined) ??
    (src.includes('||')
      ? readUnit(parse(src), (name) => quantityUnit(name, name)).refused
      : undefined);
  if (refused) throw refusal(refused.problem);
  return asColumn(compiled.eval(scope), gridSize(grid));
}

/**
 * Scalar device-metadata exposed to the expression scope as named identifiers:
 * the characterization width `meta.W` → `w` (so width-relative quantities like
 * `id/w` resolve on tables that store width as metadata rather than a column),
 * the table temperature `meta.temp` → `T`/`UT` overrides (so the γ-model
 * noise quantities and any temperature-aware author math evaluate at the table's
 * characterization temperature, not the 27 °C engine default), and the slope of the
 * flicker noise `meta.EF` → `EF`, which the definition of `ef` reads. A stored column of the same name still wins — it
 * is resolved before scalars in tableScope.
 */
export function metaScalars(meta: TableMeta): Record<string, number> {
  const s: Record<string, number> = { ...thermalScalars(meta.temp) };
  if (meta.W !== undefined && Number.isFinite(meta.W)) s.w = meta.W;
  if (meta.EF !== undefined) s.EF = meta.EF;
  return s;
}

/**
 * Evaluate the derived quantity `key` over `table`'s grid, returning a
 * full-length column. Throws if `key` is not a known derived quantity.
 */
export function derive(table: DeviceTable, key: string): Float64Array {
  const forms = DERIVED_FORMS.get(key);
  if (!forms) {
    throw new Error(`derive: unknown derived quantity "${key}"`);
  }
  // A base quantity the namespace also derives (`gamma`) comes back as every expression reading
  // it sees it on this table: a stored column first. Any other name is computed by the form this
  // table reads it by (see derivedFallbacks for when that is not the definition).
  const stored = BASE_KEYS.has(key) ? columnOf(table.grid, key) : undefined;
  if (stored) return stored;
  const scalars = metaScalars(table.meta);
  const form = derivedForm(key, tableHolds(table.grid, scalars)) ?? forms[0];
  return evalColumn(table.grid, form.compiled, scalars);
}

/**
 * Compile + evaluate an arbitrary expression over `grid`, returning a full-length
 * column. For charting custom expressions against the base namespace + constants.
 * Table-backed callers should pass `metaScalars(table.meta)` as `scalars` so
 * width-relative (`id/w`) and temperature-dependent (T/UT) expressions evaluate
 * against the table's own metadata rather than the 27 °C engine defaults. Hot
 * loops that reuse one expression should compileExpr() once and evalColumn().
 */
export function deriveColumn(
  grid: Grid,
  exprSrc: string,
  scalars: Record<string, number> = {},
): Float64Array {
  return evalColumn(grid, compileExpr(exprSrc), scalars);
}

export * from './availability';
export * from './capacitance';
export * from './readernotes';
export * from './width';
export { independentOf } from './independent';
