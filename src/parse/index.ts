// mostab CSV importer: decodes a mostab-style CSV characterization export into a
// canonical Dataset (one DeviceTable on a dense rectangular grid). Pure, deterministic,
// zero DOM imports.

import type {
  Axis,
  ConditionKey,
  ConditionValue,
  Dataset,
  DeviceTable,
  FilledField,
  ImportError,
  ImportHints,
  ImportResult,
  TableId,
  TableMeta,
  TableStart,
} from '../types';
import { ALIASES, BASE_QUANTITIES, passthroughKeys } from '../namespace';
import { makeGrid, strides } from '../grid';
import { DEFAULT_DIMENSIONS, asDimensionValue, dimensionName } from '../condition';
import { DEFAULT_TEMP_C } from '../constants';
import { andList, formatQuantity } from '../units';

// The canonical sweep-axis keys, in their conventional grid order
// (first axis varies slowest in row-major storage).
const AXIS_KEYS = ['l', 'vds', 'vsb', 'vgs'] as const;
type AxisKey = (typeof AXIS_KEYS)[number];

/** The bytes of a file. A `Uint8Array` is one, and so is a reader that fetches a part of a file from
 *  the disk when it is asked for it. */
export interface Bytes {
  readonly length: number;
  subarray(from: number, to: number): Uint8Array;
}

/** How much of a file is read at a time, in bytes or characters. */
const PIECE = 2 ** 20;

/**
 * The lines of a file, one after another and without their line breaks. The text of the whole file is
 * never in memory, because a browser holds no text of more than about 512 MB.
 */
function* linesOf(input: string | Bytes): Generator<string> {
  const decoder = new TextDecoder();
  /** The start of a line that goes on in the next piece. */
  let rest = '';
  let isAfterReturn = false;
  for (let at = 0; at < input.length; at += PIECE) {
    const to = Math.min(at + PIECE, input.length);
    let text =
      typeof input === 'string'
        ? input.slice(at, to)
        : decoder.decode(input.subarray(at, to), { stream: to < input.length });
    // The decoder leaves out the byte order mark of a file, and a text can still start with it.
    if (at === 0 && text.startsWith('\uFEFF')) text = text.slice(1);
    // A line break of two characters can lie on both sides of the cut.
    if (isAfterReturn && text.startsWith('\n')) text = text.slice(1);
    isAfterReturn = text.endsWith('\r');
    const lines = text.split(/\r\n|\r|\n/);
    lines[0] = rest + lines[0];
    rest = lines.pop()!;
    yield* lines;
  }
  yield rest;
}

/** A line of a file that is neither empty nor a comment, and its number as a text editor counts it. */
interface DataLine {
  readonly text: string;
  readonly line: number;
}

/** The header row of a file and the rows below it. Each comment goes to `onComment`. */
function* dataLines(
  input: string | Bytes,
  onComment: (text: string) => void = () => {},
): Generator<DataLine> {
  let line = 0;
  for (const text of linesOf(input)) {
    line++;
    const trimmed = text.trim();
    if (trimmed.startsWith('#')) onComment(trimmed);
    else if (trimmed !== '') yield { text, line };
  }
}

/** A list of numbers that grows while a file is read, in blocks, so that it is never copied to grow. */
class Numbers {
  static readonly #BLOCK = 2 ** 14;
  readonly #blocks: Float64Array[] = [];
  #length = 0;

  push(v: number): void {
    const at = this.#length++ % Numbers.#BLOCK;
    if (at === 0) this.#blocks.push(new Float64Array(Numbers.#BLOCK));
    this.#blocks[this.#blocks.length - 1][at] = v;
  }

  get length(): number {
    return this.#length;
  }

  /** Moves them into one array: each to its place in `places`, or one after another without that. The
   *  list is empty afterwards, so that no number stays in memory twice. */
  take(places?: Float64Array): Float64Array {
    const out = new Float64Array(this.#length);
    let k = 0;
    for (const block of this.#blocks.splice(0))
      for (let i = 0; i < block.length && k < out.length; i++, k++)
        out[places ? places[k] : k] = block[i];
    this.#length = 0;
    return out;
  }
}

/**
 * `s` in memory of its own. A long piece that is cut from a string keeps that whole string in
 * memory. A table keeps metadata and column names from its file, and without a copy they would keep
 * the piece of the file that they were cut from.
 */
function ownText(s: string): string {
  return new TextDecoder().decode(new TextEncoder().encode(s));
}

/** Detect the delimiter from a header line: prefer the one with the most occurrences. */
function detectDelimiter(header: string): string {
  const candidates = [',', ';', '\t'];
  let best = ',';
  let bestCount = -1;
  for (const d of candidates) {
    const count = header.split(d).length - 1;
    if (count > bestCount) {
      bestCount = count;
      best = d;
    }
  }
  return best;
}

/** Canonicalize a raw header cell -> { key, negate }: its alias, else the lower-cased header itself
 *  — a base key, or an unknown column carried under that name. (vbs -> vsb needs vsb = -vbs.) */
function canonicalizeHeader(raw: string): { key: string; negate: boolean } {
  const lower = raw.trim().toLowerCase();
  const negate = lower === 'vbs'; // body-source sign convention: vsb = -vbs
  // An own key only: a header spelled like an Object.prototype member (`constructor`,
  // `tostring`) must pass through under its own name, not resolve to an inherited function.
  const alias = Object.prototype.hasOwnProperty.call(ALIASES, lower) ? ALIASES[lower] : undefined;
  return { key: alias ?? lower, negate };
}

interface ParsedMeta {
  device?: string;
  corner?: string;
  temp?: number;
  W?: number;
  pdk?: string;
  simulator?: string;
  date?: string;
  AVT?: number;
  ABETA?: number;
  FCO?: number;
  EF?: number;
  minWidth?: number;
  /** Declared device type from a `# polarity:`/`# type:` line, NOT sniffed from
   *  data signs or the device NAME — only an explicit, authoritative declaration. */
  polarity?: 'n' | 'p';
  /** Unrecognized `# key: value` scalars, preserved verbatim (strict-superset rule). */
  extra?: Record<string, string>;
}

/** Map a declared polarity/type value to 'n'|'p', or undefined if unrecognized (an unknown
 *  value declares no polarity; the header is kept in `extra` and QA names it). */
function normalizePolarity(value: string): 'n' | 'p' | undefined {
  switch (value.trim().toLowerCase()) {
    case 'p':
    case 'pmos':
    case 'pch':
    case 'pfet':
    case 'pmosfet':
      return 'p';
    case 'n':
    case 'nmos':
    case 'nch':
    case 'nfet':
    case 'nmosfet':
      return 'n';
    default:
      return undefined;
  }
}

/**
 * The header names each numeric or polarity field is read from, lower-cased — the one list the
 * parser reads by and every reader of an unreadable header (unreadHeader) looks up.
 */
export const HEADER_NAMES = {
  temp: ['temp', 'temperature'],
  W: ['w', 'width'],
  AVT: ['avt'],
  ABETA: ['abeta'],
  FCO: ['fco'],
  EF: ['ef'],
  minWidth: ['min_width'],
  polarity: ['polarity', 'type'],
} as const;

/** A field the importer reads from a header whose value it may be unable to read. */
export type ReadField = keyof typeof HEADER_NAMES;

/** Header name → the field it is read into. */
const FIELD_OF: ReadonlyMap<string, ReadField> = new Map(
  (Object.entries(HEADER_NAMES) as [ReadField, readonly string[]][]).flatMap(([field, names]) =>
    names.map((n) => [n, field] as const),
  ),
);

/**
 * A header of `field` the importer could not read, as written — `[its key, its value]` — or
 * undefined. The parser keeps such a header in `extra` (a recognized header is only there when
 * its value was unreadable), so this is how every reader tells "the file had no such header"
 * from "the file had one that could not be read".
 */
export function unreadHeader(meta: TableMeta, field: ReadField): [string, string] | undefined {
  const names: readonly string[] = HEADER_NAMES[field];
  for (const [k, v] of Object.entries(meta.extra ?? {}))
    if (names.includes(k.toLowerCase())) return [k, String(v)];
  return undefined;
}

/** The key and the value of a `# key: value` line, or nothing where a comment holds none. */
export function headerIn(line: string): [key: string, value: string] | undefined {
  const body = line.replace(/^#+/, '').trim();
  const at = body.indexOf(':');
  const value = body.slice(at + 1).trim();
  return at < 0 || value === '' ? undefined : [body.slice(0, at).trim(), value];
}

/**
 * Parse a `# key: value` metadata comment line into the accumulator. A recognized header whose
 * value cannot be read — a number written with a unit or an engineering suffix (`# temp: 27C`,
 * `# W: 1u`), a polarity word off the list — is not dropped: it is kept in `extra` as written,
 * under its own key, where QA finds it and names it (see qa/validate). Dropped, it would read
 * exactly like a header the file never had.
 */
function applyMetaLine(line: string, meta: ParsedMeta): void {
  const header = headerIn(line);
  if (!header) return;
  const [rawKey, value] = header;
  const key = rawKey.toLowerCase();
  const unread = (): void => {
    (meta.extra ??= {})[rawKey] = value;
  };
  /** A numeric header's value, or undefined after keeping the unreadable text. */
  const num = (): number | undefined => {
    const v = Number(value);
    if (Number.isFinite(v)) return v;
    unread();
    return undefined;
  };
  switch (FIELD_OF.get(key) ?? key) {
    case 'device':
      meta.device = value;
      break;
    case 'corner':
      meta.corner = value;
      break;
    case 'temp': {
      const t = num();
      if (t !== undefined) meta.temp = t;
      break;
    }
    case 'W': {
      const w = num();
      if (w !== undefined) meta.W = w;
      break;
    }
    case 'pdk':
      meta.pdk = value;
      break;
    case 'simulator':
      meta.simulator = value;
      break;
    case 'date':
      meta.date = value;
      break;
    case 'AVT': {
      const v = num();
      if (v !== undefined) meta.AVT = v;
      break;
    }
    case 'ABETA': {
      const v = num();
      if (v !== undefined) meta.ABETA = v;
      break;
    }
    case 'FCO': {
      const v = num();
      if (v !== undefined) meta.FCO = v;
      break;
    }
    case 'EF': {
      const v = num();
      if (v !== undefined && v > 0) meta.EF = v;
      else if (v !== undefined) unread();
      break;
    }
    case 'minWidth': {
      const v = num();
      if (v !== undefined && v > 0) meta.minWidth = v;
      else if (v !== undefined) unread();
      break;
    }
    case 'polarity': {
      // Authoritative declared device type only — never inferred from the device
      // NAME field. An unrecognized value declares no polarity, and is kept as written.
      const p = normalizePolarity(value);
      if (p !== undefined) meta.polarity = p;
      else unread();
      break;
    }
    // Any other key (e.g. mostab, license, source) is preserved verbatim under the
    // strict-superset rule, so provenance/licensing survives import instead of being dropped.
    // Stored under the original-case key so case-distinct keys don't collapse.
    default:
      (meta.extra ??= {})[rawKey] = value;
      break;
  }
}

/** Derive a default device name from a filename hint: the basename without its extension, the
 *  format's own double extension `.mostab.csv` taken off whole. */
function deviceFromFilename(filename: string | undefined): string | undefined {
  if (!filename) return undefined;
  const base = filename.split(/[/\\]/).pop() ?? filename;
  const stem = /\.mostab\.csv$/i.test(base)
    ? base.slice(0, -'.mostab.csv'.length)
    : base.replace(/\.[^.]+$/, '');
  const trimmed = stem.trim();
  return trimmed === '' ? undefined : trimmed;
}

function err(kind: string, message: string, location?: string): ImportError {
  return location === undefined ? { kind, message } : { kind, message, location };
}

type Refused = Extract<ImportResult, { ok: false }>;

function fail(...errors: ImportError[]): Refused {
  return { ok: false, errors };
}

/** Two axis values closer than this part of the axis's range are close enough to be one value
 *  written two ways: no sweep steps so finely. */
const SAME_VALUE = 1e-6;

/** The rows of a file against the grid their axis values span. */
interface GridRows {
  readonly keys: readonly AxisKey[];
  /** Each axis column as the file's header names it. */
  readonly names: readonly string[];
  /** Whether the file holds the axis with the opposite sign (a vbs column, read as vsb). */
  readonly turned: readonly boolean[];
  /** Each axis's distinct values, ascending. */
  readonly values: readonly (readonly number[])[];
  /** The grid point of each row, as its index in row-major order. */
  readonly points: readonly number[];
  /** The line of the file that each row is on. */
  readonly lines: Float64Array;
}

/**
 * Why the rows of a file are not one row for each point of a grid, for a file where they are not.
 * Two rows at one point come first: they also throw off the count of rows, and only their own
 * lines lead to the fault. Then a value written two ways, which makes a grid point no row is at;
 * then the points without a row.
 */
function gridDefect(g: GridRows): ImportError {
  const { points, values } = g;
  const st = strides(values.map((v) => v.length));
  const total = values.reduce((n, v) => n * v.length, 1);
  const order = Array.from(points, (_, r) => r).sort((a, b) => points[a] - points[b] || a - b);
  const repeats = order.flatMap((r, k) =>
    k > 0 && points[r] === points[order[k - 1]] ? [[order[k - 1], r]] : [],
  );

  /** The position of a grid point along axis `d`. */
  const along = (point: number, d: number): number => Math.floor(point / st[d]) % values[d].length;
  /** A value of axis `d` with the sign it has in the file. */
  const inFile = (d: number, i: number): number => (g.turned[d] ? 0 - values[d][i] : values[d][i]);
  const text = (d: number, i: number, digits: number): string =>
    formatQuantity(inFile(d, i), BASE_QUANTITIES.find((q) => q.key === g.keys[d])?.unit, digits);
  /** The same with enough digits to tell it from the values beside it. */
  const distinct = (d: number, i: number): string => {
    const beside = [i - 1, i + 1].filter((k) => k in values[d]);
    let digits = 4;
    while (digits < 17 && beside.some((k) => text(d, k, digits) === text(d, i, digits))) digits++;
    return text(d, i, digits);
  };
  /** A grid point as the file names it: "L = 30 nm and VGS = 0.3 V". */
  const at = (point: number): string =>
    andList(g.names.map((name, d) => `${name} = ${distinct(d, along(point, d))}`));
  if (repeats.length) {
    const [[a, b]] = repeats;
    const more = repeats.length - 1;
    return err(
      'duplicate-grid-point',
      `Lines ${g.lines[a]} and ${g.lines[b]} are both at ${at(points[a])}. ` +
        (more ? `${more} more ${more === 1 ? 'line repeats' : 'lines repeat'} a point. ` : '') +
        'Keep one line for each point. If the file sweeps another quantity, such as the ' +
        'temperature, write one file for each of its values.',
      `line ${g.lines[b]}`,
    );
  }
  // Two close values are one value written two ways where no sweep holds both of them. A fine sweep
  // with a line missing holds both in its other lines.
  const filled = new Set(points);
  for (const [d, vals] of values.entries()) {
    const near = (vals[vals.length - 1] - vals[0]) * SAME_VALUE;
    const k = vals.findIndex(
      (v, i) =>
        i > 0 &&
        (v - vals[i - 1] < near || text(d, i, 4) === text(d, i - 1, 4)) &&
        !points.some((p) => along(p, d) === i && filled.has(p - st[d])),
    );
    if (k > 0)
      return err(
        'incomplete-grid',
        `The column ${g.names[d]} holds ${inFile(d, k - 1)} and ${inFile(d, k)}, which are almost ` +
          'equal. They are read as two values. Write the same number in both places.',
      );
  }
  const gap = order.findIndex((r, k) => points[r] !== k);
  const missing = total - points.length;
  return err(
    'incomplete-grid',
    `The file has no line at ${at(gap < 0 ? points.length : gap)}. ` +
      (missing > 1 ? `${missing} points have no line. ` : '') +
      `A table needs one line for each combination of its ${andList(g.names)} values. Add the ` +
      `${missing > 1 ? 'missing lines' : 'missing line'}.`,
  );
}

/** The columns that a header row names. */
export interface HeaderColumns {
  readonly delimiter: string;
  /** Each cell as it is written. */
  readonly cells: readonly string[];
  /** The key of the column that each cell names, and whether the file holds its values with the opposite sign. */
  readonly columns: readonly { readonly key: string; readonly negate: boolean }[];
}

/** The columns that `line` names as the header row of a file. */
export function headerColumns(line: string): HeaderColumns {
  const delimiter = detectDelimiter(line);
  const cells = line.split(delimiter);
  return { delimiter, cells, columns: cells.map(canonicalizeHeader) };
}

/** The header row of a file. */
interface HeaderRow extends HeaderColumns {
  readonly ok: true;
  /** The row as it is written. */
  readonly line: string;
  /** The key of each column. */
  readonly keys: readonly string[];
  /** The axes among them, in the order of AXIS_KEYS. */
  readonly axes: readonly AxisKey[];
}

/** Reads the header row of a file, the first of its `lines`, or says why it names no table. */
function readHeaderRow(lines: Iterator<DataLine>): HeaderRow | (Refused & Pick<HeaderRow, 'keys'>) {
  const first = lines.next();
  if (first.done) {
    const none = 'The file has no header row, which names its columns. Add it.';
    return { ...fail(err('empty', none)), keys: [] };
  }
  const line = ownText(first.value.text);
  const { delimiter, cells, columns } = headerColumns(line);
  // Two columns with one key: nothing says which one counts.
  const keys = columns.map((c) => c.key);
  const second = keys.findIndex((key, i) => keys.indexOf(key) < i);
  if (second >= 0) {
    const key = keys[second];
    const [a, b] = [keys.indexOf(key), second].map((i) => cells[i].trim());
    const twice =
      a === b
        ? `The header names the column ${a} two times. Remove or rename one of the two columns.`
        : `The columns ${a} and ${b} are both read as ${key}. Remove or rename one of them.`;
    return { ...fail(err('duplicate-column', twice)), keys };
  }
  const axes = AXIS_KEYS.filter((k) => keys.includes(k));
  if (axes.length) return { ok: true, line, delimiter, cells, keys, columns, axes };
  const none = 'The file has none of the columns l, vgs, vds and vsb.';
  return { ...fail(err('no-axes', none)), keys };
}

/** What stands above the numbers of a file, and the rows of numbers. */
function openFile(input: string | Bytes): {
  readonly meta: ParsedMeta;
  /** Each comment line that is read so far. One can stand among the rows too. */
  readonly comments: readonly string[];
  readonly header: ReturnType<typeof readHeaderRow>;
  readonly rows: Generator<DataLine>;
} {
  const meta: ParsedMeta = {};
  const comments: string[] = [];
  const rows = dataLines(input, (text) => {
    const line = ownText(text);
    comments.push(line);
    applyMetaLine(line, meta);
  });
  return { meta, comments, header: readHeaderRow(rows), rows };
}

const noData = (): Refused =>
  fail(err('no-data', 'The file has a header row and no data below it.'));

/** What a file's headers and the import's hints make of its condition. */
type ResolvedCondition =
  | {
      readonly ok: true;
      readonly condition: ConditionKey;
      /** The temperature declared by a header or a hint, if any (TableMeta.temp). */
      readonly temp: number | undefined;
      /** The dimensions taken at their fill. */
      readonly filledIn: readonly string[];
      /** The dimensions neither declared nor filled, left out of the condition. */
      readonly left: readonly string[];
    }
  | { readonly ok: false; readonly errors: readonly ImportError[] };

/**
 * The table's condition, dimension by dimension: the import's hint, else the file's header, else
 * the dimension's fill (recorded as filled), else left out (recorded as unset, so QA warns). The
 * corner and the temperature read their own headers (`# corner:`, `# temp:`); every other
 * dimension reads a `# name: value` line of the same name, case-insensitive. Without
 * `hints.dimensions` the dimensions are the corner and the temperature, filled with their default
 * values.
 */
function resolveCondition(meta: ParsedMeta, hints: ImportHints | undefined): ResolvedCondition {
  const dims = hints?.dimensions ?? DEFAULT_DIMENSIONS;
  const seen = new Set<string>();
  for (const d of dims) {
    const name = dimensionName(d.name);
    if (name === 'device' || name === '')
      return {
        ok: false,
        errors: [
          err(
            'bad-dimension',
            name === ''
              ? 'a condition dimension needs a name'
              : '"device" names the device, not a condition dimension',
          ),
        ],
      };
    if (seen.has(name))
      return {
        ok: false,
        errors: [err('bad-dimension', `the condition dimension "${name}" is named twice`)],
      };
    seen.add(name);
    // The engine reads a table's temperature in °C, filling 27 °C, whether or not temperature
    // is a dimension; a temp dimension of another kind or fill would label the table apart from
    // the temperature its figures are computed at.
    if (
      name === 'temp' &&
      (d.kind !== 'number' || (d.fill !== undefined && d.fill !== DEFAULT_TEMP_C))
    )
      return {
        ok: false,
        errors: [
          err(
            'bad-dimension',
            `the temp dimension is the table's temperature in °C: a number, filled with ${DEFAULT_TEMP_C} when given a fill`,
          ),
        ],
      };
  }
  for (const [k, v] of Object.entries(hints?.condition ?? {})) {
    const name = dimensionName(k);
    const d = dims.find((x) => dimensionName(x.name) === name);
    if (!d && name !== 'temp')
      return {
        ok: false,
        errors: [
          err('bad-dimension', `the condition names "${k}", which is not one of its dimensions`),
        ],
      };
    if (asDimensionValue(v, d?.kind ?? 'number') === undefined)
      return {
        ok: false,
        errors: [
          err(
            'bad-dimension',
            `the condition gives ${k} the value "${String(v)}", which is not a ${d?.kind ?? 'number'}`,
          ),
        ],
      };
  }
  const hinted = (name: string): ConditionValue | undefined => {
    if (name === 'corner' && hints?.corner !== undefined) return hints.corner;
    for (const [k, v] of Object.entries(hints?.condition ?? {}))
      if (dimensionName(k) === name) return v;
    return undefined;
  };
  const header = (name: string): ConditionValue | undefined => {
    if (name === 'corner') return meta.corner;
    if (name === 'temp') return meta.temp;
    for (const [k, v] of Object.entries(meta.extra ?? {})) if (dimensionName(k) === name) return v;
    return undefined;
  };
  // A temperature hint declares the table's temperature whether or not it is a dimension.
  const hintTemp = asDimensionValue(hinted('temp'), 'number');
  const temp = typeof hintTemp === 'number' ? hintTemp : meta.temp;
  const condition: Record<string, ConditionValue> = {};
  const filledIn: string[] = [];
  const left: string[] = [];
  for (const d of dims) {
    const name = dimensionName(d.name);
    const raw = name === 'corner' || name === 'temp' ? undefined : header(name);
    if (
      raw !== undefined &&
      hinted(name) === undefined &&
      asDimensionValue(raw, d.kind) === undefined
    )
      return {
        ok: false,
        errors: [
          err(
            'bad-dimension',
            `the header # ${name}: ${String(raw)} is not a ${d.kind}, as the ${name} dimension is`,
          ),
        ],
      };
    const declared =
      asDimensionValue(hinted(name), d.kind) ??
      (name === 'temp' ? temp : asDimensionValue(header(name), d.kind));
    const fill = asDimensionValue(d.fill, d.kind);
    if (declared !== undefined) condition[name] = declared;
    else if (fill !== undefined) {
      condition[name] = fill;
      filledIn.push(name);
    } else left.push(name);
  }
  return { ok: true, condition, temp, filledIn, left };
}

/** Who the table of a file is, from the comments of the file and the hints of the import. */
function identityOf(
  meta: ParsedMeta,
  hints: ImportHints | undefined,
): { readonly ok: true; readonly id: TableId; readonly meta: TableMeta } | Refused {
  // Resolve identity (hints > metadata > filename > default). A caller's hint declares a field
  // as surely as a header does; a name taken from the file name, or a default, is filled in, and
  // recorded as such (TableMeta.filled) so every reader can say it was assumed.
  const declaredDevice = hints?.device ?? meta.device;
  const device = declaredDevice ?? deviceFromFilename(hints?.filename) ?? 'dev0';
  const resolved = resolveCondition(meta, hints);
  if (!resolved.ok) return fail(...resolved.errors);
  const { condition, temp: declaredTemp, filledIn: conditionFilled, left } = resolved;
  const filledIn: FilledField[] = [];
  if (declaredDevice === undefined) filledIn.push('device');
  filledIn.push(...conditionFilled);
  // The engine reads every table at a temperature (tableTempC), whether or not temperature is
  // one of the condition dimensions; one the file and the import did not declare is assumed.
  if (declaredTemp === undefined && !filledIn.includes('temp')) filledIn.push('temp');

  const id: TableId = { device, condition };

  const tableMeta: TableMeta = {};
  const mutMeta = tableMeta as { -readonly [K in keyof TableMeta]: TableMeta[K] };
  if (meta.W !== undefined) mutMeta.W = meta.W;
  if (declaredTemp !== undefined) mutMeta.temp = declaredTemp;
  if (meta.pdk !== undefined) mutMeta.pdk = meta.pdk;
  if (meta.simulator !== undefined) mutMeta.simulator = meta.simulator;
  if (meta.date !== undefined) mutMeta.date = meta.date;
  if (meta.AVT !== undefined) mutMeta.AVT = meta.AVT;
  if (meta.ABETA !== undefined) mutMeta.ABETA = meta.ABETA;
  if (meta.FCO !== undefined) mutMeta.FCO = meta.FCO;
  if (meta.EF !== undefined) mutMeta.EF = meta.EF;
  if (meta.minWidth !== undefined) mutMeta.minWidth = meta.minWidth;
  // A declared P device is in the raw signed convention, so flag it for the
  // magnitude fold; a declared N device is recorded with nothing to fold.
  if (meta.polarity !== undefined) {
    mutMeta.polarity = { device: meta.polarity, signedInput: meta.polarity === 'p' };
  }
  if (filledIn.length) mutMeta.filled = filledIn;
  if (left.length) mutMeta.unset = left;
  if (meta.extra !== undefined) mutMeta.extra = meta.extra;
  return { ok: true, id, meta: tableMeta };
}

/** What the start of a file gives: who its table is, or why the file is refused. */
export type StartResult =
  | { readonly ok: true; readonly table: TableStart }
  | (Refused & {
      /** The canonical keys of the columns that the header row names, axes included. */
      readonly keys: readonly string[];
      /** The input ends before the first data line, so the errors hold only for a whole file. */
      readonly isCut: boolean;
    });

/**
 * Who the table of a file is and which columns it has, from the comments and the header row at the start
 * of the file. `input` can be a first part of the file. A comment below the first data line counts only in
 * `parseMostabCsv`, so the table of the whole file can be another one.
 */
export function parseMostabStart(input: string | Bytes, hints?: ImportHints): StartResult {
  const { meta, comments, header, rows } = openFile(input);
  const isCut = rows.next().done === true;
  const { keys } = header;
  if (!header.ok) return { ...header, isCut };
  if (isCut) return { ...noData(), keys, isCut };
  const identity = identityOf(meta, hints);
  if (!identity.ok) return { ...identity, keys, isCut };
  const axes: readonly string[] = header.axes;
  const grid = {
    axes: axes.map((name) => ({ name })),
    quantities: new Set(keys.filter((k) => !axes.includes(k))),
  };
  const lines = [...comments, header.line];
  return { ok: true, table: { id: identity.id, meta: identity.meta, grid, lines } };
}

/**
 * Parse a mostab-style CSV export into an ImportResult.
 *
 * - `#`-prefixed lines are `key: value` metadata.
 * - The first non-comment, non-blank line is the header row; the delimiter is
 *   auto-detected among `,`, `;`, tab.
 * - Headers are lower-cased/trimmed and mapped through ALIASES; unknown headers are
 *   carried through verbatim as passthrough columns.
 * - Axis columns among {l, vgs, vds, vsb} define a complete rectangular grid; every
 *   non-axis quantity is assembled row-major into a Float64Array.
 */
export function parseMostabCsv(input: string | Bytes, hints?: ImportHints): ImportResult {
  const { meta, comments, header, rows: lines } = openFile(input);
  if (!header.ok) return { ok: false, errors: header.errors };
  const { delimiter, cells: rawHeaders, columns: headers, axes: presentAxisKeys } = header;

  // Read the data rows, each column into its own list.
  const ncol = rawHeaders.length;
  const columns = headers.map(() => new Numbers());
  /** The line of the file that holds each data row. */
  const lineNumbers = new Numbers();
  for (const { text, line } of lines) {
    lineNumbers.push(line);
    const cells = text.split(delimiter);
    if (cells.length !== ncol) {
      return fail(
        err(
          'ragged-row',
          `Line ${line} has ${cells.length} ${cells.length === 1 ? 'cell' : 'cells'}, and the ` +
            `header has ${ncol} columns. Correct that line.`,
          `line ${line}`,
        ),
      );
    }
    for (let c = 0; c < ncol; c++) {
      const cell = cells[c].trim();
      const v = Number(cell);
      // Reject blanks (Number('') === 0) and non-numeric cells so CSV corruption
      // becomes a rejected import, not silent 0/NaN operating points.
      if (cell === '' || !Number.isFinite(v)) {
        return fail(
          err(
            'bad-cell',
            `Line ${line} has ${cell === '' ? 'nothing' : `"${cell}"`} in the column ` +
              `${rawHeaders[c].trim()}. Write a number there.`,
            `line ${line}`,
          ),
        );
      }
      columns[c].push(headers[c].negate ? -v : v);
    }
  }
  const rows = lineNumbers.length;
  if (rows === 0) return noData();

  // Build sorted-unique axis values.
  const axisCol = presentAxisKeys.map((k) => headers.findIndex((h) => h.key === k));
  const coordinates = axisCol.map((c) => columns[c].take());
  const axisValues = coordinates.map((x) => [...new Set(x)].sort((a, b) => a - b));

  const shape = axisValues.map((values) => values.length);
  const total = shape.reduce((a, b) => a * b, 1);

  // The grid point each row is at, as its index in row-major order (first axis slowest).
  const st = strides(shape);
  const points = new Float64Array(rows);
  for (const [d, x] of coordinates.entries()) {
    const place = new Map(axisValues[d].map((v, i) => [v, i * st[d]]));
    for (let r = 0; r < rows; r++) points[r] += place.get(x[r])!;
  }

  // The rows must form a complete rectangular grid, with one row at each point.
  const isTaken = new Uint8Array(rows === total ? total : 0);
  if (rows !== total || points.some((p) => isTaken[p]++ > 0))
    return fail(
      gridDefect({
        keys: presentAxisKeys,
        names: axisCol.map((c) => rawHeaders[c].trim()),
        turned: axisCol.map((c) => headers[c].negate),
        values: axisValues,
        points: Array.from(points),
        lines: lineNumbers.take(),
      }),
    );

  // Every column that is no axis (canonical + passthrough), in header order, at the grid points.
  const quantities = new Map<string, Float64Array>();
  for (const [c, { key }] of headers.entries()) {
    if (!axisCol.includes(c)) quantities.set(key, columns[c].take(points));
  }

  const axes: Axis[] = presentAxisKeys.map((k, d) => ({
    name: k,
    values: Float64Array.from(axisValues[d]),
  }));

  const grid = makeGrid(axes, quantities);

  const identity = identityOf(meta, hints);
  if (!identity.ok) return identity;

  // The pass-through set is the namespace's own reading of the grid, so the field and every reader
  // of `isPassthroughKey` agree on which columns are pass-through.
  const passthrough = passthroughKeys(grid);
  const table: DeviceTable = {
    id: identity.id,
    grid,
    meta: identity.meta,
    ...(passthrough.length > 0 ? { passthrough: new Set(passthrough) } : {}),
    lines: [...comments, header.line],
  };

  const dataset: Dataset = { tables: [table], warnings: [] };
  return { ok: true, dataset };
}
