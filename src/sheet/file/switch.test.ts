// Closed switches that carry no current, switches that are off, and transistors that lack a load.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo } from '../../demo';
import { generateEkvDevice } from '../../demo/ekv';
import { ekvTable, ekvTableP } from '../../demo/ekv.fixtures';
import { lookup } from '../../lookup';
import type { DeviceTable } from '../../types';
import { UNIT_SPACE } from '../../units';
import { lineText, verdictReason } from '../describe';
import type { DeviceResolver } from '../circuit';
import { nodeRules } from '../balances';
import { evaluateSheet } from '../eval';
import { flatCircuit } from '../flat';
import { noValueText } from '../items';
import type { LinedSheet } from '../lines';
import { sizedNetlist, spiceText } from '../spice';
import { treeOf } from '../structure';
import type { SheetResult } from '../types';
import { ota, wired } from './circuits.fixtures';
import { linesOfFile, numbersFrom, transistorAt } from './file.fixtures';
import { sheetFromNetlist } from './fromnetlist';
import type { FileSheet, FileTransistor } from './form';

const VDD = 1.8;
const SIZE = { L: 1.8e-7, W: 1e-6 };

/** A transistor that can be a switch, on its nodes from the drain to the body. */
const sw = (name: string, type: 'n' | 'p', nodes: string, over: object = {}): FileTransistor =>
  ({ ...wired(name, type, nodes), ...SIZE, region: 'triode', ...over }) as FileTransistor;
const between = (kind: 'R' | 'C', name: string, a: string, b: string, value: number) => ({
  ...{ name, kind, value },
  between: [a, b] as [string, string],
});
const hold = (node = 'out', name = 'CH') => between('C', name, node, 'gnd', 1e-12);
/** A sheet that imposes a voltage on each of some nodes. */
const circuit = (
  imposed: Record<string, number>,
  transistors: readonly FileTransistor[],
  over: Partial<Record<keyof FileSheet, unknown>> = {},
): FileSheet =>
  ({
    ...{ formatVersion: 3, title: 'switches' },
    ...{ ports: Object.keys(imposed), imposed, transistors, elements: [hold()] },
    ...over,
  }) as FileSheet;

/** The two tables of a process. */
interface Tables {
  readonly n: DeviceTable;
  readonly p: DeviceTable;
}
const typical = (): Tables => ({ n: ekvTable(), p: ekvTableP() });
/** The same devices at a high temperature, where they leak more. */
const hot = (() => {
  let made: Tables | undefined;
  return (): Tables => {
    if (made) return made;
    const n = generateEkvDevice({
      ...{ tempC: 125, vtShift: 0.06, lengths: [1.8e-7, 1e-6] },
      ...{ vgs: { min: 0, max: VDD, step: 0.02 }, vsb: { min: 0, max: 1, step: 0.1 } },
    });
    return (made = { n, p: signedMirrorDemo(n) });
  };
})();

const calculated = (lines: LinedSheet, { n, p }: Tables): SheetResult => {
  const resolve: DeviceResolver = Object.assign((id: string) => (id === 'p' ? p : n), {
    byPolarity: (polarity: 'n' | 'p') => [polarity],
  });
  return evaluateSheet(lines, n, resolve);
};
const run = (file: FileSheet, tables: Tables = typical()): SheetResult =>
  calculated(linesOfFile(file), tables);
const verdictOf = (res: SheetResult): string | undefined => res.verdict?.verdict;
/** The voltage of a node of the top sheet. */
const V = (res: SheetResult, node: string): number => res.nodes?.levels[node]?.level ?? NaN;
const pointOf = (res: SheetResult, path: string): Readonly<Record<string, number>> =>
  transistorAt(res, path).values;
const reasonOf = (res: SheetResult): string[] =>
  verdictReason(res.verdict!, res.items!).map((l) => lineText(l).replaceAll(UNIT_SPACE, ' '));

/** One switch from the input to a capacitor, drawn either way, with its gate where it conducts. */
const DRAWN = [
  ['n', 'in ck out gnd', VDD],
  ['n', 'out ck in gnd', VDD],
  ['p', 'in ck out vdd', 0],
  ['p', 'out ck in vdd', 0],
] as const;
const tracking = (type: 'n' | 'p', nodes: string, ck: number, over: object = {}, input = 0.6) =>
  circuit({ in: type === 'p' ? VDD - input : input, ck, vdd: VDD }, [sw('M1', type, nodes, over)]);

describe('a closed switch at a capacitor', () => {
  it.each(DRAWN)('puts the output at the input: %s-channel, %s', (type, nodes, ck) => {
    const res = run(tracking(type, nodes, ck));
    expect(verdictOf(res)).toBe('compliant');
    expect(V(res, 'out')).toBe(V(res, 'in'));
    expect(pointOf(res, 'M1')).toMatchObject({ vds: 0, id: 0, gm: 0 });
  });

  it.each(DRAWN)(
    'has the resistance of the table at V_DS = 0: %s-channel, %s',
    (type, nodes, ck) => {
      const { ro, gds, cgg } = pointOf(run(tracking(type, nodes, ck)), 'M1');
      const table = ekvTable();
      const at = { l: SIZE.L, vds: 0, vsb: 0.6, vgs: VDD - 0.6 };
      const stored = lookup(table, at, ['gds', 'cgg']).values;
      const times = SIZE.W / table.meta.W!;
      expect(gds).toBeCloseTo(times * stored.gds, 12);
      expect(ro).toBeCloseTo(1 / (times * stored.gds), 6);
      expect(cgg / (times * stored.cgg)).toBeCloseTo(1, 9);
    },
  );

  it('gives no number that only a current gives, and says why where an equation reads one', () => {
    const equations = [
      { name: 'x', expr: '2*M1.gm_id', unit: '1/V' },
      { name: 'tau', expr: 'M1.ro*1p', unit: 's' },
    ];
    const res = run({ ...tracking('n', 'in ck out gnd', VDD), equations } as FileSheet);
    const point = pointOf(res, 'M1');
    for (const quantity of ['gm_id', 'vstar', 'sid', 'ft']) expect(point[quantity] || 0).toBe(0);
    expect(res.values.tau / (point.ro * 1e-12)).toBeCloseTo(1, 12);
    expect(res.values.x).toBeUndefined();
    expect(noValueText(res.items!, 'x')).toMatch(
      /of transistor M1, and this transistor carries no current\.$/,
    );
  });

  it('sizes nothing by itself', () => {
    const res = run(tracking('n', 'in ck out gnd', VDD, { W: undefined }));
    expect(verdictOf(res)).toBe('undetermined');
    expect(reasonOf(res)).toContain('The width of M1 is left to set.');
  });

  it('does not take its width from a gm', () => {
    const res = run(tracking('n', 'in ck out gnd', VDD, { W: undefined, gm: 1e-4 }));
    expect(verdictOf(res)).toBe('undetermined');
    expect(reasonOf(res)).toEqual(["M1 carries no current, so gm can't set W.", 'Type W.']);
  });

  it('carries a current where the output has a typed voltage', () => {
    const res = run(circuit({ in: 0.6, ck: VDD, out: 0.55 }, [sw('M1', 'n', 'in ck out gnd')]));
    expect(verdictOf(res)).toBe('compliant');
    const { id, ro } = pointOf(res, 'M1');
    expect((id * ro) / 0.05).toBeCloseTo(1, 1);
  });

  it('carries a current into a resistor to ground', () => {
    const load = [hold(), between('R', 'RL', 'out', 'gnd', 1e4)];
    const res = run(
      circuit({ in: 0.6, ck: VDD }, [sw('M1', 'n', 'in ck out gnd')], { elements: load }),
    );
    const { ro } = pointOf(res, 'M1');
    expect(V(res, 'out') / ((0.6 * 1e4) / (1e4 + ro))).toBeCloseTo(1, 2);
    expect(V(res, 'out')).toBeLessThan(0.59);
  });
});

describe('parts behind a closed switch', () => {
  const closed = { in: 0.6, ck: VDD };
  /** Expects some nodes to have the voltage of the input exactly. */
  const expectAtInput = (res: SheetResult, ...nodes: string[]): void => {
    expect(reasonOf(res)).toEqual([]);
    for (const node of nodes) expect(V(res, node)).toBe(V(res, 'in'));
  };

  it('are at the input in a series of switches and resistors', () => {
    const res = run(
      circuit(closed, [sw('M1', 'n', 'in ck x gnd'), sw('M2', 'n', 'out ck y gnd')], {
        elements: [between('R', 'R1', 'x', 'y', 1e4), hold('y', 'C1'), hold()],
      }),
    );
    expectAtInput(res, 'x', 'y', 'out');
  });

  it('are at the input behind both switches of a transmission gate', () => {
    const both = [sw('M1', 'n', 'in ck out gnd'), sw('M2', 'p', 'in ckb out vdd')];
    const res = run(circuit({ in: 0.9, ck: VDD, ckb: 0, vdd: VDD }, both));
    expectAtInput(res, 'out');
    expect(pointOf(res, 'M2').ro).toBeGreaterThan(0);
  });

  it('are at the input where a gate is the only load', () => {
    const buffer = { ...wired('M2', 'n', 'vdd out src gnd'), L: 5e-7, W: 1e-5 };
    const elements = [between('R', 'RS', 'src', 'gnd', 1e4)];
    const res = run(
      circuit({ ...closed, vdd: VDD }, [sw('M1', 'n', 'in ck out gnd'), buffer as FileTransistor], {
        elements,
      }),
    );
    expectAtInput(res, 'out');
    expect(V(res, 'src')).toBeGreaterThan(0.01);
  });

  it('are at the input with a dummy switch that has its drain on its source', () => {
    const dummy = sw('M2', 'n', 'out ckb out gnd', { region: 'none' });
    expectAtInput(
      run(circuit({ ...closed, ckb: 0 }, [sw('M1', 'n', 'in ck out gnd'), dummy])),
      'out',
    );
  });

  it.each([
    ['its capacitor in the parent sheet', [], ['s1'], [hold()]],
    ['another block', [], ['s1', 's2'], [hold('x', 'C1'), hold()]],
    [
      'a switch of the parent sheet',
      [sw('M9', 'n', 'x ck out gnd')],
      ['s1'],
      [hold('x', 'C1'), hold()],
    ],
  ] as const)('are at the input behind a switch in a block with %s', (_, own, names, elements) => {
    const block = circuit({}, [sw('M1', 'n', 'a ck b gnd')], {
      ports: ['a', 'ck', 'b'],
      elements: [],
    });
    const last = own.length || names.length > 1 ? 'x' : 'out';
    const blocks = names.map((name, i) => ({
      ...{ name, ref: 'switch' },
      ports: i ? { a: 'x', ck: 'ck', b: 'out' } : { a: 'in', ck: 'ck', b: last },
    }));
    const sheets = [{ name: 'switch', sheet: { ...block, title: 'switch' } }];
    const res = run(circuit(closed, own, { blocks, sheets, elements }));
    expectAtInput(res, last, 'out');
    expect(pointOf(res, 's1.M1')).toMatchObject({ vds: 0, id: 0 });
  });

  it('are not at the input where the gate of the switch has no voltage', () => {
    const res = run(circuit({ in: 0.6 }, [sw('M1', 'n', 'in ck out gnd')]));
    expect(verdictOf(res)).toBe('undetermined');
    expect(reasonOf(res)).toContain('Only one terminal names node ck.');
  });
});

describe('a switch sized by its on-resistance', () => {
  const closed = { in: 0.6, ck: VDD };
  const RO = 500;
  const open = { W: undefined, ro: RO };
  const load = (value: number) => ({
    ...{ name: 'I1', kind: 'I' as const, value },
    between: ['out', 'gnd'] as [string, string],
  });
  const loaded = (value: number) => ({ elements: value ? [hold(), load(value)] : [hold()] });
  const NONE_TO_1UA = [0, 1e-12, 1e-9, 3e-9, 1e-8, 1e-6];
  /** The W at which a quantity of the n-channel table has a value, where the switch has no voltage across it. */
  const widthFor = (quantity: 'gds' | 'cgg', value: number, vgs = VDD - 0.6): number => {
    const table = ekvTable();
    const at = { l: SIZE.L, vds: 0, vsb: 0.6, vgs };
    return (value * table.meta.W!) / lookup(table, at, [quantity]).values[quantity];
  };
  const expectNear = (value: number, wanted: number, within = 2e-3): void =>
    expect(Math.abs(value / wanted - 1)).toBeLessThan(within);

  it.each(NONE_TO_1UA)('gets the W of its table with a load of %s A', (current) => {
    for (const typed of [{ ro: RO }, { gds: 1 / RO }]) {
      const one = sw('M1', 'n', 'in ck out gnd', { W: undefined, ...typed });
      const res = run(circuit(closed, [one], loaded(current)));
      expect(verdictOf(res)).toBe('compliant');
      const { W, id, ro } = pointOf(res, 'M1');
      expectNear(W, widthFor('gds', 1 / RO));
      expectNear(ro, RO, 1e-6);
      expect(id).toBeCloseTo(current, 14);
      expect(V(res, 'out')).toBeCloseTo(0.6 - current * RO, 5);
    }
  });

  it.each(DRAWN)('gets it as it is drawn: %s-channel, %s', (type, nodes, ck) => {
    const { W, id } = pointOf(run(tracking(type, nodes, ck, open)), 'M1');
    expect(id).toBe(0);
    expectNear(W, widthFor('gds', 1 / RO), 1e-6);
  });

  it.each([0, 1e-12, 1e-9])('gets it in a transmission gate with a load of %s A', (current) => {
    const gate = (typed: object, other: object): SheetResult =>
      run(
        circuit(
          { in: 0.9, ck: VDD, ckb: 0, vdd: VDD },
          [sw('M1', 'n', 'in ck out gnd', typed), sw('M2', 'p', 'out ckb in vdd', other)],
          loaded(current),
        ),
      );
    const both = gate(open, open);
    expect(verdictOf(both)).toBe('compliant');
    for (const name of ['M1', 'M2']) expectNear(pointOf(both, name).ro, RO, 1e-6);
    const tied = gate(open, { W: '3*M1.W' });
    expectNear(pointOf(tied, 'M1').W, pointOf(both, 'M1').W);
    expectNear(pointOf(tied, 'M2').W, 3 * pointOf(tied, 'M1').W, 1e-9);
  });

  it('has a verdict in two transmission gates in series that carry a current', () => {
    const gate = (n: string, p: string, from: string, to: string): FileTransistor[] => [
      sw(n, 'n', `${from} ck ${to} gnd`, open),
      sw(p, 'p', `${to} ckb ${from} vdd`, { W: `3*${n}.W` }),
    ];
    const res = run(
      circuit(
        { in: 0.9, ck: VDD, ckb: 0, vdd: VDD },
        [...gate('M1', 'M2', 'in', 'x'), ...gate('M3', 'M4', 'x', 'out')],
        loaded(1e-6),
      ),
    );
    expect(verdictOf(res)).toBe('undetermined');
    expect(reasonOf(res)[0]).toContain('V(x)');
  });

  it.each(NONE_TO_1UA)('gets it in series with another one, with a load of %s A', (current) => {
    const both = [
      sw('M1', 'n', 'in ck x gnd', open),
      sw('M2', 'n', 'x ck out gnd', { W: undefined, ro: 2 * RO }),
    ];
    const res = run(circuit(closed, both, loaded(current)));
    expect(verdictOf(res)).toBe('compliant');
    expectNear(pointOf(res, 'M1').W, widthFor('gds', 1 / RO));
    expectNear(pointOf(res, 'M2').W, widthFor('gds', 0.5 / RO), 4e-3);
    expect(V(res, 'out')).toBeCloseTo(0.6 - 3 * RO * current, 4);
  });

  it.each([0, 1e-9])('can have a gate capacitance in its place with a load of %s A', (current) => {
    const one = sw('M1', 'n', 'in ck out gnd', { W: undefined, cgg: 4e-15 });
    const res = run(circuit(closed, [one], loaded(current)));
    expect(verdictOf(res)).toBe('compliant');
    expectNear(pointOf(res, 'M1').W, widthFor('cgg', 4e-15));
  });

  it.each([0, 1e-9])(
    'gives the voltage of its gate with a typed W and a load of %s A',
    (current) => {
      const vgs = 0.9;
      const W = widthFor('gds', 1 / RO, vgs);
      for (const typed of [
        { W, ro: RO },
        { ro: RO, cgg: (4e-15 * W) / widthFor('cgg', 4e-15, vgs) },
      ]) {
        const one = sw('M1', 'n', 'in ck out gnd', { W: undefined, ...typed });
        const file = circuit(closed, [one], loaded(current));
        const res = run({ ...file, imposed: { in: 0.6, ck: 'find' } });
        expect(verdictOf(res)).toBe('compliant');
        expect(V(res, 'ck')).toBeCloseTo(0.6 + vgs, 4);
        expectNear(pointOf(res, 'M1').W, W);
      }
    },
  );

  it.each([
    ['n', 0],
    ['p', 0],
    ['n', 1e-9],
  ] as const)('gives its length with a typed C_gg: %s-channel, %s A', (type, current) => {
    const at = type === 'n' ? closed : { in: 1.2, ck: 0, vdd: VDD };
    const nodes = type === 'n' ? 'in ck out gnd' : 'out ck in vdd';
    const sized = (L: number | 'find', cgg?: number): SheetResult => {
      const one = sw('M1', type, nodes, { ...open, L: 'L1', ...(cgg ? { cgg } : {}) });
      const params = [{ name: 'L1', owner: 'choice', unit: 'm', value: L }];
      return run(circuit(at, [one], { params, ...loaded(current) }));
    };
    const typed = sized(SIZE.L);
    const { cgg, W } = pointOf(typed, 'M1');
    const found = sized('find', cgg);
    expect(verdictOf(found)).toBe('compliant');
    expect(found.values.L1).toBe(SIZE.L);
    expectNear(pointOf(found, 'M1').W, W, 1e-6);
    // No stored length gives a C_gg that is 1 % larger.
    expect(verdictOf(sized('find', 1.01 * cgg))).toBe('undetermined');
  });

  it.each([
    ['gm', 1e-4],
    ['gmb', 1e-5],
    ['gm_id', 5],
  ])('has no W from its %s without a current', (quantity, value) => {
    const res = run(tracking('n', 'in ck out gnd', VDD, { W: undefined, [quantity]: value }));
    expect(verdictOf(res)).toBe('undetermined');
    const name = quantity === 'gm_id' ? 'gm/ID' : quantity;
    expect(reasonOf(res)).toEqual([`M1 carries no current, so ${name} can't set W.`, 'Type W.']);
  });

  it('has no operating point where only a W of more than 1 m fits', () => {
    const res = run(
      circuit({ g: 0, vdd: VDD }, [sw('M1', 'n', 'out g gnd gnd', { W: undefined, gds: 0.1 })], {
        elements: [{ ...load(1e-3), between: ['vdd', 'out'] }],
      }),
    );
    expect(verdictOf(res)).toBe('no-operating-point');
  });

  describe('has each number of the same switch with its W typed', () => {
    const noise = [
      { name: 'atGate', expr: 'M1.vnth_m' },
      { name: 'channel', expr: 'M1.sth' },
      { name: 'resistor', expr: 'sqrt(4*k*T*M1.ro)' },
    ];
    /** Expects the numbers of a circuit with the on-resistance typed to be those with the W that it gives. */
    const expectSame = (file: (typed: object) => FileSheet, path: string): SheetResult => {
      const by = run(file({ ro: RO }));
      const { W } = pointOf(by, path);
      const typed = run(file({ W }));
      expect(verdictOf(by)).toBe(verdictOf(typed));
      expect(pointOf(by, path).ro).toBeCloseTo(RO, 6);
      const sizes = ['W', 'ro'].map((q) => `${path.replaceAll('.', '__')}__${q}`);
      const pairs = [by, typed].map((res) => ({ ...res.values, ...pointOf(res, path) }));
      const names = Object.keys({ ...pairs[0], ...pairs[1] }).filter((x) => !sizes.includes(x));
      expect(names.length).toBeGreaterThan(20);
      // A load of 1 nA leaves so little voltage across the switch that the last digits of it count.
      for (const [one, other] of names.map((x) => pairs.map((of) => of[x])))
        if (one || other) expectNear(one, other, 5e-3);
      return by;
    };

    it.each([0, 1e-9, 1e-6])('and its noise, with a load of %s A', (current) => {
      const res = expectSame(
        (typed) =>
          ({
            ...circuit(closed, [sw('M1', 'n', 'in ck out gnd', { W: undefined, ...typed })]),
            ...loaded(current),
            equations: noise,
          }) as FileSheet,
        'M1',
      );
      // No current gives no gm, so nothing refers the noise of the channel to the gate.
      expect(res.values.atGate === undefined).toBe(current === 0);
      expectNear(res.values.resistor, Math.sqrt(4 * 1.380649e-23 * 300.15 * RO), 1e-3);
      expect(res.values.channel).toBeGreaterThan(0);
    });

    it.each([0, 1e-9, 1e-6])('in blocks, with a load of %s A', (current) => {
      const one = {
        ...circuit({}, [sw('M1', 'n', 'a ck b gnd', { W: undefined })], { elements: [] }),
        ...{ title: 'switch', ports: ['a', 'ck', 'b'] },
      };
      const at = (name: string, a: string, b: string, ref = 'switch', params: object = {}) => ({
        ...{ name, ref, params },
        ports: { a, ck: 'ck', b },
      });
      const pair = {
        ...circuit({}, [], { elements: [] }),
        ...{ title: 'pair', ports: ['a', 'ck', 'b'] },
        blocks: [at('s1', 'a', 'x'), at('s2', 'x', 'b')],
        sheets: [{ name: 'switch', sheet: one }],
      };
      const typedAt = (path: string, typed: object) =>
        Object.fromEntries(Object.entries(typed).map(([q, value]) => [`${path}.${q}`, value]));
      const top = (block: object, name: string, sheet: object): FileSheet =>
        circuit(closed, [], {
          ...loaded(current),
          blocks: [block],
          sheets: [{ name, sheet }],
        });
      expectSame(
        (typed) => top(at('s', 'in', 'out', 'switch', typedAt('M1', typed)), 'switch', one),
        's.M1',
      );
      expectSame(
        (typed) =>
          top(
            at('s', 'in', 'out', 'pair', { ...typedAt('s1.M1', typed), 's2.M1.W': 2e-6 }),
            'pair',
            pair,
          ),
        's.s1.M1',
      );
    });
  });
});

describe('a closed switch at a node that no voltage fits', () => {
  // The gates of the pair are too low for the current of the tail.
  const low = ota({ imposed: { vdd: VDD, inp: 0.5, inn: 0.5, vb: 'find' } });

  it.each(['tail vdd held gnd', 'held vdd tail gnd'])('leaves the proof as it is: %s', (nodes) => {
    const alone = run(low);
    expect(verdictOf(alone)).toBe('no-operating-point');
    const res = run({
      ...low,
      transistors: [...low.transistors!, sw('S1', 'n', nodes)],
      elements: [hold('held')],
    });
    expect(verdictOf(res)).toBe('no-operating-point');
    expect(reasonOf(res)).toEqual(reasonOf(alone));
  });
});

describe('a switch from a netlist', () => {
  const outside = `track and hold
Vin in 0 0.6
Vck ck 0 1.8
M1 in ck out 0 nmos W=1u L=0.18u
CH out 0 1p
.model nmos nmos
.end
`;
  /** The circuit of a netlist, where the designer types the width of the transistor and says that it is a switch. */
  const fromNetlist = (text: string): SheetResult => {
    const { sheet, design } = sheetFromNetlist(text).pair!;
    const transistors = sheet.transistors!.map((t) => ({ ...t, region: 'triode' }));
    const [{ name }] = transistors;
    const values = { ...design.values, [`${name}.W`]: SIZE.W };
    const typed = { ...design, values, Wf: ekvTable().meta.W };
    return calculated(linesOfFile({ ...sheet, transistors } as FileSheet, typed), typical());
  };

  it('is calculated alike from the app and from outside', () => {
    const file = tracking('n', 'in ck out gnd', VDD);
    const lines = linesOfFile(file);
    const drawn = run(file);
    const own = `${spiceText(sizedNetlist(lines, drawn))}.model nmos nmos\n`;
    for (const text of [outside, own]) {
      const res = fromNetlist(text);
      expect(verdictOf(res)).toBe('compliant');
      expect(V(res, 'out')).toBe(0.6);
      expect(res.transistors![0].values).toEqual(pointOf(drawn, 'M1'));
    }
  });
});

describe('a transistor that lacks a load', () => {
  const alone = { ...sw('M1', 'n', 'out g gnd gnd'), region: 'saturation' } as FileTransistor;

  it('fails the check of its region, and the result asks for the load', () => {
    const res = run(circuit({ g: 0.6 }, [alone]));
    expect(verdictOf(res)).toBe('non-compliant');
    expect(reasonOf(res)).toEqual([
      'M1 carries no current.',
      'Connect a load to V(out), or set the region of M1 to triode.',
    ]);
  });

  it('says this too where its gate is below its table', () => {
    const res = run(circuit({ g: 0.2, in: 0.6 }, [{ ...alone, s: 'in' } as FileTransistor]));
    expect(reasonOf(res)[0]).toBe('M1 carries no current.');
  });
});

describe('a gate behind resistors', () => {
  /** The nodes that no direct current reaches, beside a transistor with a load. */
  const idleNodes = (...parts: ReturnType<typeof between | typeof source>[]): string[] => {
    const file = circuit({ vdd: VDD }, [sw('M1', 'n', 'd g gnd gnd', { region: 'none' })], {
      elements: [between('R', 'RL', 'vdd', 'd', 1e4), ...parts],
    });
    const flat = flatCircuit(treeOf(linesOfFile(file)).levels.values());
    return [...nodeRules(flat, () => 1)]
      .flatMap(([w, { rule }]) => (rule === 'idle' ? [w] : []))
      .sort();
  };
  const R = (a: string, b: string) => between('R', `R${a}${b}`, a, b, 1e5);
  const source = (a: string, b: string) => ({
    ...{ name: 'I1', kind: 'I', value: 1e-6 },
    between: [a, b],
  });

  it('has no current where they join it to the circuit at one node', () => {
    expect(idleNodes(R('g', 'd'))).toEqual(['g']);
    expect(idleNodes(R('g', 'd'), R('d', 'g'))).toEqual(['g']);
    expect(idleNodes(R('g', 'x'), R('x', 'd'))).toEqual(['g', 'x']);
    // A current runs from the drain to ground past x, and none runs from x to the gate.
    expect(idleNodes(R('g', 'x'), R('x', 'd'), R('x', 'gnd'))).toEqual(['g']);
  });

  it('has a current where they join it to two nodes, or where a source is on it', () => {
    expect(idleNodes(R('g', 'd'), R('g', 'gnd'))).toEqual([]);
    expect(idleNodes(R('g', 'd'), source('g', 'gnd'))).toEqual([]);
  });
});

describe('a switch that is off', () => {
  /** A switch to ground at the end of a resistor from the input. */
  const filter = (W: number, over: Record<string, number> = {}, source = 'gnd') =>
    circuit({ in: 0.9, ck: 0, ...over }, [sw('M1', 'n', `out ck ${source} gnd`, { W })], {
      elements: [between('R', 'RF', 'in', 'out', 1e7), hold()],
    });

  it.each([
    [1e-6, 0],
    [1e-5, 0],
    [1e-6, 0.1],
    [1e-5, 0.1],
  ])(
    'leaves the voltage of the capacitor to the designer: %d m wide, input at %d V',
    (W, input) => {
      const file = (typed: Record<string, number>): FileSheet =>
        circuit({ in: input, ck: 0, ...typed }, [sw('M1', 'n', 'out ck in gnd', { W })]);
      const open = run(file({}), hot());
      expect(verdictOf(open)).toBe('undetermined');
      const [said, asked] = reasonOf(open).slice(1);
      expect(said).toMatch(
        input
          ? 'M1 is off, so V(out) holds its charge.'
          : /^M1 is off \(.*Ω\), so V\(out\) holds its charge\.$/,
      );
      expect(asked).toBe('Type its voltage.');
      const held = run(file({ out: 0.4 }), hot());
      expect(verdictOf(held)).toBe('compliant');
      expect(transistorAt(held, 'M1').sizing!.off).toBeDefined();
      expect(transistorAt(held, 'M1').checks.map((c) => c.id)).not.toContain('region');
    },
  );

  it('tells the on-resistance at each gate voltage', () => {
    const said = [0, 0.05, 0.1].map(
      (ck) => reasonOf(run(circuit({ in: 0, ck }, [sw('M1', 'n', 'out ck in gnd')])))[1],
    );
    expect(new Set(said).size).toBe(3);
  });

  it('keeps the current that its table gives', () => {
    const res = run(filter(1e-5), hot());
    expect(verdictOf(res)).toBe('compliant');
    const { id, vds } = pointOf(res, 'M1');
    expect(id).toBeGreaterThan(1e-11);
    expect((0.9 - V(res, 'out')) / (1e7 * id)).toBeCloseTo(1, 6);
    expect(vds).toBe(V(res, 'out'));
    expect(res.warnings.map((w) => w.rule)).not.toContain('sheet-leakage');
  });

  it('counts as open below its table, and the result names the node that its leakage moves', () => {
    const res = run(filter(1e-5, { ref: 0.05 }, 'ref'), hot());
    expect(verdictOf(res)).toBe('compliant');
    expect(V(res, 'out')).toBe(0.9);
    const said = res.warnings.filter((w) => w.rule === 'sheet-leakage');
    expect(said).toMatchObject([{ location: 'M1', symbol: 'V(out)' }]);
    expect(said[0].message).toMatch(
      /^M1 is off with V_GS below its table, so its leakage is left out\. It is at most .*A from drain to source and can move V\(out\) by up to .*V\. The current into the body is not included\. Load a table with V_GS down to −\d+\s?mV\.$/,
    );
    // A smaller one at a typical temperature leaks too little to matter.
    const small = run(filter(1e-6, { ref: 0.05 }, 'ref'));
    expect(small.warnings.map((w) => w.rule)).not.toContain('sheet-leakage');
  });

  it('is no open circuit where only the leakage of another switch keeps it off', () => {
    // The leakage of M2 lifts the output, and M1 is then off below its table. Without this leakage, M1 conducts.
    const both = [
      sw('M1', 'n', 'vdd g out gnd', { W: 1e-5 }),
      sw('M2', 'n', 'vdd ck out gnd', { W: 1e-4 }),
    ];
    const elements = [between('R', 'RL', 'out', 'gnd', 1e8), hold()];
    const res = run(circuit({ vdd: VDD, g: 0.5, ck: 0 }, both, { elements }), hot());
    expect(V(res, 'out')).toBeGreaterThan(0.4);
    expect((pointOf(res, 'M1').id * 1e8) / V(res, 'out')).toBeCloseTo(1, 6);
  });

  it('has its leakage named where its gate is just at the end of its table without it', () => {
    const res = run(
      circuit({ vdd: VDD, ck: 0 }, [sw('M1', 'n', 'vdd ck out gnd', { W: 1e-5 })], {
        elements: [between('R', 'RL', 'out', 'gnd', 1e8), hold()],
      }),
      hot(),
    );
    expect(V(res, 'out')).toBe(0);
    expect(pointOf(res, 'M1').id).toBeUndefined();
    const said = res.warnings.filter((w) => w.rule === 'sheet-leakage');
    expect(said).toMatchObject([{ location: 'M1', symbol: 'V(out)' }]);
  });

  it('has its leakage named together with that of the others on its node', () => {
    const count = 16;
    const refs = Array.from({ length: count }, (_, i) => `ref${i}`);
    const leaking = (of: number, tables = hot()) =>
      run(
        circuit(
          { in: 0.9, ck: 0, ...Object.fromEntries(refs.slice(0, of).map((ref) => [ref, 0.05])) },
          refs.slice(0, of).map((ref, i) => sw(`M${i + 1}`, 'n', `out ck ${ref} gnd`)),
          { elements: [between('R', 'RF', 'in', 'out', 1e5), hold()] },
        ),
        tables,
      ).warnings.filter((w) => w.rule === 'sheet-leakage');
    // Each one alone moves the output by less than 1 mV.
    expect(leaking(1)).toEqual([]);
    const said = leaking(count);
    expect(said).toMatchObject([{ location: 'M1', symbol: 'V(out)' }]);
    expect(said[0].message).toMatch(
      /^M1, M2, M3 and 13 more are off with V_GS below their tables, so their leakage is left out\. Together, it is at most .*A from drain to source and can move V\(out\) by up to .*V\. .* Load tables with V_GS down to −50\s?mV\.$/,
    );
  });

  it('has its leakage named with the change that it makes in the whole circuit', () => {
    // M2 holds the output close to the supply, and the leakage takes it to saturation.
    const held = (open: FileTransistor[], elements: object[]) =>
      run(
        circuit(
          { vb: 1.4, off: -0.1, vdd: VDD },
          [...open, sw('M2', 'p', 'out vb vdd vdd', { L: 1e-6, region: 'none' })],
          { elements: [between('R', 'RL', 'out', 'gnd', 1e8), ...elements, hold()] },
        ),
        hot(),
      );
    const res = held([sw('M1', 'n', 'out off gnd gnd', { W: 7e-5 })], []);
    const leakage = transistorAt(res, 'M1').sizing!.off!.leakage!;
    const source = { name: 'I1', kind: 'I', between: ['out', 'gnd'], value: leakage };
    const [said] = res.warnings.filter((w) => w.rule === 'sheet-leakage');
    const change = Number(/up to ([\d.]+)\sV\./.exec(said.message)![1]);
    // The leakage falls with the output, so a source of the same current moves it further.
    expect(change).toBeLessThan(V(res, 'out') - V(held([], [source]), 'out'));
    expect(change).toBeGreaterThan((2 * leakage) / pointOf(res, 'M2').gds);
  });

  it.each([
    ['n', 'gnd', 0],
    ['p', 'vdd', VDD],
  ] as const)(
    'limits its node on no side, however it is drawn: %s-channel to %s',
    (type, rail, ck) => {
      const elements = [
        between('R', 'R1', 'vdd', 'out', 1e4),
        between('R', 'R2', 'out', 'gnd', 1e4),
      ];
      for (const nodes of [`${rail} ck out ${rail}`, `out ck ${rail} ${rail}`]) {
        const res = run(circuit({ vdd: VDD, ck }, [sw('M1', type, nodes)], { elements }));
        expect(verdictOf(res)).toBe('compliant');
        expect(V(res, 'out')).toBeCloseTo(VDD / 2, 5);
        expect(res.warnings.map((w) => w.rule)).not.toContain('sheet-nodes');
      }
    },
  );

  it.each([
    [0.4, 0.8],
    [0.8, 0.4],
    [0.5, 0.5],
  ])('leaves the output of a multiplexer at %d V beside %d V', (closed, open) => {
    for (const first of ['a on out gnd', 'out on a gnd'])
      for (const second of ['b off out gnd', 'out off b gnd']) {
        const res = run(
          circuit({ a: closed, b: open, on: VDD, off: 0 }, [
            sw('M1', 'n', first),
            sw('M2', 'n', second),
          ]),
        );
        expect(verdictOf(res), `${first}, ${second}`).toBe('compliant');
        expect(V(res, 'out')).toBe(closed);
        expect(pointOf(res, 'M1').id).toBe(0);
      }
  });

  it('has a result where the range of a node is a single voltage', () => {
    // Both transistors are drawn against the current that the sources make.
    const res = run(
      circuit(
        { in: 0.6, on: VDD, off: 0, vdd: VDD },
        [sw('M1', 'n', 'b on a gnd'), sw('M2', 'p', 'b off gnd vdd')],
        { elements: [between('R', 'R1', 'in', 'a', 1e4)] },
      ),
    );
    expect(verdictOf(res)).toBe('undetermined');
  });

  it('is told apart from one whose gate is only low', () => {
    // It still conducts, so the voltage of the output follows the input.
    const res = run(circuit({ in: 0, ck: 0.35 }, [sw('M1', 'n', 'out ck in gnd')]), hot());
    expect(verdictOf(res)).toBe('compliant');
    expect(V(res, 'out')).toBe(0);
  });

  it('is not shown by a table that starts where the switch still conducts', () => {
    const late = generateEkvDevice({
      ...{ lengths: [1.8e-7, 1e-6], vsb: { min: 0, max: 1, step: 0.1 } },
      vgs: { min: 0.6, max: VDD, step: 0.02 },
    });
    const file = circuit({ in: 0.1, ck: 0.6 }, [sw('M1', 'n', 'out ck in gnd')]);
    const res = run(file, { n: late, p: late });
    expect(transistorAt(res, 'M1').sizing?.off).toBeUndefined();
    expect(reasonOf(res)[0].replaceAll('\u00a0', ' ')).toBe(
      'V_GS of M1 500 mV / 600 mV, the start of its table.',
    );
  });

  it('is no part of the circuit beside a switch that conducts', () => {
    const track = (ckr: number, tables: Tables) =>
      run(
        circuit({ in: 0.6, ck: VDD, ckr }, [
          sw('M1', 'n', 'in ck out gnd'),
          sw('M2', 'n', 'out ckr gnd gnd'),
        ]),
        tables,
      );
    for (const tables of [typical(), hot()]) {
      const res = track(0, tables);
      expect(verdictOf(res)).toBe('compliant');
      expect(V(res, 'out')).toBeCloseTo(0.6, 4);
      expect(pointOf(res, 'M1').id / pointOf(res, 'M2').id).toBeCloseTo(1, 6);
    }
  });

  it.each([0, 0.2, 0.4, 0.6])(
    'holds its charge behind both switches, with the input at %d V',
    (input) => {
      const both = (typed: Record<string, number>): FileSheet =>
        circuit({ in: input, ck: 0, ...typed }, [
          sw('M1', 'n', 'in ck out gnd'),
          sw('M2', 'n', 'out ck gnd gnd'),
        ]);
      for (const tables of [typical(), hot()]) {
        const res = run(both({}), tables);
        expect(verdictOf(res)).toBe('undetermined');
        expect(reasonOf(res)[1]).toMatch(/M1.* and M2.* are off, so V\(out\) holds its charge\.$/);
        expect(verdictOf(run(both({ out: input }), tables))).toBe('compliant');
      }
    },
  );

  it('leaves a node to the closed switch behind it', () => {
    const series = (input: number, out?: number): FileSheet =>
      circuit(
        { in: input, c1: 0, c2: VDD, ...(out === undefined ? {} : { out }) },
        [sw('M1', 'n', 'in c1 m gnd'), sw('M2', 'n', 'm c2 out gnd')],
        { elements: [hold('m', 'C1'), hold()] },
      );
    for (const [input, out] of [
      [0.6, 0.4],
      [0.6, 0.6],
      [0.3, 0.1],
    ]) {
      const res = run(series(input, out));
      expect(verdictOf(res)).toBe('compliant');
      expect(V(res, 'm')).toBe(out);
    }
    expect(reasonOf(run(series(0.6)))[1]).toMatch(
      /^M1 is off.*, so V\((m|out)\) holds its charge\.$/,
    );
  });

  it('is found where only the voltage behind it tells that it is off', () => {
    // The first switch sets the voltage of x, which is the gate of the second one.
    const res = run(
      circuit({ in: 0, ck: VDD }, [sw('M1', 'n', 'x ck in gnd'), sw('M2', 'n', 'in x out gnd')], {
        elements: [hold('x', 'C1'), hold()],
      }),
    );
    expect(verdictOf(res)).toBe('undetermined');
    expect(reasonOf(res)[1]).toMatch(/^M2 is off \(.*\), so V\(out\) holds its charge\.$/);
  });

  it('still carries the current of a bias circuit that runs on very little', () => {
    // The lower transistor of a self-cascode has more than 10,000 times its least on-resistance at 1 nA.
    const wide = { L: 1e-6, W: 1e-5 };
    const file = circuit(
      { vdd: VDD },
      [
        { ...wired('M1', 'n', 'g g m gnd'), ...wide } as FileTransistor,
        { ...wired('M2', 'n', 'm g gnd gnd'), ...wide, region: 'triode' } as FileTransistor,
      ],
      { elements: [{ name: 'I1', kind: 'I', value: 1e-10, between: ['vdd', 'g'] }] },
    );
    const res = run(file);
    expect(verdictOf(res)).toBe('compliant');
    expect(transistorAt(res, 'M2').sizing!.off).toBeDefined();
    expect(pointOf(res, 'M2').id / 1e-10).toBeCloseTo(1, 9);
    expect(V(res, 'm')).toBeGreaterThan(0.01);
  });

  it('is no transistor that states its current', () => {
    const file = circuit(
      { vdd: VDD, g: 0.2 },
      [sw('M1', 'n', 'out g gnd gnd', { W: undefined, id: 1e-11 })],
      { elements: [between('R', 'RL', 'vdd', 'out', 1e6)] },
    );
    expect(transistorAt(run(file), 'M1').sizing?.off).toBeUndefined();
  });
});

describe('random networks of closed switches, resistors and capacitors', () => {
  const NODES = ['a', 'b', 'c', 'd', 'e', 'f'];
  const SOURCES: Readonly<Record<string, number>> = { in: 0.6, gnd: 0 };
  /** Each part with its two nodes and its conductance [S]. */
  interface Part {
    readonly name: string;
    readonly between: readonly [string, string];
    readonly G: number;
  }

  function network(seed: number): { file: FileSheet; parts: readonly Part[] } {
    const next = numbersFrom(seed);
    const pick = (of: readonly string[]): string => of[Math.floor(next() * of.length)];
    const all = [...NODES, 'in', ...(next() < 0.4 ? ['gnd'] : [])];
    const parts = Array.from({ length: 4 + Math.floor(5 * next()) }, (_, i): Part => {
      const from = pick(all);
      const to = pick(all.filter((w) => w !== from));
      return {
        name: `${next() < 0.6 ? 'M' : 'R'}${i}`,
        between: [from, to],
        G: 1e-4 * (1 + 9 * next()),
      };
    });
    const isSwitch = ({ name }: Part): boolean => name.startsWith('M');
    // A node with one part alone would be a mistake, because something is missing there.
    const holds = (w: string): boolean => {
      const on = parts.filter(({ between: ends }) => ends.includes(w)).length;
      return on === 1 || (on > 1 && next() < 0.4);
    };
    const file = circuit(
      { in: SOURCES.in, ck: VDD },
      parts.filter(isSwitch).map(({ name, between: [d, s] }) => sw(name, 'n', `${d} ck ${s} gnd`)),
      {
        elements: [
          ...parts
            .filter((part) => !isSwitch(part))
            .map(({ name, between: [a, b], G }) => between('R', name, a, b, 1 / G)),
          ...NODES.filter(holds).map((w) => hold(w, `C${w}`)),
        ],
      },
    );
    return { file, parts };
  }

  /** The voltage of each node by nodal analysis. A very small conductance to ground holds the nodes that no source
   *  reaches. */
  function solved(parts: readonly Part[]): (w: string) => number {
    const rows = NODES.map((w, i) => {
      const row = Array<number>(NODES.length + 1).fill(0);
      row[i] = 1e-12;
      for (const { between: ends, G } of parts) {
        if (!ends.includes(w)) continue;
        const other = ends[0] === w ? ends[1] : ends[0];
        row[i] += G;
        if (other in SOURCES) row[NODES.length] += G * SOURCES[other];
        else row[NODES.indexOf(other)] -= G;
      }
      return row;
    });
    rows.forEach((row, i) => {
      for (const other of rows)
        if (other !== row) {
          const by = other[i] / row[i];
          row.forEach((x, k) => (other[k] -= by * x));
        }
    });
    return (w) =>
      SOURCES[w] ?? rows[NODES.indexOf(w)][NODES.length] / rows[NODES.indexOf(w)][NODES.indexOf(w)];
  }

  it('have no current in exactly the parts that are found to have none', () => {
    let resting = 0;
    let conducting = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const { file, parts } = network(seed);
      const { devices, elements } = flatCircuit(treeOf(linesOfFile(file)).levels.values());
      const isIdle = new Map([
        ...devices.map((d) => [d.name, d.idle] as const),
        ...elements.map((e) => [e.element.name, e.idle] as const),
      ]);
      const at = solved(parts);
      for (const {
        name,
        between: [a, b],
        G,
      } of parts) {
        const hasNone = Math.abs(G * (at(a) - at(b))) < 1e-10;
        expect(isIdle.get(name), `${name} of network ${seed}`).toBe(hasNone);
        if (hasNone) resting++;
        else conducting++;
      }
    }
    expect(resting).toBeGreaterThan(500);
    expect(conducting).toBeGreaterThan(200);
  });

  it('have one voltage at both ends of each part without a current', () => {
    let calculated = 0;
    for (let seed = 1; calculated < 12; seed++) {
      const { file, parts } = network(seed);
      const res = run(file);
      if (verdictOf(res) !== 'compliant') continue;
      calculated++;
      const { devices, elements } = flatCircuit(treeOf(linesOfFile(file)).levels.values());
      const idle = [...devices, ...elements.map((e) => ({ ...e, name: e.element.name }))]
        .filter((part) => part.idle)
        .map(({ name }) => name);
      for (const {
        name,
        between: [a, b],
      } of parts)
        if (idle.includes(name)) expect(V(res, a), `${name} of network ${seed}`).toBe(V(res, b));
    }
  });
});
