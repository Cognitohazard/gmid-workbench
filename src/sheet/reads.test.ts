// A table that lacks the overlap capacitance or the slope of the flicker noise is named once on a
// run, with the parts of the sheet that read such a figure.

import { describe, expect, it } from 'vitest';
import { withGateCapacitance } from '../derive';
import { generateDemoDevice, withColumns } from '../demo';
import { runCaveats } from '../picker';
import type { DeviceTable } from '../types';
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
    expect(res.sizing?.readerNotes).toMatchObject({
      table: channel.id.device,
      notes: [{ about: 'gate-capacitance' }],
    });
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

describe('the slope of the flicker noise', () => {
  const sloped = (EF: number | undefined, device: string): DeviceTable => {
    const { EF: _ef, ...meta } = demo.meta;
    return {
      ...demo,
      id: { ...demo.id, device },
      meta: EF === undefined ? meta : { ...meta, EF },
    };
  };
  const own = sloped(0.8, 'own');
  const input = sloped(1.2, 'input');
  const none = sloped(undefined, 'none');
  /** A sheet whose one transistor is a block, with the noise over a band at the slope `ef`. */
  const composed = (ef: string): SheetDoc => ({
    title: 'noise of an input device',
    polarity: 'n',
    params: [],
    equations: [{ name: 'v_n', expr: `noise_rms(M1__svth_m, M1__fco, 1, 1e6, ${ef})`, unit: 'V' }],
    checks: [],
    blocks: [
      {
        name: 'M1',
        device: 'input',
        params: {},
        doc: device({ provides: ['svth_m', 'fco', 'ef'] }),
      },
    ],
  });
  const slopeSaid = (res: SheetResult) =>
    res.warnings.filter((w) => w.rule === 'sheet-flicker-slope');

  it('belongs to a device, so a sheet with no transistor of its own has none', () => {
    const at = (name: string) => (name === 'input' ? input : undefined);
    const right = runSheet(composed('M1__ef'), own, at);
    expect(right.values.M1__ef).toBe(1.2);
    expect(right.values.v_n).toBeGreaterThan(0);
    const bare = runSheet(composed('ef'), own, at);
    expect(bare.values.v_n).toBeUndefined();
    expect(bare.warnings.map((w) => w.message)).toContain(
      'Nothing defines ef, which v_n reads. Define ef, or change v_n.',
    );
  });

  it('is 1 for a device on a table that states none, which the sheet says where it reads it', () => {
    const res = runSheet(composed('M1__ef'), own, () => none);
    expect(res.values.M1__ef).toBe(1);
    expect(res.values.v_n).toBeGreaterThan(0);
    expect(slopeSaid(res).map((w) => [w.symbol, w.message])).toEqual([
      [
        'none',
        'table none gives no slope of the flicker noise, so the noise corner and the noise over ' +
          'a band assume a slope of 1. What reads it here: equation "v_n". ' +
          'Add a "# EF:" line with the slope to the table.',
      ],
    ]);
  });

  it('is an argument that the noise over a band cannot leave out', () => {
    const v_n = { name: 'v_n', expr: 'noise_rms(svth_m, fco, 1, 1e6)', unit: 'V' };
    const res = runSheet(device({ equations: [v_n] }), own);
    expect(res.values.v_n).toBeUndefined();
    expect(res.warnings.map((w) => w.message)).toContain(
      'equation "v_n": noise_rms() takes exactly 5 arguments, got 4. ' +
        'The fifth is the slope of the flicker noise, such as ef or M1__ef',
    );
  });

  it('is no caveat of a sheet that reads neither it nor the corner', () => {
    const plain = device({ equations: [{ name: 'v', expr: 'vnth_m', unit: 'V/sqrt(Hz)' }] });
    const res = runSheet(plain, none);
    expect(slopeSaid(res)).toEqual([]);
    expect(runCaveats(res, plain)).toEqual(runCaveats(runSheet(plain, own), plain));
    const corner = device({ equations: [{ name: 'f_c', expr: 'fco', unit: 'Hz' }] });
    expect(runCaveats(runSheet(corner, none), corner).sentences).toContain(
      'no flicker slope, so a slope of 1 is assumed: table none',
    );
  });
});
