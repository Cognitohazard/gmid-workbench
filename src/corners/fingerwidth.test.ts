// The width of one finger of a transistor. It selects the table, so each transistor of a sheet reads the
// tables of its own finger width, and no table is read in place of one of another width.

import { describe, expect, it } from 'vitest';
import { conditionKeyOf, sameCondition } from '../condition';
import { headerOf } from '../lookup';
import { generateDemoDevice, scaleQuantities } from '../demo';
import { sizeDevice } from '../device';
import { validateDeviceConditions } from '../qa';
import { sliceGrid } from '../read';
import { tablesAsked } from '../sheet/devices';
import { conditionIssueText } from './describe';
import { fingersAsked, lacksFinger } from './fingers';
import { lineText, verdictText } from '../sheet/describe';
import { ota, sizesOf } from '../sheet/file/circuits.fixtures';
import { sheet as librarySheet } from '../sheet/library.fixtures';
import { withFingers } from '../sheet/fingers';
import { sizedNetlist, spiceText } from '../sheet/spice';
import { readSheet, type FileSheet, type FileTransistor } from '../sheet/file';
import type { AnyTable, DeviceTable } from '../types';
import {
  aggregateConditionRuns,
  fingersOf,
  groupDevices,
  runConditions,
  tableAt,
  tablesRead,
  type ConditionRun,
  type DeviceLookup,
} from './index';

const KEYS = ['tt', 'ff', 'ss'].flatMap((corner) =>
  [-40, 27, 125].map((temp) => ({ corner, temp })),
);
const TT = { corner: 'tt', temp: 27 };

const demo = generateDemoDevice({
  W: 10e-6,
  lengths: [5e-7, 1e-6],
  vgs: { min: 0, max: 1.2, step: 0.05 },
  vds: { min: 0, max: 1.8, step: 0.3 },
  vsb: { min: 0, max: 0.9, step: 0.3 },
});
const SPEED: Readonly<Record<string, number>> = { tt: 1, ff: 1.1, ss: 0.9 };

/** The tables of a transistor with one finger of `width` [µm] at some conditions. A wide finger carries
 *  more current for each micrometre, and it has another gm/ID at one gate voltage. */
const tablesOf = (type: 'n' | 'p', width: number, keys = KEYS): DeviceTable[] =>
  keys.map(({ corner, temp }) => {
    const [id, gm] = [1 + 0.02 * width, 1 + 0.03 * width];
    const by = SPEED[corner] * (300 / (273 + temp)) * (type === 'p' ? 0.4 : 1) * (width / 10);
    const scaled = scaleQuantities(demo, {
      id: id * by,
      gm: gm * by,
      gds: id * by,
      cgg: width / 10,
    });
    return {
      ...scaled,
      id: { device: type === 'n' ? 'nch' : 'pch', corner, temp },
      meta: { ...demo.meta, W: width * 1e-6, polarity: { device: type, signedInput: false } },
    };
  });

/** The devices of some loaded tables, found by their channel type. The sheet is on `nch`. */
function bench(tables: readonly AnyTable[]) {
  const devices = groupDevices(tables);
  const deviceOf: DeviceLookup = Object.assign(
    (name: string) => devices.find((d) => d.device === name),
    {
      byPolarity: (p: 'n' | 'p') =>
        devices.filter((d) => d.conditions[0].meta.polarity?.device === p).map((d) => d.device),
    },
  );
  return { own: devices.find((d) => d.device === 'nch')!, deviceOf };
}

/** The transistor lines of a sheet file that the tool reads whole. */
function linesOf(file: FileSheet) {
  const read = readSheet(file);
  expect(read.findings).toEqual([]);
  expect(read.notYet).toEqual([]);
  return read.lines!;
}

/** A run of a sheet file on some loaded tables. */
function run(file: FileSheet, tables: readonly AnyTable[], keys = [TT]): ConditionRun[] {
  const { own, deviceOf } = bench(tables);
  return runConditions(linesOf(file), own, keys, deviceOf, TT);
}

/** The transistors of the OTA with more keys for some of them. */
const with_ = (over: Readonly<Record<string, object>>, sheet: object = {}): FileSheet =>
  ota({
    ...sheet,
    transistors: (ota().transistors as FileTransistor[]).map((t) => ({ ...t, ...over[t.name] })),
  });

const PMOS = tablesOf('p', 1);
const [NARROW, WIDE] = [tablesOf('n', 1), tablesOf('n', 4)];

const sizes = ({ result }: ConditionRun) => sizesOf(result!);
/** What each transistor of a run gives, without what names its table. */
const pointOf = (r: ConditionRun, name: string) => {
  const { W, L, id, vgs } = sizes(r).get(name)!;
  return { W, L, id, vgs };
};
/** A text with an ordinary space before each unit. */
const plain = (text: string): string => text.replaceAll('\u00a0', ' ');
/** What a reader is told of a condition that was not run. */
const said = (r: ConditionRun): string[] =>
  r.state === 'evaluated'
    ? []
    : r.issues.flatMap((i) => conditionIssueText(i, r.key).lines.map((l) => plain(lineText(l))));

/** A sheet with 4 µm fingers in the pair, and 1 µm for the rest. */
const twoWidths = with_({ M1: { Wf: 4e-6 }, M2: { Wf: 'M1.Wf' } }, { Wf: 1e-6 });
const near = (a: number, b: number): void => expect(Math.abs(a / b - 1)).toBeLessThan(1e-6);

describe('a design with transistors of two finger widths', () => {
  const [both] = run(twoWidths, [...NARROW, ...WIDE, ...PMOS]);

  it('sizes the pair as with only the tables of its finger width', () => {
    const [wide] = run(ota(), [...WIDE, ...PMOS]);
    const [narrow] = run(ota(), [...NARROW, ...PMOS]);
    for (const name of ['M1', 'M2', 'M3', 'M4']) {
      const at = pointOf(both, name);
      for (const [k, v] of Object.entries(pointOf(wide, name))) near(at[k as keyof typeof at]!, v!);
    }
    expect(pointOf(both, 'M1').W).not.toBeCloseTo(pointOf(narrow, 'M1').W!, 8);
  });

  it('sizes the tail on the table of the other finger width', () => {
    const { W, L, id, bias } = sizes(both).get('M5')!;
    const table = NARROW.find((t) => sameCondition(conditionKeyOf(t.id), TT))!;
    const at = { ...table, grid: sliceGrid(table.grid, { vds: bias!.vds!, vsb: 0 }) };
    near(W!, sizeDevice({ table: at, L: L!, id, gm_id: 12 }).W);
  });

  it('has a netlist with fingers of both widths, equally wide where transistors match', () => {
    // A tail current at which each transistor of the pair is several fingers wide.
    const [param] = ota().params as { value: number }[];
    const file = { ...twoWidths, params: [{ ...param, value: 2e-4 }] } as FileSheet;
    const [wider] = run(file, [...NARROW, ...WIDE, ...PMOS]);
    const net = sizedNetlist(linesOf(file), wider.result!);
    const text = spiceText(net, { table: (d) => (d.polarity === 'n' ? 'nch' : 'pch') });
    expect(text.replace(/\n\* +/g, ' ')).toContain(
      'tables: nch with 4 um fingers (M1, M2); pch (M3, M4); nch with 1 um fingers (M5)',
    );
    const drawn = new Map(
      [...text.matchAll(/^M(M\d) .* W=([\d.]+)u .* m=(\d+)$/gm)].map(([, name, W, m]) => [
        name,
        { each: Number(W), m: Number(m) },
      ]),
    );
    expect(drawn.get('M1')).toEqual(drawn.get('M2'));
    for (const [name, finger] of [
      ['M1', 4],
      ['M5', 1],
    ] as const) {
      const { each, m } = drawn.get(name)!;
      expect(Math.abs(each / finger - 1), name).toBeLessThan(0.2);
      expect(m, name).toBeGreaterThan(1);
      expect(each * m).toBeCloseTo(sizes(wider).get(name)!.W! * 1e6, 3);
    }
  });

  it('is the same for any order of the loaded tables', () => {
    const tables = [...NARROW, ...WIDE, ...PMOS];
    const [first, ...others] = [tables, [...tables].reverse(), [...PMOS, ...WIDE, ...NARROW]].map(
      (order) =>
        run(twoWidths, order, KEYS.slice(0, 3)).map((r) => ({
          key: r.key,
          verdict: r.result?.verdict,
          values: r.result?.values,
          sizes: [...sizes(r)],
        })),
    );
    for (const other of others) expect(other).toEqual(first);
  });

  it('is checked at every condition on the tables of each finger width', () => {
    const runs = run(twoWidths, [...NARROW, ...WIDE, ...PMOS], KEYS);
    expect(runs.map((r) => r.state)).toEqual(KEYS.map(() => 'evaluated'));
    const alone = run(ota(), [...WIDE, ...PMOS], KEYS);
    for (const [i, r] of runs.entries()) near(pointOf(r, 'M1').vgs!, pointOf(alone[i], 'M1').vgs!);
  });

  it('keeps the finger width of a matched transistor where the sizes are held', () => {
    // M2 states no finger width. It has that of M1, because its width reads that of M1.
    const tables = [...NARROW, ...WIDE, ...PMOS];
    const matched = run(with_({ M1: { Wf: 4e-6 } }, { Wf: 1e-6 }), tables, KEYS);
    const stated = run(twoWidths, tables, KEYS);
    for (const [i, { result }] of matched.entries()) {
      expect(result?.values).toEqual(stated[i].result?.values);
      expect(result?.verdict).toEqual(stated[i].result?.verdict);
    }
  });

  it('is not calculated at a condition that lacks the tables of one finger width', () => {
    const atSlow = (t: DeviceTable): boolean => conditionKeyOf(t.id).corner === 'ss';
    const runs = run(twoWidths, [...NARROW, ...WIDE.filter((t) => !atSlow(t)), ...PMOS], KEYS);
    for (const r of runs)
      expect(r.state).toBe(r.key.corner === 'ss' ? 'not-evaluated' : 'evaluated');
    expect(aggregateConditionRuns(runs).verdict?.verdict).toBe('undetermined');
    expect(said(runs.find((r) => r.key.corner === 'ss')!)).toEqual([
      'The device nch · 4 µm finger has no table at ss · −40 °C, so the engine did not run this condition.',
      'Transistors M1 and M2 are sized on nch · 4 µm finger.',
      'Load a table of nch · 4 µm finger at ss · −40 °C.',
    ]);
  });
});

describe('which table a transistor reads', () => {
  const ONE = [...NARROW, ...PMOS];
  const SEVERAL = [...NARROW, ...WIDE, ...PMOS];
  const pair = (Wf: number) => with_({ M1: { Wf }, M2: { Wf } });
  const rows: [string, FileSheet, readonly DeviceTable[], string | undefined][] = [
    ['one is loaded and none is stated', ota(), ONE, undefined],
    ['one is loaded and it is stated', with_({}, { Wf: 1e-6 }), ONE, undefined],
    [
      'one is loaded and another one is stated',
      pair(2e-6),
      ONE,
      'M1 and M2 have a finger width of 2 µm, and nch has tables for 1 µm.',
    ],
    [
      'several are loaded and none is stated',
      ota(),
      SEVERAL,
      'The sheet has no finger width, and nch has tables for 1 µm and 4 µm.',
    ],
    ['several are loaded and one of them is stated', with_({}, { Wf: 1e-6 }), SEVERAL, undefined],
    [
      'several are loaded and another one is stated',
      with_({ M5: { Wf: 2e-6 } }, { Wf: 1e-6 }),
      SEVERAL,
      'M5 has a finger width of 2 µm, and nch has tables for 1 µm and 4 µm.',
    ],
  ];
  it.each(rows)('%s', (_, file, tables, sentence) => {
    for (const keys of [[TT], KEYS]) {
      const runs = run(file, tables, keys);
      expect(runs).toHaveLength(keys.length);
      // Where the design is not sized at its own condition, there is none to check at another one.
      const at = runs.find((r) => sameCondition(r.key, TT))!;
      expect(at.state).toBe(sentence === undefined ? 'evaluated' : 'not-evaluated');
      if (sentence === undefined) {
        const [plain] = run(ota(), ONE);
        for (const name of ['M1', 'M5']) expect(pointOf(at, name)).toEqual(pointOf(plain, name));
      } else {
        expect(said(at)[0]).toBe(sentence);
        expect(aggregateConditionRuns(runs).verdict?.verdict).toBe('undetermined');
      }
    }
  });

  it('asks once for a finger width that nothing states, or that names a choice without a value', () => {
    const params = [...ota().params!, { name: 'Wf_n', owner: 'choice', unit: 'm' }];
    for (const file of [ota(), with_({}, { Wf: 'Wf_n', params })]) {
      const [r] = run(file, SEVERAL);
      expect(said(r).filter((line) => line.includes('the other widths'))).toEqual([
        'Type the finger width of the sheet or of each transistor, or remove the tables of the other widths.',
      ]);
      const [verdict] = verdictText(r.result!.verdict!).map((l) => plain(lineText(l)));
      expect(verdict).toMatch(/because transistors? .* no finger width/);
    }
  });

  it('gives no size where the finger width reads a name that is declared twice', () => {
    const wx = (value: number) => ({ name: 'Wx', owner: 'choice', value, unit: 'm' });
    for (const [first, second] of [
      [1e-6, 4e-6],
      [4e-6, 1e-6],
    ]) {
      const params = [...ota().params!, wx(first), wx(second)];
      const [r] = run(with_({ M1: { Wf: 'Wx' } }, { Wf: 1e-6, params }), SEVERAL);
      expect(said(r)[0]).toBe(
        'M1 and M2 have no finger width, and nch has tables for 1 µm and 4 µm.',
      );
      expect([...sizes(r)].filter(([, { W }]) => Number.isFinite(W))).toEqual([]);
      const { verdict } = r.result!;
      expect(verdict!.verdict).toBe('undetermined');
    }
  });

  it('names no other tables where the open finger width has those of one', () => {
    const params = [...ota().params!, { name: 'Wf_n', owner: 'choice', unit: 'm' }];
    const [r] = run(with_({}, { Wf: 'Wf_n', params }), ONE);
    expect(said(r)).toContain('Type the finger width of the sheet or of each transistor.');
    expect(said(r).join(' ')).not.toContain('the other widths');
  });

  it('asks for the tables that the transistors read, each once', () => {
    expect(tablesAsked(withFingers(readSheet(twoWidths).lines!))).toEqual([
      { finger: 1e-6, transistors: [], isRead: true },
      { finger: 4e-6, transistors: ['M1', 'M2'], isRead: true },
    ]);
  });
});

describe('the tables that a calculation reads', () => {
  const tables = [...NARROW, ...WIDE, ...tablesOf('n', 2), ...PMOS, ...tablesOf('p', 2)];
  const { own, deviceOf } = bench(tables);
  const read = (file: FileSheet, keys = KEYS, sweep?: string) =>
    tablesRead(linesOf(file), own, keys, deviceOf, { sweep });

  it('are those of the finger widths in the sheet, and it needs the values of no other one', () => {
    const asked = new Set(read(twoWidths));
    expect(asked).toEqual(new Set([...NARROW, ...WIDE, ...PMOS]));
    const lean = tables.map((t) => (asked.has(t) ? t : headerOf(t)));
    expect(run(twoWidths, lean, KEYS)).toEqual(run(twoWidths, tables, KEYS));
    expect(read(twoWidths, [TT])).toHaveLength(3);
  });

  it('are those of every finger width for a sweep of it', () => {
    const swept = with_(
      { M1: { Wf: 'Wf_n' }, M2: { Wf: 'Wf_n' } },
      {
        Wf: 1e-6,
        params: [...ota().params!, { name: 'Wf_n', owner: 'choice', value: 4e-6, unit: 'm' }],
      },
    );
    expect(read(swept, [TT])).toHaveLength(3);
    expect(read(swept, [TT], 'I_tail')).toHaveLength(3);
    expect(read(swept, [TT], 'Wf_n')).toHaveLength(5);
  });
});

describe('the tables of a device with several finger widths', () => {
  const [nch] = groupDevices([...NARROW, ...WIDE]);

  it('are one device with one nominal condition', () => {
    expect(nch.conditions).toHaveLength(18);
    expect(nch.keys).toHaveLength(9);
    expect(nch.duplicates).toEqual([]);
    expect(nch.nominal).toEqual(conditionKeyOf(NARROW[1].id));
    expect(fingersOf(nch)).toEqual([1e-6, 4e-6]);
    expect(validateDeviceConditions(nch)).toEqual([]);
  });

  it('give no table where the finger width is not stated, or not loaded', () => {
    expect(tableAt(nch, TT, 4e-6)).toBe(WIDE[1]);
    // The width in a header and a typed one can differ in the last digits.
    expect(tableAt(nch, TT, 4.0001e-6)).toBe(WIDE[1]);
    expect(tableAt(nch, TT, undefined)).toBeUndefined();
    expect(tableAt(nch, TT, 2e-6)).toBeUndefined();
  });

  it('are duplicates only within one finger width', () => {
    const [twice] = groupDevices([...NARROW, ...WIDE, WIDE[1]]);
    expect(twice.duplicates).toEqual([conditionKeyOf(WIDE[1].id)]);
    expect(tableAt(twice, TT, 1e-6)).toBe(NARROW[1]);
    expect(tableAt(twice, TT, 4e-6)).toBeUndefined();
    const [warning, ...others] = validateDeviceConditions(twice).map((w) => plain(w.message));
    expect(warning).toContain('2 loaded tables claim "nch · 4 µm finger" at tt');
    expect(others).toEqual([]);
  });

  it('can sweep different axes in two finger widths, and not within one', () => {
    const flat = WIDE.map((t) => ({ ...t, grid: sliceGrid(t.grid, { vsb: 0 }) }));
    expect(validateDeviceConditions(groupDevices([...NARROW, ...flat])[0])).toEqual([]);
    const mixed = groupDevices([...NARROW, ...WIDE.slice(1), flat[0]])[0];
    expect(validateDeviceConditions(mixed).map((w) => w.rule)).toContain('device-axes');
  });

  it('take the width of one finger from the header where a transistor has several', () => {
    const several = WIDE.map((t) => ({
      ...t,
      meta: { ...t.meta, W: 8e-6, extra: { finger_width: 4e-6 } },
    }));
    expect(fingersOf(groupDevices([...NARROW, ...several])[0])).toEqual([1e-6, 4e-6]);
  });
});

describe('what a run says of the fingers', () => {
  const tables = [...NARROW, ...WIDE, ...PMOS, ...tablesOf('p', 2)];
  const warned = (over: Readonly<Record<string, object>>): string[] =>
    run(with_(over, { Wf: 1e-6 }), tables)[0]
      .result!.warnings.filter((w) => w.message.includes('drawn to match'))
      .map((w) => plain(w.message));
  const text = (a: string, b: string, widths: string): string =>
    `${a} and ${b} are drawn to match, and their finger widths are ${widths}. So the ratio of their ` +
    'currents is not the ratio of their widths. Give both the same finger width.';

  it('warns of a mirror and of a pair with two finger widths', () => {
    expect(warned({ M4: { Wf: 2e-6 } })).toEqual([text('M3', 'M4', '1 µm and 2 µm')]);
    expect(warned({ M1: { Wf: 4e-6 }, M2: { Wf: 1e-6 } })).toEqual([
      text('M1', 'M2', '4 µm and 1 µm'),
    ]);
    // A transistor that takes its width from another one has the finger width of that one.
    expect(warned({ M1: { Wf: 4e-6 } })).toEqual([]);
  });

  it('warns of each pair of a double-balanced mixer with two finger widths', () => {
    const own = { type: 'n', b: 'gnd', L: 'L', gm_id: 12 } as const;
    const like = (name: string) => ({ type: 'n', b: 'gnd', L: 'L', W: `${name}.W` }) as const;
    const mixer: FileSheet = {
      formatVersion: 3,
      title: 'mixer',
      Wf: 1e-6,
      params: [
        { name: 'L', owner: 'choice', value: 1e-6, unit: 'm' },
        { name: 'vdd', owner: 'spec', value: 1.8, unit: 'V' },
      ],
      imposed: { vdd: 'vdd', lop: 1.2, lon: 1.2, rfp: 0.8, rfn: 0.8 },
      transistors: [
        { name: 'M1', d: 'a', g: 'rfp', s: 't', ...own },
        { name: 'M2', d: 'b', g: 'rfn', s: 't', ...like('M1') },
        { name: 'M3', d: 'ifp', g: 'lop', s: 'a', ...own },
        { name: 'M4', d: 'ifn', g: 'lon', s: 'a', ...like('M3') },
        { name: 'M5', d: 'ifp', g: 'lon', s: 'b', ...like('M3') },
        { name: 'M6', d: 'ifn', g: 'lop', s: 'b', ...like('M3'), Wf: 4e-6 },
      ],
      elements: [
        { name: 'IT', kind: 'I', between: ['t', 'gnd'], value: 1e-4 },
        { name: 'R1', kind: 'R', between: ['vdd', 'ifp'], value: 5e3 },
        { name: 'R2', kind: 'R', between: ['vdd', 'ifn'], value: 5e3 },
      ],
    };
    const said = run(mixer, tables)[0].result!.warnings.map((w) => plain(w.message));
    expect(said.filter((m) => m.includes('drawn to match'))).toEqual([
      text('M3', 'M6', '1 µm and 4 µm'),
      text('M5', 'M6', '1 µm and 4 µm'),
    ]);
  });

  it('does not warn of two stages of an amplifier that only have loads of one value', () => {
    const own = { type: 'n', s: 'gnd', b: 'gnd', L: 'L', gm_id: 12 } as const;
    const stages = (tail: object): FileSheet => ({
      formatVersion: 3,
      title: 'two stages',
      Wf: 1e-6,
      params: [
        { name: 'L', owner: 'choice', value: 1e-6, unit: 'm' },
        { name: 'vdd', owner: 'spec', value: 1.8, unit: 'V' },
      ],
      imposed: { vdd: 'vdd', x: 0.9, y: 0.9 },
      transistors: [
        { name: 'M1', d: 'x', g: 'a', ...own, ...tail },
        { name: 'M2', d: 'y', g: 'b', ...own, ...tail, Wf: 4e-6 },
      ],
      elements: [
        { name: 'R1', kind: 'R', between: ['vdd', 'x'], value: 5e3 },
        { name: 'R2', kind: 'R', between: ['vdd', 'y'], value: 5e3 },
      ],
    });
    const said = (file: FileSheet): string[] =>
      run(file, tables)[0]
        .result!.warnings.filter((w) => w.message.includes('drawn to match'))
        .map((w) => plain(w.message));
    expect(said(stages({}))).toEqual([]);
    expect(said(stages({ s: 't' }))).toEqual([text('M1', 'M2', '1 µm and 4 µm')]);
  });

  it('warns of a transistor that is narrower than one finger', () => {
    const narrow = run(twoWidths, tables).map((r) =>
      r.result!.warnings.flatMap((w) => (w.message.includes('narrower') ? [plain(w.message)] : [])),
    );
    // Said of the sized design, and not again where it is checked.
    expect(narrow).toEqual([
      [
        'M1 and M2 are narrower than one finger of the table nch, 4 µm. The table describes ' +
          'wider transistors. Give them a narrower finger, or load a table for one.',
      ],
    ]);
  });

  it('names three narrow transistors at most', () => {
    const doc = librarySheet('otas/five-transistor-ota.json');
    const { own, deviceOf } = bench([...tablesOf('n', 40), ...tablesOf('p', 40)]);
    const [r] = runConditions(doc, own, [TT], deviceOf, TT);
    const narrow = r
      .result!.warnings.map((w) => plain(w.message))
      .filter((m) => /narrower/.test(m));
    expect(narrow).toEqual([
      'bias.ref, tail, in and 1 more are narrower than one finger of the table nch, 40 µm. The table ' +
        'describes wider transistors. Give them a narrower finger, or load a table for one.',
      'ldr and ld are narrower than one finger of the table pch, 40 µm. The table describes wider ' +
        'transistors. Give them a narrower finger, or load a table for one.',
    ]);
  });
});

describe('the finger width that each transistor asks for', () => {
  const asked = (file: FileSheet, tables: readonly AnyTable[]) => {
    const { own, deviceOf } = bench(tables);
    return new Map(fingersAsked(linesOf(file), own, deviceOf).map((a) => [a.transistor, a]));
  };
  const tables = [...NARROW, ...WIDE, ...PMOS];

  it('has what states it, and the widths that are loaded for its device', () => {
    const all = asked(with_({ M1: { Wf: 4e-6 } }, { Wf: 1e-6 }), tables);
    const [n, p] = [
      { device: 'nch', type: 'n', loaded: [1e-6, 4e-6] },
      { device: 'pch', type: 'p', loaded: [1e-6] },
    ];
    expect([...all.values()]).toEqual([
      { transistor: 'M1', ...n, finger: 4e-6, by: 'M1' },
      { transistor: 'M2', ...n, finger: 4e-6, by: 'M1' },
      { transistor: 'M3', ...p, finger: 1e-6, by: '' },
      { transistor: 'M4', ...p, finger: 1e-6, by: '' },
      { transistor: 'M5', ...n, finger: 1e-6, by: '' },
    ]);
    expect(asked(ota(), tables).get('M5')).toEqual({ transistor: 'M5', ...n });
  });

  it('leaves out a transistor whose device is not loaded', () => {
    expect([...asked(ota(), NARROW).keys()]).toEqual(['M1', 'M2', 'M5']);
  });

  it('gives a transistor no table where none is of its finger width, or where several are left', () => {
    const without = (file: FileSheet, loaded: readonly AnyTable[]): string[] =>
      [...asked(file, loaded).values()].filter(lacksFinger).map((a) => a.transistor);
    expect(without(ota(), tables)).toEqual(['M1', 'M2', 'M5']);
    expect(without(ota(), [...NARROW, ...PMOS])).toEqual([]);
    expect(without(with_({}, { Wf: 1.0005e-6 }), tables)).toEqual([]);
    expect(without(with_({}, { Wf: 4e-6 }), tables)).toEqual(['M3', 'M4']);
    const params = [...ota().params!, { name: 'Wf_n', owner: 'choice', unit: 'm' }];
    expect(without(with_({ M5: { Wf: 'Wf_n' } }, { params }), [...NARROW, ...PMOS])).toEqual([
      'M5',
    ]);
  });
});
