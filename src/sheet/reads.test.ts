// A table that holds only the channel part of the gate capacitance is named once on a run, with the
// parts of the sheet that read it.

import { describe, expect, it } from 'vitest';
import { withGateCapacitance } from '../derive';
import { generateDemoDevice, withColumns } from '../demo';
import { runCaveats } from '../picker';
import { runSheet, type SheetDoc, type SheetResult } from './index';

const demo = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.05 } });
const W = demo.meta.W as number;
const channel = withGateCapacitance(withColumns(demo, { cgd: 1e-14 * W }));
const total = withGateCapacitance(withColumns(demo, { cgd: 3e-10 * W }));

const device = (extra: Partial<SheetDoc> = {}): SheetDoc => ({
  title: 'one device',
  polarity: 'n',
  params: [],
  givens: { L: '5e-7', id: '1e-5', gm_id: '12', vds: '0.6', vsb: '0' },
  equations: [],
  checks: [],
  ...extra,
});
const said = (res: SheetResult) =>
  res.warnings.filter((w) => w.rule === 'sheet-channel-capacitance');

describe('a table with only the channel part of the gate capacitance', () => {
  it('is named once, with every part of the tree that reads it', () => {
    const doc = device({
      title: 'two devices',
      equations: [
        { name: 'C_in', expr: 'cgg + 1e-15', unit: 'F' },
        { name: 'A_v', expr: 'gm/gds', unit: '1' },
        { name: 'f_m', expr: 'load__ft', unit: 'Hz' },
      ],
      checks: [
        { id: 'speed', label: 'fT', kind: 'spec', lhs: 'ft', op: '>=', rhs: '1e6' },
        { id: 'gain', label: 'gain', kind: 'spec', lhs: 'A_v', op: '>=', rhs: '1' },
      ],
      blocks: [
        {
          name: 'load',
          params: {},
          doc: device({
            equations: [
              { name: 'tau', expr: 'cgs_est/gm', unit: 's' },
              { name: 'cgs_est', expr: 'cgg*2/3', unit: 'F' },
            ],
            provides: ['ft', 'tau'],
          }),
        },
      ],
    });
    const warnings = said(runSheet(doc, channel));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ severity: 'warning', symbol: channel.id.device });
    expect(warnings[0].message).toBe(
      `table ${channel.id.device} has no overlap capacitance, so cgg, cgs and cgd read low and fT ` +
        'reads high. What reads it here: equation "C_in", check "speed", equation "f_m", ' +
        'block "load": equation "cgs_est". Load a table that holds the total gate capacitance.',
    );
    expect(said(runSheet(doc, total))).toEqual([]);
  });

  it('owes nothing where no part of the sheet reads a capacitance', () => {
    const doc = device({ equations: [{ name: 'A_v', expr: 'gm/gds', unit: '1' }] });
    const res = runSheet(doc, channel);
    expect(res.sizing?.capacitance?.table).toBe(channel.id.device);
    expect(said(res)).toEqual([]);
  });

  it('counts an fT the device is sized for, and an equation in place of the device quantity', () => {
    const sized = device({
      givens: { L: '5e-7', id: '1e-5', ft: '1e9', vds: '0.6', vsb: '0' },
      equations: [
        { name: 'cgg', expr: '2e-15', unit: 'F' },
        { name: 'C_in', expr: 'cgg + 1e-15', unit: 'F' },
      ],
    });
    const res = runSheet(sized, channel);
    expect(said(res).map((w) => w.message)).toEqual([
      expect.stringContaining('What reads it here: the fT the device is sized for.'),
    ]);
    // Said once: the sizer's own note of it is the same fact.
    expect(res.warnings.filter((w) => /no overlap capacitance/.test(w.message))).toHaveLength(1);
  });

  it('is a caveat of a picker candidate', () => {
    const doc = device({ equations: [{ name: 'f', expr: 'ft', unit: 'Hz' }] });
    expect(runCaveats(runSheet(doc, channel), doc)).toEqual({
      sentences: [
        `no overlap capacitance, so cgg reads low and fT reads high: table ${channel.id.device}`,
      ],
      items: 1,
    });
  });
});
