// Calculates a sheet again after an edit of its numbers. The two versions share what is read of the sheet, so
// each result has to be the one of the edited sheet read by itself.

import { describe, expect, it } from 'vitest';
import { runConditions } from '../../corners';
import { lineText, verdictReason } from '../describe';
import { sheet, withNumbers } from '../library.fixtures';
import type { LinedSheet } from '../lines';
import type { SheetResult } from '../types';
import { sizedDesign } from '../sized';
import { structureOrigin, withParams } from '../types';
import { wired } from './circuits.fixtures';
import { linesOfFile } from './file.fixtures';
import type { FileDesign, FileSheet } from './form';
import { readSheet } from './read';
import { device } from './sized.fixtures';

const [typical] = device.keys;
/** The result at each condition, with the table errors of what a sheet misses. */
const run = (lines: LinedSheet, keys = device.keys): SheetResult[] =>
  runConditions(lines, device, keys, () => device, typical).map(({ result }) => result!);

describe('a sheet that misses a requirement', () => {
  it.each<[string, Record<string, number>, Record<string, number>]>([
    ['otas/five-transistor-ota', { Av_target: 4000 }, { I_tail: 3e-5, 'in.gm_id': 13 }],
    ['otas/telescopic-cascode-ota', { Av_target: 4e6 }, { gm_id_casc: 11 }],
    ['otas/folded-cascode-ota', { Av_target: 4e6 }, { 'in.gm_id': 13 }],
    ['otas/current-mirror-ota', { Av_target: 4e4 }, { 'in.gm_id': 13 }],
    // At this supply, one transistor is outside its table.
    ['otas/inverter-based-ota', { SR_target: 8e8 }, { VDD: 2.8 }],
    ['multistage/class-ab-output-monticelli', { swing_target: 1.4 }, { L_n: 4.5e-7, L_p: 4.5e-7 }],
  ])('has the results of the edited sheet alone: %s', (path, missed, edit) => {
    const lines = withNumbers(sheet(`${path}.json`), missed);
    const [before] = run(lines, [typical]);
    expect(before.verdict?.verdict).not.toBe('compliant');
    const edited = withNumbers(lines, edit);
    const [now] = run(edited, [typical]);
    expect(now.values).not.toEqual(before.values);
    // A copy of the sheet shares nothing with the sheet that it was edited from.
    expect(now).toEqual(run(structuredClone(edited), [typical])[0]);
  });
});

/** A pair with a load on each side. Each load has the value of a typed number over a gm. A sized design keeps
 *  its number, and two loads with one number make the two sides equal. */
const pair = (k2: number): LinedSheet =>
  linesOfFile({
    formatVersion: 3,
    title: 'pair',
    params: [
      { name: 'k1', owner: 'spec', value: 4.8 },
      { name: 'k2', owner: 'spec', value: k2 },
    ],
    imposed: { vdd: 1.8, inp: 0.9, inn: 0.9 },
    transistors: [
      { ...wired('M1', 'n', 'op inp tail gnd'), L: 5e-7, gm_id: 12 },
      { ...wired('M2', 'n', 'on inn tail gnd'), placed: 'M1' },
      { ...wired('M3', 'n', 'vb vb gnd gnd'), L: 5e-7, gm_id: 12 },
    ],
    elements: [
      { name: 'I1', kind: 'I', between: ['tail', 'gnd'], value: 4e-5 },
      { name: 'I3', kind: 'I', between: ['vdd', 'vb'], value: 2e-5 },
      { name: 'R1', kind: 'R', between: ['vdd', 'op'], value: 'k1/M3.gm' },
      { name: 'R2', kind: 'R', between: ['vdd', 'on'], value: 'k2/M3.gm' },
    ],
  });

describe('a target that no gate voltage meets', () => {
  it('is named with its number in the edited design', () => {
    const file: FileSheet = {
      formatVersion: 3,
      title: 'one transistor',
      transistors: [wired('M1', 'n', 'out in gnd gnd')],
      imposed: { out: null, in: 'find' },
      required: { 'M1.gm': null },
    };
    const said = [0.5, 0.9].map((gm) => {
      const values = { 'M1.L': 5e-7, 'M1.W': 1e-5, 'V(out)': 0.9, 'M1.gm': gm };
      const design: FileDesign = { formatVersion: 3, title: 'design', sheet: file.title, values };
      const { verdict, items } = run(readSheet(file, design).lines!, [typical])[0];
      return verdictReason(verdict!, items!).map(lineText).join(' ');
    });
    expect(said[0]).toMatch(/gm of transistor M1 is 0\.5\sS\./);
    expect(said[1]).toMatch(/gm of transistor M1 is 0\.9\sS\./);
  });
});

describe('an edit that changes what follows from what in the sized design', () => {
  it.each([
    ['makes the two sides equal', 7.2, 4.8],
    ['makes them different', 4.8, 7.2],
  ])('%s', (_, from, to) => {
    const lines = pair(from);
    run(lines);
    const edited = withParams(lines, { k2: to });
    const now = run(edited);
    expect(now).toEqual(run(structuredClone(edited)));
    expect(now[1].values['V(op)'] === now[1].values['V(on)']).toBe(to === 4.8);
  });

  it('takes a transistor out of its table, and the next one brings it back', () => {
    const lines = sheet('otas/five-transistor-ota.json');
    const out = [14, 90, 13].map((gm_id) => {
      const edited = withNumbers(lines, { 'in.gm_id': gm_id });
      const now = run(edited);
      expect(now).toEqual(run(structuredClone(edited)));
      return now[0].verdict?.verdict;
    });
    expect(out[1]).toBe('undetermined');
    expect(out[2]).toBe(out[0]);
  });
});

describe('the sized designs of a sheet', () => {
  it('differ in numbers alone, so what is read of the first one holds for each of them', () => {
    const lines = pair(7.2);
    const [first, ...others] = [7.2, 7.5, 9].map((k2) => {
      const edited = withParams(lines, { k2 });
      return structureOrigin(sizedDesign(edited, run(edited, [typical])[0]).doc);
    });
    for (const other of others) expect(other).toBe(first);
  });

  it('have two equal sides where the cascode gates of the two sides stay at one voltage', () => {
    // At the design point, the tool finds the voltage of each cascode gate.
    const [, { ranges, values }] = run(
      linesOfFile({
        formatVersion: 3,
        title: 'pair with cascodes',
        ports: ['vdd', 'inp', 'inn', 'g1', 'g2'],
        imposed: { vdd: 1.8, inp: 0.9, inn: 0.9, g1: 'find', g2: 'find' },
        required: { 'V(a)': '0.55', 'V(b)': '0.55' },
        transistors: [
          { ...wired('M1', 'n', 'a inp tail gnd'), L: 5e-7, gm_id: 12 },
          { ...wired('M2', 'n', 'b inn tail gnd'), placed: 'M1' },
          { ...wired('M3', 'n', 'op g1 a gnd'), L: 5e-7, gm_id: 12 },
          { ...wired('M4', 'n', 'on g2 b gnd'), placed: 'M3' },
        ],
        elements: [
          { name: 'I1', kind: 'I', between: ['tail', 'gnd'], value: 4e-5 },
          { name: 'R1', kind: 'R', between: ['vdd', 'op'], value: 15e3 },
          { name: 'R2', kind: 'R', between: ['vdd', 'on'], value: 15e3 },
        ],
      }),
    );
    expect(ranges!.map(({ param }) => param).sort()).toEqual(['V(a)', 'V(tail)']);
    expect(values['V(b)']).toBe(values['V(a)']);
  });
});
