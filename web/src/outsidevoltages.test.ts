// What stands beside the voltages from outside the circuit, on a cascode with a resistor as its load.

import type { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { linesOf, shown, withSpaces, wired } from './filevalues.fixtures';
import type { OutsideRow } from './filerows';
import { htmlPlain } from './labels';
import {
  limitNames,
  limitTitle,
  pastSupplies,
  supplyQuestion,
  voltagesOf,
} from './outsidevoltages';
import { pairOf } from './pairs.fixtures';
import { setOutside, supplyField } from './partforms';
import { choiceRowsOf } from './topologyrows';

type FileSheet = sheetFile.FileSheet;

/** The gate of M2 needs about 1 V. */
const cascode = (over: Partial<Record<keyof FileSheet, unknown>> = {}): FileSheet =>
  ({
    formatVersion: 3,
    title: 'cascode',
    supplies: ['vdd'],
    imposed: { vdd: 0.9, in: 'find', cas: 'find' },
    transistors: [
      { ...wired('M1', 'n', 'x in gnd gnd'), L: 5e-7, W: 1e-5 },
      { ...wired('M2', 'n', 'out cas x gnd'), L: 5e-7, W: 1e-6 },
    ],
    elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 1e4 }],
    required: { 'V(x)': 0.3, 'M1.id': 2e-5 },
    ...over,
  }) as FileSheet;
const named = (range?: { min?: number; max?: number }): FileSheet =>
  cascode({
    params: [{ name: 'V_cas', owner: 'choice', value: 'find', unit: 'V', ...(range && { range }) }],
    imposed: { vdd: 0.9, in: 'find', cas: 'V_cas' },
  });
const rowOf = ({ rows }: Pick<ReturnType<typeof shown>, 'rows'>, node: string): OutsideRow =>
  rows.outside.find(({ nodes }) => nodes?.includes(node))!;
const plain = (html: string): string => withSpaces(htmlPlain(html));
/** What stands under the field of a node: its equation, or else words. */
const givenAt = (at: ReturnType<typeof shown>, node: string): string | undefined => {
  const giver = at.values.giverOf(rowOf(at, node).field);
  return giver?.equation ? plain(giver.equation.html) : giver?.says;
};

describe('a voltage that the tool finds', () => {
  it('has the sum that gives it, with where each part is from', () => {
    const listAt = (sheet: FileSheet): string[] => {
      const at = shown(sheet);
      return linesOf(at.values.giverOf(rowOf(at, 'cas').field)!.equation!.list()).slice(1);
    };
    expect(listAt(cascode())).toMatchInlineSnapshot(`
      [
        "M2__vgs + V(x)",
        "VGS of M2 | table at ID/W 20 µA/µm, L 500 nm, VDS 400 mV, VSB 300 mV | 680.4 mV",
        "V(x) | typed | 300 mV",
      ]
    `);
    expect(listAt(named())).toEqual(listAt(cascode()));
    expect(givenAt(shown(cascode()), 'cas')).toBe('VGS,M2+V(x)');
    expect(givenAt(shown(cascode()), 'in')).toBe('VGS,M1');
  });

  it('is an input, with a range that is not typed yet', () => {
    const at = shown(cascode());
    const { isInput, field } = rowOf(at, 'cas');
    expect(isInput).toBe(true);
    expect(field.range).toBeUndefined();
    expect(field.rangePath).toEqual(['imposed', 'cas', 'range']);
    expect(rowOf(at, 'vdd').isInput).toBe(false);
  });

  it('says that a requirement sets it, in the words of the rows', () => {
    const asked = (required: object) =>
      shown(
        cascode({
          imposed: { vdd: 0.9, in: 'find' },
          transistors: [{ ...wired('M1', 'n', 'vdd in gnd gnd'), L: 5e-7, W: 1e-5 }],
          elements: [],
          equations: [{ name: 'gm_all', expr: 'M1.gm + M1.gmb' }],
          required,
        }),
      );
    // A gm sizes M1 with its width.
    expect(givenAt(asked({ 'M1.gm': 2e-4 }), 'in')).toBe('VGS,M1');
    const at = asked({ gm_all: 2e-4 });
    const { field } = rowOf(at, 'in');
    expect(at.values.valueFor('V(in)')).toHaveProperty('html');
    expect(at.values.giverOf(field)).toBeUndefined();
    expect(at.rows.notes.get(field.id)?.says).toBe('sets it');
  });

  it('is marked where it lies outside its limit or its range', () => {
    const missAt = (sheet: FileSheet) => {
      const at = shown(sheet);
      return at.values.missOf(rowOf(at, 'cas').field);
    };
    expect(missAt(cascode())).toEqual({ isNear: false });
    expect(missAt(named())).toEqual({ isNear: false });
    expect(missAt(named({ max: 0.95 }))).toEqual({ isNear: false });
    expect(missAt(named({ max: 1.2 }))).toBeUndefined();
    expect(missAt(cascode({ imposed: { vdd: 1.8, in: 'find', cas: 'find' } }))).toBeUndefined();
  });

  it('has the place in its mark where only another point misses the limit', () => {
    const VDD = { name: 'VDD', owner: 'spec', value: 1.2, unit: 'V' };
    const params = [{ ...VDD, operatingRange: { min: 0.9, max: 1.3 } }];
    const at = shown(cascode({ params, imposed: { vdd: 'VDD', in: 'find', cas: 'find' } }));
    expect(at.values.missOf(rowOf(at, 'cas').field)?.whereHtml).toContain('lo');
  });
});

describe('the limit of the inputs', () => {
  const limitOf = (sheet: FileSheet) => {
    const { counted } = shown(sheet);
    return limitNames(
      counted,
      voltagesOf(counted, () => undefined),
    );
  };

  it('names the lowest and the highest supply', () => {
    expect(limitOf(cascode())).toEqual(['0', 'vdd']);
    const imposed = { vdd: 0.9, vss: -0.9, in: 'find', cas: 'find' };
    expect(limitOf(cascode({ supplies: ['vdd', 'vss'], imposed }))).toEqual(['vss', 'vdd']);
    expect(limitTitle(['0', 'vdd'])).toBe(
      'From ground to the supply vdd. Press to type a range for this input.',
    );
  });

  it('is absent without a supply', () => {
    expect(limitOf(cascode({ supplies: undefined }))).toBeNull();
    expect(limitOf(cascode({ supplies: [] }))).toBeNull();
    expect(limitTitle(null)).toBe('Press to type a range for this input.');
  });

  it('stands at an empty end of the range of a choice', () => {
    const ends = (supplies?: string[]) => {
      const { counted } = shown({ ...named(), supplies });
      return choiceRowsOf(counted).find(({ choice }) => choice.name === 'V_cas')?.endedBy;
    };
    expect(ends(['vdd'])).toEqual(['0', 'vdd']);
    expect(ends()).toEqual(['supply', 'supply']);
  });
});

describe('a typed voltage past the supplies', () => {
  const said = (cas: number, vdd = 0.9): string | undefined => {
    const { counted, values } = shown(cascode({ imposed: { vdd, in: 'find', cas } }));
    return pastSupplies(counted, values.points).get('cas');
  };

  it('says so', () => {
    expect(said(1.05)).toBe('above the supply vdd');
    expect(said(-0.1)).toBe('below ground');
    expect(said(0.8)).toBeUndefined();
  });
});

describe('a sheet that says nothing about its supplies', () => {
  /** With a transistor as its load, whose body shows which node can be the supply. */
  const loaded = {
    supplies: undefined,
    imposed: { vdd: 0.9, in: 'find', cas: 'find', bp: 'find' },
    transistors: [
      ...cascode().transistors!,
      { ...wired('M3', 'p', 'out bp vdd vdd'), L: 5e-7, W: 2e-5 },
    ],
    elements: [],
    required: { 'V(x)': 0.3, 'V(out)': 0.6, 'M1.id': 2e-5 },
  };
  const asked = (over: Partial<Record<keyof FileSheet, unknown>> = {}) => {
    const { counted, rows, values } = shown(cascode({ ...loaded, ...over }));
    return supplyQuestion(counted, rows.outside, values.pastTyped);
  };

  it('asks at the first voltage that lies above every typed one', () => {
    const { at, message } = asked()!;
    expect(at).toBe('imposed.cas');
    expect(plain(message.html)).toMatch(/^\d+(\.\d+)? mV is above every typed voltage\.$/);
    expect(message.fixes.map(({ html }) => html)).toEqual(['vdd is the supply', 'no supply']);
  });

  it('names the supplies with one press', () => {
    const suppliesAfter = (k: number) => {
      const change = asked()!.message.fixes[k].change();
      return 'pair' in change ? change.pair.sheet.supplies : change;
    };
    expect(suppliesAfter(0)).toEqual(['vdd']);
    expect(suppliesAfter(1)).toEqual([]);
  });

  it('asks nothing where the sheet has an answer, or where no voltage is above', () => {
    expect(asked({ supplies: [] })).toBeUndefined();
    expect(asked({ supplies: ['vdd'] })).toBeUndefined();
    expect(asked({ imposed: { ...loaded.imposed, vdd: 1.8 } })).toBeUndefined();
  });

  it('names no node as the supply where the body of no transistor is on it', () => {
    const { imposed, transistors, elements, required } = cascode();
    const { message } = asked({ imposed, transistors, elements, required })!;
    expect(message.fixes.map(({ html }) => html)).toEqual(['no supply']);
  });
});

describe('the field that names a supply', () => {
  it('adds the node to the supplies of the sheet and takes it out', () => {
    const pair = pairOf(cascode());
    const row = rowOf(shown(pair), 'vdd');
    expect(supplyField(pair.sheet, row.nodes!).value).toBe('yes');
    const after = (now: sheetFile.Pair, text: string): sheetFile.Pair => {
      const change = setOutside(now, row, 'supply', text);
      if (!('pair' in change)) throw new Error('refused');
      return change.pair;
    };
    const without = after(pair, 'no');
    expect(without.sheet.supplies).toEqual([]);
    expect(supplyField(without.sheet, row.nodes!).value).toBe('no');
    expect(after(without, 'yes').sheet.supplies).toEqual(['vdd']);
  });
});
