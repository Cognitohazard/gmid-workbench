// The transistors of a sheet file as the Viewer shows them: the five-transistor OTA with its pair, its
// load and its tail mirror.

import { nameAt, type sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { OTA } from '../e2e/circuit';
import { countedOf, fileRows } from './filerows';
import { linesOf, shown } from './filevalues.fixtures';
import { pairOf } from './pairs.fixtures';
import { viewedTransistors, viewedValue } from './transistorview';

type FileSheet = sheetFile.FileSheet;

const FILE = { ...OTA, imposed: { ...OTA.imposed, vinn: 'V_vinp' } } as unknown as FileSheet;

function opened(change: (file: FileSheet) => FileSheet = (file) => file) {
  const { counted, rows, values } = shown(change(structuredClone(FILE)));
  const rowOf = (name: string) =>
    rows.groups.flatMap((g) => g.rows).find((row) => row.name === name)!;
  return {
    entries: (gmIdOf: (name: string) => number | undefined = () => undefined) =>
      viewedTransistors(rows, gmIdOf).map(({ names }) => names.join(', ')),
    value: (name: string, quantity: string, isAgainst?: boolean) =>
      viewedValue(counted, rows, rowOf(name), quantity, values.howOf, isAgainst),
    /** The list of a number, one line for each row and sentence. */
    listOf: (name: string): string => {
      const shownValue = values.valueFor(name);
      return shownValue && 'html' in shownValue && shownValue.list
        ? linesOf(shownValue.list()).join('\n')
        : '';
    },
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
    const rows = fileRows(countedOf(pairOf(FILE)));
    expect(viewedTransistors(rows, () => undefined).map((t) => t.scaled)).toEqual([[], [], ['M5']]);
  });
});

describe('a value', () => {
  it('has a field where the designer chooses it, with the name of the choice', () => {
    const { value } = opened();
    expect(value('M1', 'gm_id')).toMatchObject({ number: 12, choice: nameAt('M1.gm_id') });
    expect(value('M1', 'gm_id').field?.id).toBe('transistors.0.gm_id');
    expect(value('M1', 'l')).toMatchObject({ number: 5e-7, choice: 'L_M1' });
  });

  it('names what the calculation read, and leads to the node that it names', () => {
    const { value } = opened();
    expect(value('M1', 'vsb')).toEqual({ setBy: 'V(tail) sets it.', to: 'node.tail' });
    expect(value('M1', 'vds').setBy).toBe('VDD, VGS of M3 and V(tail) set it.');
    expect(value('M6', 'vsb').setBy).toBe('The source and the body are on one node.');
    expect(value('M1', 'id')).toEqual({ setBy: 'KCL at node tail sets it.', to: 'node.tail' });
    expect(value('M6', 'id')).toEqual({ setBy: 'KCL at node ibias sets it.', to: 'node.ibias' });
    expect(value('M1', 'W')).toEqual({ setBy: 'ID and ID/W set it.', to: 'transistors.0' });
    expect(value('M1', 'gm').setBy).toBe('gm/ID and ID set it.');
  });

  it('names the nodes at the ends that act as the drain and the source', () => {
    const { value } = opened();
    // The drain is on net1, and the source on tail.
    expect(value('M1', 'vsb', true)).toEqual({ setBy: 'V(net1) sets it.', to: 'node.net1' });
    expect(value('M1', 'vds', true).setBy).toBe('V(tail) and V(net1) set it.');
    expect(value('M1', 'vgs', true).setBy).toBe('V(vinp) and V(net1) set it.');
  });

  it('names the table for a gate voltage that follows from a typed gm/ID', () => {
    const { value } = opened();
    expect(value('M1', 'vgs')).toEqual({
      setBy: 'The table at gm/ID, L, VDS and VSB sets it.',
      to: 'transistors.0',
    });
  });

  it('names the same source as the list of the number', () => {
    const { value, listOf } = opened();
    for (const name of ['M1', 'M2', 'M3', 'M4', 'M5', 'M6'])
      for (const quantity of ['W', 'id', 'gm', 'gm_id', 'vgs', 'vds', 'vsb', 'vstar', 'ft']) {
        const { field, setBy } = value(name, quantity);
        // A width that another transistor gives names the tie.
        if (field || (quantity === 'W' && ['M2', 'M4', 'M5'].includes(name))) continue;
        const list = listOf(`${name}.${quantity}`);
        const of = `${name}.${quantity}: ${setBy}`;
        if (setBy!.startsWith('The table'))
          expect(list, of).toMatch(/^(Read|Its parts are read) from the table/m);
        else if (/^KCL|node\.$/.test(setBy!)) expect(list, of).toContain(setBy);
        else
          for (const part of setBy!.replace(/ sets? it\.$/, '').split(/, | and /))
            expect(
              list.split('\n').map((line) => line.split(' | ')[0]),
              of,
            ).toContain(part);
      }
  });

  it('names the transistor that another one takes its size from', () => {
    const { value } = opened();
    expect(value('M2', 'l')).toEqual({ setBy: 'M1 sets it.', to: 'transistors.0' });
    expect(value('M2', 'W')).toEqual({ setBy: 'M1 sets it.', to: 'transistors.0' });
    expect(value('M5', 'W')).toEqual({ setBy: 'M6 sets it: W is 2 × M6.', to: 'transistors.5.W' });
  });

  it('has no field for an equation or a value that the tool finds', () => {
    const equation = opened(stating('M3', { gm_id: '2*gm_id_M1' })).value('M3', 'gm_id');
    expect(equation).toEqual({
      setBy: 'gm/ID,M1 sets it.',
      to: 'transistors.2.gm_id',
    });
    const found = opened(stating('M3', { gm_id: 'find' })).value('M3', 'gm_id');
    expect(found.field).toBeUndefined();
    expect(found.setBy).toMatch(/(finds|sets) it\.$/);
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

  it('names the table where the row states the width and not gm/ID', () => {
    const { value } = opened(stating('M6', { gm_id: undefined, W: 1e-6 }));
    expect(value('M6', 'W')).toMatchObject({ number: 1e-6 });
    expect(value('M6', 'gm_id').setBy).toBe('The table at ID/W, L and VSB sets it.');
  });

  it('names nothing for a value that has no number', () => {
    const { value } = opened(stating('M3', { gm_id: undefined }));
    expect(value('M3', 'W')).toEqual({ to: 'transistors.2' });
  });
});
