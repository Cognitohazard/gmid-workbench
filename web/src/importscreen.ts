// The import screen's rows: one per table, holding the device and each condition value as the
// designer sees and edits it, and how an edit becomes the table's new condition. Pure — the
// screen component and the bench call these, and the e2e suite pins what they produce.
//
// A value the designer types, or one the screen prefills from the file's own `# key: value`
// header when a dimension is added, is declared. A value the importer filled in by itself stays
// marked assumed until the designer types over it. The table's condition only ever changes
// through core's `withCondition`, so the screen and a script give a table the same identity.

import {
  DEFAULT_DIMENSIONS,
  conditionKeyOf,
  conditionOf,
  dimensionName,
  deviceIdentityOf,
  byFinger,
  extraScalar,
  fingerText,
  fingerWidthOf,
  groupedUids,
  pdkOf,
  sameCondition,
  valueIn,
  withCondition,
  withDevice,
  type ConditionDimension,
  type ConditionKey,
  type ConditionValue,
  type LinedSheet,
  type QAWarning,
  type SheetDoc,
  type TableStart,
} from '@gmid/mostab-core';
import type { FoundFile } from './places';
import type { TableFile } from './tablefiles';

export interface ImportRow {
  /** The file the table came from, or the stored table's label when the screen is reopened. */
  readonly name: string;
  /** The table as the start of its file gives it, or as it is loaded. */
  readonly table: TableStart;
  /** The file that the table comes from, and the dimensions that its start was read with. None where the
   *  table is loaded. */
  readonly from?: FoundFile & {
    readonly dimensions: readonly ConditionDimension[];
    /** The table file, where it is one. */
    readonly opened?: TableFile;
  };
  /** Each dimension's value as text, by dimension name; '' when the table has none. Under
   *  `device`, the device the table characterizes. */
  cells: Record<string, string>;
  /** The dimensions whose value the designer typed, or the screen read from the file's header. */
  declared: string[];
  /** Why this row's values cannot be applied; set by `applyRows`. */
  error?: string;
  /** Every QA finding on a loaded table. None where the values of the file are not read yet. */
  warnings?: readonly QAWarning[];
}

/** The device and the condition that a row gives its table, with the metadata that goes with them. */
export type Identity = Pick<TableStart, 'id' | 'meta'>;

/** One line under the header about a file or a table that an import left as it was. */
export interface ImportNote {
  readonly name: string;
  /** What did not happen to it, as in "is not imported". */
  readonly what: string;
  /** Why, in full sentences. */
  readonly why: string;
}

/** The line of a file that was not imported. */
export const notImported = (name: string, why: string): ImportNote => ({
  name,
  what: 'is not imported',
  why,
});

/** A reason written as a clause, as a sentence of its own. */
export const sentence = (clause: string): string =>
  `${clause.charAt(0).toUpperCase()}${clause.slice(1)}${/[.!?]$/.test(clause) ? '' : '.'}`;

/** `k` and the noun for it, singular or plural. */
export const plural = (k: number, one: string, many: string): string =>
  `${k} ${k === 1 ? one : many}`;

const names = (dims: readonly ConditionDimension[]): string[] =>
  dims.map((d) => dimensionName(d.name));

/** The temperature dimension: the importer reads a table that declares none at its fill. */
export const TEMP_DIMENSION: ConditionDimension = DEFAULT_DIMENSIONS.find(
  (d) => d.name === 'temp',
)!;

/**
 * Why a dimension cannot join a list, or undefined when it can: an empty name, `device`, a name
 * already in the list, and a `temp` that is not a number are refused. `name` is normalized.
 */
export function dimensionRefusal(
  name: string,
  kind: ConditionDimension['kind'],
  dimensions: readonly ConditionDimension[],
): string | undefined {
  if (name === '') return 'a dimension needs a name';
  if (name === 'device') return 'the device is not a condition dimension';
  if (names(dimensions).includes(name)) return `${name} is already listed`;
  if (name === 'temp' && kind !== 'number') return 'temp is a temperature in °C, a number';
  return undefined;
}

/** A table's row: its condition's value in each bench dimension, as text. */
export function rowOf<T extends TableStart>(
  name: string,
  table: T,
  dimensions: readonly ConditionDimension[],
  more: Pick<ImportRow, 'from' | 'warnings'> = {},
): ImportRow & { readonly table: T } {
  const cond = conditionOf(table.id);
  const cells: Record<string, string> = { device: table.id.device };
  for (const n of names(dimensions)) {
    const v = valueIn(cond, n);
    cells[n] = v === undefined ? '' : String(v);
  }
  return { name, table, cells, declared: [], ...more };
}

/** Whether a row's value in one dimension was filled in by the importer and not typed since. */
export const isAssumed = (row: ImportRow, dim: string): boolean =>
  !row.declared.includes(dim) && (row.table.meta.filled ?? []).includes(dim);

/** The designer typed `text` into a row's cell: the value is now declared. */
export function typed(row: ImportRow, dim: string, text: string): ImportRow {
  return {
    ...row,
    cells: { ...row.cells, [dim]: text },
    declared: row.declared.includes(dim) ? row.declared : [...row.declared, dim],
    error: undefined,
  };
}

/**
 * Add a condition dimension to the screen. Each row takes the value its table's condition
 * already holds in that dimension, else the value its file declared in a `# name: value` header
 * (declared, since the file said it), else nothing. Refused: an empty name, `device`, a name
 * already in the list, and a `temp` that is not a number.
 */
export function addDimension(
  dimensions: readonly ConditionDimension[],
  rows: readonly ImportRow[],
  raw: string,
  kind: ConditionDimension['kind'],
):
  { ok: true; dimensions: ConditionDimension[]; rows: ImportRow[] } | { ok: false; error: string } {
  const name = dimensionName(raw);
  const refused = dimensionRefusal(name, kind, dimensions);
  if (refused) return { ok: false, error: refused };
  const dim: ConditionDimension = name === 'temp' ? TEMP_DIMENSION : { name, kind };
  return {
    ok: true,
    dimensions: [...dimensions, dim],
    rows: rows.map((r) => {
      const held = valueIn(conditionOf(r.table.id), name);
      if (held !== undefined) return { ...r, cells: { ...r.cells, [name]: String(held) } };
      const header = name === 'temp' ? declaredTemp(r.table) : extraScalar(r.table, name);
      return header === undefined
        ? { ...r, cells: { ...r.cells, [name]: '' } }
        : { ...r, cells: { ...r.cells, [name]: String(header) }, declared: [...r.declared, name] };
    }),
  };
}

/** The temperature a table's file declared, if it did: the importer moves `# temp:` out of the
 *  headers it keeps as text, and fills it only when the file is silent. */
const declaredTemp = (t: TableStart): number | undefined =>
  t.meta.filled?.includes('temp') ? undefined : t.meta.temp;

/** Take a dimension out of the screen: no row's condition will hold it. */
export function removeDimension(
  dimensions: readonly ConditionDimension[],
  rows: readonly ImportRow[],
  name: string,
): { dimensions: ConditionDimension[]; rows: ImportRow[] } {
  return {
    dimensions: dimensions.filter((d) => dimensionName(d.name) !== name),
    rows: rows.map((r) => {
      const { [name]: _, ...cells } = r.cells;
      return { ...r, cells, declared: r.declared.filter((d) => d !== name) };
    }),
  };
}

/** `rows` that were made with the dimensions `before`, for a screen that has the dimensions `now`. */
export function withDimensions(
  rows: readonly ImportRow[],
  before: readonly ConditionDimension[],
  now: readonly ConditionDimension[],
): ImportRow[] {
  let at = { dimensions: [...before], rows: [...rows] };
  for (const { name, kind } of now) {
    const added = addDimension(at.dimensions, at.rows, name, kind);
    if (added.ok) at = added;
  }
  for (const n of names(before))
    if (!names(now).includes(n)) at = removeDimension(at.dimensions, at.rows, n);
  return at.rows;
}

/**
 * The identity of each row's table as the screen shows it: a typed device name through
 * `withDevice`, then every declared value set (a blank one taken out) and every dimension removed
 * on the screen taken out, through `withCondition` against the screen's dimension list. A row the change is refused for carries the reason and
 * gives no identity; the caller applies nothing while any row does.
 */
export function applyRows(
  rows: readonly ImportRow[],
  dimensions: readonly ConditionDimension[],
  removed: readonly string[],
): { rows: ImportRow[]; identities: (Identity | undefined)[] } {
  const live = names(dimensions);
  const identities: (Identity | undefined)[] = [];
  const out = rows.map((r) => {
    const changes: Record<string, ConditionValue | null> = {};
    for (const n of removed) if (!live.includes(n)) changes[n] = null;
    for (const n of r.declared) {
      if (!live.includes(n)) continue;
      const text = (r.cells[n] ?? '').trim();
      changes[n] = text === '' ? null : text;
    }
    const { id, meta } = r.table;
    const moved = r.declared.includes('device')
      ? withDevice({ id, meta }, r.cells.device ?? '')
      : ({ ok: true, table: { id, meta } } as const);
    const res = moved.ok ? withCondition(moved.table, changes, dimensions) : moved;
    identities.push(res.ok ? res.table : undefined);
    return res.ok ? { ...r, error: undefined } : { ...r, error: res.error };
  });
  return { rows: out, identities };
}

/**
 * Whether `table`, named as the device `name`, joins a device of that name among `bench`, or
 * stands apart from it because its process namespace or polarity differs; 'new' when no device
 * of that name is there. Read from the bench's own grouping, so the screen and the bench agree.
 */
export function deviceFit(
  table: TableStart,
  name: string,
  bench: readonly TableStart[],
): 'joins' | 'apart' | 'new' {
  const { id, meta } = table;
  const moved = withDevice({ id, meta }, name);
  if (!moved.ok) return 'new';
  const [own, ...others] = groupedUids([moved.table, ...bench.filter((t) => t !== table)]);
  if (others.includes(own)) return 'joins';
  const key = deviceIdentityOf(own)?.device;
  return others.some((uid) => deviceIdentityOf(uid)?.device === key) ? 'apart' : 'new';
}

/** The finger width of each row's table, empty where its file states none. Undefined where no device has
 *  tables of several, among the rows as they are named now and the other tables on the `bench`. */
export function rowFingers(
  rows: readonly ImportRow[],
  bench: readonly TableStart[],
): readonly string[] | undefined {
  const own = new Set(rows.map((r) => r.table));
  const named = rows.map(({ table: { id, meta }, cells }): Identity => {
    const moved = withDevice({ id, meta }, cells.device ?? '');
    return moved.ok ? moved.table : { id, meta };
  });
  const tables = [...bench.filter((t) => !own.has(t)), ...named];
  const uids = groupedUids(tables);
  const hasSeveral = (uid: string): boolean =>
    byFinger(tables.filter((_, i) => uids[i] === uid)).length > 1;
  if (![...new Set(uids)].some(hasSeveral)) return undefined;
  return rows.map(({ table }) => {
    const width = fingerWidthOf(table);
    return width === undefined ? '' : fingerText(width);
  });
}

/**
 * A panel's chosen conditions after one table's condition changed from `from` to `to`. A key
 * naming the old condition is replaced by the new one when no table on the bench still holds the
 * old condition, and joined by it when one does. A list that never named the old condition is
 * returned as it was.
 */
export function followCornerKeys(
  keys: readonly ConditionKey[],
  from: ConditionKey,
  to: ConditionKey,
  oldStillHeld: boolean,
): ConditionKey[] {
  const old = conditionKeyOf(from);
  const next = conditionKeyOf(to);
  const named = (k: ConditionKey, c: ConditionKey): boolean => sameCondition(conditionKeyOf(k), c);
  if (sameCondition(old, next) || !keys.some((k) => named(k, old))) return [...keys];
  const hasNext = keys.some((k) => named(k, next));
  if (oldStillHeld) return hasNext ? [...keys] : [...keys, next];
  const out: ConditionKey[] = [];
  for (const k of keys) {
    if (!named(k, old)) out.push(k);
    else if (!hasNext && !out.some((o) => named(o, next))) out.push(next);
  }
  return out;
}

/** A part of a sheet that is bound to a device: a block, or a transistor of a sheet file. */
export interface BoundPart {
  readonly kind: 'block' | 'transistor';
  /** Its path of block names, and its own name. */
  readonly path: string;
}

/** The parts of a sheet, at any depth, whose device binding is one that `isAsked` is true for. */
export function partsBoundTo(
  doc: SheetDoc | LinedSheet | undefined,
  isAsked: (binding: string) => boolean,
  at = '',
): BoundPart[] {
  if (!doc) return [];
  const lines = 'transistors' in doc ? doc.transistors : [];
  const own = (parts: readonly { name: string; device?: string }[], kind: BoundPart['kind']) =>
    parts
      .filter(({ device }) => device !== undefined && isAsked(device))
      .map(({ name }) => ({ kind, path: at + name }));
  return [
    ...own(lines, 'transistor'),
    ...(doc.blocks ?? []).flatMap((b) => [
      ...own([b], 'block'),
      ...partsBoundTo(b.doc, isAsked, `${at}${b.name}.`),
    ]),
  ];
}

/** One process's rows on the screen: the process the files declare (`''` when they declare none)
 *  and the positions of its rows, in the order the files were chosen. */
export interface ProcessGroup {
  readonly process: string;
  readonly rows: readonly number[];
}

/** The rows grouped by the process each table declares (`# pdk:`), in order of first appearance.
 *  Read from the table, so a row keeps its group while its device and condition are edited. */
export function processGroups(rows: readonly ImportRow[]): ProcessGroup[] {
  const groups: { process: string; key: string; rows: number[] }[] = [];
  rows.forEach((r, i) => {
    // Case-insensitive, as the bench groups devices; the first spelling names the group.
    const process = pdkOf(r.table);
    const key = process.toLowerCase();
    const g = groups.find((x) => x.key === key);
    if (g) g.rows.push(i);
    else groups.push({ process, key, rows: [i] });
  });
  return groups.map(({ process, rows }) => ({ process, rows }));
}

/** A group's head: how many tables, devices and conditions it holds, as the screen shows them
 *  now (a device or condition typed over counts as typed). */
export function groupSummary(
  rows: readonly ImportRow[],
  group: ProcessGroup,
  dimensions: readonly string[],
): string {
  const of = group.rows.map((i) => rows[i]);
  // A device is a name and a declared polarity, as the bench groups it.
  const devices = new Set(
    of.map((r) =>
      JSON.stringify([
        (r.cells.device ?? '').trim().toLowerCase(),
        r.table.meta.polarity?.device ?? '',
      ]),
    ),
  );
  const conditions = new Set(
    of.map((r) => JSON.stringify(dimensions.map((d) => (r.cells[d] ?? '').trim()))),
  );
  return [
    plural(of.length, 'table', 'tables'),
    plural(devices.size, 'device', 'devices'),
    plural(conditions.size, 'condition', 'conditions'),
  ].join(' · ');
}

/** The polarity a table declares, as the screen says it (undefined when it declares none): a declared PMOS export is accepted
 *  signed and its value columns are read as magnitudes, which the label says. */
export function polarityLabel(table: Identity): string | undefined {
  const p = table.meta.polarity;
  if (!p) return undefined;
  // A declared PMOS export is read in the signed convention and folded to magnitudes on import.
  return p.device === 'n' ? 'NMOS' : 'PMOS, signed';
}

/** A row's QA in one phrase: every finding the file raises is counted, whatever its severity,
 *  and the count is marked failing when any of them is an error. */
export function qaSummary(warnings: readonly QAWarning[]): {
  status: 'ok' | 'near' | 'fail';
  text: string;
} {
  const n = warnings.length;
  if (!n) return { status: 'ok', text: 'no warnings' };
  const errors = warnings.filter((w) => w.severity === 'error').length;
  const text = plural(n, 'warning', 'warnings');
  return errors
    ? { status: 'fail', text: `${text}, ${plural(errors, 'error', 'errors')} among them` }
    : { status: 'near', text };
}
