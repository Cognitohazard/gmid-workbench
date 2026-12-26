// Circuits for the tests of the drawing, each written as a SPICE netlist is. Outside the vitest glob, and
// not exported from the package.

import type { Circuit, Component, Part, Side } from './parts';

export interface TestCircuit {
  readonly parts: Record<string, string>;
  readonly ports: readonly string[];
}

/** A circuit from one entry for each part: its kind and its nodes in the order of a SPICE line, such as
 *  `n out in gnd gnd`, `npn out in gnd` or `R vdd out`. A box is its text and its nodes, such as
 *  `box opamp inp inn out`. Its terminals have numbers, unless a node has the form `node:name:side`. */
export const circuitOf = (
  parts: Record<string, string>,
  ports: readonly string[] = [],
): Circuit => ({
  parts: Object.entries(parts).map(([name, entry]): Part => {
    const [kind, ...nodes] = entry.split(' ');
    const [a, z, s, b] = nodes;
    switch (kind) {
      case 'n':
      case 'p':
      case 'mos':
        return { name, kind, d: a, g: z, s, b };
      case 'npn':
      case 'pnp':
      case 'bipolar':
        return { name, kind, c: a, b: z, e: s, ...(b === undefined ? {} : { s: b }) };
      case 'box': {
        const terminals = nodes.slice(1).map((t, i) => {
          const [node, own = String(i + 1), side] = t.split(':');
          return { name: own, node, ...(side ? { side: side as Side } : {}) };
        });
        return { name, kind, text: a, terminals };
      }
      default:
        return { name, kind: kind as Component['kind'], between: [a, z] };
    }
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
  'a latch with a reset switch': {
    ports: ['vdd', 'clk', 'rst', 'q', 'qb', 'vss'],
    parts: {
      M1: 'n q qb t vss',
      M2: 'n qb q t vss',
      M3: 'p q qb vdd vdd',
      M4: 'p qb q vdd vdd',
      M5: 'n t clk vss vss',
      M6: 'n q rst qb vss',
    },
  },
  'an equalizer with a switched resistor and a switched capacitor': {
    ports: ['vdd', 'inp', 'inn', 'outp', 'outn', 'vb', 'c1', 'c2'],
    parts: {
      M1: 'n outn inp s1 gnd',
      M2: 'n outp inn s2 gnd',
      R1: 'R vdd outn',
      R2: 'R vdd outp',
      M5: 'n s1 vb gnd gnd',
      M6: 'n s2 vb gnd gnd',
      R3: 'R s1 r1',
      M7: 'n r1 c1 r2 gnd',
      R4: 'R r2 s2',
      C3: 'C s1 k1',
      M8: 'n k1 c2 k2 gnd',
      C4: 'C k2 s2',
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
  'a folded cascode with one output': {
    ports: ['vinp', 'vinn', 'vdd', 'out'],
    parts: {
      bias: 'n vbn vbn gnd gnd',
      cbn: 'n vcn vcn gnd gnd',
      cbp: 'p vcp vcp vdd vdd',
      pbn: 'n vbp vbn gnd gnd',
      pbias: 'p vbp vbp vdd vdd',
      tail: 'n tail vbn gnd gnd',
      in: 'n fold vinn tail gnd',
      pcs: 'p fold vbp vdd vdd',
      pcasc: 'p out vcp fold vdd',
      pcs_r: 'p foldr vbp vdd vdd',
      inr: 'n foldr vinp tail gnd',
      nmir_r: 'n cr x gnd gnd',
      nmir: 'n c x gnd gnd',
      ncasc: 'n out vcn c gnd',
      ncasc_r: 'n x vcn cr gnd',
      pcasc_r: 'p x vcp foldr vdd',
      CL: 'C out gnd',
      'bias.iref': 'I vdd vbn',
      'cbn.iref': 'I vdd vcn',
      'cbp.iref': 'I vcp gnd',
    },
  },
  'a current-mirror amplifier': {
    ports: ['vinp', 'vinn', 'vdd', 'out'],
    parts: {
      bias: 'n vbn vbn gnd gnd',
      tail: 'n tail vbn gnd gnd',
      mload: 'p mirp mirp vdd vdd',
      in: 'n mirp vinp tail gnd',
      mload_f: 'p mirn mirn vdd vdd',
      in_f: 'n mirn vinn tail gnd',
      moutp: 'p out mirp vdd vdd',
      mfold: 'p nmir mirn vdd vdd',
      nmir: 'n nmir nmir gnd gnd',
      moutn: 'n out nmir gnd gnd',
      CL: 'C out gnd',
      'bias.iref': 'I vdd vbn',
    },
  },
  'a cross-coupled pair on a tail': {
    ports: ['outp', 'outn', 'vb', 'vdd'],
    parts: {
      MX1: 'n outn outp t gnd',
      MX2: 'n outp outn t gnd',
      MT: 'n t vb gnd gnd',
      RL1: 'R vdd outn',
      RL2: 'R vdd outp',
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
  'two grounds, with a gate line that passes the name of one': {
    ports: ['vdd', 'vssio', 'a', 'b', 'c'],
    parts: {
      M1: 'p b b vdd vdd',
      M2: 'n d c gnd gnd',
      M3: 'n a c vssio vssio',
      M4: 'n a b vssio vssio',
      M5: 'p e c vdd vdd',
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
  'a bandgap with an amplifier that is not known, and a switch of an unknown type': {
    ports: ['vdd', 'en', 'por', 'vref'],
    parts: {
      M1: 'p x vg vdd vdd',
      M2: 'p y vg vdd vdd',
      M3: 'p vref vg vdd vdd',
      MPD: 'mos vg en vdd vdd',
      MS: 'n vg por gnd gnd',
      XA: 'box opamp1 x y vg vdd gnd',
      R1: 'R y z',
      R2: 'R vref q',
      Q1: 'pnp gnd gnd x',
      Q2: 'pnp gnd gnd z',
      Q3: 'pnp gnd gnd q',
    },
  },
  'an input with protection diodes, and two decoupling capacitors': {
    ports: ['vdd', 'pad', 'out'],
    parts: {
      D1: 'D gnd pad',
      D2: 'D pad vdd',
      R1: 'R pad g',
      M1: 'n out g gnd gnd',
      M2: 'p out g vdd vdd',
      MC1: 'n gnd vdd gnd gnd',
      MC2: 'p vdd gnd vdd vdd',
    },
  },
  'a bipolar differential pair': {
    ports: ['vcc', 'inp', 'inn', 'out', 'ib', 'sub'],
    parts: {
      Q1: 'npn a inp t sub',
      Q2: 'npn out inn t sub',
      Q3: 'npn t ib gnd',
      Q4: 'npn ib ib gnd',
      Q5: 'pnp a a vcc',
      Q6: 'pnp out a vcc',
      Q7: 'bipolar vcc out e',
      RE: 'R e gnd',
    },
  },
  'an oscillator with two inductors': {
    ports: ['vdd', 'outp', 'outn', 'ib'],
    parts: {
      L1: 'L vdd outp',
      L2: 'L vdd outn',
      C1: 'C outp outn',
      M1: 'n outp outn t gnd',
      M2: 'n outn outp t gnd',
      M3: 'n t ib gnd gnd',
      M4: 'n ib ib gnd gnd',
    },
  },
  'two blocks whose ports have a side': {
    ports: ['vdd', 'inp', 'inn', 'ib', 'vout'],
    parts: {
      ota: 'box first_stage inp:INP:left inn:INN:left a:OUT:right vdd:VDD:top ib:IB:left gnd:GND:bottom',
      drv: 'box class_AB a:IN:left vout:OUT:right vdd:VDD:top gnd:GND:bottom',
      CC: 'C a vout',
      R1: 'R vout gnd',
    },
  },
  'a box with twelve terminals, and boxes with two': {
    ports: ['vdd', 'in', 'out', 'ck'],
    parts: {
      XC: 'box chopper in ck a b c d e f g out vdd gnd',
      M1: 'n a b gnd gnd',
      M2: 'p c b vdd vdd',
      XR: 'box rpoly vdd d',
      XF: 'box rpoly e f',
      C1: 'C g gnd',
    },
  },
  // Sixteen ports on one edge are higher than one row of parts.
  'sixteen switches side by side': {
    ports: ['vdd', 'out', ...Array.from({ length: 16 }, (_, i) => `en${i}`)],
    parts: Object.fromEntries(
      Array.from({ length: 16 }, (_, i) => [`M${i}`, `p out en${i} vdd vdd`]),
    ),
  },
  // A line of the clock would run straight down through the name of an input transistor.
  'a double-tail comparator': {
    ports: ['vdd', 'CLK', 'CLKB', 'INP', 'INN', 'OUTP', 'OUTN', 'x', 'y'],
    parts: {
      MTAIL_N1: 'n com CLK gnd gnd',
      MTAIL_N2: 'n com CLK gnd gnd',
      MIN_L: 'n x INP com gnd',
      MIN_R: 'n y INN com gnd',
      MPRE_L: 'p x CLK vdd vdd',
      MPRE_R: 'p y CLK vdd vdd',
      MTAIL_P1: 'p top CLKB vdd vdd',
      MTAIL_P2: 'p top CLKB vdd vdd',
      MREG_PL: 'p OUTN OUTP top vdd',
      MREG_PR: 'p OUTP OUTN top vdd',
      MREG_NL: 'n OUTN OUTP gnd gnd',
      MREG_NR: 'n OUTP OUTN gnd gnd',
      MRST_L: 'n OUTN x gnd gnd',
      MRST_R: 'n OUTP y gnd gnd',
    },
  },
  // The latch shares its drains and its tail with the input pair, and each cascode carries the current of its
  // input.
  'a cascoded pair with a latch on its tail': {
    ports: ['vdd', 'x', 'y', 'a', 'b', 'vb', 'vc', 'rst'],
    parts: {
      M1: 'n p a t gnd',
      M2: 'n q b t gnd',
      M3: 'n x vc p gnd',
      M4: 'n y vc q gnd',
      M5: 'n x y t gnd',
      M6: 'n y x t gnd',
      M7: 'p x y vdd vdd',
      M8: 'p y x vdd vdd',
      MT: 'n t vb gnd gnd',
      R1: 'R vdd x',
      R2: 'R vdd y',
      S1: 'n x rst y gnd',
    },
  },
  // A transmission gate between the outputs lies in two rows, and the name of one gate stands between them.
  'a cascoded pair with a transmission gate': {
    ports: ['vdd', 'a', 'b', 'x', 'y', 'vb', 'vc', 'c1', 'c2', 'e2', 'cm'],
    parts: {
      M1: 'n p a t gnd',
      M2: 'n q b t gnd',
      M3: 'n x vc p gnd',
      M4: 'n y vc q gnd',
      MT: 'n t vb gnd gnd',
      M5: 'p x y vdd vdd',
      M6: 'p y y vdd vdd',
      R1: 'R p cm',
      R2: 'R cm q',
      R3: 'R x i',
      S1: 'n i c1 j gnd',
      R4: 'R j y',
      S2: 'n p c2 q gnd',
      S3: 'p p e2 q vdd',
    },
  },
  // The name of ground stands under the gate of the switch, over the resistor below it.
  'an equalizer with a PMOS switch that is on': {
    ports: ['vdd', 'x', 'y', 'a', 'b', 'vb'],
    parts: {
      M1: 'n x a s1 gnd',
      M2: 'n y b s2 gnd',
      M5: 'n s1 vb gnd gnd',
      M6: 'n s2 vb gnd gnd',
      R1: 'R vdd x',
      R2: 'R vdd y',
      R3: 'R s1 p',
      S1: 'p p gnd q vdd',
      R4: 'R q s2',
      R5: 'R s1 s2',
    },
  },
  // Each branch between the halves lies down in a row of its own, and p1 needs a line to the edge.
  'an equalizer with three switched resistors': {
    ports: ['vdd', 'x', 'y', 'a', 'b', 'vb', 'e1', 'e2', 'e3', 'p1'],
    parts: {
      M1: 'n x a s1 gnd',
      M2: 'n y b s2 gnd',
      M5: 'n s1 vb gnd gnd',
      M6: 'n s2 vb gnd gnd',
      R1: 'R vdd x',
      R2: 'R vdd y',
      ...Object.fromEntries(
        [1, 2, 3].flatMap((i) => [
          [`RA${i}`, `R s1 p${i}`],
          [`S${i}`, `n p${i} e${i} q${i} gnd`],
          [`RB${i}`, `R q${i} s2`],
        ]),
      ),
    },
  },
  'an amplifier with four switches between its outputs': {
    ports: ['vdd', 'x', 'y', 'a', 'b', 'vb', 'e1', 'e2', 'e3', 'e4'],
    parts: {
      M1: 'n x a t gnd',
      M2: 'n y b t gnd',
      MT: 'n t vb gnd gnd',
      R1: 'R vdd x',
      R2: 'R vdd y',
      S1: 'n x e1 y gnd',
      S2: 'n x e2 y gnd',
      S3: 'n x e3 y gnd',
      S4: 'n x e4 y gnd',
    },
  },
  // The resistor stands beside the column of the two transistors, and its name before theirs.
  'a resistor around two transistors': {
    ports: ['vdd', 'out'],
    parts: {
      RFEEDBACK: 'R a c',
      MSWITCH1: 'p c c a vdd',
      MSWITCH2: 'n b b a gnd',
      R1: 'R vdd c',
      R2: 'R vdd out',
      M3: 'n out a gnd gnd',
    },
  },
  // The lines that the drawing gets run elsewhere than the first ones, and bring a port near the rail for
  // ground. The gaps then need more room.
  'a load on a gate with a long name': {
    ports: ['CLKB_LONG1', 'CLKB_LONG4'],
    parts: {
      MWIDE: 'n CLKB_LONG1 CLKB_LONG4 gnd gnd',
      RFEEDBACK: 'R CLKB_LONG2 vdd',
      MTAIL_N: 'n CLKB_LONG2 x3 gnd gnd',
      CLOAD: 'C CLKB_LONG2 CLKB_LONG4',
    },
  },
};
