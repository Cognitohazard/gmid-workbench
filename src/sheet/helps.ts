// What makes a miss smaller, where a proof shows that no voltage fits a node or that a node lies past its range. Each
// change is one that the designer can make at once: a typed gate voltage, a typed quantity that sets a V_GS, or a typed
// W at a node whose currents do not balance. It is given only where its effect has a known sign at the point that is
// compared. Pure; zero DOM.

import { currentsAt, type NodeCurrent } from './balances';
import type { Pass } from './calculate';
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
  const { law } = at;
  if (law.kind === 'gate') return helpsGate(at, law);
  return law.kind === 'currents' && law.node !== undefined ? helpsBalance(at, law.node) : [];
}

/** For the V_GS of a transistor, between a voltage that the circuit gives it and the one that it needs. A larger W,
 *  gm or gm/ID always needs a smaller V_GS: where a table has several V_GS for one gm/ID, the one nearest strong
 *  inversion is read (orientBias). This holds at one length, because the threshold voltage differs between lengths. */
function helpsGate(
  { pass, lhs, rhs, end, searched }: Closest,
  { part, nodes, sign }: Extract<Law, { nodes: unknown }>,
): Helps[] {
  const { tree } = pass.of.circuit;
  const flat = flatCircuit(tree.levels.values());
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
  const helps = helpsIn(pass, searched);
  const isTyped = ownVoltages(flat).includes(g);
  return [
    // The V_GS is the first voltage of the law less the second one.
    ...(isTyped && helps(nodeId(g), nodeId(g), [...own, ...ends.filter((x) => x !== nodeId(g))])
      ? [{ way: isLow === (nodes[0] === g) ? 'raise' : 'lower', node: g } as const]
      : []),
    ...gateSetBy(pass, part, ends, searched).map((by): Helps => ({
      way: isSmall ? 'raise' : 'lower',
      ...by,
    })),
  ];
}

/** The typed quantity that sets the V_GS of a transistor, where a change of it moves none of `others`. */
function gateSetBy(
  pass: Pass,
  part: string,
  others: readonly string[],
  searched?: string,
): SetsGate[] {
  const path = `${part}${PATH_SEP}`;
  const helps = helpsIn(pass, searched);
  return vgsBy(part, pass.of.circuit.tree).filter((by) => {
    const at = setIn(pass, by);
    // At one length, a gm/ID gives the V_GS by itself. A width or a gm gives it beside a current.
    const beside = [`d:${path}L`, ...(at === 'gm_id' ? [] : [`d:${path}id`])];
    return helps(`d:${path}${by.quantity}`, `d:${path}${at}`, [...others, ...beside]);
  });
}

/** The quantity that such a typed value sets in this run. With fixed sizes, it is always the width. */
const setIn = (pass: Pass, { quantity }: SetsGate): string =>
  isOfFixedSizes(pass) ? 'W' : quantity;

/** For a node at one end of a stack of V_GS: the typed quantities that make the stack smaller. The nodes `ends` are the
 *  other end of the stack, and those that the voltage of the node is compared with. */
export function helpsStack(
  pass: Pass,
  gates: readonly string[],
  ends: readonly string[],
): SetsGate[] {
  const { tree } = pass.of.circuit;
  const setters = gates.map((part) => ({ part, by: vgsBy(part, tree)[0] }));
  const typedAt = (by: SetsGate): string =>
    sameAs(tree.graph, `d:${by.first ?? by.part}${PATH_SEP}${by.quantity}`);
  return setters.flatMap(({ part, by }) => {
    if (!by) return [];
    const setting = setters.flatMap((o) => {
      if (o.part === part) return [];
      // A V_GS that the same typed value sets gets smaller too.
      const isSame = o.by && typedAt(o.by) === typedAt(by);
      const own = isSame ? [] : [o.by ? setIn(pass, o.by) : 'vgs'];
      return ['L', 'id', ...own].map((q) => `d:${o.part}${PATH_SEP}${q}`);
    });
    return gateSetBy(pass, part, [...ends.map(nodeId), ...setting]);
  });
}

/** For Kirchhoff's current law at a node: a wider transistor on the side that carries too little. */
function helpsBalance({ pass, searched }: Closest, node: string): Helps[] {
  const { tree } = pass.of.circuit;
  const currents = currentsOn(pass, node);
  const flows = flowsAt(pass, node);
  if (!flows) return [];
  const missing = flows.reduce((sum, { into }) => sum + into, 0);
  const ids = currents.map(idOf);
  const helps = helpsIn(pass, searched);
  return currents.flatMap((c, k): Helps[] => {
    if (!('device' in c) || flows[k].into * missing >= 0) return [];
    const path = `${c.device.name}${PATH_SEP}`;
    const [by] = isOfFixedSizes(pass)
      ? vgsBy(c.device.name, tree)
      : widthBy(c.device.name, tree.levels).filter(
          ({ quantity }) => quantity === 'W' && growsWithWidth(tree.levels.get(path)),
        );
    const fixed = [
      ...ids.filter((id) => id !== ids[k]),
      ...Object.values(c.device.on).map(nodeId),
      `d:${path}L`,
    ];
    return by && helps(`d:${path}${by.quantity}`, `d:${path}W`, fixed)
      ? [{ way: 'raise', ...by }]
      : [];
  });
}

const currentsOn = (pass: Pass, node: string): readonly NodeCurrent[] =>
  currentsAt(flatCircuit(pass.of.circuit.tree.levels.values())).get(node) ?? [];

/** The current of each part at a node. Undefined where one of them is not known. */
export function flowsAt(pass: Pass, node: string): FlowAt[] | undefined {
  const flows = currentsOn(pass, node).map((c) => ({
    part: 'device' in c ? c.device.name : c.terminal,
    into: c.into * (valueIn(pass, idOf(c)) ?? NaN),
  }));
  return flows.length && flows.every(({ into }) => Number.isFinite(into)) ? flows : undefined;
}

/** What a design with fixed sizes keeps of the one that it comes from. */
const keptBy = ({ of }: Pass): SizedFrom | undefined => {
  const { at } = of.circuit.top;
  return isLine(at) ? undefined : at.sized;
};
const isOfFixedSizes = (pass: Pass): boolean => keptBy(pass) !== undefined;

/** Gives whether the designer can change a value (`id`), and this moves none of `others`. `at` is the unknown that it sets
 *  here. A tie or an equation can make the same typed number give both. With fixed sizes, the change also comes through
 *  each other number of the design point that it moves, and a value that the corner sets can't be changed. */
function helpsIn(
  pass: Pass,
  searched?: string,
): (id: string, at: string, others: readonly string[]) => boolean {
  const { graph } = pass.of.circuit.tree;
  const { changes, set = [] } = keptBy(pass) ?? {};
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
