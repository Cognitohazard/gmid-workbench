// How a range end is put into words: the quantity and value its `set` fixes, and which end of the
// claimed range it is — never the end's bare name alone.

import { describe, expect, it } from 'vitest';
import { linesOfFile } from './file/file.fixtures';
import { REFS, sheet, table } from './library.fixtures';
import { olderForm } from './lines.fixtures';
import { namingRangeEnds, rangeEndNames, runSheet, type SheetDoc } from './index';

/** A sheet of the older form, which names each end of its range and can set several values at one. */
const doc = (ends: SheetDoc['operatingRange']): SheetDoc =>
  olderForm({
    title: 't',
    polarity: 'n',
    params: [
      { name: 'CM_dc', value: 1.2, unit: 'V' },
      { name: 'CM_lo', value: 0.9, unit: 'V' },
      { name: 'CM_hi', value: 1.5, unit: 'V' },
      { name: 'V_n', value: 0.3, unit: 'V', solveFor: 'CM_dc', min: 0, max: 1 },
    ],
    equations: [],
    checks: [],
    operatingRange: ends,
  });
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
  it('names each end by the value it fixes and which end of the range it is', () => {
    const names = rangeEndNames(
      doc([
        { name: 'cm-lo', set: { CM_dc: 'CM_lo' } },
        { name: 'cm-hi', set: { CM_dc: 'CM_hi' } },
      ]),
    );
    expect([...names]).toEqual([
      ['cm-lo', 'CM_dc\u00a0=\u00a0900\u00a0mV, the low end of the claimed CM_dc range'],
      ['cm-hi', 'CM_dc\u00a0=\u00a01.5\u00a0V, the high end of the claimed CM_dc range'],
    ]);
  });

  it('reads the value the run resolved ahead of the one the document states', () => {
    const d = doc([
      { name: 'cm-lo', set: { CM_dc: 'CM_lo + 0.05' } },
      { name: 'cm-hi', set: { CM_dc: 'CM_hi' } },
    ]);
    // Unresolved, an expression that is not a param or a number is quoted, and with one value
    // unknown no end can be placed.
    expect(rangeEndNames(d).get('cm-lo')).toBe('CM_dc\u00a0=\u00a0CM_lo + 0.05, range end cm-lo');
    expect(rangeEndNames(d).get('cm-hi')).toBe('CM_dc\u00a0=\u00a01.5\u00a0V, range end cm-hi');
    const resolved = rangeEndNames(d, [{ name: 'cm-lo', set: { CM_dc: 0.95 } }]);
    expect(resolved.get('cm-lo')).toBe(
      'CM_dc\u00a0=\u00a0950\u00a0mV, the low end of the claimed CM_dc range',
    );
  });

  it('places no end it cannot tell apart, and never reads a solved param’s stored value', () => {
    expect(rangeEndNames(doc([{ name: 'only', set: { CM_dc: 'CM_lo' } }])).get('only')).toBe(
      'CM_dc\u00a0=\u00a0900\u00a0mV, range end only',
    );
    const tied = rangeEndNames(
      doc([
        { name: 'a', set: { CM_dc: '0.9' } },
        { name: 'b', set: { CM_dc: 'CM_lo' } },
      ]),
    );
    expect(tied.get('a')).toBe('CM_dc\u00a0=\u00a0900\u00a0mV, range end a');
    expect(rangeEndNames(doc([{ name: 's', set: { CM_dc: 'V_n' } }])).get('s')).toBe(
      'CM_dc\u00a0=\u00a0V_n, range end s',
    );
  });

  it('names every quantity an end fixes, placed by the first', () => {
    const names = rangeEndNames(
      doc([
        { name: 'lo', set: { CM_dc: 'CM_lo', CM_hi: '1.4' } },
        { name: 'hi', set: { CM_dc: 'CM_hi' } },
      ]),
    );
    expect(names.get('lo')).toBe(
      'CM_dc\u00a0=\u00a0900\u00a0mV, CM_hi\u00a0=\u00a01.4\u00a0V, the low end of the claimed CM_dc range',
    );
  });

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
    const res = runSheet(five, table, undefined, REFS);
    const names = rangeEndNames(five, res.rangeEnds);
    expect(names.get('CM_dc=lo')).toMatch(/^CM_dc\u00a0=\u00a0[^,]+\u00a0V$/);
    expect(names.get('CM_dc=hi')).toMatch(/^CM_dc\u00a0=\u00a0[^,]+\u00a0V$/);
    expect(names.get('CM_dc=lo')).not.toBe(names.get('CM_dc=hi'));
    expect(namingRangeEnds('range end "CM_dc=hi" moves it; range end "other" too', names)).toBe(
      `range end "CM_dc=hi" (${names.get('CM_dc=hi')}) moves it; range end "other" too`,
    );
  });
});
