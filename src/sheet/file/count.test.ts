// The count of the statements of a sheet file: a complete sheet counts right, and each statement that is
// one too many or missing is named by its entry in the file.

import { describe, expect, it } from 'vitest';
import {
  countedIn,
  countStatements,
  type CountOptions,
  type StatementCount,
  type StatementPlace,
} from '../count';
import { structureMessage } from '../describe';
import { wholeFile } from '../library.fixtures';
import { ota as circuitOta, wired } from './circuits.fixtures';
import { amplifier, example } from './file.fixtures';
import { FIND, type FileSheet } from './form';
import { filled } from './pair';
import { ldoPair } from './fromnetlist.fixtures';
import { pathOf, readSheet } from './read';

interface Counted {
  /** The first statement to clear in each conflict, and then the others. */
  readonly tooMany: string[][];
  readonly left: string[];
  /** The empty fields whose value something gives already, and the statement that gives it. */
  readonly given: Record<string, string[]>;
  readonly noRange: string[];
  readonly choices: number;
}

/** The count of a file, with the way to each entry. An entry of a list has its name in place of its
 *  index. */
function wayIn(file: unknown): (at: StatementPlace) => string {
  return (at) => {
    let within: unknown = file;
    return pathOf(file as FileSheet, at)!
      .map((key) => {
        within = (within as Record<string, unknown> | undefined)?.[key];
        const { name } = (typeof key === 'number' ? within : {}) as { name?: string };
        return name ?? key;
      })
      .join('/');
  };
}
function counted(file: unknown, options?: CountOptions): StatementCount {
  const { lines, findings } = readSheet(file);
  expect(findings).toEqual([]);
  return countStatements(lines!, options);
}
function countOf(file: unknown, options?: CountOptions): Counted {
  const way = wayIn(file);
  const { tooMany, left, noRange, choices } = counted(file, options);
  return {
    tooMany: tooMany.map(({ statements }) => statements.map(way)),
    left: left.flatMap(({ at, givenBy }) => (givenBy ? [] : way(at))),
    given: Object.fromEntries(
      left.flatMap(({ at, givenBy }) => (givenBy ? [[way(at), givenBy.map(way)]] : [])),
    ),
    noRange: noRange.map(way),
    choices,
  };
}
const RIGHT: Counted = { tooMany: [], left: [], given: {}, noRange: [], choices: 0 };

type Entries = 'params' | 'transistors' | 'elements' | 'equations' | 'blocks';
/** An example with some keys of an entry changed. One that is undefined goes. */
const withKeys = <T extends FileSheet>(file: T, list: Entries, name: string, keys: object): T =>
  JSON.parse(
    JSON.stringify({
      ...file,
      [list]: file[list]!.map((x) => (x.name === name ? { ...x, ...keys } : x)),
    }),
  ) as T;

/** A file with the sheet of its bias block, which comes from the library. */
function withBias(file: FileSheet): FileSheet {
  const name = 'mirrors-bias/nmos-bias-reference';
  const sheets = file.sheets?.map((copy) => ({ ...copy, sheet: withBias(copy.sheet) })) ?? [];
  return { ...file, sheets: [...sheets, { name, sheet: wholeFile(name) }] };
}
const ota = withBias(example('five-transistor-ota'));

describe('a complete sheet', () => {
  it('has as many statements as its circuit needs', () => {
    expect(countOf(ota)).toEqual(RIGHT);
    expect(countOf(withBias(example('two-stage-ota')))).toEqual(RIGHT);
  });

  it('can lack the sheet of a block, whose nodes and quantities then count as known', () => {
    expect(countOf(example('five-transistor-ota'))).toEqual(RIGHT);
  });
});

describe('a statement that is missing', () => {
  const without = (name: string, key: string) =>
    countOf(withKeys(ota, 'transistors', name, { [key]: undefined }));

  it('is the field of the transistor that lost it', () => {
    for (const t of ota.transistors!) {
      const own = ['L', 'gm_id', 'W'].filter((q) => Object.hasOwn(t, q));
      expect(own).toHaveLength(2);
      for (const key of own) {
        const { tooMany, left } = without(t.name, key);
        expect(tooMany).toEqual([]);
        // Without its width, a transistor states no operating point, and the usual one is gm/ID.
        const field = key === 'W' && left[0].endsWith('gm_id') ? 'gm_id' : key;
        expect(left).toEqual([`transistors/${t.name}/${field}`]);
      }
    }
  });

  it('is the voltage of a node that nothing sets', () => {
    const { vinp: _, ...imposed } = ota.imposed!;
    expect(countOf({ ...ota, imposed }).left).toEqual(['imposed/vinp']);
  });

  it('is the voltage of the supply, whatever else could set it', () => {
    const { vdd: _, ...imposed } = ota.imposed!;
    const open = { value: FIND, range: { min: 1e-6, max: 1e-4 } };
    const isOpen = (required: FileSheet['required']) =>
      countOf(withKeys({ ...ota, imposed, required }, 'params', 'I_tail', open));
    expect(isOpen(ota.required)).toEqual({ ...RIGHT, left: ['imposed/vdd'], choices: 1 });
    const settled = isOpen({ ...ota.required, 'in.gm': 1e-3 });
    expect(settled).toEqual({ ...RIGHT, left: ['imposed/vdd'] });
    // Two statements on one diode don't give it.
    const { tooMany, left } = countOf(
      withKeys({ ...ota, imposed }, 'transistors', 'ldr', { W: 1e-5 }),
    );
    expect([tooMany.length, left]).toEqual([1, ['imposed/vdd']]);
  });

  it('is each empty field of a circuit from a netlist', () => {
    const file = filled(ldoPair());
    const gmIds = ['M0', 'M1', 'M3', 'M7', 'MP'].map((name) => `transistors/${name}/gm_id`);
    expect(countOf(file)).toEqual({
      ...RIGHT,
      left: [...gmIds, 'elements/R1/value', 'elements/R2/value'],
    });
  });

  it('is a spec without a value, whatever reads it', () => {
    const file = withKeys(ota, 'params', 'VDD', { value: undefined });
    expect(countOf(file).left).toEqual(['params/VDD/value']);
  });
});

describe('a statement that is one too many', () => {
  it('is what the design must reach, where Kirchhoff already gives it', () => {
    const netlist = filled(ldoPair());
    const full = {
      ...netlist,
      elements: netlist.elements!.map((e) => ({ value: 1e5, ...e })),
      transistors: netlist.transistors!.map((t) => ('W' in t ? t : { ...t, gm_id: 12 })),
    } as FileSheet;
    expect(countOf(full)).toEqual(RIGHT);
    const file = { ...full, required: { 'V(VOUT)': 1.5 } };
    const { tooMany } = countOf(file);
    expect(tooMany).toHaveLength(1);
    expect(tooMany[0][0]).toBe('required/V(VOUT)');
    // The tool can find one of the resistors instead. The voltages give it without a search.
    expect(tooMany[0]).toEqual(expect.arrayContaining(['elements/R1/value', 'elements/R2/value']));
    expect(countStatements(readSheet(file).lines!).tooMany[0].balances).toContain('VFB');
    const found = { ...file, params: [{ name: 'R_f', owner: 'choice', value: FIND }] } as FileSheet;
    expect(countOf(withKeys(found, 'elements', 'R1', { value: 'R_f' }))).toEqual(RIGHT);
  });

  it('is a third quantity of a transistor, with the others that can go', () => {
    const [conflict, ...more] = countOf(withKeys(ota, 'transistors', 'ldr', { W: 1e-5 })).tooMany;
    expect(more).toEqual([]);
    expect(conflict.slice(0, 2).sort()).toEqual(['transistors/ldr/W', 'transistors/ldr/gm_id']);
  });

  it('is a quantity that follows from two others by its definition, also from names and equations', () => {
    const value = (name: string, by: object): object => ({ name, owner: 'choice', ...by });
    const one = (states: object, required = {}): object => ({
      formatVersion: 3,
      title: 'one transistor',
      params: [
        ...[value('L_1', { unit: 'm', value: FIND }), value('g_o', { unit: 'S', value: 2e-6 })],
        value('gain', { unit: 'V/V', value: 100 }),
      ],
      equations: [{ name: 'g_m', expr: 'gain*g_o', unit: 'S' }],
      transistors: [{ ...wired('M1', 'n', 'd g gnd gnd'), L: 'L_1', ...states }],
      imposed: { d: 0.9, g: FIND },
      required,
    });
    const said = (file: object): string[][] => countOf(file).tooMany.map((x) => x.sort());
    const all = ['gds', 'gm', 'gm_gds'].map((q) => `transistors/M1/${q}`);
    expect(said(one({ gm: 2e-4, gds: 2e-6, gm_gds: 100 }))).toEqual([all]);
    expect(said(one({ gm: 'g_m', gds: 'g_o', gm_gds: 'gain' }))).toEqual([all]);
    expect(said(one({ gm: 2e-4, gds: 2e-6 }, { 'M1.gm_gds': 100 }))).toEqual([all]);
    // The gm/ID has no part in it.
    expect(said(one({ gm: 2e-4, gds: 2e-6, gm_gds: 100, gm_id: 10 }))).toContainEqual(all);
    expect(countOf(one({ gm: 2e-4, id: 2e-5, gm_gds: 60 }))).toEqual(RIGHT);
  });

  it('is a typed current first, and the statement that changed last before any other', () => {
    const file = withKeys(ota, 'transistors', 'in', { id: 1e-5 });
    expect(countOf(file).tooMany.map(([first]) => first)).toEqual(['transistors/in/id']);
    const last = { sheet: '', list: 'transistors', name: 'in', key: 'gm_id' } as const;
    expect(countOf(file, { last }).tooMany[0][0]).toBe('transistors/in/gm_id');
  });

  it('is a required gm before the voltage that the feedback loop holds', () => {
    const file = { ...ota, required: { ...ota.required, 'in.gm': 1e-3 } } as FileSheet;
    expect(countOf(file).tooMany.map(([first]) => first)).toEqual(['transistors/in/gm']);
  });

  it('is a size before the mean of two outputs that one loop holds', () => {
    const path = 'multistage/fd-telescopic-ota';
    const [conflict] = countOf(
      withKeys(wholeFile(path), 'transistors', 'cascn', { W: 1e-5 }),
    ).tooMany;
    const mean = conflict.indexOf('required/(V(outn) + V(outp))/2');
    expect(mean).toBeGreaterThan(conflict.indexOf('transistors/load/L'));
  });

  it('is a current that the others add up to, without the rest of the circuit', () => {
    const typed = ota.transistors!.map((t) => {
      const { W: _, gm_id: __, ...rest } = t as unknown as Record<string, unknown>;
      return ['tail', 'in', 'inr'].includes(t.name) ? { ...rest, id: 1e-5 } : t;
    });
    const { tooMany } = countOf({ ...ota, transistors: typed });
    expect(tooMany.map((conflict) => conflict.sort())).toContainEqual([
      'transistors/in/id',
      'transistors/inr/id',
      'transistors/tail/id',
    ]);
  });
});

describe('ideal sources', () => {
  /** A pair between three current sources. The last two feed the drains. */
  const fed = (tail: number | string, half: number | string) => {
    const between = (name: string, value: number | string, from: string, to: string) => ({
      name,
      kind: 'I',
      between: [from, to],
      value,
    });
    const at = { type: 'n', s: 'tail', b: 'gnd' };
    return {
      formatVersion: 3,
      title: 'pair',
      ports: ['a', 'b', 'vdd'],
      imposed: { a: 0.9, b: 0.9, vdd: 1.8 },
      required: { 'V(x)': 1 },
      params: [{ name: 'I_half', owner: 'spec', value: 1e-5 }],
      transistors: [
        { name: 'M1', ...at, d: 'x', g: 'a', L: 5e-7, gm_id: 12 },
        { name: 'M2', ...at, d: 'y', g: 'b', placed: 'M1' },
      ],
      elements: [
        between('it', tail, 'tail', 'gnd'),
        between('i1', half, 'vdd', 'x'),
        between('i2', half, 'vdd', 'y'),
      ],
      equations: [],
      checks: [],
    };
  };

  it('are named where their numbers have to add up', () => {
    const { tooMany } = countOf(fed(2e-5, 1.2e-5));
    expect(tooMany.map((conflict) => conflict.sort())).toContainEqual([
      'elements/i1/value',
      'elements/i2/value',
      'elements/it/value',
    ]);
    // An expression adds them up by itself.
    expect(countOf(fed('2*I_half', 'I_half')).tooMany).toEqual([]);
  });
});

describe('a choice that the tool finds', () => {
  const open = (name: string, required: object = {}, keys: object = {}) =>
    countOf(
      withKeys(
        { ...ota, required: { ...ota.required, ...required } as Record<string, number> },
        'params',
        name,
        { value: FIND, range: undefined, ...keys },
      ),
    );

  it('is still to set, unless it has a range or is a length, a gm/ID or a voltage', () => {
    expect(open('I_tail')).toEqual({ ...RIGHT, left: ['params/I_tail/value'] });
    const picked = { ...RIGHT, choices: 1 };
    expect(open('I_tail', {}, { range: { min: 1e-6, max: 1e-4 } })).toEqual(picked);
    expect(open('gm_id_in')).toEqual(picked);
    // The search from the requirements finds one length, so nothing is left to pick.
    expect(open('L_in')).toEqual(RIGHT);
  });

  it('needs a range with both ends where the calculation searches for its value', () => {
    expect(open('I_tail', { 'in.gm': 1e-3 })).toEqual(RIGHT);
    const bandwidth = { 'in.gm/(in.cdd + 1e-12)': 1e7 };
    expect(open('I_tail', bandwidth)).toEqual({ ...RIGHT, noRange: ['params/I_tail/value'] });
    const range = { min: 1e-6, max: 1e-4 };
    expect(open('I_tail', bandwidth, { range })).toEqual(RIGHT);
    // A search needs both ends.
    for (const half of [{ min: 1e-6 }, { max: 1e-4 }])
      expect(open('I_tail', bandwidth, { range: half }).noRange).toEqual(['params/I_tail/value']);
    expect(open('L_in', bandwidth)).toEqual(RIGHT);
    expect(open('I_tail', { 'not in.gm': 0 }).noRange).toEqual(['params/I_tail/value']);
  });

  it('needs a range before the sheet is complete too, unless what is stated gives its value', () => {
    /** The values that need a range where the output has no voltage yet and the current is to find. */
    const needs = (required: object): string[] => {
      const stage = withKeys(amplifier({ required }), 'params', 'V_out', { value: undefined });
      const { left, noRange } = countOf(
        withKeys(stage, 'params', 'I1', { value: FIND, range: undefined }),
      );
      expect(left).toEqual(['params/V_out/value']);
      return noRange;
    };
    // The gm gives the current at a known gm/ID, also where it stands under a root or in a quotient.
    for (const gm of [{ 'M1.gm': 1e-3 }, { 'sqrt(M1.gm)': 0.03 }, { '1/M1.gm': 1000 }])
      expect(needs(gm)).toEqual([]);
    for (const other of [
      { 'M1.gm*M1.gm': 1e-6 },
      { 'sin(M1.gm)': 1e-3 },
      { 'not M1.gm': 0 },
      // The capacitance grows with the width, as the gm does.
      { 'M1.gm/(M1.cdd + 1e-12)': 1e7 },
    ])
      expect(needs(other)).toEqual(['params/I1/value']);
    const beta = withKeys(
      wholeFile('applications/sc-settling-to-ota-spec'),
      ...(['params', 'beta', { value: FIND, range: undefined }] as const),
    );
    const { left, noRange } = countOf(withKeys(beta, 'params', 'T_s', { value: undefined }));
    expect([left, noRange]).toEqual([['params/T_s/value'], ['params/beta/value']]);
  });

  /** Each value to find of a library sheet that needs a range, where no value has one. */
  const needsRange = (path: string, required: object = {}, found: readonly string[] = []) => {
    const file = wholeFile(path);
    const params = file.params!.map((x) => {
      const value = found.includes(x.name) ? FIND : x.value;
      return value === FIND ? { ...x, value, range: undefined } : x;
    });
    const sheet = { ...file, params, required: { ...file.required, ...required } };
    const { left, noRange } = countOf(JSON.parse(JSON.stringify(sheet)));
    expect(left).toEqual([]);
    return noRange;
  };

  it.each([
    'mirrors-bias/beta-multiplier-bias',
    'multistage/two-stage-cascode-comp-ota',
    'multistage/two-stage-miller-ota',
    'otas/current-mirror-ota',
    'otas/five-transistor-ota',
    'otas/folded-cascode-ota',
    'otas/gain-boosted-cascode-ota',
    'otas/telescopic-cascode-ota',
  ])('needs no range where the currents give its value: %s', (path) => {
    expect(needsRange(path)).toEqual([]);
  });

  it('needs a range in a library sheet where no current gives its value', () => {
    expect(needsRange('applications/sc-settling-to-ota-spec')).toEqual(['params/beta/value']);
    // The gm of the diode sets the resistor, and the error of the mirror follows from the currents.
    expect(needsRange('mirrors-bias/beta-multiplier-bias', { 'm1.gm': 1e-4 }, ['R_bias'])).toEqual([
      'params/R_bias/value',
    ]);
  });
});

describe('the parts of a circuit', () => {
  const small = (over: object = {}) => ({
    formatVersion: 3,
    title: 'stage',
    ports: ['in', 'out'],
    imposed: { in: 0.6 },
    transistors: [
      { name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd', L: 5e-7, W: 1e-6 },
    ],
    equations: [],
    checks: [],
    ...over,
  });

  it('ask for the voltage of a node where all currents flow one way', () => {
    expect(countOf(small()).left).toEqual(['imposed/out']);
  });

  it('ask for the voltage at the nodes of a part that is not supported, also at a supply', () => {
    const load = { name: 'M2', type: 'p', d: 'out', g: 'in', s: 'vdd', b: 'vdd', L: 5e-7, W: 2e-6 };
    const file = small({
      transistors: [...small().transistors, load],
      elements: [{ name: 'X1', kind: 'unsupported', nodes: { a: 'out', b: 'vdd', c: 'gnd' } }],
    });
    expect(countOf(file).left).toEqual(['imposed/vdd', 'required/V(out)']);
    const stated = { imposed: { in: 0.6, vdd: 1.8 }, required: { 'V(out)': 0.9 } };
    expect(countOf({ ...file, ...stated })).toEqual(RIGHT);
  });

  it('name a bias port without a source as one empty field, and never as one too many', () => {
    const diode = { name: 'M1', type: 'n', d: 'ib', g: 'ib', s: 'gnd', b: 'gnd', L: 1e-6 };
    const file = (over: object) =>
      small({ ports: ['ib'], imposed: {}, transistors: [{ ...diode, gm_id: 12, ...over }] });
    const { tooMany, left } = counted(file({ id: 1e-5 }));
    expect(tooMany).toEqual([]);
    expect(left).toMatchObject([
      { at: { list: 'imposed', name: 'ib' }, givenBy: [{ name: 'M1' }] },
    ]);
  });

  it('ask for nothing of the test bench of a block', () => {
    const inner = (current: object) =>
      small({
        ports: ['ib'],
        imposed: {},
        params: [{ name: 'I_b', owner: 'choice', unit: 'A', ...current }],
        elements: [
          { name: 'Ib', kind: 'I', between: ['gnd', 'ib'], value: 'I_b', testbench: true },
        ],
        transistors: [
          { name: 'M1', type: 'n', d: 'ib', g: 'ib', s: 'gnd', b: 'gnd', L: 1e-6, gm_id: 12 },
        ],
      });
    const around = (current: object) =>
      small({
        ports: [],
        imposed: {},
        elements: [{ name: 'I1', kind: 'I', between: ['gnd', 'x'], value: 1e-5 }],
        transistors: [],
        blocks: [{ name: 'a', ref: 'bias', ports: { ib: 'x' } }],
        sheets: [{ name: 'bias', sheet: inner(current) }],
      });
    expect(countOf(inner({})).left).toEqual(['params/I_b/value']);
    const found = { value: 'find', range: { min: 1e-6, max: 1e-4 } };
    expect(counted(inner(found)).choices).toBe(1);
    for (const current of [{}, found]) expect(countOf(around(current))).toEqual(RIGHT);
  });

  it('ask in the sheet of a block for what only that sheet can state', () => {
    const inner = small({
      transistors: [{ name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd', L: 5e-7 }],
      params: [{ name: 'V_top', owner: 'spec' }],
      equations: [{ name: 'half', expr: 'V_top/2' }],
    });
    const file = small({
      transistors: [],
      imposed: { in: 0.6, out: 0.9 },
      blocks: [{ name: 'a', ref: 'stage', ports: { in: 'in', out: 'out' } }],
      sheets: [{ name: 'stage', sheet: inner }],
    });
    expect(countOf(file).left).toEqual([
      'blocks/a/params/V_top',
      'sheets/stage/sheet/transistors/M1/W',
    ]);
  });

  it('ask on this sheet before the sheet of a block, but not for an empty field of the block', () => {
    const stage = { name: 'load', type: 'p', d: 'out', g: 'vbp', s: 'vdd', b: 'vdd' };
    const load = (keys: object) =>
      small({ ports: ['out', 'vbp', 'vdd'], transistors: [{ ...stage, ...keys }] });
    const file = (keys: object) =>
      small({
        ports: ['in', 'out', 'vdd'],
        imposed: { vdd: 1.8, in: 0.6, vbp: 1.1 },
        blocks: [{ name: 'a', ref: 'load', ports: { out: 'out', vbp: 'vbp', vdd: 'vdd' } }],
        sheets: [{ name: 'load', sheet: load(keys) }],
      });
    const [missing] = counted(file({ L: 5e-7, gm_id: 12 })).left;
    expect(missing.at).toMatchObject({ sheet: '', name: 'M1' });
    expect(missing.instead.map(({ sheet }) => sheet)).toContain('a.');
    const [empty] = counted(file({ W: 1e-6 })).left;
    expect(empty.at).toMatchObject({ sheet: 'a.', key: 'L' });
  });

  it('are not there in a sheet without a node, where a transistor states its own voltages', () => {
    const alone = (keys: object) => {
      const transistor = { name: 'M1', type: 'n', L: 5e-7, vds: 0.6, vsb: 0, ...keys };
      const { ports: _, imposed: __, ...sheet } = small({ transistors: [transistor] });
      return countOf(sheet);
    };
    expect(alone({ gm_id: 12, id: 1e-5 })).toEqual(RIGHT);
    expect(alone({ gm_id: 12 }).left).toEqual(['transistors/M1/id']);
    expect(alone({ gm_id: 12, id: 1e-5, W: 1e-6 }).tooMany).toHaveLength(1);
  });

  it('ask for the width of a switch and not for a gm/ID', () => {
    const sw = { name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd', region: 'triode' };
    const file = small({ imposed: { in: 1.8, out: 0.05 }, transistors: [{ ...sw, L: 2e-7 }] });
    expect(countOf(file).left).toEqual(['transistors/M1/W']);
  });
});

type Drawn = [name: string, d: string, g: string, s: string, keys: object];
/** N-channel transistors between nodes, and resistors as `[from, to, value]`. The tool finds the voltage
 *  of each gate that has none in `imposed`. */
const circuit = (
  imposed: Record<string, number>,
  drawn: Drawn[],
  resistors: [string, string, string | number][] = [],
) => ({
  formatVersion: 3,
  title: 'small circuit',
  ports: ['vdd', 'g1', 'g2', 'g3', 's'],
  imposed: { vdd: 1.8, ...Object.fromEntries(drawn.map(([, , g]) => [g, FIND])), ...imposed },
  transistors: drawn.map(([name, d, g, s, keys]) => ({
    ...{ name, type: 'n', d, g, s, b: 'gnd', L: 5e-7 },
    ...keys,
  })),
  elements: resistors.map(([from, to, value], i) => ({
    ...{ name: `R${i + 1}`, kind: 'R', between: [from, to], value },
  })),
  equations: [],
  checks: [],
});
const POINT = { gm_id: 12, id: 2e-5 };

describe('a small circuit with a typed current', () => {
  it('counts right in series with another transistor, a resistor or a tail', () => {
    const m1: Drawn = ['m1', 'x', 'g1', 'gnd', { W: 1e-6 }];
    const follower: Drawn = ['m1', 'vdd', 'g1', 'x', POINT];
    const right = [
      circuit({ g1: 0.6 }, [m1, ['m2', 'vdd', 'g2', 'x', POINT]]),
      circuit({ g1: 0.6 }, [m1, ['m2', 'vdd', 'g2', 'x', { ...POINT, id: '(1.8 - V(x))/5e4' }]]),
      circuit({}, [follower], [['x', 'gnd', 1e4]]),
      circuit({}, [['m1', 'x', 'g1', 'gnd', POINT]], [['vdd', 'x', 3e4]]),
      circuit({ g1: 0.6 }, [m1, ['a', 'vdd', 'g2', 'x', POINT], ['b', 'vdd', 'g3', 'x', POINT]]),
      circuit({ g1: 0.6, g2: 0.95 }, [
        m1,
        ['m2', 'y', 'g2', 'x', { W: 2e-6 }],
        ['m3', 'vdd', 'g3', 'y', POINT],
      ]),
    ];
    for (const file of right) expect(countOf(file)).toEqual(RIGHT);
  });

  it('names what disagrees where the rest of the circuit gives the current', () => {
    const [onResistor] = countOf(
      circuit({ g1: 0.8 }, [['m1', 'vdd', 'g1', 'x', POINT]], [['x', 'gnd', 1e4]]),
    ).tooMany;
    expect(onResistor.slice(0, 2)).toEqual(['transistors/m1/id', 'transistors/m1/gm_id']);
    expect(onResistor).toEqual(expect.arrayContaining(['imposed/g1', 'elements/R1/value']));
    const inSeries = (m1: object, m2: object, imposed = {}) =>
      countOf(
        circuit(imposed, [
          ['m1', 'x', 'g1', 'gnd', m1],
          ['m2', 'vdd', 'g2', 'x', m2],
        ]),
      );
    const sized = inSeries({ W: 1e-6 }, { W: 1e-6, id: 2e-5 }, { g1: 0.6, g2: 0.95 });
    expect(sized.tooMany.map(([first]) => first)).toEqual(['transistors/m2/id']);
    const typed = inSeries(POINT, POINT);
    expect(typed.tooMany.map((conflict) => conflict.sort())).toEqual([
      ['transistors/m1/id', 'transistors/m2/id'],
    ]);
    // Without that current, the goal picks the voltage between the two.
    expect(typed.choices).toBe(1);
  });

  it('gets the voltage of a port from a required voltage of its transistor', () => {
    const file = circuit({ g1: 1.4 }, [['m1', 'vdd', 'g1', 's', { W: 1e-6 }]]);
    expect(countOf(file).left).toEqual(['imposed/s']);
    expect(countOf({ ...file, required: { 'V(s)': 0.6 } })).toEqual(RIGHT);
    for (const left of ['V(g1) - V(s)', 'm1.vgs', 'm1.vds', 'm1.vsb']) {
      const required = { [left]: 0.6 };
      const by = left === 'm1.vgs' ? 'transistors/m1/vgs' : `required/${left}`;
      const given = { 'imposed/s': [by] };
      expect(countOf({ ...file, required }), left).toEqual({ ...RIGHT, given });
      const imposed = { ...file.imposed, s: FIND };
      expect(countOf({ ...file, imposed, required }), left).toEqual(RIGHT);
    }
  });
});

describe('an empty field', () => {
  const { feedback: _, ...open } = { ...ota, required: { ...ota.required!, 'V(out)': 0.9 } };

  it('is left to set, also where the sheet gives its value already', () => {
    // A typed V(out) gives the voltage at which the pair balances.
    const given = { 'imposed/vinn': ['required/V(out)'] };
    expect(countOf(open)).toEqual({ ...RIGHT, given });
    const imposed = { ...open.imposed, vinn: FIND };
    expect(countOf({ ...open, imposed })).toEqual(RIGHT);
  });

  it('names each other place that would do once, and not itself', () => {
    const { 'V(out)': _out, ...required } = open.required;
    const file = { ...open, required };
    const { left } = counted(file);
    const way = wayIn(file);
    expect(left.map(({ at }) => way(at))).toEqual(['imposed/vinn']);
    const instead = left[0].instead.map(way);
    expect(instead).toContain('required/V(out)');
    expect(instead).not.toContain('imposed/vinn');
    expect(new Set(instead).size).toBe(instead.length);
  });

  it('is not the voltage of a gate that a capacitor joins to a signal, which needs no source', () => {
    const between = (m1: object, imposed: object = {}) => ({
      ...circuit({}, [['m1', 'out', 'sum', 'gnd', m1]]),
      ports: ['sum'],
      imposed: { out: 0.9, ...imposed },
      elements: [
        { name: 'Cs', kind: 'C', between: ['sum', 'gnd'], value: 2e-12 },
        { name: 'Cf', kind: 'C', between: ['sum', 'out'], value: 5e-13 },
      ],
    });
    expect(countOf(between(POINT))).toEqual(RIGHT);
    expect(countOf(between({ W: 1e-6, id: 2e-5 }))).toEqual(RIGHT);
    // A bias source can hold it too.
    expect(countOf(between({ W: 1e-6 }, { sum: 0.6 }))).toEqual(RIGHT);
    // With nothing that gives its voltage, a statement is missing.
    expect(counted(between({ W: 1e-6 })).left.map(({ givenBy }) => givenBy)).toEqual([undefined]);
    // A capacitor to ground only keeps a bias voltage quiet.
    const bias = between(POINT);
    for (const elements of [[], bias.elements.slice(0, 1)]) {
      const { left, given } = countOf({ ...bias, elements });
      const by = ['transistors/m1/gm_id'];
      expect({ left, given }).toEqual({ left: [], given: { 'imposed/sum': by } });
    }
    // The output takes a current, so it needs its source with a capacitor on it too.
    const { out: _, ...imposed } = bias.imposed;
    expect(countOf({ ...bias, imposed }).left).toEqual(['imposed/out']);
  });

  it('is not the voltage of a supply that nothing reads', () => {
    const file = { ...ota, ports: [...ota.ports!, 'vsub'] };
    expect(countOf(file)).toEqual(RIGHT);
  });
});

describe('a value that the tool finds', () => {
  const foundIn = (file: FileSheet): Record<string, string | undefined> => {
    const way = wayIn(file);
    const { found } = counted(file);
    return Object.fromEntries(found.map(({ at, setBy }) => [way(at), setBy && way(setBy)]));
  };
  const range = { min: 1e-6, max: 1e-4 };

  it('is set by a gm that the design must reach first, and then by what a transistor states', () => {
    const file = withKeys(ota, 'params', 'I_tail', { value: FIND, range });
    const required = { ...file.required, 'in.gm': 1e-3 };
    expect(foundIn({ ...file, required })).toEqual({ 'params/I_tail/value': 'transistors/in/gm' });
    const gate = circuit({}, [['m1', 'vdd', 'g1', 'gnd', POINT]]) as unknown as FileSheet;
    expect(foundIn(gate)).toEqual({ 'imposed/g1': 'transistors/m1/gm_id' });
  });

  it('is not set by the transistor that has it in a field', () => {
    const stage = {
      ...circuit({ g1: 0.6, g2: 1.2 }, [
        ['m1', 'x', 'g1', 'gnd', { W: 1e-6 }],
        ['m2', 'vdd', 'g2', 'x', { gm_id: 12, id: 'id_m2' }],
      ]),
      params: [{ name: 'id_m2', owner: 'choice', value: FIND, range }],
    };
    expect(countOf(stage)).toEqual(RIGHT);
    expect(foundIn(stage as unknown as FileSheet)).toEqual({
      'params/id_m2/value': 'transistors/m1/W',
    });
  });

  it('is set by the nearest statement, and each statement sets only one value', () => {
    const path = 'otas/gain-boosted-cascode-ota';
    const { feedback, ...file } = wholeFile(path);
    // The boosting amplifiers hold the sources of the cascodes.
    const gates = Object.fromEntries(Object.values(feedback!).map((gate) => [gate, FIND]));
    expect(foundIn({ ...file, imposed: { ...file.imposed, ...gates } })).toMatchObject({
      'imposed/vinn': 'required/V(out)',
      'imposed/vgn': 'required/V(a)',
      'imposed/vgp': 'required/V(b)',
    });
  });

  it('is set by the goal where nothing on the way to it states a value', () => {
    expect(foundIn(withKeys(ota, 'params', 'I_tail', { value: FIND, range }))).toEqual({
      'params/I_tail/value': undefined,
    });
    // A gate voltage follows from the gm/ID that is still to pick, and not from the length beside it.
    const tail = {
      ...circuit({}, [['m1', 'vdd', 'vb', 'gnd', { ...POINT, gm_id: 'gm_id_tail' }]]),
      params: [{ name: 'gm_id_tail', owner: 'choice', value: FIND }],
    };
    expect(countOf(tail)).toEqual({ ...RIGHT, choices: 1 });
    expect(foundIn(tail as unknown as FileSheet)).toEqual({
      'params/gm_id_tail/value': undefined,
      'imposed/vb': undefined,
    });
  });

  it('is one too many at a node whose voltage follows from its currents', () => {
    const file = { ...ota, imposed: { ...ota.imposed, mir: FIND } };
    expect(countOf(file).tooMany).toEqual([['imposed/mir']]);
    expect(counted(file).tooMany[0].balances).toEqual(['mir']);
  });

  it('can take the place of a resistor in a conflict, or else of an input', () => {
    const findIn = (file: unknown) =>
      counted(file).tooMany.map(({ find }) => find && wayIn(file)(find));
    const V_cm = { name: 'V_cm', owner: 'spec', value: 0.9 } as const;
    const { feedback: _, ...conflict } = { ...ota, imposed: { ...ota.imposed, vinn: 'V_cm' } };
    expect(findIn({ ...conflict, params: [...ota.params!, V_cm] })).toEqual(['imposed/vinn']);
    // Each end of an operating range is the choice of the designer.
    const swept = [...ota.params!, { ...V_cm, operatingRange: { min: 0.8, max: 1 } }];
    expect(findIn({ ...conflict, params: swept })).not.toContain('imposed/vinn');

    const follower = (value: string | number, owner = 'choice') => ({
      ...circuit({ g1: 0.8 }, [['m1', 'vdd', 'g1', 'x', POINT]], [['x', 'gnd', value]]),
      params: [{ name: 'RS', owner, value: 1e4 }],
    });
    expect(findIn(follower(1e4))).toEqual(['elements/R1/value']);
    expect(findIn(follower('RS'))).toEqual(['params/RS/value']);
    // A load that is given stays, and so does the current of a source.
    expect(findIn(follower('RS', 'spec'))).toEqual(['imposed/g1']);
    const pair = circuit({}, [['m1', 'ref', 'ref', 'gnd', POINT]]);
    const elements = [{ name: 'I1', kind: 'I', between: ['vdd', 'ref'], value: 1e-5 }];
    expect(findIn({ ...pair, imposed: { vdd: 1.8 }, elements })).toEqual([undefined]);
  });

  it('is a resistor of the divider and not the reference of an LDO', () => {
    const netlist = filled(ldoPair());
    const file = {
      ...netlist,
      elements: netlist.elements!.map((e) => ({ value: 1e5, ...e })),
      transistors: netlist.transistors!.map((t) => ('W' in t ? t : { ...t, gm_id: 12 })),
      required: { 'V(VOUT)': 1.5 },
    } as FileSheet;
    const [{ find }] = counted(file).tooMany;
    expect(find?.name).toBe('R1');
  });
});

describe('a forgotten supply', () => {
  it('is named behind the resistor that joins it to an output', () => {
    const file = circuit({ g1: 0.6 }, [['m1', 'x', 'g1', 'gnd', POINT]], [['vdd', 'x', 3e4]]);
    const { vdd: _, ...imposed } = file.imposed as Record<string, number>;
    expect(countOf({ ...file, imposed }).left).toEqual(['imposed/vdd']);
    // It can be at the end of more than one resistor.
    const chain = circuit(
      { g1: 0.6 },
      [['m1', 'x', 'g1', 'gnd', POINT]],
      [
        ['x', 'y', 1e4],
        ['y', 'top', 2e4],
      ],
    );
    expect(countOf({ ...chain, ports: [...chain.ports, 'top'] }).left).toEqual(['imposed/top']);
  });

  it('is named over a divider that only a gate reads', () => {
    const m1: Drawn = ['m1', 'vdd', 'x', 'gnd', { L: 5e-7, W: 2e-6 }];
    const file = {
      ...circuit(
        {},
        [m1],
        [
          ['rail', 'x', 1e4],
          ['x', 'gnd', 2e4],
        ],
      ),
      ports: ['vdd', 'rail'],
      imposed: { vdd: 1.8 },
    };
    expect(countOf(file)).toEqual({ ...RIGHT, left: ['imposed/rail'] });
    expect(countOf({ ...file, imposed: { vdd: 1.8, rail: 1.2 } })).toEqual(RIGHT);
  });

  it('is not the output of a filter', () => {
    const file = circuit(
      { g1: 0.6 },
      [['m1', 'vdd', 'g1', 'gnd', { W: 2e-6 }]],
      [['g1', 'y', 1e4]],
    );
    const C1 = { name: 'C1', kind: 'C', between: ['y', 'gnd'], value: 1e-12 };
    const elements = [...file.elements, C1];
    for (const ports of [file.ports, [...file.ports, 'y']])
      expect(countOf({ ...file, ports, elements })).toEqual(RIGHT);
  });
});

describe('a node that only one terminal names', () => {
  const renamed = (name: string, keys: object, over = {}) =>
    circuitOta({
      transistors: circuitOta().transistors!.map((t) => (t.name === name ? { ...t, ...keys } : t)),
      ...over,
    });
  const said = (file: object): string =>
    structureMessage(countedIn(readSheet(file).lines!).counted.findings);
  const RULE =
    'A node joins two terminals or more, or the sheet imposes its voltage, or it is a port.';
  const about = (node: string): string =>
    `Only one terminal names node ${node}. ${RULE} ` +
    `Correct the name ${node}, or connect a second terminal to the node.`;

  it('is named in place of the voltages that are left to set', () => {
    const file = renamed('M2', { d: 'ou' });
    const { left, oneTerminal } = counted(file);
    expect(left).toEqual([]);
    expect(oneTerminal.map(({ wires }) => wires)).toEqual([['ou'], ['out']]);
    expect(said(file)).toBe(`${about('ou')} ${about('out')}`);
  });

  it('leaves the lengths, the currents and the gm/ID that are left to set in the list', () => {
    const file = renamed('M2', { d: 'ou' });
    const transistors = file.transistors!.map((t) =>
      t.name === 'M3' ? { ...wired('M3', 'p', 'x x vdd vdd') } : t,
    );
    expect(countOf({ ...file, transistors }).left).toEqual([
      'transistors/M3/L',
      'transistors/M3/gm_id',
    ]);
  });

  it('is named by its path in a block', () => {
    const cell = {
      ...circuit({ g1: 0.6 }, [['m1', 'out', 'g1', 'low', { W: 1e-6 }]]),
      ports: ['out'],
    };
    const block = { name: 'a', ref: 'cell', ports: { out: 'x' } };
    const file = {
      ...circuit({}, [], [['vdd', 'x', 1e4]]),
      ...{ blocks: [block], sheets: [{ name: 'cell', sheet: cell }] },
    };
    expect(said(file)).toBe(about('a.low'));
  });

  it('changes nothing where each node has a voltage', () => {
    const file = renamed(
      'M5',
      { g: 'bias' },
      { imposed: { vdd: 1.8, inp: 0.9, inn: 0.9, bias: FIND } },
    );
    expect(countOf(file)).toEqual(RIGHT);
    expect(counted(file).oneTerminal).toEqual([]);
  });

  it('is what a value waits for', () => {
    const { blockers = [] } = countedIn(readSheet(renamed('M2', { d: 'ou' })).lines!).counted;
    expect(blockers.map(({ why, at }) => [why, at.name])).toEqual([
      ['one-terminal', 'ou'],
      ['one-terminal', 'out'],
    ]);
  });
});

describe('a node whose currents all flow one way', () => {
  const SIZED = { L: 5e-7, W: 2e-6 };
  const CONDUCTING = { L: 5e-7, id: 1e-5 };
  const both: Drawn[] = [
    ['m1', 'x', 'g1', 'gnd', CONDUCTING],
    ['m2', 'x', 'g1', 'gnd', CONDUCTING],
  ];
  const file = circuit({ g1: 0.6 }, both, []);

  it('needs a part, so no voltage is left to set', () => {
    const { left, oneWay } = counted(file);
    expect(left).toEqual([]);
    expect(oneWay).toEqual([
      { problem: 'one-way', wires: ['x'], devices: ['m1', 'm2'], way: 'out' },
    ]);
    const { lines } = readSheet(file);
    expect(structureMessage(countedIn(lines!).counted.findings)).toBe(
      'The current of m1 and m2 leaves node x, but nothing brings it there. ' +
        'Correct the nodes of the transistors there, or connect the part that brings the current.',
    );
  });

  it('is read together with a node that a resistor joins to it', () => {
    const [m1, m2] = file.transistors;
    const R1 = { name: 'R1', kind: 'R', between: ['x', 'y'], value: 1e4 };
    const apart = { ...file, transistors: [m1, { ...m2, d: 'y' }], elements: [R1] };
    const { left, oneWay } = counted(apart);
    expect(left).toEqual([]);
    const both = { problem: 'one-way', devices: ['m1', 'm2'], way: 'out' };
    expect(oneWay).toEqual([
      { ...both, wires: ['x'] },
      { ...both, wires: ['y'] },
    ]);
  });

  it('is complete with the part, or with a typed voltage', () => {
    const load = { name: 'I1', kind: 'I', between: ['vdd', 'x'], value: 1e-5 };
    for (const more of [{ elements: [load] }, { imposed: { ...file.imposed, x: 0.9 } }])
      expect(counted({ ...file, ...more }).oneWay).toEqual([]);
  });

  it('waits for a voltage where one of the parts can bring current', () => {
    const drawn = { name: 'I1', kind: 'I', between: ['x', 'gnd'], value: -1e-5 };
    const [m1] = file.transistors;
    const against = { ...file, transistors: [m1], elements: [drawn] };
    expect(countOf(against).left).toEqual(['imposed/x']);
    expect(counted({ ...against, elements: [{ ...drawn, value: 1e-5 }] }).oneWay).toHaveLength(1);
    // Something outside can feed a port.
    expect(countOf({ ...file, ports: [...file.ports, 'x'] }).left).toEqual(['imposed/x']);
  });

  describe('and one of the transistors has its gate there', () => {
    const diodes = (...sizes: object[]) => {
      const drawn = sizes.map((size, i): Drawn => [`m${i + 1}`, 'x', 'x', 'gnd', size]);
      return { ...circuit({}, drawn), imposed: { vdd: 1.8 } };
    };
    /** The OTA with the drain of an input transistor on the output, by mistake. */
    const crossed = (sizes: object) =>
      circuitOta({
        transistors: circuitOta().transistors!.map((t) =>
          t.name === 'M1' ? { ...t, ...sizes, d: 'out' } : t,
        ),
      });
    const BIAS = { L: 5e-7, id: 1e-5, gm_id: 10 };

    it.each([
      ['a typed width', diodes(SIZED), ['m1'], 'out'],
      ['a typed current and gm/ID', diodes(BIAS), ['m1'], 'out'],
      ['two of them', diodes(BIAS, SIZED), ['m1', 'm2'], 'out'],
      ['an OTA with a wrong drain', crossed({}), ['M3'], 'in'],
      ['an OTA with a wrong drain and a typed current', crossed({ id: 5e-6 }), ['M3'], 'in'],
    ])('needs a part and nothing else: %s', (_, drawn, devices, way) => {
      expect(countOf(drawn)).toEqual(RIGHT);
      expect(counted(drawn).oneWay).toMatchObject([{ devices, way }]);
    });

    it('is complete with a typed voltage, and with the part', () => {
      const held = diodes(SIZED);
      const load = { name: 'I1', kind: 'I', between: ['vdd', 'x'], value: 1e-5 };
      const fed = { ...diodes({ L: 5e-7, gm_id: 10 }), elements: [load] };
      for (const whole of [{ ...held, imposed: { ...held.imposed, x: 0.6 } }, fed]) {
        expect(countOf(whole)).toEqual(RIGHT);
        expect(counted(whole).oneWay).toEqual([]);
      }
    });

    it('asks for the voltage of a port, because something outside can feed it', () => {
      const file = diodes(SIZED);
      const port = { ...file, ports: [...file.ports, 'x'] };
      expect(counted(port).oneWay).toEqual([]);
      expect(countOf(port).left).toEqual(['imposed/x']);
    });
  });
});

describe('an equation that sets nothing', () => {
  const below: Drawn = ['m1', 'x', 'g1', 'gnd', { W: 1e-6 }];
  const series = (m2: object) => circuit({ g1: 0.6 }, [below, ['m2', 'vdd', 'g2', 'x', m2]]);
  /** A follower on a resistor, whose value is a number or the param `RS`. */
  const follower = (value: string | number, m1: object) => ({
    ...circuit({}, [['m1', 'vdd', 'g1', 'x', m1]], [['x', 'gnd', value]]),
    params: [{ name: 'RS', owner: 'choice', value: 1e4 }],
  });
  const withEquation = (file: object, [left, right]: [string, string]) =>
    countOf({ ...file, required: { [left]: right } });

  const ON_CURRENTS: [string, string][] = [
    ['m1.id', 'm2.id'],
    ['m1.id/m2.id', '1'],
    ['ln(m1.id/m2.id)', '0'],
    ['(m1.id - m2.id)*V(x)', '0'],
    ['m1.id/both', '0.5'],
    ['m1.id', '1.02*m2.id'],
  ];
  const ON_VOLTAGES: [string, string][] = [
    ['V(x)', 'm1.id*RS'],
    ['V(x)/RS', 'm1.id'],
    ['V(x) - m1.id*RS', '0'],
    ['V(vdd) - m1.vds', 'm1.id*RS'],
    ['V(x)', '1.1*m1.id*RS'],
  ];

  it('is one too many by itself, whether it repeats a law of the circuit or contradicts it', () => {
    const equations = [{ name: 'both', expr: 'm1.id + m2.id' }];
    const right = { ...series(POINT), equations };
    for (const [file, all] of [
      [right, ON_CURRENTS],
      [follower('RS', POINT), ON_VOLTAGES],
    ] as const)
      for (const equation of all)
        expect(withEquation(file, equation), equation.join(' = ')).toEqual({
          ...RIGHT,
          tooMany: [[`required/${equation[0]}`]],
        });
  });

  it('names the nodes whose currents it repeats', () => {
    const balancesOf = (file: unknown) => counted(file).tooMany.map(({ balances }) => balances);
    const chain = circuit({ g1: 0.6 }, [
      below,
      ['m2', 'y', 'g2', 'x', { gm_id: 12 }],
      ['m3', 'vdd', 'g3', 'y', { gm_id: 12 }],
    ]);
    const repeating = (required: object) => balancesOf({ ...chain, required });
    expect(repeating({ 'm1.id': 'm2.id' })).toEqual([['x']]);
    expect(repeating({ 'm1.id': 'm3.id' })).toEqual([['x', 'y']]);
    // A reference current gives the current of its diode.
    const diode = circuit({}, [['m1', 'ref', 'ref', 'gnd', { ...POINT, id: 5e-6 }]]);
    const source = { name: 'I1', kind: 'I', between: ['vdd', 'ref'], value: 5e-6 };
    expect(balancesOf({ ...diode, imposed: { vdd: 1.8 }, elements: [source] })).toEqual([['ref']]);
  });

  it('does not hide that a current is missing', () => {
    const { tooMany, choices } = withEquation(series({ gm_id: 12 }), ['m1.id/m2.id', '1']);
    expect(tooMany).toEqual([['required/m1.id/m2.id']]);
    expect(choices).toBe(1);
  });

  it('names each number that can go instead, such as the value of a resistor', () => {
    const equation: [string, string] = ['V(x)', 'm1.id*10k'];
    const { tooMany } = withEquation(follower(1e4, POINT), equation);
    expect(tooMany).toEqual([['required/V(x)', 'elements/R1/value']]);
    expect(withEquation(follower('RS', POINT), equation).tooMany).toEqual([
      ['required/V(x)', 'params/RS/value'],
    ]);
    const load = circuit({}, [['m1', 'x', 'g1', 'gnd', POINT]], [['vdd', 'x', 3e4]]);
    expect(withEquation(load, ['V(vdd) - V(x)', 'm1.id*30k']).tooMany).toEqual([
      ['required/V(vdd) - V(x)', 'elements/R1/value'],
    ]);
    expect(withEquation(load, ['(1.8 - V(x))/m1.id', '30k']).tooMany).toEqual([
      ['required/(1.8 - V(x))/m1.id', 'elements/R1/value', 'imposed/vdd'],
    ]);
  });

  it('is found in the sheet of a block and in the sheet around it', () => {
    const { imposed: _, ...inner } = series(POINT);
    const nodes = Object.fromEntries(inner.ports.map((port) => [port, port]));
    const provides = ['m1.id', 'm2.id'];
    const outer = (required: object, within: object) => ({
      ...circuit({ g1: 0.6 }, []),
      imposed: { vdd: 1.8, g1: 0.6, g2: FIND },
      required,
      blocks: [{ name: 'a', ref: 'inner', ports: nodes }],
      sheets: [{ name: 'inner', sheet: { ...inner, provides, required: within } }],
    });
    expect(countOf(outer({}, {}))).toEqual(RIGHT);
    expect(countOf(outer({ 'a.m1.id/a.m2.id': 1 }, { 'm1.id/m2.id': 1 })).tooMany).toEqual([
      ['required/a.m1.id/a.m2.id'],
      ['sheets/inner/sheet/required/m1.id/m2.id'],
    ]);
  });

  it('is not one that shares a current between two branches', () => {
    const pair = (b: object) =>
      circuit({ g1: 0.6 }, [
        below,
        ['a', 'vdd', 'g2', 'x', POINT],
        ['b', 'vdd', 'g3', 'x', { gm_id: 12, ...b }],
      ]);
    expect(withEquation(pair({}), ['a.id/b.id', '1.02'])).toEqual(RIGHT);
  });
});

describe('a length that is the length of another transistor', () => {
  const pair = (L1: unknown, L2: unknown, more: object = {}) =>
    countOf({
      ...circuit({ g1: 0.6, d1: 1, d2: 1 }, [
        ['m1', 'd1', 'g1', 'gnd', { L: L1, W: 1e-6 }],
        ['m2', 'd2', 'g1', 'gnd', { L: L2, W: 1e-6 }],
      ]),
      ...more,
    });

  it('is set where that transistor has one', () => {
    expect(pair(5e-7, 'm1.L')).toEqual(RIGHT);
    expect(pair('L', 'm1.L', { params: [{ name: 'L', owner: 'choice' }] }).left).toEqual([
      'params/L/value',
    ]);
    expect(pair('m2.L', 'm1.L').tooMany).toEqual([['transistors/m2/L', 'transistors/m1/L']]);
  });

  it('can be found from a requirement on either of the two', () => {
    const params = [{ name: 'L', owner: 'choice', value: FIND }];
    for (const name of ['m1.L', 'm2.L'])
      expect(pair('L', 'm1.L', { params, required: { [name]: 1e-6 } })).toEqual(RIGHT);
    const typed = pair(1e-6, 5e-7, { required: { 'm1.L': '2*m2.L' } });
    expect(typed.tooMany.map((all) => all.sort())).toEqual([
      ['required/m1.L', 'transistors/m1/L', 'transistors/m2/L'],
    ]);
  });
});

describe('a statement that reads a name which nothing defines', () => {
  /** The unknown names of a file with the way to the entry of each, and the rest of its count. */
  const unread = (file: object): [string, string[]][] => {
    expect(countOf(file)).toEqual(RIGHT);
    return counted(file).unread.map(({ at, names }) => [wayIn(file)(at), [...names]]);
  };

  it('is named with that name, and counts as one that sets its value', () => {
    const file = (value: string | number) =>
      circuit({ g1: 0.6 }, [['m1', 'x', 'g1', 'gnd', { W: 1e-6 }]], [['vdd', 'x', value]]);
    expect(unread(file(1e4))).toEqual([]);
    expect(unread(file('2*r'))).toEqual([['elements/R1', ['r']]]);
    expect(unread({ ...file(1e4), imposed: { vdd: 1.8, g1: 'low' } })).toEqual([
      ['imposed/g1', ['low']],
    ]);
    // The circuit gives this voltage already, whatever the name is worth.
    expect(unread({ ...file(1e4), required: { 'V(x)': 'mid' } })).toEqual([
      ['required/V(x)', ['mid']],
    ]);
  });
});

describe('two transistors on one gate and one source', () => {
  const pair = (a: object, b: object, L_b: number | typeof FIND = 5e-7) =>
    countOf({
      ...circuit({ g1: 0.6 }, [
        ['tail', 'x', 'g1', 'gnd', { W: 2e-6 }],
        ['a', 'vdd', 'g2', 'x', a],
        ['b', 'vdd', 'g2', 'x', b],
      ]),
      params: [{ name: 'L_b', owner: 'choice', value: L_b }],
    });
  const { gm_id, id } = POINT;

  it('have one V_GS, so a second gm/ID is one too many', () => {
    expect(pair(POINT, { id })).toEqual(RIGHT);
    const names = (b: object) => pair(POINT, b).tooMany.map((all) => all.sort());
    const points = ['a/L', 'a/gm_id', 'b/L', 'b/gm_id'].map((at) => `transistors/${at}`);
    expect(names(POINT)).toEqual([points]);
    expect(names({ vgs: 0.6, id })).toEqual([[...points.slice(0, 2), 'transistors/b/vgs']]);
  });

  it('can have a second gm/ID that finds a length', () => {
    const b = { gm_id, id, L: 'L_b' };
    expect(pair(POINT, b).tooMany).toHaveLength(1);
    expect(pair(POINT, b, FIND)).toEqual(RIGHT);
  });

  it('get no drain voltage from a gm/ID', () => {
    const file = circuit({ g1: 0.6, g2: 1.2 }, [
      ['m1', 'x', 'g1', 'gnd', { gm_id, W: 1e-6 }],
      ['m2', 'vdd', 'g2', 'x', { gm_id }],
    ]);
    const { tooMany, left } = countOf(file);
    expect(tooMany.map((all) => all.sort())).toEqual([
      ['imposed/g1', 'transistors/m1/L', 'transistors/m1/gm_id'],
    ]);
    expect(left).toEqual([]);
  });
});

describe('a part that is not supported', () => {
  const Q1 = { name: 'Q1', kind: 'unsupported', nodes: { c: 'x', b: 'x', e: 'gnd' } };
  const M1 = { name: 'M1', type: 'n', d: 'x', g: 'in', s: 'gnd', b: 'gnd', L: 5e-7 };
  const M3 = { name: 'M3', type: 'p', d: 'x', g: 'vbp', s: 'vdd', b: 'vdd', L: 5e-7, gm_id: 12 };
  const file = (over: object) => ({
    ...{ formatVersion: 3, title: 'with a bipolar', ports: ['in', 'vbp', 'vdd'] },
    ...{ imposed: { in: 0.6, vdd: 1.8, vbp: 0.9 }, elements: [Q1], equations: [], checks: [] },
    ...over,
  });
  const withheldIn = (sheet: object): Record<string, readonly string[]> =>
    Object.fromEntries(counted(sheet).withheld);
  const atNode = { required: { 'V(x)': 0.7 } };

  it('leaves the voltage of a supply to a source, also where the supply is no port', () => {
    const X1 = { name: 'X1', kind: 'unsupported', nodes: { a: 'x', b: 'vdd', c: 'gnd' } };
    const { gm_id: _, ...M2 } = { ...M3, g: 'in', W: 2e-6 };
    const sheet = {
      ...file({ transistors: [{ ...M1, W: 1e-6 }, M2], elements: [X1] }),
      ports: ['in'],
    };
    expect(countOf({ ...sheet, imposed: { in: 0.6 } }).left).toEqual([
      'imposed/vdd',
      'required/V(x)',
    ]);
    expect(countOf({ ...sheet, imposed: { in: 0.6, vdd: 1.8 }, ...atNode })).toEqual(RIGHT);
  });

  it('sets no voltage, so the voltage of its node is still to set', () => {
    const sheet = file({ transistors: [{ ...M1, W: 1e-6 }] });
    expect(countOf(sheet).left).toEqual(['required/V(x)']);
    expect(withheldIn(sheet)).toEqual({});
    const R1 = { name: 'R1', kind: 'R', between: ['vdd', 'x'], value: 1e4 };
    expect(countOf(file({ elements: [Q1, R1] })).left).toEqual(['required/V(x)']);
    expect(countOf(file({ transistors: [{ ...M1, W: 1e-6 }], ...atNode }))).toEqual(RIGHT);
  });

  it('is what the current of a transistor waits on that only its node gives', () => {
    const equations = [
      { name: 'P', expr: '1.8*M3.id' },
      { name: 'Vov', expr: '2/M3.gm_id' },
    ];
    const sheet = file({
      transistors: [M3],
      imposed: { vdd: 1.8, vbp: FIND },
      equations,
      ...atNode,
    });
    expect(countOf(sheet)).toEqual(RIGHT);
    const [from, more] = [['Q1'], ['Q1', 'Q2']];
    expect(withheldIn(sheet)).toEqual({ 'd:M3.id': from, 'd:M3.W': from, 'e:P': from });
    // A second part at another node has no part in it, and one at the same node has.
    const Q2 = (c: string) => ({ ...Q1, name: 'Q2', nodes: { c, b: 'vb', e: 'gnd' } });
    expect(withheldIn({ ...sheet, elements: [Q1, Q2('vdd')] })['e:P']).toEqual(from);
    expect(withheldIn({ ...sheet, elements: [Q1, Q2('x')] })['e:P']).toEqual(more);
  });

  it('takes nothing from a circuit whose currents follow without it', () => {
    const clamp = { ...Q1, nodes: { a: 'gnd', c: 'vdd' } };
    const sheet = file({ transistors: [M3, { ...M1, W: 1e-6 }], imposed: { in: 0.6, vdd: 1.8 } });
    const without = countOf({ ...sheet, elements: [] });
    expect(countOf({ ...sheet, elements: [clamp] })).toEqual(without);
    expect(withheldIn({ ...sheet, elements: [clamp] })).toEqual({});
  });

  it('is named with its block, also in a second copy, where nothing can set the voltage', () => {
    const sheet = file({
      ...{ imposed: { vdd: 1.8 }, ports: ['vdd'], elements: [], transistors: [] },
      blocks: [
        { name: 'a', ref: 'cell', ports: { vdd: 'vdd', vbp: 'n1' } },
        { name: 'b', placed: 'a', ports: { vdd: 'vdd', vbp: 'n1' } },
      ],
      sheets: [
        {
          name: 'cell',
          sheet: file({ ports: ['vbp', 'vdd'], imposed: {}, transistors: [M3], ...atNode }),
        },
      ],
    });
    expect(countOf(sheet).left).toEqual([]);
    const withheld = withheldIn(sheet);
    expect(withheld['n:b__x']).toContain('b.Q1');
    expect(withheld).toHaveProperty('d:a.M3.id', ['a.Q1', 'b.Q1']);
  });
});

describe('a part whose entry has a mistake', () => {
  const [M1, M2] = [
    { name: 'M1', type: 'n', d: 'x', g: 'x', s: 'gnd', b: 'gnd', L: 5e-7, gm_id: 12 },
    { name: 'M2', type: 'n', d: 'out', g: 'x', s: 'gnd', b: 'gnd', L: 5e-7, W: 1e-6 },
  ];
  const R = (name: string, between: string[]) => ({ name, kind: 'R', between, value: 1e4 });
  const mirror = {
    ...{ formatVersion: 3, title: 'a mirror', ports: ['out'], equations: [], checks: [] },
    elements: [
      { name: 'V1', kind: 'V', between: ['vdd', 'gnd'], value: 1.8 },
      R('R1', ['vdd', 'x']),
      R('RL', ['vdd', 'out']),
    ],
    transistors: [M1, M2],
  };
  const nulled = {
    ...mirror,
    elements: [
      ...[...mirror.elements, R('Rz', ['out', 'z'])],
      { name: 'Cz', kind: 'C', between: ['z', 'x'], value: 1e-12 },
    ],
  };
  const gates = {
    ...{ ...mirror, title: 'two transistors on one gate node', imposed: { x: 'find' } },
    elements: [mirror.elements[0], R('R1', ['vdd', 'y']), R('RL', ['vdd', 'out'])],
    transistors: [{ ...M1, d: 'y', W: 1e-6 }, M2],
  };
  const follower = {
    ...{ ...mirror, title: 'a source follower', imposed: { vdd: 1.8, in: 1.2 } },
    elements: [{ name: 'I1', kind: 'I', between: ['out', 'gnd'], value: 1e-5 }],
    transistors: [{ ...M1, d: 'vdd', g: 'in', s: 'out', b: 'out' }],
  };
  const calc = {
    ...{ formatVersion: 3, title: 'one number', provides: ['k'], checks: [] },
    equations: [{ name: 'k', expr: '2*3' }],
  };
  /** A mirror with a value to find that `expr` gives. */
  const found = (expr: string) => ({
    ...{ ...mirror, title: 'a value to find', required: { x_e: expr } },
    params: [{ name: 'x_e', owner: 'choice', value: FIND, range: { min: 1, max: 100 } }],
    blocks: [{ name: 'c1', ref: 'calc' }],
    sheets: [{ name: 'calc', sheet: calc }],
  });
  const asks = (sheet: object): string[] => {
    const { left, tooMany, choices } = countStatements(readSheet(sheet).lines!);
    const places = [...left.map(({ at }) => at), ...tooMany.flatMap((x) => x.statements)];
    return [
      ...places.map((at) => `${at.list}/${at.name}`),
      ...Array<string>(choices).fill('a value to pick'),
    ];
  };

  it.each<[string, object, 'elements' | 'transistors' | 'blocks', string, object]>([
    ['the source of a supply', mirror, 'elements', 'V1', { value: '' }],
    ['the load of a node', mirror, 'elements', 'RL', { value: '' }],
    ['the transistor that sets a gate voltage', gates, 'transistors', 'M1', { type: 'q' }],
    ['the current source of a follower', follower, 'elements', 'I1', { value: '' }],
    ['the capacitor after a resistor', nulled, 'elements', 'Cz', { value: '' }],
    ['that capacitor without its nodes', nulled, 'elements', 'Cz', { between: undefined }],
    ['the transistor that gives a value', found('1e5*M2.id'), 'transistors', 'M2', { type: 'q' }],
    ['the block that gives a value', found('c1.k'), 'blocks', 'c1', { name: 'c 1' }],
  ])('leaves nothing else to correct: %s', (_what, sheet, list, name, keys) => {
    expect(countOf(sheet)).toEqual(RIGHT);
    const broken = withKeys(sheet as FileSheet, list, name, keys);
    expect(readSheet(broken).findings).toHaveLength(1);
    expect(asks(broken)).toEqual([]);
    // Nor does a value wait for anything else, except for a name that no part has any more. None waits
    // for a capacitor.
    const { blockers = [] } = countedIn(readSheet(broken).lines!).counted;
    expect(blockers.filter(({ why }) => why !== 'unresolved')).toMatchObject(
      name === 'Cz' || name === 'c1' ? [] : [{ why: 'mistake', at: { sheet: '', list, name } }],
    );
    const without = (sheet as FileSheet)[list]!.filter((x) => x.name !== name);
    const rest = { ...sheet, [list]: without };
    const { unread, oneTerminal } = countStatements(readSheet(rest).lines!);
    expect([...asks(rest), ...unread, ...oneTerminal]).not.toEqual([]);
  });
});
