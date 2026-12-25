// How each result of a sheet moves with each decision of the designer (sheetSensitivities'
// `results`, and the left side of each check): the relative change of the result for a 1 % change of
// the knob, from full evaluations of the design. Tested against differences the test computes from
// evaluations of its own, on a common-source stage whose gain is gm/gds.

import { olderForm } from './lines.fixtures';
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
import { linesOfFile, m1Of, oneTransistor } from './file/file.fixtures';
import { sheet, REFS, table } from './library.fixtures';
import type { LinedSheet } from './lines';
import { withoutRange, type SheetDoc } from './types';
import { quantityText } from './quantity';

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
const stage = (vd = 0.6): LinedSheet =>
  linesOfFile({
    formatVersion: 3,
    title: 'common-source stage',
    params: [
      { name: 'gm_id', owner: 'choice', value: 12, range: { min: 6, max: 18 } },
      { name: 'L', owner: 'choice', value: 0.5e-6, unit: 'm', range: { min: 0.2e-6, max: 2e-6 } },
      { ...VD, value: vd } as FileParam,
      { name: 'off', owner: 'choice', value: 0, range: { min: -1, max: 1 } },
    ],
    transistors: [{ name: 'M1', type: 'n', L: 'L', gm_id: 'gm_id', id: '20u', vds: 'VD', vsb: 0 }],
    equations: [
      { name: 'gain', expr: 'M1.gm/M1.gds', unit: 'V/V' },
      { name: 'square', expr: 'gm_id^2' },
      { name: 'shifted', expr: 'off' },
    ],
    checks: [{ id: 'gain-spec', kind: 'critical', lhs: 'gain', op: '>=', rhs: 10 }],
  });

/** The relative change of `name` for a 1 % change of `knob`, from a central difference the test
 *  takes itself. */
function centralRel(doc: LinedSheet, knob: string, name: string): number {
  const p = doc.params.find((q) => q.name === knob)!;
  const h = 0.01 * p.value;
  const at = (x: number) => evaluateSheet(withParams(withoutRange(doc), { [knob]: x }), dev);
  const up = at(p.value + h).values[name];
  const down = at(p.value - h).values[name];
  const base = at(p.value).values[name];
  return ((up - down) / (2 * h)) * (p.value / base);
}

describe('the decisions view: how each result moves with each choice', () => {
  const rows = sheetSensitivities(stage(), dev, undefined, { params: ['gm_id', 'L', 'off'] });
  const row = (knob: string) => rows.find((r) => r.param === knob)!;
  const cell = (knob: string, name: string) => row(knob).results.find((r) => r.name === name)!;

  it('gives the gain against gm/ID and L as the difference of two evaluations', () => {
    for (const knob of ['gm_id', 'L']) {
      const c = cell(knob, 'gain');
      expect(c.unit).toBe('V/V');
      expect(c.relPerPct).toBeCloseTo(centralRel(stage(), knob, 'gain'), 12);
      expect(c.dPerUnit * stage().params.find((p) => p.name === knob)!.value).toBeCloseTo(
        c.relPerPct! * c.base,
        9,
      );
    }
    // A longer device has more gain: the sign is the hardware's.
    expect(cell('L', 'gain').relPerPct).toBeGreaterThan(0);
  });

  it('reads 2 for a square, 1 % for 1 % meaning 1', () => {
    expect(cell('gm_id', 'square').relPerPct).toBeCloseTo(2, 3);
    expect(cell('L', 'square').relPerPct).toBe(0);
  });

  it('gives the left side of each check its own relative change, and leaves the margin absolute', () => {
    const c = row('gm_id').checks.find((k) => k.id === 'gain-spec')!;
    expect(c.relPerPct).toBeCloseTo(cell('gm_id', 'gain').relPerPct!, 12);
    expect(Number.isFinite(c.dMarginPerUnit)).toBe(true);
  });

  it('has no relative change for a result that is zero at the design, or for a choice at zero', () => {
    const zero = cell('gm_id', 'shifted');
    expect(zero.base).toBe(0);
    expect(zero.relPerPct).toBeUndefined();
    expect(zero.why).toBe('shifted is zero at the design, so it has no relative change.');
    // The knob `off` is zero: its step comes from its range, and a relative change of it has no
    // size; the absolute slope is still given.
    const knob = cell('off', 'shifted');
    expect(knob.dPerUnit).toBeCloseTo(1, 12);
    expect(knob.relPerPct).toBeUndefined();
    expect(row('off').checks[0].relPerPct).toBeUndefined();
    expect(row('off').checks[0].why).toBe('off is zero, so a change of it has no relative size.');
  });

  it('takes the difference on the side that stays on the table, and says so', () => {
    // At VD = 1.2 V the device sits on the table's last vds node: the probe 1 % up is beyond it.
    const [r] = sheetSensitivities(stage(1.2), dev, undefined, { params: ['VD'] });
    expect(r.error).toMatch(/The slope is taken on the other side instead\.$/);
    const gain = r.results.find((x) => x.name === 'gain')!;
    expect(Number.isFinite(gain.relPerPct)).toBe(true);
    expect(gain.deltaPlus).toBeNaN();
    expect(Number.isFinite(gain.deltaMinus)).toBe(true);
  });

  it('gives no numbers where the design itself reads beyond its table', () => {
    // At VD = 1.3 V the device is beyond its table at the design itself: no knob has numbers.
    const [r] = sheetSensitivities(stage(1.3), dev, undefined, { params: ['gm_id'] });
    expect(r.results).toEqual([]);
    expect(r.checks).toEqual([]);
  });

  it('gives a solved value and a block’s provided values as rows, in the order the sheet writes them', () => {
    const doc = sheet('stages/cs-amp-diode-load.json');
    const base = runSheet(doc, table, undefined, REFS);
    const [r] = sheetSensitivities(doc, table, undefined, { refs: REFS, params: ['gm_id'] });
    const names = r.results.map((x) => x.name);
    const equations = (doc.equations ?? []).map((e) => e.name);
    expect(names.slice(0, equations.length)).toEqual(equations);
    expect(names[equations.length]).toBe('V_out');
    const vOut = r.results.find((x) => x.name === 'V_out')!;
    expect(vOut.unit).toBe('V');
    expect(vOut.base).toBe(base.values.V_out);
    expect(Number.isFinite(vOut.relPerPct)).toBe(true);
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

describe('the device-property view: which property each formula leans on', () => {
  const view = devicePropertySensitivities(reader(), dev);
  const col = (key: string) => view.columns.find((c) => c.key === key && c.device === 'M1')!;
  const cell = (key: string, name: string) => col(key).results.find((r) => r.name === name)!;

  it('moves ro and av0 by -1 % for +1 % of gds, and ft by +1 % for gm', () => {
    expect(view.error).toBeUndefined();
    expect(cell('gds', 'r_out').relPerPct).toBeCloseTo(-1, 9);
    expect(cell('gds', 'a0').relPerPct).toBeCloseTo(-1, 9);
    expect(cell('gm', 'f_t').relPerPct).toBeCloseTo(1, 9);
    expect(cell('gm', 'a0').relPerPct).toBeCloseTo(1, 9);
  });

  it('moves a bound gm/ID with gm, though the sizing restored it', () => {
    expect(cell('gm', 'eff').relPerPct).toBeCloseTo(1, 9);
  });

  it('holds the width, the gate voltage and the current: exactly zero, not read', () => {
    for (const key of ['gm', 'gds', 'cgg'])
      for (const name of ['width', 'gate', 'current']) expect(cell(key, name).relPerPct).toBe(0);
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
      expect(at.results.find((r) => r.name === name)).toEqual({ name, relPerPct: 0 });
  });

  it('refuses a requirement on voltages or regions, and keeps one that reads a property', () => {
    expect(view.rows.checks).toEqual(['gain-spec']);
    expect(view.refused.map((x) => x.name)).toEqual(['headroom', 'M1.region']);
    expect(view.refused[0].why).toMatch(/^headroom does not move with any small-signal property/);
    expect(col('gds').checks).toEqual([{ id: 'gain-spec', relPerPct: expect.closeTo(-1, 9) }]);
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

describe('pinning the solved values', () => {
  const doc = sheet('stages/cs-amp-diode-load.json');
  const base = evaluateSheet(withoutRange(doc), table);

  it('names every solved value of the tree by path', () => {
    const imposed = solvedValuesIn(base);
    expect(imposed.V_out).toBe(base.values.V_out);
  });

  it('takes an imposed value as given, searches nothing, and says that it held it', () => {
    // Imposed off its root, the value stays where it is put: a search would have moved it back.
    const off = base.values.V_out + 0.05;
    const res = evaluateSheet(withoutRange(doc), table, undefined, { imposed: { V_out: off } });
    expect(res.values.V_out).toBe(off);
    expect(res.solve).toBeUndefined();
    // The run names what it held, and says once that its relation was not checked: its verdict is
    // not to be relied on.
    expect(res.imposed).toEqual(['V_out']);
    expect(res.warnings.filter((w) => w.rule === 'sheet-imposed').map((w) => w.message)).toEqual([
      `The script sets V_out to ${quantityText(off, 'V')}, so no search ran for it. The tool did ` +
        'not check what the sheet requires of it, and the verdict is undetermined.',
    ]);
    // A run with nothing imposed has neither.
    expect(base.imposed).toBeUndefined();
    expect(base.warnings.some((w) => w.rule === 'sheet-imposed')).toBe(false);
    // Imposed at the root, the design is the base design.
    const same = evaluateSheet(withoutRange(doc), table, undefined, {
      imposed: solvedValuesIn(base),
    });
    expect(same.values).toEqual(base.values);
  });

  it('names a block’s imposed value by its path, on the block’s report and in the warning', () => {
    const parent: SheetDoc = olderForm({
      title: 'parent',
      polarity: 'n',
      params: [],
      blocks: [{ name: 'amp', doc: { ...doc, provides: ['V_out'] } }],
      equations: [],
      checks: [],
    });
    const solvedRun = evaluateSheet(parent, table);
    const pins = solvedValuesIn(solvedRun);
    expect(Object.keys(pins)).toContain('amp.V_out');
    const res = evaluateSheet(parent, table, undefined, { imposed: pins });
    expect(res.imposed).toBeUndefined();
    expect(res.blocks?.[0].imposed).toEqual(['V_out']);
    const V_out = quantityText(pins['amp.V_out'], 'V');
    expect(res.warnings.find((w) => w.rule === 'sheet-imposed')?.message).toContain(
      `The script sets amp.V_out to ${V_out}, so no search ran for it.`,
    );
  });

  it('marks a sheet where a solved value reads a small-signal property', () => {
    const view = devicePropertySensitivities(doc, table, undefined, { refs: REFS });
    expect(view.refused.map((x) => x.name)).toContain('V_out');
    expect(view.rows.results).not.toContain('V_out');
    expect(Array.isArray(view.solvedReads)).toBe(true);
  });
});

describe('the device-property view on a composed sheet', () => {
  it('moves a block’s device by its path, and only that device', () => {
    const doc = sheet('stages/cs-amp-diode-load.json');
    const view = devicePropertySensitivities(doc, table, undefined, { refs: REFS });
    const devices = [...new Set(view.columns.map((c) => c.device))];
    expect(devices).toEqual(expect.arrayContaining(['in', 'load']));
    // The load's gm moves none of the input device's provided values.
    const load = view.columns.find((c) => c.device === 'load' && c.key === 'gm')!;
    const own = load.results.filter((x) => x.name.startsWith('in__'));
    expect(own.length).toBeGreaterThan(0);
    for (const r of own) expect(r.relPerPct ?? 0).toBe(0);
  });

  it('counts the places one sizing stands in: both sides of a pair move together', () => {
    const view = devicePropertySensitivities(
      sheet('otas/differential-pair-tail.json'),
      table,
      undefined,
      {
        refs: REFS,
      },
    );
    expect(new Set(view.columns.filter((c) => c.device === 'in').map((c) => c.placements))).toEqual(
      new Set([2]),
    );
    expect(
      view.columns.filter((c) => c.device === 'tail').every((c) => c.placements === undefined),
    ).toBe(true);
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
          required: { a0: 40 },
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
});

describe('the device-property view, said where it does not apply', () => {
  it('records on the sizing that a property was moved, and nothing where it was not', () => {
    const moved = evaluateSheet(reader(), dev, undefined, {
      perturb: { device: 'M1', key: 'gds', factor: 1.01 },
    });
    expect(m1Of(moved).sizing?.perturbed).toEqual({ key: 'gds', factor: 1.01 });
    // A device path that does not exist, and a property the device does not hold, move nothing
    // and say so by the record's absence; the view refuses such a column rather than read zeros.
    for (const perturb of [
      { device: 'nope', key: 'gds', factor: 1.01 },
      { device: 'M1', key: 'cjd', factor: 1.01 },
    ]) {
      const r = evaluateSheet(reader(), dev, undefined, { perturb });
      expect(m1Of(r).sizing?.perturbed).toBeUndefined();
      expect(r.values).toEqual(evaluateSheet(reader(), dev).values);
    }
  });

  it('gives a requirement’s right side where only that side reads the property', () => {
    const doc = reader({
      checks: [{ id: 'ro-floor', kind: 'critical', lhs: '1k', op: '<=', rhs: 'r_out' }],
    });
    const view = devicePropertySensitivities(doc, dev);
    const gds = view.columns.find((c) => c.device === 'M1' && c.key === 'gds')!;
    expect(gds.checks).toEqual([
      { id: 'ro-floor', side: 'right', relPerPct: expect.closeTo(-1, 9) },
    ]);
  });

  it('moves a bound selector other than gm/ID with the property it reads', () => {
    // av0 is bound: the sizing restores it to its target, and a 1 % larger gds still moves it by
    // the exact ratio, -1 %, as gm moves it +1 %.
    const doc = reader({
      transistors: [{ name: 'M1', type: 'n', L: '0.5u', av0: 30, id: '20u', vds: 'VD', vsb: 0 }],
      checks: [],
    });
    const view = devicePropertySensitivities(doc, dev);
    expect(view.error).toBeUndefined();
    const at = (key: string) =>
      view.columns
        .find((c) => c.device === 'M1' && c.key === key)!
        .results.find((r) => r.name === 'a0')!.relPerPct;
    expect(at('gds')).toBeCloseTo(-1, 9);
    expect(at('gm')).toBeCloseTo(1, 9);
  });
});
