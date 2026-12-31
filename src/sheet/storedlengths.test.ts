// A length that is found from an exact target, with the voltages that depend on it.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedMirrorDemo, withColumns } from '../demo';
import { compileExpr, evalColumn } from '../derive';
import type { FileParam, FileSheet } from './file';
import { linesOfFile } from './file/file.fixtures';
import { wired } from './file/circuits.fixtures';
import { evaluateSheet } from './eval';
import { lineText, verdictReason } from './describe';
import { libraryEntries, sheet as fromLibrary, table } from './library.fixtures';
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

  // Two of the three operating points end between 0.6 and 0.7 µm, where the sum is 3.3 V and not 2 V. So the target does
  // not hold between two stored lengths. Each transistor can be a switch that is off, so the sheet is calculated twice.
  it.each([
    ['any length', undefined],
    ['0.5 to 1 µm', { min: 5e-7, max: 1e-6 }],
  ])('is tried once at each stored length where no design comes near, from %s', (_, range) => {
    const params = [{ name: 'L1', owner: 'choice', unit: 'm', value: 'find', range }];
    const r = sheet({ ...latch, params }, 'V(a) + V(b)', 2);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(r.solve).not.toMatchObject({ because: 'between-lengths' });
    expect(tried.lengths).toBe(2 * 4);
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

  // The table has four lengths, and two of them are in the range, which come first. None gives a number, so the length
  // in the middle is read once more for the reason.
  it.each([
    ['a current', { id: 2e-5 }, undefined, false],
    ['a gm in place of the current', { gm: 2.6e-4 }, undefined, false],
    ['a range that holds no length', { id: 2e-5 }, { min: 3e-7, max: 1e-6 }, false],
    ['searches that give up', { id: 2e-5 }, undefined, true],
  ])('is tried once at each stored length, with %s', (_, states, range, isGivenUp) => {
    tried.isGivenUp = isGivenUp;
    const r = amplifier({ gm_id: 13, ...states }, { 'M1.gmb': 8e-5, 'M1.vth': 0.4 }, range);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(tried.lengths).toBe(4 + 1);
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

  it.each([
    ...['cgg', 'gds', 'gm_gds', 'ft'].flatMap((q) => ['gm_id', 'gm', 'W'].map((by) => [q, by])),
    ['W', 'gm_id'],
    ['vgs', 'gm_id'],
  ])('is found from %s beside %s, together with the voltage at its source', (q, by) =>
    isFound(follower({ [by]: known[`M1__${by}`] }, { [`M1.${q}`]: known[`M1__${q}`] })),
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

describe('two lengths, or a length in a block', () => {
  const lengths = (values: Record<string, number | 'find'>) =>
    Object.entries(values).map(([name, value]) => ({ name, owner: 'choice', unit: 'm', value }));
  const cascode = {
    formatVersion: 3,
    title: 't',
    imposed: { cas: 1.3, out: 1.2, in: 'find' },
    transistors: [
      { ...wired('M1', 'n', 'x in gnd gnd'), L: 'L1', id: 2e-5, gm_id: 14 },
      { ...wired('M2', 'n', 'out cas x gnd'), L: 'L2', gm_id: 14 },
    ],
  };
  const run = (file: object): SheetResult =>
    evaluateSheet(linesOfFile(file as unknown as FileSheet), table, devices, {
      rangePoint: 'none',
    });
  const own = ['M1.gm_gds', 'M2.gm_gds'];
  const typed = { L1: 1e-6, L2: 5e-7 };

  it('are found from a target of each one', () => {
    const { values: has } = run({ ...cascode, params: lengths(typed) });
    const required = Object.fromEntries(own.map((q) => [q, has[q.replace('.', '__')]]));
    const open = lengths({ L1: 'find', L2: 'find' });
    const { values, verdict } = run({ ...cascode, params: open, required });
    expect(verdict?.verdict).toBe('compliant');
    expect(values).toMatchObject(typed);
  });

  it('are not found where each target reads both, and the reason names them', () => {
    const equations = [
      { name: 'sum', expr: own.join(' + ') },
      { name: 'product', expr: own.join(' * ') },
    ];
    const { sum, product } = run({ ...cascode, equations, params: lengths(typed) }).values;
    const open = lengths({ L1: 'find', L2: 'find' });
    const r = run({ ...cascode, equations, params: open, required: { sum, product } });
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(r.warnings[0].message.replaceAll('\u00a0', ' ')).toMatch(
      / together\. Type a value for L1 or L2\.$/,
    );
  });

  it.each([['its sheet'], ['the sheet above']])('is found from a target in %s', (where) => {
    const { formatVersion, title, imposed, ...inner } = cascode;
    const [got, ports] = ['M2.gm_gds', { out: 'out', cas: 'cas', in: 'in' }];
    const outer = (value: number | 'find', target?: number): SheetResult => {
      const isInside = where === 'its sheet';
      const sheet = {
        ...{ formatVersion, title, ports: Object.keys(ports), provides: [got] },
        ...inner,
        params: lengths({ L1: 1e-6, L2: value }),
        ...(target !== undefined && isInside ? { required: { [got]: target } } : {}),
      };
      return run({
        ...{ formatVersion, title, imposed },
        blocks: [{ name: 'amp', ref: 'stage', ports }],
        sheets: [{ name: 'stage', sheet }],
        ...(target !== undefined && !isInside ? { required: { [`amp.${got}`]: target } } : {}),
      });
    };
    const has = outer(5e-7).values;
    const { values, verdict } = outer('find', has[`amp__${got.replace('.', '__')}`]);
    expect(verdict?.verdict).toBe('compliant');
    expect(values.amp__M2__L).toBe(5e-7);
    expect(values['V(in)']).toBeCloseTo(has['V(in)'], 9);
  });
});

describe('what is shown at a length that is found', () => {
  type Run = (value: number | 'find', required?: Record<string, number>) => SheetResult;
  /** A library sheet whose length `name` is open or typed, with other numbers in its design. */
  const library =
    (path: string, name: string, numbers: Readonly<Record<string, number>> = {}): Run =>
    (value, required = {}) => {
      const own = { ...numbers, [name]: value };
      const change = (file: FileSheet): FileSheet => ({
        ...file,
        params: file.params!.map((p) => ({ ...p, value: own[p.name] ?? p.value }) as FileParam),
        required: { ...file.required, ...required },
      });
      return evaluateSheet(fromLibrary(path, change), table, devices, { rangePoint: 'none' });
    };
  /** A source follower of a fixed width. A longer channel needs a larger V_GS. */
  const follower =
    (input: number): Run =>
    (value, required = {}) =>
      evaluateSheet(
        linesOfFile({
          formatVersion: 3,
          title: 't',
          params: [{ name: 'L1', owner: 'choice', unit: 'm', value }],
          imposed: { vdd: 1.4, in: input },
          transistors: [{ ...wired('M1', 'n', 'vdd in s gnd'), ...size, W: 5e-6 }],
          elements: [{ name: 'I1', kind: 'I', between: ['s', 'gnd'], value: 2e-5 }],
          required,
        } as unknown as FileSheet),
        table,
        devices,
        { rangePoint: 'none' },
      );
  const reasonOf = ({ verdict, items }: SheetResult): string =>
    verdictReason(verdict!, items!).map(lineText).join(' ').replaceAll('\u00a0', ' ');

  /** Finds the length from what `target` is at 0.5 µm, and compares all that is shown with the sheet in which this length is
   *  typed. */
  const isAsTyped = (run: Run, name: string, target: string): SheetResult => {
    const typed = run(5e-7);
    const found = run('find', { [target]: typed.values[target.replace('.', '__')] });
    expect(found.values[name]).toBe(5e-7);
    expect(found.verdict!.verdict).toBe(typed.verdict!.verdict);
    expect(reasonOf(found)).toBe(reasonOf(typed));
    expect(found.warnings.map((w) => w.message)).toEqual(typed.warnings.map((w) => w.message));
    for (const [key, x] of Object.entries(typed.values))
      expect(Math.abs(found.values[key] - x), key).toBeLessThanOrEqual(1e-9 * Math.abs(x));
    return found;
  };

  const lengths = libraryEntries().flatMap(({ path, doc: { params = [], transistors = [] } }) =>
    params.flatMap(({ name }): [string, string, string][] => {
      const device = transistors.find((t) => 'L' in t && t.L === name);
      // A switch can carry no current. Its gm is then zero at every length, but its C_gg still depends on the length.
      const target = device && 'region' in device && device.region === 'triode' ? 'cgg' : 'gm_gds';
      return device ? [[path, name, `${device.name}.${target}`]] : [];
    }),
  );
  it.each([
    ...lengths,
    // V(mir) - V(xd) of this sheet is required too, and it gives a voltage at every length.
    ['multistage/two-stage-cascode-comp-ota', 'L_casc', 'Av1'],
    // The V_GS stays on the line of this transistor beside its width.
    ['otas/folded-cascode-ota', 'L_in', 'inr.vgs'],
    // A gm/ID beside a width is one more statement that the length has to meet.
    ['otas/telescopic-cascode-ota', 'L_casc', 'casc_nr.gm_id'],
    ['otas/telescopic-cascode-ota', 'L_casc', 'casc_pr.gm_id'],
    ['otas/gain-boosted-cascode-ota', 'L_casc', 'casc_nr.gm_id'],
    ['otas/folded-cascode-ota', 'L_casc', 'pcasc_r.gm_id'],
  ])('is the sheet %s with %s typed, from %s', (path, name, target) => {
    isAsTyped(library(path, name), name, target);
  });

  it('gives each of two lengths its own target', () => {
    const run = (
      lengths: Readonly<Record<string, number | 'find'>>,
      required = {},
    ): SheetResult => {
      const change = (file: FileSheet): FileSheet => ({
        ...file,
        params: file.params!.map((p) => ({ ...p, value: lengths[p.name] ?? p.value }) as FileParam),
        required: { ...file.required, ...required },
      });
      const lines = fromLibrary('otas/current-mirror-ota', change);
      return evaluateSheet(lines, table, devices, { rangePoint: 'none' });
    };
    const typed = run({ L_mir: 5e-7, L_tail: 1e-6 });
    const { mload_f__gm_gds, Av } = typed.values;
    const found = run({ L_mir: 'find', L_tail: 'find' }, { 'mload_f.gm_gds': mload_f__gm_gds, Av });
    expect(found.values.L_mir).toBe(5e-7);
    expect(found.verdict!.verdict).toBe(typed.verdict!.verdict);
  });

  it('needs no search of a voltage that an entry of the sheet gives', () => {
    const run = library('otas/inverter-based-ota', 'L_p');
    isAsTyped(run, 'L_p', 'p.W');
    // The sheet requires V(out), so the currents at this node say which length fits.
    expect(tried.lengths).toBe(0);
  });

  it.each([
    ['mirrors-bias/cascode-current-mirror', 'L', 'ref.gm_gds'],
    ['mirrors-bias/cascode-current-mirror', 'L_c', 'ref_casc.gm_gds'],
    ['multistage/two-stage-cascode-comp-ota', 'L_ld1', 'ld1.gm_gds'],
    ['otas/telescopic-cascode-ota', 'L_casc', 'casc_n.gm_gds'],
  ])('is the sheet %s with %s typed, below a supply that is too low', (path, name, target) => {
    const { verdict } = isAsTyped(library(path, name, { VDD: 1.08 }), name, target);
    expect(verdict!.verdict).toBe('no-operating-point');
  });

  it('is the sheet with this length typed where longer ones have no operating point', () => {
    const run = follower(0.5);
    expect(run(1e-6).verdict!.verdict).toBe('no-operating-point');
    isAsTyped(run, 'L1', 'M1.gm_gds');
  });

  it('is the number of the target at the only length that has an operating point', () => {
    const run = follower(0.4);
    expect(run(5e-7).verdict!.verdict).toBe('no-operating-point');
    const found = run('find', { 'M1.gm_gds': 60 });
    expect(found.verdict!.verdict).toBe('undetermined');
    expect(reasonOf(found)).toMatch(/ only at L1 = 180 nm, where M1\.gm_gds is 52\.8 V\/V\.$/);
  });

  it('is why the length in the middle has no operating point, where none has one', () => {
    const run = follower(0.35);
    const found = run('find', { 'M1.gm_gds': 60 });
    // A length between two stored ones can still have one.
    expect(found.verdict!.verdict).toBe('undetermined');
    expect(reasonOf(found)).toBe(
      'The tool could not calculate the circuit at any L1 that it tried, from 0.18 µm to 2 µm. ' +
        `At L1 = 1 µm, ${reasonOf(run(1e-6))}`,
    );
  });
});
