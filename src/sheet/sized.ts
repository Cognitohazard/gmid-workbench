// The sized design of a sheet from a file, as the lines of a new sheet: each transistor has its W and L
// as numbers, and the circuit gives its operating point at another condition or at a range end. The
// calculation reads these lines as it reads those of any other sheet.
//
// The wiring says what stays at the voltage or the current of the design point and what moves:
//  - A node with an imposed voltage keeps the expression of the sheet, so VDD/2 moves with the supply.
//  - A required voltage stays where a feedback loop holds it: each node that it reads is imposed or is a
//    key of `feedback`. The gate that the loop drives moves.
//  - A required voltage without a loop moves. The gate that took it stays at its voltage of the design
//    point, as an ideal bias. At an end of its own operating range, the requirement stays and that gate
//    moves, because the signal at the input brings the node there.
//  - Each other gate that nothing in the sheet drives moves, and its transistor keeps its current, as from
//    a mirror with a constant reference. Where the circuit gives that current already, as for a cascode,
//    the gate stays at its voltage.
//  - A requirement with a value that the tool finds, such as the error of a mirror, stays and gives that
//    value again. A value that sets a component is part of the hardware, so it stays as it is.
//  - A supply, an input or a load moves over the range that the design must work over. A component inside
//    the circuit and a current that are calculated from it keep the number of the design point. A tail
//    current of SR*CL is one of these: a larger load doesn't give the circuit another one. The current of
//    a load outside the circuit follows, such as V_out/200k. So does a current with a factor that moves and
//    that has no other purpose, such as I0*(1 + x).
//
// The lines read each number of the design point by a name, as a value of their sheet. Two designs of a sheet
// then differ in values alone, and what is read of the first one holds for the second one.
//
// Pure; zero DOM.

import { nodeVoltageName, scalarScope } from '../expr';
import type { QAWarning } from '../types';
import { takesBias } from './bias';
import { valuesAt, type Pass, type Trial } from './calculate';
import { countStatements } from './count';
import { withFingers } from './fingers';
import { flatCircuit, ownVoltages, statedAt } from './flat';
import { movedBy, typedBehind } from './graph';
import {
  isLine,
  mapMembers,
  membersOf,
  type DesignChange,
  type FoundInput,
  type KeptNumber,
  type LinedSheet,
  type NamePlace,
  type GivesInput,
  type RequiredSides,
  type SizedFrom,
  type Statement,
  type TransistorLine,
} from './lines';
import { quantityText } from './quantity';
import { ENDS, Relations, type Said, type StatementPlace } from './relations';
import { NO_WARN, evalFinite } from './scalar';
import { widthBy } from './sources';
import { treeOf, type SheetTree } from './structure';
import { foundAs, foundInputs } from './supplies';
import { typedReads } from './typedreads';
import { partsOf, sheetOf, type Level } from './meaning';
import {
  withParams,
  type SheetVar,
  ELEMENT_UNITS,
  GROUND,
  PATH_SEP,
  addressOf,
  blockPath,
  joinProvide,
  prefixBlockPath,
  reportAt,
  sameStructure,
  structureOrigin,
  withDots,
  type RangeEndReport,
  type SetsGate,
  type TransistorReport,
  type SheetBlockReport,
  type SizingReport,
} from './types';
import { nodeId } from './voltages';

/** A sized design as lines, with what had to be assumed for it. */
export interface SizedHardware {
  readonly doc: LinedSheet;
  /** Whether it holds a number that the tool found, such as the width of a transistor with a typed gm/ID. If not,
   *  the sheet types every size. */
  readonly hasFound: boolean;
  /** The transistors that keep the current of the design point, as from an ideal source, because the sheet
   *  doesn't say where their current comes from. */
  readonly assumedSource: readonly string[];
  /** The node voltages that the design point gives no number for, so nothing can hold them. */
  readonly unrecorded: readonly string[];
}

/** One sheet of a design point. The top sheet and each block have this form. */
export interface DesignPoint {
  readonly values?: Readonly<Record<string, number>>;
  readonly transistors?: readonly TransistorPoint[];
  readonly blocks?: readonly (DesignPoint & Pick<SheetBlockReport, 'name'>)[];
}
type TransistorPoint = Pick<TransistorReport, 'name' | 'values'> & {
  readonly sizing?: Pick<SizingReport, 'ok'>;
};

/** The design point that a calculation gives, in the form of a result of it. */
export function designPointOf(pass: Pass, path = ''): DesignPoint {
  const { levels } = pass.of.circuit;
  const level = levels.get(path);
  if (!level) return {};
  const { members } = level.place;
  const under = (name: string): string => `${path}${name}${PATH_SEP}`;
  return {
    values: valuesAt(pass, path),
    transistors: members.filter(isLine).map(({ name }) => {
      const sizing = pass.sized.get(under(name))?.report;
      const { W = NaN, L = NaN, id = NaN } = sizing ?? {};
      return { name, values: { W, L, id }, ...(sizing ? { sizing } : {}) };
    }),
    blocks: members.flatMap((m) =>
      isLine(m) ? [] : [{ name: m.name, ...designPointOf(pass, under(m.name)) }],
    ),
  };
}

/** What stays and what moves, which the wiring decides for every design of a sheet. A node, a requirement
 *  and a component go by the path of their sheet with their name, and a transistor goes by its path. */
interface Plan {
  /** The gates that stay at their voltage of the design point. */
  readonly still: Set<string>;
  /** The nodes whose voltage the tool finds. */
  readonly moving: Set<string>;
  /** The transistors that keep their current. */
  readonly currents: Set<string>;
  /** The transistors whose line states no typed current. An ideal source stands in for one that keeps its
   *  current. */
  readonly assumed: Set<string>;
  /** The requirements that do not hold away from the design point. */
  readonly gone: Set<string>;
  /** The statements of a transistor that give a value which the tool finds, as requirements. */
  readonly added: Map<string, Record<string, string>>;
  /** The values and the equations that keep the number of the design point, by their ids: each value to
   *  find that is part of the hardware, and each name that is the whole value of such a part. */
  readonly fixed: Set<string>;
  /** The components that keep the number of the design point: each one whose value reads a result, or
   *  follows from a value that moves. */
  readonly components: Set<string>;
  /** The typed currents that keep the number of the design point: the transistors, by their paths, and the
   *  requirements, for their right side. */
  readonly numbered: Set<string>;
  readonly atEnds: SizedFrom['atEnds'][number][];
  readonly typedReads: SizedFrom['typedReads'];
  readonly inputs: readonly FoundInput[];
  /** What can give the inputs their voltages while the sizes stay. Without `right`, it is the number of the design point. */
  readonly givesInputs: (Omit<GivesInput, 'right'> & { readonly right?: string })[];
  readonly onInputs: SizedFrom['onInputs'][number][];
  readonly changes: SizedFrom['changes'][number][];
  /** Whether a stated width or length follows from a voltage or a current of the circuit. */
  readonly hasSizeOfPoint: boolean;
  readonly ownNames: boolean;
  /** The values that move and that each stated size, current or component would follow, if it did not keep
   *  its number: by the path of its sheet with its name. */
  readonly kept: Map<string, readonly string[]>;
  /** The first design of each form. The others of that form differ from it in numbers alone, so they share
   *  its structure. */
  readonly designs: Map<string, LinedSheet>;
}

/** The plans of a sheet, by the value that moves and by what its design point gives. */
const PLANS = new WeakMap<LinedSheet, Map<string, Plan>>();

/** What a design point gives: the names of its values, and the transistors that have a size. */
const givenIn = ({ values = {}, transistors = [], blocks = [] }: DesignPoint): unknown => [
  Object.keys(values).filter((name) => Number.isFinite(values[name])),
  transistors.map(({ sizing }) => sizing?.ok),
  blocks.map(givenIn),
];

/** What a sized design is held for. */
export interface HoldOptions {
  /** The value of the sheet that gets other numbers. */
  readonly moves?: string;
  /** Each gate that nothing in the sheet drives stays at its voltage of the design point. Without it, the gate
   *  moves so that its transistor keeps its current. */
  readonly gatesStay?: boolean;
  /** Each number has a name of its own, also where two are equal. Then each of them can move alone (numbersHeld). */
  readonly ownNames?: boolean;
}

/** The sized design that `base` reports for `sheet`: for another condition, for an end of its range, or for
 *  other numbers of one of its values. */
export function sizedDesign(
  sheet: LinedSheet,
  base: DesignPoint,
  options: HoldOptions = {},
): SizedHardware {
  const origin = structureOrigin(sheet);
  let plans = PLANS.get(origin);
  if (!plans) PLANS.set(origin, (plans = new Map()));
  const key = JSON.stringify([options, givenIn(base)]);
  let plan = plans.get(key);
  if (!plan) plans.set(key, (plan = planOf(sheet, base, options)));
  // A transistor can have the finger width of the one that its width reads. A held width reads nothing, so the
  // finger widths become numbers first.
  const out = withSizes(withFingers(sheet), base, plan);
  // The changes are those of the plan.
  const form = JSON.stringify(out.doc, (key, x: unknown) =>
    key === 'changes' ? undefined : Number.isFinite(x) ? 0 : x,
  );
  const first = plan.designs.get(form);
  if (first) sameStructure(out.doc, first);
  else plan.designs.set(form, out.doc);
  return out;
}

/** Two sizes of a design are the same where they are closer than this, as a part of a whole. A search finds each
 *  value to 1e-6. */
const SAME = 1e-5;

/** Whether two designs of a sheet are one circuit with the same sizes and the same bias. */
export const isSameHardware = (a: SizedHardware, b: SizedHardware): boolean =>
  holdsSame(a.doc, b.doc);

function holdsSame(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number')
    return Math.abs(a - b) <= SAME * Math.max(Math.abs(a), Math.abs(b));
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return a === b;
  const [of, other] = [a, b] as Readonly<Record<string, unknown>>[];
  const names = Object.keys(of);
  return (
    names.length === Object.keys(other).length &&
    names.every((name) => holdsSame(of[name], other[name]))
  );
}

// ---------------------------------------------------------------------------------------------
// What stays and what moves
// ---------------------------------------------------------------------------------------------

const placeKey = ({ sheet, name }: { readonly sheet: string; readonly name: string }): string =>
  `${sheet}${name}`;
const statementKey = ({ sheet, list, name, key = '' }: StatementPlace): string =>
  [sheet, list, name, key].join('\n');

/** An expression, with what each name in it stands for. */
type Read = Pick<Said, 'expr' | 'binds'>;

const isVoltage = (q: string | undefined): q is keyof typeof ENDS => Object.hasOwn(ENDS, q ?? '');

/** What a transistor states about its branch. Its size follows from the rest. */
const NOT_A_SIZE: ReadonlySet<string> = new Set(['id', 'vds', 'vsb']);

const isSizeKey = (key: string | undefined): boolean => key === 'W' || key === 'L';

function planOf(
  sheet: LinedSheet,
  base: DesignPoint,
  { moves, gatesStay, ownNames = false }: HoldOptions,
): Plan {
  const all = new Relations(sheet);
  const { tree, nodes, driven, placed } = all;
  const levels = [...tree.levels.values()];
  const open = new Set(all.open.map(({ id }) => id));
  const plan: Plan = {
    still: new Set(),
    moving: new Set(),
    currents: new Set(),
    assumed: new Set(),
    gone: new Set(),
    added: new Map(),
    fixed: new Set(open),
    components: new Set(),
    numbered: new Set(),
    atEnds: [],
    typedReads: typedReads(all),
    inputs: foundInputs(sheet),
    givesInputs: [],
    onInputs: [],
    changes: [],
    hasSizeOfPoint: all.statements.some(
      ({ at, reads }) =>
        at?.list === 'transistors' &&
        isSizeKey(at.key) &&
        [...all.behind(reads)].some((id) => {
          const { kind, name } = partsOf(id);
          return kind !== 'param' && kind !== 'equation' && !isSizeKey(name);
        }),
    ),
    ownNames,
    kept: new Map(),
    designs: new Map(),
  };

  // --- what an expression follows from ---
  const readsResult = (ids: Iterable<string>): boolean =>
    [...all.behind(ids)].some(
      (id) => open.has(id) || !['param', 'equation'].includes(partsOf(id).kind),
    );
  const moving = new Set([...all.ranged, ...(moves === undefined ? [] : [`p:${moves}`])]);
  /** Whether an expression follows from one of some values that move, and is more than its name. */
  const follows = (said: Read, from: ReadonlySet<string> = moving): boolean =>
    !moving.has(all.namedBy(said) ?? '') &&
    [...all.behind(Object.values(said.binds))].some((id) => from.has(id));
  /** Record what a number that stays would follow. */
  const keeps = (key: string, { binds }: Read): void => {
    const by = [...all.behind(Object.values(binds))].filter((id) => moving.has(id));
    const names = new Set([...(plan.kept.get(key) ?? []), ...by.map((id) => partsOf(id).name)]);
    if (names.size) plan.kept.set(key, [...names]);
  };
  /** The values to find that a component reads. */
  const hardware = new Set<string>();
  /** The value of a part of the hardware that is only a name keeps the number that the part has. */
  const fixName = (said: Read): void => {
    const id = all.namedBy(said);
    if (id !== undefined && (readsResult([id]) || follows(said))) plan.fixed.add(id);
  };
  const unitOf = (id: string): string | undefined => {
    const { kind, path, name } = partsOf(id);
    const { params = [], equations = [] } = tree.levels.get(path) ?? {};
    return (kind === 'param' ? params : equations).find((x) => x.name === name)?.unit;
  };
  const isCurrent = (id: string): boolean => unitOf(id) === 'A';
  /** The values that the wiring reads: a component or an imposed voltage. */
  const inWiring = all.behind(
    levels.flatMap((lv) =>
      isLine(lv.at)
        ? []
        : [
            ...(lv.at.elements ?? []).map((e) => String(e.value)),
            ...Object.values((lv.at.levels ?? {}) as Record<string, string>),
          ].flatMap((expr) => [...tree.reads(expr, statedAt(lv).path).ids]),
    ),
  );
  // A mirror follows its reference. So a current keeps its number only where it follows from another value.
  // A plain number that the wiring doesn't read, such as x in I*(1 + x), moves the current itself.
  const targets = new Set(
    [...moving].filter((id) => !isCurrent(id) && (inWiring.has(id) || (unitOf(id) ?? '') !== '')),
  );
  /** Whether a typed current keeps its number. Each current that it follows from then does too, so an
   *  equation such as I_tail/CL reads the current that the circuit has. */
  const keepsCurrent = (said: Read): boolean => {
    if (!follows(said, targets)) return false;
    fixName(said);
    for (const id of all.behind(Object.values(said.binds)))
      if (isCurrent(id) && [...all.behind([id])].some((x) => targets.has(x))) plan.fixed.add(id);
    return true;
  };
  const isBias = takesBias(sheet);
  for (const lv of levels) {
    const { at, path } = lv;
    if (isLine(at)) continue;
    for (const { name, kind, between, value } of at.elements ?? []) {
      const expr = String(value);
      const { ids, binds } = tree.reads(expr, statedAt(lv).path);
      const said = { expr, binds };
      for (const id of all.behind(ids)) hardware.add(id);
      let isKept = readsResult(ids);
      // A load outside the circuit follows a voltage that moves. A bias current from outside does not.
      const isOutside = at.testbench?.includes(name) ?? false;
      const isLoad = path === '' && isOutside && !isBias(between);
      if (kind === 'I') isKept = (!isLoad && keepsCurrent(said)) || isKept;
      else if (follows(said)) isKept = kind !== 'V' && !isOutside;
      if (!isKept) continue;
      plan.components.add(`${path}${name}`);
      keeps(`${path}${name}`, said);
      fixName(said);
    }
  }
  for (const { at, said = [] } of all.statements) {
    if (at?.list !== 'transistors' || NOT_A_SIZE.has(at.key!)) continue;
    // A gm/ID gave the width at the design point, so the width stays where the gm/ID would move.
    const isSize = isSizeKey(at.key);
    if (isSize) said.forEach(fixName);
    keeps(`${at.sheet}${joinProvide(at.name, isSize ? at.key! : 'W')}`, said[said.length - 1]);
  }

  // --- what each statement sets at the design point ---
  const imposed = new Set(flatCircuit(levels).levels.map(({ wire }) => wire));
  const free = [...nodes].filter(
    ([w, { kind }]) =>
      !imposed.has(w) && !all.ofCopies.has(w) && (kind === 'gates' || all.toFind.has(w)),
  );
  for (const [w, node] of free) if (!driven.has(w)) plan.moving.add(placeKey(node));
  const ids = new Map([
    ...free.map(([w, node]) => [placeKey(node), nodeId(w)] as const),
    ...all.open.map(({ id }) => [id.slice(2), id] as const),
  ]);
  /** The unknown that each statement sets. */
  const sets = new Map<string, string>();
  for (const { at, setBy } of countStatements(withFound(sheet, plan)).found) {
    const id = ids.get(
      at.key && at.list === 'blocks' ? `${at.sheet}${at.name}.${at.key}` : placeKey(at),
    );
    if (setBy && id) sets.set(statementKey(setBy), id);
  }
  for (const [, node] of free) plan.moving.add(placeKey(node));

  // --- the requirements ---
  const feedback = sheet.feedback ?? {};
  const isHeld = (w: string): boolean =>
    w === GROUND || imposed.has(w) || Object.hasOwn(feedback, w);
  /** The nodes whose voltages a statement reads, also as the voltages of a transistor. */
  const wiresIn = (reads: ReadonlySet<string>): string[] =>
    [...reads].flatMap((id) => {
      const { kind, path, name } = partsOf(id);
      if (kind === 'node') return [name];
      const level = kind === 'device' && isVoltage(name) ? tree.levels.get(path) : undefined;
      const on = level && placed.get(level);
      return on ? ENDS[name as keyof typeof ENDS].map((end) => on[end]) : [];
    });
  /** Whether a statement is about a transistor whose width the sheet states too. It then says nothing about the width. A
   *  width that is a value to find follows from the statement, as one that the sheet leaves out does. */
  const isBesideWidth = ({ sheet: path, list, name, key = '' }: StatementPlace): boolean => {
    if (list !== 'transistors' || isSizeKey(key) || isVoltage(key)) return false;
    const W = all.statements.find(
      ({ at }) => at?.list === list && at.sheet === path && at.name === name && at.key === 'W',
    );
    return !!W?.said?.every(({ binds }) =>
      [...all.behind(Object.values(binds))].every((id) => !open.has(id)),
    );
  };
  /** Whether what a statement reads can rise and fall again over a gate voltage, as a gm/gds does. A current of a
   *  transistor and the voltage of a node only go one way. */
  const turning = (reads: Iterable<string>): Pick<GivesInput, 'canTurn'> =>
    [...all.behind(reads)].some((id) => {
      const { kind, name } = partsOf(id);
      return (
        kind === 'equation' ||
        (kind === 'device' && !['id', 'W', 'L'].includes(name) && !isVoltage(name))
      );
    })
      ? { canTurn: true }
      : {};
  /** The statement that gave each input its voltage. A gm/ID or a gm gave the width with it. The width stays, so the drain
   *  current of the design point stands in for it. */
  type Gives = Plan['givesInputs'][number] & {
    readonly isOfSize: boolean;
    /** The drain and the source of the transistor whose size it is. */
    readonly wires?: readonly string[];
  };
  const gaveInputs = plan.inputs.flatMap((input): Gives[] => {
    const { sheet: path, name } = foundAs(input);
    const id = input.choice && !input.isRequired ? `p:${path}${name}` : nodeId(input.wire);
    const by = all.statements.find(({ at }) => at && sets.get(statementKey(at)) === id);
    if (!by?.at || isBesideWidth(by.at)) return [];
    const { sheet: from, list, name: line = '', key = '' } = by.at;
    const isOfSize = list === 'transistors' && key !== 'id' && !isVoltage(key);
    if (isOfSize) {
      // A transistor without nodes can state the voltage of an input too, through a choice.
      const on = placed.get(tree.levels.get(`${from}${line}${PATH_SEP}`)!);
      const wires = on && [on.d, on.s];
      return [{ isOfSize, sheet: from, left: joinProvide(line, 'id'), wires }];
    }
    const [right, left = joinProvide(line, key)] = (by.said ?? [])
      .map(({ expr }) => expr)
      .reverse();
    return [{ isOfSize, sheet: from, left, right, ...turning(by.reads) }];
  });
  /** The requirements between currents. They stay while the circuit doesn't give them already. */
  const loose = new Set<string>();
  for (const r of all.statements) {
    const at = r.at as StatementPlace;
    const isRequired = at.list === 'required';
    const id = sets.get(statementKey(at));
    const reads = all.behind(r.reads);
    const isGate = id !== undefined && partsOf(id).kind === 'node';
    if (id !== undefined && !isGate && !hardware.has(id) && reads.has(id)) {
      if (isRequired) plan.fixed.delete(id);
      else if (!isSizeKey(at.key)) {
        plan.fixed.delete(id);
        const line = tree.levels.get(`${at.sheet}${at.name}${PATH_SEP}`)!.line!;
        const said = line.states[at.key!] as Statement;
        const left = joinProvide(at.name, at.key!);
        plan.added.set(at.sheet, { ...plan.added.get(at.sheet), [left]: said.expr });
      }
      continue;
    }
    const gate = isGate ? nodes.get(partsOf(id).name) : undefined;
    if (!isRequired) {
      // A stated drain voltage is a requirement on the nodes of the transistor.
      if (gate && isVoltage(at.key) && at.key !== 'vgs') plan.still.add(placeKey(gate));
      continue;
    }
    const wires = wiresIn(reads);
    if (wires.length && wires.every(isHeld)) {
      for (const w of wires) {
        const moved = Object.hasOwn(feedback, w) ? nodes.get(feedback[w]) : undefined;
        if (moved) plan.moving.add(placeKey(moved));
      }
      continue;
    }
    const isOfCurrents = [...reads].every((x) => {
      const { kind, name } = partsOf(x);
      return kind !== 'device' || ['id', 'W', 'L'].includes(name);
    });
    if (!wires.length && isOfCurrents) {
      loose.add(placeKey(at));
      continue;
    }
    plan.gone.add(placeKey(at));
    if (!wires.length || !gate) continue;
    plan.still.add(placeKey(gate));
    const ranged = (r.said ?? [])
      .map((said) => all.namedBy(said))
      .find((x) => x !== undefined && all.ranged.has(x));
    if (ranged === undefined) continue;
    const [left, right] = (r.said ?? []).map(({ expr }) => expr);
    const param = partsOf(ranged).name;
    plan.atEnds.push({
      param,
      sheet: at.sheet,
      left,
      right,
      gate: { sheet: gate.sheet, name: gate.name },
    });
  }

  // --- the gates that are left ---
  const count = () => countStatements(withSizes(sheet, base, plan).doc);
  let counted = count();
  for (;;) {
    const over = counted.tooMany
      .flatMap(({ statements }) => statements)
      .find((at) => at.list === 'required' && loose.has(placeKey(at)));
    if (!over) break;
    plan.gone.add(placeKey(over));
    loose.delete(placeKey(over));
    counted = count();
  }
  /** Whether the count is nearer to one design with `key` in `to`. Else it isn't added. */
  const adds = (to: Set<string>, key: string): boolean => {
    to.add(key);
    const next = count();
    const isBetter =
      next.choices < counted.choices && next.tooMany.length <= counted.tooMany.length;
    if (isBetter) counted = next;
    else to.delete(key);
    return isBetter;
  };
  const states = ({ line }: Level): boolean => line?.states.id !== undefined;
  const isOnSupply = (lv: Level): boolean => {
    const { s } = placed.get(lv)!;
    return s === GROUND || imposed.has(s);
  };
  for (const { path, line } of placed.keys()) {
    const id = line?.states.id;
    if (!id || readsResult(tree.reads(id.expr, path, false).ids)) plan.assumed.add(path);
  }
  const rank = (lv: Level): number => (states(lv) ? 0 : isOnSupply(lv) ? 1 : 2);
  const byRank = (a: Level, b: Level): number => rank(a) - rank(b);
  const gates = free.map(([w, node]) => ({
    key: placeKey(node),
    isDriven: driven.has(w),
    on: [...placed.keys()].filter((lv) => placed.get(lv)!.g === w).sort(byRank),
  }));
  const last = (g: (typeof gates)[number]): number =>
    (g.isDriven ? 10 : 0) + (g.on.length ? rank(g.on[0]) : 3);
  for (const { key, on } of gates.sort((a, b) => last(a) - last(b))) {
    if (!counted.choices) break;
    if (plan.still.has(key)) continue;
    const keepsOne = !gatesStay && on.some(({ path }) => adds(plan.currents, path));
    if (!keepsOne) adds(plan.still, key);
  }

  // --- the typed currents that keep their number ---
  for (const { at, said = [] } of all.statements) {
    const typed = said[said.length - 1];
    if (at?.list === 'transistors' && at.key === 'id') {
      const path = `${at.sheet}${at.name}${PATH_SEP}`;
      const isStated =
        !tree.levels.get(path)?.line?.nodes || (plan.currents.has(path) && !plan.assumed.has(path));
      if (!isStated || !keepsCurrent(typed)) continue;
      plan.numbered.add(path);
      keeps(`${at.sheet}${joinProvide(at.name, at.key)}`, typed);
    } else if (at?.list === 'required' && loose.has(placeKey(at))) {
      const isTyped = !readsResult(Object.values(typed.binds));
      if (!isTyped || !keepsCurrent(typed)) continue;
      plan.numbered.add(placeKey(at));
      keeps(placeKey(at), typed);
    }
  }

  // --- what gives the inputs their voltages ---
  // What a transistor states beside its width, such as a gm/ID, a gm or a current. It holds on every table.
  const besideWidths = all.statements.flatMap(({ at, reads, said = [] }) => {
    if (!at || !isBesideWidth(at)) return [];
    const [gm, id, own] = ['gm', 'id', at.key!].map((key) => joinProvide(at.name!, key));
    const left = at.key === 'gm_id' ? `${gm}/${id}` : own;
    return [{ sheet: at.sheet, left, right: said[0]?.expr, ...turning(reads) }];
  });
  // What gave an input its voltage is the first. Where a transistor gave it, a required voltage at that transistor comes
  // before what the transistor states, because it holds however the sheet states the size. The gate of a cascode holds
  // V(x), and another transistor sets the current. Another voltage can belong to a transistor with a smaller error.
  const near = new Set(gaveInputs.flatMap(({ wires = [] }) => wires));
  const voltages = all.statements.flatMap(({ at, reads, said = [] }) => {
    const parts = [...reads].map(partsOf);
    const nodes = parts.flatMap(({ kind, name }) => (kind === 'node' ? [name] : []));
    const isOfNodes =
      nodes.length > 0 && parts.every(({ kind }) => kind === 'node' || kind === 'param');
    if (at?.list !== 'required' || !plan.gone.has(placeKey(at)) || !isOfNodes) return [];
    const [left, right] = said.map(({ expr }) => expr);
    return [{ isNear: nodes.some((n) => near.has(n)), sides: { sheet: at.sheet, left, right } }];
  });
  const [currents, others] = [true, false].map((x) =>
    gaveInputs.flatMap(({ isOfSize, wires: _, ...sides }) => (isOfSize === x ? [sides] : [])),
  );
  const [first, then] = [true, false].map((x) =>
    voltages.flatMap(({ isNear, sides }) => (isNear === x ? [sides] : [])),
  );
  plan.givesInputs.push(...others, ...first, ...besideWidths, ...then, ...currents);
  for (const path of plan.currents) {
    const wire = placed.get(tree.levels.get(path)!)!.g;
    if (plan.inputs.some((input) => input.wire === wire)) plan.onInputs.push({ path, wire });
  }
  plan.changes.push(...changesOf(treeOf(sheet), plan));
  return plan;
}

/** The typed values of a design whose change can help at another point, each with the numbers of the design point that
 *  it moves. One that moves a component is not among them. */
function changesOf(tree: SheetTree, plan: Plan): DesignChange[] {
  const { graph } = tree;
  const levels = [...tree.levels.values()];
  const wires = new Set([...plan.still].map(nodeId));
  const isKept = (id: string): boolean => {
    const { kind, path, name } = partsOf(id);
    if (kind !== 'device') return plan.fixed.has(id) || wires.has(id);
    return (
      isSizeKey(name) || (name === 'id' && [plan.numbered, plan.assumed].some((of) => of.has(path)))
    );
  };
  const inComponents = levels.flatMap((lv) =>
    isLine(lv.at)
      ? []
      : (lv.at.elements ?? [])
          .filter(({ name }) => plan.components.has(`${lv.path}${name}`))
          .flatMap(({ value }) => [...tree.reads(String(value), statedAt(lv).path).ids]),
  );
  const change = (id: string, by?: SetsGate): DesignChange[] => {
    const typed = typedBehind(graph, id);
    const moved = movedBy(graph, typed);
    if (inComponents.some((x) => moved.has(x))) return [];
    // A gm or a gm/ID that moves its own current too gives no width by itself.
    if (by && by.quantity !== 'W' && moved.has(`d:${by.part}${PATH_SEP}id`)) return [];
    return [{ id, ...(by ? { by } : {}), typed, moves: [...moved].filter(isKept) }];
  };
  return [
    ...ownVoltages(flatCircuit(levels)).flatMap((wire) => change(nodeId(wire))),
    ...levels.flatMap(({ at, path }) =>
      isLine(at)
        ? widthBy(path.slice(0, -PATH_SEP.length), tree.levels).flatMap((by) =>
            change(`d:${path}${by.quantity}`, by),
          )
        : [],
    ),
  ];
}

// ---------------------------------------------------------------------------------------------
// The lines
// ---------------------------------------------------------------------------------------------

/** The sheet with each of its sheets replaced by what `to` gives for it, from the innermost one out. */
export function mapSheets(
  sheet: LinedSheet,
  to: (sheet: LinedSheet, path: string) => LinedSheet,
  path = '',
): LinedSheet {
  const below = mapMembers(sheet, (m) =>
    isLine(m) || !m.doc ? m : { ...m, doc: mapSheets(m.doc, to, `${path}${m.name}${PATH_SEP}`) },
  );
  return to(below, path);
}

/** The nodes of the sheet at `path` that are in a set of places. */
const nodesAt = (places: ReadonlySet<string>, path: string): string[] =>
  [...places].flatMap((key) => {
    const name = key.slice(path.length);
    return key.startsWith(path) && !name.includes(PATH_SEP) ? [name] : [];
  });

/** The sheet with the voltage of each node in `moving` marked for the tool to find. */
const withFound = (sheet: LinedSheet, { moving }: Pick<Plan, 'moving'>): LinedSheet =>
  mapSheets(sheet, (s, path) => ({
    ...s,
    toFind: [...new Set([...(s.toFind ?? []), ...nodesAt(moving, path)])],
  }));

/** The number of an expression of the sheet at `path`, with the values that a design point reports. */
export function numberAt(base: DesignPoint, path: string, expr: string): number {
  const values = reportAt(base, path)?.values ?? {};
  return evalFinite(expr, values, scalarScope(values), NO_WARN, expr) ?? NaN;
}

/** What a design point reports for a value by its path. */
export const valueAt = (base: DesignPoint, id: string): number => {
  const path = sheetOf(id);
  return reportAt(base, path)?.values?.[id.slice(path.length)] ?? NaN;
};

/** Whether a value is a number of the design point, and none of the file. No name in a file has a `$`. */
export const isNumberName = (name: string): boolean => name.startsWith('$');

/** The name of the number that an expression has at the design point. */
const nameOfNumber = (expr: string): string =>
  `$${expr.replace(/\W/g, (c) => `$${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}`;

/** What each number of a sized design is at its design point, by the id of its value: an expression at a level of the
 *  sheet that was sized. So these numbers can move with the choices of the designer. Where several numbers share a name,
 *  they can't move apart, and it gives this reason (HoldOptions.ownNames). */
export function numbersHeld(
  { params, blocks }: LinedSheet,
  at = '',
): ReadonlyMap<string, Pick<Said, 'expr' | 'at'> | { readonly why: string }> {
  return new Map([
    ...params.flatMap(({ name, numberOf: [expr, ...others] = [] }) => {
      if (expr === undefined) return [];
      const why = `${[expr, ...others].join(' and ')} share one number`;
      return [[`p:${at}${name}`, others.length ? { why } : { expr, at }] as const];
    }),
    ...blocks.flatMap(({ name, doc }) =>
      doc ? [...numbersHeld(doc, `${at}${name}${PATH_SEP}`)] : [],
    ),
  ]);
}

/** The numbers of the design point that the lines of one sheet read, each as a value of that sheet. Another
 *  design of the sheet then has other values and the same expressions. */
class Numbers {
  readonly values: SheetVar[] = [];

  constructor(readonly ownNames: boolean) {}

  /** The name of a number, which `expr` has at the design point. The name is made from `as`. Equal voltages,
   *  currents and components have one name, because two halves of a circuit are equal where they read the same.
   *  A size has its own, so an edit of one length doesn't change what a line reads. */
  name(expr: string, value: number, unit?: string, as = expr): string {
    const own = nameOfNumber(as);
    const known = this.values.find(
      (p) =>
        // The width of a second copy can differ from that of the first one by the rounding of a search.
        (p.name === own && !isApart(p.value, value)) ||
        (!this.ownNames && p.value === value && p.unit === unit && unit !== 'm'),
    );
    if (known) {
      const { numberOf = [] } = known;
      if (!numberOf.includes(expr)) known.numberOf = [...numberOf, expr];
      return known.name;
    }
    const isTaken = this.values.some((p) => p.name === own);
    const name = isTaken ? `${own}$${this.values.length}` : own;
    this.values.push({ name, value, unit, numberOf: [expr] });
    return name;
  }

  said(expr: string, value: number, unit: string): Statement {
    return { expr: this.name(expr, value, unit) };
  }
}

/** Whether each transistor of a sheet and of its blocks states its width and its length. */
const hasTypedSizes = (sheet: LinedSheet): boolean =>
  membersOf(sheet).every((m) =>
    isLine(m)
      ? m.placed !== undefined || (!!m.states.W && !!m.states.L)
      : !m.doc || hasTypedSizes(m.doc),
  );

function withSizes(sheet: LinedSheet, base: DesignPoint, plan: Plan): SizedHardware {
  const assumedSource: string[] = [];
  const unrecorded: string[] = [];
  const gates: SizedFrom['gates'][number][] = [];
  const givesInputs: GivesInput[] = [];
  const kept: KeptNumber[] = [];
  const keep = (sheet: string, name: string, value: number | undefined, unit: string): void => {
    const by = plan.kept.get(`${sheet}${name}`);
    if (!by || value === undefined) return;
    const now = by.map((from) => ({ name: from, value: base.values?.[from] ?? NaN }));
    kept.push({ sheet, name, value, unit, by: now });
  };

  const lineOf = (
    line: TransistorLine,
    sheet: string,
    report: TransistorPoint | undefined,
    numberOf: (expr: string) => number | undefined,
    numbers: Numbers,
  ): TransistorLine => {
    if (!report?.sizing?.ok) return line;
    const { W: width = NaN, L: length = NaN, id: current = NaN } = report.values;
    const path = `${sheet}${line.name}${PATH_SEP}`;
    const keeps = (key: string, value: number | undefined, unit: string): void =>
      keep(sheet, joinProvide(line.name, key), value, unit);
    // A second placement still says which sheet has the first one. It reads the size there, and it has one
    // only where the first one has.
    const at = line.placed === undefined ? undefined : line.states.L?.at;
    const sizeOf = (key: 'W' | 'L', value: number): Statement => ({
      ...numbers.said(joinProvide(line.placed ?? line.name, key), value, 'm'),
      ...(at === undefined ? {} : { at }),
    });
    const size = { W: sizeOf('W', width), L: sizeOf('L', length) };
    const stated = line.states.id;
    const now = plan.numbered.has(path) ? numberOf(stated!.expr) : undefined;
    const typed = now === undefined ? stated : numbers.said(stated!.expr, now, 'A');
    const calculated = (): Statement => numbers.said(joinProvide(line.name, 'id'), current, 'A');
    keeps('W', width, 'm');
    keeps('L', length, 'm');
    keeps('id', now, 'A');
    // The nodes give the voltages of a transistor that has any. Another one keeps those of its line.
    if (!line.nodes) {
      const { W, vds, vsb } = line.states;
      const id = typed ?? calculated();
      if (!W && !typed) assumedSource.push(blockPath(path));
      const states = W ? { ...line.states, ...size } : { vds, vsb, id, ...size };
      return { ...line, states };
    }
    if (!plan.currents.has(path)) return { ...line, states: size };
    const isAssumed = plan.assumed.has(path);
    if (isAssumed) assumedSource.push(blockPath(path));
    return { ...line, states: { ...size, id: isAssumed ? calculated() : typed } };
  };

  const sheetOf = (s: LinedSheet, at: DesignPoint, path: string): LinedSheet => {
    const values = { ...at.values };
    // A second copy of a block reads the values of the first one.
    const stated = s.from === undefined ? values : { ...reportAt(base, s.from)?.values };
    const scope = scalarScope(stated);
    const numberOf = (expr: string): number | undefined =>
      evalFinite(expr, stated, scope, NO_WARN, expr);
    const numbers = new Numbers(plan.ownNames);
    const below = mapMembers(s, (m) => {
      const under = `${path}${m.name}${PATH_SEP}`;
      if (isLine(m)) {
        const report = at.transistors?.find((t) => t.name === m.name);
        return lineOf(m, path, report, numberOf, numbers);
      }
      const report = at.blocks?.find((b) => b.name === m.name);
      if (!m.doc || !report) return m;
      const given = Object.entries(m.params ?? {}).map(([name, expr]) => {
        const value = plan.fixed.has(`p:${under}${name}`) ? report.values?.[name] : undefined;
        const unit = m.doc!.params.find((p) => p.name === name)?.unit;
        const as = joinProvide(m.name, name);
        return [name, value === undefined ? expr : numbers.name(String(expr), value, unit, as)];
      });
      return { ...m, params: Object.fromEntries(given), doc: sheetOf(m.doc, report, under) };
    });
    const elements = s.elements?.map((e) => {
      if (!plan.components.has(`${path}${e.name}`)) return e;
      const [expr, unit] = [String(e.value), ELEMENT_UNITS[e.kind]];
      const value = numberOf(expr);
      keep(path, e.name, value, unit);
      return value === undefined ? e : { ...e, value: numbers.name(expr, value, unit) };
    });
    const params = s.params.map((p): SheetVar => {
      if (!Number.isFinite(values[p.name])) return p;
      if (!plan.fixed.has(`p:${path}${p.name}`))
        return p.open ? { ...p, inDesign: values[p.name] } : p;
      const { open: _open, expr: _expr, ...rest } = p;
      return { ...rest, value: values[p.name] };
    });
    const equations = s.equations.map((e) =>
      plan.fixed.has(`e:${path}${e.name}`) && Number.isFinite(values[e.name])
        ? { ...e, expr: numbers.name(e.name, values[e.name], e.unit) }
        : e,
    );
    const levels = { ...(s.levels as Record<string, string> | undefined) };
    const moving = nodesAt(plan.moving, path);
    for (const w of moving) delete levels[w];
    const still = nodesAt(plan.still, path);
    for (const w of still) {
      const value = values[nodeVoltageName(w)];
      if (Number.isFinite(value)) {
        levels[w] = numbers.name(nodeVoltageName(w), value, 'V');
        gates.push({ sheet: path, name: w, value });
      } else unrecorded.push(`${path}${nodeVoltageName(w)}`);
    }
    const numberedInputs = new Map(
      plan.givesInputs.flatMap(({ sheet, left, right }) =>
        sheet === path && right === undefined
          ? [[left, numbers.name(left, values[left], 'A')] as const]
          : [],
      ),
    );
    for (const { right, ...sides } of plan.givesInputs)
      if (sides.sheet === path)
        givesInputs.push({ ...sides, right: right ?? numberedInputs.get(sides.left)! });
    const required = Object.entries(s.required ?? {}).flatMap(([left, right]) => {
      if (plan.gone.has(`${path}${left}`)) return [];
      const now = plan.numbered.has(`${path}${left}`) ? numberOf(right) : undefined;
      keep(path, left, now, 'A');
      return [[left, now === undefined ? right : numbers.name(right, now, 'A')]];
    });
    return {
      ...below,
      ...(elements ? { elements } : {}),
      params: [...params, ...numbers.values],
      equations,
      levels,
      toFind: [...new Set([...(s.toFind ?? []), ...moving])].filter((w) => !still.includes(w)),
      required: { ...Object.fromEntries(required), ...plan.added.get(path) },
      ...(s.required ? { statedRequired: s.statedRequired ?? s.required } : {}),
    };
  };
  const doc = sheetOf(sheet, base, '');
  const { fixed, components, gone, still, currents } = plan;
  const { atEnds, typedReads, inputs, onInputs, changes } = plan;
  const hasFound =
    plan.hasSizeOfPoint ||
    [fixed, components, gone, still, currents].some((of) => of.size > 0) ||
    !hasTypedSizes(sheet);
  return {
    hasFound,
    doc: {
      ...doc,
      sized: { gates, atEnds, typedReads, kept, inputs, givesInputs, onInputs, changes },
    },
    assumedSource,
    unrecorded,
  };
}

/**
 * A sized design with the ends of its operating range at the numbers that they have at its design point. The
 * range describes the application, such as the input levels and the loads, and it does not move with the
 * process. An end that follows another value of the range, such as VDD - 0.45, stays as it is written and
 * reads that value at each corner of the range.
 */
export function withNominalRange(
  held: SizedHardware,
  { rangeEnds }: { readonly rangeEnds?: readonly Pick<RangeEndReport, 'corner'>[] },
): SizedHardware {
  const axes = held.doc.operatingAxes;
  if (!rangeEnds || !axes) return held;
  const fixed = (param: string, end: 'lo' | 'hi', written: string): string => {
    const seen = rangeEnds.flatMap(({ corner }) =>
      corner.filter((c) => c.param === param && c.end === end),
    );
    const v = seen[0]?.value;
    return v !== undefined && seen.every((c) => c.value === v) ? String(v) : written;
  };
  const operatingAxes = axes.map((a) => ({
    ...a,
    lo: fixed(a.param, 'lo', a.lo),
    hi: fixed(a.param, 'hi', a.hi),
  }));
  const doc: LinedSheet = { ...held.doc, operatingAxes };
  // No line reads the operating range.
  sameStructure(doc, held.doc);
  return { ...held, doc };
}

const AT_ENDS = new WeakMap<LinedSheet, Map<string, LinedSheet>>();

/** A sized design with the values `set`, as an end of its operating range gives them. A required voltage whose
 *  own range that is holds there, and the gate that took it moves. */
export function atRangeEnd(sheet: LinedSheet, set: Readonly<Record<string, number>>): LinedSheet {
  const { sized } = sheet;
  const back = sized?.atEnds.filter(({ param }) => Object.hasOwn(set, param)) ?? [];
  const at = withParams(
    back.length
      ? withRequired(
          sheet,
          back.map(({ gate }) => gate),
          back,
        )
      : sheet,
    set,
  );
  if (!sized) return at;
  const out: LinedSheet = {
    ...at,
    sized: { ...at.sized!, set: Object.keys(set).map((name) => `p:${name}`) },
  };
  sameStructure(out, at);
  return out;
}

/** A statement that gives the inputs their voltages, with an input that it can give one. */
type GivesAgain = GivesInput & { readonly gate: FoundInput };

/** A sized design in which its inputs move again, so that what gave them their voltages at the design point holds. */
export interface InputsMoving {
  readonly sheet: LinedSheet;
  /** Those statements, one for each input that moves. */
  readonly back: readonly GivesAgain[];
}

/** The inputs of a sized design moving again. An input that nothing gives a voltage while the sizes stay keeps its number.
 *  Undefined where every input keeps it. */
export function withInputsMoving(sheet: LinedSheet): InputsMoving | undefined {
  const { inputs = [], givesInputs = [] } = sheet.sized ?? {};
  const held = countStatements(sheet);
  let moved: LinedSheet | undefined;
  const gatesOf = (of: readonly GivesAgain[]): FoundInput[] => of.map(({ gate }) => gate);
  let back: GivesAgain[] = [];
  for (const gate of inputs)
    for (const sides of givesInputs) {
      if (back.some((r) => r.sheet === sides.sheet && r.left === sides.left)) continue;
      const more = [...back, { ...sides, gate }];
      const trial = withRequired(sheet, gatesOf(more), more);
      const count = countStatements(trial);
      if (count.choices > held.choices || count.tooMany.length > held.tooMany.length) continue;
      [moved, back] = [trial, more];
      break;
    }
  if (!moved) return undefined;
  // Without what gave them their voltages, the inputs of the new design don't move once more.
  const out: LinedSheet = { ...moved, sized: { ...moved.sized!, givesInputs: [] } };
  sameStructure(out, moved);
  return { sheet: out, back };
}

/** A sized design with a typed voltage at one of its inputs, and the statement that it can then miss. */
export interface InputTyped {
  readonly misses: RequiredSides;
  readonly at: (volts: number) => LinedSheet;
}

/** The name of that voltage, where the input is no choice. */
const TYPED_INPUT = '$typed';

/** The sized design with a typed voltage at the input `own`, once for each statement of `back` that can have the same value
 *  at two voltages. This statement is left over then, and the other ones hold. */
export function withInputTyped(
  sheet: LinedSheet,
  back: readonly GivesAgain[],
  own: FoundInput,
): InputTyped[] {
  const held = countStatements(sheet);
  const gates = back.map(({ gate }) => gate);
  /** The choice that is the voltage of the node. Where a requirement says so instead, the node has the number. */
  const choice = own.isRequired ? undefined : own.choice;
  const typedAt = (of: LinedSheet, value: number): LinedSheet =>
    mapSheets(of, (s, path) => {
      if (choice) {
        const params = s.params.map((p): SheetVar => {
          const { open: _open, inDesign: _inDesign, ...typed } = p;
          return path + p.name === placeKey(choice) ? { ...typed, value } : p;
        });
        return { ...s, params };
      }
      if (path !== own.sheet) return s;
      return {
        ...s,
        params: [
          ...s.params,
          { name: TYPED_INPUT, value, unit: 'V', numberOf: [nodeVoltageName(own.name)] },
        ],
        levels: { ...(s.levels as Record<string, string>), [own.name]: TYPED_INPUT },
        toFind: s.toFind?.filter((w) => w !== own.name),
      };
    });
  return back.flatMap((misses): InputTyped[] => {
    if (!misses.canTurn) return [];
    const others = back.filter((r) => r !== misses);
    const free = mapSheets(withRequired(sheet, gates, others), (s, path) => {
      if (path !== misses.sheet) return s;
      const { [misses.left]: _, ...required } = s.required ?? {};
      return { ...s, required };
    });
    // The count reads a 0 as less than a number, so it gets another one.
    const first = typedAt(free, 1);
    const count = countStatements(first);
    if (count.choices > held.choices || count.tooMany.length > held.tooMany.length) return [];
    const at = (volts: number): LinedSheet => {
      const out = typedAt(free, volts);
      sameStructure(out, first);
      return out;
    };
    return [{ misses, at }];
  });
}

/** The same sized design where the statements `back` are required again, and not the voltages of the `gates` that follow
 *  from them. */
function withRequired(
  sheet: LinedSheet,
  gates: readonly (NamePlace & Partial<Pick<FoundInput, 'wire' | 'choice' | 'isRequired'>>)[],
  back: readonly RequiredSides[],
): LinedSheet {
  const choices = new Set(gates.flatMap(({ choice }) => (choice ? [placeKey(choice)] : [])));
  const moves = new Set(
    gates.flatMap((gate) => (gate.choice && !gate.isRequired ? [] : [placeKey(gate)])),
  );
  const wires = new Set(gates.map(({ wire }) => wire));
  const free = new Set(sheet.sized!.onInputs.flatMap((x) => (wires.has(x.wire) ? [x.path] : [])));
  const withoutCurrent = (line: TransistorLine): TransistorLine => {
    const { id: _, ...states } = line.states;
    return { ...line, states };
  };
  const holdsAgain = (of: LinedSheet): LinedSheet => ({
    ...mapSheets(of, (level, path) => {
      const s = mapMembers(level, (m) =>
        isLine(m) && free.has(`${path}${m.name}${PATH_SEP}`) ? withoutCurrent(m) : m,
      );
      const gates = nodesAt(moves, path);
      const own = back.filter((r) => r.sheet === path);
      const params = s.params.map((p): SheetVar => {
        return choices.has(path + p.name)
          ? { ...p, value: NaN, open: 'find', inDesign: p.value }
          : p;
      });
      if (!gates.length && !own.length) return { ...s, params };
      const levels = Object.entries((s.levels ?? {}) as Record<string, string>);
      return {
        ...s,
        params,
        levels: Object.fromEntries(levels.filter(([w]) => !gates.includes(w))),
        toFind: [...new Set([...(s.toFind ?? []), ...gates])],
        required: { ...s.required, ...Object.fromEntries(own.map((r) => [r.left, r.right])) },
      };
    }),
    sized: {
      ...of.sized!,
      gates: of.sized!.gates.filter((gate) => !moves.has(placeKey(gate))),
      atEnds: [],
    },
  });
  // The ends of one design share a graph, because they differ only in typed values.
  const origin = structureOrigin(sheet);
  let known = AT_ENDS.get(origin);
  if (!known) AT_ENDS.set(origin, (known = new Map()));
  const said = back.flatMap((r) => [r.sheet, r.left, r.right]);
  const key = [...moves, '', ...choices, '', ...free, '', ...said].join();
  let first = known.get(key);
  if (!first) known.set(key, (first = holdsAgain(origin)));
  if (origin === sheet) return first;
  const out = holdsAgain(sheet);
  sameStructure(out, first);
  return out;
}

/** The numbers in which a sheet differs from another one of the same structure, by the paths of their values. */
export function numbersApart(sheet: LinedSheet, other: LinedSheet, path = ''): Trial {
  const known = new Map(other.params.map((p) => [p.name, p.value]));
  const own = sheet.params.flatMap(({ name, value }) =>
    known.has(name) && !Object.is(known.get(name), value) ? [[`${path}${name}`, value]] : [],
  );
  const below = sheet.blocks.map(({ name, doc }, i) => {
    const there = other.blocks[i]?.doc;
    return doc && there ? numbersApart(doc, there, `${path}${name}${PATH_SEP}`) : {};
  });
  return Object.assign(Object.fromEntries(own), ...below) as Trial;
}

/** What a sized design says about each gate that stays at its voltage of the design point. */
export const idealGateWarnings = ({ sized }: LinedSheet): QAWarning[] =>
  (sized?.gates ?? []).map(({ sheet, name, value }) =>
    prefixBlockPath(sheet.split(PATH_SEP).slice(0, -1), {
      rule: 'sheet-ideal-bias',
      severity: 'warning',
      message:
        `${nodeVoltageName(name)} stays at ${quantityText(value, 'V', 4)}, its value at the design ` +
        `point. A real bias circuit moves it, so the results here are approximate.`,
      location: name,
    }),
  );

/** Whether two numbers differ by more than rounding. */
const isApart = (a: number, b: number): boolean =>
  Math.abs(a - b) > 1e-9 * Math.max(Math.abs(a), Math.abs(b));

/** What a sized design says of each size, current and component that keeps its number at a point where a
 *  value that it follows from has moved. */
export const keptWarnings = (
  { sized }: LinedSheet,
  values: Readonly<Record<string, number>>,
): QAWarning[] =>
  (sized?.kept ?? []).flatMap(({ sheet, name, value, unit, by }) => {
    const moved = by
      .filter((from) => isApart(values[from.name], from.value))
      .map((x) => addressOf(x.name));
    if (!moved.length) return [];
    const last = moved[moved.length - 1];
    const names =
      moved.length > 1 ? `${moved.slice(0, -1).join(', ')} and ${last} move` : `${last} moves`;
    const quantity = withDots(name);
    return [
      prefixBlockPath(sheet.split(PATH_SEP).slice(0, -1), {
        rule: 'sheet-kept-number',
        severity: 'warning',
        message:
          `${quantity} stays at ${quantityText(value, unit)} when ${names}.` +
          (unit === 'A' ? ' To move it, give the current its own operating range.' : ''),
        location: name,
      }),
    ];
  });
