// The finger width of a transistor in a sheet file, and its number of fingers in place of its width.

import { describe, expect, it } from 'vitest';
import { countStatements } from '../count';
import { evaluateSheet } from '../eval';
import { sweepSheet } from '../index';
import { sheetSensitivities } from '../sensitivity';
import { withFingers } from '../fingers';
import { table } from '../library.fixtures';
import { treeOf } from '../structure';
import { typeValue, untie } from './change';
import { ota, settings, sizesOf } from './circuits.fixtures';
import { without } from './remove';
import type { FileSheet, FileSized } from './form';
import { filled, type Pair } from './pair';
import { readSheet } from './read';
import { split } from './split';

/** The OTA with other keys for some transistors. A key that is undefined goes. */
const otaWith = (over: Readonly<Record<string, object>>, sheet: object = {}): FileSheet =>
  ota({
    ...sheet,
    transistors: (ota().transistors as FileSized[]).map((t) =>
      Object.fromEntries(
        Object.entries({ ...t, ...over[t.name] }).filter(([, v]) => v !== undefined),
      ),
    ),
  });

/** The findings of a sheet, each with its place in the file. */
const found = (file: FileSheet): string[] =>
  readSheet(file).findings.map((f) => `${f.path.join('/')}: ${f.message}`);

/** The finger width of each transistor of a sheet [m]. */
const fingers = (file: FileSheet): Record<string, unknown> => {
  const read = readSheet(file);
  expect(read.findings).toEqual([]);
  return Object.fromEntries(
    [...treeOf(withFingers(read.lines!)).levels.values()].flatMap(({ path, line }) =>
      line ? [[path.slice(0, -1), line.Wf]] : [],
    ),
  );
};

/** The finger widths that a sheet says itself, and not its design. */
const inSheet = ({ sheet }: Pair): Record<string, unknown> =>
  Object.fromEntries(
    (sheet.transistors as FileSized[]).flatMap(({ name, Wf }) =>
      Wf === undefined ? [] : [[name, Wf]],
    ),
  );

const calculated = (file: FileSheet) => {
  const read = readSheet(file);
  expect(read.findings).toEqual([]);
  return evaluateSheet(read.lines!, table, undefined, { settings });
};

const SELECTS = "selects a table, so it can't depend on a";
const FIX = 'Type a number, or read a choice or the finger width of another transistor.';

/** The choices of the OTA, with one for a finger width. */
const choice = (value?: unknown) => ({
  params: [
    { name: 'I_tail', owner: 'choice', value: 2e-5, unit: 'A' },
    { name: 'Wf_n', owner: 'choice', unit: 'm', ...(value === undefined ? {} : { value }) },
  ],
});

describe('the finger width in a sheet file', () => {
  it('is that of the transistor, and else that of the sheet', () => {
    expect(fingers(ota())).toEqual({
      M1: undefined,
      M2: undefined,
      M3: undefined,
      M4: undefined,
      M5: undefined,
    });
    const own = { M1: 4e-6, M2: 1e-6, M3: 1e-6, M4: 1e-6, M5: 2e-6 };
    const free = { M2: { W: undefined, gm_id: 15 }, M5: { Wf: 2e-6 } };
    expect(fingers(otaWith({ ...free, M1: { Wf: 4e-6 } }, { Wf: 1e-6 }))).toEqual(own);
    expect(fingers(otaWith({ M1: { Wf: 'M5.Wf' }, ...free }, { Wf: 1e-6 })).M1).toBe(2e-6);
    // One without a finger width of its own has that of the sheet, also where another one reads it.
    expect(fingers(otaWith({ M5: { Wf: 'M1.Wf' } }, { Wf: 1e-6 })).M5).toBe(1e-6);
  });

  it('is that of the transistor that it matches, before that of the sheet', () => {
    const M2 = (over: object, more: Record<string, object> = {}, sheet: object = {}): unknown =>
      fingers(otaWith({ M1: { Wf: 4e-6 }, ...more, M2: over }, { Wf: 1e-6, ...sheet })).M2;
    const free = { W: undefined, gm_id: undefined };
    expect(M2({})).toBe(4e-6);
    expect(M2({ W: '2*M1.W' })).toBe(4e-6);
    expect(M2({ Wf: 2e-6 })).toBe(2e-6);
    expect(M2({ ...free, nf: 'M1.nf' })).toBe(4e-6);
    // Without a width, the quantity that sizes it counts.
    expect(M2({ ...free, gm_id: 'M1.gm_id' })).toBe(4e-6);
    expect(M2({ ...free, gm_id: 15, L: 'M1.L' })).toBe(1e-6);
    // Through another transistor, and through a name that passes the width on.
    expect(M2({ W: 'M5.W' }, { M5: { gm_id: undefined, W: 'M1.W' } })).toBe(4e-6);
    const equations = [{ name: 'W_ref', expr: '2*M1.W', unit: 'm' }];
    expect(M2({ W: 'W_ref' }, {}, { equations })).toBe(4e-6);
    // A width that reads two transistors matches neither, and one of the other type reads other tables.
    expect(M2({ W: 'M1.W + M5.W' })).toBe(1e-6);
    expect(fingers(otaWith({ M1: { Wf: 4e-6 }, M4: { W: 'M1.W' } }, { Wf: 1e-6 })).M4).toBe(1e-6);
  });

  it('is that of the transistor of a block whose width is passed on', () => {
    const block: FileSheet = {
      formatVersion: 3,
      title: 'follower',
      ports: ['a'],
      params: [{ name: 'W_ref', owner: 'choice', unit: 'm' }],
      transistors: [
        { name: 'M9', type: 'n', d: 'a', g: 'a', s: 'gnd', b: 'gnd', L: 1e-6, W: 'W_ref' },
      ],
    } as FileSheet;
    const file = otaWith(
      { M5: { Wf: 4e-6 } },
      {
        Wf: 1e-6,
        sheets: [{ name: 'follower', sheet: block }],
        blocks: [
          { name: 'bias', ref: 'follower', ports: { a: 'vb' }, params: { W_ref: 'M5.W/4' } },
        ],
      },
    );
    expect(fingers(file)['bias.M9']).toBe(4e-6);
  });

  it('can be a choice', () => {
    expect(fingers(otaWith({ M1: { Wf: 'Wf_n' } }, { ...choice(4e-6), Wf: 1e-6 })).M1).toBe(4e-6);
    // The count asks for a choice without a value.
    expect(fingers(otaWith({ M1: { Wf: 'Wf_n' } }, choice())).M1).toBeNaN();
  });

  it('is refused where it depends on a result', () => {
    const refused = (why: string) => [
      `transistors/0/Wf: The finger width of M1 ${SELECTS} ${why}. ${FIX}`,
    ];
    expect(found(otaWith({ M1: { Wf: 'M1.W/4' } }))).toEqual(refused('result'));
    expect(found(otaWith({ M1: { Wf: '2*M5.Wf' } }))).toEqual(refused('result'));
    expect(
      found(
        otaWith({ M1: { Wf: 'w4' } }, { equations: [{ name: 'w4', expr: '4e-6', unit: 'm' }] }),
      ),
    ).toEqual(refused('result'));
    const spec = {
      params: [
        ...choice().params.slice(0, 1),
        { name: 'w4', owner: 'spec', value: 4e-6, unit: 'm' },
      ],
    };
    expect(found(otaWith({ M1: { Wf: 'w4' } }, spec))).toEqual(refused('spec'));
  });

  it('is refused where two transistors take it from each other, and where nothing defines it', () => {
    expect(found(otaWith({ M1: { Wf: 'M2.Wf' }, M2: { Wf: 'M1.Wf' } }))).toEqual([
      'transistors/0/Wf: M1 and M2 take their finger width from each other. Type one of them.',
    ]);
    // One that reads the loop is not in it.
    expect(found(otaWith({ M1: { Wf: 'M2.Wf' }, M2: { Wf: 'M2.Wf' } }))).toEqual([
      'transistors/1/Wf: The finger width of M2 is taken from itself. Type one.',
    ]);
    expect(found(otaWith({ M1: { Wf: 'Wzz' } }))).toEqual([
      'transistors/0/Wf: The finger width of M1 reads Wzz, and the sheet does not define it.',
    ]);
  });

  it('is refused where it is not above 0, also as a choice', () => {
    expect(found(otaWith({ M1: { Wf: 0 } }, { Wf: -1e-6 }))).toEqual([
      'Wf: The finger width of the sheet must be above 0.',
      'transistors/0/Wf: The finger width of M1 must be above 0.',
    ]);
    expect(found(otaWith({ M1: { Wf: 'Wf_n' } }, choice(-1e-6)))).toEqual([
      'params/1/value: The finger width of M1 must be above 0.',
    ]);
  });

  it('is read and named where the tool has to find it', () => {
    const read = readSheet(otaWith({ M1: { Wf: 'M2.Wf' }, M2: { Wf: 'find' } }, { Wf: 1e-6 }));
    expect(read.findings).toEqual([]);
    expect(read.notYet.map((n) => `${n.path.join('/')}: ${n.message}`)).toEqual([
      "transistors/1/Wf: The finger width of M2 can't be found yet. Type one.",
    ]);
  });

  it('is that of the first placement for a second one', () => {
    const file = ota({
      Wf: 1e-6,
      transistors: (ota().transistors as FileSized[]).map((t) => {
        if (t.name === 'M1') return { ...t, Wf: 4e-6 };
        const { name, type, d, g, s, b } = t;
        return name === 'M2' ? { name, type, placed: 'M1', d, g, s, b } : t;
      }),
    });
    expect(fingers(file)).toEqual({ M1: 4e-6, M2: 4e-6, M3: 1e-6, M4: 1e-6, M5: 1e-6 });
    // The second one is a transistor of its own without the first one.
    const [M2] = filled(without(split(file), ['transistors', 0])).transistors as FileSized[];
    expect(M2).toMatchObject({ name: 'M2', Wf: 4e-6, L: 5e-7, gm_id: 15 });
  });

  it('is the same in the second copy of a block', () => {
    const own = { type: 'n', s: 'gnd', b: 'gnd', g: 'in' };
    const mirror = {
      ...{ formatVersion: 3, title: 'mirror', ports: ['in', 'out'] },
      transistors: [
        { name: 'M1', ...own, d: 'in', L: 5e-7, gm_id: 15, Wf: 4e-6 },
        { name: 'M2', ...own, d: 'out', L: 'M1.L', W: '2*M1.W' },
      ],
    };
    const file = ota({
      Wf: 1e-6,
      sheets: [{ name: 'mirror', sheet: mirror }],
      blocks: [
        { name: 'a', ref: 'mirror', ports: { in: 'x', out: 'vdd' } },
        { name: 'b', placed: 'a', ports: { in: 'y', out: 'vdd' } },
      ],
    });
    expect(fingers(file)).toMatchObject({
      ...{ 'a.M1': 4e-6, 'a.M2': 4e-6, 'b.M1': 4e-6, 'b.M2': 4e-6 },
      M1: 1e-6,
    });
  });

  it('stays with a tied transistor when the first one goes', () => {
    const wf = (own: unknown): unknown => {
      const file = otaWith({ M1: { Wf: 4e-6 }, M2: { Wf: own } }, { Wf: 1e-6 });
      return (filled(without(split(file), ['transistors', 0])).transistors as FileSized[])[0].Wf;
    };
    expect(wf('M1.Wf')).toBe(4e-6);
    expect(wf(undefined)).toBe(4e-6);
    expect(wf(2e-6)).toBe(2e-6);
  });

  it('stays with a mirror whose width is open once the transistor between goes', () => {
    // M5 takes its width from M2, and M2 from M1, which has the finger width.
    const chain = otaWith(
      { M1: { Wf: 4e-6 }, M5: { gm_id: undefined, W: '2*M2.W' } },
      { Wf: 1e-6 },
    );
    expect(fingers(chain)).toMatchObject({ M1: 4e-6, M2: 4e-6, M5: 4e-6 });
    const { sheet, design } = without(split(chain), ['transistors', 1]);
    const left = filled({ sheet, design });
    expect(left.transistors!.at(-1)).not.toHaveProperty('W');
    expect(fingers(left)).toMatchObject({ M1: 4e-6, M5: 4e-6 });
    // Without a finger width of a transistor, nothing is written.
    const plain = otaWith({ M5: { gm_id: undefined, W: '2*M2.W' } });
    expect(JSON.stringify(without(split(plain), ['transistors', 1]))).not.toContain('Wf');
  });

  it('stays where a transistor has only the gm/ID or an equation of the removed one, or is untied', () => {
    const left = ({ sheet, design }: Pair) => fingers(filled({ sheet, design }));
    const others = { M3: 1e-6, M4: 1e-6 };
    // M2 and M5 match M1 without a width of their own, and M1 has the finger width.
    const size = { gm_id: 'M1.gm_id', W: undefined };
    const start = split(otaWith({ M1: { Wf: 4e-6 }, M2: size, M5: size }, { Wf: 1e-6 }));
    expect(left(start)).toEqual({ ...others, M1: 4e-6, M2: 4e-6, M5: 4e-6 });
    const removed = without(start, ['transistors', 0]);
    expect(left(removed)).toEqual({ ...others, M2: 4e-6, M5: 4e-6 });
    // M5 has the gm/ID of M2 now, so it matches M2.
    expect(inSheet(removed)).toEqual({});
    // Where both widths are open, one states the finger width, and the other one reads it there.
    const double = { gm_id: undefined, W: '2*M1.W' };
    const mirrors = split(otaWith({ M1: { Wf: 4e-6 }, M2: double, M5: double }, { Wf: 1e-6 }));
    const open = without(mirrors, ['transistors', 0]);
    expect(left(open)).toEqual({ ...others, M2: 4e-6, M5: 4e-6 });
    expect(inSheet(open)).toEqual({ M5: 'M2.Wf' });

    // The width goes through an equation, and M1 reads a choice.
    const equation = { name: 'W_pair', expr: 'M1.W', unit: 'm' };
    const read = { equations: [...ota().equations!, equation], ...choice(4e-6), Wf: 1e-6 };
    const named = otaWith({ M1: { Wf: 'Wf_n' }, M2: { gm_id: undefined, W: 'W_pair' } }, read);
    const after = without(split(named), ['transistors', 0]);
    expect(inSheet(after)).toEqual({ M2: 'Wf_n' });
    const untied = untie(split(otaWith({ M1: { Wf: 4e-6 }, M2: size }, { Wf: 1e-6 })), [1]);
    expect('pair' in untied && left(untied.pair)).toEqual({
      ...others,
      M1: 4e-6,
      M2: 4e-6,
      M5: 1e-6,
    });
  });

  it('has no slope, and a sweep takes only the loaded ones', () => {
    const { lines } = readSheet(
      ota({
        ...choice(table.meta.W),
        params: choice(table.meta.W).params.map((p) =>
          p.name === 'Wf_n' ? { ...p, range: { min: 1e-7, max: 20e-6 } } : p,
        ),
        Wf: 'Wf_n',
        required: { 'V(out)': 0.9 },
        checks: [{ name: 'gain', kind: 'spec', lhs: 'M1.gm/(M2.gds + M4.gds)', op: '>=', rhs: 10 }],
      }),
    );
    const slopes = sheetSensitivities(lines!, table);
    expect(slopes.map((s) => s.param)).toEqual(['I_tail']);
    expect(sheetSensitivities(lines!, table, undefined, { params: ['Wf_n'] })[0].error).toBe(
      'Wf_n is a finger width, and there are no tables between two finger widths. So it has no slope.',
    );
    expect(sweepSheet(lines!, 'Wf_n', table, 9).x).toEqual([table.meta.W]);
  });
});

describe('a finger width that is typed', () => {
  /** The pair after each text is typed into its field: that of a transistor, or of the sheet. */
  const typed = (from: Pair, ...texts: readonly (readonly [string, string])[]): Pair =>
    texts.reduce((pair, [of, text]) => {
      const change = typeValue(pair, wayTo(pair, of), text);
      if ('refused' in change) throw new Error(change.refused);
      return change.pair;
    }, from);
  const wayTo = ({ sheet }: Pair, address: string) => {
    const [name, key] = address.split('.');
    if (key === undefined) return [name];
    return ['transistors', sheet.transistors!.findIndex((t) => t.name === name), key];
  };
  const refusal = (from: Pair, of: string, text: string): string => {
    const change = typeValue(from, wayTo(from, of), text);
    return 'refused' in change ? change.refused : 'not refused';
  };
  const widths = (pair: Pair) => fingers(filled(pair));
  const start = split(ota());

  it('is a number of the design, also that of the whole sheet', () => {
    const pair = typed(start, ['Wf', '1u'], ['M5.Wf', '4 um']);
    expect(pair.sheet).toEqual(start.sheet);
    expect(pair.design.Wf).toBe(1e-6);
    expect(pair.design.values!['M5.Wf']).toBe(4e-6);
    expect(widths(pair)).toEqual({ M1: 1e-6, M2: 1e-6, M3: 1e-6, M4: 1e-6, M5: 4e-6 });
    expect(refusal(start, 'Wf', '3 V')).toBe('3 V is not a number in m.');
  });

  it('holds for each transistor that matches, and changes nothing in the sheet', () => {
    const pair = typed(start, ['Wf', '1u'], ['M1.Wf', '4u']);
    expect(pair.sheet).toEqual(start.sheet);
    expect(widths(pair)).toEqual({ M1: 4e-6, M2: 4e-6, M3: 1e-6, M4: 1e-6, M5: 1e-6 });
  });

  it('is that of the sheet again once it is cleared, also where it read a choice', () => {
    const pair = typed(start, ['Wf', '1u'], ['M1.Wf', '4u'], ['M1.Wf', '']);
    expect(pair.design).toEqual({ ...start.design, Wf: 1e-6 });
    expect(new Set(Object.values(widths(pair)))).toEqual(new Set([1e-6]));
    expect(typed(pair, ['Wf', '']).design).toEqual(start.design);

    const named = split(otaWith({ M5: { Wf: 'Wf_n' } }, { ...choice(4e-6), Wf: 1e-6 }));
    const cleared = typed(named, ['M5.Wf', '']);
    expect(widths(cleared).M5).toBe(1e-6);
    // The choice stays with its number, because the designer named it.
    expect(filled(cleared).params).toEqual(filled(named).params);
  });

  it('is refused where the tool has to find it, or where it is no width of its own', () => {
    expect(refusal(start, 'Wf', '-1u')).toBe('The finger width of the sheet must be above 0.');
    expect(refusal(start, 'M1.Wf', 'find')).toBe(
      "The finger width of M1 can't be found yet. Type one.",
    );
    expect(refusal(start, 'Wf', 'find')).toBe(
      "The finger width of the sheet can't be found yet. Type one.",
    );
    expect(refusal(start, 'M1.Wf', 'M1.W/4')).toBe(
      `The finger width of M1 ${SELECTS} result. ${FIX}`,
    );
  });

  it('stays with a transistor that is untied', () => {
    const untied = (pair: Pair): Pair => {
      const change = untie(pair, [1]);
      if ('refused' in change) throw new Error(change.refused);
      return change.pair;
    };
    const pair = untied(typed(start, ['Wf', '1u'], ['M1.Wf', '4u']));
    expect(inSheet(pair)).toEqual({});
    expect(pair.design.values).toMatchObject({ 'M1.Wf': 4e-6, 'M2.Wf': 4e-6 });
    // One that had the finger width of the sheet still has it.
    expect(untied(typed(start, ['Wf', '1u'])).design.values).not.toHaveProperty(['M2.Wf']);
    // A tie to the finger width goes with the tie to the width.
    const both = split(otaWith({ M1: { Wf: 4e-6 }, M2: { Wf: 'M1.Wf' } }, { Wf: 1e-6 }));
    expect(inSheet(untied(both))).toEqual({});
    expect(widths(untied(both)).M2).toBe(4e-6);
    expect(widths(untied(typed(both, ['M1.Wf', '']))).M2).toBe(1e-6);
    // A choice that it reads itself stays too.
    const named = split(otaWith({ M2: { Wf: 'Wf_n' } }, choice(4e-6)));
    expect(inSheet(untied(named))).toEqual({ M2: 'Wf_n' });
  });
});

describe('the number of fingers in a sheet file', () => {
  const reads = {
    Wf: table.meta.W,
    equations: [
      { name: 'n', expr: 'M5.nf' },
      { name: 'w', expr: 'M5.nf*M5.Wf', unit: 'm' },
    ],
  };
  const M5 = (over: object) => otaWith({ M5: { gm_id: undefined, ...over } }, reads);

  it('is the width over the finger width, and is not rounded', () => {
    const { values, ...res } = calculated(otaWith({}, reads));
    const W = sizesOf(res as never).get('M5')!.W!;
    expect(values.n).toBeCloseTo(W / table.meta.W!, 12);
    expect(values.w).toBeCloseTo(W, 12);
  });

  it('sizes the same design in place of the width', () => {
    const [byWidth, byFingers] = [M5({ W: 1.7e-5 }), M5({ nf: 1.7e-5 / table.meta.W! })].map((f) =>
      sizesOf(calculated(f)),
    );
    for (const [name, { W, id, vgs }] of byWidth) {
      const other = byFingers.get(name)!;
      expect(other.W! / W!).toBeCloseTo(1, 9);
      expect(other.id! / id!).toBeCloseTo(1, 9);
      expect(other.vgs! / vgs!).toBeCloseTo(1, 9);
    }
  });

  it('is one statement too many beside the width', () => {
    const read = readSheet(M5({ W: 1.7e-5, nf: 1.7 }));
    const { tooMany } = countStatements(read.lines!);
    expect(
      tooMany.map(({ statements }) => statements.map(({ name, key }) => `${name}.${key}`)),
    ).toEqual([['M5.nf', 'M5.W']]);
  });
});
