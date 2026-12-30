// What differs between two sheets, and that a sheet has the same version exactly where nothing does.

import { describe, expect, it } from 'vitest';
import { differencesOf, versionOf, type Difference } from './compare';
import { amplifier, damage, example, numbersFrom } from './file.fixtures';
import type { FileSheet } from './form';
import { readSheet } from './read';
import { writeSheet } from './write';

/** The differences of two sheets as lines, after a check that the versions agree with the list. */
function between(one: FileSheet, other: FileSheet): string[] {
  const list = differencesOf(one, other);
  expect(versionOf(one) === versionOf(other)).toBe(list.length === 0);
  return list.flatMap(({ part, name, keys }) =>
    keys.map((key) => [part, name, ...key].filter((x) => x !== '').join('/')),
  );
}

/** What differs between the common-source stage and the same with other entries. */
const against = (over: Parameters<typeof amplifier>[0]): string[] =>
  between(amplifier(), amplifier(over));

const { params, equations, checks, transistors, imposed } = amplifier() as Required<FileSheet>;
const [M1, M2] = transistors;

/** The sheet with the entries of each list in the other order. */
const turned = (sheet: FileSheet): FileSheet =>
  Object.fromEntries(
    Object.entries(sheet)
      .map(([key, value]) => [
        key,
        Array.isArray(value) ? [...(value as unknown[])].reverse() : value,
      ])
      .reverse(),
  ) as FileSheet;

describe('two sheets with the same version', () => {
  it('is the same sheet with other words, metadata and found values', () => {
    const words = { label: 'a', note: 'b', displayUnit: 'mV' };
    expect(
      against({
        title: 'another title',
        description: 'more',
        params: params.map((p) => ({ ...p, ...words })),
        transistors: transistors.map((t) => ({ ...t, ...words })),
        checks: checks.map((c) => ({ ...c, ...words, justification: 'c' })),
        metadata: { saved: '2026-12-01T10:00:00Z', sweeps: { I1: { min: 1, max: 2 } } },
        found: { for: 'x', values: { I1: 1e-5 } },
      }),
    ).toEqual([]);
  });

  it('is the same sheet with its entries in another order', () => {
    const sheet = example('two-stage-ota');
    expect(turned(sheet)).not.toEqual(sheet);
    expect(between(sheet, turned(sheet))).toEqual([]);
  });

  it('is another sheet with a list of supplies, also with an empty one', () => {
    expect(against({ supplies: ['vdd'] })).toEqual(['supplies/vdd']);
    expect(against({ supplies: [] })).toEqual(['supplies']);
  });

  it('is the same sheet without what an empty list, an empty object or a false mark says', () => {
    expect(
      against({
        blocks: [],
        required: {},
        transistors: [{ ...M1, testbench: false, bidirectional: false }, M2],
      }),
    ).toEqual([]);
  });

  it.each([
    [2e-5, '20u'],
    [-2e-5, '-20u'],
    ['2e-5', 0.00002],
    ['M1.gm/(M1.gds + M2.gds)', ' (M1.gm) / (M1.gds+M2.gds)'],
    ['V(out)', 'V( out )'],
    ['1 || 2', '(1)||2'],
  ])('is the same sheet with %s written as %s', (one, other) => {
    const stage = (rhs: unknown): FileSheet => amplifier({ checks: [{ ...checks[0], rhs }] });
    expect(between(stage(one), stage(other))).toEqual([]);
    const required = (left: unknown): FileSheet => amplifier({ required: { [String(left)]: 1 } });
    expect(between(required(one), required(other))).toEqual([]);
  });

  it('is the sheet that was written and read again', () => {
    const sheet = example('two-stage-ota');
    expect(between(sheet, readSheet(JSON.parse(writeSheet(sheet))).file!)).toEqual([]);
  });

  // The version is stored in the files of designers. If this one changes, each of them holds a version
  // that no sheet has any more, so raise RULE with it.
  it('has a version that stays', () => {
    const expr = '-A0^2 >= 1 and not A0 < 20u ? max(M1.ro || M2.ro, 1k) : V(out)';
    const inner = {
      formatVersion: 3,
      title: 'bias',
      transistors: [{ name: 'M1', type: 'n', d: 'g', g: 'g', s: 'gnd', b: 'gnd', L: 1e-6 }],
    };
    const sheet = {
      formatVersion: 3,
      title: 'stage',
      params: [{ name: 'I1', owner: 'choice', value: 'find', range: { min: 2e-6 }, unit: 'A' }],
      ports: ['out', 'vb'],
      imposed: { out: 0.9 },
      required: { 'M1.gm': '2m' },
      blocks: [{ name: 'bias', ref: 'bias', ports: { g: 'vb' }, params: { L: 'L1' } }],
      transistors: [{ ...inner.transistors[0], name: 'M2', bidirectional: true }],
      elements: [{ name: 'R1', kind: 'R', between: ['out', 'gnd'], value: '1M', testbench: true }],
      equations: [{ name: 'x', expr, unit: 'V' }],
      headroom: { min: 0.05, kind: 'advisory' },
      checks: [{ id: 'c1', kind: 'critical', lhs: 'x', op: '==', rhs: 1, tolPct: 5 }],
      goal: { min: 'M2.W' },
      simplifications: ['no-clm', { name: 'no-clm', vds: 'V(out)/2' }],
      sheets: [{ name: 'bias', libraryVersion: '1-0', sheet: inner }],
    } as unknown as FileSheet;
    // The version holds every key, also one that the sheet has to lose before it can be calculated.
    expect(readSheet(sheet).findings.map(({ message }) => message)).toEqual([
      'The gate of M2 is on its drain, so M2 conducts one way only.',
    ]);
    expect(versionOf(sheet)).toBe('1-9bbdbd38159c5bf6');
    const spaced = {
      ...sheet,
      equations: [{ name: 'x', expr: expr.replaceAll(' ', '  '), unit: 'V' }],
    };
    expect(versionOf(spaced as FileSheet)).toBe(versionOf(sheet));
  });
});

describe('the list of differences', () => {
  it.each<[string, Parameters<typeof amplifier>[0], string[]]>([
    ['another equation', { equations: [{ ...equations[0], expr: 'M1.gm*M1.ro' }] }, ['A0/expr']],
    [
      'the other order of a product',
      { equations: [{ ...equations[0], expr: 'a*b' }] },
      ['A0/expr'],
    ],
    ['a renamed equation', { equations: [{ ...equations[0], name: 'Av' }] }, ['A0', 'Av']],
  ])('has %s', (_, over, names) => {
    expect(against(over)).toEqual(names.map((name) => `equations/${name}`));
  });

  it('has what is new, what is gone, and each key that differs', () => {
    expect(
      against({
        ports: ['vdd', 'in', 'out', 'bias'],
        imposed: { ...imposed, out: 0.9 },
        required: { 'V(out)': 'V_out' },
        feedback: { out: 'in' },
        params: params.map((p) =>
          p.name === 'I1' ? { ...p, value: 'find', range: { min: 2e-6, max: 2e-4 } } : p,
        ),
        transistors: [{ ...M1, b: 'x', L: 'L_M2', region: 'triode' }],
        elements: [{ name: 'R1', kind: 'R', between: ['out', 'gnd'], value: '1M' }],
        headroom: { min: 0.05, kind: 'advisory' },
        checks: [{ ...checks[0], kind: 'advisory', rhs: 20 }],
        sigmas: 3,
        goal: 'none',
        provides: ['A0', 'M1.W'],
        simplifications: ['no-clm'],
        blocks: [{ name: 'bias', ref: 'other', ports: { vb: 'vb' } }],
      }),
    ).toEqual([
      'params/I1/value',
      'params/I1/range/max',
      'ports/vb',
      'ports/bias',
      'imposed/out',
      'required/V(out)',
      'feedback/out',
      'blocks/bias',
      'transistors/M1/b',
      'transistors/M1/L',
      'transistors/M1/region',
      'transistors/M2',
      'elements/R1',
      'headroom',
      'sigmas',
      'checks/gain/kind',
      'checks/gain/rhs',
      'goal',
      'provides/A0',
      'provides/M1.W',
      'simplifications',
    ]);
  });

  it('gives each entry as the two sheets write it', () => {
    const changed = { ...equations[0], label: 'gain', expr: ' M1.gm*20k' };
    const added = { name: 'p1', expr: '1/A0' };
    const list = differencesOf(amplifier(), amplifier({ equations: [changed, added] }));
    expect(list).toEqual([
      { part: 'equations', name: 'A0', one: equations[0], other: changed, keys: [['expr']] },
      { part: 'equations', name: 'p1', other: added, keys: [[]] },
    ]);
  });

  it('has a port of a block that is left open, and not only one that is joined', () => {
    const block = (ports: object): FileSheet =>
      amplifier({ blocks: [{ name: 'bias', ref: 'other', ports }] });
    expect(between(block({}), block({ vb: null }))).toEqual(['blocks/bias/ports/vb']);
  });

  it('keeps a value and a node with the name of a key for words', () => {
    const named = (value: number): FileSheet =>
      amplifier({
        imposed: { note: value },
        blocks: [{ name: 'bias', ref: 'other', params: { label: value } }],
      });
    expect(between(named(1), named(2))).toEqual(['imposed/note', 'blocks/bias/params/label']);
  });

  it('has another order of the simplifications, because the first one applies', () => {
    const [a, b] = ['no-clm', { name: 'no-clm', vds: 0.5 }];
    expect(
      between(amplifier({ simplifications: [a, b] }), amplifier({ simplifications: [b, a] })),
    ).toEqual(['simplifications']);
  });

  it('has the correction of a form that the tool refuses', () => {
    const stage = (expr: string): FileSheet =>
      amplifier({
        params: [...params, { name: 'n', owner: 'choice', value: 2 }],
        equations: [{ name: 'A0', expr }],
      });
    // Beside a value `n`, `2n` has two readings. A quantity takes a dot.
    expect(between(stage('2n'), stage('2e-9'))).toEqual(['equations/A0/expr']);
    expect(between(stage('M1__gm'), stage('M1.gm'))).toEqual(['equations/A0/expr']);
    // Two values that are not resistances can't be in parallel, and `par` takes them.
    expect(between(stage('M1.cgg || M2.cgg'), stage('par(M1.cgg, M2.cgg)'))).toEqual([
      'equations/A0/expr',
    ]);
    expect(between(stage('(1'), stage('(2'))).toEqual(['equations/A0/expr']);
  });

  it('has a list of its own for each sheet of a block, one level down', () => {
    const parent = (L: number, libraryVersion?: string): FileSheet =>
      amplifier({
        sheets: [
          {
            name: 'stage',
            libraryVersion,
            sheet: amplifier({
              title: `L is ${L}`,
              sheets: [{ name: 'bias', sheet: amplifier({ transistors: [{ ...M1, L }] }) }],
            }),
          },
        ],
      });
    expect(between(parent(1e-6), parent(1e-6, '1-abc'))).toEqual([]);
    expect(between(parent(1e-6), parent(2e-6))).toEqual(['sheets/stage/sheet']);
    const inside = (list: readonly Difference[] = []) =>
      list.map(({ part, name, keys }) => ({ part, name, keys }));
    const [stage] = differencesOf(parent(1e-6), parent(2e-6));
    expect(inside(stage.inside)).toEqual([{ part: 'sheets', name: 'bias', keys: [['sheet']] }]);
    expect(inside(stage.inside?.[0].inside)).toEqual([
      { part: 'transistors', name: 'M1', keys: [['L']] },
    ]);
  });

  it('has only the sheet itself, and no list inside, for a block that one sheet has', () => {
    const sheets = [{ name: 'bias', sheet: amplifier() }];
    const [{ keys, inside }] = differencesOf(amplifier(), amplifier({ sheets }));
    expect({ keys, inside }).toEqual({ keys: [[]], inside: undefined });
  });

  it.each(['five-transistor-ota', 'two-stage-ota'] as const)(
    'has every value of %s, apart from its words',
    (name) => {
      const words = ['formatVersion', 'title', 'label', 'displayUnit'];
      const sheet = example(name);
      let values = 0;
      const change = (held: Record<string, unknown>): void => {
        for (const [key, value] of Object.entries(held)) {
          if (typeof value === 'object' && value !== null) change(value as Record<string, unknown>);
          else {
            held[key] = typeof value === 'number' ? value * 1.01 : `${String(value)}x`;
            expect(between(example(name), sheet).length > 0, `${key} ${String(value)}`).toBe(
              !words.includes(key),
            );
            held[key] = value;
            values++;
          }
        }
      };
      change(sheet as unknown as Record<string, unknown>);
      expect(values).toBeGreaterThan(200);
    },
  );

  it('is empty exactly where the version is the same, also for damaged files', () => {
    const next = numbersFrom(5);
    const damaged = (sheet: FileSheet): FileSheet => {
      const copy = structuredClone(sheet);
      damage(copy, next);
      return JSON.parse(JSON.stringify(copy)) as FileSheet;
    };
    for (let i = 0; i < 500; i++) {
      const one = damaged(example(i % 2 ? 'five-transistor-ota' : 'two-stage-ota'));
      expect(between(one, structuredClone(one))).toEqual([]);
      between(one, turned(one));
      between(one, damaged(one));
    }
  });
});
