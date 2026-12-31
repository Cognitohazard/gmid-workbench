// The changes to a sheet and its design: what each one writes, and into which of the two, what follows it,
// and what is refused. No change touches the pair that it was given.

import { describe, expect, it } from 'vitest';
import { countStatements } from '../count';
import { standardProblems } from '../describe';
import {
  add,
  remove,
  regionOf,
  rename,
  replaceMissing,
  setBothWays,
  setKey,
  setNumbers,
  setSign,
  setTable,
  swapEnds,
  takeExample,
  typeEquation,
  typeFactor,
  typeRequirement,
  typeValue,
  typeWord,
  untie,
  type Change,
} from './change';
import { versionOf } from './compare';
import { EXAMPLES, example, numbersFrom } from './file.fixtures';
import type { FileDesign, FileParam, FileSheet, FileSized } from './form';
import { emptyPair, filled, isEmpty, placeInSheet, type Pair } from './pair';
import { readSheet } from './read';
import { split } from './split';
import type { EntryPath } from './text';
import { writeDesign, writeSheet } from './write';

/** The value, which throws where a function writes into it. */
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
}

/** A sheet with these keys, and a design of it that holds these. */
const pair = (keys: Partial<FileSheet> = {}, held: Partial<FileDesign> = {}): Pair =>
  frozen({
    sheet: { formatVersion: 3, title: 't', ...keys },
    design: { formatVersion: 3, title: 't', sheet: 't', ...held },
  });
/** The same pair with another design, or with other keys in the sheet. */
const holding = ({ sheet }: Pair, held: Partial<FileDesign> = {}): Pair => pair(sheet, held);
const saying = ({ sheet, design }: Pair, keys: Partial<FileSheet>): Pair =>
  pair({ ...sheet, ...keys }, design);

function made(change: Change): Pair {
  if ('refused' in change) throw new Error(change.refused);
  return frozen(change.pair);
}
/** The numbers of the design, and its limits. */
const values = (p: Pair): FileDesign['values'] => p.design.values;
const limits = (p: Pair): FileDesign['requirements'] => p.design.requirements;

/** The reason of a refusal, which is a sentence for the screen. The names in it count as words. */
function refused(change: Change): string {
  if (!('refused' in change)) return 'not refused';
  expect(standardProblems(change.refused.replace(/\w+(__|\.)\w+/g, 'x'))).toEqual([]);
  return change.refused;
}

/** The one change that a refusal offers instead, with the line that states it. */
function fixOf(change: Change): { line: string; use: string; pair: Pair } {
  refused(change);
  const { fixes = [] } = change as Extract<Change, { refused: string }>;
  expect(fixes).toHaveLength(1);
  const [{ line, use, pair }] = fixes;
  return { line, use, pair: frozen(pair) };
}
const hasFix = (change: Change): boolean => 'fixes' in change;

/** An example, as a sheet with the design that holds its numbers. */
const parts = (name: keyof typeof EXAMPLES): Pair => frozen(split(example(name)));
const ota = (): Pair => parts('five-transistor-ota');
const text = (p: Pair): string => writeSheet(p.sheet) + writeDesign(p.design);

const M1 = { name: 'M1', type: 'n', d: 'x', g: 'in', s: 'gnd', b: 'gnd' } as const;
const M2 = { name: 'M2', type: 'n', d: 'out', g: 'x', s: 'gnd', b: 'gnd' } as const;
const RL = { name: 'R1', kind: 'R', between: ['out', 'vdd'] as [string, string] } as const;

/** The lines of a text that another one doesn't have. */
const linesBeside = (text: string, other: string): string[] => {
  const known = new Set(other.split('\n'));
  return text.split('\n').filter((line) => !known.has(line));
};

it('builds a stage from an empty sheet', () => {
  const steps: ((p: Pair) => Change)[] = [
    (p) => setKey(p, ['ports'], ['vdd', 'in', 'out']),
    (p) => typeValue(p, ['imposed', 'vdd'], '1.8'),
    (p) => typeValue(p, ['required', 'V(out)'], '900m'),
    (p) => add(p, 'transistors', { name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' }),
    (p) => add(p, 'elements', { name: 'RL', kind: 'R', between: ['vdd', 'out'] }),
    (p) => typeValue(p, ['transistors', 0, 'gm_id'], '12'),
    (p) => typeValue(p, ['transistors', 0, 'L'], '150 nm'),
    (p) => typeEquation(p, 'A0 = M1.gm*(M1.ro || RL)'),
    (p) => typeRequirement(p, 'A0 >= 20 dB'),
    (p) => typeRequirement(p, 'M1.id <= 100u'),
    (p) => typeEquation(p, 'RL = V(out)/I_d'),
    (p) => setKey(p, ['checks', 1, 'kind'], 'advisory'),
    (p) => setKey(p, ['title'], 'common source'),
    (p) => rename(p, 'part', 'M1', 'M2'),
  ];
  const built = steps.reduce((p, step) => made(step(p)), pair());
  expect(writeSheet(built.sheet)).toBe(`{
  "formatVersion": 3,
  "title": "common source",
  "ports": ["vdd", "in", "out"],
  "imposed": { "vdd": null },
  "required": { "V(out)": null },
  "transistors": [{ "name": "M2", "type": "n", "d": "out", "g": "in", "s": "gnd", "b": "gnd" }],
  "elements": [{ "name": "RL", "kind": "R", "between": ["vdd", "out"], "value": "V(out)/I_d" }],
  "equations": [{ "name": "A0", "expr": "M2.gm*(M2.ro || RL)" }],
  "checks": [
    { "id": "A0_min", "kind": "critical", "lhs": "A0", "op": ">=", "displayUnit": "dB" },
    { "id": "M2_id_max", "kind": "critical", "lhs": "M2.id", "op": "<=" }
  ]
}
`);
  expect(writeDesign(built.design)).toBe(`{
  "formatVersion": 3,
  "title": "common source",
  "sheet": "common source",
  "values": { "V(vdd)": 1.8, "V(out)": 0.9, "M2.gm_id": 12, "M2.L": 1.5e-7 },
  "requirements": { "A0_min": 10, "M2_id_max": { "limit": 1e-4, "kind": "advisory" } }
}
`);
});

describe('typing a value', () => {
  const two = pair({ transistors: [M1, { ...M2, note: 'the output' }] });
  const gmId = ['transistors', 0, 'gm_id'];
  const L1 = ['transistors', 0, 'L'];
  const L2 = ['transistors', 1, 'L'];

  it('puts a number into the design, and leaves the sheet as it is', () => {
    const next = made(typeValue(two, gmId, '12'));
    expect(next).toEqual(holding(two, { values: { 'M1.gm_id': 12 } }));
    expect(versionOf(next.sheet)).toBe(versionOf(two.sheet));
    expect(filled(next).transistors![0]).toEqual({ ...M1, gm_id: 12 });
  });

  it('calculates an expression that reads no name', () => {
    expect(values(made(typeValue(two, L1, '20u/2')))).toEqual({ 'M1.L': 1e-5 });
    expect(values(made(typeValue(two, gmId, '6*sqrt(4)')))).toEqual({ 'M1.gm_id': 12 });
    const limit = made(typeRequirement(two, 'gain >= 2*20'));
    expect([limit.sheet.checks![0].rhs, limits(limit)]).toEqual([undefined, { gain_min: 40 }]);
    const ranged = made(typeValue(two, [...gmId, 'range', 'max'], '2*9'));
    expect(ranged.design.values).toEqual({ 'M1.gm_id': { range: { max: 18 } } });
    expect(ranged.sheet).toEqual(two.sheet);
  });

  it('reads the prefix and the unit', () => {
    for (const text of ['0.5 µm', '0.5u', '500n', '5e-7'])
      expect(values(made(typeValue(two, L1, text)))).toEqual({ 'M1.L': 5e-7 });
    expect(refused(typeValue(two, L1, '5 V'))).toBe('5 V is not a number in m.');
  });

  it('puts another number in place of the first one, and takes it away again', () => {
    const once = made(typeValue(two, gmId, '12'));
    expect(made(typeValue(once, gmId, '15'))).toEqual(holding(two, { values: { 'M1.gm_id': 15 } }));
    expect(made(typeValue(once, gmId, ' '))).toEqual(two);
  });

  it('changes a value for everything that is tied to it', () => {
    const one = made(typeValue(two, L1, '1u'));
    const tied = made(typeValue(one, L2, 'M1.L'));
    expect(values(tied)).toEqual({ 'M1.L': 1e-6 });
    expect(tied.sheet.transistors![1]).toMatchObject({ L: 'M1.L' });
    // An expression in the field of M1 is one for both, and so is an empty field.
    const both = made(typeValue(tied, L1, '2*Lmin'));
    expect(values(both)).toBeUndefined();
    expect(both.sheet.transistors).toMatchObject([{ L: '2*Lmin' }, { L: 'M1.L' }]);
    const open = made(typeValue(tied, L1, ''));
    expect(open).toEqual({ ...tied, design: two.design });
    expect(made(typeValue(open, L1, '1u'))).toEqual(tied);
    // A number or an expression in the field of M2 is only for M2.
    const apart = made(typeValue(tied, L2, '2*M1.L'));
    expect(values(apart)).toEqual(values(tied));
    expect(apart.sheet.transistors![1]).toMatchObject({ L: '2*M1.L' });
    expect(made(typeValue(tied, L2, '2u'))).toEqual(
      holding(two, { values: { 'M1.L': 1e-6, 'M2.L': 2e-6 } }),
    );
    expect(made(typeValue(tied, L2, ''))).toEqual(one);
  });

  it('is the number of a value that the designer named', () => {
    const named = pair(
      {
        params: [{ name: 'Lmin', owner: 'choice', unit: 'm' }],
        transistors: [
          { ...M1, L: 'Lmin' },
          { ...M2, L: 'Lmin' },
        ],
      },
      { values: { Lmin: 1.5e-7 } },
    );
    expect(made(typeValue(named, L2, '2u'))).toEqual(holding(named, { values: { Lmin: 2e-6 } }));
    // An expression stands in its field alone, and the transistor that follows this one still does.
    const next = made(typeValue(named, L1, '2*Lmin'));
    expect(next).toEqual(
      saying(named, {
        transistors: [
          { ...M1, L: '2*Lmin' },
          { ...M2, L: 'M1.L' },
        ],
      }),
    );
  });

  it('removes a statement that is cleared, with its number', () => {
    const p = ota();
    // The value has a name and a label, so it stays without its number, and it is still to set.
    const cleared = made(typeValue(p, ['transistors', 1, 'gm_id'], ''));
    expect(cleared.sheet).toEqual(p.sheet);
    expect(cleared.design.values).toEqual({
      ...p.design.values,
      gm_id_in: { range: { min: 6, max: 18 } },
    });
    // M2 still follows M1, which now follows from something else.
    const one = made(typeValue(two, gmId, '12'));
    const tied = made(typeValue(one, ['transistors', 1, 'gm_id'], 'M1.gm_id'));
    expect(made(typeValue(tied, gmId, ''))).toEqual({ ...tied, design: two.design });
    const reached = pair(
      { required: { 'V(out)': null } },
      { values: { 'V(out)': { value: 0.9, note: 'mid' } } },
    );
    expect(made(typeValue(reached, ['required', 'V(out)'], ''))).toEqual(pair());
  });

  it.each<[string, EntryPath, string, Partial<FileSheet>]>([
    ['a gm/ID', gmId, 'M1.gm_id', {}],
    ['a current', ['transistors', 0, 'id'], 'M1.id', {}],
    ['a required voltage', ['required', 'V(x)'], 'V(x)', { required: { 'V(x)': null } }],
  ])('keeps what the design says of %s whose number is cleared', (_, at, address, keys) => {
    const range = { min: 6, max: 18 };
    for (const others of [{ range }, { held: true as const }, { range, note: 'as laid out' }]) {
      const p = saying(two, keys);
      const typed = holding(p, { values: { [address]: { value: 12, ...others } } });
      const cleared = made(typeValue(typed, at, ''));
      expect(values(cleared)).toEqual({ [address]: others });
      expect(made(typeValue(cleared, at, '12'))).toEqual(typed);
    }
    const alone = holding(saying(two, keys), { values: { [address]: 12 } });
    expect(values(made(typeValue(alone, at, '')))).toBeUndefined();
  });

  it('keeps a node held whose voltage is still to set', () => {
    const sizes = { 'V(vdd)': 1.8, 'R1.value': 1e4, 'M1.L': 1e-6 };
    const held = pair(
      {
        ports: ['vdd', 'in', 'out'],
        ...{ imposed: { vdd: null, in: null }, transistors: [{ ...M1, d: 'out' }], elements: [RL] },
      },
      { values: { ...sizes, 'V(in)': 0.6, 'M1.W': 1e-5 } },
    );
    const at = ['imposed', 'in'];
    expect(made(typeValue(held, at, ''))).toEqual(
      holding(held, { values: { ...sizes, 'M1.W': 1e-5 } }),
    );
    // The currents give the voltage of the output, so nothing has to hold that node.
    const both = saying(held, { imposed: { ...held.sheet.imposed, out: null } });
    const typed = made(typeValue(both, ['imposed', 'out'], '0.9'));
    expect(values(typed)!['V(out)']).toBe(0.9);
    expect(made(typeValue(typed, ['imposed', 'out'], ''))).toEqual(held);
  });

  it('writes the mark for a value that the tool finds in place of the number', () => {
    const marked = made(typeValue(two, gmId, ' find '));
    expect(marked).toEqual(holding(two, { values: { 'M1.gm_id': 'find' } }));
    expect(values(made(typeValue(marked, gmId, '12')))).toEqual({ 'M1.gm_id': 12 });
    expect(made(typeValue(marked, gmId, ''))).toEqual(two);
    // The range stays.
    const p = ota();
    const ranged = made(typeValue(p, ['transistors', 1, 'gm_id'], 'find'));
    expect(ranged.sheet).toEqual(p.sheet);
    expect(values(ranged)!.gm_id_in).toEqual({ value: 'find', range: { min: 6, max: 18 } });
    // It takes the place of an expression.
    const load = pair({ elements: [{ ...RL, value: 'V_ref/I_div' }] });
    const R = made(typeValue(load, ['elements', 0, 'value'], 'find'));
    expect(R).toEqual(pair({ elements: [RL] }, { values: { 'R1.value': 'find' } }));
    // An expression sets a value that is marked, as it sets an empty one, and so does a number.
    expect(made(typeEquation(R, 'R1 = V_ref/I_div'))).toEqual(load);
    expect(values(made(typeEquation(R, 'R1 = 10k')))).toEqual({ 'R1.value': 1e4 });
  });

  it('writes the mark at a node that is fed from outside in place of its voltage', () => {
    const p = pair({ ports: ['in'], transistors: [M1] });
    const at = ['imposed', 'in'];
    const marked = made(typeValue(p, at, 'find'));
    expect(marked).toEqual(
      saying(pair({}, { values: { 'V(in)': 'find' } }), { ...p.sheet, imposed: { in: null } }),
    );
    const typed = made(typeValue(marked, at, '0.6'));
    expect(typed).toEqual(holding(marked, { values: { 'V(in)': 0.6 } }));
    expect(made(typeValue(typed, at, 'find'))).toEqual(marked);
    expect(made(rename(marked, 'node', 'in', 'vinp'))).toMatchObject({
      sheet: { imposed: { vinp: null } },
      design: { values: { 'V(vinp)': 'find' } },
    });
  });

  it('keeps a supply with its node, under a new name and until nothing is left of the node', () => {
    const p = made(
      typeValue(pair({ transistors: [M1], elements: [RL] }), ['imposed', 'vdd'], '1.8'),
    );
    const named = made(setKey(p, ['supplies'], ['vdd']));
    expect(made(rename(named, 'node', 'vdd', 'vcc')).sheet).toMatchObject({
      supplies: ['vcc'],
      imposed: { vcc: null },
    });
    const noLoad = made(remove(named, ['elements', 0]));
    expect(noLoad.sheet.supplies).toEqual(['vdd']);
    expect(made(remove(noLoad, ['imposed', 'vdd'])).sheet).not.toHaveProperty('supplies');
    const none = made(setKey(p, ['supplies'], []));
    expect(made(remove(none, ['elements', 0])).sheet.supplies).toEqual([]);
  });

  it('refuses the mark where the number is not a choice of the designer', () => {
    const given = "This value is given, so the tool can't find it. Type a number.";
    const only = 'find stands only as the value of a choice or as the voltage of a node.';
    const p = made(typeRequirement(made(typeValue(two, ['imposed', 'in'], '0.6')), 'A0 >= 40'));
    const equation = made(typeEquation(p, 'A0 = 2*3'));
    const between: [string, string] = ['x', 'gnd'];
    const load = pair({ elements: [{ name: 'CL', kind: 'C', between, testbench: true }] });
    const supply = pair({ params: [{ name: 'VDD', owner: 'spec', unit: 'V' }] });
    for (const change of [
      typeValue(supply, ['params', 0, 'value'], 'find'),
      typeValue(p, ['checks', 0, 'rhs'], 'find'),
      typeValue(p, ['required', 'V(out)'], 'find'),
      typeRequirement(p, 'A1 >= find'),
      typeValue(load, ['elements', 0, 'value'], 'find'),
    ])
      expect(refused(change)).toBe(given);
    for (const change of [
      typeEquation(p, 'A1 = 2*find'),
      typeValue(equation, ['equations', 0, 'expr'], 'find'),
    ])
      expect(refused(change)).toBe(only);
    expect(refused(rename(supply, 'value', 'VDD', 'find'))).toBe(
      "find marks a value that the tool finds, so it can't be a name.",
    );
  });

  it('makes a bias current a choice when the tool finds it', () => {
    const elements: FileSheet['elements'] = [
      { name: 'Ib', kind: 'I', between: ['gnd', 'in'], value: 'I_b', testbench: true },
      { name: 'Il', kind: 'I', between: ['out', 'gnd'], testbench: true },
    ];
    const circuit = {
      elements,
      transistors: [
        { ...M1, d: 'in' },
        { ...M1, name: 'M2', d: 'tail' },
        { ...M1, name: 'M3', d: 'out', g: 'a', s: 'tail' },
        { ...M1, name: 'M4', d: 'vdd', g: 'b', s: 'tail' },
      ],
      ports: ['vdd', 'in', 'out', 'a', 'b'],
    };
    const I_b = { name: 'I_b', owner: 'spec', unit: 'A' } as const;
    const bias = pair({ ...circuit, params: [I_b] }, { values: { I_b: 1e-5, 'Il.value': 1e-3 } });
    const at = ['elements', 0, 'value'];
    const found = made(typeValue(bias, at, 'find'));
    expect(found.sheet.params).toEqual([{ ...I_b, owner: 'choice' }]);
    expect(values(found)).toEqual({ I_b: 'find', 'Il.value': 1e-3 });
    // Without a name, the word in the design is enough.
    const own = { ...circuit, elements: [{ ...elements[0], value: undefined }, elements[1]] };
    const plain = pair(own, { values: { 'Ib.value': 1e-5 } });
    expect(made(typeValue(plain, at, 'find'))).toEqual(
      holding(plain, { values: { 'Ib.value': 'find' } }),
    );
    // A number leaves it a choice, until it is one that the design must work over.
    const typed = made(typeValue(found, at, '20u'));
    expect(typed.sheet).toEqual(found.sheet);
    for (const [p, path, address] of [
      [typed, ['params', 0], 'I_b'],
      [made(typeValue(plain, at, '20u')), at, 'Ib.value'],
    ] as const) {
      const ranged = made(typeValue(p, [...path, 'operatingRange', 'max'], '30u'));
      expect(values(ranged)![address]).toEqual({ value: 2e-5, operatingRange: { max: 3e-5 } });
      expect(refused(typeValue(ranged, at, 'find'))).toBe('It must work over a range, so type it.');
    }
    // The application sets a load current and a supply.
    expect(refused(typeValue(bias, ['elements', 1, 'value'], 'find'))).toMatch(/is given/);
    expect(refused(typeValue(ota(), ['imposed', 'vdd'], 'find'))).toMatch(/is given/);
  });

  it('keeps the range of a number, and the name of a value with a label', () => {
    const p = ota();
    const field = ['transistors', 1, 'gm_id'];
    const typed = made(typeValue(p, field, '14'));
    expect(linesBeside(text(typed), text(p))).toEqual([
      '    "gm_id_in": { "value": 14, "range": { "min": 6, "max": 18 } },',
    ]);
    expect(refused(typeValue(p, field, '2*gm_id_ld'))).toBe(
      'gm_id_in has a range, so it takes a number. Remove the range first.',
    );
    const low = made(typeValue(p, ['params', 11, 'range', 'min'], ''));
    const noRange = made(typeValue(low, ['params', 11, 'range', 'max'], ''));
    expect(values(noRange)!.gm_id_in).toBe(12);
    const equation = made(typeValue(noRange, field, '2*gm_id_ld'));
    expect(values(equation)).not.toHaveProperty('gm_id_in');
    expect(equation.sheet.equations!.at(-1)).toEqual({
      name: 'gm_id_in',
      label: 'gm/ID of in',
      expr: '2*gm_id_ld',
      unit: 'S/A',
    });
    // The name is the one of an equation then, so a number stands in the field itself.
    const back = made(typeValue(equation, field, '12'));
    expect(values(back)!['in.gm_id']).toBe(12);
    const ranged = made(typeValue(made(typeValue(two, L1, '1u')), [...L1, 'range', 'max'], '2u'));
    expect(refused(typeValue(ranged, L1, '2*Lmin'))).toBe(
      'L of M1 has a range, so it takes a number. Remove the range first.',
    );
  });

  it('keeps the value of a component beside the component', () => {
    const p = pair({ elements: [RL] });
    const field = ['elements', 0, 'value'];
    const number = made(typeValue(p, field, '10k'));
    expect(number).toEqual(holding(p, { values: { 'R1.value': 1e4 } }));
    const equation = made(typeValue(number, field, 'V_ref/I_div'));
    expect(equation).toEqual(pair({ elements: [{ ...RL, value: 'V_ref/I_div' }] }));
    expect(made(typeValue(equation, field, ''))).toEqual(p);
    expect(made(typeValue(equation, field, '10k'))).toEqual(number);
  });

  it('takes a voltage at a node, and a number that a block is given', () => {
    const node = made(typeValue(two, ['required', 'V(out)'], '0.9 V'));
    expect(node.sheet).toEqual({ ...two.sheet, required: { 'V(out)': null } });
    expect(values(node)).toEqual({ 'V(out)': 0.9 });
    expect(made(typeValue(node, ['required', 'V(out)'], ''))).toEqual(two);
    // Another quantity that the design must reach has a unit of its own.
    expect(values(made(typeValue(two, ['required', 'M1.id'], '5u')))).toEqual({ 'M1.id': 5e-6 });

    const copy = {
      ...pair().sheet,
      ports: ['out'],
      params: [{ name: 'I_ref', owner: 'choice', unit: 'A', displayUnit: 'µA' } as const],
    };
    const block = { name: 'bias', ref: 'mirror', ports: { out: 'x' } };
    const parent = pair({ blocks: [block], sheets: [{ name: 'mirror', sheet: copy }] });
    const field = ['blocks', 0, 'params', 'I_ref'];
    const given = made(typeValue(parent, field, '20'));
    expect(given).toEqual(holding(parent, { values: { 'bias.I_ref': 2e-5 } }));
    // A tie to this sheet takes the place of the number, and gives it up again.
    const tied = made(typeValue(given, field, '2*I_x'));
    expect(tied).toEqual(saying(parent, { blocks: [{ ...block, params: { I_ref: '2*I_x' } }] }));
    expect(made(typeValue(tied, field, '20'))).toEqual(given);
  });

  it('takes the numbers of a range, in the unit of the value', () => {
    const file = made(typeValue(two, L1, '1u'));
    const end = (which: string): EntryPath => [...L1, 'range', which];
    const low = made(typeValue(file, end('min'), '150n'));
    const both = made(typeValue(low, end('max'), '2 µm'));
    expect(both).toEqual(
      holding(two, { values: { 'M1.L': { value: 1e-6, range: { min: 1.5e-7, max: 2e-6 } } } }),
    );
    const one = made(typeValue(both, end('min'), ''));
    expect(values(one)).toEqual({ 'M1.L': { value: 1e-6, range: { max: 2e-6 } } });
    expect(made(typeValue(one, end('max'), ''))).toEqual(file);
    // The range stays when the number goes.
    expect(values(made(typeValue(both, L1, '')))).toEqual({
      'M1.L': { range: { min: 1.5e-7, max: 2e-6 } },
    });
    expect(refused(typeValue(file, end('min'), '1 V'))).toBe('1 V is not a number in m.');
    // The design has no expression, so the sheet doesn't get a name for the value either.
    expect(refused(typeValue(file, end('min'), 'M2.L/2'))).toBe(
      'The tool searches in this range, so each end is a number. Type a number.',
    );
  });

  it('gives a value a name where an end of its range is an expression', () => {
    const p = pair(
      { ports: ['vdd', 'in'], transistors: [M1], imposed: { vdd: null, in: null } },
      { values: { 'V(vdd)': 1.8, 'V(in)': 0.6 } },
    );
    const path = ['imposed', 'in', 'operatingRange', 'max'];
    const next = made(typeValue(p, path, 'V(vdd)/2'));
    expect(next.sheet).toEqual({
      ...p.sheet,
      params: [{ name: 'V_in', owner: 'spec', unit: 'V', operatingRange: { max: 'V(vdd)/2' } }],
      imposed: { vdd: null, in: 'V_in' },
    });
    expect(values(next)).toEqual({ 'V(vdd)': 1.8, V_in: 0.6 });
    // A number then stands in the design, and the name stays.
    const number = made(typeValue(next, ['params', 0, 'operatingRange', 'max'], '0.8'));
    expect(number.sheet.params).toEqual([{ name: 'V_in', owner: 'spec', unit: 'V' }]);
    expect(values(number)!.V_in).toEqual({ value: 0.6, operatingRange: { max: 0.8 } });
  });

  it('makes a choice an equation when an expression is typed, and removes one that nothing reads', () => {
    const p = pair(
      {
        params: [
          { name: 'CL', owner: 'choice', unit: 'F' },
          { name: 'SR', owner: 'choice', unit: 'V/s' },
        ],
        equations: [{ name: 'I_tail', expr: 'SR*CL' }],
      },
      { values: { CL: 1e-11, SR: 1e7 } },
    );
    const change = typeValue(p, ['params', 0, 'value'], '2*Cpar');
    expect(change).toMatchObject({ path: ['equations', 1] });
    expect(made(change)).toMatchObject({
      sheet: {
        params: [{ name: 'SR' }],
        equations: [{ name: 'I_tail' }, { name: 'CL', expr: '2*Cpar' }],
      },
      design: { values: { SR: 1e7 } },
    });
    const cleared = made(typeValue(p, ['params', 1, 'value'], ''));
    expect(cleared).toEqual(holding(p, { values: { CL: 1e-11 } }));
    const alone = made(remove(p, ['equations', 0]));
    expect(made(typeValue(alone, ['params', 1, 'value'], ''))).toEqual(
      pair({ params: [p.sheet.params![0]] }, { values: { CL: 1e-11 } }),
    );
  });

  it('keeps the values that were found, and gives them the new names', () => {
    const found = { for: 'x', values: { 'M1.gm_id': 13, 'V(in)': 0.6 } };
    const p = pair({ transistors: [M1] }, { values: { 'M1.gm_id': 'find' }, found });
    // `for` says that they are of another design, so they count again once the number goes.
    const typed = made(typeValue(p, gmId, '14'));
    expect(typed.design.found).toEqual(found);
    expect(made(typeValue(typed, gmId, 'find'))).toEqual(p);
    const renamed = made(rename(made(rename(p, 'part', 'M1', 'M5')), 'node', 'in', 'vinp'));
    expect(renamed.design.found!.values).toEqual({ 'M5.gm_id': 13, 'V(vinp)': 0.6 });
  });

  it('holds V_DS of the simplified circuit at a size, and at V_GS without one', () => {
    const name = 'no-channel-length-modulation';
    const ignored = pair({ transistors: [M1, M2] }, { simplifications: { M2: [name] } });
    const path = ['transistors', 1, 'simplifications', 0, 'vds'];
    const held = (text: string, p = ignored): Pair => made(typeValue(p, path, text));
    const at = (vds: number) => holding(ignored, { simplifications: { M2: [{ name, vds }] } });
    expect(held('600m')).toEqual(at(0.6));
    // The table of a p-channel transistor has negative voltages, and a size has no sign.
    expect(held('-0.6 V')).toEqual(at(0.6));
    expect(held('', at(0.6))).toEqual(ignored);
    // One that reads the sheet stands there.
    const read = held('VDD/2');
    expect(read.sheet.transistors![1]).toEqual({
      ...M2,
      simplifications: [{ name, vds: 'VDD/2' }],
    });
    expect(read.design.simplifications).toBeUndefined();
    expect(held('0.6', read)).toEqual(at(0.6));
    expect(refused(typeValue(ignored, path, '3 A'))).toBe('3 A is not a number in V.');
    const whole = pair({}, { simplifications: [name] });
    expect(made(typeValue(whole, path.slice(2), '0.3')).design.simplifications).toEqual([
      { name, vds: 0.3 },
    ]);
  });

  it('takes the headroom as a voltage, and the text of an equation as it is', () => {
    const p = pair(
      { equations: [{ name: 'a', expr: 'b' }] },
      { headroom: { min: 0.1, kind: 'advisory' } },
    );
    expect(made(typeValue(p, ['headroom', 'min'], '50 mV'))).toEqual(
      holding(p, { headroom: { min: 0.05, kind: 'advisory' } }),
    );
    const read = made(typeValue(p, ['headroom', 'min'], '2*V_t'));
    expect([read.sheet.headroom, read.design.headroom]).toEqual([
      { min: '2*V_t', kind: 'advisory' },
      undefined,
    ]);
    expect(made(typeValue(p, ['equations', 0, 'expr'], ' 2*(b ')).sheet.equations![0].expr).toBe(
      '2*(b',
    );
    expect(refused(typeValue(p, ['equations', 0, 'expr'], ''))).toMatch(/expr/);
  });
});

describe('a line', () => {
  const T0 = { name: 'T0', expr: 'beta*A_ea' };
  const p = pair({ equations: [T0] });
  const T0_min = { id: 'T0_min', kind: 'critical', lhs: 'T0', op: '>=' } as const;

  it('adds a requirement, with the number of its limit in the design', () => {
    const next = made(typeRequirement(p, 'T0 >= 45 dB'));
    expect(next.sheet).toEqual({ ...p.sheet, checks: [{ ...T0_min, displayUnit: 'dB' }] });
    expect(limits(next)!.T0_min).toBeCloseTo(177.83, 2);
    expect(readSheet(next.sheet, next.design).lines!.params).toMatchObject([
      { unit: 'V/V', value: limits(next)!.T0_min },
    ]);
  });

  it('keeps the limit in decibels where the result is in decibels', () => {
    const decibels = pair({ equations: [{ name: 'T0', expr: '20*log10(beta*A_ea)' }] });
    const next = made(typeRequirement(decibels, '45 dB <= T0'));
    expect([next.sheet.checks, limits(next)]).toEqual([[T0_min], { T0_min: 45 }]);
  });

  it('takes the unit of the result', () => {
    const unit = pair({ equations: [{ name: 'GBW', expr: 'gm/CL', unit: 'Hz' }] });
    expect(limits(made(typeRequirement(unit, 'GBW > 10M')))).toEqual({ GBW_min: 1e7 });
    expect(limits(made(typeRequirement(unit, 'M1.vdsat <= 200 mV')))).toEqual({
      M1_vdsat_max: 0.2,
    });
    // A result that has no unit gets a value with the unit of its limit.
    const other = made(typeRequirement(unit, 'x <= 200 mV'));
    expect(other.sheet.params).toEqual([{ name: 'x_max', owner: 'spec', unit: 'V' }]);
    expect(values(other)).toEqual({ x_max: 0.2 });
    expect(refused(typeRequirement(unit, 'GBW >= 3 V'))).toBe('3 V is not a number in Hz.');
  });

  it.each([
    ['A = dB(x)', 'T0 = A - 3', 45, undefined],
    ['A = x*y', 'T0 = A*2', 177.827941003892, 'dB'],
  ])('keeps a limit of 45 dB with %s and %s, in each order', (A, T0, value, displayUnit) => {
    const x = pair(
      {
        params: [
          { name: 'x', owner: 'spec' },
          { name: 'y', owner: 'spec' },
        ],
      },
      { values: { x: 9, y: 9 } },
    );
    const steps: ((p: Pair) => Change)[] = [
      (p) => typeEquation(p, A),
      (p) => typeEquation(p, T0),
      (p) => typeRequirement(p, 'T0 >= 45 dB'),
    ];
    for (const order of ['012', '021', '102', '120', '201', '210']) {
      const next = [...order].reduce((p, i) => made(steps[Number(i)](p)), x);
      expect(next.sheet.checks).toEqual([{ ...T0_min, ...(displayUnit ? { displayUnit } : {}) }]);
      expect(limits(next)).toEqual({ T0_min: value });
      expect(next.sheet.params).toEqual(x.sheet.params);
    }
  });

  it('keeps a limit where it is when the result changes to decibels and back', () => {
    const ratio = made(typeRequirement(made(typeEquation(pair(), 'T0 = 2*3')), 'T0 >= 45 dB'));
    const decibels = made(typeEquation(ratio, 'T0 = dB(2*3)', ['equations', 0]));
    expect([decibels.sheet.checks, limits(decibels)]).toEqual([[T0_min], { T0_min: 45 }]);
    expect(made(typeValue(decibels, ['equations', 0, 'expr'], '2*3'))).toEqual(ratio);

    // A limit with a range has the name of a value, and the range follows too.
    const T0_low = { name: 'T0_min', owner: 'spec', unit: 'V/V', displayUnit: 'dB' } as const;
    const range = pair(
      {
        equations: ratio.sheet.equations,
        params: [T0_low],
        checks: [{ ...T0_min, rhs: 'T0_min' }],
      },
      { values: { T0_min: { value: 100, operatingRange: { max: 1000 } } } },
    );
    const other = made(typeEquation(range, 'T0 = dB(2*3)', ['equations', 0]));
    expect(other.sheet.params).toEqual([{ name: 'T0_min', owner: 'spec', unit: 'dB' }]);
    expect(values(other)).toEqual({ T0_min: { value: 40, operatingRange: { max: 60 } } });
    expect(made(typeValue(other, ['equations', 0, 'expr'], '2*3'))).toEqual(range);

    // A number without a unit was typed for the ratio.
    const plain = made(typeRequirement(pair({ equations: ratio.sheet.equations }), 'T0 >= 100'));
    expect(limits(made(typeEquation(plain, 'T0 = dB(2*3)', ['equations', 0])))).toEqual({
      T0_min: 40,
    });
    const low = holding(ratio, { requirements: { T0_min: -3 } });
    expect(refused(typeEquation(low, 'T0 = dB(2*3)', ['equations', 0]))).toBe(
      'The limit of T0 has no value in dB. Change it first.',
    );
  });

  it('keeps an angle where it is, and leaves a limit that the designer named', () => {
    // The sheet has a name for the limit while nothing says the unit of its result.
    const angle = made(typeRequirement(pair(), 'PM >= 60 deg'));
    expect(angle.sheet.params).toEqual([{ name: 'PM_min', owner: 'spec', unit: 'deg' }]);
    const degrees = made(typeEquation(angle, 'PM = 180 - deg(atan(2))'));
    expect(degrees.sheet.params).toBeUndefined();
    expect(limits(degrees)).toEqual({ PM_min: 60 });
    const radians = made(typeEquation(angle, 'PM = pi - atan(2)'));
    expect([radians.sheet.params, limits(radians)]).toEqual([
      undefined,
      { PM_min: 1.0471975511966 },
    ]);
    const named = pair(
      {
        params: [{ name: 'gain', owner: 'spec', unit: 'dB' }],
        checks: [{ id: 'a', kind: 'critical', lhs: 'T0', op: '>=', rhs: 'gain' }],
      },
      { values: { gain: 45 } },
    );
    const next = made(typeEquation(named, 'T0 = 2*3'));
    expect([next.sheet.params, next.design]).toEqual([named.sheet.params, named.design]);
  });

  it('leaves a limit that another equation reads', () => {
    const limited = pair(
      {
        params: [{ name: 'A_min', owner: 'spec' }],
        equations: [
          { name: 'A', expr: '2*50' },
          { name: 'm', expr: 'A_min*2' },
        ],
        checks: [{ id: 'A_min', kind: 'critical', lhs: 'A', op: '>=', rhs: 'A_min' }],
      },
      { values: { A_min: 40 } },
    );
    const row = ['equations', 0];
    expect(made(typeEquation(limited, 'A = dB(2*50)', row)).design).toEqual(limited.design);
    const alone = made(remove(limited, ['equations', 1]));
    expect(limits(made(typeEquation(alone, 'A = dB(2*50)', row)))).toEqual({
      A_min: expect.closeTo(20 * Math.log10(40), 10),
    });
  });

  it('follows the equation of a result past the unit beside it, and into a block', () => {
    const stated = pair({ equations: [{ name: 'T0', expr: 'dB(3)', unit: 'dB' }] });
    const limit = made(typeRequirement(stated, 'T0 >= 45 dB'));
    const ratio = made(typeEquation(limit, 'T0 = 2*3', ['equations', 0]));
    expect(ratio.sheet.equations).toEqual([{ name: 'T0', expr: '2*3' }]);
    expect(ratio.sheet.checks).toEqual([{ ...T0_min, displayUnit: 'dB' }]);
    expect(limits(ratio)!.T0_min).toBeCloseTo(177.83, 2);

    const amp = (expr: string): FileSheet => ({
      ...pair().sheet,
      ...{ equations: [{ name: 'A0', expr }], provides: ['A0'] },
    });
    const parent = pair({
      blocks: [{ name: 'amp', ref: 'x' }],
      sheets: [{ name: 'x', sheet: amp('dB(3)') }],
    });
    const inBlock = made(typeRequirement(parent, 'amp.A0 >= 40 dB'));
    expect(limits(inBlock)).toEqual({ amp_A0_min: 40 });
    const next = made(setKey(inBlock, ['sheets', 0, 'sheet'], amp('3')));
    expect(limits(next)).toEqual({ amp_A0_min: 100 });
    expect(next.sheet.checks).toMatchObject([{ displayUnit: 'dB' }]);
  });

  it('adds a requirement without a limit, with an expression, or with zero', () => {
    const open = made(typeRequirement(p, 'T0'));
    expect(open).toEqual(saying(p, { checks: [T0_min] }));
    expect(limits(made(typeRequirement(open, 'T0 >= 40', ['checks', 0])))).toEqual({ T0_min: 40 });
    const next = made(typeRequirement(p, 'T0 <= 2*A_max'));
    expect(next.sheet.checks).toMatchObject([{ id: 'T0_max', op: '<=', rhs: '2*A_max' }]);
    expect(next.design).toEqual(p.design);
    // A result that is compared with 0 has no limit that a design chooses.
    const zero = made(typeRequirement(p, 'T0 >= 0'));
    expect(zero).toEqual(saying(p, { checks: [{ ...T0_min, rhs: 0 }] }));
    expect(made(typeRequirement(zero, 'T0 >= 5', ['checks', 0]))).toEqual(
      pair({ equations: [T0], checks: [T0_min] }, { requirements: { T0_min: 5 } }),
    );
  });

  it('gives a second requirement on the same result its own name', () => {
    const twice = made(typeRequirement(made(typeRequirement(p, 'T0 >= 45')), 'T0 >= 50'));
    expect(limits(twice)).toEqual({ T0_min: 45, T0_min_2: 50 });
    expect(twice.sheet.checks).toMatchObject([{ id: 'T0_min' }, { id: 'T0_min_2' }]);
  });

  it('puts a requirement in the place of another one', () => {
    const first = made(typeRequirement(p, 'T0 >= 45'));
    const noted = made(setKey(first, ['checks', 0, 'note'], 'for the error'));
    const limit = made(typeRequirement(noted, 'T0 >= 50', ['checks', 0]));
    expect(limit).toEqual(holding(noted, { requirements: { T0_min: 50 } }));
    const advisory = made(setKey(limit, ['checks', 0, 'kind'], 'advisory'));
    const other = made(typeRequirement(advisory, 'PM >= 60', ['checks', 0]));
    expect(other).toEqual(
      pair(
        {
          equations: [T0],
          checks: [{ ...noted.sheet.checks![0], id: 'PM_min', lhs: 'PM' }],
        },
        { requirements: { PM_min: { limit: 60, kind: 'advisory' } } },
      ),
    );
    const own = saying(limit, { checks: [{ ...limit.sheet.checks![0], id: 'stability' }] });
    const named = holding(own, { requirements: { stability: 50 } });
    expect(made(typeRequirement(named, 'PM <= 2*PM_low', ['checks', 0]))).toEqual(
      pair({
        equations: [T0],
        checks: [{ ...own.sheet.checks![0], lhs: 'PM', op: '<=', rhs: '2*PM_low' }],
      }),
    );
  });

  it('leaves a requirement out of the design, and counts it again with a limit', () => {
    const first = made(typeRequirement(p, 'T0 >= 45'));
    const rhs = ['checks', 0, 'rhs'];
    const out = made(typeValue(first, rhs, 'none'));
    expect(out).toEqual(holding(first, { requirements: { T0_min: { limit: 45, kind: 'none' } } }));
    expect(filled(out).checks).toMatchObject([{ kind: 'none', rhs: 45 }]);
    expect(made(typeValue(out, rhs, '45'))).toEqual(first);
    expect(limits(made(typeRequirement(out, 'T0 <= 60', ['checks', 0])))).toEqual({ T0_max: 60 });
  });

  describe('with =', () => {
    const T0_equal = { ...T0_min, id: 'T0_equal', op: '==' } as const;
    const row = ['checks', 0];
    const ofDesign = ({ design }: Pair) => design.requirements;

    it('is a requirement, and the design has its tolerance', () => {
      const exact = made(typeRequirement(p, 'T0 = 45'));
      expect(exact).toEqual(
        pair({ equations: [T0], checks: [T0_equal] }, { requirements: { T0_equal: 45 } }),
      );
      const within = made(typeRequirement(exact, 'T0 = 45 ± 1 %', row));
      expect(within.sheet).toEqual(exact.sheet);
      expect(ofDesign(within)).toEqual({ T0_equal: { limit: 45, tolPct: 1 } });
      expect(made(typeRequirement(p, 'T0 = 45 +- 1 %'))).toEqual(within);
      // The line says everything, so one without a tolerance takes it away.
      expect(made(typeRequirement(within, 'T0 = 45', row))).toEqual(exact);
      const open = made(typeRequirement(p, 'T0 = 2*A ± 2 %'));
      expect([open.sheet.checks![0].rhs, ofDesign(open)]).toEqual([
        '2*A',
        { T0_equal: { tolPct: 2 } },
      ]);
    });

    it('takes the tolerance in its own field', () => {
      const exact = made(typeRequirement(p, 'T0 = 45'));
      const at = [...row, 'tolPct'];
      const within = made(typeValue(exact, at, '1'));
      expect(ofDesign(within)).toEqual({ T0_equal: { limit: 45, tolPct: 1 } });
      expect(made(typeValue(exact, at, '1 %'))).toEqual(within);
      expect(made(typeValue(within, at, ''))).toEqual(exact);
      expect(refused(typeValue(within, at, '10 mV'))).toMatch(/^± takes a percentage\. Write one/);
      // The tolerance of the sheet is that of each design that has none.
      const ofSheet = saying(within, { checks: [{ ...T0_equal, tolPct: 3 }] });
      expect(filled(ofSheet).checks).toMatchObject([{ tolPct: 1 }]);
      expect(filled(made(typeValue(ofSheet, at, ''))).checks).toMatchObject([{ tolPct: 3 }]);
    });

    it('gets another sign, and keeps its limit, its kind and its label', () => {
      const typed = made(typeRequirement(p, 'T0 = 45.123456789 ± 1 %'));
      const labelled = made(setKey(typed, [...row, 'label'], 'loop gain'));
      const advisory = made(setKey(labelled, [...row, 'kind'], 'advisory'));
      const least = made(setSign(advisory, row, '>='));
      expect(least).toEqual(
        pair(
          { equations: [T0], checks: [{ ...T0_min, label: 'loop gain' }] },
          { requirements: { T0_min: { limit: 45.123456789, kind: 'advisory' } } },
        ),
      );
      const most = made(setSign(least, row, '<='));
      expect(ofDesign(most)).toEqual({ T0_max: { limit: 45.123456789, kind: 'advisory' } });
      expect(made(setSign(most, row, '<='))).toEqual(most);
      // A name that the designer gave stays, and so does the limit of the sheet.
      const own = pair({ equations: [T0], checks: [{ ...T0_min, id: 'loop', rhs: '2*A' }] });
      expect(made(setSign(own, row, '==')).sheet.checks).toEqual([
        { ...T0_equal, id: 'loop', rhs: '2*A' },
      ]);
      const second = made(typeRequirement(made(typeRequirement(p, 'T0 >= 1')), 'T0 <= 9'));
      expect(ofDesign(made(setSign(second, ['checks', 1], '>=')))).toEqual({
        T0_min: 1,
        T0_min_2: 9,
      });
      expect(refused(setSign(p, row, '<='))).toBe('This entry is no longer in the sheet.');
    });

    it('gives the name of its limit in the sheet the new sign too', () => {
      const T0_target = { name: 'T0_min', owner: 'spec', label: 'target' } as const;
      const named = pair(
        { params: [T0_target], equations: [T0], checks: [{ ...T0_min, rhs: 'T0_min' }] },
        { values: { T0_min: 45 } },
      );
      const most = made(setSign(named, row, '<='));
      expect(most.sheet.checks).toMatchObject([{ id: 'T0_max', op: '<=', rhs: 'T0_max' }]);
      expect(most.design.values).toEqual({ T0_max: 45 });
    });
  });

  it('says why a line is no requirement', () => {
    expect(refused(typeRequirement(p, '45 dB >= 40'))).toMatch(/Write the name of a result/);
    expect(refused(typeRequirement(p, '1 <= T0 <= 2'))).toMatch(/one limit/);
  });

  it('adds an equation, replaces one, and refuses a second one of the same name', () => {
    const next = made(typeEquation(p, 'beta = R2/(R1 + R2)'));
    expect(next.sheet.equations).toEqual([T0, { name: 'beta', expr: 'R2/(R1 + R2)' }]);
    const labelled = made(setKey(next, ['equations', 0, 'label'], 'loop gain'));
    const row = ['equations', 0];
    expect(made(typeEquation(labelled, 'T = beta*A', row)).sheet.equations![0]).toEqual({
      name: 'T',
      label: 'loop gain',
      expr: 'beta*A',
    });
    expect(refused(typeEquation(next, 'T0 = 5'))).toBe('T0 is defined already.');
    expect(refused(typeEquation(next, 'beta = 5*a', row))).toBe('beta is defined already.');
    expect(refused(typeEquation(next, 'M7.gm = 5'))).toMatch(/M7\.gm can't be a name/);
    expect(refused(typeEquation(next, 'M1__gm = 5'))).toMatch(/M1__gm can't be a name/);
    expect(refused(typeEquation(next, 'T0'))).toMatch(/Write a name/);
  });

  it('sends a quantity of the circuit to its own place', () => {
    const next = made(add(pair(), 'transistors', M1));
    expect(refused(typeEquation(next, 'M1 = 3'))).toBe('M1 is a transistor.');
    expect(refused(typeEquation(next, 'M1.gm = 2*x'))).toBe('Type it in the row of M1.');
    expect(refused(typeEquation(next, `V(${M1.d}) = 1.5`))).toBe('Type the voltage at the node.');
    expect(refused(typeEquation(next, 'V(nosuch) = 1.5'))).toBe('This sheet has no node nosuch.');
  });

  it('puts an expression at a component that is open', () => {
    const open = made(add(p, 'elements', RL));
    const change = typeEquation(open, 'R1 = V_ref/I_div');
    expect(change).toMatchObject({ path: ['elements', 0, 'value'] });
    expect(made(change)).toEqual(saying(p, { elements: [{ ...RL, value: 'V_ref/I_div' }] }));
    const set = made(typeValue(open, ['elements', 0, 'value'], '1k'));
    expect(refused(typeEquation(set, 'R1 = V_ref/I_div'))).toBe('R1 is defined already.');
  });

  it('puts a new equation under the one that reads it', () => {
    const lines = ['T0 = beta*A_ea', 'PM = 180 - x', 'A_ea = 2*G', 'gain = 3*x', 'beta = R2/R1'];
    const next = lines.reduce((p, line) => made(typeEquation(p, line)), pair());
    expect(next.sheet.equations!.map((e) => e.name)).toEqual(['T0', 'beta', 'A_ea', 'PM', 'gain']);
  });

  it('renames an equation everywhere when only its name changes', () => {
    const next = made(typeRequirement(made(typeEquation(p, 'A_ea = 2*x')), 'A_ea >= 40'));
    const renamed = made(typeEquation(next, 'A1 = 2*x', ['equations', 1]));
    expect(renamed).toMatchObject({
      sheet: {
        equations: [{ expr: 'beta*A1' }, { name: 'A1', expr: '2*x' }],
        checks: [{ id: 'A1_min', lhs: 'A1' }],
      },
      design: { requirements: { A1_min: 40 } },
    });
    // With another expression it is another equation, so T0 still reads A_ea.
    const other = made(typeEquation(next, 'A1 = 3*x', ['equations', 1]));
    expect(other.sheet.equations).toMatchObject([
      { expr: 'beta*A_ea' },
      { name: 'A1', expr: '3*x' },
    ]);
    for (const line of ['T0 = 2*x', 'T0 = 3*x'])
      expect(refused(typeEquation(next, line, ['equations', 1]))).toBe('T0 is defined already.');
  });

  it('puts another name in place of one that nothing defines', () => {
    const next = made(typeRequirement(made(typeEquation(p, 'a = Aea + 1')), 'Aea >= 40'));
    const meant = made(replaceMissing(next, 'Aea', 'A_ea'));
    expect(meant.sheet.equations).toMatchObject([{ expr: 'beta*A_ea' }, { expr: 'A_ea + 1' }]);
    expect(meant.sheet.checks).toMatchObject([{ lhs: 'A_ea' }]);
    expect(refused(replaceMissing(next, 'T0', 'A_ea'))).toBe('T0 is defined already.');
  });
});

describe('a line with one number', () => {
  const pole = { name: 'pole', label: 'load pole', expr: '1/(2*pi*Rout*CL)', unit: 'Hz' };
  const p = pair({ equations: [pole] });

  it('is a value of the sheet, with its number in the design', () => {
    const next = typeEquation(p, 'CL = 10 pF');
    expect(next).toMatchObject({ path: ['params', 0, 'value'] });
    expect(made(next)).toEqual(
      pair(
        { equations: [pole], params: [{ name: 'CL', owner: 'choice', unit: 'F' }] },
        { values: { CL: 1e-11 } },
      ),
    );
    const plain = made(typeEquation(p, 'n = 3'));
    expect([plain.sheet.params, values(plain)]).toEqual([
      [{ name: 'n', owner: 'choice' }],
      { n: 3 },
    ]);
    expect(made(typeEquation(p, 'x = 2 - 1')).sheet.equations).toHaveLength(2);
  });

  it('goes to the value that is open, also to that of a component', () => {
    const open = made(add(p, 'elements', RL));
    const next = typeEquation(open, 'R1 = 10 k');
    expect(next).toMatchObject({ path: ['elements', 0, 'value'] });
    expect(made(next)).toEqual(holding(open, { values: { 'R1.value': 1e4 } }));
    expect(refused(typeEquation(open, 'R1 = 10 pF'))).toBe('10 pF is not a number in Ω.');

    const C1 = { ...RL, name: 'C1', kind: 'C', value: 'CL' } as const;
    const params: FileParam[] = [{ name: 'CL', label: 'load', owner: 'spec', unit: 'F' }];
    const load = pair({ params, elements: [C1] });
    for (const line of ['CL = 10 pF', 'C1 = 10 pF'])
      expect(made(typeEquation(load, line))).toEqual(holding(load, { values: { CL: 1e-11 } }));
  });

  it('leaves a value that is there', () => {
    const set = made(typeEquation(p, 'CL = 4.7 µF'));
    expect(refused(typeEquation(set, 'CL = 10 pF'))).toBe('CL is 4.7\u00a0µF already.');
    expect(refused(typeEquation(set, 'pole = 10 MHz'))).toBe('pole is defined already.');
    const by = pair({ elements: [{ ...RL, value: 'V_out/I_d' }] });
    expect(refused(typeEquation(by, 'R1 = 1k'))).toBe('R1 is V_out/I_d already.');
    const typed = pair({ elements: [RL] }, { values: { 'R1.value': 2000 } });
    expect(refused(typeEquation(typed, 'R1 = 1k'))).toBe('R1 is 2\u00a0kΩ already.');

    // The number can still take its place, as if it were typed in the field of the value.
    expect(fixOf(typeEquation(set, 'CL = 10 pF'))).toEqual({
      line: 'CL = 10 pF',
      use: '10 pF',
      pair: made(typeValue(set, ['params', 0, 'value'], '10 pF')),
    });
    expect(fixOf(typeEquation(by, 'R1 = 1k')).pair).toEqual(
      made(typeValue(by, ['elements', 0, 'value'], '1k')),
    );
    expect(hasFix(typeEquation(set, 'CL = 10 V'))).toBe(false);
    expect(hasFix(typeEquation(set, 'pole = 10 MHz'))).toBe(false);
  });

  it('takes the place of an equation, with its label and its unit', () => {
    const row = ['equations', 0];
    const label = 'load pole';
    const next = made(typeEquation(p, 'pole = 10M', row));
    expect(next).toEqual(
      pair(
        { params: [{ name: 'pole', label, owner: 'choice', unit: 'Hz' }] },
        { values: { pole: 1e7 } },
      ),
    );
    expect(refused(typeEquation(p, 'pole = 3 V', row))).toBe('3 V is not a number in Hz.');
    expect(made(typeEquation(p, 'V_x = 3 V', row))).toEqual(
      pair(
        { params: [{ name: 'V_x', label, owner: 'choice', unit: 'V' }] },
        { values: { V_x: 3 } },
      ),
    );
    const gain = pair({ equations: [{ name: 'A', expr: 'dB(x)', unit: 'dB' }] });
    expect(made(typeEquation(gain, 'A = 100', row))).toEqual(
      pair({ params: [{ name: 'A', owner: 'choice' }] }, { values: { A: 100 } }),
    );
  });
});

describe('removing a transistor', () => {
  const M3 = { ...M1, name: 'M3', d: 'y' };
  const M9 = { ...M1, name: 'M9', d: 'z' };
  const sizes = { 'M1.L': 1e-6, 'M1.gm_id': 12 };
  const withoutM1 = (keys: Partial<FileSheet>, held: Partial<FileDesign> = {}): Pair =>
    made(remove(pair(keys, { values: sizes, ...held }), ['transistors', 0]));

  it('gives its size to the first one that has the same, and the others follow that one', () => {
    const next = withoutM1({
      transistors: [
        M1,
        { ...M9, L: 'M1.L', W: '4*M1.W' },
        { ...M2, L: 'M1.L', W: 'M1.W' },
        { ...M3, L: 'M1.L', W: 'M1.W' },
      ],
      equations: [{ name: 'A', expr: 'M1.gm*Rout' }],
    });
    expect(next).toEqual(
      pair(
        {
          transistors: [{ ...M9, L: 'M2.L', W: '4*M2.W' }, M2, { ...M3, L: 'M2.L', W: 'M2.W' }],
          equations: [{ name: 'A', expr: 'M1.gm*Rout' }],
        },
        { values: { 'M2.L': 1e-6, 'M2.gm_id': 12 } },
      ),
    );
  });

  it('gives a second placement also its table, its region and its headroom', () => {
    const keys = {
      transistors: [
        { ...M1, region: 'triode', label: 'left', note: 'x' },
        { ...M2, label: 'right', placed: 'M1' },
        { ...M3, placed: 'M1' },
      ],
    } as const;
    const headroom = { min: 0.05, kind: 'advisory' } as const;
    const next = withoutM1(
      { transistors: [...keys.transistors] },
      { tables: { M1: 'lvt' }, headroom: { M1: headroom } },
    );
    expect(next).toEqual(
      pair(
        {
          transistors: [
            { ...M2, region: 'triode', label: 'right' },
            { ...M3, placed: 'M2' },
          ],
        },
        {
          values: { 'M2.L': 1e-6, 'M2.gm_id': 12 },
          ...{ tables: { M2: 'lvt' }, headroom: { M2: headroom } },
        },
      ),
    );
    // A headroom that reads the sheet stands there.
    const read = withoutM1({
      transistors: [
        { ...M1, headroom: { min: 'M1.vov/4', kind: 'advisory' } },
        { ...M2, placed: 'M1' },
      ],
    });
    expect(read.sheet.transistors).toEqual([
      { ...M2, headroom: { min: 'M2.vov/4', kind: 'advisory' } },
    ]);
  });

  it('gives them to a second placement before one that is tied to its size', () => {
    const next = withoutM1({
      transistors: [M1, { ...M3, L: 'M1.L', W: 'M1.W', region: 'triode' }, { ...M2, placed: 'M1' }],
    });
    // M2 stays in saturation, as M1 was.
    expect(next).toEqual(
      pair(
        { transistors: [{ ...M3, L: 'M2.L', W: 'M2.W', region: 'triode' }, M2] },
        { values: { 'M2.L': 1e-6, 'M2.gm_id': 12 } },
      ),
    );
  });

  it('leaves the region and the headroom of one that states its own size', () => {
    const next = withoutM1({
      transistors: [
        { ...M1, region: 'none' },
        { ...M2, L: 'M1.L', W: 'M1.W' },
      ],
    });
    expect(next.sheet.transistors).toEqual([M2]);
  });

  it('gives each quantity that sizes it, and none that belongs to its nodes', () => {
    const next = withoutM1(
      {
        transistors: [
          { ...M1, W: '20*M1.L', id: 'I_b' },
          { ...M2, L: 'M1.L', W: 'M1.W' },
        ],
      },
      { values: { 'M1.L': 1e-6, 'M1.vds': 0.4 } },
    );
    expect(next).toEqual(
      pair({ transistors: [{ ...M2, W: '20*M2.L', id: 'I_b' }] }, { values: { 'M2.L': 1e-6 } }),
    );
    // What the other one states for itself stays.
    const twice = withoutM1(
      { transistors: [M1, { ...M2, L: 'M1.L', W: 'M1.W' }] },
      { values: { ...sizes, 'M1.id': 1e-6, 'M2.id': 2e-6 } },
    );
    expect(values(twice)).toEqual({ 'M2.id': 2e-6, 'M2.L': 1e-6, 'M2.gm_id': 12 });
  });

  it('opens what only it gave, where no other one has its size', () => {
    const bias = { name: 'bias', params: { L_ref: 'M1.L', W_ref: 'M1.W' } };
    const next = withoutM1({
      params: [{ name: 'L_x', owner: 'choice' }],
      transistors: [
        M1,
        { ...M9, L: 'M1.L', W: '4*M1.W' },
        { ...M2, L: 'L_x', W: 'M1.W' },
        { ...M3, L: 'L_x', gm_id: 'M1.gm_id' },
        { ...M3, name: 'M4', type: 'p', L: 'M1.L', W: 'M1.W' },
      ],
      blocks: [bias],
    });
    expect(next.sheet.transistors).toEqual([
      M9,
      { ...M2, L: 'L_x' },
      { ...M3, L: 'L_x' },
      { ...M3, name: 'M4', type: 'p', L: 'M9.L' },
    ]);
    expect(values(next)).toEqual({ 'M9.L': 1e-6, 'M3.gm_id': 12 });
    // A block without a value for W_ref would take the one of its own sheet.
    expect(next.sheet.blocks).toEqual([{ ...bias, params: { L_ref: 'M9.L', W_ref: 'M1.W' } }]);
  });

  it.each(Object.keys(EXAMPLES) as (keyof typeof EXAMPLES)[])('is never refused in %s', (name) => {
    const p = parts(name);
    for (const [i, gone] of p.sheet.transistors!.entries()) {
      const next = made(remove(p, ['transistors', i]));
      expect(readSheet(next.sheet, next.design).findings).toEqual([]);
      const states = next.sheet.transistors!.map(({ note: _, ...states }) => states);
      expect(JSON.stringify(states)).not.toMatch(new RegExp(`\\b${gone.name}\\.`));
      expect(Object.keys(values(next)!).filter((at) => at.startsWith(`${gone.name}.`))).toEqual([]);
    }
  });

  it('leaves the numbers that the designer named', () => {
    const params: FileParam[] = [
      { name: 'L_in', owner: 'choice' },
      { name: 'gm_id_in', owner: 'choice' },
    ];
    const held = { values: { L_in: 1e-6, gm_id_in: 12 } };
    const next = withoutM1(
      {
        params,
        transistors: [
          { ...M1, L: 'L_in', gm_id: 'gm_id_in' },
          { ...M2, L: 'L_in', W: 'M1.W' },
        ],
      },
      held,
    );
    expect(next).toEqual(
      pair({ params, transistors: [{ ...M2, L: 'L_in', gm_id: 'gm_id_in' }] }, held),
    );
  });
});

describe('removing a block', () => {
  const inner = {
    ...pair().sheet,
    params: [
      { name: 'I_ref', owner: 'choice' },
      { name: 'L_ref', owner: 'choice' },
      { name: 'W', owner: 'choice' },
    ] as FileParam[],
    transistors: [{ ...M1, name: 'ref', L: 'L_ref' }],
    provides: ['ref.W', 'ref.L'],
  };
  const a = { name: 'a', ref: 'x', note: 'left', ports: { vb: 'n1' }, params: { L_ref: 'L_a' } };
  const b = { name: 'b', placed: 'a', ports: { vb: 'n2' } };
  const d = { name: 'd', ref: 'x', params: { W: 'a.ref.W' } };
  const p = pair(
    {
      params: [{ name: 'L_a', owner: 'choice' }],
      blocks: [a, b, { name: 'c', placed: 'a' }, d],
      transistors: [{ ...M1, L: 'a.ref.L', W: '2*a.ref.W', id: 'a.ref.id' }],
      equations: [{ name: 'y', expr: 'a.ref.gm + a.ref.W' }],
      sheets: [{ name: 'x', sheet: inner }],
    },
    {
      values: { 'a.I_ref': 1e-6, L_a: 2e-6, 'd.I_ref': 3e-6 },
      tables: { 'a.ref': 'hvt', 'd.ref': 'lvt' },
    },
  );

  it('gives its sheet, its values and its tables to the first copy, and the others follow', () => {
    const next = made(remove(p, ['blocks', 0]));
    expect(next).toEqual(
      pair(
        {
          ...p.sheet,
          blocks: [
            { name: 'b', ref: 'x', ports: { vb: 'n2' }, params: { L_ref: 'L_a' } },
            { name: 'c', placed: 'b' },
            { name: 'd', ref: 'x', params: { W: 'b.ref.W' } },
          ],
          // Both have one size, but each has its own current.
          transistors: [{ ...M1, L: 'b.ref.L', W: '2*b.ref.W', id: 'a.ref.id' }],
        },
        {
          values: { 'b.I_ref': 1e-6, L_a: 2e-6, 'd.I_ref': 3e-6 },
          tables: { 'b.ref': 'hvt', 'd.ref': 'lvt' },
        },
      ),
    );
  });

  it('leaves a copy of a copy on the first block', () => {
    const chain = saying(p, { blocks: [a, b, { name: 'c', placed: 'b' }] });
    expect(made(remove(chain, ['blocks', 1])).sheet.blocks).toEqual([
      a,
      { name: 'c', placed: 'a' },
    ]);
  });

  it('removes a copy alone, and the sheet with the last block of it', () => {
    const one = made(remove(made(remove(p, ['blocks', 2])), ['blocks', 1]));
    expect(one).toEqual(saying(p, { blocks: [a, d] }));
    const none = made(remove(made(remove(one, ['blocks', 1])), ['blocks', 0]));
    expect([none.sheet.blocks, none.sheet.sheets]).toEqual([undefined, undefined]);
    expect(none.sheet.transistors).toEqual(p.sheet.transistors);
    expect([values(none), none.design.tables]).toEqual([{ L_a: 2e-6 }, undefined]);
  });
});

describe('a line about headroom', () => {
  const line = 'headroom >= 50 mV';
  const p = pair({ transistors: [M1, { ...M2, placed: 'M1' }] });

  it('is the headroom of every transistor in saturation, and no requirement of the list', () => {
    const next = typeRequirement(p, line);
    expect(next).toMatchObject({ path: ['headroom'] });
    expect(made(next)).toEqual(holding(p, { headroom: { min: 0.05, kind: 'critical' } }));
    const advisory = made(setKey(made(next), ['headroom', 'kind'], 'advisory'));
    for (const row of [undefined, ['headroom']])
      expect(made(typeRequirement(advisory, 'headroom >= 80 mV', row))).toEqual(
        holding(p, { headroom: { min: 0.08, kind: 'advisory' } }),
      );
  });

  it('stands on either side of the line', () => {
    const least = made(typeRequirement(p, 'headroom >= 2*V_t'));
    expect(least).toEqual(saying(p, { headroom: { min: '2*V_t', kind: 'critical' } }));
    expect(made(typeRequirement(p, '2*V_t <= headroom'))).toEqual(least);
    expect(made(typeRequirement(p, '50 mV <= headroom'))).toEqual(made(typeRequirement(p, line)));
    expect(made(typeRequirement(p, 'V_m <= M1.headroom'))).toEqual(
      made(typeRequirement(p, 'M1.headroom >= V_m')),
    );
    expect(fixOf(typeRequirement(p, '2*V_t >= headroom'))).toMatchObject({
      use: 'headroom >= 2*V_t',
      pair: least,
    });
  });

  it('is that of one transistor after its name', () => {
    const next = typeRequirement(p, 'M1.headroom >= 100 mV');
    expect(next).toMatchObject({ path: ['transistors', 0, 'headroom'] });
    expect(made(next)).toEqual(holding(p, { headroom: { M1: { min: 0.1, kind: 'critical' } } }));
    const second = typeRequirement(p, 'M2.headroom >= 100 mV');
    expect(refused(second)).toBe('M2 has the headroom of M1. Write M1.headroom.');
    const line = 'M1.headroom >= 100 mV';
    expect(fixOf(second)).toEqual({ line, use: line, pair: made(next) });
    expect(hasFix(typeRequirement(p, 'M2.headroom <= 100 mV'))).toBe(false);
    const round = pair({ transistors: [{ ...M1, placed: 'M1' }] });
    expect(hasFix(typeRequirement(round, 'M1.headroom >= 100 mV'))).toBe(false);
    expect(refused(typeRequirement(p, 'M3.headroom >= 100 mV'))).toBe('This sheet has no M3.');
  });

  it('says why it states no headroom', () => {
    const low = 'Headroom needs a lower limit.';
    expect(refused(typeRequirement(p, 'headroom <= 50 mV'))).toBe(low);
    expect(refused(typeRequirement(p, 'headroom == 50 mV'))).toBe(low);
    expect(fixOf(typeRequirement(p, 'headroom <= 50 mV'))).toEqual({
      line,
      use: line,
      pair: made(typeRequirement(p, line)),
    });
    expect(refused(typeRequirement(p, 'headroom'))).toMatch(/Write a limit/);
    expect(refused(typeRequirement(p, 'headroom >= 5 A'))).toBe('5 A is not a number in V.');
  });

  it('is about the value or the equation of that name where the sheet has one', () => {
    const own = pair({ equations: [{ name: 'headroom', expr: 'V_out - V_min' }] });
    const next = made(typeRequirement(own, line));
    expect(next.design.headroom).toBeUndefined();
    expect(next.sheet.checks).toMatchObject([{ id: 'headroom_min', lhs: 'headroom' }]);
    expect(made(typeRequirement(own, '2*V_t <= headroom')).sheet.checks).toMatchObject([
      { lhs: '2*V_t', op: '<=', rhs: 'headroom' },
    ]);
  });

  it('takes the place of another requirement, and gives it up', () => {
    const gain = made(typeRequirement(p, 'gain >= 40'));
    const advisory = made(setKey(gain, ['checks', 0, 'kind'], 'advisory'));
    const next = made(typeRequirement(advisory, line, ['checks', 0]));
    expect(next).toEqual(holding(p, { headroom: { min: 0.05, kind: 'advisory' } }));
    const one = made(typeRequirement(next, 'M1.headroom >= 0.1', ['headroom']));
    expect(one.design.headroom).toEqual({ M1: { min: 0.1, kind: 'advisory' } });
    const back = typeRequirement(one, 'gain >= 40', ['transistors', 0, 'headroom']);
    expect(back).toMatchObject({ path: ['checks', 0] });
    expect(made(back).sheet.checks).toMatchObject([{ id: 'gain_min', kind: 'advisory' }]);
    expect(made(back).design).toEqual(gain.design);
  });
});

describe('adding and removing', () => {
  const p = pair({ transistors: [M1] });

  it('adds a part, with the numbers of its fields in the design', () => {
    const next = made(add(p, 'transistors', { ...M2, L: 1e-6, W: 'M1.W' }));
    expect(next).toEqual(
      pair({ transistors: [M1, { ...M2, W: 'M1.W' }] }, { values: { 'M2.L': 1e-6 } }),
    );
    expect(made(remove(next, ['transistors', 1]))).toEqual(p);
    const value = made(add(p, 'params', { name: 'k', owner: 'choice', value: 3, unit: '1' }));
    expect(value).toEqual(
      pair(
        { ...p.sheet, params: [{ name: 'k', owner: 'choice', unit: '1' }] },
        { values: { k: 3 } },
      ),
    );
  });

  it('puts an entry at a place in its list', () => {
    const change = add(p, 'transistors', M2, 0);
    expect(made(change).sheet.transistors).toEqual([M2, M1]);
    expect(change).toMatchObject({ path: ['transistors', 0] });
  });

  it('adds a component whose value is still to be set', () => {
    const next = made(add(p, 'elements', RL));
    expect(next).toEqual(saying(p, { elements: [RL] }));
    expect(made(remove(next, ['elements', 0]))).toEqual(p);
  });

  it('refuses a name that is there already, or that is no name', () => {
    expect(refused(add(p, 'transistors', { ...M2, name: 'M1' }))).toBe(
      'M1 is a part of the circuit already.',
    );
    expect(refused(add(p, 'elements', { ...RL, name: 'M1' }))).toBe(
      'M1 is a part of the circuit already.',
    );
    for (const name of ['M 1', '1M', 'M__1', 'a.b'])
      expect(refused(add(p, 'transistors', { ...M2, name }))).toContain(`${name} can't be a name`);
    expect(refused(add(p, 'transistors', { ...M2, d: 'a b' }))).toContain("can't be a name");
    const check = { id: 'a.b', kind: 'critical', lhs: 'M1.gm', op: '>=', rhs: 1e-3 } as const;
    expect(refused(add(p, 'checks', check))).toBe(
      "a.b can't be a name, because a dot is not allowed in one. Write a-b, for example.",
    );
    const operator = "or is a logical operator, so it can't be a name.";
    expect(refused(add(p, 'transistors', { ...M2, name: 'or' }))).toBe(operator);
    expect(refused(typeEquation(p, 'or = 2'))).toBe(operator);
  });

  it('leaves what reads a removed part, and a length that another one has', () => {
    const tied = pair(
      {
        transistors: [M1, { ...M2, L: 'M1.L' }],
        equations: [{ name: 'gain', expr: 'M1.gm*Rout' }],
      },
      { values: { 'M1.L': 1e-6, 'M1.gm_id': 12 } },
    );
    expect(made(remove(tied, ['transistors', 0]))).toEqual(
      pair({ transistors: [M2], equations: tied.sheet.equations }, { values: { 'M2.L': 1e-6 } }),
    );
  });

  it('removes the value of a component also where an equation reads it', () => {
    const equations = [{ name: 'pole', expr: '1/(2*pi*R1*C)' }];
    const own = pair({ elements: [RL], equations }, { values: { 'R1.value': 1e3 } });
    const param: FileParam = { name: 'R1', owner: 'choice' };
    const named = pair(
      { params: [param], elements: [{ ...RL, value: 'R1' }], equations },
      { values: { R1: 1e3 } },
    );
    for (const read of [own, named])
      expect(made(remove(read, ['elements', 0]))).toEqual(pair({ equations }));
  });

  it('removes the copy of a sheet with the last block that uses it', () => {
    const block = { name: 'b1', ref: 'x' };
    const two = pair({
      blocks: [block, { ...block, name: 'b2' }],
      sheets: [
        { name: 'x', sheet: pair().sheet },
        { name: 'other', sheet: pair().sheet },
      ],
    });
    const one = made(remove(two, ['blocks', 0]));
    expect(one.sheet.sheets).toHaveLength(2);
    expect(made(remove(one, ['blocks', 0])).sheet.sheets).toEqual([two.sheet.sheets![1]]);
  });

  it('refuses a path that leads to nothing', () => {
    const gone = 'This entry is no longer in the sheet.';
    expect(refused(remove(p, ['transistors', 1]))).toBe(gone);
    expect(refused(remove(p, ['imposed', 'vdd']))).toBe(gone);
    expect(refused(setKey(p, ['transistors', 3, 'd'], 'x'))).toBe(gone);
    expect(refused(typeValue(p, ['transistors', 1, 'L'], '1u'))).toBe(gone);
    expect(refused(typeEquation(p, 'a = 2', ['equations', 0]))).toBe(gone);
    expect(refused(typeRequirement(p, 'a >= 2', ['checks', 0]))).toBe(gone);
  });

  it('refuses a key that the entry needs, or a value that it cannot hold', () => {
    expect(refused(setKey(p, ['transistors', 0, 'type'], undefined))).toMatch(/type/);
    expect(refused(setKey(p, ['transistors', 0, 'region'], 'off'))).toMatch(/takes/);
    expect(refused(setKey(p, ['title'], undefined))).toMatch(/title/);
  });

  it('gives a requirement another name, with its limit', () => {
    const gain = made(typeRequirement(p, 'gain >= 40'));
    const named = made(setKey(gain, ['checks', 0, 'id'], 'gain-spec'));
    expect([named.sheet.checks, limits(named)]).toMatchObject([
      [{ id: 'gain-spec', lhs: 'gain' }],
      { 'gain-spec': 40 },
    ]);
  });

  it('keeps the name that a library has for the sheet', () => {
    const own = pair({}, { sheet: 'otas/stage' });
    expect(made(setKey(own, ['title'], 'my stage'))).toMatchObject({
      sheet: { title: 'my stage' },
      design: { sheet: 'otas/stage' },
    });
  });

  it('keeps the title of a design that has one of its own', () => {
    const own = pair({}, { title: 'low noise' });
    expect(made(setKey(own, ['title'], 'stage')).design).toMatchObject({
      title: 'low noise',
      sheet: 'stage',
    });
  });
});

describe('numbers by their addresses', () => {
  const p = pair(
    {
      params: [
        { name: 'VDD', owner: 'spec', unit: 'V', label: 'supply' },
        { name: 'e', owner: 'choice', value: 'find' },
      ],
      transistors: [{ ...M1, d: 'out', g: 'in' }],
      imposed: { vdd: 'VDD', in: null },
      checks: [{ id: 'gain', kind: 'critical', lhs: 'M1.gm', op: '>=' }],
    },
    { values: { VDD: 1.8, 'M1.gm_id': { value: 'find', range: { min: 5, max: 20 } } } },
  );

  it('stand in the design, and an address that the sheet lacks is left out', () => {
    const next = made(setNumbers(p, { VDD: 1.2, 'M1.gm_id': 12, 'gain:limit': 1e-3, 'M9.L': 1 }));
    expect(next.sheet).toBe(p.sheet);
    expect([values(next), limits(next)]).toEqual([
      { VDD: 1.2, 'M1.gm_id': { value: 12, range: { min: 5, max: 20 } } },
      { gain: 1e-3 },
    ]);
  });

  it('take the place of a value that the sheet leaves to the tool, and go again', () => {
    const next = made(setNumbers(p, { e: 0.1, VDD: undefined }));
    expect(next.sheet.params![1]).toEqual({ name: 'e', owner: 'choice' });
    expect(values(next)).toMatchObject({ e: 0.1 });
    expect(values(next)).not.toHaveProperty('VDD');
  });

  it('have a place in the sheet, also for the end of a range', () => {
    const place = (...path: EntryPath) => placeInSheet(p.sheet, path);
    expect(place('values', 'VDD')).toEqual(['params', 0, 'value']);
    expect(place('values', 'VDD', 'operatingRange', 'min')).toEqual([
      ...['params', 0, 'operatingRange', 'min'],
    ]);
    expect(place('values', 'M1.gm_id', 'range', 'max')).toEqual([
      ...['transistors', 0, 'gm_id', 'range', 'max'],
    ]);
    expect(place('requirements', 'gain')).toEqual(['checks', 0, 'rhs']);
    expect(place('tables', 'M1')).toEqual(['transistors', 0]);
    expect(place('headroom', 'M1', 'min')).toEqual(['transistors', 0, 'headroom', 'min']);
    expect(place('Wf')).toEqual(['Wf']);
    expect([place('values', 'M9.L'), place('tables', 'M9')]).toEqual([undefined, undefined]);
  });

  it('get a name in the sheet with the word that says what they are', () => {
    const next = made(
      typeWord(holding(p, { values: { 'V(in)': 0.9 } }), ['imposed', 'in'], 'bias'),
    );
    const name = next.sheet.imposed!.in as string;
    expect(next.sheet.params).toContainEqual({ name, label: 'bias', owner: 'spec', unit: 'V' });
    expect(values(next)).toEqual({ [name]: 0.9 });
    const supply = made(typeWord(p, ['imposed', 'vdd'], ' core supply '));
    expect(supply.sheet.params![0]).toMatchObject({ name: 'VDD', label: 'core supply' });
    expect(made(typeWord(p, ['imposed', 'vdd'], '')).sheet.params![0]).not.toHaveProperty('label');
    expect(made(typeWord(p, ['imposed', 'in'], ''))).toEqual(p);
  });
});

describe('the numbers of an example', () => {
  const params: FileParam[] = [{ name: 'VDD', owner: 'spec', unit: 'V' }];
  const { sheet } = pair({ params, transistors: [M1] });
  const example = { sheet, design: { ...emptyPair(sheet).design, title: 'example' } };
  example.design.values = { VDD: 1.8, 'M1.gm_id': 16 };
  example.design.tables = { M1: 'nfet' };

  it('go into a design that has none, which keeps its title and its tables', () => {
    const own = emptyPair(sheet, 'otas/stage');
    own.design.tables = { M1: 'nfet_lvt' };
    expect(isEmpty(own.design)).toBe(true);
    const { design } = made(takeExample(own, example));
    expect(design).toEqual({ ...own.design, values: example.design.values });
    expect(isEmpty(design)).toBe(false);
  });

  it('stay out where the sheet is without the transistor or the value', () => {
    const { params: _, ...without } = sheet;
    const { design } = made(takeExample(emptyPair(without), example));
    expect(design.values).toEqual({ 'M1.gm_id': 16 });
  });
});

it('finds a transistor that states its drain current by its name', () => {
  const p = pair(
    {
      params: [{ name: 'I_x', owner: 'choice', unit: 'A' }],
      transistors: [{ ...M1, id: 'I_x' }],
      equations: [{ name: 'gain', expr: 'M1.gm' }],
    },
    { values: { I_x: 1e-6 } },
  );
  expect(refused(add(p, 'transistors', { ...M2, name: 'M1' }))).toBe(
    'M1 is a part of the circuit already.',
  );
  const renamed = made(rename(p, 'part', 'M1', 'M5'));
  expect(renamed.sheet.transistors).toEqual([{ ...M1, name: 'M5', id: 'I_x' }]);
  expect(renamed.sheet.equations![0].expr).toBe('M5.gm');
  const id = ['transistors', 0, 'id'];
  const typed = made(typeValue(p, id, 'I_x*1.1'));
  expect(typed).toEqual(saying(p, { transistors: [{ ...M1, id: 'I_x*1.1' }] }));
  expect(values(made(typeValue(typed, id, '2u')))).toEqual({ I_x: 1e-6, 'M1.id': 2e-6 });
});

describe('the direction of a current', () => {
  const M1 = { name: 'M1', type: 'n', d: 'in', g: 'ck', s: 'out', b: 'gnd', L: 1.8e-7 } as const;
  const M2 = {
    name: 'M2',
    type: 'n',
    d: 'out',
    g: 'rst',
    s: 'ref',
    b: 'gnd',
    placed: 'M1',
  } as const;
  const switches = (over: object = {}): Pair =>
    pair({ transistors: [{ ...M1, ...over }, M2] }, { values: { 'M1.W': 1e-6 } });
  const entry = ({ sheet }: Pair, i = 0): object => sheet.transistors![i];

  it('has the region of the first placement, and saturation where none is stated', () => {
    const { sheet } = switches();
    expect(['M1', 'M2'].map((name) => regionOf(sheet, name))).toEqual(['saturation', 'saturation']);
    const { sheet: other } = switches({ region: 'none' });
    expect(['M1', 'M2'].map((name) => regionOf(other, name))).toEqual(['none', 'none']);
    expect(regionOf(sheet, 'M9')).toBe('saturation');
  });

  it('gets the mark, and triode in place of saturation', () => {
    const before = switches();
    const marked = made(setBothWays(before, 'M1', true));
    expect(entry(marked)).toEqual({ ...M1, region: 'triode', bidirectional: true });
    expect(values(marked)).toEqual(values(before));
    // The region stays where the mark goes away, because it is a statement of its own.
    expect(entry(made(setBothWays(marked, 'M1', false)))).toEqual({ ...M1, region: 'triode' });
  });

  it('keeps a region that allows the mark, and gives a second placement none', () => {
    expect(entry(made(setBothWays(switches({ region: 'none' }), 'M1', true)))).toEqual({
      ...{ ...M1, region: 'none', bidirectional: true },
    });
    const second = made(setBothWays(switches({ region: 'triode' }), 'M2', true));
    expect(entry(second, 1)).toEqual({ ...M2, bidirectional: true });
    expect(entry(second)).toEqual({ ...M1, region: 'triode' });
  });

  it('turns with the drain and the source of the drawing', () => {
    const before = switches({ region: 'triode' });
    const swapped = made(swapEnds(before, 'M1'));
    expect(entry(swapped)).toEqual({ ...M1, region: 'triode', d: 'out', s: 'in' });
    expect(entry(made(swapEnds(swapped, 'M1')))).toEqual(entry(before));
    expect(entry(swapped, 1)).toEqual(M2);
  });

  it('is refused for a transistor that is gone', () => {
    for (const change of [setBothWays(switches(), 'M9', true), swapEnds(switches(), 'M9')])
      expect(change).toHaveProperty('refused');
  });
});

describe('a transistor that is untied', () => {
  /** The OTA with an ideal tail current, where one input or the output is held at a typed voltage. */
  const stage = (over: Partial<FileSheet>, held: FileDesign['values']): Pair => {
    const { sheet, design } = ota();
    const { transistors = [], blocks: _, sheets: __, required: ___, ...rest } = sheet;
    return pair(
      {
        ...rest,
        transistors: transistors.filter(({ name }) => name !== 'tail'),
        elements: [
          ...sheet.elements!,
          { name: 'Itail', kind: 'I', between: ['tail', 'gnd'], value: 'I_tail' },
        ],
        ...over,
      },
      { values: { ...design.values, ...held } },
    );
  };
  const byOutput = stage(
    { imposed: { vdd: 'VDD', vinp: null, vinn: null }, required: { 'V(out)': 'V_out_dc' } },
    { 'V(vinp)': 1.1, 'V(vinn)': { value: 'find', range: { min: 0.5, max: 1.5 } } },
  );
  const byInputs = stage(
    { imposed: { vdd: 'VDD', vinp: null, vinn: null } },
    { 'V(vinp)': 1.1, 'V(vinn)': 1.1 },
  );

  /** What is one too many in a sheet, and what is left to set. */
  const countOf = ({ sheet, design }: Pair) => {
    const { tooMany, left } = countStatements(readSheet(sheet, design).lines!);
    return { tooMany: tooMany.length, left: left.map(({ at }) => `${at.name}.${at.key}`) };
  };
  const indexOf = ({ sheet }: Pair, name: string): number =>
    sheet.transistors!.findIndex((t) => t.name === name);
  /** The pair with one transistor untied, and what that transistor states then. */
  const without = (p: Pair, name: string) => {
    const next = made(untie(p, [indexOf(p, name)]));
    const { L, W, gm_id } = filled(next).transistors![indexOf(next, name)] as FileSized;
    return { next, states: { L, W, gm_id } };
  };

  it('has its width left to set where a mirror gives its gate voltage and an input is to find', () => {
    const { next, states } = without(byOutput, 'ld');
    expect(states).toEqual({ L: 5e-7, W: undefined, gm_id: undefined });
    expect(values(next)).toEqual({ ...values(byOutput), 'ld.L': 5e-7 });
    expect([countOf(byOutput), countOf(next)]).toEqual([
      { tooMany: 0, left: [] },
      { tooMany: 0, left: ['ld.W'] },
    ]);
  });

  it('has its width left to set where both gates of a pair are typed', () => {
    const { next, states } = without(byInputs, 'inr');
    expect(states).toEqual({ L: 5e-7, W: undefined, gm_id: undefined });
    expect([countOf(byInputs), countOf(next)]).toEqual([
      { tooMany: 0, left: [] },
      { tooMany: 0, left: ['inr.W'] },
    ]);
  });

  it('has a length of its own where it takes only that from another one', () => {
    const p = pair(
      { transistors: [M1, { ...M2, L: 'M1.L' }] },
      { values: { 'M1.L': 1e-6, 'M2.gm_id': 12 } },
    );
    expect(made(untie(p, [1]))).toEqual(
      pair({ transistors: [M1, M2] }, { values: { ...values(p), 'M2.L': 1e-6 } }),
    );
  });

  it('keeps the gm/ID that sets its width, also beside a fault from before', () => {
    const twice = made(typeValue(byOutput, ['imposed', 'vinn'], '1.1'));
    expect(countOf(twice).tooMany).toBe(1);
    for (const p of [byOutput, twice])
      expect(without(p, 'inr').states).toEqual({ L: 5e-7, W: undefined, gm_id: 12 });
  });
});

describe('the factor of a width that is taken from another transistor', () => {
  const mirror = pair(
    {
      transistors: [
        { ...M1, d: 'in' },
        { ...M2, g: 'in', L: 'M1.L', W: '2*M1.W' },
      ],
    },
    { values: { 'M1.L': 1e-6, 'M1.W': 2e-6 } },
  );
  const widthOf = ({ sheet }: Pair): unknown => (sheet.transistors!.at(-1) as FileSized).W;
  const typedFactor = (p: Pair, text: string): Pair => made(typeFactor(p, 1, text));
  const found = typedFactor(mirror, 'find');
  const factor = { name: 'm_M2', owner: 'choice', unit: '1' };

  it('is a number or an expression in the width itself', () => {
    expect(widthOf(typedFactor(mirror, '4'))).toBe('4*M1.W');
    expect(widthOf(typedFactor(mirror, '1'))).toBe('M1.W');
    expect(widthOf(typedFactor(mirror, ' '))).toBe('M1.W');
    expect(widthOf(typedFactor(mirror, 'k + 1'))).toBe('(k + 1)*M1.W');
    expect(typedFactor(mirror, '4').design).toEqual(mirror.design);
    for (const text of ['0', '-2'])
      expect(refused(typeFactor(mirror, 1, text))).toBe('The ratio must be above 0.');
    expect(refused(typeFactor(mirror, 1, '2 V'))).not.toBe('');
    expect(refused(typeFactor(mirror, 0, '2'))).not.toBe('');
  });

  it('has a name where the tool finds it, because its range belongs to it', () => {
    expect(widthOf(found)).toBe('m_M2*M1.W');
    expect([found.sheet.params, values(found)!.m_M2]).toEqual([[factor], 'find']);
    const lowest = ['params', 0, 'range', 'min'];
    for (const change of [typeValue(found, lowest, '0'), typeFactor(found, 1, '-1')])
      expect(refused(change)).toBe('The ratio must be above 0.');
    const ranged = made(typeValue(found, lowest, '1'));
    expect(values(ranged)!.m_M2).toEqual({ value: 'find', range: { min: 1 } });
    // A number then takes the place of the word, and an empty field makes the two widths equal.
    expect(values(typedFactor(ranged, '3'))!.m_M2).toEqual({ value: 3, range: { min: 1 } });
    expect(widthOf(typedFactor(ranged, ''))).toBe('M1.W');
    expect(typedFactor(found, '')).toEqual(typedFactor(mirror, ''));
  });

  it('goes with the width, and follows the name of the transistor', () => {
    const typed = made(typeValue(found, ['transistors', 1, 'W'], '3u'));
    expect(typed.sheet.params).toBeUndefined();
    expect(values(typed)).toEqual({ ...values(mirror), 'M2.W': 3e-6 });
    const { sheet, design } = made(remove(found, ['transistors', 1]));
    expect([sheet.params, design]).toEqual([undefined, mirror.design]);
    expect(made(remove(found, ['transistors', 0])).sheet.params).toBeUndefined();
    const renamed = made(rename(found, 'part', 'M2', 'M8'));
    expect(renamed.sheet.params).toEqual([{ ...factor, name: 'm_M8' }]);
    expect(widthOf(renamed)).toBe('m_M8*M1.W');
    expect(values(renamed)!.m_M8).toBe('find');
  });

  it('goes into a width of its own when the transistor is untied', () => {
    const widthAfter = (p: Pair): unknown => {
      const { sheet, design } = made(untie(p, [1]));
      expect([sheet.params, sheet.transistors![1]]).toEqual([undefined, { ...M2, g: 'in' }]);
      expect(design.values!['M2.L']).toBe(1e-6);
      return design.values!['M2.W'];
    };
    expect(widthAfter(mirror)).toBe(4e-6);
    expect(widthAfter(found)).toBe('find');
    expect(widthAfter(typedFactor(found, '3'))).toBe(6e-6);
    // An expression stays one, and it keeps its parentheses.
    const { sheet } = made(untie(typedFactor(mirror, 'k + 1'), [1]));
    expect(sheet.transistors![1]).toMatchObject({ W: '(k + 1)*0.000002' });
    const open = made(typeValue(mirror, ['transistors', 0, 'W'], 'find'));
    expect(widthAfter(open)).toBe('find');
  });

  it('keeps a value that the designer named', () => {
    const named = made(add(mirror, 'params', { name: 'k', owner: 'choice', value: 3, unit: '1' }));
    const scaled = typedFactor(named, 'k');
    expect(widthOf(scaled)).toBe('k*M1.W');
    expect(values(typedFactor(scaled, 'find'))!.k).toBe('find');
    expect(made(typeValue(scaled, ['transistors', 1, 'W'], '')).sheet.params![0].name).toBe('k');
  });
});

describe('renaming', () => {
  it('changes a transistor everywhere, with the numbers of its fields', () => {
    const p = pair(
      {
        ports: ['in', 'x', 'out'],
        transistors: [M1, { ...M2, L: 'M1.L', W: 'M1.W' }],
        equations: [{ name: 'gain', expr: 'M1.gm/(M1.gds + M2.gds)' }],
        checks: [{ id: 'M1_vdsat_max', kind: 'critical', lhs: 'M1.vdsat', op: '<=' }],
        metadata: { canvas: { parts: { M1: [0, 1] } } },
      },
      {
        values: { 'M1.L': 1e-6, 'M1.gm_id': 'find', 'V(M1)': 1, 'M10.L': 2e-6 },
        requirements: { M1_vdsat_max: { limit: 0.2, kind: 'advisory' } },
        ...{ tables: { M1: 'lvt' }, headroom: { M1: { min: 0.1, kind: 'critical' } } },
        ...{ goal: { min: 'M1.gm + gain' }, found: { for: 'x', values: { 'M1.gm_id': 14 } } },
        metadata: { sweeps: { 'M1.L': { min: 1e-7, max: 1e-6 } } },
      },
    );
    const next = made(rename(p, 'part', 'M1', 'in_p'));
    expect(next).toEqual(
      pair(
        {
          ports: ['in', 'x', 'out'],
          transistors: [
            { ...M1, name: 'in_p' },
            { ...M2, L: 'in_p.L', W: 'in_p.W' },
          ],
          equations: [{ name: 'gain', expr: 'in_p.gm/(in_p.gds + M2.gds)' }],
          checks: [{ id: 'in_p_vdsat_max', kind: 'critical', lhs: 'in_p.vdsat', op: '<=' }],
          metadata: { canvas: { parts: { in_p: [0, 1] } } },
        },
        {
          values: { 'in_p.L': 1e-6, 'in_p.gm_id': 'find', 'V(M1)': 1, 'M10.L': 2e-6 },
          requirements: { in_p_vdsat_max: { limit: 0.2, kind: 'advisory' } },
          ...{ tables: { in_p: 'lvt' }, headroom: { in_p: { min: 0.1, kind: 'critical' } } },
          goal: { min: 'in_p.gm + gain' },
          found: { for: 'x', values: { 'in_p.gm_id': 14 } },
          metadata: { sweeps: { 'in_p.L': { min: 1e-7, max: 1e-6 } } },
        },
      ),
    );
    expect(made(rename(next, 'part', 'in_p', 'M1'))).toEqual(p);
  });

  it.each([
    ['part', 'in', 'M1'],
    ['part', 'bias', 'ref'],
    ['part', 'CL', 'C_load'],
    ['value', 'CL', 'C_load'],
    ['value', 'Av', 'gain'],
    ['value', 'L_tail', 'L_1'],
    ['node', 'out', 'vout'],
    ['node', 'tail', 'com'],
  ] as const)('gives the same files after renaming the %s %s to %s and back', (kind, from, to) => {
    const p = ota();
    const there = made(rename(p, kind, from, to));
    expect(text(there)).not.toBe(text(p));
    expect(text(made(rename(there, kind, to, from)))).toBe(text(p));
  });

  it('keeps apart a value, a part and a node with one name', () => {
    const p = pair(
      {
        params: [{ name: 'in', owner: 'spec' }],
        ports: ['in'],
        transistors: [{ ...M1, d: 'gnd', name: 'in', note: 'in' }],
        equations: [{ name: 'y', expr: 'in*in.gm + V(in) - V( in )*sin(in)' }],
        metadata: {
          canvas: { parts: { in: [0, 1], M9: 'hide' }, ports: { in: ['left', 2] } },
          heading: 'in',
        },
      },
      { values: { in: 1, 'in.L': 2, 'V(in)': 3 }, metadata: { sweeps: { in: { min: 0 } } } },
    );
    const value = made(rename(p, 'value', 'in', 'x'));
    expect(value.sheet.equations![0].expr).toBe('x*in.gm + V(in) - V( in )*sin(x)');
    expect(value.sheet.metadata).toEqual(p.sheet.metadata);
    expect(value.design).toMatchObject({
      values: { x: 1, 'in.L': 2, 'V(in)': 3 },
      metadata: { sweeps: { x: { min: 0 } } },
    });
    const part = made(rename(p, 'part', 'in', 'x'));
    expect(part.sheet.equations![0].expr).toBe('in*x.gm + V(in) - V( in )*sin(in)');
    expect(part.sheet.transistors).toEqual([{ ...p.sheet.transistors![0], name: 'x' }]);
    expect(part.sheet.metadata).toEqual({
      ...p.sheet.metadata,
      canvas: { parts: { x: [0, 1], M9: 'hide' }, ports: { in: ['left', 2] } },
    });
    expect(values(part)).toEqual({ in: 1, 'x.L': 2, 'V(in)': 3 });
    const node = made(rename(p, 'node', 'in', 'x'));
    expect(node.sheet.equations![0].expr).toBe('in*in.gm + V(x) - V( x )*sin(in)');
    expect(node.sheet.transistors).toEqual([{ ...p.sheet.transistors![0], g: 'x' }]);
    expect(node.sheet.ports).toEqual(['x']);
    expect(node.sheet.metadata).toMatchObject({
      canvas: { parts: { in: [0, 1] }, ports: { x: ['left', 2] } },
    });
    expect(values(node)).toEqual({ in: 1, 'in.L': 2, 'V(x)': 3 });
  });

  it('refuses a name that is taken, and the ground', () => {
    const p = ota();
    expect(refused(rename(p, 'part', 'in', 'ld'))).toBe('ld is a part of the circuit already.');
    expect(refused(rename(p, 'value', 'Av', 'CL'))).toBe('CL is defined already.');
    expect(refused(rename(p, 'part', 'CL', 'Av'))).toBe('Av is defined already.');
    expect(refused(rename(p, 'node', 'mir', 'out'))).toMatch(/would join the two/);
    expect(refused(rename(p, 'node', 'gnd', 'vss'))).toMatch(/0 V/);
    expect(refused(rename(p, 'node', 'mir', 'gnd'))).toMatch(/0 V/);
    // A netlist reads both spellings as one node.
    expect(refused(rename(p, 'node', 'mir', 'GND'))).toMatch(/0 V/);
    expect(refused(add(p, 'transistors', { ...M1, s: 'Gnd' }))).toMatch(/0 V/);
    expect(refused(rename(p, 'part', 'M9', 'M8'))).toBe('This sheet has no M9.');
    expect(refused(rename(p, 'value', 'Av', 'A.v'))).toMatch(/can't be a name/);
  });
});

describe('the copy of a sheet', () => {
  const reference = {
    ...pair().sheet,
    ports: ['vb'],
    params: [{ name: 'I_ref', owner: 'choice', unit: 'A' }] as FileParam[],
    transistors: [
      { ...M1, name: 'ref' },
      { ...M2, name: 'spare' },
    ],
    provides: ['ref.W'],
  };
  /** The sheet of a block with another name for something in it. */
  const inside = (sheet: FileSheet, ...names: ['part' | 'value' | 'node', string, string]) =>
    made(rename({ sheet, design: pair().design }, ...names)).sheet;
  const p = pair({
    blocks: [{ name: 'bias', ref: 'x', ports: { vb: 'n1' }, params: { I_ref: 'I' } }],
    transistors: [{ ...M1, W: 'bias.ref.W' }],
    sheets: [{ name: 'x', sheet: reference }],
  });
  const place = ['sheets', 0, 'sheet'];

  it('can change where this sheet does not read it', () => {
    const next = inside(reference, 'part', 'spare', 'M2');
    expect(made(setKey(p, place, next)).sheet.sheets![0].sheet).toEqual(next);
  });

  it.each([
    ['part', 'ref', 'M1', 'ref.W'],
    ['value', 'I_ref', 'I', 'I_ref'],
    ['node', 'vb', 'gate', 'vb'],
  ] as const)('refuses to rename its %s %s, which this sheet reads', (kind, from, to, read) => {
    expect(refused(setKey(p, place, inside(reference, kind, from, to)))).toContain(
      `uses ${read} of bias`,
    );
  });

  it('has the table of a transistor inside it, in the design', () => {
    const top = pair({ ...p.sheet, transistors: [M1, M2] });
    const both = made(setTable(top, ['M1', 'bias.ref'], 'lvt'));
    expect(both).toEqual(holding(top, { tables: { M1: 'lvt', 'bias.ref': 'lvt' } }));
    // The calculation reads it there.
    const one = made(setTable(p, ['bias.ref'], 'lvt'));
    const [bias] = readSheet(one.sheet, one.design).lines!.blocks;
    expect(bias.doc!.transistors.map((t) => t.device)).toEqual(['lvt', undefined]);
    expect(made(setTable(one, ['bias.ref'], ''))).toEqual(p);
    expect(refused(setTable(top, ['bias.ref', 'gone'], 'lvt'))).toBe(
      'This entry is no longer in the sheet.',
    );
  });

  it('loses the numbers of what it no longer has', () => {
    const held = holding(p, { values: { 'bias.spare.L': 1e-6, 'bias.ref.L': 2e-6 } });
    const next = made(setKey(held, place, inside(reference, 'part', 'spare', 'M2')));
    expect(values(next)).toEqual({ 'bias.ref.L': 2e-6 });
  });

  it('is changed as a sheet of its own', () => {
    expect(refused(setKey(p, [...place, 'title'], 'y'))).toMatch(/by itself/);
    expect(refused(typeValue(p, [...place, 'params', 0, 'value'], '2u'))).toMatch(/by itself/);
  });
});

describe('any change', () => {
  const PLACES = [
    ['title'],
    ['params', 0, 'value'],
    ['params', 9, 'operatingRange', 'min'],
    ['params', 11, 'range', 'max'],
    ['imposed', 'vdd'],
    ['imposed', 'vinp', 'operatingRange', 'max'],
    ['required', 'V(out)'],
    ['transistors', 0, 'W'],
    ['transistors', 1, 'L'],
    ['transistors', 1, 'gm_id'],
    ['transistors', 1, 'gm_id', 'range', 'min'],
    ['transistors', 2, 'W'],
    ['elements', 0, 'value'],
    ['equations', 2, 'expr'],
    ['headroom', 'min'],
    ['checks', 0, 'rhs'],
    ['checks', 0, 'kind'],
    ['blocks', 0, 'params', 'I_ref'],
    ['blocks', 0, 'params', 'ref.L'],
    ['metadata', 'canvas', 'parts', 'in'],
    ['goal', 'min'],
    ['sheets', 0, 'sheet'],
  ] satisfies EntryPath[];
  const TEXTS = [
    ...['', '12', '0.5 µm', '45 dB', '2*L_ld', 'in.gm/CL', 'CL', 'V(out)', '(', '1 V'],
    ...['find', 'none'],
  ];
  const NAMES = ['in', 'ld', 'CL', 'Av', 'out', 'vdd', 'gnd', 'L_in', 'bias', 'st1', 'x', 'a b'];
  const LINES = [
    ...['Av >= 40 dB', 'x', 'GBW', '3 V <= Av', 'z = 2', 'z = 2*x', 'Av = 3', '', '= >='],
    ...['headroom >= 50 mV', 'in.headroom >= 0.1', 'CL = 3 pF', 'headroom', 'Av = dB(x)'],
  ];
  const ROWS = [['checks', 0], ['checks', 40], ['headroom'], ['transistors', 1, 'headroom']];

  function changeOf(p: Pair, number: () => number): Change {
    const one = <T>(list: readonly T[]): T => list[Math.floor(number() * list.length)];
    const kind = one(['part', 'value', 'node'] as const);
    const three = [0, 1, 2].filter(() => number() < 0.5);
    return one([
      () => typeValue(p, one(PLACES), one(TEXTS)),
      () => typeValue(p, one(PLACES), one(TEXTS)),
      () => setKey(p, one(PLACES), one([undefined, 5, 'x', null, {}])),
      () => rename(p, kind, one(NAMES), one(NAMES)),
      () => remove(p, one(PLACES).slice(0, 1 + Math.floor(number() * 3))),
      () => typeRequirement(p, one(LINES), one([undefined, ...ROWS])),
      () => typeEquation(p, one(LINES), one([undefined, ['equations', 0], ['equations', 40]])),
      () => add(p, 'transistors', { ...M1, name: one(NAMES), L: 1e-6 }),
      () => add(p, 'elements', { ...RL, name: one(NAMES), between: ['x', 'out'] }),
      () => untie(p, three),
      () => typeFactor(p, 2, one(TEXTS)),
      () => setTable(p, [one(NAMES), 'bias.ref'], one(['', 'lvt'])),
    ])();
  }
  /** Every message of the reader, and the numbers that are left in the sheet. */
  const wrongIn = ({ sheet, design }: Pair): unknown[] => [
    ...readSheet(sheet, design).findings,
    ...Object.keys(split(sheet).design)
      .filter((key) => key !== 'title' && key !== 'sheet')
      .slice(1),
  ];

  it.each(Object.keys(EXAMPLES) as (keyof typeof EXAMPLES)[])(
    'leaves %s a sheet without numbers that can be read, or is refused',
    (name) => {
      const number = numbersFrom(1);
      let changes = 0;
      for (let run = 0; run < 20; run++) {
        let p = parts(name);
        for (let i = 0; i < 15; i++) {
          const change = changeOf(p, number);
          if ('refused' in change) {
            expect(change.refused).toMatch(/^\S.*\.$/);
            for (const fix of change.fixes ?? []) expect(wrongIn(fix.pair)).toEqual([]);
            continue;
          }
          changes++;
          p = frozen(change.pair);
          expect(wrongIn(p)).toEqual([]);
          expect(JSON.parse(writeSheet(p.sheet))).toEqual(p.sheet);
          expect(JSON.parse(writeDesign(p.design))).toEqual(p.design);
        }
      }
      expect(changes).toBeGreaterThan(60);
    },
  );

  it('does not fail on a damaged file', () => {
    const number = numbersFrom(2);
    const damage = (value: unknown, depth: number): unknown => {
      if (number() < 0.06) return [null, 5, 'x', [], {}, [null], { name: 3 }][depth % 7];
      if (Array.isArray(value)) return value.map((x) => damage(x, depth + 1));
      if (typeof value !== 'object' || value === null) return value;
      return Object.fromEntries(
        Object.entries(value).map(([key, x]) => [key, damage(x, depth + key.length)]),
      );
    };
    for (let run = 0; run < 150; run++) {
      const [sheet, design] = Object.values(parts('two-stage-ota')).map((file) => ({
        ...(damage(file, 0) as object),
        formatVersion: 3,
      }));
      const p = frozen({ sheet, design }) as Pair;
      for (let i = 0; i < 5; i++) expect(() => changeOf(p, number)).not.toThrow();
    }
  });
});
