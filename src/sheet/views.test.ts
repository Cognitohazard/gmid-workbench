// How each result of a sheet moves with each choice of the designer (the results of sheetSensitivities, and the left
// side of each requirement): its change in percent for 1 % more and for 1 % less of the choice. The test compares it
// with whole runs of its own, on a common-source stage whose gain is gm/gds.

import { describe, it, expect } from 'vitest';
import { generateDemoDevice } from '../demo';
import {
  devicePropertySensitivities,
  evaluateSheet,
  runSheet,
  sheetSensitivities,
  solvedValuesIn,
  withParams,
} from './index';
import type { FileParam, FileSheet } from './file';
import { linesOfFile, oneTransistor } from './file/file.fixtures';
import { linesWithLibrary, sheet, table } from './library.fixtures';
import type { LinedSheet } from './lines';
import { SIDES, withoutRange, type SideValues } from './types';

const dev = generateDemoDevice({
  vds: { min: 0, max: 1.2, step: 0.05 },
  vsb: { min: 0, max: 0.4, step: 0.05 },
});

const VD: FileParam = {
  name: 'VD',
  owner: 'choice',
  value: 0.6,
  unit: 'V',
  range: { min: 0.2, max: 1.5 },
};

/** A common-source stage: one transistor at a stated drain voltage, its gain gm/gds against the
 *  designer's gm/ID and length. */
const stage = (vd = 0.6, m1: object = {}): LinedSheet =>
  linesOfFile({
    formatVersion: 3,
    title: 'common-source stage',
    params: [
      { name: 'gm_id', owner: 'choice', value: 12, range: { min: 6, max: 18 } },
      { name: 'L', owner: 'choice', value: 0.5e-6, unit: 'm', range: { min: 0.2e-6, max: 2e-6 } },
      { ...VD, value: vd } as FileParam,
      { name: 'off', owner: 'choice', value: 0, range: { min: -1, max: 1 } },
    ],
    transistors: [
      { name: 'M1', type: 'n', L: 'L', gm_id: 'gm_id', id: '20u', vds: 'VD', vsb: 0, ...m1 },
    ],
    equations: [
      { name: 'gain', expr: 'M1.gm/M1.gds', unit: 'V/V' },
      { name: 'square', expr: 'gm_id^2' },
      { name: 'shifted', expr: 'off' },
    ],
    checks: [{ id: 'gain-spec', kind: 'critical', lhs: 'gain', op: '>=', rhs: 10 }],
  });

/** The change of a result in percent, from two whole runs: at the design, and with the choice at `to`. */
function changeByRuns(doc: LinedSheet, knob: string, name: string, to: number): number {
  const at = (sheet: LinedSheet) => evaluateSheet(withoutRange(sheet), dev).values[name];
  return 100 * (at(withParams(doc, { [knob]: to })) / at(doc) - 1);
}

describe('the decisions view: how each result moves with each choice', () => {
  const rows = sheetSensitivities(stage(), dev, undefined, { params: ['gm_id', 'L', 'off'] });
  const row = (knob: string) => rows.find((r) => r.param === knob)!;
  const cell = (knob: string, name: string) => row(knob).results.find((r) => r.name === name)!;

  it('gives the change of the gain for 1 % more and for 1 % less, each from two designs', () => {
    for (const [knob, value] of [
      ['gm_id', 12],
      ['L', 0.5e-6],
    ] as const) {
      const c = cell(knob, 'gain');
      expect(c.unit).toBe('V/V');
      for (const [side, to] of [
        ['more', 1.01 * value],
        ['less', 0.99 * value],
      ] as const) {
        expect(row(knob)[side]!.to).toBeCloseTo(to, 12);
        expect(c[side].changePct).toBeCloseTo(changeByRuns(stage(), knob, 'gain', to), 9);
        expect(c[side].delta).toBeCloseTo((c[side].changePct! * c.base) / 100, 9);
      }
    }
    // A longer device has more gain.
    expect(cell('L', 'gain').more.changePct).toBeGreaterThan(0);
    expect(cell('L', 'gain').less.changePct).toBeLessThan(0);
  });

  it('keeps the two sides of a square apart', () => {
    const { more, less } = cell('gm_id', 'square');
    expect(more.changePct).toBeCloseTo(2.01, 9);
    expect(less.changePct).toBeCloseTo(-1.99, 9);
    expect(cell('L', 'square')).toMatchObject({ more: { changePct: 0 }, less: { changePct: 0 } });
  });

  it('takes a length to the next longer and the next shorter one of the table', () => {
    const asked = (next: SideValues) =>
      sheetSensitivities(stage(), dev, undefined, {
        params: ['L', 'gm_id'],
        nextLengths: new Map([['L', next]]),
      });
    const next = { more: 1e-6, less: 0.35e-6 };
    const [length, gmId] = asked(next);
    const gain = length.results.find((r) => r.name === 'gain')!;
    const [check] = length.checks;
    for (const side of SIDES) {
      expect(length[side]).toEqual({ to: next[side] });
      const change = changeByRuns(stage(), 'L', 'gain', next[side]);
      expect(gain[side].changePct).toBeCloseTo(change, 6);
      expect(check[side].changePct).toBeCloseTo(change, 6);
      expect(check[side].delta).toBeCloseTo(gain[side].delta, 9);
    }
    // Every other choice keeps its step of 1 %.
    expect(gmId).toEqual(row('gm_id'));

    // A side without a length has no numbers, and that is no error. The other side keeps its own.
    for (const end of ['table', 'range', 'apart'] as const) {
      const [one] = asked({ more: end, less: 0.35e-6 });
      expect(one.error).toBeUndefined();
      expect(one.more).toEqual({ to: end });
      for (const { more } of [...one.results, ...one.checks]) expect(more).toEqual({ delta: NaN });
      expect(one.results.map(({ less }) => less)).toEqual(length.results.map(({ less }) => less));
    }
  });

  it('gives the reason of the run where the sheet has no numbers at the next length', () => {
    const asked = (m1: object) =>
      sheetSensitivities(stage(0.6, m1), dev, undefined, {
        params: ['L'],
        nextLengths: new Map([['L', { more: 1e-6, less: 0.35e-6 }]]),
      })[0];
    // The square root has no value above 0.7 µm, so the transistor has no current.
    const noCurrent = asked({ id: '20u*sqrt((0.7u - L)/0.2u)' });
    expect(noCurrent.more!.why).toMatch(
      /^The evaluation at L = 1\sµm is not complete, so it is not used\. Transistor M1 cannot be sized,/,
    );
    // The table ends at a V_DS of 1.2 V.
    const beyond = asked({ vds: 'VD*L/0.25u' });
    expect(beyond.more!.why).toMatch(
      /^The evaluation at L = 1\sµm reads a device beyond its table,/,
    );
    expect(beyond.more!.outside).toHaveLength(1);
    for (const { more, less, results } of [noCurrent, beyond]) {
      expect(less).toEqual({ to: 0.35e-6 });
      const gain = results.find(({ name }) => name === 'gain')!;
      expect(gain.more).toEqual({ delta: NaN, why: more!.why });
      expect(gain.less.changePct).toBeLessThan(0);
    }
  });

  it('gives the left side of each requirement its change in percent, and the margin its own', () => {
    const c = row('gm_id').checks.find((k) => k.id === 'gain-spec')!;
    for (const side of SIDES) {
      const gain = cell('gm_id', 'gain')[side];
      expect(c[side].changePct).toBeCloseTo(gain.changePct!, 12);
      expect(c[side].delta).toBeCloseTo(gain.delta, 9);
    }
  });

  it('has no percent for a result that is zero at the design, or for a choice at zero', () => {
    const zero = cell('gm_id', 'shifted');
    expect(zero.base).toBe(0);
    for (const side of SIDES)
      expect(zero[side]).toEqual({
        ...{ delta: 0, why: 'shifted is zero at the design, so it has no relative change.' },
      });
    // The step of `off` comes from its range, and 1 % of zero has no size.
    const knob = cell('off', 'shifted');
    expect([knob.more.delta, knob.less.delta]).toEqual([0.02, -0.02]);
    expect(knob.more.changePct).toBeUndefined();
    expect(row('off').checks[0].more).toMatchObject({
      why: 'off is zero, so a change of it has no relative size.',
    });
  });

  it('has the numbers of one side where the other one reads beyond the table', () => {
    // At V_D = 1.2 V the transistor is at the largest V_DS of the table, and 1 % more is beyond it.
    const [r] = sheetSensitivities(stage(1.2), dev, undefined, { params: ['VD'] });
    expect(r.error).toBeUndefined();
    expect(r.more!.why).toMatch(
      /^The evaluation at VD = 1\.212\sV reads a device beyond its table,/,
    );
    const gain = r.results.find((x) => x.name === 'gain')!;
    expect(gain.more).toEqual({ delta: NaN, why: r.more!.why });
    expect(gain.less.changePct).toBeCloseTo(changeByRuns(stage(1.2), 'VD', 'gain', 1.188), 9);
  });

  it('gives no numbers where the design itself reads beyond its table', () => {
    // At VD = 1.3 V the device is beyond its table at the design itself: no knob has numbers.
    const [r] = sheetSensitivities(stage(1.3), dev, undefined, { params: ['gm_id'] });
    expect(r.results).toEqual([]);
    expect(r.checks).toEqual([]);
  });

  it('gives a solved value and a block’s provided values as rows, in the order the sheet writes them', () => {
    const doc = sheet('stages/cs-amp-diode-load.json');
    const base = runSheet(doc, table);
    const [r] = sheetSensitivities(doc, table, undefined, { params: ['gm_id'] });
    const names = r.results.map((x) => x.name);
    const equations = (doc.equations ?? []).map((e) => e.name);
    expect(names.slice(0, equations.length)).toEqual(equations);
    expect(names[equations.length]).toBe('V(in)');
    const vOut = r.results.find((x) => x.name === 'V(out)')!;
    expect(vOut.unit).toBe('V');
    expect(vOut.base).toBe(base.values['V(out)']);
    expect(Number.isFinite(vOut.more.changePct)).toBe(true);
    expect(names).toContain('load__vgs');
    expect(names.filter((n) => n.includes('__')).every((n) => n in base.values)).toBe(true);
  });
});

/** One transistor with the derived quantities a formula reads, its operating point, and a gate
 *  voltage that bounds the drain voltage it is held at. */
const readerFile = (over: Partial<FileSheet> = {}): FileSheet => ({
  formatVersion: 3,
  title: 'reader',
  params: [
    { name: 'gm_id', owner: 'choice', value: 12, range: { min: 6, max: 18 } },
    { ...VD, range: { min: 0.2, max: 1.1 } } as FileParam,
  ],
  transistors: [{ name: 'M1', type: 'n', L: '0.5u', gm_id: 'gm_id', id: '20u', vds: 'VD', vsb: 0 }],
  equations: [
    { name: 'r_out', expr: 'M1.ro' },
    { name: 'a0', expr: 'M1.av0' },
    { name: 'f_t', expr: 'M1.ft' },
    { name: 'eff', expr: 'M1.gm_id' },
    { name: 'width', expr: 'M1.W' },
    { name: 'gate', expr: 'M1.vgs' },
    { name: 'current', expr: 'M1.id' },
  ],
  checks: [
    { id: 'gain-spec', kind: 'critical', lhs: 'a0', op: '>=', rhs: 10 },
    { id: 'headroom', kind: 'critical', lhs: 'VD', op: '>=', rhs: 'M1.vdsat' },
  ],
  ...over,
});
const reader = (over: Partial<FileSheet> = {}): LinedSheet => linesOfFile(readerFile(over));

/** The change in percent of what is in inverse proportion to a quantity, for 1 % more of it. */
const INVERSE = 100 * (1 / 1.01 - 1);

describe('the device-property view: which property each formula leans on', () => {
  const view = devicePropertySensitivities(reader(), dev);
  const col = (key: string) => view.columns.find((c) => c.key === key && c.device === 'M1')!;
  const cell = (key: string, name: string) => col(key).results.find((r) => r.name === name)!;

  it('moves ro and av0 for 1 % more gds, and ft for 1 % more gm', () => {
    expect(view.error).toBeUndefined();
    expect(cell('gds', 'r_out').changePct).toBeCloseTo(INVERSE, 9);
    expect(cell('gds', 'a0').changePct).toBeCloseTo(INVERSE, 9);
    expect(cell('gm', 'f_t').changePct).toBeCloseTo(1, 9);
    expect(cell('gm', 'a0').changePct).toBeCloseTo(1, 9);
  });

  it('moves a bound gm/ID with gm, though the sizing restored it', () => {
    expect(cell('gm', 'eff').changePct).toBeCloseTo(1, 9);
  });

  it('holds the width, the gate voltage and the current: exactly zero, not read', () => {
    for (const key of ['gm', 'gds', 'cgg'])
      for (const name of ['width', 'gate', 'current']) expect(cell(key, name).changePct).toBe(0);
  });

  // A 0 says that the row does not move, whatever its formula reads. A result that is zero at the
  // design and stays zero has that answer too, not a missing relative change.
  it('gives 0 where a property has no effect on a row that reads it, and on a row that stays zero', () => {
    const doc = reader({
      equations: [
        ...readerFile().equations!,
        { name: 'larger', expr: 'max(VD, M1.gm)' },
        { name: 'nothing', expr: 'VD - VD' },
      ],
    });
    const at = devicePropertySensitivities(doc, dev).columns.find((c) => c.key === 'gm')!;
    for (const name of ['larger', 'nothing'])
      expect(at.results.find((r) => r.name === name)).toEqual({ name, changePct: 0 });
  });

  it('refuses a requirement on voltages or regions, and keeps one that reads a property', () => {
    expect(view.rows.checks).toEqual(['gain-spec']);
    expect(view.refused.map((x) => x.name)).toEqual(['headroom', 'M1.region']);
    expect(view.refused[0].why).toMatch(/^headroom does not move with any small-signal property/);
    expect(col('gds').checks).toEqual([{ id: 'gain-spec', changePct: expect.closeTo(INVERSE, 9) }]);
  });

  it('refuses a property the table does not hold, naming the column', () => {
    const missing = view.columns.find((c) => c.error);
    expect(missing?.error).toBe(`The table of M1 holds no ${missing?.key} column.`);
    expect(missing?.notInTable).toBe(true);
    expect(view.columns.filter((c) => !c.error).map((c) => c.key)).toEqual(
      expect.arrayContaining(['gm', 'gds', 'cgg']),
    );
    expect(view.columns.map((c) => c.key)).not.toContain('id');
    expect(view.columns.map((c) => c.key)).not.toContain('vth');
  });

  it('gives the design itself unchanged with the new options unset', () => {
    const a = evaluateSheet(reader(), dev);
    const b = evaluateSheet(reader(), dev, undefined, {});
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });
});

describe('the solved values of a result', () => {
  const doc = sheet('otas/five-transistor-ota.json');
  const base = evaluateSheet(withoutRange(doc), table);
  const TAIL = 'V(tail)';

  it('have their names in the sheet as keys', () => {
    expect(solvedValuesIn(base)).toEqual({
      [TAIL]: base.values[TAIL],
      mir_err: base.values.mir_err,
    });
  });

  it('have the path of their block in the key', () => {
    const parent = linesWithLibrary({
      formatVersion: 3,
      title: 'parent',

      blocks: [{ name: 'amp', ref: 'mirrors-bias/cascode-current-mirror' }],
    });
    const res = evaluateSheet(parent, table);
    expect(solvedValuesIn(res)['amp.V(x)']).toBe(res.blocks![0].solved!['V(x)']);
  });

  it('marks a sheet where a solved value reads a small-signal property', () => {
    const view = devicePropertySensitivities(doc, table, undefined);
    expect(view.refused.map((x) => x.name)).toContain(TAIL);
    expect(view.rows.results).not.toContain(TAIL);
    expect(Array.isArray(view.solvedReads)).toBe(true);
  });
});

describe('the device-property view on a composed sheet', () => {
  it('moves a block’s device by its path, and only that device', () => {
    const doc = sheet('stages/cs-amp-diode-load.json');
    const view = devicePropertySensitivities(doc, table, undefined);
    const devices = [...new Set(view.columns.map((c) => c.device))];
    expect(devices).toEqual(expect.arrayContaining(['in', 'load']));
    // The load's gm moves none of the input device's provided values.
    const load = view.columns.find((c) => c.device === 'load' && c.key === 'gm')!;
    const own = load.results.filter((x) => x.name.startsWith('in__'));
    expect(own.length).toBeGreaterThan(0);
    for (const r of own) expect(r.changePct ?? 0).toBe(0);
  });

  it('marks a solved value whose own relation reads a small-signal property', () => {
    // A length solved for a gain: held here, it would move with gds in the hardware.
    const doc = linesOfFile(
      oneTransistor(
        { d: 'd', g: 'g', s: 'gnd', b: 'gnd', L: 'L', gm_id: 12, id: '20u' },
        {
          imposed: { d: 0.6, g: 'find' },
          params: [
            {
              ...{ name: 'L', owner: 'choice', value: 'find', unit: 'm' },
              range: { min: 0.2e-6, max: 2e-6 },
            },
          ],
          equations: [{ name: 'a0', expr: 'M1.gm/M1.gds' }],
          required: { a0: 37.2 },
        },
      ),
    );
    const view = devicePropertySensitivities(doc, dev);
    expect(view.error).toBeUndefined();
    expect(view.solvedReads).toEqual(['L']);
    expect(view.refused.map((x) => x.name)).toContain('L');
  });

  it('marks a value solved in a block that is given a small-signal property', () => {
    // The parent gives the block its own gm, and the block solves a current for it.
    const doc = reader({
      imposed: { d: 'VD', g: 'find' },
      transistors: [
        {
          ...{ name: 'M1', type: 'n', d: 'd', g: 'g', s: 'gnd', b: 'gnd' },
          ...{ L: '0.5u', gm_id: 'gm_id', id: '20u' },
        },
      ],
      blocks: [{ name: 'bias', ref: 'bias', params: { g: 'M1.gm' } }],
      sheets: [
        {
          name: 'bias',
          sheet: {
            formatVersion: 3,
            title: 'bias',
            params: [
              { name: 'g', owner: 'spec', value: 1e-4, unit: 'S' },
              {
                ...{ name: 'I_b', owner: 'choice', value: 'find', unit: 'A' },
                range: { min: 1e-6, max: 1e-3 },
              },
            ],
            required: { 'I_b^2': '(g/10)^2' },
          },
        },
      ],
    });
    expect(devicePropertySensitivities(doc, dev).solvedReads).toEqual(['bias.I_b']);
  });

  it('holds a solved value that an equation gives, and everything that follows from it', () => {
    const doc = reader({
      params: [...readerFile().params!, { name: 'I_b', owner: 'choice', value: 'find', unit: 'A' }],
      equations: [
        { name: 'twice', expr: '2*I_b' },
        { name: 'both', expr: 'M1.gm*I_b' },
      ],
      required: { I_b: 'M1.gm/10' },
      checks: [],
    });
    const view = devicePropertySensitivities(doc, dev);
    expect(view.solvedReads).toEqual(['I_b']);
    const { results } = view.columns.find((c) => c.key === 'gm')!;
    expect(results.slice(0, 2)).toEqual([
      { name: 'twice', changePct: 0 },
      { name: 'both', changePct: expect.closeTo(1, 9) },
    ]);
  });
});

describe('the device-property view, said where it does not apply', () => {
  it('gives no number for a result that has none with the property moved, and the others beside it', () => {
    const { gm } = evaluateSheet(reader(), dev).transistors![0].values;
    const doc = reader({
      equations: [
        { name: 'a0', expr: 'M1.av0' },
        { name: 'left', expr: `sqrt(${1.005 * gm} - M1.gm)` },
      ],
    });
    const at = devicePropertySensitivities(doc, dev).columns.find((c) => c.key === 'gm')!;
    expect(at.results.slice(0, 2)).toEqual([
      { name: 'a0', changePct: expect.closeTo(1, 9) },
      { name: 'left', why: 'left has no value with gm of M1 1 % larger.' },
    ]);
  });

  it('gives no number for a transistor that the property takes out of its table, and the others beside it', () => {
    const [m1] = readerFile().transistors!;
    const m2 = { name: 'M2', type: 'n', L: '0.5u', W: '1u', vds: 'VD', vsb: 0 } as const;
    // The current of M2 follows from the gm of M1, and brings its gate just inside the largest V_GS of the table.
    const largest = Math.max(...dev.grid.axes.find(({ name }) => name === 'vgs')!.values);
    const atEdge = evaluateSheet(
      reader({ transistors: [m1, { ...m2, vgs: largest - 1e-3 }] }),
      dev,
    ).transistors!;
    const k = atEdge[1].values.id / atEdge[0].values.gm;
    const doc = reader({
      transistors: [m1, { ...m2, id: `M1.gm*${k}` }],
      equations: [
        { name: 'a0', expr: 'M1.av0' },
        { name: 'a2', expr: 'M2.av0' },
      ],
    });
    const { error, results } = devicePropertySensitivities(doc, dev).columns.find(
      (c) => c.device === 'M1' && c.key === 'gm',
    )!;
    expect(error).toBeUndefined();
    expect(results.slice(0, 2)).toEqual([
      { name: 'a0', changePct: expect.closeTo(1, 9) },
      { name: 'a2', why: 'a2 has no value with gm of M1 1 % larger.' },
    ]);
  });

  it('gives a requirement’s right side where only that side reads the property', () => {
    const doc = reader({
      checks: [{ id: 'ro-floor', kind: 'critical', lhs: '1k', op: '<=', rhs: 'r_out' }],
    });
    const view = devicePropertySensitivities(doc, dev);
    const gds = view.columns.find((c) => c.device === 'M1' && c.key === 'gds')!;
    expect(gds.checks).toEqual([
      { id: 'ro-floor', side: 'right', changePct: expect.closeTo(INVERSE, 9) },
    ]);
  });

  it('moves a bound selector other than gm/ID with the property it reads', () => {
    // av0 is bound: the sizing restores it to its target, and a 1 % larger gds or gm still moves it by the exact ratio.
    const doc = reader({
      transistors: [{ name: 'M1', type: 'n', L: '0.5u', av0: 30, id: '20u', vds: 'VD', vsb: 0 }],
      checks: [],
    });
    const view = devicePropertySensitivities(doc, dev);
    expect(view.error).toBeUndefined();
    const at = (key: string) =>
      view.columns
        .find((c) => c.device === 'M1' && c.key === key)!
        .results.find((r) => r.name === 'a0')!.changePct;
    expect(at('gds')).toBeCloseTo(INVERSE, 9);
    expect(at('gm')).toBeCloseTo(1, 9);
  });
});
