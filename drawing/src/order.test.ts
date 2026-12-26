// The search for the order of the columns finds the order with the lowest estimate, and it works for a
// circuit of any size.

import { describe, expect, it } from 'vitest';
import { circuitToDraw } from './circuit';
import { CIRCUITS, circuitOf } from './circuits.fixtures';
import { estimate, ordersOf, prepare, type Order } from './order';

const permutations = (xs: Order): Order[] =>
  xs.length
    ? xs.flatMap((x) => permutations(xs.filter((o) => o !== x)).map((rest) => [x, ...rest]))
    : [[]];

/** A chain of common-source stages with resistor loads, each one a column. */
const chain = (stages: number): Record<string, string> =>
  Object.fromEntries(
    Array.from({ length: stages }, (_, i) => [
      [`M${i}`, `n n${i + 1} n${i} gnd gnd`],
      [`R${i}`, `R vdd n${i + 1}`],
    ]).flat(),
  );

describe('the order of the columns', () => {
  const small = Object.entries(CIRCUITS)
    .map(([name, { parts, ports }]) => ({
      name,
      p: prepare(circuitToDraw(circuitOf(parts, ports)), true),
    }))
    .filter(({ p }) => p.free < 8);

  it.each(small)('has the lowest estimate of all orders of $name', ({ p }) => {
    const all = permutations(Array.from({ length: p.free }, (_, i) => i));
    const [best] = ordersOf(p).best(1);
    expect(estimate(p, best)).toBe(Math.min(...all.map((o) => estimate(p, o))));
  });

  it('follows the signal through a chain of 40 stages, wherever each stage is in the list', () => {
    const parts = Object.entries(chain(40));
    const mixed = parts.map((_, i) => parts[(i * 37) % parts.length]);
    for (const list of [parts, mixed]) {
      const flat = circuitOf(Object.fromEntries(list), ['vdd', 'n0', 'n40']);
      const p = prepare(circuitToDraw(flat), true);
      const [best] = ordersOf(p).best(1);
      const names = best.map((c) => p.columns[c].map((i) => p.parts[i].name).sort()[0]);
      expect(names).toEqual(Array.from({ length: 40 }, (_, i) => `M${i}`));
    }
  });

  it('puts each stage of a differential amplifier around an axis of its own', () => {
    const stage = (i: number, [a, b]: string[]): Record<string, string> => ({
      [`A${i}`]: `n x${i} ${a} t${i} gnd`,
      [`B${i}`]: `n y${i} ${b} t${i} gnd`,
      [`T${i}`]: `n t${i} vb gnd gnd`,
      [`PA${i}`]: `p x${i} vbp vdd vdd`,
      [`PB${i}`]: `p y${i} vbp vdd vdd`,
    });
    const parts = {
      ...stage(1, ['a', 'b']),
      ...stage(2, ['x1', 'y1']),
      // Four switches lead to the third stage, and two capacitors to the fourth one.
      S1: 'n p phi x2 gnd',
      S2: 'n q phi y2 gnd',
      S3: 'n p phib y2 gnd',
      S4: 'n q phib x2 gnd',
      ...stage(3, ['p', 'q']),
      C1: 'C x3 u',
      C2: 'C y3 v',
      R1: 'R u vcm',
      R2: 'R v vcm',
      ...stage(4, ['u', 'v']),
    };
    const ports = ['vdd', 'vb', 'vbp', 'a', 'b', 'phi', 'phib', 'vcm', 'x4', 'y4'];
    const p = prepare(circuitToDraw(circuitOf(parts, ports)), true);
    const nameOf = (c: number): string[] => p.columns[c].map((i) => p.parts[i].name);
    const groups = p.matched.map((group) =>
      group.flatMap(({ columns }) => columns.flatMap(nameOf)),
    );
    const inputs = groups.map((names) => names.filter((n) => /^[AB]/.test(n)).sort());
    expect(inputs.filter((names) => names.length > 1).sort()).toEqual([
      ['A1', 'B1'],
      ['A2', 'B2'],
      ['A3', 'B3'],
      ['A4', 'B4'],
    ]);
    const [best] = ordersOf(p).best(1);
    const order = best.flatMap(nameOf).filter((n) => /^[AB]/.test(n));
    expect(order.map((n) => n[1]).join('')).toBe('11223344');
  });

  it('gives each order once', () => {
    const { parts, ports } = CIRCUITS['an LDO with its bias'];
    const orders = ordersOf(prepare(circuitToDraw(circuitOf(parts, ports)), true));
    const first = orders.best(16);
    const given = [...first, ...orders.near(first[0], 8), ...orders.near(first[0], 8)];
    expect(new Set(given.map(String)).size).toBe(given.length);
  });
});
