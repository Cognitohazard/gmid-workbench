// Each transistor of a sheet file is one line of the sheet: the nodes that it sits on and what the designer
// states about it.

import { describe, expect, it } from 'vitest';
import { evaluateSheet, runSheet } from './index';
import { linesOfFile, m1Of, oneTransistor } from './file/file.fixtures';
import { table } from './library.fixtures';

describe('a transistor of a sheet file', () => {
  it('is diode-connected where its nodes put the gate on the drain', () => {
    const lines = linesOfFile({
      formatVersion: 3,
      title: 'diode',
      transistors: [
        {
          ...{ name: 'M1', type: 'n', d: 'x', g: 'x', s: 'gnd', b: 'gnd' },
          ...{ L: 0.5e-6, id: 1e-6, gm_id: 10 },
        },
      ],
    });
    expect(lines.transistors[0].diode).toBe(true);
    const { vds, vgs } = m1Of(
      evaluateSheet(lines, table, undefined, { operatingPoint: true }),
    ).point!;
    expect(vgs).toBeGreaterThan(0.3);
    expect(vds).toBeCloseTo(vgs, 9);
  });

  it('is not sized above the largest gm/ID of its table, and the sheet says so', () => {
    const res = runSheet(
      linesOfFile(oneTransistor({ L: 0.5e-6, id: 1e-6, gm_id: 60, vds: 0.6 })),
      table,
    );
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(m1Of(res)).toMatchObject({ verdict: { verdict: 'undetermined' } });
  });
});
