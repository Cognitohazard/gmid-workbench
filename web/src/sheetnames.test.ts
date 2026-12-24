import { sheetFile } from '@gmid/mostab-core';
import { expect, it } from 'vitest';
import { ldoSheet } from '../../src/sheet/file/fromnetlist.fixtures';
import { sheetNames, type ValueFor } from './sheetnames';

const typed = sheetFile.typeEquation(ldoSheet(), 'Rout = MP.ro') as { file: sheetFile.FileSheet };
const { file } = sheetFile.typeEquation(typed.file, 'CL = 10 pF') as typeof typed;
const valueFor: ValueFor = (name) =>
  name === 'M8.ro' ? { html: '566.8\u00a0kΩ' } : name === 'Rout' ? { waitsFor: ['x'] } : undefined;

/** The entry of a name in the list, for a line of this kind. */
const entry = (name: string, kind: sheetFile.LineKind = 'equation') =>
  sheetNames(file, sheetFile.lineReader(file), kind, valueFor).find((n) => n.name === name);

it('gives each name its meaning, and its value where the design has one', () => {
  expect(entry('M8.ro')).toMatchObject({
    meaning: 'output resistance',
    detail: '566.8\u00a0kΩ',
    isOpen: false,
  });
  expect(entry('M8.W')).toMatchObject({ meaning: 'channel width', isOpen: true });
  expect(entry('Rout')).toMatchObject({ meaning: 'MP.ro', detail: undefined, isOpen: true });
  // A typed number needs no calculation.
  expect(entry('CL')).toMatchObject({ detail: '10\u00a0pF', isOpen: false });
  expect(entry('C1')).toMatchObject({ meaning: 'capacitor', detail: '4.7\u00a0µF' });
  expect(entry('R1')).toMatchObject({ meaning: 'resistor', isOpen: true });
  expect(entry('V(VOUT)')).toMatchObject({ meaning: 'voltage of VOUT' });
  expect(entry('sqrt')).toMatchObject({ meaning: 'square root', call: true });
});

it('offers the headroom only to a requirement', () => {
  expect(entry('headroom')).toBeUndefined();
  expect(entry('headroom', 'requirement')?.meaningHtml).toContain('of every transistor');
  expect(entry('M9.headroom', 'requirement')?.meaningHtml).toContain('of M9');
});
