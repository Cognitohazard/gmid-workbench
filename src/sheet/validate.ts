// What is wrong with the lines of a sheet, as far as that can be told without a device table: each
// value, equation, requirement and block by itself, and whether each name that crosses a block exists.
// Whether the statements give one design is a question of the count (count.ts), and whether each name has
// a number is one of the evaluation (eval.ts). Nothing here throws. DOM-free.

import type { EntryAbout, LevelRefusal, QAWarning } from '../types';
import { compileExpr } from '../derive';
import { andList } from '../units';
import { displayConversion } from '../units/display';
import { unitOfCheck } from './labels';
import { quantityText } from './quantity';
import { CONSTANTS } from '../constants';
import {
  LOGIC_WORDS,
  namesOf,
  nodeCapacitanceName,
  nodeVoltageName,
  refusal,
  type SyntaxProblem,
} from '../expr';
import { TABLE_AFFIX, affixedColumn } from '../namespace';
import { lineText, meantSlope, structureMessage } from './describe';
import type { StructureFinding } from './gate';
import { docExpressions } from './sites';
import { isTyped, levelPrefix, loopOf, unresolvedIn } from './depends';
import { partsOf } from './meaning';
import { reach } from './graph';
import { treeOf, type SheetTree } from './structure';
import { expressionProblem, unitProblems } from './units';
import { typedNumber, type Placed } from './forms';
import { composedWiringProblems, nodesProblems, wiringRefusal } from './nodes';
import {
  valuesSet,
  belowOf,
  coveredBy,
  isLine,
  leastHeadroomsOf,
  membersOf,
  namesProvided,
  placeOf,
  readsScalar,
  unsupportedPart,
  type LinedSheet,
  type Member,
  type Place,
  type TransistorLine,
} from './lines';
import {
  AXES_LOCATION,
  BIAS_AXES,
  CHECK_KINDS,
  CHECK_OPS,
  MAX_BLOCK_DEPTH,
  PATH_SEP,
  PROVIDE_SEP,
  RANGE_END_SEP,
  SIMPLIFICATION_NAMES,
  axisOrder,
  blockPath,
  deviceName,
  engineSolved,
  finds,
  firstSimplification,
  idSepProblem,
  isObject,
  joinProvide,
  parses,
  prefixBlockPath,
  prefixBlockWarning,
  splitProvide,
  type SimplificationName,
} from './types';

/** The names of the constants every expression may read. */
const CONSTANT_NAMES: ReadonlySet<string> = new Set(Object.keys(CONSTANTS));

/** A list of names as a warning spells them. */
const quoted = (ks: readonly string[]): string => ks.map((k) => `"${k}"`).join(', ');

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
    if (!isLine(block)) continue;
    const provided = new Set(namesProvided(block));
    for (const axis of BIAS_AXES) {
      const expr = block.states[axis]?.expr;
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
 * Whether each name on the two sides of a block exists: what this sheet reads from its blocks, and what
 * it provides to a sheet above it.
 *
 * A block gives its parent only what its `provides` names. A name outside that list has no value, so the
 * equation that reads it is dropped with a warning, and a check after it cannot be evaluated. Data that
 * the table does not have looks the same from the outside, so the mistake in the sheet is named here. A
 * name that begins with no block of the sheet has a message of its own.
 *
 * An entry of `provides` that names no param and no equation gives nothing. It is named here, because a
 * sheet that no other sheet uses yet has nobody to notice it. An entry that passes on a value of a block
 * is read from the sheet above (rule `sheet-provide`).
 *
 * Only this sheet is read. validateSheet reads the sheet of each block in the same way.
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
          .filter(({ relation: rel }) => rel && (reads(rel.lhs) || reads(rel.rhs)))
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
  switch (r.reason) {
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
  }
}

/**
 * Why a sheet cannot impose the voltage that `expr` gives: one reason for each equation, device, node and
 * loop that it reads. An imposed voltage is one that the designer states, so it reads values of the sheet
 * only. A name that stands for another is followed to it, because the designer cannot act on the alias: a
 * value that the parent of a block sets, and one that a block provides. A name that resolves to nothing is
 * left out, because the count of the statements names it.
 */
function imposedRefusals(tree: SheetTree, path: string, expr: string): LevelRefusal[] {
  const reasonsOf = (id: string): LevelRefusal[] => {
    const { kind, path: at, name } = partsOf(id);
    if (kind === 'equation') return [{ reason: 'equation', name: at + name }];
    if (kind === 'device') return [{ reason: 'device', device: blockPath(at) }];
    if (kind === 'node' || kind === 'capacitance') return [{ reason: kind, node: at + name }];
    if (!tree.passed(id)) return [];
    const loop = tree.graph.cycles.find((c) => c.includes(id) && c.every((x) => tree.passed(x)));
    return loop ? [{ reason: 'cycle', via: loopOf(tree, loop) }] : [];
  };
  const reasons = namesOf(expr).flatMap((name) => {
    const { ids } = tree.reads(name, path, false);
    return [...reach(ids, (id) => Object.values(tree.passed(id)?.binds ?? {}))].flatMap(reasonsOf);
  });
  return [...new Map(reasons.map((r) => [JSON.stringify(r), r])).values()];
}

/** A place of a tree, with the names of the members down to it. */
interface PlaceAt<
  T extends LinedSheet | TransistorLine = LinedSheet | TransistorLine,
> extends Placed {
  readonly at: T;
  readonly path: readonly string[];
}

/** A sheet and each place in its members, each after the one above it. */
function placesOf(place: PlaceAt): PlaceAt[] {
  const { at, path } = place;
  const members = path.length < MAX_BLOCK_DEPTH ? placeOf(at).members : [];
  return [
    place,
    ...members.flatMap((member) => {
      const below = belowOf(member);
      return below
        ? placesOf({ at: below, path: [...path, member.name], member, parent: place })
        : [];
    }),
  ];
}

/** The sheets among them. */
const sheetsOf = (sheet: LinedSheet): PlaceAt<LinedSheet>[] =>
  placesOf({ at: sheet, path: [] }).filter((x): x is PlaceAt<LinedSheet> => !isLine(x.at));

/**
 * Whether validation refuses the netlist of the tree under `sheet`: an error of its own wiring or of
 * any child's, of how a child's wiring is composed, of an imposed level, or of a device left unwired.
 * Each is reported in its own words, so nothing that reads the netlist reports it again.
 */
export function netlistRefused(sheet: LinedSheet): boolean {
  const refused = (ws: readonly QAWarning[]): boolean => ws.some((w) => w.severity === 'error');
  // The count of the statements names a node that has no voltage, whether it has one terminal or a
  // feedback loop has to hold it. The rest of the circuit is still calculated.
  const isCounted = ({ about, location }: QAWarning): boolean =>
    location === 'feedback' || (about?.kind === 'netlist' && about.problem === 'one-terminal');
  return (
    sheetsOf(sheet).some(
      ({ at }) =>
        refused(nodesProblems(at).filter((w) => !isCounted(w))) ||
        refused(composedWiringProblems(at)),
    ) ||
    refused(imposedProblems(sheet)) ||
    refused(wiringRefusal(sheet))
  );
}

/** Each resistor to which the typed values give a resistance that is not possible. What a parent sets in a
 *  block decides it too, so it is asked of the whole tree. 0 Ω from them is a wire. */
const resistanceProblems = (doc: LinedSheet): QAWarning[] =>
  sheetsOf(doc).flatMap((place) =>
    (place.at.elements ?? []).flatMap(({ name, kind, value }): QAWarning[] => {
      const isWritten = kind !== 'R' || typeof value === 'number';
      if (isWritten || !(typedNumber(value, place)! < 0)) return [];
      const problem: QAWarning = {
        rule: 'sheet-nodes',
        severity: 'error',
        message: `component "${name}": a resistance must be greater than 0`,
        location: 'elements',
      };
      return [prefixBlockPath(place.path, problem)];
    }),
  );

/** Whether each voltage that a sheet of the tree imposes can be imposed. A child's are asked here at the
 *  top, because what a parent sets in a block decides what the expressions of the child rest on. Each
 *  problem has the path of its block. */
function imposedProblems(doc: LinedSheet): QAWarning[] {
  const tree = treeOf(doc);
  return sheetsOf(doc).flatMap(({ at: sheet, path }) => {
    // A second copy of a block states nothing itself. Its values are checked in the first one.
    if (sheet.from !== undefined || !isObject(sheet.levels)) return [];
    return Object.entries(sheet.levels).flatMap(([w, e]): QAWarning[] => {
      if (typeof e !== 'string') return [];
      const refused = imposedRefusals(tree, levelPrefix(path.join(PATH_SEP)), e);
      if (!refused.length) return [];
      const problem: QAWarning = {
        rule: 'sheet-nodes',
        severity: 'error',
        message:
          `levels "${w}": "${e}" cannot hold node ${w} — ${refused.map(refusalText).join('; ')}. ` +
          'The designer states a voltage that the sheet imposes, as a number or from typed values',
        location: 'levels',
        about: { kind: 'netlist', problem: 'level-refused', wires: [w], level: e, refused },
      };
      return [prefixBlockPath(path, problem)];
    });
  });
}

/** A `sheet-collision` warning for each param, then each equation, of `doc` whose name is in
 *  `names` — something else writes that name into the sheet's scope — in the words `param` and
 *  `equation` give. */
function collisions(
  doc: Pick<Place, 'params' | 'equations'>,
  names: ReadonlySet<string>,
  param: (name: string) => string,
  equation: (name: string) => string,
): QAWarning[] {
  const warning = (name: string, message: string): QAWarning => ({
    rule: 'sheet-collision',
    severity: 'warning',
    message,
    location: name,
  });
  return [
    ...doc.params.filter((p) => names.has(p.name)).map((p) => warning(p.name, param(p.name))),
    ...doc.equations.filter((r) => names.has(r.name)).map((r) => warning(r.name, equation(r.name))),
  ];
}

/** Whether `name` is a quantity of a transistor that the sheet states in its own names. The transistor
 *  gives each column of its table too, which no static list can enumerate. */
const isOfTransistor = (members: Iterable<Member>, name: string): boolean => {
  const of = splitProvide(name)?.[0];
  return [...members].some((m) => isLine(m) && m.name === of);
};

/** Surface authoring problems as warnings; never throws, never mutates the sheet. Structural
 *  and device-independent — identifier resolution against the live values is eval's job.
 *  Recurses into composed children, attributing each child's findings to its block. */
export const validateSheet = (sheet: LinedSheet): QAWarning[] => sheetProblems(sheet, 0);

/** validateSheet for one sheet `depth` blocks down in its tree. */
function sheetProblems(sheet: LinedSheet, depth: number): QAWarning[] {
  return [
    ...duplicateProblems(sheet),
    ...logicNameProblems(sheet),
    ...paramProblems(sheet),
    ...constantNameProblems(sheet),
    ...checkProblems(sheet),
    ...axisProblems(sheet),
    ...simplificationProblems(sheet),
    ...headroomProblems(sheet),
    ...noiseFormProblems(sheet),
    ...displayUnitProblems(sheet),
    ...unitProblems(sheet),
    // The netlist of each sheet, and whether a child that states wiring is composed by a sheet that
    // states its own. What a resistance is, what an imposed voltage rests on, and whether every device is
    // wired are questions of the whole tree, so they are asked once, at the top.
    ...nodesProblems(sheet),
    ...composedWiringProblems(sheet),
    ...(depth === 0
      ? [...resistanceProblems(sheet), ...imposedProblems(sheet), ...wiringRefusal(sheet)]
      : []),
    // The composition interface, both ways: names read across a block boundary, and names this
    // sheet declares it exposes. Runs for every sheet — a leaf with no children still publishes.
    ...provideCoverage(sheet),
    // Composition: each member, with its findings attributed to it.
    ...memberProblems(sheet, depth),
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
    const itself = unresolvedIn(sheet, min).flatMap((read): QAWarning[] => {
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
      ...Object.entries(valuesSet(u)).map(([k, expr]) => ({
        expr,
        location: u.name,
        what: `block "${u.name}" param "${k}"`,
      })),
      ...(isLine(u) ? Object.entries(u.states) : []).map(([k, s]) => ({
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

/** The params' own problems: a value that is not a number, a range that holds no value, and a typed value
 *  outside its range. */
function paramProblems(doc: LinedSheet): QAWarning[] {
  const out: QAWarning[] = [];
  for (const p of doc.params) {
    // A choice with no value found for it is not a number (withFound): evaluation says so.
    const isLeft = finds(p) || p.open || p.expr !== undefined;
    if (!Number.isFinite(p.value) && !(isLeft && Number.isNaN(p.value)))
      out.push({
        rule: 'sheet-param',
        severity: 'error',
        message: `param "${p.name}" is not a finite number`,
        location: p.name,
        about: { kind: 'entry', field: 'value', value: p.value, problem: 'not-a-number' },
      });
    if (!p.range) continue;
    const { min = -Infinity, max = Infinity } = p.range;
    if (!(min <= max))
      out.push({
        rule: 'sheet-param',
        severity: 'error',
        message: `param "${p.name}": its range holds no value`,
        location: p.name,
        about: { kind: 'entry', field: 'range', value: p.range, problem: 'empty-range' },
      });
    // The range is every value the designer accepts, so a typed value outside it contradicts it.
    else if (!finds(p) && !engineSolved(p) && (p.value < min || p.value > max))
      out.push({
        rule: 'sheet-param',
        severity: 'warning',
        message: `${p.name} is typed at ${quantityText(p.value, p.unit)}, outside the range that the sheet accepts for it`,
        location: p.name,
      });
  }
  return out;
}

/** A region that is asked of a diode-connected transistor. */
function regionProblems({ region, diode }: TransistorLine): QAWarning[] {
  if (region === undefined || region === 'none' || !diode) return [];
  return [
    {
      rule: 'sheet-givens',
      severity: 'error',
      message:
        'a region is stated, and the gate is on the drain — the drain is then at the gate ' +
        'voltage, so there is no region to choose. Remove the region',
      location: 'givens',
      about: { kind: 'entry', field: 'region', value: region, problem: 'diode' },
    },
  ];
}

/** A param or an equation with the name of a constant. Every expression of the sheet that names it reads
 *  the value of the sheet, and not the constant. */
const constantNameProblems = (doc: LinedSheet): QAWarning[] =>
  collisions(
    doc,
    CONSTANT_NAMES,
    (n) =>
      `param "${n}" has the name of the constant ${n} (${CONSTANTS[n]}), so the sheet reads this param wherever it names ${n}, not the constant; rename it`,
    (n) =>
      `equation "${n}" has the name of the constant ${n} (${CONSTANTS[n]}), so the sheet reads this equation wherever it names ${n}, not the constant; rename it`,
  );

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
export function setReads(doc: LinedSheet, expr: unknown): string[] {
  const read = treeOf(doc).meanings(expr, '');
  return [...read].flatMap(([name, meaning]) => (isTyped(meaning) ? [] : name));
}

/**
 * The problems of the simplifications a sheet declares, on itself and on each block entry: a name
 * the engine does not know (so a declaration is never silently ignored); a typed drain voltage that does
 * not parse or reads anything but numbers, constants and typed params (setReads, the rule a range end's
 * value keeps); and a bare declaration that covers a
 * transistor that the sheet has in triode, which reading the device at its own gate voltage would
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
        problem(
          `"${name}", declared on ${where}, is not a simplification the engine knows — the one it evaluates is ${SIMPLIFICATION_NAMES.join(' or ')}`,
          { kind: 'entry', field: 'name', value: name, problem: 'unknown-name' },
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
        continue;
      }
      // The bare form, on each device it covers down to a nearer declaration.
      for (const device of triodeCovered(covers))
        problem(
          `the simplification "${name}" declared on ${where} reads transistor "${device}" at a drain voltage equal to its gate voltage, and its givens declare it in triode — type the drain voltage in the simplification`,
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
        const set: string | undefined = valuesSet(b)[n];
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

/** The transistors that a bare declaration on `at` covers and that must be in triode without a diode
 *  connection, by block path (empty for a transistor itself), down to the first block whose entry or sheet
 *  declares a simplification of its own. */
function triodeCovered(at: LinedSheet | TransistorLine | undefined, path = ''): string[] {
  if (!at) return [];
  if (isLine(at)) return at.region === 'triode' && !at.diode ? [path] : [];
  return membersOf(at).flatMap((m) =>
    declaresOwn(m.simplifications) || declaresOwn(ofItsSheet(m))
      ? []
      : triodeCovered(belowOf(m), path ? `${path}${PATH_SEP}${m.name}` : m.name),
  );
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

/** The problems of the operating range: what each end reads, and an order in which the ends can be read.
 *  Every finding is about each corner of the range, so each is located at AXES_LOCATION. */
function axisProblems(doc: LinedSheet): QAWarning[] {
  if (!doc.operatingAxes) return [];
  const out: QAWarning[] = [];
  const error = (message: string, about?: EntryAbout): void => {
    const said = about && { about };
    out.push({ rule: 'sheet-range', severity: 'error', message, location: AXES_LOCATION, ...said });
  };
  for (const axis of doc.operatingAxes) {
    for (const end of ['lo', 'hi'] as const) {
      const expr = axis[end];
      const its = `The ${end === 'lo' ? 'low' : 'high'} end of the operating range of ${axis.param}`;
      const unread = endProblem(doc, expr);
      if (unread) {
        error(`${its} ${unread.says}`, {
          ...{ kind: 'entry', field: end, key: axis.param, value: expr, problem: 'syntax' },
          ...(unread.refused ? { refused: unread.refused } : {}),
        });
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
  if (cycle)
    error(
      cycle.length === 1
        ? `An end of the operating range of ${cycle[0]} reads ${cycle[0]} itself. Type both ends.`
        : `The ends of the operating ranges of ${andList(cycle)} read each other. Type the ends of one of them.`,
    );
  return out;
}

/** The composition's problems: collisions with what the blocks provide, hand-tuned assumptions, each
 *  block's shape, and each member's own findings, attributed to it. `depth` is how
 *  deep `sheet` sits in the tree. */
function memberProblems(sheet: LinedSheet, depth: number): QAWarning[] {
  const members = membersOf(sheet);
  if (!members.length) return [];
  // A child exposes scalars into the scope of its parent as `name__key`. If a param or an equation of the
  // parent has the same name, the value of the child would override it without a word.
  const out: QAWarning[] = [
    ...collisions(
      sheet,
      new Set(members.flatMap(namesProvided)),
      (n) =>
        `param "${n}" collides with a scalar a block provides — the block's value would silently override it`,
      (n) => `equation "${n}" collides with a scalar a block provides`,
    ),
    ...assumptionEstimates(sheet),
  ];

  const seen = new Set<string>();
  for (const member of members) {
    out.push(...memberNameProblems(member, seen));
    // A transistor has no names of its own to set or to give. How many statements size it is a question of
    // the whole circuit, because Kirchhoff's laws can give its current and its drain voltage.
    if (isLine(member)) {
      for (const w of regionProblems(member))
        out.push(prefixBlockWarning(member.name, w, 'transistor'));
      continue;
    }
    const error = (message: string, about?: EntryAbout): void =>
      void out.push({
        rule: about?.key !== undefined ? 'sheet-block-param' : 'sheet-block',
        severity: 'error',
        message,
        location: member.name,
        ...(about ? { about } : {}),
      });
    const child = member.doc;
    // The second place of a block takes everything from the first one.
    if (!child && member.placed === undefined)
      error(
        `block "${member.name}": no sheet has the name ${JSON.stringify(member.ref)} — give the sheet of the block, or the name of one that the library has`,
        { kind: 'entry', field: 'ref', value: member.ref, problem: 'no-sheet' },
      );
    // A provide key normally must not contain the separator — EXCEPT when it names a
    // scalar the child itself received from ITS children (`grand__key`): re-exporting a
    // grandchild value up the tree is the ratified idiom for surfacing a deep quantity,
    // so only a separator-bearing key that matches nothing injectable is flagged.
    const inside = child ? membersOf(child) : [];
    const childInjected = new Set(inside.flatMap(namesProvided));
    for (const key of child?.provides ?? [])
      if (key.includes(PROVIDE_SEP) && !childInjected.has(key) && !isOfTransistor(inside, key))
        out.push({
          rule: 'sheet-provide',
          severity: 'warning',
          message: `provided name "${key}" in block "${member.name}" must not contain "${PROVIDE_SEP}" (unless re-exporting one of a child's provides)`,
          location: member.name,
        });
    // An error, not advice: the value the parent wired will never reach the child, which then sizes on
    // its embedded default — eval fails this closed too.
    if (child)
      for (const k of Object.keys(member.params ?? {}))
        if (!child.params.some((p) => p.name === k))
          error(`block "${member.name}" overrides "${k}", which is not a param of the child`, {
            ...{ kind: 'entry', field: 'params', key: k, problem: 'unknown-name' },
          });
    if (depth >= MAX_BLOCK_DEPTH) {
      error(`block "${member.name}": composition nested deeper than ${MAX_BLOCK_DEPTH}`);
      continue;
    }
    if (!child) continue;
    // Range ends are a top-of-tree feature: in composition the parent typically drives the
    // child's spec params, which would make the child's own range claim a fiction —
    // so the engine ignores them, and this says so rather than letting the author
    // believe the child's operating range still gates.
    if (child.operatingAxes?.length)
      out.push({
        rule: 'sheet-range',
        severity: 'warning',
        message: `block "${member.name}": the composed child declares an operating range — it is not evaluated in composition; re-declare the claim on the parent if it should gate here`,
        location: member.name,
      });
    for (const w of sheetProblems(child, depth + 1)) out.push(prefixBlockWarning(member.name, w));
  }
  return out;
}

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
