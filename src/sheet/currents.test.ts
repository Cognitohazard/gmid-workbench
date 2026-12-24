// Kirchhoff's current law as rows over the currents of the parts, and what the rows give. The expected
// sums are worked by hand.

import { describe, expect, it } from 'vitest';
import { flatOf } from './circuit.fixtures';
import { FlowSystem, currentLaws } from './currents';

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
