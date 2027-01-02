// The sheets that the tests of the sheet file read: a complete OTA with five transistors, a two-stage
// OTA that is built from blocks and carries one of them, and an amplifier that can be calculated.

import { readFileSync } from 'node:fs';
import type { LinedSheet } from '../lines';
import {
  devicesIn,
  type TransistorReport,
  type TransistorSizing,
  type TreeReports,
} from '../types';
import type { FileDesign, FileParam, FileSheet } from './form';
import { filled, type Pair } from './pair';
import { readSheet } from './read';
import { split } from './split';

export { withSheets } from './library';

const textOf = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8');

export const EXAMPLES = {
  'five-transistor-ota': textOf('five-transistor-ota'),
  'two-stage-ota': textOf('two-stage-ota'),
} as const;

/** A copy of an example as data, which a test can change. */
export const example = (name: keyof typeof EXAMPLES): FileSheet =>
  JSON.parse(EXAMPLES[name]) as FileSheet;

/** A common-source stage with a current source as its load and an imposed output voltage. Each transistor
 *  states its length, its current and its gm/ID, so the tool finds the voltage of its gate. */
export const amplifier = (over: Partial<Record<keyof FileSheet, unknown>> = {}): FileSheet =>
  ({
    formatVersion: 3,
    title: 'common-source stage',
    params: [
      { name: 'VDD', owner: 'spec', value: 1.8, unit: 'V' },
      {
        name: 'V_out',
        owner: 'spec',
        value: 0.9,
        unit: 'V',
        operatingRange: { min: 0.7, max: 1.1 },
      },
      { name: 'I1', owner: 'choice', value: 2e-5, unit: 'A', range: { min: 2e-6, max: 1e-4 } },
      { name: 'gm_id_in', owner: 'choice', value: 12, unit: 'S/A', range: { min: 6, max: 18 } },
      { name: 'L_in', owner: 'choice', value: 5e-7, unit: 'm', range: { min: 1.8e-7, max: 2e-6 } },
    ],
    ports: ['vdd', 'in', 'vb', 'out'],
    imposed: { vdd: 'VDD', out: 'V_out', in: 'find', vb: 'find' },
    transistors: [
      {
        ...{ name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
        ...{ L: 'L_in', id: 'I1', gm_id: 'gm_id_in' },
      },
      {
        ...{ name: 'M2', type: 'p', d: 'out', g: 'vb', s: 'vdd', b: 'vdd' },
        ...{ L: 5e-7, id: 'I1', gm_id: 9 },
      },
    ],
    equations: [{ name: 'A0', expr: 'M1.gm/(M1.gds + M2.gds)', unit: 'V/V' }],
    checks: [{ id: 'gain', kind: 'critical', lhs: 'A0', op: '>=', rhs: 15 }],
    ...over,
  }) as FileSheet;

/** A mirror with the ratio of its widths typed beside its two currents. */
export const ratioMirror = (output: number, L = 2e-6): Pair => ({
  sheet: {
    formatVersion: 3,
    title: 'Mirror',
    imposed: { vdd: null, o: null },
    transistors: [
      { ...{ name: 'ref', type: 'n', d: 'g', g: 'g', s: 'gnd', b: 'gnd' }, region: 'none' },
      {
        ...{ name: 'out', type: 'n', d: 'o', g: 'g', s: 'gnd', b: 'gnd' },
        ...{ L: 'ref.L', W: 'K*ref.W', region: 'none' },
      },
    ],
    elements: [{ name: 'Iref', kind: 'I', between: ['vdd', 'g'] }],
    required: { 'out.id': null },
    params: [{ name: 'K', owner: 'choice', unit: '1' }],
  } as unknown as FileSheet,
  design: {
    formatVersion: 3,
    title: 'Mirror',
    sheet: 'Mirror',
    values: {
      ...{ 'V(vdd)': 1.8, 'V(o)': 0.9, 'ref.L': L, K: 2 },
      ...{ 'Iref.value': 1e-5, 'out.id': output },
    },
  },
});

/** What the calculation reads of a sheet file, with the numbers of a design where it has none itself. A key
 *  that is undefined is left out, as in the text of a file. A sheet that can't be calculated as it is written
 *  is a mistake of the test. */
export function linesOfFile(file: FileSheet, design?: FileDesign): LinedSheet {
  const copy = (held: object | undefined): unknown => held && JSON.parse(JSON.stringify(held));
  const { lines, findings, notYet, notInFile } = readSheet(copy(file), copy(design));
  const wrong = [
    ...[...findings, ...notYet].map((f) => `${f.location}: ${f.message}`),
    ...notInFile.map((f) => `${f.location}: The sheet of this block is not in the file.`),
  ];
  if (!lines || wrong.length) throw new Error(wrong.join('\n'));
  return lines;
}

/** A sheet with the numbers and the metadata of its design, as a file that comes without a design can have
 *  them. */
export const withTyped = (sheet: FileSheet, design: FileDesign): FileSheet => {
  const file = filled({ sheet, design });
  const { metadata } = design;
  return metadata ? { ...file, metadata: { ...file.metadata, ...metadata } } : file;
};

/** A sheet of one transistor M1 that has no nodes, so it states its voltages. */
export const oneTransistor = (states: object, over: Partial<FileSheet> = {}): FileSheet => ({
  formatVersion: 3,
  title: 'one transistor',
  transistors: [{ name: 'M1', type: 'n', ...states }],
  ...over,
});

/** One transistor with a typed r_out. At this V_DS, two transistors have it: one in saturation, and a smaller one in
 *  triode, which the goal prefers. `saturated` adds a requirement that only the first one meets. */
export const twoFit = (saturated?: 'saturated'): LinedSheet => {
  const atLeast = (id: string, lhs: string, rhs: number) =>
    ({ id, kind: 'critical', lhs, op: '>=', rhs }) as const;
  return linesOfFile({
    formatVersion: 3,
    title: 'one transistor',
    params: [
      { name: 'VD', owner: 'spec', value: 0.4, unit: 'V' },
      { name: 'I1', owner: 'choice', value: 2e-5, unit: 'A' },
    ],
    ports: ['d'],
    imposed: { d: 'VD', g: 'find' },
    transistors: [
      {
        ...{ name: 'M1', type: 'n', d: 'd', g: 'g', s: 'gnd', b: 'gnd', region: 'none' },
        ...{ L: 1.8e-7, id: 'I1', ro: 3e4 },
      },
    ],
    equations: [{ name: 'A', expr: 'M1.gm*M1.ro' }],
    checks: [
      atLeast('output', 'M1.ro', 2e4),
      ...(saturated ? [atLeast('room', 'M1.vds - M1.vdsat', 0.1)] : []),
    ],
  });
};

/** The lines of a sheet file with numbers, where a design names the table of some transistors, by address. */
export function linesOnTables(file: FileSheet, tables: Record<string, string>): LinedSheet {
  const { sheet, design } = split(file);
  return linesOfFile(sheet, { ...design, tables: { ...design.tables, ...tables } });
}

/** A value to find from `min` to `max`, as a sheet file writes it. */
export const sought = (name: string, min: number, max: number, unit?: string): FileParam => ({
  ...{ name, owner: 'choice', value: 'find' },
  range: { min, max },
  ...(unit ? { unit } : {}),
});
/** A sheet that only searches: the values to find, and the relations that set them. */
export const searching = (
  params: FileParam[],
  required: FileSheet['required'],
  over: Partial<FileSheet> = {},
): FileSheet => ({ formatVersion: 3, title: 'search', params, required, ...over });

/** What a run says of the transistor M1 of its sheet. */
export const m1Of = (res: TreeReports): TransistorReport => transistorAt(res, 'M1');

/** What a run says of a transistor, by its path, such as `M1` or `bias.M1`. */
export const transistorAt = (res: TreeReports, path: string): TransistorReport =>
  devicesIn(res, (t, device) => (device === path ? [t] : []))[0];

/** The main numbers of a transistor, and what they rest on. */
export type SizedPart = TransistorSizing &
  Readonly<Record<'W' | 'L' | 'Wf' | 'vgs' | 'id' | 'vds' | 'vsb', number>>;
const sizedPart = ({ sizing, values }: TransistorReport): SizedPart => {
  const { W, L, Wf, vgs, id, vds, vsb } = values;
  return { ...sizing!, W, L, Wf, vgs, id, vds, vsb };
};
/** Those of the transistor at a path, such as `tail` or `bias.ref`. */
export const sizedAt = (res: TreeReports, path: string): SizedPart =>
  sizedPart(transistorAt(res, path));
/** Those of each transistor for which a sizing was tried, by its path. */
export const sizesOf = (res: TreeReports): Map<string, SizedPart> =>
  new Map(devicesIn(res, (t, path) => (t.sizing ? [[path, sizedPart(t)] as const] : [])));

/** Numbers between 0 and 1 that are the same in each run. */
export function numbersFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Holder = Record<string | number, unknown>;

/** Every object and list in some data. */
const holders = (x: unknown, out: Holder[] = []): Holder[] => {
  if (typeof x === 'object' && x !== null) {
    out.push(x as Holder);
    for (const item of Object.values(x)) holders(item, out);
  }
  return out;
};
const VALUES = [
  null,
  '',
  -1,
  0,
  1e300,
  NaN,
  true,
  'a.b.c',
  'V(',
  '((',
  [],
  {},
  [[]],
  { name: 1 },
  '__proto__',
];
const KEYS = ['__proto__', 'constructor', 'toString', 'name', '0', '', 'V(x)', 'a__b'];

/** Changes one to three places of a sheet to something that a file can hold and a sheet can't always. */
export function damage(sheet: FileSheet, next: () => number): void {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  for (let n = 0; n < 1 + 2 * next(); n++) {
    const holder = pick(holders(sheet));
    const key = pick(Object.keys(holder));
    const how = Array.isArray(holder) ? 0.8 * next() : next();
    if (how < 0.4) holder[key] = structuredClone(pick(VALUES));
    else if (how < 0.6) delete holder[key];
    else if (how < 0.8) holder[key] = structuredClone(pick(holders(sheet)));
    else
      Object.defineProperty(holder, pick(KEYS), {
        value: structuredClone(pick(VALUES)),
        enumerable: true,
        configurable: true,
        writable: true,
      });
  }
}

/** A sheet file with the entries of each of its lists in the reverse order, and those of its blocks. */
export const reversed = (file: FileSheet): FileSheet => ({
  ...Object.fromEntries(
    Object.entries(file).map(([key, entries]) => [
      key,
      Array.isArray(entries)
        ? [...entries].reverse()
        : key === 'imposed' || key === 'required'
          ? Object.fromEntries(Object.entries(entries as object).reverse())
          : entries,
    ]),
  ),
  ...(file.sheets
    ? { sheets: file.sheets.map((copy) => ({ ...copy, sheet: reversed(copy.sheet) })) }
    : {}),
  formatVersion: file.formatVersion,
  title: file.title,
});
