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
import { checkUnit } from './labels';
import { quantityText } from './quantity';
import { CONSTANTS } from '../constants';

/** The names of the constants every expression may read. */
const CONSTANT_NAMES: ReadonlySet<string> = new Set(Object.keys(CONSTANTS));
import { createEngine, scalarScope } from '../expr';
import { BINDABLE, bindProblem } from '../device';
import { PER_WIDTH_KEYS, TABLE_AFFIX, affixedColumn } from '../namespace';
import { gapsMessage, structureMessage } from './describe';
import type { StructureFinding } from './gate';
import { KEPT_IN_A_CORNER_CHECK, cornerCheckShape } from './coverage';
import {
  blockWires,
  composedWiringProblems,
  deviceGateWires,
  flattened,
  formatOf,
  formatProblems,
  lengthsSetBy,
  nodesProblems,
  resistorsWithoutDcCurrent,
  structuralDiode,
  wiringRefusal,
} from './nodes';
import {
  balancedBy,
  balancesOf,
  idealBiasOf,
  idealBiasOnGate,
  linesOf,
  writtenOf,
  type Member,
} from './lines';
import {
  BIAS_AXES,
  givenIsExpression,
  RANGE_END_SEP,
  PATH_SEP,
  blockPath,
  idSepProblem,
  AXES_LOCATION,
  axisEligible,
  axisOrder,
  MAX_BLOCK_DEPTH,
  docExpressions,
  engineSolved,
  finds,
  holds,
  constrained,
  torn,
  constraintIssue,
  declarationWhy,
  statesDrain,
  PARAM_CLASSES,
  PROVIDE_SEP,
  REGIONS,
  REGION_CHECK_ID,
  engineChecks,
  CHECK_KINDS,
  CHECK_OPS,
  joinProvide,
  providedNames,
  prefixBlockPath,
  prefixBlockWarning,
  providePrefix,
  ranged,
  splitProvide,
  blockOverride,
  deviceName,
  DEVICE_NAMES,
  isObject,
  META_PUBLISHED,
  isConstantName,
  namesOf,
  parses,
  SIMPLIFICATION_NAMES,
  firstSimplification,
  STRUCTURE_ASSUMPTIONS,
  type ParamClass,
  type SimplificationName,
  type SheetDoc,
  type SheetGivens,
  type SheetEquation,
  type SheetBlock,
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
function assumptionEstimates(doc: SheetDoc): QAWarning[] {
  const out: QAWarning[] = [];
  const paramByName = new Map(doc.params.map((p) => [p.name, p]));
  const checkNames = doc.checks.map((r) => ({
    id: r.id,
    absArgs: [...absArgNames(r.lhs), ...absArgNames(r.rhs)],
  }));

  for (const block of doc.blocks ?? []) {
    const givens = block.doc?.givens;
    if (!givens) continue;
    const provided = new Set(providedNames(block));
    for (const axis of BIAS_AXES) {
      // BIAS_AXES is namespace-derived; SheetGivens's bias fields are static keys. Index
      // structurally, as eval does, rather than by the literal key union.
      const childParam = (givens as unknown as Partial<Record<string, string>>)[axis];
      const expr = childParam === undefined ? undefined : block.params?.[childParam];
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
function unsettledGates(doc: SheetDoc, top: boolean): QAWarning[] {
  const out: QAWarning[] = [];
  const read = new Set(doc.params.filter(holds).flatMap((p) => namesOf(p.hold)));
  /** Ask of one device: the sheet's own, or the device of `block`, read through the block — a
   *  child param the parent overrides reads what the parent wires into it, and the device's names
   *  are the ones it provides to this sheet. */
  const ask = (
    givens: SheetGivens | undefined,
    block: SheetBlock | undefined,
    who: string,
    location: string,
    diode: boolean,
  ): void => {
    if (!givens || givens.W !== undefined || givens.vgs === undefined || diode) return;
    if (typeof givens.id !== 'string') return;
    const over = block ? blockOverride(block, givens.id.trim()) : undefined;
    const id = (over ?? givens.id).trim();
    // The sheet the current is read in: this one where it is this sheet's device or an override
    // sets it, else the block's own.
    const scope = over !== undefined || !block?.doc ? doc : block.doc;
    const name = (k: string): string => (block ? joinProvide(block.name, k) : k);
    // A number reads no name: an expression of literals and constants is a source by statement. A
    // constant's name the sheet defines is the sheet's, and not a constant.
    const literal =
      parses(id) &&
      namesOf(id).every(
        (n) =>
          isConstantName(n) &&
          !scope.params.some((p) => p.name === n) &&
          !scope.equations.some((e) => e.name === n),
      );
    if (literal || read.has(name('id')) || read.has(name('vgs'))) return;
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
  if (top)
    ask(
      doc.givens,
      undefined,
      'the device of this sheet',
      'givens',
      doc.givens?.diode === true || structuralDiode(doc),
    );
  for (const block of doc.blocks ?? [])
    ask(
      block.doc?.givens,
      block,
      `transistor ${block.name}`,
      block.name,
      !!block.doc &&
        (block.doc.givens?.diode === true || structuralDiode(block.doc, blockWires(doc, block))),
    );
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
function looseBalances(doc: SheetDoc): QAWarning[] {
  const out: QAWarning[] = [];
  const lines = linesOf(doc);
  const balances = doc.params.filter(holds).map((p) => ({ p, named: balancedBy(lines, p) }));
  if (!balances.some((b) => b.named.length)) return out;
  const held = writtenOf(cornerCheckShape(lines));
  for (const { p, named } of balances) {
    if (!named.length) continue;
    // What the param reaches past the balanced devices' own currents: a current that follows one
    // of those (`n__id` handed to the partner) is that current again, not another one.
    const own = new Set(named.filter((d) => d !== '').map((d) => joinProvide(d, 'id')));
    const entries = reachedGivens(held, [p.name], own);
    const skip = new Set(named.map((d) => d || 'givens'));
    const reaches = entries.some(({ path, givens, reached }) => {
      if (skip.has(path)) return false;
      const reads = (k: string): boolean => {
        const v = (givens as unknown as Record<string, unknown>)[k];
        return (
          givenIsExpression(k) && typeof v === 'string' && namesOf(v).some((n) => reached.has(n))
        );
      };
      // A held current is the device's current; without one the current is read from the table
      // wherever its held givens put the operating point.
      return givens.id !== undefined ? reads('id') : Object.keys(givens).some(reads);
    });
    if (reaches) continue;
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
function provideCoverage(doc: SheetDoc): QAWarning[] {
  const out: QAWarning[] = [];
  const blocks = new Map((doc.blocks ?? []).map((u) => [u.name, u]));
  const injected = new Set((doc.blocks ?? []).flatMap(providedNames));

  const reported = new Set<string>();
  for (const expr of docExpressions(doc)) {
    for (const name of namesOf(expr)) {
      const split = splitProvide(name);
      if (!split || injected.has(name) || reported.has(name)) continue;
      // A table column read under its affixed name, which no static list can enumerate.
      if (readsAffixedColumn(doc, name)) continue;
      const [blockName] = split;
      const block = blocks.get(blockName);
      if (block && !block.doc) continue; // ref-only: its provides are unknown until resolution
      reported.add(name);
      const reads = (x: unknown): boolean => typeof x === 'string' && namesOf(x).includes(name);
      const readers = [
        ...doc.equations.filter((e) => reads(e.expr)).map((e) => e.name),
        ...doc.checks.filter((c) => reads(c.lhs) || reads(c.rhs)).map((c) => c.id),
        ...doc.params
          .filter((p) => solvedDeps(p).includes(name) || (holds(p) && reads(p.hold)))
          .map((p) => p.name),
      ];
      const who = readers.length ? andList(readers) : 'The sheet';
      const read = `${who} ${readers.length > 1 ? 'read' : 'reads'} ${name}`;
      const change = readers.length ? `change ${andList(readers)}` : `change what reads ${name}`;
      out.push({
        rule: 'sheet-provide-coverage',
        severity: 'warning',
        message: block
          ? `${read}, and block ${blockName} does not provide ${split[1]}. ` +
            `Add ${split[1]} to the values that ${blockName} provides, or ${change}.`
          : `${read}, and the sheet has no block named ${blockName}. ` +
            `Correct the name of the block, or ${change}.`,
        location: blockName,
        symbol: name,
      });
    }
  }

  // A sheet that sizes a device publishes the whole table at the operating point, which no
  // static list can enumerate — so the downward half does not run for it.
  if (doc.givens) return out;

  const own = new Set<string>([
    ...doc.params.map((p) => p.name),
    ...doc.equations.map((r) => r.name),
  ]);
  for (const key of doc.provides ?? []) {
    // A separator-bearing key is the re-export idiom, and `sheet-provide` already rules on
    // whether it names a real grandchild — from the parent's BLOCK, so a child's bad re-export is
    // reported once there rather than twice.
    if (key.includes(PROVIDE_SEP)) continue;
    if (own.has(key) || META_PUBLISHED.has(key)) continue;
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

/** The names an engine-solved param's own defining relation reads: a constrained param depends on
 *  both sides of its relation, a torn one on the name it solves for. */
function solvedDeps(p: SheetVar): readonly string[] {
  if (constrained(p))
    return [...namesOf(p.designConstraint.lhs), ...namesOf(p.designConstraint.rhs)];
  return torn(p) ? [p.solveFor] : [];
}

/** One document of a composition tree as the dependency walks see it: the doc, the block path that
 *  reaches it (`''` at the top, `a.b.` below — the prefix a qualified name carries), the block in
 *  the parent that embeds it, and its own embedded children by block name. */
interface Level {
  doc: SheetDoc;
  path: string;
  parent?: { level: Level; block: SheetBlock };
  kids: Map<string, Level>;
}

/** Whether the sheet a level is embedded in balances that level's device current with a hold
 *  (see balancedBy) — what, beside the level's own holds, decides idealBiasOnGate for a block. */
const balancedHere = (lv: Level): boolean =>
  !!lv.parent && balancesOf(linesOf(lv.parent.level.doc)).has(lv.parent.block.name);

/** The level `block` embeds below `lv`, with no children enrolled yet. */
const childLevel = (lv: Level, block: SheetBlock, doc: SheetDoc): Level => ({
  doc,
  path: `${lv.path}${block.name}${PATH_SEP}`,
  parent: { level: lv, block },
  kids: new Map(),
});

/** A block path (`a.b`, `''` at the top) as the prefix its level's names carry (`a.b.`). */
const levelPrefix = (level: string): string => (level === '' ? '' : `${level}${PATH_SEP}`);

/** The block path a level is at — the inverse of levelPrefix. */
const levelName = (lv: Level): string => (lv.path === '' ? '' : lv.path.slice(0, -PATH_SEP.length));

/** The level at block path `level`, if the tree has one. */
const levelAt = (levels: readonly Level[], level: string): Level | undefined =>
  levels.find((l) => l.path === levelPrefix(level));

/** Every level of the tree under `doc` in preorder: the first embedded block of each name, down to
 *  MAX_BLOCK_DEPTH. */
function levelsOf(doc: SheetDoc): Level[] {
  const levels: Level[] = [];
  const enroll = (lv: Level, depth: number): void => {
    levels.push(lv);
    if (depth >= MAX_BLOCK_DEPTH) return;
    for (const block of lv.doc.blocks ?? []) {
      if (!block.doc || lv.kids.has(block.name)) continue;
      const kid = childLevel(lv, block, block.doc);
      lv.kids.set(block.name, kid);
      enroll(kid, depth + 1);
    }
  };
  enroll({ doc, path: '', kids: new Map() }, 0);
  return levels;
}

/** The names a bare identifier can take when it reads the doc's OWN sized device: the namespace
 *  quantities, the bindable selectors, and what the sizer adds beside them. A table's unknown
 *  pass-through columns are not enumerable and are left out, so a name the walk cannot place
 *  (a typo, a column only some tables carry) resolves to nothing rather than to the device —
 *  which would read as the device depending on itself. The table's metadata scalars
 *  (META_PUBLISHED) are taken out for the same reason: before the sizing runs they are the
 *  table's, so a given reading one does not read its own device. That holds ONLY before the
 *  sizing: once a level is sized, its `w` is the sized width (SIZED_META). The provenance walk
 *  reads `w` as the table's everywhere, so it misses a dependence through an equation or solve
 *  relation of a sized level that reads `w`; the cost is a loop reported by evaluation (which
 *  refuses it) rather than here — never a wrong verdict. The residual walk resolves `w` by phase
 *  instead. */
const DEVICE_QUANTITIES: ReadonlySet<string> = new Set(
  [...DEVICE_NAMES].filter((k) => !META_PUBLISHED.has(k)),
);

/** The metadata scalars sizing writes over with the sized device's own — the per-width ones,
 *  which is the width `w` (eval.ts, runSizing). Read after a level's sizing, such a name is that
 *  level's device. */
const SIZED_META: ReadonlySet<string> = new Set(
  [...META_PUBLISHED].filter((k) => PER_WIDTH_KEYS.has(k)),
);

/**
 * One dependency link of a sheet tree: the names something reads, the level they are read in, and
 * the kind of link —
 *  - `equation`: an equation's expression;
 *  - `solved`: the relation of an engine-solved param `p` (both constraint sides, or the name a
 *    solveFor targets);
 *  - `override`: a parent's override of a child param, read in the parent's scope;
 *  - `set`: a range end's expression for the top-level param it replaces;
 *  - `provide`: a child's provided scalar, read inside the child;
 *  - `device`: the quantity `key` of a level's sized device, which reads that device's givens;
 *  - `given`: one given expression, `key` the quantity it gives.
 * `root` marks a param nothing above replaces and `meta` a table metadata scalar or a named
 * constant the level does not define: neither reads anything further.
 */
type Edge =
  | Reads
  | { kind: 'solved'; lv: Level; names: readonly string[]; p: SheetVar }
  | { kind: 'device'; lv: Level; key: string }
  | { kind: 'root'; p: SheetVar }
  | { kind: 'meta' };
type Reads = {
  kind: 'equation' | 'override' | 'set' | 'provide' | 'given';
  lv: Level;
  names: readonly string[];
  key?: string;
};

/** How a traversal reads the edges. One set of edges answers three questions — the policies below
 *  — and every way their answers differ is one of these fields; an absent one is off. */
interface TraversalPolicy {
  /** Follow a parent's override of a child param the engine solves. The engine discards it (the
   *  param is searched in its own range whatever the parent wires), so following it
   *  over-approximates. */
  solvedOverrides?: boolean;
  /** Follow a range end's `set` from the top-level param it replaces. */
  rangeEndSets?: boolean;
  /** Read every provide of a sizing child as its device's too — its own param or equation as well —
   *  so that anything feeding the child's sizing moves it. */
  sizingProvides?: boolean;
  /** Given quantities a range end holds fixed: a sizing child's provide of one does not move. */
  kept?: ReadonlySet<string>;
  /** Follow a device quantity its givens name explicitly through that one expression. */
  givenQuantities?: boolean;
  /** Resolve a name in the phase it is evaluated in: after its level's sizing, `w` is the sized
   *  device's, not the table's. */
  phased?: boolean;
  /** Read the walk's own level (`self`'s) the way that level is solved: its params are inputs
   *  whatever a parent wires into them, so an override there is not followed, and an engine-solved
   *  param of that level is recorded and stopped at instead of followed through its relation. A
   *  solved param of any OTHER level is followed: a child solves its own inside every evaluation
   *  of its parent, so it is a function of what its relation reads. */
  ownLevel?: boolean;
}

/** What a device's sizing — or any expression — rests on: dcInputs, and exprRoots's
 *  `provenance`. Overrides are read as the engine reads them, and a value a range end
 *  substitutes is an input exactly as the centre it replaces is. */
const PROVENANCE: TraversalPolicy = { rangeEndSets: true };

/** What moves when a range end moves its params: reachedGivens, asked forward from the
 *  moved names in one document-order pass. Advisory, so it over-approximates where the engine
 *  would not; a range end holds W, L and the authored current fixed. */
const MOVEMENT: TraversalPolicy = {
  solvedOverrides: true,
  sizingProvides: true,
  kept: KEPT_IN_A_CORNER_CHECK,
};

/** Which other solved params of its own level a solved param's relation depends on: whether the
 *  relation reads its own param at all (see paramProblems). A device quantity its givens name
 *  (`in__id` with `id` given as `I_tail/2`) depends on that expression alone. A range end's `set`
 *  is evaluated against a finished run, never inside one, so it is not followed. */
const RESIDUAL: TraversalPolicy = { givenQuantities: true, phased: true, ownLevel: true };

const equationEdge = (lv: Level, r: SheetEquation): Edge => ({
  kind: 'equation',
  lv,
  names: namesOf(r.expr),
});
const solvedEdge = (lv: Level, p: SheetVar): Edge => ({
  kind: 'solved',
  lv,
  names: solvedDeps(p),
  p,
});

/** The parent's override of `name` at `lv`, read in the parent's scope — absent when it overrides
 *  a param the engine solves and the policy reads overrides as the engine does. Any override
 *  replaces the child's value whatever its shape; a literal (or malformed) one simply names
 *  nothing. Own keys only, so a param named `constructor` is not read as overridden by every
 *  override object. */
function overrideEdge(lv: Level, name: string, policy: TraversalPolicy): Edge | undefined {
  const given = lv.parent?.block.params;
  if (!lv.parent || !given || !Object.prototype.hasOwnProperty.call(given, name)) return undefined;
  const src: unknown = given[name];
  const p = lv.doc.params.find((q) => q.name === name);
  if (src === undefined || (p && engineSolved(p) && !policy.solvedOverrides)) return undefined;
  const names = typeof src === 'string' ? namesOf(src) : [];
  return { kind: 'override', lv: lv.parent.level, names };
}

/** What the scalar `key` a child provides reads, inside the child. A sizing child publishes
 *  everything its sizing put in scope, pass-through columns included, so a provided key that is
 *  none of its params, equations or re-exports is its device's own — whether or not the name is one
 *  DEVICE_QUANTITIES can list. Under `sizingProvides`, any provide of a sizing child reads its
 *  device too, unless the key is `held`. */
function provideEdges(kid: Level, key: string, policy: TraversalPolicy): Edge[] {
  const inside: Edge = { kind: 'provide', lv: kid, names: [key] };
  const device: Edge = { kind: 'device', lv: kid, key };
  if (!kid.doc.givens) return [inside];
  if (policy.sizingProvides) {
    // A quantity a range end holds does not move — with one exception. A device whose held givens
    // carry no current has its current READ from the table, so that current moves with whatever
    // moves its operating point, and everything derived from it too: one given its width and no
    // current (tied to another's gate), and one held on its gate voltage because a hold balances
    // its current (idealBiasOnGate), whatever current it was sized at.
    const givens = kid.doc.givens;
    const readCurrent =
      key === 'id' &&
      (givens.W !== undefined
        ? givens.id === undefined
        : idealBiasOnGate(linesOf(kid.doc), balancedHere(kid)));
    return policy.kept?.has(key) && !readCurrent ? [inside] : [inside, device];
  }
  const own =
    key.includes(PROVIDE_SEP) ||
    kid.doc.params.some((q) => q.name === key) ||
    kid.doc.equations.some((r) => r.name === key);
  return own ? [inside] : [device];
}

/** A device's own links: each given expression, keyed by the quantity it gives. */
const givensEdges = (lv: Level): Reads[] =>
  Object.entries(lv.doc.givens ?? {}).flatMap(([k, v]): Reads[] =>
    givenIsExpression(k) && typeof v === 'string'
      ? [{ kind: 'given', lv, names: namesOf(v), key: k }]
      : [],
  );

/**
 * The names `name` reads at `lv`, each with its kind of edge — the one definition of a sheet's
 * dependency links, which every traversal policy reads. A name means the first of: a param, an
 * equation, a scalar a child provides, a quantity of the level's own sized device, a table metadata
 * scalar; anything else resolves to nothing (`[]`). A param continues into its parent's override
 * when it has one; otherwise it is a root, which carries on through its relation when the engine
 * solves it and — at the top, under `rangeEndSets` — through each range end's substitute for it. A
 * solved param keeps its relation whatever the parent writes, so an override the policy follows
 * is read beside it rather than instead. `sized` marks a SIZED_META name read after `lv`'s sizing,
 * which is then the device's.
 */
function edgesOf(lv: Level, name: string, sized: boolean, policy: TraversalPolicy): Edge[] {
  const p = lv.doc.params.find((q) => q.name === name);
  if (p) {
    const override = overrideEdge(lv, name, policy);
    if (override && !engineSolved(p)) return [override];
    const out: Edge[] = override ? [override, { kind: 'root', p }] : [{ kind: 'root', p }];
    if (engineSolved(p)) out.push(solvedEdge(lv, p));
    // Range ends are a top-of-tree feature; a composed child's are never run.
    if (policy.rangeEndSets && lv.path === '')
      for (const e of lv.doc.operatingRange ?? []) {
        const sub: unknown = e.set?.[name];
        if (typeof sub === 'string') out.push({ kind: 'set', lv, names: namesOf(sub) });
      }
    if (policy.rangeEndSets && lv.path === '' && Array.isArray(lv.doc.operatingAxes))
      for (const a of lv.doc.operatingAxes)
        if (a?.param === name)
          for (const sub of [a.lo, a.hi] as unknown[])
            if (typeof sub === 'string') out.push({ kind: 'set', lv, names: namesOf(sub) });
    return out;
  }
  const equation = lv.doc.equations.find((r) => r.name === name);
  if (equation) return [equationEdge(lv, equation)];
  const split = splitProvide(name);
  const kid = split && lv.kids.get(split[0]);
  if (split && kid && (kid.doc.provides ?? []).includes(split[1]))
    return provideEdges(kid, split[1], policy);
  if (lv.doc.givens && (DEVICE_QUANTITIES.has(name) || sized))
    return [{ kind: 'device', lv, key: name }];
  // A constant's name the level does not define is the constant, as the evaluator reads it.
  return META_PUBLISHED.has(name) || isConstantName(name) ? [{ kind: 'meta' }] : [];
}

/** The roots a walk reaches, by qualified name: the param, and the devices whose givens the paths
 *  to it most recently left. */
type Roots = Map<string, { p: SheetVar; devices: Set<string> }>;

/**
 * Walk the edges back under one policy from wherever the caller starts it — a device, or the names
 * of an expression — recording each root reached in `roots` and everything else in `found`: names
 * qualified by block path, devices named as warnings name them, and in `loop` the first open path
 * back to `origin`, as the names on it.
 *
 * A path is CLOSED once it has crossed a solved relation or a range end's `set`: past a solve, the
 * solve is what closes a loop, and a `set` is evaluated against the finished run, not inside it.
 * Each name and device is entered once per mode, open or closed, so a loop on an open path is never
 * hidden behind the same node reached closed first. Reaching a node already on the path is a
 * cycle, recorded with whether a solved relation or `set` lies on it, and not followed; reaching
 * `origin` again is a loop, kept only when the path is open. `self`, the solved param's own
 * unknown, sets `selfRead` wherever it is reached in its own level — before any override of it is
 * looked at — and is followed no further.
 */
function walkBack(
  policy: TraversalPolicy,
  roots: Roots,
  origin?: Level,
  self?: { lv: Level; name: string },
) {
  const found = {
    unresolved: new Set<string>(),
    device: new Set<string>(),
    equation: new Set<string>(),
    solved: new Set<string>(),
    constraints: new Set<string>(),
    cycles: [] as { via: string[]; closed: boolean }[],
    selfRead: false,
    loop: undefined as string[] | undefined,
  };
  const seen = new Set<string>();
  // One frame per name or device on the current path, plus a `crossed` marker while a solved
  // relation or a range end's `set` is being followed.
  const path: { key: string; name?: string; crossed?: boolean }[] = [];
  const names = (frames: readonly { name?: string }[]): string[] =>
    frames.flatMap((f) => (f.name ? [f.name] : []));

  const enter = (node: string, closed: boolean, name?: string): boolean => {
    const key = `${closed ? 1 : 0}|${node}`;
    const at = path.findIndex((f) => f.key === key);
    if (at >= 0) {
      const via = names([...path.slice(at), { name }]);
      found.cycles.push({ via, closed: path.slice(at).some((f) => f.crossed) });
      return false;
    }
    if (seen.has(key)) return false;
    seen.add(key);
    path.push({ key, name });
    return true;
  };

  // `post` is whether `name` is read after its level's sizing: a given, and a parent's override of
  // a child, are evaluated before the sizing they belong to; an equation, a relation, a range end's
  // `set` and a child's provided value after it. Under `phased`, a SIZED_META name read after the
  // sizing means the device, so it is a different node from the same name read before. `sizer` is
  // the device whose givens the path most recently left — the one a root is reported against.
  const visit = (lv: Level, name: string, closed: boolean, post: boolean, sizer: string): void => {
    if (self && lv === self.lv && name === self.name) {
      found.selfRead = true;
      return;
    }
    const qualified = `${lv.path}${name}`;
    const sized = !!policy.phased && post && SIZED_META.has(name);
    if (!enter(`${sized ? 's' : 'n'}${qualified}`, closed, qualified)) return;
    const own = !!policy.ownLevel && lv === self?.lv;
    let edges = edgesOf(lv, name, sized, policy);
    // The own level's params are inputs to its solve: what a parent wires into one is a number by
    // the time the level is solved, so the param is a root there.
    if (own && edges.some((e) => e.kind === 'override')) {
      const p = lv.doc.params.find((q) => q.name === name) as SheetVar;
      edges = edges.filter((e) => e.kind !== 'override');
      if (!edges.some((e) => e.kind === 'root')) edges.unshift({ kind: 'root', p });
    }
    if (edges.length === 0) found.unresolved.add(qualified);
    for (const e of edges) {
      if (e.kind === 'meta') continue;
      if (e.kind === 'root') {
        const entry = roots.get(qualified) ?? { p: e.p, devices: new Set<string>() };
        entry.devices.add(sizer);
        roots.set(qualified, entry);
      } else if (e.kind === 'device') {
        device(e.lv, policy.givenQuantities ? e.key : undefined, closed);
      } else if (e.kind === 'solved' && own) {
        found.constraints.add(qualified);
      } else {
        const cross = e.kind === 'solved' || e.kind === 'set';
        if (e.kind === 'equation') found.equation.add(qualified);
        if (cross) path.push({ key: '', crossed: true });
        if (e.kind === 'solved') found.solved.add(qualified);
        for (const n of e.names) visit(e.lv, n, closed || cross, e.kind !== 'override', sizer);
        if (cross) path.pop();
      }
    }
    path.pop();
  };

  // `key`, when the givens name that quantity, narrows the device to the one expression giving it.
  const device = (lv: Level, key: string | undefined, closed: boolean): void => {
    if (lv === origin && path.length > 0) {
      if (!closed) found.loop ??= names(path);
      return;
    }
    const all = givensEdges(lv);
    const one = all.filter((e) => e.key === key);
    if (!enter(one.length ? `d${lv.path}#${key}` : `d${lv.path}`, closed)) return;
    const at = blockPath(lv.path);
    found.device.add(at);
    for (const e of one.length ? one : all)
      for (const n of e.names) visit(lv, n, closed, false, at);
    path.pop();
  };

  return { visit, device, found };
}

/** The class a root is reported under: `solved` when the engine solves it, `held` when it carries
 *  a `hold` (stated at the nominal run, re-solved in a corner check), else its authored
 *  class, else `unclassified`. */
export type RootClass = ParamClass | 'solved' | 'hold' | 'unclassified';

const classOf = (p: SheetVar): RootClass =>
  engineSolved(p)
    ? 'solved'
    : holds(p)
      ? 'hold'
      : PARAM_CLASSES.has(p.class ?? '')
        ? (p.class as ParamClass)
        : 'unclassified';

/** `roots` in document order: the tree in preorder, each doc's params as written. */
const inDocumentOrder = (levels: readonly Level[], roots: Roots) =>
  levels.flatMap((lv) =>
    lv.doc.params.flatMap((p) => {
      const name = `${lv.path}${p.name}`;
      const r = roots.get(name);
      return r ? [[name, r] as const] : [];
    }),
  );

/**
 * A sheet's DC inputs: the root params its device biases and givens are built from, by class —
 * the two authored ones, plus `solved`, which is derived from the param's own design constraint or
 * solveFor. Names are qualified by block path below the top sheet (`stage1.V_out`) and listed in
 * document order. `unclassified` holds only the voltage roots (unit exactly `V`) that carry no
 * class — the ones the `sheet-dc-inputs` rule refuses — each with the devices whose sizing reads it
 * directly. `cycles` holds each device whose own sizing depends on its own operating point with no
 * engine-solved param on the loop.
 */
export interface DcInputs {
  independent: string[];
  assumed: string[];
  solved: string[];
  hold: string[];
  unclassified: { param: string; devices: string[] }[];
  cycles: { device: string; via: string[] }[];
}

/**
 * The DC-input walk — the reachability the `sheet-dc-inputs` rule, SheetResult.assumptions and
 * any later consumer of "which voltages does this design's sizing rest on" all read. It is the
 * PROVENANCE walk run back from every device's givens — the bias axes and the rest alike, so a
 * `vgs` tie is followed too — across the whole tree (edgesOf says what each name reads):
 *  - a child param the parent overrides continues into the override's names, in the parent's
 *    scope — unless the engine solves it: the param is searched in its own range and the
 *    override is ignored, so it stays a root;
 *  - a `child__key` is an alias into that child, never a root: it continues into the child's
 *    equation, its param, or — for a quantity its sizing publishes — its own givens;
 *  - an equation continues into its expression;
 *  - an engine-solved param is a root classed solved, and the walk carries on through the
 *    relation that solves it, so the spec on the far side of a design constraint is a DC input too;
 *  - a top-level param a range end overrides continues into that range end's `set`
 *    expression, so a range end (`CM_lo`) is a DC input exactly as the centre it replaces is.
 * What is left are the ROOTS: params nobody overrides.
 *
 * A walk that comes back to the device it started from is a loop in the design's own bias. It is
 * legal only when an engine-solved param sits on it — the solve is what closes the loop — so only
 * the loops on an open path are reported. A range end's `set` is evaluated against the finished
 * base run, not inside it, so it cannot close a loop in that run and is walked as closed too.
 *
 * Structural and table-free: a bare name that is no param, equation or published child scalar is
 * read as the doc's own device quantity when the doc sizes a device and the name is one a sized
 * device carries (DEVICE_QUANTITIES). Pure: it reads the doc and returns a report.
 */
export function dcInputs(doc: SheetDoc): DcInputs {
  const levels = levelsOf(doc);
  const roots: Roots = new Map();
  const cycles: DcInputs['cycles'] = [];
  for (const start of levels) {
    if (!start.doc.givens) continue;
    const { device, found } = walkBack(PROVENANCE, roots, start);
    device(start, undefined, false);
    if (found.loop) cycles.push({ device: blockPath(start.path), via: found.loop });
  }

  const out: DcInputs = {
    independent: [],
    assumed: [],
    solved: [],
    hold: [],
    unclassified: [],
    cycles,
  };
  for (const [name, r] of inDocumentOrder(levels, roots)) {
    const cls = classOf(r.p);
    if (cls !== 'unclassified') out[cls].push(name);
    // An invalid authored class is reported on the param itself, so it is not double-counted.
    else if (r.p.class === undefined && r.p.unit?.trim() === 'V')
      out.unclassified.push({ param: name, devices: [...r.devices] });
  }
  return out;
}

/** The two readings exprRoots offers: the DC-input walk's, or the relation of the named solved
 *  param of the level the expression is read at. */
export type RootsPolicy = 'provenance' | { residual: string };

/** What an expression rests on (see exprRoots). Every name is qualified by block path; devices are
 *  named as warnings name them. */
export interface ExprRoots {
  roots: Record<RootClass, string[]>;
  unresolved: string[];
  crossings: { device: string[]; equation: string[]; solved: string[] };
  cycles: { via: string[]; closed: boolean }[];
  constraints: string[];
  selfRead: boolean;
}

/**
 * The roots an expression read at `level` (a block path, `''` for the top) transitively rests on,
 * by class, under one policy: `provenance`, or `{ residual: X }` for the relation that solves that
 * level's param X. The expression is read where a relation is evaluated: after the level's
 * sizing. Also reported: the names that resolve to nothing, the devices, equations (`equation`) and
 * solved relations crossed on the way, and each cycle reached, with whether a solved relation lies
 * on it. Under `residual` the level is read as it is solved — its params are inputs, whatever a
 * parent wires into them — and `constraints` holds the OTHER solved params of that level reached
 * (constrained, or carrying solveFor), never X: what this whole-device reading says the relation
 * waits on. The engine's search order does not read it; that is the structural analysis's
 * (searchOrder in structure.ts), which reads a device one quantity at a time. A solved param of a
 * child is crossed rather than stopped at, because the child solves it inside every evaluation of
 * the level. `selfRead` says whether X itself was reached in its own level. A name that resolves to
 * nothing may be one only the live value set can place, such as a table's pass-through column, so
 * it fails closed: `constraints` then holds every other solved param of the level. Structural and
 * table-free, like dcInputs.
 */
export function exprRoots(
  doc: SheetDoc,
  level: string,
  expr: string,
  policy: RootsPolicy,
): ExprRoots {
  const levels = levelsOf(doc);
  const path = levelPrefix(level);
  const lv = levelAt(levels, level);
  const roots: Roots = new Map();
  const self = typeof policy === 'object' && lv ? { lv, name: policy.residual } : undefined;
  const { visit, found } = walkBack(
    policy === 'provenance' ? PROVENANCE : RESIDUAL,
    roots,
    undefined,
    self,
  );
  for (const n of namesOf(expr)) {
    if (lv) visit(lv, n, false, true, '');
    else if (!isConstantName(n)) found.unresolved.add(`${path}${n}`);
  }

  const { unresolved, device, equation, solved, constraints, cycles, selfRead } = found;
  const every = (lv?.doc.params ?? []).filter(engineSolved).map((p) => `${path}${p.name}`);
  const own = typeof policy === 'object' ? `${path}${policy.residual}` : undefined;
  const out: ExprRoots = {
    roots: { independent: [], assumed: [], solved: [], hold: [], unclassified: [] },
    unresolved: [...unresolved],
    crossings: { device: [...device], equation: [...equation], solved: [...solved] },
    cycles,
    constraints:
      own !== undefined && unresolved.size ? every.filter((q) => q !== own) : [...constraints],
    selfRead,
  };
  for (const [name, r] of inDocumentOrder(levels, roots)) out.roots[classOf(r.p)].push(name);
  return out;
}

/** The blocks and devices that the relation of the solved param `name` of the top level reads, by
 *  their paths: directly, or through the other solved params that it reads. */
export function devicesReadBy(doc: SheetDoc, name: string): ReadonlySet<string> {
  const devices = new Set<string>();
  const params = [name];
  // Each solved param that a relation reads joins the list that this loop goes through.
  for (const residual of params) {
    const p = doc.params.find((x) => x.name === residual);
    const relation = p && solvedRelation(p);
    if (!relation) continue;
    const reads = exprRoots(doc, '', `(${relation.lhs}) - (${relation.rhs})`, { residual });
    for (const d of reads.crossings.device) devices.add(d);
    for (const q of reads.constraints) if (!params.includes(q)) params.push(q);
  }
  return devices;
}

/** What one expression rests on, for deciding where it may be written (see exprProvenance). Every
 *  name is qualified by block path; devices are named as warnings name them. */
export interface ExprProvenance {
  /** The root params reached, by class — `unclassified` holds every root that carries no class,
   *  whatever its unit, never dropped. */
  roots: Record<RootClass, string[]>;
  /** Names that resolve to nothing on the sheet (distinct from constants, which are not names). */
  unresolved: string[];
  /** What the paths crossed: a sized device's published quantity, an equation, the relation of a
   *  solved param, an analysis. */
  crossings: { device: string[]; equation: string[]; solved: string[]; analysis: string[] };
  /** Every dependency cycle reached, as the names on it. The walk terminates on every input; a
   *  cycle is a result, not a silent cut. */
  cycles: { via: string[]; closed: boolean }[];
}

/**
 * The provenance of ONE expression read at `level` (a block path, `''` for the top): the root
 * params it rests on by class, the names it cannot resolve, and the crossings on any path to them
 * — answered by the same dependency edges the DC-input walk reads (params, a parent's overrides, a
 * child's provides, equations, solved relations), but for an expression no device need read, and
 * without dropping the fact that a path crossed a device. Two documents whose bias override is
 * `VDD` and `producer__vgs` have the same roots under dcInputs and different provenance here: the
 * second crosses a device. Structural and table-free.
 */
export function exprProvenance(doc: SheetDoc, level: string, expr: string): ExprProvenance {
  const r = exprRoots(doc, level, expr, 'provenance');
  // A name an analysis carries resolves to nothing for the dependency edges, which know no
  // analyses; it is a crossing, not an unknown name.
  const analyses = new Set(
    levelsOf(doc).flatMap((lv) =>
      (Array.isArray(lv.doc.analyses) ? lv.doc.analyses : []).flatMap((a) =>
        typeof a?.name === 'string' ? [`${lv.path}${a.name}`] : [],
      ),
    ),
  );
  return {
    roots: r.roots,
    unresolved: r.unresolved.filter((n) => !analyses.has(n)),
    crossings: { ...r.crossings, analysis: r.unresolved.filter((n) => analyses.has(n)) },
    cycles: r.cycles,
  };
}

/** The reasons an expression's provenance keeps it out of a place that admits only the root
 *  classes in `admit`, and the crossings not in `cross`. */
function provenanceProblems(
  p: ExprProvenance,
  admit: readonly RootClass[],
  cross: readonly (keyof ExprProvenance['crossings'])[],
): string[] {
  return provenanceReasons(p, admit, cross).map(refusalText);
}

/** One reason an expression's provenance keeps it out of a place (provenanceReasons). */
type ProvenanceReason =
  | { reason: 'class'; name: string; cls: RootClass }
  | { reason: 'unresolved' | 'equation' | 'solved-relation' | 'analysis'; name: string }
  | { reason: 'cycle'; via: string[] }
  | { reason: 'device'; device: string };

/** The reasons behind provenanceProblems, in the order its messages give them. */
function provenanceReasons(
  p: ExprProvenance,
  admit: readonly RootClass[],
  cross: readonly (keyof ExprProvenance['crossings'])[],
): ProvenanceReason[] {
  const out: ProvenanceReason[] = [];
  for (const cls of Object.keys(p.roots) as RootClass[])
    if (!admit.includes(cls))
      for (const name of p.roots[cls]) out.push({ reason: 'class', name, cls });
  for (const name of p.unresolved) out.push({ reason: 'unresolved', name });
  for (const c of p.cycles) out.push({ reason: 'cycle', via: c.via });
  if (!cross.includes('device'))
    for (const device of p.crossings.device) out.push({ reason: 'device', device });
  if (!cross.includes('equation'))
    for (const name of p.crossings.equation) out.push({ reason: 'equation', name });
  if (!cross.includes('solved'))
    for (const name of p.crossings.solved)
      if (!p.roots.solved.includes(name)) out.push({ reason: 'solved-relation', name });
  if (!cross.includes('analysis'))
    for (const name of p.crossings.analysis) out.push({ reason: 'analysis', name });
  return out;
}

/** The words of one reason, as the finding's message gives it. */
function refusalText(r: ProvenanceReason | LevelRefusal): string {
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
    case 'equation':
      return `it reads equation "${r.name}"`;
    case 'solved-relation':
      return `it reads through the relation that solves "${r.name}"`;
    case 'analysis':
      return `it reads analysis "${r.name}"`;
  }
}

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
  doc: SheetDoc,
  level: string,
  expr: string,
):
  | { kind: 'imposed' }
  | { kind: 'ideal-bias'; hold: string; device: string }
  | { kind: 'refused'; problems: string[]; reasons: LevelRefusal[] } {
  const lv = levelAt(levelsOf(doc), level);
  // The device whose gate-source voltage the hold reads: a block's (`casc__vgs`), or the sheet's
  // own (`vgs`).
  for (const p of lv?.doc.params ?? []) {
    if (!holds(p) || spelled(p.hold) !== spelled(expr)) continue;
    const device = idealBiasOf(linesOf((lv as Level).doc), p);
    if (device) return { kind: 'ideal-bias', hold: p.name, device };
  }
  const reasons = levelReasons(doc, level, expr);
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
 * names is a cycle. What a name is comes from edgesOf, the one definition the walks read.
 */
function levelReasons(doc: SheetDoc, level: string, expr: string): LevelRefusal[] {
  const levels = levelsOf(doc);
  const at = levelAt(levels, level);
  const analyses = new Set(
    levels.flatMap((lv) =>
      (Array.isArray(lv.doc.analyses) ? lv.doc.analyses : []).flatMap((a) =>
        typeof a?.name === 'string' ? [`${lv.path}${a.name}`] : [],
      ),
    ),
  );
  const out: LevelRefusal[] = [];
  const said = new Set<string>();
  const add = (r: LevelRefusal): void => {
    const key = JSON.stringify(r);
    if (said.has(key)) return;
    said.add(key);
    out.push(r);
  };
  // `chain` is the aliases followed to reach `name`, by qualified name.
  const step = (lv: Level, name: string, chain: readonly string[]): void => {
    const q = `${lv.path}${name}`;
    const loop = chain.indexOf(q);
    if (loop >= 0) return add({ reason: 'cycle', via: chain.slice(loop) });
    const edges = edgesOf(lv, name, false, PROVENANCE);
    if (!edges.length)
      return add(
        analyses.has(q) ? { reason: 'analysis', name: q } : { reason: 'unresolved', name: q },
      );
    for (const e of edges) {
      if (e.kind === 'override' || e.kind === 'provide')
        for (const n of e.names) step(e.lv, n, [...chain, q]);
      else if (e.kind === 'equation') add({ reason: 'equation', name: q });
      else if (e.kind === 'device') add({ reason: 'device', device: blockPath(e.lv.path) });
      else if (e.kind === 'root') {
        const cls = classOf(e.p);
        if (cls === 'independent') continue;
        const gate = cls === 'hold' ? idealBiasOf(linesOf(lv.doc), e.p) : undefined;
        const device =
          gate === undefined
            ? undefined
            : blockPath(gate === 'givens' ? lv.path : `${lv.path}${gate}${PATH_SEP}`);
        add({ reason: 'class', name: q, cls, ...(device !== undefined ? { device } : {}) });
      }
      // A solved param's relation, a range end's substitute and a table metadata scalar are read
      // under the name, not by the level: the param's class already says what it is.
    }
  };
  for (const n of namesOf(expr)) {
    if (at) step(at, n, []);
    else if (!isConstantName(n)) add({ reason: 'unresolved', name: `${levelPrefix(level)}${n}` });
  }
  return out;
}

/**
 * Whether `expr` may configure an analysis or an element at `level` — its frequency, or the value
 * of a component that can carry DC current (see noDcCurrentEligibility). Its roots are independent or
 * assumed params (unclassified refused by name), it names nothing unresolved, reaches no cycle, and
 * crosses no device, solved relation or analysis anywhere in its transitive reach; equations are
 * allowed, taken once over the whole reach. So neither a configuration nor an element value can
 * read an analysis, directly or through an equation. Returns the reasons it may not; none when it
 * may.
 */
export function configEligibility(doc: SheetDoc, level: string, expr: string): string[] {
  return provenanceProblems(
    exprProvenance(doc, level, expr),
    ['independent', 'assumed'],
    ['equation'],
  );
}

/**
 * Whether `expr` may give the value of a component that carries no DC current at `level`: a capacitor,
 * or a resistor in series with one (see resistorsWithoutDcCurrent). Its value moves no node voltage
 * and no current, so it may read what the sizing produces: a quantity of a device, a solved param, a
 * param of any class. It is refused for a name that nothing
 * on the sheet defines, and for an analysis. Returns the reasons it may not; none when it may.
 */
function noDcCurrentEligibility(doc: SheetDoc, level: string, expr: string): string[] {
  const p = exprProvenance(doc, level, expr);
  return [
    ...p.unresolved.map((name) => refusalText({ reason: 'unresolved', name })),
    ...p.crossings.analysis.map((name) => refusalText({ reason: 'analysis', name })),
  ];
}

/**
 * Whether validation refuses the netlist of the tree under `doc`: an error of its own wiring or of
 * any child's, of how a child's wiring is composed, of an imposed level, or of a device left unwired.
 * Each is reported in its own words, so nothing that reads the netlist reports it again.
 */
export function netlistRefused(doc: SheetDoc): boolean {
  const refused = (ws: readonly QAWarning[]): boolean => ws.some((w) => w.severity === 'error');
  return (
    levelsOf(doc).some(
      (lv) =>
        (formatOf(lv.doc) === 2 && refused(nodesProblems(lv.doc))) ||
        refused(composedWiringProblems(lv.doc)),
    ) ||
    refused(treeNodesProblems(doc)) ||
    refused(wiringRefusal(doc))
  );
}

/** The netlist questions validation asks of a whole tree at its top: whether each imposed level may
 *  be held, and whether each element value and analysis frequency reads only configuration. A
 *  child's are asked here rather than in the child, because a parent's overrides decide what the
 *  child's expressions rest on. Each problem is attributed to the block path it belongs to. */
function treeNodesProblems(doc: SheetDoc): QAWarning[] {
  const out: QAWarning[] = [];
  for (const lv of levelsOf(doc)) {
    if (formatOf(lv.doc) !== 2) continue;
    const level = levelName(lv);
    const found: QAWarning[] = [];
    const levels: unknown = lv.doc.levels;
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
          const gates = deviceGateWires(linesOf(lv.doc), verdict.device) ?? [];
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
    const idle = resistorsWithoutDcCurrent(linesOf(lv.doc));
    for (const e of Array.isArray(lv.doc.elements) ? lv.doc.elements : [])
      config(
        e?.value,
        `component "${String(e?.name)}" value`,
        e?.kind === 'C' || idle.has(e?.name),
      );
    for (const a of Array.isArray(lv.doc.analyses) ? lv.doc.analyses : [])
      config(a?.at, `analysis "${String(a?.name)}" at`);
    const segments = level === '' ? [] : level.split(PATH_SEP);
    for (const w of found) out.push(prefixBlockPath(segments, w));
  }
  return out;
}

/** The relation that solves `p`, as one expression that reads zero at the answer: `lhs - rhs` for
 *  a design constraint, the param less the value it names for a solveFor. */
export function solvedRelation(p: SheetVar): { lhs: string; rhs: string } | undefined {
  if (constrained(p)) return { lhs: p.designConstraint.lhs, rhs: p.designConstraint.rhs };
  return torn(p) ? { lhs: p.name, rhs: p.solveFor } : undefined;
}

/** Validation's words for a solved param whose relation does not read it (notReadByItsRelation):
 *  the evaluation refuses the param in the same words, so a reader of both meets them once. */
export function notReadMessage(p: SheetVar): string {
  const rel = solvedRelation(p) as { lhs: string; rhs: string };
  return (
    `param "${p.name}": its relation ${rel.lhs} - (${rel.rhs}) does not read ${p.name}, so ` +
    `it cannot single ${p.name} out — write the relation in terms of the param it solves`
  );
}

/** Whether validation refuses the relation of the solved param `p` of `doc`'s top level as one that
 *  does not read `p` (`sheet-param`): only where the walk could place every name the relation
 *  reads, since a table column it cannot place might be the param's own device, and where every
 *  equation parses, since one that does not reads nothing the walk can see. A param that solves
 *  for itself by name is refused by its own rule. */
export function notReadByItsRelation(doc: SheetDoc, p: SheetVar): boolean {
  const rel = solvedRelation(p);
  if (!rel || p.solveFor === p.name) return false;
  if (doc.equations.some((e) => typeof e.expr !== 'string' || !parses(e.expr))) return false;
  const reads = exprRoots(doc, '', `(${rel.lhs}) - (${rel.rhs})`, { residual: p.name });
  return !reads.selfRead && reads.unresolved.length === 0;
}

/**
 * The `sheet-dc-inputs` rule over a whole tree: every voltage the design's sizing rests on must
 * say whether the designer states it or the sheet assumes it, and no device may depend on its own
 * operating point without a solve closing the loop. Run once, at the top — the walk spans the
 * tree, so running it per level would report a child's overridden param as a root.
 */
function dcInputProblems(doc: SheetDoc): QAWarning[] {
  const { unclassified, cycles } = dcInputs(doc);
  return [
    ...unclassified.map(({ param, devices }): QAWarning => ({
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
    })),
    ...cycles.map(({ device, via }): QAWarning => ({
      rule: 'sheet-dc-inputs',
      severity: 'error',
      message:
        `the sizing of ${deviceName(device)} depends on its own operating point ` +
        `(${via.join(' → ')}) and nothing solves the loop — name the estimate as a param and ` +
        `close it with solveFor`,
      location: device,
      about: { kind: 'decision', decision: 'loop', names: [device] },
    })),
  ];
}

/** A list of givens keys as a warning spells them. */
const quoted = (ks: string[]): string => ks.map((k) => `"${k}"`).join(', ');

/** A `sheet-collision` warning for each param, then each equation, of `doc` whose name is in
 *  `names` — something else writes that name into the sheet's scope — in the words `param` and
 *  `equation` give. `exempt` spares a param. */
function collisions(
  doc: SheetDoc,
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

/** One device's givens in a tree, with the names a range end's overrides can reach at the point
 *  they are evaluated. `path` spells the block the way warnings spell it: `givens` for the sheet's
 *  own device, the block path for anything below. */
export interface ReachedGivens {
  path: string;
  givens: NonNullable<SheetDoc['givens']>;
  reached: ReadonlySet<string>;
}

/**
 * Every device's givens in the tree paired with the names one range end MOVES at them — the params
 * the range end sets, plus everything the sheet derives from them: equations reading one,
 * engine-solved params whose defining relation reads one (a constrained node voltage is the case
 * that matters — every range end in the library moves one), child params a block overrides from a
 * moved expression, and the provides of a child whose own value moved. The MOVEMENT policy, asked
 * forward over the same edges the backward walks read: closed to a fixed point within each
 * document and, by repeating the pass over the blocks until nothing more is reached, across the
 * tree.
 *
 * A reachability question, not an evaluation: it says which authored expressions could read
 * something different at the range end, which is all the range-end checks below need. It
 * UNDER-approximates in one known place, on documents that are already errors here: a
 * composition nested past MAX_BLOCK_DEPTH is skipped whole. An advisory check that says nothing
 * about a broken document is the right way round — a warning that fires on correct sheets is
 * worth less than no warning at all.
 *
 * Exported for the test that holds it and dcInputs to the same reach; not part of the public
 * API (the package index does not re-export it).
 */
export function reachedGivens(
  doc: SheetDoc,
  moved: readonly string[],
  still: ReadonlySet<string> = new Set(),
): ReachedGivens[] {
  const out: ReachedGivens[] = [];
  movedBy({ doc, path: '', kids: new Map() }, moved, out, 0, still);
  return out;
}

/** reachedGivens at one level. `still` names provides of the top sheet's blocks (`n__id`) that are
 *  never taken to move, whatever their device read — for a question asked past them (see
 *  looseBalances). */
function movedBy(
  lv: Level,
  moved: readonly string[],
  out: ReachedGivens[],
  depth: number,
  still: ReadonlySet<string> = new Set(),
): ReadonlySet<string> {
  const reached = new Set(moved);
  const reads = (e: Edge | undefined, from: ReadonlySet<string>): boolean =>
    e !== undefined && 'names' in e && e.names.some((n) => from.has(n));
  const sources: readonly (readonly [string, Edge])[] = [
    ...lv.doc.equations.map((r) => [r.name, equationEdge(lv, r)] as const),
    ...lv.doc.params.filter(engineSolved).map((p) => [p.name, solvedEdge(lv, p)] as const),
    // A node under a gate is re-solved at a range end from the expression it holds, so it moves with
    // whatever that expression reads.
    ...lv.doc.params
      .filter(holds)
      .map((p) => [p.name, { kind: 'equation', lv, names: namesOf(p.hold) } as Edge] as const),
  ];
  const close = (): void => {
    for (let grew = true; grew;) {
      grew = false;
      for (const [name, e] of sources) {
        if (!reached.has(name) && reads(e, reached)) {
          reached.add(name);
          grew = true;
        }
      }
    }
  };
  close();
  // The blocks, repeated until nothing more is reached. One pass in document order is enough
  // while every link runs forward — a block's override may only read EARLIER siblings' provides.
  // A solved or held param of this sheet is the link that runs backward: its relation can read a
  // LATER block's provide (a tail node solved from the pair's gate voltage) and feed an EARLIER
  // block (the tail device's drain). Each pass re-collects the blocks' own entries, and the last
  // pass's are the ones kept.
  let below: ReachedGivens[] = [];
  for (let grew = true; grew;) {
    const before = reached.size;
    below = [];
    for (const block of lv.doc.blocks ?? []) {
      if (!block.doc || depth >= MAX_BLOCK_DEPTH) continue;
      const kid = childLevel(lv, block, block.doc);
      const seed = Object.keys(block.params ?? {}).filter((k) =>
        reads(overrideEdge(kid, k, MOVEMENT), reached),
      );
      const inner = movedBy(kid, seed, below, depth + 1);
      // A block publishes two kinds of scalar, and the range end moves them for different
      // reasons. Its equations and params move when the closure above says they do. Its DEVICE
      // quantities — the vgs it settled at, the gm that came out — move whenever anything feeding
      // its sizing moved, whatever the inputs happened to be called; a sibling biased off one of
      // those (`VDD - ref__vgs`) is how the library writes a stack, so stopping at the block
      // boundary would make the checks below silent on the sheets they exist for. The geometry
      // and an authored current are the exceptions (MOVEMENT's `held`): a range end holds W and L
      // fixed by construction, and an authored `id` moves only when its own expression does —
      // `id: I_side` with `I_side` overridden from a tail current the range end moves. That
      // expression is the device's given, not a name the closure above reaches, so it is read
      // here (givenMoved). A current nobody authored is not an exception (see provideEdges).
      const kidGivens = givensEdges(kid);
      const sizingMoved = kidGivens.some((e) => reads(e, inner));
      const givenMoved = (key: string): boolean =>
        kidGivens.some((e) => e.key === key && reads(e, inner));
      for (const key of block.doc.provides ?? [])
        if (
          !(depth === 0 && still.has(joinProvide(block.name, key))) &&
          (givenMoved(key) ||
            provideEdges(kid, key, MOVEMENT).some((e) =>
              e.kind === 'device' ? sizingMoved : reads(e, inner),
            ))
        )
          reached.add(joinProvide(block.name, key));
      close();
    }
    grew = reached.size > before;
  }
  out.push(...below);
  // Pushed last, because a block's own givens evaluate after the children it composes.
  if (lv.doc.givens) out.push({ path: blockPath(lv.path), givens: lv.doc.givens, reached });
  return reached;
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
function complianceReach(doc: SheetDoc): QAWarning[] {
  const out: QAWarning[] = [];
  // The devices a range end holds on their gate voltage (idealBiasOnGate), by the path reachedGivens
  // reports them under.
  const onGate = new Set(
    levelsOf(doc)
      .filter((lv) => idealBiasOnGate(linesOf(lv.doc), balancedHere(lv)))
      .map((lv) => blockPath(lv.path)),
  );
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
  for (const { who, at, moves } of claims) {
    for (const { path, givens, reached } of reachedGivens(doc, moves)) {
      const readsMoved = (expr: unknown): boolean =>
        typeof expr === 'string' && namesOf(expr).some((n) => reached.has(n));
      const keyMoved = (k: string): boolean =>
        givenIsExpression(k) && readsMoved(givens[k as never]);
      const where =
        path === 'givens' ? "this sheet's own sizing inputs" : `the sizing inputs of "${path}"`;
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
      if (givens.W !== undefined) {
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
        const via = Object.keys(givens).filter((k) => k !== 'vds' && k !== 'vgs' && keyMoved(k));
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
        const currentFollows = givens.id !== undefined && readsMoved(givens.id);
        if (bias.length && givens.vgs === undefined && !currentFollows)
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
        const point = Object.keys(givens).filter((k) => k !== 'W' && k !== 'L' && keyMoved(k));
        if (givens.id === undefined && point.length && !geometry.length)
          out.push(readCurrentMoves(point));
      } else if (onGate.has(path)) {
        // Held on its gate voltage because a hold balances its current (cornerCheckDoc): its
        // authored current is the design point's and is not kept, so the note above applies
        // through whatever the held givens still read — the gate voltage and the bias axes. The
        // geometry is held as numbers, so it cannot move.
        const point = ['vgs', ...BIAS_AXES].filter(keyMoved);
        if (point.length) out.push(readCurrentMoves(point));
      } else if (readsMoved(givens.id)) {
        // The authored current IS the hardware description at a range end (a mirror ratio, a
        // tail split, a share of another device's current), so it is re-evaluated there on
        // purpose, and the held device is re-biased to carry the new value.
        const through = namesOf(givens.id as string).filter((n) => reached.has(n));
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
const readsAffixedColumn = (doc: SheetDoc, name: string): boolean =>
  !!doc.givens && splitProvide(name)?.[0] === TABLE_AFFIX;

/** One param of a tree: the block path of the sheet that declares it, and its name in the whole
 *  tree's walk (`bias__V_B1` for `V_B1` in the block `bias`). */
export interface TreeParam {
  p: SheetVar;
  path: readonly string[];
  atom: string;
}

/** Every param of a tree, the top sheet's first, each sheet's before its blocks'. */
export function paramsOfTree(doc: SheetDoc): TreeParam[] {
  const out: TreeParam[] = [];
  const walk = (d: SheetDoc, chain: readonly SheetBlock[]): void => {
    if (chain.length > MAX_BLOCK_DEPTH) return;
    const pre = providePrefix(chain);
    const path = chain.map((b) => b.name);
    for (const p of Array.isArray(d.params) ? d.params : [])
      out.push({ p, path, atom: `${pre}${p.name}` });
    for (const b of Array.isArray(d.blocks) ? d.blocks : [])
      if (isObject(b) && b.doc) walk(b.doc, [...chain, b]);
  };
  walk(doc, []);
  return out;
}

/** The solved and held params of one sheet of a tree that state no range and may go without one
 *  (see openRanges), by name — each with its name in the tree's walk and, for a device's length,
 *  the chains of the devices it sets — and the same for each block below it, by block name. */
export interface OpenRanges {
  params: Map<string, { atom: string; lengths?: Member[][] }>;
  blocks: Map<string, OpenRanges>;
}

/**
 * The solved and held params of a tree that state no range and may go without one, as far as can be
 * told before a table is read: a device's length, whose range the table gives; and, in a tree that
 * states its wiring, a param that can be a node's voltage — in volts, or with no unit — whose range
 * the wiring gives. Whether it is a node's voltage, and whether its range can be read, is settled
 * when the sheet is evaluated, where the tables say which way each device's voltages run; one whose
 * range cannot be read is refused there, with the reason. Anything else — a current, a ratio, a
 * resistance — is the design's scale, which only its author can say where to look for. Undefined
 * where the tree has none.
 */
export function openRanges(
  doc: SheetDoc,
  params: readonly TreeParam[] = paramsOfTree(doc),
): OpenRanges | undefined {
  const rangeless = params.filter(({ p }) => (engineSolved(p) || holds(p)) && !ranged(p));
  if (!rangeless.length) return undefined;
  const lines = linesOf(doc);
  const lengths = lengthsSetBy(
    lines,
    rangeless.map((r) => r.atom),
  );
  const wired = flattened(lines);
  const root: OpenRanges = { params: new Map(), blocks: new Map() };
  let any = false;
  for (const { p, path, atom } of rangeless) {
    const ls = lengths.get(atom);
    if (!ls && !(wired && (p.unit === undefined || p.unit === 'V'))) continue;
    let node = root;
    for (const seg of path) {
      let next = node.blocks.get(seg);
      if (!next) node.blocks.set(seg, (next = { params: new Map(), blocks: new Map() }));
      node = next;
    }
    node.params.set(p.name, { atom, ...(ls ? { lengths: ls } : {}) });
    any = true;
  }
  return any ? root : undefined;
}

/** Surface authoring problems as warnings; never throws, never mutates the doc. Structural
 *  and device-independent — identifier resolution against the live values is eval's job.
 *  Recurses into composed children, attributing each child's findings to its block. */
export function validateSheet(
  doc: SheetDoc,
  _depth = 0,
  _wiredBy?: unknown,
  _open?: OpenRanges,
): QAWarning[] {
  // A document in a format this app does not read is kept as stored and read no further: anything
  // said about its keys would be said in the wrong format's terms.
  if (formatOf(doc) === 'unknown') return formatProblems(doc);
  const out: QAWarning[] = [];
  // A device whose wires put its gate on its drain is diode-connected whether or not its givens
  // say so — its own `nodes`, or the parent block's (`_wiredBy`) — and is sized on the diagonal.
  const wiredAsDiode = structuralDiode(doc, _wiredBy);

  // Which params of the tree may state no range is a question of the whole tree, asked at its top.
  const open = _depth === 0 ? openRanges(doc) : _open;
  out.push(...duplicateProblems(doc));
  out.push(...paramProblems(doc, open));
  out.push(...givensProblems(doc, wiredAsDiode));
  out.push(...checkProblems(doc));
  out.push(...rangeProblems(doc));
  out.push(...simplificationProblems(doc));
  out.push(...noiseFormProblems(doc));
  out.push(...polarityProblems(doc));
  out.push(...displayUnitProblems(doc));

  // A diode connection already fixes vds; declaring both means one of them is a fiction, and
  // guessing which the author meant would be worse than saying so.
  //
  // `vgs` alongside a diode connection is a different case and is deliberately LEGAL — do not
  // add a symmetric check. The connection says vds FOLLOWS vgs, collapsing the table onto its
  // vds = vgs diagonal; a given vgs then names the point on that diagonal. The two statements
  // are independent and both hold, exactly as a diode connection plus a given gm/ID already
  // does. It is vds that cannot also be declared, because that one names the same coordinate
  // twice with two different numbers.
  if ((doc.givens?.diode || wiredAsDiode) && doc.givens?.vds !== undefined) {
    out.push({
      rule: 'sheet-givens',
      severity: 'error',
      message: !wiredAsDiode
        ? 'the givens declare both a diode connection and a vds — the connection ties vds to vgs, so a ' +
          'separate vds cannot also hold. Drop one'
        : 'the nodes put the gate on the drain — a diode connection, which ties vds to vgs — and the ' +
          'givens declare a vds, which cannot also hold. Drop the vds, or move the gate',
      location: 'givens',
    });
  }

  // The format contract, and the netlist's own structure where the document is in the format
  // that has one. The questions about the whole tree — what an imposed level rests on, whether every
  // device is wired — are asked once, at the top. Whether a child that states wiring is composed
  // by a sheet that states its own is asked of every document, in either format; a child that is
  // only referenced is judged once resolved (runSheet validates the resolved document).
  out.push(...formatProblems(doc));
  if (formatOf(doc) === 2) out.push(...nodesProblems(doc));
  out.push(...composedWiringProblems(doc));
  if (_depth === 0)
    out.push(...treeNodesProblems(doc), ...wiringRefusal(doc), ...dcInputProblems(doc));
  out.push(...unsettledGates(doc, _depth === 0));
  out.push(...looseBalances(doc));

  // The composition interface, both ways: names read across a block boundary, and names this
  // sheet declares it exposes. Runs for every doc — a leaf with no children still publishes.
  out.push(...provideCoverage(doc));

  // Composition: validate each block and attribute its findings to it.
  out.push(...blockProblems(doc, _depth, open));
  return out;
}

/** An engine with no constant map, whose free names are every identifier an expression reads —
 *  `gamma`, `k` and `T` among them, which the shared engine counts as constants and leaves out. */
const ALL_NAMES = createEngine({});

/** The thermal-noise figures that already carry the body effect where the table has gmb (the
 *  γ-model keys) or are the table's own noise (the measured ones). */
const NOISE_FIGURES = ['svth_m', 'vnth_m', 'svth', 'vnth'] as const;

/**
 * A sheet that sizes a device and declares no channel type (or one that is neither n nor p) has
 * that device read as n-channel: the DC walk runs its current in at the drain and reads its
 * voltages with the n signs, and a child naming no device is compared with its parent's table as
 * n. Said, never silent: an information finding where the key is absent, a warning where it is
 * present and unreadable. A sheet with no device of its own reads its polarity nowhere.
 */
function polarityProblems(doc: SheetDoc): QAWarning[] {
  const p: unknown = doc.polarity;
  if (!doc.givens || p === 'n' || p === 'p') return [];
  return [
    {
      rule: 'sheet-polarity',
      severity: p === undefined ? 'info' : 'warning',
      message:
        (p === undefined
          ? 'this sheet declares no polarity'
          : `this sheet's polarity reads ${JSON.stringify(p)}, which is neither "n" nor "p"`) +
        ', so its device is read as n-channel: the wiring check runs its current in at the drain ' +
        'and reads its voltages with the n signs. Declare "polarity" to state it',
      location: 'polarity',
    },
  ];
}

/**
 * An expression that reads γ against gm and reads neither gmb nor a noise figure computes the
 * thermal floor as 4kTγ/gm: without body effect, so low by 1 + gmb/gm in power on any table that
 * carries gmb, where γ itself is read against gm + gmb. A warning, since a sheet may mean it; it is
 * checked per level, for the sheet's own `gamma` and for each block's published `<block>__gamma`.
 */
function noiseFormProblems(doc: SheetDoc): QAWarning[] {
  const sites: { expr: string; location: string; what: string }[] = [
    ...doc.equations.map((r) => ({ expr: r.expr, location: r.name, what: `equation "${r.name}"` })),
    ...doc.checks.flatMap((c) =>
      [c.lhs, c.rhs].map((expr) => ({ expr, location: c.id, what: `check "${c.id}"` })),
    ),
    ...(doc.blocks ?? []).flatMap((u) =>
      Object.entries(u.params ?? {}).map(([k, expr]) => ({
        expr,
        location: u.name,
        what: `block "${u.name}" param "${k}"`,
      })),
    ),
  ];
  const out: QAWarning[] = [];
  for (const { expr, location, what } of sites) {
    if (typeof expr !== 'string') continue;
    let names: ReadonlySet<string>;
    try {
      names = new Set(ALL_NAMES.compile(expr).names);
    } catch {
      continue; // an expression that does not parse is reported where it is read
    }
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
export function duplicateNames(doc: Pick<SheetDoc, 'params' | 'equations'>): StructureFinding[] {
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
const duplicateProblems = (doc: SheetDoc): QAWarning[] =>
  duplicateNames(doc).map((finding) => ({
    rule: 'sheet-structure',
    severity: 'error',
    message: structureMessage([finding]),
    location: finding.names[0],
  }));

/** The params' own problems: each param on its own, then the solved params' structure. */
function paramProblems(doc: SheetDoc, open: OpenRanges | undefined): QAWarning[] {
  const out: QAWarning[] = [];
  for (const p of doc.params) {
    // A choice with no value found for it is not a number (withFound): evaluation says so.
    if (!Number.isFinite(p.value) && !(finds(p) && Number.isNaN(p.value))) {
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
    } else if (cls !== undefined && (engineSolved(p) || holds(p))) {
      out.push({
        rule: 'sheet-dc-inputs',
        severity: 'error',
        message: engineSolved(p)
          ? `param "${p.name}" is solved by the engine, so its class is derived — drop class "${String(cls)}"`
          : `param "${p.name}" carries hold, so its class is derived — drop class "${String(cls)}"`,
        location: p.name,
        // A class on a param the engine solves: the class, and the relation that solves it.
        ...(engineSolved(p)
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
    // same at every value of the param, so a search would land on `min` and call it found. Only
    // asserted where the walk could place every name the relation reads — a table column it
    // cannot place might be the param's own device, so an unplaced name is not taken as proof.
    const rel = solvedRelation(p);
    if (rel && notReadByItsRelation(doc, p))
      out.push({
        rule: 'sheet-param',
        severity: 'error',
        message: notReadMessage(p),
        location: p.name,
        about: { kind: 'decision', decision: 'missing', names: [p.name] },
      });
  }

  out.push(...findProblems(doc));

  // Constrained params: one home for the structural checks (constraintProblem), so evaluation fails
  // closed on the SAME words this raises as an error — the bindProblem discipline. This also
  // catches a half-written constraint ({lhs} only), which the constrained() shape guard rejects and
  // which would otherwise freeze the param: neither swept nor solved, with the sheet still reading
  // feasible.
  const issue = constraintIssue(doc.params, (p) =>
    open?.params.has(p.name) ? { ok: true } : { ok: false },
  );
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
      },
    });
  }
  return out;
}

/** What is wrong with the values this sheet gives to the search (SheetVar.prefer), with a choice's
 *  range, and with the order of the searches. */
function findProblems(doc: SheetDoc): QAWarning[] {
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
  const lengths = lengthsSetBy(
    linesOf(doc),
    given.map((p) => p.name),
  );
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

/** The givens' problems, and the params and equations the sizing publishes over. `wiredAsDiode`:
 *  the wires put the device's gate on its drain (see structuralDiode). */
function givensProblems(doc: SheetDoc, wiredAsDiode: boolean): QAWarning[] {
  const out: QAWarning[] = [];
  if (doc.givens) {
    const bound = BINDABLE.filter((k) => doc.givens?.[k] !== undefined);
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
    const asWired = wiredAsDiode ? { ...doc.givens, diode: true } : doc.givens;
    if (!wiredAsDiode && !statesDrain(doc.givens)) {
      out.push({
        rule: 'sheet-givens',
        severity: 'warning',
        message: gapsMessage([{ axis: 'vds' }], false, false),
        location: 'givens',
        about: { kind: 'entry', field: 'vds', problem: 'no-drain' },
      });
    }
    // A flag that is not a boolean is not a connection either way; the sizing reads only `true`.
    if (doc.givens.diode !== undefined && typeof doc.givens.diode !== 'boolean') {
      out.push({
        rule: 'sheet-givens',
        severity: 'error',
        message: 'given diode must be true or false',
        location: 'givens',
        about: { kind: 'entry', field: 'diode', value: doc.givens.diode, problem: 'flag' },
      });
    }
    // A region sets the check the engine adds, and `none` leaves it out; any other word would be a
    // requirement that nothing tests.
    const region: unknown = doc.givens.region;
    if (region !== undefined && (typeof region !== 'string' || !REGIONS.has(region)))
      out.push({
        rule: 'sheet-givens',
        severity: 'error',
        message: 'given region must be "saturation", "triode" or "none"',
        location: 'givens',
        about: { kind: 'entry', field: 'region', value: region, problem: 'region' },
      });
    else if (region !== undefined && region !== 'none' && asWired.diode === true)
      out.push({
        rule: 'sheet-givens',
        severity: 'error',
        message:
          (doc.givens.diode === true
            ? 'the givens declare a region beside a diode connection'
            : 'the givens declare a region, and the nodes put the gate on the drain — a diode ' +
              'connection') +
          ' — the drain is the gate, so whether vds clears vdsat is not a question the design ' +
          'leaves open. Drop region',
        location: 'givens',
        about: { kind: 'entry', field: 'region', value: region, problem: 'diode' },
      });
    // The region check is reported under its own id beside the authored ones, and results are
    // keyed by id (see engineChecks).
    if (engineChecks(asWired).length && doc.checks.some((r) => r.id === REGION_CHECK_ID))
      out.push({
        rule: 'sheet-check',
        severity: 'error',
        message:
          `check id "${REGION_CHECK_ID}" is the id of the check the engine adds for the region ` +
          'the device must operate in — rename the authored check, or drop it in favour of the ' +
          'region',
        location: REGION_CHECK_ID,
        about: { kind: 'entry', field: 'id', value: REGION_CHECK_ID, problem: 'reserved' },
      });
  }

  // A param or equation named like a constant shadows it: every expression of the sheet that
  // names it reads the sheet's value, not the constant's. Where a device is sized and publishes
  // the name too, the warning below says more and is the one given.
  out.push(
    ...collisions(
      doc,
      doc.givens
        ? new Set([...CONSTANT_NAMES].filter((n) => !DEVICE_NAMES.has(n)))
        : CONSTANT_NAMES,
      (n) =>
        `param "${n}" has the name of the constant ${n} (${CONSTANTS[n]}), so the sheet reads this param wherever it names ${n}, not the constant; rename it`,
      (n) =>
        `equation "${n}" has the name of the constant ${n} (${CONSTANTS[n]}), so the sheet reads this equation wherever it names ${n}, not the constant; rename it`,
    ),
  );

  // A level that sizes a device merges everything the sizing publishes into its scope after its
  // params are seeded (eval.ts, runSizing): every namespace quantity the table supports, the
  // selectors, the ceiling, and the table scalars (`T`, `UT`, `w`) it re-reads at the sized
  // width. A param of the same name is therefore overwritten wherever a device is sized — on a
  // table that carries that quantity, which is not every table, so the same sheet reads the
  // author's number on one table and the device's on another with nothing said. An equation of the
  // same name runs after the sizing, so it replaces the device's value for every row after it. A
  // param that IS the given of the same name (`gm_id: "gm_id"`) is exempt: the sizing writes back
  // the number it was handed.
  if (doc.givens) {
    const givens = doc.givens as unknown as Record<string, unknown>;
    out.push(
      ...collisions(
        doc,
        DEVICE_NAMES,
        (n) =>
          `param "${n}": the sizing publishes a quantity named ${n}, which overwrites this param where a device is sized; rename it`,
        (n) =>
          `equation "${n}": the sizing publishes a quantity named ${n}, which this equation replaces for every row after it — the device's own value included; rename it`,
        (p) => givens[p.name] === p.name,
      ),
    );
  }
  return out;
}

/** The checks' problems: duplicate ids, then each check's id, kind, operator and tolerance. */
function checkProblems(doc: SheetDoc): QAWarning[] {
  const out: QAWarning[] = [];
  // Duplicate check ids collapse silently downstream: indexTreeResults keys results by id, so
  // the sweep charts one curve where two checks exist and bindingCheck can name the WRONG
  // worst check. (A child reusing a parent's id is fine — paths disambiguate across levels.)
  const checkIds = new Set<string>();
  for (const r of doc.checks) {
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
    // to `na` (fail-closed), but the authoring mistake should be named at the source.
    if (r.tolPct !== undefined && (!Number.isFinite(r.tolPct) || r.tolPct < 0)) {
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
export function setReads(doc: SheetDoc, expr: unknown): string[] {
  if (typeof expr !== 'string' || !parses(expr)) return [];
  const params = new Map(doc.params.map((p) => [p.name, p]));
  // An equation may take a constant's name, and the sheet then reads its own value.
  const equations = new Set(doc.equations.map((e) => e.name));
  return ALL_NAMES.compile(expr).names.filter((n) => {
    const p = params.get(n);
    if (p) return engineSolved(p) || holds(p);
    return equations.has(n) || !Object.hasOwn(CONSTANTS, n);
  });
}

/**
 * The problems of the simplifications a sheet declares, on itself and on each block entry: a name
 * the engine does not know, or one it does not evaluate yet (so a declaration is never silently
 * ignored); a typed drain voltage that does not parse or reads anything but numbers, constants and
 * typed params (setReads, the rule a range end's value keeps); and a bare declaration that covers a
 * device whose givens declare it in triode, which reading the device at its own gate voltage would
 * move out of the region it is designed in. A block's own sheet answers for its own declaration.
 */
function simplificationProblems(doc: SheetDoc): QAWarning[] {
  const out: QAWarning[] = [];
  const check = (list: unknown, location: string, covers: SheetDoc | undefined): void => {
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
        // tables that keep a p-channel device's voltages negative.
        const kinds = new Set(coveredDevices(covers).map((d) => d.polarity));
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
  for (const b of doc.blocks ?? []) {
    check(b.simplifications, b.name, declaresOwn(b.doc?.simplifications) ? undefined : b.doc);
    // A block's own typed drain voltage reads its params as this sheet sets them: one this sheet
    // sets from anything but typed values would move the drain voltage with every search.
    for (const sim of Array.isArray(b.doc?.simplifications) ? b.doc.simplifications : []) {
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

/** Where a finding about the sheet's own simplifications is located. */
const SIMPLIFICATIONS_LOCATION = 'simplifications';

/** The devices a bare declaration on `doc` covers whose givens declare triode and no diode
 *  connection, by block path (empty for the sheet's own), down to the first block whose entry or
 *  sheet declares a simplification of its own. */
function triodeCovered(doc: SheetDoc | undefined): string[] {
  return coveredDevices(doc)
    .filter((d) => d.givens.region === 'triode' && d.givens.diode !== true)
    .map((d) => d.at);
}

/** The devices a declaration on `doc` covers, by block path (empty for the sheet's own), with each
 *  one's givens and channel type (n where its sheet declares none), down to the first block whose
 *  entry or sheet declares a simplification of its own. */
function coveredDevices(
  doc: SheetDoc | undefined,
  at = '',
): { at: string; givens: SheetGivens; polarity: 'n' | 'p' }[] {
  if (!doc) return [];
  const out: { at: string; givens: SheetGivens; polarity: 'n' | 'p' }[] = doc.givens
    ? [{ at, givens: doc.givens, polarity: doc.polarity === 'p' ? 'p' : 'n' }]
    : [];
  for (const b of doc.blocks ?? []) {
    if (declaresOwn(b.simplifications) || declaresOwn(b.doc?.simplifications)) continue;
    out.push(...coveredDevices(b.doc, at ? `${at}${PATH_SEP}${b.name}` : b.name));
  }
  return out;
}

/** The operating range's problems: each range end's shape, then what it reaches (see
 *  complianceReach). */
function rangeProblems(doc: SheetDoc): QAWarning[] {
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
        if (typeof expr !== 'string' || !parses(expr)) {
          out.push({
            rule: 'sheet-range',
            severity: 'error',
            message: `range end "${name}": the expression for "${k}" does not parse`,
            location: name,
            about: { kind: 'entry', field: 'set', key: k, value: expr, problem: 'syntax' },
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
  if (doc.operatingRange?.length || doc.operatingAxes?.length) out.push(...complianceReach(doc));
  return out;
}

/** The constant scope a design-point read of an axis's ends evaluates against. */
const AXIS_ENGINE = createEngine();

/**
 * The operating axes' problems: each axis's shape, the param it moves, what its ends read, an
 * order the ends can be read in, and a design value that lies outside its own axis. Every finding
 * is about every corner the axes span, so each is located at AXES_LOCATION.
 */
function axisProblems(doc: SheetDoc): QAWarning[] {
  if (doc.operatingAxes === undefined) return [];
  const out: QAWarning[] = [];
  const error = (message: string): void => {
    out.push({ rule: 'sheet-range', severity: 'error', message, location: AXES_LOCATION });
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
          ? `the operating axis "${param}" moves a param the engine solves — the solve would discard it`
          : `the operating axis "${param}" moves a param that carries hold — a corner re-solves it, so the value would be discarded`,
      );
    for (const end of ['lo', 'hi'] as const) {
      const expr = a[end];
      if (typeof expr !== 'string' || !parses(expr)) {
        error(`the operating axis "${param}": its ${end} end does not parse`);
        readable = false;
        continue;
      }
      const read = setReads(doc, expr);
      if (read.length)
        error(
          `the operating axis "${param}" reads ${quoted(read)} at its ${end} end, which ` +
            `${read.length > 1 ? 'are' : 'is'} not a typed value — an axis is defined by ` +
            `numbers the designer gives: type the value`,
        );
    }
  }
  const { cycle } = axisOrder(doc);
  if (cycle) {
    error(
      cycle.length === 1
        ? `the operating axis "${cycle[0]}" reads its own param at an end — type its ends`
        : `the operating axes ${quoted(cycle)} read each other's params at their ends — ` +
            `there is no order to set them in`,
    );
    return out;
  }
  if (!readable || out.length) return out;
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

/** The composition's problems: collisions with what the blocks provide, hand-tuned assumptions,
 *  forward references, each block's shape, and each embedded child's own findings, attributed to
 *  its block. `depth` is how deep `doc` sits in the tree. */
function blockProblems(doc: SheetDoc, depth: number, open: OpenRanges | undefined): QAWarning[] {
  const out: QAWarning[] = [];
  if (doc.blocks) {
    // Collision guard: a child exposes scalars into the parent scope as `name__key`. If a
    // parent param or equation is named identically, the child injection silently overwrites it
    // (or the equation shadows the injection) — surface it rather than resolve it by overwrite.
    // A ref-only block's provides are unknown until resolution, so these structural
    // checks cover embedded children only — run validation on the RESOLVED doc (as
    // runSheet does when given a ref index) for full coverage.
    out.push(
      ...collisions(
        doc,
        new Set(doc.blocks.flatMap(providedNames)),
        (n) =>
          `param "${n}" collides with a scalar a block provides — the block's value would silently override it`,
        (n) => `equation "${n}" collides with a scalar a block provides`,
      ),
    );

    out.push(...assumptionEstimates(doc));

    // Children evaluate in document order, and a block's param overrides may reference the
    // provides of EARLIER siblings only. A forward (or self) reference is statically
    // detectable here: the joined name can never be in scope when the override resolves.
    for (let i = 0; i < doc.blocks.length; i++) {
      const block = doc.blocks[i];
      if (!block.params) continue;
      const later = new Set(doc.blocks.slice(i).flatMap(providedNames));
      for (const [k, expr] of Object.entries(block.params)) {
        // The child re-solves a held param in every corner check — a node under a gate,
        // or a current its balance fixes — so the value wired in here is honoured at the design
        // point and dropped at a range end, while this sheet goes on reading its own.
        const heldParam = block.doc?.params.find((p) => p.name === k && holds(p));
        if (heldParam && block.doc) {
          const what = balancedBy(linesOf(block.doc), heldParam).length
            ? ['a current the child balances', 'balance']
            : ['a node the child holds under a gate', 'node'];
          out.push({
            rule: 'sheet-block-param',
            severity: 'warning',
            message: `block "${block.name}" override "${k}" sets ${what[0]} — a range end re-solves it inside the child, and this sheet's own value for it will not follow. Hold the ${what[1]} on this sheet instead`,
            location: block.name,
          });
        }
        for (const n of namesOf(expr)) {
          if (later.has(n)) {
            out.push({
              rule: 'sheet-block-param',
              severity: 'warning',
              message: `block "${block.name}" override "${k}" references "${n}", which is provided by this or a LATER sibling — blocks evaluate in document order, so it will not resolve`,
              location: block.name,
            });
          }
        }
      }
    }

    const seen = new Set<string>();
    for (const block of doc.blocks) {
      // Exactly one content source: an embedded doc, or a non-blank ref to resolve. A
      // block with neither can never evaluate; a blank ref can never match a library id.
      if (!block.doc && block.ref === undefined) {
        out.push({
          rule: 'sheet-block',
          severity: 'error',
          message: `block "${block.name}" has neither an embedded doc nor a ref`,
          location: block.name,
        });
      }
      if (block.ref !== undefined && !block.ref.trim()) {
        out.push({
          rule: 'sheet-ref',
          severity: 'error',
          message: `block "${block.name}" has an empty ref`,
          location: block.name,
        });
      }
      const name = block.name?.trim();
      if (!name) {
        out.push({
          rule: 'sheet-block',
          severity: 'error',
          message: 'a block has an empty name',
          location: 'blocks',
        });
      } else {
        if (seen.has(name)) {
          out.push({
            rule: 'sheet-block',
            severity: 'error',
            message: `duplicate block name "${name}"`,
            location: name,
          });
        }
        seen.add(name);
        if (name.includes(PROVIDE_SEP)) {
          out.push({
            rule: 'sheet-block',
            severity: 'error',
            message: `block name "${name}" must not contain "${PROVIDE_SEP}" (the provide separator)`,
            location: name,
          });
        }
        if (name === TABLE_AFFIX) {
          out.push({
            rule: 'sheet-block',
            severity: 'error',
            message:
              `block name "${TABLE_AFFIX}" is reserved: a table column whose own name the sheet ` +
              `already uses is read as "${affixedColumn('<column>')}", and a block of this name ` +
              `would provide names of the same form`,
            location: name,
          });
        }
        const blockSep = idSepProblem(name);
        if (blockSep) {
          out.push({
            rule: 'sheet-block',
            severity: 'error',
            message: `block name "${name}" must not contain "${blockSep}" — it becomes part of tree-keyed check ids`,
            location: name,
          });
        }
      }
      // A provide key normally must not contain the separator — EXCEPT when it names a
      // scalar the child itself received from ITS children (`grand__key`): re-exporting a
      // grandchild value up the tree is the ratified idiom for surfacing a deep quantity,
      // so only a separator-bearing key that matches nothing injectable is flagged.
      const childInjected = new Set((block.doc?.blocks ?? []).flatMap(providedNames));
      for (const key of block.doc?.provides ?? []) {
        if (
          key.includes(PROVIDE_SEP) &&
          !childInjected.has(key) &&
          !(block.doc && readsAffixedColumn(block.doc, key))
        ) {
          out.push({
            rule: 'sheet-provide',
            severity: 'warning',
            message: `provided name "${key}" in block "${block.name}" must not contain "${PROVIDE_SEP}" (unless re-exporting one of a child's provides)`,
            location: block.name,
          });
        }
      }
      // Override keys can only be checked against a KNOWN child param list — for a
      // ref-only block that list arrives at resolution, and revalidating the resolved
      // doc (runSheet's path) performs this same check with the doc filled in.
      if (block.params && block.doc) {
        const childParams = new Set(block.doc.params.map((p) => p.name));
        for (const k of Object.keys(block.params)) {
          // An error, not advice: the value the parent wired will never reach the child,
          // which then sizes on its embedded default — eval fails this closed too.
          if (!childParams.has(k)) {
            out.push({
              rule: 'sheet-block-param',
              severity: 'error',
              message: `block "${block.name}" overrides "${k}", which is not a param of the child`,
              location: block.name,
              about: { kind: 'entry', field: 'params', key: k, problem: 'unknown-name' },
            });
          }
        }
      }
      if (depth >= MAX_BLOCK_DEPTH) {
        out.push({
          rule: 'sheet-block',
          severity: 'error',
          message: `block "${block.name}": composition nested deeper than ${MAX_BLOCK_DEPTH}`,
          location: block.name,
        });
        continue;
      }
      if (block.doc) {
        // Range ends are a top-of-tree feature: in composition the parent typically drives the
        // child's spec params, which would make the child's own range claim a fiction —
        // so the engine ignores them, and this says so rather than letting the author
        // believe the child's operating range still gates.
        if (block.doc.operatingRange?.length || block.doc.operatingAxes?.length) {
          out.push({
            rule: 'sheet-range',
            severity: 'warning',
            message: `block "${block.name}": the composed child declares an operating range — it is not evaluated in composition; re-declare the claim on the parent if it should gate here`,
            location: block.name,
          });
        }
        const below = open?.blocks.get(block.name);
        for (const w of validateSheet(block.doc, depth + 1, blockWires(doc, block), below)) {
          out.push(prefixBlockWarning(block.name, w));
        }
      }
    }
  }
  return out;
}

/**
 * A display unit that is not one of its quantity's (displayConversion): the value is shown in its
 * own unit instead, and the sheet is told so rather than left to wonder why its dB reads in V/V.
 */
function displayUnitProblems(doc: SheetDoc): QAWarning[] {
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
    const unit = checkUnit(doc, c);
    if (c.displayUnit && c.displayUnit !== unit && !displayConversion(unit, c.displayUnit))
      say(`check "${c.id}"`, c.displayUnit, unit, c.id);
  }
  return out;
}
