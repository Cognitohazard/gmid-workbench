// What a value that the tool finds has to meet, in the terms of the circuit (Law): the V_GS of a transistor,
// Kirchhoff's current law at a node, or a line of the sheet file. The reason for a value that was not found
// names it, because the expressions of the calculation have names that no designer wrote. Pure; zero DOM.

import { widthInvariant } from '../derive';
import { nodeRules } from './balances';
import { componentId } from './currents';
import { withReads } from './file/names';
import { flatCircuit, prefixAt, REF, wireAt, type FlatCircuit } from './flat';
import type { Same } from './halves';
import {
  isLine,
  lineSizedFrom,
  statedCurrent,
  type LinedSheet,
  type Member,
  type TransistorLine,
} from './lines';
import type { Law, RelationData } from './states';
import { relationsOf, restsOn, searchedBehind } from './graph';
import { sheetOf, type Level } from './meaning';
import { type SheetTree } from './structure';
import {
  GROUND,
  PATH_SEP,
  PROVIDE_SEP,
  isConstantName,
  isMadeName,
  joinProvide,
  withDots,
} from './types';
import { unitOfRelation } from './units';
import { nodeId, type VoltageStatement } from './voltages';

export type LineLaw = Extract<Law, { kind: 'line' }>;

/** That two expressions of the sheet at `path` are equal. The lines have `M1__gm` for what the file
 *  writes as `M1.gm`. A number of a design keeps its name of the calculation, because its address can be the
 *  other side, as in `M1.id` for a typed current. */
export function lineLaw(left: string, right: string, path: string): LineLaw {
  const [x, y] = [left, right].map((side) => (isMadeName(side) ? side : withDots(side)));
  return { kind: 'line', left: x, right: y, path };
}

/** That a quantity of a transistor is what a line of the sheet at `path` says, by its unknown. A line of the
 *  transistor itself reads the names of the sheet that has the transistor. */
export function quantityLaw(id: string, right: string, path: string): LineLaw {
  const name = id.slice('d:'.length);
  const isOwn = name.startsWith(path) && !name.slice(path.length).includes(PATH_SEP);
  const from = isOwn ? path.slice(0, path.slice(0, -1).lastIndexOf(PATH_SEP) + 1) : path;
  return lineLaw(name.startsWith(from) ? name.slice(from.length) : name, right, from);
}

const QUANTITY_OF = { gs: 'vgs', ds: 'vds', bs: 'vsb' } as const;

/** What a statement about a voltage says. */
export function lawOf(s: VoltageStatement): Law {
  const { a, b, sign, gate, through, terminal, sides, expr, inst } = s;
  const [x, y] = [a, b].map((w) => (w === GROUND || w === REF ? '' : w));
  const nodes = sign === 1 ? ([x, y] as const) : ([y, x] as const);
  if (gate) return { kind: 'gate', part: partOf(`d:${gate.path}vgs`), nodes, sign };
  if (through !== undefined) return { kind: 'drop', part: partOf(through), nodes, sign };
  if (sides) return lineLaw(...sides, inst);
  const [right, at] = [expr?.src ?? '0', expr?.at.path ?? ''];
  if (terminal) return quantityLaw(`d:${terminal.path}${QUANTITY_OF[terminal.pair]}`, right, at);
  const own = (w: string): string => (expr ? namesAt(expr.at).node(w) : w);
  const between = [x, y].flatMap((w) => (w ? [`V(${own(w)})`] : [])).join(' - ');
  return lineLaw(between, right, at);
}

/** The transistor or the component that an unknown belongs to, by its path from the top sheet. */
const partOf = (id: string): string =>
  id.startsWith('d:') ? id.slice(2, id.lastIndexOf(PATH_SEP)) : id.slice(2);

/** Whether an unknown belongs to a transistor or a component. */
const isOfPart = (id: string): boolean => id.startsWith('d:') || id.startsWith('i:');

/** Gives what a balance of currents says, from the unknowns that it reads and one on its left side (`over`).
 *  Only a node whose currents balance can say it, so ground and the nodes that a source holds say nothing. In a
 *  circuit with two equal halves, `same` has the part that takes the place of another. */
export function balanceLaws(
  flat: FlatCircuit,
  same: ReadonlyMap<string, Same> | undefined,
): (reads: readonly string[], over?: string) => Law {
  const balanced = [...nodeRules(flat, () => 1)].filter(([, { rule }]) => rule === 'balanced');
  const nodes = balanced.map(([node, { currents }]) => {
    const all = currents.map((c) => ({
      id: 'device' in c ? `d:${c.device.at.path}id` : componentId(c.element),
      into: c.into,
    }));
    return {
      node,
      into: new Map(all.map(({ id, into }) => [partOf(same?.get(id)?.id ?? id), into])),
      parts: [...new Set(all.map(({ id }) => partOf(id)))],
      sources: new Set(
        currents.flatMap((c) =>
          'element' in c && c.element.element.kind === 'I' ? partOf(componentId(c.element)) : [],
        ),
      ),
    };
  });
  return (reads, over) => {
    const parts = [...new Set(reads.filter(isOfPart).map(partOf))];
    const having = nodes.filter(({ into }) => parts.every((p) => into.has(p)));
    const exact = having.filter(({ into }) => into.size === parts.length);
    // A balance reads the value of a current source, and not its current.
    const readsValue = !reads.every(isOfPart);
    const found =
      exact.length || !readsValue
        ? exact
        : having.filter(({ into, sources }) =>
            [...into.keys()].every((p) => parts.includes(p) || sources.has(p)),
          );
    // Where another part takes the place of one, two nodes can have the same currents.
    const own = found.find((n) => n.parts.every((p) => parts.includes(p)));
    const at = found.length === 1 ? found[0] : own;
    if (!at) return { kind: 'currents', parts };
    const { node, into, parts: all } = at;
    const left = over !== undefined && isOfPart(over) ? into.get(partOf(over)) : undefined;
    return { kind: 'currents', parts: all, node, ...(left && { into: left === 1 }) };
  };
}

/** Gives the names of the circuit as the sheet at a level writes them. The flat circuit and its parts are
 *  named from the sheet at the top. A node that a port of this sheet joins has the name of that port, and
 *  where it joins several, of the one that the transistor `of` is on. */
export function namesAt(level: Level): {
  node(w: string, of?: string): string;
  part(name: string): string;
} {
  const { at, path } = level;
  const ports = isLine(at) || !Array.isArray(at.ports) ? [] : at.ports;
  const own = (name: string, before: string): string =>
    name.startsWith(before) ? name.slice(before.length) : name;
  const part = (name: string): string => own(name, path);
  return {
    node: (w, of) => {
      const joined = ports.filter((p) => wireAt(level, p) === w);
      const line = of === undefined ? undefined : level.kids.get(part(of))?.at;
      const on = Object.values((line && isLine(line) && line.nodes) || {});
      const port = joined.find((p) => on.includes(p)) ?? joined[0];
      return port ?? own(w, prefixAt(level)).replaceAll(PROVIDE_SEP, PATH_SEP);
    },
    part,
  };
}

/** The transistors whose V_GS give the voltage of the node `wire`, one after another from the node `from` to
 *  it. Undefined where other values give it. */
export function gatesTo(
  tree: SheetTree,
  wire: string,
): { readonly from: string; readonly gates: readonly string[] } | undefined {
  const by = relationsOf(tree.graph).get(nodeId(wire));
  const left = new Set(by?.determines ? by.reads.filter((id) => GATE.test(id)).map(partOf) : []);
  const on = flatCircuit(tree.levels.values()).devices.filter(({ name }) => left.has(name));
  const gates: string[] = [];
  let from = wire;
  for (let isOn = true; isOn;) {
    isOn = false;
    for (const {
      name,
      on: { g, s },
    } of on) {
      if (!left.has(name) || (from !== g && from !== s)) continue;
      from = from === g ? s : g;
      gates.unshift(name);
      left.delete(name);
      isOn = true;
    }
  }
  return gates.length && !left.size ? { from, gates } : undefined;
}

/** The unknown of the V_GS of a transistor in a block or in the sheet. */
const GATE = /^d:.*\.vgs$/;

/** A sheet or a transistor with the numbers of this run, and what places it. */
interface Placed {
  readonly at: LinedSheet | TransistorLine;
  readonly parent?: Placed;
  readonly member?: Member;
}

/** The circuit of a run. Sheets that differ only in their numbers share the tree, so a number comes from
 *  `levels` alone. */
interface InRun {
  readonly tree: SheetTree;
  readonly levels: ReadonlyMap<string, Placed>;
}

/** What a value of a sheet file has to meet, by the path of its sheet and its name, in the names of that
 *  sheet. */
export const lawIn = (run: InRun, path: string, name: string): Law | undefined =>
  seenFrom(run, path, lawAt(run, path, name));

function lawAt(run: InRun, path: string, name: string): Law | undefined {
  const { tree } = run;
  const law = tree.lawOf(`p:${path}${name}`);
  const level = tree.levels.get(path);
  if (!law || !level) return undefined;
  if (law.kind === 'line') return asWritten(run, law);
  const { node, part } = namesAt(level);
  if (law.kind === 'currents')
    return {
      ...law,
      parts: law.parts.map(part),
      ...(law.node !== undefined && { node: node(law.node) }),
    };
  const [high, low] = law.nodes.map((w) => (w ? node(w, law.part) : w));
  return { ...law, part: part(law.part), nodes: [high, low] };
}

/** A law in the names of the sheet at `path`. A line of a block below it reads `M1.gm`, which is `b1.M1.gm`
 *  for that sheet. A constant such as `pi` has one name in every sheet. */
function seenFrom({ tree }: InRun, path: string, law: Law | undefined): Law | undefined {
  if (law?.kind !== 'line' || law.path === path || !law.path.startsWith(path)) return law;
  const [from, to] = [tree.levels.get(law.path), tree.levels.get(path)];
  if (!from || !to) return law;
  const { node } = namesAt(to);
  const inSheet = (side: string): string =>
    withReads(side, (name, of) => {
      if (of === 'node') return node(wireAt(from, name));
      const isOwn = [...from.params, ...from.equations].some((v) => v.name === name);
      return of === 'value' && isConstantName(name) && !isOwn
        ? name
        : law.path.slice(path.length) + name;
    });
  return { ...law, left: inSheet(law.left), right: inSheet(law.right), path };
}

/** The line that a value of a sheet file follows from, for a message that says what to change: the one
 *  line of `required` or the one typed current or gm behind the value, and else what the value itself has to
 *  meet. Its names are those of the sheet at `path`. */
export const lawBehind = (run: InRun, path: string, name: string): Law | undefined =>
  seenFrom(run, path, lineBehind(run, path, name));

/** The one target that the searches behind a calculated value meet, as in `Av = 8` for the gm/ID of a transistor whose
 *  gate voltage is found for this gain. Undefined where they meet none or several. */
export function targetBehind(run: InRun, path: string, name: string): Law | undefined {
  const targets = searchedBehind(run.tree.graph, [`p:${path}${name}`]).flatMap((id) => {
    const from = sheetOf(id);
    const law = lawAt(run, from, id.slice(from.length));
    return law?.kind === 'line' ? [law] : [];
  });
  return targets.length === 1 ? seenFrom(run, path, targets[0]) : undefined;
}

function lineBehind(run: InRun, path: string, name: string): Law | undefined {
  const { tree } = run;
  const value = `p:${path}${name}`;
  const by = relationsOf(tree.graph).get(value);
  const behind = by ? restsOn(tree.graph, by) : new Set();
  behind.delete(value);
  const isRead = (id: string): boolean => behind.has(id);
  const own = lawAt(run, path, name);
  if (own?.kind === 'line' && isRequired(run, own) && own.left !== name && own.right !== name)
    return own;
  const isBehind = (sides: readonly string[], from: string): boolean => {
    const reads = sides.flatMap((side) => tree.reads(side, from).ids);
    return reads.length > 0 && reads.every(isRead);
  };
  const lines = [...tree.levels.values()].flatMap(({ at, path, member, parent }): Law[] => {
    if (!isLine(at))
      return Object.entries(at.required ?? {}).flatMap((sides) =>
        isBehind(sides, path) ? [asWritten(run, lineLaw(...sides, path))] : [],
      );
    if (!member) return [];
    const from = parent?.path ?? '';
    const stated = lineSizedFrom(at).filter((q) => q !== 'W' && !widthInvariant(q));
    // Of a current and a gm that are both behind the value, the gm says more. A gm beside a gm/ID is behind what
    // the current is behind.
    const by = stated.reverse().find((q) => {
      const isCurrent = q === 'gm' && statedCurrent(at) !== at.states.id && isRead(`d:${path}id`);
      return isCurrent || isBehind([joinProvide(member.name, q), at.states[q]!.expr], from);
    });
    return by
      ? [asWritten(run, lineLaw(joinProvide(member.name, by), at.states[by]!.expr, from))]
      : [];
  });
  return lines.length === 1 ? lines[0] : own;
}

/** Whether a line is one that its sheet requires, and no equation. */
const isRequired = (run: InRun, { left, right, path }: LineLaw): boolean => {
  const at = run.tree.levels.get(path)?.at;
  return (
    !!at &&
    !isLine(at) &&
    Object.entries(at.required ?? {}).some((sides) => {
      const law = asWritten(run, lineLaw(...sides, path));
      return law.left === left && law.right === right;
    })
  );
};

/** The law with its unit, and with the number that a design gives in place of the name that it has in the
 *  calculation. */
function asWritten({ tree, levels }: InRun, law: LineLaw): LineLaw {
  const doc = tree.levels.get(law.path)?.at;
  if (!doc || isLine(doc)) return law;
  const inLines = (side: string): string =>
    side.replace(NAMES, (name) => name.replaceAll(PATH_SEP, PROVIDE_SEP));
  const unit = unitOfRelation(doc, inLines(law.left), inLines(law.right));
  const [left, right] = [law.left, law.right].map((side) => {
    const value = numberOf(levels.get(law.path), side);
    return value === undefined ? side : String(value);
  });
  return { ...law, left, right, ...(unit === undefined ? {} : { unit }) };
}

/** The number of a design with this name of the calculation. A block has it from the sheet that places it. */
function numberOf(level: Placed | undefined, name: string): number | undefined {
  if (!level || isLine(level.at) || !isMadeName(name)) return undefined;
  const { at, parent, member } = level;
  const given = member && !isLine(member) ? member.params?.[name] : undefined;
  if (given !== undefined) return typeof given === 'number' ? given : numberOf(parent, given);
  const value = at.params.find((p) => p.name === name)?.value;
  return Number.isFinite(value) ? value : undefined;
}

/** A name of a sheet file, such as `M1.gm`. */
const NAMES = /(?<![\w.])[A-Za-z_][\w.]*/g;

/** Whether a relation compares two currents, or two expressions of a line, by their ratio. */
export const isRatio = ({ law, rhs }: Pick<RelationData, 'law' | 'rhs'>): boolean =>
  law?.kind === 'line' ? !!law.isRatio : law?.kind === 'currents' && rhs === '1';
