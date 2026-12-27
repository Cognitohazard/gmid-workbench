import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../../demo';
import { ekvTable } from '../../demo/ekv.fixtures';
import { lineText, runSheet, verdictReason } from '..';
import type { SheetResult } from '../types';
import { evaluatePartly, holdDesign } from '../held';
import { errorsAt } from '../tableerror';
import { apart, wired } from './circuits.fixtures';
import { linesOfFile, searching, sought } from './file.fixtures';
import type { FileSheet } from './form';

const table = generateDemoDevice({
  lengths: [1.8e-7, 5e-7, 1e-6, 2e-6],
  vds: { min: 0, max: 1.8, step: 0.1 },
  vsb: { min: 0, max: 1, step: 0.25 },
});

const run = (file: FileSheet): SheetResult => runSheet(linesOfFile(file), table);
const reason = (res: SheetResult): string[] =>
  res.verdict ? verdictReason(res.verdict, res.items).map(lineText) : [];
/** What the row of a value says of the other values that meet the same target. */
const others = (res: SheetResult): string[] =>
  res.warnings.filter((w) => w.rule === 'sheet-other-value').map((w) => w.message);

describe('a target that is crossed twice inside a typed range', () => {
  const two = [sought('A', 0, 10), sought('B', 0, 10)];
  it.each([
    ['two requirements', searching(two, { 'A*A + B': 18, 'B*B + A': 8 })],
    [
      'two equations',
      searching(
        two,
        { e1: 18, e2: 8 },
        {
          equations: [
            { name: 'e1', expr: 'A*A + B' },
            { name: 'e2', expr: 'B*B + A' },
          ],
        },
      ),
    ],
    [
      'one of each',
      searching(two, { e1: 18, 'B*B + A': 8 }, { equations: [{ name: 'e1', expr: 'A*A + B' }] }),
    ],
  ])('finds two values that depend on each other, written as %s', (_, file) => {
    const res = run(file);
    expect(res.verdict?.verdict).toBe('compliant');
    expect(res.values.A).toBeCloseTo(4, 4);
    expect(res.values.B).toBeCloseTo(2, 4);
  });

  it('takes the lower value and names the other one', () => {
    const res = run(searching([sought('A', 0, 10)], { '(A - 3)*(A - 7)': 0 }));
    expect(res.values.A).toBeCloseTo(3, 6);
    expect(others(res)).toEqual(['7 meets (A - 3)*(A - 7) = 0 too. Narrow the range to take it.']);
  });

  it('names every other value', () => {
    const y = { name: 'y', expr: '(A - 1.1)*(A - 3.2)*(A - 5.3)*(A - 7.4)' };
    const res = run(searching([sought('A', 0, 10)], { y: 0 }, { equations: [y] }));
    expect(res.values.A).toBeCloseTo(1.1, 4);
    expect(others(res)).toEqual([
      '3.2, 5.3 and 7.4 meet y too. Narrow the range to take one of them.',
    ]);
  });

  it('takes the value at which another found value keeps to its range', () => {
    const B = (min: number, max: number) =>
      run(
        searching([sought('A', 0, 10), sought('B', min, max)], { '(A - 3)*(A - 7)': 0, B: 'A*A' }),
      );
    // B is 9 at A = 3 and 49 at A = 7.
    const res = B(20, 60);
    expect(res.values.A).toBeCloseTo(7, 4);
    expect(res.values.B).toBeCloseTo(49, 4);
    expect(others(res)).toEqual([
      '3 meets (A - 3)*(A - 7) = 0 too, but B is 9 there, and its range starts at 20.',
    ]);
    expect(B(5, 60).values.A).toBeCloseTo(3, 6);
  });

  it('finds the value beyond a jump at which the relation changes its sign', () => {
    const jump = '(P > 0.45 ? 1 : -1)*(P - Q + 0.1)';
    const res = run(searching([sought('P', 0, 1), sought('Q', 0, 1)], { 'P*Q': 0.4, [jump]: 0.4 }));
    expect(res.values.P).toBeCloseTo(0.8, 6);
    expect(res.values.Q).toBeCloseTo(0.5, 6);
  });

  it('takes no value at which the relation goes to infinity and changes its sign', () => {
    // Two resistances of A and -50: their parallel resistance is infinite at A = 50.
    const R = { name: 'R', expr: '1/(1/A - 1/50)' };
    const at = (target: number): SheetResult =>
      run(searching([sought('A', 10, 90)], { R: target }, { equations: [R] }));
    const res = at(100);
    expect(res.verdict?.verdict).toBe('compliant');
    expect(res.values.A).toBeCloseTo(100 / 3, 3);
    expect(others(res)).toEqual([]);
    // A resistance of -60 needs A = 300, beyond the range.
    expect(at(-60).verdict?.verdict).toBe('undetermined');
    expect(reason(at(0))).toContain(
      'The difference changes its sign at A = 50 without reaching zero.',
    );
  });

  it.each([
    ['touches its target without crossing it', '(A - 4.1)^2', '0.0756'],
    ['never reaches its target', '(A - 4.1)^2 + 1', '1.08'],
  ])('finds nothing where the relation %s, and claims no proof', (_, expr, closest) => {
    const res = run(searching([sought('A', 0, 10)], { [expr]: 0 }));
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(reason(res)).toEqual([
      `The tool found no A that meets ${expr} = 0.`,
      `It is closest at A = 4.38, where ${expr} is ${closest}.`,
      'The tool read 17 values from 0 to 10, the range of A in the sheet.',
    ]);
  });
});

/** A transistor with its load resistor. The power in the transistor is highest at 18 µA, where the output is
 *  at half the supply. So two currents give the same smaller power, and M1 leaves saturation at the higher
 *  one where that power is small. */
const loaded = (P1: number, m1: object = {}): FileSheet => ({
  formatVersion: 3,
  title: 'transistor with a load resistor',
  params: [sought('I1', 2e-6, 3.5e-5, 'A')],
  ports: ['in'],
  imposed: { vdd: 1.8, in: 'find' },
  transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), L: 5e-7, gm_id: 10, id: 'I1', ...m1 }],
  elements: [{ name: 'RL', kind: 'R', between: ['vdd', 'out'], value: 5e4 }],
  equations: [{ name: 'P1', expr: 'V(out)*M1.id', unit: 'W' }],
  required: { P1 },
});

describe('the typed range of a quantity of a transistor', () => {
  // The gate is above each source of the circuit, so only the gm/ID of the table limits it. The table has
  // gm/IDs on both sides of 8 and 16, and lengths on both sides of 0.6 µm.
  const amplifier = (name: string, unit: string, range: object, over: object): FileSheet => ({
    formatVersion: 3,
    title: 'one transistor',
    params: [{ name, owner: 'choice', value: 'find', unit, range }],
    imposed: { out: 0.4, in: 'find' },
    transistors: [
      {
        ...wired('M1', 'n', 'out in gnd gnd'),
        L: 5e-7,
        id: 1e-5,
        gm_id: 12,
        [unit === 'm' ? 'L' : 'gm_id']: name,
      },
    ],
    ...over,
  });
  const twice = (range: object): SheetResult =>
    run(amplifier('g', '1/V', range, { required: { '(M1.gm/M1.id - 8)*(M1.gm/M1.id - 16)': 0 } }));

  it.each([
    [{ max: 12 }, 8],
    [{ min: 12 }, 16],
    [{ min: 5, max: 12 }, 8],
  ])('holds the values that the designer accepts: %j', (range, found) => {
    const res = twice(range);
    expect(res.verdict?.verdict).toBe('compliant');
    expect(res.values.g).toBeCloseTo(found, 4);
  });

  it.each([
    [{ min: 18 }, /needs g = 16\s\/V, but its range starts at 18\s\/V\.$/],
    [{ min: 18, max: 25 }, /needs g = 16\s\/V, but its range starts at 18\s\/V\.$/],
    [{ min: 9, max: 12 }, /needs g = 16\s\/V, but its range ends at 12\s\/V\.$/],
    [{ min: 50, max: 60 }, /needs g = 16\s\/V, but its range starts at 50\s\/V\.$/],
  ])('of a gm/ID goes on across the table where %j holds no solution', (range, text) => {
    const res = twice(range);
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(res.values.g).toBeCloseTo(16, 4);
    expect(reason(res)[0]).toMatch(text);
  });

  it.each([
    [{ min: 1.5e-6 }, /needs L1 = 600\snm, but its range starts at 1\.5\s.m\.$/],
    [{ min: 1.5e-6, max: 2e-6 }, /needs L1 = 600\snm, but its range starts at 1\.5\s.m\.$/],
    [{ min: 3e-6, max: 5e-6 }, /needs L1 = 600\snm, but its range starts at 3\s.m\.$/],
  ])('of a length goes on across the table where %j holds no solution', (range, text) => {
    const res = run(amplifier('L1', 'm', range, { required: { 'L1*L1': 3.6e-13 } }));
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(res.values.L1).toBeCloseTo(6e-7, 12);
    expect(reason(res)[0]).toMatch(text);
  });

  it('of a length ends where the table ends', () => {
    const ending = (range: object): SheetResult =>
      run(amplifier('L1', 'm', range, { required: { 'M1.gds': gds } }));
    const { M1__gds: gds } = run(
      amplifier(
        'L1',
        'm',
        {},
        { params: [{ name: 'L1', owner: 'choice', value: 2e-6, unit: 'm' }] },
      ),
    ).values;
    for (const range of [{}, { max: 4e-6 }, { min: 1e-6, max: 4e-6 }]) {
      const res = ending(range);
      expect(res.verdict?.verdict).toBe('compliant');
      expect(res.values.L1).toBe(2e-6);
    }
  });

  it('of a width needs both ends, because no table and no circuit gives them', () => {
    const wide = (range: object): SheetResult =>
      run(
        amplifier('W1', 'm', range, {
          imposed: { out: 0.4, in: 0.6 },
          required: { 'M1.gm + M2.gm': 2e-4 },
          transistors: ['M1', 'M2'].map((name) => ({
            ...wired(name, 'n', 'out in gnd gnd'),
            L: 5e-7,
            W: 'W1',
          })),
        }),
      );
    const why = 'because the tool has no range of its own for a width.';
    expect(reason(wide({ max: 1e-5 }))).toEqual(['W1 has no minimum.', `Type one, ${why}`]);
    expect(reason(wide({ min: 1e-6 }))).toEqual(['W1 has no maximum.', `Type one, ${why}`]);
    expect(reason(wide({}))[0]).toBe('W1 has no range to search.');
    // A range that holds no solution is not widened either.
    const small = wide({ min: 1e-9, max: 2e-9 });
    expect(small.verdict?.verdict).toBe('undetermined');
    expect(small.values.W1).toBeUndefined();
    expect(reason(small)[0]).toMatch(
      /^The tool found no W1 that meets M1\.gm \+ M2\.gm = 200\sµS\.$/,
    );
  });
});

describe('the typed range of a gm/ID that the width and the current of its transistor give', () => {
  const file = (range: object, over: object = {}): FileSheet => ({
    formatVersion: 3,
    title: 'transistor with a load resistor',
    params: [{ name: 'g', owner: 'choice', value: 'find', unit: '1/V', range }],
    imposed: { vdd: 1.8, in: 'find' },
    transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), W: 4e-6, L: 5e-7, gm_id: 'g' }],
    elements: [{ name: 'RL', kind: 'R', between: ['vdd', 'out'], value: 5e4 }],
    equations: [{ name: 'Av', expr: 'M1.gm/(M1.gds + 1/RL)' }],
    required: { Av: 8 },
    ...over,
  });
  const free = run(file({}));
  const { g } = free.values;

  it.each([[{ max: 25 }], [{ min: 15 }], [{ min: 15, max: 25 }]])(
    'takes no search where %j holds it',
    (range) => {
      const res = run(file(range));
      expect(res.verdict?.verdict).toBe('compliant');
      expect(res.values).toEqual(free.values);
      expect(Object.keys(res.solved ?? {})).toEqual(['V(out)']);
    },
  );

  it.each([[{ max: 12 }], [{ min: 25 }], [{ min: 12, max: 15 }]])(
    'shows the value outside %j',
    (range) => {
      const res = run(file(range));
      expect(res.verdict?.verdict).toBe('non-compliant');
      expect(res.values.g / g).toBeCloseTo(1, 2);
      expect(reason(res)[0]).toMatch(/^Av = 8 needs g = 20\s\/V, but its range (starts|ends) at/);
    },
  );
});

describe('a gain that a stage has at two gm/IDs', () => {
  // The gain rises with the gate voltage, and falls again where the transistor gets near its triode region. V(out)
  // and the gm/ID depend on each other.
  const stage = (range: object): SheetResult =>
    runSheet(
      linesOfFile({
        formatVersion: 3,
        title: 'transistor with a load resistor',
        params: [{ name: 'g', owner: 'choice', value: 'find', unit: '1/V', range }],
        imposed: { vdd: 1.8, in: 'find' },
        transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), W: 1.9e-6, L: 5e-7, gm_id: 'g' }],
        elements: [{ name: 'RL', kind: 'R', between: ['vdd', 'out'], value: 4.5e4 }],
        equations: [{ name: 'Av', expr: 'M1.gm/(M1.gds + 1/RL)' }],
        required: { Av: 6.3 },
      }),
      ekvTable(),
    );

  it.each([
    [{ max: 12 }, 8.9],
    [{ min: 6, max: 12 }, 8.9],
    [{ min: 12 }, 15.6],
    [{ min: 13, max: 19 }, 15.6],
  ])('takes the one inside %j', (range, found) => {
    const res = stage(range);
    expect(Math.abs(res.values.g - found)).toBeLessThan(0.2);
    expect(res.values.Av).toBeCloseTo(6.3, 4);
  });

  it('shows one of them outside a range that holds neither', () => {
    const res = stage({ min: 11.5, max: 12.5 });
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(Math.abs(res.values.g - 15.6)).toBeLessThan(0.2);
    expect(reason(res)[0]).toMatch(/, but its range ends at 12\.5\s\/V\.$/);
  });
});

describe('a current that a target meets twice', () => {
  // I1*(1.8 V - 50 kΩ*I1) = P1
  const currents = (P1: number): number[] =>
    [-1, 1].map((sign) => (1.8 + sign * Math.sqrt(3.24 - 4 * 5e4 * P1)) / 1e5);

  it('is the lower one, and its row names the other one', () => {
    const res = run(loaded(1.2e-5));
    expect(apart(res.values.I1, currents(1.2e-5)[0])).toBeLessThan(1e-5);
    expect(others(res)).toEqual(['27.2\u00a0µA meets P1 too. Narrow the range to take it.']);
  });

  it('keeps its number where the error of the table is measured, which does not jump to the other one', () => {
    // M1 is read between two stored lengths, so the read has an error. `x` follows from its gds, and is
    // calculated again on each shifted table.
    const errorOf = (target: string): Record<string, number> => {
      const file = loaded(1.2e-5, { L: 7e-7 });
      const lines = linesOfFile({
        ...file,
        params: [...file.params!, sought('x', 0, 20)],
        equations: [...file.equations!, { name: 'r', expr: 'M1.gds*1e6' }],
        required: { ...file.required, [target]: 0 },
      });
      const design = holdDesign(lines, runSheet(lines, table), table, () => table, undefined);
      expect(evaluatePartly(design, {}).values.x).toBeGreaterThan(0);
      const { values } = errorsAt(design, { set: {} });
      return { I1: values.I1.error, x: values.x.error, r: values.r.error };
    };
    const one = errorOf('x - r');
    expect(one.I1).toBe(0);
    expect(one.x).toBeGreaterThan(0);
    expect(one.x).toBeCloseTo(one.r, 6);
    expect(errorOf('(x - r)*(x - 2*r)*(x - 3*r)').x).toBeCloseTo(one.x, 4);
  });

  it('is named in the note of a block, which has no row beside it', () => {
    const kid = { ...loaded(1.2e-5), ports: ['vdd'], imposed: { in: 'find' } } as FileSheet;
    const res = run({
      formatVersion: 3,
      title: 'parent',
      imposed: { vdd: 1.8 },
      blocks: [{ name: 'a', ref: 'kid', ports: { vdd: 'vdd' } }],
      sheets: [{ name: 'kid', sheet: kid }],
    } as FileSheet);
    expect(others(res)).toEqual([
      'block "a": 27.2\u00a0µA meets P1 too. Narrow the range of I1 to take it.',
    ]);
  });

  it('says why the other one would not do, where its transistor leaves saturation there', () => {
    const res = run(loaded(4e-6));
    expect(apart(res.values.I1, currents(4e-6)[0])).toBeLessThan(1e-5);
    expect(others(res)).toEqual(['33.6\u00a0µA meets P1 too, but M1 is not in saturation there.']);
  });

  it('is the one at which the transistor is in the region that the sheet states', () => {
    const res = run(loaded(4e-6, { region: 'triode' }));
    expect(apart(res.values.I1, currents(4e-6)[1])).toBeLessThan(1e-5);
    expect(others(res)).toEqual([
      '2.38\u00a0µA meets P1 too, but M1 is not in the triode region there.',
    ]);
  });
});

describe('the typed range of a node voltage', () => {
  const follower = (required: FileSheet['required'], min: number, max: number): FileSheet => ({
    formatVersion: 3,
    title: 'source follower',
    params: [sought('V_b', min, max, 'V')],
    imposed: { vdd: 1.8, in: 'V_b' },
    required,
    transistors: [{ ...wired('M1', 'n', 'vdd in out gnd'), L: 5e-7, gm_id: 12 }],
    elements: [{ name: 'is', kind: 'I', between: ['out', 'gnd'], value: 1e-5 }],
  });
  it('is searched where the sheet requires something of the node that holds the voltage', () => {
    for (const name of ['V(in)', 'V_b']) {
      const res = run(follower({ [`(${name} - 0.9)*(${name} - 1.3)`]: 0 }, 1.1, 1.5));
      expect(res.values.V_b).toBeCloseTo(1.3, 6);
      expect(others(res)).toEqual([]);
    }
  });

  const supply = (over: Partial<FileSheet>): FileSheet => ({
    formatVersion: 3,
    title: 'supply to find',
    params: [sought('V_s', 1, 1.7, 'V')],
    imposed: { vdd: 'V_s', vb: 0.55 },
    transistors: [
      { ...wired('M1', 'n', 'vdd vdd out gnd'), L: 5e-7, gm_id: 12 },
      { ...wired('M2', 'n', 'out vb gnd gnd'), L: 5e-7, id: 1e-5 },
    ],
    ...over,
  });
  it('of a supply is not limited by the voltage that a gate bias holds', () => {
    const res = run(supply({ required: { 'V_s*V_s': 1.44 } }));
    expect(res.values.V_s).toBeCloseTo(1.2, 6);
  });
  it('of a node between two others that leave it no room says so', () => {
    const res = run({
      ...follower({ 'V(out)*V(out)': 0.16 }, 0, 1),
      params: [{ name: 'V_m', owner: 'choice', value: 'find', unit: 'V' }],
      imposed: { vdd: 0.6, in: 1.2, out: 0.9, mid: 'V_m' },
      required: { 'M1.gm': 1e-4 },
      transistors: [
        { ...wired('M1', 'n', 'vdd in mid gnd'), L: 5e-7, W: 1e-5 },
        { ...wired('M2', 'n', 'mid in out gnd'), L: 5e-7, W: 1e-5 },
      ],
      elements: [],
    });
    expect(reason(res)[0]).toMatch(
      /M1 and M2, V_m would have to be above V\(out\) .* and below V\(vdd\)/,
    );
  });

  it('of a supply without one is what the tables hold, because nothing in the circuit limits it', () => {
    const open = { name: 'V_s', owner: 'choice', value: 'find', unit: 'V' } as const;
    const find = (over: object): SheetResult =>
      run(supply({ params: [open], required: { 'V_s*V_s': 1.44 }, ...over }));
    expect(find({}).values.V_s).toBeCloseTo(1.2, 6);
    // Nothing between ground and the end of the tables gives this one, and that proves nothing.
    expect(find({ required: { 'V_s*V_s': 9 } }).verdict?.verdict).toBe('undetermined');
  });

  const kid = (min: number, max: number): FileSheet => ({
    ...follower({ 'V(out)': 0.4 }, min, max),
    ports: ['vdd'],
    imposed: { in: 'V_b' },
    provides: ['V_b'],
  });
  it.each([
    [0.3, 0.5, false],
    [0.8, 1.5, true],
  ])('in a block from %s to %s V reads as on the top sheet', (min, max, isFound) => {
    const verdict = isFound ? 'compliant' : 'non-compliant';
    const top = run({ ...kid(min, max), ports: undefined, imposed: { vdd: 1.8, in: 'V_b' } });
    const inside = run({
      formatVersion: 3,
      title: 'parent',
      imposed: { vdd: 1.8 },
      blocks: [{ name: 'a', ref: 'kid', ports: { vdd: 'vdd' } }],
      sheets: [{ name: 'kid', sheet: kid(min, max) }],
    } as FileSheet);
    for (const res of [top, inside]) expect(res.verdict?.verdict).toBe(verdict);
    expect(reason(top)).toEqual(
      isFound
        ? []
        : ['V(out) = 0.4\u00a0V needs V_b = 1.05\u00a0V, but its range ends at 0.5\u00a0V.'],
    );
    expect(reason(inside)).toEqual(
      isFound
        ? []
        : [
            'V(out) = 0.4\u00a0V needs V_b = 1.05\u00a0V in block a, but its range ends at 0.5\u00a0V.',
          ],
    );
    expect(inside.values.a__V_b).toBeCloseTo(top.values.V_b, 6);
  });
});
