// Which way the current of each transistor flows, as the circuit shows it. The sheets are calculated on the
// synthetic device.

import { describe, expect, it } from 'vitest';
import { lineText, verdictReason } from './describe';
import { boundsOf } from './directions';
import { evaluateSheet } from './eval';
import { readSheet, type FileSheet } from './file';
import { ota, wired } from './file/circuits.fixtures';
import { table } from './library.fixtures';
import type { SheetResult } from './types';

type Between = readonly [string, string];
const resistor = (name: string, between: Between, value: unknown) => ({
  name,
  kind: 'R',
  between,
  value,
});
const source = (name: string, between: Between, value: unknown, kind = 'I') => ({
  name,
  kind,
  between,
  value,
});
const sheet = (over: object) => ({ formatVersion: 3, title: 'a test', ...over }) as FileSheet;
const boundsIn = (over: object) => boundsOf(readSheet(sheet(over)).lines!);
const calculated = (over: object): SheetResult =>
  evaluateSheet(readSheet(sheet(over)).lines!, table, undefined, { rangePoint: 'none' });
const plain = (lines: readonly Parameters<typeof lineText>[0][]) =>
  lines.map((l) => lineText(l).replaceAll('\u00a0', ' '));
const reasonOf = ({ verdict, items }: SheetResult) => plain(verdictReason(verdict!, items));
const directionsIn = (over: object, names: readonly string[]) =>
  names.map((name) => boundsIn(over).directionOf(`${name}.`));

/** A transistor that `drain gate source body` wires, with a resistor from the node out to ground. */
const stage = (type: 'n' | 'p', wires: string, over: object = {}, load: unknown = 1e4) => ({
  imposed: { vdd: 1.8, in: type === 'n' ? 1.5 : 0.8 },
  transistors: [{ ...wired('M1', type, wires), L: 5e-7, region: 'none', ...over }],
  elements: [resistor('R1', ['out', 'gnd'], load)],
});

describe('the direction of the current of a transistor', () => {
  it('leads away from the highest supply, and toward ground', () => {
    expect(directionsIn(stage('n', 'vdd in out gnd'), ['M1'])).toEqual([1]);
    expect(directionsIn(stage('n', 'out in vdd gnd'), ['M1'])).toEqual([-1]);
    expect(directionsIn(stage('p', 'out in vdd vdd'), ['M1'])).toEqual([1]);
    expect(directionsIn(stage('p', 'vdd in out vdd'), ['M1'])).toEqual([-1]);
  });

  it('follows from one transistor to the next one', () => {
    expect(directionsIn(ota(), ['M1', 'M2', 'M3', 'M4', 'M5'])).toEqual([1, 1, 1, 1, 1]);
  });

  it('is not known where no supply shows it', () => {
    // Two switches from ports whose voltage nothing gives.
    const pair = {
      ports: ['a', 'b', 'g'],
      imposed: { g: 1.8 },
      transistors: [{ ...wired('M1', 'n', 'a g b gnd'), L: 5e-7, W: 1e-6 }],
    };
    expect(directionsIn(pair, ['M1'])).toEqual([undefined]);
    // The two voltages show it where they are typed.
    expect(directionsIn({ ...pair, imposed: { g: 1.8, a: 1, b: 0.5 } }, ['M1'])).toEqual([1]);
    expect(directionsIn({ ...pair, imposed: { g: 1.8, a: 0.5, b: 1 } }, ['M1'])).toEqual([-1]);
  });

  it('is not known where a source can lift a node above the supply', () => {
    const lifted = (kind: string, value: number) => ({
      ...stage('n', 'vdd in out gnd'),
      elements: [resistor('R1', ['x', 'gnd'], 1e4), source('S1', ['x', 'out'], value, kind)],
    });
    expect(directionsIn(lifted('V', 0.5), ['M1'])).toEqual([undefined]);
  });

  it('is not known behind a node where every current arrives', () => {
    // M1 is drawn from ground into b, so b lacks a part that takes the currents. The supply through R1 can't
    // show that the node a is above in.
    const chain = (wires: string) => ({
      imposed: { vdd: 1.8, in: 0.9 },
      transistors: [
        { ...wired('M1', 'n', wires), L: 5e-7, W: 5e-6 },
        { ...wired('M2', 'n', 'a vdd b gnd'), L: 5e-7, W: 5e-6 },
        { ...wired('M3', 'n', 'in vdd a gnd'), L: 5e-7, W: 5e-6 },
      ],
      elements: [resistor('R1', ['a', 'vdd'], 1e6)],
    });
    expect(directionsIn(chain('gnd vdd b gnd'), ['M1', 'M2', 'M3'])).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(directionsIn(chain('b vdd gnd gnd'), ['M3'])).toEqual([undefined]);
  });

  it('is that of a current source beside it', () => {
    const beside = {
      ports: ['in', 'x'],
      imposed: { in: 0.8 },
      transistors: [{ ...wired('M1', 'n', 'out in x gnd'), L: 5e-7, W: 1e-6 }],
      elements: [source('I1', ['x', 'out'], 1e-5)],
    };
    expect(directionsIn(beside, ['M1'])).toEqual([1]);
  });
});

describe('a small current beside a large one', () => {
  // M2 takes 45 pA from the node a, and 80 mA pass the three resistors. M1 is off, and it leaks less than 4 pA into b.
  const load = (over: { W: unknown; R3: unknown }, more: object = {}) => ({
    imposed: { vdd: 1.8, bias: 0 },
    transistors: [
      { ...wired('M1', 'n', 'a b b gnd'), L: 5e-7, W: 5e-7, region: 'none' },
      { ...wired('M2', 'n', 'a bias gnd gnd'), L: 5e-7, W: over.W, region: 'none' },
    ],
    elements: [
      resistor('R1', ['vdd', 'a'], 8),
      resistor('R2', ['a', 'b'], 9.5),
      resistor('R3', ['b', 'gnd'], over.R3),
    ],
    ...more,
  });
  const sized = calculated(load({ W: 5e-6, R3: 5 }));
  const toFind = load(
    { W: 'W2', R3: 'R3' },
    {
      params: [
        { name: 'W2', owner: 'choice', value: 'find', unit: 'm', range: { min: 1e-7, max: 1e-3 } },
        { name: 'R3', owner: 'choice', value: 'find', unit: 'Ohm', range: { min: 1, max: 100 } },
      ],
      required: { 'V(a)': sized.values['V(a)'], 'V(b)': sized.values['V(b)'] },
    },
  );

  it('flows from the higher node to the lower one', () => {
    expect(sized.values.M2__id).toBeCloseTo(45e-12, 12);
    expect(sized.values.M1__id).toBeLessThan(4e-12);
    // The currents of the resistors leave at most 46 pA for M1, which is less than a billionth of 80 mA.
    expect(boundsIn(toFind).of('d:M1.id')[1]).toBeLessThan(5e-11);
    expect(directionsIn(toFind, ['M1', 'M2'])).toEqual([1, 1]);
  });

  it('gives the width of its transistor', () => {
    const { verdict, values } = calculated(toFind);
    expect(verdict?.verdict).toBe('compliant');
    expect(values.W2 / 5e-6).toBeCloseTo(1, 5);
    expect(values.R3).toBeCloseTo(5, 6);
  });
});

describe('a transistor whose current flows against its line', () => {
  const swapped = [
    'The current of transistor M1 flows from node vdd to node out.',
    'The sheet draws it the other way.',
    'Swap the drain and the source of M1, or mark it as conducting both ways.',
  ];

  const toFind = (unit: string, min: number, max: number) => ({
    params: [{ name: 'q', owner: 'choice', value: 'find', unit, range: { min, max } }],
    required: { 'V(out)': 0.4 },
  });
  it.each([
    ['a resistor to find', 1e-5, 'q', toFind('Ohm', 1e2, 1e6)],
    ['a width to find', 'q', 1e4, toFind('m', 1e-7, 1e-3)],
    ['every size known', 1e-5, 1e4, {}],
  ])('reads undetermined and says to swap its drain and source, with %s', (_, W, load, more) => {
    const drawn = calculated({ ...stage('n', 'vdd in out gnd', { W }, load), ...more });
    expect(drawn.verdict?.verdict).toBe('compliant');
    const turned = calculated({ ...stage('n', 'out in vdd gnd', { W }, load), ...more });
    expect(turned.verdict?.verdict).toBe('undetermined');
    expect(reasonOf(turned)).toEqual(expect.arrayContaining(swapped));
  });

  it('fails with the fix on the voltage that its typed current gives', () => {
    const res = calculated(stage('n', 'out in vdd gnd', { id: 2e-5 }, 2e4));
    expect(res.verdict?.verdict).toBe('no-operating-point');
    expect(reasonOf(res)).toEqual([
      'V(out) −400 mV / 0 V, the lowest it can take.',
      'The sheet sets V(out) too low for the circuit.',
      'Swap the drain and the source of M1, or mark it as conducting both ways.',
    ]);
  });
});

describe('a transistor of no known direction', () => {
  // M1 brings 20 µA into the node x. The tail and M2, through a resistor to ground, take it.
  const steered = (wires: string) => ({
    imposed: { vdd: 1.8, in: 1.5, vc: 1.5 },
    params: [
      { name: 'It', owner: 'choice', value: 'find', unit: 'A', range: { min: 1e-6, max: 1.5e-5 } },
    ],
    transistors: [
      { ...wired('M1', 'n', 'vdd in x gnd'), L: 5e-7, id: 2e-5, gm_id: 12 },
      { ...wired('M2', 'n', wires), L: 5e-7, W: 5e-7, region: 'none' },
    ],
    elements: [source('It', ['x', 'gnd'], 'It'), resistor('R1', ['y', 'gnd'], 4e4)],
  });

  it('gives no limit to a current that has a typed range', () => {
    expect(directionsIn(steered('y vc x gnd'), ['M1', 'M2'])).toEqual([1, undefined]);
    expect(boundsIn(steered('y vc x gnd')).of('p:It')).toEqual([-Infinity, Infinity]);
    expect(calculated(steered('x vc y gnd')).verdict?.verdict).toBe('compliant');
    expect(calculated(steered('y vc x gnd')).verdict?.verdict).toBe('undetermined');
  });
});
