// Reading a sheet file: what the calculation gets from it, what the check finds, where a finding
// stands in the text, and that no damaged file ends in an exception.

import { describe, expect, it } from 'vitest';
import { standardProblems } from '../describe';
import { SheetTree, treeOf } from '../structure';
import { MAX_BLOCK_DEPTH } from '../types';
import { countStatements } from '../count';
import { damage, EXAMPLES, example, numbersFrom } from './file.fixtures';
import { BOTH_WAYS, QUANTITIES, TRANSISTOR_KEYS, type FileSheet } from './form';
import { pathOf, placeOf, readSheet, type FileRead } from './read';
import { openSheet } from './open';
import { writeSheet } from './write';

/** A small sheet with one transistor of each kind of entry that a test changes. */
const small = (over: Partial<Record<keyof FileSheet, unknown>> = {}): Record<string, unknown> => ({
  formatVersion: 3,
  title: 'amplifier',
  params: [
    { name: 'VDD', owner: 'spec', value: 1.8, unit: 'V' },
    { name: 'I1', owner: 'choice', value: 2e-5, unit: 'A' },
  ],
  ports: ['in', 'out'],
  imposed: { vdd: 'VDD' },
  transistors: [
    { name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd', L: 5e-7, id: 'I1' },
  ],
  equations: [{ name: 'A0', expr: 'M1.gm/M1.gds' }],
  checks: [{ id: 'gain', kind: 'critical', lhs: 'A0', op: '>=', rhs: 20 }],
  ...over,
});

/** A copy of a sheet for the block of another one. */
const copy = (name: string, over: Parameters<typeof small>[0] = {}) => ({
  name,
  sheet: small(over),
});

const messages = (read: FileRead): string[] => read.findings.map((f) => f.message);
const ways = (list: readonly { path: readonly (string | number)[] }[]): string[] =>
  list.map(({ path }) => path.join('/'));

const linesOfSheet = (raw: unknown) => {
  const { lines, findings } = readSheet(raw);
  expect(findings).toEqual([]);
  if (!lines) throw new Error('the sheet has no lines');
  return lines;
};

describe('the examples', () => {
  it('reads both without a finding, and leaves nothing out of the calculation', () => {
    const ota = readSheet(example('five-transistor-ota'));
    expect(ota.findings).toEqual([]);
    expect(ota.notYet).toEqual([]);
    const twoStage = readSheet(example('two-stage-ota'));
    expect(twoStage.findings).toEqual([]);
    expect(twoStage.notYet).toEqual([]);
  });

  it('gives the lines of the sheet and of each block whose sheet is in the file', () => {
    const { lines, notInFile } = readSheet(example('two-stage-ota'));
    expect(lines?.blocks.map((b) => [b.name, b.ref, b.at])).toEqual([
      ['bias', 'mirrors-bias/nmos-bias-reference', 0],
      ['first', 'user/first-stage', 1],
    ]);
    expect(lines?.transistors.map((t) => [t.name, t.at])).toEqual([
      ['ld2', 2],
      ['s2', 3],
    ]);
    expect(lines?.blocks[1].params?.W_tail).toBe('bias__ref__W');
    expect(lines?.blocks[0].doc).toBeUndefined();
    expect(lines?.blocks[1].doc?.transistors.map((t) => t.name)).toEqual([
      'tail',
      'in',
      'inr',
      'ldr',
      'ld',
    ]);
    expect(ways(notInFile)).toEqual(['sheets/0/sheet/blocks/0/ref', 'blocks/0/ref']);
  });
});

describe('the lines of a file', () => {
  it('writes each entry with the keys of the calculation', () => {
    expect(linesOfSheet(small())).toEqual({
      formatVersion: 2,
      fromFile: true,
      title: 'amplifier',
      params: [
        { name: 'VDD', role: 'spec', class: 'independent', value: 1.8, unit: 'V' },
        { name: 'I1', role: 'choice', class: 'independent', value: 2e-5, unit: 'A' },
      ],
      ports: ['in', 'out'],
      levels: { vdd: 'VDD' },
      equations: [{ name: 'A0', expr: 'M1__gm/M1__gds' }],
      checks: [{ id: 'gain', kind: 'spec', lhs: 'A0', op: '>=', rhs: '20' }],
      blocks: [],
      transistors: [
        {
          name: 'M1',
          at: 0,
          polarity: 'n',
          nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
          states: {
            L: { expr: '5e-7', written: '5e-7' },
            id: { expr: 'I1', written: 'I1' },
          },
          entries: [],
        },
      ],
    });
  });

  it('reads a quantity with a dot, and leaves a number with a point as it is', () => {
    const { equations } = linesOfSheet(
      small({
        equations: [
          { name: 'a', expr: '1.5*bias.ref.W + .5*M1.gm + 2.e-3 + 1.2e-3*x' },
          { name: 'b', expr: 3 },
        ],
      }),
    );
    expect(equations.map((e) => e.expr)).toEqual([
      '1.5*bias__ref__W + .5*M1__gm + 2.e-3 + 1.2e-3*x',
      '3',
    ]);
  });

  it('provides a quantity under the name that the calculation reads', () => {
    expect(linesOfSheet(small({ provides: ['A0', 'M1.W'] })).provides).toEqual(['A0', 'M1__W']);
  });

  it('marks a transistor with its gate on its drain as a diode', () => {
    const at = { name: 'M1', type: 'p', s: 'vdd', b: 'vdd', L: 5e-7 };
    const { transistors } = linesOfSheet(
      small({
        transistors: [
          { ...at, d: 'out', g: 'out' },
          { ...at, name: 'M2', d: 'out', g: 'in' },
        ],
      }),
    );
    expect(transistors.map((t) => t.diode)).toEqual([true, undefined]);
  });

  it('holds V_DS at V_GS where a simplification types no drain voltage', () => {
    const name = 'no-channel-length-modulation';
    const { lines } = readSheet({
      ...example('five-transistor-ota'),
      simplifications: [{ name }, { name, vds: 0.6 }],
    });
    expect(lines!.simplifications).toEqual([name, { name, vds: '0.6' }]);
  });

  it('takes an end that an operating range leaves out from the value', () => {
    const { operatingAxes } = linesOfSheet(
      small({ params: [{ name: 'VDD', owner: 'spec', value: 1.8, operatingRange: { max: 2 } }] }),
    );
    expect(operatingAxes).toEqual([{ param: 'VDD', lo: '1.8', hi: '2' }]);
  });

  it('keeps what a source imposes apart from what the design must reach', () => {
    const { levels, required } = linesOfSheet(
      small({ required: { 'V( out )': 0.9, 'M1.id': 'M2.id/2' } }),
    );
    expect(levels).toEqual({ vdd: 'VDD' });
    expect(required).toEqual({ 'V( out )': '0.9', M1__id: 'M2__id/2' });
  });

  it('reads a sheet as a block without its test bench', () => {
    const load = { name: 'Rt', kind: 'R', between: ['out', 'gnd'], value: 1e5 };
    const inner = {
      ports: ['in', 'vdd', 'out'],
      imposed: { vdd: 'VDD', bias: 0.6 },
      required: { 'V(out)': 0.9, 'V(vdd) - V(out)': 0.9, 'V(out) - V(x)': 0.2, 'M1.id': 'I1' },
      feedback: { out: 'in' },
      goal: { min: 'M1.W' },
      sigmas: 3,
      elements: [
        { ...load, testbench: true },
        { ...load, name: 'R1' },
      ],
    } as const;
    const blocks = [{ name: 'a', ref: 'a' }];
    const { lines, notYet } = readSheet(small({ blocks, sheets: [copy('a', inner)] }));
    const { levels, required, elements, ...rest } = lines!.blocks[0].doc!;
    expect(levels).toEqual({ bias: '0.6' });
    expect(required).toEqual({ 'V(out) - V(x)': '0.2', M1__id: 'I1' });
    expect(elements!.map((e) => e.name)).toEqual(['R1']);
    expect(rest).not.toHaveProperty('feedback');
    expect(ways(notYet).filter((way) => /goal|sigmas/.test(way))).toEqual([]);
    expect(linesOfSheet(small({ elements: inner.elements })).elements).toHaveLength(2);
  });

  it('keeps the mark of a block at a port that nothing sets', () => {
    const M1 = { name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd', L: 5e-7, gm_id: 12 };
    const inner = {
      ports: ['in', 'out'],
      imposed: { in: 'find', bias: 'find', out: 0.9 },
      transistors: [M1, { ...M1, name: 'M2', g: 'bias' }],
    };
    const blocks = [{ name: 'a', ref: 'a', ports: { in: 'in' } }];
    const { lines } = readSheet(small({ blocks, sheets: [copy('a', inner)] }));
    const { levels, toFind } = lines!.blocks[0].doc!;
    // The number of a port is for the test bench of the block.
    expect([levels, toFind]).toEqual([undefined, ['in', 'bias']]);
    // The sheet around the block sets the port that it joins.
    expect(countStatements(lines!).found.map(({ at }) => at.name)).toEqual(['bias']);
  });

  it('leaves out of a block what reads its test bench, and opens the values that do', () => {
    const inner = {
      params: [
        { name: 'W1', owner: 'spec', value: 'bias.W' },
        { name: 'W2', owner: 'choice', value: 2e-6 },
      ],
      required: { 'V(x)': 'bias.vgs', 'M1.id': 'ratio*2' },
      equations: [
        { name: 'ratio', expr: 'M1.W/bias.W' },
        { name: 'twice', expr: '2*ratio' },
        { name: 'A0', expr: 'M1.gm/M1.gds' },
        { name: 'pole', expr: '1/(2*pi*RL*CL)' },
        { name: 'Rt', expr: '1/M1.gds' },
        { name: 'R2', expr: '2*Rt' },
      ],
      elements: [
        { name: 'RL', kind: 'R', between: ['out', 'gnd'], value: 1e5, testbench: true },
        { name: 'CL', kind: 'C', between: ['out', 'gnd'], value: 1e-12 },
        { name: 'Rt', kind: 'R', between: ['out', 'gnd'], value: 1e6, testbench: true },
      ],
      checks: [
        { id: 'a', kind: 'critical', lhs: 'twice', op: '<=', rhs: 3 },
        { id: 'b', kind: 'critical', lhs: 'A0', op: '>=', rhs: 20 },
      ],
      transistors: [
        { name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd', L: 5e-7, W: 'W1' },
        { name: 'bias', type: 'n', d: 'in', g: 'in', s: 'gnd', b: 'gnd', L: 5e-7, testbench: true },
      ],
    } as const;
    const read = (params: object) =>
      readSheet(small({ blocks: [{ name: 'a', ref: 'a', params }], sheets: [copy('a', inner)] }));
    const { doc } = read({}).lines!.blocks[0];
    expect(doc!.params.map((p) => [p.name, p.value, p.open])).toEqual([
      ['W1', NaN, 'empty'],
      ['W2', 2e-6, undefined],
    ]);
    expect(doc!.required).toBeUndefined();
    // An equation comes before a component of the same name.
    expect(doc!.equations.map((e) => e.name)).toEqual(['A0', 'Rt', 'R2']);
    expect(doc!.checks.map((c) => c.id)).toEqual(['b']);
    const left = (params: object) =>
      countStatements(read(params).lines!).left.map(({ at }) => [at.list, at.name, at.key]);
    expect(left({})).toContainEqual(['blocks', 'a', 'W1']);
    expect(left({ W1: 1e-6 })).not.toContainEqual(['blocks', 'a', 'W1']);
  });

  it('says of a sheet without a node that it is not a circuit', () => {
    const raw = small({
      ports: undefined,
      imposed: undefined,
      transistors: [{ name: 'M1', type: 'n', vds: 0.6, vsb: 0, L: 5e-7, gm_id: 12 }],
    });
    expect(linesOfSheet(JSON.parse(JSON.stringify(raw))).nodes).toBe('none');
    expect(linesOfSheet(small())).not.toHaveProperty('nodes');
  });
});

it('a value that is named after its field has the words of the field as its label', () => {
  const choice = (name: string, value: number, more = {}) => ({
    ...{ name, owner: 'choice' as const, value, unit: '' },
    ...more,
  });
  const { params } = linesOfSheet(
    small({
      ports: ['in'],
      imposed: { in: 'V_in' },
      params: [
        choice('V_in', 0.6),
        choice('gm_id_M1', 12),
        choice('L_M1', 5e-7, { label: 'length of the pair' }),
        choice('m_M2', 2),
        choice('gm_id_out', 10),
      ],
      transistors: [
        {
          name: 'M1',
          type: 'n',
          d: 'out',
          g: 'in',
          s: 'gnd',
          b: 'gnd',
          L: 'L_M1',
          gm_id: 'gm_id_M1',
        },
        { name: 'M2', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd', L: 'L_M1', W: 'm_M2*M1.W' },
        {
          name: 'M3',
          type: 'n',
          d: 'out',
          g: 'out',
          s: 'gnd',
          b: 'gnd',
          L: 'L_M1',
          gm_id: 'gm_id_out',
        },
      ],
    }),
  );
  expect(params.map((p) => [p.name, p.label])).toEqual([
    ['V_in', 'V(in)'],
    ['gm_id_M1', 'gm/ID of M1'],
    ['L_M1', 'length of the pair'],
    ['m_M2', 'width ratio of M2 to M1'],
    // The designer chose this name, so it stays.
    ['gm_id_out', undefined],
  ]);
});

describe('the names in a file', () => {
  const inner = {
    ports: ['out'],
    transistors: [
      { name: 'ref', type: 'n', d: 'out', g: 'out', s: 'x', b: 'gnd', L: 5e-7, id: 'I1' },
    ],
    provides: ['ref.vgs'],
  };
  const lines = linesOfSheet(
    small({
      transistors: [
        { name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd', L: 5e-7, id: 'I1' },
        { name: 'M2', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd', L: 'M1.L', W: '2*M1.W' },
      ],
      blocks: [{ name: 'bias', ref: 'bias', ports: { out: 'in' } }],
      sheets: [copy('bias', inner)],
    }),
  );
  const tree = treeOf(lines);
  const ids = (expr: string, path: string, post = true) => {
    const { ids, unplaced } = tree.reads(expr, path, post);
    return [...ids, ...unplaced.map((name) => `? ${name}`)];
  };

  it('a line states its quantities in the names of the sheet', () => {
    const { written } = lines.transistors[1].states.W!;
    expect(ids(written, 'M2.', false)).toEqual(['d:M1.W']);
    expect(ids('2*I1', 'M2.', false)).toEqual(['p:I1']);
    expect(ids('2*I1', 'bias.ref.', false)).toEqual(['p:bias.I1']);
    expect(ids('I1', 'M2.')).toEqual(['? M2.I1']);
  });

  it('a sheet reads each quantity of its transistors, and none that no transistor has', () => {
    expect(ids('M1__gm/M1__gds + M1__noname', '')).toEqual(['d:M1.gm', 'd:M1.gds', '? M1__noname']);
    expect(ids('M1__L + bias__ref__gm', '')).toEqual(['d:M1.L', '? bias__ref__gm']);
  });

  it('a sheet reads the W and L of each transistor in a block, whatever the block provides', () => {
    expect(ids('bias__ref__W + bias__ref__L', '')).toEqual(['d:bias.ref.W', 'd:bias.ref.L']);
    const outer = { blocks: [{ name: 'b', ref: 'bias' }], sheets: [copy('bias', inner)] };
    const nested = linesOfSheet(
      small({ blocks: [{ name: 'a', ref: 'outer' }], sheets: [copy('outer', outer)] }),
    );
    expect(treeOf(nested).reads('a__b__ref__L', '').ids).toEqual(['d:a.b.ref.L']);
  });

  it('reads a column of the table under its own name, where the table is known', () => {
    const columns = (path: string) => new Set(path === 'M1.' ? ['cwell'] : []);
    const known = new SheetTree(lines, { columns });
    expect(known.reads('M1__cwell', '').ids).toEqual(['d:M1.cwell']);
    expect(known.reads('M2__cwell', '').unplaced).toEqual(['M2__cwell']);
  });

  it('reads V(x) as the voltage of a node of its own sheet, and a port as the node outside', () => {
    expect(ids('V( out ) - V(in)', '')).toEqual(['n:out', 'n:in']);
    expect(ids('V(out) - V(x)', 'bias.')).toEqual(['n:in', 'n:bias__x']);
    expect(ids('V(out)', 'bias.ref.', false)).toEqual(['n:in']);
    expect(ids('V(x)', '')).toEqual(['? V(x)']);
  });
});

describe('what the calculation does not read yet', () => {
  const M1 = { name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' };
  it.each<[string, Partial<Record<keyof FileSheet, unknown>>, string[]]>([
    ['a goal', { goal: { min: 'M1.W' } }, ['goal']],
    ['a number of sigmas', { sigmas: 3 }, ['sigmas']],
    [
      'the number of sigmas of one requirement',
      { checks: [{ id: 'c', kind: 'critical', lhs: 1, op: '>=', rhs: 0, sigmas: 4.5 }] },
      ['checks/0/sigmas'],
    ],
    [
      'a mark for both ways',
      { transistors: [{ ...M1, [BOTH_WAYS]: true }] },
      [`transistors/0/${BOTH_WAYS}`],
    ],
    [
      'a quantity that no search starts from',
      { transistors: [{ ...M1, vnth_m: 1e-8 }] },
      ['transistors/0/vnth_m'],
    ],
    [
      'a measured equation',
      {
        equations: [
          { name: 'a', expr: 1, measures: { what: 'gain', from: 'V(in)', to: 'V(out)' } },
        ],
      },
      ['equations/0/measures'],
    ],
  ])('names %s and keeps it in the file', (_what, over, paths) => {
    const raw = small(over);
    const { findings, notYet, file, lines } = readSheet(raw);
    expect(findings).toEqual([]);
    expect(ways(notYet)).toEqual(paths);
    expect(notYet[0].message).toMatch(/ yet\.$/);
    expect(file).toBe(raw);
    expect(lines).toBeDefined();
  });
});

describe('the check of a file', () => {
  const at = (over: Record<string, unknown>) => ({
    transistors: [{ name: 'M1', type: 'n', L: 5e-7, ...over }],
  });
  it.each<
    [string, Partial<Record<keyof FileSheet, unknown>> & Record<string, unknown>, string, string]
  >([
    ['an unknown key of a sheet', { rows: [] }, 'rows is not a key of a sheet.', 'rows'],
    [
      'an unknown key of an entry',
      at({ Length: 1 }),
      'Length is not a key of transistor M1.',
      'transistors/0/Length',
    ],
    ['a list that is not one', { params: {} }, 'params is an object. It takes a list.', 'params'],
    [
      'a logical operator as the name of a value',
      { equations: [{ name: 'not', expr: '2' }] },
      "not is a logical operator, so it can't be a name.",
      'equations/0/name',
    ],
    [
      'a transistor whose name an equation would read as a difference',
      at({ name: 'x-y' }),
      "x-y can't be a name, because a dash is not allowed in one. Write x_y, for example.",
      'transistors/0/name',
    ],
    [
      'a node whose name an equation would read as a difference',
      at({ d: 'out-1' }),
      "out-1 can't be a name, because a dash is not allowed in one. Write out_1, for example.",
      'transistors/0/d',
    ],
    [
      'an equation whose name has a space',
      { equations: [{ name: 'A 0', expr: '2' }] },
      "A 0 can't be a name, because a space is not allowed in one. Write A_0, for example.",
      'equations/0/name',
    ],
    [
      'a value whose name starts with a digit',
      { params: [{ name: '1M', owner: 'spec', value: 2 }] },
      "1M can't be a name, because it starts with a digit. Write x1M, for example.",
      'params/0/name',
    ],
    [
      'a component with the name of a node voltage',
      { elements: [{ name: 'V(x)', kind: 'R', between: ['x', 'gnd'], value: 1 }] },
      "V(x) can't be a name, because ( is not allowed in one. Write V_x, for example.",
      'elements/0/name',
    ],
    [
      'an entry that is not one',
      { params: [5] },
      'entry 1 of params is 5. It takes an object.',
      'params/0',
    ],
    [
      'a wrong type',
      at({ diode: 'yes' }),
      'diode of transistor M1 is yes. It takes true or false.',
      'transistors/0/diode',
    ],
    [
      'a word that is not one of the words',
      at({ region: 'on' }),
      'region of transistor M1 is on. It takes saturation, triode or none.',
      'transistors/0/region',
    ],
    [
      'a missing key',
      { equations: [{ name: 'a' }] },
      'equation a needs the key expr.',
      'equations/0',
    ],
    ['a missing title', { title: undefined }, 'The sheet needs the key title.', ''],
    [
      'a value with a name of the calculation',
      { equations: [{ name: 'a', expr: '2*bias__ref__W' }] },
      'Write bias.ref.W in place of bias__ref__W.',
      'equations/0/expr',
    ],
    [
      'the same in what is required',
      { required: { M1__id: 1e-5 } },
      'Write M1.id in place of M1__id.',
      'required/M1__id',
    ],
    [
      'a range on a spec',
      { params: [{ name: 'VDD', owner: 'spec', value: 1, range: { min: 1 } }] },
      'range is not a key of spec VDD.',
      'params/0/range',
    ],
    [
      'an operating range on a choice',
      { params: [{ name: 'L1', owner: 'choice', operatingRange: {} }] },
      'operatingRange is not a key of choice L1.',
      'params/0/operatingRange',
    ],
    [
      'a value in words of a choice',
      { params: [{ name: 'L1', owner: 'choice', value: 'L2' }] },
      'value of choice L1 is L2. It takes a number or find.',
      'params/0/value',
    ],
    ...(
      [
        [{ params: [{ name: 'VDD', owner: 'spec', value: 'find' }] }, 'params/0/value'],
        [{ equations: [{ name: 'a', expr: '2*find' }] }, 'equations/0/expr'],
        [{ required: { 'V(out)': 'find' } }, 'required/V(out)'],
        [at({ gm_id: 'find' }), 'transistors/0/gm_id'],
        [{ imposed: { vdd: '2*find' } }, 'imposed/vdd'],
      ] as [Record<string, unknown>, string][]
    ).map(([over, path]): [string, Record<string, unknown>, string, string] => [
      `the word find at ${path}`,
      over,
      'find stands only as the value of a choice or as the voltage of a node.',
      path,
    ]),
    [
      'the word find as the name of a value',
      { equations: [{ name: 'find', expr: '2' }] },
      "find marks a value that the tool finds, so it can't be a name.",
      'equations/0/name',
    ],
    [
      'an owner that is neither',
      { params: [{ name: 'x', owner: 'me', value: 1 }] },
      'owner of value x is me. It takes spec or choice.',
      'params/0/owner',
    ],
    [
      'a length on a second placement',
      {
        transistors: [
          { name: 'a', type: 'n', placed: 'b', L: 1 },
          { name: 'b', type: 'n' },
        ],
      },
      'L is not a key of second placement a.',
      'transistors/0/L',
    ],
    [
      'a second placement of nothing',
      { transistors: [{ name: 'a', type: 'n', placed: 'b' }] },
      'second placement a takes the sizes of b, which is not a transistor with sizes.',
      'transistors/0/placed',
    ],
    [
      'a second placement of another type',
      {
        transistors: [
          { name: 'a', type: 'p', placed: 'b' },
          { name: 'b', type: 'n' },
        ],
      },
      'second placement a is of type p, and b of type n. Give both one type.',
      'transistors/0/type',
    ],
    [
      'the same in what a sheet provides',
      { provides: ['A0', 'M1__W'] },
      'Write M1.W in place of M1__W.',
      'provides/1',
    ],
    [
      'a sheet inside a block',
      { blocks: [{ name: 'a', ref: 'b', doc: {} }] },
      'doc is not a key of block a.',
      'blocks/0/doc',
    ],
    [
      'a block with no sheet',
      { blocks: [{ name: 'a' }] },
      'block a needs the key ref.',
      'blocks/0',
    ],
    [
      'a second copy of no block',
      { blocks: [{ name: 'a', placed: 'b' }] },
      'second copy a takes the sizes of b, which is not a block with a sheet.',
      'blocks/0/placed',
    ],
    [
      'a second copy of itself',
      { blocks: [{ name: 'a', placed: 'a' }] },
      'second copy a takes the sizes of a, which is not a block with a sheet.',
      'blocks/0/placed',
    ],
    [
      'a second copy of a second copy',
      {
        blocks: [
          { name: 'a', ref: 'x' },
          { name: 'b', placed: 'a' },
          { name: 'c', placed: 'b' },
        ],
      },
      'second copy c takes the sizes of b, which is not a block with a sheet.',
      'blocks/2/placed',
    ],
    ['zero sigmas', { sigmas: 0 }, 'sigmas is 0. It takes a number above zero.', 'sigmas'],
    [
      'a sheet that no block uses',
      { sheets: [{ name: 'x', sheet: small() }] },
      'No block uses sheet x. Remove it.',
      'sheets/0',
    ],
    [
      'two sheets with one name',
      { blocks: [{ name: 'a', ref: 'x' }], sheets: [copy('x'), copy('x')] },
      'Sheet x is there twice. Keep one of the two.',
      'sheets/1',
    ],
    [
      'a component with the name of a transistor',
      { ...at({}), elements: [{ name: 'M1', kind: 'R', between: ['x', 'gnd'], value: 1 }] },
      'Entry 1 of transistors and entry 1 of elements both have the name M1. Rename one.',
      'elements/0',
    ],
    [
      'two requirements with one name',
      {
        checks: ['>=', '<='].map((op) => ({
          ...{ id: 'current', kind: 'critical', lhs: 'M1.id', op, rhs: 1e-5 },
        })),
      },
      'Entry 1 of checks and entry 2 of checks both have the name current. Rename one.',
      'checks/1',
    ],
    [
      'two components with one name in a sheet that a block uses',
      {
        blocks: [{ name: 'a', ref: 'x' }],
        sheets: [
          copy('x', {
            elements: ['R1', 'R2', 'R1'].map((name) => ({
              name,
              kind: 'R',
              between: ['x', 'gnd'],
              value: 1,
            })),
          }),
        ],
      },
      'Entry 1 of elements and entry 3 of elements in sheet x both have the name R1. Rename one.',
      'sheets/0/sheet/elements/2',
    ],
    [
      'a mistake inside a sheet that a block uses',
      { blocks: [{ name: 'a', ref: 'x' }], sheets: [copy('x', { ports: [1] })] },
      'entry 1 of ports of sheet x is 1. It takes a name.',
      'sheets/0/sheet/ports/0',
    ],
    [
      'a copy without its sheet',
      { blocks: [{ name: 'a', ref: 'x' }], sheets: [{ name: 'x' }] },
      'sheet x needs the key sheet.',
      'sheets/0',
    ],
  ])('finds %s', (_what, over, message, path) => {
    const raw = small(over);
    for (const key of Object.keys(raw)) if (raw[key] === undefined) delete raw[key];
    const read = readSheet(raw);
    expect(messages(read)).toEqual([message]);
    expect(ways(read.findings)).toEqual([path]);
    // A name that the message quotes counts as one word.
    expect(standardProblems(message.replace(/\w+__\w+/, 'x'))).toEqual([]);
    expect(read.file).toBe(raw);
    expect(read.lines).toBeDefined();
  });

  it('looks up a sheet only in the file that uses it, so two blocks can hold two versions', () => {
    const inner = (title: string) => ({
      blocks: [{ name: 'bias', ref: 'bias' }],
      sheets: [copy('bias', { title })],
    });
    const { blocks } = linesOfSheet(
      small({
        blocks: [
          { name: 'a', ref: 'in' },
          { name: 'b', ref: 'out' },
        ],
        sheets: [copy('in', inner('one')), copy('out', inner('two'))],
      }),
    );
    expect(blocks.map((b) => b.doc?.blocks[0].doc?.title)).toEqual(['one', 'two']);
  });

  it('refuses a sheet that is too deep in other sheets', () => {
    const nested = (depth: number): Record<string, unknown> =>
      depth === 0
        ? small()
        : small({
            blocks: [{ name: 'a', ref: 'x' }],
            sheets: [{ name: 'x', sheet: nested(depth - 1) }],
          });
    expect(readSheet(nested(MAX_BLOCK_DEPTH)).findings).toEqual([]);
    for (const depth of [MAX_BLOCK_DEPTH + 1, 1000])
      expect(messages(readSheet(nested(depth)))).toEqual([
        `sheet x is more than ${MAX_BLOCK_DEPTH} blocks deep. Remove it.`,
      ]);
  });

  it('shows the rest of a sheet with one wrong entry', () => {
    const { lines } = readSheet(
      small({ equations: [{ name: 'a' }, { name: 'b', expr: 1 }], checks: 'none' }),
    );
    expect(lines?.equations.map((e) => e.name)).toEqual(['b']);
    expect(lines?.checks).toEqual([]);
    expect(lines?.transistors).toHaveLength(1);
  });

  it('keeps the nodes of a part with a wrong entry, because its current is not known', () => {
    const [R1, C1] = [
      { name: 'R1', kind: 'R', between: ['out', 'gnd'], value: 1e4 },
      { name: 'C1', kind: 'C', between: ['out', 'x'], value: '' },
    ];
    const M2 = { name: 'M2', type: 'n', d: 'x', g: 'in', s: 'gnd', b: 'gnd' };
    const { lines } = readSheet(
      small({
        transistors: [
          ...(small().transistors as object[]),
          { ...M2, type: 'q' },
          { ...M2, placed: 'M7' },
        ],
        elements: [R1, C1, { ...R1, between: ['x', 'gnd'] }],
        blocks: [{ name: 'a', ports: { i: 'x', o: null } }],
      }),
    );
    expect(lines?.elements).toMatchObject([R1]);
    expect(lines?.transistors.map((t) => t.name)).toEqual(['M1']);
    expect(lines?.blocks).toEqual([]);
    const nodes = { d: 'x', g: 'in', s: 'gnd', b: 'gnd' };
    expect(lines?.unsupported).toEqual([
      { name: 'M2', nodes, leftOut: 'transistor' },
      { name: 'M2', nodes, leftOut: 'transistor' },
      { name: 'C1', nodes: { 0: 'out', 1: 'x' }, leftOut: 'capacitor' },
      {
        ...{ name: 'entry 3 of elements', unnamed: true },
        ...{ nodes: { 0: 'x', 1: 'gnd' }, leftOut: 'component' },
      },
      { name: 'a', nodes: { i: 'x' }, leftOut: 'block' },
    ]);
  });

  it.each<[string, object, object]>([
    [
      'one node',
      { elements: [{ name: 'R1', kind: 'R', between: ['x', ''], value: 1 }] },
      { 0: 'x' },
    ],
    ['no key for them', { elements: [{ name: 'R1', kind: 'C', value: 1 }] }, {}],
    ['a text for an entry', { elements: ['R1 out gnd 10k'] }, {}],
    ['no list', { elements: { R1: 1e4 } }, {}],
    [
      'a transistor without its type and its body',
      { transistors: [{ name: 'M1', d: 'x' }] },
      { d: 'x' },
    ],
  ])(
    'puts a part on any node where the file does not name all of its own: %s',
    (_, over, nodes) => {
      expect(readSheet(small(over)).lines?.unsupported).toMatchObject([{ nodes, anywhere: true }]);
    },
  );

  it('is no circuit where a part with a wrong entry names no node either', () => {
    const M1 = { name: 'M1', type: 'n', L: 5e-7, gm_id: 15, id: 1e-5, vds: 0.6 };
    const transistors = [M1, { ...M1, name: 'M2', type: 'q' }];
    const alone = { formatVersion: 3, title: 't', equations: [], checks: [], transistors };
    expect(readSheet(alone).lines?.nodes).toBe('none');
  });

  it('refuses what is not a sheet of this version', () => {
    for (const raw of [null, 5, 'text', [1]])
      expect(messages(readSheet(raw))).toEqual(['The file is not a sheet. Load a sheet file.']);
    for (const formatVersion of [undefined, 2, 4, '3'])
      expect(messages(readSheet(small({ formatVersion })))).toEqual([
        'The sheet is not in format version 3.',
      ]);
  });

  it('keeps every key of the metadata', () => {
    const metadata = { canvas: { M1: [1, 2] }, anything: null };
    expect(readSheet(small({ metadata })).findings).toEqual([]);
    expect(messages(readSheet(small({ metadata: [] })))).toEqual([
      'metadata is a list. It takes an object.',
    ]);
  });

  it('has no quantity with the name of another key of a transistor', () => {
    expect(QUANTITIES.filter((q) => q in TRANSISTOR_KEYS)).toEqual([]);
  });
});

describe('the text of a file', () => {
  /** The text that a finding points at. */
  const shown = (text: string, finding: Parameters<typeof placeOf>[1]): string => {
    const { from, to } = placeOf(text, finding);
    return text.slice(from, to);
  };

  it('finds a key that is written twice', () => {
    const text = EXAMPLES['five-transistor-ota'].replace(
      '"name": "CL",',
      '"name": "CL", "name": "C2",',
    );
    const read = openSheet(text);
    expect(messages(read)).toEqual(['The key name is written twice. Keep one of the two.']);
    expect(shown(text, read.findings[0])).toBe('"name": "C2"');
  });

  it.each([
    ['{ "formatVersion": 3, ', 'A key in quotation marks is missing. See line 1 of the file.'],
    ['{\n"formatVersion" 3 }', 'A colon is missing after the key. See line 2 of the file.'],
    ['{\n\n"a": [1 2] }', 'A comma or ] is missing. See line 3 of the file.'],
    ['{ "a": }', 'A value is missing. See line 1 of the file.'],
    ['', 'The text ends too early. See line 1 of the file.'],
    ['{} {}', 'The text goes on after the end of the sheet. See line 1 of the file.'],
    ['{ "a": 1e999 }', 'The number is too large. See line 1 of the file.'],
    ['['.repeat(1e5), 'The entries stand too deep in one another. See line 1 of the file.'],
  ])('says why %j is not a sheet', (text, message) => {
    expect(messages(openSheet(text.slice(0)))).toEqual([message]);
    expect(standardProblems(message)).toEqual([]);
  });

  it('gives the place of a wrong key, and of the entry that a key is missing from', () => {
    const wrong = EXAMPLES['five-transistor-ota'].replace(
      '"L": "L_in", "W": "in.W"',
      '"L": [], "W": "in.W"',
    );
    expect(shown(wrong, readSheet(JSON.parse(wrong)).findings[0])).toBe('"L": []');
    const missing = EXAMPLES['five-transistor-ota'].replace('"expr": "2*p_mir", ', '');
    expect(shown(missing, readSheet(JSON.parse(missing)).findings[0])).toBe(
      '{ "name": "z_mir", "unit": "Hz" }',
    );
  });
});

describe('a damaged file', () => {
  const COUNT = 500;

  it('gives a finding or a sheet, and never an exception, for a random change of the data', () => {
    const next = numbersFrom(1);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
    let found = 0;
    for (let i = 0; i < COUNT; i++) {
      const sheet = example(pick(['five-transistor-ota', 'two-stage-ota'] as const));
      damage(sheet, next);
      const text = writeSheet(JSON.parse(JSON.stringify(sheet)) as FileSheet);
      const read = readSheet(JSON.parse(text));
      if (read.findings.length) found++;
      for (const f of read.findings) {
        expect(f.message).not.toBe('');
        expect(placeOf(text, f).to).toBeGreaterThan(0);
      }
      expect(!!read.lines || read.findings.length > 0).toBe(true);
      if (read.lines) {
        const { tooMany, left, noRange } = countStatements(read.lines);
        const places = [...tooMany.flatMap((t) => t.statements), ...left.map((l) => l.at)];
        for (const at of [...places, ...noRange])
          expect(pathOf(read.file!, at), JSON.stringify(at)).toBeDefined();
      }
      // The two parts of a pair are read the same way again.
      const { pair, lines } = openSheet(text);
      expect(!!pair).toBe(!!read.file);
      if (pair) expect(readSheet(pair.sheet, pair.design).lines).toEqual(lines);
    }
    expect(found).toBeGreaterThan(COUNT / 2);
  });

  it('reads a random change of the text as JSON.parse does, or says where it is broken', () => {
    const next = numbersFrom(2);
    const pick = <T>(list: ArrayLike<T>): T => list[Math.floor(next() * list.length)];
    for (let i = 0; i < COUNT; i++) {
      const whole = EXAMPLES[pick(['five-transistor-ota', 'two-stage-ota'] as const)];
      const at = Math.floor(next() * whole.length);
      const gone = next() < 0.5 ? 0 : Math.floor(next() * 30);
      const text =
        whole.slice(0, at) +
        pick(['', '"', '{', ']', ',', '\\', '0', '\n', '\t', '-', 'é']) +
        whole.slice(at + gone);
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        const { findings, pair } = openSheet(text);
        expect(findings).toHaveLength(1);
        expect(findings[0].message).toMatch(/See line \d+ of the file\.$/);
        expect(pair).toBeUndefined();
        continue;
      }
      const { pair, findings } = openSheet(text);
      if (pair) expect(openSheet(value).pair).toEqual(pair);
      else expect(findings).not.toEqual([]);
    }
  });
});
