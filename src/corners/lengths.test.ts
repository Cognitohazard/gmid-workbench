// The lengths of a sheet that its tables don't store: where each is written, which transistors read it
// between two stored lengths and at which conditions, and the nearest lengths that all their tables store.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../demo';
import { table } from '../sheet/library.fixtures';
import { ota } from '../sheet/file/circuits.fixtures';
import { readSheet, type FileSheet } from '../sheet/file';
import type { DeviceTable } from '../types';
import { runSheet } from '../sheet';
import { groupDevices, runCondition, runConditions, type DeviceLookup } from './index';
import { storedAround } from '../sheet/lengths';
import { lengthsBetween } from './lengths';

const TT = { corner: 'tt', temp: 27 };
const SS = { corner: 'ss', temp: -40 };
const NM = 1e-9;
const sweeps = {
  vgs: { min: 0, max: 1.2, step: 0.1 },
  vds: { min: 0, max: 1.8, step: 0.6 },
  vsb: { min: 0, max: 0.9, step: 0.9 },
};

/** A table of a transistor that stores some lengths, in nm. */
const stores = (device: string, type: 'n' | 'p', lengths: number[], key = TT): DeviceTable => {
  const made = generateDemoDevice({ ...sweeps, lengths: lengths.map((l) => l * NM) });
  return {
    ...made,
    id: { device, ...key },
    meta: { ...made.meta, polarity: { device: type, signedInput: false } },
  };
};

const N = stores('nch', 'n', [180, 500, 1000, 2000]);
const P = stores('pch', 'p', [180, 400, 1000, 2000]);

/** The devices of some tables. A sheet is on `nch`. */
function devicesOf(tables: readonly DeviceTable[]) {
  const devices = groupDevices([...tables]);
  const deviceOf: DeviceLookup = Object.assign(
    (name: string) => devices.find((d) => d.device === name),
    {
      byPolarity: (p: 'n' | 'p') =>
        devices.filter((d) => d.conditions[0].meta.polarity?.device === p).map((d) => d.device),
    },
  );
  return { own: devices.find((d) => d.device === 'nch')!, deviceOf };
}

/** What the tool says about the lengths of a sheet on some tables. */
function about(file: FileSheet, tables = [N, P], keys = [TT], result?: object) {
  const { own, deviceOf } = devicesOf(tables);
  const { lines } = readSheet(file);
  return lengthsBetween(lines!, own, keys, deviceOf, { result });
}

/** The OTA with these lengths of M1 to M5. The others are stored by both tables. */
const withLengths = (
  lengths: Record<string, unknown>,
  over: Partial<FileSheet> = {},
): FileSheet => {
  const file = ota({ ...over });
  const transistors = file.transistors!.map((t) => ({ ...t, L: lengths[t.name] ?? 1e-6 }));
  return { ...file, transistors } as FileSheet;
};

/** An entry in short: `M1.L 300 (180 to 500): M1, M2`. */
const short = (all: ReturnType<typeof about>): string[] =>
  all.map(({ path, param, length, isTyped, below, above, reads }) => {
    const nm = (l?: number) => (l === undefined ? '-' : String(Number((l / NM).toPrecision(6))));
    const who = reads.map(({ device, missingAt }) => (missingAt.length ? device : `(${device})`));
    const place = [...path, param].join('/');
    return `${place} ${nm(length)}${isTyped ? '' : '*'} ${nm(below)}..${nm(above)}: ${who.join(' ')}`;
  });

describe('lengthsBetween', () => {
  it('names a typed length between two stored ones, and leaves out a stored one', () => {
    expect(short(about(withLengths({ M1: 3e-7, M2: '500n' })))).toEqual(['M1.L 300 180..500: M1']);
  });

  it('leaves out a length outside the table', () => {
    expect(about(withLengths({ M1: 1e-7, M2: 3e-6 }))).toEqual([]);
  });

  it('has one entry for a length that other transistors take', () => {
    const file = withLengths({ M1: '300n', M2: 'M5.L', M3: 'M1.L', M4: 'M3.L', M5: 'M1.L' });
    expect(short(about(file))).toEqual(['M1.L 300 180..1000: M1 M2 M3 M4 M5']);
  });

  it('has one entry for a choice that several transistors read, also through a block', () => {
    const inner = {
      ...{ formatVersion: 3, title: 'two', ports: ['d', 's'] },
      params: [{ name: 'L_b', owner: 'choice', value: 5e-7, unit: 'm' }],
      transistors: ['M1', 'M2'].map((name) => ({
        ...{ name, type: 'n', d: 'd', g: 'd', s: 's', b: 's', gm_id: 12 },
        L: name === 'M1' ? 'L_b' : 7e-7,
      })),
    };
    const placed = (params?: object) =>
      withLengths({ M1: 'L_x' }, {
        params: [
          { name: 'I_tail', owner: 'choice', value: 2e-5, unit: 'A' },
          { name: 'L_x', owner: 'choice', value: 3e-7, unit: 'm' },
        ],
        blocks: [{ name: 'X1', ref: 'two', ports: { d: 'x', s: 'gnd' }, params }],
        sheets: [{ name: 'two', sheet: inner }],
      } as unknown as Partial<FileSheet>);
    const held = 'X1/M2.L 700 500..1000: X1.M2';
    expect(short(about(placed({ L_b: 'L_x' })))).toEqual(['L_x 300 180..500: X1.M1 M1', held]);
    expect(short(about(placed({ L_b: '600n' })))).toEqual([
      'X1.L_b 600 500..1000: X1.M1',
      held,
      'L_x 300 180..500: M1',
    ]);
    expect(short(about(placed()))).toEqual([held, 'L_x 300 180..500: M1']);
  });

  it('gives the nearest lengths that every table stores', () => {
    const file = withLengths({ M1: '500n', M3: 'M1.L' });
    expect(short(about(file))).toEqual(['M1.L 500 180..1000: (M1) M3']);
    const noneBelow = [N, stores('pch', 'p', [400, 1000])];
    expect(short(about(file, noneBelow))).toEqual(['M1.L 500 -..1000: (M1) M3']);
    const none = [N, stores('pch', 'p', [450, 700])];
    expect(short(about(file, none))).toEqual(['M1.L 500 -..-: (M1) M3']);
  });

  it('names the conditions whose table does not store the length', () => {
    const tables = [
      N,
      P,
      stores('nch', 'n', [180, 1000, 2000], SS),
      stores('pch', 'p', [180, 1000], SS),
    ];
    const file = withLengths({ M1: 5e-7 });
    expect(about(file, tables)).toEqual([]);
    expect(about(file, tables, [TT, SS])).toEqual([
      {
        ...{ path: [], param: 'M1.L', length: 5e-7, isTyped: true },
        ...{ below: 180 * NM, above: 1000 * NM },
        reads: [{ device: 'M1', missingAt: [SS] }],
      },
    ]);
  });

  it('knows the length that an expression gives from the result', () => {
    const file = withLengths({ M1: '300n', M5: '1.5*M1.L', M2: 'M5.L' });
    const typed = 'M1.L 300 180..500: M1';
    expect(short(about(file))).toEqual([typed]);
    const [device] = groupDevices([table]);
    const { result } = runCondition(readSheet(file).lines!, device, TT, () => undefined);
    expect(result!.blocks!.find(({ name }) => name === 'M5')!.sizing!.L).toBeCloseTo(4.5e-7, 15);
    expect(short(about(file, undefined, undefined, result))).toEqual([
      typed,
      'M5.L 450* 180..500: M2 M5',
    ]);
  });

  it('has one entry for an equation that several transistors read', () => {
    const file = withLengths({ M1: '300n', M3: 'L_m', M4: 'L_m' }, {
      equations: [{ name: 'L_m', expr: '1.5*M1.L' }],
    } as Partial<FileSheet>);
    const result = { blocks: [{ name: 'M3', sizing: { L: 4.5e-7 } }] };
    expect(short(about(file, undefined, undefined, result))).toEqual([
      'M1.L 300 180..500: M1',
      'L_m 450* 400..1000: M3 M4',
    ]);
  });

  it('takes a length that the tool finds from the result, and none where nothing gives one', () => {
    const file = (value: unknown) =>
      withLengths({ M1: 'L_x', M2: 'M1.L' }, {
        params: [
          { name: 'I_tail', owner: 'choice', value: 2e-5, unit: 'A' },
          { name: 'L_x', owner: 'choice', value, unit: 'm', range: [3e-7, 1e-6] },
        ],
      } as unknown as Partial<FileSheet>);
    const result = { blocks: [{ name: 'M1', sizing: { L: 4.74e-7 } }] };
    expect(about(file('find'))).toEqual([]);
    expect(short(about(file('find'), undefined, undefined, result))).toEqual([
      'L_x 474* 180..500: M1 M2',
    ]);
    expect(about(file(null), undefined, undefined, result)).toEqual([]);
    expect(about(withLengths({ M1: 'M2.L', M2: 'M1.L' }))).toEqual([]);
  });

  it('says nothing about a transistor without a table', () => {
    expect(short(about(withLengths({ M1: 3e-7, M3: 3e-7 }), [N]))).toEqual([
      'M1.L 300 180..500: M1',
    ]);
  });
});

describe('the note of a finished run', () => {
  type Run = Pick<ReturnType<typeof runSheet>, 'warnings'>;
  const notesIn = ({ warnings }: Run): string[] =>
    warnings.flatMap((w) =>
      w.rule === 'sheet-length-between'
        ? [`${w.location} ${w.severity}: ${w.message.replaceAll('\u00a0', ' ')}`]
        : [],
    );
  const byName = Object.assign((name: string) => [N, P].find((t) => t.id.device === name), {
    byPolarity: (p: 'n' | 'p') => [p === 'n' ? 'nch' : 'pch'],
  });
  const run = (file: FileSheet, trial = false) =>
    runSheet(readSheet(file).lines!, N, byName, { trial });

  it('gives each length between two stored ones, by the table of each transistor', () => {
    const file = withLengths({ M1: '300n', M2: 'M1.L', M3: '1.5*M1.L', M4: 'M3.L', M5: 5e-7 });
    expect(notesIn(run(file))).toEqual([
      'M1.L info: M1 and M2 have an L of 300 nm, between the stored 180 nm and 500 nm. Their values are estimated.',
      'M3.L info: M3 and M4 have an L of 450 nm, between the stored 400 nm and 1 µm. Their values are estimated.',
    ]);
    expect(notesIn(run(withLengths({ M1: 3e-7, M3: 'M1.L', M4: 'M1.L' })))).toEqual([
      'M1.L info: Transistor M1 has an L of 300 nm, between the stored 180 nm and 500 nm. ' +
        'M3 and M4 have an L of 300 nm, between the stored 180 nm and 400 nm. Their values are estimated.',
    ]);
  });

  it('gives none for a stored length, and none for a trial among many', () => {
    expect(notesIn(run(withLengths({})))).toEqual([]);
    expect(notesIn(run(withLengths({ M1: 5e-7 * (1 + 1e-9) })))).toEqual([]);
    expect(notesIn(run(withLengths({ M1: 3e-7 }), true))).toEqual([]);
  });

  it('gives a typed length also where the sheet has no design, and changes no verdict', () => {
    const file = withLengths(
      { M1: 3e-7 },
      { imposed: { vdd: 1.8, inp: 0.9, inn: null, vb: 'find' } },
    );
    const [open, trial] = [run(file), run(file, true)];
    expect(open.blocks!.find(({ name }) => name === 'M1')!.sizing?.ok).not.toBe(true);
    expect(notesIn(open)).toHaveLength(1);
    expect(open.verdict).toEqual(trial.verdict);
  });

  it('is about the tables of each condition', () => {
    const slow = [
      stores('nch', 'n', [180, 300, 1000, 2000], SS),
      stores('pch', 'p', [180, 1000, 2000], SS),
    ];
    const { own, deviceOf } = devicesOf([N, P, ...slow]);
    const { lines } = readSheet(withLengths({ M1: 3e-7, M2: 3e-7, M5: 5e-7 }));
    const [tt, ss] = runConditions(lines!, own, [TT, SS], deviceOf, TT);
    expect(notesIn(tt.result!).map((note) => note.split(' ')[0])).toEqual(['M1.L', 'M2.L']);
    expect(notesIn(ss.result!)).toEqual([
      'M5.L info: Transistor M5 has an L of 500 nm, between the stored 300 nm and 1 µm. Its values are estimated.',
    ]);
  });
});

describe('storedAround', () => {
  it('takes a length that differs in the last digit as stored', () => {
    const near = stores('nch', 'n', [180, 500 * (1 + 1e-13), 1000]);
    expect(storedAround([N, near], 5e-7)).toBeUndefined();
    expect(storedAround([N, near], 3e-7)).toEqual({ below: 180 * NM, above: 500 * NM });
  });
});
