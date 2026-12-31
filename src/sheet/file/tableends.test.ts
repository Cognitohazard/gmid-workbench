// A transistor that is asked for a value outside its table. The finding gives the value beside the end of the table,
// and its hint names what a larger table has to hold. Each test makes that change and calculates the design again.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../../demo';
import type { DeviceTable } from '../../types';
import { briefLine, evaluateSheet, findingsOf, lineText, textOf, type FindingText } from '..';
import { wired } from './circuits.fixtures';
import { endVerdict } from '../items';
import { designOf, LIBRARY } from '../library.fixtures';
import { runCondition } from '../../corners';
import { deviceOf, devices, TYPICAL } from '../../corners/conditions.fixtures';
import { linesOfFile } from './file.fixtures';
import type { FileSheet } from './form';

interface Ends {
  readonly vds?: number;
  /** Null for a table without a column for it. */
  readonly vsb?: number | null;
  readonly vgs?: number;
  readonly l?: number;
}
/** A transistor with a table that ends there. */
const tableTo = ({ vds = 1.8, vsb = 0.9, vgs = 1.8, l = 1e-6 }: Ends): DeviceTable =>
  generateDemoDevice({
    lengths: [1.8e-7, 5e-7, l],
    vgs: { min: 0, max: vgs, step: 0.02 },
    vds: { min: 0, max: vds, step: 0.1 },
    ...(vsb === null ? {} : { vsb: { min: 0, max: vsb, step: 0.15 } }),
  });

type Numbers = Readonly<Record<string, number | string>>;
const circuit = (imposed: object, nodes: string, m1: Numbers, elements: object[] = []) => ({
  formatVersion: 3,
  title: 'one transistor',
  ports: Object.keys(imposed),
  imposed,
  transistors: [{ ...wired('M1', 'n', nodes), L: 5e-7, ...m1 }],
  elements,
});
const source = (from: string, to: string, value: number) => ({
  ...{ name: 'ib', kind: 'I', between: [from, to], value },
});

const follower = (at: object, m1: Numbers) =>
  circuit(at, 'd in s gnd', { gm_id: 12, ...m1 }, [source('s', 'gnd', 2e-5)]);

/** A transistor whose length is searched, so that it has the values `required`. */
const withLength = (m1: Numbers, required: Numbers) => ({
  ...circuit({ d: 1.2, g: 'find' }, 'd g gnd gnd', { L: 'L1', ...m1 }),
  params: [
    {
      ...{ name: 'L1', owner: 'choice', value: 'find', unit: 'm' },
      range: { min: 1.8e-7, max: 1e-6 },
    },
  ],
  required,
});

/** The finding about the transistor or about the voltage of a node, without the spaces that keep a number together. */
const findingOf = (file: object, on: Ends = {}): (FindingText & { line?: string }) | undefined => {
  const { items = [] } = evaluateSheet(linesOfFile(file as FileSheet), tableTo(on));
  const item = items.find((i) => i.status === 'failed' && i.kind !== 'requirement');
  if (item?.status !== 'failed') return undefined;
  const text = textOf(item.cause, item);
  return { ...text, ...(text.brief ? { line: plain(lineText(briefLine(text.brief))) } : {}) };
};
const plain = (text: string | undefined): string | undefined => text?.replaceAll('\u00a0', ' ');

interface Case {
  readonly what: string;
  /** Where the first table ends. */
  readonly from?: Ends;
  readonly file: (over: Numbers) => object;
  readonly line: string;
  readonly hint: string;
  /** Each change that the hint names: a table that goes further, or a number of the transistor. */
  readonly changes: readonly { readonly on?: Ends; readonly m1?: Numbers }[];
}
const cases: readonly Case[] = [
  {
    what: 'a V_DS and a V_SB between typed voltages',
    file: (m1) =>
      circuit({ d: 3, g: 'find', s: 1.05 }, 'd g s gnd', { gm_id: 12, id: 2e-5, ...m1 }),
    line: 'V_DS of M1 1.95 V / 1.8 V, the end of its table',
    hint: 'Load a table to V_DS = 1.95 V and V_SB = 1.05 V.',
    changes: [{ on: { vds: 2, vsb: 1.05 } }],
  },
  {
    what: 'a V_SB on a table without a column for it',
    from: { vsb: null },
    file: (m1) =>
      circuit({ d: 1.2, g: 'find', s: 0.3 }, 'd g s gnd', { gm_id: 12, id: 2e-5, ...m1 }),
    line: 'V_SB of M1 0.3 V / 0 V, the only one in its table',
    hint: 'Load a table to V_SB = 0.3 V.',
    changes: [{ on: { vsb: 0.3 } }],
  },
  {
    what: 'a typed V_GS',
    file: (m1) => circuit({ d: 1.5, g: 2.2, s: 0 }, 'd g s gnd', { W: 1e-6, ...m1 }),
    line: 'V_GS of M1 2.2 V / 1.8 V, the end of its table',
    hint: 'Load a table to V_GS = 2.2 V.',
    changes: [{ on: { vgs: 2.2 } }],
  },
  {
    what: 'a length',
    file: (m1) =>
      circuit({ d: 1.2, g: 'find' }, 'd g gnd gnd', { L: 5e-6, gm_id: 12, id: 2e-5, ...m1 }),
    line: 'L of M1 5 µm / 1 µm, the end of its table',
    hint: 'Lower L of M1, or load a table to L = 5 µm.',
    changes: [{ m1: { L: 1e-6 } }, { on: { l: 5e-6 } }],
  },
  {
    what: 'a gm/ID',
    file: (m1) => circuit({ d: 1.2, g: 'find' }, 'd g gnd gnd', { gm_id: 40, id: 2e-5, ...m1 }),
    line: 'gm/ID of M1 40 / 29.7, the end of its table at L = 500 nm',
    hint: 'Lower gm/ID of M1.',
    changes: [{ m1: { gm_id: 29 } }],
  },
  {
    what: 'a gm beside a typed current',
    file: (m1) => circuit({ d: 1.2, g: 'find' }, 'd g gnd gnd', { gm: 8e-4, id: 2e-5, ...m1 }),
    line: 'gm of M1 800 µS / 594 µS, the most in its table at L = 500 nm and this I_D',
    hint: 'Lower gm of M1.',
    changes: [{ m1: { gm: 5.8e-4 } }],
  },
  {
    what: 'the V_DS that a search needs',
    file: (m1) => follower({ d: 2.4, in: 1.2 }, m1),
    line: 'V_DS of M1 over 1.8 V, the end of its table, with V(s) below 0.6 V',
    hint: 'Load a table to V_DS = 2.4 V.',
    changes: [{ on: { vds: 2.4 } }],
  },
  {
    what: 'the V_SB that a search needs',
    file: (m1) => follower({ d: 1.8, in: 1.7 }, m1),
    line: 'V_SB of M1 over 0.9 V, the end of its table, with V(s) above 0.9 V',
    hint: 'Load a table to V_SB = 1.8 V.',
    changes: [{ on: { vsb: 1.8 } }],
  },
  {
    what: 'a V_DS and a V_SB that stop a search everywhere',
    file: (m1) => follower({ d: 3.4, in: 2.6 }, m1),
    line: 'V_SB of M1 1.7 V / 900 mV, the end of its table at V(s) = 1.7 V',
    hint: 'Load a table to V_DS = 3.4 V and V_SB = 3.4 V.',
    changes: [{ on: { vds: 3.4, vsb: 3.4 } }],
  },
  {
    what: 'a gm/ID that stops a search everywhere, with a V_DS past the end too',
    file: (m1) => withLength({ gm_id: 3, id: 2e-5, ...m1 }, { 'M1.gds': 5e-6 }),
    from: { vds: 1, vgs: 1 },
    line: 'gm/ID of M1 3 / 3.41, the start of its table at L1 = 180 nm',
    hint: 'Raise gm/ID of M1.',
    // The next line then asks for the V_DS.
    changes: [{ m1: { gm_id: 6 }, on: { vds: 1.2 } }],
  },
  {
    what: 'a gm/ID at one end of a search',
    file: (m1) => follower({ d: 1.8, in: 1.7 }, { gm_id: 4, ...m1 }),
    from: { vgs: 1, vsb: 1.8 },
    line: 'gm/ID of M1 below 4, the start of its table, with V(s) above 0.369 V',
    hint: 'Raise gm/ID of M1.',
    changes: [{ m1: { gm_id: 6 } }],
  },
  {
    what: 'a V_GS beside a typed width',
    file: (m1) =>
      circuit({ d: 3, in: 3 }, 'd in s gnd', { W: 3.5e-7, ...m1 }, [
        { name: 'rs', kind: 'R', between: ['s', 'gnd'], value: 3e3 },
      ]),
    from: { vds: 3, vsb: 3 },
    line: 'V_GS of M1 over 1.8 V, the end of its table, with V(s) below 1.2 V',
    hint: 'Make M1 wider, or load a table to V_GS = 3 V.',
    changes: [{ m1: { W: 1e-6 } }, { on: { vgs: 3 } }],
  },
  {
    what: 'a V_GS that the sheet requires',
    file: (m1) => withLength({ id: 2e-5, ...m1 }, { 'M1.vgs': 1.5, 'M1.gm': 3.73e-5 }),
    from: { vgs: 1 },
    line: 'V_GS of M1 1.5 V / 1 V, the end of its table at L1 = 590 nm',
    hint: 'Load a table to V_GS = 1.5 V.',
    changes: [{ on: { vgs: 1.8 } }],
  },
];

it.each([
  ['id_w', 'I_D/W'],
  ['gm_gds', 'gm/gds'],
  ['cgd', 'C_gd'],
])('writes %s of a transistor as %s', (quantity, symbol) => {
  const data = { ...{ device: 'M1', quantity, asked: 2 }, held: [0, 1] as const };
  expect(textOf({ kind: 'outside-table', data }).lines[0]).toContain(`${symbol} of M1`);
});

/** Two transistors in series on a resistor, with a supply that can rise. */
const cascode: object = {
  formatVersion: 3,
  title: 'two transistors in series',
  ports: ['vdd', 'g1', 'g2'],
  params: [{ name: 'VDD', owner: 'spec', value: 1.8, unit: 'V', operatingRange: { max: 3.4 } }],
  imposed: { vdd: 'VDD', g1: 1.5, g2: 0.9 },
  transistors: [
    { ...wired('M1', 'n', 'vdd g1 x gnd'), L: 5e-7, gm_id: 12 },
    { ...wired('M2', 'n', 'x g2 s gnd'), L: 5e-7, gm_id: 12 },
  ],
  elements: [{ name: 'rs', kind: 'R', between: ['s', 'gnd'], value: 1e4 }],
};

describe('a transistor outside its table', () => {
  it.each(cases)('has a hint that removes the miss of $what', (x) => {
    const { file, from = {}, line, hint, changes } = x;
    const miss = findingOf(file({}), from);
    expect([miss?.line, plain(miss?.fixText)]).toEqual([line, hint]);
    for (const { m1 = {}, on } of changes)
      expect(
        findingOf(file(m1), { ...from, ...on })?.line,
        JSON.stringify({ m1, on }),
      ).toBeUndefined();
  });

  it.each([
    { vdd: 1.7, hint: 'Load a table with V_SB.', to: { vsb: 0.9 } },
    { vdd: 2.4, hint: 'Load a table with V_SB that goes to V_DS = 2.4 V.', to: { vds: 2.4 } },
  ])('says that a table without V_SB stops the search of a source, at $vdd V', (x) => {
    const file = follower({ d: x.vdd, in: 1.2 }, {});
    const miss = findingOf(file, { vsb: null });
    expect([miss?.because && lineText(miss.because.line), miss?.fixText].map(plain)).toEqual([
      'the table of M1 holds only V_SB = 0 V',
      x.hint,
    ]);
    expect(plain(miss?.lines[2])).toMatch(
      /the table has no column for the source-body voltage, so it holds only 0 V\.$/i,
    );
    expect(findingOf(file, x.to)).toBeUndefined();
  });

  it('asks for more values of a voltage where the table has only one', () => {
    const miss = findingOf(follower({ d: 1.7, in: 1.2 }, {}), { vsb: 0 });
    expect(plain(miss?.fixText)).toBe('Load a table with more values of V_SB.');
  });

  it('has the voltage and what the table holds in its list where it has no column', () => {
    const { why } = findingOf(cases[1].file({}), cases[1].from)!;
    expect(plain(lineText(why!.name))).toBe('V_SB of M1');
    expect(why!.words).toBe('outside its table');
    expect(
      why!.rows.map(({ name, words = [], value }) =>
        [lineText(name), lineText(words), value].map(plain),
      ),
    ).toEqual([['V_SB of M1', 'its table holds only 0 V', '0.3 V']]);
  });

  it('has no hint where a table that goes further gives no solution', () => {
    // The transistor carries more than the source down to 0 V.
    const stage = (vdd: number) =>
      circuit({ vdd, in: 0.6 }, 'out in gnd gnd', { W: 2e-6, region: 'none' }, [
        source('vdd', 'out', 2e-5),
      ]);
    const miss = findingOf(stage(2.4));
    expect(miss?.line).toBe('current into node out 20 µA / 28.1 µA −29 % at V(out) = 0 V');
    expect(miss?.lines.join(' ')).toContain('Above');
    expect(miss?.fixText).toBeUndefined();
    expect(findingOf(stage(2.4), { vds: 2.4 })).toBeDefined();
  });

  it('has the nodes and the table in its list', () => {
    const { why } = findingOf(cases[0].file({}))!;
    expect(why?.equation).toEqual(['M1.vds', 'V(d) - V(s)']);
    expect(
      why?.rows.map(({ name, words = [], value }) =>
        [lineText(name), lineText(words), value].map(plain),
      ),
    ).toEqual([
      ['V(d)', '', '3 V'],
      ['V(s)', '', '1.05 V'],
      ['V_DS of M1', 'its table ends at 1.8 V', '1.95 V'],
      ['V_SB of M1', 'its table ends at 0.9 V', '1.05 V'],
    ]);
  });

  it('says how far a search goes past the table', () => {
    const { why } = findingOf(cases[6].file({}))!;
    const past = why?.rows.filter(({ words = [] }) => lineText(words).startsWith('its table'));
    expect(past?.map(({ words = [], value }) => [lineText(words), value].map(plain))).toEqual([
      ['its table ends at 1.8 V', 'up to 2.4 V'],
    ]);
  });

  it('is one finding where the searches of several nodes stop at it', () => {
    const high = evaluateSheet(linesOfFile(cascode as FileSheet), tableTo({})).rangeEnds!.at(-1)!;
    const verdict = endVerdict(high.items)!;
    const { failed } = verdict;
    expect(failed.filter(({ kind }) => kind === 'search').length).toBeGreaterThan(1);
    expect(findingsOf(verdict).map(({ text }) => plain(lineText(briefLine(text.brief!))))).toEqual([
      'V_DS of M1 over 1.8 V, the end of its table',
    ]);
  });
});

describe('a transistor whose current flows against its drawing', () => {
  const path = 'mirrors-bias/cascode-current-mirror';
  /** The hints of the cascode mirror with one transistor drawn upside down, and its body on `body` or on its source. */
  const hintsWith = (name: string, body?: string): (string | undefined)[] => {
    const file = structuredClone(LIBRARY.get(path)!);
    const transistors = file.transistors!.map((t) =>
      t.name === name
        ? { ...t, d: t.s, s: t.d, b: body ?? t.d, bidirectional: true, region: 'none' as const }
        : t,
    );
    const lines = linesOfFile({ ...file, transistors }, designOf(path));
    const { result } = runCondition(lines, devices.n, TYPICAL, deviceOf);
    return findingsOf(result!.verdict!, result!.items).map((f) =>
      plain(f.text.fix && lineText(f.text.fix)),
    );
  };

  it.each(['out', 'out_casc'])('can have the body of %s on another node', (name) => {
    expect(hintsWith(name)).toEqual([
      `Connect the body of ${name} to another node, or load a table that goes below V_SB = 0 V.`,
    ]);
    expect(hintsWith(name, 'gnd')).toEqual([]);
  });
});
