// What the comparison suites share: a library sheet with its circuit, the netlist that the app's own
// SPICE export writes for it, and the circuit that the reader makes of an edited copy.

import { lineText, type Line } from '../sheet/describe';
import { REFS, sheet, table } from '../sheet/library.fixtures';
import { resolveSheetRefs, runSheet, type NetlistElement, type SheetDoc } from '../sheet';
import { sizedNetlist, spiceText, type SizedNetlist } from '../sheet/spice';
import { compareNetlist, type CompareOptions, type Comparison } from './compare';
import { differenceTexts } from './describe';
import { readSpice, spiceCircuit, type SpiceCircuit, type SpiceModelFacts } from './index';

export interface Case {
  readonly doc: SheetDoc;
  readonly net: SizedNetlist;
}

export function caseOf(raw: SheetDoc): Case {
  const { doc } = resolveSheetRefs(raw, REFS);
  return { doc, net: sizedNetlist(doc, runSheet(doc, table)) };
}
/** A library sheet, changed first where a test needs it. */
export const load = (file: string, change: (d: SheetDoc) => void = () => {}): Case => {
  const raw = structuredClone(sheet(file));
  change(raw);
  return caseOf(raw);
};
/** The two-stage Miller OTA with its load and its compensation capacitor as parts of the circuit. */
export const twoStage = (): Case =>
  load('multistage/two-stage-miller-ota.json', (d) => {
    const c = (name: string, from: string, to: string, value: string): NetlistElement =>
      ({ name, kind: 'C', between: [from, to], value, class: 'independent' }) as never;
    (d as { elements?: unknown }).elements = [
      c('CL', 'out', 'gnd', '5e-12'),
      c('Cc', 'o1', 'out', '3e-12'),
    ];
  });

/** What the plain form of the export says by its model names. */
export const plainFacts = (m: string): SpiceModelFacts | undefined =>
  m === 'nmos' || m === 'pmos'
    ? { polarity: m === 'pmos' ? 'p' : 'n', unit: 1, width: 'all-fingers' }
    : undefined;

/** The parts of an exported netlist as the lines of a subcircuit with these ports, without what the
 *  export adds to run it. The columns become single spaces, so a test can edit a line by its text. */
export const subcircuit = ({ net }: Case, ports: string): string =>
  [
    `.subckt amp ${ports}`,
    ...spiceText(net)
      .split('\n')
      .filter((l) => /^[MRCI]/.test(l) && !l.includes('loop_'))
      .map((l) => l.replace(/ +/g, ' ')),
    '.ends',
  ].join('\n');

/** The two-stage OTA as a designer draws it: the second-stage load is three of the bias transistor. */
export const twoStageText = (c: Case): string =>
  edited(subcircuit(c, 'vinp vinn out vdd'), ['W=3.09426u L=0.5u m=1', 'W=1.03142u L=0.5u m=3']);

/** The circuit of a netlist text. */
export function circuitOf(text: string, facts = plainFacts): SpiceCircuit {
  const file = readSpice(`title\n${text}\n.end\n`);
  return spiceCircuit(file, file.proposed ?? '', facts)!;
}

/** Text with each `[from, to]` replaced. A `from` that is not there stops the test. */
export const edited = (text: string, ...edits: readonly (readonly [string, string])[]): string =>
  edits.reduce((s, [from, to]) => {
    if (!s.includes(from)) throw new Error(`not in the netlist: ${from}`);
    return s.replace(from, to);
  }, text);

/** The comparison with a circuit. Each device of the sheet is sized on a table with the name that the
 *  plain form of the export writes, so its device is the one of the netlist. */
export const compareWith = (c: Case, circuit: SpiceCircuit, options?: CompareOptions): Comparison =>
  compareNetlist(c.doc, c.net, circuit, {
    table: (d) => (d.polarity === 'p' ? 'pmos' : 'nmos'),
    ...options,
  });
export const compare = (c: Case, text: string, options?: CompareOptions): Comparison =>
  compareWith(c, circuitOf(text), options);

/** A line as plain text, with plain spaces between a number and its unit. */
export const plain = (l: Line): string => lineText(l).replace(/[\u00a0\u202f]/g, ' ');
/** The sentences of a comparison as plain text. */
export const heads = (c: Case, r: Comparison): string[] =>
  differenceTexts(r, c.doc).map((d) => plain(d.head));
