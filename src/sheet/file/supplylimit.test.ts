import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../../demo';
import { generateEkvDevice } from '../../demo/ekv';
import { foldedDemo } from '../../lookup/fold.fixtures';
import { groupDevices, runConditions } from '../../corners';
import { numbersOf } from '../../grid';
import type { DeviceTable } from '../../types';
import { lineText, nearProofLine, noPointLine, runSheet, textOf, verdictReason } from '..';
import { nearestInLimit } from '../../corners/limithint';
import { failsOf, rangeMissOf } from '../tableerror';
import { shifted, shiftsOf } from '../tableshift';
import type { InputVoltage, SheetResult } from '../types';
import { wired } from './circuits.fixtures';
import { linesOfFile } from './file.fixtures';
import { typeValue } from './change';
import type { FileDesign, FileSheet } from './form';
import type { Pair } from './pair';

const table = generateDemoDevice({
  lengths: [1.8e-7, 5e-7, 1e-6, 2e-6],
  vds: { min: 0, max: 1.8, step: 0.1 },
  vsb: { min: 0, max: 1, step: 0.25 },
});

/** A device whose table has few points, so that its error is large. */
const rough = (name: string, lengths = [1.8e-7, 3e-7, 8e-7, 1.5e-6]) =>
  groupDevices([
    {
      ...generateDemoDevice({
        lengths,
        vds: { min: 0, max: 1.8, step: 0.3 },
        vsb: { min: 0, max: 1, step: 0.5 },
      }),
      id: { device: name, condition: { corner: 'tt', temp: 27 } },
    },
  ])[0];

const run = (file: FileSheet, design?: FileDesign): SheetResult =>
  runSheet(linesOfFile(file, design), table);
const verdictOf = (res: SheetResult): string | undefined => res.verdict?.verdict;
const reason = (res: SheetResult): string =>
  verdictReason(res.verdict!, res.items).map(lineText).join(' ').replaceAll('\u00a0', ' ');
const line = (res: SheetResult): string | undefined => {
  const said = noPointLine(res.verdict!);
  return said && lineText(said).replaceAll('\u00a0', ' ');
};
const inputOf = (res: SheetResult, name: string): InputVoltage | undefined =>
  res.inputs?.find((one) => one.name === name);

const VDD = { supplies: ['vdd'] };
/** A cascode with a resistor as its load. The gate of M2 needs 0.98 V at a W of 1 µm, and less where M2 is wider. */
const cascode = (over: Partial<FileSheet> = {}, W2 = 1e-6): FileSheet => ({
  formatVersion: 3,
  title: 'cascode',
  imposed: { vdd: 0.9, in: 'find', cas: 'find' },
  transistors: [
    { ...wired('M1', 'n', 'x in gnd gnd'), L: 5e-7, W: 1e-5 },
    { ...wired('M2', 'n', 'out cas x gnd'), L: 5e-7, W: W2 },
  ],
  elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 1e4 }],
  required: { 'V(x)': 0.3, 'M1.id': 2e-5 },
  ...VDD,
  ...over,
});
/** The same with a name for the gate voltage, and the values that the designer accepts for it. */
const named = (range?: { min?: number; max?: number }, over: Partial<FileSheet> = {}, W2 = 1e-6) =>
  cascode(
    {
      params: [
        { name: 'V_cas', owner: 'choice', value: 'find', unit: 'V', ...(range && { range }) },
      ],
      imposed: { vdd: 0.9, in: 'find', cas: 'V_cas' },
      ...over,
    },
    W2,
  );
/** One transistor whose gate voltage a requirement sets. */
const one = (required: FileSheet['required'], supply: number, over: Partial<FileSheet> = {}) =>
  ({
    formatVersion: 3,
    title: 'one transistor',
    imposed: { vdd: supply, in: 'find' },
    transistors: [{ ...wired('M1', 'n', 'vdd in gnd gnd'), L: 5e-7, W: 1e-5 }],
    required,
    ...VDD,
    ...over,
  }) as FileSheet;

describe('an input that the tool finds above the supply', () => {
  it.each([
    ['as a node to find', cascode(), 'V(cas)', '0.3 + M2.vgs'],
    ['as a named choice', named(), 'V_cas', 'M2.vgs + V(x)'],
  ])('is shown, and the design is non-compliant, written %s', (_, file, name, sum) => {
    const res = run(file);
    expect(verdictOf(res)).toBe('non-compliant');
    expect(res.nodes?.levels.cas?.level).toBeCloseTo(0.98, 3);
    expect(reason(res)).toBe(
      `${name} 0.98 V / 0.9 V, the supply vdd. ${name} = ${sum} = 0.98 V, but the supply vdd is 0.9 V.`,
    );
  });

  it.each([
    ['as a node to find', cascode({}, 4e-6)],
    ['as a named choice', named(undefined, {}, 4e-6)],
  ])('is no miss where a wider transistor needs less, written %s', (_, file) => {
    expect(verdictOf(run(file))).toBe('compliant');
  });

  it('is judged by the supply that the sheet names, whatever its name and its place in the list', () => {
    const elements = [
      { name: 'R1', kind: 'R', between: ['avdd', 'out'], value: 1e4 },
      { name: 'R2', kind: 'R', between: ['vio', 'gnd'], value: 1e5 },
    ] as FileSheet['elements'];
    const on = (supplies: string[], vio = 1.2) =>
      reason(
        run(
          cascode({
            ...{ supplies, elements },
            imposed: { avdd: 0.9, vio, in: 'find', cas: 'find' },
          }),
        ),
      );
    const missed =
      'V(cas) 0.98 V / 0.9 V, the supply avdd. V(cas) = 0.3 + M2.vgs = 0.98 V, but the supply avdd is 0.9 V.';
    expect(on(['avdd'])).toBe(missed);
    expect(on(['avdd', 'vio'])).toBe('');
    expect(on(['vio', 'avdd'])).toBe('');
    expect(on(['vio', 'avdd'], 0.8)).toBe(missed);
  });

  it('is judged in a block by the supply of the sheet above', () => {
    const kid: FileSheet = {
      ...cascode({ ports: ['vdd', 'in', 'cas'] }),
      ...{ title: 'kid', imposed: undefined },
    };
    const parent = (over: Partial<FileSheet>, inKid: Partial<FileSheet>): SheetResult =>
      run({
        ...{ formatVersion: 3, title: 'parent', imposed: { vdd: 0.9, vin: 'find', vc: 'find' } },
        sheets: [{ name: 'kid', sheet: { ...kid, ...inKid } }],
        blocks: [{ name: 'u', ref: 'kid', ports: { vdd: 'vdd', in: 'vin', cas: 'vc' } }],
        ...over,
      } as FileSheet);
    for (const inKid of [{}, { supplies: [] }]) {
      const res = parent(VDD, inKid);
      expect(verdictOf(res)).toBe('non-compliant');
      expect(reason(res)).toBe(
        'V(vc) 0.98 V / 0.9 V, the supply vdd. V(vc) = 0.3 + u.M2.vgs = 0.98 V, but the supply vdd is 0.9 V.',
      );
    }
    expect(verdictOf(parent({ supplies: undefined }, { supplies: undefined }))).toBe('compliant');
  });

  it('is named once where it stands inside a block', () => {
    const { vdd: _, ...found } = cascode().imposed!;
    const res = run({
      ...{ formatVersion: 3, title: 'parent', imposed: { vdd: 0.9 }, ...VDD },
      sheets: [{ name: 'kid', sheet: cascode({ ports: ['vdd'], imposed: found }) }],
      blocks: [{ name: 'u', ref: 'kid', ports: { vdd: 'vdd' } }],
    } as FileSheet);
    expect(res.verdict?.failed.map(({ path, name }) => [...path, name])).toEqual([['u', 'V(cas)']]);
    expect(reason(res)).toMatch(/= 0\.98 V in block u, but the supply vdd is 0\.9 V\.$/);
  });

  it('is named with each other input that misses', () => {
    const res = run(
      cascode({
        imposed: { vdd: 0.42, in: 'find', cas: 'find' },
        required: { 'V(x)': 0.15, 'M1.id': 2e-5 },
      }),
    );
    expect(res.inputs?.map(({ name, missed }) => [name, missed])).toEqual([
      ['V(in)', 'max'],
      ['V(cas)', 'max'],
    ]);
    expect(reason(res).match(/but the supply vdd is 0\.42 V/g)).toHaveLength(2);
  });

  it('is below ground at a gate that is held low', () => {
    const gate = (over: Partial<FileSheet>) =>
      run({
        ...{ formatVersion: 3, title: 'common gate', ports: ['vdd', 'vg', 'in'] },
        imposed: { vdd: 1.8, vg: 0.4, in: 'find' },
        transistors: [{ ...wired('M1', 'n', 'out vg in in'), L: 5e-7, W: 1e-5 }],
        elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 2e4 }],
        required: { 'M1.id': 2e-5 },
        ...over,
      } as FileSheet);
    const res = gate(VDD);
    expect(verdictOf(res)).toBe('non-compliant');
    expect(reason(res)).toBe(
      'V(in) −39.8 mV / 0 V, ground. V(in) = V(vg) - M1.vgs = −39.8 mV, which is below ground.',
    );
    expect(inputOf(gate({}), 'V(in)')).toMatchObject({ beyondTyped: 'min', limit: {} });
  });
});

describe('a range that is typed for an input', () => {
  it('takes the place of the supply at each end that it has', () => {
    const limitsOf = (range: { min?: number; max?: number }): unknown =>
      inputOf(run(named(range)), 'V_cas')?.limit;
    const [ground, supply] = [
      { volts: 0, supply: 'gnd' },
      { volts: 0.9, supply: 'vdd' },
    ];
    expect(limitsOf({ max: 1.5 })).toEqual({ min: ground, max: { volts: 1.5 } });
    expect(limitsOf({ min: 0.2 })).toEqual({ min: { volts: 0.2 }, max: supply });
    expect(limitsOf({ min: 0.2, max: 1.5 })).toEqual({ min: { volts: 0.2 }, max: { volts: 1.5 } });
  });

  it('decides as the supply does', () => {
    expect(verdictOf(run(named({ max: 1.5 })))).toBe('compliant');
    expect(reason(run(named({ min: 0.2 })))).toMatch(/but the supply vdd is 0\.9 V\.$/);
    expect(reason(run(named({ max: 0.95 })))).toBe(
      'V_cas 0.98 V / 0.95 V, the end of its range. The other values of the design give V_cas = 0.98 V. Widen its range.',
    );
    expect(verdictOf(run(named({ max: 0.95 }, { supplies: [] })))).toBe('non-compliant');
  });

  it('is typed in the design too, where the sheet only leaves the node to find', () => {
    const { supplies, ...sheet } = cascode();
    const open = (over: Partial<FileSheet>): FileSheet =>
      ({
        ...sheet,
        ...over,
        imposed: { vdd: null, in: 'find', cas: 'find' },
        transistors: [wired('M1', 'n', 'x in gnd gnd'), wired('M2', 'n', 'out cas x gnd')],
        elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'out'] }],
        required: {},
      }) as FileSheet;
    const design = (range?: { min?: number; max?: number }) =>
      ({
        ...{ formatVersion: 3, title: 'one', sheet: 'cascode' },
        values: {
          ...{ 'V(vdd)': 0.9, 'V(x)': 0.3, 'M1.id': 2e-5, 'R1.value': 1e4 },
          ...{ 'M1.L': 5e-7, 'M1.W': 1e-5, 'M2.L': 5e-7, 'M2.W': 1e-6 },
          ...(range && { 'V(cas)': { value: 'find', range } }),
        },
      }) as FileDesign;
    expect(verdictOf(run(open({}), design()))).toBe('compliant');
    expect(verdictOf(run(open({ supplies }), design()))).toBe('non-compliant');
    expect(verdictOf(run(open({ supplies }), design({ max: 1.5 })))).toBe('compliant');
    expect(reason(run(open({ supplies }), design({ max: 0.95 })))).toMatch(
      /^V\(cas\) 0\.98 V \/ 0\.95 V, the end of its range\./,
    );
  });

  it('is typed and cleared at a node that the sheet leaves to find', () => {
    const { imposed, supplies } = cascode();
    const sheet = { ...{ formatVersion: 3, title: 'cascode', supplies }, imposed } as FileSheet;
    const pair = {
      sheet,
      design: { formatVersion: 3, title: 'one', sheet: 'cascode' } as FileDesign,
    };
    const typed = (on: Pair, end: string, text: string): Pair => {
      const change = typeValue(on, ['imposed', 'cas', 'range', end], text);
      if (!('pair' in change)) throw new Error(change.refused);
      return change.pair;
    };
    const both = typed(typed(pair, 'max', '1.1'), 'min', '0.2');
    expect(both.sheet).toEqual(sheet);
    expect(both.design.values).toMatchObject({ 'V(cas)': { range: { min: 0.2, max: 1.1 } } });
    const cleared = typed(typed(both, 'min', ''), 'max', '');
    expect(cleared.design.values?.['V(cas)']).toBeUndefined();
  });

  describe('where the sheet does not say what the voltage of the node is', () => {
    /** The gate of M2 as a node that the sheet lists, as a node that only the design has, and as one that has to be a
     *  choice, in the two directions that such a requirement can be written in. */
    const ways = [
      { lists: true },
      {},
      { required: { 'V(cas)': 'V_cas' } },
      { required: { V_cas: 'V(cas)' } },
    ] as { lists?: true; required?: FileSheet['required'] }[];
    const files = (gate: unknown, others: object = {}) =>
      ways.map(({ lists, ...way }): [FileSheet, FileDesign] => {
        const named = 'required' in way;
        const cas = typeof gate === 'number' ? null : 'find';
        const sheet = {
          ...{ formatVersion: 3, title: 'cascode', ports: ['cas'], ...VDD, required: {}, ...way },
          ...(named && { params: [{ name: 'V_cas', owner: 'choice', unit: 'V' }] }),
          imposed: { vdd: null, in: 'find', ...(lists && { cas }) },
          transistors: [wired('M1', 'n', 'x in gnd gnd'), wired('M2', 'n', 'out cas x gnd')],
          elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'out'] }],
        } as FileSheet;
        const values = {
          ...{ 'V(vdd)': 0.9, 'M1.id': 2e-5, 'R1.value': 1e4 },
          ...{ 'M1.L': 5e-7, 'M1.W': 1e-5, 'M2.L': 5e-7, 'M2.W': 1e-6 },
          [named ? 'V_cas' : 'V(cas)']: gate,
          ...others,
        };
        return [sheet, { formatVersion: 3, title: 'one', sheet: 'cascode', values } as FileDesign];
      });

    const found = (range: { min?: number; max?: number }, others?: object) =>
      files({ value: 'find', range }, { 'V(x)': 0.3, ...others });

    it('takes the place of the supply too', () => {
      for (const of of found({ max: 1.5 })) {
        const res = run(...of);
        expect(verdictOf(res)).toBe('compliant');
        expect(res.inputs?.find(({ node }) => node === 'cas')?.limit.max).toEqual({ volts: 1.5 });
      }
      for (const of of found({ max: 0.95 }))
        expect(reason(run(...of))).toMatch(
          /^(V_cas|V\(cas\)) 0\.98 V \/ 0\.95 V, the end of its range\./,
        );
    });

    it('counts at each end of the supply, and with the error of the table', () => {
      const device = rough('dev');
      const supply = { value: 1.05, operatingRange: { min: 0.95, max: 1.2 } };
      const at = (range: { max: number }) =>
        found(range, { 'V(vdd)': supply }).map(([sheet, design]) => {
          const lines = linesOfFile(sheet, design);
          const [{ result }] = runConditions(lines, device, device.keys, () => device);
          return [result!, ...result!.rangeEnds!].map(({ verdict }) => verdict?.verdict);
        });
      for (const verdicts of at({ max: 1.5 }))
        expect(new Set(verdicts)).toEqual(new Set(['compliant']));
      for (const verdicts of at({ max: 0.95 }))
        expect(new Set(verdicts)).toEqual(new Set(['borderline']));
      for (const verdicts of at({ max: 0.6 }))
        expect(new Set(verdicts)).toEqual(new Set(['non-compliant']));
    });

    it('sets no limit to a voltage that the design types', () => {
      for (const of of files(1.1)) {
        const res = run(...of);
        expect(verdictOf(res)).toBe('compliant');
        expect(res.inputs?.map(({ node }) => node)).toEqual(['in']);
      }
    });
  });
});

describe('a sheet that names no supply', () => {
  const beyond = (over: Partial<FileSheet>): unknown =>
    run(cascode({ supplies: undefined, ...over })).inputs?.map(({ beyondTyped }) => beyondTyped);

  it('keeps its verdict, and the result says that the voltage is above every typed one', () => {
    expect(verdictOf(run(cascode({ supplies: undefined })))).toBe('compliant');
    expect(beyond({})).toEqual([undefined, 'max']);
  });

  it('counts a voltage across an ideal source as typed', () => {
    const elements = (value: number) =>
      [
        ...cascode().elements!,
        { name: 'V1', kind: 'V', between: ['vdd', 'gnd'], value },
      ] as FileSheet['elements'];
    const imposed = { in: 'find', cas: 'find' } as FileSheet['imposed'];
    expect(beyond({ imposed, elements: elements(0.9) })).toEqual([undefined, 'max']);
    expect(beyond({ imposed, elements: elements(1) })).toEqual([undefined, undefined]);
  });

  it('asks nothing where it says that it has none', () => {
    const res = run(cascode({ supplies: [] }));
    expect(verdictOf(res)).toBe('compliant');
    expect(inputOf(res, 'V(cas)')).toMatchObject({ limit: {} });
    expect(inputOf(res, 'V(cas)')).not.toHaveProperty('beyondTyped');
  });
});

describe('an input that misses its limit by less than the error of the table', () => {
  const device = rough('dev');
  const at = (over: Partial<FileSheet>): SheetResult => {
    const sheet = { formatVersion: 3, title: 'between two stored lengths', ...over } as FileSheet;
    return runConditions(linesOfFile(sheet), device, device.keys, () => device)[0].result!;
  };
  const errorOf = (res: SheetResult): number =>
    rangeMissOf(res.items!.find(rangeMissOf)!)!.tableError!.error;
  /** That every design is borderline, with one error for all. */
  const expectOneError = (designs: readonly SheetResult[]): void => {
    expect(designs.map(verdictOf)).toEqual(designs.map(() => 'borderline'));
    const [first, ...others] = designs.map(errorOf);
    expect(first).toBeGreaterThan(1e-3);
    for (const other of others) expect(other).toBeCloseTo(first, 6);
  };
  type Sizes = Readonly<Record<string, number>>;
  const placed = (name: string, nodes: string, sizes: Sizes) => ({
    ...wired(name, 'n', nodes),
    ...{ L: 5e-7, region: 'none' as const, ...sizes },
  });
  const load = { name: 'IL', kind: 'I' as const, between: ['vh', 'd'], value: 2e-5 };

  it.each<[string, Sizes]>([
    ['a gm/ID and a current', { gm_id: 12, id: 2e-5 }],
    ['a gm/ID and a gm', { gm_id: 12, gm: 2e-4 }],
    ['a gm/ID and a width', { gm_id: 12, W: 5e-6 }],
    ['a width and a current', { W: 5e-6, id: 2e-5 }],
    ['a width and a gm', { W: 5e-6, gm: 2e-4 }],
  ])('has the same error in a typed range as at the supply, for %s', (_, sizes) => {
    const transistors = [placed('M1', 'out in gnd gnd', sizes)];
    const bySupply = (vdd: number) =>
      at({ ...VDD, imposed: { vdd, out: 0.4, in: 'find' }, transistors });
    const max = inputOf(bySupply(5), 'V(in)')!.volts! - 1e-3;
    const params: FileSheet['params'] = [
      { name: 'V_in', owner: 'choice', value: 'find', unit: 'V', range: { max } },
    ];
    const imposed = { out: 0.4, in: 'V_in' };
    expectOneError([bySupply(max), at({ params, supplies: [], imposed, transistors })]);
  });

  it.each<[string, Partial<FileSheet>, readonly ReturnType<typeof placed>[]]>([
    ['an ideal current source', { elements: [load] as FileSheet['elements'] }, []],
    ['a diode-connected transistor', {}, [placed('M2', 'vh vh d gnd', { W: 4e-6 })]],
  ])('has the same error for a gm/ID, a gm and a width, with %s as the load', (_, over, more) => {
    const stage = (vdd: number, sizes: Sizes) =>
      at({
        ...{ ...VDD, ...over, imposed: { vdd, vh: 1.5, in: 'find' }, required: { 'V(d)': 0.6 } },
        transistors: [placed('M1', 'd in gnd gnd', sizes), ...more],
      });
    const far = stage(5, { gm_id: 9 });
    const { M1__W: W, M1__gm: gm } = far.values;
    const vdd = inputOf(far, 'V(in)')!.volts! - 1e-3;
    const ways: Sizes[] = [{ gm_id: 9 }, { gm }, { W }];
    expectOneError(ways.map((sizes) => stage(vdd, sizes)));
  });

  describe('with a width that the sheet writes as a value to find', () => {
    const W1 = {
      ...{ name: 'W1', owner: 'choice', value: 'find', unit: 'm' },
      range: { min: 1e-7, max: 1e-3 },
    };
    const stage = (
      max: number,
      size: 'left out' | 'to find',
      required: FileSheet['required'] = {},
    ) =>
      at({
        params: [
          { name: 'V_in', owner: 'choice', value: 'find', unit: 'V', range: { max } },
          ...(size === 'to find' ? [W1] : []),
        ] as FileSheet['params'],
        supplies: [],
        imposed: { vh: 1.5, in: 'V_in' },
        elements: [load] as FileSheet['elements'],
        required: { 'V(d)': 0.6, ...required },
        transistors: [
          {
            ...placed('M1', 'd in gnd gnd', 'M1.gm_id' in required ? {} : { gm_id: 20 }),
            ...(size === 'to find' ? { W: 'W1' } : {}),
          },
        ],
      });
    const { V_in } = stage(1.8, 'left out').values;

    it('has the same error', () => {
      const max = V_in - 1e-3;
      const asked = stage(max, 'to find', { 'M1.gm_id': 20 });
      expectOneError([stage(max, 'left out'), stage(max, 'to find'), asked]);
    });

    it('is missed where only the design with another width can meet the limit', () => {
      const max = V_in - 1.5 * errorOf(stage(V_in - 1e-3, 'left out'));
      const verdicts = [stage(max, 'left out'), stage(max, 'to find')].map(verdictOf);
      expect(verdicts).toEqual(['non-compliant', 'non-compliant']);
    });
  });

  describe('where a typed width gives several voltages for one gm/gds', () => {
    const foldedAt = (lengths: number[]) =>
      groupDevices([
        {
          ...foldedDemo(0.3, {
            lengths,
            vds: { min: 0, max: 1.8, step: 0.1 },
            vsb: { min: 0, max: 1, step: 0.1 },
          }),
          id: { device: 'folded', condition: { corner: 'tt', temp: 27 } },
        },
      ])[0];
    /** Over V_GS, this gm/gds falls to 67.1 at 0.3 V and rises to 82.3 at 0.38 V. The error of the table there is up to
     *  4.0 and up to 5.0. */
    const folded = foldedAt([1.8e-7, 4e-7, 4.6e-7, 5.4e-7, 6e-7, 8e-7]);

    it.each([
      ['its lowest value', 64, 'borderline', { min: 0, max: 0.5 }],
      ['its lowest value', 62, 'non-compliant', { min: 0, max: 0.5 }],
      ['its highest value', 86, 'borderline', { min: 0.42, max: 1.8 }],
      ['its highest value', 89, 'non-compliant', { min: 0.42, max: 1.8 }],
    ])('compares %s inside the limit with %d V/V: %s', (_, gm_gds, verdict, range) => {
      expect(verdictAt(gm_gds, range)).toBe(verdict);
    });

    it.each([
      ['its lowest value', 80, 'borderline', { min: 0, max: 0.5 }],
      ['its lowest value', 62, 'non-compliant', { min: 0, max: 0.5 }],
    ])('compares %s with %d V/V where a resistor sets V_DS: %s', (_, gm_gds, verdict, range) => {
      // With this resistor, the lowest value is 82.8 at 0.4 V.
      const ofResistor = (sheet: FileSheet): FileSheet => ({
        ...sheet,
        imposed: { vh: 1.8, s: 0.1, in: 'V_in' },
        elements: [{ name: 'R1', kind: 'R', between: ['vh', 'd'], value: 2e4 }],
      });
      expect(verdictAt(gm_gds, range, ofResistor)).toBe(verdict);
    });

    it.each([
      [64, 'borderline', { min: 0, max: 0.5 }],
      [62, 'non-compliant', { min: 0, max: 0.5 }],
      [86, 'borderline', { min: 0.42, max: 1.8 }],
      [89, 'non-compliant', { min: 0.42, max: 1.8 }],
    ])('takes its limit in a block, with %d V/V: %s', (gm_gds, verdict, range) => {
      // The sheet around the block has an input of the same name, with another limit.
      const above = {
        params: [{ ...V_in, range: { min: 0.1, max: 1.8 } }],
        imposed: { d: 1, s: 0.1, in: 'V_in' },
        transistors: [placed('M1', 'd in s gnd', { W: 1e-5, id: 1e-5 })],
      } as Partial<FileSheet>;
      expect(verdictAt(gm_gds, range, inBlock)).toBe(verdict);
      expect(verdictAt(gm_gds, range, (sheet) => ({ ...inBlock(sheet), ...above }))).toBe(verdict);
    });

    it('counts the whole error, also where a shift of the table takes gm/gds past the typed number', () => {
      const device = foldedAt([1.8e-7, 3.5e-7, 8e-7]);
      const resultOf = (sheet: Partial<FileSheet>, sizes: Sizes = {}): SheetResult => {
        const lines = linesOfFile({
          ...{ formatVersion: 3, title: 'folded', supplies: [], ...sheet },
          transistors: [placed('M1', 'd in s gnd', { W: 1e-5, ...sizes })],
        } as FileSheet);
        return runConditions(lines, device, device.keys, () => device)[0].result!;
      };
      const typed = resultOf(
        {
          params: [{ ...V_in, range: { min: 0.42, max: 1.8 } }],
          imposed: { d: 1, s: 0.1, in: 'V_in' },
        },
        { gm_gds: 101 },
      );
      const [{ cause }] = typed.verdict!.failed;
      const near = cause.kind === 'several-points' ? cause.data.pastLimit?.near : undefined;
      if (!near?.tableError) throw new Error('no voltage inside');
      // gm/gds is 82.3 at this voltage. The largest shift takes it to 119.9.
      expect(near.margin).toBeCloseTo(82.3 - 101, 1);
      expect(near.tableError.error).toBeCloseTo(37.6, 1);
      // A requirement with one limit has the same error there.
      const limited = resultOf({
        imposed: { d: 1, s: 0.1, in: near.volts },
        checks: [{ id: 'ratio', kind: 'critical', lhs: 'M1.gm_gds', op: '>=', rhs: 101 }],
      });
      expect(limited.verdict?.verdict).toBe('borderline');
      const { tableError } = failsOf(limited.items!.find(failsOf)!)!;
      expect(near.tableError.error).toBeCloseTo(tableError!.error, 9);
    });

    const V_in = { name: 'V_in', owner: 'choice', value: 'find', unit: 'V' } as const;
    const inBlock = (sheet: FileSheet): FileSheet => ({
      ...{ formatVersion: 3, title: 'around', supplies: [], imposed: { d: 1, s: 0.1 } },
      sheets: [{ name: 'kid', sheet: { ...sheet, ports: ['d', 's'], imposed: { in: 'V_in' } } }],
      blocks: [{ name: 'u', ref: 'kid', ports: { d: 'd', s: 's' } }],
    });
    const verdictAt = (
      gm_gds: number,
      range: { min: number; max: number },
      form: (sheet: FileSheet) => FileSheet = (sheet) => sheet,
    ): string | undefined => {
      const sheet = form({
        ...{ formatVersion: 3, title: 'folded', supplies: [] },
        params: [{ ...V_in, range }],
        imposed: { d: 1, s: 0.1, in: 'V_in' },
        transistors: [placed('M1', 'd in s gnd', { W: 1e-5, gm_gds })],
      } as FileSheet);
      const [{ result }] = runConditions(linesOfFile(sheet), folded, folded.keys, () => folded);
      const item = result!.items!.filter(({ name }) => name === 'V_in').at(-1)!;
      if (item.status !== 'failed' || item.cause.kind !== 'outside-range')
        throw new Error('no miss');
      const { value, limit, tableError } = item.cause.data;
      // The voltage that was found is far outside.
      expect(Math.abs(value! - limit)).toBeGreaterThan(3 * tableError!.error);
      return verdictOf(result!);
    };
  });

  it('has the same error however the sizes are stated, where another input is inside its limit', () => {
    const cascode = (max: number, first: Sizes, second: Sizes) =>
      at({
        params: ['V_1', 'V_2'].map((name, k) => ({
          ...{ name, owner: 'choice', value: 'find', unit: 'V' },
          ...(k ? {} : { range: { max } }),
        })) as FileSheet['params'],
        supplies: [],
        imposed: { vh: 1.8, a1: 'V_1', a2: 'V_2' },
        elements: [load] as FileSheet['elements'],
        required: { 'V(x)': 0.25, 'V(d)': 0.7 },
        transistors: [placed('M1', 'x a1 gnd gnd', first), placed('M2', 'd a2 x gnd', second)],
      });
    const far = cascode(1.8, { gm_id: 9 }, { gm_id: 11 });
    const { M1__W, M2__W, V_1 } = far.values;
    const ways: [Sizes, Sizes][] = [
      [{ gm_id: 9 }, { gm_id: 11 }],
      [{ gm_id: 9 }, { W: M2__W }],
      [{ W: M1__W }, { gm_id: 11 }],
      [{ W: M1__W }, { W: M2__W }],
    ];
    expectOneError(ways.map((sizes) => cascode(V_1 - 1e-3, ...sizes)));
  });

  it('has the same error with a typed width, where the lower transistor of a cascode sets the current', () => {
    const cascode = (max: number, upper: Sizes) =>
      at({
        params: [
          { name: 'V_1', owner: 'choice', value: 'find', unit: 'V', range: { max } },
        ] as FileSheet['params'],
        supplies: [],
        imposed: { d: 1.2, a: 'V_1', b: 0.7 },
        required: { 'V(x)': 0.25 },
        transistors: [placed('M1', 'x b gnd gnd', {}), placed('M2', 'd a x gnd', upper)],
      });
    const far = cascode(1.8, { gm_id: 12, id: 2e-5 });
    const { M2__W: W, V_1 } = far.values;
    const ways: Sizes[] = [
      { gm_id: 12, id: 2e-5 },
      { W, id: 2e-5 },
      { W, gm_id: 12 },
    ];
    expectOneError(ways.map((sizes) => cascode(V_1 - 1e-3, sizes)));
  });

  it('has the error of the transistor whose size gives the voltage, where the input drives two gates', () => {
    const pair = (vdd: number, sizes: Sizes) =>
      at({
        ...{
          ...VDD,
          imposed: { vdd, vh: 1.5, in: 'find' },
          required: { 'V(a)': 0.6, 'V(b)': 0.6 },
        },
        elements: ['a', 'b'].map((d) => ({
          ...load,
          name: `I_${d}`,
          between: ['vh', d],
        })) as FileSheet['elements'],
        // The table has the length of the first one, so only the second one has an error.
        transistors: [
          placed('M1', 'a in gnd gnd', { L: 8e-7 }),
          placed('M2', 'b in gnd gnd', sizes),
        ],
      });
    const far = pair(5, { gm_id: 9 });
    const { M2__W: W, M2__gm: gm } = far.values;
    const vdd = inputOf(far, 'V(in)')!.volts! - 1e-3;
    const ways: Sizes[] = [{ gm_id: 9 }, { gm }, { W }];
    expectOneError(ways.map((sizes) => pair(vdd, sizes)));
  });

  it.each<[string, string, Sizes, Sizes | undefined]>([
    ['a gm/ID', 'V_1', { W: 1e-5, gm_id: 20 }, undefined],
    ['a gm', 'V_1', { W: 1e-5, gm: 5e-4 }, undefined],
    ['a gm/ID of the transistor above it', 'V_1', { W: 4e-6 }, { W: 6e-6, gm_id: 20 }],
    ['a gm/ID and a required source voltage', 'V_2', { W: 4e-6 }, { W: 6e-6, gm_id: 20 }],
  ])('has the change that the tables give, for a typed width and %s', (_, input, first, second) => {
    const stage = (range: { max: number } | undefined, on = device) => {
      const names = second ? ['V_1', 'V_2'] : ['V_1'];
      const sheet = {
        ...{ formatVersion: 3, title: 'typed widths', supplies: [] },
        params: names.map((name) => ({
          ...{ name, owner: 'choice', value: 'find', unit: 'V' },
          ...(range && name === input ? { range } : {}),
        })),
        imposed: { d: 0.9, a1: 'V_1', ...(second ? { a2: 'V_2' } : {}) },
        ...(second ? { required: { 'V(x)': 0.2 } } : {}),
        transistors: second
          ? [placed('M1', 'x a1 gnd gnd', first), placed('M2', 'd a2 x gnd', second)]
          : [placed('M1', 'd a1 gnd gnd', first)],
      } as FileSheet;
      return runConditions(linesOfFile(sheet), on, on.keys, () => on)[0].result!;
    };
    const far = stage(undefined);
    const volts = far.values[input];
    // The same sheet with each shift of the table. The errors along two axes add up.
    const [table] = device.conditions as readonly DeviceTable[];
    const spans = (second ? ['M1', 'M2'] : ['M1']).map((M) => {
      const read = (axis: string) => far.values[`${M}__${axis === 'l' ? 'L' : axis}`];
      return { device: M, table, closest: read, other: read };
    });
    const changes = new Map<string, number>();
    for (const { axis, verdict } of shiftsOf(spans, false).axes)
      for (const by of verdict) {
        const on = groupDevices([shifted(table, { axis, by })])[0];
        const change = Math.abs(stage(undefined, on).values[input] - volts);
        changes.set(axis, Math.max(change, changes.get(axis) ?? 0));
      }
    const change = [...changes.values()].reduce((sum, x) => sum + x);
    const near = stage({ max: volts - 1e-3 });
    expect(verdictOf(near)).toBe('borderline');
    expect(errorOf(near)).toBeCloseTo(change, 4);
  });

  it('is undetermined, where a transistor without nodes gives the voltage', () => {
    const M0 = { name: 'M0', type: 'n', L: 5e-7, region: 'none' } as const;
    const stage = (max: number) =>
      at({
        params: [{ name: 'V_in', owner: 'choice', value: 'find', unit: 'V', range: { max } }],
        supplies: [],
        imposed: { d: 0.9, in: 'V_in' },
        transistors: [
          { ...M0, vds: 0.6, vsb: 0, vgs: 'V_in', gm_id: 12, id: 1e-5 },
          placed('M1', 'd in gnd gnd', { W: 3e-6 }),
        ],
      });
    const volts = stage(1.8).values.V_in;
    const res = stage(volts - 1e-3);
    expect(verdictOf(res)).toBe('undetermined');
    expect(rangeMissOf(res.items!.find(rangeMissOf)!)).toBeDefined();
    expect(reason(res)).toContain('The sheet names no nodes for transistor M0.');
  });
});

describe('an input that a requirement sets', () => {
  const pushPull = [{ name: 'gm_all', expr: 'M1.gm + M1.gmb' }];

  it('is searched above the supply too, and the line names the requirement', () => {
    const res = run(one({ gm_all: 2.6e-3 }, 0.62, { equations: pushPull }));
    expect(verdictOf(res)).toBe('non-compliant');
    expect(reason(res)).toBe(
      'V(in) 0.629 V / 0.62 V, the supply vdd. gm_all = 2.6 mS needs V(in) = 0.629 V, but the supply vdd is 0.62 V.',
    );
    expect(inputOf(res, 'V(in)')).not.toHaveProperty('equation');
  });

  const K = (expr: string, k: number, supply: number) =>
    run(one({ K: k }, supply, { equations: [{ name: 'K', expr }] }));

  it('is the one inside the limit, where one inside and one outside meet it', () => {
    const res = K('(V(in) - 0.5)*(V(in) - 0.9)', 0, 0.8);
    expect(verdictOf(res)).toBe('compliant');
    expect(inputOf(res, 'V(in)')?.volts).toBeCloseTo(0.5, 6);
  });

  it('is missed where it is shown that none inside the limit meets it', () => {
    const res = K('M1.id*M1.ro', 4, 0.6);
    expect(verdictOf(res)).toBe('non-compliant');
    expect(line(res)).toBe('no V(in) between 0 V and 0.6 V gives K = 4 V');
  });

  it('is not known where one is found outside and one inside is not ruled out', () => {
    // At 0.3 V, the relation comes within its rounding of zero.
    const res = K('(V(in) - 0.9)*(V(in) - 0.3)^2', 0, 0.8);
    expect(verdictOf(res)).toBe('undetermined');
    expect(line(res)).toBe('no V(in) found between 0 V and 0.8 V');
    expect(reason(res)).toMatch(/^At V\(in\) = 0\.9 V, the circuit gives K = 0/);
  });

  const stated = (range: { min?: number; max?: number }, expr: string, vdd = 1.8): SheetResult =>
    run(
      one({ K: 0 }, vdd, {
        params: [{ name: 'V_in', owner: 'choice', value: 'find', unit: 'V', range }],
        imposed: { vdd, in: 'V_in' },
        equations: [{ name: 'K', expr }],
        supplies: [],
      }),
    );

  it('is not known either where only one end of its limit is stated', () => {
    const above = stated({ max: 0.8 }, '(V(in) - 0.9)*(V(in) - 0.3)^2');
    expect(inputOf(above, 'V_in')?.volts).toBeCloseTo(0.9, 6);
    expect(verdictOf(above)).toBe('undetermined');
    expect(line(above)).toBe('no V_in found below 0.8 V');
    const below = stated({ min: 0.5 }, '(V(in) - 0.3)*(V(in) - 0.9)^2');
    expect(inputOf(below, 'V_in')?.volts).toBeCloseTo(0.3, 6);
    expect(verdictOf(below)).toBe('undetermined');
    expect(line(below)).toBe('no V_in found above 0.5 V');
  });

  it('is missed where a typed minimum lies above the supply, because no voltage meets both', () => {
    const res = run(
      one({ gm_all: 1.3e-4 }, 0.8, {
        equations: pushPull,
        params: [{ name: 'V_in', owner: 'choice', value: 'find', unit: 'V', range: { min: 0.9 } }],
        imposed: { vdd: 0.8, in: 'V_in' },
      }),
    );
    expect(verdictOf(res)).toBe('non-compliant');
    expect(reason(res)).toMatch(
      /^V_in .* \/ 0\.9 V, the start of its range\. gm_all = 130 µS needs V_in = /,
    );
  });

  it('is searched as far as the tables go where one end of its limit is stated', () => {
    // The highest typed voltage is 0.9 V.
    const res = stated({ min: 0.6 }, '(V(in) - 0.5)*(V(in) - 1.1)', 0.9);
    expect(verdictOf(res)).toBe('compliant');
    expect(inputOf(res, 'V_in')?.volts).toBeCloseTo(1.1, 6);
    const none = stated({ min: 0.6 }, 'V(in) - 0.5', 0.9);
    expect(verdictOf(none)).toBe('non-compliant');
    expect(reason(none)).toBe(
      'V_in 0.5 V / 0.6 V, the start of its range. K = 0 V needs V_in = 0.5 V. Widen its range.',
    );
    const missed = none.items!.flatMap((i) => (i.status === 'failed' ? [i] : []))[0];
    expect(textOf(missed.cause, missed).why!.rows).toContainEqual({
      name: expect.anything(),
      words: expect.anything(),
      value: '0.6\u00a0V to 2.7\u00a0V',
    });
    const empty = stated({ min: 0.6 }, 'V(in)^2 + 1', 0.9);
    expect(line(empty)).toMatch(/^no V_in above 0\.6 V gives K/);
    const failed = empty.items!.flatMap((i) => (i.status === 'failed' ? [i] : []));
    const { rows } = textOf(failed[0].cause, failed[0]).why!;
    const { name, words, value } = rows.at(-1)!;
    expect([lineText(name), lineText(words!), value.replaceAll('\u00a0', ' ')]).toEqual([
      'V_in searched',
      'from its limit, as far as the tables go',
      '0.6 V to 2.7 V',
    ]);
  });

  describe('where the relation comes close to its target between the ends of the limit', () => {
    /** K has its lowest value inside the limit near 0.4 V, and falls again above the supply. The error of gm grows
     *  with V(in), because the table holds no L of 460 nm. */
    const at = (K: number, slope: number, lengths?: number[]): SheetResult => {
      const expr = `2 + 1000*M1.gm - ${slope}*V(in) - 5*(1.1*V(in))^60`;
      const sheet = one({ K }, 0.6, {
        transistors: [{ ...wired('M1', 'n', 'vdd in gnd gnd'), L: 4.6e-7, W: 1e-5 }],
        equations: [{ name: 'K', expr }],
      });
      const device = rough('dev', lengths);
      return runConditions(linesOfFile(sheet), device, device.keys, () => device)[0].result!;
    };
    const FINE = [1.8e-7, 2.5e-7, 3.5e-7, 4.2e-7, 5e-7, 6e-7, 8e-7, 1.2e-6];

    it('is borderline where the error reaches the miss between two voltages that the proof reads', () => {
      const near = at(0.949, 3, FINE);
      expect(verdictOf(near)).toBe('borderline');
      expect(reason(near)).toMatch(
        / At V\(in\) = 0\.\d+ V, it misses by .*, and the error of the tables there is up to/,
      );
      expect(verdictOf(at(0.94, 3, FINE))).toBe('non-compliant');
    });

    it('is non-compliant where only a gm below zero gives a solution', () => {
      expect(verdictOf(at(1.68, 1))).toBe('borderline');
      expect(verdictOf(at(1.55, 1))).toBe('non-compliant');
    });
  });

  describe('with the errors of two tables', () => {
    const [first, second] = [rough('first'), rough('second')];
    const resolve = Object.assign((name?: string) => (name === 'second' ? second : first), {
      byPolarity: () => ['first'],
      nameOf: (name: string) => name,
    });
    /** Two transistors with a table each, whose gates are at the node `gate`. */
    const at = (
      gate: string,
      K: number,
      expr: string,
      { equations = [], required, ...over }: Partial<FileSheet> = {},
    ): SheetResult => {
      const sheet = one({ K, ...required }, 0.6, {
        imposed: { vdd: 0.6, bias: 0.5, in: 'find' },
        transistors: [
          { ...wired('M1', 'n', `vdd ${gate} gnd gnd`), L: 5e-7, W: 5e-6 },
          { ...wired('M2', 'n', `vdd ${gate} gnd gnd`), device: 'second', L: 5e-7, W: 5e-6 },
          { ...wired('M3', 'n', 'vdd in gnd gnd'), L: 5e-7, W: 1e-6, region: 'none' },
        ],
        equations: [{ name: 'K', expr }, ...equations],
        ...over,
      });
      return runConditions(linesOfFile(sheet), first, first.keys, resolve)[0].result!;
    };

    it('is borderline where they give a voltage inside only together', () => {
      // K has its lowest value inside the limit at 0.375 V, and falls again above the supply.
      const expr = '2 + 1000*(M1.gm + M2.gm) - 3*V(in)^2 - (1.1*V(in))^60';
      const near = at('in', 1.59, expr);
      expect(inputOf(near, 'V(in)')?.missed).toBe('max');
      expect(verdictOf(near)).toBe('borderline');
      expect(lineText(nearProofLine(near.verdict!)).replaceAll('\u00a0', ' ')).toBe(
        'no V(in) found between 0 V and 0.6 V, but the table error allows one',
      );
      expect(verdictOf(at('in', 0.8, expr))).toBe('non-compliant');
    });

    it('is borderline too where the found voltage itself moves by much less than it misses', () => {
      // K rises slowly up to the supply, and steeply above 0.8 V.
      const expr = '1000*(M1.gm + M2.gm) + 0.01*V(in) + (V(in)/0.9)^61';
      const near = at('bias', 1.2, expr);
      expect(inputOf(near, 'V(in)')?.volts).toBeCloseTo(0.887, 3);
      expect(verdictOf(near)).toBe('borderline');
      expect(verdictOf(at('bias', 2, expr))).toBe('non-compliant');
    });

    it('has the same verdict in each way of writing the input', () => {
      const expr = '2 + 1000*(M1.gm + M2.gm) - 3*V(in)^2 - (1.1*V(in))^60';
      const V_in = { name: 'V_in', owner: 'choice', value: 'find', unit: 'V' } as const;
      const ways: Partial<FileSheet>[] = [
        { params: [V_in], imposed: { vdd: 0.6, in: 'V_in' } },
        { params: [V_in], required: { 'V(in)': 'V_in' } },
      ];
      for (const [K, verdict] of [
        [1.59, 'borderline'],
        [0.8, 'non-compliant'],
      ] as const)
        for (const way of ways) {
          const res = at('in', K, expr, way);
          expect(inputOf(res, 'V_in')?.missed).toBe('max');
          expect(verdictOf(res)).toBe(verdict);
        }
    });

    it('has the same verdict where the voltage is found together with another value', () => {
      const exprOf = (v: string) => `2 + 1000*(M1.gm + M2.gm) - 3*${v}^2 - (1.1*${v})^60`;
      // A is V(in) and a little more, which follows from K.
      const together = {
        params: [
          {
            ...{ name: 'A', owner: 'choice', value: 'find', unit: '' },
            range: { min: 0, max: 1.5 },
          },
        ],
        equations: [{ name: 'B', expr: 'A - V(in) - 0.001*(K - 1.6)' }],
        required: { B: 0 },
      } as Partial<FileSheet>;
      for (const [K, verdict] of [
        [1.63, 'borderline'],
        [1.59, 'borderline'],
        [0.8, 'non-compliant'],
      ] as const) {
        const [alone, both] = [at('in', K, exprOf('V(in)')), at('in', K, exprOf('A'), together)];
        for (const res of [alone, both]) {
          expect(inputOf(res, 'V(in)')?.missed).toBe('max');
          expect(verdictOf(res)).toBe(verdict);
        }
      }
    });
  });
});

describe('an input that follows from another value to find', () => {
  it('is not known where that value can have a second solution, however the gate is written', () => {
    // At V(x) = 0.1 V, the relation comes within its rounding of zero, and V(cas) is inside the limit.
    const two = {
      equations: [{ name: 'K', expr: '(V(x) - 0.3)*(V(x) - 0.1)^2' }],
      required: { K: 0, 'M1.id': 2e-5 },
    } as Partial<FileSheet>;
    for (const [sheet, name] of [
      [cascode(two), 'V(cas)'],
      [named(undefined, two), 'V_cas'],
    ] as const) {
      const res = run(sheet);
      expect(inputOf(res, name)?.missed).toBe('max');
      expect(verdictOf(res)).toBe('undetermined');
      expect(line(res)).toBe(`no ${name} found between 0 V and 0.9 V`);
    }
  });

  it('is missed where each solution of that value is tried', () => {
    const equations = [{ name: 'K', expr: '(V(x) - 0.3)*(V(x) - 0.4)' }];
    const res = run(cascode({ equations, required: { K: 0, 'M1.id': 2e-5 } }));
    expect(verdictOf(res)).toBe('non-compliant');
  });

  it('is not known where not every combination of the solutions is tried', () => {
    /** Each of these ratios can be 1 or 2, and each 2 lowers V(x) by 0.05 V. */
    const over = (names: readonly string[]) =>
      run(
        cascode({
          params: names.map((name) => ({
            ...{ name, owner: 'choice', value: 'find', unit: '' },
            range: { min: 0.5, max: 2.5 },
          })),
          equations: names.map((name) => ({
            name: `K${name}`,
            expr: `(${name} - 1)*(${name} - 2)`,
          })),
          required: {
            ...Object.fromEntries(names.map((name) => [`K${name}`, 0])),
            ...{ 'V(x)': `0.35 - 0.05*(${names.join(' + ')} - ${names.length})`, 'M1.id': 2e-5 },
          },
        }),
      );
    expect(verdictOf(over(['A']))).toBe('non-compliant');
    // Three of them have to be 2. With four ratios, the tool compares no such combination.
    expect(verdictOf(over(['A', 'B', 'C']))).toBe('compliant');
    const four = over(['A', 'B', 'C', 'D']);
    expect(inputOf(four, 'V(cas)')?.missed).toBe('max');
    expect(verdictOf(four)).toBe('undetermined');
  });

  /** A width between 1 µm and `max` gives gm / (200 fF + cgg). The gate voltage follows from it. */
  const wide = (max: number, K: number): FileSheet => ({
    ...one({ K }, 0.5),
    params: [{ name: 'W1', owner: 'choice', value: 'find', unit: 'm', range: { min: 1e-6, max } }],
    transistors: [{ ...wired('M1', 'n', 'vdd in gnd gnd'), L: 5e-7, W: 'W1', id: 1e-4 }],
    equations: [{ name: 'K', expr: 'M1.gm/(200f + M1.cgg)' }],
  });

  it('is missed where the typed range of that value holds one solution', () => {
    // The other width is 61 µm.
    const res = run(wide(1e-5, 4e9));
    expect(verdictOf(res)).toBe('non-compliant');
    expect(reason(res)).toBe(
      'V(in) 0.643 V / 0.5 V, the supply vdd. V(in) = M1.vgs = 0.643 V, but the supply vdd is 0.5 V.',
    );
  });

  it('is missed where the error of the table gives only another width a voltage inside', () => {
    // That width is 47.8 µm on this table, and 46 µm on a finer one. The range ends at 47 µm.
    const device = rough('dev');
    const lines = linesOfFile(wide(4.7e-5, 4.4617e9));
    const res = runConditions(lines, device, device.keys, () => device)[0].result!;
    expect(inputOf(res, 'V(in)')?.missed).toBe('max');
    expect(verdictOf(res)).toBe('non-compliant');
  });
});

describe('an input that is found together with other values', () => {
  /** A stage whose gm and gds set its width and its input. The supply `vref` limits the input, and not the output. */
  const stage = (vref: number): FileSheet => ({
    formatVersion: 3,
    title: 'stage',
    params: [
      { name: 'W1', owner: 'choice', value: 'find', unit: 'm', range: { min: 1e-7, max: 1e-3 } },
    ],
    imposed: { vdd: 1.5, vref, in: 'find' },
    transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), L: 5e-7, W: 'W1' }],
    elements: [
      { name: 'RL', kind: 'R', between: ['vdd', 'out'], value: 2e4 },
      { name: 'R2', kind: 'R', between: ['vref', 'gnd'], value: 1e5 },
    ],
    required: { 'M1.gm': 2e-4, 'M1.gds': 3e-6 },
    supplies: ['vref'],
  });

  /** A table with small steps near a V_DS of 0 V, where a table does not show its error in the first step. */
  const real = generateEkvDevice({
    lengths: [5e-7],
    vds: { min: 0, max: 1.8, step: 0.025 },
    vsb: { min: 0, max: 0.9, step: 0.1 },
  });

  it.each([
    [0.5, 'compliant'],
    [0.45, 'non-compliant'],
    [0.4, 'non-compliant'],
  ])('is judged by a supply of %s V too', (supply, verdict) => {
    const res = runSheet(linesOfFile(stage(supply)), real);
    const attributes = expect.objectContaining({ foundWith: ['V(in)'] }) as unknown;
    expect(res.items).toContainEqual(expect.objectContaining({ name: 'V(out)', attributes }));
    expect(inputOf(res, 'V(in)')?.volts).toBeCloseTo(0.45035, 5);
    expect(verdictOf(res)).toBe(verdict);
  });

  it('is missed where the table holds none inside, and does not show its error in the first step of V_DS', () => {
    expect(verdictOf(run(stage(0.4)))).toBe('non-compliant');
  });

  it('can still have a voltage inside where a transistor that is off at the found one conducts', () => {
    const high = generateEkvDevice({
      ...{ lengths: [5e-7], vtShift: 0.3 },
      vds: { min: 0, max: 1.8, step: 0.025 },
      vsb: { min: 0, max: 0.9, step: 0.1 },
    });
    // K has its lowest value inside the limit, and falls again below ground.
    const at = (K: number): SheetResult => {
      const sheet: FileSheet = {
        formatVersion: 3,
        title: 'stage',
        params: [
          {
            ...{ name: 'V_in', owner: 'choice', value: 'find', unit: 'V' },
            range: { min: 0, max: 0.8 },
          },
        ],
        imposed: { out: 0.6, cas: 1.3, in: 'V_in' },
        transistors: [
          { ...wired('M1', 'n', 'x in gnd gnd'), L: 5e-7, W: 2e-6, region: 'none' },
          { ...wired('M2', 'n', 'out cas x gnd'), L: 5e-7, W: 1e-5, region: 'none' },
        ],
        equations: [{ name: 'K', expr: 'M2.id*1e5 + 3*V(x) + 3.4*(V(in)/0.8)^61' }],
        required: { K },
      };
      return runSheet(linesOfFile(sheet), high);
    };
    expect(verdictOf(at(1.64))).toBe('compliant');
    const past = at(1.63);
    expect(inputOf(past, 'V_in')?.missed).toBe('min');
    expect(verdictOf(past)).toBe('undetermined');
  });

  it('is judged by its limit alone, where a voltage past it is all that the error of the table allows', () => {
    // The smallest P is 8.856, at 0.897 V.
    const { supplies: _, ...unnamed } = stage(0.6);
    const asked = (P: number, supplies?: string[]): string | undefined => {
      const file: FileSheet = {
        ...unnamed,
        imposed: { vdd: 0.6, in: 'find' },
        elements: [{ name: 'RL', kind: 'R', between: ['vdd', 'out'], value: 1e3 }],
        equations: [
          { name: 'P', expr: 'M1.gds*1e6 + ((V(in) - 0.9)/0.02)^2' },
          { name: 'Q', expr: '2*M1.gm' },
        ],
        required: { Q: 4e-4, P },
        ...(supplies ? { supplies } : {}),
      };
      return verdictOf(runSheet(linesOfFile(file), real));
    };
    expect(asked(8.85, ['vdd'])).toBe('non-compliant');
    expect(asked(8.85)).toBe('borderline');
    // Nothing stops the gate at the end of the table.
    expect(asked(8)).toBe('undetermined');
  });
});

/** The table of the tests at a condition where each transistor has a part of the current. */
const at = (corner: string, share: number, from: DeviceTable = table): DeviceTable => ({
  ...from,
  id: { device: 'dev', condition: { corner, temp: 27 } },
  grid: {
    ...from.grid,
    quantities: new Map(
      [...from.grid.quantities].map(([name, column]) => [
        name,
        ['id', 'gm', 'gds', 'gmb'].includes(name)
          ? numbersOf(column).map((x) => share * x)
          : column,
      ]),
    ),
  },
});

describe('the limit of an input at a condition', () => {
  const [device] = groupDevices([at('tt', 1), at('ss', 0.7)]);
  const [tt, ss] = device.keys;

  it('is missed where the transistor needs more there', () => {
    const lines = linesOfFile(one({ 'M1.id': 2e-5 }, 0.47));
    const [typical, slow] = runConditions(lines, device, [tt, ss], () => device, tt);
    expect(typical.points[0].verdict?.verdict).toBe('compliant');
    expect(slow.points[0].verdict?.verdict).toBe('non-compliant');
    expect(reason(slow.result!)).toBe(
      'V(in) 0.473 V / 0.47 V, the supply vdd. V(in) = M1.vgs = 0.473 V, but the supply vdd is 0.47 V.',
    );
  });

  it('is that of the supply there', () => {
    const file = cascode({
      params: [{ name: 'VDD', owner: 'spec', value: 1, unit: 'V', operatingRange: { min: 0.95 } }],
      imposed: { vdd: 'VDD', in: 'find', cas: 'find' },
    });
    const [{ points, result }] = runConditions(linesOfFile(file), device, [tt], () => device);
    expect(points.map(({ verdict }) => verdict?.verdict)).toEqual([
      ...['compliant', 'non-compliant', 'compliant'],
    ]);
    const [end] = result!.rangeEnds!;
    expect(end.verdict?.failed.map(({ name, cause }) => [name, cause.data])).toEqual([
      ['V(cas)', expect.objectContaining({ supply: 'vdd', limit: 0.95 })],
    ]);
  });

  it('leaves a miss below the error of the table open', () => {
    const coarse = generateDemoDevice({
      lengths: [1.8e-7, 3e-7, 8e-7, 1.5e-6],
      vds: { min: 0, max: 1.8, step: 0.3 },
      vsb: { min: 0, max: 1, step: 0.5 },
    });
    const [rough] = groupDevices([at('tt', 1, coarse)]);
    const verdictAt = (supply: number): string | undefined => {
      const lines = linesOfFile(cascode({ imposed: { vdd: supply, in: 'find', cas: 'find' } }));
      const [{ points }] = runConditions(lines, rough, rough.keys, () => rough);
      return points[0].verdict?.verdict;
    };
    expect([1, 0.96, 0.6].map(verdictAt)).toEqual(['compliant', 'borderline', 'non-compliant']);
  });
});

describe('the hint at an input that misses its limit', () => {
  const [device] = groupDevices([at('tt', 1)]);
  const linesWith = (sheet: Partial<FileSheet>, values: FileDesign['values']) =>
    linesOfFile(
      { formatVersion: 3, title: 'hinted', ...VDD, ...sheet },
      { formatVersion: 3, title: 'one', sheet: 'hinted', values },
    );
  /** The values that the hint names for a sheet whose numbers are typed in its design. */
  const hints = (sheet: Partial<FileSheet>, values: FileDesign['values']) =>
    nearestInLimit(linesWith(sheet, values), device, device.keys[0], () => device).flatMap(
      ({ by }) => by.map(({ typed, value, W }) => [typed, value, ...(W ? [W] : [])]),
    );
  const stack: Partial<FileSheet> = {
    imposed: { vdd: null, in: 'find', cas: 'find' },
    transistors: [wired('M1', 'n', 'x in gnd gnd'), wired('M2', 'n', 'out cas x gnd')],
    elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'out'] }],
  } as Partial<FileSheet>;
  const numbers = {
    ...{ 'V(vdd)': 0.9, 'V(x)': 0.3, 'M1.id': 2e-5, 'R1.value': 1e4 },
    ...{ 'M1.L': 5e-7, 'M1.W': 1e-5, 'M2.L': 5e-7, 'M2.W': 1e-6 },
  };

  it('names what is typed for each part of the sum, and the design with that number is compliant', () => {
    const named = hints(stack, numbers);
    expect(named).toEqual([
      ['V(x)', 0.234],
      ['M2.W', 2.5e-6],
    ]);
    for (const [typed, value] of named)
      expect(verdictOf(runSheet(linesWith(stack, { ...numbers, [typed]: value }), table))).toBe(
        'compliant',
      );
  });

  it('gives the width that follows from the named value where the design types none', () => {
    const { 'M2.W': _, ...others } = numbers;
    const [first, second] = hints(stack, { ...others, 'M2.gm_id': 9 });
    expect(first[0]).toBe('V(x)');
    expect(second).toEqual(['M2.gm_id', expect.any(Number), expect.any(Number)]);
  });

  it('names no value whose change misses a requirement', () => {
    const checks = [{ id: 'room', kind: 'critical', lhs: 'V(x)', op: '>=', rhs: 'least' }];
    const params = [{ name: 'least', owner: 'spec', unit: 'V' }];
    expect(
      hints({ ...stack, params, checks } as Partial<FileSheet>, { ...numbers, least: 0.29 }),
    ).toEqual([['M2.W', 2.5e-6]]);
  });

  it('names what is typed for the transistor where a requirement sets the voltage, and not the requirement', () => {
    const single = {
      imposed: { vdd: null, in: 'find' },
      transistors: [wired('M1', 'n', 'vdd in gnd gnd')],
      params: [{ name: 'gm_min', owner: 'spec', unit: 'S' }],
      required: { 'M1.gm': 'gm_min' },
    } as Partial<FileSheet>;
    const typed = { 'V(vdd)': 0.6, 'M1.L': 5e-7, 'M1.W': 1e-5, gm_min: 2e-3 };
    expect(hints(single, typed)).toEqual([['M1.W', 1.1e-5]]);
  });

  it('names the same ones of equal transistors in each order of the sheet', () => {
    const three = ['M2', 'M3', 'M4'].map((name) => wired(name, 'n', 'out cas x gnd'));
    const { 'M2.L': L, 'M2.W': _, ...others } = numbers;
    const typed = Object.fromEntries(
      three.flatMap(({ name }) => [
        [`${name}.L`, L],
        [`${name}.W`, 3e-7],
      ]),
    );
    for (const parallel of [three, [...three].reverse()]) {
      const sheet = { ...stack, transistors: [stack.transistors![0], ...parallel] };
      const named = hints(sheet, { ...others, ...typed });
      expect(named.map(([name]) => name)).toEqual(['M2.W', 'M3.W']);
    }
  });

  it('names a value that holds at each end of the operating range and at each condition that is checked', () => {
    const supply = { value: 0.9, operatingRange: { min: 0.85, max: 0.95 } };
    const doc = (typed = {}) => linesWith(stack, { ...numbers, 'V(vdd)': supply, ...typed });
    const [both] = groupDevices([at('tt', 1), at('ss', 0.9)]);
    const runs = (lines: ReturnType<typeof linesOfFile>) =>
      runConditions(lines, both, both.keys, () => both, both.keys[0]);
    const written = doc();
    const [{ by }] = nearestInLimit(written, both, both.keys[0], () => both, {
      runs: runs(written),
    });
    expect(by).toHaveLength(2);
    for (const { typed, value } of by)
      expect(runs(doc({ [typed]: value })).map((r) => r.result?.verdict?.verdict)).toEqual([
        'compliant',
        'compliant',
      ]);
  });

  it('is there for a miss at an end of the operating range alone', () => {
    const supply = { value: 1.2, operatingRange: { min: 0.9, max: 1.25 } };
    expect(hints(stack, { ...numbers, 'V(vdd)': supply })).toHaveLength(2);
  });

  it('is absent where every input is inside its limit', () => {
    expect(hints(stack, { ...numbers, 'V(vdd)': 1.2 })).toEqual([]);
  });
});
