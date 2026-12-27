// A sheet with fixed sizes, as the circuit in which all its voltages are found together (sizedvoltages.ts). The
// netlist gives the transistors, the components and the nodes. The sheet says which voltages stay, which
// values its searches find, and what each search must satisfy.
//
// Every relation of the sheet is written as a form over what can move: what a search finds and what a
// table gives. Only what follows from these forms is used. Pure; zero DOM.

import { currentTermOf, nodeRules, type NodeCurrent } from './balances';
import { Calculation } from './calculate';
import type { Circuit } from './circuit';
import { componentId } from './currents';
import { flatCircuit, type FlatDevice, type FlatElement } from './flat';
import { axesOf, axisDirection, signsOf } from './forms';
import {
  add,
  atomPoly,
  constPoly,
  constantOf,
  factorsOf,
  normalize,
  parseExpr,
  picked,
  rankOf,
  scale,
  type Poly,
} from './linear';
import type { SizedCircuit } from './onepoint';
import { givenBy, readersIn, relationsOf, type StructureRelation } from './graph';
import { partsOf } from './meaning';
import { nodesOn, GROUND } from './types';
import { nodeId } from './voltages';

/** The unknowns that the searches of a circuit find. */
const searchedIn = ({ graph }: Circuit): string[] =>
  graph.relations.filter((r) => r.determines === null).map(givenBy);

/** The unknowns of a sheet as forms over what moves. */
type SheetForms = ReturnType<typeof formsFor>;

function formsFor(circuit: Circuit, free: readonly string[], hasNumbers: boolean) {
  const { graph, levels } = circuit;
  const relations = relationsOf(graph);
  const readers = readersIn(graph);
  const searched = new Set(searchedIn(circuit));
  /** The unknowns that `is` picks, with all that reads them, up to the searched values. */
  const readersOf = (is: (id: string, by?: StructureRelation) => boolean): ReadonlySet<string> => {
    const ids = graph.unknowns.map(({ id }) => id);
    const all = new Set(ids.filter((id) => is(id, relations.get(id))));
    for (const id of all)
      for (const reader of readers.get(id) ?? []) if (!searched.has(reader)) all.add(reader);
    return all;
  };
  const moves = readersOf((id, by) =>
    hasNumbers ? searched.has(id) : !by || by.kind === 'table' || free.includes(id),
  );
  /** What waits for another searched value. */
  const outside = readersOf((id) => searched.has(id) && !free.includes(id));
  const fixed = new Calculation(circuit, { withheld: searched }).run({});
  /** The number of an unknown that nothing moves. */
  const numberOf = (id: string): number | undefined =>
    moves.has(id) ? undefined : fixed.values[fixed.of.order.cell.get(id) ?? -1];

  const forms = new Map<string, Poly>();
  const formOf = (id: string): Poly => {
    let form = forms.get(id);
    if (form) return form;
    const itself = atomPoly(`?${id}`);
    forms.set(id, itself);
    const by = relations.get(id);
    const v = numberOf(id);
    if (v !== undefined) form = constPoly(v);
    // The drain of a transistor connected as a diode is at its gate.
    else if (by?.kind === 'diode') form = formOf(by.reads.find((x) => x !== id) as string);
    else form = by?.expr !== undefined && by.determines === id ? said(by) : itself;
    forms.set(id, form);
    return form;
  };
  /** What an expression says. */
  const said = ({ expr = '', at = '', binds = {}, scalars = {} }: Said): Poly => {
    const node = parseExpr(expr);
    if (!node) return atomPoly(`src(${at}${expr})`);
    const resolve = (name: string): Poly | undefined => {
      if (Object.hasOwn(binds, name)) return formOf(binds[name]);
      const s = Object.hasOwn(scalars, name) ? scalars[name] : { level: at, name };
      const v = levels.get(s.level)?.scalars[s.name];
      return v === undefined ? undefined : constPoly(v);
    };
    // A table holds a voltage with one sign, so the size of such a voltage is a straight line in it. A transistor
    // that conducts both ways can have the other sign too.
    return normalize(node, resolve, (name) => {
      const { kind, path, name: key } = partsOf(binds[name] ?? '');
      const { table, line } = levels.get(path) ?? {};
      const hasOneSign = kind === 'device' && !line?.bothWays;
      return hasOneSign && table ? axisDirection(table, key) : undefined;
    });
  };
  /** The part of a form that moves. */
  const moving = (form: Poly): Poly =>
    picked(form, (m) =>
      factorsOf(m).some((f) => f !== '' && !(f.startsWith('?') && !moves.has(f.slice(1))))
        ? m
        : undefined,
    );
  /** The part of a form that moves, with the sum of the rest as a number. That is NaN where a value in it is
   *  not known. */
  const valued = (form: Poly): Poly => {
    const out = moving(form);
    let rest = 0;
    for (const [m, c] of form) if (!out.has(m)) rest += m === '' ? c : NaN;
    return add(out, constPoly(rest));
  };
  return {
    formOf,
    said,
    moving,
    valued,
    numberOf,
    volt: (w: string): Poly => (w === GROUND ? new Map() : formOf(nodeId(w))),
    relation: (id: string): Poly => said(relations.get(id) as StructureRelation),
    isOut: (id: string): boolean => outside.has(id),
    isOutAt: (w: string): boolean => w !== GROUND && outside.has(nodeId(w)),
  };
}
type Said = Pick<StructureRelation, 'expr' | 'at' | 'binds' | 'scalars'>;

/** A current of the netlist, as the sheet gives it. */
interface Flow {
  readonly form: Poly;
  /** What is zero where the current is the one that the nodes give: Ohm's law, or each voltage that a
   *  table is read at beside the voltage of its nodes. */
  readonly wiring: readonly Poly[];
  /** What must not move: the width of a transistor, or the value of a source. */
  readonly size: Poly;
  /** What a component says by itself, over the names of nodes and currents. */
  readonly own?: Poly;
}

/** The current of each part of a netlist that the sheet gives, by its term (currentTermOf). One that
 *  waits for another searched value is left out. `nodes` has the currents of each node. */
function flowsOf(
  { levels }: Circuit,
  nodes: readonly (readonly NodeCurrent[])[],
  { formOf, volt, isOut, isOutAt }: SheetForms,
  valueOf: (component: FlatElement) => Poly,
): Map<string, Flow> {
  const flows = new Map<string, Flow>();
  const apart = (a: string, b: string): Poly => add(volt(a), volt(b), -1);
  const drain = ({ at, line, on }: FlatDevice): Flow | undefined => {
    const table = levels.get(at.path)?.table;
    const signs = signsOf(line.polarity, axesOf(table));
    const id = (key: string): string => `d:${at.path}${key}`;
    if (!table || typeof signs === 'string' || constantOf(formOf(id('L'))) === undefined)
      return undefined;
    const read = (
      [
        ['vgs', on.g, signs.m],
        ['vds', on.d, signs.m],
        ['vsb', on.b, signs.k],
      ] as const
    ).filter(([key]) => table.grid.axes.some((a) => a.name === key && a.values.length > 1));
    if (isOut(id('id')) || isOutAt(on.s)) return undefined;
    if (read.some(([key, w]) => isOut(id(key)) || isOutAt(w))) return undefined;
    const wiring = read.map(([key, w, sign]) => add(formOf(id(key)), apart(w, on.s), -sign));
    return { form: formOf(id('id')), wiring, size: formOf(id('W')) };
  };
  const component = (c: NodeCurrent & { readonly element: FlatElement }): Flow | undefined => {
    const { element, from, to } = c.element;
    const id = componentId(c.element);
    if (isOut(id) || isOutAt(from) || isOutAt(to)) return undefined;
    const current = atomPoly(currentTermOf(c));
    if (element.kind === 'I')
      return { form: formOf(id), wiring: [], size: formOf(id), own: current };
    const value = valueOf(c.element);
    const across = add(node(from), node(to), -1);
    if (element.kind === 'R') {
      const ohms = constantOf(value);
      if (ohms === undefined) return undefined;
      const wiring = [add(apart(from, to), formOf(id), -ohms)];
      return { form: formOf(id), wiring, size: new Map(), own: add(across, current, -ohms) };
    }
    // The current of a voltage source is what one of its nodes needs.
    const others = nodes.find((list) => list.includes(c))?.filter((other) => other !== c);
    const sum = others && sumOf(others, (term) => flows.get(term)?.form);
    if (!sum) return undefined;
    const wiring = [add(apart(from, to), value, -1)];
    return { form: scale(sum, -c.into), wiring, size: value, own: across };
  };
  const isLast = (c: NodeCurrent): boolean => 'element' in c && c.element.element.kind === 'V';
  for (const c of nodes.flat().sort((a, b) => Number(isLast(a)) - Number(isLast(b)))) {
    const term = currentTermOf(c);
    const flow = flows.get(term) ?? ('device' in c ? drain(c.device) : component(c));
    if (flow) flows.set(term, flow);
  }
  return flows;
}

/** The sum of the currents into a node, or undefined where one of them is not given. */
const sumOf = (
  currents: readonly NodeCurrent[],
  formAt: (term: string) => Poly | undefined,
): Poly | undefined =>
  currents.reduce<Poly | undefined>((sum, c) => {
    const form = formAt(currentTermOf(c));
    return sum && form && add(sum, form, c.into);
  }, new Map());

/** The voltage of a node by its name. */
const node = (w: string): Poly => (w === GROUND ? new Map() : atomPoly(w));

/** A value that follows from the voltage of a node: `times` that voltage, and `plus`. */
export interface FromNode {
  readonly node: string;
  readonly times: number;
  readonly plus: number;
}

/** A sheet with fixed sizes as a circuit. */
interface CircuitOfSheet extends SizedCircuit {
  /** How a searched value follows from the voltage of a node, or undefined where it follows from none. */
  readonly fromNode: (id: string) => FromNode | undefined;
}

/** A sheet as the circuit in which the searched voltages `names` are to be found. What waits for another
 *  searched value is left out. A proof takes no number from a table (`hasNumbers`), because the table can be
 *  off there. A voltage that a table gives is then found with the others, and a width that a table gives is not
 *  known. */
export function circuitOfVoltages(
  circuit: Circuit,
  names: readonly string[],
  hasNumbers: boolean,
): CircuitOfSheet {
  const searched = names.map((name) => `p:${name}`);
  const flat = flatCircuit(circuit.tree.levels.values());
  const sheet = formsFor(circuit, searched, hasNumbers);
  const { formOf, said: saidBy, moving, valued, volt, isOutAt, numberOf } = sheet;
  const valueOf = ({ element, sheet: { statedAt } }: FlatElement): Poly => {
    const [expr, at] = [String(element.value), statedAt.path];
    return saidBy({ expr, at, binds: circuit.tree.reads(expr, at).binds });
  };
  const currentOf = (e: FlatElement): number | undefined => numberOf(componentId(e));
  const rules = nodeRules(flat, currentOf);
  const all = [...rules.values()];
  const flows = flowsOf(
    circuit,
    all.map((r) => r.currents),
    sheet,
    valueOf,
  );

  // What holds: the relations of the searches, the voltages that each table is read at, and the balance of each
  // node.
  const facts = searched.map(sheet.relation);
  for (const { wiring } of flows.values()) facts.push(...wiring);
  for (const { rule, currents } of all)
    if (rule === 'balanced')
      facts.push(sumOf(currents, (term) => flows.get(term)?.form) ?? new Map());
  const changes = facts.map(moving);
  const { rank } = rankOf(changes);
  /** Whether a form has one value wherever all of this holds. */
  const stays = (form: Poly): boolean => {
    const row = moving(form);
    return row.size === 0 || rankOf([...changes, row]).rank === rank;
  };

  // The names of the circuit, each with its form: the voltage of a node, and a current that follows
  // from the voltages of the nodes. `known` has what the circuit says about them by itself.
  const named = new Map<string, Poly>();
  const known: Poly[] = [];
  const loose = new Set<string>();
  for (const [term, { form, wiring, size, own }] of flows) {
    if (![size, ...wiring].every(stays)) continue;
    named.set(term, form);
    if (own) known.push(own);
  }
  for (const c of all.flatMap((r) => r.currents))
    if (!named.has(currentTermOf(c))) loose.add(currentTermOf(c));

  const held = new Set<string>();
  const lines: Poly[] = [];
  const wires = flat.devices.flatMap(({ on }) => nodesOn(on));
  for (const w of new Set([...wires, ...rules.keys()])) {
    if (w === GROUND) continue;
    const { rule, currents = [] } = rules.get(w) ?? {};
    const sum = sumOf(currents, (term) => named.get(term));
    const isBalanced = rule === 'balanced' && !isOutAt(w) && !!sum && stays(sum);
    if (isBalanced) known.push(sumOf(currents, atomPoly) as Poly);
    else loose.add(w);
    const v = numberOf(nodeId(w));
    // A voltage can follow from the currents alone, as in a divider. It has no number before the search, and the
    // balance of its node gives it.
    const isFromCurrents = isBalanced && v === undefined;
    if (!isFromCurrents && (isOutAt(w) || stays(volt(w)))) {
      known.push(node(w));
      if (isBalanced) lines.push(add(node(w), constPoly(v ?? NaN), -1));
      else held.add(w);
    }
    if (!isOutAt(w)) named.set(w, volt(w));
  }
  // What the sheet says besides: the statements about the names that are left when every other value is
  // eliminated.
  const said = [...named].map(([name, form]) => add(atomPoly(name), marked(valued(form)), -1));
  const isHidden = (term: string): boolean => term !== '' && !named.has(term);
  for (const row of eliminate([...said, ...facts.map((f) => marked(valued(f)))], isHidden)) {
    const change = changeOf(row);
    if (rankOf([...known, change]).rank === rankOf(known).rank) continue;
    known.push(change);
    lines.push(row);
  }

  return {
    flat,
    held,
    loose,
    lines,
    currentOf,
    sizedOn: ({ at }) => ({
      table: circuit.levels.get(at.path)?.table,
      L: constantOf(formOf(`d:${at.path}L`)) as number,
      W: constantOf(formOf(`d:${at.path}W`)),
    }),
    ohmsOrVolts: (e) => constantOf(valueOf(e)),
    reach: (w) => {
      const v = w === GROUND ? 0 : numberOf(nodeId(w));
      return v === undefined ? undefined : [v, v];
    },
    fromNode: (id) => {
      for (const [node, form] of named) {
        const k = form.get(`?${id}`);
        if (!k || !(rules.has(node) || wires.includes(node)) || moving(form).size > 1) continue;
        return { node, times: 1 / k, plus: -(valued(form).get('') ?? 0) / k };
      }
      return undefined;
    },
  };
}

/** A form with its terms spelt apart from the names of nodes and currents. */
const marked = (form: Poly): Poly => picked(form, (term) => (term === '' ? '' : `~${term}`));

/** What a form says about a change: everything but its number. */
const changeOf = (form: Poly): Poly => picked(form, (term) => term || undefined);

/** What `rows` say without the terms that `isHidden` picks. */
function eliminate(rows: readonly Poly[], isHidden: (term: string) => boolean): Poly[] {
  let left = rows.filter((row) => row.size);
  for (;;) {
    // The shortest row goes first. Most short rows only give the voltage of a node its name, with a factor of 1.
    // A longer one can have a rest of rounding as a factor, and nothing should be divided by that.
    const [by] = left
      .filter((row) => [...row.keys()].some(isHidden))
      .sort((a, b) => a.size - b.size);
    if (!by) return left;
    const term = [...by.keys()].find(isHidden) as string;
    left = left.flatMap((row) => {
      const c = row.get(term);
      if (row === by) return [];
      if (c === undefined) return [row];
      const next = add(row, by, -c / (by.get(term) as number));
      return next.size ? [next] : [];
    });
  }
}
