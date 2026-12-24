// The search for the order of the columns finds the order with the lowest estimate, and it works for a
// circuit of any size.

import { describe, expect, it } from 'vitest';
import { flatOf } from '../sheet/circuit.fixtures';
import { circuitToDraw } from './circuit';
import { CIRCUITS } from './circuits.fixtures';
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
      p: prepare(circuitToDraw(flatOf(parts, ports))),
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
      const flat = flatOf(Object.fromEntries(list), ['vdd', 'n0', 'n40']);
      const p = prepare(circuitToDraw(flat));
      const [best] = ordersOf(p).best(1);
      const names = best.map((c) => p.columns[c].map((i) => p.parts[i].name).sort()[0]);
      expect(names).toEqual(Array.from({ length: 40 }, (_, i) => `M${i}`));
    }
  });

  it('gives each order once', () => {
    const { parts, ports } = CIRCUITS['an LDO with its bias'];
    const orders = ordersOf(prepare(circuitToDraw(flatOf(parts, ports))));
    const first = orders.best(16);
    const given = [...first, ...orders.near(first[0], 8), ...orders.near(first[0], 8)];
    expect(new Set(given.map(String)).size).toBe(given.length);
  });
});
