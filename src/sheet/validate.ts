// Structural QA for a leaf sheet, in the qa/validate() shape: init an array, push
// warning literals, skip-not-throw, return the bare array. It checks what evaluation
// cannot conveniently express — givens arity, finite params, equality tolerance, kind/op
// sanity, and a param shadowing a device quantity. It also owns the table-independent
// half of name resolution: whether a `block__key` reference names a scalar that block
// actually publishes, and whether a name a sheet claims to publish exists at all. Those
// answers need no device table, so they are structural. Resolving identifiers against
// the live value set stays evaluateSheet's job. DOM-free.

import type { EntryAbout, LevelRefusal, QAWarning } from '../types';
import { compileExpr } from '../derive';
import { andList } from '../units';
import { displayConversion } from '../units/display';
import { unitOfCheck } from './labels';
import { quantityText } from './quantity';
import { CONSTANTS } from '../constants';

/** The names of the constants every expression may read. */
const CONSTANT_NAMES: ReadonlySet<string> = new Set(Object.keys(CONSTANTS));
import {
  LOGIC_WORDS,
  createEngine,
  namesOf,
  nodeCapacitanceName,
  nodeVoltageName,
  refusal,
  scalarScope,
  type SyntaxProblem,
} from '../expr';
import { BINDABLE, bindProblem } from '../device';
import { TABLE_AFFIX, affixedColumn } from '../namespace';
import { gapsMessage, lineText, meantSlope, structureMessage } from './describe';
import { structureGates, undeterminedBy, type StructureFinding } from './gate';
import { oldFormProblems } from './oldform';
import { setBy } from './setters';
import { docExpressions } from './sites';
import {
  analysesOf,
  classOf,
  exprProvenance,
  heldTreeOf,
  levelPrefix,
  movedWith,
  typedVoltages,
  type RootClass,
  isTyped,
  loopOf,
} from './depends';
import { treeOf, type Level, type SheetTree, partsOf, reach } from './structure';
import { expressionProblem, unitProblems } from './units';
import {
  composedWiringProblems,
  formatOf,
  formatProblems,
  nodesProblems,
  wiringRefusal,
} from './nodes';
import { flattened, gateNodesOf, resistorsWithoutDcCurrent } from './flat';
import {
  asLines,
  balancedBy,
  belowOf,
  blockWires,
  coveredBy,
  deviceWires,
  idealBiasOf,
  inNamesOfSheet,
  isLine,
  unsupportedPart,
  leastHeadroomsOf,
  membersOf,
  namesProvided,
  ownLine,
  passedTo,
  placeOf,
  readsScalar,
  smallSheetOf,
  solvedRelation,
  transistorOf,
  wiredDiode,
  type LinedSheet,
  type Member,
  type Place,
  type TransistorLine,
} from './lines';
import {
  BIAS_AXES,
  RANGE_END_SEP,
  PATH_SEP,
  blockPath,
  idSepProblem,
  AXES_LOCATION,
  axisEligible,
  axisOrder,
  MAX_BLOCK_DEPTH,
  OWN_DEVICE,
  engineSolved,
  finds,
  holds,
  constrained,
  constraintIssue,
  declarationWhy,
  statesDrain,
  PARAM_CLASSES,
  PROVIDE_SEP,
  REGIONS,
  MIN_WIDTH_CHECK_ID,
  engineChecks,
  CHECK_KINDS,
  CHECK_OPS,
  joinProvide,
  prefixBlockPath,
  prefixBlockWarning,
  ranged,
  splitProvide,
  deviceName,
  DEVICE_NAMES,
  isObject,
  parses,
  SIMPLIFICATION_NAMES,
  firstSimplification,
  STRUCTURE_ASSUMPTIONS,
  type SimplificationName,
  type SheetDoc,
  type SheetVar,
} from './types';

/** Free names inside each `abs(...)` call of an expression. A consistency check reads
 *  `abs(child__vgs - vgs_est) <= tol`, so the two sides of the round trip appear inside ONE
 *  absolute difference — which is what separates it from a headroom advisory check like
 *  `V_node - child__vdsat >= 0`, where the same two names appear with no claim that they are
 *  equal. The parser supplies the call sites (CompiledExpr.calls), so whitespace and nesting are
 *  its problem, not a second grammar's. */
function absArgNames(expr: string): readonly ReadonlySet<string>[] {
  try {
    return compileExpr(expr).calls.get('abs') ?? [];
  } catch {
    return [];
  }
}

/**
 * Quantities a bias assumption can be an assumption OF: the LEVEL a device sits at. A margin
 * quantity like vdsat is not one, and letting it count made a legitimately declared bias paired
 * with a symmetric headroom check — `abs(v_bias - dev__vdsat) <= 0.15`, which the format docs
 * recommend — read as a hand-tuned estimate.
 *
 * Hand-maintained, which the GIVENS_KEYS comment warns against for good reason. It stays a list
 * because nothing in the namespace distinguishes a level from a margin; deriving it needs a new
 * flag on BASE_QUANTITIES. Tolerable only because the blast radius is one advisory warning.
 */
const ASSUMPTION_TARGETS: readonly string[] = ['vgs', 'vth'];

/**
 * A param that BIASES a block while a check asserts that same param EQUALS the child's own
 * operating point is a hand-tuned assumption: the author guessed a value, biased the device with
 * the guess, and added an advisory check telling themselves to retune until the guess agrees. It
 * works, and it silently makes every number downstream depend on how carefully somebody re-typed a
 * voltage.
 *
 * Detected structurally, never by name: for each bias axis a child's givens declare, take the free
 * names of the expression feeding it, keep the ones that are parent params, and look for a check
 * that puts one of those params and something the same child provides inside a single absolute
 * difference. The absolute difference is the discriminator — it is the sheet asserting the two are
 * the same number. An advisory check that merely mentions both (headroom against a node voltage) is
 * not a round trip and must not be flagged.
 *
 * The message names the fix, which depends on where the assumption is used:
 *  - as `vds`, tied to the child's own `vgs` — the device is DIODE-CONNECTED. `vds = vgs` holds by
 *    construction; nothing needs estimating, the table can be read on that diagonal.
 *  - as `vsb` — the source sits above the bulk, so the node it sits on is the natural variable.
 *    Parameterize by that node and both of the device's bias coordinates are known outright.
 *  - anything else — usually a node voltage inside a stack, written as an estimated difference.
 *    Declare the node voltages and each bias becomes a subtraction.
 *
 * Advisory: the sheets carrying this pattern give correct answers today. It is a standing
 * invitation to reparameterize, not a defect report.
 */
function assumptionEstimates(doc: LinedSheet): QAWarning[] {
  const out: QAWarning[] = [];
  const paramByName = new Map(doc.params.map((p) => [p.name, p]));
  const checkNames = doc.checks.map((r) => ({
    id: r.id,
    absArgs: [...absArgNames(r.lhs), ...absArgNames(r.rhs)],
  }));

  for (const block of membersOf(doc)) {
    const line = transistorOf(block);
    if (!line) continue;
    const provided = new Set(namesProvided(block));
    for (const axis of BIAS_AXES) {
      const stated = line.states[axis];
      const expr = stated && (inNamesOfSheet(line) ? stated.expr : block.params?.[stated.written]);
      if (expr === undefined) continue;
      const exprNames = namesOf(expr);
      const assumptions = exprNames.filter((n) => paramByName.has(n));
      if (assumptions.length === 0) continue;
      // Both sides of the round trip must sit inside ONE absolute difference — the sheet
      // asserting they are the same number, not an advisory check that happens to mention both.
      const levels = ASSUMPTION_TARGETS.map((q) => joinProvide(block.name, q)).filter((q) =>
        provided.has(q),
      );

      for (const r of checkNames) {
        const pair = r.absArgs.find(
          (a) => assumptions.some((n) => a.has(n)) && levels.some((q) => a.has(q)),
        );
        if (!pair) continue;
        const tiedTo = levels.filter((q) => pair.has(q));
        const hit = assumptions.find((n) => pair.has(n)) as string;
        // Diode-connected requires ALL of: the bias IS the assumption — the bare identifier, not
        // an expression over it (`2*vgs_est` or `vgs_est - 0.1` states the drop is NOT the vgs,
        // and "declare the diode" would change that design) — and the check compares exactly those
        // two quantities. A stack's KVL check — `abs((CM - in__vgs) + vds_a + vds_b - V_out)` —
        // also puts the two inside one abs, but it sums a loop of node drops, not an identity.
        const sole = expr.trim() === hit;
        const pairwise = pair.size === 2;
        const diode =
          axis === 'vds' && sole && pairwise && tiedTo.includes(joinProvide(block.name, 'vgs'));
        // An assumption the author has already classed `assumed` is not news: the sheet says in
        // its own words that it types this value instead of solving it, the check that ties it
        // back is how the assumption is checked, and the run lists it among the assumptions the
        // design was sized under — except for a diode, where the estimate need not exist at all
        // and the advice says how.
        if (!diode && paramByName.get(hit)?.class === 'assumed') continue;
        const fix = diode
          ? `"${block.name}" is diode-connected — its vds IS its vgs, so declare the diode connection instead of estimating it`
          : axis === 'vsb'
            ? `the source of "${block.name}" sits above the bulk — parameterize by that node voltage and both of its bias coordinates follow directly`
            : `this reads as a node voltage written as an estimated difference — declare the node voltages and let ${axis} be a subtraction`;
        out.push({
          rule: 'sheet-assumption',
          severity: 'warning',
          message:
            `param "${hit}" biases block "${block.name}" (${axis}) while check "${r.id}" ties it back ` +
            `to that block's own ${tiedTo.join(', ')} — a hand-tuned assumption about the operating ` +
            `point it is meant to produce. ${fix}`,
          location: block.name,
          symbol: hit,
        });
        break; // one finding per axis; the first check that closes the loop names it
      }
    }
  }
  return out;
}

/**
 * A device given a gate voltage, a current and no width says two things about one transistor
 * that the design point cannot tell apart and a sized design has to: whether its GATE is the fixed
 * thing (a gate on a shared wire, an inverter's PMOS) or its CURRENT is (a gate voltage typed as an
 * operating point). In a corner check it is held at its width and that current
 * (cornerCheckDoc), so its gate voltage is read separately, off whatever wire it was sized on — the
 * right reading for a current source, the wrong one for a device on a shared gate. The sheet
 * settles it with a `hold`: one that reads the device's current (`<block>__id`) balances it and
 * keeps the gate (idealBiasOnGate); one that reads its gate-source voltage (`<block>__vgs`) keeps the
 * gate on a node by re-solving the node under it. Without either it is reported, naming both
 * remedies, because which one fits is the circuit's to say: a series partner on a shared wire
 * wants a hold that balances the two currents, and a mirror copy of a reference wants the
 * reference's width and gate voltage, so its current follows the data. A current given as a
 * number is a source by statement and draws nothing. A diode connection is not asked about either:
 * its gate is its own drain, so held at its width and current its gate voltage follows the current
 * as the circuit's does. The sheet's own device is asked about only at the top of a tree: a child's
 * own givens are checked from its parent's block, where its overrides and the holds that could
 * settle it are.
 */
function unsettledGates(doc: LinedSheet, top: boolean): QAWarning[] {
  const out: QAWarning[] = [];
  const tree = treeOf(doc);
  const held = new Set(doc.params.filter(holds).flatMap((p) => tree.reads(p.hold, '').ids));
  /** Ask of one device: the sheet's own, or the device of `block`, read through the block — a
   *  child param the parent overrides reads what the parent wires into it, and the device's names
   *  are the ones it provides to this sheet. */
  const ask = (
    line: TransistorLine | undefined,
    block: Member | undefined,
    who: string,
    location: string,
  ): void => {
    if (!line || line.diode === true) return;
    const { W, vgs, id: current } = line.states;
    if (W !== undefined || vgs === undefined || typeof current?.written !== 'string') return;
    const over = block ? passedTo(block, current.written.trim()) : undefined;
    const id = (over ?? current.written).trim();
    const path = block ? `${block.name}${PATH_SEP}` : '';
    // A number reads no name: an expression of literals and constants is a source by statement. The
    // current is read in this sheet where an override sets it, else in the transistor's own.
    const { ids, unplaced } = tree.reads(id, over !== undefined ? '' : path, false);
    const literal = parses(id) && !ids.length && !unplaced.length;
    if (literal || held.has(`d:${path}id`) || held.has(`d:${path}vgs`)) return;
    out.push({
      rule: 'sheet-ideal-current',
      severity: 'warning',
      message:
        `In a corner check, ${who} keeps the current ${id} as an ideal current source, because ` +
        `it has a gate voltage and a current but no width. Give it a hold that balances its ` +
        `current against its series partner, or give it the width and gate voltage of the ` +
        `reference that it copies.`,
      location,
    });
  };
  if (top) ask(ownLine(doc), undefined, 'the device of this sheet', 'givens');
  // A file with no small sheets has no hold either, so nothing there can take the advice.
  for (const block of membersOf(doc))
    if (!isLine(block) || !inNamesOfSheet(block))
      ask(transistorOf(block), block, `transistor ${block.name}`, block.name);
  return out;
}

/**
 * A current balance (a `hold` that reads a device's current, see balancedBy) fixes its param in
 * a corner check, and the param is meant to be the current that sets the other side of the
 * balance — the bias typed into the NMOS against the PMOS's current. Checked on the held document
 * itself (cornerCheckShape), so the narrowing of which devices keep their gate is the one the run makes:
 * the param has to reach the current of a device the hold does not name. One that reaches none
 * would be solved to the balance and move nothing but its own number, and the corner check would
 * report an agreement no device makes.
 */
function looseBalances(doc: LinedSheet): QAWarning[] {
  const out: QAWarning[] = [];
  const balances = doc.params.filter(holds).map((p) => ({ p, named: balancedBy(doc, p) }));
  if (!balances.some((b) => b.named.length)) return out;
  const held = heldTreeOf(doc);
  for (const { p, named } of balances) {
    if (!named.length) continue;
    // What the param reaches past the balanced currents: one that follows them (`n__id` handed to
    // the partner) is that current again, not another one.
    const own = new Set(named.map((d) => `d:${d && `${d}${PATH_SEP}`}id`));
    const moved = movedWith(held, [p.name], own);
    if ([...held.levels.keys()].some((path) => moved.has(`d:${path}id`) && !own.has(`d:${path}id`)))
      continue;
    out.push({
      rule: 'sheet-param',
      severity: 'error',
      message:
        `param "${p.name}": its hold "${p.hold}" balances the current of ` +
        `${named.map((d) => deviceName(d || 'givens')).join(', ')}, but in a corner ` +
        `check "${p.name}" reaches no other device's current, so solving it to the ` +
        `balance would move nothing but its own number. Give it to the device it programs (that ` +
        `device's id), so the balance is between two currents`,
      location: p.name,
    });
  }
  return out;
}

/**
 * Both directions of the composition interface, which is one question asked twice: does the
 * name on each side of a block boundary exist?
 *
 * Upward (what this sheet reads): a child exposes NOTHING except what its `provides` name —
 * evaluation publishes exactly that list and silently skips the rest — so an undeclared
 * `block__key` resolves to no value, the equation using it is dropped with a warning, and any hard
 * check downstream goes `na`. That degradation is correct for absent DATA and looks identical
 * from the outside, which is why the authoring slip is named here instead. A prefix naming no
 * block at all (a typo'd block name) degrades the same way, so it gets its own message rather
 * than hiding in the same blind spot.
 *
 * Downward (what this sheet publishes): a `provides` entry matching no param and no equation
 * exposes nothing, silently. For a leaf nobody composes yet there is no downstream reader to
 * notice, so the declared interface would rot unread. Two carve-outs, both because this check must
 * stay table-independent enough to run at edit time with no data loaded:
 *  - a sheet that SIZES A DEVICE is exempt outright. Sizing publishes the whole table at the
 *    operating point, pass-through columns included, and no static list can enumerate those. The
 *    upward half still catches a parent consuming a name the child never provides, which is
 *    where a real slip shows up.
 *  - re-export keys (which carry the separator) are left to `sheet-provide`, which rules on
 *    them from the parent's block.
 *
 * Only the CURRENT doc is inspected — validateSheet recurses into embedded children and
 * re-attributes their findings to their blocks, so walking the tree here would report
 * everything twice. A ref-only block is skipped: its provides arrive at resolution, and
 * runSheet revalidates the resolved doc.
 */
function provideCoverage(doc: LinedSheet): QAWarning[] {
  const out: QAWarning[] = [];
  const members = new Map(membersOf(doc).map((m) => [m.name, m]));
  const tree = treeOf(doc);
  const nothing = (expr: unknown): string[] =>
    [...tree.meanings(expr, '')].flatMap(([name, m]) => (m.kind === 'nothing' ? [name] : []));

  const reported = new Set<string>();
  for (const expr of docExpressions(doc)) {
    for (const name of nothing(expr)) {
      const split = splitProvide(name);
      if (!split || reported.has(name)) continue;
      // What reads a part that is not supported is withheld on the part, whose item says why.
      if (unsupportedPart(doc, split[0])) continue;
      // A table column read under its affixed name, which no static list can enumerate.
      if (readsAffixedColumn(doc, name)) continue;
      const [blockName] = split;
      const block = members.get(blockName);
      // Provided, though it has no value, or by a sheet that is not known until its reference resolves.
      if (block && (!belowOf(block) || namesProvided(block).includes(name))) continue;
      if (isOfTransistor(members.values(), name)) continue;
      reported.add(name);
      const reads = (x: unknown): boolean => nothing(x).includes(name);
      const readers = [
        ...doc.equations.filter((e) => reads(e.expr)).map((e) => e.name),
        ...doc.checks.filter((c) => reads(c.lhs) || reads(c.rhs)).map((c) => c.id),
        ...doc.params
          .filter((p) => {
            const rel = solvedRelation(p);
            return (rel && (reads(rel.lhs) || reads(rel.rhs))) || (holds(p) && reads(p.hold));
          })
          .map((p) => p.name),
      ];
      const who = readers.length ? andList(readers) : 'The sheet';
      const read = `${who} ${readers.length > 1 ? 'read' : 'reads'} ${name}`;
      const change = readers.length ? `change ${andList(readers)}` : `change what reads ${name}`;
      out.push({
        rule: 'sheet-provide-coverage',
        severity: 'warning',
        message: block
          ? [
              `${read}, and block ${blockName} does not provide ${split[1]}.`,
              ...(isLine(block) ? meantSlope([name]) : []).map(lineText),
              `Add ${split[1]} to the values that ${blockName} provides, or ${change}.`,
            ].join(' ')
          : `${read}, and the sheet has no block named ${blockName}. ` +
            `Correct the name of the block, or ${change}.`,
        location: blockName,
        symbol: name,
      });
    }
  }

  // A sheet that sizes a device publishes the whole table at the operating point, which no
  // static list can enumerate — so the downward half does not run for it.
  if (ownLine(doc)) return out;

  const own = new Set<string>([
    ...doc.params.map((p) => p.name),
    ...doc.equations.map((r) => r.name),
  ]);
  for (const key of doc.provides ?? []) {
    // A separator-bearing key is the re-export idiom, and `sheet-provide` already rules on
    // whether it names a real grandchild — from the parent's BLOCK, so a child's bad re-export is
    // reported once there rather than twice.
    if (key.includes(PROVIDE_SEP)) continue;
    if (own.has(key) || readsScalar(doc, key)) continue;
    out.push({
      rule: 'sheet-provide-coverage',
      severity: 'warning',
      message:
        `provides names "${key}", which is no param and no equation of this sheet — nothing of that ` +
        `name exists to expose to a parent`,
      location: key,
    });
  }
  return out;
}

/** The words of one reason, as the finding's message gives it. */
function refusalText(r: LevelRefusal): string {
  const why: Record<RootClass, string> = {
    independent: 'is classed independent',
    assumed: 'is classed assumed — a typed guess held fixed becomes a fact',
    solved: 'is solved by the engine, so what it sets is derived',
    hold:
      'is the node under a gate that a hold re-solves in a corner check — that node voltage is ' +
      'derived; hold the gate node at the hold expression instead',
    unclassified: 'carries no class — say whether it is independent',
  };
  switch (r.reason) {
    case 'class':
      return `it reads "${r.name}", which ${why[r.cls]}`;
    case 'unresolved':
      return `it reads "${r.name}", which names nothing on the sheet`;
    case 'cycle':
      return `its dependencies loop (${r.via.join(' → ')})`;
    case 'device':
      return `it reads a quantity of ${deviceName(r.device)}, and a node voltage derived from a device is never imposed`;
    case 'node':
      return `it reads ${nodeVoltageName(r.node)}, and an imposed voltage reads typed values only`;
    case 'capacitance':
      return `it reads ${nodeCapacitanceName(r.node)}, and an imposed voltage reads typed values only`;
    case 'equation':
      return `it reads equation "${r.name}"`;
    case 'analysis':
      return `it reads analysis "${r.name}"`;
  }
}

/** Those of `names`, which resolve to nothing, that refuse an expression. The count of the statements of
 *  a sheet file names each of them, and the rest of the circuit is still calculated. */
const unresolvedIn = (tree: SheetTree, names: readonly string[]): readonly string[] =>
  tree.isFromFile ? [] : names;

/** An expression with its whitespace removed — how an imposed level is compared with a hold. */
export const spelled = (e: string): string => e.replace(/\s+/g, '');

/**
 * Whether `expr` may hold a wire in the `levels` of the sheet at `level` — the HOLD filter. A held
 * level is one the designer states: every name it reads is a param marked independent, or stands
 * for one through a parent's override or a child's provide (levelReasons, which gives one reason
 * for each name that is not). So a solved node (`V_tail`), an assumed param, a param a parent
 * overrides from a device's quantity, and an equation are each refused by name, and a wire whose
 * level a device sets is never held. `class: "assumed"` alone never creates a hold.
 *
 * One exception, which is exactly what `hold` does today: the gate of a device whose source node
 * carries a `hold` is held, in a corner check, at the value its hold expression took at the
 * design point. So the gate's wire may be held at that expression (`"vbn": "V_a + casc_n__vgs"`),
 * written as the hold itself — a level derived at the design point and held fixed elsewhere, which
 * the report names as such — and only that wire: the verdict names the device whose gate-source
 * voltage the hold reads, and validation admits the level only on that device's gate wire. The node
 * under the gate stays derived. A hold that balances currents holds no wire and admits nothing.
 */
export function levelEligibility(
  doc: SheetDoc | LinedSheet,
  level: string,
  expr: string,
):
  | { kind: 'imposed' }
  | { kind: 'ideal-bias'; hold: string; device: string }
  | { kind: 'refused'; problems: string[]; reasons: LevelRefusal[] } {
  const tree = treeOf(asLines(doc));
  const lv = tree.levels.get(levelPrefix(level));
  // The device whose gate-source voltage the hold reads: a block's (`casc__vgs`), or the sheet's
  // own (`vgs`).
  for (const p of lv?.params ?? []) {
    if (!holds(p) || spelled(p.hold) !== spelled(expr)) continue;
    const device = lv && gateHeldBy(lv, p);
    if (device) return { kind: 'ideal-bias', hold: p.name, device };
  }
  const reasons = levelReasons(tree, levelPrefix(level), expr);
  return reasons.length
    ? { kind: 'refused', problems: reasons.map(refusalText), reasons }
    : { kind: 'imposed' };
}

/**
 * Why a level may not hold a wire: one reason for each name the level's expression itself reads
 * and may not, and nothing read under that name. A param marked independent gives none; a param of
 * any other class gives its class (with, for one a hold re-solves, the device whose gate the hold
 * keeps); an equation, a quantity of a device and an analysis each give themselves; a name that
 * resolves to nothing is unresolved. A name that only stands for another is followed to what it
 * stands for, as the designer cannot act on the alias: a block param its parent overrides (into
 * the override, read in the parent) and a scalar a child provides (into the child). A loop of such
 * names is a cycle.
 */
function levelReasons(tree: SheetTree, path: string, expr: string): LevelRefusal[] {
  const isAnalysis = analysesOf(tree);
  const unknown = (names: readonly string[]): LevelRefusal[] =>
    unresolvedIn(tree, names).map((name) => ({
      reason: isAnalysis(name) ? 'analysis' : 'unresolved',
      name,
    }));
  const reasonsOf = (id: string): LevelRefusal[] => {
    const { kind, path: at, name } = partsOf(id);
    if (kind === 'equation') return [{ reason: 'equation', name: at + name }];
    if (kind === 'device') return [{ reason: 'device', device: blockPath(at) }];
    if (kind === 'node' || kind === 'capacitance') return [{ reason: kind, node: at + name }];
    const passed = tree.passed(id);
    if (passed) {
      const loop = tree.graph.cycles.find((c) => c.includes(id) && c.every((x) => tree.passed(x)));
      return loop ? [{ reason: 'cycle', via: loopOf(tree, loop) }] : unknown(passed.unplaced);
    }
    // What a solved param's relation reads is read under the name, not by the level: the param's
    // class already says what it is.
    const lv = tree.levels.get(at) as Level;
    const p = lv.params.find((x) => x.name === name) as SheetVar;
    const cls = classOf(p);
    if (cls === 'independent') return [];
    const gate = cls === 'hold' ? gateHeldBy(lv, p) : undefined;
    const device = gate && {
      device: blockPath(gate === OWN_DEVICE ? at : `${at}${gate}${PATH_SEP}`),
    };
    return [{ reason: 'class', name: at + name, cls, ...device }];
  };
  const reasons = namesOf(expr).flatMap((name) => {
    const { ids, unplaced } = tree.reads(name, path, false);
    const read = reach(ids, (id) => Object.values(tree.passed(id)?.binds ?? {}));
    return [...unknown(unplaced), ...[...read].flatMap(reasonsOf)];
  });
  return [...new Map(reasons.map((r) => [JSON.stringify(r), r])).values()];
}

/** The transistor of a level whose gate the hold of `p` keeps (idealBiasOf). */
const gateHeldBy = ({ at }: Level, p: SheetVar): string | undefined =>
  isLine(at) ? undefined : idealBiasOf(at, p);

/**
 * Whether `expr` may configure an analysis or an element at `level` — its frequency, or the value
 * of a component that can carry DC current (see noDcCurrentEligibility). Its roots are independent or
 * assumed params (unclassified refused by name), it names nothing unresolved, reaches no cycle, and
 * crosses no device, solved relation or analysis anywhere in its transitive reach; equations are
 * allowed, taken once over the whole reach. So neither a configuration nor an element value can
 * read an analysis, directly or through an equation. Returns the reasons it may not; none when it
 * may.
 */
export function configEligibility(
  doc: SheetDoc | LinedSheet,
  level: string,
  expr: string,
): string[] {
  const { roots, unresolved, cycles, crossings } = exprProvenance(doc, level, expr);
  const tree = treeOf(asLines(doc));
  const reasons: LevelRefusal[] = [
    ...(['solved', 'hold', 'unclassified'] as const).flatMap((cls) =>
      roots[cls].map((name) => ({ reason: 'class' as const, name, cls })),
    ),
    ...unresolvedIn(tree, unresolved).map((name) => ({ reason: 'unresolved' as const, name })),
    ...cycles.map(({ via }) => ({ reason: 'cycle' as const, via })),
    ...crossings.device.map((device) => ({ reason: 'device' as const, device })),
    ...crossings.analysis.map((name) => ({ reason: 'analysis' as const, name })),
  ];
  return reasons.map(refusalText);
}

/**
 * Whether `expr` may give the value of a component that carries no DC current at `level`: a capacitor,
 * or a resistor in series with one (see resistorsWithoutDcCurrent). Its value moves no node voltage
 * and no current, so it may read what the sizing produces: a quantity of a device, a solved param, a
 * param of any class. It is refused for a name that nothing
 * on the sheet defines, and for an analysis. Returns the reasons it may not; none when it may.
 */
function noDcCurrentEligibility(doc: LinedSheet, level: string, expr: string): string[] {
  const p = exprProvenance(doc, level, expr);
  const tree = treeOf(doc);
  const { levels } = tree;
  /** Whether a name is read from a block whose sheet is missing, which is reported for the block. */
  const isMissing = (name: string): boolean => {
    const own = name.lastIndexOf(PATH_SEP) + 1;
    const of = splitProvide(name.slice(own))?.[0];
    const { members = [] } = levels.get(name.slice(0, own)) ?? {};
    return members.some((m) => m.name === of && !belowOf(m));
  };
  return [
    ...unresolvedIn(tree, p.unresolved).flatMap((name) =>
      isMissing(name) ? [] : [refusalText({ reason: 'unresolved', name })],
    ),
    ...p.crossings.analysis.map((name) => refusalText({ reason: 'analysis', name })),
  ];
}

/** A place of a tree, with the names of the members down to it. */
interface PlaceAt<T extends LinedSheet | TransistorLine = LinedSheet | TransistorLine> {
  readonly at: T;
  readonly path: readonly string[];
}

/** A sheet and each place in its members, each after the one above it. */
function placesOf(at: LinedSheet | TransistorLine, path: readonly string[] = []): PlaceAt[] {
  const members = path.length < MAX_BLOCK_DEPTH ? placeOf(at).members : [];
  return [
    { at, path },
    ...members.flatMap((m) => {
      const below = belowOf(m);
      return below ? placesOf(below, [...path, m.name]) : [];
    }),
  ];
}

/** The sheets among them. */
const sheetsOf = (sheet: LinedSheet): PlaceAt<LinedSheet>[] =>
  placesOf(sheet).filter((x): x is PlaceAt<LinedSheet> => !isLine(x.at));

/**
 * Whether validation refuses the netlist of the tree under `sheet`: an error of its own wiring or of
 * any child's, of how a child's wiring is composed, of an imposed level, or of a device left unwired.
 * Each is reported in its own words, so nothing that reads the netlist reports it again.
 */
export function netlistRefused(sheet: LinedSheet): boolean {
  const refused = (ws: readonly QAWarning[]): boolean => ws.some((w) => w.severity === 'error');
  // In a sheet file, the count of the statements names a node that has no voltage, whether it has one
  // terminal or a feedback loop has to hold it. The rest of the circuit is still calculated.
  const isCounted = ({ about, location }: QAWarning): boolean =>
    location === 'feedback' || (about?.kind === 'netlist' && about.problem === 'one-terminal');
  return (
    sheetsOf(sheet).some(
      ({ at }) =>
        (formatOf(at) === 2 &&
          refused(nodesProblems(at).filter((w) => !at.fromFile || !isCounted(w)))) ||
        refused(oldFormProblems(at).filter((w) => w.rule === 'sheet-nodes')) ||
        refused(composedWiringProblems(at)),
    ) ||
    refused(treeNodesProblems(sheet)) ||
    refused(wiringRefusal(sheet))
  );
}

/** The netlist questions validation asks of a whole tree at its top: whether each imposed level may
 *  be held, and whether each element value and analysis frequency reads only configuration. A
 *  child's are asked here rather than in the child, because a parent's overrides decide what the
 *  child's expressions rest on. Each problem is attributed to the block path it belongs to. */
function treeNodesProblems(doc: LinedSheet): QAWarning[] {
  const out: QAWarning[] = [];
  for (const { at: sheet, path } of sheetsOf(doc)) {
    // A second copy of a block states nothing itself. Its values are checked in the first one.
    if (formatOf(sheet) !== 2 || sheet.from !== undefined) continue;
    const level = path.join(PATH_SEP);
    const found: QAWarning[] = [];
    const levels: unknown = sheet.levels;
    if (isObject(levels))
      for (const [w, e] of Object.entries(levels)) {
        if (typeof e !== 'string') continue;
        const verdict = levelEligibility(doc, level, e);
        if (verdict.kind === 'refused')
          found.push({
            rule: 'sheet-nodes',
            severity: 'error',
            message:
              `levels "${w}": "${e}" cannot hold node ${w} — ${verdict.problems.join('; ')}. A node ` +
              `voltage the sheet holds is stated by the designer: a number, or params classed independent`,
            location: 'levels',
            about: {
              kind: 'netlist',
              problem: 'level-refused',
              wires: [w],
              level: e,
              refused: verdict.reasons,
            },
          });
        else if (verdict.kind === 'ideal-bias') {
          // The hold keeps one device's gates: only that device's gate wires may be held at it —
          // each placement's, for a device placed several times (the placement rule shows them at
          // one operating point, so one gate voltage holds them all) — as this sheet names them,
          // through the port map of a child that wires itself.
          const who = deviceName(verdict.device);
          const gates = gateNodesOf(treeOf(sheet).levels.values(), verdict.device) ?? [];
          if (!gates.includes(w))
            found.push({
              rule: 'sheet-nodes',
              severity: 'error',
              message:
                `levels "${w}": "${e}" is the gate voltage the hold on ${verdict.hold} keeps fixed ` +
                `for ${who}, so it may hold only that device's gate ` +
                (gates.length > 1 ? 'nodes' : 'node') +
                ' — ' +
                (gates.length
                  ? `${who} has its gate${gates.length > 1 ? 's' : ''} on ${gates.length > 1 ? 'nodes' : 'node'} ${gates.join(', ')}`
                  : `${who} names no nodes`),
              location: 'levels',
              about: {
                kind: 'netlist',
                problem: 'level-gate',
                wires: [w],
                devices: [verdict.device],
                level: e,
              },
            });
        }
      }
    const config = (expr: unknown, where: string, noDcCurrent = false): void => {
      if (typeof expr !== 'string') return;
      const problems = (noDcCurrent ? noDcCurrentEligibility : configEligibility)(doc, level, expr);
      if (problems.length)
        found.push({
          rule: 'sheet-nodes',
          severity: 'error',
          message:
            `${where}: "${expr}" cannot configure it — ${problems.join('; ')}. ` +
            (noDcCurrent
              ? 'The value of a component with no DC current reads params, equations and device quantities of the sheet'
              : 'A configuration reads params classed independent or assumed, and equations of them'),
          location: where.startsWith('component') ? 'elements' : 'analyses',
        });
    };
    // The value of a component in a sheet file can read anything, because a search finds it beside the
    // transistors. The count of the statements names what nothing defines.
    const elements = !sheet.fromFile && Array.isArray(sheet.elements) ? sheet.elements : [];
    const idle = elements.length ? resistorsWithoutDcCurrent(sheet) : new Set();
    for (const e of elements)
      config(
        e?.value,
        `component "${String(e?.name)}" value`,
        e?.kind === 'C' || idle.has(e?.name),
      );
    for (const a of Array.isArray(sheet.analyses) ? sheet.analyses : [])
      config(a?.at, `analysis "${String(a?.name)}" at`);
    for (const w of found) out.push(prefixBlockPath(path, w));
  }
  return out;
}

/**
 * The `sheet-dc-inputs` rule over a whole tree: every voltage the design's sizing rests on must
 * say whether the designer states it or the sheet assumes it. Run once, at the top: the walk spans
 * the tree, so running it per level would report a child's overridden param as a root.
 */
function dcInputProblems(doc: LinedSheet): QAWarning[] {
  return typedVoltages(doc).unclassified.map(({ param, devices }): QAWarning => ({
    rule: 'sheet-dc-inputs',
    severity: 'error',
    message:
      `voltage "${param}" feeds the sizing of ${devices.map(deviceName).join(', ')} but ` +
      `carries no class — mark it "independent" (nothing on this sheet determines it, so the ` +
      `designer states it: a supply, a reference, an input common mode, an applied bias, a ` +
      `probe, an output held by a feedback loop outside the sheet, a voltage across a device ` +
      `whose surroundings are not on the sheet) or "assumed" (this ` +
      `sheet's own components determine it, but it types a value for now instead of deriving it)`,
    location: param,
    symbol: param,
    about: { kind: 'decision', decision: 'missing', names: [param], sizes: devices },
  }));
}

/** A list of givens keys as a warning spells them. */
const quoted = (ks: string[]): string => ks.map((k) => `"${k}"`).join(', ');

/** A `sheet-collision` warning for each param, then each equation, of `doc` whose name is in
 *  `names` — something else writes that name into the sheet's scope — in the words `param` and
 *  `equation` give. `exempt` spares a param. */
function collisions(
  doc: Pick<Place, 'params' | 'equations'>,
  names: ReadonlySet<string>,
  param: (name: string) => string,
  equation: (name: string) => string,
  exempt: (p: SheetVar) => boolean = () => false,
): QAWarning[] {
  const warning = (name: string, message: string): QAWarning => ({
    rule: 'sheet-collision',
    severity: 'warning',
    message,
    location: name,
  });
  return [
    ...doc.params
      .filter((p) => names.has(p.name) && !exempt(p))
      .map((p) => warning(p.name, param(p.name))),
    ...doc.equations.filter((r) => names.has(r.name)).map((r) => warning(r.name, equation(r.name))),
  ];
}

/**
 * What an author should know about how a range end reads the design it re-measures. A range-end
 * run holds the hardware the base run sized and re-settles the bias. Two WARNINGS mark the places
 * where an authored sheet takes that outside where it holds — what the author wrote is legal, and
 * which of the reading and the writing is wrong is theirs to decide. Two NOTES (severity `info`)
 * say where a device's CURRENT is different at the range end. That is the circuit behaving as
 * drawn — a mirrored current follows its drain, and whatever is derived from it follows that —
 * so it is nothing to fix, and still something the author of a claim about the range should see.
 */
function complianceReach(doc: LinedSheet): QAWarning[] {
  const out: QAWarning[] = [];
  // Each named end, and the axes together: every corner moves the same params.
  const claims = (doc.operatingRange ?? []).flatMap((e) => {
    const name = e.name?.trim();
    // Shape errors are named above; this check needs a usable name.
    return name ? [{ who: `range end "${name}"`, at: name, moves: Object.keys(e.set ?? {}) }] : [];
  });
  const axes = (Array.isArray(doc.operatingAxes) ? doc.operatingAxes : []).filter(
    (a) => typeof a?.param === 'string',
  );
  if (axes.length)
    claims.push({ who: 'the operating range', at: AXES_LOCATION, moves: axes.map((a) => a.param) });
  if (!claims.length) return out;
  const tree = treeOf(doc);
  const held = heldTreeOf(doc);
  for (const { who, at, moves } of claims) {
    const moved = movedWith(held, moves);
    for (const lv of tree.levels.values()) {
      if (!lv.line) continue;
      const { path } = lv;
      const { states } = lv.line;
      const keyMoved = (k: string): boolean =>
        states[k] !== undefined && moved.has(`d:${path}${k}`);
      const where = path
        ? `the sizing inputs of "${blockPath(path)}"`
        : "this sheet's own sizing inputs";
      /** The note for a device whose current the range end reads from the table rather than
       *  holds, and moves the operating point of through `point`. */
      const readCurrentMoves = (point: string[]): QAWarning => ({
        rule: 'sheet-range',
        severity: 'info',
        message:
          `${who} moves the ${quoted(point)} in ${where}, and that device's current is read ` +
          `from the table rather than given — that current is different there, and so is any ` +
          `current derived from it`,
        location: at,
      });
      if (states.W !== undefined) {
        // Width-first givens are left exactly as authored at a range end, which makes two
        // different things possible, and an author sent to the wrong one of them looks in the
        // wrong place. If the GEOMETRY moves, the range end is not holding the design at all —
        // it is a different transistor, and the report's claim is simply untrue. If the bias
        // reach is elsewhere, the transistor is right and its operating point is the question:
        // the authored spec still sets it there, which reproduces a gate tie only while vds is
        // the one thing that moved; naming the reach is all the engine can honestly do.
        //
        // Hence `vds` is excluded here unconditionally — a drain-only reach never warns. Holding a
        // gm/ID across a drain move is exact on the demo model and close on measured data (see the
        // width-first case in cornerCheckDoc), close enough that warning on every range claim in the
        // library would say nothing an author could act on.
        //
        // A given GATE voltage is excluded for the opposite reason: it is the tie itself. A device
        // given its width and its partner's gate voltage is read at exactly that voltage, so a
        // partner that settles somewhere else at the range end is the mirror working, and the
        // note below says what follows from it.
        const via = Object.keys(states).filter((k) => k !== 'vds' && k !== 'vgs' && keyMoved(k));
        const geometry = via.filter((k) => k === 'W' || k === 'L');
        if (geometry.length)
          out.push({
            rule: 'sheet-range',
            severity: 'warning',
            message:
              `${who} moves the ${quoted(geometry)} in ${where} — it sizes a ` +
              `DIFFERENT transistor there, so what it reports is not this design measured at ` +
              `another condition`,
            location: at,
          });
        // The warning below is about an operating-point SPEC kept across the move — a gm/ID held
        // where a gate-tied device would keep its voltage. Givens that state the gate voltage keep
        // no such spec: the table is read at that gate voltage — the partner's, re-read at the
        // range end, where the device is tied to one, or the number the author stated — and at
        // the new bias, body bias included. Givens that state the current as an expression the
        // range end reaches keep none either: the current follows what it reads (a share of what
        // a tail delivers), and the table is read at it. The note below still says it moved.
        const bias = via.filter((k) => k !== 'W' && k !== 'L');
        if (bias.length && states.vgs === undefined && !keyMoved('id'))
          out.push({
            rule: 'sheet-range',
            severity: 'warning',
            message:
              `${who} reaches ${where}, which fix a width, through ${quoted(bias)} — ` +
              `sizing inputs that fix a width keep their authored operating-point spec at a range end, which ` +
              `holds the same device only when the end moves vds alone`,
            location: at,
          });
        // Given a width and no current, the device's current is whatever the table says at its
        // operating point — a mirror's output device. Where the range end moves that point, the
        // current is different there. `vds` counts here: a drain move is exactly how a tail's
        // current follows the tail node.
        const point = Object.keys(states).filter((k) => k !== 'W' && k !== 'L' && keyMoved(k));
        if (states.id === undefined && point.length && !geometry.length && !lv.line.capacitor)
          out.push(readCurrentMoves(point));
      } else if (held.levels.get(path)?.line?.states.id === undefined) {
        // Held on its gate voltage because a hold balances its current (cornerCheckDoc): its
        // authored current is the design point's and is not kept, so the note above applies
        // through whatever the held givens still read — the gate voltage and the bias axes. The
        // geometry is held as numbers, so it cannot move.
        const point = ['vgs', ...BIAS_AXES].filter(keyMoved);
        if (point.length) out.push(readCurrentMoves(point));
      } else if (keyMoved('id')) {
        // The authored current IS the hardware description at a range end (a mirror ratio, a
        // tail split, a share of another device's current), so it is re-evaluated there on
        // purpose, and the held device is re-biased to carry the new value.
        const { binds } = tree.reads(states.id?.written, path, false);
        const through = Object.keys(binds).filter((n) => moved.has(binds[n]));
        out.push({
          rule: 'sheet-range',
          severity: 'info',
          message:
            `${who} changes the current set in ${where}: its expression reads ` +
            `${quoted(through)}, which ${through.length > 1 ? 'move' : 'moves'} there, so the ` +
            `device keeps its width and carries a different current`,
          location: at,
        });
      }
    }
  }
  return out;
}

/** Whether `name` is how a sheet reads one of its table's columns under the affixed name
 *  (`table__k`, see passthroughName and the sheet's sizing): it sizes a device, and the name joins
 *  to the reserved block name. Such a column is not enumerable, like any pass-through column. */
const readsAffixedColumn = (at: LinedSheet | TransistorLine, name: string): boolean =>
  !!placeOf(at).line && splitProvide(name)?.[0] === TABLE_AFFIX;

/** Whether `name` is a quantity of a transistor that the sheet states in its own names. The transistor
 *  gives each column of its table too, which no static list can enumerate. */
const isOfTransistor = (members: Iterable<Member>, name: string): boolean => {
  const of = splitProvide(name)?.[0];
  return [...members].some((m) => isLine(m) && inNamesOfSheet(m) && m.name === of);
};

/** One param of a tree: its path (`bias.V_B1`), and its name in the whole tree's walk
 *  (`bias__V_B1`). */
export interface TreeParam {
  p: SheetVar;
  id: string;
  atom: string;
}

/** Every param of a tree, the top sheet's first, each sheet's before its blocks'. */
export const paramsOfTree = (sheet: LinedSheet): TreeParam[] =>
  placesOf(sheet).flatMap(({ at, path }) => {
    const params: unknown = placeOf(at).params;
    return (Array.isArray(params) ? (params as SheetVar[]) : []).map((p) => ({
      p,
      id: [...path, p.name].join(PATH_SEP),
      atom: [...path, p.name].join(PROVIDE_SEP),
    }));
  });

/** A solved or held param that may go without a typed range (openRanges). */
export interface OpenParam extends TreeParam {
  /** The quantity that it is of some transistors, where it is their length or their gm/ID. */
  readonly sets?: { readonly quantity: 'l' | 'gm_id'; readonly of: readonly Level[] };
}

/**
 * The solved and held params of a tree that state no range and may go without one, as far as can be
 * told before a table is read: a device's length or its gm/ID, whose range the table gives; and, in a
 * tree that states its wiring, a param that can be a voltage — in volts, or with no unit — whose range
 * the wiring gives, or the tables where no node limits it. Whether it is a node's voltage, and whether
 * its range can be read, is settled when the sheet is evaluated, where the tables say which way each
 * device's voltages run; one whose range cannot be read is refused there, with the reason. Anything
 * else — a current, a ratio, a resistance — is the design's scale, which only its author can say where
 * to look for.
 */
export const openRanges = (sheet: LinedSheet): readonly OpenParam[] =>
  withRangeRead(
    sheet,
    paramsOfTree(sheet).filter(({ p }) => !ranged(p)),
  );

/** The solved and held params among `params` whose range is read: each length and each gm/ID, whose table
 *  holds more than a typed range, and each voltage that states no range (openRanges). */
export function withRangeRead(
  sheet: LinedSheet,
  params: readonly TreeParam[],
): readonly OpenParam[] {
  const solved = params.filter(({ p }) => solvedRelation(p) || holds(p));
  if (!solved.length) return [];
  const lengths = setBy(sheet, 'L');
  const gmIds = setBy(sheet, 'gm_id');
  const wired = flattened(sheet);
  return solved.flatMap((x): OpenParam[] => {
    const ofLength = lengths.get(x.id);
    if (ofLength) return [{ ...x, sets: { quantity: 'l', of: ofLength } }];
    const ofGmId = gmIds.get(x.id);
    if (ofGmId) return [{ ...x, sets: { quantity: 'gm_id', of: ofGmId } }];
    const isVoltage = x.p.unit === undefined || x.p.unit === 'V';
    return wired && isVoltage && !ranged(x.p) ? [x] : [];
  });
}

/** Surface authoring problems as warnings; never throws, never mutates the sheet. Structural
 *  and device-independent — identifier resolution against the live values is eval's job.
 *  Recurses into composed children, attributing each child's findings to its block. */
export function validateSheet(from: SheetDoc | LinedSheet): QAWarning[] {
  // A document in a format this app does not read is kept as stored and read no further: anything
  // said about its keys would be said in the wrong format's terms.
  if (formatOf(from) === 'unknown') return formatProblems(from);
  const sheet = asLines(from);
  // Which params of the tree may state no range is a question of the whole tree, asked at its top.
  return sheetProblems(sheet, 0, new Set(openRanges(sheet).map(({ p }) => p)));
}

/** validateSheet for one sheet `depth` blocks down in its tree. `open` holds the params of the tree
 *  that may state no range. `byBlock`: the nodes that the block of the sheet gives its transistor. */
function sheetProblems(
  sheet: LinedSheet,
  depth: number,
  open: ReadonlySet<SheetVar>,
  byBlock?: unknown,
): QAWarning[] {
  if (formatOf(sheet) === 'unknown') return formatProblems(sheet);
  const line = ownLine(sheet);
  const wired = wiredDiode(deviceWires(sheet, byBlock));
  return [
    ...duplicateProblems(sheet),
    ...logicNameProblems(sheet),
    ...paramProblems(sheet, open),
    ...(line ? [...sizingProblems(line), ...regionProblems(line, wired)] : []),
    ...takenNames(sheet),
    ...checkProblems(sheet),
    ...rangeProblems(sheet),
    ...simplificationProblems(sheet),
    ...headroomProblems(sheet),
    ...noiseFormProblems(sheet),
    ...oldFormProblems(sheet),
    ...displayUnitProblems(sheet),
    ...unitProblems(sheet),
    ...(line ? drainProblems(line, wired) : []),
    // The netlist's own structure where the sheet is in the format that has one. The questions about
    // the whole tree — what an imposed level rests on, whether every device is wired — are asked
    // once, at the top. Whether a child that states wiring is composed by a sheet that states its own
    // is asked of every sheet, in either format; a child that is only referenced is judged once
    // resolved (runSheet validates the resolved document).
    ...(formatOf(sheet) === 2 ? nodesProblems(sheet) : []),
    ...composedWiringProblems(sheet),
    ...(depth === 0
      ? [...treeNodesProblems(sheet), ...wiringRefusal(sheet), ...dcInputProblems(sheet)]
      : []),
    ...unsettledGates(sheet, depth === 0),
    ...looseBalances(sheet),
    // The composition interface, both ways: names read across a block boundary, and names this
    // sheet declares it exposes. Runs for every sheet — a leaf with no children still publishes.
    ...provideCoverage(sheet),
    // Composition: each member, with its findings attributed to it.
    ...memberProblems(sheet, depth, open),
  ];
}

/** A least headroom that reads the headroom of a transistor that it is for, also through an equation. It
 *  compares that headroom with itself. The one that a sheet states is for every transistor in it and in
 *  its blocks. And one of a transistor that has no headroom, because it need not be in saturation. */
function headroomProblems(sheet: LinedSheet): QAWarning[] {
  const { levels } = treeOf(sheet);
  return leastHeadroomsOf(sheet).flatMap((least) => {
    const { id, min, of } = least;
    const asked = `the headroom asked of ${of?.name ?? 'each transistor'}`;
    const itself = exprProvenance(sheet, '', min).unresolved.flatMap((read): QAWarning[] => {
      const name = read.replaceAll(PROVIDE_SEP, PATH_SEP);
      const part = name.endsWith('.headroom') ? name.slice(0, -'.headroom'.length) : undefined;
      if (part === undefined || (of?.name ?? part) !== part) return [];
      if (!levels.get(levelPrefix(part))?.line) return [];
      return [
        {
          rule: 'sheet-check',
          severity: 'error',
          message:
            `${asked} reads ${name}, so it compares the headroom with itself. ` +
            'Write another voltage',
          location: id,
        },
      ];
    });
    if (!of || coveredBy(sheet, least).length) return itself;
    return [
      ...itself,
      {
        rule: 'sheet-check',
        severity: 'warning',
        message:
          `${asked} has no effect, because ${of.name} ` +
          (of.region === undefined
            ? 'is diode-connected'
            : of.region === 'none'
              ? 'can be in any region'
              : `must be in ${of.region}`),
        location: id,
      },
    ];
  });
}

/** The thermal-noise figures that already carry the body effect where the table has gmb (the
 *  γ-model keys) or are the table's own noise (the measured ones). */
const NOISE_FIGURES = ['svth_m', 'vnth_m', 'svth', 'vnth'] as const;

/**
 * An expression that reads γ against gm and reads neither gmb nor a noise figure computes the
 * thermal floor as 4kTγ/gm: without body effect, so low by 1 + gmb/gm in power on any table that
 * carries gmb, where γ itself is read against gm + gmb. A warning, since a sheet may mean it; it is
 * checked per level, for the sheet's own `gamma` and for each block's published `<block>__gamma`.
 */
function noiseFormProblems(doc: LinedSheet): QAWarning[] {
  const sites: { expr: string; location: string; what: string }[] = [
    ...doc.equations.map((r) => ({ expr: r.expr, location: r.name, what: `equation "${r.name}"` })),
    ...doc.checks.flatMap((c) =>
      [c.lhs, c.rhs].map((expr) => ({ expr, location: c.id, what: `check "${c.id}"` })),
    ),
    ...membersOf(doc).flatMap((u) => [
      ...Object.entries(u.params ?? {}).map(([k, expr]) => ({
        expr,
        location: u.name,
        what: `block "${u.name}" param "${k}"`,
      })),
      ...(isLine(u) && inNamesOfSheet(u) ? Object.entries(u.states) : []).map(([k, s]) => ({
        expr: s?.expr ?? '',
        location: u.name,
        what: `${k} of ${u.name}`,
      })),
    ]),
  ];
  const out: QAWarning[] = [];
  for (const { expr, location, what } of sites) {
    const names = new Set(namesOf(expr));
    for (const n of names) {
      if (n !== 'gamma' && !n.endsWith(`${PROVIDE_SEP}gamma`)) continue;
      const p = n.slice(0, -'gamma'.length);
      if (!names.has(`${p}gm`) || names.has(`${p}gmb`)) continue;
      if (NOISE_FIGURES.some((f) => names.has(`${p}${f}`))) continue;
      out.push({
        rule: 'sheet-noise-form',
        severity: 'warning',
        symbol: n,
        message:
          `${what} reads ${n} against ${p}gm without ${p}gmb, which is the thermal floor without ` +
          `body effect, low by 1 + gmb/gm in power on a table that carries gmb — read ` +
          `${p}svth_m or ${p}vnth_m, or include ${p}gmb`,
        location,
      });
    }
  }
  return out;
}

/** Each name that more than one param or equation of `doc` has, as the finding that validation
 *  refuses the sheet with and that the structure gate withholds the name's readers on. In the order
 *  each name first appears, params before equations. A script can pass an entry with no name, which
 *  no expression can read, so two of those are no such name. */
export function duplicateNames(doc: Pick<Place, 'params' | 'equations'>): StructureFinding[] {
  const at = new Map<string, { places: number[]; equationPlaces: number[] }>();
  const declare = (name: unknown, list: 'places' | 'equationPlaces', k: number): void => {
    if (typeof name !== 'string' || !name.trim()) return;
    const d = at.get(name) ?? { places: [], equationPlaces: [] };
    d[list].push(k + 1);
    at.set(name, d);
  };
  doc.params.forEach((p, k) => declare(p.name, 'places', k));
  doc.equations.forEach((e, k) => declare(e.name, 'equationPlaces', k));
  return [...at]
    .filter(([, d]) => d.places.length + d.equationPlaces.length > 1)
    .map(([name, { places, equationPlaces }]) => ({
      why: 'duplicate',
      names: [name],
      relations: equationPlaces.length ? [name] : [],
      ...(places.length ? { places } : {}),
      ...(equationPlaces.length ? { equationPlaces } : {}),
    }));
}

/** A name that more than one param or equation of the sheet has. The evaluation withholds what reads
 *  it and reports it in the same words. */
const duplicateProblems = (doc: LinedSheet): QAWarning[] =>
  duplicateNames(doc).map((finding) => ({
    rule: 'sheet-structure',
    severity: 'error',
    message: structureMessage([finding]),
    location: finding.names[0],
  }));

/** A param or an equation named with a word of the logic, which every expression reads as the operator:
 *  `not + 1` is not (+1). */
const logicNameProblems = (doc: LinedSheet): QAWarning[] =>
  [...doc.params, ...doc.equations]
    .filter(({ name }) => LOGIC_WORDS.has(name))
    .map(({ name }) => ({
      rule: 'sheet-param',
      severity: 'error',
      message: `"${name}" is a logical operator, so no value can have this name`,
      location: name,
      about: { kind: 'entry', field: 'name', value: name, problem: 'reserved' },
    }));

/** The params' own problems: each param on its own, then the solved params' structure. */
function paramProblems(doc: LinedSheet, open: ReadonlySet<SheetVar>): QAWarning[] {
  const out: QAWarning[] = [];
  const unread = doc.params.some((p) => solvedRelation(p) !== undefined)
    ? structureGates(treeOf(doc).graph).unread
    : undefined;
  for (const p of doc.params) {
    // A choice with no value found for it is not a number (withFound): evaluation says so.
    const isLeft = finds(p) || p.open || p.expr !== undefined;
    if (!Number.isFinite(p.value) && !(isLeft && Number.isNaN(p.value))) {
      out.push({
        rule: 'sheet-param',
        severity: 'error',
        message: `param "${p.name}" is not a finite number`,
        location: p.name,
        about: { kind: 'entry', field: 'value', value: p.value, problem: 'not-a-number' },
      });
    }
    // `class` is the author's word on what kind of DC level the param is. `solved` is not theirs
    // to give — the engine decides that from designConstraint/solveFor — and a solved param
    // carrying a class would say two different things about one value.
    const cls: unknown = p.class;
    if (cls !== undefined && (typeof cls !== 'string' || !PARAM_CLASSES.has(cls))) {
      out.push({
        rule: 'sheet-dc-inputs',
        severity: 'error',
        message:
          cls === 'solved'
            ? `param "${p.name}": class "solved" is derived, never authored — a param is solved ` +
              `when a design constraint moves it or it carries solveFor`
            : `param "${p.name}" has unknown class "${String(cls)}" — use one of ` +
              quoted([...PARAM_CLASSES]),
        location: p.name,
      });
    } else if (cls !== undefined && (solvedRelation(p) || holds(p))) {
      out.push({
        rule: 'sheet-dc-inputs',
        severity: 'error',
        message: solvedRelation(p)
          ? `param "${p.name}" is solved by the engine, so its class is derived — drop class "${String(cls)}"`
          : `param "${p.name}" carries hold, so its class is derived — drop class "${String(cls)}"`,
        location: p.name,
        // A class on a param the engine solves: the class, and the relation that solves it.
        ...(solvedRelation(p)
          ? {
              about: {
                kind: 'entry',
                field: 'class',
                value: cls,
                problem: 'solved',
                relation: constrained(p) ? 'designConstraint' : 'solveFor',
              },
            }
          : {}),
      });
    }
    // A param that solves for itself reads zero everywhere in its range, and hides the loop it
    // was meant to close. Only the self-reference is checkable here — whether the target
    // resolves at all depends on the live value set, which is eval's job.
    if (p.solveFor === p.name) {
      out.push({
        rule: 'sheet-param',
        severity: 'error',
        message: `param "${p.name}" solves for itself — name the value it is an estimate of`,
        location: p.name,
        about: { kind: 'decision', decision: 'missing', names: [p.name] },
      });
    }
    // `held` marks the constraint a corner check generates from a hold (holdAsConstraint). Written in
    // a document it would make an ordinary constraint read as a node under a gate.
    const dc: unknown = p.designConstraint;
    if (isObject(dc) && Object.prototype.hasOwnProperty.call(dc, 'held')) {
      out.push({
        rule: 'sheet-param',
        severity: 'error',
        message:
          `param "${p.name}": its design constraint carries "held", which the engine sets on the ` +
          `constraint it generates from a hold in a corner check, and is never written — ` +
          `drop it, or write the relation as a hold`,
        location: p.name,
      });
    }
    // A relation that never reads its own param cannot single it out: whatever it reads is the
    // same at every value of the param, so a search would land on `min` and call it found.
    if (unread?.has(p.name))
      out.push({
        rule: 'sheet-param',
        severity: 'error',
        // The evaluation refuses the param in the same words, so a reader of both meets them once.
        message: structureMessage([undeterminedBy(p.name)]),
        location: p.name,
        about: { kind: 'decision', decision: 'unmoved', names: [p.name] },
      });
  }

  out.push(...findProblems(doc));

  // Constrained params: one home for the structural checks (constraintProblem), so evaluation fails
  // closed on the SAME words this raises as an error — the bindProblem discipline. This also
  // catches a half-written constraint ({lhs} only), which the constrained() shape guard rejects and
  // which would otherwise freeze the param: neither swept nor solved, with the sheet still reading
  // feasible.
  const issue = constraintIssue(doc.params, (p) => ({ ok: open.has(p) }));
  if (issue) {
    out.push({
      rule: 'sheet-param',
      severity: 'error',
      message: issue.message,
      // A missing range is about the param itself, whose item the evaluation fails with it too.
      location: issue.range && issue.params.length === 1 ? issue.params[0] : 'params',
      about: {
        kind: 'decision',
        decision: issue.range
          ? 'range'
          : declarationWhy(doc, issue.params) === 'decision-twice'
            ? 'twice'
            : 'missing',
        names: issue.params,
        ...(issue.missing ? { missing: issue.missing } : {}),
      },
    });
  }
  return out;
}

/** What is wrong with the values this sheet gives to the search (SheetVar.prefer), with a choice's
 *  range, and with the order of the searches. */
function findProblems(doc: LinedSheet): QAWarning[] {
  const out: QAWarning[] = [];
  const report = (
    location: string,
    field: string,
    value: unknown,
    problem: EntryAbout['problem'],
    message: string,
  ): void =>
    void out.push({
      rule: 'sheet-param',
      severity: 'error',
      message,
      location,
      about: { kind: 'entry', field, value, problem },
    });
  const given = doc.params.filter((p) => p.prefer !== undefined);
  const lengths = setBy(doc, 'L');
  for (const p of given) {
    const say = (problem: EntryAbout['problem'], message: string): void =>
      report(p.name, 'prefer', p.prefer, problem, `param "${p.name}" ${message}`);
    if (!finds(p))
      say('preferred-end', `prefers "${String(p.prefer)}" — it must be "min" or "max"`);
    else if (engineSolved(p) || holds(p))
      say('solved', 'is solved by the engine, so the search cannot set it — drop "prefer"');
    else if (p.role !== 'choice')
      say('not-a-choice', 'is given to the search and is not a choice — mark it "role": "choice"');
    else if (!lengths.has(p.name))
      say('not-a-length', "is given to the search and is no device's length — type its value");
  }
  for (const p of doc.params) {
    const r: unknown = p.range;
    if (r === undefined) continue;
    const { min = -Infinity, max = Infinity } = isObject(r)
      ? (r as { min?: number; max?: number })
      : {};
    if (!isObject(r) || !(min <= max))
      report(p.name, 'range', r, 'empty-range', `param "${p.name}": its range holds no value`);
    // The range is every value the designer accepts, so a typed value outside it contradicts it.
    else if (!finds(p) && !engineSolved(p) && !holds(p) && (p.value < min || p.value > max))
      out.push({
        rule: 'sheet-param',
        severity: 'warning',
        message: `${p.name} is typed at ${quantityText(p.value, p.unit)}, outside the range that the sheet accepts for it`,
        location: p.name,
      });
  }
  const names = doc.params.filter(finds).map((p) => p.name);
  const order: unknown = doc.findOrder;
  const complete =
    Array.isArray(order) && order.length === names.length && names.every((n) => order.includes(n));
  if (order === undefined ? names.length > 1 : !complete)
    report(
      'findOrder',
      'findOrder',
      order,
      'find-order',
      `"findOrder" must name each value given to the search once: ${names.length ? quoted(names) : 'none is'}`,
    );
  return out;
}

/** Whether the statements of a sheet about its own transistor give one operating point and one drain
 *  voltage. */
function sizingProblems(line: TransistorLine): QAWarning[] {
  const out: QAWarning[] = [];
  const bound = BINDABLE.filter((k) => line.states[k] !== undefined);
  const problem = bindProblem(bound);
  if (problem) {
    out.push({
      rule: 'sheet-givens',
      severity: 'error',
      message: `givens ${problem}`,
      location: 'givens',
      about: { kind: 'entry', field: 'givens', value: bound, problem: 'pair' },
    });
  }
  // Every sized device states its drain voltage. That holds whatever table the sheet is later
  // run on, so it is said here with no table in hand, in the words the sizing fails on. A
  // warning, not an error: the sizing is what refuses the device, and a sheet that is still
  // run reaches it — where the report names the axis to state, so the fix is offered in place.
  if (!statesDrain({ vds: line.states.vds?.expr, diode: line.diode })) {
    out.push({
      rule: 'sheet-givens',
      severity: 'warning',
      message: gapsMessage([{ axis: 'vds' }], false, false),
      location: 'givens',
      about: { kind: 'entry', field: 'vds', problem: 'no-drain' },
    });
  }
  return out;
}

/** A region that is asked of a diode connection. `wired`: the nodes put the gate on the drain
 *  (wiredDiode), which the message names as the reason. */
function regionProblems(line: TransistorLine, wired: boolean): QAWarning[] {
  const { region, diode } = line;
  if (region === undefined || region === 'none' || !REGIONS.has(region) || diode !== true)
    return [];
  return [
    {
      rule: 'sheet-givens',
      severity: 'error',
      message: inNamesOfSheet(line)
        ? 'a region is stated, and the gate is on the drain — the drain is then at the gate ' +
          'voltage, so there is no region to choose. Remove the region'
        : (wired
            ? 'the givens declare a region, and the nodes put the gate on the drain — a diode ' +
              'connection'
            : 'the givens declare a region beside a diode connection') +
          ' — the drain is the gate, so whether vds clears vdsat is not a question the design ' +
          'leaves open. Drop region',
      location: 'givens',
      about: { kind: 'entry', field: 'region', value: region, problem: 'diode' },
    },
  ];
}

/** A diode connection already fixes vds; declaring both means one of them is a fiction, and
 *  guessing which the author meant would be worse than saying so.
 *
 *  `vgs` alongside a diode connection is a different case and is deliberately LEGAL — do not
 *  add a symmetric check. The connection says vds FOLLOWS vgs, collapsing the table onto its
 *  vds = vgs diagonal; a given vgs then names the point on that diagonal. The two statements
 *  are independent and both hold, exactly as a diode connection plus a given gm/ID already
 *  does. It is vds that cannot also be declared, because that one names the same coordinate
 *  twice with two different numbers. */
function drainProblems(line: TransistorLine, wired: boolean): QAWarning[] {
  if (!line.diode || line.states.vds === undefined) return [];
  return [
    {
      rule: 'sheet-givens',
      severity: 'error',
      message: wired
        ? 'the nodes put the gate on the drain — a diode connection, which ties vds to vgs — and the ' +
          'givens declare a vds, which cannot also hold. Drop the vds, or move the gate'
        : 'the givens declare both a diode connection and a vds — the connection ties vds to vgs, so a ' +
          'separate vds cannot also hold. Drop one',
      location: 'givens',
    },
  ];
}

/** The names of a sheet that something else takes: the checks the engine adds, the constants, and what
 *  the sizing of the sheet's own transistor gives. */
function takenNames(doc: LinedSheet): QAWarning[] {
  const out: QAWarning[] = [];
  const line = ownLine(doc);
  // The checks the engine adds are reported under their own ids beside the authored ones, and
  // results are keyed by id (see engineChecks).
  for (const { id } of engineChecks(line))
    if (doc.checks.some((r) => r.id === id))
      out.push({
        rule: 'sheet-check',
        severity: 'error',
        message:
          `check id "${id}" is the id of the check the engine adds for ` +
          (id === MIN_WIDTH_CHECK_ID
            ? 'the smallest width the device can be drawn at — rename the authored check, or ' +
              'drop it'
            : 'the region the device must operate in — rename the authored check, or drop it in ' +
              'favour of the region'),
        location: id,
        about: { kind: 'entry', field: 'id', value: id, problem: 'reserved' },
      });

  // A param or equation named like a constant shadows it: every expression of the sheet that
  // names it reads the sheet's value, not the constant's. Where a device is sized and publishes
  // the name too, the warning below says more and is the one given.
  out.push(
    ...collisions(
      doc,
      line ? new Set([...CONSTANT_NAMES].filter((n) => !DEVICE_NAMES.has(n))) : CONSTANT_NAMES,
      (n) =>
        `param "${n}" has the name of the constant ${n} (${CONSTANTS[n]}), so the sheet reads this param wherever it names ${n}, not the constant; rename it`,
      (n) =>
        `equation "${n}" has the name of the constant ${n} (${CONSTANTS[n]}), so the sheet reads this equation wherever it names ${n}, not the constant; rename it`,
    ),
  );

  // At a level that sizes a device, what the sizing gives takes the name of a param in everything
  // that reads the sized device: every namespace quantity the table supports, the selectors, the
  // ceiling, and the table scalars (`T`, `UT`, `w`) it reads again at the sized width. That is so on a
  // table that carries the quantity, which is not every table, so the same sheet reads the author's
  // number on one table and the device's on another with nothing said. An equation of the same name
  // takes the place of the device's value. A param that IS the given of the same name
  // (`gm_id: "gm_id"`) is exempt: the sizing gives back the number it was handed.
  if (line)
    out.push(
      ...collisions(
        doc,
        DEVICE_NAMES,
        (n) =>
          `param "${n}": the sizing publishes a quantity named ${n}, which overwrites this param where a device is sized; rename it`,
        (n) =>
          `equation "${n}": the sizing publishes a quantity named ${n}, which this equation replaces for every row after it — the device's own value included; rename it`,
        (p) => line.states[p.name]?.written === p.name,
      ),
    );
  return out;
}

/** The checks' problems: duplicate ids, then each check's id, kind, operator and tolerance. */
function checkProblems(doc: LinedSheet): QAWarning[] {
  const out: QAWarning[] = [];
  // Duplicate check ids collapse silently downstream: indexTreeResults keys results by id, so
  // the sweep charts one curve where two checks exist and bindingCheck can name the WRONG
  // worst check. (A child reusing a parent's id is fine — paths disambiguate across levels.)
  const checkIds = new Set<string>();
  for (const r of [...doc.checks, ...leastHeadroomsOf(doc)]) {
    if (checkIds.has(r.id)) {
      out.push({
        rule: 'sheet-check',
        severity: 'error',
        message: `duplicate check id "${r.id}" — results are keyed by id, so one of them would silently shadow the other in sweeps and the binding-check badge`,
        location: r.id,
        about: { kind: 'entry', field: 'id', value: r.id, problem: 'duplicate' },
      });
    }
    checkIds.add(r.id);
  }

  for (const r of doc.checks) {
    // Reserved so a tree-keyed id (`cs.headroom`, `cm-lo@check`) can never collide with an
    // authored one — the same silent-shadowing hazard the duplicate-id check above exists for.
    const idSep = idSepProblem(r.id);
    if (idSep) {
      out.push({
        rule: 'sheet-check',
        severity: 'error',
        message: `check id "${r.id}" contains "${idSep}" — reserved for tree-keyed check ids (block paths like cs${PATH_SEP}headroom, range-end ids like cm-lo${RANGE_END_SEP}check)`,
        location: r.id,
      });
    }
    // An error, not a warning: only the kinds the verdict knows as hard can gate it, so a check
    // under any other spelling — an earlier name included — would otherwise sit out silently.
    if (!CHECK_KINDS.has(r.kind)) {
      out.push({
        rule: 'sheet-check',
        severity: 'error',
        message: `check "${r.id}" has unknown kind "${r.kind}" — use one of ${quoted([...CHECK_KINDS])}`,
        location: r.id,
      });
    }
    if (!CHECK_OPS.has(r.op)) {
      out.push({
        rule: 'sheet-check',
        severity: 'error',
        message: `check "${r.id}" has unknown operator "${r.op}"`,
        location: r.id,
        about: { kind: 'entry', field: 'op', value: r.op, problem: 'operator' },
      });
    }
    if (r.op === '==' && r.tolPct === undefined) {
      out.push({
        rule: 'sheet-tol',
        severity: 'warning',
        message: `equality check "${r.id}" has no tolPct (will require an exact match)`,
        location: r.id,
      });
    }
    // A non-finite tolPct poisons the '==' margin arithmetic into NaN; eval degrades that
    // to `na` (fail-closed), but the authoring mistake should be named at the source. The reader of a
    // sheet file names it already.
    if (!doc.fromFile && r.tolPct !== undefined && (!Number.isFinite(r.tolPct) || r.tolPct < 0)) {
      out.push({
        rule: 'sheet-tol',
        severity: 'error',
        message: `check "${r.id}" tolPct must be a finite number >= 0, got ${r.tolPct}`,
        location: r.id,
        about: { kind: 'entry', field: 'tolPct', value: r.tolPct, problem: 'not-a-number' },
      });
    }
  }
  return out;
}

/**
 * The names a range end's set expression reads that a corner may not be defined by. A corner is
 * defined by numbers the designer gives: the expression may read numbers, constants, and params of
 * the same sheet whose typed value the engine does not solve, constrain or hold. Anything else (an
 * equation, a value a block provides, a device quantity, a solved or held param, a name the sheet
 * does not have) is returned, in the order the expression reads it. Empty for an expression that
 * does not parse.
 */
export function setReads(doc: SheetDoc | LinedSheet, expr: unknown): string[] {
  const read = treeOf(asLines(doc)).meanings(expr, '');
  return [...read].flatMap(([name, meaning]) => (isTyped(meaning) ? [] : name));
}

/**
 * The problems of the simplifications a sheet declares, on itself and on each block entry: a name
 * the engine does not know, or one it does not evaluate yet (so a declaration is never silently
 * ignored); a typed drain voltage that does not parse or reads anything but numbers, constants and
 * typed params (setReads, the rule a range end's value keeps); and a bare declaration that covers a
 * device whose givens declare it in triode, which reading the device at its own gate voltage would
 * move out of the region it is designed in. A block's own sheet answers for its own declaration.
 */
function simplificationProblems(doc: LinedSheet): QAWarning[] {
  const out: QAWarning[] = [];
  const check = (
    list: unknown,
    location: string,
    covers: LinedSheet | TransistorLine | undefined,
  ): void => {
    if (list === undefined) return;
    const problem = (message: string, about?: QAWarning['about']): void =>
      void out.push({
        rule: 'sheet-simplification',
        severity: 'error',
        message,
        location,
        ...(about ? { about } : {}),
      });
    const where = location === SIMPLIFICATIONS_LOCATION ? 'the sheet' : `block "${location}"`;
    if (!Array.isArray(list)) {
      problem(`the simplifications declared on ${where} are not a list`);
      return;
    }
    for (const s of list) {
      const name = typeof s === 'string' ? s : isObject(s) ? s.name : undefined;
      if (typeof name !== 'string') {
        problem(`a simplification declared on ${where} has no name`);
        continue;
      }
      if (!SIMPLIFICATION_NAMES.includes(name as SimplificationName)) {
        const known = STRUCTURE_ASSUMPTIONS.includes(name as never) && name !== 'fixed-vds-lookups';
        problem(
          known
            ? `the simplification "${name}" declared on ${where} is not evaluated by the engine yet — remove it, or declare ${SIMPLIFICATION_NAMES.join(' or ')}`
            : `"${name}", declared on ${where}, is not a simplification the engine knows — the one it evaluates is ${SIMPLIFICATION_NAMES.join(' or ')}`,
          {
            kind: 'entry',
            field: 'name',
            value: name,
            problem: known ? 'not-evaluated' : 'unknown-name',
          },
        );
        continue;
      }
      if (isObject(s)) {
        const vds = s.vds;
        if (typeof vds !== 'string' || !parses(vds)) {
          problem(
            `the drain voltage of the simplification "${name}" declared on ${where} does not parse`,
            {
              kind: 'entry',
              field: 'vds',
              value: vds,
              problem: 'syntax',
            },
          );
          continue;
        }
        const read = setReads(doc, vds);
        if (read.length) {
          problem(
            `the drain voltage of the simplification "${name}" declared on ${where} reads ${quoted(read)}, which ${read.length > 1 ? 'are' : 'is'} not a typed value — type it from numbers, constants and typed params`,
            { kind: 'entry', field: 'vds', value: vds, key: read[0], problem: 'not-typed' },
          );
          continue;
        }
        // One signed number over devices of both channel types is right for one of them only, on
        // tables that keep a p-channel device's voltages negative. A sheet file types a size.
        const kinds = new Set(doc.fromFile ? [] : coveredDevices(covers).map((d) => d.polarity));
        if (kinds.size > 1)
          out.push({
            rule: 'sheet-simplification',
            severity: 'warning',
            message: `the simplification "${name}" declared on ${where} types one drain voltage, ${vds}, for both n-channel and p-channel devices — on a table that keeps p-channel voltages negative, it is right for one channel type only. Declare the typed form on each block entry instead`,
            location,
          });
        continue;
      }
      // The bare form, on each device it covers down to a nearer declaration.
      for (const device of triodeCovered(covers))
        problem(
          `the simplification "${name}" declared on ${where} reads ${device ? `transistor "${device}"` : 'the device of this sheet'} at a drain voltage equal to its gate voltage, and its givens declare it in triode — type the drain voltage in the simplification`,
          { kind: 'entry', field: 'name', value: name, key: device, problem: 'triode' },
        );
    }
  };
  check(doc.simplifications, SIMPLIFICATIONS_LOCATION, doc);
  for (const b of membersOf(doc)) {
    const own = ofItsSheet(b);
    check(b.simplifications, b.name, declaresOwn(own) ? undefined : belowOf(b));
    // A block's own typed drain voltage reads its params as this sheet sets them: one this sheet
    // sets from anything but typed values would move the drain voltage with every search.
    for (const sim of Array.isArray(own) ? own : []) {
      if (!isObject(sim) || typeof sim.vds !== 'string' || !parses(sim.vds)) continue;
      for (const n of namesOf(sim.vds)) {
        const set = b.params?.[n];
        const read = set === undefined ? [] : setReads(doc, set);
        if (read.length)
          out.push({
            rule: 'sheet-simplification',
            severity: 'error',
            message: `the drain voltage of the simplification declared on block "${b.name}" reads "${n}", which this sheet sets from ${quoted(read)} — a typed drain voltage reads only typed values`,
            location: b.name,
            about: { kind: 'entry', field: 'vds', value: sim.vds, key: n, problem: 'not-typed' },
          });
      }
    }
  }
  return out;
}

/** Whether a list declares a simplification the engine evaluates: one that covers anything. */
const declaresOwn = (list: unknown): boolean => firstSimplification(list) !== undefined;

/** The simplifications that the sheet of a block declares on itself. */
const ofItsSheet = (member: Member): unknown =>
  isLine(member) ? undefined : member.doc?.simplifications;

/** Where a finding about the sheet's own simplifications is located. */
const SIMPLIFICATIONS_LOCATION = 'simplifications';

/** The devices a bare declaration on `at` covers that state triode and no diode
 *  connection, by block path (empty for the sheet's own), down to the first block whose entry or
 *  sheet declares a simplification of its own. */
function triodeCovered(at: LinedSheet | TransistorLine | undefined): string[] {
  return coveredDevices(at)
    .filter(({ line }) => line.region === 'triode' && line.diode !== true)
    .map((d) => d.at);
}

/** The devices a declaration on `sheet` covers, by block path (empty for the sheet's own), with each
 *  one's line and channel type (n where it declares none), down to the first block whose
 *  entry or sheet declares a simplification of its own. */
function coveredDevices(
  sheet: LinedSheet | TransistorLine | undefined,
  at = '',
): { at: string; line: TransistorLine; polarity: 'n' | 'p' }[] {
  if (!sheet) return [];
  const { line, members } = placeOf(sheet);
  return [
    ...(line ? [{ at, line, polarity: line.polarity ?? 'n' }] : []),
    ...members.flatMap((m) =>
      declaresOwn(m.simplifications) || declaresOwn(ofItsSheet(m))
        ? []
        : coveredDevices(belowOf(m), at ? `${at}${PATH_SEP}${m.name}` : m.name),
    ),
  ];
}

/** The operating range's problems: each range end's shape, then what it reaches (see
 *  complianceReach). */
function rangeProblems(doc: LinedSheet): QAWarning[] {
  const out: QAWarning[] = [...axisProblems(doc)];
  // The operating range: structural checks only — whether the overridden evaluation complies
  // is eval's verdict, not a shape question.
  if (doc.operatingRange?.length) {
    const rangeEndNames = new Set<string>();
    const paramByName = new Map(doc.params.map((p) => [p.name, p]));
    for (const e of doc.operatingRange) {
      const name = e.name?.trim();
      if (!name) {
        out.push({
          rule: 'sheet-range',
          severity: 'error',
          message: 'a range end has an empty name',
          location: 'operatingRange',
        });
        continue;
      }
      if (rangeEndNames.has(name)) {
        out.push({
          rule: 'sheet-range',
          severity: 'error',
          message: `duplicate range end name "${name}" — range-end results are keyed by name`,
          location: name,
        });
      }
      rangeEndNames.add(name);
      const sep = idSepProblem(name) ?? (name.includes('=') ? '=' : undefined);
      if (sep) {
        out.push({
          rule: 'sheet-range',
          severity: 'error',
          message:
            sep === '='
              ? `range end name "${name}" must not contain "=" — a corner of the operating axes is named with it`
              : `range end name "${name}" must not contain "${sep}" — it becomes part of tree-keyed check ids`,
          location: name,
        });
      }
      const entries = Object.entries(e.set ?? {});
      if (entries.length === 0) {
        out.push({
          rule: 'sheet-range',
          severity: 'error',
          message: `range end "${name}" sets nothing — name at least one param to override`,
          location: name,
        });
      }
      for (const [k, expr] of entries) {
        const p = paramByName.get(k);
        if (!p) {
          out.push({
            rule: 'sheet-range',
            severity: 'error',
            message: `range end "${name}" sets "${k}", which is not a param of this sheet`,
            location: name,
            about: { kind: 'entry', field: 'set', key: k, problem: 'unknown-name' },
          });
        } else if (!axisEligible(p)) {
          out.push({
            rule: 'sheet-range',
            severity: 'error',
            message: engineSolved(p)
              ? `range end "${name}" sets "${k}", which the engine solves — the override would be discarded by the solve`
              : `range end "${name}" sets "${k}", which carries hold — a range end re-solves it, so the override would be discarded`,
            location: name,
            about: { kind: 'entry', field: 'set', key: k, problem: 'solved' },
          });
        }
        const unread = endProblem(doc, expr);
        if (unread) {
          out.push({
            rule: 'sheet-range',
            severity: 'error',
            message: `range end "${name}": the expression for "${k}" ${unread.says}`,
            location: name,
            about: {
              kind: 'entry',
              field: 'set',
              key: k,
              value: expr,
              problem: 'syntax',
              ...(unread.refused ? { refused: unread.refused } : {}),
            },
          });
        }
        const read = setReads(doc, expr);
        if (read.length) {
          out.push({
            rule: 'sheet-range',
            severity: 'error',
            message:
              `range end "${name}" sets "${k}" from ${quoted(read)}, which ` +
              `${read.length > 1 ? 'are' : 'is'} not a typed value — a range end is defined by ` +
              `numbers the designer gives: type the value`,
            location: name,
          });
        }
      }
    }
  }
  // The wiring of a sheet from a file gives each current at a range end, and the sizes are numbers there.
  if (!doc.fromFile && (doc.operatingRange?.length || doc.operatingAxes?.length))
    out.push(...complianceReach(doc));
  return out;
}

/** What a finding says of an end of a range that is not read, and why the engine refuses it where it
 *  does (expressionProblem). Undefined for an end that is read. */
function endProblem(
  doc: LinedSheet,
  expr: unknown,
): { readonly says: string; readonly refused?: string } | undefined {
  const p: SyntaxProblem | undefined =
    typeof expr === 'string' ? expressionProblem(doc, expr) : { problem: '' };
  if (!p) return undefined;
  return p.refused
    ? { says: `is refused. ${refusal(p.problem).message}`, refused: p.problem }
    : { says: 'does not parse' };
}

/** The constant scope a design-point read of an axis's ends evaluates against. */
const AXIS_ENGINE = createEngine();

/**
 * The operating axes' problems: each axis's shape, the param it moves, what its ends read, an
 * order the ends can be read in, and a design value that lies outside its own axis. Every finding
 * is about every corner the axes span, so each is located at AXES_LOCATION.
 */
function axisProblems(doc: LinedSheet): QAWarning[] {
  if (doc.operatingAxes === undefined) return [];
  const out: QAWarning[] = [];
  const error = (message: string, about?: EntryAbout): void => {
    const said = about && { about };
    out.push({ rule: 'sheet-range', severity: 'error', message, location: AXES_LOCATION, ...said });
  };
  if (!Array.isArray(doc.operatingAxes)) {
    error('the operating axes must be a list of {param, lo, hi}');
    return out;
  }
  const paramByName = new Map(doc.params.map((p) => [p.name, p]));
  const seen = new Set<string>();
  let readable = true;
  for (const a of doc.operatingAxes as unknown[]) {
    if (!isObject(a) || typeof a.param !== 'string' || !a.param.trim()) {
      error('an operating axis has no param — name the param it moves');
      readable = false;
      continue;
    }
    const param = a.param;
    if (seen.has(param)) error(`the operating axes move "${param}" twice — give it one axis`);
    seen.add(param);
    const p = paramByName.get(param);
    if (!p) error(`the operating axis "${param}" moves a name that is not a param of this sheet`);
    else if (!axisEligible(p))
      error(
        engineSolved(p)
          ? `The tool finds ${param}, so ${param} can't have an operating range.`
          : `the operating axis "${param}" moves a param that carries hold — a corner re-solves it, so the value would be discarded`,
      );
    for (const end of ['lo', 'hi'] as const) {
      const expr = a[end];
      const its = `The ${end === 'lo' ? 'low' : 'high'} end of the operating range of ${param}`;
      const unread = endProblem(doc, expr);
      if (typeof expr !== 'string' || unread) {
        error(`${its} ${unread?.says}`, {
          ...{ kind: 'entry', field: end, key: param, value: expr, problem: 'syntax' },
          ...(unread?.refused ? { refused: unread.refused } : {}),
        });
        readable = false;
        continue;
      }
      const read = setReads(doc, expr);
      if (read.length)
        error(
          `${its} reads ${andList(read)}, which the designer does not type. ` +
            'Type the end, or write it with typed values.',
        );
    }
  }
  const { cycle } = axisOrder(doc);
  if (cycle) {
    error(
      cycle.length === 1
        ? `An end of the operating range of ${cycle[0]} reads ${cycle[0]} itself. Type both ends.`
        : `The ends of the operating ranges of ${andList(cycle)} read each other. Type the ends of one of them.`,
    );
    return out;
  }
  // Of a sheet file, the calculation says it (runRangeEnd), and does not calculate the corners.
  if (!readable || out.length || doc.fromFile) return out;
  // The design point should lie inside its own range: read each axis's ends at the design values.
  const design: Record<string, number> = Object.fromEntries(
    doc.params.filter((p) => Number.isFinite(p.value)).map((p) => [p.name, p.value]),
  );
  const scope = scalarScope(design);
  for (const a of doc.operatingAxes) {
    const at = (expr: string): number | undefined => {
      try {
        const v = AXIS_ENGINE.compile(expr).eval(scope);
        return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
      } catch {
        return undefined;
      }
    };
    const lo = at(a.lo);
    const hi = at(a.hi);
    const v = design[a.param];
    if (lo === undefined || hi === undefined || v === undefined) continue;
    if (v < Math.min(lo, hi) || v > Math.max(lo, hi))
      out.push({
        rule: 'sheet-range',
        severity: 'warning',
        message:
          `the design value of "${a.param}", ${v}, lies outside its operating axis, ` +
          `${lo} to ${hi} — every corner still runs`,
        location: AXES_LOCATION,
      });
  }
  return out;
}

/** The composition's problems: collisions with what the blocks provide, hand-tuned assumptions, each
 *  block's shape, and each member's own findings, attributed to it. `depth` is how
 *  deep `sheet` sits in the tree. */
function memberProblems(
  sheet: LinedSheet,
  depth: number,
  open: ReadonlySet<SheetVar>,
): QAWarning[] {
  const members = membersOf(sheet);
  if (!members.length) return [];
  const out: QAWarning[] = [];
  // Collision guard: a child exposes scalars into the parent scope as `name__key`. If a
  // parent param or equation is named identically, the child injection silently overwrites it
  // (or the equation shadows the injection) — surface it rather than resolve it by overwrite.
  // A ref-only block's provides are unknown until resolution, so these structural
  // checks cover embedded children only — run validation on the RESOLVED doc (as
  // runSheet does when given a ref index) for full coverage.
  out.push(
    ...collisions(
      sheet,
      new Set(members.flatMap(namesProvided)),
      (n) =>
        `param "${n}" collides with a scalar a block provides — the block's value would silently override it`,
      (n) => `equation "${n}" collides with a scalar a block provides`,
    ),
  );

  out.push(...assumptionEstimates(sheet));

  for (const block of sheet.blocks) {
    for (const k of Object.keys(block.params ?? {})) {
      // The child re-solves a held param in every corner check — a node under a gate,
      // or a current its balance fixes — so the value wired in here is honoured at the design
      // point and dropped at a range end, while this sheet goes on reading its own.
      const heldParam = block.doc?.params.find((p) => p.name === k && holds(p));
      if (heldParam && block.doc) {
        const what = balancedBy(block.doc, heldParam).length
          ? ['a current the child balances', 'balance']
          : ['a node the child holds under a gate', 'node'];
        out.push({
          rule: 'sheet-block-param',
          severity: 'warning',
          message: `block "${block.name}" override "${k}" sets ${what[0]} — a range end re-solves it inside the child, and this sheet's own value for it will not follow. Hold the ${what[1]} on this sheet instead`,
          location: block.name,
        });
      }
    }
  }

  const seen = new Set<string>();
  for (const member of members) {
    const below = belowOf(member);
    const ref = isLine(member) ? member.block?.ref : member.ref;
    // Exactly one content source: an embedded doc, a non-blank ref to resolve, or the block that this
    // one is a second copy of. A block with none can never evaluate; a blank ref can never match a
    // library id.
    if (!below && ref === undefined && (isLine(member) || member.placed === undefined)) {
      out.push({
        rule: 'sheet-block',
        severity: 'error',
        message: `block "${member.name}" has neither an embedded doc nor a ref`,
        location: member.name,
      });
    }
    if (ref !== undefined && !ref.trim()) {
      out.push({
        rule: 'sheet-ref',
        severity: 'error',
        message: `block "${member.name}" has an empty ref`,
        location: member.name,
      });
    }
    out.push(...memberNameProblems(member, seen));
    // A transistor that the sheet states in its own names has no names of its own to set or to give.
    // How many statements size it is a question of the whole circuit, because Kirchhoff's laws can give
    // its current and its drain voltage.
    if (isLine(member) && inNamesOfSheet(member)) {
      for (const w of regionProblems(member, wiredDiode(member.nodes)))
        out.push(prefixBlockWarning(member.name, w, 'transistor'));
      continue;
    }
    // A provide key normally must not contain the separator — EXCEPT when it names a
    // scalar the child itself received from ITS children (`grand__key`): re-exporting a
    // grandchild value up the tree is the ratified idiom for surfacing a deep quantity,
    // so only a separator-bearing key that matches nothing injectable is flagged.
    const { provides, members: inside, params } = below ? placeOf(below) : NOTHING_BELOW;
    const childInjected = new Set(inside.flatMap(namesProvided));
    for (const key of provides) {
      if (
        key.includes(PROVIDE_SEP) &&
        !childInjected.has(key) &&
        !isOfTransistor(inside, key) &&
        !(below && readsAffixedColumn(below, key))
      ) {
        out.push({
          rule: 'sheet-provide',
          severity: 'warning',
          message: `provided name "${key}" in block "${member.name}" must not contain "${PROVIDE_SEP}" (unless re-exporting one of a child's provides)`,
          location: member.name,
        });
      }
    }
    // Override keys can only be checked against a KNOWN child param list — for a
    // ref-only block that list arrives at resolution, and revalidating the resolved
    // doc (runSheet's path) performs this same check with the doc filled in.
    if (member.params && below) {
      const childParams = new Set(params.map((p) => p.name));
      for (const k of Object.keys(member.params)) {
        // An error, not advice: the value the parent wired will never reach the child,
        // which then sizes on its embedded default — eval fails this closed too.
        if (!childParams.has(k)) {
          out.push({
            rule: 'sheet-block-param',
            severity: 'error',
            message: `block "${member.name}" overrides "${k}", which is not a param of the child`,
            location: member.name,
            about: { kind: 'entry', field: 'params', key: k, problem: 'unknown-name' },
          });
        }
      }
    }
    if (depth >= MAX_BLOCK_DEPTH) {
      out.push({
        rule: 'sheet-block',
        severity: 'error',
        message: `block "${member.name}": composition nested deeper than ${MAX_BLOCK_DEPTH}`,
        location: member.name,
      });
      continue;
    }
    const child = isLine(member) ? smallSheetOf(member) : member.doc;
    if (!child) continue;
    // Range ends are a top-of-tree feature: in composition the parent typically drives the
    // child's spec params, which would make the child's own range claim a fiction —
    // so the engine ignores them, and this says so rather than letting the author
    // believe the child's operating range still gates.
    if (child.operatingRange?.length || child.operatingAxes?.length) {
      out.push({
        rule: 'sheet-range',
        severity: 'warning',
        message: `block "${member.name}": the composed child declares an operating range — it is not evaluated in composition; re-declare the claim on the parent if it should gate here`,
        location: member.name,
      });
    }
    for (const w of sheetProblems(child, depth + 1, open, blockWires(sheet, member)))
      out.push(prefixBlockWarning(member.name, w));
  }
  return out;
}

/** What a block with no sheet of its own has below it. */
const NOTHING_BELOW: Pick<Place, 'params' | 'provides' | 'members'> = {
  params: [],
  provides: [],
  members: [],
};

/** What is wrong with the name of one member. `seen` holds the names of the members before it. */
function memberNameProblems(member: Member, seen: Set<string>): QAWarning[] {
  const name = member.name?.trim();
  const problem = (message: string, location: string): QAWarning => ({
    rule: 'sheet-block',
    severity: 'error',
    message,
    location,
  });
  if (!name) return [problem('a block has an empty name', 'blocks')];
  const out: QAWarning[] = [];
  if (seen.has(name)) out.push(problem(`duplicate block name "${name}"`, name));
  seen.add(name);
  if (name.includes(PROVIDE_SEP))
    out.push(
      problem(
        `block name "${name}" must not contain "${PROVIDE_SEP}" (the provide separator)`,
        name,
      ),
    );
  if (name === TABLE_AFFIX)
    out.push(
      problem(
        `block name "${TABLE_AFFIX}" is reserved: a table column whose own name the sheet ` +
          `already uses is read as "${affixedColumn('<column>')}", and a block of this name ` +
          `would provide names of the same form`,
        name,
      ),
    );
  const sep = idSepProblem(name);
  if (sep)
    out.push(
      problem(
        `block name "${name}" must not contain "${sep}" — it becomes part of tree-keyed check ids`,
        name,
      ),
    );
  return out;
}

/**
 * A display unit that is not one of its quantity's (displayConversion): the value is shown in its
 * own unit instead, and the sheet is told so rather than left to wonder why its dB reads in V/V.
 */
function displayUnitProblems(doc: LinedSheet): QAWarning[] {
  const out: QAWarning[] = [];
  const say = (what: string, display: string, unit: string | undefined, location: string) =>
    out.push({
      rule: 'sheet-display-unit',
      severity: 'warning',
      message:
        `${what} is to be shown in "${display}", which is not a unit its ` +
        `${unit ? `unit "${unit}"` : 'value'} converts to exactly — it is shown in ` +
        `${unit ? `"${unit}"` : 'its own unit'}. A display unit is dB for a ratio (V/V), a fixed ` +
        `prefix on the unit (mV for V), or a fixed prefix on its denominator (V/µs for V/s)`,
      location,
    });
  for (const p of doc.params)
    if (p.displayUnit && p.displayUnit !== p.unit && !displayConversion(p.unit, p.displayUnit))
      say(`param "${p.name}"`, p.displayUnit, p.unit, p.name);
  for (const c of doc.checks) {
    if (!c.displayUnit) continue;
    const unit = unitOfCheck(doc, c);
    if (c.displayUnit !== unit && !displayConversion(unit, c.displayUnit))
      say(`check "${c.id}"`, c.displayUnit, unit, c.id);
  }
  return out;
}
