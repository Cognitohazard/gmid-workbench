// A table that lacks the overlap capacitance or the slope of the flicker noise is named once on a
// run, with the parts of the sheet that read such a figure.

import { describe, expect, it } from 'vitest';
import { withGateCapacitance } from '../derive';
import { generateDemoDevice, withColumns } from '../demo';
import { runCaveats } from '../picker';
import type { DeviceTable } from '../types';
import { linesOfFile, m1Of, oneTransistor } from './file/file.fixtures';
import type { FileSheet } from './file';
import { runSheet, type SheetResult } from './index';
import type { LinedSheet } from './lines';

const demo = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.05 } });
const W = demo.meta.W as number;
const channel = withGateCapacitance(withColumns(demo, { cgd: 1e-14 * W }));
const total = withGateCapacitance(withColumns(demo, { cgd: 3e-10 * W }));

const STATES = { L: 5e-7, id: 1e-5, gm_id: 12, vds: 0.6, vsb: 0 };
const device = (over: Partial<FileSheet> = {}, states: object = STATES): LinedSheet =>
  linesOfFile(oneTransistor(states, over));
const said = (res: SheetResult) =>
  res.warnings.filter((w) => w.rule === 'sheet-channel-capacitance');

describe('a table with only the channel part of the gate capacitance', () => {
  it('is named once, with every part of the tree that reads it', () => {
    const doc = device({
      title: 'two devices',
      equations: [
        { name: 'C_in', expr: 'M1.cgg + 1e-15', unit: 'F' },
        { name: 'A_v', expr: 'M1.gm/M1.gds', unit: '1' },
        { name: 'f_m', expr: 'load.M1.ft', unit: 'Hz' },
      ],
      checks: [
        { id: 'speed', label: 'fT', kind: 'critical', lhs: 'M1.ft', op: '>=', rhs: 1e6 },
        { id: 'gain', label: 'gain', kind: 'critical', lhs: 'A_v', op: '>=', rhs: 1 },
      ],
      blocks: [{ name: 'load', ref: 'load' }],
      sheets: [
        {
          name: 'load',
          sheet: oneTransistor(STATES, {
            equations: [
              { name: 'tau', expr: 'cgs_est/M1.gm', unit: 's' },
              { name: 'cgs_est', expr: 'M1.cgg*2/3', unit: 'F' },
            ],
            provides: ['M1.ft', 'tau'],
          }),
        },
      ],
    });
    const warnings = said(runSheet(doc, channel));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ severity: 'warning', symbol: channel.id.device });
    expect(warnings[0].message).toBe(
      `table ${channel.id.device} has no overlap capacitance, so cgg, cgs and cgd read low and fT ` +
        'reads high. What reads it here: equation "f_m", block "load": equation "cgs_est", ' +
        'equation "C_in", check "speed". Load a table that holds the total gate capacitance.',
    );
    expect(said(runSheet(doc, total))).toEqual([]);
  });

  it('owes nothing where no part of the sheet reads a capacitance', () => {
    const doc = device({ equations: [{ name: 'A_v', expr: 'M1.gm/M1.gds', unit: '1' }] });
    const res = runSheet(doc, channel);
    expect(m1Of(res).sizing?.readerNotes).toMatchObject({
      table: channel.id.device,
      notes: [{ about: 'gate-capacitance' }],
    });
    expect(said(res)).toEqual([]);
  });

  it('counts an fT the device is sized for, and an equation with the name of a device quantity', () => {
    const sized = device(
      {
        equations: [
          { name: 'cgg', expr: 2e-15, unit: 'F' },
          { name: 'C_in', expr: 'cgg + 1e-15', unit: 'F' },
        ],
      },
      { L: 5e-7, id: 1e-5, ft: 1e9, vds: 0.6, vsb: 0 },
    );
    const res = runSheet(sized, channel);
    expect(said(res).map((w) => w.message)).toEqual([
      expect.stringContaining('What reads it here: the fT transistor "M1" is sized for.'),
    ]);
    // Said once: the sizer's own note of it is the same fact.
    expect(res.warnings.filter((w) => /no overlap capacitance/.test(w.message))).toHaveLength(1);
  });

  it.each(['cgg', 'cgd'])('counts a %s that the device is sized for', (q) => {
    const at = { L: 5e-7, vds: 0.6, vsb: 0 };
    const known = runSheet(device(), channel).values[`M1__${q}`];
    const res = runSheet(device({}, { ...at, id: 1e-5, [q]: known }), channel);
    expect(said(res).map((w) => w.message)).toEqual([
      expect.stringContaining(`What reads it here: the ${q} transistor "M1" is sized for.`),
    ]);
  });

  it('is a caveat of a picker candidate', () => {
    const doc = device({ equations: [{ name: 'f', expr: 'M1.ft', unit: 'Hz' }] });
    expect(runCaveats(runSheet(doc, channel))).toEqual({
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
  /** One transistor on the table `input`, with the noise over a band at the slope `ef`. */
  const composed = (ef: string): LinedSheet =>
    device(
      {
        equations: [
          { name: 'v_n', expr: `noise_rms(M1.svth_m, M1.fco, 1, 1e6, ${ef})`, unit: 'V' },
        ],
      },
      { ...STATES, device: 'input' },
    );
  const slopeSaid = (res: SheetResult) =>
    res.warnings.filter((w) => w.rule === 'sheet-flicker-slope');

  it('belongs to a transistor, so its name alone reads nothing', () => {
    const at = (name: string) => (name === 'input' ? input : undefined);
    const right = runSheet(composed('M1.ef'), own, at);
    expect(right.values.M1__ef).toBe(1.2);
    expect(right.values.v_n).toBeGreaterThan(0);
    const bare = runSheet(composed('ef'), own, at);
    expect(bare.values.v_n).toBeUndefined();
    expect(bare.warnings.map((w) => w.message)).toContain(
      'Nothing defines ef, which v_n reads. Define ef, or change v_n.',
    );
  });

  it('is 1 for a device on a table that states none, which the sheet says where it reads it', () => {
    const res = runSheet(composed('M1.ef'), own, () => none);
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
    const v_n = { name: 'v_n', expr: 'noise_rms(M1.svth_m, M1.fco, 1, 1e6)', unit: 'V' };
    const res = runSheet(device({ equations: [v_n] }), own);
    expect(res.values.v_n).toBeUndefined();
    expect(res.warnings.map((w) => w.message)).toContain(
      'equation "v_n": noise_rms() takes exactly 5 arguments, got 4. ' +
        'The fifth is the slope of the flicker noise, which is ef of the transistor',
    );
  });

  it('is no caveat of a sheet that reads neither it nor the corner', () => {
    const plain = device({ equations: [{ name: 'v', expr: 'M1.vnth_m', unit: 'V/sqrt(Hz)' }] });
    const res = runSheet(plain, none);
    expect(slopeSaid(res)).toEqual([]);
    expect(runCaveats(res)).toEqual(runCaveats(runSheet(plain, own)));
    const corner = device({ equations: [{ name: 'f_c', expr: 'M1.fco', unit: 'Hz' }] });
    expect(runCaveats(runSheet(corner, none)).sentences).toContain(
      'no flicker slope, so a slope of 1 is assumed: table none',
    );
  });
});
