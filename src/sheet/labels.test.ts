import { describe, expect, it } from 'vitest';
import { checkDisplayUnit, checkLabel, checkUnit, paramLabel } from './labels';
import { sanitizeSheet } from './load';
import type { SheetDoc } from './types';

const doc: SheetDoc = {
  title: 'labels',
  polarity: 'n',
  params: [
    { name: 'Av_target', label: 'gain', value: 15, unit: 'V/V', displayUnit: 'dB' },
    { name: 'CL', value: 2e-12, unit: 'F' },
  ],
  equations: [{ name: 'Av', expr: '20', unit: 'V/V' }],
  checks: [
    { id: 'gain-spec', label: 'gain', kind: 'spec', lhs: 'Av', op: '>=', rhs: 'Av_target' },
    { id: 'margin', kind: 'advisory', lhs: 'Av - 1', op: '>=', rhs: '0.1', unit: 'V' },
  ],
};

describe('labels and units of a sheet', () => {
  it('names a parameter and a check in words, else by their scripting names', () => {
    expect(paramLabel(doc.params[0])).toBe('gain');
    expect(paramLabel(doc.params[1])).toBe('CL');
    expect(checkLabel(doc.checks[0])).toBe('gain');
    expect(checkLabel(doc.checks[1])).toBe('margin');
  });

  it('takes a check unit from what it reads, else from the check', () => {
    expect(checkUnit(doc, doc.checks[0])).toBe('V/V');
    expect(checkUnit(doc, doc.checks[1])).toBe('V');
  });

  it('shows a check in the display unit of the parameter it is checked against', () => {
    expect(checkDisplayUnit(doc, doc.checks[0])).toBe('dB');
    expect(checkDisplayUnit(doc, doc.checks[1])).toBeUndefined();
  });

  it('keeps labels and display units through the loader', () => {
    const lost: string[] = [];
    const out = sanitizeSheet(JSON.parse(JSON.stringify(doc)), 0, lost);
    expect(lost).toEqual([]);
    expect(out?.params[0]).toMatchObject({ label: 'gain', displayUnit: 'dB' });
    expect(out?.checks[0]).toMatchObject({ label: 'gain' });
    expect(out?.checks[1]).toMatchObject({ unit: 'V' });
  });
});
