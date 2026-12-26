// A sheet as a part of the sheet that uses it as a block: what stays of it there. Pure; zero DOM.

import { GROUND, isObject } from '../types';
import { listOf } from './entries';
import { FIND, type Expression, type FileSheet } from './form';
import { withReads } from './names';

/** Whether an expression reads the voltages of nodes in `ports` and nothing else. */
function isAtPorts(expr: string, ports: readonly string[]): boolean {
  const inside: boolean[] = [];
  withReads(expr, (name, of) => {
    inside.push(of !== 'node' || !(name === GROUND || ports.includes(name)));
    return name;
  });
  return inside.length > 0 && !inside.includes(true);
}

/**
 * A sheet as a part of the sheet that uses it as a block. The marked parts of its test bench are not
 * there, and neither is an equation or a requirement that reads them. A value that reads them is open,
 * so that the sheet around it can set it. That sheet also states the voltages of the ports, and what
 * holds for the design as a whole. A port keeps the mark `find`, for where that sheet leaves it open. The
 * file may not be checked yet, so a damaged entry counts as one without keys.
 */
export function inParent(file: FileSheet): FileSheet {
  const { feedback: _, goal: __, sigmas: ___, found: ____, ...rest } = file;
  const ports = Array.isArray(rest.ports) ? rest.ports : [];
  const [elements, transistors, blocks] = [
    listOf(file, 'elements'),
    listOf(file, 'transistors'),
    listOf(file, 'blocks'),
  ];
  const parts = [...elements, ...transistors, ...blocks];
  const bench = new Set(parts.filter((part) => part.testbench).map((part) => part.name));
  const stays = (part: { testbench?: boolean }): boolean => !part.testbench;

  let equations = [...listOf(file, 'equations')];
  const named = new Set([...listOf(file, 'params'), ...equations].map(({ name }) => name));
  /** The components of the test bench that an expression reads by their names, such as `RL`. A value or an
   *  equation of the same name comes first. */
  const open = new Set([...bench].filter((name) => !named.has(name)));
  /** The equations that aren't there. Another one can read them. */
  const without = new Set<string>();
  /** Whether each of the expressions says the same without the test bench. */
  const isInside = (...expressions: (Expression | null | undefined)[]): boolean => {
    let isOutside = false;
    for (const e of expressions)
      withReads(String(e ?? ''), (name, of) => {
        isOutside ||=
          of === 'part' ? bench.has(name) : of === 'value' && (without.has(name) || open.has(name));
        return name;
      });
    return !isOutside;
  };
  for (let before = -1; before !== equations.length;) {
    before = equations.length;
    equations = equations.filter((e) => isInside(e.expr) || !without.add(String(e.name)));
  }
  const only = (
    all: Readonly<Record<string, Expression | null>> | undefined,
    isIn: (left: string, value: Expression | null) => boolean,
  ) =>
    Object.fromEntries(
      Object.entries(isObject(all) ? all : {}).filter(
        ([left, value]) => isIn(left, value) && isInside(left, value),
      ),
    );
  return {
    ...rest,
    params: listOf(file, 'params').map((p) => {
      if (isInside(p.value)) return p;
      const { value: _value, ...left } = p;
      return left;
    }),
    imposed: only(rest.imposed, (node, value) => !ports.includes(node) || value === FIND),
    required: only(rest.required, (left) => !isAtPorts(left, ports)),
    equations,
    checks: listOf(file, 'checks').filter((c) => isInside(c.lhs, c.rhs)),
    elements: elements.filter(stays),
    transistors: transistors.filter(stays),
    blocks: blocks.filter(stays),
  } as FileSheet;
}
