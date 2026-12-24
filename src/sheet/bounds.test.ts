// What the typed values and Kirchhoff's current law alone say about the values of a sheet file.

import { describe, expect, it } from 'vitest';
import { boundsOf } from './bounds';
import { readSheet, type FileSheet } from './file';
import { ota, wired } from './file/circuits.fixtures';

const bounds = (file: FileSheet) => boundsOf(readSheet(file).lines!);
const find = (name: string) => ({ name, owner: 'choice', value: 'find', unit: 'A' });

describe('the bounds that Kirchhoff’s current law gives', () => {
  it('leave out the voltages of a transistor, because the table gives their sign', () => {
    const of = bounds(
      ota({
        params: [find('x')],
        required: { x: 'M3.vds' },
        imposed: { ...ota().imposed!, x: 1 },
        ports: [...ota().ports!, 'x'],
      }),
    );
    expect(of('n:x')).toEqual([1, 1]);
    expect(of('p:x')).toEqual([-Infinity, Infinity]);
  });

  it('are the sum of the currents that are known, where the others only add', () => {
    const of = bounds(ota({ params: [find('I_tail')], required: { 'M1.id': 2e-5 } }));
    expect(of('d:M1.id')).toEqual([2e-5, 2e-5]);
    expect(of('d:M2.id')).toEqual([0, Infinity]);
    expect(of('d:M5.id')).toEqual([2e-5, Infinity]);
    expect(of('p:I_tail')).toEqual([2e-5, Infinity]);
  });

  it('are an upper limit for a part of a known current', () => {
    const of = bounds(ota({ params: [{ ...find('I_tail'), value: 2e-5 }] }));
    for (const half of ['M1', 'M2', 'M3', 'M4']) expect(of(`d:${half}.id`)).toEqual([0, 2e-5]);
  });

  it('are one number where every current at the node is known', () => {
    const required = { 'M1.id': 2e-5, 'M2.id': 1e-5 };
    const [least, most] = bounds(ota({ params: [find('I_tail')], required }))('p:I_tail');
    expect(least).toBeCloseTo(3e-5, 12);
    expect(most).toBe(least);
  });

  it('follow from a gm and a gm/ID, and from an expression', () => {
    const params = [find('I_tail'), { name: 'GBW', owner: 'spec', value: 5e7, unit: 'Hz' }];
    const [least] = bounds(ota({ params, required: { 'M1.gm': '2*pi*GBW/1e12' } }))('p:I_tail');
    expect(least / ((2 * Math.PI * 5e7 * 1e-12) / 15)).toBeCloseTo(1, 9);
  });

  it('read the current of a resistor only from known voltages, because it can flow either way', () => {
    const file = (required: object) =>
      ({
        formatVersion: 3,
        title: 'a follower on a resistor',
        ports: ['vdd', 'in', 'far'],
        imposed: { vdd: 1.8, in: 1.2, far: 0.5 },
        params: [find('I_b')],
        transistors: [{ ...wired('M1', 'n', 'vdd in out gnd'), L: 5e-7, gm_id: 15, id: 2e-5 }],
        elements: [
          { name: 'I1', kind: 'I', between: ['out', 'gnd'], value: 'I_b' },
          { name: 'R1', kind: 'R', between: ['out', 'far'], value: 1e4 },
        ],
        required,
      }) as unknown as FileSheet;
    expect(bounds(file({}))('p:I_b')).toEqual([-Infinity, Infinity]);
    const [least, most] = bounds(file({ 'V(out)': 0.6 }))('p:I_b');
    expect([least / 1e-5, most / 1e-5]).toEqual([expect.closeTo(1, 9), expect.closeTo(1, 9)]);
  });
});
