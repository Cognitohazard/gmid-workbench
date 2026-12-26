// The finger width of a transistor in a sheet file, and its number of fingers in place of its width.

import { describe, expect, it } from 'vitest';
import { countStatements } from '../count';
import { evaluateSheet } from '../eval';
import { sweepSheet } from '../index';
import { sheetSensitivities } from '../sensitivity';
import { withFingers } from '../fingers';
import { table } from '../library.fixtures';
import { treeOf } from '../structure';
import { ota, settings, sizesOf } from './circuits.fixtures';
import { without } from './remove';
import type { FileSheet, FileSized } from './form';
import { filled } from './pair';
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

const calculated = (file: FileSheet) => {
  const read = readSheet(file);
  expect(read.findings).toEqual([]);
  return evaluateSheet(read.lines!, table, undefined, { settings });
};

const SELECTS = "selects a table, so it can't depend on a";
const FIX = 'Type a number, or read a choice or the finger width of another transistor.';

describe('the finger width in a sheet file', () => {
  const choice = (value?: unknown) => ({
    params: [
      { name: 'I_tail', owner: 'choice', value: 2e-5, unit: 'A' },
      { name: 'Wf_n', owner: 'choice', unit: 'm', ...(value === undefined ? {} : { value }) },
    ],
  });

  it('is that of the transistor, and else that of the sheet', () => {
    expect(fingers(ota())).toEqual({
      M1: undefined,
      M2: undefined,
      M3: undefined,
      M4: undefined,
      M5: undefined,
    });
    expect(fingers(otaWith({ M1: { Wf: 4e-6 }, M2: { Wf: 'M1.Wf' } }, { Wf: 1e-6 }))).toEqual({
      M1: 4e-6,
      M2: 4e-6,
      M3: 1e-6,
      M4: 1e-6,
      M5: 1e-6,
    });
    // One without a finger width of its own has that of the sheet, also where another one reads it.
    expect(fingers(otaWith({ M2: { Wf: 'M1.Wf' } }, { Wf: 1e-6 })).M2).toBe(1e-6);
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

  it('stays with a tied transistor when the first one goes', () => {
    const wf = (own: unknown): unknown => {
      const file = otaWith({ M1: { Wf: 4e-6 }, M2: { Wf: own } }, { Wf: 1e-6 });
      return (filled(without(split(file), ['transistors', 0])).transistors as FileSized[])[0].Wf;
    };
    expect(wf('M1.Wf')).toBe(4e-6);
    expect(wf(undefined)).toBeUndefined();
    expect(wf(2e-6)).toBe(2e-6);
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
