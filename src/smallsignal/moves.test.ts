// How far each node moves when a current is a little off, and what holds it. The expected values are hand
// formulas, the direct solution of a circuit whose loops are closed, and what must hold for every circuit.

import { describe, expect, it } from 'vitest';
import { numbersFrom } from '../sheet/file/file.fixtures';
import { CURRENT_ERROR, looseNodes, nodeMoves, type NodeMoves } from './moves';
import type { DrainCurrent, SheetCircuit } from './sheet';
import { answer, circuitOf } from './smallsignal.fixtures';
import { solveAt, type SmallSignalCircuit } from './solve';

type Parts = Parameters<typeof circuitOf>[0];

/** A circuit whose transistors carry these currents, from drain to source, with its feedback loops. */
const carrying = (
  circuit: SmallSignalCircuit,
  currents: Readonly<Record<string, readonly [string, string, number]>>,
  loops: Readonly<Record<string, readonly string[]>> = {},
): SheetCircuit => ({
  ...circuit,
  assumed: new Map(),
  currents: Object.entries(currents).map(([part, [outOf, into, id]]): DrainCurrent => ({
    part,
    outOf,
    into,
    id,
  })),
  loops: new Map(Object.entries(loops)),
});

const byOf = (moves: ReadonlyMap<string, NodeMoves>, node: string, device: string): number =>
  moves.get(node)?.moves.find((move) => move.device === device)?.by ?? 0;

const I = 2e-5;
/** A common-source stage with a current source as its load. */
const stage: Parts = {
  M1: ['out in gnd gnd', { gm: 3e-4, gds: 2e-6 }],
  M2: ['out vb vdd vdd', { gm: 2e-4, gds: 3e-6 }],
};
const stageCurrents = { M1: ['out', 'gnd', I], M2: ['vdd', 'out', I] } as const;
const HELD = ['in', 'vb', 'vdd'];

describe('how far a node moves for 1 % more current in one transistor', () => {
  it('is the error over the output conductances, where only two drains meet', () => {
    const moves = nodeMoves(carrying(circuitOf(stage, HELD), stageCurrents));
    expect([...moves.keys()]).toEqual(['out']);
    const { gds, apart } = moves.get('out')!;
    expect(byOf(moves, 'out', 'M1') / ((-CURRENT_ERROR * I) / 5e-6)).toBeCloseTo(1, 12);
    expect(byOf(moves, 'out', 'M2') / ((CURRENT_ERROR * I) / 5e-6)).toBeCloseTo(1, 12);
    expect(gds).toBeCloseTo(1, 12);
    expect(apart).toBeUndefined();
  });

  it('names the same transistor and the same node in every order of the parts', () => {
    // Two equal stages, so four transistors and two nodes move equally far.
    const halves: Parts = {
      A1: ['x in gnd gnd', { gm: 3e-4, gds: 2e-6 }],
      A2: ['x vb vdd vdd', { gm: 2e-4, gds: 3e-6 }],
      B1: ['y in gnd gnd', { gm: 3e-4, gds: 2e-6 }],
      B2: ['y vb vdd vdd', { gm: 2e-4, gds: 3e-6 }],
    };
    const currents = [
      ['A1', ['x', 'gnd', I]],
      ['A2', ['vdd', 'x', I * (1 + 1e-9)]],
      ['B1', ['y', 'gnd', I]],
      ['B2', ['vdd', 'y', I * (1 + 1e-9)]],
    ] as const;
    for (const order of [currents, [...currents].reverse()]) {
      const circuit = carrying(circuitOf(halves, HELD), Object.fromEntries(order));
      const moves = nodeMoves(circuit);
      expect(['x', 'y'].map((node) => moves.get(node)!.moves[0].device)).toEqual(['A1', 'B1']);
      expect(looseNodes(circuit, moves)).toEqual(['x', 'y']);
    }
  });

  it('is the error over gm at a diode, whose output conductance hardly holds it', () => {
    const diode = circuitOf({ M1: ['g g gnd gnd', { gm: 3e-4, gds: 3e-6 }] }, []);
    const moves = nodeMoves(carrying(diode, { M1: ['g', 'gnd', I] }));
    expect(byOf(moves, 'g', 'M1') / ((-CURRENT_ERROR * I) / 3.03e-4)).toBeCloseTo(1, 12);
    expect(moves.get('g')!.gds).toBeCloseTo(0.01 / 1.01, 12);
  });

  it('counts the output conductances of a cascode twice, and its gm against them', () => {
    // Each side of the output is a cascode, with gm times the square of an output resistance.
    const small = { gm: 3e-4, gds: 1e-6 };
    const cascode = circuitOf(
      {
        M1: ['x in gnd gnd', small],
        MC: ['out vc x x', small],
        M2: ['y vb vdd vdd', small],
        MD: ['out vd y y', small],
      },
      ['in', 'vc', 'vb', 'vd', 'vdd'],
    );
    const moves = nodeMoves(carrying(cascode, { M1: ['x', 'gnd', I], M2: ['vdd', 'y', I] }));
    expect(moves.get('out')!.gds).toBeCloseTo(2, 1);
  });

  it('is nothing at a node that a loop holds alone, and the loop also stops what it causes', () => {
    const second: Parts = {
      ...stage,
      M3: ['o2 out gnd gnd', { gm: 3e-4, gds: 2e-6 }],
      M4: ['o2 vb vdd vdd', { gm: 2e-4, gds: 3e-6 }],
    };
    const currents = { ...stageCurrents, M3: ['o2', 'gnd', I] } as const;
    const open = nodeMoves(carrying(circuitOf(second, HELD), currents));
    const closed = nodeMoves(carrying(circuitOf(second, HELD), currents, { in: ['o2'] }));
    expect(Math.abs(byOf(open, 'o2', 'M1'))).toBeGreaterThan(2);
    expect(byOf(closed, 'o2', 'M1')).toBeCloseTo(0, 12);
    // The first stage gives what the second one lacks.
    expect(byOf(closed, 'out', 'M1')).toBeCloseTo(0, 12);
    expect(byOf(closed, 'out', 'M3') / ((-CURRENT_ERROR * I) / 3e-4)).toBeCloseTo(1, 12);
  });

  it('says how far two nodes move apart where one loop holds their mean', () => {
    const half = (k: string): Parts => ({
      [`M${k}`]: [`o${k} cm gnd gnd`, { gm: 3e-4, gds: 2e-6 }],
      [`L${k}`]: [`o${k} vb vdd vdd`, { gm: 2e-4, gds: 3e-6 }],
    });
    const both = circuitOf({ ...half('p'), ...half('n') }, ['cm', 'vb', 'vdd']);
    const currents = { Mp: ['op', 'gnd', I], Mn: ['on', 'gnd', I] } as const;
    const circuit = carrying(both, currents, { cm: ['op', 'on'] });
    const moves = nodeMoves(circuit);
    const alone = (CURRENT_ERROR * I) / 5e-6;
    for (const [node, other] of [
      ['op', 'on'],
      ['on', 'op'],
    ]) {
      const { moves: all, apart } = moves.get(node)!;
      expect(Math.abs(all[0].by) / (alone / 2)).toBeCloseTo(1, 12);
      expect(apart?.node).toBe(other);
      expect(Math.abs(apart!.by) / alone).toBeCloseTo(1, 12);
    }
    expect(looseNodes(circuit, moves)).toEqual([]);
  });
});

describe('a node that only output conductances hold', () => {
  it('stands once for each cause: the output of two stages, and not the first stage', () => {
    const two = circuitOf(
      {
        ...stage,
        M3: ['o2 out gnd gnd', { gm: 3e-4, gds: 2e-6 }],
        M4: ['o2 vb vdd vdd', { gm: 2e-4, gds: 3e-6 }],
      },
      HELD,
    );
    const circuit = carrying(two, { ...stageCurrents, M3: ['o2', 'gnd', I] });
    const moves = nodeMoves(circuit);
    expect(moves.get('out')!.gds).toBeCloseTo(1, 12);
    expect(looseNodes(circuit, moves)).toEqual(['o2']);
  });

  it('stands for each of two stages that have nothing in common', () => {
    const apart = circuitOf(
      {
        ...stage,
        M3: ['o2 in gnd gnd', { gm: 3e-4, gds: 2e-6 }],
        M4: ['o2 vb vdd vdd', { gm: 2e-4, gds: 2e-6 }],
      },
      HELD,
    );
    const circuit = carrying(apart, { ...stageCurrents, M3: ['o2', 'gnd', I] });
    expect(looseNodes(circuit, nodeMoves(circuit))).toEqual(['o2', 'out']);
  });

  it('needs a move above 10 mV, because a transistor in triode is a resistor', () => {
    const low = circuitOf({ M1: ['out in gnd gnd', { gm: 1e-4, gds: 1e-3 }] }, ['in']);
    const circuit = carrying(low, { M1: ['out', 'gnd', I] });
    const moves = nodeMoves(circuit);
    expect(moves.get('out')!.gds).toBeCloseTo(1, 12);
    expect(looseNodes(circuit, moves)).toEqual([]);
  });
});

/** A random circuit of transistors and resistors, with the nodes that nothing outside holds. */
function randomCircuit(seed: number): {
  parts: Parts;
  currents: Record<string, [string, string, number]>;
} {
  const next = numbersFrom(seed);
  const all = ['a', 'b', 'c', 'd', 'gnd', 'vdd', 'p1', 'p2'];
  const pick = (from: readonly string[]): string => from[Math.floor(next() * from.length)];
  const parts: Record<string, Parts[string]> = {};
  const currents: Record<string, [string, string, number]> = {};
  for (let i = 0; i < 8; i++) {
    const [d, s] = [pick(all.slice(0, 6)), pick(all.slice(0, 6))];
    if (d === s) continue;
    const gm = 1e-5 * 10 ** (2 * next());
    parts[`M${i}`] = [`${d} ${pick(all)} ${s} gnd`, { gm, gds: gm / 50, gmb: gm / 5 }];
    currents[`M${i}`] = [d, s, gm / 10];
  }
  // One path to a source for each node, so that every one has a voltage.
  for (const node of ['a', 'b', 'c', 'd'])
    parts[`R${node}`] = [`R ${node} gnd`, 1e4 * 10 ** (2 * next())];
  // Each port of a loop drives a transistor, or it couldn't hold anything.
  for (const port of ['p1', 'p2'])
    parts[port] = [`${pick(['a', 'b'])} ${port} gnd gnd`, { gm: 1e-4, gds: 1e-6 }];
  return { parts, currents };
}

const SEEDS = Array.from({ length: 200 }, (_, i) => i);
const LOOPS = { p1: ['a', 'b'], p2: ['c'] };

describe('in random circuits', () => {
  it.each([
    ['without loops', {}],
    ['with one loop', { p1: ['b'] }],
    ['with two loops, one of them on two nodes', LOOPS],
  ])('the shares of all conductances add up to 1, %s', (_, loops) => {
    let count = 0;
    for (const seed of SEEDS) {
      const { parts, currents } = randomCircuit(seed);
      const circuit = circuitOf(parts, ['p1', 'p2', 'vdd']);
      // With every conductance counted as one of an output, their share is the sum of all.
      const terms = circuit.terms.map((term) => ({ ...term, quantity: 'gds' }));
      for (const [node, { gds, moves }] of nodeMoves(
        carrying({ ...circuit, terms }, currents, loops),
      )) {
        // A loop leaves only rounding at a node that it holds alone.
        if (Math.abs(moves[0].by) < 1e-9) continue;
        expect(gds, `${seed} ${node}`).toBeCloseTo(1, 4);
        count++;
      }
    }
    expect(count).toBeGreaterThan(200);
  });

  it('the port of each loop moves so that the mean of its nodes stays', () => {
    let count = 0;
    for (const seed of SEEDS) {
      const { parts, currents } = randomCircuit(seed);
      const circuit = circuitOf(parts, ['p1', 'p2', 'vdd']);
      const moves = nodeMoves(carrying(circuit, currents, LOOPS));
      if (!moves.size) continue;
      const solved = answer(solveAt(circuit, 0));
      for (const [part, [d, s, id]] of Object.entries(currents)) {
        const error = CURRENT_ERROR * id;
        // The two ports that put the nodes where they are, from the moves of two nodes.
        const at = (port?: string) =>
          answer(
            solved.voltages(
              port
                ? { moves: new Map([[port, 1]]) }
                : {
                    currents: new Map([
                      [d, [-error, 0]],
                      [s, [error, 0]],
                    ]),
                  },
            ),
          );
        const [open, p1, p2] = [at(), at('p1'), at('p2')];
        const v = (of: typeof open, node: string): number => of.get(node)?.[0] ?? 0;
        const mean = (of: typeof open): number => (v(of, 'a') + v(of, 'b')) / 2;
        const det = mean(p1) * v(p2, 'c') - mean(p2) * v(p1, 'c');
        const x = (-mean(open) * v(p2, 'c') + mean(p2) * v(open, 'c')) / det;
        const y = (-mean(p1) * v(open, 'c') + mean(open) * v(p1, 'c')) / det;
        for (const node of ['a', 'b', 'c', 'd']) {
          const expected = v(open, node) + x * v(p1, node) + y * v(p2, node);
          const scale = Math.max(Math.abs(v(open, node)), Math.abs(x * v(p1, node)), 1e-6);
          expect(Math.abs(byOf(moves, node, part) - expected) / scale).toBeLessThan(1e-6);
          count++;
        }
      }
    }
    expect(count).toBeGreaterThan(1000);
  });
});

describe('a circuit that leaves its operating point by itself', () => {
  const latch: Parts = {
    M1: ['a b gnd gnd', { gm: 3e-4, gds: 2e-6 }],
    M2: ['b a gnd gnd', { gm: 3e-4, gds: 2e-6 }],
    Ra: ['R a vdd', 5e4],
    Rb: ['R b vdd', 5e4],
  };
  const currents = { M1: ['a', 'gnd', I], M2: ['b', 'gnd', I] } as const;

  it('gives no move for a latch in its middle state, also with a loop elsewhere', () => {
    expect(nodeMoves(carrying(circuitOf(latch, ['vdd']), currents)).size).toBe(0);
    const beside = circuitOf({ ...latch, ...stage }, HELD);
    const all = { ...currents, ...stageCurrents };
    expect(nodeMoves(carrying(beside, all, { in: ['out'] })).size).toBe(0);
  });

  it('gives one where the loop gain of the latch is below 1', () => {
    const weak = { ...latch, Ra: ['R a vdd', 1e3], Rb: ['R b vdd', 1e3] } as const;
    expect(nodeMoves(carrying(circuitOf(weak, ['vdd']), currents)).size).toBe(2);
  });
});
