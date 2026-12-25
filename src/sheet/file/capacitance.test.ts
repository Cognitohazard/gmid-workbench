// The capacitance of a node, which an expression of a sheet file reads as `C(out)`: what adds up to it,
// what the result says about each part, and what stands in the place of a number where there is none.

import { describe, expect, it } from 'vitest';
import type { DeviceTable } from '../../types';
import { circuitOfSheet } from '../../smallsignal/sheet';
import { ALL_SHARES, TO_GATE, withShares } from '../../smallsignal/smallsignal.fixtures';
import type { Term } from '../../smallsignal/terms';
import { Calculation, type Pass } from '../calculate';
import { openCircuit, withSearches } from '../circuit';
import { cornerCheckDoc } from '../coverage';
import { evaluateLines } from '../eval';
import { libraryEntries, table } from '../library.fixtures';
import { noValueText } from '../items';
import type { LinedSheet } from '../lines';
import { rootParts, type Part } from '../stretches';
import { outsideSpans } from '../stretches.fixtures';
import { searchSets } from '../structure';
import { solvedValuesIn, type SheetResult } from '../types';
import { validateSheet } from '../validate';
import { rename, typeEquation } from './change';
import { apart, converted, wired } from './circuits.fixtures';
import { nodesOf } from './entries';
import type { FileSheet, FileSized } from './form';
import { readSheet } from './read';

const charged = withShares(TO_GATE);
const allCharged = withShares(ALL_SHARES);
/** The transistors with less current at each voltage, as at another process corner. */
const slow: DeviceTable = {
  ...charged,
  grid: {
    ...charged.grid,
    quantities: new Map(
      [...charged.grid.quantities].map(([name, column]) => [
        name,
        ['id', 'gm', 'gds', 'gmb'].includes(name) ? column.map((x) => 0.8 * x) : column,
      ]),
    ),
  },
};

/** A file whose sheets read the capacitance of each of their nodes. */
const readingAll = (file: FileSheet): FileSheet => ({
  ...file,
  equations: [
    ...(file.equations ?? []),
    ...[...nodesOf(file)]
      .filter((node) => node !== 'gnd')
      .map((node) => ({ name: `node_${node}`, expr: `C(${node})`, unit: 'F' })),
  ],
  ...(file.sheets
    ? { sheets: file.sheets.map((s) => ({ ...s, sheet: readingAll(s.sheet) })) }
    : {}),
});

/** Without the ends of the operating range. */
const alone = { rangePoint: 'none' };

/** The calculation of a sheet at the values that its searches found. */
function passOf(sheet: LinedSheet, on: DeviceTable, found: SheetResult): Pass {
  const doc = withSearches({ doc: sheet, table: on, resolveDevice: undefined });
  const imposed = solvedValuesIn(doc, found);
  return new Calculation(openCircuit({ doc, table: on, resolveDevice: undefined }), {
    imposed,
  }).run({});
}

/** The current into a node for each volt per second on it, with every other node still. */
const onDiagonal = (terms: readonly Term[], node: string): number =>
  terms.reduce((sum, { c, outOf, into, plus, minus }) => {
    const [leaves, follows] = [
      [outOf, into],
      [plus, minus],
    ].map(([a, b]) => Number(a === node) - Number(b === node));
    return sum + c * leaves * follows;
  }, 0);

/** The sheets that have no result at the slow corner, where several voltages depend on one another. */
const NONE_AT_CORNER = [
  'otas/folded-cascode-ota',
  'otas/gain-boosted-cascode-ota',
  'otas/telescopic-cascode-ota',
];

describe('the capacitance of each node of the library', () => {
  it.each(libraryEntries().map(({ path, doc }) => [path, doc] as const))(
    'is the entry of the node in the small-signal circuit: %s',
    (path, doc) => {
      const lines = readSheet(readingAll(converted(path, doc))).lines!;
      const designed = evaluateLines(lines, allCharged, undefined, alone);
      const sized = cornerCheckDoc(lines, designed).doc;
      const atCorner = evaluateLines(sized, slow, undefined, { ...alone, cornerCheck: true });
      const corner = passOf(sized, slow, atCorner);
      const hasNone = NONE_AT_CORNER.includes(path);
      if (hasNone) expect(circuitOfSheet(corner)).toMatchObject({ kind: 'no-result' });
      for (const pass of [passOf(lines, allCharged, designed), ...(hasNone ? [] : [corner])]) {
        const circuit = circuitOfSheet(pass);
        if ('kind' in circuit) throw new Error(JSON.stringify(circuit));
        const { cell, sums } = pass.of.order;
        expect(sums.size).toBeGreaterThan(1);
        const far = [...sums.keys()].flatMap((id) => {
          const [is, entry] = [pass.values[cell.get(id)!]!, onDiagonal(circuit.terms, id.slice(2))];
          return apart(is, entry) < 1e-12 ? [] : [`${id}: ${is} is ${entry}`];
        });
        expect(far).toEqual([]);
      }
    },
  );
});

describe('the capacitance of a node over a stretch of a searched voltage', () => {
  it('lies inside the range that a proof reads, for each search of the library', () => {
    let count = 0;
    for (const { path, doc } of libraryEntries()) {
      const lines = readSheet(readingAll(converted(path, doc))).lines!;
      const res = evaluateLines(lines, allCharged, undefined, alone);
      const asked = { doc: lines, table: allCharged, resolveDevice: undefined };
      const circuit = openCircuit(asked);
      const pass = new Calculation(circuit).run(solvedValuesIn(withSearches(asked), res));
      const names = searchSets(circuit.graph).flat();
      if (names.some((n) => pass.trial[n] === undefined)) continue;
      for (const { param, range } of res.ranges ?? []) {
        if (!names.includes(param)) continue;
        const sums = [...pass.of.order.sums.keys()];
        const { failed, held } = outsideSpans(pass, names, param, range, sums);
        expect(failed, path).toEqual([]);
        count += held;
      }
    }
    expect(count).toBeGreaterThan(1000);
  });
});

/** A common-source stage with a current source as its load. The current of M1 is found. */
const stage = (over: Partial<Record<keyof FileSheet, unknown>> = {}): FileSheet =>
  ({
    formatVersion: 3,
    title: 'common-source stage',
    ports: ['in', 'out', 'vdd', 'vb'],
    params: [
      { name: 'CL', owner: 'spec', value: 1e-13, unit: 'F' },
      { name: 'I', owner: 'choice', value: 'find', unit: 'A', range: { min: 1e-7, max: 1e-3 } },
    ],
    imposed: { vdd: 1.8, in: 'find', vb: 'find' },
    transistors: [
      { ...wired('M1', 'n', 'out in gnd gnd'), L: 5e-7, gm_id: 15, id: 'I' },
      { ...wired('M2', 'p', 'out vb vdd vdd'), L: 5e-7, gm_id: 10 },
    ],
    elements: [{ name: 'C1', kind: 'C', between: ['out', 'gnd'], value: 'CL' }],
    equations: [{ name: 'GBW', expr: 'M1.gm/(2*pi*C(out))', unit: 'Hz' }],
    required: { 'V(out)': 0.9, GBW: 1e8 },
    ...over,
  }) as FileSheet;

const run = (file: FileSheet, on: DeviceTable = charged): SheetResult => {
  const { lines, findings } = readSheet(file);
  expect(findings).toEqual([]);
  return evaluateLines(lines!, on);
};
const equation = (name: string, expr: string, unit = 'F') => ({ name, expr, unit });
/** What the result says about the calculation of one node. */
const calculatedIn = (res: SheetResult, name: string) =>
  res.calculated!.find((c) => c.name === name)!;
/** Each part of a node with its term. */
const termsOf = (res: SheetResult, name: string): Record<string, string> =>
  Object.fromEntries(calculatedIn(res, name).parts.map(({ of, term }) => [of, term]));
const quantity = (res: SheetResult, name: string): number => res.values[name];

describe('a stage sized for a bandwidth', () => {
  it('has the width that the same sum written by hand gives', () => {
    const [is, byHand] = ['C(out)', '(CL + M1.cdd + M2.cdd)'].map((c) =>
      run(stage({ equations: [equation('GBW', `M1.gm/(2*pi*${c})`, 'Hz')] })),
    );
    expect(is.verdict?.verdict).toBe('feasible');
    expect(quantity(is, 'I')).toBeGreaterThan(1e-7);
    for (const name of ['I', 'M1__W', 'M2__W', 'GBW'])
      expect(apart(quantity(is, name), quantity(byHand, name))).toBeLessThan(1e-9);
  });

  it('can state the capacitance that the node has to have', () => {
    const params = [
      { name: 'CL', owner: 'choice', value: 'find', unit: 'F', range: { min: 1e-15, max: 1e-11 } },
      { name: 'I', owner: 'choice', value: 2e-5, unit: 'A' },
    ];
    const res = run(stage({ params, equations: [], required: { 'V(out)': 0.9, 'C(out)': 2e-13 } }));
    const drains = quantity(res, 'M1__cdd') + quantity(res, 'M2__cdd');
    expect(apart(quantity(res, 'CL'), 2e-13 - drains)).toBeLessThan(1e-6);
  });

  it('has the same proof as the sum by hand that no voltage gives the bandwidth', () => {
    const [m1, m2] = stage().transistors! as FileSized[];
    const { gm_id: _, id: __, ...input } = m1;
    const partsFor = (expr: string): Part[] => {
      const file = stage({
        params: [{ name: 'CL', owner: 'spec', value: 1e-13, unit: 'F' }],
        imposed: { vdd: 1.8, in: 'find', vb: 'find' },
        transistors: [{ ...input, W: 1e-6 }, m2],
        equations: [equation('GBW', `M1.gm/(2*pi*${expr})`, 'Hz')],
        required: { 'V(out)': 0.9, GBW: 1e13 },
      });
      const { lines } = readSheet(file);
      const pass = passOf(lines!, charged, evaluateLines(lines!, charged));
      return rootParts({ pass, of: 'V(in)' }, [0.5, 0.8]);
    };
    const is = partsFor('C(out)');
    expect(is).toEqual([{ at: [0.5, 0.8], way: 1, roots: 0 }]);
    expect(is).toEqual(partsFor('(CL + M1.cdd + M2.cdd)'));
  });

  it('is a loop where the gm of the transistor itself reads the node', () => {
    const loops = ['C(out)', 'load'].map((c) => {
      const [{ id: _, ...m1 }, m2] = stage().transistors! as FileSized[];
      return run(
        stage({
          params: [{ name: 'CL', owner: 'spec', value: 1e-13, unit: 'F' }],
          transistors: [{ ...m1, gm: `2*pi*1e8*${c}` }, m2],
          equations: [equation('load', 'CL + M1.cdd + M2.cdd')],
          required: { 'V(out)': 0.9 },
        }),
      );
    });
    const [is, byHand] = loops.map((r) => r.warnings.filter((w) => w.severity === 'error'));
    expect(is.map((w) => w.message).join()).toMatch(/depends on its own operating point/);
    expect(is).toEqual(byHand);
  });
});

/** A current mirror whose input device has its gate on its drain. */
const mirror = (over: Partial<Record<keyof FileSheet, unknown>> = {}): FileSheet =>
  ({
    formatVersion: 3,
    title: 'mirror',
    ports: ['vdd', 'out'],
    params: [{ name: 'I', owner: 'choice', value: 1e-5, unit: 'A' }],
    imposed: { vdd: 1.8, out: 0.9 },
    transistors: [
      { ...wired('M3', 'n', 'mir mir gnd gnd'), L: 5e-7, gm_id: 10 },
      { ...wired('M4', 'n', 'out mir gnd gnd'), L: 5e-7, W: '2*M3.W' },
    ],
    elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'mir'], value: 'I' }],
    equations: [
      equation('pole', 'M3.gm/(2*pi*C(mir))', 'Hz'),
      equation('phase', 'atan(1e8/pole)', 'rad'),
    ],
    ...over,
  }) as FileSheet;

describe('a transistor with several terminals on the node', () => {
  const fallbacksOn = (res: SheetResult): Record<string, unknown> =>
    Object.fromEntries(
      res.items!.flatMap((i) =>
        i.status === 'ok' && i.attributes?.kind === 'value'
          ? [[i.name, i.attributes.fallbacks]]
          : [],
      ),
    );
  const warned = (res: SheetResult): string[] =>
    res.warnings.filter((w) => w.rule === 'sheet-node-capacitance').map((w) => w.message);

  it('takes off what lies between its gate and its drain', () => {
    const res = run(mirror(), allCharged);
    const q = (name: string): number => Math.abs(quantity(res, name));
    const { value, unit, equation: text } = calculatedIn(res, 'C(mir)');
    expect(unit).toBe('F');
    expect(text).toBe('M3.cgg + M3.cdd - M3.cgd - M3.cdg + M4.cgg');
    const m3 = q('M3__cgg') + q('M3__cdd') - q('M3__cgd') - q('M3__cdg');
    expect(apart(value!, m3 + q('M4__cgg'))).toBeLessThan(1e-14);
    expect(value).toBe(quantity(res, 'C(mir)'));
    expect(fallbacksOn(res)).toEqual({});
    expect(warned(res)).toEqual([]);
  });

  it('reads CGD for a CDG that the table lacks, and marks the equation that reads the node', () => {
    const res = run(mirror());
    const [m3, m4] = calculatedIn(res, 'C(mir)').parts;
    const cdg = { quantity: 'cdg', missing: ['cdg'], form: 'cgd' };
    expect(m3).toMatchObject({
      ...{ of: 'M3', terminals: ['d', 'g'], term: 'cgg + cdd - 2*cgd', fallbacks: [cdg] },
      table: charged.id.device,
    });
    expect(m4).toMatchObject({ of: 'M4', terminals: ['g'], term: 'cgg' });
    expect(m4.fallbacks).toBeUndefined();
    const parts = m3.value! + m4.value!;
    expect(apart(parts, quantity(res, 'C(mir)'))).toBeLessThan(1e-14);
    // What follows from the pole has no mark of its own.
    expect(fallbacksOn(res)).toEqual({ pole: [cdg] });
    expect(warned(res)).toEqual([
      `table ${charged.id.device}: cdg is read as cgd because the table has no cdg column — the ` +
        'capacitance of the node reads too high. What reads it here: equation "pole". Load a table ' +
        'with a cdg column.',
    ]);
  });

  it('says that a gate has no overlap on it, where the table holds the channel part alone', () => {
    const channel = { ...charged, meta: { ...charged.meta, gateCapacitance: 'channel' as const } };
    const [said] = run(mirror(), channel).warnings.filter(
      (w) => w.rule === 'sheet-channel-capacitance',
    );
    expect(said.message).toMatch(/What reads it here: equation "pole"\./);
  });

  it('is one capacitance from both sides where the drain, the source and the body are one node', () => {
    const size = { L: 5e-7, W: 1e-6, region: 'none' };
    const res = run(
      mirror({
        transistors: [
          ...mirror().transistors!,
          { ...wired('MC', 'n', 'gnd mir gnd gnd'), ...size },
          { ...wired('MD', 'p', 'vdd mir vdd vdd'), ...size },
        ],
        equations: [equation('gate', 'C(mir)'), equation('supply', 'C(vdd)')],
      }),
    );
    expect(termsOf(res, 'C(mir)')).toMatchObject({ MC: 'cgg', MD: 'cgg' });
    // The body has no column, so the sum is that of the gate, which is the other end.
    const supply = calculatedIn(res, 'C(vdd)');
    expect(supply.parts).toHaveLength(1);
    expect(supply.parts[0]).toMatchObject({ of: 'MD', terminals: ['d', 's', 'b'], term: 'cgg' });
    expect(supply.value).toBe(calculatedIn(res, 'C(mir)').parts.find((p) => p.of === 'MD')!.value);
    expect(warned(res).join()).toMatch(/the capacitance of the well is read as 0 because no table/);
  });

  it('counts nothing for a capacitor with both ends on the node', () => {
    const both = { name: 'CX', kind: 'C', between: ['mir', 'mir'], value: 1e-12 };
    const res = run(mirror({ elements: [...mirror().elements!, both] }));
    expect(res.calculated).toEqual(run(mirror()).calculated);
  });
});

/** A common-source stage with a resistor. Its test bench has a capacitor at the output. */
const block = {
  formatVersion: 3,
  title: 'stage',
  ports: ['in', 'out', 'vdd'],
  imposed: { vdd: 1.5, in: 0.6 },
  transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), L: 1e-6, W: 1e-5 }],
  elements: [
    { name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 2e4 },
    { name: 'C1', kind: 'C', between: ['out', 'gnd'], value: 1e-14, testbench: true },
  ],
  equations: [equation('at_out', 'C(out)')],
};
/** Two of the stage, one after the other. `second` says which sheet the second one has. */
const cascade = (second: object, over: object = {}): FileSheet =>
  ({
    formatVersion: 3,
    title: 'two stages',
    ports: ['in', 'vdd'],
    imposed: { vdd: 1.5, in: 0.6 },
    blocks: [
      { name: 'a', ref: 'stage', ports: { in: 'in', out: 'mid', vdd: 'vdd' } },
      { name: 'b', ...second, ports: { in: 'mid', out: 'end', vdd: 'vdd' } },
    ],
    elements: [{ name: 'C2', kind: 'C', between: ['end', 'gnd'], value: 2e-13 }],
    equations: [equation('at_mid', 'C(mid)')],
    sheets: [{ name: 'stage', sheet: block }],
    ...over,
  }) as unknown as FileSheet;

describe('a node of a block', () => {
  it('has the test bench of the block where the block is open alone', () => {
    const res = run(block as unknown as FileSheet);
    expect(termsOf(res, 'C(out)')).toEqual({ M1: 'cdd', C1: '1e-14' });
    expect(apart(quantity(res, 'at_out'), quantity(res, 'M1__cdd') + 1e-14)).toBeLessThan(1e-14);
  });

  it.each([
    ['two blocks of one sheet', { ref: 'stage' }],
    ['one block placed twice', { placed: 'a' }],
  ])('has what the sheet around the block puts there, in %s', (_, second) => {
    const res = run(cascade(second));
    const [a, b] = res.blocks!;
    const equationOf = (of: typeof a): string => of.calculated![0].equation;
    expect(equationOf(a)).toBe('a.M1.cdd + b.M1.cgg');
    expect(equationOf(b)).toBe('b.M1.cdd + C2');
    // The sheet around it reads the same node by its own name.
    expect(calculatedIn(res, 'C(mid)').equation).toBe(equationOf(a));
    expect(quantity(res, 'at_mid')).toBe(a.values!.at_out);
    const [m1, m2] = [a, b].map((x) => x.blocks![0].provides);
    expect(apart(a.values!.at_out, m1.cdd + m2.cgg)).toBeLessThan(1e-14);
    expect(apart(b.values!.at_out, m2.cdd + 2e-13)).toBeLessThan(1e-14);
  });
});

describe('a node without a number', () => {
  const messagesOf = (res: SheetResult): string[] =>
    res.warnings.filter((w) => w.rule !== 'sheet-node-capacitance').map((w) => w.message);
  const reading = (expr: string, over: object = {}): FileSheet =>
    mirror({ equations: [equation('c', expr), equation('twice', '2*c')], ...over });
  /** The one item that failed, or that waits, by its name. */
  const itemIn = (res: SheetResult, name: string) =>
    res.items!.find((i) => i.path.length === 0 && i.name === name)!;
  const FIX = 'Name another node in';

  it.each([
    [
      'the sheet has no circuit',
      reading('C(out)', { transistors: [], elements: [] }),
      'c reads C(out), and the sheet has no circuit, so the tool does not know what is on node ' +
        'out. Add the circuit to the sheet, or change c.',
    ],
    [
      'no node has the name',
      reading('C(mirr)'),
      `c reads C(mirr), and the sheet has no node mirr. ${FIX} C(mirr), or change c.`,
    ],
    [
      'the node is ground',
      reading('C(gnd)'),
      `c reads C(gnd), and ground has no capacitance of its own. ${FIX} C(gnd), or change c.`,
    ],
    [
      'the name is one of a block',
      reading('C(b.M1)'),
      `c reads C(b__M1), and the sheet has no node b__M1. ${FIX} C(b__M1), or change c.`,
    ],
  ])('says so where %s', (_, file, message) => {
    const res = run(file);
    expect(messagesOf(res)).toEqual([message]);
    expect(itemIn(res, 'c').status).toBe('failed');
    expect(itemIn(res, 'twice').status).toBe('withheld');
    expect(res.values.c).toBeUndefined();
    expect(res.calculated).toBeUndefined();
  });

  it('names the part on the node that no table describes', () => {
    const diode = { name: 'D1', kind: 'unsupported', nodes: { a: 'mir', k: 'gnd' } };
    const over = { elements: [...mirror().elements!, diode] };
    const res = run(reading('C(mir)', over));
    expect(itemIn(res, 'c')).toMatchObject({
      status: 'withheld',
      on: [{ kind: 'part', name: 'D1', cause: 'not-supported' }],
    });
    expect(res.values.c).toBeUndefined();
    // The part is on no other node, so the supply has its number.
    expect(quantity(run(reading('C(vdd)', over)), 'c')).toBe(0);
  });

  it('is not known at a capacitor whose entry has a mistake', () => {
    const at = (node: string, C1: object) => {
      const { elements = [] } = mirror();
      const part = { name: 'C1', kind: 'C', between: ['mir', 'gnd'], value: 1e-15, ...C1 };
      const file = reading(`C(${node})`, { elements: [...elements, part] } as Partial<FileSheet>);
      return evaluateLines(readSheet(file).lines!, charged);
    };
    const res = at('mir', { value: '' });
    expect(itemIn(res, 'c')).toMatchObject({ status: 'withheld', on: [{ kind: 'sheet' }] });
    expect(res.values.c).toBeUndefined();
    expect(noValueText(res.items!, 'c')).toBe(
      'Not calculated, because the entry of component C1 has a mistake.',
    );
    expect(Object.keys(res.waitsFor!)).toEqual(['c', 'twice', 'C(mir)']);
    expect(quantity(at('vdd', { value: '' }), 'c')).toBe(0);
    // Without its nodes, the capacitor can be on the supply too.
    expect(itemIn(at('vdd', { between: 'mir' }), 'c').status).toBe('withheld');
  });

  it('names the table and the column that it lacks', () => {
    const bare = run(reading('C(mir)'), table);
    expect(messagesOf(bare)).toEqual([
      'c gives no number. The table of transistor M3 holds no column for cdd. Load a table that ' +
        'holds a column for cdd.',
    ]);
    const [m3, m4] = calculatedIn(bare, 'C(mir)').parts;
    expect(m3).toMatchObject({ of: 'M3', table: table.id.device, lacks: 'cdd' });
    expect(m3.value).toBeUndefined();
    // A table without that column still gives a node with gates alone.
    expect(m4.value).toBeGreaterThan(0);
    const gate = { ...block, equations: [equation('c', 'C(in)')] } as unknown as FileSheet;
    const res = run(gate, table);
    expect(quantity(res, 'c')).toBe(quantity(res, 'M1__cgg'));
  });

  it('waits on a transistor there that is not calculated, and says nothing of its own', () => {
    const [m3, m4] = mirror().transistors!;
    const res = run(reading('C(mir)', { transistors: [m3, { ...m4, W: 'nothing' }] }));
    expect(itemIn(res, 'c')).toMatchObject({ status: 'withheld' });
    expect(messagesOf(res).join()).not.toMatch(/C\(mir\)/);
  });

  it('waits on what leaves a drawn capacitor there without a value, as the sum by hand does', () => {
    const load = { name: 'C1', kind: 'C', between: ['out', 'gnd'], value: 'CL' };
    const [is, byHand] = ['C(out)', 'CL + M4.cdd'].map((expr) =>
      run(
        reading(expr, {
          elements: [...mirror().elements!, load],
          equations: [equation('CL', '1e-13*sqrt(-1)'), equation('c', expr)],
        }),
      ),
    );
    expect(itemIn(is, 'c')).toMatchObject({ status: 'withheld', on: [{ name: 'CL' }] });
    expect(itemIn(is, 'c')).toEqual(itemIn(byHand, 'c'));
    expect(messagesOf(is)).toEqual(messagesOf(byHand));
  });

  it('says it in a requirement and in a statement of a transistor too', () => {
    const checks = [{ id: 'k', kind: 'critical', lhs: 'C(mirr)', op: '<=', rhs: '1e-12' }];
    expect(messagesOf(run(mirror({ checks })))).toEqual([
      `The left side of k reads C(mirr), and the sheet has no node mirr. ${FIX} C(mirr), or change k.`,
    ]);
    const [m3, m4] = mirror().transistors!;
    const res = run(mirror({ transistors: [m3, { ...m4, W: '1e9*C(mirr)' }], equations: [] }));
    expect(messagesOf(res)[0]).toMatch(/W reads C\(mirr\), and the sheet has no node mirr\./);
  });

  it('is refused in an imposed voltage, which reads typed values alone', () => {
    const { lines } = readSheet(mirror({ imposed: { vdd: 1.8, out: '1e13*C(mir)' } }));
    const refused = validateSheet(lines!).filter((w) => w.severity === 'error');
    expect(refused.map((w) => w.message).join()).toMatch(
      /it reads C\(mir\), and an imposed voltage/,
    );
  });
});

describe('the name of a node in a file', () => {
  it('changes in its capacitance as in its voltage, and a value called C stays a value', () => {
    const file = mirror({
      params: [...mirror().params!, { name: 'C', owner: 'choice', value: 2, unit: '' }],
      equations: [equation('c', 'C*C( mir ) + 0*V(mir)/C')],
    });
    const { file: renamed } = rename(file, 'node', 'mir', 'gate') as { file: FileSheet };
    expect(renamed.equations![0].expr).toBe('C*C( gate ) + 0*V(gate)/C');
    expect(apart(quantity(run(renamed), 'c'), quantity(run(file), 'c'))).toBeLessThan(1e-14);
    expect(quantity(run(file), 'c')).toBe(2 * quantity(run(mirror()), 'C(mir)'));
  });

  it('is no name that a line can define', () => {
    expect(typeEquation(mirror(), 'C(mir) = 1e-14')).toEqual({
      refused: 'The tool adds up the capacitance of a node.',
    });
  });
});

it('gives the same numbers with the transistors in another order', () => {
  const [is, other] = [mirror(), mirror({ transistors: [...mirror().transistors!].reverse() })].map(
    (file) => run(file),
  );
  for (const name of ['C(mir)', 'pole', 'phase'])
    expect(apart(quantity(is, name), quantity(other, name))).toBeLessThan(1e-14);
});
