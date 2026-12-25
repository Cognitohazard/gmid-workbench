// A sized design of a sheet file at another condition and at the ends of its operating range. Each library
// sheet gives the currents and voltages that it gives in the earlier format. The plain circuits show what
// stays and what moves, and what the result says about it.

import { describe, expect, it } from 'vitest';
import { apart, converted, ota, sizesOf, wired } from './circuits.fixtures';
import type { FileSheet } from './form';
import { device, file, ofLibrary, runs } from './sized.fixtures';
import { libraryEntries } from '../library.fixtures';
import { quantityText } from '../quantity';
import { readSheet } from './read';
import { sizedDesign } from '../sized';
import type { RangeEndReport, SheetResult } from '../types';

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
      const [was, is] = [runs(doc), ofLibrary(path, doc)];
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
      const [, ss] = ofLibrary(path, doc);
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

  it.each(['gm', 'vgs', 'id', 'cgg'])(
    'changes no number and no verdict with an equation that reads %s of the mirror diode',
    (q) => {
      const V_in = { name: 'V_in', owner: 'spec', value: 1.1, unit: 'V' };
      const M6 = { ...wired('M6', 'n', 'vb vb gnd gnd'), L: 1e-6, gm_id: 10 };
      const M5 = { ...wired('M5', 'n', 'tail vb gnd gnd'), L: 1e-6, W: '2*M6.W' };
      // The tail current comes from a mirror, so the currents of the OTA move with V(tail).
      const f = ota({
        params: [{ ...V_in, operatingRange: { min: 1, max: 1.2 } }],
        ports: ['vdd', 'inp', 'inn', 'out', 'vb'],
        imposed: { vdd: 1.8, inp: 'V_in', inn: 'V_in' },
        transistors: [...ota().transistors!.filter(({ name }) => name !== 'M5'), M6, M5],
        elements: [{ name: 'IB', kind: 'I', between: ['vdd', 'vb'], value: 1e-5 }],
        checks: [{ id: 'out', kind: 'critical', lhs: 'V(out)', op: '>=', rhs: '0.5' }],
      } as Partial<FileSheet>);
      const [plain, more] = [[], [{ name: 'x', expr: `M3.${q}` }]].map((equations) =>
        file({ ...f, equations }),
      );
      more.forEach((r, i) => {
        expect(r.values.x).toBeGreaterThan(0);
        expect([r.verdict?.verdict, plain[i].verdict?.verdict]).toEqual(['feasible', 'feasible']);
        [r, ...r.rangeEnds!].forEach((at, k) => {
          const was = [plain[i], ...plain[i].rangeEnds!][k];
          expect(at.checks[0].lhsValue).toBeCloseTo(was.checks[0].lhsValue, 5);
        });
      });
    },
  );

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

it.each(['M3.gm', 'M3.vgs', 'V(x)', 'M4.gm'])(
  'calculates an OTA at other inputs and conditions where an equation reads %s',
  (expr) => {
    const f = ota({
      params: [
        { name: 'I_tail', owner: 'choice', value: 2e-5, unit: 'A' },
        {
          name: 'V_CM',
          owner: 'spec',
          value: 0.9,
          unit: 'V',
          operatingRange: { min: 0.8, max: 1 },
        },
      ],
      imposed: { vdd: 1.5, inp: 'V_CM', inn: 'V_CM', vb: 'find' },
      equations: [{ name: 'read', expr }],
      checks: [{ id: 'read', kind: 'critical', lhs: 'abs(read)', op: '>=', rhs: '0' }],
    });
    for (const { verdict, values, rangeEnds } of file(f)) {
      expect(verdict!.verdict).not.toBe('undetermined');
      expect(Math.abs(values.read)).toBeGreaterThan(0);
      // The two halves are equal, so the output is at the voltage of the mirror.
      expect(values['V(out)']).toBeCloseTo(values['V(x)'], 4);
      for (const { checks } of rangeEnds!)
        expect(checks.find((c) => c.id === 'read')!.lhsValue).toBeGreaterThan(0);
    }
  },
);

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

  /** What the notes say of a number that keeps the value of the design point. */
  const kept = ({ rangeEnds }: SheetResult): string[] => [
    ...new Set(
      rangeEnds!.flatMap((end) =>
        warningsOf(end, 'sheet-kept-number').map((text) => text.replaceAll('\u00a0', ' ')),
      ),
    ),
  ];

  it('says which current and which component keep their number', () => {
    expect(kept(file(loaded())[0])).toEqual([
      'M5.id stays at 20 µA when CL moves. To move it, give the current its own operating range.',
      'C2 stays at 300 fF when CL moves.',
      'C3 stays at 100 fF when CL moves.',
    ]);
  });

  it('says that a width stays where the gm/ID that gave it would move', () => {
    const x = { name: 'x', owner: 'spec', value: 12, operatingRange: { min: 10, max: 15 } };
    const M1 = { name: 'M1', type: 'n', L: 5e-7, gm_id: 'x', id: 2e-5, vds: 0.5, vsb: 0 };
    const checks = [{ id: 'g', kind: 'critical', lhs: 'M1.gm_id', op: '>=', rhs: 11 }];
    const [tt] = file({
      ...{ formatVersion: 3, title: 'one', params: [x], transistors: [M1], checks },
      equations: [],
    } as unknown as FileSheet);
    for (const at of atEnds(tt, 'g')) expect(at).toBeCloseTo(12, 1);
    const { W } = [...sizesOf(tt).values()][0];
    const size = quantityText(W, 'm').replaceAll('\u00a0', ' ');
    expect(kept(tt)).toEqual([`M1.W stays at ${size} when x moves.`]);
  });

  it('says which transistor without nodes keeps a current that nothing in the sheet states', () => {
    const M1 = { name: 'M1', type: 'n', L: 5e-7, gm_id: 12, vds: 0.5, vsb: 0 };
    const assumed = (keys: object): string[] => {
      const f = {
        formatVersion: 3,
        title: 'one',
        transistors: [{ ...M1, ...keys }],
        equations: [],
      };
      const { lines } = readSheet(f);
      const [tt] = file(f as unknown as FileSheet);
      expect(tt.verdict?.verdict).toBe('feasible');
      return sizedDesign(lines!, tt).assumedSource;
    };
    expect(assumed({ gm: 2e-4 })).toEqual(['M1']);
    expect(assumed({ id: 2e-5 })).toEqual([]);
    expect(assumed({ W: 1e-5 })).toEqual([]);
  });

  it('moves a current with a plain factor, and the requirement on it reads the current there', () => {
    const x = { name: 'x', owner: 'spec', value: 0, operatingRange: { min: 0, max: 1 } };
    const M1 = { name: 'M1', type: 'n', L: 5e-7, gm_id: 12, vds: 0.5, vsb: 0 };
    const factor = { name: 'I', expr: '20u*(1 + x)', unit: 'A' };
    const [alone, byEquation] = [factor.expr, 'I'].map((id) => ({
      ...{ formatVersion: 3, title: 'one', params: [x], transistors: [{ ...M1, id }] },
      equations: id === 'I' ? [factor] : [],
    }));
    const tail = (id: string, equations: object[]) =>
      ota({
        params: [...ota().params!, x],
        transistors: ota().transistors!.map((t) => (t.name === 'M5' ? { ...t, id } : t)),
        equations,
      } as unknown as Partial<FileSheet>);
    for (const [f, name] of [
      [alone, 'M1'],
      [byEquation, 'M1'],
      [tail(factor.expr, []), 'M5'],
      [tail('I', [factor]), 'M5'],
    ] as const) {
      const checks = [{ id: 'I', kind: 'critical', lhs: `${name}.id`, op: '<=', rhs: '30u' }];
      const [tt] = file({ ...f, checks } as unknown as FileSheet);
      expectNear(atEnds(tt, 'I'), [2e-5, 4e-5]);
      expect(tt.verdict?.verdict).toBe('non-compliant');
      expect(kept(tt)).toEqual([]);
    }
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

  it('moves the current of a load, and not the bias current, with the voltage that both are written with', () => {
    const current = (name: string, between: string[]) => ({
      ...{ name, kind: 'I', between, value: 'V_in/100k', testbench: true },
    });
    const V_in = { name: 'V_in', owner: 'spec', value: 1.2, unit: 'V' };
    const f = {
      ...{ formatVersion: 3, title: 'follower', ports: ['vdd', 'in', 'out', 'nb'] },
      params: [{ ...V_in, operatingRange: { min: 1.1, max: 1.3 } }],
      imposed: { vdd: 1.8, in: 'V_in' },
      transistors: [
        { ...wired('M1', 'n', 'vdd in out gnd'), L: 5e-7, gm_id: 12 },
        { ...wired('M2', 'n', 'nb nb gnd gnd'), L: 5e-7, gm_id: 12 },
      ],
      elements: [current('IL', ['out', 'gnd']), current('IB', ['vdd', 'nb'])],
      equations: [],
      checks: ['M1', 'M2'].map((m) => ({
        ...{ id: m, kind: 'critical', lhs: `${m}.id`, op: '>=', rhs: '0' },
      })),
    } as unknown as FileSheet;
    const [tt] = file(f);
    expectNear(atEnds(tt, 'M1'), [1.1e-5, 1.3e-5]);
    expectNear(atEnds(tt, 'M2'), [1.2e-5, 1.2e-5]);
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
      /^gm_m reads gm_id_m, which is 10\s[/]V, but M3[.]gm_id is \d[.]\d+\s[/]V at this point[.] Write M3[.]gm_id in gm_m to use the value of the circuit[.]$/,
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

describe('a node that only an ideal source holds', () => {
  it('has no operating point where the source would need less than 0 V across it', () => {
    // The follower is at 3 mV, and it needs more V_GS at the condition with less current.
    const [tt, ss] = file({
      formatVersion: 3,
      title: 'source follower',
      params: [],
      imposed: { vdd: 0.5, in: 0.52 },
      transistors: [{ ...wired('M1', 'n', 'vdd in out gnd'), L: 5e-7, gm_id: 15 }],
      elements: [{ name: 'I0', kind: 'I', between: ['out', 'gnd'], value: 1e-5 }],
      equations: [],
      checks: [],
    } as unknown as FileSheet);
    expect(tt.values['V(out)']).toBeCloseTo(0.003, 3);
    expect(ss.verdict?.verdict).toBe('non-compliant');
    expect(ss.items!.find((i) => i.kind === 'search')).toMatchObject({
      cause: {
        kind: 'no-solution',
        data: { direction: { shown: true, currentSource: { name: 'I0' } } },
      },
    });
  });
});

describe('a block that is placed twice', () => {
  const VDD = { name: 'VDD', owner: 'spec', value: 1.8, unit: 'V' };
  const params = [{ ...VDD, operatingRange: { min: 1.6, max: 1.9 } }];
  const equations = [{ name: 'Rz', expr: '1/M1.gm', unit: 'ohm' }];
  /** A load resistor, and a resistor of 1/gm in series with a capacitor. */
  const loads = (out: string, z: string) => [
    { name: `R_${out}`, kind: 'R', between: ['vdd', out], value: 20000 },
    { name: `R_${z}`, kind: 'R', between: [out, z], value: 'Rz' },
    { name: `C_${z}`, kind: 'C', between: [z, 'gnd'], value: 1e-12 },
  ];
  const size = { L: 5e-7, gm_id: 14, id: 4e-5 };
  const load = { name: 'RL', kind: 'R', between: ['o2', 'gnd'], value: 50000 };
  const first = { ...wired('M1', 'n', 'out in gnd gnd'), ...size };
  const ports = (out: string) => ({ in: 'i', out, vdd: 'vdd' });
  const twice = {
    ...{ formatVersion: 3, title: 'two stages', params, imposed: { vdd: 'VDD', i: 'find' } },
    ...{ ports: ['i', 'o1'], elements: [load], equations: [], checks: [] },
    blocks: [
      { name: 'a', ref: 'stage', ports: ports('o1') },
      { name: 'b', placed: 'a', ports: ports('o2') },
    ],
    sheets: [
      {
        name: 'stage',
        sheet: {
          ...{ formatVersion: 3, title: 'stage', ports: ['in', 'out', 'vdd'], params: [] },
          ...{ transistors: [first], elements: loads('out', 'z'), equations, checks: [] },
        },
      },
    ],
  } as unknown as FileSheet;
  /** The same circuit in one sheet, where the second transistor is a second placement. */
  const flat = (() => {
    const M1 = { ...first, ...wired('M1', 'n', 'o1 i gnd gnd') };
    const M2 = { ...wired('M2', 'n', 'o2 i gnd gnd'), placed: 'M1' };
    const { blocks: _, sheets: __, ...rest } = twice;
    return {
      ...rest,
      transistors: [M1, M2],
      elements: [...loads('o1', 'z1'), ...loads('o2', 'z2'), load],
      equations,
    } as unknown as FileSheet;
  })();

  const [{ sheet: stage }] = twice.sheets!;
  /** The circuit where the gate of the stage is no port, so the tool finds its voltage in the first one. */
  const gateInside = {
    ...{ ...twice, ports: ['o1'], imposed: { vdd: 'VDD' } },
    blocks: twice.blocks!.map(({ ports, ...b }) => ({
      ...b,
      ports: { out: ports!.out, vdd: 'vdd' },
    })),
    sheets: [
      { name: 'stage', sheet: { ...stage, ports: ['out', 'vdd'], imposed: { in: 'find' } } },
    ],
  } as unknown as FileSheet;

  it.each([
    ['the copies share the gate', twice],
    ['the second one stands first in the file', { ...twice, blocks: [...twice.blocks!].reverse() }],
    ['the gate is inside', gateInside],
  ])('has the size of the first one, with currents and voltages of its own: %s', (_, sheet) => {
    const [two, one] = [sheet, flat].map(file);
    const points = ([tt, ss]: typeof two): (SheetResult | RangeEndReport)[] =>
      [tt, ss].flatMap((r) => [r, ...r.rangeEnds!]);
    const other = points(one);
    points(two).forEach((r, i) => {
      const [is, was] = [r, other[i]].map((x) => sizesOf(x as SheetResult));
      const { W, L, id } = is.get('a.M1')!;
      expect(is.get('b.M1')).toMatchObject({ W, L });
      expect(apart(is.get('b.M1')!.id, id)).toBeGreaterThan(1e-3);
      for (const [name, as] of [
        ['a.M1', 'M1'],
        ['b.M1', 'M2'],
      ])
        for (const q of ['W', 'L', 'id', 'vgs'] as const)
          expect(apart(is.get(name)![q], was.get(as)![q]), `${name}.${q} at ${i}`).toBeLessThan(
            1e-5,
          );
    });
    expect(other).toHaveLength(6);
  });

  it('has the components of the first one', () => {
    const [tt, ss] = file(twice);
    const Rz = (r: SheetResult, block: string): number =>
      r.blocks!.find((b) => b.name === block)!.wiringValues!.elements!.R_z;
    const value = Rz(tt, 'a');
    expect(apart(value, tt.blocks![0].values!.Rz)).toBe(0);
    for (const r of [tt, ss]) for (const block of ['a', 'b']) expect(Rz(r, block)).toBe(value);
    expect(apart(ss.blocks![1].values!.Rz, value)).toBeGreaterThan(1e-3);
  });
});
