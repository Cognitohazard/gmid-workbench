// The branches of a circuit: the parts that one current passes, in order.

import { describe, expect, it } from 'vitest';
import { branchesOf, currentParts } from './branches';
import { flatOf } from './circuit.fixtures';
import { isSupply } from './flat';

const branches = (parts: Record<string, string>, ends: string[]): string[] =>
  branchesOf(currentParts(flatOf(parts)), new Set(['gnd', ...ends]))
    .map((b) => `${b.parts.map((p) => p.name).join(' ')}${b.directed ? '' : ' (either way)'}`)
    .sort();

const cascode = {
  I1: 'I vdd out',
  M2: 'n out vb x gnd',
  M1: 'n x in gnd gnd',
};

describe('branches', () => {
  it('gives the parts in series from the upper node to the lower one', () => {
    expect(branches(cascode, ['vdd'])).toEqual(['I1 M2 M1']);
  });

  it('finds the same branch in each order of the parts', () => {
    const turned = Object.fromEntries(Object.entries(cascode).reverse());
    expect(branches(turned, ['vdd'])).toEqual(['I1 M2 M1']);
  });

  it('ends at a node where a third current meets, and at a named one', () => {
    expect(branches({ ...cascode, M3: 'p x in vdd vdd' }, ['vdd'])).toEqual(['I1 M2', 'M1', 'M3']);
    expect(branches(cascode, ['vdd', 'out'])).toEqual(['I1', 'M2 M1']);
  });

  it('turns a resistor so that it follows the current of the branch', () => {
    const parts = { M1: 'n out in s gnd', RS: 'R gnd s', RL: 'R out vdd' };
    expect(branches(parts, ['vdd'])).toEqual(['RL M1 RS']);
    const [run] = branchesOf(currentParts(flatOf(parts)), new Set(['gnd', 'vdd']));
    expect(run.parts.map((p) => [p.upper, p.lower])).toEqual([
      ['vdd', 'out'],
      ['out', 's'],
      ['s', 'gnd'],
    ]);
  });

  it('says where no part gives the direction', () => {
    expect(branches({ R1: 'R a b', R2: 'R c b' }, ['a', 'c'])).toEqual(['R1 R2 (either way)']);
  });

  it('does not join two parts whose currents both arrive', () => {
    expect(branches({ I1: 'I vdd x', I2: 'I vdd x' }, ['vdd'])).toEqual(['I1', 'I2']);
  });

  it('leaves out what carries no direct current', () => {
    expect(branches({ ...cascode, C1: 'C out z', R1: 'R z x idle' }, ['vdd'])).toEqual([
      'I1 M2 M1',
    ]);
  });
});

describe('the supply test', () => {
  const on = [
    { polarity: 'p', nodes: { d: 'out', s: 'vdd', b: 'vdd' } },
    { polarity: 'n', nodes: { d: 'out', s: 'gnd', b: 'gnd' } },
    { polarity: 'p', nodes: { d: 'x', s: 'vdd', b: 'well' } },
    { polarity: 'p', nodes: { d: 'well', s: 'vdd', b: 'vdd' } },
  ] as const;
  it('takes a node with bodies and no drain of that type', () => {
    expect(['vdd', 'gnd', 'out', 'x', 'well'].filter((w) => isSupply(w, on))).toEqual([
      'vdd',
      'gnd',
    ]);
  });
  it('does not count a MOS capacitor, on the supply or in its own well on a signal', () => {
    const cap = (w: string) => ({ polarity: 'p', nodes: { d: w, s: w, b: w } }) as const;
    expect(isSupply('vdd', [...on, cap('vdd')])).toBe(true);
    expect(isSupply('in', [...on, cap('in')])).toBe(false);
  });
});
