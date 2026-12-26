// The nodes that take a bias current, from the connections of a sheet.

import { describe, expect, it } from 'vitest';
import { takesBias } from './bias';
import { readSheet, type FileElement, type FileSheet, type FileTransistor } from './file';

const n = (name: string, d: string, g: string, s: string, more: object = {}): FileTransistor =>
  ({ name, type: 'n', d, g, s, b: 'gnd', L: 'Ln', ...more }) as FileTransistor;
const part = (name: string, kind: FileElement['kind'], a: string, b: string): FileElement => ({
  name,
  kind,
  between: [a, b],
  value: 1,
});
/** The nodes of a circuit where a current sets a bias. */
function biasNodes(
  transistors: FileTransistor[],
  elements: FileElement[] = [],
  imposed: FileSheet['imposed'] = {},
): string[] {
  const file: FileSheet = {
    formatVersion: 3,
    title: 'a',
    params: [{ name: 'Ln', value: 1e-6, owner: 'choice' }],
    imposed,
    transistors,
    elements,
  };
  const isBias = takesBias(readSheet(file).lines!);
  const nodes = [
    ...transistors.flatMap(({ d, g, s }) => [d!, g!, s!]),
    ...elements.flatMap(({ between }) => between),
  ];
  return [...new Set(nodes)].filter((node) => isBias([node])).sort();
}
const loads = [part('R1', 'R', 'vdd', 'x'), part('R2', 'R', 'vdd', 'y')];

describe('a node where a current sets the bias', () => {
  it('is the common source of a pair, also where the output comes back to one gate', () => {
    expect(biasNodes([n('M1', 'x', 'a', 't'), n('M2', 'y', 'b', 't')], loads)).toEqual(['t']);
    expect(biasNodes([n('M1', 'x', 'a', 't'), n('M2', 'y', 'y', 't')], loads)).toEqual(['t', 'y']);
  });

  it('is each source of a pair with one resistor between them', () => {
    const pair = [n('M1', 'x', 'a', 's1'), n('M2', 'y', 'b', 's2')];
    const sinks = [part('I1', 'I', 's1', 'gnd'), part('I2', 'I', 's2', 'gnd')];
    const across = (kind: 'R' | 'C'): string[] =>
      biasNodes(pair, [...loads, ...sinks, part('X', kind, 's1', 's2')]);
    expect(across('R')).toEqual(['s1', 's2']);
    // No direct current passes a capacitor, so each transistor stands by itself.
    expect(across('C')).toEqual([]);
  });

  it('is the node behind the two source resistors of a pair', () => {
    const pair = [n('M1', 'x', 'a', 's1'), n('M2', 'y', 'b', 's2')];
    const behind = [
      part('RA', 'R', 's1', 't'),
      part('RB', 'R', 't', 's2'),
      part('IT', 'I', 't', 'gnd'),
    ];
    expect(biasNodes(pair, [...loads, ...behind])).toEqual(['t']);
    const grounded = [part('RA', 'R', 's1', 'gnd'), part('RB', 'R', 's2', 'gnd')];
    expect(biasNodes(pair, [...loads, ...grounded])).toEqual([]);
  });

  it('is the common source of several transistors with a gate node each, whatever their widths are', () => {
    const inputs = (count: number, more: object): string[] =>
      biasNodes(
        ['a', 'b', 'c', 'd'].slice(0, count).map((g, i) => n(`M${i}`, `x${i}`, g, 't', more)),
      );
    expect(inputs(3, {})).toEqual(['t']);
    expect(inputs(4, {})).toEqual(['t']);
    expect(inputs(3, { gm_id: 12 })).toEqual(['t']);
    // A transistor alone is a follower, and its current is a load.
    expect(inputs(1, {})).toEqual([]);
  });

  it('is no source of a mirror that stands on one inner node, and no node that a voltage holds', () => {
    const mirror = [n('M1', 'g', 'g', 't'), n('M2', 'x', 'g', 't'), n('M3', 'y', 'g', 't')];
    expect(biasNodes(mirror, [part('RT', 'R', 't', 'gnd')])).toEqual(['g']);
    const pair = [n('M1', 'x', 'a', 't'), n('M2', 'y', 'b', 't')];
    expect(biasNodes(pair, loads, { t: 0.2 })).toEqual([]);
  });
});
