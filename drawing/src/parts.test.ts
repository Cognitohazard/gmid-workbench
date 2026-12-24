// What the connections tell about a part and a node.

import { describe, expect, it } from 'vitest';
import { idleResistors, isSupply, type Component } from './parts';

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

describe('the resistors without direct current', () => {
  const part = (name: string, kind: Component['kind'], a: string, z: string): Component => ({
    ...{ name, kind },
    between: [a, z],
  });
  const names = (components: Component[], joined: string[]): string[] =>
    [...idleResistors(components, new Set(joined))].map((p) => p.name);
  const nulling = [part('Rz', 'R', 'z', 'x'), part('Cc', 'C', 'out', 'z')];

  it('are those in series with only capacitors', () => {
    expect(names(nulling, ['x', 'out'])).toEqual(['Rz']);
    expect(names([...nulling, part('C2', 'C', 'z', 'gnd')], ['x', 'out'])).toEqual(['Rz']);
  });

  it('are inductors too', () => {
    expect(names([part('L1', 'L', 'x', 'z'), part('C1', 'C', 'z', 'gnd')], ['x'])).toEqual(['L1']);
  });

  it('are none where something else joins the node between them', () => {
    expect(names(nulling, ['x', 'out', 'z'])).toEqual([]);
    expect(names([...nulling, part('R2', 'R', 'z', 'gnd')], ['x', 'out'])).toEqual([]);
  });

  it('are none where nothing or the resistor itself is at that node', () => {
    expect(names([part('R1', 'R', 'x', 'open')], ['x'])).toEqual([]);
    expect(names([part('R1', 'R', 'x', 'x'), part('C1', 'C', 'x', 'gnd')], [])).toEqual([]);
  });
});
