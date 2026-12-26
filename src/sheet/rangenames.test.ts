// How a range end is put into words: the quantity and value its `set` fixes, and which end of the
// claimed range it is — never the end's bare name alone.

import { describe, expect, it } from 'vitest';
import { linesOfFile } from './file/file.fixtures';
import { sheet, table } from './library.fixtures';
import { namingRangeEnds, rangeEndNames, runSheet } from './index';

/** The names of the corners of two ranges, the first one from `min` to `max`. */
const corners = (min: number | string, max: number | string): string[] => [
  ...rangeEndNames(
    linesOfFile({
      formatVersion: 3,
      title: 't',
      params: [
        { name: 'CM_dc', owner: 'spec', value: 1.2, unit: 'V', operatingRange: { min, max } },
        {
          name: 'VDD',
          owner: 'spec',
          value: 1.5,
          unit: 'V',
          operatingRange: { min: 1.4, max: 1.6 },
        },
        { name: 'margin', owner: 'spec', value: 0.2, unit: 'V' },
      ],
    }),
  ).values(),
];

describe('rangeEndNames', () => {
  it('names a corner by its values, and adds which end only where two would read the same', () => {
    const apart = corners(0.9, 1.3);
    expect(apart).toContain('CM_dc\u00a0=\u00a0900\u00a0mV, VDD\u00a0=\u00a01.4\u00a0V');
    expect(new Set(apart).size).toBe(4);
    const same = corners(0.9, 0.9);
    expect(same).toContain(
      'CM_dc\u00a0=\u00a0900\u00a0mV, VDD\u00a0=\u00a01.4\u00a0V (low CM_dc, low VDD)',
    );
    expect(new Set(same).size).toBe(4);
  });

  it('quotes an end that an expression gives, until a run resolves it', () => {
    expect(corners('VDD - margin', 1.5)[0]).toMatch(/^CM_dc\u00a0=\u00a0VDD - margin, VDD/);
  });

  it('names a library sheet’s ends from its run, and says where an end a message quotes is', () => {
    const five = sheet('otas/five-transistor-ota.json');
    const res = runSheet(five, table);
    const names = rangeEndNames(five, res.rangeEnds);
    expect(names.get('CM_dc=lo')).toMatch(/^CM_dc\u00a0=\u00a0[^,]+\u00a0V$/);
    expect(names.get('CM_dc=hi')).toMatch(/^CM_dc\u00a0=\u00a0[^,]+\u00a0V$/);
    expect(names.get('CM_dc=lo')).not.toBe(names.get('CM_dc=hi'));
    expect(namingRangeEnds('range end "CM_dc=hi" moves it; range end "other" too', names)).toBe(
      `range end "CM_dc=hi" (${names.get('CM_dc=hi')}) moves it; range end "other" too`,
    );
  });
});
