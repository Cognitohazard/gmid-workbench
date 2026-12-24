// The count of the statements of a sheet file: a complete sheet counts right, and each statement that is
// one too many or missing is named by its entry in the file.

import { describe, expect, it } from 'vitest';
import { countStatements, type CountOptions, type StatementPlace } from '../count';
import { REFS } from '../library.fixtures';
import { convertSheet } from './convert';
import { example } from './file.fixtures';
import type { FileSheet } from './form';
import { sheetFromNetlist } from './fromnetlist';
import { LDO } from './fromnetlist.fixtures';
import { pathOf, readSheet } from './read';

interface Counted {
  /** The first statement to clear in each conflict, and then the others. */
  readonly tooMany: string[][];
  readonly left: string[];
  readonly noRange: string[];
}

/** The count of a file, with the way to each entry. An entry of a list has its name in place of its
 *  index. */
function countOf(file: unknown, options?: CountOptions): Counted {
  const { lines, findings } = readSheet(file);
  expect(findings).toEqual([]);
  const way = (at: StatementPlace): string => {
    let within: unknown = file;
    return pathOf(file as FileSheet, at)!
      .map((key) => {
        within = (within as Record<string, unknown> | undefined)?.[key];
        const { name } = (typeof key === 'number' ? within : {}) as { name?: string };
        return name ?? key;
      })
      .join('/');
  };
  const { tooMany, left, noRange } = countStatements(lines!, options);
  return {
    tooMany: tooMany.map(({ statements }) => statements.map(way)),
    left: left.map(({ at }) => way(at)),
    noRange: noRange.map(way),
  };
}
const RIGHT: Counted = { tooMany: [], left: [], noRange: [] };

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
  const { doc } = REFS.get(name) as { doc: unknown };
  const sheets = file.sheets?.map((copy) => ({ ...copy, sheet: withBias(copy.sheet) })) ?? [];
  return { ...file, sheets: [...sheets, { name, sheet: convertSheet(doc, { path: name }).file! }] };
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
    const open = { value: undefined, range: { min: 1e-6, max: 1e-4 } };
    for (const required of [ota.required!, { ...ota.required, 'in.gm': 1e-3 }]) {
      const file = withKeys({ ...ota, imposed, required }, 'params', 'I_tail', open);
      expect(countOf(file)).toEqual({ ...RIGHT, left: ['imposed/vdd'] });
    }
    // Two statements on one diode don't give it.
    const { tooMany, left } = countOf(
      withKeys({ ...ota, imposed }, 'transistors', 'ldr', { W: 1e-5 }),
    );
    expect([tooMany.length, left]).toEqual([1, ['imposed/vdd']]);
  });

  it('is each empty field of a circuit from a netlist', () => {
    const { file } = sheetFromNetlist(LDO);
    const gmIds = ['M0', 'M1', 'M3', 'M7', 'MP'].map((name) => `transistors/${name}/gm_id`);
    expect(countOf(file)).toEqual({
      ...RIGHT,
      left: [...gmIds, 'params/R1/value', 'params/R2/value'],
    });
  });

  it('is a spec without a value, whatever reads it', () => {
    const file = withKeys(ota, 'params', 'VDD', { value: undefined });
    expect(countOf(file).left).toEqual(['params/VDD/value']);
  });
});

describe('a statement that is one too many', () => {
  it('is what the design must reach, where Kirchhoff already gives it', () => {
    const netlist = sheetFromNetlist(LDO).file!;
    const full = {
      ...netlist,
      params: netlist.params!.map((p) => ({ value: 1e5, ...p })),
      transistors: netlist.transistors!.map((t) => ('W' in t ? t : { ...t, gm_id: 12 })),
    } as FileSheet;
    expect(countOf(full)).toEqual(RIGHT);
    const file = { ...full, required: { 'V(VOUT)': 1.5 } };
    const { tooMany } = countOf(file);
    expect(tooMany).toHaveLength(1);
    expect(tooMany[0][0]).toBe('required/V(VOUT)');
    // One of the resistors can stay open instead. The voltages then give it without a search.
    expect(tooMany[0]).toEqual(expect.arrayContaining(['params/R1/value', 'params/R2/value']));
    expect(countStatements(readSheet(file).lines!).tooMany[0].balances).toContain('VFB');
    const open = withKeys(file, 'params', 'R1', { value: undefined });
    expect(countOf(open)).toEqual(RIGHT);
  });

  it('is a third quantity of a transistor, with the others that can go', () => {
    const [conflict, ...more] = countOf(withKeys(ota, 'transistors', 'ldr', { W: 1e-5 })).tooMany;
    expect(more).toEqual([]);
    expect(conflict.slice(0, 2).sort()).toEqual(['transistors/ldr/W', 'transistors/ldr/gm_id']);
  });

  it('is a typed current first, and the statement that changed last before any other', () => {
    const file = withKeys(ota, 'transistors', 'in', { id: 1e-5 });
    expect(countOf(file).tooMany.map(([first]) => first)).toEqual(['transistors/in/id']);
    const last = { sheet: '', list: 'transistors', name: 'in', key: 'gm_id' } as const;
    expect(countOf(file, { last }).tooMany[0][0]).toBe('transistors/in/gm_id');
  });

  it('is a required gm before the voltage that the feedback loop holds', () => {
    const file = { ...ota, required: { ...ota.required, 'in.gm': 1e-3 } } as FileSheet;
    expect(countOf(file).tooMany.map(([first]) => first)).toEqual(['required/in.gm']);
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

describe('an open choice', () => {
  const open = (name: string, required: object = {}, keys: object = {}) =>
    countOf(
      withKeys(
        { ...ota, required: { ...ota.required, ...required } as Record<string, number> },
        'params',
        name,
        { value: undefined, range: undefined, ...keys },
      ),
    );

  it('is still to set, unless it has a range or is a length, a gm/ID or a voltage', () => {
    expect(open('I_tail').left).toEqual(['params/I_tail/value']);
    expect(open('I_tail', {}, { range: { min: 1e-6, max: 1e-4 } })).toEqual(RIGHT);
    for (const name of ['L_in', 'gm_id_in']) expect(open(name)).toEqual(RIGHT);
  });

  it('needs a range only where the width of a transistor decides it', () => {
    expect(open('I_tail', { 'in.gm': 1e-3 })).toEqual(RIGHT);
    const bandwidth = { 'in.gm/(in.cdd + 1e-12)': 1e7 };
    expect(open('I_tail', bandwidth)).toEqual({ ...RIGHT, noRange: ['params/I_tail/value'] });
    const range = { min: 1e-6, max: 1e-4 };
    expect(open('I_tail', bandwidth, { range })).toEqual(RIGHT);
    expect(open('L_in', bandwidth)).toEqual(RIGHT);
    expect(open('I_tail', { 'not in.gm': 0 }).noRange).toEqual(['params/I_tail/value']);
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

  it('ask for nothing at the nodes of a part that is not supported', () => {
    const part = { name: 'X1', kind: 'unsupported', nodes: { a: 'out', b: 'gnd' } };
    expect(countOf(small({ elements: [part] }))).toEqual(RIGHT);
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
/** N-channel transistors between nodes, and resistors as `[from, to, value]`. */
const circuit = (
  imposed: object,
  drawn: Drawn[],
  resistors: [string, string, string | number][] = [],
) => ({
  formatVersion: 3,
  title: 'small circuit',
  ports: ['vdd', 'g1', 'g2', 'g3', 's'],
  imposed: { vdd: 1.8, ...imposed },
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
    expect(typed.left).toHaveLength(1);
  });

  it('gets the voltage of a port from a required voltage of its transistor', () => {
    const file = circuit({ g1: 1.4 }, [['m1', 'vdd', 'g1', 's', { W: 1e-6 }]]);
    expect(countOf(file).left).toEqual(['imposed/s']);
    for (const left of ['V(s)', 'V(g1) - V(s)', 'm1.vgs', 'm1.vds', 'm1.vsb'])
      expect(countOf({ ...file, required: { [left]: 0.6 } }), left).toEqual(RIGHT);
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

  it('does not hide that a current is missing', () => {
    const open = withEquation(series({ gm_id: 12 }), ['m1.id/m2.id', '1']);
    expect(open.tooMany).toEqual([['required/m1.id/m2.id']]);
    expect(open.left).toHaveLength(1);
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
    const outer = (required: object, within: object) => ({
      ...circuit({ g1: 0.6 }, []),
      required,
      blocks: [{ name: 'a', ref: 'inner', ports: nodes }],
      sheets: [{ name: 'inner', sheet: { ...inner, required: within } }],
    });
    expect(countOf(outer({}, {}))).toEqual(RIGHT);
    expect(countOf(outer({ 'a.m1.id/a.m2.id': 1 }, { 'm1.id/m2.id': 1 })).tooMany).toEqual([
      ['sheets/inner/sheet/required/m1.id/m2.id'],
      ['required/a.m1.id/a.m2.id'],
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

describe('two transistors on one gate and one source', () => {
  const pair = (a: object, b: object) =>
    countOf({
      ...circuit({ g1: 0.6 }, [
        ['tail', 'x', 'g1', 'gnd', { W: 2e-6 }],
        ['a', 'vdd', 'g2', 'x', a],
        ['b', 'vdd', 'g2', 'x', b],
      ]),
      params: [{ name: 'L_b', owner: 'choice', range: { min: 2e-7, max: 2e-6 } }],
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
    expect(pair(POINT, { gm_id, id, L: 'L_b' })).toEqual(RIGHT);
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
