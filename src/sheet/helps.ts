// What makes a miss smaller, where a proof shows that no voltage fits a node or that a node lies past its range. Each
// change is one that the designer can make at once: a typed gate voltage, a typed quantity that sets a V_GS, or a typed
// W at a node whose currents do not balance. It is given only where its effect has a known sign at the point that is
// compared. Pure; zero DOM.

import { currentsAt, type NodeCurrent } from './balances';
import type { Pass } from './calculate';
import type { Circuit } from './circuit';
import { idOf } from './currents';
import { flatCircuit, ownVoltages, sizedAt } from './flat';
import { movedBy, sameAs, typedBehind } from './graph';
import { isLine, type SizedFrom } from './lines';
import type { Level } from './meaning';
import { valueIn } from './readings';
import { vgsBy, widthBy } from './sources';
import type { FlowAt, Helps } from './proof';
import type { Law } from './states';
import { PATH_SEP, sizedFrom, type SetsGate } from './types';
import { nodeId } from './voltages';

/** Where a search came closest to its law. */
interface Closest {
  readonly pass: Pass;
  /** The circuit with each found length typed, because a change helps at these lengths. */
  readonly circuit: Circuit;
  readonly law: Law;
  readonly lhs: number;
  readonly rhs: number;
  /** The node that ends the range there. */
  readonly end: string | undefined;
  /** The value that was searched. It stands at that end, whatever else moves. */
  readonly searched: string;
}

/** The changes that make the miss of a law smaller. */
export function helpsAt(at: Closest): Helps[] {
  const { law, pass, circuit, searched } = at;
  if (law.kind === 'gate') return helpsGate(at, law);
  const flows = law.kind === 'currents' && law.node !== undefined && flowsAt(pass, law.node);
  return flows ? helpsBalance(circuit, law.node!, flows, searched) : [];
}

/** For the V_GS of a transistor, between a voltage that the circuit gives it and the one that it needs. A larger W,
 *  gm or gm/ID always needs a smaller V_GS: where a table has several V_GS for one gm/ID, the one nearest strong
 *  inversion is read (orientBias). This holds at one length, because the threshold voltage differs between lengths. */
function helpsGate(
  { circuit, lhs, rhs, end, searched }: Closest,
  { part, nodes, sign }: Extract<Law, { nodes: unknown }>,
): Helps[] {
  const flat = flatCircuit(circuit.tree.levels.values());
  const device = flat.devices.find(({ name }) => name === part);
  if (!device) return [];
  const { g } = device.on;
  const path = `${part}${PATH_SEP}`;
  // A p-channel transistor has a negative V_GS.
  const [has, needed] = [sign * lhs, sign * rhs];
  const isLow = has < needed;
  const isSmall = Math.abs(has) < Math.abs(needed);
  const ends = [...nodes, ...(end === undefined ? [] : [end])].map(nodeId);
  const own = ['gm_id', 'id', 'W', 'L'].map((q) => `d:${path}${q}`);
  const helps = helpsIn(circuit, searched);
  const isTyped = ownVoltages(flat).includes(g);
  return [
    // The V_GS is the first voltage of the law less the second one.
    ...(isTyped && helps(nodeId(g), nodeId(g), [...own, ...ends.filter((x) => x !== nodeId(g))])
      ? [{ way: isLow === (nodes[0] === g) ? 'raise' : 'lower', node: g } as const]
      : []),
    ...gateSetBy(circuit, part, ends, searched).map((by): Helps => ({
      way: isSmall ? 'raise' : 'lower',
      ...by,
    })),
  ];
}

/** The typed quantity that sets the V_GS of a transistor, where a change of it moves none of `others`. */
function gateSetBy(
  circuit: Circuit,
  part: string,
  others: readonly string[],
  searched?: string,
): SetsGate[] {
  const path = `${part}${PATH_SEP}`;
  const helps = helpsIn(circuit, searched);
  return vgsBy(part, circuit.tree).filter((by) => {
    const at = setIn(circuit, by);
    return helps(`d:${path}${by.quantity}`, `d:${path}${at}`, [...others, ...besideOf(part, at)]);
  });
}

/** What gives the V_GS of a transistor together with the quantity `at`. At one length, a gm/ID gives it by itself. A
 *  width or a gm gives it beside a current. */
const besideOf = (part: string, at: string): string[] =>
  (at === 'gm_id' ? ['L'] : ['L', 'id']).map((q) => `d:${part}${PATH_SEP}${q}`);

/** The quantity that such a typed value sets in this run. With fixed sizes, it is always the width. */
const setIn = (circuit: Circuit, { quantity }: SetsGate): string =>
  isOfFixedSizes(circuit) ? 'W' : quantity;

/** For a node at one end of a stack of V_GS: the typed quantities that make the stack smaller. The nodes `ends` are the
 *  other end of the stack, and those that the voltage of the node is compared with. */
export function helpsStack(
  circuit: Circuit,
  gates: readonly string[],
  ends: readonly string[],
): SetsGate[] {
  const { tree } = circuit;
  const setters = gates.map((part) => ({ part, by: vgsBy(part, tree)[0] }));
  const typedAt = (by: SetsGate): string =>
    sameAs(tree.graph, `d:${by.first ?? by.part}${PATH_SEP}${by.quantity}`);
  return setters.flatMap(({ part, by }) => {
    if (!by) return [];
    const setting = setters.flatMap((o) => {
      if (o.part === part) return [];
      // A V_GS that the same typed value sets gets smaller too.
      const isSame = o.by && typedAt(o.by) === typedAt(by);
      const own = o.by ? setIn(circuit, o.by) : 'vgs';
      return [...besideOf(o.part, own), ...(isSame ? [] : [`d:${o.part}${PATH_SEP}${own}`])];
    });
    return gateSetBy(circuit, part, [...ends.map(nodeId), ...setting]);
  });
}

/** For Kirchhoff's current law at a node with these currents: a wider transistor on the side that carries too little.
 *  The unknown `searched` stands at the voltage of these currents, whatever else moves. */
export function helpsBalance(
  circuit: Circuit,
  node: string,
  flows: readonly FlowAt[],
  searched: string,
): Helps[] {
  const { tree } = circuit;
  const currents = currentsOn(circuit, node);
  const missing = flows.reduce((sum, { into }) => sum + into, 0);
  const ids = currents.map(idOf);
  const helps = helpsIn(circuit, searched);
  return currents.flatMap((c, k): Helps[] => {
    if (!('device' in c) || flows[k].into * missing >= 0) return [];
    const path = `${c.device.name}${PATH_SEP}`;
    const [by] = isOfFixedSizes(circuit)
      ? vgsBy(c.device.name, tree)
      : widthBy(c.device.name, tree.levels).filter(
          ({ quantity }) => quantity === 'W' && growsWithWidth(tree.levels.get(path)),
        );
    const fixed = [
      ...ids.filter((id) => id !== ids[k]),
      ...Object.values(c.device.on)
        .map(nodeId)
        .filter((id) => id !== searched),
      `d:${path}L`,
    ];
    return by && helps(`d:${path}${by.quantity}`, `d:${path}W`, fixed)
      ? [{ way: 'raise', ...by }]
      : [];
  });
}

const currentsOn = ({ tree }: Circuit, node: string): readonly NodeCurrent[] =>
  currentsAt(flatCircuit(tree.levels.values())).get(node) ?? [];

/** The part that carries a current at a node, by its name for a reader. */
export const partOf = (c: NodeCurrent): string => ('device' in c ? c.device.name : c.terminal);

/** The current of each part at a node. Undefined where one of them is not known. */
export function flowsAt(pass: Pass, node: string): FlowAt[] | undefined {
  const flows = currentsOn(pass.of.circuit, node).map((c) => ({
    part: partOf(c),
    into: c.into * (valueIn(pass, idOf(c)) ?? NaN),
  }));
  return flows.length && flows.every(({ into }) => Number.isFinite(into)) ? flows : undefined;
}

/** What a design with fixed sizes keeps of the one that it comes from. */
const keptBy = ({ top: { at } }: Circuit): SizedFrom | undefined =>
  isLine(at) ? undefined : at.sized;
const isOfFixedSizes = (circuit: Circuit): boolean => keptBy(circuit) !== undefined;

/** Gives whether the designer can change a value (`id`), and this moves none of `others`. `at` is the unknown that it sets
 *  here. A tie or an equation can make the same typed number give both. With fixed sizes, the change also comes through
 *  each other number of the design point that it moves, and a value that the corner sets can't be changed. */
function helpsIn(
  circuit: Circuit,
  searched?: string,
): (id: string, at: string, others: readonly string[]) => boolean {
  const { graph } = circuit.tree;
  const { changes, set = [] } = keptBy(circuit) ?? {};
  const isSearched = (x: string): boolean => x === searched;
  return (id, at, others) => {
    const change = changes?.find((c) => c.id === id);
    if (changes && (!change || change.typed.some((x) => set.includes(x)))) return false;
    const from = [at, ...typedBehind(graph, at, isSearched), ...(change?.moves ?? [])];
    const moved = movedBy(graph, from, isSearched);
    return !others.some((x) => moved.has(x));
  };
}

/** Whether the current of a transistor grows with its typed W. Beside another quantity, such as a gm, a wider transistor
 *  can carry less. */
function growsWithWidth(lv: Level | undefined): boolean {
  const line = lv && sizedAt(lv).at;
  if (!line || !isLine(line)) return false;
  return sizedFrom(Object.keys(line.states)).every((q) => ['W', 'gm_id', 'vgs'].includes(q));
}
