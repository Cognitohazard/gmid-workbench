// Kirchhoff's current law as rows over the currents of the parts, and what the rows give. The expected
// sums are worked by hand.

import { describe, expect, it } from 'vitest';
import { createEngine } from '../expr';
import { flatOf } from './circuit.fixtures';
import { FlowSystem, currentLaws, type Row } from './currents';

const plain = (row: ReadonlyMap<string, number>) =>
  Object.fromEntries([...row].sort(([x], [y]) => (x < y ? -1 : 1)));

/** What the rows of a circuit give from the currents `known`. */
const given = (parts: Record<string, string>, known: readonly string[], ports: string[] = []) =>
  Object.fromEntries(
    [
      ...new FlowSystem(currentLaws(flatOf(parts, ports)), [], new Map()).sumsFrom(new Set(known)),
    ].map(([id, sum]) => [id, plain(sum)]),
  );

describe("Kirchhoff's current law at each node", () => {
  it('has one row for each node that no source holds', () => {
    const rows = currentLaws(
      flatOf({ n: 'n out in gnd gnd', p: 'p out bias vdd vdd', r: 'R out gnd' }),
    );
    // The current of a p-channel transistor arrives at its drain.
    expect(rows.map(plain)).toEqual([{ 'd:n__id': -1, 'd:p__id': 1, 'i:r': -1 }]);
  });

  it('adds the rows of the two nodes of a voltage source, whose current drops out', () => {
    const parts = { n: 'n x in gnd gnd', v: 'V y x', p: 'p y bias vdd vdd' };
    expect(currentLaws(flatOf(parts)).map(plain)).toEqual([
      { 'd:n__id': expect.closeTo(-1, 12), 'd:p__id': expect.closeTo(1, 12) },
    ]);
  });

  it('has no row where a port can bring current from outside', () => {
    expect(currentLaws(flatOf({ n: 'n out in gnd gnd' }, ['out']))).toEqual([]);
  });

  it('gives a current from one node, also where a capacitor joins it', () => {
    expect(
      given({ n: 'n out in gnd gnd', p: 'p out bias vdd vdd', c: 'C out gnd' }, ['d:n__id']),
    ).toEqual({ 'd:p__id': { 'd:n__id': 1 } });
  });

  it('gives a resistor in series with a capacitor no current', () => {
    const parts = {
      n: 'n out in gnd gnd',
      p: 'p out bias vdd vdd',
      r: 'R out z',
      c: 'C z gnd',
    };
    expect(given(parts, ['d:n__id'])).toEqual({ 'i:r': {}, 'd:p__id': { 'd:n__id': 1 } });
  });

  it('gives a transistor with its drain and its source on one node no current', () => {
    const parts = { n: 'n out in gnd gnd', p: 'p out bias vdd vdd', c: 'n out vdd out gnd' };
    expect(currentLaws(flatOf(parts)).map(plain)).toEqual([{ 'd:n__id': -1, 'd:p__id': 1 }]);
    // It takes no current from a port either, so a port with this and a transistor is still fed.
    expect(currentLaws(flatOf({ n: 'n out in gnd gnd', c: 'p out in out vdd' }, ['out']))).toEqual(
      [],
    );
  });

  it('gives the current of a tail behind two resistors from the balances of three nodes', () => {
    const parts = {
      a: 'n vdd ia sa gnd',
      b: 'n vdd ib sb gnd',
      ra: 'R sa t',
      rb: 'R sb t',
      tail: 'n t vb gnd gnd',
    };
    expect(given(parts, ['d:a__id', 'd:b__id'])).toEqual({
      'i:ra': { 'd:a__id': 1 },
      'i:rb': { 'd:b__id': 1 },
      'd:tail__id': { 'd:a__id': 1, 'd:b__id': 1 },
    });
    // With only one of the two known, only its own resistor follows.
    expect(given(parts, ['d:a__id'])).toEqual({ 'i:ra': { 'd:a__id': 1 } });
  });
});

describe('the currents of a pair with a mirror', () => {
  const pair = {
    in: 'n x inp t gnd',
    ino: 'n out inn t gnd',
    ld: 'p x x vdd vdd',
    ldo: 'p out x vdd vdd',
    tail: 'n t vb gnd gnd',
  };
  // `ino` has the width of `in` and `ldo` that of `ld`. The width and the current of `ino` place it.
  const line = (name: string, width?: string) => ({
    id: `d:${name}__id`,
    W: `W_${name}`,
    density: `J_${name}`,
    ...(width ? { width: new Map([[width, 1]]) } : {}),
    placed: name === 'ino' ? ('size' as const) : ('point' as const),
  });
  const lines = [line('in'), line('ino', 'W_in'), line('ld'), line('ldo', 'W_ld')];
  const ids = new Map(lines.map(({ W }) => [W, W]));

  /** What follows from the `known` values, with each at a number. */
  const givenAt = (parts: Record<string, string>, known: Record<string, number>) => {
    const flows = new FlowSystem(currentLaws(flatOf(parts)), lines, ids);
    const { currents, densities } = flows.given(new Set(Object.keys(known)), new Map(), new Map());
    const at = (row: Row) =>
      createEngine().evaluate(
        flows.sums.write(flows.valueOf(row), (t) => `${known[t]}`),
        { resolve: () => undefined },
      );
    return Object.fromEntries([...currents, ...densities].map(([id, row]) => [id, at(row)]));
  };
  const J = { J_in: 5, J_ld: 2, J_ldo: 3 };

  it('are the tail current in the ratio of the current densities of the mirror', () => {
    const found = givenAt(pair, { 'd:tail__id': 10, ...J });
    expect(found).toEqual({
      'd:in__id': expect.closeTo(4, 12),
      'd:ld__id': expect.closeTo(4, 12),
      'd:ino__id': expect.closeTo(6, 12),
      'd:ldo__id': expect.closeTo(6, 12),
      // The two halves of the pair have one width, so their densities have the ratio of the currents.
      J_ino: expect.closeTo(7.5, 12),
    });
  });

  it('keep the ratio beside a resistor at the tail node, and the tail current has no part in it', () => {
    const found = givenAt({ ...pair, r: 'R t gnd' }, { 'd:tail__id': 10, 'i:r': 5, ...J });
    expect(found).toMatchObject({
      'd:in__id': expect.closeTo(6, 12),
      'd:ino__id': expect.closeTo(9, 12),
      J_ino: expect.closeTo(7.5, 12),
    });
    const ratio = givenAt({ ...pair, r: 'R t gnd' }, J);
    expect(ratio).toEqual({ J_ino: expect.closeTo(7.5, 12) });
  });

  it('have no ratio of current densities where a resistor takes a part of one half', () => {
    const found = givenAt({ ...pair, r: 'R x gnd' }, { 'd:tail__id': 10, 'i:r': 1, ...J });
    // 10 = I + 3/2*(I + 1), with I the current of `in`.
    expect(found['d:in__id']).toBeCloseTo(3.4, 12);
    expect(found['d:ino__id']).toBeCloseTo(6.6, 12);
    expect(found).not.toHaveProperty('J_ino');
  });
});
