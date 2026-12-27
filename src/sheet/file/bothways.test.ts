// Transistors that may conduct in both directions. A MOSFET is symmetric, so no number of the circuit may depend on
// which end the sheet draws as the drain. The sheets are calculated on the synthetic device.

import { describe, expect, it, vi } from 'vitest';
import { drainCapacitances, signedMirrorDemo, withColumns } from '../../demo';
import { generateEkvDevice } from '../../demo/ekv';
import { columnOf } from '../../read';
import type { DeviceTable } from '../../types';
import { UNIT_SPACE } from '../../units';
import { Calculation } from '../calculate';
import type { DeviceResolver } from '../circuit';
import {
  describe as textOf,
  findingLines,
  lineText,
  standardProblems,
  verdictReason,
  type Line,
} from '../describe';
import { directionNotes } from '../directionnotes';
import { evaluateSheet } from '../eval';
import { runSheet } from '../index';
import { treeOf } from '../structure';
import { withTurns } from '../turnround';
import type { RangeEndReport, SheetResult, SizingReport } from '../types';
import { apart, ota, sizesOf, wired } from './circuits.fixtures';
import { linesOfFile, numbersFrom } from './file.fixtures';
import { BOTH_WAYS, type FileSheet, type FileTransistor } from './form';
import { readSheet } from './read';

const VDD = 1.8;

/** The n-channel table, with other capacitances at the source than at the drain. */
const n = ((): DeviceTable => {
  const table = generateEkvDevice({
    lengths: [1.8e-7, 1e-6],
    vgs: { min: 0, max: VDD, step: 0.02 },
    vds: { min: 0, max: VDD, step: 0.05 },
    vsb: { min: 0, max: 1, step: 0.1 },
  });
  const cgg = columnOf(table.grid, 'cgg')!;
  const share = (by: number): Float64Array => cgg.map((c) => by * c);
  return withColumns(table, {
    ...Object.fromEntries(drainCapacitances(cgg)),
    ...{ css: share(0.7), cgs: share(-0.6), csg: share(-0.45), cjd: share(0.11), cjs: share(0.13) },
  });
})();
const p = signedMirrorDemo(n);
const resolve: DeviceResolver = Object.assign((id: string) => (id === 'p' ? p : n), {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
});

/** A switch on its nodes from the drain to the body. */
const sw = (name: string, type: 'n' | 'p', nodes: string, over: object = {}): FileTransistor => {
  const usual = { L: 1.8e-7, W: 1e-6, region: 'triode', [BOTH_WAYS]: true };
  const said = Object.entries({ ...usual, ...over }).filter(([, x]) => x !== undefined);
  return { ...wired(name, type, nodes), ...Object.fromEntries(said) } as FileTransistor;
};
const part = (kind: 'R' | 'C' | 'I', name: string, a: string, b: string, value: number) => ({
  ...{ name, kind, value },
  between: [a, b] as [string, string],
});
const HOLD = part('C', 'C1', 'out', 'gnd', 1e-12);
const circuit = (
  imposed: Record<string, unknown>,
  transistors: readonly FileTransistor[],
  over: Partial<Record<keyof FileSheet, unknown>> = {},
): FileSheet =>
  ({
    ...{ formatVersion: 3, title: 'switches' },
    ...{ imposed, transistors, elements: [HOLD] },
    ...over,
  }) as FileSheet;
const run = (file: FileSheet): SheetResult =>
  evaluateSheet(linesOfFile(file), n, resolve, { operatingPoint: true });
/** The same as a designer reads it, with the ends of the operating ranges. */
const read = (file: FileSheet): SheetResult =>
  runSheet(linesOfFile(file), n, resolve, { operatingPoint: true });

type Point = Pick<RangeEndReport, 'verdict' | 'items' | 'nodes'>;
const verdictOf = ({ verdict }: Point) => verdict?.verdict;
const V = (res: Point, node: string): number => res.nodes?.levels[node]?.level ?? NaN;
const plain = (lines: readonly Line[]): string[] =>
  lines.map((l) => lineText(l).replaceAll(UNIT_SPACE, ' '));
const reasonOf = ({ verdict, items }: Point): string[] => plain(verdictReason(verdict!, items));
const sizeOf = (res: SheetResult, name = 'M1'): SizingReport => sizesOf(res).get(name)!;
/** Every number of a transistor. */
const pointOf = (res: SheetResult, name = 'M1'): Readonly<Record<string, number>> =>
  res.blocks!.find((b) => b.name === name)!.point!;
/** The nodes of a transistor with its drain and its source exchanged. */
const turned = (nodes: string): string => {
  const [d, g, s, b] = nodes.split(' ');
  return [s, g, d, b].join(' ');
};

describe('two switches at one capacitor', () => {
  const states = [0, 0.4, 0.6].flatMap((input) =>
    ['gnd', 'ref'].flatMap((other) =>
      [
        [VDD, 0],
        [0, VDD],
        [0, 0],
        [VDD, VDD],
      ].map(([ck1, ck2]) => ({ in: input, other, ck1, ck2 })),
    ),
  );
  it.each(states)(
    'give one voltage and one verdict in every drawing: $in V to $other, clocks at $ck1 V and $ck2 V',
    ({ other, ...imposed }) => {
      const [first, second] = ['in ck1 out gnd', `out ck2 ${other} gnd`];
      const drawn = [first, turned(first)].flatMap((a) =>
        [second, turned(second)].map((b) =>
          run(circuit({ ...imposed, ref: 0.5 }, [sw('M1', 'n', a), sw('M2', 'n', b)])),
        ),
      );
      expect(new Set(drawn.map(verdictOf)).size).toBe(1);
      const [v, ...others] = drawn.map((res) => V(res, 'out'));
      for (const other of others)
        if (Number.isNaN(v)) expect(other).toBeNaN();
        else expect(other).toBeCloseTo(v, 6);
    },
  );
});

/** A pass transistor between a source and a resistor to another source. */
const passing = (type: 'n' | 'p', nodes: string, from: number, to: number, over: object = {}) =>
  circuit(
    { in: from, ck: type === 'n' ? VDD : 0, vdd: VDD, ref: to },
    [sw('M1', type, nodes, over)],
    {
      elements: [HOLD, part('R', 'R1', 'out', 'ref', 1e4)],
    },
  );
/** Each type with the current from the input to the output, and the other way. */
const PASSING = [
  ['n', 'in ck out gnd', 0.6, 0.3],
  ['n', 'in ck out gnd', 0.3, 0.6],
  ['p', 'out ck in vdd', 1.5, 1.2],
  ['p', 'out ck in vdd', 1.2, 1.5],
] as const;
/** The capacitances that belong to one end, with those of the other end. */
const ENDS = { cgd: 'cgs', cdg: 'csg', cdd: 'css', cjd: 'cjs' } as const;

it('two switches give one input for a required output in every drawing', () => {
  const drawn = ['in ck out gnd', 'out ck ref gnd'];
  const inputs = [0, 1, 2, 3].map((k) => {
    const switches = drawn.map((nodes, i) =>
      sw(`M${i + 1}`, 'n', k & (1 << i) ? turned(nodes) : nodes),
    );
    const res = run(
      circuit({ in: 'find', ck: VDD, ref: 0.5 }, switches, {
        ports: ['in'],
        required: { 'V(out)': 0.45 },
      }),
    );
    expect(verdictOf(res)).toBe('compliant');
    expect(V(res, 'out')).toBeCloseTo(0.45, 6);
    return V(res, 'in');
  });
  expect(inputs[0]).toBeLessThan(0.45);
  for (const input of inputs) expect(input).toBeCloseTo(inputs[0], 6);
});

describe('a pass transistor', () => {
  it.each(PASSING)('has one operating point in both drawings: %s, %s, %d V to %d V', (...of) => {
    const [type, nodes, from, to] = of;
    const [a, b] = [nodes, turned(nodes)].map((x) => run(passing(type, x, from, to)));
    expect([a, b].map(verdictOf)).toEqual(['compliant', 'compliant']);
    expect(V(b, 'out')).toBeCloseTo(V(a, 'out'), 7);
    // `against` is the drawing against which the current flows.
    const isAgainst = sizeOf(a).id < 0;
    expect(isAgainst).toBe(from < to);
    const [against, along] = isAgainst ? [a, b] : [b, a];
    const [x, y] = [pointOf(against), pointOf(along)];
    expect(sizeOf(against).channel).toBeDefined();
    expect(sizeOf(along).channel).toBeUndefined();
    for (const name of ['gm', 'gds', 'gmb', 'gm_id', 'vdsat', 'ft', 'cgg', 'W'])
      expect(apart(x[name], y[name]), name).toBeLessThan(1e-5);
    expect(x.gm).toBeGreaterThan(0);
    for (const name of ['id', 'id_w', 'vds'])
      expect(apart(x[name], -y[name]), name).toBeLessThan(1e-5);
    expect(x.vgs).toBeCloseTo(y.vgs - y.vds, 6);
    expect(x.vsb).toBeCloseTo(y.vsb + (type === 'n' ? 1 : -1) * y.vds, 6);
    for (const [drain, source] of Object.entries(ENDS)) {
      expect(apart(x[drain], y[source]), drain).toBeLessThan(1e-5);
      expect(apart(x[source], y[drain]), source).toBeLessThan(1e-5);
    }
    expect(apart(x.gm_cgd, y.gm / Math.abs(y.cgs))).toBeLessThan(1e-5);
    expect(apart(x.cgd_cgg, Math.abs(y.cgs) / y.cgg)).toBeLessThan(1e-5);
  });

  it.each(PASSING)('loads each node alike in both drawings: %s, %s, %d V to %d V', (...of) => {
    const [type, nodes, from, to] = of;
    const equations = [{ name: 'C_out', expr: 'C(out)', unit: 'F' }];
    const [a, b] = [nodes, turned(nodes)].map((x) =>
      run({ ...passing(type, x, from, to), equations } as FileSheet),
    );
    expect(a.values.C_out).toBeGreaterThan(1e-12);
    expect(apart(a.values.C_out, b.values.C_out)).toBeLessThan(1e-9);
  });

  it('gets its width from a current with a sign', () => {
    const file = (nodes: string, id: number) =>
      circuit({ in: 0.4, ck: VDD, out: 0.5 }, [sw('M1', 'n', nodes, { W: undefined, id })]);
    const [drawn, against] = [file('out ck in gnd', 2e-5), file('in ck out gnd', -2e-5)].map(run);
    expect([drawn, against].map(verdictOf)).toEqual(['compliant', 'compliant']);
    expect(sizeOf(against).W).toBeCloseTo(sizeOf(drawn).W, 15);
    // The current can't flow from the lower voltage to the higher one.
    const wrong = run(file('in ck out gnd', 2e-5));
    expect(verdictOf(wrong)).toBe('no-operating-point');
    expect(reasonOf(wrong)).toEqual([
      'M1.id = 20 µA, V(in) = 0.4 V and V(out) = 0.5 V contradict each other, ' +
        'because the current of M1 can only flow from node out to node in.',
      'Change one of them.',
    ]);
  });

  it('can carry no current, which gives equal voltages and no width', () => {
    const file = (nodes: string, over: object) =>
      circuit({ in: 0.4, ck: VDD, out: 'find' }, [sw('M1', 'n', nodes, over)], { elements: [] });
    for (const nodes of ['in ck out gnd', 'out ck in gnd']) {
      const sized = run(file(nodes, { id: 0 }));
      expect(verdictOf(sized)).toBe('compliant');
      expect(V(sized, 'out')).toBeCloseTo(0.4, 6);
    }
    const open = circuit({ in: 0.4, ck: VDD, out: 0.4 }, [
      sw('M1', 'n', 'in ck out gnd', { W: undefined, id: 0 }),
    ]);
    expect(reasonOf(run(open))).toContain('The width of M1 is left to set.');
  });

  it('cannot carry a current from the lower to the higher voltage', () => {
    const typed = (id: number | string): SheetResult => {
      const switches = [
        sw('M1', 'n', 'in ck out gnd', { W: undefined, id }),
        sw('M2', 'n', 'ck ck out gnd', { [BOTH_WAYS]: undefined, region: undefined }),
      ];
      return run(circuit({ in: 0.4, ck: VDD, out: 0.5 }, switches));
    };
    expect(verdictOf(typed(-2e-5))).toBe('compliant');
    expect(verdictOf(typed(2e-5))).toBe('no-operating-point');
    expect(reasonOf(typed(2e-5))).toEqual([
      'M1.id = 20 µA, V(in) = 0.4 V and V(out) = 0.5 V contradict each other, because the current of M1 can only flow from node out to node in.',
      'Change one of them.',
    ]);
    expect(reasonOf(typed('M2.id'))).toEqual([
      'Transistor M1 cannot be sized.',
      'Transistor M1 cannot be sized, because its current is set to flow from in to out, and V(in) is below V(out).',
      'Change the sign of its current.',
    ]);
  });

  it.each([false, true])(
    'is no solution of a pair where both widths would be negative: marked %s',
    (isMarked) => {
      // Two transistors of one width carry 10 µA each. With their common node above both drains, a negative width
      // would balance the currents too.
      const both = {
        W: undefined,
        region: 'none',
        ...(isMarked ? {} : { [BOTH_WAYS]: undefined }),
      };
      const res = run(
        circuit(
          { out: 0.9, mir: 0.787, inp: 1.1, inn: 'V_inn' },
          [
            sw('M1', 'n', 'out inn tail gnd', { ...both, L: 1e-6, gm_id: 16 }),
            sw('M2', 'n', 'mir inp tail gnd', { ...both, L: 1e-6, W: 'M1.W' }),
          ],
          {
            params: [{ name: 'V_inn', owner: 'choice', value: 'find', unit: 'V' }],
            required: { 'M1.id': 1e-5 },
            elements: [part('I', 'I1', 'tail', 'gnd', 2e-5)],
          },
        ),
      );
      expect(verdictOf(res)).toBe('compliant');
      expect(V(res, 'tail')).toBeLessThan(0.787);
      expect(sizeOf(res).W).toBeGreaterThan(0);
    },
  );

  it('says how to type a negative current without its mark', () => {
    const file = circuit({ in: 0.4, ck: VDD, out: 0.5 }, [
      sw('M1', 'n', 'in ck out gnd', { W: undefined, id: -2e-5, [BOTH_WAYS]: false }),
    ]);
    expect(reasonOf(run(file)).at(-1)).toBe(
      'Change the sign of its current, or mark M1 as conducting both ways.',
    );
  });
});

describe('a switch at an empty capacitor', () => {
  it.each(['in ck out gnd', 'out ck in gnd'])('starts in saturation: %s', (nodes) => {
    const at = (region: string) =>
      run(circuit({ in: VDD, ck: VDD, out: 0 }, [sw('M1', 'n', nodes, { region })]));
    expect(verdictOf(at('none'))).toBe('compliant');
    expect(verdictOf(at('triode'))).toBe('non-compliant');
  });
});

describe('the mark', () => {
  const messagesOf = (transistors: readonly FileTransistor[]): string[] =>
    readSheet(circuit({ in: 0.4, ck: VDD, ref: 0.5 }, transistors)).findings.map((f) => f.message);
  const M1 = (over: object) => sw('M1', 'n', 'in ck out gnd', over);
  const second = (over: object) => ({
    ...wired('M2', 'n', 'out ck ref gnd'),
    ...{ placed: 'M1', ...over },
  });
  const refused = (name: string) =>
    `${name} conducts both ways, so it can't be required in saturation.`;

  it('goes with triode or no region, and not with saturation', () => {
    for (const region of ['triode', 'none']) expect(messagesOf([M1({ region })])).toEqual([]);
    for (const region of ['saturation', undefined])
      expect(messagesOf([M1({ region })])).toEqual([refused('M1')]);
  });

  it('belongs to each placement, and the region to the first one', () => {
    const own = { [BOTH_WAYS]: true };
    const one = { [BOTH_WAYS]: undefined };
    expect(messagesOf([M1({}), second(own)] as FileTransistor[])).toEqual([]);
    expect(
      messagesOf([M1({ ...one, region: undefined }), second(own)] as FileTransistor[]),
    ).toEqual([`${refused('M2')} It has the region of M1.`]);
    const lines = linesOfFile(
      circuit({ in: 0.4, ck: VDD, ref: 0.5 }, [M1({}), second({})] as FileTransistor[]),
    );
    expect(lines.transistors.map((t) => t.bothWays)).toEqual([true, undefined]);
  });

  it('has no use where the gate is on the drain or on the source', () => {
    expect(messagesOf([sw('M1', 'n', 'out out in gnd')])).toEqual([
      'The gate of M1 is on its drain, so M1 conducts one way only.',
    ]);
    expect(messagesOf([sw('M1', 'n', 'out in in gnd')])).toEqual([
      'The gate of M1 is on its source, so M1 conducts one way only.',
    ]);
  });

  it.each([
    { gate: 'drain', nodes: 'in in out gnd' },
    { gate: 'source', nodes: 'in out out gnd' },
  ])('is not named as a fix where the gate is on the $gate', ({ nodes }) => {
    const over = { [BOTH_WAYS]: undefined, region: 'none' };
    const file = circuit({ in: 0.3, out: 0.6 }, [sw('M1', 'n', nodes, over)]);
    expect(reasonOf(run(file)).at(-1)).toBe('Swap the drain and the source of M1.');
    const [note] = directionNotes(linesOfFile(file), read(file));
    expect(note).toMatchObject({ device: 'M1', helps: ['swap'] });
    expect(messagesOf([sw('M1', 'n', nodes)])).toHaveLength(1);
  });

  it('is not named as a fix of a negative current that Kirchhoff’s current law gives', () => {
    // The switch M1 takes more from node x than the source brings, so M2 would have to bring the rest from ground.
    const file = circuit(
      { in: 0.3, ck: VDD, vdd: VDD },
      [
        sw('M1', 'n', 'x ck in gnd', { region: 'none' }),
        sw('M2', 'n', 'x x gnd gnd', {
          ...{ [BOTH_WAYS]: undefined, region: undefined },
          W: undefined,
          gm_id: 10,
        }),
      ],
      { elements: [part('I', 'I1', 'vdd', 'x', 1e-6)] },
    );
    const res = read(file);
    const text = reasonOf(res).join(' ');
    expect(text).toMatch(/^Transistor M2 cannot be sized\. .* its drain current is −/);
    expect(text).not.toMatch(/mark|sign/);
    expect(directionNotes(linesOfFile(file), res)).toEqual([]);
  });

  it('gives no verdict on the voltages while it is refused', () => {
    const file = circuit({ in: 0.4, ck: VDD, ref: 0.5 }, [M1({ region: undefined })]);
    const { lines } = readSheet(file);
    const res = evaluateSheet(lines!, n, resolve, { operatingPoint: true });
    expect(verdictOf(res)).toBe('undetermined');
    expect(reasonOf(res)).toContain(refused('M1'));
    expect(V(res, 'out')).toBeNaN();
  });

  it('names the column that a turned current reads, and gives no other column a value', () => {
    // The table holds the capacitances of the drain alone, and a column that the engine has no definition of.
    const half = withColumns(generateEkvDevice({ drainCapacitances: true }), { foo: 1.5 });
    const by = Object.assign(() => half, { byPolarity: () => ['n'] });
    const say = (nodes: string): string[] => {
      const file = circuit({ in: 0.4, ck: VDD, ref: 0.5 }, [sw('M1', 'n', nodes)], {
        elements: [HOLD, part('R', 'R1', 'out', 'ref', 2000)],
        equations: [
          { name: 'share', expr: 'M1.cgd/M1.cgg', unit: '1' },
          { name: 'other', expr: '2*M1.foo', unit: '1' },
        ],
      });
      return reasonOf(evaluateSheet(linesOfFile(file), half, by, { operatingPoint: true }));
    };
    expect(say('out ck in gnd')).toEqual([]);
    expect(say('in ck out gnd')).toEqual([
      'share gives no number.',
      'The table of transistor M1 holds no column for cgs.',
      'Load a table that holds a column for cgs.',
      'other gives no number.',
      'other reads foo of block M1. The current of transistor M1 flows against its drawing, and nothing says if column foo belongs to the drain or to the source.',
      'Swap the drain and the source of transistor M1, or change other.',
    ]);
  });

  it('says which source-body voltage is outside the table, where the body is on one end', () => {
    const at = (imposed: Record<string, number>) =>
      reasonOf(
        run(
          circuit({ in: 0.4, ck: VDD, ...imposed }, [sw('M1', 'n', 'in ck out out')], {
            elements: [HOLD, part('R', 'R1', 'out', 'ref', 1e4)],
          }),
        ),
      );
    const known = at({ out: 0.45, ref: 0.6 });
    expect(known).toEqual(
      expect.arrayContaining([
        'With its current from node out to node in, transistor M1 needs a source-body voltage of −50 mV.',
        'Its table starts at 0 V.',
        'Connect the body of transistor M1 to another node, or load a table of it that reaches −50 mV.',
      ]),
    );
    const searched = at({ ref: 0.6 });
    expect(searched).toEqual(
      expect.arrayContaining([
        'Above 0.4 V, V_SB of transistor M1 is below 0 V, and its table starts there.',
        'Connect the body of transistor M1 to another node, or load a table of it that goes below 0 V.',
      ]),
    );
    for (const line of [...known, ...searched]) expect(standardProblems(line)).toEqual([]);
  });
});

describe('a current that turns round inside an operating range', () => {
  const at = (over: object, value: number, more: Partial<Record<keyof FileSheet, unknown>> = {}) =>
    circuit(
      { in: 'V_in', ck: VDD, ref: 0.5 },
      [
        sw('M1', 'n', 'in ck out gnd', { W: 5e-6, ...over }),
        sw('M2', 'n', 'out ck ref gnd', { W: 2e-6, ...over }),
      ],
      {
        params: [
          { name: 'V_in', owner: 'spec', value, unit: 'V', operatingRange: { min: 0.4, max: 0.7 } },
        ],
        ...more,
      },
    );
  const unmarked = { [BOTH_WAYS]: undefined };

  it('has a design at each end with the mark', () => {
    const { rangeEnds, ...design } = read(at({}, 0.6));
    expect([design, ...rangeEnds!].map(verdictOf)).toEqual(Array(3).fill('compliant'));
    const [low, high] = rangeEnds!.map((e) => V(e, 'out'));
    expect(low).toBeLessThan(0.5);
    expect(high).toBeGreaterThan(0.5);
  });

  it('is named with the value at which it turns', () => {
    const [low, high] = read(at(unmarked, 0.6)).rangeEnds!;
    expect(verdictOf(high)).toBe('compliant');
    expect(verdictOf(low)).toBe('undetermined');
    const [{ cause }] = low.verdict!.failed;
    const turns = { param: 'V_in', unit: 'V', at: expect.closeTo(0.5, 5) };
    expect(cause).toEqual({
      kind: 'turns-round',
      data: [
        { device: 'M1', flows: { from: 'out', to: 'in' }, turns },
        { device: 'M2', flows: { from: 'ref', to: 'out' }, turns },
      ],
    });
    expect(reasonOf(low)).toEqual([
      'The currents of M1 and M2 turn round.',
      'The current of M1 turns round at V_in = 500 mV.',
      'The current of M2 turns round at V_in = 500 mV.',
      'Mark M1 and M2 as conducting both ways.',
    ]);
  });

  it.each(['M1', 'M2'])('is named for the other transistor where %s has the mark', (marked) => {
    const file = at(unmarked, 0.6);
    const transistors = file.transistors!.map((x) =>
      x.name === marked ? { ...x, [BOTH_WAYS]: true } : x,
    );
    const [low] = read({ ...file, transistors } as FileSheet).rangeEnds!;
    const other = marked === 'M1' ? 'M2' : 'M1';
    expect(verdictOf(low)).toBe('undetermined');
    expect(reasonOf(low)).toEqual([
      `The current of ${other} turns round.`,
      `The current of ${other} turns round at V_in = 500 mV.`,
      `Mark ${other} as conducting both ways.`,
    ]);
  });

  it('is named with the two values around it where the sheet has no numbers between them', () => {
    const doc = linesOfFile(at(unmarked, 0.6));
    const { items } = evaluateSheet(linesOfFile(at(unmarked, 0.4)), n, resolve);
    const found = withTurns({
      ...{ tree: treeOf(doc), items: items! },
      ends: [{ param: 'V_in', unit: 'V', design: 0.6, end: 0.4, size: 0.3 }],
      known: [],
      calculate: (marked, value = 0.4) => {
        const res = run(at(marked.length ? {} : unmarked, value));
        return value > 0.45 && value < 0.55 ? { ...res, blocks: [] } : res;
      },
    });
    const failed = found.filter((i) => i.status === 'failed');
    expect(new Set(failed.map((i) => i.cause.kind))).toEqual(new Set(['turns-round']));
    expect(plain(findingLines(textOf(failed[0])))).toEqual([
      'The currents of M1 and M2 turn round.',
      'The current of M1 turns round between V_in = 400 mV and 600 mV.',
      'The current of M2 turns round between V_in = 400 mV and 600 mV.',
      'Mark M1 and M2 as conducting both ways.',
    ]);
  });

  it('is named with both values where several ranges are at an end together', () => {
    const ranges = {
      params: [
        {
          name: 'V_in',
          owner: 'spec',
          value: 0.6,
          unit: 'V',
          operatingRange: { min: 0.4, max: 0.7 },
        },
        {
          name: 'V_ck',
          owner: 'spec',
          value: 1.8,
          unit: 'V',
          operatingRange: { min: 1.7, max: 1.8 },
        },
      ],
      imposed: { in: 'V_in', ck: 'V_ck', ref: 0.5 },
    };
    const ends = read(at(unmarked, 0.6, ranges)).rangeEnds!;
    const low = ends.find((e) => e.set.V_in === 0.4 && e.set.V_ck === 1.7)!;
    expect(reasonOf(low).slice(0, 2)).toEqual([
      'The currents of M1 and M2 turn round.',
      'The current of M1 flows from out to in at V_in = 400 mV, V_ck = 1.7 V.',
    ]);
  });

  it('is looked for only in the run that a designer reads', () => {
    const res = evaluateSheet(linesOfFile(at(unmarked, 0.6)), n, resolve);
    for (const end of res.rangeEnds ?? [])
      expect(end.verdict?.failed.map((f) => f.cause.kind)).not.toContain('turns-round');
  });
});

/** What the row of each transistor says, with what helps and the nodes of the current. */
const notesOf = (file: FileSheet): readonly (readonly [string, string, ...string[]])[] => {
  const doc = linesOfFile(file);
  return directionNotes(doc, read(file)).map(({ device, says, flows, helps }) => {
    const [text] = plain([says]);
    // A note about the body has three sentences, and the standard is for one.
    expect(text.split(/(?<=\.) (?=[A-Z])/).flatMap(standardProblems)).toEqual([]);
    return [`${device} ${flows.from} ${flows.to}`, text, ...helps];
  });
};

describe('the note at a transistor', () => {
  const plainly = { [BOTH_WAYS]: undefined };
  const IN = { in: 0.45, ck: VDD, ref: 0.5 };
  /** A switch in a block, from its port `a` to its port `y`. */
  const inBlock = (over: object = {}) => ({
    sheets: [
      {
        name: 'switch',
        sheet: {
          ...{ formatVersion: 3, title: 'switch', ports: ['a', 'ck', 'y'] },
          transistors: [sw('M1', 'n', 'a ck y gnd', { ...plainly, ...over })],
        },
      },
    ],
    blocks: [{ name: 'sw', ref: 'switch', ports: { a: 'in', ck: 'ck', y: 'out' } }],
  });

  it('says that a current flows against the drawing, which is then to exchange or to mark', () => {
    const says = 'Its current flows from out to in, and the sheet draws it the other way.';
    const known = circuit({ in: 0.45, ck: VDD, out: 0.5 }, [
      sw('M1', 'n', 'in ck out gnd', plainly),
    ]);
    expect(notesOf(known)).toEqual([['M1 out in', says, 'swap', 'mark']]);
    const other = circuit({ in: 1.45, ck: 0, out: 1.4, vdd: VDD }, [
      sw('M1', 'p', 'in ck out vdd', plainly),
    ]);
    expect(notesOf(other)).toEqual([
      ['M1 in out', says.replace('out to in', 'in to out'), 'swap', 'mark'],
    ]);
  });

  it('says it too where the V_DS follows from the gm/ID of another transistor', () => {
    const file = (over: object) =>
      circuit(
        { out: 0.42, ck: VDD, vdd: VDD },
        [
          sw('M1', 'n', 'x ck out gnd', over),
          sw('M2', 'n', 'x x gnd gnd', { ...plainly, region: undefined, W: 5e-5, gm_id: 20 }),
        ],
        {
          params: [
            {
              ...{ name: 'I_b', owner: 'choice', value: 'find', unit: 'A' },
              range: { min: 1e-8, max: 1e-3 },
            },
          ],
          elements: [{ ...part('I', 'I1', 'vdd', 'x', 0), value: 'I_b' }],
        },
      );
    expect(notesOf(file(plainly))).toEqual([
      [
        'M1 out x',
        'Its current flows from out to x, and the sheet draws it the other way.',
        'swap',
        'mark',
      ],
    ]);
    const [first, second, fix] = reasonOf(read(file(plainly))).slice(-3);
    expect(first).toMatch(
      /^V_DS of transistor M1 is −[\d.]+ m?V, so its current flows from node out to node x\.$/,
    );
    expect([second, fix]).toEqual([
      'The sheet draws it the other way.',
      'Swap the drain and the source of M1, or mark it as conducting both ways.',
    ]);
    // One that has to be saturated is no switch, so a voltage is wrong and not its drawing.
    const saturated = file({ ...plainly, region: undefined });
    expect(notesOf(saturated)).toEqual([]);
    expect(reasonOf(read(saturated)).join(' ')).toContain('Change the voltage of node x');
    const marked = read(file({}));
    expect(verdictOf(marked)).toBe('compliant');
    expect(sizeOf(marked).id).toBeLessThan(0);
  });

  it('says where a current turns round inside an operating range', () => {
    const file = circuit(
      { in: 'V_in', ck: VDD, ref: 0.5 },
      [sw('M1', 'n', 'in ck out gnd', plainly), sw('M2', 'n', 'out ck ref gnd', plainly)],
      {
        params: [
          {
            ...{ name: 'V_in', owner: 'spec', value: 0.6, unit: 'V' },
            operatingRange: { min: 0.4, max: 0.7 },
          },
        ],
      },
    );
    const says = 'Its current turns round at V_in = 500 mV.';
    expect(notesOf(file)).toEqual([
      ['M1 out in', says, 'mark'],
      ['M2 ref out', says, 'mark'],
    ]);
    const { transistors, ...rest } = file;
    const block = { ...rest, transistors: [transistors![1]], ...inBlock() } as FileSheet;
    expect(notesOf(block)).toEqual([
      ['M2 ref out', says, 'mark'],
      ['sw.M1 out in', says.replace('Its current', 'The current of sw.M1'), 'mark'],
    ]);
  });

  it('says that the other direction was not tried', () => {
    const says = (from: string, to: string) =>
      `Its current may also flow from ${from} to ${to}, and that was not tried.`;
    // Both currents arrive at the capacitor, so no voltage of it balances them.
    const meeting = (over: object) =>
      notesOf(
        circuit(IN, [
          sw('M1', 'n', 'in ck out gnd', { ...plainly, ...over }),
          sw('M2', 'n', 'ref ck out gnd', { ...plainly, ...over }),
        ]),
      );
    expect(meeting({})).toEqual([
      ['M1 out in', says('out', 'in'), 'mark'],
      ['M2 out ref', says('out', 'ref'), 'mark'],
    ]);
    // A transistor in saturation has one direction, so its nodes are wrong.
    expect(meeting({ region: undefined })).toEqual([]);
  });

  it('is not there where only the typed range of an input ends too low', () => {
    // The current flows as drawn, and V(in) is above the output. The end of its range is not its voltage.
    const row = (min: number, max: number): FileSheet =>
      circuit(
        { in: 'V_in', ck: VDD },
        [sw('M1', 'n', 'in ck m gnd', plainly), sw('M2', 'n', 'm ck out gnd', plainly)],
        {
          params: [
            { name: 'V_in', owner: 'choice', value: 'find', unit: 'V', range: { min, max } },
          ],
          required: { 'V(out)': 0.6 },
          elements: [part('I', 'I1', 'out', 'gnd', 1e-5)],
        },
      );
    const inside = run(row(0.6, 0.7));
    expect(verdictOf(inside)).toBe('compliant');
    expect(V(inside, 'in')).toBeCloseTo(0.61, 3);
    const below = run(row(0.3, 0.5));
    expect(verdictOf(below)).toBe('non-compliant');
    expect(reasonOf(below)[0]).toBe(
      'KCL for the currents of I1 and M1 needs V_in = 0.61 V, but its range ends at 0.5 V.',
    );
    expect(notesOf(row(0.3, 0.5))).toEqual([]);
  });

  it('says that a typed current with a minus sign needs the mark', () => {
    const typed = { ...plainly, W: undefined, id: -1e-5, region: 'none' };
    const file = circuit({ in: 0.5, ck: VDD, out: 0.45 }, [sw('M1', 'n', 'in ck out gnd', typed)]);
    const says = 'Its current flows from out to in, and the sheet draws it the other way.';
    expect(notesOf(file)).toEqual([['M1 out in', says, 'mark']]);
  });

  it('says what a marked transistor needs with its body on one end', () => {
    const says = (needs: string, reaches: string) =>
      `With its current from out to in, M1 needs a V_SB ${needs}. Its table starts at 0 V. ` +
      `Connect the body to another node, or load a table that ${reaches}.`;
    const switches = [sw('M1', 'n', 'in ck out out')];
    expect(notesOf(circuit({ in: 0.45, ck: VDD, out: 0.5 }, switches))).toEqual([
      ['M1 out in', says('of −50 mV', 'reaches −50 mV')],
    ]);
    const elements = [HOLD, part('R', 'R1', 'out', 'ref', 1e4)];
    expect(notesOf(circuit(IN, switches, { elements }))).toEqual([
      ['M1 out in', says('below 0 V', 'goes below 0 V')],
    ]);
  });

  it('has the reason that a transistor has no size, or only says what was not tried', () => {
    const reasons = (file: FileSheet) =>
      directionNotes(linesOfFile(file), read(file)).map(({ device, isReason }) => [
        device,
        !!isReason,
      ]);
    const at = (levels: object, over: object, nodes = 'in ck out gnd') =>
      circuit({ in: 0.45, ck: VDD, ...levels }, [sw('M1', 'n', nodes, over)]);
    const known = { out: 0.5 };
    expect(reasons(at(known, plainly))).toEqual([['M1', true]]);
    expect(reasons(at(known, {}, 'in ck out out'))).toEqual([['M1', true]]);
    const typed = { ...plainly, W: undefined, id: -1e-5, region: 'none' };
    expect(reasons(at(known, typed))).toEqual([['M1', true]]);
    const meeting = ['in ck out gnd', 'ref ck out gnd'].map((x, i) =>
      sw(`M${i + 1}`, 'n', x, plainly),
    );
    expect(reasons(circuit(IN, meeting))).toEqual([
      ['M1', false],
      ['M2', false],
    ]);
  });

  describe('in a chain of three switches', () => {
    /** The switches from `in` over `a` and `b` to `ref`. Those of `flipped` have their drain and source swapped. */
    const chain = (V_in: unknown, flipped: string, marked: string, more: object = {}) =>
      circuit(
        { in: V_in, ck: VDD, ref: 0.5 },
        ['in a', 'a b', 'b ref'].map((ends, i) => {
          const [from, to] = flipped.includes(`${i + 1}`)
            ? ends.split(' ').reverse()
            : ends.split(' ');
          const over = marked.includes(`${i + 1}`) ? {} : plainly;
          return sw(`M${i + 1}`, 'n', `${from} ck ${to} gnd`, { W: 5e-6, ...over });
        }),
        {
          elements: [part('C', 'C1', 'a', 'gnd', 1e-12), part('C', 'C2', 'b', 'gnd', 1e-12)],
          ...more,
        },
      );
    const named = (file: FileSheet): string[] => notesOf(file).map(([at]) => at.split(' ')[0]);

    it.each([
      { marked: '1', names: ['M2', 'M3'] },
      { marked: '2', names: ['M1', 'M3'] },
      { marked: '13', names: ['M2'] },
    ])(
      'names $names where the current is against them and $marked have the mark',
      ({ marked, names }) => {
        expect(named(chain(0.4, '', marked))).toEqual(names);
      },
    );

    it.each(['1', '3', '12', '23'])(
      'names both ends where only M2 has the mark, with %s swapped',
      (flipped) => {
        expect(named(chain(0.4, flipped, '2')).sort()).toEqual(['M1', 'M3']);
      },
    );

    it.each([
      { marked: '13', names: ['M2'] },
      { marked: '23', names: ['M1'] },
    ])('names $names at the end of a range where $marked have the mark', ({ marked, names }) => {
      const V_in = { name: 'V_in', owner: 'spec', value: 0.6, unit: 'V' };
      const params = [{ ...V_in, operatingRange: { min: 0.4, max: 0.7 } }];
      const notes = notesOf(chain('V_in', '', marked, { params }));
      expect(notes.map(([at]) => at.split(' ')[0])).toEqual(names);
      expect(notes[0][1]).toContain('turns round at V_in = 500 mV');
    });

    it('is not searched where the circuit shows a current against its drawing', () => {
      const calculated = vi.spyOn(Calculation.prototype, 'run');
      expect(verdictOf(run(chain(0.4, '', '1')))).toBe('undetermined');
      expect(calculated.mock.calls.length).toBeLessThan(10);
      calculated.mockRestore();
    });
  });

  it('says nothing where each current flows as drawn, or has the mark', () => {
    const at = (over: object) =>
      circuit({ ...IN, in: 0.6 }, [
        sw('M1', 'n', 'in ck out gnd', over),
        sw('M2', 'n', 'out ck ref gnd', over),
      ]);
    expect(notesOf(at(plainly))).toEqual([]);
    expect(notesOf({ ...at({}), imposed: IN })).toEqual([]);
  });
});

describe('a proof that there is no operating point', () => {
  // The source voltage of the drawing is above the gate voltage less a threshold, so the V_GS of the drawing is
  // below the table. The channel has its source at the other end.
  it.each([
    ['one current source', [1.13e-6]],
    ['two current sources', [0.834e-6, 0.296e-6]],
  ])('does not rest on the direction of the drawing, with %s', (_, sinks) => {
    const at = (nodes: string) =>
      run(
        circuit(
          { a: 0.793, g: 0.74 },
          [sw('M8', 'n', nodes, { L: 1e-6, W: 9.63e-6, region: 'none' })],
          { elements: sinks.map((x, i) => part('I', `I${i + 1}`, 'z', 'gnd', x)) },
        ),
      );
    const [along, against] = ['a g z gnd', 'z g a gnd'].map(at);
    expect([along, against].map(verdictOf)).toEqual(['compliant', 'compliant']);
    expect(V(against, 'z')).toBeCloseTo(V(along, 'z'), 6);
    expect(V(along, 'z')).toBeLessThan(0.5);
  });

  it('gives no search for a marked transistor the reason that its other direction was not tried', () => {
    const file = circuit({ in: 0.6, ck: 0, ref: 0.5 }, [sw('M1', 'n', 'out ck in gnd')], {
      elements: [part('I', 'I1', 'out', 'gnd', 1e-4)],
    });
    const res = run(file);
    expect(verdictOf(res)).not.toBe('compliant');
    expect(JSON.stringify(res.items)).not.toContain('"kind":"turned"');
  });
});

describe('random networks of switches and resistors', () => {
  const NODES = ['a', 'b', 'c'];
  /** A network in two drawings, in which the drain and the source of each switch are drawn at random. */
  function network(seed: number): readonly FileSheet[] {
    const next = numbersFrom(seed);
    const pick = (of: readonly string[]): string => of[Math.floor(next() * of.length)];
    const nodes = NODES.slice(0, 1 + Math.floor(3 * next()));
    const parts = Array.from({ length: nodes.length + 1 + Math.floor(3 * next()) }, (_, i) => {
      const from = nodes[i] ?? pick(nodes);
      const to = pick([...nodes, 'in', 'ref', 'gnd'].filter((w) => w !== from));
      return { isSwitch: next() < 0.65, from, to, gate: pick(['ck', 'mid']), size: next() };
    });
    const switches = parts.filter((x) => x.isSwitch);
    const resistors = parts.filter((x) => !x.isSwitch);
    const imposed = {
      in: 0.9 * next(),
      ref: 0.9 * next(),
      ck: VDD,
      mid: 0.9 + 0.5 * next(),
    };
    return [0, 1].map(() =>
      circuit(
        imposed,
        switches.map(({ from, to, gate, size }, i) =>
          sw(
            `M${i}`,
            'n',
            next() < 0.5 ? `${from} ${gate} ${to} gnd` : `${to} ${gate} ${from} gnd`,
            {
              ...{ W: 1e-6 * (1 + 9 * size), region: 'none' },
            },
          ),
        ),
        {
          elements: [
            ...resistors.map(({ from, to, size }, i) =>
              part('R', `R${i}`, from, to, 1e3 * 10 ** (3 * size)),
            ),
            ...nodes.map((w) => part('C', `C${w}`, w, 'gnd', 1e-12)),
          ],
        },
      ),
    );
  }

  it('have the same operating point in every drawing', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const drawn = network(seed).map(run);
      expect(drawn.map(verdictOf), `network ${seed}`).toEqual(['compliant', 'compliant']);
      const [one, other] = drawn.map((res) => res.nodes!.levels);
      for (const [node, { level }] of Object.entries(one))
        expect(other[node].level, `${node} of network ${seed}`).toBeCloseTo(level!, 6);
    }
  });
});

describe('an amplifier with the mark', () => {
  it('keeps its verdict and its numbers', () => {
    const at = (mark: object) => {
      const file = ota();
      const transistors = file.transistors!.map((t) =>
        t.name === 'M3' ? { ...t, region: 'none' } : { ...t, region: 'none', ...mark },
      );
      return run({ ...file, transistors } as FileSheet);
    };
    const [plain, marked] = [at({}), at({ [BOTH_WAYS]: true })];
    expect(verdictOf(plain)).toBe('compliant');
    expect(verdictOf(marked)).toBe('compliant');
    for (const [name, value] of Object.entries(plain.values))
      if (name.startsWith('V(')) expect(marked.values[name], name).toBeCloseTo(value, 6);
      else expect(apart(marked.values[name], value), name).toBeLessThan(1e-4);
  });
});
