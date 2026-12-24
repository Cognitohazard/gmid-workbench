// Circuits as sheet files, for the tests that calculate them: a five-transistor OTA with the choices of its
// designer, and each sheet of the library as the file that it converts to.

import { REFS } from '../library.fixtures';
import { DEFAULT_SETTINGS } from '../settings';
import type { SheetBlockReport, SheetDoc, SheetResult, SizingReport } from '../types';
import { convertSheet } from './convert';
import type { FileSheet, FileSized, FileTransistor } from './form';

/** Searches that end close enough to their roots to compare two ways to write one circuit. */
export const settings = {
  ...DEFAULT_SETTINGS,
  solveTolRel: 1e-12,
  solveEvaluations: 1e5,
  solveSweeps: 40,
};

/** What the author of a converted sheet still has to write. The earlier format does not say which voltage
 *  a supply has that only one current reads, and it types both outputs of a differential stage, though the
 *  circuit gives only their mean. */
const BY_HAND: Readonly<Record<string, (file: FileSheet) => FileSheet>> = {
  ...Object.fromEntries(
    ['pmos-bias-diode', 'pmos-bias-reference', 'pmos-cascode-bias'].map((name) => [
      `mirrors-bias/${name}`,
      (file: FileSheet): FileSheet => ({ ...file, imposed: { vdd: 'VDD', ...file.imposed } }),
    ]),
  ),
  ...Object.fromEntries(
    [
      'applications/gm-c-filter-pole',
      'multistage/fd-telescopic-ota',
      'multistage/fd-two-stage-ota',
    ].map((path) => [
      path,
      (file: FileSheet): FileSheet => ({
        ...file,
        required: { '(V(outp) + V(outn))/2': Object.values(file.required!)[0] },
      }),
    ]),
  ),
};

export const converted = (path: string, doc: SheetDoc): FileSheet => {
  const file = convertSheet(doc, { library: REFS, path }).file!;
  return BY_HAND[path]?.(file) ?? file;
};

/** The size and the bias of each transistor by its path. The transistor of a small sheet has no name in
 *  the earlier format. */
export function sizesOf(res: SheetResult): Map<string, SizingReport> {
  const out = new Map<string, SizingReport>();
  const visit = (at: Pick<SheetBlockReport, 'sizing' | 'blocks'>, path: string): void => {
    if (at.sizing) out.set(path, at.sizing);
    for (const b of at.blocks ?? []) visit(b, path ? `${path}.${b.name}` : b.name);
  };
  visit(res, '');
  return out;
}

export const apart = (a: number, b: number): number =>
  a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b));

/** A transistor on its nodes, given in the order drain, gate, source and body. */
export function wired(name: string, type: 'n' | 'p', nodes: string) {
  const [d, g, s, b] = nodes.split(' ');
  return { name, type, d, g, s, b };
}

/** A five-transistor OTA with the choices of its designer: a length and a gm/ID for the pair, the mirror
 *  and the tail, and the tail current. Nothing in it says how its node voltages are found. */
export const ota = (over: Partial<Record<keyof FileSheet, unknown>> = {}): FileSheet =>
  ({
    formatVersion: 3,
    title: 'five-transistor OTA',
    params: [{ name: 'I_tail', owner: 'choice', value: 2e-5, unit: 'A' }],
    ports: ['vdd', 'inp', 'inn', 'vb'],
    imposed: { vdd: 1.8, inp: 0.9, inn: 0.9, vb: 'find' },
    transistors: [
      { ...wired('M1', 'n', 'x inp tail gnd'), L: 5e-7, gm_id: 15 },
      { ...wired('M2', 'n', 'out inn tail gnd'), L: 5e-7, W: 'M1.W' },
      { ...wired('M3', 'p', 'x x vdd vdd'), L: 1e-6, gm_id: 10 },
      { ...wired('M4', 'p', 'out x vdd vdd'), L: 1e-6, W: 'M3.W' },
      { ...wired('M5', 'n', 'tail vb gnd gnd'), L: 1e-6, gm_id: 12, id: 'I_tail' },
    ],
    equations: [],
    checks: [],
    ...over,
  }) as FileSheet;

/** The transistors without the gm/ID of M3: a required output voltage then gives its gate voltage. */
export const withoutMirrorBias = (file: FileSheet): FileTransistor[] =>
  file.transistors!.map((t) => {
    const { gm_id: _, ...rest } = t as FileSized;
    return t.name === 'M3' ? rest : t;
  }) as FileTransistor[];
