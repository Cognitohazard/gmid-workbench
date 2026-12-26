// A transistor and a block that a sheet file places more than once, and the tables that an earlier file gives
// to a block: the lines of each copy, and what the count of the statements asks of it.

import { describe, expect, it } from 'vitest';
import { countStatements } from '../count';
import { treeOf } from '../structure';
import type { FileSheet } from './form';
import { pathOf, readSheet } from './read';
import { split } from './split';

/** A cascode stage with a load current. The voltage of its bias gate `vb` is one that the tool finds. */
const stage = (over: object = {}) => ({
  formatVersion: 3,
  title: 'stage',
  ports: ['in', 'out', 'vdd'],
  params: [
    { name: 'I_load', owner: 'choice', value: 1e-5 },
    { name: 'V_x', owner: 'choice', value: 0.3 },
  ],
  imposed: { vb: 'find' },
  required: { 'V(x)': 'V_x' },
  transistors: [
    { name: 'M1', type: 'n', d: 'x', g: 'in', s: 's', b: 'gnd', L: 5e-7, gm_id: 15 },
    { name: 'M2', type: 'n', d: 'out', g: 'vb', s: 'x', b: 'gnd', L: 5e-7, gm_id: 12 },
  ],
  elements: [
    { name: 'I1', kind: 'I', between: ['vdd', 'out'], value: 'I_load' },
    { name: 'Rs', kind: 'R', between: ['s', 'gnd'], value: '0.1/I_load' },
  ],
  equations: [{ name: 'A0', expr: 'M1.gm/M1.gds' }],
  checks: [],
  ...over,
});

const [a, b] = [
  { name: 'a', ref: 'stage', params: { I_load: 'I' }, ports: { in: 'i', out: 'o1', vdd: 'vdd' } },
  { name: 'b', placed: 'a', ports: { in: 'i', out: 'o2', vdd: 'vdd' } },
];

/** Two copies of the stage, each with a load of its own. */
const twice = (inner: object = {}, over: object = {}): object => ({
  formatVersion: 3,
  title: 'two stages',
  params: [{ name: 'I', owner: 'spec', value: 2e-5 }],
  imposed: { vdd: 1.8, i: 0.9 },
  elements: [
    { name: 'R1', kind: 'R', between: ['o1', 'gnd'], value: 1e6 },
    { name: 'R2', kind: 'R', between: ['o2', 'gnd'], value: 2e6 },
  ],
  equations: [{ name: 'difference', expr: 'a.M1.id - b.M1.id' }],
  checks: [],
  blocks: [a, b],
  sheets: [{ name: 'stage', sheet: stage(inner) }],
  ...over,
});

const read = (file: object) => {
  const { lines, findings } = readSheet(file);
  expect(findings).toEqual([]);
  return lines!;
};
const messages = (file: object) =>
  readSheet(file).findings.map(({ message, path }) => [path.join('/'), message]);

/** What the count finds, each place as the path of its block, its list, its name and its key. */
function countOf(file: object) {
  const { tooMany, left, found, choices } = countStatements(read(file));
  type At = (typeof left)[number]['at'];
  const said = ({ sheet, list, name, key }: At) =>
    `${sheet}${list}/${name}${key === undefined ? '' : `/${key}`}`;
  return {
    tooMany: tooMany.map(({ statements }) => statements.map(said)),
    left: left.map(({ at }) => said(at)),
    found: found.map(({ at }) => said(at)),
    choices,
  };
}

describe('a transistor that is placed twice', () => {
  const M1 = { name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' };
  const own = { L: 5e-7, gm_id: 15, region: 'triode', device: 'nch', headroom: { min: 0.05 } };
  const M2 = { name: 'M2', type: 'n', placed: 'M1', d: 'x', g: 'x', s: 'gnd', b: 'gnd' };

  it('has two lines, and the second one has the width and the length of the first', () => {
    const headroom = { min: 0.05, kind: 'advisory' };
    const { transistors } = read({
      ...{ formatVersion: 3, title: 'mirror', equations: [], checks: [] },
      transistors: [M2, { ...M1, ...own, headroom }],
    });
    const same = { region: 'triode', device: 'nch', headroom: { min: '0.05', kind: 'advisory' } };
    expect(transistors).toMatchObject([
      {
        ...{ name: 'M2', at: 0, placed: 'M1', diode: true, ...same },
        nodes: { d: 'x', g: 'x', s: 'gnd', b: 'gnd' },
        states: { L: { written: 'M1__L' }, W: { written: 'M1__W' } },
      },
      { name: 'M1', at: 1, ...same, states: { gm_id: { written: '15' } } },
    ]);
    expect(Object.keys(transistors[0].states)).toEqual(['L', 'W']);
    expect(transistors[1]).not.toHaveProperty('placed');
    expect(transistors[1]).not.toHaveProperty('diode');
  });
});

describe('a block that is placed twice', () => {
  it('has the sizes and the values of the first one', () => {
    const { blocks } = read(twice());
    expect(blocks[1]).toMatchObject({ name: 'b', placed: 'a', ports: b.ports });
    expect(blocks[1]).not.toHaveProperty('params');
    const { doc } = blocks[1];
    expect(doc?.from).toBe('a.');
    expect(doc?.params.map((p) => [p.name, p.expr])).toEqual([
      ['I_load', 'I_load'],
      ['V_x', 'V_x'],
    ]);
    expect(doc?.transistors[0]).toMatchObject({
      placed: 'M1',
      states: { L: { written: 'M1__L', at: 'a.' }, W: { written: 'M1__W', at: 'a.' } },
    });
    // The equation is about the second one, with its own voltages.
    expect(doc?.equations).toEqual([{ name: 'A0', expr: 'M1__gm/M1__gds' }]);
  });

  it('needs no statement of its own', () => {
    expect(countOf(twice())).toEqual({
      tooMany: [],
      left: [],
      found: ['a.imposed/vb'],
      choices: 0,
    });
  });

  it.each([
    [
      'a voltage',
      {
        imposed: {},
        elements: [
          ...stage().elements,
          { name: 'C1', kind: 'C', between: ['vb', 'gnd'], value: 1e-12 },
        ],
      },
      'a.imposed/vb',
    ],
    [
      'a gm/ID',
      {
        transistors: [
          { name: 'M1', type: 'n', d: 'x', g: 'in', s: 's', b: 'gnd', L: 5e-7 },
          { name: 'M2', type: 'n', d: 'out', g: 'vb', s: 'x', b: 'gnd', L: 5e-7, gm_id: 12 },
        ],
      },
      'a.transistors/M1/gm_id',
    ],
    [
      'a value',
      {
        params: [
          { name: 'I_load', owner: 'spec', value: 1e-5 },
          { name: 'V_x', owner: 'choice' },
        ],
      },
      'blocks/a/V_x',
    ],
  ])('asks for %s that is missing one time, at the first one', (_what, inner, place) => {
    expect(countOf(twice(inner)).left).toEqual([place]);
  });

  it('names a statement too many at the first one', () => {
    const { tooMany } = countOf(twice({ imposed: { vb: 1.1 } }));
    expect(tooMany).toHaveLength(1);
    expect(tooMany[0].every((at) => at.startsWith('a.'))).toBe(true);
  });

  it('has the values of the first one of a pair that is placed twice too', () => {
    const pair = {
      ...{ formatVersion: 3, title: 'pair', ports: ['i', 'o1', 'o2', 'vdd'] },
      ...{ equations: [], checks: [], params: [{ name: 'I', owner: 'spec', value: 1e-5 }] },
      blocks: [b, a],
      sheets: [{ name: 'stage', sheet: stage() }],
    };
    const ports = { i: 'i', o1: 'o1', o2: 'o2', vdd: 'vdd' };
    const lines = read(
      twice(
        {},
        {
          equations: [],
          blocks: [
            { name: 'p', ref: 'pair', ports },
            { name: 'q', placed: 'p', ports: { ...ports, o1: 'o3', o2: 'o4' } },
          ],
          sheets: [{ name: 'pair', sheet: pair }],
        },
      ),
    );
    const from = (block: string, inner: string) =>
      lines.blocks.find((x) => x.name === block)?.doc?.blocks.find((x) => x.name === inner)?.doc
        ?.from;
    expect(from('p', 'a')).toBeUndefined();
    expect([from('p', 'b'), from('q', 'a'), from('q', 'b')]).toEqual(['p.a.', 'p.a.', 'p.a.']);
    // Each of these paths leads to a sheet.
    const { levels } = treeOf(lines);
    expect(levels.has('p.a.M1.')).toBe(true);
    for (const { line } of levels.values())
      for (const { at } of Object.values(line?.states ?? {}).flatMap((s) => s ?? []))
        if (at !== undefined) expect(levels.has(at)).toBe(true);
  });

  it('is found in the file through the sheet of the first one', () => {
    const file = twice() as FileSheet;
    const entry = { sheet: 'b.', list: 'equations', name: 'A0' } as const;
    expect(pathOf(file, entry)).toEqual(['sheets', 0, 'sheet', 'equations', 0]);
  });
});

describe('an earlier file that gives tables to a block', () => {
  const refusal = 'Only a design names tables. Give each transistor of the block its table there.';

  /** A bias with a mirror `X` in it, whose transistor `out` has a second placement. */
  const mirror = {
    ...{ formatVersion: 3, title: 'mirror', ports: ['i'] },
    transistors: [
      { name: 'ref', type: 'n', d: 'i', g: 'i', s: 'gnd', b: 'gnd', L: 5e-7, gm_id: 10 },
      { name: 'ref2', type: 'n', placed: 'ref', d: 'i', g: 'i', s: 'gnd', b: 'gnd' },
      { name: 'cas', type: 'n', d: 'i', g: 'i', s: 'gnd', b: 'gnd', L: 5e-7, gm_id: 10 },
    ],
  };
  const inBias = (X: object, devices: object, bias2: object = {}) => ({
    ...{ formatVersion: 3, title: 'two biases' },
    blocks: [
      { name: 'bias', ref: 'bias', devices, ports: { i: 'i1' } },
      { name: 'bias2', ref: 'bias', ...bias2, ports: { i: 'i2' } },
    ],
    sheets: [
      {
        name: 'bias',
        sheet: {
          ...{ formatVersion: 3, title: 'bias', ports: ['i'] },
          blocks: [
            { name: 'X', ref: 'mirror', ports: { i: 'i' }, ...X },
            { name: 'X2', placed: 'X', ports: { i: 'i' } },
          ],
          sheets: [{ name: 'mirror', sheet: mirror }],
        },
      },
    ],
  });

  /** The table of each transistor in the design that the file gives. */
  const tablesOf = (...of: Parameters<typeof inBias>): unknown =>
    split(inBias(...of) as FileSheet).design.tables;

  it('has one entry in its design for each transistor', () => {
    expect(tablesOf({}, { 'X.ref': 'lvt' })).toEqual({ 'bias.X.ref': 'lvt' });
    expect(tablesOf({}, {}, { devices: { 'X.ref': 'lvt' } })).toEqual({ 'bias2.X.ref': 'lvt' });
    expect(tablesOf({}, {}, { device: 'hvt' })).toEqual({
      'bias2.X.ref': 'hvt',
      'bias2.X.cas': 'hvt',
    });
    // The outer entry wins, and a transistor keeps the table that is named for it alone.
    const own = { device: 'rvt', devices: { ref: 'rvt', cas: 'rvt' } };
    expect(tablesOf(own, { X: 'hvt', 'X.ref': 'lvt' })).toEqual({
      ...{ 'bias.X.ref': 'lvt', 'bias.X.cas': 'rvt' },
      ...{ 'bias2.X.ref': 'rvt', 'bias2.X.cas': 'rvt' },
    });
  });

  it('gives the table to each second placement too, and keeps the other block as it is', () => {
    const { sheet, design } = split(inBias({}, { 'X.ref': 'lvt' }) as FileSheet);
    const { lines, findings } = readSheet(sheet, design);
    expect(findings).toEqual([]);
    const devices = lines!.blocks.map((bias) =>
      bias.doc!.blocks.map((x) => x.doc!.transistors.map((t) => t.device).join()),
    );
    expect(devices).toEqual([
      ['lvt,lvt,', 'lvt,lvt,'],
      [',,', ',,'],
    ]);
  });

  it('is refused where nothing takes it apart', () => {
    const file = inBias({}, { ref: 'lvt' }, { device: 'hvt' });
    expect(messages(file)).toEqual([
      ['blocks/0/devices', refusal],
      ['blocks/1/device', refusal],
    ]);
  });
});
