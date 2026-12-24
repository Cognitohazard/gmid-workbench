// The words for what stands outside a circuit, from the connections alone.

import { describe, expect, it } from 'vitest';
import type { FileElement, FileSheet } from './form';
import { sheetFromNetlist } from './fromnetlist';
import { LDO } from './fromnetlist.fixtures';
import { outsideWords } from './outside';
import { readSheet } from './read';

/** The word of each voltage and of each component of the test bench, by its node or its name. */
function wordsOf(file: FileSheet): Record<string, string> {
  const words = outsideWords(file, readSheet(file).lines!);
  const outside = (file.elements ?? []).filter((e): e is FileElement => e?.testbench === true);
  return Object.fromEntries([
    ...Object.keys(file.imposed ?? {}).map((node) => [node, words.ofVoltage(node)]),
    ...outside.map((e) => [e.name, words.ofElement(e)]),
  ]) as Record<string, string>;
}

const n = (name: string, d: string, g: string, s: string) =>
  ({ name, type: 'n', d, g, s, b: 'gnd' }) as const;
const p = (name: string, d: string, g: string, s: string) =>
  ({ name, type: 'p', d, g, s, b: 'vdd' }) as const;
const part = (name: string, kind: FileElement['kind'], a: string, b: string): FileElement => ({
  name,
  kind,
  between: [a, b],
  value: 1,
  testbench: true,
});

/** A five-transistor OTA with an ideal tail, and what its test bench adds. */
const ota = (
  elements: FileElement[],
  ...more: NonNullable<FileSheet['transistors']>
): FileSheet => ({
  formatVersion: 3,
  title: 'OTA',
  ports: ['vdd', 'inp', 'inn', 'out', 'tail', 'vb'],
  imposed: { vdd: 1.8, inp: 0.9, inn: 0.9 },
  transistors: [
    n('M1', 'x', 'inp', 'tail'),
    n('M2', 'out', 'inn', 'tail'),
    p('M3', 'x', 'x', 'vdd'),
    p('M4', 'out', 'x', 'vdd'),
    ...more,
  ],
  elements,
});

describe('the word for a part outside the circuit', () => {
  it('follows from the connections of an LDO', () => {
    const { file } = sheetFromNetlist(LDO);
    expect(wordsOf(file!)).toEqual({
      VIN: 'supply',
      VREF: 'reference',
      Ibias: 'bias current',
      Iload: 'load current',
      C1: 'output capacitor',
      R1_tb: 'ESR',
    });
  });

  it('is an input, a tail current and a load capacitor in an OTA', () => {
    const parts = [part('IT', 'I', 'tail', 'gnd'), part('CL', 'C', 'out', 'gnd')];
    expect(wordsOf(ota(parts))).toEqual({
      vdd: 'supply',
      inp: 'input',
      inn: 'input',
      IT: 'tail current',
      CL: 'load capacitor',
    });
  });

  it('is a load current at the output of a cascode stage that drives its own input', () => {
    const file = ota([part('IL', 'I', 'out', 'gnd')], n('M6', 'out', 'vb', 'y'));
    const buffer = file.transistors!.map((t) =>
      t.name === 'M2' ? n('M2', 'y', 'out', 'tail') : t,
    );
    expect(wordsOf({ ...file, transistors: buffer })).toMatchObject({ IL: 'load current' });
  });

  it('is a reference only where the output carries a load current and comes back', () => {
    const load = part('IL', 'I', 'out', 'gnd');
    expect(wordsOf(ota([load]))).toMatchObject({ inp: 'input', inn: 'input', IL: 'load current' });
    const { imposed: _, ...open } = ota([
      load,
      { ...part('RF', 'R', 'out', 'inn'), testbench: false },
    ]);
    expect(wordsOf({ ...open, imposed: { inp: 0.9 } })).toMatchObject({ inp: 'reference' });
  });

  it('claims nothing where no rule fits', () => {
    const cascode = ota(
      [
        part('I1', 'I', 'vdd', 'y'),
        part('C2', 'C', 'inp', 'gnd'),
        part('R2', 'R', 'out', 'gnd'),
        part('V2', 'V', 'z', 'gnd'),
      ],
      n('M5', 'y', 'vb', 'out'),
    );
    expect(wordsOf({ ...cascode, imposed: { ...cascode.imposed, vb: 1.2 } })).toMatchObject({
      vb: 'voltage',
      I1: 'current',
      C2: 'capacitor',
      R2: 'resistor',
      V2: 'voltage',
    });
  });

  it('is found through the ports of a block, and never stops at a damaged sheet', () => {
    const mirror: FileSheet = {
      formatVersion: 3,
      title: 'mirror',
      ports: ['in', 'out'],
      transistors: [n('M1', 'in', 'in', 'gnd'), n('M2', 'out', 'in', 'gnd')],
    };
    const file: FileSheet = {
      formatVersion: 3,
      title: 'bias',
      ports: ['ib'],
      blocks: [{ name: 'm', ref: 'mirror', ports: { in: 'ib', out: 'x' } }],
      elements: [part('IB', 'I', 'gnd', 'ib')],
      sheets: [{ name: 'mirror', sheet: mirror }],
    };
    expect(wordsOf(file)).toEqual({ IB: 'bias current' });
    const damaged = { ...file, elements: [{ name: 'q' }, 3, null], transistors: [{ d: 4 }] };
    expect(wordsOf(damaged as unknown as FileSheet)).toEqual({});
  });
});
