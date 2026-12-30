// The voltages that something outside a circuit can give to one of its inputs. Kirchhoff's current law holds a
// node between its neighbours only where a current flows into it. No current flows into a gate, and a source holds
// a node past every other one, so the circuit itself limits neither. Their limit is what the designer states: the
// range that is typed for the input, or else the supplies that the sheet names. Pure; zero DOM.

import { nodeOfName, nodeVoltageName } from '../expr';
import { asStated, type Circuit } from './circuit';
import { flatCircuit, type FlatCircuit } from './flat';
import { isLine, type FoundInput, type LinedSheet, type NamePlace } from './lines';
import { partsOf } from './meaning';
import { relationsIn, type Relations, type Said } from './relations';
import { GROUND, structureOrigin, type InputVoltage, type LimitEnd } from './types';
import { nodeId } from './voltages';

/** An input at an end of its limit. */
export interface InputEnd {
  readonly path: readonly string[];
  readonly name: string;
  readonly value: number;
  readonly end: 'min' | 'max';
}

/** The relations of the sheet that a sheet has its structure from. The numbers in them can be others. */
const structureOf = (sheet: LinedSheet): Relations => relationsIn(structureOrigin(asStated(sheet)));

const INPUTS = new WeakMap<Relations, readonly FoundInput[]>();
const TYPED = new WeakMap<Relations, readonly string[]>();

/** The inputs of a circuit whose voltages the tool finds. A sized design has those of the design that it comes
 *  from, because its gates stay at the numbers that were found there. */
export function foundInputs(sheet: LinedSheet): readonly FoundInput[] {
  if (sheet.sized) return sheet.sized.inputs;
  const all = structureOf(sheet);
  let known = INPUTS.get(all);
  if (!known) INPUTS.set(all, (known = inputsIn(all)));
  return known;
}

/** Whether a value of a circuit follows from one that the tool finds, or from the circuit. */
function foundIn(all: Relations): (ids: Iterable<string>) => boolean {
  const open = new Set(all.open.map(({ id }) => id));
  return (ids) =>
    [...all.behind(ids)].some(
      (id) => open.has(id) || !['param', 'equation'].includes(partsOf(id).kind),
    );
}

function inputsIn(all: Relations): readonly FoundInput[] {
  const { supplies, levels } = flatCircuit(all.tree.levels.values());
  const typed = new Map(levels.map((level) => [level.wire, level]));
  const required = voltagesRequired(all);
  const isFound = foundIn(all);
  return [...all.nodes].flatMap(([wire, { kind, sheet, name }]): FoundInput[] => {
    if (wire === GROUND || supplies?.has(wire)) return [];
    const input = { wire, sheet, name };
    const level = typed.get(wire);
    const byChoice = (by: string | undefined): FoundInput => {
      if (by === undefined) return input;
      const { path, name: param } = partsOf(by);
      return { ...input, choice: { sheet: path, name: param } };
    };
    if (!level) {
      if (kind !== 'gates' && !(kind === 'fed' && all.toFind.has(wire))) return [];
      const sides = required.flatMap(([id, right]) => (id === nodeId(wire) ? [right] : []));
      // A voltage that the design types is no found one, also where the sheet does not list the node.
      if (sides.some(({ binds }) => !isFound(Object.values(binds)))) return [];
      const [by] = sides.flatMap((right) => all.openBy(right) ?? []);
      return [by === undefined ? input : { ...byChoice(by), isRequired: true }];
    }
    const { ids, binds } = all.tree.reads(level.expr, level.sheet.statedAt.path);
    return isFound(ids) ? [byChoice(all.openBy({ expr: level.expr, binds }))] : [];
  });
}

/** Each requirement on one node voltage: the voltage, and what it has to be. The sheet can write the two either way
 *  round. */
const voltagesRequired = ({ statements }: Relations): (readonly [string, Said])[] =>
  statements.flatMap(({ at, said: [left, right] = [] }) => {
    if (at?.list !== 'required' || !left || !right) return [];
    return [[left, right] as const, [right, left] as const].flatMap(([one, other]) => {
      if (nodeOfName(one.expr.trim()) === undefined) return [];
      const [id] = Object.values(one.binds);
      return id ? [[id, other] as const] : [];
    });
  });

/** The nodes whose voltages the designer types, with ground: on a source, as a requirement, or across a voltage source
 *  from such a node. */
export function typedNodes(sheet: LinedSheet): readonly string[] {
  const all = structureOf(sheet);
  let known = TYPED.get(all);
  if (!known) TYPED.set(all, (known = typedIn(all)));
  return known;
}

function typedIn(all: Relations): readonly string[] {
  const { levels, elements } = flatCircuit(all.tree.levels.values());
  const isFound = foundIn(all);
  const typed = new Set([GROUND]);
  for (const { wire, expr, sheet } of levels)
    if (!isFound(all.tree.reads(expr, sheet.statedAt.path).ids)) typed.add(wire);
  for (const [id, right] of voltagesRequired(all))
    if (!isFound(Object.values(right.binds))) typed.add(id.slice(nodeId('').length));
  const across = elements.filter(({ element, sheet: { statedAt } }) => {
    const { ids } = all.tree.reads(String(element.value), statedAt.path);
    return element.kind === 'V' && !isFound(ids);
  });
  // Each round follows the sources one further.
  for (const _ of across)
    for (const { from, to } of across)
      if (typed.has(from) || typed.has(to)) typed.add(from).add(to);
  return [...typed];
}

/** The value that a result gives for an input: its choice, or else the voltage of its node. */
export const foundAs = ({ sheet, name, choice }: FoundInput): NamePlace =>
  choice ?? { sheet, name: nodeVoltageName(name) };

/** Between which voltages an input has to be, each end with the wire that gives it. */
export type VoltageLimit = InputVoltage['limit'];

/** From the lowest to the highest of ground and the supplies that the sheets name. Nothing without a supply, and
 *  nothing while one of them has no voltage yet, because it can be either end. */
export function supplyLimit(
  { supplies }: Pick<FlatCircuit, 'supplies'>,
  voltageOf: (wire: string) => number | undefined,
): VoltageLimit {
  if (!supplies?.size) return {};
  const ends: LimitEnd[] = [];
  for (const supply of [GROUND, ...supplies]) {
    const volts = supply === GROUND ? 0 : voltageOf(supply);
    if (volts === undefined || !Number.isFinite(volts)) return {};
    ends.push({ volts, supply });
  }
  ends.sort((a, b) => a.volts - b.volts);
  return { min: ends[0], max: ends.at(-1)! };
}

/** The limit of an input: each end that the designer types for it, and else that of the supplies. */
export const limitWith = (
  { min, max }: { readonly min?: number; readonly max?: number },
  supply: VoltageLimit,
): VoltageLimit => ({
  ...supply,
  ...(min === undefined ? {} : { min: { volts: min } }),
  ...(max === undefined ? {} : { max: { volts: max } }),
});

/** Each input that is to be found, with its limit where the supplies have these voltages. */
export function inputLimits(
  { top, tree, levels }: Circuit,
  voltageOf: (wire: string) => number | undefined,
): { readonly input: FoundInput; readonly limit: VoltageLimit }[] {
  if (isLine(top.at)) return [];
  const supply = supplyLimit(flatCircuit(tree.levels.values()), voltageOf);
  const rangeOf = ({ sheet, name }: NamePlace) =>
    levels.get(sheet)?.place.params.find((p) => p.name === name)?.range;
  return foundInputs(top.at).map((input) => ({
    input,
    limit: limitWith((input.choice && rangeOf(input.choice)) ?? {}, supply),
  }));
}
