// A length that depends on the voltages of the circuit, found together with them.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedMirrorDemo, withColumns } from '../demo';
import { compileExpr, evalColumn } from '../derive';
import type { FileParam, FileSheet } from './file';
import { linesOfFile } from './file/file.fixtures';
import { wired } from './file/circuits.fixtures';
import { evaluateSheet } from './eval';
import { table } from './library.fixtures';
import type * as Together from './together';
import type { SheetResult } from './types';

/** How often the other values are searched for at one length, and whether each such search reads as given up. */
const tried = vi.hoisted(() => ({ lengths: 0, isGivenUp: false }));
vi.mock('./together', async (original) => {
  const real = await original<typeof Together>();
  const valuesTogether: typeof real.valuesTogether = (...a) => {
    tried.lengths++;
    const found = real.valuesTogether(...a);
    return tried.isGivenUp && 'points' in found
      ? { ...found, isAll: false, isAllButJumps: false }
      : found;
  };
  return { ...real, valuesTogether } satisfies typeof Together;
});
beforeEach(() => void Object.assign(tried, { lengths: 0, isGivenUp: false }));

const tables: Record<string, typeof table> = { n: table, p: signedMirrorDemo(table) };
const devices = Object.assign((name: string) => tables[name], {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
});

/** A sheet whose length `L1` has to give `line` the value `target`, or has a number of its own. */
const sheet = (circuit: object, line: string, target: number, L1?: number): SheetResult => {
  const length = { name: 'L1', owner: 'choice', unit: 'm', value: L1 ?? 'find' } as FileParam;
  const file = {
    formatVersion: 3,
    title: 't',
    params: [length],
    equations: [{ name: 'got', expr: line }],
    ...(L1 === undefined ? { required: { got: target } } : {}),
    ...circuit,
  } as unknown as FileSheet;
  return evaluateSheet(linesOfFile(file), table, devices, { rangePoint: 'none' });
};
const ohms = (name: string, a: string, b: string, value: number) => ({
  name,
  kind: 'R',
  between: [a, b],
  value,
});
const size = { L: 'L1', region: 'none' };

/** A common-source stage with a resistor at its source. */
const stage = {
  imposed: { vdd: 1.8, in: 0.9 },
  transistors: [{ ...wired('M1', 'n', 'out in s gnd'), ...size, W: 1e-5 }],
  elements: [ohms('RS', 's', 'gnd', 5e3), ohms('RD', 'vdd', 'out', 2e4)],
};
/** Two transistors that each have their gate at the drain of the other one. */
const latch = {
  imposed: { vdd: 1.8 },
  transistors: [
    { ...wired('M1', 'n', 'a b s gnd'), ...size, W: 2e-6 },
    { ...wired('M2', 'n', 'b a s gnd'), ...size, W: 2e-6 },
  ],
  elements: [ohms('RA', 'vdd', 'a', 2e3), ohms('RB', 'vdd', 'b', 2e3), ohms('RS', 's', 'gnd', 5e3)],
};

/** A stage with a resistor at its drain, whose length and resistor are to be found or have the numbers in `typed`. */
const amplifier = (
  states: object,
  required: object,
  range?: { min: number; max: number },
  typed: Record<string, number> = {},
): SheetResult => {
  const params = [
    { name: 'L1', unit: 'm', range },
    { name: 'R1', unit: 'Ω', range: { min: 1e3, max: 4e5 } },
  ].map((p) => ({ ...p, owner: 'choice', value: typed[p.name] ?? 'find' }));
  const circuit = {
    imposed: { vdd: 1.8, in: 'find' },
    transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), ...size, ...states }],
    elements: [{ ...ohms('RD', 'vdd', 'out', 0), value: 'R1' }],
  };
  return sheet({ ...circuit, params, required }, 'V(out)', 0);
};

describe('a length that depends on the voltages of the circuit', () => {
  it('is found with them', () => {
    const typed = sheet(stage, 'M1.gm/M1.gds', 0, 1e-6);
    const r = sheet(stage, 'M1.gm/M1.gds', typed.values.got);
    expect(r.verdict?.verdict).toBe('compliant');
    expect(r.values.L1).toBe(1e-6);
    expect(r.values['V(s)']).toBeCloseTo(typed.nodes!.levels.s.level!, 9);
  });

  it('is found where only one of several operating points meets the line', () => {
    // At 0.5 µm, the two drains are 0, 0.27 or -0.27 V apart, and at 2 µm only 0 V is left.
    const apart = 'V(a) - V(b)';
    const checks = [{ id: 'c', kind: 'critical', lhs: 'got', op: '>=', rhs: 0.1 }];
    const { got } = sheet({ ...latch, checks }, apart, 0, 5e-7).values;
    expect(got).toBeGreaterThan(0.1);
    const r = sheet(latch, apart, got);
    expect(r.verdict?.verdict).toBe('compliant');
    expect(r.values.got).toBeCloseTo(got, 6);
    expect(r.values.L1).toBe(5e-7);
  });

  // Two of the three operating points end between 0.6 and 0.7 µm, where the sum is 3.3 V and not 2 V.
  it.each([
    ['any length', undefined, 70],
    ['0.5 to 1 µm', { min: 5e-7, max: 1e-6 }, 100],
  ])('is not looked for on and on where no design comes near, from %s', (_, range, most) => {
    const params = [{ name: 'L1', owner: 'choice', unit: 'm', value: 'find', range }];
    const r = sheet({ ...latch, params }, 'V(a) + V(b)', 2);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(tried.lengths).toBeLessThan(most);
  });

  it('is not found where the line holds only between two stored lengths, and the reason says so', () => {
    const [low, high] = [5e-7, 1e-6].map((l) => sheet(stage, 'M1.gm/M1.gds', 0, l).values.got);
    expect(low).toBeLessThan(50);
    expect(high).toBeGreaterThan(50);
    const r = sheet(stage, 'M1.gm/M1.gds', 50);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(r.values.L1).toBeUndefined();
    expect(r.solve).toMatchObject({
      ...{ kind: 'no-solution', unknown: 'L1', because: 'between-lengths', range: [5e-7, 1e-6] },
      message: "A found L comes in steps, so got can't be exactly 50. Require at least 50.",
    });
  });

  // The table has four lengths, and two of them are in the range. Two lines are required. The gm/ID and the gm
  // give the current, so the transistor is no switch that can be off, and the sheet is calculated once.
  it.each([
    ['both lines at each length', { id: 2e-5 }, undefined, false, 4 + 4],
    ['these and the one of a stated gm', { gm: 2.6e-4 }, undefined, false, 4 + 4 + 4],
    [
      'both lines in the range, and then outside',
      { id: 2e-5 },
      { min: 3e-7, max: 1e-6 },
      false,
      2 + 2 + 4 + 4,
    ],
    [
      'one line where a search gives up, and the other at one length',
      { id: 2e-5 },
      undefined,
      true,
      4 + 1,
    ],
  ])('is looked for with %s', (_, states, range, isGivenUp, lengths) => {
    tried.isGivenUp = isGivenUp;
    const r = amplifier({ gm_id: 13, ...states }, { 'M1.gmb': 8e-5, 'M1.vth': 0.4 }, range);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(tried.lengths).toBe(lengths);
  });

  it('is named where it lies outside its typed range and only a second line shows it', () => {
    const set = { gm_id: 13, id: 2e-5 };
    const { M1__vth, M1__gds } = amplifier(set, {}, undefined, { L1: 5e-7, R1: 3e4 }).values;
    const required = { 'M1.vth': M1__vth, 'M1.gds': M1__gds };
    const r = amplifier(set, required, { min: 1e-6, max: 2e-6 });
    expect(r.verdict?.verdict).toBe('non-compliant');
    expect(r.values.L1).toBe(5e-7);
  });

  it('is not known where no length that was tried meets the line', () => {
    const r = sheet(stage, 'M1.gm/M1.gds', 1000);
    expect(r.verdict?.verdict).toBe('undetermined');
    const { message } = r.warnings.find((w) => w.rule === 'sheet-solve')!;
    expect(message.replaceAll('\u00a0', ' ')).toMatch(
      /^got 105 \/ 1000 −89 % at L1 = 2 µm\. The tool found no L1 that meets got = 1000\./,
    );
  });
});

describe('a length that follows from a quantity of its transistor', () => {
  // The threshold voltage of a real transistor changes with its length.
  const rolled = withColumns(table, {
    vth: evalColumn(table.grid, compileExpr('vth - 2e-8/l')),
  });
  const amps = { name: 'I1', kind: 'I', between: ['s', 'gnd'], value: 2e-5 };
  /** A source follower with a current source, whose length is typed, or found from what is required. */
  const follower = (states: object, required?: object, on = rolled): SheetResult =>
    evaluateSheet(
      linesOfFile({
        formatVersion: 3,
        title: 't',
        params: [{ name: 'L1', owner: 'choice', unit: 'm', value: required ? 'find' : 5e-7 }],
        imposed: { vdd: 1.8, in: 1.1 },
        transistors: [{ ...wired('M1', 'n', 'vdd in s gnd'), ...size, ...states }],
        elements: [amps],
        ...(required ? { required } : {}),
      } as unknown as FileSheet),
      on,
    );
  const known = follower({ gm_id: 12 }).values;
  const isFound = ({ values, verdict }: SheetResult): void => {
    expect(verdict?.verdict).toBe('compliant');
    expect(values.L1).toBe(5e-7);
    expect(values['V(s)']).toBeCloseTo(known['V(s)'], 3);
  };

  it.each(['cgg', 'gds', 'gm_gds', 'ft'].flatMap((q) => ['gm_id', 'gm', 'W'].map((by) => [q, by])))(
    'is found from %s beside %s, together with the voltage at its source',
    (q, by) => isFound(follower({ [by]: known[`M1__${by}`] }, { [`M1.${q}`]: known[`M1__${q}`] })),
  );

  it.each([['gm'], ['W'], ['gm and W']])(
    'is found from a gm beside a width, with %s on its line',
    (on) => {
      const [stated, required] = [true, false].map((isOn) =>
        Object.fromEntries(
          ['gm', 'W']
            .filter((q) => on.split(' ').includes(q) === isOn)
            .map((q) => [isOn ? q : `M1.${q}`, known[`M1__${q}`]]),
        ),
      );
      isFound(follower(stated, required));
    },
  );

  it('is found from a gm beside a current for each metre of width', () =>
    isFound(follower({ id_w: known.M1__id / known.M1__W }, { 'M1.gm': known.M1__gm })));

  it('is found from its threshold voltage, which is the same at each gate voltage', () =>
    isFound(follower({}, { 'V(s)': known['V(s)'], 'M1.vth': known.M1__vth })));

  // 0.1 % of a gate voltage would change the current by about 1 %, so its two sides agree to 0.1 % of the current.
  it.each([
    [0, 5e-7],
    [2e-5, 5e-7],
    [5e-4, undefined],
  ])('is found from a gate voltage by the current that it gives: %s V off', (off, found) => {
    const wide = (over: object): SheetResult =>
      evaluateSheet(
        linesOfFile({
          formatVersion: 3,
          title: 't',
          imposed: { in: 0.6, out: 0.9 },
          transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), ...size, W: 5e-6 }],
          ...over,
        } as unknown as FileSheet),
        table,
      );
    const params = (value: number | 'find') => [{ name: 'L1', owner: 'choice', unit: 'm', value }];
    const { M1__id: id } = wide({ params: params(5e-7) }).values;
    const M1 = { ...wired('M1', 'n', 'out in gnd gnd'), ...size, W: 5e-6, id };
    const r = wide({
      params: params('find'),
      imposed: { in: 0.6 + off, out: 0.9 },
      transistors: [M1],
    });
    expect(r.verdict?.verdict).toBe(found ? 'compliant' : 'undetermined');
    expect(r.values.L1).toBe(found);
  });

  it.each([
    [0, 'compliant'],
    [2.7e-4, 'undetermined'],
  ])('has one answer from a gm/ID and from a width: V(s) %s V off', (off, answer) => {
    for (const by of ['gm_id', 'W']) {
      const required = { 'V(s)': known['V(s)'] + off };
      const r = follower({ [by]: known[`M1__${by}`] }, required);
      expect(r.verdict?.verdict, by).toBe(answer);
    }
  });

  it('is found at each stored length that meets the line', () => {
    // The threshold voltage is the highest at 0.75 µm, so it is the same at 0.5 and at 1 µm.
    const peaked = withColumns(table, {
      vth: evalColumn(table.grid, compileExpr('vth - 4e10*(l - 0.75e-6)^2')),
    });
    const W = 5e-6;
    const { M1__vth: vth } = follower({ W }, undefined, peaked).values;
    const { values, verdict, warnings } = follower({ W }, { 'M1.vth': vth }, peaked);
    expect(verdict?.verdict).toBe('compliant');
    expect(values.L1).toBe(5e-7);
    const said = warnings.map(({ message }) => message.replaceAll('\u00a0', ' '));
    expect(said).toContainEqual(expect.stringMatching(/^1 µm meets .* too\./));
  });

  it('is found from a gm/gds beside a gm and a current, as from a gm/ID', () => {
    const stage = (states: object, required?: object) => ({
      imposed: { vdd: 1.8, in: 'find', out: 0.9 },
      transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), ...size, id: 2e-5, ...states }],
      ...(required ? { required } : {}),
    });
    const { got } = sheet(stage({ gm_id: 12 }), 'M1.gm_gds', 0, 1e-6).values;
    for (const states of [{ gm_id: 12 }, { gm: 2.4e-4 }]) {
      const r = sheet(stage(states, { 'M1.gm_gds': got }), '1', 1);
      expect(r.verdict?.verdict).toBe('compliant');
      expect(r.values.L1).toBe(1e-6);
    }
  });

  // Two drain voltages fit at some lengths, and none fits at others.
  it.each([
    [['V(in)', 'M1.gm', 'M1.cgg'], 1.4],
    [['M1.gm', 'M1.W', 'M1.gds'], 0.8],
  ])('is found from %s in a stage with a load at a drain of %s V', (from, out) => {
    const load = { ...wired('M2', 'p', 'out bias vdd vdd'), L: 1e-6, W: 1e-5, region: 'none' };
    const loaded = (states: object, required: object): SheetResult =>
      evaluateSheet(
        linesOfFile({
          formatVersion: 3,
          title: 't',
          params: [
            { name: 'L1', owner: 'choice', unit: 'm', value: 'gm_id' in states ? 5e-7 : 'find' },
          ],
          imposed: { vdd: 1.8, bias: 1, in: 'find' },
          transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), ...size, ...states }, load],
          required,
        } as unknown as FileSheet),
        table,
        devices,
        { rangePoint: 'none' },
      );
    const { values: has } = loaded({ gm_id: 15 }, { 'V(out)': out });
    const { values, verdict } = loaded(
      {},
      Object.fromEntries(from.map((q) => [q, has[q.replace('.', '__')]])),
    );
    expect(verdict?.verdict).toBe('compliant');
    expect(values.L1).toBe(5e-7);
  });
});
