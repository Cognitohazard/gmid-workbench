import type { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { htmlPlain } from './labels';
import { fingerSections } from './wholerows';

type FingersOf = sheetFile.FingersOf;

const plain = (html: string): string => htmlPlain(html).replaceAll('\u00a0', ' ');
/** The sections as a reader sees them, one line for each row and each ratio. */
const shown = (...groups: FingersOf[][]): string[] =>
  fingerSections({ groups }).flatMap(({ title, groups: all }) => [
    plain(title),
    ...all.flatMap(({ rows, ratios }) => [
      ...rows.map(({ nameHtml, one, other, difference }) =>
        [
          nameHtml,
          'html' in one && one.html,
          'html' in other ? other.html : 'reasonHtml' in other && other.reasonHtml,
          difference,
        ]
          .filter(Boolean)
          .map((part) => plain(String(part)))
          .join(' | '),
      ),
      ...ratios,
    ]),
  ]);
const of = (name: string, count: number, whole: number, over: Partial<FingersOf> = {}) => ({
  ...{ name, width: 1e-6, count, whole },
  ...over,
});

describe('the rows of whole fingers', () => {
  it('have one row for the transistors of a group with one number of fingers', () => {
    expect(
      shown(
        [of('M1', 9.6, 10), of('M2', 9.6, 10)],
        [of('M3', 12.02, 12), of('M4', 12.02, 12)],
        [of('M6', 2.5, 3), of('M5', 10, 12)],
      ),
    ).toMatchInlineSnapshot(`
      [
        "fingers of 1 µm",
        "M1, M2 | 9.6 | 10 | +4 %",
        "M3, M4 | 12.02 | 12 | −0.2 %",
        "M6 | 2.5 | 3 | +20 %",
        "M5 | 10 | 12 | +20 %",
      ]
    `);
  });

  it('stand under the width of the finger that each transistor has', () => {
    const wide = { width: 4e-6 };
    expect(shown([of('M1', 2.4, 2, wide), of('M2', 9.6, 10)], [of('M3', 1.7, 2, wide)]))
      .toMatchInlineSnapshot(`
      [
        "fingers of 4 µm",
        "M1 | 2.4 | 2 | −17 %",
        "M3 | 1.7 | 2 | +18 %",
        "fingers of 1 µm",
        "M2 | 9.6 | 10 | +4 %",
      ]
    `);
  });

  it('name the ratio of two widths that whole fingers do not give', () => {
    expect(shown([of('M3', 2.9, 3), of('M4', 1.37 * 2.9, 4)])).toMatchInlineSnapshot(`
      [
        "fingers of 1 µm",
        "M3 | 2.9 | 3 | +3 %",
        "M4 | 3.973 | 4 | +1 %",
        "ratio 1.37 asked, 4 to 3 fingers give 1.333",
      ]
    `);
    const [M1, M2, M3] = [of('M1', 2.2, 2), of('M2', 3.3, 3), of('M3', 2.75, 3)];
    expect(shown([M1, M2, M3])).toMatchInlineSnapshot(`
      [
        "fingers of 1 µm",
        "M1 | 2.2 | 2 | −9 %",
        "M2 | 3.3 | 3 | −9 %",
        "M3 | 2.75 | 3 | +9 %",
        "M3: ratio 1.25 asked, 3 to 2 fingers give 1.5",
      ]
    `);
  });

  it('say why a transistor stays, unless its number is whole', () => {
    const others = ['casc_p', 'cbn.casc'];
    const stays = (why: sheetFile.Stays) => ({ stays: why });
    const by = { by: 'value', value: 'gm_id_casc', others } as const;
    const expression = (quantity: string, expr: string) =>
      stays({ by: 'expression', quantity, expr });
    expect(
      shown(
        [of('casc_n', 3.4, 3, stays(by)), of('casc_m', 3.4, 3, stays(by))],
        [of('p', 5.61, 6, stays({ by: 'circuit' }))],
        [of('bias.ref', 1.2, 1, stays({ by: 'block', block: 'bias' }))],
        [of('M7', 6.6, 7, expression('W', '3*W_unit'))],
        [of('M8', 6.6, 7, expression('gm_id', 'gm_id_n/2'))],
        [of('M9', 6.6, 7, expression('nf', '3.3*n_unit'))],
        [of('M10', 6, 6, expression('W', '3*W_unit'))],
      ),
    ).toMatchInlineSnapshot(`
      [
        "fingers of 1 µm",
        "casc_n, casc_m | 3.4 | shares gm_id_casc with casc_p and cbn.casc",
        "p | 5.61 | W follows from the circuit",
        "bias.ref | 1.2 | set in bias",
        "M7 | 6.6 | W is 3*W_unit",
        "M8 | 6.6 | gm/ID is gm_id_n/2",
        "M9 | 6.6 | the number of fingers is 3.3*n_unit",
        "M10 | 6 | 6 | 0 %",
      ]
    `);
  });
});
