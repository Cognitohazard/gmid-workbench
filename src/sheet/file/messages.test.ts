// What a sheet file says of an entry that gives no number. A message names each value, each transistor
// and each column as the designer writes it in the file, and it gives the cause and what to change.

import { m1Of } from './file.fixtures';
import { describe, expect, it } from 'vitest';
import type { DeviceTable } from '../../types';
import { lineText, standardProblems, verdictReason } from '../describe';
import { evaluateSheet } from '../eval';
import { runSheet } from '../index';
import { table } from '../library.fixtures';
import { ota, settings } from './circuits.fixtures';
import { readSheet } from './read';

/** Each message of the result of a file, once, or else the reason of its verdict. */
function said(file: object, t: DeviceTable = table): string[] {
  const { verdict, items, warnings } = evaluateSheet(readSheet(file).lines!, t, undefined, {
    settings,
  });
  const why = verdictReason(verdict!, items).map(lineText).join(' ');
  const all = warnings.length ? warnings.map(({ message }) => message) : [why];
  return [...new Set(all.map((text) => text.replaceAll('\u00a0', ' ')))];
}

/** A sheet with one transistor at a typed operating point, and what else it holds. */
const M1 = { name: 'M1', type: 'n', L: 5e-7, gm_id: 12, vds: 0.5, vsb: 0, id: 1e-5 };
const sheet = (over: object) => ({ formatVersion: 3, title: 'one', transistors: [M1], ...over });
/** A sheet with a block, and what else it holds. */
const around = (inside: object, over: object = {}) => ({
  ...{ formatVersion: 3, title: 'around', blocks: [{ name: 'a', ref: 'one' }] },
  ...{ sheets: [{ name: 'one', sheet: inside }], ...over },
});
const spec = (name: string, value: number, over: object = {}) => ({
  ...{ name, owner: 'spec', value },
  ...over,
});
const x = { name: 'x', owner: 'choice', value: 'find', range: { min: 1, max: 10 } };
const C = [spec('C1', 1e-12, { unit: 'F' }), spec('C2', 1e-12, { unit: 'F' })];
const equation = (expr: string) => sheet({ equations: [{ name: 'y', expr }] });

/** The demo device without some of its columns, and with others that copy one of them. */
function withColumnsOf(without: RegExp, more: readonly string[] = []): DeviceTable {
  const { quantities } = table.grid;
  const kept = [...quantities].filter(([name]) => !without.test(name));
  const copies = more.map((name) => [name, quantities.get('id')!] as const);
  return { ...table, grid: { ...table.grid, quantities: new Map([...kept, ...copies]) } };
}
const noCaps = withColumnsOf(/^c/);
const tw = sheet({ equations: [{ name: 'tw', expr: 'M1.gm/M1.cgg' }] });

type Case = readonly [name: string, file: object, messages: readonly string[], t?: DeviceTable];
const expectEach = (cases: readonly Case[]): void =>
  cases.forEach(([name, file, messages, t]) =>
    it(name, () => {
      expect(said(file, t)).toEqual(messages);
    }),
  );

describe('the size of a transistor that gives no number', () => {
  const by = (gm_id: string, over: object) => sheet({ transistors: [{ ...M1, gm_id }], ...over });
  expectEach([
    [
      'names the division and the value that is zero',
      by('12/z', { params: [spec('z', 0)] }),
      [
        'Transistor M1 cannot be sized, because gm_id gives no number. ' +
          'gm_id divides by z, which is zero. ' +
          'Change z or gm_id of transistor M1.',
      ],
    ],
    [
      'names the column that its table lacks',
      tw,
      [
        'tw gives no number. ' +
          'The table of transistor M1 holds no column for cgg. ' +
          'Load a table that holds a column for cgg.',
      ],
      noCaps,
    ],
    [
      'names that column inside a block',
      around(tw),
      [
        'tw in block a gives no number. ' +
          'The table of transistor M1 holds no column for cgg. ' +
          'Load a table that holds a column for cgg.',
      ],
      noCaps,
    ],
    [
      'names the two statements that both set the operating point',
      sheet({ transistors: [{ ...M1, ft: 1e9 }] }),
      [
        'One of gm/ID of M1, ft of M1, the source-body voltage of M1, L of M1 and the drain-source voltage of M1 is one too many, because the others already give it. ' +
          'Remove gm/ID of M1, or another one of them.',
      ],
    ],
  ]);
});

describe('an expression that the tool cannot read', () => {
  const parallel = 'C1 || C2';
  expectEach([
    [
      'is named in a requirement on two capacitances',
      sheet({
        params: [...C, { ...x, unit: 'F', range: { min: 1e-13 } }],
        required: { x: parallel },
      }),
      [
        'x gives no number. ' +
          'x is written as C1 || C2. ' +
          'The sign || is for resistances only, so write C1 + C2.',
      ],
    ],
    [
      'is named on the left of a requirement',
      sheet({ params: [x], required: { 'log(x)': 0.5 } }),
      [
        'A requirement is written as log(x). ' +
          'The name log stands for two functions, so write ln or log10.',
      ],
    ],
    [
      'is named with its place',
      sheet({ params: [x], required: { x: '5 +' } }),
      [
        'x gives no number. ' +
          'x has a syntax error in 5 +. ' +
          'The error is at the end of the expression. ' +
          'An operator has nothing after it. ' +
          'Correct the syntax of x.',
      ],
    ],
    [
      'is named at a voltage',
      ota({ imposed: { ...ota().imposed, inp: 'log(5)' } }),
      [
        'V(inp) is written as log(5). ' +
          'The name log stands for two functions, so write ln or log10.',
      ],
    ],
    [
      'is named at an end of an operating range',
      sheet({ params: [spec('y', 1, { operatingRange: { min: 0.5, max: 'log(5)' } })] }),
      [
        'The entry of range end y=lo is not well formed. ' +
          'The entry of range end y=hi is not well formed. ' +
          'Range end y=hi sets y to log(5). ' +
          'The name log stands for two functions, so write ln or log10.',
      ],
    ],
    [
      'is named in a value that it reads',
      equation('log(5) + M1.gm'),
      [
        'y gives no number. ' +
          'y is written as log(5) + M1.gm. ' +
          'The name log stands for two functions, so write ln or log10.',
      ],
    ],
    [
      'is named with a function that there is not',
      equation('2*sin(M1.gm)'),
      ['y gives no number. y is written as 2*sin(M1.gm). The tool has no function sin.'],
    ],
    [
      'is named with such a function in a requirement',
      sheet({ params: [x], required: { 'x + sin(x)/100': 5 } }),
      ['A requirement is written as x + sin(x)/100. The tool has no function sin.'],
    ],
  ]);
});

describe('a name that stands for nothing', () => {
  expectEach([
    [
      'is a quantity that the table lacks',
      equation('M1.gmm'),
      [
        'y reads M1.gmm, and M1 has no quantity or table column of that name. ' +
          'Load a table with that column, or change y.',
      ],
    ],
    [
      'is a transistor that the sheet lacks',
      equation('M9.gm'),
      [
        'y reads M9.gm, and the sheet has no transistor or block named M9. ' +
          'Add a part named M9, or change y.',
      ],
    ],
    [
      'is a value that a block does not give',
      around(sheet({ equations: [{ name: 'w', expr: 'M1.W' }] }), {
        equations: [{ name: 'y', expr: 'a.zz' }],
      }),
      [
        'y reads a.zz, and block a gives no value of that name. ' +
          'Add zz to the sheet of block a, or change y.',
      ],
    ],
    [
      'is in a requirement',
      ota({ required: { 'M9.gm': 1e-4 } }),
      [
        'A requirement names M9.gm, and the sheet has no transistor or block named M9. ' +
          'Add a part named M9, or remove the requirement.',
      ],
    ],
    [
      'is at an end of an operating range',
      sheet({ params: [spec('CL', 1e-12, { operatingRange: { min: 'M4.cgg', max: 2e-12 } })] }),
      [
        'Range end CL=lo sets CL to M4.cgg. ' +
          'The sheet has no transistor or block named M4. ' +
          'Add a part named M4, or change the expression that range end CL=lo sets CL to.',
      ],
    ],
  ]);
});

describe('a name with two underscores', () => {
  expectEach([
    [
      'keeps them where the reader refuses it',
      sheet({ equations: [{ name: 'x__y', expr: '1' }] }),
      ["x__y can't be a name, because __ is not allowed in one. Write x_y, for example."],
    ],
    [
      'keeps them where the file has another way to read the value',
      equation('M1__gm'),
      ['Write M1.gm in place of M1__gm.'],
    ],
  ]);
});

describe('a requirement in a block', () => {
  it('names the transistor of another block as the cause, where its current comes from there', () => {
    const leg = (vds: number) => ({
      ...{ formatVersion: 3, title: 'leg', provides: ['M1.id'] },
      params: [{ name: 'I', owner: 'choice', value: 1e-5, unit: 'A' }],
      transistors: [{ ...M1, vds, id: 'I' }],
      checks: [{ id: 'small', kind: 'critical', lhs: 'M1.W', op: '<=', rhs: 1 }],
    });
    const file = {
      ...{ formatVersion: 3, title: 'chain' },
      blocks: [
        { name: 'm', ref: 'far' },
        { name: 'a', ref: 'leg', params: { I: 'm.M1.id' } },
      ],
      sheets: [
        { name: 'far', sheet: leg(99) },
        { name: 'leg', sheet: leg(0.6) },
      ],
    };
    const [m, a] = evaluateSheet(readSheet(file).lines!, table, undefined, { settings }).blocks!;
    const reasonOf = ({ checks }: Pick<typeof m, 'checks'>) => checks.map((c) => c.detail);
    expect(reasonOf(a)).toEqual(['Not calculated, because transistor m.M1 is outside its table.']);
    const own = 'Not calculated, because transistor M1 is outside its table.';
    expect(reasonOf(m)).toEqual([own]);
    expect(reasonOf(m1Of(m))).toEqual([own]);
  });
});

describe('a table that states no temperature', () => {
  const warm = { ...table, meta: { ...table.meta, filled: ['temp'] } } as DeviceTable;
  const run = (transistors: object[]) =>
    runSheet(
      readSheet(sheet({ equations: [{ name: 'vt', expr: 'k*T/q' }], transistors })).lines!,
      warm,
    );
  const notes = (transistors: object[]) =>
    run(transistors).warnings.filter((w) => w.rule === 'sheet-table-temperature');

  it('is told at the transistor that is sized on it, or else at the equation', () => {
    expect(notes([M1])).toEqual([]);
    expect(run([M1]).transistors![0].sizing!.fallbacks!.map((f) => f.quantity)).toContain('T');
    expect(notes([])).toHaveLength(1);
    expect(notes([{ ...M1, vds: 99 }])).toHaveLength(1);
  });
});

describe('a message about a sheet file', () => {
  it('keeps the name of a table that has two underscores', () => {
    const device = 'sky130_fd_pr__nfet_01v8';
    const named = { ...table, id: { ...table.id, device } };
    const { lines } = readSheet(sheet({ transistors: [{ ...M1, id: 1e-7 }] }));
    const said = runSheet(lines!, named).warnings.map((w) => w.message);
    expect(said.join()).toContain(
      `M1 is narrower than one finger of the table ${device}, 500\u00a0nm`,
    );
  });

  it('keeps the message standard', () => {
    const files = [tw, equation('M1.gmm'), equation('M9.gm'), equation('log(5) + M1.gm')];
    const lines = files.flatMap((file) => said(file, noCaps));
    expect(lines.flatMap((line) => line.split(/(?<=\.) /)).flatMap(standardProblems)).toEqual([]);
  });
});
