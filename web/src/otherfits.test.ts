// The other transistors that would do in a sheet: their rows, their list and the limit that takes one of them.

import { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { foldedDemo } from '../../src/lookup/fold.fixtures';
import { shown, withSpaces } from './filevalues.fixtures';
import { htmlPlain } from './labels';
import { oneEndOf } from './filefields';
import type { OtherFits } from './otherfits';

type FileSheet = sheetFile.FileSheet;

const GBW = { name: 'GBW', expr: 'M1.gm/(2*pi*(20f + M1.cgg))', unit: 'Hz' };
const stage = (own: object, over: object = {}): FileSheet =>
  ({
    formatVersion: 3,
    title: 'a common-source stage',
    imposed: { vdd: 1.8, d: 0.9, g: 'find' },
    transistors: [
      { ...{ name: 'M1', type: 'n', d: 'd', g: 'g', s: 'gnd', b: 'gnd', region: 'none' }, ...own },
    ],
    ...over,
  }) as FileSheet;
const fitsOf = (...[sheet, ...tables]: Parameters<typeof shown>): OtherFits | undefined =>
  shown(sheet, ...tables).values.fits.get('M1');
const plain = (html = ''): string => withSpaces(htmlPlain(html));

describe('the other transistors of a sheet', () => {
  it('are those that meet the target of a search', () => {
    const { list, others, param } = fitsOf(
      stage({ L: 1e-6, id: 1e-5 }, { equations: [GBW], required: { GBW: 4.5e8 } }),
    )!;
    expect(param).toBe('V(g)');
    expect(plain(list.why)).toBe(
      'Two transistors have a GBW of 450 MHz. The one with the smaller current × area is used.',
    );
    expect(list.rows).toHaveLength(2);
    expect(plain(list.between)).toMatch(
      /^Between them, the GBW is higher, up to 51\d(\.\d)? MHz\. GBW ≥ 450 MHz leaves gm\/ID from /,
    );
    expect(others).toHaveLength(1);
    const [{ valueOf, limit }] = others;
    // A round number near the top between the two, which only the wide one passes.
    expect(limit).toEqual({ quantity: 'gm_id', min: 11 });
    expect(valueOf('gm_id')).toBeGreaterThan(11);
  });

  it('are those with the values that its line states', () => {
    const folded = foldedDemo(0.3, { vds: { min: 0, max: 1.8, step: 0.1 } });
    const stated = stage({ L: 1.8e-7, id: 1e-5, gm_gds: 40 });
    const { list, others, param } = fitsOf(stated, folded)!;
    expect(param).toBeUndefined();
    expect(plain(list.why)).toBe(
      'Three transistors have a gm/gds of 40 and an ID of 10 µA. ' +
        'The one with the smallest current × area is used.',
    );
    expect(others).toHaveLength(2);
    // Each limit leaves its transistor as the one that is used.
    for (const { valueOf, limit } of others) {
      const { quantity, ...range } = limit!;
      const { sheet, design } = sheetFile.split(stated);
      const values = { ...design.values, [`M1.${quantity}`]: { range } };
      const { result } = shown({ sheet, design: { ...design, values } }, folded);
      expect(result.transistors![0].values!.W / valueOf('W')!).toBeCloseTo(1, 6);
    }
  });

  it('have no row where one transistor alone has the values', () => {
    expect(fitsOf(stage({ L: 1e-6, id: 1e-5, gm_id: 12 }))).toBeUndefined();
  });

  it('have no row where several transistors change together, or none changes its gm/ID', () => {
    const two = stage(
      { L: 1e-6, id: 'M2.id' },
      {
        equations: [GBW],
        required: { GBW: 4.5e8, 'M2.id': 1e-5 },
        transistors: [
          { name: 'M1', type: 'n', d: 'd', g: 'g', s: 'gnd', b: 'gnd', L: 1e-6, id: 1e-5 },
          { name: 'M2', type: 'n', d: 'd', g: 'g', s: 'gnd', b: 'gnd', L: 1e-6, id: 2e-5 },
        ],
      },
    );
    const { values, result } = shown(two);
    expect(result.ranges!.flatMap((x) => x.others ?? [])).not.toEqual([]);
    expect([...values.fits.keys()]).toEqual([]);
  });
});

describe('the row of a transistor with a limit on one side', () => {
  const pair = sheetFile.split(
    stage({ L: 1e-6, id: 1e-5 }, { equations: [GBW], required: { GBW: 4.5e8 } }),
  );
  const at = (range: object) =>
    shown({
      ...pair,
      design: { ...pair.design, values: { ...pair.design.values, 'M1.gm_id': { range } } },
    }).rows.groups[0].rows[0].limits;

  it('has the limit, because the rest of the sheet sets the quantity', () => {
    const [{ quantity, range }] = at({ min: 10 });
    expect(quantity).toBe('gm_id');
    expect([range.min.text, range.max.text, oneEndOf(range)]).toEqual(['10', '', 'min']);
    expect(oneEndOf(at({ max: 10 })[0].range)).toBe('max');
    expect(oneEndOf(at({ min: 5, max: 10 })[0].range)).toBeUndefined();
  });
});
