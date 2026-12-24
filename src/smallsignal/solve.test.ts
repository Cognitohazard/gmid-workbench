// The small-signal solution against circuits that have an answer on paper, and what every solution keeps:
// the balance of the currents, the same gain from both ends, and the sum of the shares.

import { describe, expect, it } from 'vitest';
import {
  apart,
  at,
  answer,
  circuitOf,
  fromCurrents,
  imbalanceOf,
  into,
  moving,
  sharesOf,
  voltageAt,
  voltagesAt,
} from './smallsignal.fixtures';
import { shareOf, solveAt, type Complex, type SmallSignalCircuit } from './solve';

const M = { gm: 1e-3, gds: 2e-5, gmb: 2.5e-4 };
const CAPS = {
  ...{ cgg: 45e-15, cdd: 7e-15, css: 35e-15, cgd: 2.4e-15, cgs: 40e-15 },
  ...{ cdg: 17e-15, csg: 25e-15, cds: -18e-15, csd: -0.02e-15 },
};
const times = (a: Complex, b: Complex): Complex => [
  a[0] * b[0] - a[1] * b[1],
  a[0] * b[1] + a[1] * b[0],
];
const over = (a: Complex, b: Complex): Complex => {
  const size = b[0] ** 2 + b[1] ** 2;
  return times(a, [b[0] / size, -b[1] / size]);
};
const plus = (...all: Complex[]): Complex =>
  all.reduce((a, b): Complex => [a[0] + b[0], a[1] + b[1]], [0, 0]);

const commonSource = circuitOf({ M1: ['out in gnd gnd', M], RL: ['R out vdd', 50e3] }, [
  'in',
  'vdd',
]);
const follower = circuitOf({ M1: ['vdd in out gnd', M], RS: ['R out gnd', 20e3] }, ['in', 'vdd']);
const M2 = { gm: 8e-4, gds: 1.6e-5, gmb: 2e-4 };
const cascode = circuitOf({ M1: ['x in gnd gnd', M], M2: ['out vb x gnd', M2] }, ['in', 'vb']);

const [R1, C1, RL, CL, CC] = [400e3, 60e-15, 25e3, 3e-12, 1e-12];
const [GM1, GM2] = [2e-4, 2e-3];
const idle = { gds: 0, gmb: 0 };
const miller = circuitOf(
  {
    M1: ['x in gnd gnd', { gm: GM1, ...idle, ...CAPS, cgd: 0, cdg: 0, cdd: 0, cds: 0, csd: 0 }],
    R1: ['R x gnd', R1],
    C1: ['C x gnd', C1],
    M2: ['out x gnd gnd', { gm: GM2, ...idle, cgg: 0, cdd: 0, css: 0, cgd: 0, cgs: 0 }],
    RL: ['R out gnd', RL],
    CL: ['C out gnd', CL],
    Cc: ['C x out', CC],
  },
  ['in'],
);

/** A differential amplifier with every quantity: a pair on a tail, a mirror as its load, and a second pair
 *  of terminals at each node through the capacitances. */
const amplifier = circuitOf(
  {
    Mt: ['tail vb gnd gnd', { ...M, ...CAPS }],
    M1: ['m inp tail gnd', { ...M, ...CAPS }],
    M2: ['out inn tail gnd', { ...M, ...CAPS }],
    M3: ['m m vdd vdd', { ...M2, ...CAPS }],
    M4: ['out m vdd vdd', { ...M2, ...CAPS }],
    CL: ['C out gnd', 1e-12],
  },
  ['inp', 'inn', 'vb', 'vdd'],
);
const DIFFERENTIAL = { inp: 0.5, inn: -0.5 };

describe('a circuit with an answer on paper', () => {
  it('a common-source stage has gm over the conductance at its output', () => {
    const [gain] = voltageAt(commonSource, 0, moving({ in: 1 }), 'out');
    expect(gain).toBeCloseTo(-1e-3 / (2e-5 + 1 / 50e3), 10);
    const [resistance] = voltageAt(commonSource, 0, into('out'), 'out');
    expect(resistance).toBeCloseTo(1 / (2e-5 + 1 / 50e3), 6);
    expect(voltageAt(commonSource, 0, moving({ vdd: 1 }), 'out')[0]).toBeCloseTo(0.5, 12);
  });

  it('a source follower loses gm + gmb + gds of its own to the output', () => {
    const [gain] = voltageAt(follower, 0, moving({ in: 1 }), 'out');
    expect(gain).toBeCloseTo(1e-3 / (1e-3 + 2.5e-4 + 2e-5 + 1 / 20e3), 12);
  });

  it('a cascode multiplies the resistance under it by its own gain', () => {
    const boost = 1 + (M2.gm + M2.gmb) / M2.gds;
    const [gain] = voltageAt(cascode, 0, moving({ in: 1 }), 'out');
    expect(gain / ((-M.gm / M.gds) * boost)).toBeCloseTo(1, 12);
    const [resistance] = voltageAt(cascode, 0, into('out'), 'out');
    expect(resistance / (1 / M2.gds + boost / M.gds)).toBeCloseTo(1, 12);
  });

  it('an RC low-pass has half its input in phase and half behind it, at its corner', () => {
    const lowPass = circuitOf({ R1: ['R in out', 1e3], C1: ['C out gnd', 1e-9] }, ['in']);
    const v = voltageAt(lowPass, 1 / (2 * Math.PI * 1e3 * 1e-9), moving({ in: 1 }), 'out');
    expect(apart(v, [0.5, -0.5])).toBeLessThan(1e-14);
    expect(voltageAt(lowPass, 0, moving({ in: 1 }), 'out')).toEqual([1, 0]);
  });

  it('a Miller stage has its zero where the capacitor carries the current of gm', () => {
    const zero = GM2 / (2 * Math.PI * CC);
    for (const f of [0, 1e3, 1e6, zero, 10 * zero]) {
      const s = 2 * Math.PI * f;
      const feed: Complex = [GM2, -s * CC];
      const first: Complex = [1 / R1, s * (C1 + CC)];
      const second: Complex = [1 / RL, s * (CL + CC)];
      const balance = plus(times(first, second), times([0, s * CC], feed));
      const paper = over(times([GM1, 0], feed), balance);
      expect(apart(voltageAt(miller, f, moving({ in: 1 }), 'out'), paper)).toBeLessThan(1e-12);
    }
  });

  it('conducts through the capacitances of a transistor as the charges say', () => {
    // The gate moves alone, so the drain takes the charge that follows it, and the current of gm.
    const f = 1e9;
    const stage = circuitOf({ M1: ['out in gnd gnd', { ...M, ...CAPS }], RL: ['R out gnd', 5e3] }, [
      'in',
    ]);
    const s = 2 * Math.PI * f;
    const paper = over([-M.gm, s * CAPS.cdg], [M.gds + 1 / 5e3, s * CAPS.cdd]);
    expect(apart(voltageAt(stage, f, moving({ in: 1 }), 'out'), paper)).toBeLessThan(1e-13);
  });
});

describe('every solution', () => {
  const cases: [string, SmallSignalCircuit, Record<string, number>, number[]][] = [
    ['common source', commonSource, { in: 1 }, [0]],
    ['follower', follower, { in: 1 }, [0]],
    ['cascode', cascode, { in: 1 }, [0]],
    ['Miller stage', miller, { in: 1 }, [0, 1e6, 1e9]],
    ['differential amplifier', amplifier, DIFFERENTIAL, [0, 1e6, 1e9]],
  ];

  it.each(cases)(
    'gives one gain from the input and from the output: %s',
    (_, circuit, move, fs) => {
      for (const f of fs) {
        const v = voltageAt(circuit, f, moving(move), 'out');
        expect(apart(fromCurrents(circuit, f, move, { out: 1 }), v)).toBeLessThan(1e-12);
        const impedance = voltageAt(circuit, f, into('out'), 'out');
        const z = answer(answer(solveAt(circuit, f)).toOutput(at({ out: 1 }))).get('out')!;
        expect(apart(z, impedance)).toBeLessThan(1e-12);
      }
    },
  );

  it.each(cases)('balances the currents at each free node: %s', (_, circuit, move, fs) => {
    for (const f of fs)
      expect(imbalanceOf(circuit, voltagesAt(circuit, f, moving(move)), f)).toBeLessThan(1e-12);
  });

  it.each(cases)('shares a gain and a resistance out at DC: %s', (_, circuit, move) => {
    // Twice every conductance leaves a voltage gain as it is and halves a resistance.
    expect(Math.abs(sharesOf(circuit, 0, moving(move), 'out')[0])).toBeLessThan(1e-11);
    expect(sharesOf(circuit, 0, into('out'), 'out')[0]).toBeCloseTo(-1, 11);
  });

  it('has the share of a term that the output shows when the term grows', () => {
    const f = 2e8;
    const solved = answer(solveAt(amplifier, f));
    const v = answer(solved.voltages(moving(DIFFERENTIAL)));
    const z = answer(solved.toOutput(at({ out: 1 })));
    const out = v.get('out')!;
    const step = 1e-6;
    const terms = amplifier.terms;
    for (const [i, term] of terms.entries()) {
      const outputWith = (by: number): Complex => {
        const grown = { ...term, g: term.g * (1 + by), c: term.c * (1 + by) };
        const circuit = { ...amplifier, terms: terms.map((t, k) => (k === i ? grown : t)) };
        return voltageAt(circuit, f, moving(DIFFERENTIAL), 'out');
      };
      const [up, down] = [outputWith(step), outputWith(-step)];
      const change = over([up[0] - down[0], up[1] - down[1]], times([2 * step, 0], out));
      const share = shareOf(term, v, z, out, f)!;
      expect(Math.hypot(share[0] - change[0], share[1] - change[1])).toBeLessThan(1e-8);
    }
  });

  it('has no shares where the output is zero', () => {
    const solved = answer(solveAt(commonSource, 0));
    const v = answer(solved.voltages(moving({ in: 0 })));
    const z = answer(solved.toOutput(at({ out: 1 })));
    expect(shareOf(commonSource.terms[0], v, z, v.get('out')!, 0)).toBeUndefined();
  });
});

describe('a voltage source', () => {
  it('moves the node that it ties to a held one', () => {
    const biased = circuitOf(
      { M1: ['out vb vdd vdd', M], RL: ['R out gnd', 50e3] },
      ['vdd', 'vb'],
      { vb: 'vdd' },
    );
    // The gate moves with the supply, so only gds and the load divide it.
    const [ripple] = voltageAt(biased, 0, moving({ vdd: 1 }), 'out');
    expect(ripple).toBeCloseTo(2e-5 / (2e-5 + 1 / 50e3), 12);
    // A question can hold the supply and move the gate alone.
    const [gain] = voltageAt(biased, 0, moving({ vb: 1 }), 'out');
    expect(gain).toBeCloseTo(-1e-3 / (2e-5 + 1 / 50e3), 10);
    expect(voltageAt(biased, 0, moving({ vdd: 1, vb: 0 }), 'vb')).toEqual([0, 0]);
  });

  it('makes one node of the two that it ties, where both are free', () => {
    const parts = { M1: ['x in gnd gnd', M], RL: ['R out gnd', 50e3] } as const;
    const tied = circuitOf(parts, ['in'], { out: 'x' });
    const v = voltagesAt(tied, 0, moving({ in: 1 }));
    expect(v.get('out')).toEqual(v.get('x'));
    expect(v.get('x')![0]).toBeCloseTo(-1e-3 / (2e-5 + 1 / 50e3), 10);
    expect(voltageAt(tied, 0, into('out'), 'x')[0]).toBeCloseTo(1 / (2e-5 + 1 / 50e3), 6);
  });
});

describe('a circuit without an answer', () => {
  const coupled = {
    C1: ['C in g', 1e-12],
    C2: ['C g gnd', 1e-12],
    RL: ['R out gnd', 50e3],
  } as const;

  it('names the gate that no direct current reaches, and its transistor', () => {
    const stage = circuitOf(
      {
        ...coupled,
        M1: ['out g gnd gnd', { ...M, ...CAPS, cgg: 0, cgd: 0, cgs: 0, cdg: 0, csg: 0 }],
      },
      ['in'],
    );
    expect(solveAt(stage, 0)).toEqual({ kind: 'no-path', node: 'g', part: 'M1' });
    // The two capacitors halve the input at any other frequency.
    expect(voltageAt(stage, 1, moving({ in: 1 }), 'g')[0]).toBeCloseTo(0.5, 12);
  });

  it('leaves a node between two capacitors out at DC, and solves the rest', () => {
    const circuit = circuitOf({ ...coupled, RI: ['R in out', 50e3] }, ['in']);
    const v = voltagesAt(circuit, 0, moving({ in: 1 }));
    expect(v.get('out')).toEqual([0.5, 0]);
    expect(v.has('g')).toBe(false);
    const solved = answer(solveAt(circuit, 0));
    expect(solved.toOutput(at({ g: 1 }))).toEqual({ kind: 'no-path', node: 'g' });
    expect(solved.voltages(into('g'))).toEqual({ kind: 'no-path', node: 'g' });
  });

  it('names a node whose voltage the balances leave open', () => {
    // Each transistor of a cross-coupled pair takes exactly the current that the resistor of the other
    // side gives, so any difference between the two nodes stays.
    const latch = (gm: number) =>
      circuitOf(
        {
          M1: ['a b gnd gnd', { gm, gds: 0, gmb: 0 }],
          M2: ['b a gnd gnd', { gm, gds: 0, gmb: 0 }],
          RA: ['R a gnd', 1e3],
          RB: ['R b gnd', 1e3],
        },
        [],
      );
    expect(solveAt(latch(1e-3), 0)).toEqual({ kind: 'singular', node: 'b' });
    expect(voltageAt(latch(0.9e-3), 0, into('a'), 'a')[0]).toBeCloseTo(1e3 / (1 - 0.81), 6);
  });

  it('solves a node of picosiemens beside one of siemens', () => {
    const circuit = circuitOf(
      { RA: ['R in a', 1], RB: ['R a gnd', 1], RC: ['R a b', 1e13], RD: ['R b gnd', 1e13] },
      ['in'],
    );
    expect(voltageAt(circuit, 0, moving({ in: 1 }), 'b')[0]).toBeCloseTo(0.25, 10);
  });

  it('refuses to move a node that no source holds', () => {
    const solved = answer(solveAt(commonSource, 0));
    expect(solved.voltages(moving({ out: 1 }))).toEqual({ kind: 'not-held', node: 'out' });
  });

  it('names the missing capacitance above DC, for a table that has none', () => {
    expect(solveAt(commonSource, 1e6)).toEqual({ kind: 'no-value', part: 'M1', quantity: 'cgg' });
  });
});
