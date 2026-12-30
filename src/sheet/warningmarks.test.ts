// The place of each warning of a sheet, and what stands there.

import { describe, expect, it } from 'vitest';
import type { QAWarning } from '../types';
import { briefLine, findingMessage, lineText, standardProblems } from './describe';
import { evaluateSheet } from './eval';
import { linesOfFile, oneTransistor } from './file/file.fixtures';
import { sheet as librarySheet, table } from './library.fixtures';
import { pathOfItem } from './states';
import { validateSheet } from './validate';
import { warningMarks, type WarningMark } from './warningmarks';

const plain = (text: string): string => text.replaceAll('\u00a0', ' ');
const amplifier = librarySheet('otas/five-transistor-ota.json');
const warning = (over: Partial<QAWarning>): QAWarning => ({
  ...{ rule: 'sheet-assumption', severity: 'warning', message: 'It is assumed.' },
  ...over,
});
const placesOf = ({ items }: WarningMark): string[] => items.map(pathOfItem);
const oneOf = (over: Partial<QAWarning>): WarningMark =>
  warningMarks(amplifier, [warning(over)])[0];

describe('the place of a warning', () => {
  it('is the transistor, the equation or the block that it names', () => {
    expect(placesOf(oneOf({ location: 'in' }))).toEqual(['in']);
    expect(placesOf(oneOf({ location: 'bias.ref' }))).toEqual(['bias.ref']);
    expect(placesOf(oneOf({ location: 'GBW' }))).toEqual(['GBW']);
    expect(placesOf(oneOf({ location: 'bias' }))).toEqual(['bias']);
  });

  it('is each transistor of a warning about several', () => {
    const mark = oneOf({ location: 'inr', transistors: ['in', 'inr'] });
    expect(placesOf(mark)).toEqual(['in', 'inr']);
  });

  it('is none for a warning about the whole sheet, a table or a block without a name', () => {
    for (const location of [undefined, 'nodes', 'blocks'])
      expect(placesOf(oneOf({ location }))).toEqual([]);
  });

  it('is none for a note, which is no warning', () => {
    expect(warningMarks(amplifier, [warning({ severity: 'info', location: 'in' })])).toEqual([]);
  });
});

describe('what stands at the place of a warning', () => {
  it('is the width of a narrow transistor beside one finger of its table', () => {
    const about = { kind: 'narrow', W: 5.97e-7, finger: 1e-6 } as const;
    const { text } = oneOf({ rule: 'sheet-finger-width', location: 'bias.ref', about });
    expect(plain(lineText(briefLine(text.brief!)))).toBe(
      'W of bias.ref 597 nm / 1 µm, one finger of its table',
    );
    expect(plain(text.fixText!)).toBe('Type a narrower finger, or load a table for one.');
    expect(plain(lineText(text.why!.sentence))).toBe(
      'A table of 1 µm fingers describes wider transistors.',
    );
    expect(standardProblems(findingMessage(text))).toEqual([]);
  });

  it('is a typed value beside the end of its range that it misses', () => {
    const typed = (value: number): string[] => {
      const range = { min: 2e-6, max: 1e-5 };
      const params = [{ name: 'I_tail', owner: 'choice' as const, value, unit: 'A', range }];
      const lines = linesOfFile({ formatVersion: 3, title: 'one choice', params });
      const typedOutside = validateSheet(lines).filter(({ rule }) => rule === 'sheet-param');
      return warningMarks(lines, typedOutside).map(({ warning: { message }, text }) => {
        expect(message).toBe(`${lineText(briefLine(text.brief!))}.`);
        return plain(message);
      });
    };
    expect(typed(1.5e-6)).toEqual(['I_tail 1.5 µA / 2 µA, the start of its range.']);
    expect(typed(2e-5)).toEqual(['I_tail 20 µA / 10 µA, the end of its range.']);
    expect(typed(1e-5)).toEqual([]);
  });

  it('is the first sentence of another warning, with the others behind "why"', () => {
    const message =
      'swa is off with V_GS below its table. It can move V(x) by 0.3 V. Load a table.';
    const { text } = oneOf({ message });
    expect(lineText(text.segments[0])).toBe('swa is off with V_GS below its table.');
    expect(text.segments[0]).toContainEqual({ kind: 'symbol', text: 'V_GS' });
    expect(lineText(text.why!.sentence)).toBe('It can move V(x) by 0.3 V. Load a table.');
    expect(oneOf({ message: 'It is assumed.' }).text.why).toBeUndefined();
  });

  it('is the finding of the item where the warning says why it has no value', () => {
    const lines = linesOfFile(oneTransistor({ L: 5e-7, id: 1e-5, gm_id: 12, vds: 99, vsb: 0 }));
    const { warnings, items } = evaluateSheet(lines, table);
    const marks = warningMarks(lines, warnings, items);
    expect(marks.map((mark) => [placesOf(mark), mark.failed && pathOfItem(mark.failed)])).toEqual([
      [['M1'], 'M1'],
    ]);
    expect(plain(lineText(briefLine(marks[0].text.brief!)))).toMatch(/^V_DS of M1 99 V \/ /);
    // The same warning a second time is about the same item.
    expect(warningMarks(lines, [...warnings, ...warnings], items)).toHaveLength(1);
  });
});
