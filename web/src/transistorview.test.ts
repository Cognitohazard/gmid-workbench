// The transistors of a sheet file as the Viewer shows them: the five-transistor OTA with its pair, its
// load and its tail mirror.

import { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { OTA } from '../e2e/circuit';
import { fileRows } from './filerows';
import { viewedTransistors, viewedValue } from './transistorview';

type FileSheet = sheetFile.FileSheet;

const FILE = { ...OTA, imposed: { ...OTA.imposed, vinn: 'V_vinp' } } as unknown as FileSheet;

function opened(change: (file: FileSheet) => FileSheet = (file) => file) {
  const file = change(structuredClone(FILE));
  const { lines, findings } = sheetFile.readSheet(file);
  const counted = { file, lines: lines!, findings, count: sheetFile.countStatements(lines!) };
  const rows = fileRows(counted);
  const rowOf = (name: string) =>
    rows.groups.flatMap((g) => g.rows).find((row) => row.name === name)!;
  return {
    entries: (gmIdOf: (name: string) => number | undefined = () => undefined) =>
      viewedTransistors(rows, gmIdOf).map(({ names }) => names.join(', ')),
    value: (name: string, quantity: string) => viewedValue(counted, rows, rowOf(name), quantity),
  };
}
/** The file with other statements in one transistor. */
const stating =
  (name: string, states: Record<string, unknown>) =>
  (file: FileSheet): FileSheet => ({
    ...file,
    transistors: file.transistors!.map((t) =>
      t.name === name ? (JSON.parse(JSON.stringify({ ...t, ...states })) as typeof t) : t,
    ),
  });

describe('the entries', () => {
  it('has one entry for a pair and for a mirror', () => {
    expect(opened().entries()).toEqual(['M1, M2', 'M3, M4', 'M6, M5']);
  });

  it('has two entries where the gm/ID is not the same', () => {
    const gmId: Record<string, number> = { M6: 10, M5: 6, M1: 12, M2: 12.1 };
    expect(opened().entries((name) => gmId[name])).toEqual(['M1, M2', 'M3, M4', 'M6', 'M5']);
  });

  it('has two entries where the length is not the same', () => {
    expect(opened(stating('M2', { L: 1e-6 })).entries()).toEqual(['M1', 'M2', 'M3, M4', 'M6, M5']);
  });

  it('names those whose width is a multiple', () => {
    const { file, lines, findings } = (() => {
      const read = sheetFile.readSheet(FILE);
      return { file: FILE, lines: read.lines!, findings: read.findings };
    })();
    const rows = fileRows({ file, lines, findings, count: sheetFile.countStatements(lines) });
    expect(viewedTransistors(rows, () => undefined).map((t) => t.scaled)).toEqual([[], [], ['M5']]);
  });
});

describe('a value', () => {
  it('has a field where the designer chooses it, with the name of the choice', () => {
    const { value } = opened();
    expect(value('M1', 'gm_id')).toMatchObject({ number: 12, choice: 'gm_id_M1' });
    expect(value('M1', 'gm_id').field?.id).toBe('transistors.0.gm_id');
    expect(value('M1', 'l')).toMatchObject({ number: 5e-7, choice: 'L_M1' });
  });

  it('names the nodes that set a voltage, without the ground', () => {
    const { value } = opened();
    expect(value('M1', 'vds')).toEqual({ setBy: 'V(net1) and V(tail) set it', to: 'node.net1' });
    expect(value('M1', 'vsb')).toEqual({ setBy: 'V(tail) sets it', to: 'node.tail' });
    expect(value('M6', 'vgs')).toEqual({ setBy: 'V(ibias) sets it', to: 'node.ibias' });
    expect(value('M6', 'vsb').setBy).toBe('V(GND) sets it');
  });

  it('names what sets the current and the width', () => {
    const { value } = opened();
    expect(value('M6', 'id')).toEqual({ setBy: 'KCL at ibias sets it', to: 'node.ibias' });
    expect(value('M1', 'id')).toEqual({ setBy: 'KCL sets it', to: 'transistors.0' });
    expect(value('M1', 'W').setBy).toBe('L, gm/ID and ID set it');
    expect(value('M1', 'gm').setBy).toBe('L, gm/ID and ID set it');
  });

  it('names the transistor that another one takes its size from', () => {
    const { value } = opened();
    expect(value('M2', 'l')).toEqual({ setBy: 'M1 sets it', to: 'transistors.0' });
    expect(value('M2', 'W')).toEqual({ setBy: 'M1 sets it', to: 'transistors.0' });
    expect(value('M5', 'W')).toEqual({ setBy: 'M6 sets it: W is 2 × M6', to: 'transistors.5.W' });
  });

  it('has no field for an equation or a value that the tool finds', () => {
    const equation = opened(stating('M3', { gm_id: '2*gm_id_M1' })).value('M3', 'gm_id');
    expect(equation).toEqual({
      setBy: 'The equation 2*gm_id_M1 sets it',
      to: 'transistors.2.gm_id',
    });
    const found = opened(stating('M3', { gm_id: 'find' })).value('M3', 'gm_id');
    expect(found.field).toBeUndefined();
    expect(found.setBy).toMatch(/(finds|sets) it$/);
  });

  it('keeps a text with a mistake in its field', () => {
    const { value } = opened(stating('M3', { gm_id: 'abc +' }));
    expect(value('M3', 'gm_id').field?.text).toBe('abc +');
    expect(value('M3', 'gm_id').choice).toBeUndefined();
  });

  it('has an empty field for a value that is left to set', () => {
    const { value } = opened(stating('M1', { gm_id: undefined }));
    expect(value('M1', 'gm_id').field?.isLeft).toBe(true);
    expect(value('M1', 'gm_id').number).toBeUndefined();
  });

  it('names what the row states where that is not gm/ID', () => {
    const { value } = opened(stating('M6', { gm_id: undefined, W: 1e-6 }));
    expect(value('M6', 'W')).toMatchObject({ number: 1e-6 });
    expect(value('M6', 'gm_id').setBy).toBe('L, W and ID set it');
  });

  it('names the gate voltage where the row states only the length', () => {
    // The n-channel transistor of an inverter sets the voltage of the common gate.
    const { value } = opened((file) => {
      const lengthOnly = stating('M3', { gm_id: undefined })(file);
      const [M1, , M3] = lengthOnly.transistors!;
      return {
        ...file,
        imposed: { vdd: 'VDD' },
        required: { 'V(out)': 0.9 },
        transistors: [
          { ...M1, d: 'out', g: 'in', s: 'gnd', id: 'IB' },
          { ...M3, d: 'out', g: 'in' },
        ],
        elements: [],
        equations: [],
        checks: [],
      };
    });
    expect(value('M3', 'gm_id').setBy).toBe('L and VGS set it');
    expect(value('M3', 'W').setBy).toBe('L, VGS and ID set it');
  });
});
