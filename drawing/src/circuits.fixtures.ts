// Circuits for the tests of the drawing, each written as a SPICE netlist is. Outside the vitest glob, and
// not exported from the package.

import type { Circuit, Part } from './parts';

export interface TestCircuit {
  readonly parts: Record<string, string>;
  readonly ports: readonly string[];
}

/** A circuit from one entry for each part. A transistor is its channel type and its drain, gate, source
 *  and body nodes, such as `n out in gnd gnd`. A component is its kind and its two nodes, such as
 *  `R vdd out`. */
export const circuitOf = (
  parts: Record<string, string>,
  ports: readonly string[] = [],
): Circuit => ({
  parts: Object.entries(parts).map(([name, entry]): Part => {
    const [kind, a, z, s, b] = entry.split(' ');
    return kind === 'n' || kind === 'p'
      ? { name, kind, d: a, g: z, s, b }
      : { name, kind: kind as 'R' | 'C' | 'I' | 'V', between: [a, z] };
  }),
  ports,
});

export const CIRCUITS: Record<string, TestCircuit> = {
  'an LDO with its bias': {
    ports: ['vin', 'vout', 'vref', 'ib'],
    parts: {
      MB: 'n ib ib gnd gnd',
      MT: 'n tail ib gnd gnd',
      M1: 'n a fb tail gnd',
      M2: 'n b vref tail gnd',
      M3: 'p a a vin vin',
      M4: 'p b b vin vin',
      M5: 'p vg a vin vin',
      M6: 'p c b vin vin',
      M7: 'n c c gnd gnd',
      M8: 'n vg c gnd gnd',
      MP: 'p vout vg vin vin',
      CC: 'C vg vout',
      R1: 'R vout fb',
      R2: 'R fb gnd',
    },
  },
  'a comparator with a clocked latch': {
    ports: ['vdd', 'vinp', 'vinn', 'clk', 'outp', 'outn'],
    parts: {
      M1: 'n p vinp tail gnd',
      M2: 'n q vinn tail gnd',
      M3: 'n outn outp p gnd',
      M4: 'n outp outn q gnd',
      M5: 'p outn outp vdd vdd',
      M6: 'p outp outn vdd vdd',
      M7: 'n tail clk gnd gnd',
      S1: 'p outn clk vdd vdd',
      S2: 'p outp clk vdd vdd',
      S3: 'p p clk vdd vdd',
      S4: 'p q clk vdd vdd',
    },
  },
  'a double-balanced mixer': {
    ports: ['vdd', 'rfp', 'rfn', 'lop', 'lon', 'ifp', 'ifn', 'vb'],
    parts: {
      M1: 'n a rfp t gnd',
      M2: 'n b rfn t gnd',
      M3: 'n ifp lop a gnd',
      M4: 'n ifn lon a gnd',
      M5: 'n ifp lon b gnd',
      M6: 'n ifn lop b gnd',
      MT: 'n t vb gnd gnd',
      RL1: 'R vdd ifp',
      RL2: 'R vdd ifn',
    },
  },
  'a fully differential folded cascode with common-mode feedback': {
    ports: ['vdd', 'vinp', 'vinn', 'outp', 'outn', 'vcm', 'ib'],
    parts: {
      MB1: 'n ib ib gnd gnd',
      MB2: 'n vbp ib gnd gnd',
      MB3: 'p vbp vbp vdd vdd',
      MB4: 'n vcp ib gnd gnd',
      MB5: 'p vcp vcp vdd vdd',
      MB6: 'p vcn vbp vdd vdd',
      MB7: 'n vcn vcn gnd gnd',
      MT: 'n t ib gnd gnd',
      M1: 'n f1 vinp t gnd',
      M2: 'n f2 vinn t gnd',
      M3: 'p f1 vbp vdd vdd',
      M4: 'p f2 vbp vdd vdd',
      M5: 'p outn vcp f1 vdd',
      M6: 'p outp vcp f2 vdd',
      M7: 'n outn vcn g1 gnd',
      M8: 'n outp vcn g2 gnd',
      M9: 'n g1 cmfb gnd gnd',
      M10: 'n g2 cmfb gnd gnd',
      RS1: 'R outn sense',
      RS2: 'R outp sense',
      MC1: 'n c1 sense ct gnd',
      MC2: 'n cmfb vcm ct gnd',
      MCT: 'n ct ib gnd gnd',
      MC3: 'p c1 c1 vdd vdd',
      MC4: 'p cmfb c1 vdd vdd',
    },
  },
  'a level shifter between two supplies': {
    ports: ['vddh', 'vddl', 'in', 'out'],
    parts: {
      M1: 'n a in gnd gnd',
      M2: 'n out ib gnd gnd',
      M3: 'p a out vddh vddh',
      M4: 'p out a vddh vddh',
      M5: 'n ib in gnd gnd',
      M6: 'p ib in vddl vddl',
    },
  },
  'gates on the rails, and a transistor used as a capacitor': {
    ports: ['vdd', 'in', 'out'],
    parts: {
      M1: 'n out vdd a gnd',
      M2: 'n a in gnd gnd',
      M3: 'p out gnd vdd vdd',
      M4: 'n gnd out gnd gnd',
      M5: 'n gnd gnd gnd gnd',
      M6: 'p out out out vdd',
    },
  },
  'a ring of three inverters': {
    ports: ['vdd', 'a'],
    parts: {
      M1: 'n b a gnd gnd',
      M2: 'p b a vdd vdd',
      M3: 'n c b gnd gnd',
      M4: 'p c b vdd vdd',
      M5: 'n a c gnd gnd',
      M6: 'p a c vdd vdd',
    },
  },
  'a transmission gate': {
    ports: ['vdd', 'a', 'b', 'ck', 'ckb'],
    parts: { M1: 'n a ck b gnd', M2: 'p a ckb b vdd', C1: 'C b gnd' },
  },
  'a voltage source over a resistor, and a resistor on one node': {
    ports: ['a'],
    parts: { V1: 'V a gnd', R1: 'R a gnd', R2: 'R a a' },
  },
  'more parts between two nodes than there are rows': {
    ports: ['vdd', 'in', 'out'],
    parts: {
      M1: 'n out in gnd gnd',
      M2: 'p out in vdd vdd',
      ...Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`C${i}`, 'C in out'])),
    },
  },
  'a resistor between two ports': { ports: ['a', 'b'], parts: { R1: 'R a b' } },
  'one transistor with a separate body': {
    ports: ['out', 'in', 's', 'well'],
    parts: { M1: 'p out in s well' },
  },
};
