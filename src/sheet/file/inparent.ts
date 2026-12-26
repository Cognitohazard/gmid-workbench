// A sheet as a part of the sheet that uses it as a block: what stays of it there. Pure; zero DOM.

import { GROUND } from '../types';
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
 * holds for the design as a whole. A port keeps the mark `find`, for where that sheet leaves it open.
 */
export function inParent(file: FileSheet): FileSheet {
  const { feedback: _, goal: __, sigmas: ___, found: ____, ...rest } = file;
  const { ports = [], imposed = {}, required = {}, elements, transistors, blocks } = rest;
  const parts = [...(elements ?? []), ...(transistors ?? []), ...(blocks ?? [])];
  const bench = new Set(parts.filter((part) => part.testbench).map((part) => part.name));
  const stays = (part: { testbench?: boolean }): boolean => !part.testbench;

  let equations = rest.equations ?? [];
  /** The equations that aren't there. Another one can read them. */
  const without = new Set<string>();
  /** Whether each of the expressions says the same without the test bench. */
  const isInside = (...expressions: (Expression | null | undefined)[]): boolean => {
    let isOutside = false;
    for (const e of expressions)
      withReads(String(e ?? ''), (name, of) => {
        isOutside ||= of === 'part' ? bench.has(name) : of === 'value' && without.has(name);
        return name;
      });
    return !isOutside;
  };
  for (let before = -1; before !== equations.length;) {
    before = equations.length;
    equations = equations.filter((e) => isInside(e.expr) || !without.add(e.name));
  }
  const only = (
    all: Readonly<Record<string, Expression | null>>,
    isIn: (left: string) => boolean,
  ) =>
    Object.fromEntries(
      Object.entries(all).filter(([left, value]) => isIn(left) && isInside(left, value)),
    );
  return {
    ...rest,
    params: rest.params?.map((p) => {
      if (isInside(p.value)) return p;
      const { value: _value, ...open } = p;
      return open;
    }),
    imposed: only(imposed, (node) => !ports.includes(node) || imposed[node] === FIND),
    required: only(required, (left) => !isAtPorts(left, ports)),
    equations,
    checks: rest.checks?.filter((c) => isInside(c.lhs, c.rhs)),
    elements: elements?.filter(stays) ?? [],
    transistors: transistors?.filter(stays) ?? [],
    blocks: blocks?.filter(stays) ?? [],
  };
}
