// How each result of a sheet moves with each decision of the designer (sheetSensitivities'
// `results`, and the left side of each check): the relative change of the result for a 1 % change of
// the knob, from full evaluations of the design. Tested against differences the test computes from
// evaluations of its own, on a common-source stage whose gain is gm/gds.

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
import { withoutRange, type NextLength } from './types';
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

  it('gives a length the change at its next stored length, from one run there', () => {
    const at = (L: number) => evaluateSheet(withParams(withoutRange(stage()), { L }), dev);
    const asked = (next: NextLength) =>
      sheetSensitivities(stage(), dev, undefined, {
        params: ['L', 'gm_id'],
        nextLengths: new Map([['L', next]]),
      });
    const [length, gmId] = asked(1e-6);
    const [here, there] = [at(0.5e-6).values.gain, at(1e-6).values.gain];
    expect(length.next).toBe(1e-6);
    expect(length.step).toBeCloseTo(0.5e-6, 15);
    const gain = length.results.find((r) => r.name === 'gain')!;
    expect(gain.changePct).toBeCloseTo(100 * (there / here - 1), 9);
    expect(gain.deltaPlus).toBeCloseTo(there - here, 9);
    // One change gives no slope.
    expect([gain.relPerPct, gain.dPerUnit, gain.deltaMinus]).toEqual([undefined, NaN, NaN]);
    const [check] = length.checks;
    expect(check.changePct).toBeCloseTo(100 * (there / here - 1), 9);
    expect(check.deltaPlus).toBeCloseTo(there - here, 9);
    expect([check.relPerPct, check.dMarginPerUnit]).toEqual([undefined, NaN]);
    // Every other choice keeps its step of 1 %.
    expect(gmId).toEqual(row('gm_id'));

    // Without a next length there is nothing to calculate, and that is no error.
    for (const end of ['table', 'range', 'apart'] as const)
      expect(asked(end)[0]).toEqual({
        ...{ param: 'L', value: 0.5e-6, step: NaN, checks: [], results: [], next: end },
      });
  });

  it('gives the reason of the run where the sheet has no numbers at the next length', () => {
    const asked = (m1: object) =>
      sheetSensitivities(stage(0.6, m1), dev, undefined, {
        params: ['L'],
        nextLengths: new Map([['L', 1e-6]]),
      })[0];
    const none = { next: 1e-6, checks: [], results: [] };
    // The square root has no value above 0.7 µm, so the transistor has no current.
    const noCurrent = asked({ id: '20u*sqrt((0.7u - L)/0.2u)' });
    expect(noCurrent).toMatchObject(none);
    expect(noCurrent.error).toMatch(
      /^The evaluation at L = 1\sµm is not complete, so it is not used\. Transistor M1 cannot be sized,/,
    );
    // The table ends at a V_DS of 1.2 V.
    const beyond = asked({ vds: 'VD*L/0.25u' });
    expect(beyond).toMatchObject(none);
    expect(beyond.error).toMatch(/^The evaluation at L = 1\sµm reads a device beyond its table,/);
    expect(beyond.outside).toHaveLength(1);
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
    const base = runSheet(doc, table);
    const [r] = sheetSensitivities(doc, table, undefined, { params: ['gm_id'] });
    const names = r.results.map((x) => x.name);
    const equations = (doc.equations ?? []).map((e) => e.name);
    expect(names.slice(0, equations.length)).toEqual(equations);
    expect(names[equations.length]).toBe('V(in)');
    const vOut = r.results.find((x) => x.name === 'V(out)')!;
    expect(vOut.unit).toBe('V');
    expect(vOut.base).toBe(base.values['V(out)']);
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
  const doc = sheet('otas/five-transistor-ota.json');
  const base = evaluateSheet(withoutRange(doc), table);
  const TAIL = 'V(tail)';

  it('names every solved value of the tree by path', () => {
    const imposed = solvedValuesIn(base);
    expect(imposed).toEqual({
      [TAIL]: base.values[TAIL],
      mir_err: base.values.mir_err,
    });
  });

  it('takes an imposed value as given, searches nothing, and says that it held it', () => {
    // Imposed off its root, the value stays where it is put: a search would have moved it back.
    const off = base.values[TAIL] + 0.05;
    const res = evaluateSheet(withoutRange(doc), table, undefined, { imposed: { [TAIL]: off } });
    expect(res.values[TAIL]).toBe(off);
    expect(res.solve).toBeUndefined();
    // The run names what it held, and says once that its relation was not checked: its verdict is
    // not to be relied on.
    expect(res.imposed).toEqual([TAIL]);
    expect(res.warnings.filter((w) => w.rule === 'sheet-imposed').map((w) => w.message)).toEqual([
      `The script sets ${TAIL} to ${quantityText(off, 'V')}, so no search ran for it. The tool did ` +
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

  it('names a block’s imposed value by its path, and in the warning', () => {
    const parent = linesWithLibrary({
      formatVersion: 3,
      title: 'parent',

      blocks: [{ name: 'amp', ref: 'mirrors-bias/cascode-current-mirror' }],
    });
    const solvedRun = evaluateSheet(parent, table);
    const pins = solvedValuesIn(solvedRun);
    const X = 'amp.V(x)';
    expect(Object.keys(pins)).toContain(X);
    const res = evaluateSheet(parent, table, undefined, { imposed: pins });
    expect(res.imposed).toBeUndefined();
    expect(res.blocks?.[0].imposed).toEqual(['V(x)']);
    expect(res.warnings.find((w) => w.rule === 'sheet-imposed')?.message).toContain(
      `The script sets ${X} to ${quantityText(pins[X], 'V')}, so no search ran for it.`,
    );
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
    for (const r of own) expect(r.relPerPct ?? 0).toBe(0);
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
      { name: 'twice', relPerPct: 0 },
      { name: 'both', relPerPct: expect.closeTo(1, 9) },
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
      { name: 'a0', relPerPct: expect.closeTo(1, 9) },
      { name: 'left', why: 'left has no value with gm of M1 moved.' },
    ]);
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
