// A design sheet: a self-contained block evaluated against ONE device's lookup tables + PDK
// constants. Flat and declarative — named scalar params, an optional bind-any-2 device, named
// author-expression equations, and named comparison checks. A sheet in format version 2 also
// names the wires its devices sit on (`nodes`) and the wires it holds (`levels`): a netlist of
// identities, which the engine checks for DC consistency after sizing and never solves — no
// level derived from it is fed back into the design. Pure data; zero DOM imports.

import type { AxisGap, OutsideTable, QAWarning, TableMeta } from '../types';
import type {
  DesignVerdict,
  SizedVerdict,
  FailsData,
  Item,
  ItemRef,
  Law,
  MarginError,
  RelationField,
  SampleStop,
  SheetVerdict,
  UnresolvedDevice,
  Verdict,
  WithheldOn,
} from './states';
import type { Blocker, StructureFinding } from './gate';
import type { ErrorSource } from './tableshift';
import type { LinedVar, Place } from './lines';
import {
  compileExpr,
  metaScalars,
  type FallbackNote,
  type NoiseSource,
  type ReaderNote,
} from '../derive';
import { BASE_KEYS, BASE_QUANTITIES, DERIVED_QUANTITIES, SIZING_SCALARS } from '../namespace';
import { BINDABLE } from '../device';
import type { SlopeEnd } from '../read';
import { additiveCoefficient, namesOf } from '../expr';
import { CONSTANTS } from '../constants';
import { UNIT_SPACE, andList, formatQuantity } from '../units';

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

/**
 * A named scalar design input. `min`/`max` bound the GUI slider only. `role`
 * separates what the sheet is FOR from how it gets there — 'spec' params state the
 * requirement (VDD, CL, GBW_target: an adopter changes these freely), 'choice'
 * params are the author's implementation knobs (I_tail, gm_id, L: change these to
 * re-balance the design). Untagged params render ungrouped, as before. `note` is a
 * one-line derivation/intent annotation for the designer inheriting the sheet.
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
  /**
   * Marks this param as SOLVED FOR the value it must agree with, closing a bias loop. Each value is
   * calculated after what it reads, so a real circuit's cyclic bias (a mirror device's drain sits on
   * the node its own current sets) has to be cut somewhere; the author cuts it with a param, and
   * this field says what the param stands for. The engine then chooses the param so that
   * `param - solveFor` reads zero, instead of leaving a human to retune the slider until an
   * advisory check goes green.
   *
   * The target is any name resolvable in THIS sheet's namespace once its body has run —
   * typically a child's provided scalar (`in__vgs`), but an equation or the sheet's own sized
   * operating point works too. It is solved exactly as a `designConstraint` is (see below): by a
   * one-unknown search between `min` and `max`, both required. `value` is what the panel shows
   * before a run and nothing more; the answer never depends on it. A target that does not
   * resolve inside the range, or a relation the search cannot settle, fails closed rather than
   * reporting a design sized against a stale value.
   *
   * A solved param is no longer a free variable, so it is not sweepable.
   */
  solveFor?: string;
  /**
   * Marks this param as CONSTRAINED: a free internal variable — typically a node voltage — that the
   * engine chooses so that one of the sheet's OUTPUTS equals a SPEC (`CM_in == CM_dc`). This is
   * the second door onto the same design: internally the node is the canonical coordinate the
   * tables are indexed by; externally the designer types the quantity the application presents,
   * and the design constraint is the declared inversion between them.
   *
   * Solved by a one-unknown search that keeps the root enclosed, on [min, max] (both required —
   * they are the range searched, not slider bounds). Such a search needs no contraction, cannot
   * overshoot, and cannot depend on a starting guess. Its honesty condition is stated instead of
   * hidden: `lhs - rhs` must change sign across the range, and the solve fails closed when it
   * does not, when nothing in the range evaluates, or when the crossing turns out to be a jump.
   * If the relation folds inside the range the root found is determined by the stated range
   * alone — never by history.
   *
   * `value` is only the displayed default; the solved value replaces it. A constrained param is not
   * sweepable (sweep the spec on the other side of the constraint instead). A sheet may solve
   * several params; ones that depend on each other are settled by repeating the one-unknown
   * searches a fixed number of times (see CircuitGraph.searched in structure.ts, and SOLVE_SWEEPS in
   * eval.ts).
   *
   * `held` is set by the engine, never authored: it marks the constraint a corner check
   * generates from a `hold` (see below), and validation refuses a document that writes it.
   */
  designConstraint?: { lhs: string; rhs: string; held?: boolean };
  /**
   * Marks this param as a node voltage that hangs under a transistor's gate — a cascode's source,
   * a pair's tail — and names the quantity that stays FIXED when the hardware does: the gate
   * voltage, written as the node plus the device's gate-source voltage (`V_a + casc__vgs`).
   *
   * At the nominal run the param is an ordinary input: it keeps its typed value, it can be edited
   * and swept, and the engine reports what the held expression evaluates to (the gate bias the
   * design needs; see SheetResult.holdValues). In every corner check, at a range end or another
   * condition, the roles swap: the expression is kept at that design-point value and the
   * param is re-solved, by the same search a `designConstraint` uses on [min, max]. That is what
   * silicon does: a bias line holds the gate, and the node under it moves with the condition.
   *
   * The expression must be a sum of terms in which this param appears exactly once, bare or
   * times a numeric literal (see additiveCoefficient) — so its dependence on the node is there
   * to read, not inferred. A relation of any other shape, or a gate bias the sheet provides, is a
   * `designConstraint`, which is solved at the nominal run as well.
   *
   * The same declaration states a typed CURRENT that is the design point's choice rather than the
   * hardware. An inverter's bias is typed into its NMOS, and the PMOS on the same gate is given
   * that current and the gate voltage the supply leaves. `"hold": "I_bias - p__id"` — a hold that
   * reads a device's current, a current balance (see balancedBy) — says two things: that the
   * PMOS's gate is the fixed thing, so in a corner check it keeps its gate voltage and reads
   * its current from the table (see cornerCheckDoc, idealBiasOnGate); and that the bias is then whatever
   * the two devices agree on. The balance must read zero at the design point, as it does by
   * construction, or the run fails closed; validation requires the param to reach another device's
   * current in a corner check.
   */
  hold?: string;
  /**
   * What kind of DC sizing input this param is, for a voltage that a device's bias or givens are
   * built from. `independent` is a voltage nothing on the sheet determines, so the designer
   * states it: a supply, a ground reference, an input common mode, a bias applied from off the
   * sheet, a characterization probe, an output level held by a feedback loop outside the sheet,
   * a voltage across a device whose surrounding circuit is not on the sheet. `assumed` is one
   * the sheet's own parts DO determine but the sheet types a value for now instead of deriving
   * it: an internal stack node, a guessed gate-source drop. It is not a permanent state — it
   * marks a value the sheet still has to derive. The two read the same to the engine; the
   * difference is what a result sized under them is worth, which is why an assumed input is
   * listed with the result of a run (SheetResult.assumptions).
   *
   * A third class, solved, is DERIVED and never written (see classOf in depends.ts): the param that
   * carries a `designConstraint` or a `solveFor` is solved by construction — the names its relation
   * reads are not thereby solved — and authoring it is a validation error. Absence is legal for a
   * param that never reaches a device's sizing; a voltage param that does and carries no class is
   * an error (the `sheet-dc-inputs` rule).
   */
  class?: ParamClass;
  /**
   * Declares this param an AXIS-SIGN SELECTOR: the +1 or -1 a p-type device's bias-axis
   * expressions are multiplied by so the same sheet runs on a table in N-style convention (+1,
   * positive axes) and on a signed p export (-1, negative axes). Declared, never inferred from a
   * value: an ordinary param that happens to equal 1 (a gain, a count) is not one. The DC wiring
   * walk reads a declared selector that multiplies a whole bias-axis expression as the table's
   * axis direction, so `p_sign*(VDD - V_out)` is read as the physical voltage it stands for
   * rather than as an unknown product. Its value must be exactly +1 or -1, it must equal the axis
   * direction of every table a device using it is sized on, and it must appear in at least one
   * bias-axis expression. A format-version-2 key (see SheetDoc.formatVersion).
   */
  convention?: 'axis-sign';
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

/** One device that reads a declared axis-sign selector: its name as the walk gives it, the table it
 *  is sized on, and that table's vgs axis direction (undefined where the table records none). */
export interface SelectorDevice {
  readonly device: string;
  readonly table: string;
  readonly sign: 1 | -1 | undefined;
}

/**
 * Where each axis-sign selector a sheet declares takes its value from (SheetResult.selectors):
 *  - `table`: every device that reads it is sized on a table whose vgs axis runs one way, and the
 *    selector is that direction, whatever the sheet types;
 *  - `declared`: no device that reads it is sized on a table that records a direction, so the typed
 *    value stands, and the check still holds it to each table;
 *  - `conflict`: its devices' tables run opposite ways, so no one value is right for all of them.
 */
export type SelectorSource =
  | {
      readonly name: string;
      readonly from: 'table';
      readonly value: 1 | -1;
      readonly declared: number;
      readonly devices: readonly SelectorDevice[];
    }
  | {
      readonly name: string;
      readonly from: 'declared';
      readonly value: number;
      readonly devices: readonly SelectorDevice[];
    }
  | {
      readonly name: string;
      readonly from: 'conflict';
      readonly declared: number;
      readonly devices: readonly SelectorDevice[];
    };

/** A sign as a sentence writes it: +1 or −1. */
export const signText = (v: number): string => (v === 1 ? '+1' : v === -1 ? '−1' : String(v));

/** Where a selector's value comes from, in one sentence that names the selector, the tables and
 *  the sign: the note the result carries for one a table sets, and what a display shows beside the
 *  selector's field whatever its source. */
export function selectorText(s: SelectorSource): string {
  const byTable = new Map<string, string[]>();
  for (const d of s.devices) byTable.set(d.table, [...(byTable.get(d.table) ?? []), d.device]);
  const on = [...byTable]
    .map(([t, ds]) => `${andList(ds.map(deviceName))} on table ${t}`)
    .join(' and ');
  switch (s.from) {
    case 'table':
      return (
        `${s.name} is ${signText(s.value)}, the vgs axis sign of the table its devices are sized ` +
        `on: ${on}${s.declared !== s.value ? `; the sheet types ${signText(s.declared)}` : ''}`
      );
    case 'declared': {
      const both = s.devices.filter((d) => d.sign === undefined);
      return both.length
        ? `${s.name} keeps its typed value ${signText(s.value)}: the vgs axis of ${both
            .map((d) => `table ${d.table}, which ${deviceName(d.device)} is sized on,`)
            .join(' and ')} runs both ways, so its sign cannot be read`
        : `${s.name} is ${signText(s.value)} as typed: no device of the sheet reads it`;
    }
    case 'conflict':
      return `${s.name} has no one value: its devices are sized on tables of opposite sign (${on})`;
  }
}

/** The values SheetVar.convention may take. */
export const PARAM_CONVENTIONS: ReadonlySet<string> = new Set(['axis-sign']);

/** The authorable DC-level classes (see SheetVar.class). `solved` is deliberately absent: it is
 *  derived from `designConstraint`/`solveFor`, never written. */
export type ParamClass = 'independent' | 'assumed';
export const PARAM_CLASSES: ReadonlySet<string> = new Set<ParamClass>(['independent', 'assumed']);

/** Type guard: a CONSTRAINED param — one the engine solves against an authored relation (see
 *  SheetVar.designConstraint). */
export function constrained(
  p: SheetVar,
): p is SheetVar & { designConstraint: { lhs: string; rhs: string; held?: boolean } } {
  return typeof p.designConstraint?.lhs === 'string' && typeof p.designConstraint?.rhs === 'string';
}

/** Type guard: a param whose named expression a corner check keeps fixed (see SheetVar.hold). */
export function holds(p: SheetVar): p is SheetVar & { hold: string } {
  return typeof p.hold === 'string' && p.hold !== '';
}

/** A `hold` param as the design constraint a corner check solves: the hold expression against
 *  `rhs`, the value it took at the nominal run. The one spelling of that rewrite, shared by every
 *  corner check (cornerCheckDoc) and by the held document validation reads (cornerCheckShape). */
export function holdAsConstraint(p: SheetVar & { hold: string }, rhs: string): SheetVar {
  const { hold, ...rest } = p;
  return { ...rest, designConstraint: { lhs: hold, rhs, held: true } };
}

/**
 * The structural problems that make a document's design constraints unsolvable, stated ONCE —
 * evaluation fails closed on the same words validation reports, mirroring bindProblem. Returns null
 * when the constraints are well-formed. The half-written check comes first because `constrained()`
 * rejects a constraint missing a side: such a param would otherwise be neither swept nor solved —
 * frozen at its authored value with no warning, and the sheet reported feasible on a design never
 * solved.
 */
export function constraintProblem(params: readonly SheetVar[], open?: OpenRange): string | null {
  return constraintIssue(params, open)?.message ?? null;
}

/**
 * Whether a solved or held param that states no `min`/`max` may go without them: the engine reads
 * its range from what the sheet is — a node's voltage from the wiring, a device's length from the
 * table (see RangeSource) — or, where it cannot, why not. A param this does not clear needs a range
 * of its author's. The default clears none.
 */
export type OpenRange = (p: SheetVar) => { ok: true } | { ok: false; why?: string };

/** Items joined for a sentence: `a`, `a and b`, `a, b and c`. */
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

/** Whether the params a constraint problem names lack a decision or carry two: a param with
 *  more than one of a design constraint, a solveFor and a hold carries two. */
export function declarationWhy(
  doc: Pick<SheetDoc, 'params'>,
  names: readonly string[],
): 'decision-missing' | 'decision-twice' {
  const twice = doc.params.some(
    (p) =>
      names.includes(p.name) &&
      [p.designConstraint !== undefined, p.solveFor !== undefined, p.hold !== undefined].filter(
        Boolean,
      ).length > 1,
  );
  return twice ? 'decision-twice' : 'decision-missing';
}

/** The one end that a typed range leaves out, for a value that has no range of its own: the value, the
 *  end, and its unit. */
export interface MissingEnd {
  readonly name: string;
  readonly end: 'minimum' | 'maximum';
  readonly unit?: string;
}

/** The end that the typed range of `p` leaves out, where it states exactly one. */
const missingEnd = ({ name, unit, min, max }: SheetVar): MissingEnd[] => {
  const [low, high] = [Number.isFinite(min), Number.isFinite(max)];
  return low === high
    ? []
    : [{ name, end: low ? 'maximum' : 'minimum', ...(unit === undefined ? {} : { unit }) }];
};

/** constraintProblem with the params it is about — what a failed solve names as its unknowns. A
 *  problem that every one of several params shares is said once, naming them all, so an author
 *  fixes the document in one pass rather than one param per run. */
export function constraintIssue(
  params: readonly SheetVar[],
  open: OpenRange = () => ({ ok: false }),
): { params: string[]; message: string; range?: true; missing?: readonly MissingEnd[] } | null {
  /** Each of `ps` that states no range and may not go without one, with why no range could be
   *  read for it where that is known. */
  const rangeless = (ps: readonly SheetVar[]): { p: SheetVar; why?: string }[] =>
    ps.flatMap((p) => {
      if (ranged(p)) return [];
      const o = open(p);
      return o.ok ? [] : [{ p, ...(o.why ? { why: o.why } : {}) }];
    });
  /** The params of `need` refused for their missing range. */
  const needsRange = (need: readonly { p: SheetVar; why?: string }[]) => {
    const many = need.length > 1;
    const ps = need.map((n) => n.p);
    // Where the tables or the circuit would give a range and could not, the reason says more.
    const missing = need.flatMap((n) => (n.why ? [] : missingEnd(n.p)));
    return {
      ...rangeIssue(
        ps,
        missing.length === ps.length
          ? missing.map((m) => `${m.name} has no ${m.end}. Type one.`).join(' ')
          : `${andList(ps.map((p) => p.name))} ${many ? 'have' : 'has'} no range to search. ` +
              `Give ${many ? 'each of them' : 'it'} a range, with its minimum below its maximum.` +
              need
                .flatMap((n) => (n.why ? [` No range is known for ${n.p.name}: ${n.why}.`] : []))
                .join(''),
      ),
      ...(missing.length === ps.length ? { missing } : {}),
    };
  };
  const issue = (p: SheetVar | readonly SheetVar[], message: string) => ({
    params: (Array.isArray(p) ? p : [p]).map((q: SheetVar) => q.name),
    message,
  });
  /** An issue that is a missing range: the params have no range to be searched in. */
  const rangeIssue = (p: readonly SheetVar[], message: string) => ({
    ...issue(p, message),
    range: true as const,
  });
  const half = params.find((p) => p.designConstraint !== undefined && !constrained(p));
  if (half)
    return issue(
      half,
      `param "${half.name}": its design constraint needs both lhs and rhs — half-written, it would freeze the ` +
        `param without solving it`,
    );
  const constrainedParams = params.filter(constrained);
  const both = constrainedParams.find((p) => torn(p));
  if (both)
    return issue(
      both,
      `param "${both.name}" has a design constraint and also carries solveFor — the two would fight over ` +
        `it; keep one relation`,
    );
  const unranged = rangeless(params.filter((p) => torn(p) || constrained(p)));
  if (unranged.length) return needsRange(unranged);
  const held = params.filter(holds);
  const twice = held.find((p) => p.designConstraint !== undefined || torn(p));
  if (twice)
    return issue(
      twice,
      `param "${twice.name}" carries hold and also has a design constraint or carries solveFor — a param ` +
        `takes one of the three`,
    );
  const loose = rangeless(held);
  if (loose.length) return needsRange(loose);
  const shapeless = held.find((p) => additiveCoefficient(p.hold, p.name) === undefined);
  if (shapeless)
    return issue(
      shapeless,
      `param "${shapeless.name}": hold "${shapeless.hold}" must be a sum of terms in which ` +
        `${shapeless.name} appears exactly once, bare or times a number — write any other ` +
        `relation as a design constraint`,
    );
  return null;
}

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

/**
 * A bind-any-2 device declaration: EXACTLY two bound quantities (each an expression
 * string, so e.g. gm = "2*pi*GBW*CL" works), plus the length L. At most one of them may
 * set the operating point — see BINDABLE / OP_SELECTORS in device/ for the rule. Drives
 * sizeDevice against the panel's active device.
 *
 * `vds`/`vsb` declare the device's OPERATING POINT on those axes (expression strings,
 * signed — matching the table's axis convention, so a PMOS vds is negative). Sizing
 * inverts gm/ID along vgs and needs every other axis collapsed to a point; declaring
 * the point here makes the bias an authored, persisted, sweepable part of the design
 * instead of a hidden host-side slice (a cascode's low-vds gds differs ~4–5× from the
 * mid-supply value, so an undeclared bias silently overstates gain). A `vsb` left undeclared
 * takes its namespace default and is reported as ASSUMED (see SizingReport.assumed). `vds` has
 * no honest default, so every sized device states its drain voltage — as `vds`, or as a diode
 * connection — and one that states neither fails the sizing on any table (see statesDrain).
 *
 * A device is sized only on a table that carries what its givens use. A bias declared on an
 * axis the table does not sweep is sized where the table was taken — its one value on that axis,
 * or vsb = 0 for a table with no `vsb` column — and nowhere else: any other value, and a diode
 * connection on a table with no vds sweep, fails the sizing with the reason. `L` on a table
 * taken at one length is held to the same rule, and so is the default an undeclared `vsb`
 * takes: on a table taken at one other body bias, the sizing fails until `vsb` is declared.
 */
export interface SheetGivens {
  L: string;
  gm?: string;
  gm_id?: string;
  id?: string;
  /** Width-first sizing (unit devices, mirror ratios, layout-constrained flows):
   *  W may stand in as one of the two bound quantities. */
  W?: string;
  /** Spec-first sizing: these pin the operating point exactly as gm_id does (each is
   *  width-invariant), so an author can give the requirement they actually have — a
   *  transit frequency or an intrinsic gain — instead of solving for the gm/ID that
   *  meets it. Exactly one operating-point quantity may be given. */
  ft?: string;
  gm_gds?: string;
  av0?: string;
  vstar?: string;
  /**
   * The device's GATE-SOURCE VOLTAGE, given rather than reported. It is an operating-point
   * quantity like the ones above — it fixes where on the curve the device sits and says
   * nothing about its size — but the spec it states is structural rather than a target: two
   * devices whose gates are one wire and whose sources are one node are at one vgs, whatever
   * the table, the corner or the temperature. `{ W: "K*ref__W", vgs: "ref__vgs" }` is a
   * current mirror written down exactly; the same mirror written as a shared `gm_id` is an
   * approximation that only holds while both devices read the same table at the same bias.
   *
   * Signed in the table's own axis convention, so a signed-export PMOS gate voltage is
   * negative — the same convention `vds`/`vsb` already use.
   *
   * Legal alongside `diode: true`. The two statements are independent and both hold: the
   * connection collapses the vds axis onto the vds = vgs diagonal, and the given vgs then names
   * the point on that diagonal. It is `vds` a diode connection excludes, because that one
   * would name the same coordinate twice.
   */
  vgs?: string;
  vds?: string;
  vsb?: string;
  /**
   * The device is DIODE-CONNECTED: gate tied to drain, so `vds = vgs` by wiring rather than by
   * choice. Declaring it collapses the vds axis onto that diagonal, which is the honest way to
   * write a diode — the alternative is a param holding a guess at the drop plus an advisory check
   * reminding the author to retune it, which makes every number downstream depend on how
   * carefully somebody re-typed a voltage. Mutually exclusive with a declared `vds`, since the
   * connection already fixes it.
   */
  diode?: boolean;
  /**
   * The region the device must operate in: `saturation`, `triode` (a switch), or `none` for no
   * requirement. A device whose givens leave it out must be in saturation. The requirement is a
   * physical check with the id `region` among the device's own check results: `abs(vds) >= vdsat`
   * for saturation and `abs(vds) <= vdsat` for triode, with `vds` the drain-source voltage the
   * device was sized at and `vdsat` the sizing's own. It gates like an authored physical check, and reads
   * `na` on a table with no `vdsat` column. A diode-connected device has no such check and may not
   * state saturation or triode, because its drain is its gate (see regionRequirement).
   */
  region?: Region | 'none';
}

/** The regions of operation a device may be required to stay in (see SheetGivens.region). */
export type Region = 'saturation' | 'triode';
/** The words `region` may be written as: a region, or `none` for no requirement. */
export const REGIONS: ReadonlySet<string> = new Set<Region | 'none'>([
  'saturation',
  'triode',
  'none',
]);

/** The id of the check that a device's region requirement adds to it (see SheetGivens.region). */
export const REGION_CHECK_ID = 'region';
/** The id of the check that a device is wide enough to be drawn (TableMeta.minWidth). */
export const MIN_WIDTH_CHECK_ID = 'min-width';
/** The id of the check of an ideal current source starts with this, and its name follows. */
export const SOURCE_CHECK_ID = 'voltage across ';

/**
 * The region a device must operate in, and whether the sheet left it to the default, which is
 * saturation. Undefined where nothing is required: no device, `region: "none"`, or a
 * diode-connected device that states no region. The one reading of `region` that the evaluation,
 * the sweep, the result's items and validation share. Give it the givens with a diode connection
 * the wires make already stated (see TransistorLine). A word that validation refuses is returned as
 * written, so that its check reads `na` and never passes.
 */
export function regionRequirement(
  givens: Pick<SheetGivens, 'region' | 'diode'> | undefined,
): { region: Region; byDefault: boolean } | undefined {
  if (!givens || givens.region === 'none') return undefined;
  if (givens.region !== undefined) return { region: givens.region, byDefault: false };
  return givens.diode === true ? undefined : { region: 'saturation', byDefault: true };
}

/** The id of a check that the engine adds. */
export type EngineCheckId = typeof REGION_CHECK_ID | typeof MIN_WIDTH_CHECK_ID;

/**
 * The checks the engine adds to a sheet's own beside the authored ones, from its givens: the region
 * check, where the device has a region requirement, and the check of the smallest width, on every
 * device. The second has a result only where the table gives a smallest width, which no sheet says.
 * Each is a physical check of that sheet, so it gates, sweeps and complies like an authored one, and
 * its id is reserved — an authored check may not take it, because results are keyed by id. The one
 * list the evaluation, the sweep's check collection and validation read.
 */
export function engineChecks(
  givens: Pick<SheetGivens, 'region' | 'diode'> | undefined,
): { id: EngineCheckId; kind: CheckKind }[] {
  if (!givens) return [];
  return [
    ...(regionRequirement(givens) ? [{ id: REGION_CHECK_ID, kind: 'physical' } as const] : []),
    { id: MIN_WIDTH_CHECK_ID, kind: 'physical' },
  ];
}

/** Which of the checks that the engine adds to a sheet with these givens has this id, if any. */
export const engineCheck = (
  id: string,
  givens: Pick<SheetGivens, 'region' | 'diode'> | undefined,
): EngineCheckId | undefined => engineChecks(givens).find((c) => c.id === id)?.id;

/** The bias axes the givens may declare — every namespace sweep axis except the inversion
 *  sweep (vgs) and the geometry axis (l). Derived from the axis flags so a table axis
 *  added to the namespace is automatically collapsible by a given or its namespace default,
 *  rather than
 *  dying on the sizer's extra-axis error because a hand-copied list went stale.
 *
 *  vgs stays out even though the givens may now name it, and the exclusion is load-bearing: a
 *  bias axis is SLICED before sizing, which would collapse the very axis the sizing works
 *  along and leave nothing to place an operating point on. vgs reaches GIVENS_KEYS as a
 *  BINDABLE selector instead, and is consumed by sizeDevice — never by applyGivensBias. */
export const BIAS_AXES: readonly string[] = BASE_QUANTITIES.filter(
  (q) => q.axis && q.key !== 'vgs' && q.key !== 'l',
).map((q) => q.key);

/** Every EXPRESSION-valued key `givens` may carry besides `L` — the bindable quantities plus the
 *  bias axes it may pin. Stated once beside the interface it describes, so a document sanitizer
 *  can check parsed givens against the real shape instead of a copy that goes stale when BINDABLE
 *  grows (which is exactly how a legal fT given once got deleted on every reload). */
export const GIVENS_KEYS: ReadonlySet<string> = new Set<string>([...BINDABLE, ...BIAS_AXES]);

/** Givens keys that are FLAGS rather than expressions. Listed separately because a sanitizer has
 *  to type-check them differently, and because a flag silently failing a string test is the same
 *  reload-eating bug GIVENS_KEYS was introduced to stop. */
export const GIVENS_FLAGS: ReadonlySet<string> = new Set<string>(['diode']);

/** Givens keys whose value is one word from a fixed list rather than an expression (see
 *  SheetGivens.region). Kept apart from the expression keys for the reason GIVENS_FLAGS is: every
 *  walk that reads a given as an expression would otherwise read `saturation` as a name. */
export const GIVENS_WORDS: ReadonlySet<string> = new Set<string>(['region']);

/** Whether the givens key `k` holds an expression: every key but the flags and the words. */
export const givenIsExpression = (k: string): boolean =>
  !GIVENS_FLAGS.has(k) && !GIVENS_WORDS.has(k);

/**
 * Whether givens state the drain voltage: as `vds`, or as a diode connection, which fixes the drain
 * at the gate. Givens that do not size no device, on any table. A drain voltage is set by the node
 * the drain sits on, so neither the device nor its table has one to supply: a table taken at one
 * drain voltage, or with no `vds` column, would otherwise size the device from whatever point it
 * happens to hold, with nothing beside the result to say which.
 */
export const statesDrain = (givens: Pick<SheetGivens, 'vds' | 'diode'>): boolean =>
  // A blank `vds` states nothing, and only a literal `true` is a connection: a document read as
  // plain JSON can carry `"diode": "false"`, which must not pass for one.
  String(givens.vds ?? '').trim() !== '' || givens.diode === true;

// physical = a limit that must hold or the design is not physically possible. spec = a critical
// requirement of the application. One of either that fails makes the design non-compliant.
// advisory = a requirement that the designer marks as advisory. A miss is reported beside the
// verdict (Verdict.missed) and never decides it.
export type CheckKind = 'physical' | 'advisory' | 'spec';

/** True for the kinds that GATE feasibility. The one home for "hardness" — the leaf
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
 * (structured — the comparison itself is never parsed out of a string). `tolPct`
 * applies only to '=='; `justification` is an advisory note for a relaxed advisory check.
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
 * A block this sheet composes. The child is either a full SheetDoc embedded
 * inline (`doc`) or a reference to a library sheet (`ref` — a `folder/name` id, or the
 * bare name while it is unique; see resolve.ts). A ref is materialized into `doc` by
 * `resolveSheetRefs` BEFORE validation/evaluation, so those layers see an embedded
 * tree; a block that reaches evaluation docless fails closed. A block carrying both is an
 * already-resolved snapshot (`ref` is provenance; `doc` is authoritative). `params`
 * overrides the child's param VALUES with expressions evaluated in the PARENT's scope,
 * so a parent budget flows down (e.g. a shared length or current) — this is also the
 * customization channel for a ref'd child, whose internals belong to the library
 * sheet. An override can read whatever an equation of the parent can, wherever the file has it: the
 * parent's params and equations, what any other block provides, and the quantities of the parent's
 * own device. So a block can carry a value that another block derives (a cascode branch taking the
 * input pair's sized current). Values that read each other have no order, so they are withheld.
 * `device` names the device table the child sizes against (by id); absent ⇒ the child inherits the
 * parent's table.
 *
 * The child exposes its `provide`d names to the parent as flat scalars `name__key`
 * (the engine has no member access, so the join is a `__` separator — neither the block
 * `name` nor a provided key may contain `__`). The values that cross a block boundary are
 * scalars only: the parent references child outputs and writes its own author math over them.
 * A block's `nodes` say which of the parent's wires the child's device sits on; they are checked
 * against the sized result and never change it.
 */
export interface SheetBlock {
  name: string;
  doc?: SheetDoc;
  ref?: string;
  device?: string;
  /** Set for one run by bindDeclaredPolarity, never stored: the block declares a channel type and
   *  names no device, and the loaded devices of that type in the run's process do not settle which
   *  it is — none (`candidates` empty) or several (their names). The engine withholds the block
   *  and says which, with the fix. */
  channel?: {
    readonly polarity: 'n' | 'p';
    readonly candidates: readonly string[];
    /** The process the candidates were looked up in; absent where none is declared. */
    readonly process?: string;
  };
  params?: Record<string, string>;
  /**
   * The wires the child's device sits on, named in THIS sheet's namespace: one placement
   * `{d, g, s, b}`, or a list of placements of the one sizing (see DeviceNodes). Only a child
   * that sizes a device takes it, and only when the child does not wire its own device itself.
   * A format-version-2 key (see SheetDoc.formatVersion).
   */
  nodes?: SheetNodes;
  /**
   * How a sub-sheet that wires itself connects to this sheet: every port the child declares,
   * mapped to a wire here or to `null` (left open). The child's wiring then joins this sheet's walk:
   * a mapped port IS the wire it is mapped to, and every other wire of the child is its own,
   * spelt `block__wire`. A child that does not wire itself is wired by `nodes` instead; a block
   * may not carry both.
   */
  ports?: Record<string, string | null>;
  /** The simplifications this block and every block below it are read under on the simplified
   *  circuit (see SheetDoc.simplifications). A typed drain voltage reads this sheet's typed
   *  params. */
  simplifications?: SheetSimplification[];
}

/**
 * The four terminals of one placement of a sized device, each named by a wire: drain, gate,
 * source and body. A wire is an identifier in the sheet's namespace; `gnd` is the reference at
 * potential 0 and every other wire is an ordinary name. The names are identities only — a wire's
 * level is never written here: it is held in `levels` or derived, for checking, from the
 * devices on it.
 *
 * Two wires being the same name is a statement about the circuit with consequences: `g == d` is
 * a diode connection, which reads the device's table along its vds = vgs diagonal exactly as
 * `diode: true` does; `g == s` is the real constraint vgs = 0, which `intent: "off"` declares
 * deliberate (it silences only the accidental-short warning); `d == s` makes the device a capacitor
 * where its givens state `region: "none"`, a width and a gate voltage, and is refused elsewhere.
 */
export interface DeviceNodes {
  d: string;
  g: string;
  s: string;
  b: string;
  intent?: 'off';
}

/** One placement, or several placements of the same sizing (a matched pair written once). A
 *  list shares one operating point only where the DC walk shows every placement at the same
 *  gate, drain and body voltage; it may not mix diode-connected and other placements. */
export type SheetNodes = DeviceNodes | DeviceNodes[];

export type Terminal = 'd' | 'g' | 's' | 'b';

/** The terminals of a placement, in the order they are reported. */
export const TERMINALS: readonly Terminal[] = ['d', 'g', 's', 'b'];

/** The exact key set of a placement. */
export const NODE_KEYS: ReadonlySet<string> = new Set([...TERMINALS, 'intent']);

/** The reference wire: potential 0 everywhere, never listed in `levels`. */
export { GROUND } from '@gmid/circuit-drawing';

/** The document format this engine writes. A document with no `formatVersion` is read in the
 *  earlier format; one that states another number is not read (see SheetDoc.formatVersion). */
export const FORMAT_VERSION = 2;

/** The format version of the sheet file, which `src/sheet/file` reads and writes. */
export const FILE_VERSION = 3;

/**
 * A passive or ideal source between two wires. `I` drives `value` amperes from `between[0]` to
 * `between[1]`; `V` holds V(between[0]) - V(between[1]) = value; `R` and `C` are symmetric. The
 * value is a number or an expression that reads only configuration (see configEligibility). A `C`, and
 * an `R` in series with one, carry no DC current, so their values may read any result too (see
 * noDcCurrentEligibility). The wiring walk reads a `V` as a relation like a placement's and an `I` as
 * a current in the balance. A wire that a `V` or any other `R` touches carries a current the walk
 * cannot read and is not balanced.
 */
export interface SheetElement {
  name: string;
  kind: 'R' | 'C' | 'I' | 'V';
  between: [string, string];
  value: number | string;
}

export const ELEMENT_KEYS: ReadonlySet<string> = new Set(['name', 'kind', 'between', 'value']);
export const ELEMENT_KINDS: ReadonlySet<string> = new Set(['R', 'C', 'I', 'V']);

/** A small-signal analysis a sheet asks for by name. Accepted and shape-checked; not yet
 *  evaluated. Coefficient maps are `{wire: number}` with literal numbers. */
export type SheetAnalysis =
  | {
      name: string;
      kind: 'gain';
      in: Record<string, number>;
      out: Record<string, number>;
      at: number | string;
      as?: 'mag' | 'db' | 'phase';
    }
  | {
      name: string;
      kind: 'impedance';
      node: string;
      at: number | string;
      as?: 'mag' | 'real' | 'imag' | 'phase';
    }
  | {
      name: string;
      kind: 'noise_in';
      in: Record<string, number>;
      out: Record<string, number>;
      at: number | string;
      breakdown?: boolean;
    };

/** Per analysis kind: the keys it requires, the keys it may carry, and the words `as` takes. */
export const ANALYSIS_SHAPES: Readonly<
  Record<
    string,
    { required: readonly string[]; optional: readonly string[]; as?: readonly string[] }
  >
> = {
  gain: {
    required: ['name', 'kind', 'in', 'out', 'at'],
    optional: ['as'],
    as: ['mag', 'db', 'phase'],
  },
  impedance: {
    required: ['name', 'kind', 'node', 'at'],
    optional: ['as'],
    as: ['mag', 'real', 'imag', 'phase'],
  },
  noise_in: { required: ['name', 'kind', 'in', 'out', 'at'], optional: ['breakdown'] },
};

/** Maximum composition nesting depth — a backstop against a pathologically deep
 *  authored tree (embedded docs form a finite tree, so this is a sanity cap, not a
 *  cycle guard). Shared by the evaluator and the validator. */
export const MAX_BLOCK_DEPTH = 8;

/** A param solved for the value it names (see SheetVar.solveFor) — the ONE definition of
 *  "torn", mirroring how `sweepable` owns the notion of a free slider variable. A type guard,
 *  so a caller that narrows gets `solveFor` as a plain string instead of casting it. */
export function torn(p: SheetVar): p is SheetVar & { solveFor: string } {
  return typeof p.solveFor === 'string' && p.solveFor !== '';
}

/** Whether the engine finds the value of a param, and the author does not type it. In a sheet file the
 *  value is then `find`. In the earlier format the param has a relation of its own (solvedRelation). A
 *  value to find can also follow from the circuit without a search, so a reader that needs the relation
 *  asks for that. (`sweepable` keeps its own structural test on purpose: it must also refuse to sweep a
 *  MALFORMED design constraint, which the shape guards here deliberately reject so constraintProblem can
 *  name it.) */
export function engineSolved(p: SheetVar & { readonly open?: string }): boolean {
  return torn(p) || constrained(p) || p.open === 'find';
}

/** A choice given to the search (see SheetVar.prefer): it is evaluated at the value found for it. */
export const finds = (p: SheetVar): p is SheetVar & { prefer: 'min' | 'max' } =>
  p.prefer === 'min' || p.prefer === 'max';

/** Whether a sheet file has an expression or nothing yet in place of the number of a value. */
const hasNoNumber = (p: LinedVar): boolean => p.expr !== undefined || p.open === 'empty';

/** `doc` with each param that `values` names typed at its value: whoever sets a choice that is given
 *  to the search decides it in the search's place, as a sweep's sample or a parent's override does.
 *  So it leaves the order of the searches too. The value also stands in place of an expression. */
function typedAt<D extends Pick<SheetDoc, 'params' | 'findOrder'>>(
  doc: D,
  values: Readonly<Record<string, number>>,
): D {
  const typed = (name: string): boolean => Object.prototype.hasOwnProperty.call(values, name);
  const params = doc.params.map((p) => {
    if (!typed(p.name)) return p;
    const value = values[p.name];
    if (hasNoNumber(p)) {
      const { open: _open, expr: _expr, ...rest } = p as LinedVar;
      return { ...rest, value };
    }
    if (p.prefer === undefined) return { ...p, value };
    const { prefer: _prefer, range: _range, found: _found, ...rest } = p;
    return { ...rest, value };
  });
  if (!Array.isArray(doc.findOrder)) return { ...doc, params };
  const { findOrder, ...rest } = doc;
  const order = findOrder.filter((n) => !typed(n));
  return { ...rest, params, ...(order.length ? { findOrder: order } : {}) } as D;
}

/** What a sheet and the sheets of its blocks set, in a document as in its lines (LinedSheet). */
interface ValueTree extends Pick<SheetDoc, 'params' | 'findOrder'> {
  readonly blocks?: readonly ValueBlock[];
}
interface ValueBlock extends Pick<SheetBlock, 'params'> {
  readonly doc?: ValueTree;
}

/**
 * The sheet as it is evaluated: each choice given to the search, on this sheet and in its blocks,
 * at the value found for it, and at no number where none was found (see `not-found` in states.ts).
 * A choice a parent sets is the parent's, so nothing is found for it there. Applying it twice changes
 * nothing. The sheet is returned as it is where no choice is given to the search.
 */
export function withFound<D extends ValueTree>(doc: D): D {
  const list: unknown = doc.params;
  if (!Array.isArray(list)) return doc;
  let changed = false;
  const params = doc.params.map((p) => {
    if (!isObject(p) || !finds(p)) return p;
    const value = Number.isFinite(p.found?.value) ? p.found!.value : NaN;
    if (Object.is(value, p.value)) return p;
    changed = true;
    return { ...p, value };
  });
  const blocks = Array.isArray(doc.blocks)
    ? doc.blocks.map((b: ValueBlock) => {
        if (!b?.doc) return b;
        const own = b.doc.params;
        const set = Array.isArray(own)
          ? own.filter((p) => isObject(p) && finds(p) && blockOverride(b, p.name) !== undefined)
          : [];
        const inner = withFound(
          set.length
            ? typedAt(b.doc, Object.fromEntries(set.map((p) => [p.name, p.value])))
            : b.doc,
        );
        if (inner === b.doc) return b;
        changed = true;
        sameStructure(inner, b.doc);
        return { ...b, doc: inner };
      })
    : doc.blocks;
  if (!changed) return doc;
  const out = { ...doc, params, ...(blocks ? { blocks } : {}) };
  // Only typed values differ, so the structural analysis is shared.
  sameStructure(out, doc);
  return out;
}

/** Whether a param states a finite range, min below max: what a slider sweeps, and what a solved
 *  or held param is searched in. */
export const ranged = (v: { min?: number; max?: number }): v is { min: number; max: number } =>
  Number.isFinite(v.min) && Number.isFinite(v.max) && (v.min as number) < (v.max as number);

/** Why a sweep cannot move a value: the sheet has no value of that name, the engine finds the value, or
 *  the value has no two ends to move between. */
export type NoSweep = 'no-value' | 'found' | 'no-ends';

type Swept = Partial<SheetVar> & { readonly open?: string };

/** Why a sweep cannot move `v`, or undefined where it can (sweepable). A param that the engine solves is
 *  not set by anyone, and its min/max are the range it is searched in, not slider bounds. So it is
 *  excluded, except a length that the search only prefers short or long. */
export function noSweepOf(v: Swept | undefined): NoSweep | undefined {
  if (!v) return 'no-value';
  if (v.solveFor || v.designConstraint || (v.open === 'find' && !v.prefer)) return 'found';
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

/**
 * A parent's override of its child's param `name`, as the child reads it: own keys only (so a
 * param named `constructor` is not read as overridden by every override object), a string, and
 * not a param the engine solves — a solved param's value is the engine's answer whatever the
 * parent writes. Undefined where there is none.
 */
export function blockOverride(block: ValueBlock, name: string): string | undefined {
  const over = block.params;
  if (!over || !Object.prototype.hasOwnProperty.call(over, name)) return undefined;
  const src: unknown = over[name];
  const p = block.doc?.params.find((q) => q.name === name);
  return typeof src === 'string' && p && !engineSolved(p) ? src : undefined;
}

/** The author's implementation knobs: the params declared 'choice' that the engine does not
 *  solve — the set a designer re-balances, as opposed to 'spec' params, which state the
 *  requirement. The ONE definition, so the sensitivity readout and any search that ranks knobs
 *  through it can never disagree about which params are in play. Not filtered by `sweepable`:
 *  a knob with no authored range is still a choice, and only a caller that needs a slider
 *  range (a sweep, a scan) adds that filter. */
export function choiceKnobs(doc: Pick<SheetDoc, 'params'>): SheetVar[] {
  return doc.params.filter((p) => p.role === 'choice' && !engineSolved(p));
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

/** The flat names a block injects into its parent's scope: exactly what its `provides`
 *  declare, each joined to the block name. A ref-only block (no embedded doc yet) injects nothing
 *  — its provides arrive at resolution. One spelling of "a block exposes only what it provides". */
export const providedNames = (u: SheetBlock): string[] =>
  (u.doc?.provides ?? []).map((k) => joinProvide(u.name, k));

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

/** Every name a sized device puts in its sheet's scope: the namespace quantities, the selectors,
 *  what the sizer adds beside them (SIZING_SCALARS), and the table's own scalars. */
export const DEVICE_NAMES: ReadonlySet<string> = new Set([
  ...BASE_KEYS,
  ...DERIVED_QUANTITIES.map((d) => d.key),
  ...BINDABLE,
  ...SIZING_SCALARS,
  ...META_PUBLISHED,
]);

/**
 * A private deep copy of a sheet document — the one clone every caller uses before editing a
 * document it does not own, since `withParams` copies the params array and leaves the checks,
 * equations and blocks aliased to the original.
 *
 * JSON rather than `structuredClone`, and both halves of that choice matter. A sheet edited in
 * the app is a reactive proxy, which `structuredClone` refuses outright. And JSON turns a
 * non-finite param value into `null` on the way through — harmless where validation refuses
 * both anyway, but the reason this is a SHEET clone and not a general-purpose one.
 */
export const cloneDoc = (doc: SheetDoc): SheetDoc => JSON.parse(JSON.stringify(doc)) as SheetDoc;

/** Clone a doc with the named params' VALUES overridden — the one override mechanism the
 *  sweeps and the range ends share, so a change to what an override must touch
 *  (e.g. clearing a solver field) has exactly one home. */
export function withParams<D extends Pick<SheetDoc, 'params' | 'findOrder'>>(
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
 *  (treeOf in structure.ts) and one conversion to transistor lines (linesOf in lines.ts). */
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

/** The cause (QAWarning.cause, SheetResult.withheld) a finding carries when it follows from the
 *  sheet's own device, which was not sized because the givens read it beyond its table: the name
 *  findings give that device. One level up the device is its block, so the cause becomes the
 *  block's path (prefixBlockWarning). */
export const OWN_DEVICE = 'givens';

/** A cause as the parent of block `blockName` names it: the block itself for its own device, the
 *  path below it for anything inside. */
export const causeInParent = (blockName: string, cause: string): string =>
  cause === OWN_DEVICE ? blockName : `${blockName}${PATH_SEP}${cause}`;

/** Re-attribute a composed child's warning to its block, so a rolled-up warning points at
 *  the offending one (and a child error still blocks the parent's closed feasibility). */
export function prefixBlockWarning(
  blockName: string,
  w: QAWarning,
  part: 'transistor' | 'block' = 'block',
): QAWarning {
  return {
    ...w,
    message: blockMessage(blockName, w.message, part),
    location: `${blockName}${PATH_SEP}${w.location ?? ''}`,
    ...(w.cause !== undefined ? { cause: causeInParent(blockName, w.cause) } : {}),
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
 * One end of the sheet's claimed operating range: one more full evaluation of THIS doc with the
 * named params' values overridden — each `set` expression evaluated against the base result —
 * whose outcome has its own verdict, which the verdict of the sheet also reads (see
 * RangeEndReport.state). The canonical use is the claimed common-mode range:
 * `{name: "cm-lo", set: {CM_dc: "CM_lo"}}` asks whether the design the base run produced still
 * holds at the low end, EXACTLY (its own constraint solve over the full stated range, its own
 * children) where a linearized advisory check could only estimate it. The devices are held at the
 * geometry the base run sized and only the bias re-settles, so the answer is about that design
 * and no other. Range ends check the ENDS, not the interior — the sweep remains the interval
 * authority. A composed child's range ends are not evaluated; the parent owns range claims.
 */
export interface SheetRangeEnd {
  name: string;
  /** param name → expression, evaluated in the BASE evaluation's scope */
  set: Record<string, string>;
  note?: string;
}

/**
 * One axis of the sheet's claimed operating range: a typed param that may take any value from `lo`
 * to `hi`. The axes together claim every corner of that box (see rangePoints): each corner is one
 * more evaluation of the design point's hardware, like a named range end, with every axis param set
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

/** One point the operating range claims: a corner of the axes, or a named range end. `set` maps
 *  each param it sets to the expression that sets it, still unevaluated, in the order the engine
 *  evaluates them (an axis after the axes its ends read). `corner` is the end each axis is at,
 *  in axis order; absent on a named end. */
export interface RangePoint {
  name: string;
  set: Record<string, string>;
  corner?: readonly { param: string; end: 'lo' | 'hi' }[];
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

/** The well-formed axes of a doc: entries with a string param and string ends. */
const axesOf = (doc: Pick<SheetDoc, 'operatingAxes'>): SheetAxis[] =>
  (Array.isArray(doc.operatingAxes) ? doc.operatingAxes : []).filter(
    (a) => isObject(a) && typeof a.param === 'string',
  );

/** Whether a param may be moved by an operating axis: a typed value of the sheet. A param the
 *  engine solves, or one that carries `hold`, is worked out again at every corner, so a value an
 *  axis gave it would be discarded. The one rule validation and the range editor share. */
export const axisEligible = (p: SheetVar): boolean => !engineSolved(p) && !holds(p);

/**
 * The axes in the order their ends can be evaluated: an axis after every axis whose param its `lo`
 * or `hi` reads, document order breaking ties. `cycle` names the axes, in reading order, that read
 * each other round a loop where there is no such order; `order` is then document order.
 */
export function axisOrder(doc: Pick<SheetDoc, 'operatingAxes'>): {
  order: SheetAxis[];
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
 * axes first, 2^n of them with the first axis slowest, then the named range ends in document order.
 * A corner is named by the end of each axis it is at (`VDD=lo,V(out)=hi`); a named end by its name.
 */
export function rangePoints(doc: Pick<SheetDoc, 'operatingAxes' | 'operatingRange'>): RangePoint[] {
  const axes = axesOf(doc);
  const { order } = axisOrder(doc);
  const corners: RangePoint[] = [];
  if (axes.length) {
    for (let i = 0; i < 2 ** axes.length; i++) {
      const corner = axes.map((a, k) => ({
        param: a.param,
        end: ((i >> (axes.length - 1 - k)) & 1 ? 'hi' : 'lo') as 'lo' | 'hi',
      }));
      const endOf = new Map(corner.map((c) => [c.param, c.end]));
      corners.push({
        name: corner.map(axisEndName).join(CORNER_SEP),
        set: Object.fromEntries(
          order.map((a) => [a.param, endOf.get(a.param) === 'hi' ? a.hi : a.lo]),
        ),
        corner,
      });
    }
  }
  const ends = (Array.isArray(doc.operatingRange) ? doc.operatingRange : []).map((e) => ({
    name: e?.name,
    set: isObject(e?.set) ? (e.set as Record<string, string>) : {},
  }));
  return [...corners, ...ends];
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

/** How a block names itself in a report or a warning: `givens` for the sheet's own device, the
 *  trimmed block path for anything below. One spelling, because a reader is meant to match a
 *  report's block against the warning that names the same one. */
export const blockPath = (path: string): string =>
  path === '' ? 'givens' : path.slice(0, -PATH_SEP.length);

/** How a finding names a device: the sheet's own, or a child by block path — the words a reader
 *  matches across warnings. */
export const deviceName = (d: string): string =>
  d === 'givens' ? "this sheet's own device" : `"${d}"`;

/** A sheet document — the authored model the GUI edits and persists verbatim. A leaf
 *  has no `blocks`; a composed sheet embeds blocks and references their `provide`d
 *  scalars. `provides` lists the names THIS sheet exposes to a parent (ignored at the top). */
export interface SheetDoc {
  title: string;
  /** A few sentences on what the sheet designs, its assumptions, and how to use it —
   *  the block comment a designer inheriting the sheet reads first. */
  description?: string;
  /**
   * The channel type of the device this sheet sizes. The DC walk reads it for the direction of the
   * device's current and the sign of its terminal voltages, and a child that names no device is
   * compared with the table it inherits. Absent: the device is read as n-channel, and validation
   * says so (an information finding, `sheet-polarity`); so does the walk's current balance.
   */
  polarity?: 'n' | 'p';
  params: SheetVar[];
  givens?: SheetGivens;
  equations: SheetEquation[];
  checks: SheetCheck[];
  blocks?: SheetBlock[];
  provides?: string[];
  operatingRange?: SheetRangeEnd[];
  /** The axes of the claimed operating range (see SheetAxis): every corner of them is checked
   *  before the named range ends. */
  operatingAxes?: SheetAxis[];
  /**
   * The document format. Absent: the earlier format, which knows none of the keys below — a
   * document in it is still read, but a sized device in it is refused until it is migrated, since
   * every device names its wiring (see wiringRefusal).
   * `2`: the format with a netlist — `nodes`, `levels`, `elements`, `ports`, `analyses`,
   * `feedback` and a param's `convention`. Any other number is a format this app does not read: such a document is
   * refused at import, and a stored copy is kept as it was stored and not evaluated. Stated per
   * document; an embedded child that states none is read in the earlier format.
   */
  formatVersion?: number;
  /**
   * `"none"`: the sheet is not a circuit — an abstract budget or a block-level estimate — and has
   * no wiring to check; exclusive with `levels`, `elements`, `analyses` and any block's `nodes`.
   * Otherwise, on a sheet that sizes a device, the wires that device sits on (see DeviceNodes);
   * a child's device is wired by its parent's block instead.
   */
  nodes?: SheetNodes | 'none';
  /**
   * The wires this sheet HOLDS, each at the level an expression gives it: supplies, references,
   * inputs, a bias the application applies. Every other wire's level is derived, for checking,
   * from the devices on it. Only a level the designer states may be written here (see
   * levelEligibility); `gnd` is 0 and is not listed.
   */
  levels?: Record<string, string>;
  /** Passives and ideal sources between wires (see SheetElement). */
  elements?: SheetElement[];
  /** The wires a parent may connect this sheet to (see SheetBlock.ports). A port is never
   *  reported as floating — its other end is outside the sheet — and a port of the sheet the walk
   *  runs on is not balanced, for the same reason. */
  ports?: string[];
  /** Small-signal analyses asked for by name (see SheetAnalysis). */
  analyses?: SheetAnalysis[];
  /**
   * The imposed wires a negative-feedback loop outside the sheet holds, each with the port that loop
   * drives: `{ "out": "vinn" }` says the application holds `out` at its level by driving `vinn`. Read
   * by the netlist export, which writes that loop and finds from the sized circuit which way the port
   * moves; the sizing does not read it.
   */
  feedback?: Record<string, string>;
  /**
   * The simplifications this sheet and every block below it are read under on the simplified
   * circuit (see SimplifiedReport). The sheet is still solved and judged on the full circuit; the
   * simplified circuit is solved beside it and reported apart. A declaration nearer a device wins.
   */
  simplifications?: SheetSimplification[];
  /** The order in which the choices given to the search (SheetVar.prefer) are found, by name: each
   *  one once. Required where there are two or more, because the order changes the result. */
  findOrder?: string[];
}

/**
 * The exact key set of every authored container, stated beside the interfaces they mirror so a
 * document sanitizer can walk a parsed object against the REAL shape. GIVENS_KEYS/GIVENS_FLAGS above
 * exist for the same reason and stay separate only because the givens' keys additionally split by
 * type (expression vs flag). A sanitizer keeping its own copy of this knowledge is the mechanism
 * that silently ate a legal fT given on reload — and would have eaten `designConstraint` and
 * `diode` — so any new field belongs HERE, in the same edit that adds it to its interface.
 *
 * The keys format version 2 adds come first, per container (WIRING_*_KEYS) — what a document in
 * the earlier format may not carry (see SheetDoc.formatVersion) — and the key sets spread them in.
 */
export const WIRING_DOC_KEYS: readonly string[] = [
  'nodes',
  'levels',
  'elements',
  'ports',
  'analyses',
  'feedback',
];
export const WIRING_BLOCK_KEYS: readonly string[] = ['nodes', 'ports'];
export const WIRING_VAR_KEYS: readonly string[] = ['convention'];
export const VAR_KEYS: ReadonlySet<string> = new Set<string>([
  'name', 'value', 'min', 'max', 'unit', 'role', 'note', 'label', 'displayUnit', 'solveFor',
  'designConstraint', 'hold', 'class', 'prefer', 'range', 'found',
  ...WIRING_VAR_KEYS,
]); // prettier-ignore
export const EQUATION_KEYS: ReadonlySet<string> = new Set<string>(['name', 'expr', 'unit', 'note']);
export const CHECK_KEYS: ReadonlySet<string> = new Set<string>([
  'id', 'kind', 'lhs', 'op', 'rhs', 'tolPct', 'justification', 'note', 'label', 'unit',
  'displayUnit',
]); // prettier-ignore
export const FOUND_KEYS: ReadonlySet<string> = new Set<string>(['value', 'for']);
export const BLOCK_KEYS: ReadonlySet<string> = new Set<string>([
  'name', 'doc', 'ref', 'device', 'params', 'simplifications', ...WIRING_BLOCK_KEYS,
]); // prettier-ignore
export const RANGE_END_KEYS: ReadonlySet<string> = new Set<string>(['name', 'set', 'note']);
export const OPERATING_AXIS_KEYS: ReadonlySet<string> = new Set<string>([
  'param',
  'lo',
  'hi',
  'note',
]);
export const DOC_KEYS: ReadonlySet<string> = new Set<string>([
  'title', 'description', 'polarity', 'params', 'givens', 'equations', 'checks', 'blocks',
  'provides', 'operatingRange', 'operatingAxes', 'formatVersion', 'simplifications', 'findOrder',
  ...WIRING_DOC_KEYS,
]); // prettier-ignore
/** Keys a block no longer carries in any format: the gate `wiring` of documents written before the
 *  netlist, which `nodes` state in format version 2. Named, so a document that still carries one
 *  is told how to migrate rather than seeing an unknown key. */
export const EARLIER_BLOCK_KEYS: readonly string[] = ['wiring'];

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

/** A block's evaluated summary, surfaced so the UI can show each child's title,
 *  verdict, and the scalar values it exposed — without re-evaluating the tree.
 *  `checks` (and nested `blocks`) carry the child's own check outcomes so a composed
 *  report or sweep can show WHICH check below the top sheet binds — otherwise a
 *  change of verdict caused by a child's check has no visible cause at the top. */
/**
 * A value that the engine calculates by itself, with the equation that gave it and what each part of the
 * circuit has in it. The capacitance of a node, which an expression reads as `C(mir)`, is one.
 */
export interface CalculatedValue {
  /** The name that the sheet reads it by. */
  readonly name: string;
  readonly unit: string;
  /** Absent where one of its parts has no value. */
  readonly value?: number;
  /** The equation as it was evaluated, in the names of the whole circuit, such as
   *  `M4.cgg + M3.cgg + M3.cdd - 2*M3.cgd + CL`. */
  readonly equation: string;
  readonly parts: readonly CalculatedPart[];
}

/** What one transistor or one component has in a calculated value. */
export interface CalculatedPart {
  /** The transistor or the component, by its path from the top of the circuit. */
  readonly of: string;
  /** For the capacitance of a node, the terminals of the transistor that are on the node. */
  readonly terminals?: readonly Terminal[];
  /** Its term of the equation as it was evaluated: `cgg + cdd - 2*cgd` by the names of its table, or the
   *  value of the component as its sheet writes it. */
  readonly term: string;
  readonly value?: number;
  /** The device of the table that a transistor is read on. */
  readonly table?: string;
  /** The lesser forms that the term uses. */
  readonly fallbacks?: readonly FallbackNote[];
  /** The column that the term reads and that the table lacks, so that it has no value. */
  readonly lacks?: string;
}

export interface SheetBlockReport {
  name: string;
  title: string;
  /** The child's own sized operating point (W, VGS, ID, bias) or its sizing error — so a
   *  composed view can show each block's sizing, not just the scalars it exposes upward.
   *  Absent for a child that has no givens or died before sizing. */
  sizing?: SizingReport;
  /** The device's full operating point where it was sized: every table quantity, base and
   *  derived, at its point, scaled to its width (see operatingPointOf). Present only on a run
   *  that asks for it (EvaluateOptions.operatingPoint), and only where the block sized. */
  point?: Record<string, number>;
  provides: Record<string, number>;
  /** Every number of a block of a sheet file, by the names that the sheet of the block reads, as in
   *  SheetResult.values. A corner check takes what stays in the block from here. */
  values?: Record<string, number>;
  /** What the engine calculates by itself for the expressions of the block (see SheetResult.calculated). */
  calculated?: readonly CalculatedValue[];
  checks: CheckResult[];
  blocks?: SheetBlockReport[];
  /** This block's own held expressions at this run (see SheetResult.holdValues). */
  holdValues?: Record<string, number>;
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
  /** The block's own solved params imposed at given values instead of solved (see
   *  SheetResult.imposed). */
  imposed?: string[];
  /** What the block's own requirements come to (see SheetResult.required). */
  required?: readonly RequiredValue[];
  /** This block's items with their statuses (SheetResult.items), named within the block. */
  items?: Item[];
  /** The verdict of the block at this point, in the words of one point, read from its own items and
   *  its own document. Its items are the run's list under the block's path (blockLists). Absent where
   *  the block was not calculated: its own sheet item is withheld. blockOver gives the verdict of the
   *  block over all points. */
  verdict?: Verdict<SizedVerdict>;
  /** How the simplified circuit reads the block's device, on a sheet whose tree declares a
   *  simplification: the declaration covering it (`read`; null where none does) and whether the
   *  device is diode-connected as stated, so the declaration leaves it as it is. Present only on a
   *  run that solved the simplified circuit (SheetResult.simplified), which read each declaration;
   *  absent on a block with no device of its own. */
  simplification?: { read: SimplificationRead | null; diode: boolean };
}

/** What a sheet whose wiring joins its parent's walk evaluated its own imposed levels and element
 *  values to, in its own scope — the numbers the parent's walk cannot read itself. A level or an
 *  element that did not evaluate is absent. */
export interface WiringValues {
  levels: Record<string, number>;
  elements: Record<string, number>;
}

/** The outcome of a sheet's DC wiring check. `not-applicable` is a sheet that declares
 *  `nodes: "none"`. `not-evaluated` is a check that did not run, and its report is neither clean
 *  nor with findings: the point has no sized design for it to read (see evaluateNode), or the
 *  document carries wiring keys in the earlier format, which does not read them. */
export type NodesState =
  'checked-clean' | 'checked-with-findings' | 'not-applicable' | 'not-evaluated';

/**
 * One sheet's DC wiring check: the relations its netlist states (each placement's gate, drain and
 * body voltage above its source; each imposed wire's level), checked for consistency after sizing.
 * Every number here is a reading of the sized design; none is fed back into it.
 */
export interface NodesReport {
  state: NodesState;
  /** Every wire reached from a seed (`gnd` and each imposed wire) through blocks that close, with the
   *  level it is reported at and the relations it was derived along. A seed is reported at its
   *  authored level. */
  levels: Record<string, { level: number; seed: boolean; via: string[] }>;
  /** Wires a seed reaches only through a block that does not close: never given a value. */
  tainted: string[];
  /** Groups of wires no seed reaches at all, each one missing statement. */
  floating: string[][];
  /** Each block of relations that does not close within NODE_TOL. */
  disputes: {
    relations: string[];
    closureError: number;
    chords: { relation: string; residual: number }[];
    seeds: string[];
  }[];
  /** The largest loop residual over every block: what "closes" is measured against. */
  closureError: number;
  /**
   * The constraints the netlist states beyond the sizing, counted by rank. `proven` counts the
   * loop equations that are linear in params and device quantities; `bound` counts them all,
   * including those with a term the count could not read (`undecided` names those terms). Each
   * equation that survives the count is listed with the relations it closes over, whether it
   * holds at this design point, and its residual.
   */
  dof: {
    proven: number;
    bound: number;
    constraints: { relations: string[]; residual: number; satisfied: boolean; proven: boolean }[];
    undecided: string[];
  };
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
  /** Each device placed more than once: whether its placements share one operating point. */
  placements: { device: string; shared: boolean; reason?: string }[];
  /** Relations the walk could not form, and why. */
  unresolved: string[];
  /** Sized devices on this sheet that name no wires. */
  unwired: string[];
  /** How many warnings and errors the check raised, here and in the blocks below. */
  findings: number;
  /** What the numbers above mean, in words: the closure error's meaning wherever a loop exists,
   *  the over-determination the rank count proves, and what it could not decide. */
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
  /** On a corner of the axes: the end each axis is at and the value it took, in axis order. */
  corner?: CornerKey;
  set: Record<string, number>;
  checks: CheckResult[];
  blocks?: SheetBlockReport[];
  solved: Record<string, number>;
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
  /** Blocks whose givens named neither a width nor a current, so this run held the base current
   *  by ASSUMPTION — an ideal source, since the sheet never said where the current comes from.
   *  Paths as warnings spell them (`givens` for the sheet's own device, the block path for a
   *  child). Reported rather than warned, like SizingReport.assumed: it is a property of what
   *  the author wrote down, and the fix is to author the current explicitly. */
  assumedSource?: string[];
  /** The run's items with their statuses (SheetResult.items). An end the engine did not calculate
   *  has one sheet item: withheld on the design point's items where the design point gives no
   *  design, or failed with the finding about its own entry. */
  items?: Item[];
  /** The end's verdict, from its items (endVerdict). Absent where the engine did not calculate
   *  the end: the design point gives no design, the design rests on an assumed voltage, or
   *  validation refused the end's entry. */
  verdict?: Verdict<SizedVerdict>;
  /** The operating points of the circuit at this end, and whether it leaves the one that is read here (see
   *  SheetResult). */
  operatingPoints?: OperatingPointsReport;
  leavesPoint?: SheetResult['leavesPoint'];
}

/**
 * Every declared range end, named the way a reader is told it: the quantity and value its `set`
 * fixes, then which end of the claimed range it is — `CM_dc = 900 mV, the low end of the claimed
 * CM_dc range`. The ONE place a range end is put into words, because its bare name (`cm-lo`) says
 * which end and not where it is, and a reader comparing two conditions needs the where.
 *
 * Each value is the one the run resolved (`reports`, RangeEndReport.set) where it has one; else an
 * expression that is a number, or names a param of the sheet the engine does not solve, reads that
 * value; else the expression is quoted as written. Which end: among the ends that fix the same
 * quantity, the one with the lowest value is the low end and the one with the highest the high
 * end. An end that is neither — the only one, a tie, one in between, a value not known — says its
 * authored name instead (`CM_dc = 1.2 V, range end cm-mid`). An end that fixes several quantities
 * names them all and is placed by the first. A corner of the operating axes names the value of
 * each axis param there (`VDD = 1.62 V, CL = 4 pF`), and adds the end of each axis it takes only
 * when one of those values is not known (`VDD = VDD_lo (low VDD)`). Keyed by the end's name; every corner and every declared end has an entry.
 */
export function rangeEndNames(
  doc: Pick<SheetDoc, 'params' | 'operatingRange' | 'operatingAxes'>,
  reports: readonly Pick<RangeEndReport, 'name' | 'set'>[] = [],
): Map<string, string> {
  const points = rangePoints(doc);
  const ends = points.filter((p) => !p.corner);
  const params = new Map((Array.isArray(doc.params) ? doc.params : []).map((p) => [p.name, p]));
  const valueOf = (expr: string, resolved: number | undefined): number | undefined => {
    if (resolved !== undefined && Number.isFinite(resolved)) return resolved;
    const text = String(expr).trim();
    const literal = text === '' ? NaN : Number(text);
    if (Number.isFinite(literal)) return literal;
    const p = params.get(text);
    return p && !engineSolved(p) && Number.isFinite(p.value) ? p.value : undefined;
  };
  const fixed = ends.map((e) => {
    const report = reports.find((r) => r.name === e.name);
    return Object.entries(isObject(e.set) ? e.set : {}).map(([param, expr]) => ({
      param,
      expr: String(expr),
      value: valueOf(String(expr), report?.set[param]),
    }));
  });
  const names = new Map<string, string>();
  const quantity = (param: string, expr: string, resolved: number | undefined): string => {
    const value = valueOf(expr, resolved);
    const is =
      value === undefined ? withAddresses(expr) : formatQuantity(value, params.get(param)?.unit);
    return `${addressOf(param)}${UNIT_SPACE}=${UNIT_SPACE}${is}`;
  };
  // A corner is placed by its axes: the end of each axis it takes, in axis order. Its values name
  // it; where a value is not known, or two corners would read the same (an axis whose two ends
  // are equal), it also says which end of each axis it takes.
  const cornerNames: { name: string; values: string; which: string; known: boolean }[] = [];
  for (const c of points) {
    if (!c.corner) continue;
    const report = reports.find((r) => r.name === c.name);
    const quantities = c.corner.map(({ param }) =>
      quantity(param, c.set[param], report?.set[param]),
    );
    // The values place the corner; only where one is not known does it also say which end.
    const known = c.corner.every(
      ({ param }) => valueOf(c.set[param], report?.set[param]) !== undefined,
    );
    const which = c.corner
      .map((k) => `${k.end === 'lo' ? 'low' : 'high'} ${addressOf(k.param)}`)
      .join(', ');
    cornerNames.push({ name: c.name, values: quantities.join(', '), which, known });
  }
  for (const c of cornerNames) {
    const unique = cornerNames.every((o) => o === c || o.values !== c.values);
    names.set(c.name, c.known && unique ? c.values : `${c.values} (${c.which})`);
  }
  ends.forEach((e, i) => {
    const first = fixed[i][0];
    const peers = first
      ? fixed.flatMap((f) => f.filter((q) => q.param === first.param && q.value !== undefined))
      : [];
    const values = peers.map((q) => q.value as number);
    const once = (v: number): boolean => values.filter((w) => w === v).length === 1;
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const end =
      first?.value === undefined || values.length < 2 || lo === hi
        ? undefined
        : first.value === lo && once(lo)
          ? 'low'
          : first.value === hi && once(hi)
            ? 'high'
            : undefined;
    const quantities = fixed[i].map(({ param, expr, value }) => quantity(param, expr, value));
    const which = end
      ? `the ${end} end of the claimed ${addressOf(first.param)} range`
      : `range end ${e.name}`;
    names.set(e.name, [...quantities, which].join(', '));
  });
  return names;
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
  text: string; // human-readable "lhs op rhs"
  lhsValue: number;
  rhsValue: number;
  margin: number;
  marginPct: number;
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

/** A node with its voltage and the range that it can take. An end is absent where nothing limits it. */
export interface NodeInRange {
  readonly node: string;
  readonly volts: number;
  readonly least?: number;
  readonly most?: number;
}

/** The voltage of a node as the V_GS of transistors in series, from a node that has it in another way. */
export interface VoltageFrom {
  readonly node: string;
  readonly volts: number;
  readonly gates: readonly { readonly part: string; readonly vgs: number }[];
}

/** The margin of a check as text reads it: relative to its limit, and, for a check that compares
 *  the headroom of a transistor (`region`, `transistor`) or the voltage across a source (`currentSource`),
 *  also the margin in volts. */
export interface CheckMargin {
  marginPct: number;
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
  ...(c.region ? { region: c.region } : {}),
  ...(c.transistor !== undefined ? { transistor: c.transistor } : {}),
  ...(c.currentSource !== undefined ? { currentSource: c.currentSource } : {}),
  ...(voltsOf(c) !== undefined ? { margin: c.margin } : {}),
});

/**
 * The headline of the sized operating point for display, or an error when the sizing
 * could not be solved (out-of-range gm/ID, missing characterization width, no device).
 * The full operating point (gm, gm/ID, ceiling, feasible, vstar, …) reaches equations and
 * checks through the merged `values` map, so it is not duplicated here.
 */
export interface SizingReport {
  ok: boolean;
  W: number;
  /** The length the givens resolved to — what the sizing was ASKED for (a length beyond the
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
  /** The lowest and the highest gm/ID that the table gives at this length and at the voltages the
   *  device is read at. Present on a sizing that succeeded. */
  gmIds?: readonly [number, number];
  /** The operating-point coordinates the table was sliced at before sizing (per bias
   *  axis, signed) — declared in the givens, or defaulted for body bias. Absent when the
   *  table needed no reduction. Makes the sizing bias visible in reports. */
  bias?: Record<string, number>;
  /** Bias axes this block must declare: `vds` where its givens state neither a drain voltage
   *  nor a diode connection, on any table (it varies per device and has no default), and `vsb`
   *  where the table does not answer for its default of 0, body-grounded. Present only on a
   *  sizing that failed at the operating point — a given that did not resolve, or givens that
   *  do not size at all, is reported alone — so the UI can offer an in-place fix. */
  needs?: string[];
  /** A sizing that failed because a quantity is not a positive finite number: which, and its value.
   *  It is one that the sizing derives at the operating point the table gives, or one of the two that
   *  it was given (`isGiven`). */
  notPositive?: { quantity: string; value: number; isGiven?: true };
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
  /** A device that is not sized because a value its givens read follows from the device itself, and no
   *  search closes the loop: the quantities on it, by their paths. */
  loop?: readonly string[];
  /** Bias axes whose coordinate the engine ASSUMED (the namespace default) because the givens
   *  left them undeclared — an authored operating point and a filled-in one must be tellable
   *  apart. Reported rather than warned, so the UI can mark it in place; see
   *  docs/sheet-format.md for when the default is wrong and why this is not a warning. */
  assumed?: string[];
  /** What the givens asked of the table beyond the data it holds — a bias (`vds`, `vsb`), the
   *  length, a bound gate voltage, a diode connection that settles off the characterized
   *  diagonal, or a target the inverse lookup cannot reach — one record each (see OutsideTable),
   *  with `device` `givens`. Present only on a sizing that failed for that reason: such a device
   *  is not sized, everything that reads it is withheld with the device as its cause, and the
   *  point it belongs to has no answer (see outsideIn). */
  outside?: OutsideTable[];
  /** Axes the givens use and the table does not sweep (`vds`, `vsb`, `l`) — present only on a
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
  /** The small-signal property this sizing took larger for a sensitivity reading (see
   *  EvaluateOptions.perturb): present only where it was applied. */
  perturbed?: { key: string; factor: number };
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
  /** Each value that the engine calculates by itself and that an expression of this sheet reads. Absent where
   *  no expression reads one. */
  calculated?: readonly CalculatedValue[];
  sizing?: SizingReport;
  checks: CheckResult[];
  warnings: QAWarning[];
  /** Present (possibly empty) only when the sheet composes children; absent for a leaf. */
  blocks?: SheetBlockReport[];
  /** Present only when the doc declares an operating range (top-level evaluation only). */
  rangeEnds?: RangeEndReport[];
  /**
   * The params classed `assumed` whose value reaches at least one device's sizing, anywhere in
   * the tree — the levels this design was sized under rather than solved for. Qualified by block
   * path below the top sheet (`stage1.V_out`) and in document order, so the list is stable across
   * evaluations. Empty when the sheet assumes nothing. A doc-level fact, which the
   * `sheet-dc-inputs` rule reads too (see typedVoltages), attached where a whole sheet is run — runSheet
   * and the condition runs — once per document rather than per evaluation. ABSENT on a bare
   * evaluateSheet result and on every inner one (a child, a solver probe, a range-end run): not
   * computed there, which is not the same as assuming nothing.
   */
  assumptions?: string[];
  /**
   * What each of THIS sheet's `hold` expressions evaluated to, by param name — for a node under a
   * cascode's gate, the gate bias the design needs; for a current balance, zero. Read from the
   * finished run, after every override and solve. A corner check keeps each expression at
   * this value. Absent when the sheet holds nothing; a child's own are on its report.
   */
  holdValues?: Record<string, number>;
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
  /** What this sheet could not compute because a composed block's outputs were withheld, or its
   *  own device did not size for that reason: each name, with the path of the block it traces back
   *  to. At the top of a tree, a solve of the sheet's own that failed adds
   *  each solved param it did not find, and everything that reads one, directly or through other
   *  values: each with the name of the solved param it traces back to (a param the failure names
   *  is its own cause). In a sheet file, a name can trace back to a part that is not supported, by the
   *  path and the name of the part. Such a name holds no number in `values`; a device whose givens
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
  /** Each axis-sign selector this sheet declares, with where its value comes from: the axis
   *  direction of the tables its devices read, the typed value where none records one, or a
   *  conflict between tables of opposite sign (SelectorSource). Absent where it declares none. */
  selectors?: SelectorSource[];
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
  /** This sheet's own solved params that the evaluation imposed at given values instead of solving
   *  (see EvaluateOptions.imposed), by name; a block's are on its report. Their relations were not
   *  checked, so the verdict of such a run does not show that they hold. Absent where none was. */
  imposed?: string[];
  /** Every item of this evaluation with its status — the sheet first, then its values, its
   *  searches, its device, its equations and checks, and each block's items under its name (see
   *  states.ts). */
  items?: Item[];
  /** The verdict of the sheet over every point of this run, which are the design point and each range
   *  end (runVerdict): with the points that decide it, the failed items it rests on and the advisory
   *  requirements that did not decide it. A run that sizes the design has the words of a design. One
   *  that checks a sized design at another condition has those of one point, and the worst of its
   *  points decides. Absent where the engine calculated none of the points. */
  verdict?: SheetVerdict | SheetVerdict<SizedVerdict>;
  /** The verdict of the design point alone, from `items`, as each range end has its own
   *  (RangeEndReport.verdict). Absent on a corner check whose list is one sheet item that is not
   *  ok. */
  designPoint?: Verdict<SizedVerdict>;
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

/** An entry in `required` of a sheet file at a solution. The design is calculated so that the two sides are
 *  equal, and the difference is what the tolerance of a search leaves. */
export interface RequiredValue {
  /** The left side as the sheet reads it, such as `V(out)`. */
  readonly name: string;
  readonly value: number;
  readonly required: number;
  /** `value` less `required`. */
  readonly difference: number;
}

/** A designer's simplification with an exact graph meaning: each deletes couplings, so the
 *  structural analysis under it says which loops the simplification breaks. `fixed-vds-lookups` is
 *  the first one under the name a lookup convention gives it; it is a name of the analysis only,
 *  and a sheet does not declare it. */
export type StructureAssumption =
  'no-channel-length-modulation' | 'no-body-effect' | 'ideal-mirrors' | 'fixed-vds-lookups';

export const STRUCTURE_ASSUMPTIONS: readonly StructureAssumption[] = [
  'no-channel-length-modulation',
  'no-body-effect',
  'ideal-mirrors',
  'fixed-vds-lookups',
];

/**
 * A simplification the engine evaluates, by name (see SheetDoc.simplifications). Under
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

/** The exact key set of a declared simplification written as an object. */
export const SIMPLIFICATION_KEYS: ReadonlySet<string> = new Set(['name', 'vds']);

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
 * solved param found there, named as EvaluateOptions.imposed names it, and what the full circuit searches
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
   *  full circuit then found them all (`settled`), and the most repetitions a group of more than
   *  two took (absent where there is none). */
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
    /** The params of `from` and `middle` that are members of a group of more than two, searched
     *  while the others of their group are held. A param searched alone, and a member of a pair
     *  (a search inside a search), reads no imposed value of its own. */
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
  field: RelationField;
  /** The relation as the sheet writes it, and for a sheet file what it says in the terms of the circuit. */
  relation: { lhs: string; rhs: string; law?: Law };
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
 *  - `declaration-false`: a `hold` of the sheet does not hold where the design is sized — it does
 *    not evaluate, or it is a current balance that does not read zero — so the run has nothing to
 *    hold it at. No search failed here: the declaration itself is false at the design point.
 * Absent on a run with no solved param to find whose holds, if any, all evaluated. Where several
 * searches fail — a search goes on with the params that read nothing an earlier one did not find —
 * it is the last of them, as the warnings list them; a false `hold`, raised after the searches, is
 * then the last.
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
  | { kind: 'not-settled'; unknowns: string[]; why: NotSettledWhy; message: string }
  | { kind: 'declaration-false'; param: string; message: string };

/** A solve outcome that is not `settled`. */
export type SolveFailure = Exclude<SolveOutcome, { kind: 'settled' }>;

/**
 * Why a search found no solution in its range:
 *  - `no-crossing`: the relation does not change sign across the range and neither end reads
 *    within its tolerance of zero — no root, or an even number of them, there;
 *  - `step`: the bracket closed on a step — the relation crosses its target without touching it
 *    (a table edge or a fold);
 *  - `undetermined`: the relation does not single the param out — it reads the same at both ends
 *    and the middle, or, for a node under an ideal bias, the rest of the expression cancels the
 *    node's own term.
 */
export type NoSolutionWhy = 'no-crossing' | 'step' | 'undetermined';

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
   *  of the wires below the param's wire and the lowest of those above it. */
  wiring?: { range: [number, number]; below: string; above: string };
  /** Why no wiring range was read, where none was. */
  why?: string;
  /** Where the param landed, where that is outside the author's range: a root the wiring's range
   *  holds and the author's does not. */
  outside?: number;
  /** The other values in the author's range at which its relation holds, the lowest first. They are known
   *  only where the two ends of the range did not bracket a solution, so that the search read values
   *  between them. There can be more, because it reads only some. */
  others?: OtherValue[];
  /** What the other values meet: a law, or the two sides of the relation in a sheet that writes it itself.
   *  It is there where they are. */
  target?: Law | readonly [lhs: string, rhs: string];
  /** The same, as one sentence — the `sheet-range` note the result carries for a wire's level. */
  note: string;
}

/** Another value of a solved param at which its relation holds (SolveRange.others). */
export interface OtherValue {
  value: number;
  /** What does not hold there: a transistor is outside the region that it must be in, an ideal current source
   *  has less than 0 V across it, a value that follows from this one misses its range, or a critical
   *  requirement fails. The device, the source and the param
   *  go by their paths in the circuit. */
  breaks?: Miss;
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

/** What holds at several operating points of one circuit. */
export interface PointsStanding {
  /** At how many of them everything holds, and whether a region alone fails at each of the others. Absent where
   *  that is known of none. */
  readonly passing?: { readonly fits: number; readonly by: 'region' | 'requirement' };
  /** At how many of them the sheet could not be calculated, and nothing is known to fail there. Absent where
   *  there is none. */
  readonly unknown?: number;
}

/** Every operating point of a circuit whose known sizes give several. */
export interface OperatingPointsReport extends PointsStanding {
  /** The place in `points` of the one that this result is calculated at. Absent where none is taken, and the
   *  verdict is then undetermined. */
  readonly shown?: number;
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
 *  - `malformed`: the declarations cannot be solved as written (see constraintProblem).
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
  f.kind === 'no-solution' ? [f.unknown] : f.kind === 'not-settled' ? f.unknowns : [f.param];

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
 * givens that did not size already raise, and a failed design constraint raises through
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
 *  requirement reads gives no number. A reader of margins also needs a decided verdict with every
 *  number there (endMeasured). */
export const rangeEndFinished = (e: Pick<RangeEndReport, 'verdict' | 'error'>): boolean =>
  e.verdict !== undefined && e.error === undefined;

/** The same doc with its operating range dropped, so an evaluation of it answers for the
 *  design point alone and never enters the range-end runs. With `param`, only the range of that param
 *  is dropped, and the ends of every other one stay. Structural. */
export function withoutRange<D extends Pick<SheetDoc, 'operatingRange' | 'operatingAxes'>>(
  doc: D,
  param?: string,
): D {
  const { operatingRange: range, operatingAxes: axes, ...rest } = doc;
  if (param === undefined) return rest as D;
  return {
    ...rest,
    ...(range ? { operatingRange: range.filter((e) => !Object.hasOwn(e.set, param)) } : {}),
    ...(axes ? { operatingAxes: axes.filter((a) => a.param !== param) } : {}),
  } as D;
}

/** Every read beyond a table anywhere in one evaluation's tree (see SizingReport.outside) — or,
 *  for a report that carries them already gathered (RangeEndReport.outside), those — each
 *  with `device` set to the device's path as findings name it — `givens` for the sheet's own
 *  device, `stage1.load` for a child's — in tree order. Empty when every device was read on its
 *  table. */
export const outsideIn = (
  res: TreeSizings & { outside?: readonly OutsideTable[] },
): OutsideTable[] =>
  res.outside
    ? [...res.outside]
    : devicesIn(res, (s, device) => (s.outside ?? []).map((r) => ({ ...r, device })));

/** One evaluation's tree as the walks over its sizings read it. */
export type TreeSizings = Pick<SheetResult, 'sizing' | 'calculated'> & {
  blocks?: readonly SheetBlockReport[];
};

/** What `f` reads of every device sized anywhere in one evaluation's tree, in tree order — each
 *  named as findings name it: `givens` for the sheet's own device, the block path below it. */
export function devicesIn<T>(
  res: TreeSizings,
  f: (sizing: SizingReport, device: string) => T[],
  path = '',
): T[] {
  const out = res.sizing ? f(res.sizing, path || 'givens') : [];
  for (const c of res.blocks ?? []) out.push(...devicesIn(c, f, childPath(path, c.name)));
  return out;
}

/** Every solved value of one evaluation's tree, keyed as EvaluateOptions.imposed reads them: the
 *  top sheet's own by name, a block's by its path (`amp.V_x`). Imposing them all keeps that design
 *  while something else moves, with no search. */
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

/** Every solved param imposed at a given value anywhere in one evaluation's tree (see
 *  SheetResult.imposed), by path as EvaluateOptions.imposed keys it. */
export function imposedIn(res: Pick<SheetResult, 'imposed' | 'blocks'>): string[] {
  const out = [...(res.imposed ?? [])];
  const walk = (blocks: readonly SheetBlockReport[] | undefined, path: string): void => {
    for (const b of blocks ?? []) {
      const at = childPath(path, b.name);
      for (const n of b.imposed ?? []) out.push(childPath(at, n));
      walk(b.blocks, at);
    }
  };
  walk(res.blocks, '');
  return out;
}

/** Every device sized anywhere in one evaluation's tree, with where its thermal-noise figures
 *  come from (SizingReport.noise) and the fallback forms its table forced (SizingReport.fallbacks,
 *  empty when none), named as outsideIn names them (`givens` for the sheet's own device, a block
 *  path below it) and in tree order. A device that did not size is not listed. */
export const noiseSourcesIn = (
  res: TreeSizings,
): { device: string; source: NoiseSource; fallbacks: FallbackNote[] }[] =>
  devicesIn(res, (s, device) =>
    s.noise ? [{ device, source: s.noise, fallbacks: s.fallbacks ?? [] }] : [],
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
  checks: readonly CheckResult[],
  blocks: readonly SheetBlockReport[] | undefined,
  prefix: string,
  into: Map<string, CheckResult>,
): void {
  for (const rr of checks) into.set(prefix + rr.id, rr);
  for (const c of blocks ?? [])
    indexTreeResults(c.checks, c.blocks, `${prefix}${c.name}${PATH_SEP}`, into);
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
export function treeCheckResults(res: {
  checks: readonly CheckResult[];
  blocks?: readonly SheetBlockReport[];
  rangeEnds?: readonly RangeEndReport[];
}): Map<string, CheckResult> {
  const byPath = new Map<string, CheckResult>();
  indexTreeResults(res.checks, res.blocks, '', byPath);
  for (const e of res.rangeEnds ?? [])
    if (rangeEndFinished(e))
      indexTreeResults(e.checks, e.blocks, `${e.name}${RANGE_END_SEP}`, byPath);
  return byPath;
}

/**
 * One check's response to one parameter's perturbation — the missing half of a margin. A margin
 * says how much room a constraint has; this says which knob moves it, and how fast, so
 * a requirement that fails comes with somewhere to turn.
 *
 * Margins are DIFFERENCED raw (see CheckResult.rawMargin), in SI units of the check's own two
 * sides. `deltaPlus`/`deltaMinus` are the change over one step in each direction — the ranking
 * quantity, since they compare knobs at a common fractional move — and `dMarginPerUnit` is the
 * slope in margin per unit of the parameter. Any of the three is NaN where it could not be
 * formed: a probe that did not stand, a direction a bound blocked, or an equality check, whose
 * margin has a cusp at agreement and therefore no central derivative.
 */
export interface SheetSensitivityCheck {
  id: string;
  kind: CheckKind;
  baseStatus: CheckStatus;
  baseMargin: number;
  dMarginPerUnit: number;
  deltaPlus: number;
  deltaMinus: number;
  /** How far the check's LEFT SIDE moves, in percent, for a 1 % move of the knob: a pure number,
   *  1 meaning 1 % for 1 %. Not the margin's: a margin near zero has no relative form. Absent where
   *  the left side is zero or not finite at the base, the knob is zero, or no slope was taken. */
  relPerPct?: number;
  /** Why `relPerPct` is absent, as a sentence. */
  why?: string;
}

/**
 * How one named result of the sheet moves with one knob: an equation, a solved param, or a
 * composed block's provided value as the parent reads it (`amp__gain`). Each figure is a difference
 * of two full evaluations, taken the same way as the checks' (see SheetSensitivity), so it is as
 * right as the sheet is. `relPerPct` is the relative change of the result for a 1 % change of the
 * knob — 1 means 1 % for 1 % — and is absent, with the reason in `why`, where the result is zero or
 * not finite at the base, the knob is zero, the result is withheld, or a probe did not give it.
 */
export interface SheetSensitivityResult {
  name: string;
  unit?: string;
  base: number;
  dPerUnit: number;
  deltaPlus: number;
  deltaMinus: number;
  relPerPct?: number;
  why?: string;
}

/**
 * One parameter's sensitivity entry: the point it was taken at, the step used, and one record
 * per check in the whole composition. `error` explains what could not be probed — a parameter the
 * engine solves rather than the author setting, a zero value with no range to scale a step from,
 * a step that does not fit inside the bounds, or a perturbed evaluation that did not stand. The
 * first three leave `checks` empty; the last is per-DIRECTION, so an entry can carry both an error
 * and the records the surviving side still supports. Never a fabricated slope: whatever the
 * failed side would have contributed reads NaN.
 */
export interface SheetSensitivity {
  param: string;
  value: number;
  step: number;
  checks: SheetSensitivityCheck[];
  /** How each named result moves with this knob (see SheetSensitivityResult), in the order the
   *  sheet writes them: its equations, its solved params, then each block's provided values. Empty
   *  where `checks` is. */
  results: SheetSensitivityResult[];
  error?: string;
  /** What a probe of this knob read beyond a table (see OutsideTable): that probe is not used —
   *  its numbers would come from another bias — and `error` says so. Absent where every probe read
   *  its devices on their tables. */
  outside?: OutsideTable[];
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
}

/**
 * One stretch of a swept knob's range where every hard check passes at each point that the samples
 * were asked at (SheetSweep.range), with the knob's other params where they are. An edge between two samples
 * is located by halving the gap between them (WINDOW_EDGE_STEPS times) and is the last passing
 * value found, so the window never claims a value that fails. `below` and `above` name the hard
 * checks that fail just past each edge, by tree path; empty where none does — the design did not
 * size or a solve did not land there — and absent where the window runs to the end of the range.
 * A stretch narrower than the sample spacing between two failing samples is not seen.
 */
export interface SweepWindow {
  lo: number;
  hi: number;
  below?: string[];
  above?: string[];
  /** Where the stretch ends because the next value reads a device beyond its table (see
   *  OutsideTable): those reads, just past the lower or the upper edge. The window ends where the
   *  table ends there, not where a requirement fails — `below`/`above` is then empty, and nothing
   *  is known about the knob past that edge. Absent where no read past the edge was beyond a
   *  table. */
  belowOutside?: OutsideTable[];
  aboveOutside?: OutsideTable[];
  /** Where the stretch ends because the next value gives no design: why, just past the lower or the
   *  upper edge (see SampleStop). */
  belowStop?: SampleStop;
  aboveStop?: SampleStop;
}

/**
 * A leaf sheet evaluated across a grid of one parameter's [min,max] range: the X samples, each
 * check's relative-margin curve, and the verdict at each point. The classic gm/ID
 * feasibility-region view — wherever every hard check's curve sits at or above zero, the design
 * meets every critical requirement. Empty (`x: []`) where the parameter cannot be swept (SheetSweep.none).
 */
export interface SheetSweep {
  param: string;
  unit: string;
  /** Whether each sample was asked at every point of the operating range (rangePoints) as well
   *  as at the design point (SweepOptions.range). Not checked, each sample is the design point
   *  alone and its window is the design point's. */
  range: 'checked' | 'not-checked';
  /** Why there is no sample. Present exactly where the parameter cannot be swept. */
  none?: NoSweep;
  x: number[];
  checks: SheetSweepCheck[];
  /** Where the knob passes, its edges located between samples — present only when asked for (see
   *  SweepOptions.windows), since each edge costs a few more evaluations. */
  windows?: SweepWindow[];
  /** Whether every number of each sample is there (isComplete), parallel to `x`. The margins of a
   *  sample that is not complete were read wherever a solve stopped, so a reader that compares
   *  samples never takes them for a design that merely misses a spec. */
  complete: boolean[];
  /** Each sample's verdict, parallel to `x`: the verdict of the sheet where the sample was asked at
   *  every point of the sheet (asksEveryPoint), else the worst of the points that it was asked at, in
   *  the words of one point; null where the sampler gives none. A pass window is where it is feasible
   *  or compliant and the sample is complete. */
  verdicts: (DesignVerdict | SizedVerdict | null)[];
  /** Each sample's reads beyond a table (see OutsideTable, outsideIn), parallel to `x`: empty where
   *  every device was read on its table. A sample with any is the mark of a point the table does
   *  not answer for — its device is not sized, the margins that read it are null, and it is never
   *  part of a passing stretch. */
  outside: OutsideTable[][];
  /** Why each sample has no design to measure, parallel to `x`; null where it has one. */
  stops: (SampleStop | null)[];
  /** The hard checks that fail at each sample, by tree path, parallel to `x`. One that fails only at
   *  a range end is named `end@check` (RANGE_END_SEP). */
  failing: string[][];
  /** Each named result of the sheet across the sweep (namedResults), parallel to `x` (see SweepCurve).
   *  In a sheet of the earlier form, a value a block provides joins from the first sample that holds it,
   *  a gap at every sample before. */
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
