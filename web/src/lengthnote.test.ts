// What stands at a length that a table doesn't store: the words, the buttons and the row.

import { describe, expect, it } from 'vitest';
import { sheetFile, type LengthBetween } from '@gmid/mostab-core';
import { fileRows } from './filerows';
import { opened, ota, withSpaces } from './filevalues.fixtures';
import { blockNote, lengthNote, storedNote } from './lengthnote';
import { made } from './pairs.fixtures';

const TT = { corner: 'tt', temp: 27 };
const SS = { corner: 'ss', temp: -40 };
const FF = { corner: 'ff', temp: 125 };
const at = (keys = [TT]) => ({ keys, conditionName: (k: object) => (k === SS ? 'ss' : 'ff') });

/** A length of 300 nm that these transistors have. Each one names the conditions at which its table
 *  doesn't store it. */
const between = (reads: Record<string, object[]>, over: Partial<LengthBetween> = {}) =>
  ({
    ...{ path: [], param: 'M1.L', length: 3e-7, isTyped: true, below: 1.8e-7, above: 5e-7 },
    reads: Object.entries(reads).map(([device, missingAt]) => ({ device, missingAt })),
    ...over,
  }) as LengthBetween;
const note = (reads: Record<string, object[]>, keys?: (typeof TT)[]): string =>
  withSpaces(lengthNote(between(reads), at(keys)));

describe('the note at a length that a table does not store', () => {
  it('names transistors only where others have the length in their table', () => {
    expect(note({ M1: [TT] })).toBe('300 nm is not in the table, so its values are estimated.');
    expect(note({ M1: [TT], M3: [TT] })).toBe(
      '300 nm is not in the table, so its values are estimated.',
    );
    expect(note({ M1: [], M3: [TT] })).toBe(
      '300 nm is not in the table of M3, so the values of M3 are estimated.',
    );
    expect(note({ M1: [], M3: [TT], M4: [TT] })).toBe(
      '300 nm is not in the table of M3 and M4, so their values are estimated.',
    );
    expect(note({ M1: [], M3: [TT], M4: [TT], M5: [TT] })).toBe(
      '300 nm is not in the table of M3 and 2 more, so their values are estimated.',
    );
  });

  it('names the conditions where it is not so at all of them', () => {
    const all = [TT, SS, FF];
    expect(note({ M1: all }, all)).toBe('300 nm is not in the table, so its values are estimated.');
    expect(note({ M1: [SS] }, all)).toBe(
      '300 nm is not in the table at ss, so its values are estimated there.',
    );
    expect(note({ M1: [SS], M2: [FF] }, all)).toBe(
      '300 nm is not in the table at 2 of 3 conditions, so its values are estimated there.',
    );
    expect(note({ M1: [], M3: [SS] }, all)).toBe(
      '300 nm is not in the table of M3 at ss, so the values of M3 are estimated there.',
    );
  });

  it('gives the stored lengths where no button can', () => {
    const stored = (over: object): string => withSpaces(storedNote(over));
    expect(stored({ below: 1.8e-7, above: 5e-7 })).toBe(' The table has 180 nm and 500 nm.');
    expect(stored({ above: 5e-7 })).toBe(' The table has 500 nm.');
    expect(stored({})).toBe('');
  });

  it('names the transistors in a block', () => {
    const inBlock = (...lengths: LengthBetween[]): string =>
      withSpaces(blockNote(lengths, at([TT, SS])));
    const M3 = between({ 'X1.M1': [], 'X1.M3': [TT, SS] });
    expect(inBlock(M3)).toBe('L of M3, 300 nm, is not in the table, so its values are estimated.');
    expect(inBlock(M3, between({ 'X1.M4': [SS] }), between({ 'X1.X2.M1': [SS] }))).toBe(
      'L of M3 and 2 more are not in the table, so their values are estimated.',
    );
    expect(inBlock(between({ 'X1.X2.M1': [SS] }))).toBe(
      'L of X2.M1, 300 nm, is not in the table at ss, so its values are estimated there.',
    );
  });
});

describe('the place of the note', () => {
  /** The notes of a file by the row or the field, with the length that each button types. */
  function notes(file: sheetFile.FileSheet, lengths: LengthBetween[], outside?: object[]) {
    const { counted } = opened(file);
    const known = { lengths: { lengths, ...at() }, outside } as Parameters<typeof fileRows>[2];
    const rows = fileRows(counted, {}, known);
    return [...rows.lengthNotes].map(([id, { html, fixes }]) => ({
      id,
      html: withSpaces(html),
      buttons: fixes.map(({ html: says, change }) => {
        return [withSpaces(says), sheetFile.filled(made(change()))] as const;
      }),
    }));
  }
  const typedIn = (file: unknown, i: number): unknown => {
    const { params, transistors } = file as sheetFile.FileSheet;
    const { L } = transistors![i] as { L?: unknown };
    return params!.find(({ name }) => name === L)?.value ?? L;
  };

  it('is the field of the length, and a button types a stored one there', () => {
    const [only, ...others] = notes(ota(), [between({ M1: [TT] })]);
    expect(others).toEqual([]);
    expect(only.id).toBe('transistors.0.L');
    expect(only.buttons.map(([says]) => says)).toEqual(['use 180 nm', 'use 500 nm']);
    expect(only.buttons.map(([, file]) => typedIn(file, 0))).toEqual([1.8e-7, 5e-7]);
  });

  it('is the first transistor that reads a value or an equation', () => {
    const shared = ota();
    const L_x = { name: 'L_x', owner: 'choice', value: 3e-7, unit: 'm' } as const;
    const file = {
      ...shared,
      params: [...shared.params!, L_x],
      equations: [...shared.equations!, { name: 'L_m', expr: '1.5*L_x' }],
      transistors: shared.transistors!.map((t, i) => ({ ...t, L: i < 2 ? 'L_x' : 'L_m' })),
    } as sheetFile.FileSheet;
    const lengths = [
      between({ M1: [TT], M2: [TT] }, { param: 'L_x' }),
      between({ M3: [TT], M4: [TT] }, { param: 'L_m', length: 4.5e-7, isTyped: false }),
    ];
    const [choice, equation] = notes(file, lengths);
    expect(choice.id).toBe('transistors.0.L');
    expect(choice.buttons.map(([, to]) => typedIn(to, 1))).toEqual([1.8e-7, 5e-7]);
    expect(equation).toEqual({
      id: 'transistors.2.L',
      html: '450 nm is not in the table, so its values are estimated. The table has 180 nm and 500 nm.',
      buttons: [],
    });
  });

  it('is the field of a block for a length that the sheet sets, and else the block', () => {
    const inner = {
      ...{ formatVersion: 3, title: 'two', ports: ['d', 's'] },
      params: [{ name: 'L_b', owner: 'choice', value: 5e-7, unit: 'm' }],
      transistors: [
        { ...{ name: 'M1', type: 'n', d: 'd', g: 'd', s: 's', b: 's' }, L: 'L_b', gm_id: 12 },
      ],
    };
    const file = ota({
      blocks: [
        { name: 'X1', ref: 'two', ports: { d: 'x', s: 'gnd' }, params: { L_b: '300n' } },
        { name: 'X2', ref: 'two', ports: { d: 'x', s: 'gnd' } },
      ],
      sheets: [{ name: 'two', sheet: inner }],
    });
    const lengths = [
      between({ 'X1.M1': [TT] }, { param: 'X1.L_b' }),
      between({ 'X2.M1': [TT] }, { path: ['X2'], param: 'L_b' }),
    ];
    const [field, block] = notes(file, lengths);
    expect(field.id).toBe('blocks.0.params.L_b');
    expect(field.buttons).toHaveLength(2);
    expect(block).toEqual({
      id: 'blocks.1',
      html: 'L of M1, 300 nm, is not in the table, so its values are estimated.',
      buttons: [],
    });
  });

  it('has nothing where the field says that the length is wrong', () => {
    const outside = [
      {
        ...{ path: [], param: 'M1.L', quantity: 'l', value: 5e-7 },
        ...{ held: [1e-6, 2e-6], reads: [{ device: 'M1', held: [1e-6, 2e-6] }] },
      },
    ];
    expect(notes(ota(), [between({ M1: [TT] })], outside)).toEqual([]);
  });

  it('counts nothing as wrong', () => {
    const { counted } = opened(ota());
    const lengths = { lengths: [between({ M1: [TT] })], ...at() };
    const rows = fileRows(counted, {}, { lengths });
    expect(rows.toCorrect).toEqual([]);
    expect(rows.messages.size).toBe(0);
  });
});
