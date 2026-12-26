// A low-dropout regulator for the tests: an amplifier whose output feeds its own input through a divider.
// Outside the vitest glob, and not exported from the package.

import { wired } from './file/circuits.fixtures';
import { linesOfFile } from './file/file.fixtures';

/**
 * The regulator, on the tables `n` and `p`. The tail M9 feeds the pair M1 and M2, whose diodes M3 and M4 are
 * mirrored by M5 and M6 to the gate of the pass transistor MP. The divider R1 and R2 takes the output back
 * to the gate of M1. Nothing in it says how its node voltages are found. With V(net1) known, every other
 * voltage follows, so V(net1) is the one value to search.
 */
export const ldo = linesOfFile({
  formatVersion: 3,
  title: 'LDO',
  params: [
    { name: 'I_bias', owner: 'choice', value: 5e-6, unit: 'A' },
    { name: 'I_load', owner: 'spec', value: 1e-2, unit: 'A' },
  ],
  imposed: { VIN: 1.8, VREF: 0.9 },
  transistors: [
    { ...wired('M0', 'n', 'IB IB gnd gnd'), L: 1e-6, gm_id: 12 },
    { ...wired('M9', 'n', 'net1 IB gnd gnd'), L: 1e-6, W: '4*M0.W' },
    { ...wired('M1', 'n', 'net2 VFB net1 gnd'), L: 5e-7, gm_id: 15 },
    { ...wired('M2', 'n', 'net3 VREF net1 gnd'), L: 5e-7, W: 'M1.W' },
    { ...wired('M3', 'p', 'net2 net2 VIN VIN'), device: 'p', L: 5e-7, gm_id: 10 },
    { ...wired('M4', 'p', 'net3 net3 VIN VIN'), device: 'p', L: 5e-7, W: 'M3.W' },
    { ...wired('M5', 'p', 'VG net2 VIN VIN'), device: 'p', L: 5e-7, W: '2*M3.W' },
    { ...wired('M6', 'p', 'net4 net3 VIN VIN'), device: 'p', L: 5e-7, W: '2*M3.W' },
    { ...wired('M7', 'n', 'net4 net4 gnd gnd'), L: 5e-7, gm_id: 10 },
    { ...wired('M8', 'n', 'VG net4 gnd gnd'), L: 5e-7, W: 'M7.W' },
    { ...wired('MP', 'p', 'VOUT VG VIN VIN'), device: 'p', L: 5e-7, gm_id: 10 },
  ],
  elements: [
    { name: 'R1', kind: 'R', between: ['VOUT', 'VFB'], value: 1.2e5 },
    { name: 'R2', kind: 'R', between: ['VFB', 'gnd'], value: 1.8e5 },
    { name: 'I0', kind: 'I', between: ['VIN', 'IB'], value: 'I_bias' },
    { name: 'I1', kind: 'I', between: ['VOUT', 'gnd'], value: 'I_load' },
  ],
});
