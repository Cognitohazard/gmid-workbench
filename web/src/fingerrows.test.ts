import {
  fingersAsked,
  groupDevices,
  sheetFile,
  type AnyTable,
  type DeviceLookup,
} from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../../src/demo';
import { ota } from '../../src/sheet/file/circuits.fixtures';
import { wholeFile } from '../../src/sheet/library.fixtures';
import type { FieldView } from './filefields';
import { type Item } from './filefields';
import { countedOf, fileRows, type FileRows, type Opened } from './filerows';
import { htmlPlain } from './labels';
import { made, pairOf } from './pairs.fixtures';

type FileSheet = sheetFile.FileSheet;
type Pair = sheetFile.Pair;

const demo = generateDemoDevice({
  lengths: [5e-7, 1e-6],
  vgs: { min: 0, max: 1.2, step: 0.4 },
  vds: { min: 0, max: 1.8, step: 0.9 },
  vsb: { min: 0, max: 0.9, step: 0.9 },
});
/** A table of a transistor with one finger of `width` [µm]. */
const table = (device: string, type: 'n' | 'p', width: number): AnyTable => ({
  ...demo,
  id: { device, corner: 'tt', temp: 27 },
  meta: { ...demo.meta, W: width * 1e-6, polarity: { device: type, signedInput: false } },
});
const [N1, N4, P1] = [table('nch', 'n', 1), table('nch', 'n', 4), table('pch', 'p', 1)];

/** The rows of a sheet with some tables loaded. */
function rowsOf(pair: Pair, tables: readonly AnyTable[], opened?: Opened): FileRows {
  const devices = groupDevices(tables);
  const deviceOf: DeviceLookup = Object.assign(
    (name: string) => devices.find((d) => d.device === name),
    {
      byPolarity: (p: 'n' | 'p') =>
        devices.filter((d) => d.conditions[0].meta.polarity?.device === p).map((d) => d.device),
    },
  );
  const counted = countedOf(pair);
  return fileRows(counted, opened, { fingers: fingersAsked(counted.lines, devices[0], deviceOf) });
}

const typed = (pair: Pair, ...texts: [sheetFile.EntryPath, string][]): Pair =>
  texts.reduce((now, [path, text]) => made(sheetFile.typeValue(now, path, text)), pair);

const plain = (text: string): string => text.replaceAll('\u00a0', ' ');
const itemWords = ({ quantityHtml, nameHtml, to }: Item): string =>
  `${htmlPlain(quantityHtml ? `${quantityHtml} of ${nameHtml}` : nameHtml)} at ${to}`;
/** The finger width in the row of each transistor: a field, or the one that it follows. */
const inRows = ({ groups }: FileRows): Record<string, string> =>
  Object.fromEntries(
    groups.flatMap(({ rows }) =>
      rows.map(({ name, finger }) => [
        name,
        !finger
          ? 'none'
          : finger.field
            ? `field ${finger.field.text || 'empty'}`
            : (finger.follows ?? 'blank'),
      ]),
    ),
  );
const listAt = (rows: FileRows, view: FieldView | undefined): string[] =>
  rows
    .offersAt(view!)!
    .offers.map(({ nameHtml, meaningHtml = '' }) => plain(htmlPlain(`${nameHtml} ${meaningHtml}`)));
const messagesOf = ({ messages }: FileRows): Record<string, string> =>
  Object.fromEntries([...messages].map(([id, { html }]) => [id, plain(htmlPlain(html))]));

const WF = ['Wf'];
const wfOf = (i: number): sheetFile.EntryPath => ['transistors', i, 'Wf'];
const open = pairOf(ota() as FileSheet);

describe('the finger width on the screen', () => {
  it('is not there with tables of one finger width', () => {
    for (const pair of [open, typed(open, [WF, '1u'])]) {
      const rows = rowsOf(pair, [N1, P1]);
      expect(rows.finger).toBeUndefined();
      expect(new Set(Object.values(inRows(rows)))).toEqual(new Set(['none']));
      expect(rows.left).toEqual([]);
    }
  });

  it('is left to set once for the sheet, with the loaded widths in its list', () => {
    const rows = rowsOf(open, [N1, N4, P1]);
    expect(rows.left.map(itemWords)).toEqual(['finger width at Wf']);
    expect(rows.finger).toMatchObject({ state: 'empty', isLeft: true, unit: 'm' });
    expect(listAt(rows, rows.finger)).toEqual(['1 µm NMOS, PMOS', '4 µm NMOS']);
    expect(inRows(rows)).toMatchObject({ M1: 'blank', M2: 'none', M3: 'blank', M4: 'none' });
  });

  it('is followed by each transistor that has none of its own', () => {
    const one = typed(open, [WF, '1u']);
    const rows = rowsOf(one, [N1, N4, P1]);
    expect(rows.left).toEqual([]);
    expect(rows.finger).toMatchObject({ text: '1 µ', isLeft: false });
    expect(inRows(rows)).toEqual({ M1: '1 µ', M2: 'none', M3: '1 µ', M4: 'none', M5: '1 µ' });
    const own = rowsOf(typed(one, [wfOf(0), '4u']), [N1, N4, P1]);
    expect(inRows(own)).toMatchObject({ M1: 'field 4 µ', M2: 'none', M5: '1 µ' });
    // A field that the designer opened is empty until something is typed.
    const opened = rowsOf(one, [N1, N4, P1], { places: new Set(['transistors.4.Wf']) });
    const m5 = opened.groups.flatMap(({ rows }) => rows).find(({ name }) => name === 'M5')!;
    expect(m5.finger).toMatchObject({ follows: '1 µ', field: { state: 'empty', isLeft: false } });
    expect(listAt(opened, m5.finger!.field)).toEqual(['1 µm ', '4 µm ']);
  });

  it('is not left to set where each transistor that needs one has its own', () => {
    const rows = rowsOf(typed(open, [wfOf(0), '4u'], [wfOf(4), '1u']), [N1, N4, P1]);
    expect(rows.left).toEqual([]);
    expect(rows.finger).toMatchObject({ state: 'empty', isLeft: false });
  });

  it('is to correct where no table has it, at the place that states it', () => {
    const all = rowsOf(typed(open, [WF, '4u']), [N1, N4, P1]);
    expect(all.toCorrect.map(itemWords)).toEqual(['finger width at Wf']);
    expect(messagesOf(all)).toEqual({
      Wf: 'M3 and M4 have a finger width of 4 µm, and pch has tables for 1 µm. Load tables of pch for 4 µm, or type a finger width that is loaded.',
    });
    const own = rowsOf(typed(open, [WF, '1u'], [wfOf(0), '2u']), [N1, N4, P1]);
    expect(own.toCorrect.map(itemWords)).toEqual(['finger width of M1 at transistors.0.Wf']);
    expect(messagesOf(own)['transistors.0.Wf']).toContain(
      'M1 and M2 have a finger width of 2 µm, and nch has tables for 1 µm and 4 µm.',
    );
    // With tables of one finger width, the field is there while the sheet has another one.
    const other = rowsOf(typed(open, [WF, '2u']), [N1, P1]);
    expect(other.finger).toMatchObject({ text: '2 µ' });
    expect(Object.keys(messagesOf(other))).toEqual(['Wf']);
  });

  it('is to correct where a file leaves it to the tool', () => {
    const { sheet, design } = open;
    const found = { sheet, design: { ...design, Wf: 'find' } } as Pair;
    for (const tables of [
      [N1, P1],
      [N1, N4, P1],
    ]) {
      const rows = rowsOf(found, tables);
      expect(rows.left).toEqual([]);
      expect(rows.toCorrect.map(itemWords)).toEqual(['finger width at Wf']);
      expect(messagesOf(rows).Wf).toContain("can't be found yet. Type one.");
    }
  });

  it('is told at the block of a transistor, and leads to the field of the sheet', () => {
    const library = pairOf(wholeFile('otas/five-transistor-ota'));
    const placed = made(sheetFile.setTable(library, ['bias.ref'], 'nlvt'));
    const pair = typed(placed, [WF, '4u']);
    const tables = [N1, N4, table('pch', 'p', 4), table('nlvt', 'n', 1)];
    const rows = rowsOf(pair, tables);
    expect(rows.toCorrect.map(itemWords)).toEqual(['finger width of bias.ref at blocks.0']);
    expect(messagesOf(rows)).toEqual({
      'blocks.0': expect.stringContaining(
        'bias.ref has a finger width of 4 µm, and nlvt has tables for 1 µm.',
      ),
    });
    expect(rows.messages.get('blocks.0')!.lead).toMatchObject({ to: 'Wf' });
    const both = rowsOf(pair, [N1, N4, table('pch', 'p', 1), table('nlvt', 'n', 1)]);
    expect(Object.keys(messagesOf(both))).toEqual(['Wf', 'blocks.0']);
    // One number corrects both, so the line names it once.
    expect(both.toCorrect.map(({ to }) => to)).toEqual(['Wf']);
    // Another finger width for it is one for the sheet, and the transistors of the sheet get their own.
    expect(rowsOf(typed(placed, [WF, '1u']), tables).toCorrect.map(({ to }) => to)).toEqual(['Wf']);
  });
});
