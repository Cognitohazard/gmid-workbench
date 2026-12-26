// A design on another version of its sheet: what is left out of it, and what the comparison lists.

import { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { htmlPlain } from './labels';
import { movedTo, versionGroups } from './newerversion';
import { pairOf } from './pairs.fixtures';

/** A pair of transistors on a current source, with its load. */
const amplifier = (over: object = {}) =>
  pairOf({
    formatVersion: sheetFile.FILE_VERSION,
    title: 'OTA',
    params: [{ name: 'VDD', owner: 'spec', value: 1.8, unit: 'V' }],
    imposed: { vdd: 'VDD' },
    transistors: [
      { ...{ name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' }, L: 5e-7, gm_id: 15 },
      { ...{ name: 'M2', type: 'p', d: 'out', g: 'x', s: 'vdd', b: 'vdd' }, L: 1e-6, gm_id: 10 },
    ],
    equations: [{ name: 'Rout', expr: 'M1.ro' }],
    ...over,
  });
const typed = amplifier();
/** The text without its no-break spaces. */
const text = (html: string): string => htmlPlain(html).replaceAll('\u00a0', ' ');
/** The rows of each group that has some, as text. */
const listed = (one: sheetFile.Pair, other: sheetFile.Pair) =>
  Object.fromEntries(
    versionGroups(one, other).flatMap(({ title, rows }) =>
      rows.length
        ? [
            [
              title,
              rows.map((r) => text([r.quantityHtml, r.nameHtml].filter(Boolean).join(' of '))),
            ],
          ]
        : [],
    ),
  );

describe('a design on a newer version of its sheet', () => {
  it('keeps every number that has a place there', () => {
    const newer = amplifier({ equations: [{ name: 'Rout', expr: 'par(M1.ro, M2.ro)' }] }).sheet;
    const moved = movedTo(typed, newer);
    expect(moved).toEqual({ pair: { sheet: newer, design: typed.design }, takenOutHtml: '' });
    expect(listed(typed, moved.pair)).toEqual({ equations: ['Rout'] });
  });

  it('leaves out a number that the sheet sets itself, or has no part for', () => {
    const [m1, m2] = typed.sheet.transistors!;
    const newer = { ...typed.sheet, transistors: [m1, { ...m2, L: 'M1.L' }] };
    const tied = movedTo(typed, newer);
    expect(text(tied.takenOutHtml)).toBe('L of M2 1 µm');
    expect(sheetFile.readSheet(newer, tied.pair.design).findings).toEqual([]);
    expect(listed(typed, tied.pair)).toEqual({ transistors: ['L of M2'] });

    const alone = movedTo(typed, { ...typed.sheet, transistors: [m1] });
    expect(text(alone.takenOutHtml)).toBe('L of M2 1 µm, gm/ID of M2 10');
    expect(Object.keys(alone.pair.design.values!)).not.toContain('M2.L');
  });

  it('keeps a number whose range alone finds no place', () => {
    const range = { min: 1.6, max: 2 };
    const values = { ...typed.design.values, VDD: { value: 1.8, operatingRange: range } };
    const { name, unit } = typed.sheet.params![0];
    const params = [{ name, unit, owner: 'choice' as const }];
    const { pair, takenOutHtml } = movedTo(
      { sheet: typed.sheet, design: { ...typed.design, values } },
      { ...typed.sheet, params },
    );
    expect(pair.design.values!.VDD).toEqual({ value: 1.8 });
    expect(text(takenOutHtml)).toBe('range of V(vdd) 1.6 V to 2 V');
  });

  it('keeps what had no place in the earlier version either', () => {
    const design = { ...typed.design, values: { ...typed.design.values, 'M9.L': 1e-6 } };
    const newer = amplifier({ equations: [] }).sheet;
    expect(movedTo({ sheet: typed.sheet, design }, newer)).toEqual({
      pair: { sheet: newer, design },
      takenOutHtml: '',
    });
  });
});
