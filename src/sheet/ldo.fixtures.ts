// A low-dropout regulator for the tests: an amplifier whose output feeds its own input through a divider.
// Outside the vitest glob, and not exported from the package.

import type { DeviceNodes, SheetBlock, SheetDoc, SheetGivens, SheetVar } from './types';

/** One transistor. Its line reads each value by a name of its own, which `givens` sets from the sheet. */
function transistor(
  name: string,
  polarity: 'n' | 'p',
  wires: string,
  givens: Partial<Record<keyof SheetGivens, string>>,
): SheetBlock {
  const [d, g, s, b] = wires.split(' ');
  const given = Object.entries(givens).map(([key, expr]) => ({ key, name: `${key}_x`, expr }));
  return {
    name,
    device: polarity,
    params: Object.fromEntries(given.map((x) => [x.name, x.expr])),
    doc: {
      title: name,
      polarity,
      params: given.map((x) => ({ name: x.name, value: 1 })),
      givens: Object.fromEntries(given.map((x) => [x.key, x.name])) as unknown as SheetGivens,
      equations: [],
      checks: [],
      provides: ['W', 'id', 'vgs'],
    },
    nodes: { d, g, s, b } satisfies DeviceNodes,
  };
}

const typed = (values: Record<string, number>): SheetVar[] =>
  Object.entries(values).map(([name, value]) => ({ name, value, class: 'independent' }));

/**
 * The regulator, on two tables `n` and `p`. The tail M9 feeds the pair M1 and M2, whose diodes M3 and M4
 * are mirrored by M5 and M6 to the gate of the pass transistor MP. The divider R1 and R2 takes the output
 * back to the gate of M1.
 *
 * Three of its node voltages depend on one another. With V(net1) known, M1 has its drain-source and its
 * source-body voltage, so its V_GS gives the feedback node and the divider gives the output. Only V(net3)
 * is then left to find.
 */
export const ldo: SheetDoc = {
  title: 'LDO',
  polarity: 'n',
  formatVersion: 2,
  params: [
    ...typed({ V_in: 1.8, V_ref: 0.9, V_out: 1.5, I_load: 1e-2, I_bias: 5e-6, I_div: 5e-6 }),
    ...typed({ gm_id_bias: 12, gm_id_in: 15, gm_id_p: 10, gm_id_n: 10, gm_id_pass: 10 }),
    ...typed({ L_bias: 1e-6, L: 5e-7 }),
    { name: 'sp', value: -1, convention: 'axis-sign' },
    // The two currents that meet at the gate of the pass transistor. Their ratio does not depend on the
    // tail current, which is zero where V(net1) is.
    {
      name: 'V_net1',
      value: 0.15,
      min: 0.05,
      max: 0.45,
      designConstraint: { lhs: 'M5__id/M8__id', rhs: '1' },
    },
    {
      name: 'V_net3',
      value: 0.8,
      min: 0,
      max: 1.8,
      designConstraint: { lhs: 'V_ref', rhs: 'V_net1 + M2__vgs' },
    },
    {
      name: 'V_VOUT',
      value: 1.5,
      min: 0,
      max: 1.8,
      designConstraint: { lhs: 'V_VOUT', rhs: '(V_net1 + M1__vgs)*V_out/V_ref' },
    },
  ],
  levels: { VIN: 'V_in', VREF: 'V_ref' },
  blocks: [
    transistor('M0', 'n', 'IB IB gnd gnd', { L: 'L_bias', gm_id: 'gm_id_bias', id: 'I_bias' }),
    transistor('M9', 'n', 'net1 IB gnd gnd', {
      L: 'L_bias',
      W: '4*M0__W',
      vgs: 'M0__vgs',
      vds: 'V_net1',
    }),
    transistor('M1', 'n', 'net2 VFB net1 gnd', {
      L: 'L',
      gm_id: 'gm_id_in',
      id: 'M9__id - M2__id',
      vds: 'V_in - abs(M3__vgs) - V_net1',
      vsb: 'V_net1',
    }),
    transistor('M2', 'n', 'net3 VREF net1 gnd', {
      L: 'L',
      W: 'M1__W',
      id: 'M4__id',
      vds: 'V_net3 - V_net1',
      vsb: 'V_net1',
    }),
    transistor('M3', 'p', 'net2 net2 VIN VIN', { L: 'L', gm_id: 'gm_id_p', id: 'M1__id' }),
    transistor('M4', 'p', 'net3 net3 VIN VIN', {
      L: 'L',
      W: 'M3__W',
      vgs: 'sp*(V_in - V_net3)',
    }),
    transistor('M5', 'p', 'VG net2 VIN VIN', {
      L: 'L',
      W: '2*M3__W',
      vgs: 'M3__vgs',
      vds: 'MP__vgs',
    }),
    transistor('M6', 'p', 'net4 net3 VIN VIN', {
      L: 'L',
      W: '2*M3__W',
      vgs: 'sp*(V_in - V_net3)',
      vds: 'sp*(V_in - M7__vgs)',
    }),
    transistor('M7', 'n', 'net4 net4 gnd gnd', { L: 'L', gm_id: 'gm_id_n', id: 'M6__id' }),
    transistor('M8', 'n', 'VG net4 gnd gnd', {
      L: 'L',
      W: 'M7__W',
      vgs: 'M7__vgs',
      vds: 'V_in - abs(MP__vgs)',
    }),
    transistor('MP', 'p', 'VOUT VG VIN VIN', {
      L: 'L',
      gm_id: 'gm_id_pass',
      id: 'I_load + I_div',
      vds: 'sp*(V_in - V_VOUT)',
    }),
  ],
  elements: [
    { name: 'R1', kind: 'R', between: ['VOUT', 'VFB'], value: 'V_ref/I_div*(V_out/V_ref - 1)' },
    { name: 'R2', kind: 'R', between: ['VFB', 'gnd'], value: 'V_ref/I_div' },
    { name: 'I0', kind: 'I', between: ['VIN', 'IB'], value: 'I_bias' },
    { name: 'I1', kind: 'I', between: ['VOUT', 'gnd'], value: 'I_load' },
  ],
  equations: [],
  checks: [],
};
