// Small circuits of source followers whose node voltages are searched, for the tests of the proof that a
// search has one solution, or none. Every transistor is n type, and the supply is at 0.9 V.

import type { SheetDoc } from './types';

/** A transistor from a node to ground that takes 20 µA. */
const sink = {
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
} as unknown as SheetDoc;

/** A follower: the sheet's own transistor, sized from a width and a current, with its drain at the supply,
 *  its gate at V_g and its source on node out. A second transistor takes its current to ground. The source
 *  voltage is the one unknown, searched over the range that the wiring allows. */
export function follower(vg: number, more: Partial<SheetDoc> = {}): SheetDoc {
  return {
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
        doc: sink,
        params: { vgs_k: 'V_b', vds_k: 'V_s' },
        nodes: { d: 'out', g: 'vb', s: 'gnd', b: 'gnd' },
      },
    ],
    nodes: { d: 'vdd', g: 'in', s: 'out', b: 'gnd' },
    levels: { vdd: 'VDD', in: 'V_g', vb: 'V_b' },
    ...more,
  } as unknown as SheetDoc;
}

/** A transistor sized from a width and a current. */
const nfet = {
  title: 'Transistor',
  formatVersion: 2,
  polarity: 'n',
  params: [
    { name: 'W_t', class: 'independent', value: 1e-5, unit: 'm', role: 'spec' },
    { name: 'I_t', class: 'independent', value: 2e-5, unit: 'A', role: 'spec' },
    { name: 'L_t', class: 'independent', value: 5e-7, unit: 'm', role: 'spec' },
    { name: 'vds_t', class: 'independent', value: 0.3, unit: 'V', role: 'spec' },
    { name: 'vsb_t', class: 'independent', value: 0.3, unit: 'V', role: 'spec' },
  ],
  givens: { L: 'L_t', W: 'W_t', id: 'I_t', vds: 'vds_t', vsb: 'vsb_t', region: 'saturation' },
  equations: [],
  checks: [],
  provides: ['vgs'],
} as unknown as SheetDoc;

/** Two followers in a chain. The first puts node a one gate-source voltage below V_g, found over the range
 *  that its wiring allows. The second hangs from node a and puts node s one more below it. */
export function chain(vg: number): SheetDoc {
  return {
    title: 'Two followers',
    formatVersion: 2,
    polarity: 'n',
    params: [
      { name: 'VDD', class: 'independent', value: 0.9, unit: 'V', role: 'spec' },
      { name: 'V_g', class: 'independent', value: vg, unit: 'V', role: 'spec' },
      { name: 'V_b', class: 'independent', value: 0.7, unit: 'V', role: 'spec' },
      {
        name: 'V_a',
        value: 0.3,
        unit: 'V',
        role: 'choice',
        designConstraint: { lhs: 'V_a + ma__vgs', rhs: 'V_g' },
      },
      {
        name: 'V_s',
        value: 0.1,
        unit: 'V',
        role: 'choice',
        designConstraint: { lhs: 'V_s + mb__vgs', rhs: 'V_a' },
      },
    ],
    equations: [],
    checks: [],
    blocks: [
      {
        name: 'ma',
        doc: nfet,
        params: { vds_t: 'VDD - V_a', vsb_t: 'V_a' },
        nodes: { d: 'vdd', g: 'in', s: 'a', b: 'gnd' },
      },
      {
        name: 'ka',
        doc: sink,
        params: { vgs_k: 'V_b', vds_k: 'V_a' },
        nodes: { d: 'a', g: 'vb', s: 'gnd', b: 'gnd' },
      },
      {
        name: 'mb',
        doc: nfet,
        params: { vds_t: 'VDD - V_s', vsb_t: 'V_s' },
        nodes: { d: 'vdd', g: 'a', s: 's', b: 'gnd' },
      },
      {
        name: 'kb',
        doc: sink,
        params: { vgs_k: 'V_b', vds_k: 'V_s' },
        nodes: { d: 's', g: 'vb', s: 'gnd', b: 'gnd' },
      },
    ],
    levels: { vdd: 'VDD', in: 'V_g', vb: 'V_b' },
  } as unknown as SheetDoc;
}

/** Two source followers, each over its own current sink, so their sources `a` and `b` are node
 *  voltages that the wiring ranges from 0 V to VDD. The constraints couple the two levels
 *  algebraically: `la` = `ca` and `lb` = `cb`, by default V_a + 0.5*V_b = `ca` and 2*V_b = `cb`. With
 *  V_b alone on its side, V_b would be calculated, and only V_a searched. */
export function twoNodes(ca: string, cb: string, la = 'V_a + 0.5*V_b', lb = '2*V_b'): SheetDoc {
  const follower: SheetDoc = {
    title: 'Follower',
    formatVersion: 2,
    polarity: 'n',
    params: [
      { name: 'W_f', class: 'independent', value: 1e-5, unit: 'm', role: 'spec' },
      { name: 'L_f', class: 'independent', value: 5e-7, unit: 'm', role: 'spec' },
      { name: 'I_f', class: 'independent', value: 2e-5, unit: 'A', role: 'spec' },
      { name: 'vds_f', class: 'independent', value: 0.3, unit: 'V', role: 'spec' },
      { name: 'vsb_f', class: 'independent', value: 0.3, unit: 'V', role: 'spec' },
    ],
    givens: { L: 'L_f', W: 'W_f', id: 'I_f', vds: 'vds_f', vsb: 'vsb_f', region: 'saturation' },
    equations: [],
    checks: [],
    provides: ['vgs'],
  } as unknown as SheetDoc;
  return {
    title: 'Two nodes',
    formatVersion: 2,
    polarity: 'n',
    params: [
      { name: 'VDD', class: 'independent', value: 0.9, unit: 'V', role: 'spec' },
      { name: 'V_g', class: 'independent', value: 0.9, unit: 'V', role: 'spec' },
      { name: 'V_bias', class: 'independent', value: 0.7, unit: 'V', role: 'spec' },
      { name: 'I_b', class: 'independent', value: 2e-5, unit: 'A', role: 'spec' },
      { name: 'W_m', class: 'independent', value: 1e-5, unit: 'm', role: 'spec' },
      { name: 'L_m', class: 'independent', value: 5e-7, unit: 'm', role: 'spec' },
      {
        name: 'V_a',
        value: 0.3,
        unit: 'V',
        role: 'choice',
        designConstraint: { lhs: la, rhs: ca },
      },
      {
        name: 'V_b',
        value: 0.3,
        unit: 'V',
        role: 'choice',
        designConstraint: { lhs: lb, rhs: cb },
      },
    ],
    givens: { L: 'L_m', W: 'W_m', id: 'I_b', vds: 'VDD - V_a', vsb: 'V_a', region: 'saturation' },
    equations: [],
    checks: [],
    blocks: [
      {
        name: 'sa',
        doc: sink,
        params: { vgs_k: 'V_bias', vds_k: 'V_a' },
        nodes: { d: 'a', g: 'vb', s: 'gnd', b: 'gnd' },
      },
      {
        name: 'fb',
        doc: follower,
        params: { W_f: 'W_m', L_f: 'L_m', I_f: 'I_b', vds_f: 'VDD - V_b', vsb_f: 'V_b' },
        nodes: { d: 'vdd', g: 'in', s: 'b', b: 'gnd' },
      },
      {
        name: 'sb',
        doc: sink,
        params: { vgs_k: 'V_bias', vds_k: 'V_b' },
        nodes: { d: 'b', g: 'vb', s: 'gnd', b: 'gnd' },
      },
    ],
    nodes: { d: 'vdd', g: 'in', s: 'a', b: 'gnd' },
    levels: { vdd: 'VDD', in: 'V_g', vb: 'V_bias' },
  } as unknown as SheetDoc;
}
