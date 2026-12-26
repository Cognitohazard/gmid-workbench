// The fixed-hardware transformation: a sheet document rewritten so a range-end run re-settles the
// BIAS of the design the base run just produced, rather than sizing a fresh design at the
// endpoint. That is the difference between the two questions the engine answers — whether a
// design TYPE is feasible under a spec (which must be free to re-derive), and whether THIS design
// still works at the ends of its claimed range (which must not).
//
// Pure and structural: nothing here evaluates, and the only expressions read are the `hold`s,
// for the names of the device currents they balance (see idealBiasOnGate). The mechanism
// is entirely "rewrite the lines, then let the existing machinery run" — the solved-param search,
// the vds subtractions, the (W, id) inversion and the (W, vgs) read all already re-settle a fixed
// device at a new bias, so no new solver appears anywhere in this file. Internal to the engine —
// the range-end runs in eval.ts and the condition runs in corners/ are the callers — and not on
// the public barrel, because a caller outside them has no doc to hand it that the engine has not
// already produced a base result for.

import type { QAWarning } from '../types';
import { BINDABLE } from '../device';
import { quantityText } from './quantity';
import {
  blockPath,
  deviceName,
  holdAsConstraint,
  constrained,
  holds,
  MAX_BLOCK_DEPTH,
  PATH_SEP,
  prefixBlockPath,
  sameStructure,
} from './types';
import type { RangeEndReport, SizingReport, SheetBlockReport } from './types';
import {
  balancesOf,
  belowOf,
  idealBiasOf,
  idealBiasOnGate,
  isLine,
  isOpenLine,
  mapMembers,
  ownLine,
  placeOf,
  solvedRelation,
  type LinedSheet,
  type Statement,
  type Member,
  type TransistorLine,
} from './lines';
import { idealGateWarnings, sizedDesign } from './sized';

/** The three quantities a range end holds fixed: the geometry, and a current the author wrote. */
const KEPT_IN_A_CORNER_CHECK: ReadonlySet<string> = new Set(['W', 'L', 'id']);

/** Every bindable quantity EXCEPT the pair transformed givens end up holding. Fixing the
 *  hardware replaces all of them with the width the base run solved, so none may survive into a
 *  range-end run — one left behind would re-size the transistor there, which is exactly what a
 *  fixed-hardware check must not do. Subtracted from the device module's own list rather than
 *  written out, so a quantity added to the namespace is dropped here by default: surviving
 *  silently is the dangerous direction, and it is the one a hand-copied list takes.
 *
 *  `vgs` is in this set although a given vgs CAN describe fixed hardware across a condition — a
 *  gate on a shared wire. Whether it does is the sheet's to declare (see idealBiasOnGate), and where it
 *  is declared holdLine puts it back after this set is cleared, in place of the current; dropping
 *  it here keeps the rule "nothing survives unless holdLine says so" free of exceptions. */
const OPERATING_POINT_KEYS: readonly string[] = BINDABLE.filter(
  (k) => !KEPT_IN_A_CORNER_CHECK.has(k),
);

/**
 * A numeric value as an expression string that parses back to the SAME double. `String` emits
 * the shortest round-tripping form for every finite number, which is what this needs — a
 * fixed-digit reformat would hold the hardware at a value the base run never sized, and the
 * endpoint is meant to run the base's transistor to the last digit.
 */
function numExpr(v: number): string {
  return String(v);
}

/** The statement that a quantity is the number `v`. */
const numbered = (v: number): Statement => ({ expr: numExpr(v), written: numExpr(v) });

/** The base run's shape this transformation reads: one sizing report per node of the tree, in the
 *  same order the document declares its blocks. Stated structurally so both `SheetResult` (the top
 *  of the tree) and `SheetBlockReport` (every node below it) satisfy it. */
interface SizingTree {
  values?: Record<string, number>;
  sizing?: SizingReport;
  blocks?: readonly SheetBlockReport[];
  holdValues?: Record<string, number>;
}

/** The transformed document plus the blocks whose current the transformation had to ASSUME (see
 *  RangeEndReport.assumedSource). Returned together because the assumption is made where the
 *  rewrite happens and is invisible afterwards — the transformed statements look exactly like
 *  authored ones. */
export interface SizedHardware {
  doc: LinedSheet;
  assumedSource: string[];
  /** The `hold` params (by block path) the base run recorded no value for, left as authored. A
   *  caller must not report a run of this document as fixed hardware while any are listed. */
  unrecorded: string[];
}

/**
 * A sized design with its claimed operating range fixed at the numbers the base run resolved it
 * to. The range describes the APPLICATION — the input levels and loads the circuit is promised
 * to work across — which does not move with the silicon. An end's set reads only numbers,
 * constants and typed params (validation's `sheet-range` rule), so every set is a number here. An
 * end the base run gave no number for (a literal that is not finite) is kept as written and fails
 * the same way everywhere.
 */
export function withNominalRange(
  held: SizedHardware,
  base: { rangeEnds?: readonly Pick<RangeEndReport, 'name' | 'set' | 'corner'>[] },
): SizedHardware {
  if (!base.rangeEnds) return held;
  const reports = new Map(base.rangeEnds.map((r) => [r.name, r]));
  const ends = held.doc.operatingRange;
  const operatingRange = Array.isArray(ends)
    ? ends.map((e) => {
        const at = reports.get(e.name)?.set ?? {};
        const keys = Object.keys(e.set ?? {});
        if (!keys.every((k) => k in at)) return e;
        return { ...e, set: Object.fromEntries(keys.map((k) => [k, numExpr(at[k])])) };
      })
    : ends;
  // An axis end is fixed where every corner the base run resolved gives it one number; one that
  // moves with another axis (a high end of VDD - 0.45) is kept as written and reads that axis's
  // fixed value at each corner.
  const axes = held.doc.operatingAxes;
  const operatingAxes = Array.isArray(axes)
    ? axes.map((a) => {
        const fixed = (end: 'lo' | 'hi'): string => {
          const seen = base.rangeEnds?.flatMap(
            (r) => r.corner?.filter((c) => c.param === a.param && c.end === end) ?? [],
          );
          const v = seen?.[0]?.value;
          return v !== undefined && seen?.every((c) => c.value === v)
            ? numExpr(v)
            : end === 'lo'
              ? a.lo
              : a.hi;
        };
        return { ...a, lo: fixed('lo'), hi: fixed('hi') };
      })
    : axes;
  const doc: LinedSheet = {
    ...held.doc,
    ...(operatingRange ? { operatingRange } : {}),
    ...(operatingAxes ? { operatingAxes } : {}),
  };
  // No line reads the operating range.
  sameStructure(doc, held.doc);
  return { ...held, doc };
}

/** Why a design sized under assumed voltages is not asked whether it still works anywhere else.
 *  An `assumed` level is one the sheet's own parts determine and the author typed instead: held
 *  fixed while the conditions around it move, it stops being even an estimate, so every answer
 *  that rests on it is declined rather than given. One wording, for a range end and for another
 *  process condition alike. */
export const assumedLevelRefusal = (assumed: readonly string[]): string =>
  `the design is sized under assumed ${assumed.length === 1 ? 'voltage' : 'voltages'} ` +
  `${assumed.join(', ')} — a typed value held fixed says nothing about the hardware. Derive ` +
  `it, or class it independent if nothing on the sheet sets it`;

/**
 * Rewrite every transistor's line in `doc` to the fixed-hardware form of the design `base` reports,
 * so a re-evaluation at another condition moves the operating point and nothing else.
 *
 * The rule is a decision on which givens are present, and for a device given a gate voltage, on
 * whether the sheet DECLARES that gate to be the fixed thing — no other expression is read, so a
 * sheet cannot author its way into a different classification:
 *
 *  - **an authored `W`** ⇒ the givens are left ALONE. They are already width-first, and W's partner
 *    is how the sheet states the device's operating point. When that partner is `vgs` — the
 *    form the library's mirrors use — the givens ARE the gate tie, and leaving them alone is what
 *    makes it hold: re-evaluating `ref__vgs` at the new condition reads the gate voltage the
 *    reference settles to THERE, so the two devices stay on one wire under any move at all,
 *    corner, temperature, supply or body bias.
 *    Width-first givens whose partner is an operating-point TARGET instead (a gm/ID, an fT) are
 *    left alone by the same rule and do not have that property: they hold a ratio rather than
 *    a wire, so under a move they re-settle to whatever gate voltage that ratio now takes.
 *    validateSheet warns where a sheet reaches that, and `vgs` is the fix.
 *  - **no `W`, an authored `vgs`, and a hold that balances its current** ⇒ hold the geometry
 *    numerically and KEEP the gate voltage expression; whatever else was given — a current, a
 *    transconductance — goes, and the current is read from the table at the held width and the
 *    gate voltage the expression gives there. The engine cannot tell a gate on a shared wire
 *    (`VDD - n__vgs`, an inverter's PMOS) from a gate voltage typed as an operating point, so the
 *    sheet says which: a `hold` on its sheet that reads this device's current (`I_bias - p__id`,
 *    on the typed current that sets the branch) is that declaration, and it is also what fixes
 *    the current there — zero at the design point by construction, and solved back to zero in
 *    a corner check (see idealBiasOnGate, balancedBy). Without one, a gate voltage is an
 *    operating-point spec like any other, and the device falls under the next rule.
 *  - **no `W`, an authored `id`** ⇒ hold the geometry (W and L) numerically, drop the operating-
 *    point spec, and KEEP the authored current. The current expression is the hardware in the
 *    sheet's own algebra — a mirror ratio, a tail split, a KCL difference — so re-evaluating it
 *    is describing the same circuit at the new condition, not re-designing it.
 *  - **neither a width nor a current, nor a balanced gate** ⇒ hold the geometry AND the current
 *    numerically. The sheet never said where this device's current comes from, so holding it is
 *    the only reading available; it amounts to an ideal source, which is reported rather than
 *    assumed silently.
 *
 * `L` is held alongside `W` because both are the transistor: an L that referenced a param a
 * range end overrides would otherwise hand the endpoint a different device while the report
 * claimed fixed hardware.
 *
 * The held geometry is exact; what is read off it is not. Rewritten givens read their operating
 * point back off the table at the held width, whereas givens that named a gm/ID had that ratio
 * honoured arithmetically — so the endpoint reports a gm a fraction under the base's even where
 * nothing about the condition moved, and every quantity derived from gm inherits the shift. It is
 * an interpolation residual, of order 0.1% on the demo model; coverage.test.ts pins the magnitude
 * so it cannot grow unnoticed.
 *
 * Nodes are matched by INDEX, never by block name: the evaluator pushes exactly one child report
 * per block — including the ones it killed — so the indices align, while names can duplicate on a
 * document that reached the engine without validation.
 *
 * `moves` names a value of the sheet that the caller then gives other numbers (sizedDesign). Only a sheet
 * from a file keeps its currents and components there.
 */
export function cornerCheckDoc(doc: LinedSheet, base: SizingTree, moves?: string): SizedHardware {
  if (doc.fromFile) return sizedDesign(doc, base, moves);
  const out: SizedHardware = { doc, assumedSource: [], unrecorded: [] };
  out.doc = holdNode(doc, base, '', out);
  return out;
}

/**
 * The document a corner check of `doc` would evaluate, in SHAPE only: every transistor's line
 * and every `hold` rewritten exactly as cornerCheckDoc rewrites them, against placeholder numbers.
 * For asking a structural question of that document before any run exists — validation reads it
 * to check that a current balance's param reaches a current in a corner check. Not for
 * evaluation.
 */
export function cornerCheckShape(doc: LinedSheet): LinedSheet {
  const shape = (at: LinedSheet | TransistorLine | undefined, name = ''): SheetBlockReport => {
    const { line, params, members } = at
      ? placeOf(at)
      : { line: undefined, params: [], members: [] };
    return {
      name,
      title: '',
      provides: {},
      checks: [],
      ...(line ? { sizing: { ok: true, W: 1, L: 1, vgs: 0, id: 1 } } : {}),
      holdValues: Object.fromEntries((params ?? []).filter(holds).map((p) => [p.name, 0])),
      blocks: members.map((s) => shape(belowOf(s), s.name)),
    };
  };
  return cornerCheckDoc(doc, shape(doc)).doc;
}

/**
 * What a corner check says about each gate a `hold` keeps in a corner check (see idealBiasOf —
 * not a current balance, which holds no gate): the gate stays at the value its hold expression
 * took at the design point, standing in for a bias line that does not move, while the bias branch
 * of a real circuit would move it with the corner. One warning per ideal bias anywhere in the tree,
 * attributed to the block path of the sheet that declares the hold. Read off the corner-check document
 * (cornerCheckDoc), where each hold is the design constraint `held` marks and its `rhs` is the
 * design-point value; a document no hold was rewritten in yields none, so the design point never
 * carries one.
 */
export function idealBiasWarnings(doc: LinedSheet): QAWarning[] {
  if (doc.fromFile) return idealGateWarnings(doc);
  const out: QAWarning[] = [];
  const visit = (d: LinedSheet, path: string[]): void => {
    for (const p of Array.isArray(d.params) ? d.params : []) {
      const said = solvedRelation(p);
      if (said?.field !== 'hold') continue;
      const { lhs, rhs } = said;
      const device = idealBiasOf(d, { ...p, hold: lhs });
      if (!device) continue;
      const v = Number(rhs);
      out.push(
        prefixBlockPath(path, {
          rule: 'sheet-ideal-bias',
          severity: 'warning',
          message:
            `the gate of ${deviceName(device)} has an ideal bias at its design-point value, ` +
            `${Number.isFinite(v) ? quantityText(v, 'V', 4) : rhs} (the hold of ` +
            `"${p.name}", ${lhs}) — a real bias branch would move it with the corner or ` +
            `condition, so the figures at this point are approximate`,
          location: p.name,
        }),
      );
    }
    if (path.length >= MAX_BLOCK_DEPTH) return;
    for (const b of d.blocks) if (b.doc) visit(b.doc, [...path, b.name]);
  };
  visit(doc, []);
  return out;
}

function holdNode(
  sheet: LinedSheet,
  base: SizingTree,
  path: string,
  out: SizedHardware,
  parentBalances = false,
): LinedSheet {
  const own = ownLine(sheet);
  const heldOwn =
    own &&
    holdLine(own, base.sizing, path, out.assumedSource, idealBiasOnGate(sheet, parentBalances));
  const balanced = balancesOf(sheet);
  const doc = mapMembers(sheet, (member, i) =>
    holdMember(member, base.blocks?.[i], path, out, balanced.has(member.name)),
  );
  // A node under a gate: the gate voltage the base run needed is part of the hardware, so the
  // held expression becomes a design constraint against that value and the node is re-solved
  // (SheetVar.hold). A current balance becomes one the same way, against the zero it read.
  const params = doc.params.map((p) => {
    const inDesign = base.values?.[p.name];
    if (!holds(p)) return constrained(p) && Number.isFinite(inDesign) ? { ...p, inDesign } : p;
    const v = base.holdValues?.[p.name];
    if (v === undefined || !Number.isFinite(v)) {
      out.unrecorded.push(`${path}${p.name}`);
      return p;
    }
    return holdAsConstraint(p, numExpr(v));
  });
  return {
    ...doc,
    params,
    ...(heldOwn ? { transistors: doc.transistors.map((t) => (t === own ? heldOwn : t)) } : {}),
  };
}

function holdMember(
  member: Member,
  report: SheetBlockReport | undefined,
  path: string,
  out: SizedHardware,
  balanced: boolean,
): Member {
  const below = `${path}${member.name}${PATH_SEP}`;
  if (isLine(member))
    return holdLine(
      member,
      report?.sizing,
      below,
      out.assumedSource,
      idealBiasOnGate(member, balanced),
    );
  // A block with no sheet never sized (validation names it); there is nothing to hold and no
  // report to hold it from.
  if (!member.doc) return member;
  return { ...member, doc: holdNode(member.doc, report ?? {}, below, out, balanced) };
}

function holdLine(
  line: TransistorLine,
  report: SizingReport | undefined,
  path: string,
  assumedSource: string[],
  onGate: boolean,
): TransistorLine {
  const { W, vgs, id } = line.states;
  if (W !== undefined) return line;
  // No usable report means no hardware to hold it AT. Reachable only through the public
  // evaluateSheet on a doc whose base run did not stand, which the caller gates on; leaving the
  // line as authored is the same "degrade, never invent" the rest of the engine takes.
  if (!report?.ok) return line;
  // Dropped by key rather than by a written-out list of fields: OPERATING_POINT_KEYS is derived
  // from the device module's own selector list, so a selector added to the namespace is dropped
  // here automatically instead of surviving into a corner check because a hand-copied list
  // went stale.
  const states: Record<string, Statement | undefined> = { ...line.states };
  for (const k of OPERATING_POINT_KEYS) delete states[k];
  states.L = numbered(report.L);
  states.W = numbered(report.W);
  if (onGate && vgs !== undefined) {
    // Declared on its wire: the gate stays there and the current follows — (W, vgs), read.
    delete states.id;
    states.vgs = vgs;
  } else if (id === undefined && !isOpenLine(line)) {
    states.id = numbered(report.id);
    assumedSource.push(blockPath(path));
  }
  return { ...line, states };
}
