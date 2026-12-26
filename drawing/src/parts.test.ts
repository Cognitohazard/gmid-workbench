// What the connections tell about a part and a node.

import { describe, expect, it } from 'vitest';
import { idleParts, isSupply } from './parts';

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

describe('the parts without direct current', () => {
  type Between = readonly [name: string, a: string, z: string];
  const names = (parts: Between[], feeds: string[], others: string[] = []): string[] => {
    const all = parts.map(([name, ...between]) => ({ name, between }));
    return [...idleParts(all, new Set(feeds), new Set(others))].map((p) => p.name);
  };

  it('are those in series with only capacitors', () => {
    expect(names([['Rz', 'z', 'x']], ['x'], ['z'])).toEqual(['Rz']);
  });

  it('are all of them behind one node', () => {
    const chain: Between[] = [
      ['M1', 'in', 'a'],
      ['R1', 'a', 'b'],
      ['M2', 'b', 'out'],
      ['M3', 'b', 'out'],
    ];
    expect(names(chain, ['in'], ['out'])).toEqual(['M1', 'R1', 'M2', 'M3']);
    expect(names([...chain, ['R2', 'a', 'gnd']], ['in', 'gnd'], ['out'])).toEqual([
      'R1',
      'M2',
      'M3',
    ]);
  });

  it('are none between two nodes that can bring a current, on any way', () => {
    const bridge: Between[] = [
      ['R1', 'in', 'a'],
      ['R2', 'in', 'b'],
      ['R3', 'a', 'b'],
      ['R4', 'b', 'gnd'],
    ];
    expect(names(bridge, ['in', 'gnd'], ['a'])).toEqual([]);
  });

  it('are none where nothing else is at the open end, because a supply can be missing there', () => {
    expect(names([['R1', 'x', 'open']], ['x'])).toEqual([]);
  });

  it('are none with both ends on one node', () => {
    expect(names([['R1', 'x', 'x']], [], ['x'])).toEqual([]);
  });

  it('are all of them where nothing brings a current at all', () => {
    expect(names([['R1', 'a', 'b']], [], ['a', 'b'])).toEqual(['R1']);
  });
});
