// The two inputs of a differential pair as one value: a netlist with two equal sources gives it, a range
// moves both gates, `untieInputs` gives each input a value of its own, and `tieInputs` makes them one.

import { describe, expect, it } from 'vitest';
import { compareNetlist, comparisonOutcome, spiceModelFacts } from '../../netlist';
import { circuitOf } from '../../netlist/compare.fixtures';
import { countStatements } from '../count';
import { runSheet } from '../index';
import { table } from '../library.fixtures';
import { sizedNetlist, spiceText } from '../spice';
import { rename, takeWidths, tieInputs, typeValue, untieInputs, type Change } from './change';
import type { FileParam, FileSheet } from './form';
import { sheetFromNetlist } from './fromnetlist';
import { otaNetlist } from './fromnetlist.fixtures';
import { tiedInputs, untiedInputs } from './outside';
import { readSheet } from './read';

/** The tables that are loaded have no finger as wide as those of the netlist, so the sheet states none. */
const facts = (model: string) => ({ ...spiceModelFacts(model), fingers: [5e-7] });
const imported = (vinp?: string, vinn?: string): FileSheet =>
  sheetFromNetlist(otaNetlist(vinp, vinn), { facts }).file!;

const made = (change: Change): FileSheet => {
  if ('refused' in change) throw new Error(change.refused);
  expect(readSheet(change.file).findings).toEqual([]);
  return change.file;
};
const tiesOf = (file: FileSheet): string[][] => tiedInputs(file, readSheet(file).lines!);
const untiedOf = (file: FileSheet): [string, string][] => [
  ...untiedInputs(file, readSheet(file).lines!),
];
const paramOf = (file: FileSheet, node: string): FileParam =>
  file.params!.find(({ name }) => name === file.imposed![node])!;
const inputs = ({ imposed: { vinp, vinn } = {} }: FileSheet) => ({ vinp, vinn });
const type = (file: FileSheet, text: string, node = 'vinp'): FileSheet =>
  made(typeValue(file, ['imposed', node], text));

/** The sheet with a gm/ID for each transistor that starts a tie. */
const sized = (file: FileSheet): FileSheet => {
  const points: Record<string, number> = { M1: 15, M3: 10, M6: 10 };
  const transistors = file.transistors!.map((t) =>
    points[t.name] ? { ...t, gm_id: points[t.name] } : t,
  ) as FileSheet['transistors'];
  return { ...file, transistors };
};

/** The sheet with a range that the first input must work over. */
const ranged = (file: FileSheet): FileSheet => ({
  ...file,
  params: file.params!.map((p) =>
    p === paramOf(file, 'vinp') ? { ...p, operatingRange: { min: 1, max: 1.2 } } : p,
  ) as FileSheet['params'],
});

describe('two equal sources at the inputs of a pair', () => {
  it('are one value of the sheet, and any others stay two', () => {
    expect(inputs(imported())).toEqual({ vinp: 'V2', vinn: 'V2' });
    expect(imported().params!.map(({ name }) => name)).not.toContain('V3');
    expect(tiesOf(imported())).toEqual([['vinp', 'vinn']]);
    for (const [a, b] of [
      ['1.1', '1.2'],
      ['1.1', '{vcm}'],
    ]) {
      expect(inputs(imported(a, b))).toEqual({ vinp: 'V2', vinn: 'V3' });
      expect(tiesOf(imported(a, b))).toEqual([]);
    }
  });

  it('are still two sources in the exported netlist, which has the same circuit', () => {
    const { file, stated } = sheetFromNetlist(otaNetlist());
    const widths = Object.fromEntries(Object.entries(stated).map(([name, { W }]) => [name, W!]));
    const { lines } = readSheet(made(takeWidths(file!, widths)));
    const net = sizedNetlist(lines!, runSheet(lines!, table));
    const text = spiceText(net);
    expect(text).toMatch(/^Vvinp vinp 0 +1\.1$/m);
    expect(text).toMatch(/^Vvinn vinn 0 +1\.1$/m);
    const compared = compareNetlist(lines!, net, circuitOf(otaNetlist()));
    expect(comparisonOutcome(compared, 'ota.sp').text).toMatch(/^same circuit as ota\.sp/);
  });
});

describe('the value of both inputs', () => {
  it('moves both gates over a range', () => {
    const { rangeEnds } = runSheet(readSheet(ranged(sized(imported()))).lines!, table);
    const gates = rangeEnds!.map(({ nodes }) =>
      ['vinp', 'vinn'].map((node) => nodes!.levels[node].level),
    );
    expect(gates).toEqual([
      [1, 1],
      [1.2, 1.2],
    ]);
  });

  it('is two equal ones after they are untied, and one again after the name is typed', () => {
    const file = ranged(imported());
    const apart = made(untieInputs(file, 'vinp'));
    expect(inputs(apart)).toEqual({ vinp: 'V2', vinn: 'V_vinn' });
    expect(paramOf(apart, 'vinn')).toEqual({ ...paramOf(file, 'vinp'), name: 'V_vinn' });
    expect(tiesOf(apart)).toEqual([]);
    expect(untieInputs(apart, 'vinp')).toHaveProperty('refused');
    const again = type(made(untieInputs(imported(), 'vinn')), 'V2', 'vinp');
    expect(inputs(again)).toEqual({ vinp: 'V2', vinn: 'V2' });
    expect(again.params).toEqual(imported().params);
  });

  it('stays one value while it is empty or an expression', () => {
    const file = imported();
    const empty = type(file, '');
    expect(inputs(empty)).toEqual({ vinp: 'V_vinp', vinn: 'V_vinp' });
    expect(paramOf(empty, 'vinp').value).toBeUndefined();
    expect(paramOf(type(empty, '1'), 'vinn').value).toBe(1);
    const { left } = countStatements(readSheet(empty).lines!);
    expect(left.filter(({ at }) => /vin/.test(at.name))).toHaveLength(1);

    const written = type(file, 'V1/2');
    expect(tiesOf(written)).toEqual([['vinp', 'vinn']]);
    expect(written.equations).toEqual([{ name: 'V_vinp', expr: 'V1/2', unit: 'V' }]);
    const apart = made(untieInputs(written, 'vinp'));
    expect(inputs(apart)).toEqual({ vinp: 'V_vinp', vinn: 'V_vinn' });
    expect(apart.equations!.map(({ expr }) => expr)).toEqual(['V1/2', 'V1/2']);
  });

  it('stays where the name of the value is typed again, and an expression with it stands in one field', () => {
    for (const file of [imported(), ranged(imported())])
      for (const node of ['vinp', 'vinn']) {
        expect(type(file, 'V2', node)).toEqual(file);
        const off = type(file, 'V2 + 1m', node);
        expect(inputs(off)).toEqual({ vinp: 'V2', vinn: 'V2', [node]: 'V2 + 1m' });
        expect(off.params).toEqual(file.params);
      }
  });

  it('names the value of the sheet where its range allows only a number', () => {
    expect(typeValue(ranged(imported()), ['imposed', 'vinn'], 'V1/2')).toEqual({
      refused: 'V2 has a range, so it takes a number. Remove the range first.',
    });
  });

  it('is left to one input where the tool finds the other one', () => {
    expect(inputs(type(imported(), 'find'))).toEqual({ vinp: 'find', vinn: 'V2' });
  });

  it('keeps the name that a designer gave it where something else reads it', () => {
    const file = made(rename(imported(), 'value', 'V2', 'CM'));
    const read = { ...file, equations: [{ name: 'half', expr: 'CM/2' }] };
    expect(inputs(type(read, '1'))).toEqual({ vinp: 'CM', vinn: 'CM' });
    const empty = type(read, '');
    expect(inputs(empty)).toEqual({ vinp: 'V_vinp', vinn: 'V_vinp' });
    expect(empty.params!.find(({ name }) => name === 'CM')!.value).toBe(1.1);
  });
});

describe('two values at the inputs of a pair', () => {
  it('become the value of the first input', () => {
    const file = imported('1.1', '1.1005');
    expect(untiedOf(file)).toEqual([['vinn', 'vinp']]);
    expect(made(tieInputs(file, 'vinn'))).toEqual(imported());
    expect(tieInputs(file, 'vinp')).toHaveProperty('refused');
    expect(untiedOf(imported())).toEqual([]);
    expect(tieInputs(imported(), 'vinn')).toHaveProperty('refused');
  });

  it('are one again after an input is untied or gets an expression', () => {
    const file = ranged(imported());
    expect(made(tieInputs(made(untieInputs(file, 'vinp')), 'vinn'))).toEqual(file);
    expect(made(tieInputs(type(file, 'V2 + 1m', 'vinn'), 'vinn'))).toEqual(file);
  });

  it('stay two where the tool finds one of them, or one has no value', () => {
    for (const node of ['vinp', 'vinn'])
      expect(untiedOf(type(imported('1.1', '1.2'), 'find', node))).toEqual([]);
    const { vinn: _, ...imposed } = imported('1.1', '1.2').imposed!;
    expect(untiedOf({ ...imported('1.1', '1.2'), imposed })).toEqual([]);
  });

  it('keep the second number in the sheet while an equation reads it', () => {
    const file = { ...imported('1.1', '1.2'), equations: [{ name: 'half', expr: 'V3/2' }] };
    const tied = made(tieInputs(file, 'vinn'));
    expect(inputs(tied)).toEqual({ vinp: 'V2', vinn: 'V2' });
    expect(tied.params).toEqual(file.params);
  });

  it('take a third input with them that has the second value', () => {
    const file = imported('1.1', '1.2');
    const M2 = file.transistors!.find(({ name }) => name === 'M2')!;
    const three: FileSheet = {
      ...file,
      imposed: { ...file.imposed, vinx: 'V3' },
      transistors: [...file.transistors!, { ...M2, name: 'M7', g: 'vinx' }],
    };
    expect(tiesOf(three)).toEqual([['vinn', 'vinx']]);
    expect(made(tieInputs(three, 'vinn')).imposed).toMatchObject({
      vinp: 'V2',
      vinn: 'V2',
      vinx: 'V2',
    });
  });
});
