// What a value that the tool finds has to meet, in the terms of the circuit (Law): the V_GS of a transistor,
// Kirchhoff's current law at a node, or a line of the sheet file. The reason for a value that was not found
// names it, because the expressions of the calculation have names that no designer wrote. Pure; zero DOM.

import { BASE_QUANTITIES, DERIVED_QUANTITIES } from '../namespace';
import { currentsAt } from './balances';
import { componentId } from './currents';
import { REF, type FlatCircuit } from './flat';
import type { Same } from './halves';
import { isLine, type LinedSheet } from './lines';
import type { Law } from './states';
import { relationsOf, restsOn, type SheetTree } from './structure';
import { GROUND, PATH_SEP, PROVIDE_SEP } from './types';
import type { VoltageStatement } from './voltages';

type LineLaw = Extract<Law, { kind: 'line' }>;

/** That two expressions are equal. The lines have `M1__gm` for what the file writes as `M1.gm`. */
export function lineLaw(left: string, right: string): LineLaw {
  const [x, y] = [left, right].map((side) => side.replaceAll(PROVIDE_SEP, PATH_SEP));
  return { kind: 'line', left: x, right: y };
}

const QUANTITY_OF = { gs: 'vgs', ds: 'vds', bs: 'vsb' } as const;

/** What a statement about a voltage says. */
export function lawOf(s: VoltageStatement): Law {
  const { a, b, sign, gate, through, terminal, sides, expr } = s;
  const [x, y] = [a, b].map((w) => (w === GROUND || w === REF ? '' : w));
  const nodes = sign === 1 ? ([x, y] as const) : ([y, x] as const);
  if (gate) return { kind: 'gate', part: partOf(`d:${gate.path}vgs`), nodes, sign };
  if (through !== undefined) return { kind: 'drop', part: partOf(through), nodes, sign };
  if (sides) return lineLaw(...sides);
  const between = [x, y].flatMap((w) => (w ? [`V(${w})`] : [])).join(' - ');
  const left = terminal ? `${terminal.path}${QUANTITY_OF[terminal.pair]}` : between;
  return lineLaw(left, expr?.src ?? '0');
}

/** The transistor or the component that an unknown belongs to, by its path from the top sheet. */
const partOf = (id: string): string =>
  id.startsWith('d:') ? id.slice(2, id.lastIndexOf(PATH_SEP)) : id.slice(2);

const isOfPart = (id: string): boolean => id.startsWith('d:') || id.startsWith('i:');

/** Gives what a balance of currents says, from the unknowns that it reads and one on its left side (`over`).
 *  In a circuit with two equal halves, `same` has the part that takes the place of another. */
export function balanceLaws(
  flat: FlatCircuit,
  same: ReadonlyMap<string, Same> | undefined,
): (reads: readonly string[], over?: string) => Law {
  const nodes = [...currentsAt(flat)].map(([node, currents]) => {
    const all = currents.map((c) => ({
      id: 'device' in c ? `d:${c.device.at.path}id` : componentId(c.element),
      into: c.into,
    }));
    return {
      node,
      into: new Map(all.map(({ id, into }) => [partOf(same?.get(id)?.id ?? id), into])),
      parts: [...new Set(all.map(({ id }) => partOf(id)))],
    };
  });
  return (reads, over) => {
    const parts = [...new Set(reads.filter(isOfPart).map(partOf))];
    const at = nodes.filter(
      ({ into }) => into.size === parts.length && parts.every((p) => into.has(p)),
    );
    if (at.length !== 1) return { kind: 'currents', parts };
    const [{ node, into, parts: all }] = at;
    const left = over !== undefined && isOfPart(over) ? into.get(partOf(over)) : undefined;
    return { kind: 'currents', parts: all, node, ...(left && { into: left === 1 }) };
  };
}

/** What a value of a sheet file has to meet, by its path. `doc` is the sheet that it is in. */
export function lawIn(tree: SheetTree, doc: LinedSheet, id: string): Law | undefined {
  const law = tree.lawOf(`p:${id}`);
  return law?.kind === 'line' ? withUnit(doc, law) : law;
}

/** The line that a value of a sheet file follows from, for a message that says what to change: the one
 *  line of `required` behind the value, and else what the value itself has to meet. */
export function lawBehind(tree: SheetTree, doc: LinedSheet, id: string): Law | undefined {
  const by = relationsOf(tree.graph).get(`p:${id}`);
  const behind = by ? restsOn(tree.graph, by) : new Set();
  const lines = [...tree.levels.values()].flatMap(({ at, path }) =>
    isLine(at)
      ? []
      : Object.entries(at.required ?? {}).flatMap((sides) => {
          const reads = sides.flatMap((side) => tree.reads(side, path).ids);
          const isBehind = reads.length > 0 && reads.every((x) => behind.has(x));
          return isBehind ? [withUnit(at, lineLaw(...sides))] : [];
        }),
  );
  return lines.length === 1 ? lines[0] : lawIn(tree, doc, id);
}

function withUnit(doc: LinedSheet, law: LineLaw): LineLaw {
  const unit = [law.left, law.right].map((side) => unitOfSum(doc, side)).find(Boolean);
  return unit === undefined ? law : { ...law, unit };
}

/** A name, or the voltage of a node. */
const NAMES = /V\(\w+\)|(?<![\w.])[A-Za-z_][\w.]*/g;
const TERM = String.raw`(?:[\d.]+\*)*N(?:[*/][\d.]+)*`;
const SUM = new RegExp(`^-?${TERM}(?:[-+]${TERM})*$`);

/** The unit of a sum of quantities, each alone or times a number, where all have the same unit. */
function unitOfSum(doc: LinedSheet, side: string): string | undefined {
  const names = side.match(NAMES) ?? [];
  if (!SUM.test(side.replace(NAMES, 'N').replace(/\s/g, ''))) return undefined;
  const units = names.map((name) => {
    if (name.startsWith('V(')) return 'V';
    const key = name.slice(name.lastIndexOf(PATH_SEP) + 1);
    if (key === name) return doc.params.find((p) => p.name === name)?.unit;
    return key === 'W' || key === 'L' ? 'm' : providedUnit(name.replaceAll(PATH_SEP, PROVIDE_SEP));
  });
  return units.every((u) => u === units[0]) ? units[0] : undefined;
}

/** The unit of a side that is a quantity a block provides (`in__id` → the namespace unit of `id`,
 *  A), where the sheet itself names no unit for it. */
export function providedUnit(side: string): string | undefined {
  const n = side.trim();
  const at = n.lastIndexOf(PROVIDE_SEP);
  if (at <= 0) return undefined;
  const key = n.slice(at + PROVIDE_SEP.length);
  const q = [...BASE_QUANTITIES, ...DERIVED_QUANTITIES].find((x) => x.key === key);
  return q && q.unit !== '1' ? q.unit : undefined;
}
