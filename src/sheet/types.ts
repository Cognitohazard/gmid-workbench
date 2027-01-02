// A design sheet: a self-contained block evaluated against ONE device's lookup tables + PDK
// constants. Flat and declarative: named scalar params, transistors that two given quantities size, named
// author-expression equations, and named comparison checks. The nodes that the parts sit on are a
// netlist of identities. Pure data; zero DOM imports.

import type { AxisGap, ConditionKey, OutsideTable, QAWarning, TableMeta } from '../types';
import type {
  DesignVerdict,
  FailsData,
  Item,
  ItemRef,
  Law,
  SampleStop,
  SheetVerdict,
  UnresolvedDevice,
  Verdict,
  WithheldOn,
} from './states';
import type { Blocker, StructureFinding } from './gate';
import type { ErrorSource, MarginError } from './tableshift';
import type { LinedSheet, OffSwitch, Place, TransistorLine } from './lines';
import {
  compileExpr,
  metaScalars,
  widthInvariant,
  widthPower,
  type FallbackNote,
  type NoiseSource,
  type ReaderNote,
} from '../derive';
import { BASE_KEYS, BASE_QUANTITIES, DERIVED_QUANTITIES, SIZING_SCALARS } from '../namespace';
import type { SlopeEnd } from '../read';
import { namesOf } from '../expr';
import { CONSTANTS } from '../constants';
import { UNIT_SPACE, formatQuantity } from '../units';

/** How a name is spelt: a param, an equation, a wire, an element. */
export const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Whether a value read from a document is an object with keys (not a list, not null). */
export const isObject = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x);

/**
 * The keys of a sheet, and of each entry of its lists, that hold text for its reader and change no
 * result. A param of a block or a node can have the name of such a key, so an object whose keys are
 * names that the designer chose must not be read with this list.
 */
export const DESCRIPTIVE_KEYS: ReadonlySet<string> = new Set([
  'title',
  'description',
  'label',
  'note',
  'justification',
  'displayUnit',
]);

/** Whether an expression parses at all — distinct from namesOf, whose empty result also describes
 *  a legal literal like "0.9". */
export function parses(expr: string): boolean {
  try {
    compileExpr(expr);
    return true;
  } catch {
    return false;
  }
}

/** Whether `name` is one of the named constants (constants.ts). */
export const isConstantName = (name: string): boolean => Object.hasOwn(CONSTANTS, name);

/** Two expressions that are equal at the value that a search finds. */
export interface Relation {
  readonly lhs: string;
  readonly rhs: string;
}

/**
 * A named scalar design input. One that is open, or that `expr` gives, has the number NaN. `min`/`max`
 * bound the GUI slider only. `role` separates what the sheet is FOR from how it gets there — 'spec'
 * params state the requirement (VDD, CL, GBW_target: an adopter changes these freely), 'choice' params
 * are the author's implementation knobs (I_tail, gm_id, L: change these to re-balance the design).
 * Untagged params render ungrouped, as before. `note` is a one-line derivation/intent annotation for
 * the designer inheriting the sheet.
 */
export interface SheetVar {
  name: string;
  value: number;
  min?: number;
  max?: number;
  unit?: string;
  role?: 'spec' | 'choice';
  note?: string;
  /** The parameter in the designer's words ("load capacitance", "gain"). The `name` stays the
   *  scripting name, which expressions read. Display only: the engine never reads it. */
  label?: string;
  /** The unit the value is shown and typed in when it is not `unit` (displayConversion): `dB`
   *  for a gain in V/V, `V/µs` for a slew rate in V/s. The engine still reads `unit`. */
  displayUnit?: string;
  /** What gives a value that is no number. */
  expr?: string;
  /** What a sheet file says in place of a value: nothing yet, or that the tool finds it. */
  open?: 'empty' | 'find';
  /** The two sides that are equal at the value that a search finds. */
  relation?: Relation;
  /** In a sized design at another condition, the value that the design has. Its search starts there. */
  inDesign?: number;
  /** For a number of a sized design, which its lines read by this name: what has this number at the design point, as
   *  expressions of the same sheet. There are several where equal numbers share the name. No result shows the name. */
  numberOf?: readonly string[];
  /**
   * Gives this choice to the search (see findLengths): the end of its range the designer prefers,
   * `min` for the shortest length and `max` for the longest. The search finds the value nearest
   * that end at which every hard requirement passes. Only a choice that is a device's length may
   * carry it. The sheet is then evaluated at `found`, and without one the value is not determined.
   */
  prefer?: 'min' | 'max';
  /**
   * The values of this choice the designer accepts, all of them. The search stays inside it; without
   * it, the lengths of the tables are the limits. `min` and `max` above are only a slider's ends on
   * a choice, and limit no search.
   */
  range?: { min?: number; max?: number };
  /** The value the search found, and the inputs it was found for (see foundFor). Written by whoever
   *  ran the search, and stale once an input changes. */
  found?: { value: number; for: string };
}

/** Whether a value lies in the range that the designer accepts for it. An end that is left out sets no
 *  limit. */
export const isInRange = (value: number, { min, max }: NonNullable<SheetVar['range']>): boolean =>
  !(value < (min ?? -Infinity) || value > (max ?? Infinity));

/** The unit of a relation's or a check's two sides: that of the first side that is a single name
 *  the sheet declares a unit for, a param or an equation. Absent where neither is. */
export function unitOfSides(
  doc: Pick<Place, 'params' | 'equations'>,
  ...sides: readonly string[]
): string | undefined {
  for (const side of sides) {
    const n = side.trim();
    const unit =
      doc.params.find((q) => q.name === n)?.unit ?? doc.equations.find((e) => e.name === n)?.unit;
    if (unit !== undefined) return unit;
  }
  return undefined;
}

/** The one end that a typed range leaves out, for a value that has no range of its own: the value, the
 *  end, and its unit. */
export interface MissingEnd {
  readonly name: string;
  readonly end: 'minimum' | 'maximum';
  readonly unit?: string;
}

/** The end that the typed range of `p` leaves out, where it states exactly one. */
export const missingEnd = ({ name, unit, min, max }: SheetVar): MissingEnd[] => {
  const [low, high] = [Number.isFinite(min), Number.isFinite(max)];
  return low === high
    ? []
    : [{ name, end: low ? 'maximum' : 'minimum', ...(unit === undefined ? {} : { unit }) }];
};

/**
 * One named author expression (an intermediate `let` or an output), calculated after what it reads:
 * params, other equations, what the blocks provide, the sized device's quantities and constants.
 * Mirrors a DerivedQuantity {key, expr, unit} — one definition, no hand-rolled formula.
 */
export interface SheetEquation {
  name: string;
  expr: string;
  unit?: string;
  /** One-line derivation/intent annotation (where the formula comes from). */
  note?: string;
}

/** The regions of operation a device may be required to stay in (see TransistorLine.region). */
export type Region = 'saturation' | 'triode';
/** The words `region` may be written as: a region, or `none` for no requirement. */
export const REGIONS: ReadonlySet<string> = new Set<Region | 'none'>([
  'saturation',
  'triode',
  'none',
]);

/** The id of the check that a device's region requirement adds to it (see TransistorLine.region). */
export const REGION_CHECK_ID = 'region';
/** The id of the check that a device is wide enough to be drawn (TableMeta.minWidth). */
export const MIN_WIDTH_CHECK_ID = 'min-width';
/** The id of the check of an ideal current source starts with this, and its name follows. */
export const SOURCE_CHECK_ID = 'voltage across ';

/**
 * The region a transistor must operate in, and whether the sheet left it to the default, which is
 * saturation. Undefined where nothing is required: no transistor, `region: "none"`, a transistor with its
 * gate on its drain that states no region, or a switch that is off (TransistorLine.off). The one reading of
 * `region` that the evaluation, the sweep, the result's items and validation share. A word that validation
 * refuses is returned as written, so that its check reads `na` and never passes.
 */
export function regionRequirement(
  line: Pick<TransistorLine, 'region' | 'diode' | 'off'> | undefined,
): { region: Region; byDefault: boolean } | undefined {
  if (!line || line.off || line.region === 'none') return undefined;
  if (line.region !== undefined) return { region: line.region, byDefault: false };
  return line.diode === true ? undefined : { region: 'saturation', byDefault: true };
}

/** The id of a check that the engine adds. */
export type EngineCheckId = typeof REGION_CHECK_ID | typeof MIN_WIDTH_CHECK_ID;

/**
 * The checks the engine adds beside the authored ones, from the line of a transistor: the region
 * check, where the device has a region requirement, and the check of the smallest width, on every
 * device. The second has a result only where the table gives a smallest width, which no sheet says.
 * Each is a physical check of that sheet, so it gates, sweeps and complies like an authored one, and
 * its id is reserved — an authored check may not take it, because results are keyed by id. The one
 * list the evaluation, the sweep's check collection and validation read.
 */
export function engineChecks(
  line: Pick<TransistorLine, 'region' | 'diode' | 'off'> | undefined,
): { id: EngineCheckId; kind: CheckKind }[] {
  if (!line) return [];
  return [
    ...(regionRequirement(line) ? [{ id: REGION_CHECK_ID, kind: 'physical' } as const] : []),
    { id: MIN_WIDTH_CHECK_ID, kind: 'physical' },
  ];
}

/** Which of the checks that the engine adds for a transistor with this line has this id, if any. */
export const engineCheck = (
  id: string,
  line: Pick<TransistorLine, 'region' | 'diode' | 'off'> | undefined,
): EngineCheckId | undefined => engineChecks(line).find((c) => c.id === id)?.id;

/** The bias axes a line may declare — every namespace sweep axis except the inversion
 *  sweep (vgs) and the geometry axis (l). Derived from the axis flags so a table axis
 *  added to the namespace is automatically collapsible by a given or its namespace default,
 *  rather than
 *  dying on the sizer's extra-axis error because a hand-copied list went stale.
 *
 *  A bias axis is sliced before the sizing. `vgs` stays out, because the sizing finds the transistor along it. A
 *  sheet that states a V_GS gives it to the sizing as one of its two quantities (SIZING_QUANTITIES). */
export const BIAS_AXES: readonly string[] = BASE_QUANTITIES.filter(
  (q) => q.axis && q.key !== 'vgs' && q.key !== 'l',
).map((q) => q.key);

/** The quantities that can set a transistor beside its length and its drain and body voltages, which is each one that a
 *  table gives. Where a transistor states more of them than it needs, the first ones of this order set it. */
export const SIZING_QUANTITIES: readonly string[] = [
  ...new Set([
    ...['gm_id', 'vgs', 'W', 'id', 'gm'],
    ...[...BASE_QUANTITIES, ...DERIVED_QUANTITIES]
      .map((q) => q.key)
      .filter((k) => !['l', 'w', ...BIAS_AXES].includes(k) && widthPower(k) !== undefined),
  ]),
];

const RANK: ReadonlyMap<string, number> = new Map(SIZING_QUANTITIES.map((q, i) => [q, i]));

/** The quantities that set a transistor on its table, of the ones that it states: at most two, and at most one of them
 *  is a quantity that the width does not change. The circuit has to meet each other one. */
export function sizedFrom(stated: Iterable<string>): string[] {
  const known = new Set(stated);
  // One gate voltage gives this current over this width. A voltage that is searched can then meet each other one. A gm/ID
  // hardly changes with a drain voltage, so it stays exact and the width moves.
  if (known.has('W') && known.has('id')) return [known.has('gm_id') ? 'gm_id' : 'W', 'id'];
  const all = [...known].filter((q) => RANK.has(q)).sort((a, b) => RANK.get(a)! - RANK.get(b)!);
  const free = all.find(widthInvariant);
  const scaled = all.filter((q) => !widthInvariant(q));
  // Several gate voltages can give a ratio such as a gm/gds, and one gives a gm beside a current.
  const [first, second] = scaled;
  if (free !== 'gm_id' && free !== 'vgs' && second && RANK.get(second)! <= RANK.get('gm')!)
    return [first, second];
  return free === undefined ? scaled.slice(0, 2) : [free, ...scaled.slice(0, 1)];
}

/** Whether a quantity that a transistor states is one that the design has to reach, such as a gm. It grows with the
 *  width, and it is neither the width nor the current. */
export const isNeeded = (q: string): boolean =>
  RANK.has(q) && q !== 'W' && q !== 'id' && !widthInvariant(q);

/**
 * Whether a transistor states its drain voltage: as `vds`, or by its gate on its drain. One that does not
 * is not sized, on any table. The node that the drain sits on sets this voltage, so neither the transistor
 * nor its table has one to supply. A table taken at one drain voltage would otherwise size it from the
 * point that it happens to hold, with nothing beside the result to say which.
 */
export const statesDrain = (line: Pick<TransistorLine, 'states' | 'diode'>): boolean =>
  (line.states.vds?.expr ?? '').trim() !== '' || line.diode === true;

// physical = a limit that must hold or the design is not physically possible. spec = a critical
// requirement of the application. One of either that fails makes the design non-compliant.
// advisory = a requirement that the designer marks as advisory. A miss is reported beside the
// verdict (Verdict.missed) and never decides it.
export type CheckKind = 'physical' | 'advisory' | 'spec';

/** True for the kinds that decide a verdict. The one home for "hardness" — the leaf
 *  verdict, the sweep check collection, and binding-check attribution all consult this
 *  whitelist, so a future advisory kind cannot be silently promoted to hard by a
 *  `!== 'advisory'` blacklist somewhere. */
export const isHardCheck = (kind: CheckKind): boolean => kind === 'physical' || kind === 'spec';
export type CheckOp = '>=' | '<=' | '==';

/** Runtime membership sets mirroring the CheckKind/CheckOp unions — one place to coerce untrusted
 *  input (saved layouts, raw core callers). Typed ReadonlySet<string> so `.has(rawString)` works. */
export const CHECK_KINDS: ReadonlySet<string> = new Set<CheckKind>([
  'physical',
  'advisory',
  'spec',
]);
export const CHECK_OPS: ReadonlySet<string> = new Set<CheckOp>(['>=', '<=', '==']);

/**
 * A named comparison the design must satisfy. `lhs`/`rhs` are expression strings
 * (structured — the comparison itself is never parsed out of a string). `tolPct` applies only to '==': how far the
 * left side can be from the right one, in percent of the right one, and TOL_PCT_DEFAULT where none is stated.
 * `justification` is an advisory note for a relaxed advisory check.
 */
export interface SheetCheck {
  id: string;
  kind: CheckKind;
  lhs: string;
  op: CheckOp;
  rhs: string;
  tolPct?: number;
  justification?: string;
  /** One-line physical meaning of the check, for the designer inheriting the sheet. */
  note?: string;
  /** The check in the designer's words ("gain", "headroom ≥ 0.1 V"). The `id` stays the
   *  scripting name. Display only. */
  label?: string;
  /** The unit both sides are in, where neither side is a parameter or equation that states one
   *  (checkUnit). Display only. */
  unit?: string;
  /** The unit both sides are shown in, when not their own (see SheetVar.displayUnit). */
  displayUnit?: string;
  /** The ideal current source that this requirement is about. Every source of a sheet file has one: at
   *  least 0 V across it. The two sides are the voltages of its nodes, for a positive current. */
  currentSource?: string;
}

/** The check that an ideal current source has at least 0 V across it. */
export type SourceCheck = SheetCheck & { readonly currentSource: string };

export const isOfSource = (c: SheetCheck): c is SourceCheck => c.currentSource !== undefined;

/**
 * The node of each terminal of a transistor: drain, gate, source and body. `gnd` is the reference at 0 V,
 * and every other node has an ordinary name. The voltage of a node is in `levels`, or it follows from the
 * transistors on it.
 *
 * With one node on two terminals, a transistor is something else. With `g` on `d` it is a diode, and it
 * reads its table along the line where V_DS is V_GS. With `g` on `s`, its V_GS is 0 V. With `d` on `s` it is
 * a capacitor where it states `region: "none"` and a width, and it is refused elsewhere.
 */
export interface DeviceNodes {
  d: string;
  g: string;
  s: string;
  b: string;
}

export type Terminal = 'd' | 'g' | 's' | 'b';

/** The terminals of a placement, in the order they are reported. */
export const TERMINALS: readonly Terminal[] = ['d', 'g', 's', 'b'];

/** The four nodes of a transistor, in the order of TERMINALS. */
export const nodesOn = (on: DeviceNodes): string[] => TERMINALS.map((t) => on[t]);

/** The reference wire: potential 0 everywhere, never listed in `levels`. */
export { GROUND } from '@gmid/circuit-drawing';

/** The format version of the sheet file, which `src/sheet/file` reads and writes. */
export const FILE_VERSION = 3;

/**
 * A passive or ideal source between two wires. `I` drives `value` amperes from `between[0]` to
 * `between[1]`; `V` holds V(between[0]) - V(between[1]) = value; `R` and `C` are symmetric. The value
 * is a number or an expression. A `C`, and an `R` in series with one, carry no DC current, so their
 * values may read any result (see noDcCurrentEligibility). The wiring walk reads a `V` as a relation
 * like a placement's and an `I` as a current in the balance. A wire that a `V` or any other `R` touches
 * carries a current the walk cannot read and is not balanced.
 */
export interface SheetElement {
  name: string;
  kind: 'R' | 'C' | 'I' | 'V';
  between: [string, string];
  value: number | string;
}

export const ELEMENT_KEYS: ReadonlySet<string> = new Set(['name', 'kind', 'between', 'value']);
export const ELEMENT_KINDS: ReadonlySet<string> = new Set(['R', 'C', 'I', 'V']);

/** Maximum composition nesting depth — a backstop against a pathologically deep
 *  authored tree (embedded docs form a finite tree, so this is a sanity cap, not a
 *  cycle guard). Shared by the evaluator and the validator. */
export const MAX_BLOCK_DEPTH = 8;

/** Whether the engine finds the value of a param, and the author does not type it. The file then says
 *  `find`. A value to find can follow from the circuit without a search, so a reader that needs the
 *  relation of the search asks for that. */
export const engineSolved = (p: SheetVar): boolean => p.relation !== undefined || p.open === 'find';

/** A choice given to the search (see SheetVar.prefer): it is evaluated at the value found for it. */
export const finds = (p: SheetVar): p is SheetVar & { prefer: 'min' | 'max' } =>
  p.prefer === 'min' || p.prefer === 'max';

/** Whether a sheet file has an expression or nothing yet in place of the number of a value. */
const hasNoNumber = (p: SheetVar): boolean => p.expr !== undefined || p.open === 'empty';

/** What a sheet and the sheets of its blocks set, among the keys of its lines (LinedSheet). */
interface ValueTree {
  readonly params: readonly SheetVar[];
  readonly blocks?: readonly {
    readonly params?: Readonly<Record<string, string>>;
    readonly doc?: ValueTree;
  }[];
}

/** `doc` with each param that `values` names typed at its value: whoever sets a choice that is given
 *  to the search decides it in the search's place, as a sweep's sample or a parent's override does.
 *  The value also stands in place of an expression. */
function typedAt<D extends Pick<ValueTree, 'params'>>(
  doc: D,
  values: Readonly<Record<string, number>>,
): D {
  const params = doc.params.map((p) => {
    if (!Object.hasOwn(values, p.name)) return p;
    const value = values[p.name];
    if (hasNoNumber(p)) {
      const { open: _open, expr: _expr, ...rest } = p;
      return { ...rest, value };
    }
    if (p.prefer === undefined) return { ...p, value };
    const { prefer: _prefer, range: _range, found: _found, ...rest } = p;
    return { ...rest, value };
  });
  return { ...doc, params };
}

/**
 * The sheet as it is evaluated: each choice given to the search, on this sheet and in its blocks,
 * at the value found for it, and at no number where none was found (see `not-found` in states.ts).
 * A choice a parent sets is the parent's, so nothing is found for it there. Applying it twice changes
 * nothing. The sheet is returned as it is where no choice is given to the search.
 */
export function withFound<D extends ValueTree>(doc: D): D {
  let changed = false;
  const params = doc.params.map((p) => {
    if (!finds(p)) return p;
    const value = p.found && Number.isFinite(p.found.value) ? p.found.value : NaN;
    if (Object.is(value, p.value)) return p;
    changed = true;
    return { ...p, value };
  });
  const blocks = doc.blocks?.map((b) => {
    if (!b.doc) return b;
    const set = b.doc.params.filter((p) => finds(p) && b.params?.[p.name] !== undefined);
    const inner = withFound(
      set.length ? typedAt(b.doc, Object.fromEntries(set.map((p) => [p.name, p.value]))) : b.doc,
    );
    if (inner === b.doc) return b;
    changed = true;
    sameStructure(inner, b.doc);
    return { ...b, doc: inner };
  });
  if (!changed) return doc;
  const out = { ...doc, params, ...(blocks ? { blocks } : {}) };
  // Only typed values differ, so the structural analysis is shared.
  sameStructure(out, doc);
  return out;
}

/** The two ends of a range, where each one can be absent. */
export interface Limits {
  readonly min?: number;
  readonly max?: number;
}

/** Whether a param states a finite range, min below max: what a slider sweeps, and what a solved
 *  or held param is searched in. */
export const ranged = (v: { min?: number; max?: number }): v is { min: number; max: number } =>
  Number.isFinite(v.min) && Number.isFinite(v.max) && (v.min as number) < (v.max as number);

/** Why a sweep cannot move a value: the sheet has no value of that name, the engine finds the value, or
 *  the value has no two ends to move between. */
export type NoSweep = 'no-value' | 'found' | 'no-ends';

type Swept = Partial<SheetVar>;

/** Why a sweep cannot move `v`, or undefined where it can (sweepable). A param that the engine solves is
 *  not set by anyone, and its min/max are the range it is searched in, not slider bounds. So it is
 *  excluded, except a length that the search only prefers short or long. */
export function noSweepOf(v: Swept | undefined): NoSweep | undefined {
  if (!v) return 'no-value';
  if (v.relation || (v.open === 'find' && !v.prefer)) return 'found';
  return ranged(v) ? undefined : 'no-ends';
}

/** True when a param is a finitely-bounded slider variable (sweepable). The ONE
 *  definition of a free, finitely-bounded variable — the sweep UIs and the sensitivity
 *  step-scaler both read it, so they can never disagree about what "bounded" means. */
export const sweepable = (v: Swept | undefined): v is { min: number; max: number } => !noSweepOf(v);

/** The two ends that a sweep moves a value between. */
export interface SweepEnds {
  readonly min: number;
  readonly max: number;
}

/** The sheet with `ends` for the value `param`, in place of those that it has. Without `ends`, the sheet
 *  as it is. */
export const withEnds = <D extends { readonly params: readonly { readonly name: string }[] }>(
  doc: D,
  param: string,
  ends: SweepEnds | undefined,
): D =>
  ends
    ? {
        ...doc,
        params: doc.params.map((p) =>
          p.name === param ? { ...p, min: ends.min, max: ends.max } : p,
        ),
      }
    : doc;

/** The choices of a sheet: each value that the designer decides, also one that is left to the tool. A given
 *  value, such as a supply, a load or a target, is none. */
export const choicesIn = (doc: Pick<LinedSheet, 'params'>): SheetVar[] =>
  doc.params.filter((p) => p.role === 'choice');

/** The author's implementation knobs: the params declared 'choice' that the engine does not
 *  solve — the set a designer re-balances, as opposed to 'spec' params, which state the
 *  requirement. The ONE definition, so the sensitivity readout and any search that ranks knobs
 *  through it can never disagree about which params are in play. Not filtered by `sweepable`:
 *  a knob with no authored range is still a choice, and only a caller that needs a slider
 *  range (a sweep, a scan) adds that filter. */
export function choiceKnobs(doc: Pick<LinedSheet, 'params'>): SheetVar[] {
  return choicesIn(doc).filter((p) => !engineSolved(p));
}

/** The separator joining a block's name to a provided key. The engine has no member
 *  access (`child.key` cannot parse), so a child's scalars surface in the parent scope as
 *  the flat name `child__key`. One source of truth for the producer (eval), the collision
 *  check (validate), and the UI display; neither a block name nor a provided key may contain it. */
export const PROVIDE_SEP = '__';
export const joinProvide = (blockName: string, key: string): string =>
  `${blockName}${PROVIDE_SEP}${key}`;
/** The inverse of joinProvide: `[blockName, key]` for a name that reads a child's scalar, split at
 *  the first separator, or undefined when the name carries none (or starts with one). */
export const splitProvide = (name: string): [string, string] | undefined => {
  const at = name.indexOf(PROVIDE_SEP);
  return at > 0 ? [name.slice(0, at), name.slice(at + PROVIDE_SEP.length)] : undefined;
};

/**
 * The name under which the calculation has a number that has none in its sheet, because a design gives it at
 * an address such as `M1.gm_id`. It starts with the separator, so no expression of a sheet file can read it.
 * A message writes the address (addressOf).
 */
export const nameAt = (address: string): string =>
  PROVIDE_SEP +
  address
    // An underscore that is not between two letters or digits could read as a part of a separator.
    .replace(/[^\w.]|(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])/g, (c) => {
      return `___${c.charCodeAt(0).toString(16).padStart(4, '0')}`;
    })
    .replaceAll('.', PROVIDE_SEP);

/** Whether a value has its name from `nameAt`, and not from the designer. */
export const isMadeName = (name: string): boolean => name.startsWith(PROVIDE_SEP);

/** The address that a name of `nameAt` stands for, and any other name as it is. */
export const addressOf = (name: string): string =>
  isMadeName(name)
    ? name
        .slice(PROVIDE_SEP.length)
        .replace(/___([0-9a-f]{4})|__/g, (_, code?: string) =>
          code === undefined ? '.' : String.fromCharCode(parseInt(code, 16)),
        )
    : name;

/** The name that a value of a sheet has in the calculation. `at` is that name, or the address of the value in
 *  a design, such as `M1.gm_id`. What the sheet does not have stays as it is. */
export const nameIn = (
  { params }: { readonly params: readonly { readonly name: string }[] },
  at: string,
): string => [at, nameAt(at)].find((name) => params.some((p) => p.name === name)) ?? at;

/** A name in an expression, and not the exponent of a number. */
const NAME = /(?<![\w.])[A-Za-z_]\w*/g;

/** A text with the address of each number of a design in place of its name. */
export const withAddresses = (text: string): string => text.replace(NAME, addressOf);

/** The names of a text that are written as the calculation writes them, `M1__gm`. */
export const joinedNames = (text: string): string[] =>
  (text.match(NAME) ?? []).filter((name) => splitProvide(name));

/** A text with the quantities of some parts as a sheet file writes them, `M1.gm`. `isPart` tells which
 *  names are parts, because a table can have a name such as `sky130_fd_pr__nfet_01v8`. */
export const withDotsAt = (text: string, isPart: (name: string) => boolean): string =>
  text.replace(NAME, (name) => {
    if (name.startsWith(PROVIDE_SEP)) return addressOf(name);
    const [part] = splitProvide(name) ?? [];
    return part !== undefined && isPart(part) ? name.replaceAll(PROVIDE_SEP, '.') : name;
  });

/** An expression with its quantities as a sheet file writes them, `M1.gm`. */
export const withDots = (expr: string): string => withDotsAt(expr, () => true);

/** A block path one level down: `path` joined to `name` with PATH_SEP, or `name` at the top. */
export const childPath = (path: string, name: string): string =>
  path ? `${path}${PATH_SEP}${name}` : name;

/** The scalars of a table that a sheet reads by their own names: those of metaScalars without the
 *  slope of the flicker noise. The slope belongs to one device, so a sheet reads it as the quantity
 *  `ef` of that device, and a sheet with no transistor of its own has none. */
export function sheetScalars(meta: TableMeta): Record<string, number> {
  const { EF: _slope, ...scalars } = metaScalars(meta);
  return scalars;
}

/** The table scalars a sizing re-reads into its scope beside the device quantities (sheetScalars).
 *  Read off sheetScalars itself rather than listed again. The probe must supply EVERY metadata
 *  field, because the key set follows the fields present: thermalScalars yields nothing for a
 *  missing temp and `w` needs `W`, so a slimmer probe would silently shrink the set. */
export const META_PUBLISHED: ReadonlySet<string> = new Set(
  Object.keys(sheetScalars({ W: 1, temp: 27 })),
);

/** Every name a sized device puts in its sheet's scope: the namespace quantities, its width, what the sizer adds
 *  beside them (SIZING_SCALARS), and the table's own scalars. */
export const DEVICE_NAMES: ReadonlySet<string> = new Set([
  ...BASE_KEYS,
  ...DERIVED_QUANTITIES.map((d) => d.key),
  'W',
  ...SIZING_SCALARS,
  ...META_PUBLISHED,
]);

/** Clone a doc with the named params' VALUES overridden — the one override mechanism the
 *  sweeps and the range ends share, so a change to what an override must touch
 *  (e.g. clearing a solver field) has exactly one home. */
export function withParams<D extends Pick<ValueTree, 'params'>>(
  doc: D,
  o: Record<string, number>,
): D {
  const out = typedAt(doc, o);
  const opened = doc.params.filter(
    (p) => Object.prototype.hasOwnProperty.call(o, p.name) && hasNoNumber(p),
  );
  // Where only typed values differ, the structural analysis of `doc` is the new document's too.
  sameStructure(out, opened.length ? typedFirst(doc, opened.map((p) => p.name).join(), out) : doc);
  return out;
}

/** The first copy of a sheet that typed certain values which the sheet leaves open. A typed value
 *  changes what the sheet states, so the structure of the sheet is not that of the copy. The copies
 *  that type the same open values have one structure. */
const TYPED_FIRST = new WeakMap<object, Map<string, object>>();
function typedFirst<D extends object>(doc: D, names: string, copy: D): D {
  let copies = TYPED_FIRST.get(doc);
  if (!copies) TYPED_FIRST.set(doc, (copies = new Map()));
  const first = copies.get(names) as D | undefined;
  if (!first) copies.set(names, copy);
  return first ?? copy;
}

/** Documents that differ from another only in their params' typed values or in the tables their blocks
 *  are bound to, by that other. The structural analysis reads neither, so the two share one graph
 *  (treeOf in structure.ts). */
const SAME_STRUCTURE = new WeakMap<object, object>();

/** Record that `derived` differs from `origin` only in its params' typed values, as a block's document
 *  with the values its parent sets, a sweep's sample and a range end's sized design at that end do, or
 *  in the tables its blocks are bound to. */
export function sameStructure<D extends object>(derived: D, origin: D): void {
  SAME_STRUCTURE.set(derived, SAME_STRUCTURE.get(origin) ?? origin);
}

/** The document whose structural analysis `doc` shares (sameStructure): itself, where none. */
export const structureOrigin = <D extends object>(doc: D): D =>
  (SAME_STRUCTURE.get(doc) as D | undefined) ?? doc;

/** Re-attribute a composed child's warning to its block, so a rolled-up warning points at
 *  the offending one (and a child error still keeps the parent from reading compliant). */
export function prefixBlockWarning(
  blockName: string,
  w: QAWarning,
  part: 'transistor' | 'block' = 'block',
): QAWarning {
  return {
    ...w,
    message: blockMessage(blockName, w.message, part),
    location: w.location ? `${blockName}${PATH_SEP}${w.location}` : blockName,
    ...(w.cause !== undefined ? { cause: `${blockName}${PATH_SEP}${w.cause}` } : {}),
  };
}

/** A child's message as its parent reports it: attributed to the block, or to the transistor. */
export const blockMessage = (
  blockName: string,
  message: string,
  part: 'transistor' | 'block' = 'block',
): string => `${part} "${blockName}": ${message}`;

/** A warning raised at the block path `segments` (top first), as the top of the tree reports it:
 *  attributed to each block on the way up. */
export const prefixBlockPath = (segments: readonly string[], w: QAWarning): QAWarning =>
  segments.reduceRight((acc, seg) => prefixBlockWarning(seg, acc), w);

/**
 * One axis of the sheet's claimed operating range: a typed param that may take any value from `lo`
 * to `hi`. The axes together claim every corner of that box (see rangePoints): each corner is one
 * more evaluation of the design point's hardware, with every axis param set
 * to one of its two ends. `lo` and `hi` are expressions over numbers, constants, typed params and
 * other axes' params, so one axis's end may follow another's (`hi: "VDD - 0.45"`); an end that reads
 * another axis takes that axis's value at the same corner.
 */
export interface SheetAxis {
  param: string;
  lo: string;
  hi: string;
  note?: string;
}

/** One point the operating range claims: a corner of the axes. `set` maps each axis param to the
 *  expression of its end there, in the order the engine evaluates them (an axis after the axes its ends
 *  read). `corner` is the end each axis is at, in axis order. */
export interface RangePoint {
  name: string;
  set: Record<string, string>;
  corner: readonly { param: string; end: 'lo' | 'hi' }[];
}

/** Which end of each axis a corner is at, with the value it took there, in axis order. */
export type CornerKey = readonly { param: string; end: 'lo' | 'hi'; value?: number }[];

/** Separator between one axis's end and the next in a corner's name (`VDD=lo,CM_dc=hi`). */
export const CORNER_SEP = ',';

/** The name of one end of an axis, such as `VDD=lo`. */
export const axisEndName = ({ param, end }: { param: string; end: 'lo' | 'hi' }): string =>
  `${addressOf(param)}=${end}`;

/** Where a finding about the operating axes is located: it is about every corner they span. */
export const AXES_LOCATION = 'operatingAxes';

const axesOf = (doc: Pick<LinedSheet, 'operatingAxes'>): readonly SheetAxis[] =>
  doc.operatingAxes ?? [];

/**
 * The axes in the order their ends can be evaluated: an axis after every axis whose param its `lo`
 * or `hi` reads, document order breaking ties. `cycle` names the axes, in reading order, that read
 * each other round a loop where there is no such order; `order` is then document order.
 */
export function axisOrder(doc: Pick<LinedSheet, 'operatingAxes'>): {
  order: readonly SheetAxis[];
  cycle?: string[];
} {
  const axes = axesOf(doc);
  const params = new Set(axes.map((a) => a.param));
  const reads = new Map(
    axes.map((a) => [
      a.param,
      new Set([...namesOf(a.lo), ...namesOf(a.hi)].filter((n) => params.has(n) && n !== a.param)),
    ]),
  );
  const order: SheetAxis[] = [];
  const placed = new Set<string>();
  while (order.length < axes.length) {
    const next = axes.find(
      (a) => !placed.has(a.param) && [...(reads.get(a.param) ?? [])].every((n) => placed.has(n)),
    );
    if (!next) break;
    order.push(next);
    placed.add(next.param);
  }
  if (order.length === axes.length) {
    // An axis whose ends read its own param is a cycle of one.
    const self = axes.find((a) => [...namesOf(a.lo), ...namesOf(a.hi)].includes(a.param));
    return self ? { order: axes, cycle: [self.param] } : { order };
  }
  // Walk the reads from an unplaced axis until a name repeats: the walk from that name's first visit
  // is the cycle.
  const seen: string[] = [];
  let at = axes.find((a) => !placed.has(a.param))!.param;
  while (!seen.includes(at)) {
    seen.push(at);
    at = [...(reads.get(at) ?? [])].find((n) => !placed.has(n))!;
  }
  return { order: axes, cycle: seen.slice(seen.indexOf(at)) };
}

/**
 * Every point the operating range claims, in the one order every reader uses: the corners of the
 * axes, 2^n of them with the first axis slowest. A corner is named by the end of each axis it is at
 * (`VDD=lo,V(out)=hi`).
 */
export function rangePoints(doc: Pick<LinedSheet, 'operatingAxes'>): RangePoint[] {
  const axes = axesOf(doc);
  const { order } = axisOrder(doc);
  if (!axes.length) return [];
  return Array.from({ length: 2 ** axes.length }, (_, i) => {
    const corner = axes.map((a, k) => ({
      param: a.param,
      end: ((i >> (axes.length - 1 - k)) & 1 ? 'hi' : 'lo') as 'lo' | 'hi',
    }));
    const endOf = new Map(corner.map((c) => [c.param, c.end]));
    return {
      name: corner.map(axisEndName).join(CORNER_SEP),
      set: Object.fromEntries(
        order.map((a) => [a.param, endOf.get(a.param) === 'hi' ? a.hi : a.lo]),
      ),
      corner,
    };
  });
}

/** Separator between a range end's name and a check id in range-end-qualified ids
 *  (`cm-lo@sr-spec`). */
export const RANGE_END_SEP = '@';

/** Separator that joins a block path to a check id in tree-keyed results (`cs.headroom`). */
export const PATH_SEP = '.';

/** The first tree-key separator `name` contains, or undefined. Check outcomes across the
 *  whole composition — block paths (`cs.headroom`), range-end-qualified ids (`cm-lo@check`) —
 *  share ONE map, so every identifier that becomes part of a key (check ids, range end names,
 *  block names) reserves both separators; a name carrying one could silently shadow
 *  another check's outcome. One definition, so the reserved set cannot drift per site. */
export function idSepProblem(name: string): string | undefined {
  if (name.includes(RANGE_END_SEP)) return RANGE_END_SEP;
  if (name.includes(PATH_SEP)) return PATH_SEP;
  return undefined;
}

/** How a block or a transistor is named in a report or a warning: by its path. One spelling, because a
 *  reader is meant to match a report against the warning that names the same one. */
export const blockPath = (path: string): string => path.slice(0, -PATH_SEP.length);

/** How a finding names a transistor: by its path, the words a reader matches across warnings. */
export const deviceName = (d: string): string => `"${d}"`;

/** An expression whose units could not be checked, because a value that it reads states no unit that
 *  is known (SheetResult.unitsNotChecked). */
export interface UnitsNotChecked {
  /** What the expression gives, as ExpressionSite.what. */
  readonly name: string;
  /** The path of the block that writes it, `''` for the sheet's own. */
  readonly path: string;
  /** The names without a unit, and the typed numbers that could carry one. */
  readonly without: readonly string[];
}

/** The tables that give no smallest width for their devices (SheetResult.widthsNotChecked). */
export interface WidthsNotChecked {
  /** Each table by its device name, once. */
  readonly tables: readonly string[];
  /** Whether they are all the tables that the sheet's devices are sized on. */
  readonly all: boolean;
}

/** The unit of the value of each kind of element. */
export const ELEMENT_UNITS: Readonly<Record<SheetElement['kind'], string>> = {
  R: 'ohm',
  C: 'F',
  I: 'A',
  V: 'V',
};

/**
 * A value that the engine calculated, with how it did: the equation that it evaluated, or the point at
 * which it read a table, and the number of each part. The names are those of a sheet file, from the sheet at
 * the top, such as `M1.id`, `V(tail)` or `bias.M3.W`. A part that the engine calculated has a record of its own under its
 * name.
 *
 * The capacitance of a node that an expression reads, such as `C(mir)`, has one in every result. Each other
 * value has one only in a run that asks for it (EvaluateOptions.calculated).
 */
export type CalculatedValue = {
  /** The name that the sheet reads it by, or that of a quantity of the transistor that the report is about. */
  readonly name: string;
  readonly unit?: string;
  /** Absent for a capacitance with a part that has no value. */
  readonly value?: number;
  readonly parts: readonly CalculatedPart[];
  /** The lesser forms that a read of the table uses. */
  readonly fallbacks?: readonly FallbackNote[];
  /** For the current of a transistor and for a read of its table: the nodes that the current flows between, where
   *  it flows against the drawing. The table then has the source at the drain of the drawing. It holds a positive
   *  current, and the capacitances of the two ends change places. */
  readonly flows?: CurrentPath;
} & CalculatedBy;

/** How a value was calculated. */
export type CalculatedBy =
  /** By an expression of the sheet or of the design, by the relation of a size (I_D = W * I_D/W), or as the
   *  sum of the capacitances on a node: `M4.cgg + M3.cgg + M3.cdd - 2*M3.cgd + CL`. The first two are solved
   *  for the value. */
  | { readonly kind: 'expression' | 'size' | 'sum'; readonly equation: string }
  /** By an equation that the engine wrote from the circuit. */
  | ({ readonly kind: 'law'; readonly equation: string } & CircuitLaw)
  /** By a search for the value at which the two sides are equal. The sheet gives them where no law of the
   *  circuit does. */
  | ({
      readonly kind: 'search';
      readonly sides: readonly [CalculatedSide, CalculatedSide];
    } & Partial<CircuitLaw>)
  /** As a read of the table. A quantity that no column holds has its definition as the equation, by the names
   *  of the table: `gm/(2*pi*cgg)`. Its parts are the numbers that the table gives at the point. */
  | { readonly kind: 'table'; readonly read: TableRead; readonly equation?: string }
  /** As the distance from a limit, which is a part named `limit` where the sheet has no name for it. */
  | { readonly kind: 'margin'; readonly equation: string };

/** What says that an equation holds, where the sheet does not: a law of Kirchhoff, with the node of the
 *  currents where they are all at one, the two halves of the circuit that are equal, or a part that carries
 *  no current. */
export type CircuitLaw =
  | { readonly law: 'KCL'; readonly node?: string }
  | { readonly law: 'KVL' | 'equal-halves' | 'no-current' };

/** One side of the relation that a search meets. */
export interface CalculatedSide {
  readonly expr: string;
  readonly unit?: string;
  readonly value?: number;
}

/** The point at which a transistor was read on its table. */
export interface TableRead {
  /** The device of the table. */
  readonly table: string;
  /** What places the point, by the names of the quantities: the gm/ID, the V_GS or the current density first,
   *  then the length, V_DS and V_SB, and the width for a quantity that scales with it. */
  readonly at: Readonly<Record<string, number>>;
  /** The drain is on the gate, so V_DS is the V_GS that was read. */
  readonly isDiode?: true;
  /** The width of the transistor in the table, where the parts have its numbers. The size follows from the
   *  gm/ID and the current density, so they are read before the transistor has a width of its own. */
  readonly width?: number;
}

/** A quantity in the equation of a calculated value. */
export interface CalculatedPart {
  /** Its name, or that of a transistor or a component for its term of a capacitance. */
  readonly name: string;
  readonly unit?: string;
  readonly value?: number;
  /** What the sheet writes for it, where it is an expression. */
  readonly expr?: string;
  /** For the capacitance of a node, the terminals of the transistor that are on the node. */
  readonly terminals?: readonly Terminal[];
  /** Its term of a capacitance as it was evaluated: `cgg + cdd - 2*cgd` by the names of its table, or the
   *  value of the component as its sheet writes it. */
  readonly term?: string;
  /** The device of the table that a transistor is read on. */
  readonly table?: string;
  /** The lesser forms that the term uses. */
  readonly fallbacks?: readonly FallbackNote[];
  /** The column that the term reads and that the table lacks, so that it has no value. */
  readonly lacks?: string;
}

/** A block's evaluated summary, surfaced so the UI can show each child's title,
 *  verdict, and the scalar values it exposed — without re-evaluating the tree.
 *  `checks` (and nested `blocks`) carry the child's own check outcomes so a composed
 *  report or sweep can show WHICH check below the top sheet binds — otherwise a
 *  change of verdict caused by a child's check has no visible cause at the top. */
export interface SheetBlockReport {
  name: string;
  title: string;
  provides: Record<string, number>;
  /** Every number of a block of a sheet file, by the names that the sheet of the block reads, as in
   *  SheetResult.values. A corner check takes what stays in the block from here. */
  values?: Record<string, number>;
  /** How each value of the block was calculated (see SheetResult.calculated). */
  calculated?: readonly CalculatedValue[];
  checks: CheckResult[];
  /** Present where the sheet of the block has one (SheetResult.transistors). */
  transistors?: TransistorReport[];
  blocks?: SheetBlockReport[];
  /** The block's own wiring check, where it has one (see SheetResult.nodes). */
  nodes?: NodesReport;
  /** The block's imposed levels and element values, where its wiring joins its parent's walk (see
   *  SheetResult.wiringValues). */
  wiringValues?: WiringValues;
  /** How the block's own solved params came out (see SheetResult.solve). */
  solve?: SolveOutcome;
  /** The values the block's own solved params came out at, by name; absent where it solves none
   *  (see solvedValuesIn). */
  solved?: Record<string, number>;
  /** What the block's own requirements come to (see SheetResult.required). */
  required?: readonly RequiredValue[];
  /** This block's items with their statuses (SheetResult.items), named within the block. */
  items?: Item[];
  /** The verdict of the block at this point, from its own items, which are the run's list under the
   *  block's path (listedReports). Absent where the block was not calculated: its own sheet item is
   *  withheld. blockOver gives the verdict of the block over all points. */
  verdict?: Verdict;
}

/** One transistor of a sheet or of a block. */
export interface TransistorReport {
  name: string;
  /** That of its item: `ok` where it was calculated, else `failed` or `withheld`. A verdict belongs to a
   *  sheet, and the check of its region says whether the transistor is in it. */
  status: Item['status'];
  /** Each number of the transistor, by the name that an expression reads after the name of the transistor,
   *  such as `gm`. A transistor without a size has only the numbers that are known. */
  values: Record<string, number>;
  /** What the numbers rest on. Absent where nothing about the transistor was read. */
  sizing?: TransistorSizing;
  checks: CheckResult[];
  /** How each value was calculated (see SheetResult.calculated). */
  calculated?: readonly CalculatedValue[];
  /** How the simplified circuit reads the transistor, on a sheet whose tree declares a
   *  simplification: the declaration covering it (`read`; null where none does) and whether the
   *  transistor is diode-connected as stated, so the declaration leaves it as it is. Present only on a
   *  run that solved the simplified circuit (SheetResult.simplified), which read each declaration. */
  simplification?: { read: SimplificationRead | null; diode: boolean };
}

/** The sizing of a transistor without the numbers that TransistorReport.values has. */
export type TransistorSizing = Omit<SizingReport, 'W' | 'L' | 'Wf' | 'vgs' | 'id' | 'bias'>;

/** What a sheet whose wiring joins its parent's walk evaluated its own imposed levels and element
 *  values to, in its own scope — the numbers the parent's walk cannot read itself. A level or an
 *  element that did not evaluate is absent. */
export interface WiringValues {
  levels: Record<string, number>;
  elements: Record<string, number>;
}

/** The outcome of a sheet's DC wiring check. `not-applicable` is a sheet that declares
 *  `nodes: "none"`. `not-evaluated` is a check that did not run, and its report is neither clean
 *  nor with findings, because the point has no sized design for it to read (see evaluateNode). */
export type NodesState =
  'checked-clean' | 'checked-with-findings' | 'not-applicable' | 'not-evaluated';

/**
 * One sheet's DC wiring check: the relations its netlist states (each placement's gate, drain and
 * body voltage above its source; each imposed wire's level), checked for consistency after sizing.
 * Every number here is a reading of the sized design; none is fed back into it.
 */
export interface NodesReport {
  state: NodesState;
  /** Every wire reached from a seed (`gnd` and each imposed wire), with the
   *  level it is reported at and the relations it was derived along. A seed is reported at its
   *  authored level. A wire that no current flows into names the wire that gives its level (`from`). */
  levels: Record<string, { level: number; seed: boolean; via: string[]; from?: string }>;
  /** Wires whose voltage follows from a value with no number. */
  tainted: string[];
  /**
   * The signed current residual at every wire a drain or source terminal sits on: the sum of the
   * currents flowing INTO the wire, from the devices and from ideal current sources. At an imposed wire
   * (`held`) it is the current the ideal source holding the wire takes, so that source supplies its
   * negative. A wire an element of unknown current touches (a resistor, a voltage source), or a port
   * of the sheet the walk runs on, is not summed.
   */
  balance: {
    wire: string;
    residual: number;
    imposed: boolean;
    branches: { terminal: string; current: number }[];
    /** At an imposed wire, not one a voltage element sets, where every current flows the same way:
     *  the current the source holding the wire delivers into it, the negative of `residual`
     *  (positive where current leaves the source, as at a supply; negative where it returns, as at
     *  ground). Such a wire may be a supply, ground, or an output the application holds — the
     *  netlist does not say which. Absent at every other wire. */
    delivered?: number;
  }[];
  /** Relations the walk could not form, and why. */
  unresolved: string[];
  /** Sized devices on this sheet that name no wires. */
  unwired: string[];
  /** How many warnings and errors the check raised, here and in the blocks below. */
  findings: number;
  /** What the numbers above rest on, in words: a transistor with no stated channel type, and a node whose
   *  currents are not all known. */
  notes: string[];
}

/**
 * One range end's evaluated outcome: the numeric overrides the range end resolved to
 * (`set` — WHICH point was checked; the authored side may be an expression), its own check
 * results (and children, so a failure below the top doc keeps its path), the engine-solved
 * params where the range end landed (e.g. V_tail at CM_lo — empty when the run did not stand,
 * so a range end's probe is never reported as a landing), the run's own warnings VERBATIM (a
 * bias clamp fires exactly at a claim's extreme, and a green chip must not rest on
 * silently clamped data), and — when the run could not be evaluated at all — the solver's
 * message in `error`, so a budget starvation stays tellable from "nothing in the range
 * reaches it". Check-level failures live in `checks`, never in `error`.
 */
export interface RangeEndReport {
  name: string;
  /** The end each axis is at and the value it took, in axis order. */
  corner: CornerKey;
  set: Record<string, number>;
  checks: CheckResult[];
  transistors?: TransistorReport[];
  blocks?: SheetBlockReport[];
  solved: Record<string, number>;
  /** The inputs whose voltages the tool finds, each with its limit at this end. Absent where there is none. */
  inputs?: readonly InputVoltage[];
  /** The range each of the sheet's own solved params may be searched in at this end (see
   *  SolveRange). Absent where the end was not run. */
  ranges?: SolveRange[];
  warnings: QAWarning[];
  /** Why the outcomes in `checks` are not findings about this end, where they are not
   *  (rangeEndFinished): its entry gives no values to run at, its run did not complete, or it read a
   *  device beyond its table. */
  error?: string;
  /** Every device this run read beyond its table (see OutsideTable, outsideIn), the sheet's own
   *  among them — the end's report carries no sizing of its own, so the records ride here. Absent
   *  where every device was read on its table. */
  outside?: OutsideTable[];
  /** The DC wiring check of this run, on a sheet that states wiring: `not-evaluated` where the
   *  end has no sized design to read it on (see NodesState). */
  nodes?: NodesReport;
  /** Transistors whose lines name neither a width nor a current, so this run held the base current
   *  by ASSUMPTION — an ideal source, since the sheet never said where the current comes from.
   *  Each by its path. Reported rather than warned, like SizingReport.assumed: it is a property of what
   *  the author wrote down, and the fix is to author the current explicitly. */
  assumedSource?: string[];
  /** The run's items with their statuses (SheetResult.items). An end the engine did not calculate
   *  has one sheet item: withheld on the design point's items where the design point gives no
   *  design, or failed with the finding about its own entry. */
  items?: Item[];
  /** The end's verdict, from its items (endVerdict). Absent where the engine did not calculate
   *  the end: the design point gives no design, or validation refused the end's entry. */
  verdict?: Verdict;
  /** The operating points of the circuit at this end, and whether it leaves the one that is read here (see
   *  SheetResult). */
  operatingPoints?: OperatingPointsReport;
  leavesPoint?: SheetResult['leavesPoint'];
}

/** Which end of each axis a corner takes: "low VDD, high CL". */
export const rangeEndSides = (corner: RangePoint['corner']): string =>
  corner.map((k) => `${k.end === 'lo' ? 'low' : 'high'} ${addressOf(k.param)}`).join(', ');

/**
 * Every corner of the operating axes, named the way a reader is told it: the value of each axis param
 * there (`VDD = 1.62 V, CL = 4 pF`), and the end of each axis it takes only when one of those values is
 * not known (`VDD = VDD_lo (low VDD)`) or when two corners would read the same. The ONE place a range end
 * is put into words, because its bare name (`VDD=lo`) says which end and not where it is, and a reader
 * comparing two conditions needs the where. Keyed by the end's name.
 *
 * Each value is the one the run resolved (`reports`, RangeEndReport.set) where it has one; else an
 * expression that is a number, or names a param of the sheet the engine does not solve, reads that
 * value; else the expression is quoted as written.
 */
export function rangeEndNames(
  doc: Pick<LinedSheet, 'params' | 'operatingAxes'>,
  reports: readonly Pick<RangeEndReport, 'name' | 'set'>[] = [],
): Map<string, string> {
  const params = new Map(doc.params.map((p) => [p.name, p]));
  const valueOf = (expr: string, resolved: number | undefined): number | undefined => {
    if (resolved !== undefined && Number.isFinite(resolved)) return resolved;
    const text = expr.trim();
    const literal = text === '' ? NaN : Number(text);
    if (Number.isFinite(literal)) return literal;
    const p = params.get(text);
    return p && !engineSolved(p) && Number.isFinite(p.value) ? p.value : undefined;
  };
  const corners = rangePoints(doc).map(({ name, corner, set }) => {
    const resolved = reports.find((r) => r.name === name)?.set;
    const values = corner.map(({ param }) => valueOf(set[param], resolved?.[param]));
    const quantities = corner.map(({ param }, i) => {
      const value = values[i];
      const is =
        value === undefined
          ? withAddresses(set[param])
          : formatQuantity(value, params.get(param)?.unit);
      return `${addressOf(param)}${UNIT_SPACE}=${UNIT_SPACE}${is}`;
    });
    const which = rangeEndSides(corner);
    const known = values.every((v) => v !== undefined);
    return { name, values: quantities.join(', '), which, known };
  });
  return new Map(
    corners.map((c) => {
      const unique = corners.every((o) => o === c || o.values !== c.values);
      return [c.name, c.known && unique ? c.values : `${c.values} (${c.which})`];
    }),
  );
}

/** A message with every range end it quotes (`range end "cm-lo"`, the spelling the engine's
 *  messages use) followed by that end's name from rangeEndNames, so a warning that quotes an end
 *  says where it is. Ends `names` does not know are left as they are. */
export function namingRangeEnds(message: string, names: ReadonlyMap<string, string>): string {
  return message.replace(/range end "([^"]*)"/g, (quoted, name: string) => {
    const named = names.get(name);
    return named === undefined ? quoted : `${quoted} (${named})`;
  });
}

export type CheckStatus = 'pass' | 'amber' | 'fail' | 'na';

/**
 * The evaluated outcome of one check: the two sides, a signed margin (SI distance to
 * the bound; >= 0 passes), its relative size, and a four-state status. `na` means a
 * side could not be computed (undeclared name, eval error, or a non-finite value) —
 * never a silent pass.
 */
export interface CheckResult {
  id: string;
  kind: CheckKind;
  /** The comparison this outcome came from, carried structurally rather than left to be read
   *  back out of `text` — the same discipline SheetCheck states for the authored side. A
   *  consumer that must treat '==' differently (its margin has a CUSP at agreement, so a
   *  central derivative across it is meaningless) needs the operator, not a rendering of it. */
  op: CheckOp;
  /** The tolerance of a '==' (SheetCheck.tolPct). */
  tolPct?: number;
  text: string; // human-readable "lhs op rhs"
  lhsValue: number;
  rhsValue: number;
  margin: number;
  marginPct: number;
  /** For '==', how far the left side is above the right one (CheckMargin.above). */
  above?: number;
  /**
   * The margin BEFORE the near-zero snap (see MARGIN_SNAP_REL) — the honest signed distance,
   * whatever its size. `margin` deliberately reads 0 on a check parked on its own boundary so a
   * verdict cannot coin-flip on floating-point noise; a derivative taken from that snapped
   * value would read zero slope for a check that is in fact moving. Verdicts and display use
   * `margin`; anything DIFFERENCING margins uses this.
   */
  rawMargin: number;
  status: CheckStatus;
  detail?: string;
  /** The sheet does not state this requirement: it is the default region of a device, saturation
   *  (see regionRequirement). A reader is told so wherever the check decides the result. */
  byDefault?: true;
  /** On the check of a device's region requirement: the region. Both its sides are voltages, so its
   *  margin is one, and text gives it in millivolts (checkMarginText). */
  region?: Region;
  /** The transistor of a region check has no current, although it has to be saturated: the node where the
   *  circuit has no load for it. */
  needsLoadAt?: string;
  /** This is the check of the smallest width that the engine adds. Its left side is the width of the
   *  device, its right side the smallest width that its table gives, in metres. */
  minWidth?: true;
  /** This is a least headroom that the sheet states. Its left side is the headroom of this transistor,
   *  by its path from the sheet that holds the check: the least of the transistors that it covers, or
   *  the first one whose headroom is not known. Both sides are voltages, as for a region. */
  transistor?: string;
  /** This is the check that an ideal current source has at least 0 V across it (SheetCheck.currentSource).
   *  Its sides are the voltages of two nodes. The one at the left has to be the higher one. */
  currentSource?: SourceRead;
  /** The error of the margin, where the evaluation itself compares the miss with it: that of a current
   *  source whose voltage follows from typed values alone. Any other one is compared after the evaluation
   *  (comparedWithTable). */
  tableError?: MarginError;
  /** How its left side and its margin were calculated. Present only in a run that asks for it
   *  (EvaluateOptions.calculated). A side that the designer typed has none, and neither has the margin to
   *  a limit of zero, which is no share of it. */
  calculated?: { readonly value?: CalculatedValue; readonly margin?: CalculatedValue };
}

/** A typed quantity that sets the V_GS of the transistor `part`. `first` is the path of the transistor that
 *  states it, where `part` takes its sizes from another one. */
export interface SetsGate {
  readonly part: string;
  readonly quantity: string;
  readonly first?: string;
}

/** What the check of an ideal current source reads: its name, and more where it has less than 0 V. */
export interface SourceRead {
  readonly name: string;
  /** Its current, where it is negative, so that it flows from the second node of the source to its first. Also
   *  where it `turns`. */
  readonly current?: number;
  /** How far the error of the tables can move its current [A], where this can turn it round. */
  readonly turns?: number;
  /** For a source that stands for a part outside the circuit, the node that it is on, with the range between the
   *  supplies that the node has to stay in. */
  readonly range?: NodeInRange;
  /** Where each of the two nodes gets its voltage, in the order of the sides of the check. */
  readonly nodes?: readonly VoltageFrom[];
  /** The typed quantities that leave too little voltage for the source. */
  readonly takes?: readonly SetsGate[];
  /** The typed values alone give the two voltages at the design point, and the source misses 0 V by more than
   *  the error of the tables. So no design exists. `source` is where most of that error comes from, where a
   *  transistor behind the two voltages is read between two stored lengths. */
  readonly proved?: { readonly source?: ErrorSource };
}

/** The end of all typed voltages that a voltage lies beyond, in a sheet that doesn't say whether it has a supply. So
 *  nothing limits it, and only the designer can say whether the circuit outside can give it. */
export type BeyondTyped = 'min' | 'max';

/** An input of a circuit whose voltage the tool finds, with the voltages that it can take (supplies.ts). */
export interface InputVoltage {
  /** Its name in the values of the sheet: the choice that is this voltage, or else the voltage of the node. */
  readonly name: string;
  readonly node: string;
  /** Absent where none is found. */
  readonly volts?: number;
  /** The ends of its limit, each with the node that gives it. The designer typed an end without a node, and nothing
   *  states an end that is absent. */
  readonly limit: { readonly min?: LimitEnd; readonly max?: LimitEnd };
  /** The end of the limit that the voltage misses. */
  readonly missed?: 'min' | 'max';
  readonly beyondTyped?: BeyondTyped;
  /** The sum of voltages that gives it, such as `M2.vgs + V(x)`. Absent where something else sets it. */
  readonly equation?: string;
}

/** An end of the voltages that an input can take. */
export interface LimitEnd {
  readonly volts: number;
  readonly supply?: string;
}

/** A node with its voltage and the range that it can take. An end is absent where nothing limits it. */
export interface NodeInRange {
  readonly node: string;
  readonly volts: number;
  readonly least?: number;
  readonly most?: number;
  readonly beyondTyped?: BeyondTyped;
}

/** The voltage of a node as the V_GS of transistors in series, from a node that has it in another way. */
export interface VoltageFrom {
  readonly node: string;
  readonly volts: number;
  readonly gates: readonly { readonly part: string; readonly vgs: number }[];
}

/** The margin of a check as text reads it: relative to its limit, and, for a check that compares
 *  the headroom of a transistor (`region`, `transistor`) or the voltage across a source (`currentSource`),
 *  also the margin in volts. For '==', it also has how far the left side is above its limit, as a part of the limit and
 *  negative below it. A reader wants that, because the margin does not say the direction. The tolerance, in percent,
 *  stands beside it. */
export interface CheckMargin {
  marginPct: number;
  above?: number;
  tolPct?: number;
  margin?: number;
  region?: Region;
  transistor?: string;
  currentSource?: SourceRead;
}

/** The margin in volts of a check whose margin is read so, because it is a voltage across a part. */
export const voltsOf = (m: CheckMargin): number | undefined =>
  (m.region ?? m.transistor ?? m.currentSource) === undefined ? undefined : m.margin;

/** A check by its tree key (treeCheckResults), with its margin. */
export interface NamedMargin extends CheckMargin {
  id: string;
}

/** The margin of an outcome as text reads it. */
export const marginOf = (c: CheckMargin): CheckMargin => ({
  marginPct: c.marginPct,
  ...(c.above !== undefined ? { above: c.above, tolPct: c.tolPct } : {}),
  ...(c.region ? { region: c.region } : {}),
  ...(c.transistor !== undefined ? { transistor: c.transistor } : {}),
  ...(c.currentSource !== undefined ? { currentSource: c.currentSource } : {}),
  ...(voltsOf(c) !== undefined ? { margin: c.margin } : {}),
});

/** The nodes that a current flows between, by their names in the sheet that draws the transistor. */
export interface CurrentPath {
  readonly from: string;
  readonly to: string;
}

/** The nodes that the current of a transistor flows between, where that is against the way that the sheet draws it. */
export interface AgainstPath extends CurrentPath {
  /** The transistor can't have the mark that lets its current flow both ways (conductsOneWay). */
  readonly isOneWay?: true;
}

/**
 * The headline of the sized operating point for display, or an error when the sizing
 * could not be solved (out-of-range gm/ID, missing characterization width, no device).
 * The full operating point (gm, gm/ID, ceiling, feasible, vstar, …) reaches equations and
 * checks through the merged `values` map, so it is not duplicated here.
 */
export interface SizingReport {
  ok: boolean;
  W: number;
  /** The length its line resolved to — what the sizing was ASKED for (a length beyond the
   *  lengths the table holds is not sized at all, see `outside`). Reported beside W
   *  because the two together are the transistor: a caller holding a design fixed while its
   *  bias moves needs the geometry, and re-evaluating the authored L expression at the new
   *  bias is exactly what "fixed" forbids. */
  L: number;
  /** The finger width [m] of the table it was sized on (fingerWidthOf). Present on a sizing that
   *  succeeded. */
  Wf?: number;
  vgs: number;
  id: number;
  /** The other transistors that have the two quantities that set this one. */
  others?: OtherTransistors;
  /** The lowest and the highest gm/ID that the table gives at this length and at the voltages the
   *  device is read at. Present on a sizing that succeeded. */
  gmIds?: readonly [number, number];
  /** The transistor is a switch that is off, so it counts as an open circuit. `ohms` is its on-resistance [Ω].
   *  It is absent where the gate voltage is below the ones that the table holds, and the leakage current has
   *  no number there either. */
  off?: OffSwitch;
  /** The operating-point coordinates the table was sliced at before sizing (per bias
   *  axis, signed) — declared on its line, or defaulted for body bias. Absent when the
   *  table needed no reduction. Makes the sizing bias visible in reports. */
  bias?: Record<string, number>;
  /** The drain of the drawing is the source of the channel, because the current flows the other way than it is
   *  drawn (TransistorLine.bothWays). These are the voltages of the channel, at which its table is read. `vgs`,
   *  `id` and `bias` are as drawn. */
  channel?: Pick<SizingReport, 'vgs' | 'bias'>;
  /** Bias axes this block must declare: `vds` where its line states neither a drain voltage
   *  nor a diode connection, on any table (it varies per device and has no default), and `vsb`
   *  where the table does not answer for its default of 0, body-grounded. Present only on a
   *  sizing that failed at the operating point — a given that did not resolve, or a line that
   *  do not size at all, is reported alone — so the UI can offer an in-place fix. */
  needs?: string[];
  /** A sizing that failed because a quantity is not a positive finite number: which, and its value.
   *  It is one that the sizing derives at the operating point the table gives, or one of the two that
   *  it was given (`isGiven`), by its line (`isStated`) or by the circuit. `flows` is where the given current of a
   *  transistor that conducts both ways flows from and to: from the node of the lower voltage, which no transistor
   *  does. */
  notPositive?: {
    quantity: string;
    value: number;
    isGiven?: true;
    isStated?: true;
    flows?: CurrentPath;
  };
  /** No table was given to size on, and the caller said why (DeviceResolver.ownDevice): the
   *  device, and the one fix (see UnresolvedDevice). */
  unresolved?: {
    readonly name: string;
    readonly problem: UnresolvedDevice;
    readonly candidates?: readonly string[];
    readonly finger?: number;
  };
  /** A sizing that failed because the expression of a given gives no number: which given. */
  given?: string;
  /** Where the circuit gives that quantity, and not the line of the transistor: the values without a number
   *  that it follows from, such as a source or the voltage of a node. */
  unread?: readonly string[];
  /** A device that is not sized because a value its line reads follows from the device itself, and no
   *  search closes the loop: the quantities on it, by their paths. */
  loop?: readonly string[];
  /** A device that is not read, because its current flows against the direction that its line draws: the nodes
   *  that it flows between. */
  exchanged?: AgainstPath;
  /** Bias axes whose coordinate the engine ASSUMED (the namespace default) because its line
   *  left them undeclared — an authored operating point and a filled-in one must be tellable
   *  apart. Reported rather than warned, so the UI can mark it in place; see
   *  docs/sheet-format.md for when the default is wrong and why this is not a warning. */
  assumed?: string[];
  /** What its line asked of the table beyond the data it holds — a bias (`vds`, `vsb`), the
   *  length, a bound gate voltage, a diode connection that settles off the characterized
   *  diagonal, or a target the inverse lookup cannot reach — one record each (see OutsideTable),
   *  with the path of the transistor as `device`. Present only on a sizing that failed for that
   *  reason: such a device is not sized, everything that reads it is withheld with the device as its
   *  cause, and the point it belongs to has no answer (see outsideIn). */
  outside?: OutsideTable[];
  /** Axes its line uses and the table does not sweep (`vds`, `vsb`, `l`) — present only on a
   *  failed sizing, and what marks it as REFUSED: the table cannot answer for this device at
   *  all, which no knob, search range or re-bias changes (see refusedIn). `error` says why. */
  unswept?: string[];
  /** What is missing on each axis of `unswept`, or of `needs` where the table lacks none: the value
   *  asked for and what the table holds. Present only on a sizing that failed for one of them. */
  gaps?: AxisGap[];
  /** On a sizing refused for want of a vds sweep (`unswept`): the drain voltage was asked for by a
   *  declared simplification, which reads the device at its own gate voltage, and not by the
   *  device's own connection. */
  bySimplification?: true;
  /** Where the device's thermal-noise figures (`vnth_m`, `svth_m`, `gamma`) come from: the table's
   *  own noise, or the γ = GAMMA_DEFAULT estimate (see noiseSource). A fact about the table it was
   *  sized on, carried on the sizing so a result can say which its noise rows are. Present on a
   *  sizing that succeeded. */
  noise?: NoiseSource;
  /** The derived quantities the table this device was sized on computes by a fallback form
   *  rather than their definition — a γ-model noise figure without a `gmb` column, γ without
   *  `sth` — each with the missing column, the form used and what it costs (see FallbackNote).
   *  Like `noise`, a fact about the table, carried on the sizing so a result says which of its
   *  rows rest on a lesser form. Present on a sizing that succeeded and fell back somewhere. */
  fallbacks?: FallbackNote[];
  /** What the table this device was sized on owes to each reader of some figures, with the table (see
   *  readerNotes). A run says each one once for each table, where something reads such a figure
   *  (readerWarnings). Absent where the table owes nothing. */
  readerNotes?: { table: string; notes: ReaderNote[] };
  /** The end of its table that the device is too close to for a slope of gm (SizeResult.slopeEnd). */
  slopeEnd?: SlopeEnd & { readonly table: string };
  /** The smallest width that the table this device was sized on gives (TableMeta.minWidth), with the
   *  table. `smallest` is absent where the table gives none: the width of the device is then not
   *  checked, and a run says so (SheetResult.widthsNotChecked). Present on a sizing that succeeded. */
  minWidth?: { table: string; smallest?: number };
  /** The table this device was sized on, where the device is narrower than one finger of it
   *  (SizeResult.partFinger). */
  partFinger?: string;
  /** Whether a note says that gm/ID hardly sets the width (SizeResult.steep). Present only where it does. */
  isSteep?: true;
  /** The table's pass-through columns (see passthroughKeys) this sizing put in the sheet's scope,
   *  under the names the sheet reads them by: their own, or `table__<column>` where the sheet or
   *  the engine already means something by their own (a `sheet-passthrough` warning names each).
   *  Each is read as characterized, at the characterization width `w0`, not rescaled to `W`:
   *  nothing says how it scales. Present on a sizing that succeeded and read any. */
  passthrough?: string[];
  error?: string;
}

/**
 * The full evaluation of a sheet: every resolved scalar, the sizing report, the check
 * outcomes, the verdict with the items it is read from, and any validation/eval warnings.
 */
export interface SheetResult {
  values: Record<string, number>;
  /** How each value of this sheet was calculated, in a run that asks for it
   *  (EvaluateOptions.calculated). Any other run has only the capacitances of nodes that an expression of
   *  this sheet reads. Absent where there is none. */
  calculated?: readonly CalculatedValue[];
  checks: CheckResult[];
  warnings: QAWarning[];
  /** Each transistor of this sheet, in the order of the file. Absent where the sheet has none. */
  transistors?: TransistorReport[];
  /** Each block of this sheet, in the order of the file. Absent where the sheet has none. */
  blocks?: SheetBlockReport[];
  /** Present only when the doc declares an operating range (top-level evaluation only). */
  rangeEnds?: RangeEndReport[];
  /** The sheet's DC wiring check (see NodesReport). Absent on a sheet that declares no wiring, and on
   *  one whose wiring joins its parent's walk (its parent's report covers it). */
  nodes?: NodesReport;
  /** This sheet's imposed levels and element values, where its wiring joins its parent's walk (see
   *  WiringValues). */
  wiringValues?: WiringValues;
  /** How this sheet's own solved params came out (see SolveOutcome); a child's own are on its
   *  report. */
  solve?: SolveOutcome;
  /** The range each of this sheet's own solved params was searched in, in document order (see
   *  SolveRange). Absent where the sheet solves nothing, or the solve did not start. */
  ranges?: SolveRange[];
  /** The inputs whose voltages the tool finds, each with its limit. Absent where there is none. */
  inputs?: readonly InputVoltage[];
  /** What this sheet could not compute because a composed block's outputs were withheld, or its
   *  own device did not size for that reason: each name, with the path of the block it traces back
   *  to. At the top of a tree, a solve of the sheet's own that failed adds
   *  each solved param it did not find, and everything that reads one, directly or through other
   *  values: each with the name of the solved param it traces back to (a param the failure names
   *  is its own cause). In a sheet file, a name can trace back to a part that is not supported, by the
   *  path and the name of the part. Such a name holds no number in `values`; a transistor whose line
   *  read one is not sized, a block whose override reads one is not evaluated, and a check that reads
   *  one is `na`. Absent where nothing was. */
  withheld?: Record<string, string>;
  /** Of a sheet file, what each name in `withheld` waits for in the count of its statements, such as
   *  gm/ID of M1 that is left to set. A name that the count does not withhold has no entry. */
  waitsFor?: Record<string, readonly Blocker[]>;
  /** The solved params of this sheet that its solve did not search, each with why (Unsearched).
   *  What follows from one says why it was not searched, never that a search did not find it.
   *  Absent where every solved param was searched. */
  unsearched?: Record<string, Unsearched>;
  /** What each entry in `required` of a sheet file comes to in this design. An entry that has no number yet
   *  is absent. */
  required?: readonly RequiredValue[];
  /** The problems the structure gate found at this sheet's own level, where it found any (see
   *  StructureProblem in gate.ts): what each withholds is in `withheld` under the gate's cause, the
   *  empty string. Absent where the sheet's statements determine one design. */
  structure?: readonly StructureFinding[];
  /** The expressions of the sheet and its blocks whose units could not be checked, because a value
   *  states no unit. Set by a run that validates the sheet; absent where every one was checked. */
  unitsNotChecked?: readonly UnitsNotChecked[];
  /** The tables that give no smallest width, so the widths of the devices sized on them were not
   *  checked. Set by a run that validates the sheet; absent where every width was checked. */
  widthsNotChecked?: WidthsNotChecked;
  /** The values that the engine found for this sheet, by name, with the voltage of each node that it
   *  searched for. Absent where it found none (see solvedValuesIn). */
  solved?: Record<string, number>;
  /** Every item of this evaluation with its status — the sheet first, then its values, its
   *  searches, its device, its equations and checks, and each block's items under its name (see
   *  states.ts). */
  items?: Item[];
  /** The verdict of the sheet over every point of this run, which are the design point and each range
   *  end (runVerdict): with the points that decide it, the failed items it rests on and the advisory
   *  requirements that did not decide it. Absent where the engine calculated none of the points. */
  verdict?: SheetVerdict;
  /** The verdict of the design point alone, from `items`, as each range end has its own
   *  (RangeEndReport.verdict). Absent on a corner check whose list is one sheet item that is not
   *  ok. */
  designPoint?: Verdict;
  /** The operating points of the circuit, where its known sizes give several. Absent where there is one, and where
   *  not every range of the voltages was tried. */
  operatingPoints?: OperatingPointsReport;
  /** The circuit leaves this operating point by itself, because the smallest disturbance grows (leaves.ts). It is
   *  shown with the error of the tables, or `not-compared` with it yet. It decides no verdict. Absent where the
   *  conductances don't show it. That is no proof that the circuit stays at the point. */
  leavesPoint?: true | 'not-compared';
  /** The sheet solved on its simplified circuit, beside this result and never part of it (see
   *  SimplifiedReport). Present only on a run of a sheet whose tree declares a simplification and
   *  solves something; absent on corner checks, range ends and runs that hold solved values. */
  simplified?: SimplifiedReport;
}

/** The result of one level of the circuit while a run is reported: that of a sheet, or that of a transistor,
 *  which has a sizing. */
export type LevelResult = SheetResult & {
  readonly sizing?: SizingReport;
  /** The items of the transistors and the blocks of a sheet, as the sheet names them. */
  readonly below?: readonly Item[];
};

/** An entry in `required` of a sheet file at a solution. The design is calculated so that the two sides are
 *  equal, and the difference is what the tolerance of a search leaves. */
export interface RequiredValue {
  /** The left side as the sheet reads it, such as `V(out)`. */
  readonly name: string;
  readonly value: number;
  readonly required: number;
  /** `value` less `required`. */
  readonly difference: number;
  /** Whether the design has the required value: every search of the sheet found its value, or the two sides
   *  are within 0.1 %. */
  readonly isReached: boolean;
}

/** A designer's simplification with an exact graph meaning: each deletes couplings, so the
 *  structural analysis under it says which loops the simplification breaks. `fixed-vds-lookups` is
 *  the first one under the name a lookup convention gives it; it is a name of the analysis only,
 *  and a sheet does not declare it. */
export type StructureAssumption =
  'no-channel-length-modulation' | 'no-body-effect' | 'fixed-vds-lookups';

export const STRUCTURE_ASSUMPTIONS: readonly StructureAssumption[] = [
  'no-channel-length-modulation',
  'no-body-effect',
  'fixed-vds-lookups',
];

/**
 * A simplification the engine evaluates, by name (see LinedSheet.simplifications). Under
 * `no-channel-length-modulation` each covered device that is not diode-connected is read at a drain
 * voltage equal to its own gate voltage (the diode diagonal), or at the drain voltage the
 * declaration types.
 */
export type SimplificationName = 'no-channel-length-modulation';

/** The simplifications the engine evaluates. A name outside this list is refused by validation,
 *  so a declared simplification is never silently ignored. */
export const SIMPLIFICATION_NAMES: readonly SimplificationName[] = ['no-channel-length-modulation'];

/** A declaration as the engine reads it: its name, bare or typed, with the typed drain voltage as
 *  written. */
export type SimplificationDeclared =
  | { name: SimplificationName; form: 'bare' }
  | { name: SimplificationName; form: 'typed'; vds: unknown };

/** The first simplification in a declaration list that the engine evaluates: the one that list
 *  declares. A name the engine does not evaluate is skipped (validation refuses it); a list that
 *  is not a list, or names none the engine evaluates, declares nothing. */
export function firstSimplification(list: unknown): SimplificationDeclared | undefined {
  if (!Array.isArray(list)) return undefined;
  for (const s of list) {
    const obj = typeof s === 'object' && s !== null && !Array.isArray(s);
    const name = typeof s === 'string' ? s : obj ? (s as { name?: unknown }).name : undefined;
    if (!SIMPLIFICATION_NAMES.includes(name as SimplificationName)) continue;
    return typeof s === 'string'
      ? { name: name as SimplificationName, form: 'bare' }
      : { name: name as SimplificationName, form: 'typed', vds: (s as { vds?: unknown }).vds };
  }
  return undefined;
}

/** One declared simplification: its name alone, or its name with the drain voltage it reads each
 *  covered device at, an expression of numbers, constants and typed params. */
export type SheetSimplification = SimplificationName | { name: SimplificationName; vds: string };

/** Where a declaration covers a device: its name, the drain voltage it reads the device at (its
 *  own gate voltage, or a typed number), and where it is declared (`at`: the path of the block
 *  whose sheet or entry declares it, empty for the top sheet). */
export interface SimplificationRead {
  name: SimplificationName;
  vds: 'own-gate' | number;
  at: readonly string[];
  /** It is declared on a transistor of a sheet file, so it covers no other one. */
  isTransistor?: true;
}

/**
 * The sheet solved on its simplified circuit: the circuit the sheet states, read under the
 * simplifications it declares. The result beside it is the full circuit's, solved as if nothing
 * were declared; nothing here changes it, and a solution here says nothing about the full circuit.
 *
 * `outcome` is whether every solved param of the tree that has a value on the simplified circuit was found
 * there. `items` are that solve's search and device items, and each item that proves that this circuit has
 * no design. A proof among them decides the verdict only
 * where a search of the full circuit found nothing and proved nothing (verdictOf). `values` holds each
 * solved param found there, named as solvedValuesIn names it, and what the full circuit searches
 * for and this one gives without a search. `cost` reads each of the top sheet's relations on the full
 * circuit with every solved param held at those values: what the simplification costs.
 */
export interface SimplifiedReport {
  declared: SimplificationRead[];
  /** `found`: every solved param was found. `not-found`: a search or a device failed.
   *  `not-separated`: the declared simplifications leave a group of the sheet's own solved params
   *  reading each other, and nothing was searched. `order-failed`: read again after the last
   *  search, a relation of the sheet no longer holds, so the order missed a dependency and the
   *  values are not used. */
  outcome: 'found' | 'not-found' | 'not-separated' | 'order-failed';
  items: Item[];
  /** Each of the sheet's own solved params, as the simplified circuit found it. A root within its
   *  search's tolerance of zero, where zero lies inside the range searched, reads 0 here; its
   *  search item keeps the root itself, which is where the full circuit starts. */
  values: Record<string, number>;
  /** The unit of each value that has one, by the same name. */
  units?: Record<string, string>;
  /** The voltages that no current of the simplified circuit depends on, named as `values` names a value.
   *  Such a voltage has no value there, and the full circuit starts it at the middle of its range. */
  undetermined?: string[];
  /** What the circuit has to meet and does not, whatever the voltages of `undetermined` are. Each has the
   *  path of the block that it is in. The outcome is then `not-found`. */
  unmet?: { path: readonly string[]; law: Law }[];
  /** The sheet's own solved params in the order they are searched one at a time: the structural
   *  analysis's under the simplification covering the sheet. */
  order?: string[];
  /** The groups of the sheet's own solved params the declared simplifications leave reading each
   *  other (outcome `not-separated`). */
  together?: string[][];
  /** For `not-separated`: the simplifications the engine evaluates that, declared on the sheet,
   *  would separate every group. Named only, never applied. */
  separatedBy?: SimplificationName[];
  /** How the full circuit's own solved params started: from the simplified circuit's values
   *  (`from`), where it found every one, else from the middle of each range (`middle`); whether the
   *  full circuit then found them all (`settled`), and the most repetitions that searches in turn
   *  took (absent where there are none). */
  start?: {
    from: string[];
    middle: string[];
    settled: boolean;
    repetitions?: number;
    /** Each param the simplified circuit found but the full circuit was not held at, because the
     *  value lies outside the range the full circuit's wiring allows its wire. */
    refused?: StartRefusal[];
    /** Each device the full circuit could not size, by its path, evaluated once with each param
     *  held where its search would start (the simplified value, else the middle), with its read
     *  beyond its table where that is why. Where any is named, every param started from the
     *  middle of its range. */
    unsized?: { device: string; outside?: OutsideTable }[];
    /** The params of `from` and `middle` that depend on one another and that the search for all of them together
     *  did not find. Each was then searched for in turn while the others were held. */
    grouped: string[];
  };
  /** Each device the cost evaluation could not size, by its path (empty for the sheet's own), with
   *  its read beyond its table where that is why: no relation that reads it has a cost. */
  unread?: { device: string; outside?: OutsideTable }[];
  /** For `order-failed`: each param whose relation no longer held when read again, and the params
   *  searched after it. */
  changed?: { name: string; after: string[] }[];
  cost?: SimplificationCost[];
}

/** A simplified value the full circuit was not held at: the param, its value, and the wire that
 *  bounds it on the full circuit (`side` of it, at `at`) with the other params at theirs. */
export interface StartRefusal {
  name: string;
  value: number;
  unit?: string;
  side: 'below' | 'above';
  wire: string;
  at: number;
}

/** One relation of the top sheet, read on the full circuit at the simplified circuit's values:
 *  both sides, the unit they are in, and the tolerance the full solve holds it to. */
export interface SimplificationCost {
  name: string;
  /** The relation as the engine reads it, and what it says in the terms of the circuit. */
  relation: { lhs: string; rhs: string; law: Law };
  lhs: number;
  rhs: number;
  unit?: string;
  tolerance: number;
}

/**
 * How the params one sheet solves came out: the scope rule's outcomes as data, written beside the
 * `sheet-solve` error that says the same in words (`message`, verbatim).
 *  - `settled`: every solved param was found, and verified on the evaluation returned;
 *  - `no-solution`: the named unknown has no solution in `range`, the stretch actually searched;
 *    `from` says where its range came from and `because` what the search showed;
 *  - `not-settled`: the named unknowns did not settle, for the reason `why` gives;
 * Absent on a run with no solved param to find. Where several
 * searches fail — a search goes on with the params that read nothing an earlier one did not find —
 * it is the last of them, as the warnings list them.
 */
export type SolveOutcome =
  | { kind: 'settled' }
  | {
      kind: 'no-solution';
      unknown: string;
      range: [number, number];
      message: string;
      /** Where the range searched came from (see SolveRange.from). */
      from: RangeSource;
      /** What the search showed (see NoSolutionWhy). */
      because: NoSolutionWhy;
      /** Whether both ends of the stretch searched read the design: each is an end of the range
       *  itself, and neither read a device beyond its table or had one refused. An end stepped in
       *  past a stretch that did not evaluate — a device read beyond its table there, one refused,
       *  a param of a block found by no search — leaves the stretch beyond it unread. */
      endsRead: boolean;
    }
  | { kind: 'not-settled'; unknowns: string[]; why: NotSettledWhy; message: string };

/** A solve outcome that is not `settled`. */
export type SolveFailure = Exclude<SolveOutcome, { kind: 'settled' }>;

/**
 * Why a search found no solution in its range:
 *  - `no-crossing`: the relation does not change sign across the range and neither end reads
 *    within its tolerance of zero — no root, or an even number of them, there;
 *  - `step`: the bracket closed on a step — the relation crosses its target without touching it
 *    (a table edge or a fold);
 *  - `between-lengths`: the relation of a length holds only between two stored lengths;
 *  - `undetermined`: the relation does not single the param out — it reads the same at both ends
 *    and the middle, or, for a node under an ideal bias, the rest of the expression cancels the
 *    node's own term.
 */
export type NoSolutionWhy = 'no-crossing' | 'step' | 'between-lengths' | 'undetermined';

/**
 * Where the range a solved param may be searched in came from:
 *  - `wiring`: the range the wiring puts the param's wire in, between the wires its devices'
 *    channels join it to (see SolveRange) — the physical range. Where the author states `min`/`max`
 *    they are searched first, where they lie inside it, and with no crossing there the search goes
 *    on over the rest of it; where the author states none, it is the whole search;
 *  - `table`: for a param that states no range and is a device's length or its gm/ID, the values
 *    that the tables it is read on hold. The shortest length is the process's own minimum, and every
 *    other end is only as far as the data reaches. A voltage that no node limits, such as a supply,
 *    runs from 0 V to the largest V_DS that a table of the circuit holds;
 *  - `author`: the author's `min`/`max` alone — the param is not a wire's level, or no range could
 *    be read from the wiring (`SolveRange.why` says which).
 */
export type RangeSource = 'wiring' | 'table' | 'author';

/** The range one solved param of a sheet may be searched in, and where it came from. */
export interface SolveRange {
  param: string;
  /** The range it may be searched in: the wiring's where one is read, else the author's. */
  range: [number, number];
  from: RangeSource;
  /** The quantity whose values the tables hold, by its name in a table. It is there where `from` is
   *  `table`. */
  quantity?: 'l' | 'gm_id' | 'vds';
  /** The author's `min` and `max`, searched first; absent where the author states none and the
   *  range is the wiring's or the table's alone. */
  author?: [number, number];
  /** The wires whose level the param is, where it is one (see wiringOf); absent for a param
   *  that is no wire's level, whose range can only be its author's. */
  wires?: string[];
  /** The wiring's range, where one was read: its ends, and the wire that sets each — the highest
   *  of the wires below the param's wire and the lowest of those above it. A wire is empty where the designer typed
   *  the end. `isPassed` says that a voltage source can take the param's wire past an end. With a `limit`, the wire is
   *  an input, and the range holds the voltages that it can have there (supplies.ts). Where nothing states an end of
   *  the limit, the range goes on as far as the tables. */
  wiring?: {
    range: [number, number];
    below: string;
    above: string;
    isPassed?: true;
    limit?: { min?: number; max?: number };
  };
  /** Why no wiring range was read, where none was. */
  why?: string;
  /** Where the param landed, where that is outside the author's range: a root the wiring's range
   *  holds and the author's does not. */
  outside?: number;
  /** The other values in its range at which its relation holds, the nearest to the found one first. There can be
   *  more, because only some points of the range are read. */
  others?: OtherValue[];
  /** There are more such values, and the sheet was not calculated at them. */
  hasMoreOthers?: true;
  /** What the other values meet: a law, or the two sides of the relation in a sheet that writes it itself.
   *  It is there where they are. */
  target?: Law | readonly [lhs: string, rhs: string];
  /** The same, as one sentence — the `sheet-range` note the result carries for a wire's level. */
  note: string;
}

/** Another value of a solved param at which its relation holds (SolveRange.others), or another transistor that has
 *  what a line states (SizingReport.others). Its value is then the gate voltage. */
export interface OtherValue {
  value: number;
  /** What does not hold there: a transistor is outside the region that it must be in, an ideal current source
   *  has less than 0 V across it, a value that follows from this one misses its range, or a critical
   *  requirement fails. The device, the source and the param go by their paths in the circuit. Where all of
   *  this holds, something has no number there that has one in the design, the circuit leaves the operating
   *  point by itself, or it can also be at another one. `place` is where that is, if it is not where the design is
   *  sized. */
  breaks?: (Miss | NoNumberAt | { kind: 'several-points' | 'left' }) & {
    readonly place?: CheckedPlace;
  };
  /** The transistors that differ there, where it is another design. Absent where it is another operating point of the
   *  same circuit. */
  devices?: readonly SizedTransistor[];
  /** One of them has another width there. */
  hasOtherSizes?: boolean;
  /** What lies between the design and this one, and what this one costs. They are there where the sheet was calculated
   *  for a reader. */
  between?: TurnBetween;
  cost?: DesignCost;
}

/** A place where a design is checked beside the one where it is sized: an end of the operating range, by its name in
 *  rangePoints, another condition, or both. */
export interface CheckedPlace {
  readonly key?: ConditionKey;
  readonly rangeEnd?: string;
  /** Where it is, as a reader is told it. */
  readonly name: string;
}

/** What the goal of a sheet multiplies: the supply current [A] and the gate area [m²] of a whole design. Each is absent
 *  where it is not known. */
export interface DesignCost {
  readonly current?: number;
  readonly area?: number;
}

/** How far a quantity that has its value at two solutions goes past that value between them. */
export interface TurnBetween {
  /** The quantity that a line states of its transistor. Absent where it is the left side of the target of a search
   *  (SolveRange.target). */
  readonly quantity?: string;
  /** Its highest value between the two, or its lowest one. */
  readonly value: number;
  readonly isHigher: boolean;
  /** The gm/ID there of each transistor that differs between the two (OtherValue.devices), by its path. */
  readonly gmId: Readonly<Record<string, number>>;
}

/** The other transistors that have the quantities that set one, with the numbers of these. */
export interface OtherTransistors {
  readonly stated: Readonly<Record<string, number>>;
  readonly values: readonly OtherValue[];
  /** There are more of them, which were not calculated. */
  readonly hasMore?: true;
}

/** The quantity that tells transistors apart that have the same `stated` quantities. It is the gm/ID, except where that
 *  is what they have in common. */
export const tellsApart = (stated: OtherTransistors['stated']): 'gm_id' | 'vgs' =>
  'gm_id' in stated || ('gm' in stated && 'id' in stated) ? 'vgs' : 'gm_id';

/** What has no number at one of several solutions. */
export interface NoNumberAt {
  kind: 'no-number';
  at: ItemRef;
  /** It is a transistor outside its table. */
  isOutside?: true;
}

/** The other solutions of a sheet, as one of them is calculated. */
export interface OtherSolutions {
  /** The other values of each search, by the path of its param. */
  readonly values: ReadonlyMap<string, readonly OtherValue[]>;
  /** There are more of them than this number, which is how many were calculated. */
  readonly moreThan?: number;
  /** The searches that have values among those that were not calculated. */
  readonly moreOf?: ReadonlySet<string>;
}

/** What does not hold in a design. */
export type Miss =
  | { kind: 'region'; device: string; region: Region }
  | { kind: 'source'; source: string }
  | {
      kind: 'range';
      param: string;
      value: number;
      unit?: string;
      end: 'min' | 'max';
      limit: number;
    }
  | { kind: 'requirement'; at: ItemRef; data: FailsData };

/** A transistor that is not in its stated region. */
export type RegionMiss = Extract<Miss, { kind: 'region' }>;

/** A value that is off by an amount that has an error. */
export type MeasuredMiss = Extract<Miss, { kind: 'range' | 'requirement' }>;

/** What holds at several operating points of one circuit. */
export interface PointsStanding {
  /** At how many of them everything holds, and whether a region alone fails at each of the others. Absent where
   *  that is known of none. */
  readonly passing?: { readonly fits: number; readonly by: 'region' | 'requirement' };
  /** At how many of them the sheet could not be calculated, and nothing is known to fail there. Absent where
   *  there is none. */
  readonly unknown?: number;
  /** Not every value of each voltage could be tried, so there can be more points. */
  readonly isUntried?: true;
  /** The circuit leaves the only one at which everything holds, or the only one that was found, with the reads of
   *  the tables as they are. */
  readonly isLeft?: true;
}

/** Every operating point of a circuit whose known sizes give several. */
export interface OperatingPointsReport extends PointsStanding {
  /** The place in `points` of the one that this result is calculated at. Absent where none is taken, and the
   *  verdict is then undetermined. */
  readonly shown?: number;
  /** The place of the one at which the tool found the sizes. The sheet has its numbers there, also where none is
   *  taken. Absent where the sheet types the sizes. */
  readonly sizesAt?: number;
  readonly points: readonly ListedPoint[];
}

/** One operating point of several. */
export interface ListedPoint {
  /** The voltages that were found together, by the paths of their params. */
  readonly voltages: Readonly<Record<string, number>>;
  /** The voltage of every node, by its name [V], and only those that were found together where the sheet has no
   *  numbers there. Absent where the sheet was not calculated at this point. */
  readonly nodes?: Readonly<Record<string, number>>;
  /** What all sources of the sheet deliver together there [A]. Absent where the wiring gives no number. */
  readonly supplyCurrent?: number;
  /** What does not hold there. Absent where the sheet was not calculated at this point. */
  readonly misses?: readonly Miss[];
  /** The items that fail there, where another point is the only one at which everything holds. If each of them
   *  misses by less than the error of the tables, the tables do not say which of the two the design has
   *  (borderline.ts). Absent where something else decides against this point. */
  readonly toCompare?: readonly Item[];
}

/**
 * Why solved params did not settle:
 *  - `budget`: the tree's shared evaluation budget ran out, here or in a child a probe evaluated;
 *  - `probes`: one search used up the probes it may spend;
 *  - `unevaluable`: the relation could not be evaluated across the range, or across the stretch
 *    where it changes sign;
 *  - `member`: one member of a set of params that depend on each other failed with the others
 *    where they stood, which says nothing about the set;
 *  - `sweeps`: such a set was still moving after the fixed number of sweeps;
 *  - `no-point`: in a circuit with fixed sizes, no values of the set satisfy Kirchhoff's current law;
 *  - `several-points`: such a circuit has several operating points, and nothing says which one is meant;
 *  - `verification`: read from the final evaluation, a relation was outside its tolerance;
 *  - `malformed`: the declarations cannot be solved as written.
 */
export type NotSettledWhy =
  | 'budget'
  | 'probes'
  | 'unevaluable'
  | 'member'
  | 'sweeps'
  | 'no-point'
  | 'several-points'
  | 'verification'
  | 'malformed';

const isSolveFailure = (o: SolveOutcome | undefined): o is SolveFailure =>
  o !== undefined && o.kind !== 'settled';

/** The params a failed solve names. */
export const failedParams = (f: SolveFailure): string[] =>
  f.kind === 'no-solution' ? [f.unknown] : f.unknowns;

/**
 * Why a solved param was not searched:
 *  - `not-read`: its relation does not read it, so a search would single nothing out;
 *  - `no-range`: it states no range, and none can be read for it, so there is nowhere to search;
 *  - `declaration`: its declaration cannot be solved as written (half a design constraint, or two
 *    relations for one param).
 */
export type Unsearched = 'not-read' | 'no-range' | 'declaration';

/** Whether `name` holds no number in this evaluation because it was withheld (see
 *  SheetResult.withheld): a solved param whose search did not land, or a value that reads one or a
 *  composed block's withheld output. Read from the structured result, never from a message — a
 *  display that blanks a field decides it here. */
export const withheldIn = (
  res: { withheld?: Readonly<Record<string, string>> } | undefined,
  name: string,
): boolean =>
  res?.withheld !== undefined && Object.prototype.hasOwnProperty.call(res.withheld, name);

/** Whether a solve failed anywhere in one evaluation's tree: its own, or a block's at any depth. */
export function solveFailedIn(res: {
  solve?: SolveOutcome;
  blocks?: readonly SheetBlockReport[];
}): boolean {
  return isSolveFailure(res.solve) || (res.blocks ?? []).some(solveFailedIn);
}

/** The message of the solve failure an evaluation's warnings list last, in the words they list it
 *  in: its own, which is raised after everything below it, else the last block's that has one,
 *  attributed to the block as a rolled-up warning is (prefixBlockWarning). Undefined where every
 *  solve in the tree settled. */
export function lastSolveFailure(res: {
  solve?: SolveOutcome;
  blocks?: readonly SheetBlockReport[];
}): string | undefined {
  if (isSolveFailure(res.solve)) return res.solve.message;
  const blocks = res.blocks ?? [];
  for (let i = blocks.length - 1; i >= 0; i--) {
    const below = lastSolveFailure(blocks[i]);
    if (below !== undefined) return blockMessage(blocks[i].name, below);
  }
  return undefined;
}

/**
 * Whether an evaluation produced numbers worth standing on — the ONE definition of "there is a
 * design here", shared by the sensitivity readout (which will not difference around a point that
 * is not one) and the wiring check (which reads a settled design). A hard check
 * FAILING is a perfectly good point: the signed margin is exactly the signal those callers want,
 * and refusing the failing side would blind them precisely where a designer needs them. What
 * does not stand is an evaluation that could not be COMPLETED: an error-severity diagnostic (which
 * a transistor that did not size already raises, and a failed design constraint raises through
 * solveFailed). What happened at a range end is not part of it: that is a question about the
 * design, asked after this one is answered, and its failure is reported in its own `error`, never
 * merged upward.
 */
export function stands(res: SheetResult): boolean {
  return !res.warnings.some((w) => w.severity === 'error');
}

/** Whether the run of a range end finished: the engine calculated the end, and nothing stopped its
 *  run or read a device beyond its table. Its check outcomes are then findings about the sized
 *  design there, also where the verdict is undetermined, for example because an equation that no
 *  requirement reads gives no number. A reader of margins also needs a decided verdict
 *  (endMeasured). */
export const rangeEndFinished = (e: Pick<RangeEndReport, 'verdict' | 'error'>): boolean =>
  e.verdict !== undefined && e.error === undefined;

/** The same doc with its operating range dropped, so an evaluation of it answers for the
 *  design point alone and never enters the range-end runs. With `param`, only the range of that param
 *  is dropped, and the ends of every other one stay. Structural. */
export function withoutRange<D extends Pick<LinedSheet, 'operatingAxes'>>(
  doc: D,
  param?: string,
): D {
  const { operatingAxes: axes, ...rest } = doc;
  if (param === undefined) return rest as D;
  return {
    ...rest,
    ...(axes ? { operatingAxes: axes.filter((a) => a.param !== param) } : {}),
  } as D;
}

/** Every read beyond a table anywhere in one evaluation's tree (see SizingReport.outside) — or,
 *  for a report that carries them already gathered (RangeEndReport.outside), those — in tree order.
 *  Empty when every transistor was read on its table. */
export const outsideIn = (
  res: TreeReports & { outside?: readonly OutsideTable[] },
): OutsideTable[] =>
  res.outside ? [...res.outside] : devicesIn(res, ({ sizing }) => [...(sizing?.outside ?? [])]);

/** One evaluation's tree as the walks over its transistors and blocks read it. */
export interface TreeReports {
  readonly transistors?: readonly TransistorReport[];
  readonly blocks?: readonly SheetBlockReport[];
}

/** What a result, a block or a transistor reports, as a read by a path has it. */
export interface PartReport {
  readonly values?: Readonly<Record<string, number>>;
  readonly calculated?: readonly CalculatedValue[];
  readonly transistors?: readonly (PartReport & { readonly name: string })[];
  readonly blocks?: readonly (PartReport & { readonly name: string })[];
}

/** The report of the block or the transistor at a path (`bias.M3.`), or that of the sheet itself at the empty
 *  one. */
export const reportAt = (of: PartReport, path: string): PartReport | undefined =>
  path
    .split(PATH_SEP)
    .slice(0, -1)
    .reduce<PartReport | undefined>(
      (at, name) =>
        at?.transistors?.find((t) => t.name === name) ?? at?.blocks?.find((b) => b.name === name),
      of,
    );

/** What `f` reads of every transistor anywhere in one evaluation's tree, each by its path: those of
 *  the sheet, then those of each block. */
export function devicesIn<T>(
  res: TreeReports,
  f: (transistor: TransistorReport, device: string) => readonly T[],
  path = '',
): T[] {
  return [
    ...(res.transistors ?? []).flatMap((t) => f(t, childPath(path, t.name))),
    ...(res.blocks ?? []).flatMap((b) => devicesIn(b, f, childPath(path, b.name))),
  ];
}

/** A transistor that a run sized, by its path. */
export interface SizedTransistor {
  readonly device: string;
  readonly W: number;
  readonly L: number;
  /** All its numbers (TransistorReport.values). */
  readonly values: Readonly<Record<string, number>>;
}

/** Every transistor that the run `base` sized. */
export const sizedDevices = (base: TreeReports): SizedTransistor[] =>
  devicesIn(base, ({ sizing, values }, device) =>
    sizing?.ok ? [{ device, W: values.W, L: values.L, values }] : [],
  );

/** Every solved value of one evaluation's tree: the top sheet's own by name, a block's by its path
 *  (`amp.V_x`). */
export function solvedValuesIn(
  res: Pick<SheetResult, 'solved' | 'blocks'>,
): Record<string, number> {
  const out: Record<string, number> = { ...res.solved };
  const walk = (blocks: readonly SheetBlockReport[] | undefined, path: string): void => {
    for (const b of blocks ?? []) {
      const at = childPath(path, b.name);
      for (const [k, v] of Object.entries(b.solved ?? {})) out[childPath(at, k)] = v;
      walk(b.blocks, at);
    }
  };
  walk(res.blocks, '');
  return out;
}

/** The gate voltage of a transistor among the values that a run found, by the path of the transistor as a prefix:
 *  `M1.vgs`. It tells which transistor was taken where several have what the line states. */
export const gateId = (level: string): string => `${level}vgs`;

/** Every solved value of one evaluation's tree (solvedValuesIn), with the gate voltage of each transistor. They say
 *  which solution of the sheet the evaluation is, so another one can stay at it. */
export const solutionIn = (
  res: Pick<SheetResult, 'solved' | 'blocks'>,
): Readonly<Record<string, number>> => ({
  ...solvedValuesIn(res),
  ...Object.fromEntries(
    sizedDevices(res).map(({ device, values }) => [gateId(`${device}${PATH_SEP}`), values.vgs]),
  ),
});

/** Every transistor sized anywhere in one evaluation's tree, with where its thermal-noise figures
 *  come from (SizingReport.noise) and the fallback forms its table forced (SizingReport.fallbacks,
 *  empty when none), by its path and in tree order. A transistor that did not size is not listed. */
export const noiseSourcesIn = (
  res: TreeReports,
): { device: string; source: NoiseSource; fallbacks: FallbackNote[] }[] =>
  devicesIn(res, ({ sizing }, device) =>
    sizing?.noise ? [{ device, source: sizing.noise, fallbacks: sizing.fallbacks ?? [] }] : [],
  );

/** `pre` — what resolving and validating a sheet found — without the findings the evaluation
 *  then repeats in the same words. A device that states no drain voltage is named when the sheet
 *  is validated and refused when it is sized; a solved param with no range is refused by
 *  validation and fails its solve in the same words; a reader needs each once, and the
 *  evaluation's is the one that carries the consequence. The same words are the same finding,
 *  whichever rule raised them, at what severity, and wherever each places it. */
export function withoutRestated(
  pre: readonly QAWarning[],
  evaluated: readonly QAWarning[],
): QAWarning[] {
  return pre.filter((w) => !evaluated.some((e) => e.message === w.message));
}

/** Index one evaluation's check outcomes under `prefix`, by the tree-key scheme the sweep's
 *  check collection uses: a child's outcomes carry its block path (`cs.headroom`). */
export function indexTreeResults(
  { checks, transistors = [], blocks = [] }: TreeChecks,
  prefix: string,
  into: Map<string, CheckResult>,
): void {
  for (const rr of checks) into.set(prefix + rr.id, rr);
  for (const below of [...transistors, ...blocks])
    indexTreeResults(below, `${prefix}${below.name}${PATH_SEP}`, into);
}

/** One evaluation's tree as the walks over its checks read it. */
export interface TreeChecks extends TreeReports {
  readonly checks: readonly CheckResult[];
}

/** The check outcomes of one point by their tree keys: those of a sheet, of its transistors and of its
 *  blocks, and nothing from a range end. */
export function pointCheckResults(res: TreeChecks): Map<string, CheckResult> {
  const byPath = new Map<string, CheckResult>();
  indexTreeResults(res, '', byPath);
  return byPath;
}

/** Every check outcome of one evaluation keyed by its tree key — block paths below the top sheet,
 *  range end names for the range-end runs (`cm-lo@sr-spec`). The ONE walk every consumer
 *  that names a check across a whole evaluation shares (the binding and limiting checks,
 *  the sensitivity readout), so they can never disagree about what a check is called.
 *
 *  A range end whose outcomes are not findings (rangeEndFinished) contributes NOTHING. Where it
 *  carries an `error`, its checks were evaluated wherever its solve stopped, or with a device read
 *  beyond its table — a point the engine was not asked about — so reading them as outcomes names a
 *  check that was measured on a phantom. */
export function treeCheckResults(
  res: TreeChecks & { readonly rangeEnds?: readonly RangeEndReport[] },
): Map<string, CheckResult> {
  const byPath = pointCheckResults(res);
  for (const e of res.rangeEnds ?? [])
    if (rangeEndFinished(e)) indexTreeResults(e, `${e.name}${RANGE_END_SEP}`, byPath);
  return byPath;
}

/** The two sides of a choice: 1 % more and 1 % less of it, or its next longer and its next shorter length. */
export const SIDES = ['more', 'less'] as const;
export type Side = (typeof SIDES)[number];

/** Why a choice has no value on a side: it is beyond the range that the designer typed (`range`), a table has no
 *  length there (`table`), or the tables of the transistors that share the length have none in common there
 *  (`apart`). */
export type NoStep = 'range' | 'table' | 'apart';

/** What a choice goes to on each side: a value in SI units, or why there is none. */
export type SideValues = Readonly<Record<Side, number | NoStep>>;

/** What a result or a requirement does on one side of a choice. */
export interface SideChange {
  /** How far the result moves, or the margin of the requirement (CheckResult.rawMargin), in SI units. NaN where the
   *  design on this side does not give it. */
  delta: number;
  /** How far the result moves in percent of its value, or the left side of the requirement. It is not the margin,
   *  because a margin near zero has no relative form. */
  changePct?: number;
  /** Why there is no percent, as a sentence. Absent where the choice has no value on this side (NoStep). */
  why?: string;
}

/**
 * How one requirement moves with one choice, on each side of it. A margin says how much room a requirement has, and
 * this says which choice moves it and how far.
 */
export interface SheetSensitivityCheck extends Record<Side, SideChange> {
  /** Its key in treeCheckResults, without the end of an operating range. */
  id: string;
  kind: CheckKind;
  baseStatus: CheckStatus;
  baseMargin: number;
}

/** How one named result of the sheet moves with one choice, on each side of it: an equation, a value that the tool
 *  finds, or a value of a block as the sheet reads it (`amp__gain`). */
export interface SheetSensitivityResult extends Record<Side, SideChange> {
  name: string;
  unit?: string;
  base: number;
}

/** One side of a choice. */
export interface SensitivitySide {
  /** The value that the choice has there, or why it has none. */
  to: number | NoStep;
  /** Why the design there gives no numbers, as a sentence. */
  why?: string;
  /** What that design reads beyond a table (OutsideTable). Its numbers would come from another bias, so none is
   *  used. */
  outside?: OutsideTable[];
}

/**
 * How a design moves with one choice, on each side of it. Each number is the difference of two calculated designs and
 * not a slope. The two sides are apart, because a result can move by another amount on each of them, or in the same
 * direction on both.
 */
export interface SheetSensitivity extends Partial<Record<Side, SensitivitySide>> {
  param: string;
  value: number;
  /** The requirements at the design point. */
  checks: SheetSensitivityCheck[];
  /** Those of SensitivityOptions.points, each at its point. */
  pointChecks: SheetSensitivityCheck[];
  /** In the order in which the sheet writes them: its equations, the values that the tool finds, then those of its
   *  parts. */
  results: SheetSensitivityResult[];
  /** Why the choice is not moved, for example because the design has no numbers. The two sides are then absent, and
   *  the lists are empty. */
  error?: string;
}

/**
 * One check's relative margin traced across a parameter sweep, parallel to the sweep's `x`.
 * `null` where the check was `na` (a side could not be computed at that point). The relative
 * (dimensionless) margin — not the raw SI margin — is what lets checks of different units share
 * one axis. In a composed sweep, descendant blocks' HARD checks ride along with path-prefixed
 * ids (`cs.headroom`) so the check that binds is on the chart wherever it lives.
 */
export interface SheetSweepCheck {
  id: string;
  kind: CheckKind;
  marginPct: (number | null)[];
  /** Present on a range end's aggregate curve (the range end's name): the trace is the
   *  range-end run's WORST hard-check margin, not a single authored check — consumers label it as
   *  a range end rather than parsing the trailing separator out of the id. */
  rangeEnd?: string;
  /** That range end in words, present with `rangeEnd`: its values (rangeEndNames), or only its sides, such
   *  as "low VG", where the sweep moves a value of it. */
  endName?: string;
}

/**
 * A leaf sheet evaluated across a grid of one parameter's [min,max] range: the X samples, each
 * check's relative-margin curve, and the verdict at each point. The classic gm/ID
 * chart of margins — wherever every hard check's curve sits at or above zero, the design
 * meets every critical requirement. Empty (`x: []`) where the parameter cannot be swept (SheetSweep.none).
 */
export interface SheetSweep {
  param: string;
  unit: string;
  /** Whether each sample was asked at every point of the operating range (rangePoints) as well
   *  as at the design point (SweepOptions.range). Not checked, each sample is the design point
   *  alone. */
  range: 'checked' | 'not-checked';
  /** The sheet has an operating range, and no sample was asked at its ends. Each verdict is then about the
   *  design point alone. */
  leavesOutEnds?: true;
  /** Why there is no sample. Present exactly where the parameter cannot be swept. */
  none?: NoSweep;
  x: number[];
  checks: SheetSweepCheck[];
  /** Whether every number of each sample is there (isComplete), parallel to `x`. The margins of a
   *  sample that is not complete were read wherever a solve stopped, so a reader that compares
   *  samples never takes them for a design that merely misses a spec. */
  complete: boolean[];
  /** Each sample's verdict over the points that it was asked at, parallel to `x`; null where the sampler
   *  gives none. It is the one that the finished design has with that value (RunOptions.trial). */
  verdicts: (DesignVerdict | null)[];
  /** Each sample's reads beyond a table (see OutsideTable, outsideIn), parallel to `x`: empty where
   *  every device was read on its table. A sample with any is the mark of a point the table does
   *  not answer for — its device is not sized, and the margins that read it are null. */
  outside: OutsideTable[][];
  /** Why each sample has no design to measure, parallel to `x`; null where it has one. */
  stops: (SampleStop | null)[];
  /** Whether each sample has the voltages and sizes of a design, parallel to `x`. Without them, a part of the
   *  circuit that does not wait for the missing value can still have its margins. */
  designed: boolean[];
  /** What each sample's verdict rests on (Verdict.failed), parallel to `x`. sampleReason puts it into words. */
  failed: Verdict['failed'][];
  /** The hard checks that fail at each sample, by tree path, parallel to `x`. One that fails only at
   *  a range end is named `end@check` (RANGE_END_SEP). */
  failing: string[][];
  /** Each named result of the sheet across the sweep (namedResults), parallel to `x` (see SweepCurve). */
  values: SweepCurve[];
}

/**
 * One named result of a sheet across a sweep: its value at each sample, or null where the sample
 * does not determine it — a value the evaluation withheld (it reads a device read beyond its
 * table, or a value a solve did not find; see SheetResult.withheld), or one that is not finite. A
 * result the problem does not touch keeps its value, as the margins do.
 */
export interface SweepCurve {
  name: string;
  unit: string;
  y: (number | null)[];
  /** What leaves each sample without a value, parallel to `y`: the item that the result waits on, or
   *  its own item. Null where the sample has a value, and where no item says why. */
  on: (WithheldOn | null)[];
}
