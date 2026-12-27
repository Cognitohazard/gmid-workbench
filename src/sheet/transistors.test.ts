// Each transistor of a sheet or of a block has one entry in the result, and one item.

import { describe, expect, it } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';
import type { DeviceTable } from '../types';
import { describe as describeItem, lineText } from './describe';
import { runSheet } from './index';
import { linesOfFile, m1Of, oneTransistor } from './file/file.fixtures';
import { wired } from './file/circuits.fixtures';
import { numberAt, type FileSheet } from './file';
import { table } from './library.fixtures';
import { pathOfItem, type Item } from './states';
import { childPath, devicesIn, type SheetResult, type TreeReports } from './types';

const POINT = { L: 5e-7, id: 1e-5, gm_id: 12, vds: 0.6, vsb: 0 };
const one = (name: string, over: object = {}) => ({ name, type: 'n' as const, ...POINT, ...over });
const run = (file: FileSheet, on: DeviceTable = table): SheetResult =>
  runSheet(linesOfFile(file), on);

/** The items of a transistor: its own, and those of its requirements. */
const itemsOf = ({ items = [] }: SheetResult, device: string): Item[] =>
  items.filter((i) => pathOfItem(i) === device || i.path.join('.') === device);
/** Where each report of a tree stands, in the order of the result. */
const placesIn = ({ transistors = [], blocks = [] }: TreeReports, path = ''): string[] => [
  ...transistors.map((t) => `transistor ${childPath(path, t.name)}`),
  ...blocks.flatMap((b) => {
    const at = childPath(path, b.name);
    return [`block ${at}`, ...placesIn(b, at)];
  }),
];

/** Two transistors at the top, a block with two more, and a block inside that block. */
const nested = (bias: object = { ...POINT, gm_id: 10 }): FileSheet => ({
  formatVersion: 3,
  title: 'top',
  transistors: [one('M2'), one('M1', { gm_id: 14 })],
  blocks: [{ name: 'stage', ref: 'stage' }],
  sheets: [
    {
      name: 'stage',
      sheet: {
        formatVersion: 3,
        title: 'stage',
        transistors: [one('M1', { gm_id: 16 }), one('M3', { gm_id: 18 })],
        blocks: [{ name: 'bias', ref: 'bias' }],
        sheets: [{ name: 'bias', sheet: oneTransistor(bias, { title: 'bias' }) }],
      },
    },
  ],
});

describe('the transistors of a result', () => {
  const res = run(nested());

  it('stand beside the blocks, in the order of the file', () => {
    expect(res.verdict?.verdict).toBe('compliant');
    expect(placesIn(res)).toEqual([
      ...['transistor M2', 'transistor M1', 'block stage'],
      ...['transistor stage.M1', 'transistor stage.M3', 'block stage.bias'],
      'transistor stage.bias.M1',
    ]);
  });

  it('have each number once, by the name that an expression reads', () => {
    const inversions = devicesIn(res, ({ values, status }, device) => {
      expect(status).toBe('ok');
      expect(Object.keys(values)).toEqual(expect.arrayContaining(['W', 'L', 'vgs', 'vds', 'gm']));
      for (const other of ['w', 'l']) expect(values).not.toHaveProperty(other);
      for (const [q, value] of Object.entries(values))
        expect(numberAt(res, `${device}.${q}`), `${device}.${q}`).toBe(value);
      return [Number(values.gm_id.toPrecision(9))];
    });
    expect(inversions).toEqual([12, 14, 16, 18, 10]);
  });

  it('have one item each, and their region is a requirement', () => {
    const own = res.items!.filter((i) => i.kind === 'transistor').map(pathOfItem);
    expect([...own].sort()).toEqual(devicesIn(res, (_, device) => [device]).sort());
    for (const device of own)
      expect(itemsOf(res, device).map((i) => [i.kind, pathOfItem(i), i.status])).toEqual([
        ['transistor', device, 'ok'],
        ['requirement', `${device}.region`, 'ok'],
      ]);
  });

  it('are the same in the report of a block, by their names there', () => {
    const [stage] = res.blocks!;
    expect(stage.items!.filter((i) => i.kind === 'transistor').map(pathOfItem)).toEqual(
      res
        .items!.filter((i) => i.kind === 'transistor' && i.path[0] === 'stage')
        .map((i) => pathOfItem({ ...i, path: i.path.slice(1) })),
    );
  });
});

describe('a transistor and a block with the name of a part of the result', () => {
  it.each(['givens', 'region', 'values', 'nodes', 'transistors'])('can be %s', (name) => {
    const other = `${name}2`;
    const res = run({
      formatVersion: 3,
      title: 'names',
      transistors: [one(name)],
      blocks: [{ name: other, ref: 'inner' }],
      sheets: [{ name: 'inner', sheet: { ...oneTransistor({}), transistors: [one(name)] } }],
      equations: [{ name: 'ratio', expr: `${name}.W/${other}.${name}.W` }],
    });
    expect(res.verdict?.verdict).toBe('compliant');
    expect(res.values.ratio).toBeCloseTo(1, 12);
    expect(placesIn(res)).toEqual([
      ...[`transistor ${name}`, `block ${other}`, `transistor ${other}.${name}`],
    ]);
    const keys = res.items!.map((i) => JSON.stringify([i.kind, i.path, i.name]));
    expect(new Set(keys).size).toBe(keys.length);
    for (const device of [name, `${other}.${name}`])
      expect(itemsOf(res, device).filter((i) => i.kind === 'transistor')).toHaveLength(1);
  });

  it.each(['givens', 'region', 'values', 'nodes', 'transistors'])('a block can be %s', (name) => {
    const res = run({
      formatVersion: 3,
      title: 'names',
      transistors: [one('M1')],
      blocks: [{ name, ref: 'inner' }],
      sheets: [{ name: 'inner', sheet: oneTransistor(POINT) }],
    });
    expect(res.verdict?.verdict).toBe('compliant');
    expect(placesIn(res)).toEqual(['transistor M1', `block ${name}`, `transistor ${name}.M1`]);
    expect(itemsOf(res, name).map((i) => i.kind)).toEqual(expect.arrayContaining(['sheet']));
    const keys = res.items!.map((i) => JSON.stringify([i.kind, i.path, i.name]));
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('the status of a transistor', () => {
  /** M1 with its drain on a resistor to the supply, and its gate at 0 V. */
  const switchedOff: FileSheet = {
    formatVersion: 3,
    title: 'a switch that is off',
    ports: ['vdd', 'g'],
    imposed: { vdd: 1, g: 0 },
    transistors: [
      { ...wired('M1', 'n', 'out g gnd gnd'), L: 1.8e-7, W: 1e-6, region: 'triode' },
    ] as FileSheet['transistors'],
    elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 1e4 }],
  };
  const openLine: FileSheet = {
    formatVersion: 3,
    title: 'a line without its last quantity',
    ports: ['in'],
    imposed: { out: 0.9, in: 'find' },
    transistors: [
      { ...wired('M1', 'n', 'out in gnd gnd'), L: 5e-7, id: 1e-5 },
    ] as FileSheet['transistors'],
  };
  const OWN = { kind: 'transistor', path: [], name: 'M1' };

  it.each<[string, FileSheet, string, object]>([
    [
      'outside its table',
      oneTransistor({ ...POINT, vds: 5 }),
      'failed',
      { cause: { kind: 'outside-table', data: { device: 'M1', quantity: 'vds', asked: 5 } } },
    ],
    [
      'without a size, because no gate voltage gives its gm/ID',
      oneTransistor({ ...POINT, gm_id: 60 }),
      'failed',
      { cause: { kind: 'outside-table', data: { device: 'M1', quantity: 'gm_id', asked: 60 } } },
    ],
    [
      'with a mistake on its line',
      oneTransistor({ ...POINT, L: '((' }),
      'failed',
      { cause: { kind: 'cannot-evaluate', data: { why: 'syntax', name: 'L' } } },
    ],
    [
      'in a sheet with a mistake that it does not read',
      { ...oneTransistor(POINT), equations: [{ name: 'z', expr: '((' }] },
      'ok',
      {},
    ],
    [
      'that is left to set',
      openLine,
      'withheld',
      { on: [{ kind: 'sheet', path: [], cause: 'not-determined' }] },
    ],
  ])('%s', (_, file, status, says) => {
    const res = run(file);
    expect(res.items!.filter((i) => pathOfItem(i) === 'M1')).toEqual([
      expect.objectContaining({ ...OWN, status }),
    ]);
    expect(itemsOf(res, 'M1')[0]).toMatchObject(says);
    const m1 = m1Of(res);
    expect(m1.status).toBe(status);
    expect(m1).not.toHaveProperty('verdict');
    expect('W' in m1.values).toBe(status === 'ok');
    if (status !== 'ok') expect(res.verdict?.verdict).toBe('undetermined');
  });

  it('is ok for a switch that is off, and its sizing says that it is off', () => {
    const res = run(switchedOff, ekvTable());
    expect(itemsOf(res, 'M1')).toEqual([expect.objectContaining({ ...OWN, status: 'ok' })]);
    expect(m1Of(res)).toMatchObject({ status: 'ok', sizing: { off: {} } });
    expect(numberAt(res, 'V(out)')).toBeCloseTo(1, 3);
  });

  const noLength = one('M1', { L: '1/0' });
  const inBlock: Partial<FileSheet> = {
    blocks: [{ name: 'bias', ref: 'bias' }],
    sheets: [{ name: 'bias', sheet: { formatVersion: 3, title: 'bias', transistors: [noLength] } }],
  };
  it.each<[string, Partial<FileSheet>, string]>([
    [
      'by its length',
      { transistors: [noLength, one('M2', { L: 'M1.L' }), one('M3', { L: 'M2.L' })] },
      'M1',
    ],
    [
      'by its current',
      { transistors: [noLength, one('M2', { id: 'M1.gm/10' }), one('M3', { id: 'M2.gm/10' })] },
      'M1',
    ],
    [
      'inside a block',
      { transistors: [one('M2', { L: 'bias.M1.L' }), one('M3', { L: 'M2.L' })], ...inBlock },
      'bias.M1',
    ],
  ])('names the first transistor of a chain that has no size, %s', (_, parts, first) => {
    const equations = [{ name: 'a', expr: 'M3.gm', unit: 'S' }];
    const { items = [] } = run({ formatVersion: 3, title: 'chain', ...parts, equations });
    const said = items
      .filter((i) => ['M2', 'M3', 'a'].includes(pathOfItem(i)))
      .map((i) => describeItem(i, [], { list: items }).body.map(lineText).join(' '));
    expect(said).toEqual(
      ['a', 'Transistor M2', 'Transistor M3'].map(
        (what) => `${what} is not calculated, because transistor ${first} cannot be sized.`,
      ),
    );
  });

  it('names a transistor outside its table by its path, also in the block', () => {
    const res = run(nested({ ...POINT, vds: 5 }));
    const inBias = res.blocks![0].blocks![0].transistors![0];
    expect(inBias.sizing?.outside?.map((o) => o.device)).toEqual(['stage.bias.M1']);
    expect(res.warnings.find((w) => w.severity === 'error')?.location).toBe('stage.bias.M1');
  });
});
