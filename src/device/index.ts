// bind-any-2 device sizing. Given any two of {gm, gm/ID, ID, W, fT, gm/gds, A_v0, V*}
// plus a channel length L, recover the rest via gm = (gm/ID)·ID and the
// width/current-density relation, placing the operating point on the table by inverse
// lookup (of a width-invariant selector such as gm/ID or fT, or of a gm/id column at
// the density target when W is bound). The gm/ID ceiling at the L-slice gates
// feasibility. Pure, deterministic, zero DOM imports.

import {
  type DeviceTable,
  type OutsideTable,
  LookupRangeError,
  SizingQuantityError,
} from '../types';
import {
  foldNote,
  gmIdRange,
  lookup,
  lookupByGmId,
  lookupByQuantity,
  operatingPointAxis,
  reportsDerived,
  storedKeys,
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
  widthHeaderText,
  metaScalars,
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
  isPassthroughKey,
  withEndsExchanged,
} from '../namespace';
import { unreadHeader } from '../parse';

/**
 * A sizing query: a table and length L, plus EXACTLY two bound quantities.
 *
 * The two split into different jobs. An OPERATING-POINT SELECTOR (gm_id, ft, gm_gds,
 * av0, vstar, vgs) pins vgs on the L-slice by itself and says nothing about size; an
 * EXTENSIVE quantity (gm, id, W) sets the scale. A legal
 * bind is therefore one selector plus one extensive quantity — or two extensive ones,
 * which pin the point between them (gm + id fixes gm/ID; W + gm or W + id fixes a
 * current/transconductance density). Two selectors over-determine vgs and are refused.
 *
 * Binding a selector other than gm/ID is what lets a designer state the spec they
 * actually have — "fT ≥ 5 GHz", "intrinsic gain ≥ 40 dB", "this gate is on the same wire
 * as that one" — instead of hand-iterating gm/ID until the reported fT lands.
 */
export interface SizeQuery {
  table: DeviceTable;
  L: number;
  gm?: number;
  gm_id?: number;
  id?: number;
  W?: number;
  ft?: number;
  gm_gds?: number;
  av0?: number;
  vstar?: number;
  /** The gate-source voltage itself, in the table's own axis convention (signed: a
   *  signed-export PMOS vgs is negative). See OP_SELECTORS for why it is a selector. */
  vgs?: number;
  /** One small-signal property of the sized device taken `factor` times larger, with the operating
   *  point, the width and every other property held: each reported quantity that reads it moves
   *  with it, and nothing else does (see sizeDevice). For a sensitivity readout of the sheet's
   *  formulas, never a model of hardware. Absent, the sizing is unchanged. */
  perturb?: { key: string; factor: number };
  /** The drain and the source are at one voltage, so the device carries no current, whatever the table
   *  holds there. It needs its width and its gate voltage. A quantity that only a current gives, such as
   *  gm/ID, is then not in the result. */
  isAtRest?: boolean;
  /** The channel has its source at the drain of the drawing. The query and the result are those of the channel, and
   *  each quantity of one end, such as `cgd`, is that of the end which the drawing calls so. Nothing says which end
   *  a pass-through column belongs to, so it is not in the result. */
  isExchanged?: boolean;
}

/** A solved operating point with the sized width and feasibility against the slice ceiling. */
export interface SizeResult {
  gm: number;
  gm_id: number;
  id: number;
  W: number;
  vgs: number;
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
  /** The property SizeQuery.perturb moved, as asked: present only where it was applied, so a
   *  caller can tell a property the device does not hold from one that moved nothing. */
  perturbed?: { key: string; factor: number };
}

/**
 * Operating-point selectors: quantities that pin vgs on the L-slice by themselves.
 *
 * All but the last are a ratio of two per-width base quantities (gm/id, gm/(2π·cgg), gm/gds,
 * 2·id/gm), hence width-INVARIANT — which is exactly why they carry no size information and
 * must be paired with an extensive quantity. A per-width key here would silently size wrong,
 * so a property test asserts the invariance of every member.
 *
 * That invariance is NECESSARY BUT NOT SUFFICIENT — this is a curated list, not everything
 * that qualifies. `gm_cgd`, `cgd_cgg`, `gmb_gm`, `ft_eff`, `av0_ft` and `id_w` are all
 * width-invariant ratios and all deliberately absent. A member must also be monotonic in vgs
 * on real data (or the inversion fails closed, which is a poor headline feature) and be a
 * quantity designers actually state as a spec. Add one only when all three hold.
 *
 * `vgs` is the DEGENERATE member, and it meets all three:
 *  - **width-invariant.** It is a terminal voltage, not a per-width quantity at all — two
 *    devices of any widths on one gate wire share it exactly. The property test covers it
 *    with the rest.
 *  - **monotone in vgs.** It IS vgs, strictly increasing on the sweep axis by construction,
 *    so the inversion is the identity and can never fail closed on a fold.
 *  - **stated as a spec.** "These two gates are the same wire" is the most common structural
 *    statement in analog bias design — every current mirror, every cascode rail. Until now
 *    the sheets could only approximate it by typing one device's gm/ID into the other, an
 *    equality that holds only while both sit on the same table at the same bias.
 *
 * Being degenerate, it needs no inverse lookup: the operating point IS the given value, read
 * forward off the L-slice (see `atGateVoltage`). It is also the only member carried in the
 * table's own axis convention rather than as a canonicalized magnitude — see checkBindPair.
 */
export const OP_SELECTORS = ['gm_id', 'ft', 'gm_gds', 'av0', 'vstar', 'vgs'] as const;

/** Extensive quantities: these set the device's SCALE once the operating point is fixed. */
export const EXTENSIVE = ['gm', 'id', 'W'] as const;

/** The bind-any-2 quantity set — the one home for the list, shared by the sizer's own
 *  arity check and the sheet bind's eval/validate sites (same set, same error text). */
export const BINDABLE = [...OP_SELECTORS, ...EXTENSIVE] as const;

/**
 * The bind rule, in one place: EXACTLY two bound quantities, at most one of them an
 * operating-point selector. Returns null for a legal bind, else the problem in the
 * words every caller reports (sizeDevice throws it; the sheet's eval and validate
 * surface it as a sheet-transistor error), so the three can never describe it differently.
 */
export function bindProblem(supplied: readonly (typeof BINDABLE)[number][]): string | null {
  if (supplied.length !== 2) {
    return `require EXACTLY two of {${BINDABLE.join(', ')}}; got ${supplied.length}`;
  }
  const selectors = supplied.filter((k) => (OP_SELECTORS as readonly string[]).includes(k));
  if (selectors.length > 1) {
    return (
      `${selectors.join(' and ')} both set the operating point; ` +
      `supply one of them plus one of {${EXTENSIVE.join(', ')}}`
    );
  }
  return null;
}

/**
 * Check the query supplies a legal bind, each value finite and strictly positive. A
 * NaN must fail here, by name, not surface downstream as a misleading out-of-range
 * lookup error; and the tables hold magnitudes (PMOS is canonicalized on import), so
 * a negative or zero bind — e.g. an author expression like gm/(1+gm·Rs) driven past
 * its pole — is always a mistake, never a convention.
 */
function checkBindPair(q: SizeQuery): void {
  const supplied = BINDABLE.filter((k) => q[k] !== undefined);
  const problem = bindProblem(supplied);
  if (problem) {
    const shown = supplied.map((k) => `${k}=${q[k]}`).join(', ');
    throw new Error(`sizeDevice: ${problem}${shown ? ` (${shown})` : ''}`);
  }
  for (const k of supplied) {
    const v = q[k] as number;
    if (!Number.isFinite(v)) {
      throw new Error(`sizeDevice: ${k} must be a finite number, got ${v}`);
    }
    // Axis coordinates are exempt from the positivity rule; today vgs is the only bindable
    // one. Import keeps a swept axis SIGNED (a signed PMOS export sweeps vgs negative) and
    // vgs = 0 is a characterized node like any other. Every other bindable is a value column,
    // canonicalized to a magnitude, where <= 0 can only be an author error.
    if (!AXIS_KEYS.has(k) && !(v > 0)) {
      throw new SizingQuantityError(k, v, true);
    }
  }
}

/**
 * Invert a characterization-width column at a density target, reporting an out-of-reach
 * failure in the quantity the CALLER bound. The value handed to the lookup is q·w0/W, an
 * internal rescaling — surfacing it would tell a designer whose 1 nA request failed that
 * "gm 1e-11 is out of range", a number they never typed.
 */
function atDensity(
  table: DeviceTable,
  key: 'gm' | 'id',
  bound: number,
  scale: number,
  L: number,
  keys: string[],
): Record<string, number> {
  try {
    return lookupByQuantity(table, key, bound * scale, L, keys).values;
  } catch (e) {
    throw e instanceof LookupRangeError ? e.rescaled(scale) : e;
  }
}

/**
 * Place the operating point at a GIVEN gate-source voltage — the degenerate selector.
 *
 * Every other selector inverts its curve over the L-slice to find a vgs; this one is handed
 * the vgs, so the inversion is the identity and the point is a plain forward read — which is
 * why it goes straight to `lookup` rather than through `lookupByQuantity`, whose kernel would
 * build and orient a curve to invert a mapping already known to be the identity.
 *
 * The table still has to have the shape any operating point needs, so this shares
 * `operatingPointAxis` with the inverse path rather than restating the rule.
 *
 * Off the hull this CLAMPS and warns rather than throwing, which is the treatment the sizer
 * already gives an off-hull L and for the same reason: an axis coordinate has a nearest
 * characterized node to fall back to, so the honest report is "read at a different point than
 * you asked for". A selector past the data's range throws instead, because there the
 * inversion has no answer at all. The clamped value is what the caller sees as `vgs`, so the
 * report and the data agree; the requested value survives in the warning.
 */
function atGateVoltage(
  table: DeviceTable,
  vgs: number,
  L: number,
  warnings: string[],
  outside: OutsideTable[],
  keys: string[],
): Record<string, number> {
  const vgsAxis = operatingPointAxis(
    table.grid,
    'sizeDevice',
    'read the operating point at a bound vgs',
  );
  const lo = vgsAxis.values[0];
  const hi = vgsAxis.values[vgsAxis.values.length - 1];
  const used = vgs < lo ? lo : vgs > hi ? hi : vgs;
  if (offHull(vgsAxis.values, vgs)) {
    outside.push({ device: '', quantity: 'vgs', asked: vgs, held: [lo, hi] });
    warnings.push(
      `vgs = ${formatQuantity(vgs, 'V')} is outside the table, which holds vgs from ` +
        `${formatQuantity(lo, 'V')} to ${formatQuantity(hi, 'V')}. The operating point is read at ` +
        `vgs = ${formatQuantity(used, 'V')}.`,
    );
  }
  return lookup(table, { l: L, vgs: used }, keys).values;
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
 *  logarithms, follows from the slope of gm along vgs. */
function steepNote(gmId: number, { gm, id, dgm }: Record<string, number>): string | undefined {
  const inverse = 1 - (dgm * id) / gm ** 2;
  const at = `At gm/ID ${Number(gmId.toPrecision(3))}`;
  const fix = 'Set W and ID instead.';
  // gm/ID turns back here, so there is no slope to tell.
  if (inverse <= 0) return `${at}, several widths fit. ${fix}`;
  const percent = 1 / inverse;
  return percent > STEEPEST_WIDTH
    ? `${at}, 1${UNIT_SPACE}% more gm/ID makes W ` +
        `${Number(percent.toPrecision(2))}${UNIT_SPACE}% larger. ${fix}`
    : undefined;
}

/** What sizeDevice calculates from other quantities and does not read from the table, where it is given the
 *  two quantities `bound`: an equation for each. With `isExchanged`, the current flows against the drawing, so it is
 *  negative while gm and gm/ID stay positive. */
export function sizingEquations(
  bound: readonly string[],
  isExchanged = false,
): ReadonlyMap<string, string> {
  const id = isExchanged ? 'abs(id)' : 'id';
  const given = (k: string): boolean => bound.includes(k);
  const hasPoint = OP_SELECTORS.some(given);
  const all: readonly [string, string | false][] = [
    ['W', 'id/id_w'],
    ['id', given('gm') ? `${isExchanged ? '-' : ''}gm/gm_id` : 'W*id_w'],
    ['gm', `gm_id*${id}`],
    ['gm_id', !hasPoint && !given('W') && `gm/${id}`],
    ['id_w', !hasPoint && given('W') && given('id') && 'id/W'],
  ];
  return new Map(all.flatMap(([k, by]) => (by && !given(k) ? [[k, by] as const] : [])));
}

/**
 * Size a device by binding any two of {gm, gm/ID, ID, W, fT, gm/gds, A_v0, V*} at a
 * chosen length L (see SizeQuery for which pairs are legal).
 *
 * A bound SELECTOR is inverted on the L-slice to a vgs — gm/ID, or a spec-level
 * quantity like fT or intrinsic gain, or vgs itself, which needs no inversion because it
 * already IS the coordinate — and the paired extensive quantity then scales
 * the device: width from the current density W = id / (id_char/w0), or current from
 * the density at a given W. Two extensive quantities instead pin the point between
 * them: gm + ID fixes gm/ID, while W + gm / W + ID invert the matching
 * characterization column at the density target gm·w0/W / id·w0/W. Feasibility is
 * gm/ID <= the slice ceiling in every case.
 */
export function sizeDevice(q: SizeQuery): SizeResult {
  checkBindPair(q);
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

  // Resolve the bound pair to the full (gm, gm_id, id, W) + the characterization-width
  // operating point. Each path inverts exactly one monotone curve on the L-slice. The point holds
  // the stored columns alone: every derived quantity is evaluated below, at the sized width, so
  // one evaluated at w0 would only be discarded.
  const keys = storedKeys(q.table);
  let gm: number;
  let gm_id: number;
  let id: number;
  let W: number;
  let point: Record<string, number>;
  const selector = OP_SELECTORS.find((k) => q[k] !== undefined);
  const isAtRest = !!q.isAtRest && selector === 'vgs' && q.W !== undefined;
  if (selector !== undefined) {
    // One selector pins the operating point; the single extensive quantity scales it. Each
    // selector inverts its OWN curve — including V*, which could be rewritten as the gm/ID
    // it names but must not be: the failure and the reported operating point would then
    // come back in a quantity the caller never bound. vgs is the degenerate case: nothing to
    // invert, the point is read forward at the gate voltage given.
    point =
      selector === 'vgs'
        ? atGateVoltage(q.table, q.vgs as number, L, warnings, outside, keys)
        : lookupByQuantity(q.table, selector, q[selector] as number, L, keys).values;
    if (isAtRest) for (const key of ['id', 'gm', 'gmb']) if (key in point) point[key] = 0;
    // A bound gm/ID is honoured exactly: gm and id each run straight between the
    // points of the read, so their ratio does not, and reading it back would return a hair off what
    // the designer asked for — and a gm to match. Every other selector has no such closed
    // form; there the solved point IS the answer, to interpolation accuracy.
    gm_id = selector === 'gm_id' ? (q.gm_id as number) : point.gm / point.id;
    if (q.W !== undefined) {
      W = q.W;
      id = (point.id / Wchar) * W;
    } else {
      id = q.id ?? (q.gm as number) / gm_id;
      W = (id / point.id) * Wchar; // = id / (id_char/w0), the current-density sizing
    }
    gm = isAtRest ? 0 : (q.gm ?? gm_id * id);
  } else if (q.W === undefined) {
    // gm + id: the pair fixes gm/ID between them, which places the point.
    gm = q.gm as number;
    id = q.id as number;
    gm_id = gm / id;
    point = lookupByGmId(q.table, gm_id, L, keys).values;
    W = (id / point.id) * Wchar;
  } else {
    // W + gm or W + id: invert whichever characterization column was bound, at its
    // density target. The two differ only in that column.
    W = q.W;
    const key = q.id !== undefined ? 'id' : 'gm';
    point = atDensity(q.table, key, q[key] as number, Wchar / W, L, keys);
    gm_id = point.gm / point.id;
    id = q.id ?? (q.gm as number) / gm_id;
    gm = q.gm ?? gm_id * id;
  }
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
  // A device where the table gives one gm/ID at several gate voltages is said to be there, however
  // it was sized: the pair that placed it on its gm/ID is a gm/ID, a V*, or a gm and an ID.
  const byGmId = selector === 'gm_id' || selector === 'vstar' || (!selector && q.W === undefined);
  const fold = isAtRest ? undefined : foldNote(q.table, L, vgs, gm_id, byGmId);
  const steep = !fold && byGmId && q.W === undefined ? steepNote(gm_id, point) : undefined;
  const note = fold ?? steep;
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
  // The readout shows fT, and its noise over a band reads the corner fco.
  const notes = readerNotes(q.table);
  for (const { about, note } of notes)
    if (['ft', 'fco'].some((key) => quantities[key] !== undefined && readsNoted(about, key)))
      warnings.push(note);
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
  // Bound targets and sizing outputs win over anything reconstructed above; id_w is the
  // (width-invariant) current density; `w0` records the characterization width so a consumer
  // can refer an unknown pass-through column (not rescaled) by hand.
  //
  // That includes a bound SELECTOR, which is recovered by inverting a curve sampled at the
  // vgs points of the read while the point re-evaluates it from bases read separately — for a
  // ratio the two differ by up to ~0.05% between them, well inside the data's own resolution but
  // far outside the sheet engine's margin-snap tolerance. Without it, the most natural thing
  // an author writes — bind a gain spec, then require that gain — fails against its own bind.
  //
  // A bound `vgs` is the exception and must NOT be restored: it is the axis coordinate the
  // point was read AT, so there is no inversion residual to repair, and after a hull clamp
  // the requested value is a gate voltage the data never covered. Reporting it would put a
  // number in the result that disagrees with every other quantity beside it.
  Object.assign(quantities, {
    id_w,
    gm,
    gm_id,
    id,
    W,
    w0: Wchar,
    ...(selector !== undefined && !AXIS_KEYS.has(selector)
      ? { [selector]: q[selector] as number }
      : {}),
  });

  // A property taken larger moves every quantity read from it by the ratio of the derived layer
  // evaluated twice from the same scaled bases, with and without the change. It is applied after
  // the bound targets are restored, so a restored gm, gm/ID or selector moves by that exact ratio:
  // perturbing before the restore would let the restored value hide the change, and skipping the
  // restore would put its inversion residual into the difference.
  if (q.perturb && has(q.perturb.key)) {
    const { key, factor } = q.perturb;
    const movedScope = pointScope({ ...bases, [key]: bases[key] * factor });
    for (const name of DERIVED_FORMS.keys()) {
      if (!reportsDerived(name, has) || stored(name)) continue;
      const before = scaledScope.resolve(name) as number;
      const after = movedScope.resolve(name) as number;
      if (before !== 0 && Number.isFinite(before)) quantities[name] *= after / before;
      else quantities[name] = after;
    }
    quantities[key] *= factor;
  }
  if (isAtRest)
    for (const [key, v] of Object.entries(quantities))
      if (!Number.isFinite(v)) delete quantities[key];
  const perturbed = q.perturb && has(q.perturb.key) ? { ...q.perturb } : undefined;
  const slopeEnd = [...SLOPES_OF_GM.keys()].some((key) => Number.isNaN(point[key]))
    ? slopeEndAt(q.table.grid, vgs)
    : undefined;

  return {
    gm,
    gm_id,
    id,
    W,
    vgs,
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
    ...(perturbed ? { perturbed } : {}),
  };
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
