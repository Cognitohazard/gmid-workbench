// The changes to a sheet file: what each one writes, what follows it, and what is refused. No change
// touches the file that it was given.

import { describe, expect, it } from 'vitest';
import { countStatements } from '../count';
import { standardProblems } from '../describe';
import {
  add,
  remove,
  rename,
  replaceMissing,
  setKey,
  typeEquation,
  typeFactor,
  typeRequirement,
  typeValue,
  untie,
  type Change,
} from './change';
import { at } from './entries';
import { EXAMPLES, example, numbersFrom } from './file.fixtures';
import type { FileParam, FileSheet, FileSized } from './form';
import { readSheet } from './read';
import type { EntryPath } from './text';
import { writeSheet } from './write';

/** The value, which throws where a function writes into it. */
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
}

const sheet = (keys: Partial<FileSheet>): FileSheet =>
  frozen({ formatVersion: 3, title: 't', ...keys });

function made(change: Change): FileSheet {
  if ('refused' in change) throw new Error(change.refused);
  return frozen(change.file);
}

/** The reason of a refusal, which is a sentence for the screen. The names in it count as words. */
function refused(change: Change): string {
  if (!('refused' in change)) return 'not refused';
  expect(standardProblems(change.refused.replace(/\w+(__|\.)\w+/g, 'x'))).toEqual([]);
  return change.refused;
}

/** The one change that a refusal offers instead, with the line that states it. */
function fixOf(change: Change): { line: string; use: string; file: FileSheet } {
  refused(change);
  const { fixes = [] } = change as Extract<Change, { refused: string }>;
  expect(fixes).toHaveLength(1);
  const [{ line, use, file }] = fixes;
  return { line, use, file: frozen(file) };
}
const hasFix = (change: Change): boolean => 'fixes' in change;

const ota = (): FileSheet => frozen(example('five-transistor-ota'));

const M1 = { name: 'M1', type: 'n', d: 'x', g: 'in', s: 'gnd', b: 'gnd' } as const;
const M2 = { name: 'M2', type: 'n', d: 'out', g: 'x', s: 'gnd', b: 'gnd' } as const;
const R1 = { name: 'R1', kind: 'R', between: ['out', 'vdd'] } as const;

/** The lines of a text that another one doesn't have. */
const linesBeside = (text: string, other: string): string[] => {
  const known = new Set(other.split('\n'));
  return text.split('\n').filter((line) => !known.has(line));
};

it('builds a stage from an empty sheet', () => {
  const steps: ((file: FileSheet) => Change)[] = [
    (f) => setKey(f, ['ports'], ['vdd', 'in', 'out']),
    (f) => typeValue(f, ['imposed', 'vdd'], '1.8'),
    (f) => typeValue(f, ['required', 'V(out)'], '900m'),
    (f) => add(f, 'transistors', { name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' }),
    (f) => add(f, 'elements', { name: 'RL', kind: 'R', between: ['vdd', 'out'] }),
    (f) => typeValue(f, ['transistors', 0, 'gm_id'], '12'),
    (f) => typeValue(f, ['transistors', 0, 'L'], '150 nm'),
    (f) => typeEquation(f, 'A0 = M1.gm*(M1.ro || RL)'),
    (f) => typeRequirement(f, 'A0 >= 20 dB'),
    (f) => typeRequirement(f, 'M1.id <= 100u'),
    (f) => typeEquation(f, 'RL = V_out/I_d'),
    (f) => setKey(f, ['checks', 1, 'kind'], 'advisory'),
    (f) => rename(f, 'part', 'M1', 'M2'),
  ];
  const built = steps.reduce((file, step) => made(step(file)), sheet({ title: 'stage' }));
  expect(writeSheet(built)).toBe(`{
  "formatVersion": 3,
  "title": "stage",
  "params": [
    { "name": "V_vdd", "owner": "spec", "value": 1.8, "unit": "V" },
    { "name": "V_out", "owner": "spec", "value": 0.9, "unit": "V" },
    { "name": "gm_id_M2", "owner": "choice", "value": 12, "unit": "1/V" },
    { "name": "L_M2", "owner": "choice", "value": 1.5e-7, "unit": "m" },
    { "name": "A0_min", "owner": "spec", "value": 10, "unit": "V/V", "displayUnit": "dB" },
    { "name": "M2_id_max", "owner": "spec", "value": 1e-4, "unit": "A" }
  ],
  "ports": ["vdd", "in", "out"],
  "imposed": { "vdd": "V_vdd" },
  "required": { "V(out)": "V_out" },
  "transistors": [{ "name": "M2", "type": "n", "d": "out", "g": "in", "s": "gnd", "b": "gnd", "L": "L_M2", "gm_id": "gm_id_M2" }],
  "elements": [{ "name": "RL", "kind": "R", "between": ["vdd", "out"], "value": "RL" }],
  "equations": [
    { "name": "A0", "expr": "M2.gm*(M2.ro || RL)" },
    { "name": "RL", "expr": "V_out/I_d", "unit": "ohm" }
  ],
  "checks": [
    { "id": "A0_min", "kind": "critical", "lhs": "A0", "op": ">=", "rhs": "A0_min" },
    { "id": "M2_id_max", "kind": "advisory", "lhs": "M2.id", "op": "<=", "rhs": "M2_id_max" }
  ]
}
`);
});

describe('typing a value', () => {
  const two = sheet({ transistors: [M1, { ...M2, note: 'the output' }] });
  const gmId = ['transistors', 0, 'gm_id'];

  it('gives a number a name that follows from its field', () => {
    const { params, transistors } = made(typeValue(two, gmId, '12'));
    expect(params).toEqual([{ name: 'gm_id_M1', owner: 'choice', value: 12, unit: '1/V' }]);
    expect(transistors).toEqual([{ ...M1, gm_id: 'gm_id_M1' }, two.transistors![1]]);
  });

  it('reads the prefix and the unit', () => {
    for (const text of ['0.5 µm', '0.5u', '500n', '5e-7'])
      expect(made(typeValue(two, ['transistors', 0, 'L'], text)).params).toEqual([
        { name: 'L_M1', owner: 'choice', value: 5e-7, unit: 'm' },
      ]);
    expect(refused(typeValue(two, ['transistors', 0, 'L'], '5 V'))).toBe(
      '5 V is not a number in m.',
    );
  });

  it('puts another number into the same value', () => {
    const once = made(typeValue(two, gmId, '12'));
    const twice = made(typeValue(once, gmId, '15'));
    expect(twice.params).toEqual([{ name: 'gm_id_M1', owner: 'choice', value: 15, unit: '1/V' }]);
    expect(twice.transistors).toEqual(once.transistors);
  });

  it('takes the value away again when the field is cleared', () => {
    const typed = made(typeValue(two, gmId, '12'));
    expect(writeSheet(made(typeValue(typed, gmId, ' ')))).toBe(writeSheet(two));
  });

  it('changes a value for everything that is tied to it', () => {
    const one = made(typeValue(two, ['transistors', 0, 'L'], '1u'));
    const tied = made(typeValue(one, ['transistors', 1, 'L'], 'L_M1'));
    expect(tied.params).toHaveLength(1);
    const longer = made(typeValue(tied, ['transistors', 1, 'L'], '2u'));
    expect(longer.params).toEqual([{ name: 'L_M1', owner: 'choice', value: 2e-6, unit: 'm' }]);
    expect(longer.transistors).toEqual(tied.transistors);
    // An expression in the field of M1 is one for both, and so is an empty field.
    const both = made(typeValue(tied, ['transistors', 0, 'L'], '2*Lmin'));
    expect(both.params).toBeUndefined();
    expect(both.transistors).toMatchObject([{ L: '2*Lmin' }, { L: 'M1.L' }]);
    const open = made(typeValue(tied, ['transistors', 0, 'L'], ''));
    expect(open.params).toEqual([{ name: 'L_M1', owner: 'choice', unit: 'm' }]);
    expect(open.transistors).toEqual(tied.transistors);
    expect(made(typeValue(open, ['transistors', 0, 'L'], '1u'))).toEqual(tied);
    // One in the field of M2 is only for M2.
    const apart = made(typeValue(tied, ['transistors', 1, 'L'], '2*L_M1'));
    expect(apart.params).toEqual(tied.params);
    expect(apart.transistors![1]).toMatchObject({ L: '2*L_M1' });
  });

  it('gives a field that is cleared first a value of its own', () => {
    const one = made(typeValue(two, ['transistors', 0, 'L'], '1u'));
    const tied = made(typeValue(one, ['transistors', 1, 'L'], 'L_M1'));
    const untied = made(typeValue(tied, ['transistors', 1, 'L'], ''));
    expect(writeSheet(untied)).toBe(writeSheet(one));
    expect(made(typeValue(untied, ['transistors', 1, 'L'], '2u')).params).toMatchObject([
      { name: 'L_M1', value: 1e-6 },
      { name: 'L_M2', value: 2e-6 },
    ]);
  });

  it('leaves a value that the designer named, when an expression takes its place', () => {
    const named = sheet({
      params: [{ name: 'Lmin', owner: 'choice', value: 1.5e-7, unit: 'm' }],
      transistors: [
        { ...M1, L: 'Lmin' },
        { ...M2, L: 'Lmin' },
      ],
    });
    const next = made(typeValue(named, ['transistors', 0, 'L'], '2*Lmin'));
    expect(next).toEqual({
      ...named,
      transistors: [
        { ...M1, L: '2*Lmin' },
        { ...M2, L: 'M1.L' },
      ],
    });
    expect(made(typeValue(named, ['transistors', 0, 'L'], 'L_M2')).params).toEqual(named.params);
  });

  it('removes a statement that is cleared, with its number', () => {
    const file = ota();
    const cleared = made(typeValue(file, ['transistors', 1, 'gm_id'], ''));
    // A range, a label or a note doesn't keep the number, because it would be one that is still to set.
    expect(cleared.params).toEqual(file.params!.filter((p) => p.name !== 'gm_id_in'));
    const { gm_id: _, ...rest } = file.transistors![1] as FileSized;
    expect(cleared.transistors![1]).toEqual(rest);
    // A number that another transistor reads stays, under the name of that field.
    const one = made(typeValue(two, gmId, '12'));
    const tied = made(typeValue(one, ['transistors', 1, 'gm_id'], 'gm_id_M1'));
    const other = made(typeValue(tied, gmId, ''));
    expect(other.transistors).toEqual([M1, { ...two.transistors![1], gm_id: 'gm_id_M2' }]);
    expect(other.params).toEqual([{ name: 'gm_id_M2', owner: 'choice', value: 12, unit: '1/V' }]);
    const noted = sheet({
      params: [{ name: 'V_out', owner: 'spec', value: 0.9, unit: 'V', note: 'mid' }],
      required: { 'V(out)': 'V_out' },
    });
    expect(made(typeValue(noted, ['required', 'V(out)'], ''))).toEqual(sheet({}));
  });

  it('writes the mark for a value that the tool finds in place of the number', () => {
    const marked = made(typeValue(two, gmId, ' find '));
    expect(marked.transistors).toEqual([{ ...M1, gm_id: 'gm_id_M1' }, two.transistors![1]]);
    expect(marked.params).toEqual([
      { name: 'gm_id_M1', owner: 'choice', value: 'find', unit: '1/V' },
    ]);
    expect(made(typeValue(marked, gmId, '12')).params).toMatchObject([{ value: 12 }]);
    expect(made(typeValue(marked, ['params', 0, 'value'], '')).params).toEqual([
      { name: 'gm_id_M1', owner: 'choice', unit: '1/V' },
    ]);
    expect(writeSheet(made(typeValue(marked, gmId, '')))).toBe(writeSheet(two));
    // A value that has a name keeps its range and its label.
    const ranged = made(typeValue(ota(), ['transistors', 1, 'gm_id'], 'find'));
    expect(ranged.transistors).toEqual(ota().transistors);
    expect(linesBeside(writeSheet(ranged), writeSheet(ota()))).toEqual([
      '    { "name": "gm_id_in", "label": "gm/ID of in", "owner": "choice", "value": "find", "unit": "S/A", "range": { "min": 6, "max": 18 } },',
    ]);
    const load = sheet({
      elements: [{ ...R1, between: ['out', 'vdd'], value: 'R1' }],
      equations: [{ name: 'R1', expr: 'V_ref/I_div', unit: 'ohm' }],
    });
    const R = made(typeValue(load, ['elements', 0, 'value'], 'find'));
    expect(R).toEqual({
      ...sheet({ elements: load.elements }),
      params: [{ name: 'R1', owner: 'choice', value: 'find', unit: 'ohm' }],
    });
    // An equation sets a value that is marked, as it sets an empty one, and so does a number.
    expect(made(typeEquation(R, 'R1 = V_ref/I_div')).params).toBeUndefined();
    expect(made(typeEquation(R, 'R1 = 10k')).params).toMatchObject([{ value: 1e4 }]);
  });

  it('writes the mark at a node that is fed from outside in place of its voltage', () => {
    const file = sheet({ ports: ['in'], transistors: [M1] });
    const at = ['imposed', 'in'];
    const marked = made(typeValue(file, at, 'find'));
    expect(marked).toEqual({ ...file, imposed: { in: 'find' } });
    const typed = made(typeValue(marked, at, '0.6'));
    expect(typed.imposed).toEqual({ in: 'V_in' });
    expect(made(typeValue(typed, at, 'find'))).toEqual(marked);
    expect(writeSheet(made(typeValue(marked, at, '')))).toBe(writeSheet(file));
    expect(made(rename(marked, 'node', 'in', 'vinp')).imposed).toEqual({ vinp: 'find' });
  });

  it('refuses the mark where the number is not a choice of the designer', () => {
    const given = "This value is given, so the tool can't find it. Type a number.";
    const only = 'find stands only as the value of a choice or as the voltage of a node.';
    const file = made(typeRequirement(made(typeValue(two, ['imposed', 'in'], '0.6')), 'A0 >= 40'));
    const equation = made(typeEquation(file, 'A0 = 2*3'));
    const between: [string, string] = ['x', 'gnd'];
    const load = { name: 'CL', kind: 'C', between, value: 1e-12, testbench: true } as const;
    for (const change of [
      typeValue(file, ['params', 0, 'value'], 'find'),
      typeValue(file, ['checks', 0, 'rhs'], 'find'),
      typeValue(file, ['required', 'V(out)'], 'find'),
      typeRequirement(file, 'A1 >= find'),
      typeValue(sheet({ elements: [load] }), ['elements', 0, 'value'], 'find'),
    ])
      expect(refused(change)).toBe(given);
    for (const change of [
      typeEquation(file, 'A1 = 2*find'),
      typeValue(equation, ['equations', 0, 'expr'], 'find'),
    ])
      expect(refused(change)).toBe(only);
    expect(refused(rename(file, 'value', 'V_in', 'find'))).toBe(
      "find marks a value that the tool finds, so it can't be a name.",
    );
  });

  it('makes a bias current a choice when the tool finds it', () => {
    const bias = (over: Partial<FileParam> = {}): FileSheet =>
      sheet({
        params: [{ name: 'I_b', owner: 'spec', value: 1e-5, unit: 'A', ...over } as FileParam],
        elements: [
          { name: 'Ib', kind: 'I', between: ['gnd', 'in'], value: 'I_b', testbench: true },
          { name: 'Il', kind: 'I', between: ['out', 'gnd'], value: 1e-3, testbench: true },
        ],
        transistors: [
          { ...M1, d: 'in' },
          { ...M1, name: 'M2', d: 'tail' },
          { ...M1, name: 'M3', d: 'out', g: 'a', s: 'tail' },
          { ...M1, name: 'M4', d: 'vdd', g: 'b', s: 'tail' },
        ],
        ports: ['vdd', 'in', 'out', 'a', 'b'],
      });
    const at = ['elements', 0, 'value'];
    const found = { name: 'I_b', owner: 'choice', value: 'find', unit: 'A' };
    expect(made(typeValue(bias(), at, 'find')).params).toEqual([found]);
    const open = sheet({ ...bias(), params: undefined, elements: [bias().elements![0]] });
    const plain = made(setKey(open, at, 1e-5));
    expect(made(typeValue(plain, at, 'find')).params).toEqual([{ ...found, name: 'Ib' }]);
    // A number leaves it a choice, until it is one that the design must work over.
    const typed = made(typeValue(made(typeValue(bias(), at, 'find')), at, '20u'));
    expect(typed.params).toEqual([{ ...found, value: 2e-5 }]);
    const ranged = made(typeValue(typed, ['params', 0, 'operatingRange', 'max'], '30u'));
    expect(ranged.params).toEqual([
      { ...found, owner: 'spec', value: 2e-5, operatingRange: { max: 3e-5 } },
    ]);
    expect(refused(typeValue(ranged, at, 'find'))).toBe('It must work over a range, so type it.');
    // The application sets a load current and a supply.
    expect(refused(typeValue(bias(), ['elements', 1, 'value'], 'find'))).toMatch(/is given/);
    expect(refused(typeValue(ota(), ['imposed', 'vdd'], 'find'))).toMatch(/is given/);
  });

  it('keeps a number with a range, a label or a note', () => {
    const file = ota();
    const field = ['transistors', 1, 'gm_id'];
    const typed = made(typeValue(file, field, '14'));
    expect(linesBeside(writeSheet(typed), writeSheet(file))).toEqual([
      '    { "name": "gm_id_in", "label": "gm/ID of in", "owner": "choice", "value": 14, "unit": "S/A", "range": { "min": 6, "max": 18 } },',
    ]);
    expect(refused(typeValue(file, field, '2*gm_id_ld'))).toBe(
      'gm_id_in has a range, so it takes a number. Remove the range first.',
    );
    const noRange = made(setKey(file, ['params', 11, 'range'], undefined));
    const equation = made(typeValue(noRange, field, '2*gm_id_ld'));
    expect(equation.equations!.at(-1)).toEqual({
      name: 'gm_id_in',
      label: 'gm/ID of in',
      expr: '2*gm_id_ld',
      unit: 'S/A',
    });
    expect(made(typeValue(equation, field, '12')).params!.at(-1)).toMatchObject({
      name: 'gm_id_in',
      label: 'gm/ID of in',
      value: 12,
    });
  });

  it('keeps the value of a component under the name of the component', () => {
    const file = sheet({ elements: [{ ...R1, between: ['out', 'vdd'], value: 'R1' }] });
    const field = ['elements', 0, 'value'];
    const number = made(typeValue(file, field, '10k'));
    expect(number.params).toEqual([{ name: 'R1', owner: 'choice', value: 10_000, unit: 'ohm' }]);
    const equation = made(typeValue(number, field, 'V_ref/I_div'));
    expect(equation).toEqual({
      ...file,
      equations: [{ name: 'R1', expr: 'V_ref/I_div', unit: 'ohm' }],
    });
    const open = made(typeValue(equation, field, ''));
    expect(open.params).toEqual([{ name: 'R1', owner: 'choice', unit: 'ohm' }]);
    expect(open.elements).toEqual(file.elements);
  });

  it('takes a voltage at a node, and a number that a block is given', () => {
    const node = made(typeValue(two, ['required', 'V(out)'], '0.9 V'));
    expect(node.required).toEqual({ 'V(out)': 'V_out' });
    expect(node.params).toEqual([{ name: 'V_out', owner: 'spec', value: 0.9, unit: 'V' }]);
    expect(writeSheet(made(typeValue(node, ['required', 'V(out)'], '')))).toBe(writeSheet(two));
    // Another quantity that the design must reach has a unit of its own.
    const current = made(typeValue(two, ['required', 'M1.id'], '5u'));
    expect(current.params).toMatchObject([{ owner: 'spec', value: 5e-6, unit: 'A' }]);

    const block = {
      name: 'bias',
      ref: 'mirror',
      ports: { out: 'x' },
    };
    const copy = sheet({
      ports: ['out'],
      params: [{ name: 'I_ref', owner: 'choice', value: 1e-6, unit: 'A', displayUnit: 'µA' }],
    });
    const parent = sheet({ blocks: [block], sheets: [{ name: 'mirror', sheet: copy }] });
    const given = made(typeValue(parent, ['blocks', 0, 'params', 'I_ref'], '20'));
    expect(given.blocks).toEqual([{ ...block, params: { I_ref: 'I_ref_bias' } }]);
    expect(given.params).toEqual([
      { name: 'I_ref_bias', owner: 'choice', value: 2e-5, unit: 'A', displayUnit: 'µA' },
    ]);
  });

  it('takes the numbers of a value and of its range, in the unit of the value', () => {
    const file = made(typeValue(two, ['transistors', 0, 'L'], '1u'));
    const low = made(typeValue(file, ['params', 0, 'range', 'min'], '150n'));
    const both = made(typeValue(low, ['params', 0, 'range', 'max'], '2 µm'));
    expect(both.params).toMatchObject([{ value: 1e-6, range: { min: 1.5e-7, max: 2e-6 } }]);
    const one = made(typeValue(both, ['params', 0, 'range', 'min'], ''));
    expect(one.params).toMatchObject([{ range: { max: 2e-6 } }]);
    expect(writeSheet(made(typeValue(one, ['params', 0, 'range', 'max'], '')))).toBe(
      writeSheet(file),
    );
    expect(refused(typeValue(file, ['params', 0, 'range', 'min'], '1 V'))).toBe(
      '1 V is not a number in m.',
    );
    expect(refused(typeValue(low, ['params', 0, 'value'], '2*Lmin'))).toMatch(/takes a number/);
  });

  it('makes a choice an equation when an expression is typed, and removes one that nothing reads', () => {
    const file = sheet({
      params: [
        { name: 'CL', owner: 'choice', value: 1e-11, unit: 'F' },
        { name: 'SR', owner: 'choice', value: 1e7, unit: 'V/s' },
      ],
      equations: [{ name: 'I_tail', expr: 'SR*CL' }],
    });
    const change = typeValue(file, ['params', 0, 'value'], '2*Cpar');
    expect(change).toMatchObject({ path: ['equations', 1] });
    expect(made(change)).toMatchObject({
      params: [{ name: 'SR' }],
      equations: [{ name: 'I_tail' }, { name: 'CL', expr: '2*Cpar' }],
    });
    const cleared = made(typeValue(file, ['params', 1, 'value'], ''));
    expect(cleared.params).toEqual([file.params![0], { name: 'SR', owner: 'choice', unit: 'V/s' }]);
    const alone = made(remove(file, ['equations', 0]));
    expect(made(typeValue(alone, ['params', 1, 'value'], '')).params).toEqual([file.params![0]]);
  });

  it('keeps the values that were found, and gives them the new names', () => {
    const found = { for: 'x', values: { gm_id_M1: 13, 'V(in)': 0.6 } };
    const file = sheet({
      params: [{ name: 'gm_id_M1', owner: 'choice', value: 'find', unit: 'S/A' }],
      transistors: [{ ...M1, gm_id: 'gm_id_M1' }],
      found,
    });
    // `for` says that they are of another sheet, so they count again once the number goes.
    const typed = made(typeValue(file, gmId, '14'));
    expect(typed.found).toEqual(found);
    expect(made(typeValue(typed, gmId, 'find'))).toEqual(file);
    const renamed = made(rename(made(rename(file, 'part', 'M1', 'M5')), 'node', 'in', 'vinp'));
    expect(renamed.found!.values).toEqual({ gm_id_M5: 13, 'V(vinp)': 0.6 });
    // A value that only `found` still names is not read, so it goes with its field.
    expect(made(typeValue(file, gmId, '')).params).toBeUndefined();
  });

  it('holds V_DS of the simplified circuit at a size, and at V_GS without one', () => {
    const name = 'no-channel-length-modulation';
    const ignored = sheet({ transistors: [M1, { ...M2, simplifications: [name] }] });
    const path = ['transistors', 1, 'simplifications', 0, 'vds'];
    const held = (text: string, file = ignored): unknown =>
      at(made(typeValue(file, path, text)), path.slice(0, 3));
    expect(held('600m')).toEqual([{ name, vds: 0.6 }]);
    // The table of a p-channel transistor has negative voltages, and a size has no sign.
    expect(held('-0.6 V')).toEqual([{ name, vds: 0.6 }]);
    expect(held('VDD/2')).toEqual([{ name, vds: 'VDD/2' }]);
    expect(held('', made(typeValue(ignored, path, '0.6')))).toEqual([name]);
    expect(refused(typeValue(ignored, path, '3 A'))).toBe('3 A is not a number in V.');
    expect(made(typeValue(sheet({ simplifications: [name] }), path.slice(2), '0.3'))).toMatchObject(
      {
        simplifications: [{ name, vds: 0.3 }],
      },
    );
  });

  it('takes the headroom as a voltage, and the text of an equation as it is', () => {
    const file = sheet({
      headroom: { min: 0.1, kind: 'advisory' },
      equations: [{ name: 'a', expr: 'b' }],
    });
    expect(made(typeValue(file, ['headroom', 'min'], '50 mV')).headroom!.min).toBe(0.05);
    expect(made(typeValue(file, ['equations', 0, 'expr'], ' 2*(b ')).equations![0].expr).toBe(
      '2*(b',
    );
    expect(refused(typeValue(file, ['equations', 0, 'expr'], ''))).toMatch(/expr/);
  });
});

describe('a line', () => {
  const file = sheet({ equations: [{ name: 'T0', expr: 'beta*A_ea' }] });

  it('adds a requirement with its limit as a value', () => {
    const next = made(typeRequirement(file, 'T0 >= 45 dB'));
    expect(next.checks).toEqual([
      { id: 'T0_min', kind: 'critical', lhs: 'T0', op: '>=', rhs: 'T0_min' },
    ]);
    expect(next.params).toMatchObject([
      { name: 'T0_min', owner: 'spec', unit: 'V/V', displayUnit: 'dB' },
    ]);
    expect(next.params![0].value).toBeCloseTo(177.83, 2);
  });

  it('keeps the limit in decibels where the result is in decibels', () => {
    const decibels = sheet({ equations: [{ name: 'T0', expr: '20*log10(beta*A_ea)' }] });
    expect(made(typeRequirement(decibels, '45 dB <= T0')).params).toEqual([
      { name: 'T0_min', owner: 'spec', value: 45, unit: 'dB' },
    ]);
  });

  it('takes the unit of the result', () => {
    const unit = sheet({ equations: [{ name: 'GBW', expr: 'gm/CL', unit: 'Hz' }] });
    expect(made(typeRequirement(unit, 'GBW > 10M')).params).toEqual([
      { name: 'GBW_min', owner: 'spec', value: 1e7, unit: 'Hz' },
    ]);
    expect(made(typeRequirement(unit, 'M1.vov <= 200 mV')).params).toEqual([
      { name: 'M1_vov_max', owner: 'spec', value: 0.2, unit: 'V' },
    ]);
    expect(refused(typeRequirement(unit, 'GBW >= 3 V'))).toBe('3 V is not a number in Hz.');
  });

  it.each([
    ['dB', 'A = dB(x)', 'T0 = A - 3', 45, undefined],
    ['V/V', 'A = x*y', 'T0 = A*2', 177.827941003892, 'dB'],
  ])('keeps a limit of 45 dB for a result in %s, in each order', (unit, A, T0, value, shown) => {
    const x = sheet({
      params: [
        { name: 'x', owner: 'spec', value: 9 },
        { name: 'y', owner: 'spec', value: 9 },
      ],
    });
    const steps: ((f: FileSheet) => Change)[] = [
      (f) => typeEquation(f, A),
      (f) => typeEquation(f, T0),
      (f) => typeRequirement(f, 'T0 >= 45 dB'),
    ];
    for (const order of ['012', '021', '102', '120', '201', '210']) {
      const file = [...order].reduce((f, i) => made(steps[Number(i)](f)), x);
      const limit = { name: 'T0_min', owner: 'spec', value, unit };
      expect(file.params!.at(-1)).toEqual(shown ? { ...limit, displayUnit: shown } : limit);
    }
  });

  it('keeps a limit where it is when the result changes to decibels and back', () => {
    const ratio = made(typeRequirement(made(typeEquation(sheet({}), 'T0 = 2*3')), 'T0 >= 45 dB'));
    const range = made(setKey(ratio, ['params', 0, 'operatingRange'], { max: 1000 }));
    const decibels = made(typeEquation(range, 'T0 = dB(2*3)', ['equations', 0]));
    expect(decibels.params).toEqual([
      { name: 'T0_min', owner: 'spec', value: 45, unit: 'dB', operatingRange: { max: 60 } },
    ]);
    const back = made(typeValue(decibels, ['equations', 0, 'expr'], '2*3'));
    expect(back.params).toEqual(range.params);

    // A number without a unit was typed for the ratio.
    const plain = made(typeRequirement(sheet({ equations: ratio.equations }), 'T0 >= 100'));
    expect(made(typeEquation(plain, 'T0 = dB(2*3)', ['equations', 0])).params).toMatchObject([
      { value: 40, unit: 'dB' },
    ]);
    const zero = made(typeRequirement(sheet({ equations: ratio.equations }), 'T0 >= 0'));
    expect(refused(typeEquation(zero, 'T0 = dB(2*3)', ['equations', 0]))).toBe(
      'The limit of T0 has no value in dB. Change it first.',
    );
  });

  it('keeps an angle where it is, and leaves a limit that the designer named', () => {
    const angle = made(typeRequirement(sheet({}), 'PM >= 60 deg'));
    expect(made(typeEquation(angle, 'PM = 180 - deg(atan(2))')).params).toEqual(angle.params);
    expect(made(typeEquation(angle, 'PM = pi - atan(2)')).params).toEqual([
      { name: 'PM_min', owner: 'spec', value: 1.0471975511966, unit: 'rad' },
    ]);
    const named = sheet({
      params: [{ name: 'gain', owner: 'spec', value: 45, unit: 'dB' }],
      checks: [{ id: 'a', kind: 'critical', lhs: 'T0', op: '>=', rhs: 'gain' }],
    });
    expect(made(typeEquation(named, 'T0 = 2*3')).params).toEqual(named.params);
  });

  it('leaves a limit that another equation reads', () => {
    const limited = made(typeRequirement(made(typeEquation(sheet({}), 'A = 2*50')), 'A >= 40'));
    const read = made(typeEquation(limited, 'm = A_min*2'));
    expect(made(typeEquation(read, 'A = dB(2*50)', ['equations', 0])).params).toEqual(
      limited.params,
    );
    expect(made(typeEquation(limited, 'A = dB(2*50)', ['equations', 0])).params).toMatchObject([
      { value: expect.closeTo(20 * Math.log10(40), 10), unit: 'dB' },
    ]);
  });

  it('follows the equation of a result past the unit beside it, and into a block', () => {
    const stated = sheet({ equations: [{ name: 'T0', expr: 'dB(3)', unit: 'dB' }] });
    const limit = made(typeRequirement(stated, 'T0 >= 45 dB'));
    const ratio = made(typeEquation(limit, 'T0 = 2*3', ['equations', 0]));
    expect(ratio.equations).toEqual([{ name: 'T0', expr: '2*3' }]);
    expect(ratio.params).toMatchObject([{ unit: 'V/V', displayUnit: 'dB' }]);

    const amp = (expr: string): FileSheet =>
      sheet({ equations: [{ name: 'A0', expr }], provides: ['A0'] });
    const parent = sheet({
      blocks: [{ name: 'amp', ref: 'x' }],
      sheets: [{ name: 'x', sheet: amp('dB(3)') }],
    });
    const inBlock = made(typeRequirement(parent, 'amp.A0 >= 40 dB'));
    expect(inBlock.params).toMatchObject([{ name: 'amp_A0_min', value: 40, unit: 'dB' }]);
    expect(made(setKey(inBlock, ['sheets', 0, 'sheet'], amp('3'))).params).toMatchObject([
      { value: 100, unit: 'V/V', displayUnit: 'dB' },
    ]);
  });

  it('adds a requirement without a limit, or with an expression as its limit', () => {
    expect(made(typeRequirement(file, 'T0')).params).toEqual([{ name: 'T0_min', owner: 'spec' }]);
    const next = made(typeRequirement(file, 'T0 <= 2*A_max'));
    expect(next.checks).toMatchObject([{ id: 'T0_max', op: '<=', rhs: '2*A_max' }]);
    expect(next.params).toBeUndefined();
  });

  it('gives a second requirement on the same result its own names', () => {
    const twice = made(typeRequirement(made(typeRequirement(file, 'T0 >= 45')), 'T0 >= 50'));
    expect(twice.checks).toMatchObject([
      { id: 'T0_min', rhs: 'T0_min' },
      { id: 'T0_min_2', rhs: 'T0_min_2' },
    ]);
  });

  it('puts a requirement in the place of another one', () => {
    const first = made(typeRequirement(file, 'T0 >= 45'));
    const noted = made(setKey(first, ['checks', 0, 'note'], 'for the error'));
    const limit = made(typeRequirement(noted, 'T0 >= 50', ['checks', 0]));
    expect(limit.params).toEqual([{ name: 'T0_min', owner: 'spec', value: 50 }]);
    expect(limit.checks).toEqual(noted.checks);
    const other = made(typeRequirement(limit, 'PM >= 60 deg', ['checks', 0]));
    expect(other.params).toEqual([{ name: 'PM_min', owner: 'spec', value: 60, unit: 'deg' }]);
    expect(other.checks).toEqual([{ ...noted.checks![0], id: 'PM_min', lhs: 'PM', rhs: 'PM_min' }]);
    const named = made(setKey(other, ['checks', 0, 'id'], 'stability'));
    expect(made(typeRequirement(named, 'PM <= 2*PM_low', ['checks', 0]))).toEqual(
      sheet({
        equations: file.equations,
        checks: [{ ...named.checks![0], op: '<=', rhs: '2*PM_low' }],
      }),
    );
  });

  it('says why a line is no requirement', () => {
    expect(refused(typeRequirement(file, '45 dB >= 40'))).toMatch(/Write the name of a result/);
    expect(refused(typeRequirement(file, '1 <= T0 <= 2'))).toMatch(/one limit/);
  });

  it('adds an equation, replaces one, and refuses a second one of the same name', () => {
    const next = made(typeEquation(file, 'beta = R2/(R1 + R2)'));
    expect(next.equations).toEqual([...file.equations!, { name: 'beta', expr: 'R2/(R1 + R2)' }]);
    const labelled = made(setKey(next, ['equations', 0, 'label'], 'loop gain'));
    expect(made(typeEquation(labelled, 'T = beta*A', ['equations', 0])).equations![0]).toEqual({
      name: 'T',
      label: 'loop gain',
      expr: 'beta*A',
    });
    expect(refused(typeEquation(next, 'T0 = 5'))).toBe('T0 is defined already.');
    expect(refused(typeEquation(next, 'beta = 5*a', ['equations', 0]))).toBe(
      'beta is defined already.',
    );
    expect(refused(typeEquation(next, 'M7.gm = 5'))).toMatch(/M7\.gm can't be a name/);
    expect(refused(typeEquation(next, 'M1__gm = 5'))).toMatch(/M1__gm can't be a name/);
    expect(refused(typeEquation(next, 'T0'))).toMatch(/Write a name/);
  });

  it('sends a quantity of the circuit to its own place', () => {
    const next = made(add(sheet({}), 'transistors', M1));
    expect(refused(typeEquation(next, 'M1 = 3'))).toBe('M1 is a transistor.');
    expect(refused(typeEquation(next, 'M1.gm = 2*x'))).toBe('Type it in the row of M1.');
    expect(refused(typeEquation(next, `V(${M1.d}) = 1.5`))).toBe('Type the voltage at the node.');
    expect(refused(typeEquation(next, 'V(nosuch) = 1.5'))).toBe('This sheet has no node nosuch.');
  });

  it('puts an equation in the place of a value that is open', () => {
    const open = made(add(file, 'elements', { ...R1, between: ['out', 'vdd'] }));
    const next = made(typeEquation(open, 'R1 = V_ref/I_div'));
    expect(next.params).toBeUndefined();
    expect(next.equations![1]).toEqual({ name: 'R1', expr: 'V_ref/I_div', unit: 'ohm' });
    const set = made(typeValue(open, ['elements', 0, 'value'], '1k'));
    expect(refused(typeEquation(set, 'R1 = V_ref/I_div'))).toBe('R1 is defined already.');
  });

  it('puts a new equation under the one that reads it', () => {
    const lines = ['T0 = beta*A_ea', 'PM = 180 - x', 'A_ea = 2*G', 'gain = 3*x', 'beta = R2/R1'];
    const next = lines.reduce((f, line) => made(typeEquation(f, line)), sheet({}));
    expect(next.equations!.map((e) => e.name)).toEqual(['T0', 'beta', 'A_ea', 'PM', 'gain']);
  });

  it('renames an equation everywhere when only its name changes', () => {
    const next = made(typeRequirement(made(typeEquation(file, 'A_ea = 2*x')), 'A_ea >= 40'));
    const renamed = made(typeEquation(next, 'A1 = 2*x', ['equations', 1]));
    expect(renamed.equations).toMatchObject([{ expr: 'beta*A1' }, { name: 'A1', expr: '2*x' }]);
    expect(renamed.checks).toMatchObject([{ lhs: 'A1' }]);
    // With another expression it is another equation, so T0 still reads A_ea.
    const other = made(typeEquation(next, 'A1 = 3*x', ['equations', 1]));
    expect(other.equations).toMatchObject([{ expr: 'beta*A_ea' }, { name: 'A1', expr: '3*x' }]);
    for (const line of ['T0 = 2*x', 'T0 = 3*x'])
      expect(refused(typeEquation(next, line, ['equations', 1]))).toBe('T0 is defined already.');
  });

  it('puts another name in place of one that nothing defines', () => {
    const next = made(typeRequirement(made(typeEquation(file, 'a = Aea + 1')), 'Aea >= 40'));
    const meant = made(replaceMissing(next, 'Aea', 'A_ea'));
    expect(meant.equations).toMatchObject([{ expr: 'beta*A_ea' }, { expr: 'A_ea + 1' }]);
    expect(meant.checks).toMatchObject([{ lhs: 'A_ea' }]);
    expect(refused(replaceMissing(next, 'T0', 'A_ea'))).toBe('T0 is defined already.');
  });
});

describe('a line with one number', () => {
  const equations = [{ name: 'pole', label: 'load pole', expr: '1/(2*pi*Rout*CL)', unit: 'Hz' }];
  const file = sheet({ equations });

  it('is a value that the designer can still give a range', () => {
    const next = typeEquation(file, 'CL = 10 pF');
    expect(next).toMatchObject({ path: ['params', 0, 'value'] });
    expect(made(next)).toEqual({
      ...file,
      params: [{ name: 'CL', owner: 'choice', value: 1e-11, unit: 'F' }],
    });
    expect(made(typeEquation(file, 'n = 3')).params).toEqual([
      { name: 'n', owner: 'choice', value: 3 },
    ]);
    expect(made(typeEquation(file, 'x = 2 - 1')).equations).toHaveLength(2);
  });

  it('goes to the value that is open, also to that of a component', () => {
    const open = made(add(file, 'elements', { ...R1, between: ['out', 'vdd'] }));
    const next = typeEquation(open, 'R1 = 10 k');
    expect(next).toMatchObject({ path: ['elements', 0, 'value'] });
    expect(made(next).params).toEqual([{ name: 'R1', owner: 'choice', value: 1e4, unit: 'ohm' }]);
    expect(refused(typeEquation(open, 'R1 = 10 pF'))).toBe('10 pF is not a number in Ω.');

    const C1 = { ...R1, name: 'C1', kind: 'C', value: 'CL' } as const;
    const params = [{ name: 'CL', label: 'load', owner: 'spec', unit: 'F' }] as const;
    const load = sheet({ params: [...params], elements: [{ ...C1, between: ['out', 'gnd'] }] });
    for (const line of ['CL = 10 pF', 'C1 = 10 pF'])
      expect(made(typeEquation(load, line))).toEqual({
        ...load,
        params: [{ ...params[0], value: 1e-11 }],
      });
  });

  it('leaves a value that is there', () => {
    const set = made(typeEquation(file, 'CL = 4.7 µF'));
    expect(refused(typeEquation(set, 'CL = 10 pF'))).toBe('CL is 4.7\u00a0µF already.');
    expect(refused(typeEquation(set, 'pole = 10 MHz'))).toBe('pole is defined already.');
    const by = (value: number | string): FileSheet =>
      sheet({ elements: [{ name: 'RL', kind: 'R', between: ['out', 'gnd'], value }] });
    expect(refused(typeEquation(by('V_out/I_d'), 'RL = 1k'))).toBe('RL is V_out/I_d already.');
    expect(refused(typeEquation(by(2000), 'RL = 1k'))).toBe('RL is 2\u00a0kΩ already.');

    // The number can still take its place, as if it were typed in the field of the value.
    expect(fixOf(typeEquation(set, 'CL = 10 pF'))).toEqual({
      line: 'CL = 10 pF',
      use: '10 pF',
      file: made(typeValue(set, ['params', 0, 'value'], '10 pF')),
    });
    expect(fixOf(typeEquation(by('V_out/I_d'), 'RL = 1k')).file).toEqual(
      made(typeValue(by('V_out/I_d'), ['elements', 0, 'value'], '1k')),
    );
    expect(hasFix(typeEquation(set, 'CL = 10 V'))).toBe(false);
    expect(hasFix(typeEquation(set, 'pole = 10 MHz'))).toBe(false);
  });

  it('takes the place of an equation, with its label and its unit', () => {
    const row = ['equations', 0];
    const next = made(typeEquation(file, 'pole = 10M', row));
    expect(next).toEqual(
      sheet({
        params: [{ name: 'pole', label: 'load pole', owner: 'choice', value: 1e7, unit: 'Hz' }],
      }),
    );
    expect(refused(typeEquation(file, 'pole = 3 V', row))).toBe('3 V is not a number in Hz.');
    expect(made(typeEquation(file, 'V_x = 3 V', row)).params).toEqual([
      { name: 'V_x', label: 'load pole', owner: 'choice', value: 3, unit: 'V' },
    ]);
    const gain = sheet({ equations: [{ name: 'A', expr: 'dB(x)', unit: 'dB' }] });
    expect(made(typeEquation(gain, 'A = 100', row)).params).toEqual([
      { name: 'A', owner: 'choice', value: 100 },
    ]);

    // The value of a component can be an equation of that name.
    const part = made(add(sheet({}), 'elements', { ...R1, between: ['out', 'vdd'] }));
    const load = made(typeEquation(part, 'R1 = V_ref/I_div'));
    expect(made(typeEquation(load, 'R1 = 10 k', row))).toEqual(
      made(typeEquation(part, 'R1 = 10 k')),
    );
  });
});

describe('removing a transistor', () => {
  const value = (name: string, number: number): FileParam => ({
    name,
    owner: 'choice',
    value: number,
  });
  const M3 = { ...M1, name: 'M3', d: 'y' };
  const M9 = { ...M1, name: 'M9', d: 'z' };
  const params = [value('L_M1', 1e-6), value('gm_id_M1', 12)];
  const sized = { ...M1, L: 'L_M1', gm_id: 'gm_id_M1' };
  const withoutM1 = (keys: Partial<FileSheet>): FileSheet =>
    made(remove(sheet({ params, ...keys }), ['transistors', 0]));

  it('gives its size to the first one that has the same, and the others follow that one', () => {
    const next = withoutM1({
      transistors: [
        sized,
        { ...M9, L: 'L_M1', W: '4*M1.W' },
        { ...M2, L: 'L_M1', W: 'M1.W' },
        { ...M3, L: 'M1.L', W: 'M1.W' },
      ],
      equations: [{ name: 'A', expr: 'M1.gm*Rout + gm_id_M1' }],
    });
    expect(next).toEqual(
      sheet({
        // The number of the length has the name of the first transistor that reads it.
        params: [value('L_M9', 1e-6), value('gm_id_M2', 12)],
        transistors: [
          { ...M9, L: 'L_M9', W: '4*M2.W' },
          { ...M2, L: 'L_M9', gm_id: 'gm_id_M2' },
          { ...M3, L: 'M2.L', W: 'M2.W' },
        ],
        equations: [{ name: 'A', expr: 'M1.gm*Rout + gm_id_M2' }],
      }),
    );
  });

  it('gives a second placement also its table, its region and its headroom', () => {
    const own = {
      device: 'lvt',
      region: 'triode',
      headroom: { min: 'M1.vov/4', kind: 'advisory' },
    } as const;
    const next = withoutM1({
      transistors: [
        { ...sized, ...own, label: 'left', note: 'x' },
        { ...M2, label: 'right', placed: 'M1' },
        { ...M3, placed: 'M1' },
      ],
    });
    expect(next.transistors).toEqual([
      {
        ...M2,
        ...own,
        ...{ label: 'right', L: 'L_M2', gm_id: 'gm_id_M2' },
        headroom: { min: 'M2.vov/4', kind: 'advisory' },
      },
      { ...M3, placed: 'M2' },
    ]);
  });

  it('gives them to a second placement before one that is tied to its size', () => {
    const next = withoutM1({
      transistors: [
        sized,
        { ...M3, L: 'M1.L', W: 'M1.W', region: 'triode' },
        { ...M2, placed: 'M1' },
      ],
    });
    // M2 stays in saturation, as M1 was.
    expect(next.transistors).toEqual([
      { ...M3, L: 'M2.L', W: 'M2.W', region: 'triode' },
      { ...M2, L: 'L_M2', gm_id: 'gm_id_M2' },
    ]);
  });

  it('leaves the region and the headroom of one that states its own size', () => {
    const next = withoutM1({
      transistors: [
        { ...sized, region: 'none' },
        { ...M2, L: 'L_M1', W: 'M1.W' },
      ],
    });
    expect(next.transistors).toEqual([{ ...M2, L: 'L_M2', gm_id: 'gm_id_M2' }]);
  });

  it('gives each quantity that sizes it, and none that belongs to its nodes', () => {
    const next = withoutM1({
      params: [],
      transistors: [
        { ...M1, L: 'L', W: '20*M1.L', id: 'I_b', vds: 0.4 },
        { ...M2, L: 'L', W: 'M1.W' },
      ],
    });
    expect(next.transistors).toEqual([{ ...M2, L: 'L', W: '20*M2.L', id: 'I_b' }]);
    const twice = withoutM1({
      params: [],
      transistors: [
        { ...M1, L: 'L', gm_id: 12, id: 'I_b' },
        { ...M2, L: 'L', W: 'M1.W', id: 'I_c' },
      ],
    });
    expect(twice.transistors).toEqual([{ ...M2, L: 'L', gm_id: 12, id: 'I_c' }]);
  });

  it('opens what only it gave, where no other one has its size', () => {
    const bias = { name: 'bias', params: { L_ref: 'M1.L', W_ref: 'M1.W' } };
    const next = withoutM1({
      transistors: [
        sized,
        { ...M9, L: 'M1.L', W: '4*M1.W' },
        { ...M2, L: 'L_x', W: 'M1.W' },
        { ...M3, L: 'L_x', gm_id: 'M1.gm_id' },
        { ...M3, name: 'M4', type: 'p', L: 'L_M1', W: 'M1.W' },
      ],
      blocks: [bias],
    });
    expect(next.transistors).toEqual([
      { ...M9, L: 'L_M9' },
      { ...M2, L: 'L_x' },
      { ...M3, L: 'L_x', gm_id: 'gm_id_M3' },
      { ...M3, name: 'M4', type: 'p', L: 'L_M9' },
    ]);
    expect(next.params).toEqual([value('L_M9', 1e-6), value('gm_id_M3', 12)]);
    // A block without a value for W_ref would take the one of its own sheet.
    expect(next.blocks).toEqual([{ ...bias, params: { L_ref: 'L_M9', W_ref: 'M1.W' } }]);
  });

  it.each(Object.keys(EXAMPLES) as (keyof typeof EXAMPLES)[])('is never refused in %s', (name) => {
    const file = frozen(example(name));
    for (const [i, gone] of file.transistors!.entries()) {
      const next = made(remove(file, ['transistors', i]));
      expect(readSheet(next).findings).toEqual([]);
      const states = next.transistors!.map(({ note: _, ...states }) => states);
      expect(JSON.stringify(states)).not.toMatch(new RegExp(`\\b${gone.name}\\.`));
    }
  });

  it('leaves the numbers that the designer named', () => {
    const next = withoutM1({
      params: [value('L_in', 1e-6), value('gm_id_in', 12)],
      transistors: [
        { ...M1, L: 'L_in', gm_id: 'gm_id_in' },
        { ...M2, L: 'L_in', W: 'M1.W' },
      ],
    });
    expect(next).toEqual(
      sheet({
        params: [value('L_in', 1e-6), value('gm_id_in', 12)],
        transistors: [{ ...M2, L: 'L_in', gm_id: 'gm_id_in' }],
      }),
    );
  });
});

describe('removing a block', () => {
  const inner = sheet({ transistors: [{ ...M1, name: 'ref' }], provides: ['ref.W', 'ref.L'] });
  const a = {
    ...{ name: 'a', ref: 'x', device: 'lvt', devices: { ref: 'hvt' }, note: 'left' },
    ...{ ports: { vb: 'n1' }, params: { I_ref: 'I_ref_a', L_ref: 'L_a' } },
  };
  const b = { name: 'b', placed: 'a', ports: { vb: 'n2' } };
  const file = sheet({
    params: [
      { name: 'I_ref_a', owner: 'choice', value: 1e-6 },
      { name: 'L_a', owner: 'choice', value: 1e-6 },
    ],
    blocks: [a, b, { name: 'c', placed: 'a' }, { name: 'd', ref: 'x', params: { W: 'a.ref.W' } }],
    transistors: [{ ...M1, L: 'a.ref.L', W: '2*a.ref.W', id: 'a.ref.id' }],
    equations: [{ name: 'y', expr: 'a.ref.gm + a.ref.W' }],
    sheets: [{ name: 'x', sheet: inner }],
  });

  it('gives its sheet, its values and its tables to the first copy, and the others follow', () => {
    const next = made(remove(file, ['blocks', 0]));
    expect(next).toEqual({
      ...file,
      params: [{ name: 'I_ref_b', owner: 'choice', value: 1e-6 }, file.params![1]],
      blocks: [
        {
          ...{ name: 'b', ref: 'x', device: 'lvt', devices: { ref: 'hvt' } },
          ...{ ports: { vb: 'n2' }, params: { I_ref: 'I_ref_b', L_ref: 'L_a' } },
        },
        { name: 'c', placed: 'b' },
        { name: 'd', ref: 'x', params: { W: 'b.ref.W' } },
      ],
      // Both have one size, but each has its own current.
      transistors: [{ ...M1, L: 'b.ref.L', W: '2*b.ref.W', id: 'a.ref.id' }],
    });
  });

  it('has a second copy that states no values and no tables of its own', () => {
    const own = { ...b, device: 'rf', params: { I_ref: 2e-6 } };
    const { findings } = readSheet(sheet({ blocks: [a, own], sheets: file.sheets }));
    expect(findings.map((f) => f.message)).toEqual([
      'device is not a key of second copy b.',
      'params is not a key of second copy b.',
    ]);
  });

  it('leaves a copy of a copy on the first block', () => {
    const chain = sheet({ blocks: [a, b, { name: 'c', placed: 'b' }], sheets: file.sheets });
    expect(made(remove(chain, ['blocks', 1])).blocks).toEqual([a, { name: 'c', placed: 'a' }]);
  });

  it('removes a copy alone, and the sheet with the last block of it', () => {
    const one = made(remove(made(remove(file, ['blocks', 2])), ['blocks', 1]));
    expect(one).toEqual({ ...file, blocks: [a, file.blocks![3]] });
    const none = made(remove(made(remove(one, ['blocks', 1])), ['blocks', 0]));
    expect([none.blocks, none.sheets]).toEqual([undefined, undefined]);
    expect(none.transistors).toEqual(file.transistors);
  });
});

describe('a line about headroom', () => {
  const line = 'headroom >= 50 mV';
  const file = sheet({ transistors: [M1, { ...M2, placed: 'M1' }] });

  it('is the headroom of every transistor in saturation, and no requirement of the list', () => {
    const next = typeRequirement(file, line);
    expect(next).toMatchObject({ path: ['headroom'] });
    expect(made(next)).toEqual({ ...file, headroom: { min: 0.05, kind: 'critical' } });
    const advisory = made(setKey(made(next), ['headroom', 'kind'], 'advisory'));
    for (const row of [undefined, ['headroom']])
      expect(made(typeRequirement(advisory, 'headroom >= 80 mV', row))).toEqual({
        ...file,
        headroom: { min: 0.08, kind: 'advisory' },
      });
  });

  it('stands on either side of the line', () => {
    const least = made(typeRequirement(file, 'headroom >= 2*V_t'));
    expect(least.headroom!.min).toBe('2*V_t');
    expect(made(typeRequirement(file, '2*V_t <= headroom'))).toEqual(least);
    expect(made(typeRequirement(file, '50 mV <= headroom'))).toEqual(
      made(typeRequirement(file, line)),
    );
    expect(made(typeRequirement(file, 'V_m <= M1.headroom'))).toEqual(
      made(typeRequirement(file, 'M1.headroom >= V_m')),
    );
    expect(fixOf(typeRequirement(file, '2*V_t >= headroom'))).toMatchObject({
      use: 'headroom >= 2*V_t',
      file: least,
    });
  });

  it('is that of one transistor after its name', () => {
    const next = typeRequirement(file, 'M1.headroom >= 100 mV');
    expect(next).toMatchObject({ path: ['transistors', 0, 'headroom'] });
    expect(made(next).transistors![0]).toEqual({ ...M1, headroom: { min: 0.1, kind: 'critical' } });
    const second = typeRequirement(file, 'M2.headroom >= 100 mV');
    expect(refused(second)).toBe('M2 has the headroom of M1. Write M1.headroom.');
    const line = 'M1.headroom >= 100 mV';
    expect(fixOf(second)).toEqual({ line, use: line, file: made(next) });
    expect(hasFix(typeRequirement(file, 'M2.headroom <= 100 mV'))).toBe(false);
    const round = sheet({ transistors: [{ ...M1, placed: 'M1' }] });
    expect(hasFix(typeRequirement(round, 'M1.headroom >= 100 mV'))).toBe(false);
    expect(refused(typeRequirement(file, 'M3.headroom >= 100 mV'))).toBe('This sheet has no M3.');
  });

  it('says why it states no headroom', () => {
    const low = 'Headroom needs a lower limit.';
    expect(refused(typeRequirement(file, 'headroom <= 50 mV'))).toBe(low);
    expect(refused(typeRequirement(file, 'headroom == 50 mV'))).toBe(low);
    expect(fixOf(typeRequirement(file, 'headroom <= 50 mV'))).toEqual({
      line,
      use: line,
      file: made(typeRequirement(file, line)),
    });
    expect(refused(typeRequirement(file, 'headroom'))).toMatch(/Write a limit/);
    expect(refused(typeRequirement(file, 'headroom >= 5 A'))).toBe('5 A is not a number in V.');
  });

  it('is about the value or the equation of that name where the sheet has one', () => {
    const own = sheet({ equations: [{ name: 'headroom', expr: 'V_out - V_min' }] });
    const next = made(typeRequirement(own, line));
    expect(next.headroom).toBeUndefined();
    expect(next.checks).toMatchObject([{ lhs: 'headroom', rhs: 'headroom_min' }]);
    expect(made(typeRequirement(own, '2*V_t <= headroom')).checks).toMatchObject([
      { lhs: '2*V_t', op: '<=', rhs: 'headroom' },
    ]);
  });

  it('takes the place of another requirement, and gives it up', () => {
    const gain = made(typeRequirement(file, 'gain >= 40'));
    const advisory = made(setKey(gain, ['checks', 0, 'kind'], 'advisory'));
    const next = made(typeRequirement(advisory, line, ['checks', 0]));
    expect(next).toEqual({ ...file, headroom: { min: 0.05, kind: 'advisory' } });
    const one = made(typeRequirement(next, 'M1.headroom >= 0.1', ['headroom']));
    expect(one.headroom).toBeUndefined();
    const back = typeRequirement(one, 'gain >= 40', ['transistors', 0, 'headroom']);
    expect(back).toMatchObject({ path: ['checks', 0] });
    expect(made(back)).toEqual(advisory);
  });
});

describe('adding and removing', () => {
  const file = sheet({ transistors: [M1] });

  it('adds a part, with a name for each number in it', () => {
    const next = made(add(file, 'transistors', { ...M2, L: 1e-6, W: 'M1.W' }));
    expect(next.transistors).toEqual([M1, { ...M2, L: 'L_M2', W: 'M1.W' }]);
    expect(next.params).toEqual([{ name: 'L_M2', owner: 'choice', value: 1e-6, unit: 'm' }]);
    expect(writeSheet(made(remove(next, ['transistors', 1])))).toBe(writeSheet(file));
  });

  it('puts an entry at a place in its list', () => {
    const change = add(file, 'transistors', M2, 0);
    expect(made(change).transistors).toEqual([M2, M1]);
    expect(change).toMatchObject({ path: ['transistors', 0] });
  });

  it('adds a component whose value is still to be set', () => {
    const next = made(add(file, 'elements', { ...R1, between: ['out', 'vdd'] }));
    expect(next.elements).toEqual([{ ...R1, value: 'R1' }]);
    expect(next.params).toEqual([{ name: 'R1', owner: 'choice', unit: 'ohm' }]);
    expect(writeSheet(made(remove(next, ['elements', 0])))).toBe(writeSheet(file));
  });

  it('refuses a name that is there already, or that is no name', () => {
    expect(refused(add(file, 'transistors', { ...M2, name: 'M1' }))).toBe(
      'M1 is a part of the circuit already.',
    );
    expect(refused(add(file, 'elements', { ...R1, between: ['a', 'b'], name: 'M1' }))).toBe(
      'M1 is a part of the circuit already.',
    );
    for (const name of ['M 1', '1M', 'M__1', 'a.b'])
      expect(refused(add(file, 'transistors', { ...M2, name }))).toContain(
        `${name} can't be a name`,
      );
    expect(refused(add(file, 'transistors', { ...M2, d: 'a b' }))).toContain("can't be a name");
    const check = { id: 'a.b', kind: 'critical', lhs: 'M1.gm', op: '>=', rhs: 1e-3 } as const;
    expect(refused(add(file, 'checks', check))).toBe(
      "a.b can't be a name, because a dot is not allowed in one. Write a-b, for example.",
    );
    const operator = "or is a logical operator, so it can't be a name.";
    expect(refused(add(file, 'transistors', { ...M2, name: 'or' }))).toBe(operator);
    expect(refused(typeEquation(file, 'or = 2'))).toBe(operator);
  });

  it('leaves what reads a removed part, and a length that another one has', () => {
    const tied = sheet({
      params: [
        { name: 'L_M1', owner: 'choice', value: 1e-6 },
        { name: 'gm_id_M1', owner: 'choice', value: 12 },
      ],
      transistors: [
        { ...M1, L: 'L_M1', gm_id: 'gm_id_M1' },
        { ...M2, L: 'L_M1' },
      ],
      equations: [{ name: 'gain', expr: 'M1.gm*Rout' }],
    });
    const next = made(remove(tied, ['transistors', 0]));
    expect(next.params).toEqual([{ ...tied.params![0], name: 'L_M2' }]);
    expect(next.transistors).toEqual([{ ...M2, L: 'L_M2' }]);
    expect(next.equations).toEqual(tied.equations);
  });

  it('removes the value of a component also where an equation reads it', () => {
    const read = sheet({
      params: [{ name: 'R1', owner: 'choice', value: 1000 }],
      elements: [{ ...R1, between: ['a', 'b'], value: 'R1' }],
      equations: [{ name: 'pole', expr: '1/(2*pi*R1*C)' }],
    });
    expect(made(remove(read, ['elements', 0]))).toEqual(sheet({ equations: read.equations }));
  });

  it('removes the copy of a sheet with the last block that uses it', () => {
    const block = { name: 'b1', ref: 'x' };
    const two = sheet({
      blocks: [block, { ...block, name: 'b2' }],
      sheets: [
        { name: 'x', sheet: sheet({}) },
        { name: 'other', sheet: sheet({}) },
      ],
    });
    const one = made(remove(two, ['blocks', 0]));
    expect(one.sheets).toHaveLength(2);
    expect(made(remove(one, ['blocks', 0])).sheets).toEqual([two.sheets![1]]);
  });

  it('refuses a path that leads to nothing', () => {
    const gone = 'This entry is no longer in the sheet.';
    expect(refused(remove(file, ['transistors', 1]))).toBe(gone);
    expect(refused(remove(file, ['imposed', 'vdd']))).toBe(gone);
    expect(refused(setKey(file, ['transistors', 3, 'd'], 'x'))).toBe(gone);
    expect(refused(typeValue(file, ['transistors', 1, 'L'], '1u'))).toBe(gone);
    expect(refused(typeEquation(file, 'a = 2', ['equations', 0]))).toBe(gone);
    expect(refused(typeRequirement(file, 'a >= 2', ['checks', 0]))).toBe(gone);
  });

  it('refuses a key that the entry needs, or a value that it cannot hold', () => {
    expect(refused(setKey(file, ['transistors', 0, 'type'], undefined))).toMatch(/type/);
    expect(refused(setKey(file, ['transistors', 0, 'region'], 'off'))).toMatch(/takes/);
    expect(refused(setKey(file, ['title'], undefined))).toMatch(/title/);
  });
});

it('finds a transistor that states its drain current by its name', () => {
  const file = sheet({
    params: [{ name: 'I_x', owner: 'choice', value: 1e-6, unit: 'A' }],
    transistors: [{ ...M1, id: 'I_x' }],
    equations: [{ name: 'gain', expr: 'M1.gm' }],
  });
  expect(refused(add(file, 'transistors', { ...M2, name: 'M1' }))).toBe(
    'M1 is a part of the circuit already.',
  );
  const renamed = made(rename(file, 'part', 'M1', 'M5'));
  expect(renamed.transistors).toEqual([{ ...M1, name: 'M5', id: 'I_x' }]);
  expect(renamed.equations![0].expr).toBe('M5.gm');
  const typed = made(typeValue(file, ['transistors', 0, 'id'], 'I_x*1.1'));
  expect(typed.transistors).toEqual([{ ...M1, id: 'I_x*1.1' }]);
  expect(made(typeValue(typed, ['transistors', 0, 'id'], '2u')).params).toMatchObject([
    { name: 'I_x' },
    { name: 'id_M1', value: 2e-6, unit: 'A' },
  ]);
});

describe('a transistor that is untied', () => {
  /** The OTA with an ideal tail current, and with the voltage that is typed for each input. */
  const pair = (
    inputs: Record<string, number | string>,
    required?: FileSheet['required'],
  ): FileSheet => {
    const { transistors = [], elements = [], blocks: _, ...rest } = ota();
    return sheet({
      ...rest,
      params: [
        ...rest.params!,
        {
          name: 'V_vinn',
          owner: 'choice',
          value: 'find',
          range: { min: 0.5, max: 1.5 },
          unit: 'V',
        },
      ],
      imposed: { vdd: 'VDD', ...inputs },
      required,
      transistors: transistors.filter(({ name }) => name !== 'tail'),
      elements: [
        ...elements,
        { name: 'Itail', kind: 'I', between: ['tail', 'gnd'], value: 'I_tail' },
      ],
    });
  };
  const byOutput = pair({ vinp: 1.1, vinn: 'V_vinn' }, { 'V(out)': 'V_out_dc' });
  const byInputs = pair({ vinp: 1.1, vinn: 1.1 });

  /** What is one too many in a sheet, and what is left to set. */
  const countOf = (file: FileSheet) => {
    const { tooMany, left } = countStatements(readSheet(file).lines!);
    return { tooMany: tooMany.length, left: left.map(({ at }) => `${at.name}.${at.key}`) };
  };
  const indexOf = (file: FileSheet, name: string): number =>
    file.transistors!.findIndex((t) => t.name === name);
  /** The sheet with one transistor untied, and what that transistor states then. */
  const without = (file: FileSheet, name: string) => {
    const next = made(untie(file, [indexOf(file, name)]));
    const { L, W, gm_id } = next.transistors![indexOf(next, name)] as FileSized;
    return { file: next, states: { L, W, gm_id } };
  };

  it('has no gm/ID where a mirror gives its gate voltage and KCL its current', () => {
    const { file: next, states } = without(byOutput, 'ld');
    expect(states).toEqual({ L: 'L_ld_2', W: undefined, gm_id: undefined });
    expect(next.params!.map((p) => p.name).filter((name) => /_ld/.test(name!))).toEqual([
      'gm_id_ld',
      'L_ld',
      'L_ld_2',
    ]);
    expect([countOf(byOutput), countOf(next)]).toEqual([
      { tooMany: 0, left: [] },
      { tooMany: 0, left: [] },
    ]);
  });

  it('has its width left to set where both gates of a pair are typed', () => {
    const { file: next, states } = without(byInputs, 'inr');
    expect(states).toEqual({ L: 'L_inr', W: undefined, gm_id: undefined });
    expect([countOf(byInputs), countOf(next)]).toEqual([
      { tooMany: 0, left: [] },
      { tooMany: 0, left: ['inr.W'] },
    ]);
  });

  it('has a length of its own where it takes only that from another one', () => {
    const file = sheet({
      params: [{ name: 'L_M1', owner: 'choice', value: 1e-6, unit: 'm' }],
      transistors: [
        { ...M1, L: 'L_M1' },
        { ...M2, L: 'M1.L', gm_id: 12 },
      ],
    });
    const next = made(untie(file, [1]));
    expect(next.transistors![1]).toEqual({ ...M2, L: 'L_M2', gm_id: 12 });
    expect(next.params![1]).toEqual({ ...file.params![0], name: 'L_M2' });
  });

  it('keeps the gm/ID that sets its width, also beside a fault from before', () => {
    const twice = made(setKey(byOutput, ['imposed', 'vinn'], 1.1));
    expect(countOf(twice).tooMany).toBe(1);
    for (const sheet of [byOutput, twice])
      expect(without(sheet, 'inr').states).toEqual({
        L: 'L_inr',
        W: undefined,
        gm_id: 'gm_id_inr',
      });
  });
});

describe('the factor of a width that is taken from another transistor', () => {
  const mirror = sheet({
    params: [{ name: 'W_M1', owner: 'choice', value: 2e-6, unit: 'm' }],
    transistors: [
      { ...M1, d: 'in', L: 1e-6, W: 'W_M1' },
      { ...M2, g: 'in', L: 'M1.L', W: '2*M1.W' },
    ],
  });
  const widthOf = (file: FileSheet): unknown => (file.transistors!.at(-1) as FileSized).W;
  const typedFactor = (file: FileSheet, text: string): FileSheet =>
    made(typeFactor(file, file.transistors!.length - 1, text));
  const found = typedFactor(mirror, 'find');
  const factor = { name: 'm_M2', owner: 'choice', value: 'find', unit: '1' };

  it('is a number or an expression in the width itself', () => {
    expect(widthOf(typedFactor(mirror, '4'))).toBe('4*M1.W');
    expect(widthOf(typedFactor(mirror, '1'))).toBe('M1.W');
    expect(widthOf(typedFactor(mirror, ' '))).toBe('M1.W');
    expect(widthOf(typedFactor(mirror, 'k + 1'))).toBe('(k + 1)*M1.W');
    for (const text of ['0', '-2'])
      expect(refused(typeFactor(mirror, 1, text))).toBe('The ratio must be above 0.');
    expect(refused(typeFactor(mirror, 1, '2 V'))).not.toBe('');
    expect(refused(typeFactor(mirror, 0, '2'))).not.toBe('');
  });

  it('has a name where the tool finds it, because its range belongs to it', () => {
    expect(widthOf(found)).toBe('m_M2*M1.W');
    expect(found.params).toEqual([mirror.params![0], factor]);
    const lowest = ['params', 1, 'range', 'min'];
    for (const change of [typeValue(found, lowest, '0'), typeFactor(found, 1, '-1')])
      expect(refused(change)).toBe('The ratio must be above 0.');
    const ranged = made(typeValue(found, lowest, '1'));
    expect(ranged.params![1]).toEqual({ ...factor, range: { min: 1 } });
    // A number then takes the place of the word, and an empty field makes the two widths equal.
    expect(typedFactor(ranged, '3').params![1]).toMatchObject({ name: 'm_M2', value: 3 });
    expect(typedFactor(ranged, '')).toMatchObject({ params: mirror.params });
    expect(widthOf(typedFactor(ranged, ''))).toBe('M1.W');
  });

  it('goes with the width, and follows the name of the transistor', () => {
    const typed = made(typeValue(found, ['transistors', 1, 'W'], '3u'));
    expect(typed.params!.map((p) => p.name)).toEqual(['W_M1', 'W_M2']);
    expect(made(remove(found, ['transistors', 1])).params).toEqual(mirror.params);
    expect(made(remove(found, ['transistors', 0])).params ?? []).not.toContainEqual(factor);
    const renamed = made(rename(found, 'part', 'M2', 'M8'));
    expect(renamed.params![1]).toEqual({ ...factor, name: 'm_M8' });
    expect(widthOf(renamed)).toBe('m_M8*M1.W');
  });

  it('goes into a width of its own when the transistor is untied', () => {
    const widthAfter = (file: FileSheet): unknown => {
      const { params, transistors } = made(untie(file, [1]));
      expect(params!.map((p) => p.name)).toEqual(['W_M1', 'L_M2', 'W_M2']);
      expect(transistors![1]).toMatchObject({ L: 'L_M2', W: 'W_M2' });
      return params![2].value;
    };
    expect(widthAfter(mirror)).toBe(4e-6);
    expect(widthAfter(found)).toBe('find');
    expect(widthAfter(typedFactor(found, '3'))).toBe(6e-6);
    // An expression stays one, and it keeps its parentheses.
    const { transistors } = made(untie(typedFactor(mirror, 'k + 1'), [1]));
    expect(transistors![1]).toMatchObject({ W: '(k + 1)*0.000002' });
    const open = made(typeValue(mirror, ['transistors', 0, 'W'], 'find'));
    expect(widthAfter(open)).toBe('find');
  });

  it('keeps a value that the designer named', () => {
    const named = made(add(mirror, 'params', { name: 'k', owner: 'choice', value: 3, unit: '1' }));
    const scaled = typedFactor(named, 'k');
    expect(widthOf(scaled)).toBe('k*M1.W');
    expect(typedFactor(scaled, 'find').params![1]).toMatchObject({ name: 'k', value: 'find' });
    expect(made(typeValue(scaled, ['transistors', 1, 'W'], '')).params![1].name).toBe('k');
  });
});

describe('renaming', () => {
  it('changes a transistor everywhere, with the numbers that were typed for it', () => {
    const file = ota();
    const next = made(rename(file, 'part', 'in', 'M1'));
    const text = writeSheet(next);
    expect(next.params!.map((p) => p.name)).toContain('gm_id_M1');
    expect(next.transistors![1]).toMatchObject({ name: 'M1', L: 'L_M1', gm_id: 'gm_id_M1' });
    expect(next.transistors![2]).toMatchObject({ name: 'inr', L: 'L_M1', W: 'M1.W' });
    expect(text).toContain('"1/(M1.gds + ld.gds)"');
    expect(text).toContain('"label": "gm/ID of in"');
    expect(text).not.toMatch(/\bin\.|L_in|gm_id_in/);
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
  ] as const)('gives the same file after renaming the %s %s to %s and back', (kind, from, to) => {
    const file = ota();
    const there = made(rename(file, kind, from, to));
    expect(writeSheet(there)).not.toBe(EXAMPLES['five-transistor-ota']);
    expect(writeSheet(made(rename(there, kind, to, from)))).toBe(EXAMPLES['five-transistor-ota']);
  });

  it('keeps apart a value, a part and a node with one name', () => {
    const file = sheet({
      params: [{ name: 'in', owner: 'spec', value: 1 }],
      ports: ['in'],
      transistors: [{ ...M1, d: 'gnd', name: 'in', note: 'in' }],
      equations: [{ name: 'y', expr: 'in*in.gm + V(in) - V( in )*sin(in)' }],
      metadata: {
        canvas: { parts: { in: [0, 1], M9: 'hide' }, ports: { in: ['left', 2] } },
        sweeps: { in: { min: 0 } },
        heading: 'in',
      },
    });
    const value = made(rename(file, 'value', 'in', 'x'));
    expect(value.equations![0].expr).toBe('x*in.gm + V(in) - V( in )*sin(x)');
    expect(value.metadata).toEqual({ ...file.metadata, sweeps: { x: { min: 0 } } });
    const part = made(rename(file, 'part', 'in', 'x'));
    expect(part.equations![0].expr).toBe('in*x.gm + V(in) - V( in )*sin(in)');
    expect(part.transistors).toEqual([{ ...file.transistors![0], name: 'x' }]);
    expect(part.metadata).toEqual({
      ...file.metadata,
      canvas: { parts: { x: [0, 1], M9: 'hide' }, ports: { in: ['left', 2] } },
    });
    const node = made(rename(file, 'node', 'in', 'x'));
    expect(node.equations![0].expr).toBe('in*in.gm + V(x) - V( x )*sin(in)');
    expect(node.transistors).toEqual([{ ...file.transistors![0], g: 'x' }]);
    expect(node.ports).toEqual(['x']);
    expect(node.metadata).toMatchObject({
      canvas: { parts: { in: [0, 1] }, ports: { x: ['left', 2] } },
    });
  });

  it('renames a result with its limit and its requirement', () => {
    const file = made(
      typeRequirement(sheet({ equations: [{ name: 'T0', expr: 'a' }] }), 'T0 >= 45 dB'),
    );
    const next = made(rename(file, 'value', 'T0', 'Av'));
    expect(next.checks).toMatchObject([{ id: 'Av_min', lhs: 'Av', rhs: 'Av_min' }]);
    expect(next.params).toMatchObject([{ name: 'Av_min' }]);
  });

  it('refuses a name that is taken, and the ground', () => {
    const file = ota();
    expect(refused(rename(file, 'part', 'in', 'ld'))).toBe('ld is a part of the circuit already.');
    expect(refused(rename(file, 'value', 'Av', 'CL'))).toBe('CL is defined already.');
    expect(refused(rename(file, 'part', 'CL', 'Av'))).toBe('Av is defined already.');
    expect(refused(rename(file, 'node', 'mir', 'out'))).toMatch(/would join the two/);
    expect(refused(rename(file, 'node', 'gnd', 'vss'))).toMatch(/0 V/);
    expect(refused(rename(file, 'node', 'mir', 'gnd'))).toMatch(/0 V/);
    // A netlist reads both spellings as one node.
    expect(refused(rename(file, 'node', 'mir', 'GND'))).toMatch(/0 V/);
    expect(refused(add(file, 'transistors', { ...M1, s: 'Gnd' }))).toMatch(/0 V/);
    expect(refused(rename(file, 'part', 'M9', 'M8'))).toBe('This sheet has no M9.');
    expect(refused(rename(file, 'value', 'Av', 'A.v'))).toMatch(/can't be a name/);
  });
});

describe('the copy of a sheet', () => {
  const reference = sheet({
    ports: ['vb'],
    params: [{ name: 'I_ref', owner: 'choice', value: 1e-6, unit: 'A' }],
    transistors: [
      { ...M1, name: 'ref' },
      { ...M2, name: 'spare' },
    ],
    provides: ['ref.W'],
  });
  const file = sheet({
    blocks: [{ name: 'bias', ref: 'x', ports: { vb: 'n1' }, params: { I_ref: 'I' } }],
    transistors: [{ ...M1, W: 'bias.ref.W' }],
    sheets: [{ name: 'x', sheet: reference }],
  });
  const place = ['sheets', 0, 'sheet'];

  it('can change where this sheet does not read it', () => {
    const inside = made(rename(reference, 'part', 'spare', 'M2'));
    expect(made(setKey(file, place, inside)).sheets![0].sheet).toEqual(inside);
  });

  it.each([
    ['part', 'ref', 'M1', 'ref.W'],
    ['value', 'I_ref', 'I', 'I_ref'],
    ['node', 'vb', 'gate', 'vb'],
  ] as const)('refuses to rename its %s %s, which this sheet reads', (kind, from, to, read) => {
    const inside = made(rename(reference, kind, from, to));
    expect(refused(setKey(file, place, inside))).toContain(`uses ${read} of bias`);
  });

  it.each(['ref', 'X.ref', 'X'])('keeps %s, which this sheet gives a table', (way) => {
    const outer = {
      ...{ formatVersion: reference.formatVersion, title: 'outer', ports: ['vb'] },
      transistors: [M1, M2].map((t, i) => ({ ...t, name: ['ref', 'spare'][i], d: 'vb', g: 'vb' })),
      blocks: ['X', 'Y'].map((name) => ({ name, ref: 'x', ports: { vb: 'vb' } })),
      sheets: [{ name: 'x', sheet: reference }],
    } as FileSheet;
    const bias = { name: 'bias', ref: 'outer', ports: { vb: 'n1' }, devices: { [way]: 'lvt' } };
    const top = sheet({ blocks: [bias], sheets: [{ name: 'outer', sheet: outer }] });
    const [first] = way.split('.');
    for (const [part, lost] of [
      [first, true],
      ['spare', false],
    ] as const) {
      const change = setKey(top, place, made(rename(outer, 'part', part, 'Z')));
      if (lost) expect(refused(change)).toBe(`block bias has no transistor ${way}.`);
      else expect(made(change).blocks).toEqual([bias]);
    }
    // A name inside the block of the block has to stay too.
    const inner = made(rename(reference, 'part', 'ref', 'Z'));
    const change = setKey(top, place, { ...outer, sheets: [{ name: 'x', sheet: inner }] });
    if (way === 'X.ref') expect(refused(change)).toBe('block bias has no transistor X.ref.');
    else expect(made(change).blocks).toEqual([bias]);
  });

  it('is changed as a sheet of its own', () => {
    expect(refused(setKey(file, [...place, 'title'], 'y'))).toMatch(/by itself/);
    expect(refused(typeValue(file, [...place, 'params', 0, 'value'], '2u'))).toMatch(/by itself/);
  });
});

describe('any change', () => {
  const PLACES = [
    ['title'],
    ['params', 0, 'value'],
    ['params', 9, 'operatingRange', 'min'],
    ['params', 11, 'range', 'max'],
    ['imposed', 'vdd'],
    ['required', 'V(out)'],
    ['transistors', 0, 'W'],
    ['transistors', 1, 'L'],
    ['transistors', 1, 'gm_id'],
    ['transistors', 2, 'W'],
    ['elements', 0, 'value'],
    ['equations', 2, 'expr'],
    ['headroom', 'min'],
    ['checks', 0, 'rhs'],
    ['blocks', 0, 'params', 'I_ref'],
    ['metadata', 'canvas', 'parts', 'in'],
    ['goal', 'min'],
    ['sheets', 0, 'sheet'],
  ] satisfies EntryPath[];
  const TEXTS = ['', '12', '0.5 µm', '45 dB', '2*L_ld', 'in.gm/CL', 'CL', 'V(out)', '(', '1 V'];
  const NAMES = ['in', 'ld', 'CL', 'Av', 'out', 'vdd', 'gnd', 'L_in', 'bias', 'st1', 'x', 'a b'];
  const LINES = [
    ...['Av >= 40 dB', 'x', 'GBW', '3 V <= Av', 'z = 2', 'z = 2*x', 'Av = 3', '', '= >='],
    ...['headroom >= 50 mV', 'in.headroom >= 0.1', 'CL = 3 pF', 'headroom', 'Av = dB(x)'],
  ];
  const ROWS = [['checks', 0], ['checks', 40], ['headroom'], ['transistors', 1, 'headroom']];

  function changeOf(file: FileSheet, number: () => number): Change {
    const one = <T>(list: readonly T[]): T => list[Math.floor(number() * list.length)];
    const kind = one(['part', 'value', 'node'] as const);
    return one([
      () => typeValue(file, one(PLACES), one(TEXTS)),
      () => setKey(file, one(PLACES), one([undefined, 5, 'x', null, {}])),
      () => rename(file, kind, one(NAMES), one(NAMES)),
      () => remove(file, one(PLACES).slice(0, 1 + Math.floor(number() * 3))),
      () => typeRequirement(file, one(LINES), one([undefined, ...ROWS])),
      () => typeEquation(file, one(LINES), one([undefined, ['equations', 0], ['equations', 40]])),
      () => add(file, 'transistors', { ...M1, name: one(NAMES), L: 1e-6 }),
      () => add(file, 'elements', { ...R1, name: one(NAMES), between: ['x', 'out'] }),
    ])();
  }

  it.each(Object.keys(EXAMPLES) as (keyof typeof EXAMPLES)[])(
    'leaves %s a file that can be read, or is refused',
    (name) => {
      const number = numbersFrom(1);
      let changes = 0;
      for (let run = 0; run < 20; run++) {
        let file = frozen(example(name));
        for (let i = 0; i < 15; i++) {
          const change = changeOf(file, number);
          if ('refused' in change) {
            expect(change.refused).toMatch(/^\S.*\.$/);
            for (const fix of change.fixes ?? []) expect(readSheet(fix.file).findings).toEqual([]);
            continue;
          }
          changes++;
          file = frozen(change.file);
          expect(readSheet(file).findings).toEqual([]);
          expect(JSON.parse(writeSheet(file))).toEqual(file);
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
      const damaged = damage(example('two-stage-ota'), 0) as object;
      const file = frozen({ ...damaged, formatVersion: 3 }) as FileSheet;
      for (let i = 0; i < 5; i++) expect(() => changeOf(file, number)).not.toThrow();
    }
  });
});
