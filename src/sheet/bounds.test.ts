// What the typed values and Kirchhoff's current law alone say about the values of a sheet file.

import { describe, expect, it } from 'vitest';
import { boundsOf } from './bounds';
import { readSheet, type FileSheet } from './file';
import { evaluateSheet } from './eval';
import { ota, settings, sizesOf, wired } from './file/circuits.fixtures';
import { LIBRARY, table, wholeFile } from './library.fixtures';

const all = (file: FileSheet) => boundsOf(readSheet(file).lines!, 1e-14);
const bounds = (file: FileSheet) => all(file).of;
const find = (name: string) => ({ name, owner: 'choice', value: 'find', unit: 'A' });

/** Numbers between 0 and 1 that are the same in each run. */
const draws = (seed: number) => () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;

describe('the bounds that Kirchhoff’s current law gives', () => {
  it('leave out the voltages of a transistor, because the table gives their sign', () => {
    const of = bounds(
      ota({
        params: [find('x')],
        required: { x: 'M3.vds' },
        imposed: { ...ota().imposed!, x: 1 },
        ports: [...ota().ports!, 'x'],
      }),
    );
    expect(of('n:x')).toEqual([1, 1]);
    expect(of('p:x')).toEqual([-Infinity, Infinity]);
  });

  it('are the sum of the currents that are known, where the others only add', () => {
    const of = bounds(ota({ params: [find('I_tail')], required: { 'M1.id': 2e-5 } }));
    expect(of('d:M1.id')).toEqual([2e-5, 2e-5]);
    expect(of('d:M2.id')).toEqual([0, Infinity]);
    expect(of('d:M5.id')).toEqual([2e-5, Infinity]);
    expect(of('p:I_tail')).toEqual([2e-5, Infinity]);
  });

  it('are an upper limit for a part of a known current', () => {
    const of = bounds(ota({ params: [{ ...find('I_tail'), value: 2e-5 }] }));
    for (const half of ['M1', 'M2', 'M3', 'M4']) expect(of(`d:${half}.id`)).toEqual([0, 2e-5]);
  });

  it('are one number where every current at the node is known', () => {
    const required = { 'M1.id': 2e-5, 'M2.id': 1e-5 };
    const [least, most] = bounds(ota({ params: [find('I_tail')], required }))('p:I_tail');
    expect(least).toBeCloseTo(3e-5, 12);
    expect(most).toBe(least);
  });

  it('follow from a gm and a gm/ID, and from an expression', () => {
    const params = [find('I_tail'), { name: 'GBW', owner: 'spec', value: 5e7, unit: 'Hz' }];
    const [least] = bounds(ota({ params, required: { 'M1.gm': '2*pi*GBW/1e12' } }))('p:I_tail');
    expect(least / ((2 * Math.PI * 5e7 * 1e-12) / 15)).toBeCloseTo(1, 9);
  });

  it('read the current of a resistor only from known voltages, because it can flow either way', () => {
    const file = (required: object) =>
      ({
        formatVersion: 3,
        title: 'a follower on a resistor',
        ports: ['vdd', 'in', 'far'],
        imposed: { vdd: 1.8, in: 1.2, far: 0.5 },
        params: [find('I_b')],
        transistors: [{ ...wired('M1', 'n', 'vdd in out gnd'), L: 5e-7, gm_id: 15, id: 2e-5 }],
        elements: [
          { name: 'I1', kind: 'I', between: ['out', 'gnd'], value: 'I_b' },
          { name: 'R1', kind: 'R', between: ['out', 'far'], value: 1e4 },
        ],
        required,
      }) as unknown as FileSheet;
    expect(bounds(file({}))('p:I_b')).toEqual([-Infinity, Infinity]);
    const [least, most] = bounds(file({ 'V(out)': 0.6 }))('p:I_b');
    expect([least / 1e-5, most / 1e-5]).toEqual([expect.closeTo(1, 9), expect.closeTo(1, 9)]);
  });
});

describe('the rounding of the bounds', () => {
  const typed = (file: FileSheet, ids: Record<string, number | string>): object[] =>
    (file.transistors as { name: string }[]).map((t) =>
      ids[t.name] === undefined ? t : { ...t, id: ids[t.name] },
    );
  const without = (list: object[], name: string, key: string): object[] =>
    list.map((t) =>
      'name' in t && t.name === name
        ? Object.fromEntries(Object.entries(t).filter(([k]) => k !== key))
        : t,
    );
  const outcomeOf = (file: FileSheet) => {
    const by = { rangePoint: 'none' as const, settings };
    const { verdict, items } = evaluateSheet(readSheet(file).lines!, table, undefined, by);
    return {
      verdict: verdict!.verdict,
      outside: items!.filter((i) => i.status === 'failed' && i.cause.kind === 'outside-range'),
    };
  };

  // Read the other way round, the loop makes an error larger by one million in each pass.
  it.each([1e-3, 3e-6, 1e-6])('does not grow in a branch with %s of the tail current', (share) => {
    // E1 has no gm/ID yet.
    const branch = { ...wired('E1', 'n', 'vdd ve tail gnd'), L: 5e-7, id: `${share}*I_tail` };
    const file = {
      ...ota(),
      params: [{ ...find('I_tail'), range: { min: 1e-6, max: 1e-3 } }],
      imposed: { ...ota().imposed!, ve: 'find', inn: 'find' },
      transistors: [...typed(ota(), { M1: 1e-5, M2: 1e-5 }), branch],
      required: {},
    } as unknown as FileSheet;
    expect(bounds(file)('p:I_tail')[0] / 2e-5).toBeCloseTo(1, 2);
    expect(outcomeOf(file)).toEqual({ verdict: 'undetermined', outside: [] });
  });

  // M3 without a gm/ID leaves the sheet unfinished, and only the typed currents say something then.
  it.each([
    { rest: 0, isFinished: true },
    { rest: 0, isFinished: false },
    { rest: 1e-9, isFinished: true },
    { rest: 1e-9, isFinished: false },
  ])('puts a current below zero only by more than that: $rest A', ({ rest, isFinished }) => {
    const currents = typed(ota(), { M1: 1e-5, M2: 2e-5, M5: 3e-5 - rest });
    const file = {
      ...ota(),
      params: [{ ...find('I_b'), range: { min: 0 } }],
      imposed: { ...ota().imposed!, inn: 'find' },
      transistors: isFinished ? currents : without(currents, 'M3', 'gm_id'),
      elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'tail'], value: 'I_b' }],
      required: {},
    } as unknown as FileSheet;
    const { verdict, outside } = outcomeOf(file);
    expect(outside).toHaveLength(rest ? 1 : 0);
    // Finished, the source would also need less than 0 V across it, and that is proved.
    const proved = isFinished ? 'no-operating-point' : 'non-compliant';
    expect(verdict).toBe(rest ? proved : 'undetermined');
  });
});

describe('an empty value', () => {
  const spec = (name: string, value?: number) => ({ name, owner: 'spec', value });

  it('says nothing about what reads it', () => {
    const slew = (value?: number) =>
      bounds(
        ota({
          params: [spec('SR', value), spec('C_L', 1e-12), find('I_tail')],
          required: { I_tail: 'SR*C_L' },
        }),
      )('p:I_tail');
    expect(slew()).toEqual([0, Infinity]);
    for (const end of slew(2e7)) expect(end / 2e-5).toBeCloseTo(1, 9);
  });

  // Filling in what is missing can give the finished design back, so no bound can rule it out.
  it.each([...LIBRARY.keys()].filter((path) => /five-tr|miller|folded/.test(path)))(
    'never rules out the design that it was taken from: %s',
    (path) => {
      const file = wholeFile(path);
      const res = evaluateSheet(readSheet(file).lines!, table, undefined, {
        settings,
        rangePoint: 'none',
      });
      const design = [
        ...[...sizesOf(res)].map(([name, { id }]) => [`d:${name}.id`, Math.abs(id)] as const),
        ...(file.params ?? []).map(({ name }) => [`p:${name}`, res.values[name]] as const),
      ];
      const next = draws(7);
      for (let i = 0; i < 40; i++) {
        const share = [0.1, 0.3, 0.6][i % 3];
        const cut = structuredClone(file) as { params?: object[]; transistors?: object[] };
        for (const [entry, key] of [
          ...(cut.params ?? []).map((p) => [p, 'value'] as const),
          ...(cut.transistors ?? []).flatMap((t) =>
            ['gm_id', 'id', 'W'].map((q) => [t, q] as const),
          ),
        ])
          if ((entry as Record<string, unknown>)[key] !== 'find' && next() < share)
            Reflect.deleteProperty(entry, key);
        const { of, contradiction } = all(cut as FileSheet);
        expect(contradiction).toBeUndefined();
        const out = design.filter(([id, x]) => {
          const slack = 1e-4 * Math.abs(x);
          return x < of(id)[0] - slack || x > of(id)[1] + slack;
        });
        expect(out).toEqual([]);
      }
    },
  );
});

describe('a contradiction of the typed values', () => {
  it.each([...LIBRARY.keys()])('is in no sheet of the library: %s', (path) => {
    expect(all(wholeFile(path)).contradiction).toBeUndefined();
  });

  it('names each typed value once, where one of them gives several currents', () => {
    const transistors = [
      ...ota().transistors!,
      { ...wired('M6', 'n', 'vdd inp tail gnd'), L: 5e-7, id: '2*I_x' },
    ];
    const file = ota({
      params: [...ota().params!, { name: 'I_x', owner: 'choice', value: 8e-6, unit: 'A' }],
      transistors,
      required: { 'M1.id': 'I_x' },
    });
    const { contradiction } = all(file);
    expect(contradiction?.path).toBe('M2.');
    expect(contradiction!.most / -4e-6).toBeCloseTo(1, 9);
    expect(contradiction!.typed.map(({ name }) => name).sort()).toEqual(['I_tail', 'I_x']);
  });
});
