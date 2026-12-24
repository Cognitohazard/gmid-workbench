// A sized design of a sheet file at another condition and at the ends of its operating range. Each library
// sheet gives the currents and voltages that it gives in the earlier format. The plain circuits show what
// stays and what moves, and what the result says about it.

import { describe, expect, it } from 'vitest';
import { groupDevices, runConditions } from '../../corners';
import type { DeviceTable } from '../../types';
import { apart, converted, ota, sizesOf } from './circuits.fixtures';
import type { FileSheet } from './form';
import { readSheet } from './read';
import { libraryEntries, REFS, table } from '../library.fixtures';
import { quantityText } from '../quantity';
import { sizedDesign } from '../sized';
import type { LinedSheet } from '../lines';
import type { RangeEndReport, SheetDoc, SheetResult } from '../types';

const condition = (corner: string, share: number): DeviceTable => ({
  ...table,
  id: { device: 'dev', condition: { corner, temp: 27 } },
  grid: {
    ...table.grid,
    quantities: new Map(
      [...table.grid.quantities].map(([name, column]) => [
        name,
        ['id', 'gm', 'gds', 'gmb'].includes(name) ? column.map((x) => share * x) : column,
      ]),
    ),
  },
});
// The second one has less current at each voltage.
const [device] = groupDevices([condition('tt', 1), condition('ss', 0.8)]);

/** The design point, and the same design at the slow condition. */
function runs(sheet: SheetDoc | LinedSheet): readonly [SheetResult, SheetResult] {
  const [tt, ss] = device.keys;
  const all = runConditions(sheet, device, [tt, ss], () => device, REFS, tt);
  const at = (key: typeof tt): SheetResult => all.find((r) => r.key === key)!.result!;
  return [at(tt), at(ss)];
}
const file = (f: FileSheet): readonly [SheetResult, SheetResult] => runs(readSheet(f).lines!);

const NODE_SEARCH = [
  'otas/folded-cascode-ota',
  'otas/gain-boosted-cascode-ota',
  'otas/telescopic-cascode-ota',
];

describe('a library sheet at another condition and at its range ends', () => {
  const sheets = libraryEntries().map(({ path, doc }) => [path, doc] as const);

  it.each(sheets.filter(([path]) => !NODE_SEARCH.includes(path)))(
    'has the currents and voltages of the earlier format: %s',
    (path, doc) => {
      const [was, is] = [doc, readSheet(converted(path, doc)).lines!].map(runs);
      const far: string[] = [];
      const compare = (at: string, a: SheetResult | RangeEndReport, b: typeof a): void => {
        const [old, now] = [a, b].map((r) => sizesOf(r as SheetResult));
        for (const [name, x] of old) {
          const y =
            now.get(name) ??
            [...now].find(
              ([n]) => !old.has(n) && n.split('.').slice(0, -1).join('.') === name,
            )?.[1];
          for (const q of ['W', 'L', 'id', 'vgs'] as const)
            if (!(apart(x[q], y?.[q] as number) <= 1e-5))
              far.push(`${at} ${name}.${q}: ${x[q]} is ${y?.[q]}`);
        }
      };
      was.forEach((a, i) => {
        const at = device.keys[i].corner;
        compare(`${at}`, a, is[i]);
        a.rangeEnds?.forEach((end, k) => compare(`${at} ${end.name}`, end, is[i].rangeEnds![k]));
      });
      expect(far).toEqual([]);
    },
  );

  it.each(sheets.filter(([path]) => NODE_SEARCH.includes(path)))(
    'names a node where several voltages depend on one another: %s',
    (path, doc) => {
      const [, ss] = file(converted(path, doc));
      expect(ss.verdict?.verdict).toBe('undetermined');
      expect(ss.warnings.find((w) => w.severity === 'error')!.message).toMatch(/V\(\w+\)/);
    },
  );
});

const warningsOf = (res: Pick<SheetResult, 'warnings'>, rule: string): string[] =>
  res.warnings.filter((w) => w.rule === rule).map((w) => w.message);

describe('what stays and what moves in a sized design', () => {
  it('keeps the current of a transistor whose gate has no source, and each node follows', () => {
    const [tt, ss] = file(ota());
    const [was, is] = [tt, ss].map(sizesOf);
    for (const n of ['M1', 'M2', 'M3', 'M4', 'M5'])
      expect(apart(is.get(n)!.W, was.get(n)!.W)).toBeLessThan(1e-9);
    expect(is.get('M5')!.id).toBeCloseTo(2e-5, 9);
    expect(ss.values['V(vb)']).toBeGreaterThan(tt.values['V(vb)'] + 0.01);
    expect(ss.values['V(out)']).toBeLessThan(tt.values['V(out)'] - 0.01);
  });

  /** A required output, which the gate of the pair's second transistor sets. */
  const required = (over: Partial<FileSheet> = {}): FileSheet => {
    const f = ota({
      params: [
        { name: 'I_tail', owner: 'choice', value: 2e-5, unit: 'A' },
        { name: 'V_o', owner: 'spec', value: 1.1, unit: 'V' },
      ],
      imposed: { vdd: 1.8, inp: 0.9, inn: 'find', vb: 'find' },
      required: { 'V(out)': 'V_o' },
    });
    return { ...f, ...over };
  };

  it('lets a required voltage move where no loop holds it, and says which gate stays', () => {
    const [tt, ss] = file(required());
    expect(tt.values['V(out)']).toBeCloseTo(1.1, 5);
    expect(ss.values['V(inn)']).toBe(tt.values['V(inn)']);
    expect(Math.abs(ss.values['V(out)'] - 1.1)).toBeGreaterThan(0.01);
    expect(warningsOf(tt, 'sheet-ideal-bias')).toEqual([]);
    expect(warningsOf(ss, 'sheet-ideal-bias')).toEqual([
      `V(inn) stays at ${quantityText(tt.values['V(inn)'], 'V', 4)}, its value at the design point. ` +
        'A real bias circuit moves it, so the results here are approximate.',
    ]);
  });

  it('keeps a required voltage that a loop holds, and its gate moves', () => {
    const [tt, ss] = file(required({ feedback: { out: 'inn' } }));
    for (const r of [tt, ss]) expect(r.values['V(out)']).toBeCloseTo(1.1, 5);
    expect(Math.abs(ss.values['V(inn)'] - tt.values['V(inn)'])).toBeGreaterThan(1e-4);
    expect(warningsOf(ss, 'sheet-ideal-bias')).toEqual([]);
  });

  it('keeps a required voltage at the ends of its own range', () => {
    const f = required();
    const [choice, out] = f.params!;
    const [tt, ss] = file({
      ...f,
      params: [choice, { ...out, operatingRange: { min: 0.9, max: 1.2 } }] as FileSheet['params'],
      checks: [{ id: 'out', kind: 'critical', lhs: 'V(out)', op: '>=', rhs: '0' }],
    });
    expect(Math.abs(ss.values['V(out)'] - 1.1)).toBeGreaterThan(0.01);
    for (const { rangeEnds } of [tt, ss]) {
      const at = rangeEnds!.map((end) => end.checks.find((c) => c.id === 'out')!.lhsValue);
      expect(at.map((v) => v.toFixed(4))).toEqual(['0.9000', '1.2000']);
      expect(rangeEnds!.flatMap((end) => warningsOf(end, 'sheet-ideal-bias'))).toEqual([]);
    }
  });
});

it('calculates both range ends of an OTA whose mirror node leaks', () => {
  const { path, doc } = libraryEntries().find((e) => e.path === 'otas/five-transistor-ota')!;
  const f = converted(path, doc);
  const leak = { name: 'Rx', kind: 'R', between: ['mir', 'gnd'], value: 1e7 };
  const elements = [...f.elements!, leak] as FileSheet['elements'];
  for (const { rangeEnds } of file({ ...f, elements })) {
    expect(rangeEnds!.map((end) => end.error)).toEqual([undefined, undefined]);
    for (const end of rangeEnds!) {
      const id = (n: string): number => end.blocks!.find((b) => b.name === n)!.sizing!.id;
      expect(id('ldr') - id('inr')).toBeGreaterThan(5e-8);
    }
  }
});

describe('the parts of the hardware', () => {
  const rc = (value: string, name: string, equations: FileSheet['equations']): FileSheet =>
    ota({
      elements: [
        { name: 'R1', kind: 'R', between: ['out', 'z'], value },
        { name: 'C1', kind: 'C', between: ['z', 'gnd'], value: 1e-12 },
      ],
      equations: [{ name, expr: '1/M1.gm', unit: 'ohm' }, ...equations!],
    });

  it('keep the value that a name gives at the design point, and its readers see it', () => {
    const fz = [{ name: 'fz', expr: '1/M1.gm - Rz', unit: 'ohm' }];
    const [tt, ss] = file(rc('Rz', 'Rz', fz));
    expect(ss.values.Rz).toBe(tt.values.Rz);
    expect(ss.values.fz).toBeGreaterThan(0.01 * ss.values.Rz);
  });

  it('leave a result as it is where a longer expression reads it', () => {
    const [tt, ss] = file(rc('2*r', 'r', []));
    expect(ss.values.r).toBeGreaterThan(1.01 * tt.values.r);
  });
});

describe('a load that moves over its range', () => {
  /** The tail current is what the slew rate needs with the load. */
  const loaded = (over: Partial<FileSheet> = {}): FileSheet =>
    ota({
      params: [
        {
          name: 'CL',
          owner: 'spec',
          value: 1e-12,
          unit: 'F',
          operatingRange: { min: 5e-13, max: 2e-12 },
        },
        { name: 'SR', owner: 'spec', value: 2e7, unit: 'V/s' },
      ],
      elements: [
        { name: 'C1', kind: 'C', between: ['out', 'gnd'], value: '2*CL', testbench: true },
        { name: 'C2', kind: 'C', between: ['out', 'x'], value: 'Cc' },
        { name: 'C3', kind: 'C', between: ['x', 'gnd'], value: '0.1*CL' },
      ],
      equations: [
        { name: 'I_tail', expr: 'SR*CL', unit: 'A' },
        { name: 'Cc', expr: '0.3*CL', unit: 'F' },
        { name: 'slew', expr: 'I_tail/CL', unit: 'V/s' },
      ],
      checks: [
        { id: 'slew', kind: 'critical', lhs: 'slew', op: '>=', rhs: 'SR' },
        { id: 'tail', kind: 'critical', lhs: 'M5.id', op: '>=', rhs: '0' },
        { id: 'inside', kind: 'critical', lhs: 'Cc', op: '>=', rhs: '0' },
      ],
      ...over,
    });
  /** The left side of a check at each end of the range. */
  const atEnds = ({ rangeEnds }: SheetResult, id: string): number[] =>
    rangeEnds!.map((end) => end.checks.find((c) => c.id === id)!.lhsValue);
  const expectNear = (is: readonly number[], to: readonly number[]): void =>
    to.forEach((x, i) => expect(apart(is[i], x)).toBeLessThan(1e-4));

  it('leaves the circuit the currents and the components of the design point', () => {
    const { lines } = readSheet(loaded());
    const [tt] = runs(lines!);
    expectNear(atEnds(tt, 'inside'), [3e-13, 3e-13]);
    expectNear(atEnds(tt, 'tail'), [2e-5, 2e-5]);
    expectNear(atEnds(tt, 'slew'), [4e7, 1e7]);
    expect(tt.verdict?.verdict).toBe('non-compliant');

    const [load, ...inside] = sizedDesign(lines!, tt).doc.elements!.map((e) => e.value);
    expect(load).toBe('2*CL');
    expectNear(inside.map(Number), [3e-13, 1e-13]);
  });

  it('leaves them where the current is typed as a part of another one', () => {
    const transistors = loaded().transistors!.map((t) =>
      t.name === 'M5' ? { ...t, id: '2*I_half' } : t,
    ) as FileSheet['transistors'];
    const [tail, ...others] = loaded().equations!;
    const equations = [
      { name: 'I_half', expr: 'SR*CL/2', unit: 'A' },
      { ...tail, expr: '2*I_half' },
      ...others,
    ];
    const [tt] = file(loaded({ transistors, equations }));
    expectNear(atEnds(tt, 'slew'), [4e7, 1e7]);
  });

  it('moves a current with the reference that it is a copy of', () => {
    const f = loaded({
      params: [
        {
          name: 'I_ref',
          owner: 'spec',
          value: 1e-5,
          unit: 'A',
          operatingRange: { min: 8e-6, max: 1.2e-5 },
        },
      ],
      elements: [],
      equations: [{ name: 'I_tail', expr: '2*I_ref', unit: 'A' }],
      checks: [{ id: 'tail', kind: 'critical', lhs: 'M5.id', op: '>=', rhs: '0' }],
    });
    expectNear(atEnds(file(f)[0], 'tail'), [1.6e-5, 2.4e-5]);
  });
});

describe('an equation that reads a typed value of a sized design', () => {
  const said = (over: Parameters<typeof ota>[0]): string[] => {
    const [tt, ss] = file(ota(over));
    expect(warningsOf(tt, 'sheet-typed-read')).toEqual([]);
    return warningsOf(ss, 'sheet-typed-read');
  };
  /** The gm/ID of the mirror as a choice, which its transistor has at the design point only. */
  const withChoice = {
    params: [
      { name: 'I_tail', owner: 'choice', value: 2e-5, unit: 'A' },
      { name: 'gm_id_m', owner: 'choice', value: 10, unit: '1/V' },
    ],
    transistors: ota().transistors!.map((t) => (t.name === 'M3' ? { ...t, gm_id: 'gm_id_m' } : t)),
  };

  it('is named with the quantity of the circuit', () => {
    const [message, ...others] = said({
      ...withChoice,
      equations: [{ name: 'gm_m', expr: 'gm_id_m*M3.id', unit: 'S' }],
    });
    expect(others).toEqual([]);
    expect(message).toMatch(
      /^gm_m reads gm_id_m, which is 10\s1[/]V, but M3[.]gm_id is \d[.]\d+\s1[/]V at this point[.] Write M3[.]gm_id in gm_m to use the value of the circuit[.]$/,
    );
  });

  it('is not named where the circuit still has the value', () => {
    const equations = [{ name: 'I_vdd', expr: '2*I_tail', unit: 'A' }];
    expect(said({ ...withChoice, equations })).toEqual([]);
  });

  it('is not named where it compares the two, or limits the value itself', () => {
    const equations = [{ name: 'moved', expr: 'M3.gm_id/gm_id_m', unit: '1' }];
    const checks = [{ id: 'limit', kind: 'critical', lhs: 'gm_id_m', op: '<=', rhs: '25' }];
    expect(said({ ...withChoice, equations, checks })).toEqual([]);
  });

  it('is not named where a statement follows from it', () => {
    const f = ota(withChoice);
    const transistors = f.transistors!.map((t) =>
      t.name === 'M5' ? { ...t, id: 'I_need' } : t,
    ) as FileSheet['transistors'];
    const equations = [{ name: 'I_need', expr: '2e-4/gm_id_m', unit: 'A' }];
    expect(said({ ...withChoice, transistors, equations })).toEqual([]);
  });
});
