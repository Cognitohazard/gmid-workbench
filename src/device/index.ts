// The size of a transistor from its length and any two of its quantities, such as its gm and its output resistance, at
// given drain and body voltages. Pure, deterministic, zero DOM imports.

import { type DeviceTable, type OutsideTable, SizingQuantityError } from '../types';
import {
  gateVoltages,
  givesWidth,
  gmIdRange,
  lookup,
  operatingPointAxis,
  pastTurnNote,
  reportsDerived,
  storedKeys,
  type Stated,
} from '../lookup';
import { offHull } from '../grid';
import { slopeEndAt, type SlopeEnd } from '../read';
import { fingerWidthOf } from '../finger';
import { UNIT_SPACE, formatQuantity } from '../units';
import { registerExprFunction } from '../expr';
import { CONSTANTS, MARGIN_SNAP_REL, thermalScalars } from '../constants';
import {
  DERIVED_FORMS,
  availabilityOf,
  fallbackMessage,
  isPositive,
  widthHeaderText,
  widthPower,
  metaScalars,
  needsCurrent,
  readerNotes,
  readsNoted,
  type ReaderNote,
  pointScope,
  tableFallbacks,
  unavailableText,
  type FallbackNote,
} from '../derive';
import {
  AXIS_KEYS,
  BASE_KEYS,
  PER_WIDTH_KEYS,
  SLOPES_OF_GM,
  ZERO_AT_REST_KEYS,
  isPassthroughKey,
  withEndsExchanged,
} from '../namespace';
import { unreadHeader } from '../parse';

/**
 * A transistor to size: its table, its length and two of its quantities by name, for example
 * `{ table, L, gm: 1e-3, ro: 50e3 }`. Any quantity that the table gives can be one of the two, and one of them has to
 * grow with the width. Several transistors can have both values. The one with the smallest current times width is
 * sized, and `near` takes another one.
 */
export type SizeQuery = SizeOptions & Readonly<Record<string, unknown>>;

interface SizeOptions {
  readonly table: DeviceTable;
  readonly L: number;
  /** The gate voltage of the transistor to take where several have both values: the one nearest to it is sized. */
  readonly near?: number;
  /** The quantity that gives the transistor its width, where the query states another one in its place to read an
   *  operating point alone. Of several transistors, the one with the smallest current times width at one value of this
   *  quantity is then taken. */
  readonly widthFrom?: string;
  /** Another number for one small-signal property of the sized device, with the operating point, the
   *  width and every other property held: each reported quantity that reads it moves with it, and
   *  nothing else does (see sizeDevice). It shows how the formulas of a sheet read the property, and
   *  is never a model of hardware. A property that the table has no column for is not changed. */
  readonly property?: { readonly key: string; readonly value: number };
  /** The drain and the source are at one voltage, so the device carries no current, whatever the table
   *  holds there. Two quantities that need no current set it, such as its gate voltage and its gds. A
   *  quantity that only a current gives, such as gm/ID, is then not in the result. */
  readonly isAtRest?: boolean;
  /** The channel has its source at the drain of the drawing. The query and the result are those of the channel, and
   *  each quantity of one end, such as `cgd`, is that of the end which the drawing calls so. Nothing says which end
   *  a pass-through column belongs to, so it is not in the result. */
  readonly isExchanged?: boolean;
}
const OPTIONS: ReadonlySet<string> = new Set<keyof SizeOptions>([
  'table',
  'L',
  'near',
  'widthFrom',
  'property',
  'isAtRest',
  'isExchanged',
]);

/** A solved operating point with the sized width and feasibility against the slice ceiling. */
export interface SizeResult {
  gm: number;
  gm_id: number;
  id: number;
  W: number;
  vgs: number;
  /** The gate voltage of each other transistor that has the two stated values, the smaller current times width first. */
  others: readonly number[];
  /** Without a current, how fast gds grows with the gate voltage, as a part of itself [1/V]. gm/ID comes to this value
   *  as V_DS falls to 0 V. Absent with a current, and for a table without a gds. */
  gdsPerVolt?: number;
  feasible: boolean;
  /** The lowest and the highest gm/ID that the table gives at this length (gmIdRange). */
  floor: number;
  ceiling: number;
  /**
   * Every base + derived quantity at the operating point, describing the SIZED device:
   * per-width quantities (id, gm, gds, caps, current-noise PSDs, w) are rescaled from
   * the characterization width w0 to the sized W (parallel-composition model), and the
   * derived layer is re-evaluated from those scaled bases — so author math like
   * gm/(gds + gds_load) or ft = gm/(2π·cgg) reads the device that was actually sized,
   * not the characterization-width artifact. `w0` records the characterization width;
   * quantities from unknown pass-through columns are NOT rescaled (their width law is
   * unknowable) and remain at w0.
   */
  quantities: Record<string, number>;
  /** What the derived quantities were calculated from: the base quantities that the table gives at the
   *  point, rescaled to W, and the numbers of its header. The bound gm/ID, gm and ID stand in `quantities`
   *  and not here, so the two can differ in the fourth digit. */
  bases: Readonly<Record<string, number>>;
  /** The keys of `quantities` read from pass-through columns (see isPassthroughKey), each under the
   *  name it is read by (passthroughName: `table__k` for a column called `k`). */
  passthrough: string[];
  /**
   * Human-readable engineering notes for this sizing (e.g. a requested L that fell
   * off the table's L hull and was clamped, or a quantity read by a fallback form — the
   * sentence for each entry of `fallbacks`). Empty when nothing needs flagging.
   */
  warnings: string[];
  /**
   * The derived quantities this table computes by a fallback rather than their definition (a
   * γ-model noise figure without a `gmb` column, γ without `sth`): the quantity, the missing
   * column, the form used and what it costs — and the identity fields the table's file did not
   * declare: the corner it is read as, the 27 °C its kT was taken at (see tableFallbacks). A
   * fact about the table, decided once for it, so it applies to every sized point; its sentences
   * are also in `warnings`. Empty when every quantity is read by its definition and the corner
   * and temperature were declared.
   */
  fallbacks: FallbackNote[];
  /** What the table owes to each reader of some figures (see readerNotes). A note about a figure of
   *  the sizer's readout is also in `warnings`. A design sheet leaves it out there and says it where
   *  a part of the sheet reads such a figure. */
  readerNotes: ReaderNote[];
  /** The readout figures (SIZER_READOUT) this table cannot compute, each as the sentence that says
   *  which column it needs. They are also in `warnings`; a caller that does not show the readout
   *  (a design sheet) leaves them out, as it does the fallback notes. */
  unavailable: string[];
  /** The sentence that says that the device is too narrow to be drawn, where it is. It is also in
   *  `warnings`. A design sheet leaves it out there, because its own check says it. */
  tooNarrow?: string;
  /** The sentence that says that the device is narrower than one finger of the table, where it is and
   *  can still be drawn. It is also in `warnings`. */
  partFinger?: string;
  /** The sentence that says that gm/ID hardly sets the width, where the device is sized from it and that is so. It
   *  is also in `warnings`. */
  steep?: string;
  /**
   * The coordinates this sizing was asked for and the table does not hold: `l` (the length), `vgs`
   * (a gate voltage supplied rather than solved), each as one record of what was asked and what
   * the table holds (`device` left empty for the caller to name). Each was read at the nearest
   * characterized value instead and has a note in `warnings`. Empty when the operating point was
   * read where it was asked for. A caller that must not report a number taken somewhere else as an
   * answer reads this field: the sheet engine does not size such a device at all.
   */
  outside: OutsideTable[];
  /** The end of the table's vgs sweep that the device is too close to for `dgm` and `d2gm`, which are
   *  NaN there. Present only on a device without one of them. */
  slopeEnd?: SlopeEnd;
}

/** The two quantities that a query states. Refused in words that a script can act on, where they are not two values that
 *  fix one width. A NaN fails here by name, and so does a value that is not positive: the tables hold magnitudes. */
function statedOf(q: SizeQuery): readonly Stated[] {
  const stated = Object.entries(q).filter(([k, v]) => !OPTIONS.has(k) && v !== undefined);
  const names = stated.map(([k]) => k);
  const refuse = (why: string): never => {
    throw new Error(`sizeDevice: ${why} (${stated.map(([k, v]) => `${k}=${v}`).join(', ')})`);
  };
  const unknown = names.find((k) => widthPower(k) === undefined);
  if (unknown !== undefined) refuse(`"${unknown}" is no quantity that sets a transistor`);
  if (names.length !== 2)
    refuse(`state EXACTLY two quantities of the transistor; got ${names.length}`);
  if (!givesWidth(names)) refuse(`${names.join(' and ')} do not depend on W; state one that does`);
  const fixed = names.find((k) => AXIS_KEYS.has(k) && k !== 'vgs');
  if (fixed !== undefined) refuse(`the table is taken at one ${fixed}; choose it with fixTable`);
  for (const [k, v] of stated) {
    if (!Number.isFinite(v)) refuse(`${k} must be a finite number`);
    // A swept axis keeps its sign, and vgs = 0 is a point of the table like any other.
    if (k !== 'vgs' && (isPositive(k) ? !((v as number) > 0) : v === 0))
      throw new SizingQuantityError(k, v as number, true);
  }
  return stated as [string, number][];
}

/**
 * The gate voltage that a stated `vgs` is read at. One beyond the table is read at the nearest end of the table, and a
 * warning says so, as for a length beyond it.
 */
function heldGateVoltage(
  table: DeviceTable,
  vgs: number,
  warnings: string[],
  outside: OutsideTable[],
): number {
  const { values } = operatingPointAxis(table.grid, 'sizeDevice', 'read a transistor at its vgs');
  const [lo, hi] = [values[0], values[values.length - 1]];
  const used = Math.min(Math.max(vgs, lo), hi);
  if (offHull(values, vgs)) {
    outside.push({ device: '', quantity: 'vgs', asked: vgs, held: [lo, hi] });
    warnings.push(
      `vgs = ${formatQuantity(vgs, 'V')} is outside the table, which holds vgs from ` +
        `${formatQuantity(lo, 'V')} to ${formatQuantity(hi, 'V')}. The operating point is read at ` +
        `vgs = ${formatQuantity(used, 'V')}.`,
    );
  }
  return used;
}

/** How much a step away from the finger width counts, against copies that differ in width: 10 % more
 *  or fewer copies than the finger width asks for counts as much as copies that differ by 0.5 %. */
const OFF_TABLE = 0.05;

/**
 * The number of parallel copies that realize each sized width of a group of matched transistors, from
 * a table with fingers of `Wf`. A table scales its values by width as such copies do. A single
 * wide device does not: on sky130 one 10 µm finger carries up to 1.8 times the current that the 1 µm
 * table predicts. So each copy is one finger of a width near `Wf`. The current of a copy depends on
 * its width, and two transistors carry currents in the ratio of their widths only where their copies
 * are equally wide. So the group shares one width of copy as nearly as its widths allow.
 *
 * The narrowest transistor tries the numbers of copies near W/Wf, and each other one takes the
 * number that brings its copies nearest. The least sum of two parts decides: how far the copies
 * differ in width, and how far the number is from W/Wf (OFF_TABLE). For one transistor, this is W/Wf
 * rounded to the nearest whole number, and at least 1.
 *
 * `smallest` is the smallest width that the process draws (TableMeta.minWidth), where it is known.
 * There are then never so many copies that each one is narrower than it, so a width at or above it
 * can always be drawn. Rounding alone never costs a copy.
 */
export function widthCopies(widths: readonly number[], Wf: number, smallest?: number): number[] {
  const most = (W: number): number =>
    smallest === undefined
      ? Infinity
      : Math.max(1, Math.floor((W / smallest) * (1 + MARGIN_SNAP_REL)));
  const narrowest = Math.min(...widths);
  const ideal = narrowest / Wf;
  const offTable = (m: number): number => (OFF_TABLE * Math.abs(m - ideal)) / Math.max(1, ideal);
  const share = (m: number): { copies: number[]; cost: number } => {
    const copies = widths.map((W) =>
      Math.min(most(W), Math.max(1, Math.round(W / (narrowest / m)))),
    );
    const each = widths.map((W, i) => W / copies[i]);
    return { copies, cost: Math.max(...each) / Math.min(...each) - 1 + offTable(m) };
  };
  // A number further from W/Wf than `reach` costs more than the nearest one does, so it cannot win.
  const nearest = Math.min(most(narrowest), Math.max(1, Math.round(ideal)));
  const reach = (share(nearest).cost * Math.max(1, ideal)) / OFF_TABLE;
  const first = Math.max(1, Math.floor(ideal - reach));
  const last = Math.min(most(narrowest), Math.ceil(ideal + reach));
  let best = { copies: widths.map(() => 1), cost: Infinity };
  for (let i = 0; i <= last - first; i++) {
    const next = share(first + i);
    if (next.cost <= best.cost) best = next;
  }
  return best.copies;
}

/** The figures a sizing's readout shows beside the operating point, besides the bound ones. */
export const SIZER_READOUT = ['ft', 'gm_gds'] as const;

/** The most that W may change [%] for 1 % in gm/ID before a device sized from gm/ID says so. */
const STEEPEST_WIDTH = 15;

/** What a device sized from its gm/ID says where gm/ID hardly sets W, as deep in weak inversion.
 *  `point` is its operating point at any width: the slope of the current density against gm/ID, on
 *  logarithms, follows from the slope of gm along vgs. With `hasOthers`, the result names the other widths that fit. */
function steepNote(
  gmId: number,
  { gm, id, dgm }: Record<string, number>,
  hasOthers: boolean,
): string | undefined {
  const inverse = 1 - (dgm * id) / gm ** 2;
  const at = `At gm/ID ${Number(gmId.toPrecision(3))}`;
  const fix = 'Set W and ID instead.';
  // gm/ID turns back here, so there is no slope to tell.
  if (inverse <= 0) return hasOthers ? undefined : `${at}, several widths fit. ${fix}`;
  const percent = 1 / inverse;
  return percent > STEEPEST_WIDTH
    ? `${at}, 1${UNIT_SPACE}% more gm/ID makes W ` +
        `${Number(percent.toPrecision(2))}${UNIT_SPACE}% larger. ${fix}`
    : undefined;
}

/** What sizeDevice calculates from other quantities and does not read from the table, where it is given the
 *  quantities `stated`: an equation for each. With `isExchanged`, the current flows against the drawing, so it is
 *  negative while gm and gm/ID stay positive. */
export function sizingEquations(
  stated: readonly string[],
  isExchanged = false,
): ReadonlyMap<string, string> {
  const id = isExchanged ? 'abs(id)' : 'id';
  const given = (k: string): boolean => stated.includes(k);
  const isByCurrent = given('id') || given('gm');
  const all: readonly [string, string | false][] = [
    ['W', isByCurrent && 'id/id_w'],
    ['id', given('gm') ? `${isExchanged ? '-' : ''}gm/gm_id` : 'W*id_w'],
    ['gm', `gm_id*${id}`],
    ['gm_id', given('gm') && given('id') && `gm/${id}`],
    ['id_w', given('W') && given('id') && 'id/W'],
  ];
  return new Map(all.flatMap(([k, by]) => (by && !given(k) ? [[k, by] as const] : [])));
}

/**
 * Size a transistor of length L from two of its quantities (see SizeQuery). The table gives the gate voltage at which a
 * transistor has both values. It is read there once, and every quantity is scaled from the width of the table to the
 * width that the stated values ask for.
 */
export function sizeDevice(q: SizeQuery): SizeResult {
  const stated = statedOf(q);
  const given = new Map(stated);
  const L = q.L;

  // The characterization width — every binding path sizes width against it.
  const Wchar = q.table.meta.W;
  if (Wchar === undefined || !(Wchar > 0)) {
    // A `# W:` header that is present but unreadable is kept in `extra` as written (see parse):
    // the refusal says that, rather than that the width was never given.
    const written = unreadHeader(q.table.meta, 'W');
    throw new Error(
      written
        ? `sizeDevice: the table's # ${written[0]}: header reads "${written[1]}", which could not be read as a number in metres (write 1e-6, not 1u), so the characterization width it sizes W against is unknown`
        : widthHeaderText(Wchar),
    );
  }
  // A polarity header that is present but unreadable leaves open whether the value columns are a
  // signed p-channel export or magnitudes. Reading them as magnitudes would be a guess, so no
  // device is sized from the table until the header says n or p.
  const polarityWritten = q.table.meta.polarity
    ? undefined
    : unreadHeader(q.table.meta, 'polarity');
  if (polarityWritten)
    throw new Error(
      `sizeDevice: the table's # ${polarityWritten[0]}: header reads "${polarityWritten[1]}", which could not be read as a channel type, so whether its value columns are a signed p-channel export or magnitudes is unknown — write n or p`,
    );

  // Surface — never silently substitute — a length the table cannot represent: the
  // read clamps an off-hull L to the nearest characterized node, so the
  // sizing then runs at a different L than requested. This is a warned clamp, NOT an
  // infeasibility (unlike a gm/ID past the ceiling, which the inverse lookup throws on).
  const warnings: string[] = [];
  const outside: OutsideTable[] = [];
  const lengths = q.table.grid.axes.find((a) => a.name === 'l')?.values;
  if (lengths && lengths.length > 0) {
    const lLo = lengths[0];
    const lHi = lengths[lengths.length - 1];
    if (offHull(lengths, L)) {
      outside.push({ device: '', quantity: 'l', asked: L, held: [lLo, lHi] });
      warnings.push(
        `L = ${formatQuantity(L, 'm')} is outside the table, which holds lengths from ` +
          `${formatQuantity(lLo, 'm')} to ${formatQuantity(lHi, 'm')}. The device is sized at ` +
          `L = ${formatQuantity(L < lLo ? lLo : lHi, 'm')}.`,
      );
    }
  }

  // The point holds the stored columns alone: every derived quantity is evaluated below, at the sized width.
  const keys = storedKeys(q.table);
  // Without a current, only what the channel has without one sets the transistor, such as its gds.
  const isAtRest = !!q.isAtRest && ![...given.keys()].some(needsCurrent);
  const typedVgs = given.get('vgs');
  const { near } = q;
  const found =
    typedVgs !== undefined
      ? [heldGateVoltage(q.table, typedVgs, warnings, outside)]
      : gateVoltages(q.table, L, stated, q.widthFrom);
  const gate =
    near === undefined
      ? found[0]
      : found.reduce((a, v) => (Math.abs(v - near) < Math.abs(a - near) ? v : a));
  const others = found.filter((v) => v !== gate);
  const point = lookup(q.table, { l: L, vgs: gate }, keys).values;
  if (isAtRest) for (const key of ZERO_AT_REST_KEYS) if (key in point) point[key] = 0;
  // gm, gm/ID and ID agree exactly, and so does each of them that is stated. gm and ID each run straight between the
  // points of the read, so their ratio is a hair off the gm/ID that the gate voltage was found from.
  const gmStated = given.get('gm');
  const gm_id =
    given.get('gm_id') ??
    (gmStated !== undefined && given.has('id') ? gmStated / given.get('id')! : point.gm / point.id);
  const byWidth = givesWidth([...given.keys()])!;
  /** How many of the table's transistors in parallel make the sized one, from the quantity that gives the width. */
  const copies = (): number => {
    const at = lookup(q.table, { l: L, vgs: gate }, [byWidth]).values[byWidth];
    return (given.get(byWidth)! / at) ** (1 / widthPower(byWidth)!);
  };
  const isByCurrent = byWidth === 'id' || byWidth === 'gm';
  const typedW = given.get('W') ?? (isByCurrent ? undefined : copies() * Wchar);
  const id =
    given.get('id') ??
    (gmStated !== undefined ? gmStated / gm_id : (point.id / Wchar) * (typedW as number));
  const W = typedW ?? (id / point.id) * Wchar;
  const gm = isAtRest ? 0 : (gmStated ?? gm_id * id);
  // Plausibility gate on the DERIVED quantities (checkBindPair covered the supplied
  // pair): a sign-inconsistent pair, or a degenerate operating point (vanishing
  // current density sizing W to ±Infinity), must fail here by name — letting it
  // through would report a negative/infinite "design" that downstream feasibility
  // checks cannot catch (check inequalities flip sign along with the values). At rest, only the width is
  // a size, and a current of zero is right.
  for (const [k, v] of [
    ...(isAtRest
      ? []
      : ([
          ['gm', gm],
          ['gm_id', gm_id],
          ['id', id],
        ] as const)),
    ['W', W],
  ] as const) {
    if (!Number.isFinite(v) || !(v > 0)) {
      throw new SizingQuantityError(k, v);
    }
  }

  const [floor, ceiling] = isAtRest ? [NaN, NaN] : gmIdRange(q.table, L);
  // At the ceiling itself, the rounding of the read can take gm/ID just past it.
  const feasible = isAtRest || gm_id <= ceiling * (1 + 1e-12);
  const vgs = point.vgs;
  // One that is set by its gm/ID, also as a V* or as a gm and an ID, is told where that sets it badly.
  const isByGmId =
    given.has('gm_id') || given.has('vstar') || (gmStated !== undefined && given.has('id'));
  const past = isByGmId ? pastTurnNote(q.table, L, vgs, gm_id) : undefined;
  const steep =
    !past && isByGmId && !given.has('W') ? steepNote(gm_id, point, others.length > 0) : undefined;
  const note = past ?? steep;
  if (note) warnings.push(note);
  const id_w = point.id / Wchar; // current per unit width [A/m], width-invariant

  // Rescale the operating point from the characterization width to the sized width
  // (parallel-composition model: the sized device is k = W/w0 unit devices in
  // parallel), then re-evaluate the derived layer from the scaled bases — each derived
  // quantity from its single namespace definition, so ratios (av0, ft, vstar) stay
  // invariant and width-law quantities (ro ∝ 1/W, input-referred noise ∝ 1/W) come out
  // right without any per-key case analysis here.
  //
  // A stored BASE column is kept even where the namespace also defines it (a `gamma` column beside
  // the γ the definition would read from `sth`): it is scaled or kept as read like every base
  // column, rather than re-derived from inputs the table may not have. A stored column of any other
  // derived name (an export's own `ro`, `vnth`) never reached the point — the lookup interpolates
  // base columns only — so it is re-derived at the sized width like the rest.
  // A pass-through column is the exception: its width law is unknowable, so it is reported as
  // read, at w0, and kept out of the scope the derived layer is re-evaluated in — for the same
  // reason lookup keeps it out of its own (a column named like a constant would shadow it).
  const k = W / Wchar;
  const own: Record<string, number> = {};
  const passthrough: Record<string, number> = {};
  for (const [key, val] of Object.entries(point)) {
    if (!isPassthroughKey(key)) own[key] = PER_WIDTH_KEYS.has(key) ? val * k : val;
    else if (!q.isExchanged) passthrough[key] = val;
  }
  const bases = q.isExchanged ? withEndsExchanged(own) : own;
  const fromTable = new Set(Object.keys(bases));
  const stored = (key: string): boolean => BASE_KEYS.has(key) && fromTable.has(key);
  // The meta layer lookup used but did not report: T/UT (temperature) and — when the
  // table has no w column — the width itself, which must reflect the SIZED device.
  for (const [key, val] of Object.entries(metaScalars(q.table.meta))) {
    if (!Object.prototype.hasOwnProperty.call(bases, key)) {
      bases[key] = PER_WIDTH_KEYS.has(key) ? val * k : val;
    }
  }
  // A point scope, so a definition reading another derived name (the γ-model keys read `gamma`)
  // reads it re-derived from the same scaled bases, each by the form this table reads it by.
  // Pass-through columns stay out of that scope.
  const scaledScope = pointScope(bases);
  // The header of the slope is read as the quantity `ef`, and is not reported beside it.
  const { EF: _header, ...reported } = bases;
  const quantities: Record<string, number> = { ...reported, ...passthrough };
  // Which derived quantities this point reports is decided without evaluating any: the names
  // `bases` holds are the ones a forward lookup reads (see reportsDerived).
  const has = (n: string): boolean => Object.prototype.hasOwnProperty.call(bases, n);
  for (const key of DERIVED_FORMS.keys()) {
    if (!reportsDerived(key, has)) continue; // not computable on this table
    if (stored(key)) continue; // kept as read, above
    quantities[key] = scaledScope.resolve(key) as number;
  }
  // The slope of the flicker noise is a value of every device: a table that states none is read at
  // the stand-in, which its note says where something reads it.
  quantities.ef ??= scaledScope.resolve('ef') as number;
  // Which of those forms are not the definition is one fact about the table, said on every sizing
  // — and so is a temperature the table did not declare, which kT was taken at.
  const fallbacks = tableFallbacks(q.table);
  warnings.push(...fallbacks.map(fallbackMessage));
  // The readout shows fT, and its noise over a band reads the corner fco. The size can follow from a noted figure too.
  const notes = readerNotes(q.table);
  const shown = ['ft', 'fco'].filter((key) => quantities[key] !== undefined);
  for (const { about, note } of notes)
    if ([...shown, ...given.keys()].some((key) => readsNoted(about, key))) warnings.push(note);
  // A figure the readout shows that the table cannot compute is said, in the words the app shows
  // beside it, never left as an empty value.
  const unavailable: string[] = [];
  for (const key of SIZER_READOUT) {
    if (quantities[key] !== undefined) continue;
    const a = availabilityOf(q.table, key);
    const why = a && unavailableText(a);
    if (why) unavailable.push(why);
  }
  warnings.push(...unavailable);
  // A width on the limit can be drawn, so rounding alone never makes one too narrow.
  const { minWidth } = q.table.meta;
  const tooNarrow =
    minWidth !== undefined && W < minWidth * (1 - MARGIN_SNAP_REL)
      ? `W of ${formatQuantity(W, 'm')} is below the smallest width of the table, ` +
        `${formatQuantity(minWidth, 'm')}.`
      : undefined;
  if (tooNarrow) warnings.push(tooNarrow);
  const finger = fingerWidthOf(q.table);
  // One that can't be drawn is told so, and no more.
  const partFinger =
    !tooNarrow && finger !== undefined && W < finger * (1 - MARGIN_SNAP_REL)
      ? `W of ${formatQuantity(W, 'm')} is less than one finger of the table, ` +
        `${formatQuantity(finger, 'm')}, so the table describes a wider transistor.`
      : undefined;
  if (partFinger) warnings.push(partFinger);
  // The stated values win over those read at the point. A curve that is read back at its own crossing differs by up to
  // 0.05 %, because it runs straight between points where its columns do. That is far inside the resolution of the data
  // and far outside the margin of a check, so a requirement on a stated value would fail against itself.
  //
  // A stated `vgs` is the exception: it is the coordinate that the point was read at, and one beyond the table was read
  // at the end of the table. `w0` is the width of the table, for a column that is not rescaled.
  Object.assign(quantities, {
    id_w,
    gm,
    gm_id,
    id,
    W,
    w0: Wchar,
    ...Object.fromEntries(stated.filter(([k]) => !AXIS_KEYS.has(k))),
  });

  // A changed property moves every quantity read from it by the ratio of the derived layer
  // evaluated twice from the same scaled bases, with and without the change. It is applied after
  // the bound targets are restored, so a restored gm, gm/ID or selector moves by that exact ratio.
  // A change before that would be hidden by the restored value. A restored number differs from its base
  // by the error of the inversion, so the base takes the ratio of the new number to the reported one.
  if (q.property && has(q.property.key)) {
    const { key, value } = q.property;
    const base = quantities[key] === 0 ? value : (bases[key] * value) / quantities[key];
    const movedScope = pointScope({ ...bases, [key]: base });
    for (const name of DERIVED_FORMS.keys()) {
      if (!reportsDerived(name, has) || stored(name)) continue;
      const before = scaledScope.resolve(name) as number;
      const after = movedScope.resolve(name) as number;
      if (before !== 0 && Number.isFinite(before)) quantities[name] *= after / before;
      else quantities[name] = after;
    }
    quantities[key] = value;
  }
  if (isAtRest)
    for (const [key, v] of Object.entries(quantities))
      if (!Number.isFinite(v)) delete quantities[key];
  const gdsPerVolt = isAtRest && 'gds' in point ? growthOfGds(q.table, L, vgs) : undefined;
  const slopeEnd = [...SLOPES_OF_GM.keys()].some((key) => Number.isNaN(point[key]))
    ? slopeEndAt(q.table.grid, vgs)
    : undefined;

  return {
    gm,
    gm_id,
    id,
    W,
    vgs,
    others,
    ...(gdsPerVolt === undefined ? {} : { gdsPerVolt }),
    feasible,
    floor,
    ceiling,
    quantities,
    bases,
    passthrough: Object.keys(passthrough),
    warnings,
    unavailable,
    ...(tooNarrow ? { tooNarrow } : {}),
    ...(partFinger ? { partFinger } : {}),
    ...(steep ? { steep } : {}),
    fallbacks,
    readerNotes: notes,
    outside,
    ...(slopeEnd ? { slopeEnd } : {}),
  };
}

/** How fast the gds of a table grows with the gate voltage, as a part of itself [1/V] (SizeResult.gdsPerVolt). */
function growthOfGds(table: DeviceTable, l: number, vgs: number): number {
  const [a, b] = [-1e-3, 1e-3].map(
    (by) => lookup(table, { l, vgs: vgs + by }, ['gds', 'vgs']).values,
  );
  return Math.log(b.gds / a.gds) / (b.vgs - a.vgs);
}

/**
 * The characterized lengths at which this bind actually sizes — the answer to the question a
 * failed spec-first bind raises: "out of reach at this L, so where does it work?" That is how
 * the methodology picks L in the first place.
 *
 * It re-runs the WHOLE sizing at each length, not just the inversion, so it cannot advise a
 * length that then fails: a slice can invert cleanly and still be rejected downstream — one
 * id==0 sample leaves fT monotone while sending gm/ID to infinity, which the plausibility
 * gate refuses. Lengths come back in axis order; empty when none work or there is no L axis.
 */
export function sizeableLengths(q: SizeQuery): number[] {
  const lAxis = q.table.grid.axes.find((a) => a.name === 'l');
  if (!lAxis) return [];
  const out: number[] = [];
  for (const L of lAxis.values) {
    try {
      sizeDevice({ ...q, L });
      out.push(L);
    } catch {
      // not sizeable at this length — precisely the question being asked
    }
  }
  return out;
}

/**
 * Input-referred channel thermal-noise density √(4kTγ·(gm + gmb))/gm [V/√Hz] at the device's
 * actual transconductance. Noise is width-dependent (gm and gmb ∝ W), so a sized device must
 * pass its SIZED gm and gmb — the characterization-width values would be wrong. Pass the
 * operating point's own γ (`quantities.gamma` of a sizing): it is the table's thermal noise
 * read back where the table carries `sth` (or its own `gamma` column), and absent where it
 * carries neither, so omitted it falls to GAMMA_DEFAULT (see noiseSource). Pass the
 * table's characterization temperature `tempC` (meta.temp, °C) so kT tracks the
 * data; omitted, T falls through to the engine's 27 °C default. Omit `gmb` only where the
 * table has none: the density is then vnth_m's declared fallback without the body-effect term,
 * and the sizing's `fallbacks` (or tableFallbacks of the table) is what says so — as it says
 * when the table declared no temperature and `tempC` is the 27 °C default.
 *
 * The formula itself lives only in namespace.ts (vnth_m, and its fallback); here we just bind
 * gm, gmb, γ and the temperature and evaluate it by name, so the form follows what was bound.
 * k falls through resolve() to the engine's constant scope; bound names shadow constants so
 * explicit values win.
 */
export function thermalNoise(gm: number, gamma?: number, tempC?: number, gmb?: number): number {
  const scope = pointScope({
    ...thermalScalars(tempC),
    gm,
    gamma: gamma ?? CONSTANTS.gamma,
    ...(gmb !== undefined ? { gmb } : {}),
  });
  // vnth_m over scalar gm, gmb, γ reduces to a scalar; the engine's Value admits an array,
  // which this scalar-only scope never produces, so read it back as a number.
  return scope.resolve('vnth_m') as number;
}

/**
 * Total input-referred noise (RMS, [V]) integrated over the band [fLo, fHi], from a
 * white thermal floor plus a flicker tail that falls as 1/f^ef. Flicker is parameterized
 * by its corner `fc` — the frequency where flicker equals thermal — and its slope `ef`, so
 * S(f) = Sth·(1 + (fc/f)^ef). Then
 *   ∫ S df = Sth·[(fHi − fLo) + fc^ef·(fHi^(1−ef) − fLo^(1−ef))/(1−ef)],
 * whose last term is fc·ln(fHi/fLo) at a slope of 1. It is evaluated in the form that stays
 * exact near that slope, where the quotient is 0/0.
 * `sth` is the thermal PSD [V²/Hz] (= thermalNoise(gm)²). The corner is a process/bias
 * quantity supplied by the user (or table metadata); it is width-INDEPENDENT because
 * both Sth and the flicker PSD scale as 1/W. Requires sth ≥ 0, fc ≥ 0, ef > 0 and
 * 0 < fLo < fHi — violated preconditions throw rather than silently returning
 * NaN/Infinity (fLo = 0 would make the flicker integral diverge).
 */
export function integratedNoise(
  sth: number,
  fc: number,
  fLo: number,
  fHi: number,
  ef: number,
): number {
  if (!(sth >= 0)) throw new Error(`integratedNoise: sth must be >= 0, got ${sth}`);
  if (!(fc >= 0)) throw new Error(`integratedNoise: fc must be >= 0, got ${fc}`);
  if (!(ef > 0) || !Number.isFinite(ef))
    throw new Error(`integratedNoise: ef must be finite and > 0, got ${ef}`);
  if (!(fLo > 0) || !(fHi > fLo) || !Number.isFinite(fLo) || !Number.isFinite(fHi)) {
    throw new Error(`integratedNoise: require 0 < fLo < fHi (finite), got fLo=${fLo}, fHi=${fHi}`);
  }
  const span = Math.log(fHi / fLo);
  const z = (1 - ef) * span;
  const tail =
    fc === 0 ? 0 : fc * (fc / fLo) ** (ef - 1) * span * (z === 0 ? 1 : Math.expm1(z) / z);
  return Math.sqrt(sth * (fHi - fLo + tail));
}

/** Pelgrom matching coefficients (SI): A_Vth in V·m, A_β dimensionless·m. Both are defined for the
 *  DIFFERENCE between the two devices of a matched pair: σ(ΔVth) = A_Vth/√(W·L). */
export interface MismatchCoeffs {
  avth: number;
  abeta: number;
}

/** Random-mismatch budget for a sized device, evaluated at its operating point. */
export interface MismatchResult {
  sigmaVth: number; // σ(Vth) of one device [V] — the area-set threshold spread
  sigmaBeta: number; // σ(β)/β of one device [1] — current-factor spread
  sigmaVos: number; // σ(Vos) of a matched pair, input-referred [V]
  sigmaIrel: number; // σ(ΔI/I) of ONE device at fixed VGS [1]; a mirror PAIR is √2 larger
}

/**
 * Pelgrom random-mismatch budget. σ scales as 1/√(W·L) — bigger area averages out
 * more grains — so the sized geometry sets matching, NOT the gm/ID bias. The coefficients
 * describe a pair, and its two devices spread independently, so one device carries 1/√2 of
 * the pair's spread: σ(Vth) = A_Vth/√(2·W·L), and the same for β. gm/ID
 * couples the two: it refers the β-spread to the input as ΔI/gm = (Δβ/β)/(gm/ID)
 * — exact at any inversion level, not a square-law approximation — and amplifies
 * the Vth-spread into current spread. So:
 *   σ(Vos,pair) = √2 · √( σ(Vth)² + (σ(β)/β/(gm/ID))² )   — input offset of a pair
 *   σ(I)/I      = √( (gm/ID · σ(Vth))² + (σ(β)/β)² )       — current spread of one device
 * High gm/ID (low Vov) shrinks the offset's β term but grows current spread: the
 * matching-vs-bias trade the methodology makes visible. Pure; no table needed.
 * Requires W > 0, L > 0, gm_id > 0, and non-negative coefficients — violated
 * preconditions throw rather than silently returning NaN/Infinity σ.
 */
export function mismatch(W: number, L: number, gm_id: number, c: MismatchCoeffs): MismatchResult {
  if (!(W > 0) || !(L > 0))
    throw new Error(`mismatch: require W > 0 and L > 0, got W=${W}, L=${L}`);
  if (!(gm_id > 0)) throw new Error(`mismatch: require gm_id > 0, got ${gm_id}`);
  if (!(c.avth >= 0) || !(c.abeta >= 0)) {
    throw new Error(`mismatch: coefficients must be >= 0, got avth=${c.avth}, abeta=${c.abeta}`);
  }
  const rtArea = Math.sqrt(2 * W * L); // one device of the pair
  const sigmaVth = c.avth / rtArea;
  const sigmaBeta = c.abeta / rtArea;
  return {
    sigmaVth,
    sigmaBeta,
    sigmaVos: Math.SQRT2 * Math.hypot(sigmaVth, sigmaBeta / gm_id),
    sigmaIrel: Math.hypot(gm_id * sigmaVth, sigmaBeta),
  };
}

// ── Author-callable oracles ───────────────────────────────────────────────────
// The noise/mismatch closed-forms above are the single trusted home of those
// formulas; registering them as expression functions lets sheet authors CALL them
// (noise_rms, pelgrom_vos, pelgrom_irel) instead of re-typing Pelgrom or the band
// integral per sheet — re-typed copies drift, calls cannot. Names are prefixed by
// domain so they cannot shadow plausible equation/param names.
registerExprFunction(
  'noise_rms',
  5,
  integratedNoise,
  { args: [undefined, 'Hz', 'Hz', 'Hz', '1'], result: 'sqrt(arg1*Hz)' },
  'The fifth is the slope of the flicker noise, which is ef of the transistor',
);
registerExprFunction(
  'pelgrom_vos',
  5,
  (avt, abeta, W, L, gm_id) => mismatch(W, L, gm_id, { avth: avt, abeta }).sigmaVos,
  { args: ['V*m', 'm', 'm', 'm', '1/V'], result: 'V' },
);
registerExprFunction(
  'pelgrom_irel',
  5,
  (avt, abeta, W, L, gm_id) => mismatch(W, L, gm_id, { avth: avt, abeta }).sigmaIrel,
  { args: ['V*m', 'm', 'm', 'm', '1/V'], result: '1' },
);
