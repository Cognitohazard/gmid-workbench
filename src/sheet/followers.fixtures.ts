// Small circuits of source followers whose node voltages are searched, for the tests of the proof that a
// search has one solution, or none. Every transistor is n type, and the supply is at 0.9 V.

import type { FileSheet, FileTransistor } from './file';
import { wired } from './file/circuits.fixtures';
import { linesOfFile } from './file/file.fixtures';
import type { LinedSheet } from './lines';
import { olderForm } from './lines.fixtures';
import type { SheetDoc } from './types';

const L = 5e-7;

/** A follower with a typed width and a typed current. Its nodes are its drain, gate, source and body. */
const top = (name: string, nodes: string, more: object = {}): FileTransistor =>
  ({ ...wired(name, 'n', nodes), L, W: 1e-5, id: 2e-5, ...more }) as FileTransistor;

/** The transistor from a node to ground that takes the current of the follower above it. Its width follows
 *  from that current. */
const sink = (name: string, node: string): FileTransistor =>
  ({ ...wired(name, 'n', `${node} vb gnd gnd`), L }) as FileTransistor;

/** A sheet of these transistors. The drains of the followers are at the supply, and the gates of the sinks
 *  at 0.7 V. */
const circuit = (
  imposed: FileSheet['imposed'],
  transistors: FileTransistor[],
  more: Partial<FileSheet> = {},
): LinedSheet =>
  linesOfFile({
    formatVersion: 3,
    title: 'Followers',
    transistors,
    ...more,
    imposed: { vdd: 0.9, vb: 0.7, ...imposed, ...more.imposed },
  });

/** A follower M1 with its gate at `vg` and its source on node out, over a sink M2. The voltage of node out
 *  is the one unknown, searched over the range that the wiring allows. `m1` adds to the line of M1. */
export const follower = (
  vg: number | string,
  more: Partial<FileSheet> = {},
  m1: object = {},
): LinedSheet => circuit({ in: vg }, [top('M1', 'vdd in out gnd', m1), sink('M2', 'out')], more);

/** A follower with a typed width over an ideal source that takes its current. Where the gate is lower than the
 *  gate-source voltage at that current, the source has less than 0 V across it, so no operating point exists. */
export const onSource = (vg: number, m1: object = {}): LinedSheet => {
  const { id, ...m } = top('M1', 'vdd in out gnd', m1) as FileTransistor & { id: number };
  return circuit({ in: vg }, [m as FileTransistor], {
    elements: [{ name: 'I0', kind: 'I', between: ['out', 'gnd'], value: id }],
  });
};

/** The follower with its gate voltage to find, from a relation that the sheet requires. */
export const constrained = (
  left: string,
  right: number | string = 0.2,
  more: Partial<FileSheet> = {},
): LinedSheet => follower('find', { ...more, required: { [left]: right, ...more.required } });

/** Two followers in a chain. M1 puts node a one gate-source voltage below `vg`. M3 has its gate on node a
 *  and puts node s one more below it. */
export const chain = (vg: number | string, more: Partial<FileSheet> = {}): LinedSheet =>
  circuit(
    { in: vg },
    [top('M1', 'vdd in a gnd'), sink('M2', 'a'), top('M3', 'vdd a s gnd'), sink('M4', 's')],
    more,
  );

/** Two followers side by side, M1 on node a and M3 on node b, each over its own sink. Their gate voltages
 *  are to find, and two relations that the sheet requires couple the voltages of the nodes. `m1` adds to
 *  the line of M1. */
export const twoNodes = (
  required: FileSheet['required'],
  more: Partial<FileSheet> = {},
  m1: object = {},
): LinedSheet =>
  circuit(
    { ia: 'find', ib: 'find' },
    [top('M1', 'vdd ia a gnd', m1), sink('M2', 'a'), top('M3', 'vdd ib b gnd'), sink('M4', 'b')],
    { ...more, required },
  );

/** A transistor from a node to ground that takes 20 µA. */
const olderSink = olderForm({
  title: 'Sink',
  formatVersion: 2,
  polarity: 'n',
  params: [
    { name: 'I_k', class: 'independent', value: 2e-5, unit: 'A', role: 'spec' },
    { name: 'vgs_k', class: 'independent', value: 0.7, unit: 'V', role: 'spec' },
    { name: 'L_k', class: 'independent', value: 5e-7, unit: 'm', role: 'spec' },
    { name: 'vds_k', class: 'independent', value: 0.3, unit: 'V', role: 'spec' },
  ],
  givens: { L: 'L_k', id: 'I_k', vgs: 'vgs_k', vds: 'vds_k', region: 'saturation' },
  equations: [],
  checks: [],
  provides: ['id'],
} as unknown as SheetDoc);

/** A follower: the sheet's own transistor, sized from a width and a current, with its drain at the supply,
 *  its gate at V_g and its source on node out. A second transistor takes its current to ground. The source
 *  voltage is the one unknown, searched over the range that the wiring allows. It is in the older form,
 *  because a follower with fixed sizes has a proof only there. */
export function olderFollower(vg: number, more: Partial<SheetDoc> = {}): SheetDoc {
  return olderForm({
    title: 'Follower',
    formatVersion: 2,
    polarity: 'n',
    params: [
      { name: 'VDD', class: 'independent', value: 0.9, unit: 'V', role: 'spec' },
      { name: 'V_g', class: 'independent', value: vg, unit: 'V', role: 'spec' },
      { name: 'V_b', class: 'independent', value: 0.7, unit: 'V', role: 'spec' },
      { name: 'I_b', class: 'independent', value: 2e-5, unit: 'A', role: 'spec' },
      { name: 'W_m', class: 'independent', value: 1e-5, unit: 'm', role: 'spec' },
      { name: 'L_m', class: 'independent', value: 5e-7, unit: 'm', role: 'spec' },
      {
        name: 'V_s',
        value: 0.3,
        unit: 'V',
        role: 'choice',
        designConstraint: { lhs: 'V_s + vgs', rhs: 'V_g' },
      },
    ],
    givens: { L: 'L_m', W: 'W_m', id: 'I_b', vds: 'VDD - V_s', vsb: 'V_s', region: 'saturation' },
    equations: [],
    checks: [],
    blocks: [
      {
        name: 'sink',
        doc: olderSink,
        params: { vgs_k: 'V_b', vds_k: 'V_s' },
        nodes: { d: 'out', g: 'vb', s: 'gnd', b: 'gnd' },
      },
    ],
    nodes: { d: 'vdd', g: 'in', s: 'out', b: 'gnd' },
    levels: { vdd: 'VDD', in: 'V_g', vb: 'V_b' },
    ...more,
  } as unknown as SheetDoc);
}
