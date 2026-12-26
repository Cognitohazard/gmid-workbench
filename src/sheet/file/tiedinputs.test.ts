// The two inputs of a differential pair as one voltage: a netlist with two equal sources gives it, a range
// moves both gates, `untieInputs` gives each input a voltage of its own, and `tieInputs` makes them one.

import { describe, expect, it } from 'vitest';
import { compareNetlist, comparisonOutcome, spiceModelFacts } from '../../netlist';
import { circuitOf } from '../../netlist/compare.fixtures';
import { countStatements } from '../count';
import type { LinedSheet } from '../lines';
import { runSheet } from '../index';
import { table } from '../library.fixtures';
import { sizedNetlist, spiceText } from '../spice';
import { takeWidths, tieInputs, typeValue, untieInputs, type Change } from './change';
import type { FileDesign, FileSheet } from './form';
import { sheetFromNetlist } from './fromnetlist';
import { otaNetlist } from './fromnetlist.fixtures';
import { tiedInputs, untiedInputs } from './outside';
import { filled, type Pair } from './pair';
import { readSheet } from './read';

/** The tables that are loaded have no finger as wide as those of the netlist, so the sheet states none. */
const facts = (model: string) => ({ ...spiceModelFacts(model), fingers: [5e-7] });
const imported = (vinp?: string, vinn?: string): Pair =>
  sheetFromNetlist(otaNetlist(vinp, vinn), { facts }).pair!;

const linesOf = ({ sheet, design }: Pair): LinedSheet => {
  const { findings, lines } = readSheet(sheet, design);
  expect(findings).toEqual([]);
  return lines!;
};
const made = (change: Change): Pair => {
  if ('refused' in change) throw new Error(change.refused);
  linesOf(change.pair);
  return change.pair;
};
const tiesOf = (p: Pair): string[][] => tiedInputs(filled(p), linesOf(p));
const untiedOf = (p: Pair): [string, string][] => [...untiedInputs(filled(p), linesOf(p))];
/** What the sheet says of the two inputs, and what the design holds for them. */
const inputs = ({ sheet: { imposed: { vinp, vinn } = {} } }: Pair) => ({ vinp, vinn });
const heldAt = ({ design }: Pair) => {
  const { 'V(vinp)': vinp, 'V(vinn)': vinn } = design.values ?? {};
  return { vinp, vinn };
};
const type = (p: Pair, text: string, node = 'vinp', ...key: string[]): Pair =>
  made(typeValue(p, ['imposed', node, ...key], text));
/** The voltage of both inputs stands at the first one. */
const TIED = { vinp: null, vinn: 'V(vinp)' };

/** The pair with other keys in the sheet, or with other values in the design. */
const saying = (p: Pair, keys: Partial<FileSheet>): Pair => ({
  ...p,
  sheet: { ...p.sheet, ...keys },
});
const holding = ({ sheet, design }: Pair, values: FileDesign['values']): Pair => ({
  sheet,
  design: { ...design, values: { ...design.values, ...values } },
});
/** A gm/ID for each transistor that starts a tie. */
const sized = (p: Pair): Pair => holding(p, { 'M1.gm_id': 15, 'M3.gm_id': 10, 'M6.gm_id': 10 });
const RANGE = { operatingRange: { min: 1, max: 1.2 } };
/** A range that the first input must work over. */
const ranged = (p: Pair): Pair => holding(p, { 'V(vinp)': { value: 1.1, ...RANGE } });

describe('two equal sources at the inputs of a pair', () => {
  it('are one voltage of the sheet, and any others stay two', () => {
    expect([inputs(imported()), heldAt(imported())]).toEqual([
      TIED,
      { vinp: 1.1, vinn: undefined },
    ]);
    expect(tiesOf(imported())).toEqual([['vinp', 'vinn']]);
    for (const [a, b, held] of [
      ['1.1', '1.2', { vinp: 1.1, vinn: 1.2 }],
      ['1.1', '{vcm}', { vinp: 1.1, vinn: undefined }],
    ] as const) {
      expect([inputs(imported(a, b)), heldAt(imported(a, b))]).toEqual([
        { vinp: null, vinn: null },
        held,
      ]);
      expect(tiesOf(imported(a, b))).toEqual([]);
    }
  });

  it('are still two sources in the exported netlist, which has the same circuit', () => {
    const { pair, stated } = sheetFromNetlist(otaNetlist());
    const widths = Object.fromEntries(Object.entries(stated).map(([name, { W }]) => [name, W!]));
    const lines = linesOf(made(takeWidths(pair!, widths)));
    const net = sizedNetlist(lines, runSheet(lines, table));
    const text = spiceText(net);
    expect(text).toMatch(/^Vvinp vinp 0 +1\.1$/m);
    expect(text).toMatch(/^Vvinn vinn 0 +1\.1$/m);
    const compared = compareNetlist(lines, net, circuitOf(otaNetlist()));
    expect(comparisonOutcome(compared, 'ota.sp').text).toMatch(/^same circuit as ota\.sp/);
  });
});

describe('the voltage of both inputs', () => {
  it('moves both gates over a range', () => {
    const { rangeEnds } = runSheet(linesOf(ranged(sized(imported()))), table);
    const gates = rangeEnds!.map(({ nodes }) =>
      ['vinp', 'vinn'].map((node) => nodes!.levels[node].level),
    );
    expect(gates).toEqual([
      [1, 1],
      [1.2, 1.2],
    ]);
  });

  it('is two equal ones after they are untied, and one again after the voltage is typed', () => {
    const p = ranged(imported());
    for (const node of ['vinp', 'vinn']) {
      const apart = made(untieInputs(p, node));
      expect(inputs(apart)).toEqual({ vinp: null, vinn: null });
      const held = { value: 1.1, ...RANGE };
      expect(heldAt(apart)).toEqual({ vinp: held, vinn: held });
      expect(tiesOf(apart)).toEqual([]);
      expect(untieInputs(apart, node)).toHaveProperty('refused');
    }
    const again = type(made(untieInputs(imported(), 'vinn')), 'V(vinp)', 'vinn');
    expect(again).toEqual(imported());
  });

  it('stays one while it is empty or an expression', () => {
    const p = imported();
    const empty = type(p, '');
    expect([inputs(empty), heldAt(empty)]).toEqual([TIED, { vinp: undefined, vinn: undefined }]);
    expect(heldAt(type(empty, '1'))).toEqual({ vinp: 1, vinn: undefined });
    const { left } = countStatements(linesOf(empty));
    expect(left.filter(({ at }) => /vin/.test(at.name))).toHaveLength(1);

    const written = type(p, 'V(vdd)/2');
    expect(tiesOf(written)).toEqual([['vinp', 'vinn']]);
    expect(inputs(written)).toEqual({ vinp: 'V(vdd)/2', vinn: 'V(vinp)' });
    const apart = made(untieInputs(written, 'vinp'));
    expect(inputs(apart)).toEqual({ vinp: 'V(vdd)/2', vinn: 'V(vdd)/2' });
  });

  it('takes a number that is typed at the other input', () => {
    const next = type(imported(), '1.2', 'vinn');
    expect([inputs(next), heldAt(next)]).toEqual([TIED, { vinp: 1.2, vinn: undefined }]);
    const range = type(imported(), '1.3', 'vinn', 'operatingRange', 'max');
    expect(heldAt(range).vinp).toEqual({ value: 1.1, operatingRange: { max: 1.3 } });
  });

  it('stays at one input where an expression reads it at the other one', () => {
    for (const p of [imported(), ranged(imported())]) {
      expect(type(p, 'V(vinp)', 'vinn')).toEqual(p);
      const off = type(p, 'V(vinp) + 1m', 'vinn');
      expect(inputs(off)).toEqual({ vinp: null, vinn: 'V(vinp) + 1m' });
      expect(off.design).toEqual(p.design);
    }
  });

  it('is named where its range allows only a number', () => {
    expect(typeValue(ranged(imported()), ['imposed', 'vinn'], 'V(vdd)/2')).toEqual({
      refused: 'V(vinp) has a range, so it takes a number. Remove the range first.',
    });
  });

  it('is left to one input where the tool finds the other one', () => {
    const p = type(imported(), 'find');
    expect(inputs(p)).toEqual({ vinp: null, vinn: null });
    expect(heldAt(p)).toEqual({ vinp: 'find', vinn: 1.1 });
  });

  it('can have a name that something else reads', () => {
    const read = saying(imported(), {
      params: [...imported().sheet.params!, { name: 'CM', owner: 'spec', unit: 'V' }],
      imposed: { ...imported().sheet.imposed, vinp: 'CM', vinn: 'CM' },
      equations: [{ name: 'half', expr: 'CM/2' }],
    });
    const named = holding(read, { CM: 1.1, 'V(vinp)': undefined! });
    const p = { ...named, design: JSON.parse(JSON.stringify(named.design)) as FileDesign };
    expect(tiesOf(p)).toEqual([['vinp', 'vinn']]);
    const typed = type(p, '1');
    expect([inputs(typed), typed.design.values!.CM]).toEqual([{ vinp: 'CM', vinn: 'CM' }, 1]);
    const empty = type(p, '');
    expect([inputs(empty), empty.design.values!.CM]).toEqual([
      { vinp: 'CM', vinn: 'CM' },
      undefined,
    ]);
  });
});

describe('two voltages at the inputs of a pair', () => {
  it('become the voltage of the first input', () => {
    const p = imported('1.1', '1.1005');
    expect(untiedOf(p)).toEqual([['vinn', 'vinp']]);
    expect(made(tieInputs(p, 'vinn'))).toEqual(imported());
    expect(tieInputs(p, 'vinp')).toHaveProperty('refused');
    expect(untiedOf(imported())).toEqual([]);
    expect(tieInputs(imported(), 'vinn')).toHaveProperty('refused');
  });

  it('are one again after an input is untied or gets an expression', () => {
    const p = ranged(imported());
    expect(made(tieInputs(made(untieInputs(p, 'vinp')), 'vinn'))).toEqual(p);
    expect(made(tieInputs(type(p, 'V(vinp) + 1m', 'vinn'), 'vinn'))).toEqual(p);
  });

  it('stay two where the tool finds one of them, or one has no value', () => {
    for (const node of ['vinp', 'vinn'])
      expect(untiedOf(type(imported('1.1', '1.2'), 'find', node))).toEqual([]);
    const { vinn: _, ...imposed } = imported('1.1', '1.2').sheet.imposed!;
    const { 'V(vinn)': __, ...values } = imported('1.1', '1.2').design.values!;
    const { sheet, design } = saying(imported('1.1', '1.2'), { imposed });
    expect(untiedOf({ sheet, design: { ...design, values } })).toEqual([]);
  });

  it('keep a named second number while an equation reads it', () => {
    const p = holding(
      saying(imported('1.1', '1.2'), {
        params: [...imported().sheet.params!, { name: 'V_neg', owner: 'spec', unit: 'V' }],
        imposed: { ...imported('1.1', '1.2').sheet.imposed, vinn: 'V_neg' },
        equations: [{ name: 'half', expr: 'V_neg/2' }],
      }),
      { V_neg: 1.2 },
    );
    const { 'V(vinn)': _, ...values } = p.design.values!;
    const tied = made(tieInputs({ ...p, design: { ...p.design, values } }, 'vinn'));
    expect(inputs(tied)).toEqual(TIED);
    expect([tied.sheet.params, tied.design.values!.V_neg]).toEqual([p.sheet.params, 1.2]);
  });

  it('take a third input with them that has the second voltage', () => {
    const { sheet, design } = imported('1.1', '1.2');
    const M2 = sheet.transistors!.find(({ name }) => name === 'M2')!;
    const three: Pair = {
      sheet: {
        ...sheet,
        imposed: { ...sheet.imposed, vinx: 'V(vinn)' },
        transistors: [...sheet.transistors!, { ...M2, name: 'M7', g: 'vinx' }],
      },
      design,
    };
    expect(tiesOf(three)).toEqual([['vinn', 'vinx']]);
    expect(made(tieInputs(three, 'vinn')).sheet.imposed).toMatchObject({
      vinp: null,
      vinn: 'V(vinp)',
      vinx: 'V(vinp)',
    });
  });
});
