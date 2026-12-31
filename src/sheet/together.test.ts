// Values of a sheet that depend on one another, found all at once.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice, signedMirrorDemo, withColumns } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import { compileExpr, evalColumn } from '../derive';
import { sizeDevice } from '../device';
import { numbersOf } from '../grid/column';
import { fixTable } from '../series';
import { lineText, verdictReason } from './describe';
import { evaluateSheet } from './eval';
import { runSheet } from './index';
import { linesOfFile, reversed } from './file/file.fixtures';
import { wired } from './file/circuits.fixtures';
import { linesWithLibrary, table, wholeFile } from './library.fixtures';
import { withLeakage } from './tables.fixtures';
import type { FileParam, FileSheet, FileTransistor } from './file';
import { inRegionsOf, type SearchData } from './states';
import type { SheetResult } from './types';

const run = (sheet: Partial<FileSheet>): SheetResult =>
  evaluateSheet(linesOfFile({ formatVersion: 3, title: 't', ...sheet }), table);

/** A device of one length, with fewer voltages. */
const narrow = generateEkvDevice({
  lengths: [5e-7],
  vds: { min: 0, max: 1.8, step: 0.05 },
  vsb: { min: 0, max: 0.9, step: 0.3 },
});

const ohms = (name: string, a: string, b: string, value: number | string) => ({
  name,
  kind: 'R' as const,
  between: [a, b] as [string, string],
  value,
});

/** One current through three transistors, with the gm of the middle one typed. */
const threeInSeries = (gm: number): Partial<FileSheet> => ({
  imposed: { vdd: 1.8, i1: 0.8, i2: 1.1, i3: 1.4 },
  transistors: [
    { ...wired('M1', 'n', 'a i1 gnd gnd'), L: 5e-7, W: 1e-5, region: 'none' },
    { ...wired('M2', 'n', 'b i2 a gnd'), L: 5e-7, gm, region: 'none' },
    { ...wired('M3', 'n', 'out i3 b gnd'), L: 5e-7, W: 1e-5, region: 'none' },
  ],
  elements: [ohms('RL', 'vdd', 'out', 1e3)],
});

describe('voltages that depend on one another', () => {
  it('are found through the capacitance of a node', () => {
    // The resistor at the source reads the capacitance at the drain, which moves with both voltages.
    const res = run({
      imposed: { vdd: 1.8, in: 0.9 },
      transistors: [{ ...wired('M1', 'n', 'out in s gnd'), L: 5e-7, W: 1e-5 }],
      elements: [ohms('RL', 'vdd', 'out', 5e3), ohms('Rs', 's', 'gnd', '1e3*(1 + C(out)/1e-13)')],
    });
    expect(res.verdict?.verdict).toBe('compliant');
    expect(res.values['V(out)']).toBeCloseTo(0.74616, 4);
    expect(res.values['V(s)']).toBeCloseTo(0.23184, 4);
  });

  it('are found where one current passes three transistors', () => {
    const { values, verdict } = run(threeInSeries(3e-3));
    expect(verdict?.verdict).toBe('compliant');
    expect(values.M2__gm).toBeCloseTo(3e-3, 9);
    for (const id of [values.M1__id, values.M2__id]) expect(id / values.M3__id).toBeCloseTo(1, 6);
    expect((1.8 - values['V(out)']) / 1e3 / values.M3__id).toBeCloseTo(1, 6);
  });

  it.each(['gm_gds', 'ft'])('are found from a %s, which has the gm of the table', (name) => {
    // The gm/ID places the operating point of the upper transistor. Its gm follows from it, but gm/gds does not.
    const cascode = (required: Record<string, number>): SheetResult =>
      run({
        imposed: { vdd: 1.8, in: 'find', b: 1.1 },
        transistors: [
          { ...wired('M1', 'n', 'x in gnd gnd'), L: 5e-7, gm_id: 13 },
          { ...wired('M2', 'n', 'out b x gnd'), L: 2e-7, gm_id: 15.7 },
        ],
        elements: [ohms('R1', 'vdd', 'out', 8e3)],
        required,
      });
    const { values } = cascode({ 'V(out)': 1.013 });
    const found = cascode({ [`M2.${name}`]: values[`M2__${name}`] });
    expect(found.verdict?.verdict).toBe('compliant');
    expect(found.values['V(out)']).toBeCloseTo(1.013, 6);
    expect(found.values['V(x)']).toBeCloseTo(values['V(x)'], 6);
  });
});

describe('voltages that known sizes give two solutions', () => {
  // The body transconductance of the upper transistor is the same at two of its voltages.
  const device = generateEkvDevice({
    lengths: [2e-7, 5e-7],
    vds: { min: 0, max: 1.8, step: 0.05 },
    vsb: { min: 0, max: 0.9, step: 0.1 },
  });
  const cascode = (
    imposed: FileSheet['imposed'],
    lower: Partial<FileTransistor>,
    required: Record<string, number>,
  ): SheetResult =>
    evaluateSheet(
      linesOfFile({
        formatVersion: 3,
        title: 't',
        imposed: { vdd: 1.8, ...imposed },
        transistors: [
          { ...wired('M1', 'n', 'x in gnd gnd'), L: 5e-7, region: 'none', ...lower },
          { ...wired('M2', 'n', 'out b x gnd'), L: 2e-7, region: 'none', W: 2e-5 },
        ],
        elements: [ohms('R1', 'vdd', 'out', 8e3)],
        required,
      }),
      device,
    );

  it.each([
    ['a width', { in: 'find', b: 1.1 }, { gm_id: 13 }, { 'V(x)': 0.5253 }],
    ['the input of the lower transistor', { in: 'find', b: 1.1 }, { W: 1e-5 }, { 'V(x)': 0.5253 }],
    ['the input of the upper transistor', { in: 0.6, b: 'find' }, { W: 1e-5 }, { 'V(x)': 0.3 }],
  ] as const)('are two designs where %s follows from them', (_, imposed, lower, required) => {
    const { values } = cascode(imposed, lower, required);
    const found = cascode(imposed, lower, { 'M2.gmb': values.M2__gmb });
    expect(found.verdict?.verdict).toBe('compliant');
    for (const name of ['V(x)', 'V(out)', 'V(in)', 'V(b)', 'M1__W'])
      expect(found.values[name] / values[name]).toBeCloseTo(1, 6);
    expect(found.warnings.map(({ message }) => message).join()).toMatch(
      /V meets M2\.gmb too\. Add a requirement on V\(x\) to take it\./,
    );
  });

  it('say which state of a latch is meant by a typed value, as a requirement does with the width typed', () => {
    // The two halves of the latch have known sizes, and M3 only reads its output.
    const beside = (of: object, checks: FileSheet['checks'] = []) =>
      evaluateSheet(
        linesOfFile({
          ...{ formatVersion: 3, title: 't', imposed: { vdd: 1.8 }, checks },
          transistors: [
            { ...wired('M1', 'n', 'a b gnd gnd'), L: 5e-7, W: 5e-6, region: 'none' },
            { ...wired('M2', 'n', 'b a gnd gnd'), L: 5e-7, W: 5e-6, region: 'none' },
            { ...wired('M3', 'n', 'c a gnd gnd'), L: 5e-7, region: 'none', ...of },
          ],
          elements: [
            ohms('Ra', 'vdd', 'a', 5e4),
            ohms('Rb', 'vdd', 'b', 5e4),
            ohms('RC', 'vdd', 'c', 2e4),
          ],
        }),
        device,
      );
    const found = beside({ id: 2e-5 });
    const W = found.values.M3__W;
    const required = beside({ W }, [
      { id: 'least', kind: 'critical', lhs: 'M3.id', op: '>=', rhs: 1.99e-5 },
      { id: 'most', kind: 'critical', lhs: 'M3.id', op: '<=', rhs: 2.01e-5 },
    ]);
    for (const r of [found, required]) {
      expect(r.verdict?.verdict).toBe('compliant');
      expect(r.operatingPoints?.points).toHaveLength(3);
      expect(r.operatingPoints?.points.filter(({ misses }) => !misses?.length)).toHaveLength(1);
    }
    expect(required.values['V(a)']).toBeCloseTo(found.values['V(a)'], 6);
    // Nothing in this sheet says which of the three states is meant.
    expect(beside({ W }).verdict?.verdict).toBe('undetermined');
  });
});

describe('a gm that no width can give', () => {
  const withStep = (step: number) =>
    generateEkvDevice({
      lengths: [5e-7],
      vds: { min: 0, max: 1.8, step },
      vsb: { min: 0, max: 0.9, step: 0.1 },
    });
  // A wider M2 has a smaller V_DS, so its gm rises towards 8.39 mS at V_DS = 0. The table is off by 0.2 % there.
  const real = withStep(0.025);
  it.each([
    [8.28e-3, 'compliant'],
    [8.41e-3, 'borderline'],
    [8.5e-3, 'no-operating-point'],
    [8e-2, 'no-operating-point'],
  ])('at %s S reads %s', (gm, reads) => {
    const res = evaluateSheet(
      linesOfFile({ formatVersion: 3, title: 't', ...threeInSeries(gm) }),
      real,
    );
    expect(res.verdict?.verdict).toBe(reads);
  });

  it('is proved past a resistor with less than 1 mV across it', () => {
    // One current passes M1, R1, M2 and M3, and M4 has its largest gm of 0.4594 mS with a W of 0.84 µm.
    const n = withStep(0.02);
    const p = signedMirrorDemo(n);
    const of = { L: 5e-7, region: 'none' as const };
    const lines = linesOfFile({
      ...{ formatVersion: 3, title: 't', imposed: { vdd: 1.8, b1: 0.6, b2: 0.95, b4: 0.8 } },
      transistors: [
        { ...wired('M1', 'n', 'a b1 gnd gnd'), ...of, W: 1e-5 },
        { ...wired('M2', 'n', 'c b2 x x'), ...of, W: 5e-6 },
        { ...wired('M3', 'n', 'out out c c'), ...of, W: 1e-5 },
        { ...wired('M4', 'p', 'out b4 vdd vdd'), ...of, gm: 4.64e-4 },
      ],
      elements: [ohms('R1', 'x', 'a', 5), ohms('R2', 'vdd', 'out', 3e4)],
    });
    const { verdict } = evaluateSheet(lines, n, (type) => (type === 'p' ? p : n));
    expect(verdict?.verdict).toBe('no-operating-point');
  });

  it('proves nothing where the table does not show its error', () => {
    // With this table, only a V_DS below its first one is left. Its gm/ID there still limits the gm.
    const at = (gm: number) =>
      evaluateSheet(
        linesOfFile({ formatVersion: 3, title: 't', ...threeInSeries(gm) }),
        withStep(0.1),
      );
    const { verdict, warnings } = at(9e-3);
    expect(verdict?.verdict).toBe('undetermined');
    expect(at(2e-2).verdict?.verdict).toBe('no-operating-point');
    expect(warnings.map(({ message }) => message).join()).toContain(
      'is read below the first stored drain-source voltage of',
    );
  });
});

describe('a transistor that is off, with a gate below its table', () => {
  // The gate of M2 is at ground, and its source is above that. The table starts at a V_GS of 0 V.
  const real = generateEkvDevice({
    lengths: [5e-7],
    vds: { min: 0, max: 1.8, step: 0.05 },
    vsb: { min: 0, max: 1.8, step: 0.1 },
  });
  const { quantities } = real.grid;
  // Its gm/ID goes up to 41.6 /V.
  const steep = withColumns(real, {
    gm: Float64Array.from(numbersOf(quantities.get('gm')!), (x) => 1.4 * x),
  });
  it.each([
    ['is undetermined, because the table has no current there', 20e-3, real, 'undetermined'],
    ['is proved to have none above q/kT', 30e-3, real, 'no-operating-point'],
    ['is undetermined where the table has a gm/ID above q/kT', 30e-3, steep, 'undetermined'],
  ])('%s', (_, gm, of, reads) => {
    const chain = threeInSeries(gm);
    const res = evaluateSheet(
      linesOfFile({
        ...{ formatVersion: 3, title: 't', ...chain },
        imposed: { ...chain.imposed, i2: 0, i3: 1.8 },
      }),
      of,
    );
    expect(res.verdict?.verdict).toBe(reads);
  });
});

/** A width that the tool finds. */
const width = (name: string) => ({
  ...{ name, owner: 'choice' as const, unit: 'm', value: 'find' as const },
  range: { min: 1e-7, max: 1e-3 },
});

describe('a current that only leaks', () => {
  // The gate of M1 is 0.5 V below its source, so about 0.01 fA passes the three transistors.
  const leaky = generateEkvDevice({
    lengths: [1e-6],
    vgs: { min: -0.6, max: 1.8, step: 0.02 },
    vds: { min: 0, max: 1.8, step: 0.05 },
    vsb: { min: 0, max: 1.8, step: 0.1 },
  });
  const chainOf = (m2: { W: number } | { gm: number }): SheetResult =>
    evaluateSheet(
      linesOfFile({
        ...{ formatVersion: 3, title: 't' },
        imposed: { vdd: 1.8, i1: -0.5, i2: 0.9 },
        transistors: [
          { ...wired('M1', 'n', 'a i1 gnd gnd'), L: 1e-6, W: 1e-5, region: 'none' },
          { ...wired('M2', 'n', 'b i2 a gnd'), L: 1e-6, ...m2, region: 'none' },
          { ...wired('M3', 'n', 'out i2 b gnd'), L: 1e-6, W: 3e-5, region: 'none' },
        ],
        elements: [ohms('RL', 'vdd', 'out', 1e4)],
      }),
      leaky,
    );

  it('gives the W that a gm asks for', () => {
    const sized = chainOf({ W: 1e-5 });
    expect(sized.values.M1__id).toBeLessThan(1e-16);
    const { verdict, values } = chainOf({ gm: sized.values.M2__gm });
    expect(verdict?.verdict).toBe('compliant');
    expect(values.M2__W * 1e6).toBeCloseTo(10, 6);
  });
});

describe('widths that depend on one another', () => {
  it.each([
    ['M1', 'M2'],
    ['M2', 'M1'],
  ])('follow from their sum and their difference, with the names %s and %s', (a, b) => {
    const { values, verdict } = run({
      params: [width('W1'), width('W2')],
      imposed: { d: 0.9, g: 0.9 },
      transistors: [
        { ...wired(a, 'n', 'd g gnd gnd'), L: 5e-7, W: 'W1' },
        { ...wired(b, 'n', 'd g gnd gnd'), L: 5e-7, W: 'W2' },
      ],
      required: { 'W1 + W2': 1e-5, 'W1 - W2': 2e-6 } as unknown as FileSheet['required'],
    });
    expect(verdict?.verdict).toBe('compliant');
    expect(values.W1 * 1e6).toBeCloseTo(6, 6);
    expect(values.W2 * 1e6).toBeCloseTo(4, 6);
  });

  it('are found from a target for the offset, together with the voltage at the source', () => {
    const { values, verdict } = run({
      params: [width('W1')],
      imposed: { vdd: 1.8, g: 0.7 },
      transistors: [{ ...wired('M1', 'n', 'out g s gnd'), L: 5e-7, W: 'W1' }],
      elements: [ohms('RL', 'vdd', 'out', 2e3), ohms('Rs', 's', 'gnd', 5e2)],
      required: {
        'pelgrom_vos(5e-9, 1e-8, W1, M1.L, M1.gm_id)': 1.5e-3,
      } as unknown as FileSheet['required'],
    });
    expect(verdict?.verdict).toBe('compliant');
    // The offset of a pair is the mismatch of V_TH and that of the current over gm/ID.
    const area = Math.sqrt(values.W1 * 5e-7);
    expect(Math.hypot(5e-9, 1e-8 / values.M1__gm_id) / area).toBeCloseTo(1.5e-3, 8);
    expect(values['V(s)'] / 5e2 / values.M1__id).toBeCloseTo(1, 6);
  });

  // Two transistors as diodes, and a pair of equal widths that each drive the other output. With 0.6 V at both
  // outputs, the pair is wider than the diodes, and the smallest disturbance then moves the outputs apart.
  it.each([
    ['a', 'b'],
    ['b', 'a'],
  ])('are those of a circuit that stays, with 0.6 V at %s', (at, other) => {
    const diode = (name: string, node: string) => wired(name, 'n', `${node} ${node} gnd gnd`);
    const { values, verdict } = run({
      params: [width('Wx')],
      imposed: { vdd: 1.8 },
      transistors: [
        { ...diode('D1', at), L: 5e-7, W: 5e-6 },
        { ...diode('D2', other), L: 5e-7, W: 5e-6 },
        { ...wired('X1', 'n', `${at} ${other} gnd gnd`), L: 5e-7, W: 'Wx' },
        { ...wired('X2', 'n', `${other} ${at} gnd gnd`), L: 5e-7, W: 'Wx' },
      ],
      elements: [ohms('R1', 'vdd', at, 4.5e3), ohms('R2', 'vdd', other, 4.5e3)],
      required: { [`V(${at})`]: 0.6 } as unknown as FileSheet['required'],
    });
    expect(verdict?.verdict).toBe('compliant');
    expect(values.Wx * 1e6).toBeCloseTo(6.4438, 3);
    expect(values[`V(${other})`]).toBeCloseTo(0.64954, 4);
  });
});

describe('a gm that sets the operating point of another transistor', () => {
  /** A library sheet that finds the param `name` from the typed gm of one transistor, and the value of its own design.
   *  Its result has to be that design again. */
  const foundFrom = (path: string, name: string, transistor: string) => {
    const file = wholeFile(path);
    const own = evaluateSheet(linesWithLibrary(file), table).values;
    const params = file.params!.map((p) => ({
      ...p,
      operatingRange: undefined,
      ...(p.name === name ? { value: 'find' as const, range: { min: 3, max: 25 } } : {}),
    }));
    const required = { ...file.required, [`${transistor}.gm`]: own[`${transistor}__gm`] };
    const { values } = evaluateSheet(linesWithLibrary({ ...file, params, required }), table);
    return { value: values[name], typed: own[name] };
  };

  it.each([
    // The two halves of the pair give the current of the tail twice.
    ['otas/degenerated-differential-pair', 'gm_id_tail', 'tail'],
    // The current of the mirror comes from a node whose voltage a later search finds. It cancels between two widths.
    ['otas/folded-cascode-ota', 'gm_id_cs', 'pcs_r'],
    // A transistor whose gate is on its drain can be at a V_DS of zero in this search.
    ['otas/gain-boosted-cascode-ota', 'gm_id_casc', 'casc_n'],
  ])('is found in %s, for %s from the gm of %s', (path, name, transistor) => {
    const { value, typed } = foundFrom(path, name, transistor);
    expect(value / typed).toBeCloseTo(1, 5);
  });
});

describe('a transistor below another one, with a resistor as the load', () => {
  // The gain rises with the input until M1 leaves saturation, and falls again. So two inputs give a gain of 5.
  const real = generateEkvDevice({
    lengths: [5e-7],
    vds: { min: 0, max: 1.8, step: 0.025 },
    vsb: { min: 0, max: 0.9, step: 0.1 },
  });
  const gain = 'M1.gm*(M2.gm + M2.gds)/((M1.gds + M2.gm + M2.gds)/1e4 + M1.gds*M2.gds)';
  /** The result where the designer accepts these values of the gm/ID of M1, which follows from the input. */
  const withRange = (min: number, max: number): SheetResult =>
    evaluateSheet(
      linesOfFile({
        ...{ formatVersion: 3, title: 't' },
        params: [{ name: 'g1', owner: 'choice', unit: '1/V', value: 'find', range: { min, max } }],
        imposed: { vdd: 1.8, vc: 1.1, in: 'find' },
        transistors: [
          { ...wired('M1', 'n', 'x in gnd gnd'), L: 5e-7, W: 1e-5, gm_id: 'g1', region: 'none' },
          { ...wired('M2', 'n', 'out vc x gnd'), L: 5e-7, W: 1e-5, region: 'none' },
        ],
        elements: [ohms('RL', 'vdd', 'out', 1e4)],
        equations: [{ name: 'Av', expr: gain }],
        required: { Av: 5 },
      }),
      real,
    );
  const messages = (res: SheetResult): string[] =>
    res.warnings.map(({ message }) => message.replace(/\s/g, ' '));

  it('names the design that it does not take', () => {
    const res = withRange(1, 27);
    expect(res.verdict?.verdict).toBe('compliant');
    expect(res.values.g1).toBeCloseTo(17.638, 2);
    expect(messages(res)).toContain('0.163 V meets Av too. Add a requirement on V(x) to take it.');
  });

  it.each([
    [
      14,
      27,
      17.638,
      '0.163 V meets Av too, but g1 is 9.36 /V there, and its range starts at 14 /V.',
    ],
    [1, 14, 9.363, '0.487 V meets Av too, but g1 is 17.6 /V there, and its range ends at 14 /V.'],
  ])('takes the design with a gm/ID from %s to %s', (min, max, gm_id, other) => {
    const res = withRange(min, max);
    expect(res.verdict?.verdict).toBe('compliant');
    expect(res.values.g1).toBeCloseTo(gm_id, 2);
    expect(messages(res)).toContain(other);
  });
});

describe('voltages with no solution in their ranges', () => {
  const real = generateEkvDevice({
    lengths: [5e-7],
    vds: { min: 0, max: 1.8, step: 0.025 },
    vsb: { min: 0, max: 1.8, step: 0.1 },
  });
  const mirrored = signedMirrorDemo(real);
  const of = (sheet: Partial<FileSheet>): readonly [verdict: string | undefined, why: string] => {
    const lines = linesOfFile({ formatVersion: 3, title: 't', ...sheet });
    const { verdict, items = [] } = evaluateSheet(lines, real, (type) =>
      type === 'p' ? mirrored : real,
    );
    const why = verdict ? verdictReason(verdict, items).map(lineText).join(' ') : '';
    return [verdict?.verdict, why.replace(/\u00a0/g, ' ')];
  };

  it('can have one where a gate that nothing holds lies above the supply', () => {
    // P is the gds of M1 and the distance of the input from 0.9 V. Its lowest value is 8.856.
    const at = (P: number) =>
      of({
        params: [width('W1')],
        imposed: { vdd: 0.6, in: 'find' },
        transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), L: 5e-7, W: 'W1', region: 'none' }],
        elements: [ohms('RL', 'vdd', 'out', 1e3)],
        equations: [
          { name: 'P', expr: 'M1.gds*1e6 + ((V(in) - 0.9)/0.02)^2' },
          { name: 'Q', expr: '2*M1.gm' },
        ],
        required: { Q: 4e-4, P },
      });
    expect(at(100)[0]).toBe('compliant');
    const [verdict, why] = at(8);
    expect(verdict).toBe('undetermined');
    expect(why).toContain('A solution can then have V(in) outside the range that was searched.');
  });

  it('can have one where a diode conducts against its drawing', () => {
    // The leakage of M2 flows from the higher node `in`, through M1 and RL.
    const [verdict, why] = of({
      imposed: { vdd: 1.8 },
      transistors: [
        { ...wired('M1', 'n', 'mid mid out gnd'), L: 5e-7, W: 5e-6, region: 'none' },
        { ...wired('M2', 'n', 'mid mid in gnd'), L: 5e-7, W: 1e-3, region: 'none' },
      ],
      elements: [
        ohms('RA', 'vdd', 'in', 1e5),
        ohms('RG', 'in', 'mid', 1e11),
        ohms('RL', 'out', 'gnd', 1e6),
      ],
    });
    expect(verdict).toBe('undetermined');
    expect(why).toContain('To try the other way, swap the drain and the source of M2.');
  });

  it('can have one where an n-channel transistor beside p-channel ones conducts backward', () => {
    // M2 pulls V(b) close to the supply, so the current of M6 has to flow from b to d.
    const [verdict, why] = of({
      imposed: { vdd: 1.8, b1: 1.1 },
      transistors: [
        { ...wired('M1', 'p', 'a a vdd vdd'), L: 5e-7, W: 1e-6, region: 'none' },
        { ...wired('M2', 'p', 'b d vdd vdd'), L: 5e-7, W: 2e-5, region: 'none' },
        { ...wired('M5', 'p', 'd b1 vdd vdd'), L: 5e-7, W: 1e-6, region: 'none' },
        { ...wired('M6', 'n', 'd a b gnd'), L: 5e-7, W: 2e-5, region: 'none' },
      ],
      elements: [
        ohms('Ra', 'a', 'gnd', 1e4),
        ohms('Rb', 'b', 'gnd', 3e4),
        ohms('Rd', 'd', 'gnd', 1e4),
      ],
    });
    expect(verdict).toBe('undetermined');
    expect(why).toContain('The current of transistor M6 may also flow from b to d');
  });
});

describe('a gm and a gds that set the width and the gate voltage', () => {
  const stage = (gds: number, W1: FileParam = width('W1')): SheetResult =>
    run({
      params: [W1],
      imposed: { vdd: 1.5, in: 'find' },
      transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), L: 5e-7, W: 'W1', region: 'none' }],
      elements: [ohms('RL', 'vdd', 'out', 2e4)],
      required: { 'M1.gm': 2e-4, 'M1.gds': gds },
    });

  it('give the design', () => {
    const { values, verdict } = stage(3e-6);
    expect(verdict?.verdict).toBe('compliant');
    expect(values.M1__gm).toBeCloseTo(2e-4, 10);
    expect(values.M1__gds).toBeCloseTo(3e-6, 12);
    expect(values.W1 * 1e6).toBeCloseTo(2.834, 3);
  });

  it('need no range for the width, because they set it', () => {
    const { values, verdict, warnings } = stage(3e-6, { ...width('W1'), range: undefined });
    expect(verdict?.verdict).toBe('compliant');
    expect(warnings).toEqual([]);
    expect(values['V(out)']).toBeCloseTo(1.27358, 5);
    expect(values.W1 * 1e6).toBeCloseTo(2.834, 3);
  });

  // The gds has a hump that moves with the drain voltage, so several gate voltages have one gds at one drain voltage.
  const hump = compileExpr('gds*(1 + 0.8*exp(-((vgs - 0.55 - 0.15*vds)/0.05)^2))');
  const humped = withColumns(narrow, { gds: evalColumn(narrow.grid, hump) });

  it.each([
    ['a gm', { 'M1.gm': 5.15957e-4 }],
    ['a gain that the sheet writes', { 'M1.gm/(M1.gds + 1/3e4)': 9.2933 }],
  ])('are found where several gate voltages have the gds, with %s', (_, also) => {
    const { values, verdict } = evaluateSheet(
      linesOfFile({
        formatVersion: 3,
        title: 't',
        imposed: { vdd: 1.8, in: 'find' },
        transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), L: 5e-7, region: 'none' }],
        elements: [ohms('RL', 'vdd', 'out', 3e4)],
        required: { 'M1.gds': 2.21858e-5, ...also },
      }),
      humped,
    );
    expect(verdict?.verdict).toBe('compliant');
    expect(values['V(in)']).toBeCloseTo(0.6, 4);
    expect(values['V(out)']).toBeCloseTo(0.3, 4);
  });

  it('say what the table has where no transistor has both', () => {
    const { verdict, warnings } = stage(1e-6);
    expect(verdict?.verdict).toBe('undetermined');
    expect(warnings.map(({ message }) => message.replace(/\s/g, ' ')).join()).toContain(
      'gds of M1 1 µS / 1.68 µS, the least in its table at L = 500 nm and this gm',
    );
  });
});

describe('a transistor that conducts both ways, with a typed gm/ID', () => {
  const sheet = (sizes: readonly [Partial<FileTransistor>, Partial<FileTransistor>]) => ({
    imposed: { vdd: 1.8, in: 1 },
    transistors: [
      { ...wired('M1', 'n', 'a b gnd gnd'), L: 5e-7, ...sizes[0] },
      { ...wired('M2', 'n', 'b in a gnd'), L: 1e-6, ...sizes[1] },
    ].map((x) => ({ ...x, region: 'none' as const, bidirectional: true })),
    elements: [ohms('R1', 'vdd', 'a', 5e4), ohms('R2', 'vdd', 'b', 3e4)],
  });

  it('has the gm of the sheet, which is that gm/ID times the current', () => {
    const { values: of } = run(sheet([{ W: 1e-6 }, { W: 5e-6 }]));
    const gm = of.M1__gm + of.M2__gm;
    const open = sheet([{}, { gm_id: of.M2__gm_id }]);
    const { values, verdict } = run({ ...open, required: { 'M1.gm + M2.gm': gm } });
    expect(verdict?.verdict).toBe('compliant');
    expect((values.M1__gm + values.M2__gm) / gm).toBeCloseTo(1, 6);
    expect(values.M1__W / 1e-6).toBeCloseTo(1, 2);
  });
});

describe('a node voltage that a circuit with an open width has to have', () => {
  it('gives no design in which a transistor conducts against its drawing', () => {
    // Without M4, whose width is open, V(c) could also be above V(a) or below V(d).
    const table = generateEkvDevice({
      lengths: [5e-7, 1e-6],
      vds: { min: 0, max: 1.8, step: 0.05 },
      vsb: { min: 0, max: 0.9, step: 0.05 },
    });
    const pass = (name: string, nodes: string, W?: number, L = 5e-7) => ({
      ...wired(name, 'n', nodes),
      ...{ L, region: 'none' as const, ...(W === undefined ? {} : { W }) },
    });
    const { values, verdict } = evaluateSheet(
      linesOfFile({
        ...{ formatVersion: 3, title: 't', imposed: { vdd: 1.8, on: 1.2 } },
        transistors: [
          pass('M3', 'c on d gnd', 2.3e-6),
          pass('M5', 'd a gnd gnd', 7.8e-6, 1e-6),
          pass('M6', 'd a gnd gnd', 7.8e-6),
          pass('M7', 'a a c gnd', 1e-5),
          pass('M4', 'c c gnd gnd'),
        ],
        elements: [
          ohms('Rd', 'vdd', 'd', 6200),
          ohms('Ra', 'vdd', 'a', 1e4),
          ohms('Rb', 'a', 'gnd', 1.1e4),
        ],
        required: { 'V(d)': 0.1249 },
      }),
      table,
    );
    expect(verdict?.verdict).toBe('compliant');
    expect(values['V(a)']).toBeCloseTo(0.70189, 5);
    expect(values['V(c)']).toBeCloseTo(0.1538, 5);
  });
});

describe('the range of a node voltage that is found', () => {
  it('is still found where the other node of that transistor lies below ground', () => {
    const at = (vdd: number) =>
      evaluateSheet(
        linesOfFile({
          ...{ formatVersion: 3, title: 't', imposed: { vdd, x: 0.45, in: 0.7, g: 0.9 } },
          transistors: [
            { ...wired('ML', 'p', 'mir mir vdd vdd'), L: 5e-7, W: 1e-5, region: 'none' },
            { ...wired('M1', 'n', 'mir g s gnd'), L: 5e-7, id: 1e-4, region: 'none' },
            { ...wired('M2', 'n', 'x in s gnd'), L: 5e-7, gm_id: 14, region: 'none' },
          ],
          elements: [{ name: 'I0', kind: 'I', between: ['s', 'gnd'], value: 1.2e-4 }],
        }),
        narrow,
      );
    const [inside, below] = [at(1.8), at(0.5)];
    expect(inside.verdict?.verdict).toBe('compliant');
    expect(below.verdict?.verdict).toBe('no-operating-point');
    expect(below.values['V(mir)']).toBeLessThan(0);
    expect(below.values['V(s)']).toBeCloseTo(inside.values['V(s)'], 9);
  });

  it('stays below a typed drain voltage where the gate of that transistor is found later', () => {
    const at = (out: number) =>
      evaluateSheet(
        linesOfFile({
          ...{ formatVersion: 3, title: 't', ports: ['in', 'c', 'out', 'vdd'] },
          imposed: { out, in: 'find', c: 'find', vdd: 1.8 },
          transistors: [
            {
              ...{ ...wired('M1', 'n', 'x in gnd gnd'), L: 5e-7, region: 'none' },
              ...{ gm_id: 12, gm_gds: 20, id: 1e-5 },
            },
            { ...wired('M2', 'n', 'out c x gnd'), L: 5e-7, gm_id: 14, region: 'none' },
          ],
        }),
        narrow,
      );
    const above = at(0.2);
    expect(above.verdict?.verdict).toBe('compliant');
    expect(above.values['V(x)']).toBeCloseTo(0.1801, 4);
    const below = at(0.15);
    const failed = below.items?.filter(({ status }) => status === 'failed');
    expect(failed).toMatchObject([
      { name: 'V(x)', cause: { kind: 'no-crossing', data: { range: { range: [0, 0.15] } } } },
    ]);
  });
});

describe('a ratio and a gm or a gds of a transistor with a current source', () => {
  // The two columns move with the drain voltage, as those of a real transistor do.
  const bent = withColumns(
    narrow,
    Object.fromEntries(
      [
        ['cgd', 'cgg*0.4*exp(-vds/0.15)'],
        ['gmb', 'gm*(0.2 + 0.05*vds)'],
      ].map(([key, expr]) => [key, evalColumn(narrow.grid, compileExpr(expr))]),
    ),
  );
  const [L, W] = [5e-7, 5e-6];
  const known = sizeDevice({ table: fixTable(bent, { vds: 0.25, vsb: 0 }), L, W, vgs: 0.7 });
  const { id, ...has } = known.quantities;

  it.each(
    ['ft', 'gm_cgd', 'cgd_cgg', 'gmb_gm', 'av0_ft', 'ft_eff', 'svth'].flatMap((q) => [
      [q, 'gm'],
      [q, 'gds'],
    ]),
  )('%s and %s give its drain and gate voltages', (...pair) => {
    const M1 = {
      ...wired('M1', 'n', 'd g gnd gnd'),
      ...{ L, region: 'none' as const },
      ...Object.fromEntries(pair.map((q) => [q, has[q]])),
    };
    const I1 = {
      name: 'I1',
      kind: 'I' as const,
      between: ['vdd', 'd'] as [string, string],
      value: id,
    };
    const imposed = { vdd: 1.8, g: 'find' };
    const { values, verdict } = evaluateSheet(
      linesOfFile({ formatVersion: 3, title: 't', imposed, transistors: [M1], elements: [I1] }),
      bent,
    );
    expect(verdict?.verdict).toBe('compliant');
    expect(values.M1__id / id).toBeCloseTo(1, 6);
    for (const q of pair) expect(values[`M1__${q}`] / has[q]).toBeCloseTo(1, 6);
  });
});

describe('values of which the search can not try each one', () => {
  // The gm of the tail transistor hardly moves with the gm/ID of the bias, so nearly the same gm comes back at others.
  it('come from the typed range of a gm/ID that follows from them, and leave a miss undetermined', () => {
    const { params, ...file } = wholeFile('otas/telescopic-cascode-ota');
    const typed = runSheet(linesWithLibrary({ ...file, params }), table);
    const range = { min: 15, max: 18 };
    const r = runSheet(
      linesWithLibrary({
        ...file,
        params: params!.map((q) =>
          q.name === 'gm_id_cbn' ? { ...q, value: 'find', range } : q,
        ) as FileParam[],
        required: { ...file.required, 'tail.gm': typed.values.tail__gm },
      }),
      table,
    );
    expect(r.values.gm_id_cbn).toBeGreaterThan(range.min);
    expect(r.values.gm_id_cbn).toBeLessThan(range.max);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(verdictReason(r.verdict!, r.items).map(lineText)).toContain(
      'Not every value of V(ar), V(a) and gm_id_cbn was tried. Another design is possible.',
    );
  }, 30_000);

  // Where a leakage current flows, two values of V_GS give the same gm/ID, so there are several designs to compare.
  it('are named where only one of the designs leaves them open', () => {
    const { params, ...file } = wholeFile('otas/five-transistor-ota');
    const device = generateEkvDevice({
      lengths: [5e-7, 7e-7, 1e-6],
      vgs: { min: 0, max: 1.8, step: 0.1 },
      vds: { min: 0, max: 1.8, step: 0.1 },
      vsb: { min: 0, max: 1, step: 0.5 },
    });
    const r = runSheet(
      linesWithLibrary({
        ...file,
        params: params!.map((q) => (q.name === 'VDD' ? { ...q, value: 1.08 } : q)) as FileParam[],
      }),
      withLeakage(device, 1e-10),
    );
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(verdictReason(r.verdict!, r.items).map(lineText)).toContain(
      'Not every value of V(tail) was tried. Another design is possible.',
    );
  }, 30_000);
});

/** The two halves of a pair have the same width and current. A gm/ID of 2.8 leaves the first one almost no V_DS, because
 *  the gate of the other one is far lower. Its gate voltage is then past the end of a table that ends at 1.2 V. */
const pairWithLowInput = (region?: 'none'): Partial<FileSheet> => {
  const half = { L: 5e-7, ...(region ? { region } : {}) };
  return {
    imposed: { in1: 'find', in2: 0.95, d1: 0.55, d2: 1.8, bias: 0.7 },
    transistors: [
      { ...wired('M1', 'n', 'd1 in1 tail gnd'), ...half, gm_id: 2.8, id: 'M2.id' },
      { ...wired('M2', 'n', 'd2 in2 tail gnd'), ...half, W: 'M1.W' },
      { ...wired('M3', 'n', 'tail bias gnd gnd'), ...half, W: 6e-6 },
    ],
  };
};

describe('a transistor that is out of saturation with almost no current', () => {
  // Below its first V_DS, this table has no numbers, and the proof takes in what they can be.
  const late = generateEkvDevice({
    lengths: [5e-7],
    vds: { min: 0.05, max: 1.8, step: 0.05 },
    vsb: { min: 0, max: 0.9, step: 0.3 },
  });
  const outAt = (source: string, below: FileTransistor[]) => {
    const { items } = evaluateSheet(
      linesOfFile({
        ...{ formatVersion: 3, title: 't', imposed: { vdd: 1.8, in: 1.5 } },
        transistors: [{ ...wired('M1', 'n', `out in ${source} gnd`), L: 5e-7, W: 1e-5 }, ...below],
        elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'out'], value: 1e-9 }],
      }),
      late,
    );
    return items!.flatMap((i) => {
      const { data } = i.status === 'failed' ? (i.cause as { data: SearchData }) : {};
      return (data?.direction && inRegionsOf(data)) || [];
    });
  };

  it('has a V_DS of 0 V in the reason, with its V_DSAT', () => {
    const diode = { ...wired('M2', 'n', 's s gnd gnd'), L: 5e-7, W: 1e-6, region: 'none' as const };
    const M1 = { device: 'M1', region: 'saturation', vds: 0 };
    expect(outAt('s', [diode])).toEqual([
      { at: expect.closeTo(0.169, 3), outside: [{ ...M1, vdsat: expect.closeTo(0.735, 2) }] },
    ]);
    // Node out is then as close to ground as the V_DS is to zero.
    expect(outAt('gnd', [])).toEqual([
      { at: 0, outside: [{ ...M1, vdsat: expect.closeTo(0.904, 2) }] },
    ]);
  });
});

describe('one voltage without a value', () => {
  const upTo = (max: number) =>
    generateDemoDevice({
      vgs: { min: 0, max, step: 0.01 },
      vds: { min: 0, max: 1.8, step: 0.05 },
      vsb: { min: 0, max: 0.9, step: 0.05 },
    });
  const verdictOf = (sheet: Partial<FileSheet>, max: number) =>
    evaluateSheet(linesOfFile({ formatVersion: 3, title: 't', ...sheet }), upTo(max));
  const read = (max: number, region?: 'none') => {
    const { verdict, items } = verdictOf(pairWithLowInput(region), max);
    return [verdict!.verdict, lineText(verdictReason(verdict!, items)[0])];
  };

  it.each([1.2, 1.8])('rests on the regions with a table up to %d V', (max) => {
    const why = 'M1 is out of saturation at every V(tail) that meets M1.id = M2.id.';
    expect(read(max)).toEqual(['non-compliant', why]);
  });

  it('names the same transistor with other names and with the parts in another order', () => {
    const named = JSON.stringify(pairWithLowInput()).replace(
      /M(\d)/g,
      (_, k) => `X${4 - Number(k)}`,
    );
    const file = { formatVersion: 3, title: 't', ...(JSON.parse(named) as Partial<FileSheet>) };
    const { verdict, items } = verdictOf(reversed(file as FileSheet), 1.2);
    expect(verdictReason(verdict!, items).map(lineText)).toEqual([
      'X3 is out of saturation at every V(tail) that meets X3.id = X2.id.',
    ]);
  });

  it.each([
    [['M1'], '(M1.vgs - 1.9)*1'],
    [['M2'], '(M2.vgs - 1.9)*1'],
    // M1 is out of saturation at one of the two voltages, and M2 at the other one.
    [[], '(M1.vgs - 1.9)*(M2.vgs - 1.9)'],
  ])('names %j where the sheet requires %s = 0', (names, left) => {
    const own = { L: 5e-7, W: 1e-5 };
    const { verdict, items } = verdictOf(
      {
        imposed: { vdd: 0.9, up: 'find', low: 'find' },
        required: { [left]: 0 },
        transistors: [
          { ...wired('M1', 'n', 'vdd up out gnd'), ...own, id: 2e-5 },
          { ...wired('M2', 'p', 'gnd low out vdd'), ...own },
        ],
      },
      1.2,
    );
    expect(verdict!.verdict).toBe('non-compliant');
    const [said] = verdictReason(verdict!, items).map(lineText);
    const [name] = names;
    expect(said).toContain(
      name ? `${name} is out of saturation` : 'Where every transistor is in its region',
    );
  });

  it('can have one where a gate is past the end of its table', () => {
    const [verdict] = read(1.2, 'none');
    expect(verdict).toBe('undetermined');
  });

  it.each([
    [1.8, 'undetermined'],
    [3, 'compliant'],
  ])('can have one where a gate lies above the supply, with a table up to %d V', (max, verdict) => {
    const own = { L: 5e-7, region: 'none' as const };
    const sheet: Partial<FileSheet> = {
      imposed: { gate: 'find', supply: 1.4, bias: 0.7 },
      transistors: [
        { ...wired('M1', 'n', 'supply gate low gnd'), ...own, gm_id: 1.5, W: 2e-7 },
        { ...wired('M2', 'n', 'low bias gnd gnd'), ...own, W: 6e-6 },
      ],
    };
    expect(verdictOf(sheet, max).verdict!.verdict).toBe(verdict);
  });
});
