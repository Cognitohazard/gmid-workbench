// The lines of an old sheet as a sheet file says them. The converter asks the calculation about the
// circuit and the statements of an old sheet, and the calculation reads the lines of a file. Pure; zero
// DOM.

import {
  isSelector,
  membersOf,
  placementsOf,
  solvedRelation,
  type LinedSheet,
  type LinedVar,
  type Statement,
  type TransistorLine,
} from '../lines';
import { ENDS } from '../relations';
import { DEVICE_NAMES, joinProvide } from '../types';
import { withNames, withSizes } from './names';
import { freeName } from './typed';

export interface OldLines {
  readonly lines: LinedSheet;
  /** What the sheet sets for each value in the small sheet of a transistor, by the name that it reads the
   *  value by, such as `M1__V_ds`. A transistor of a file has no values of its own. */
  readonly inside: ReadonlyMap<string, string>;
  /** The value that the old sheet searches for with each of the requirements, by the left side of it. */
  readonly searched: ReadonlyMap<string, string>;
}

/** Whether a quantity of a sized transistor can change with the conditions. Its length and its width stay. */
export const isBias = (quantity: string): boolean =>
  DEVICE_NAMES.has(quantity) && !['L', 'W'].includes(withSizes(quantity));

/** The values in the small sheets of the transistors (OldLines.inside). A bias quantity is not one of
 *  them, because the transistor of a file has it. */
function valuesInside({ transistors }: LinedSheet): Map<string, string> {
  const all = new Map<string, string>();
  for (const { name, block, states } of transistors) {
    const { params = {}, doc } = block ?? {};
    for (const p of doc?.params ?? []) {
      // A size that the transistor states in another way is a quantity of it.
      const isSize = DEVICE_NAMES.has(p.name) && states[p.name]?.written.trim() !== p.name;
      if (!isBias(p.name) && !isSize)
        all.set(
          joinProvide(name, p.name),
          String(Object.hasOwn(params, p.name) ? params[p.name] : p.value),
        );
    }
  }
  /** The value without a name of another small sheet, or undefined for one that reads itself. */
  const said = (name: string, by: readonly string[] = []): string | undefined => {
    if (by.includes(name)) return undefined;
    let isWhole = true;
    const expr = withNames(all.get(name)!, (read) => {
      if (!all.has(read)) return read;
      const other = said(read, [...by, name]);
      isWhole &&= other !== undefined;
      return other ?? read;
    });
    return isWhole ? expr : undefined;
  };
  return new Map(
    [...all.keys()].flatMap((name): [string, string][] => {
      const expr = said(name);
      return expr === undefined ? [] : [[name, expr]];
    }),
  );
}

/** `required` with one statement more. A second one on the same expression stands under it in brackets,
 *  which this returns. */
export function addRequired<T>(required: Map<string, T>, left: string, right: T): string {
  let key = left;
  while (required.has(key)) key = `(${key})`;
  required.set(key, right);
  return key;
}

/** The lines of an old sheet as a file says them: a value that it searches for is one to find, and its
 *  relation is a requirement. Each placement of a transistor has a line. The sheet's own transistor keeps
 *  its empty name, because the old expressions read its quantities without one. */
export function asFileLines(sheet: LinedSheet): OldLines {
  const inside = valuesInside(sheet);
  // The table gives the sign of a voltage in a file, and the sheet types the size.
  const signs = new Set(sheet.params.flatMap((p) => (isSelector(sheet, p) ? [p.name] : [])));
  const read = (expr: string): string =>
    withNames(expr, (name) => (signs.has(name) ? '1' : (inside.get(name) ?? name)));
  const required = new Map<string, string>();
  const searched = new Map<string, string>();
  const params = sheet.params.map((p): LinedVar => {
    const said = solvedRelation(p);
    const { solveFor: _, designConstraint: __, hold: ___, ...rest } = p;
    if (!said) return rest;
    searched.set(addRequired(required, read(said.lhs), read(said.rhs)), p.name);
    // A value to find is a choice in a file.
    return { ...rest, role: 'choice', open: 'find' };
  });
  const { nodes } = sheet;
  const taken = new Set(
    [
      ...[...sheet.params, ...sheet.equations],
      ...[...membersOf(sheet), ...(sheet.elements ?? [])],
    ].map((x) => x.name),
  );
  const [own] = (nodes === 'none' ? undefined : placementsOf(nodes)) ?? [];
  const { levels, elements } = sheet;
  const lines: LinedSheet = {
    ...sheet,
    fromFile: true,
    params,
    equations: sheet.equations.map((e) => ({ ...e, expr: read(e.expr) })),
    ...(levels
      ? { levels: Object.fromEntries(Object.entries(levels).map(([w, v]) => [w, read(v)])) }
      : {}),
    ...(elements
      ? {
          elements: elements.map((e) => ({
            ...e,
            value: typeof e.value === 'string' ? read(e.value) : e.value,
          })),
        }
      : {}),
    ...(own ? { nodes: own } : {}),
    ...(required.size ? { required: Object.fromEntries(required) } : {}),
    transistors: sheet.transistors.flatMap((t) =>
      placedLines(t, t.name ? t.nodes : nodes, taken, read),
    ),
  };
  return { lines, inside, searched };
}

/** A line for each placement of a transistor. The second ones have its sizes. */
function placedLines(
  { block: _, params: __, ...line }: TransistorLine,
  nodes: LinedSheet['nodes'],
  taken: Set<string>,
  read: (expr: string) => string,
): TransistorLine[] {
  const states = Object.fromEntries(
    Object.entries(line.states).flatMap(([q, s]): [string, Statement][] => {
      if (!s) return [];
      const expr = read(s.expr);
      return [[q, { ...s, expr, written: expr }]];
    }),
  );
  /** What a second placement has of the first one. */
  const same = (q: string): [string, Statement] => {
    const expr = line.name ? joinProvide(line.name, q) : q;
    return [q, { expr, written: expr }];
  };
  // The old sheet has one operating point for every placement.
  const voltages = Object.entries(states).filter(([q]) => q in ENDS);
  const statesAgain = Object.fromEntries([same('vgs'), ...voltages, same('L'), same('W')]);
  const first: TransistorLine = { ...line, states, entries: [] };
  const [on, ...others] = (nodes === 'none' ? undefined : placementsOf(nodes)) ?? [];
  if (!on) return [first];
  return [
    line.name ? { ...first, nodes: on } : first,
    ...others.map((at): TransistorLine => {
      const name = freeName(line.name || 'M', taken);
      taken.add(name);
      return { ...first, name, placed: line.name, states: statesAgain, nodes: at };
    }),
  ];
}
