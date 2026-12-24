// The drawing of a circuit shows the circuit: each drawing is read back into nodes and compared with the
// parts and nodes that it was made from.

import { describe, expect, it } from 'vitest';
import {
  drawAgain,
  drawCircuit,
  type Circuit,
  type Drawing,
  type KeptPlace,
  type KeptPort,
  type Part,
} from '.';
import { CIRCUITS, circuitOf } from './circuits.fixtures';
import { terminalsIn, type Transistor } from './parts';
import { faultsOf, readBack, touching } from './readback';
import { nameBox, type PlacedPart } from './symbols';

const circuits = Object.entries(CIRCUITS).map(([name, { parts, ports }]) => ({
  name,
  circuit: circuitOf(parts, ports),
}));

const terminals = (d: Drawing): (readonly string[])[] => readBack(d).map((n) => n.terminals);

const expectShows = (d: Drawing, circuit: Circuit): void => {
  expect(d.parts.length).toBe(circuit.parts.length);
  expect(faultsOf(d, circuit)).toEqual([]);
};

describe.each(circuits)('$name', ({ circuit }) => {
  const drawing = drawCircuit(circuit);

  it('reads back as the same circuit', () => {
    expectShows(drawing, circuit);
  });

  it('has room for each name', () => {
    expect(touching(drawing)).toEqual([]);
  });

  it('is the same drawing each time', () => {
    expect(drawCircuit(circuit)).toEqual(drawing);
  });
});

// Parts that find no row in their gap go to a free place, and long names have no room of their own there.
const { 'more parts between two nodes than there are rows': _full, ...roomy } = CIRCUITS;
it.each(Object.entries(roomy))('%s has room for long names', (_, { parts, ports }) => {
  const long = (w: string): string => (w === 'gnd' ? w : `${w}_node`);
  const circuit: Circuit = {
    parts: circuitOf(parts).parts.map((p): Part => {
      const name = `${p.name}_long`;
      if (p.kind === 'box')
        return { ...p, name, terminals: p.terminals.map((t) => ({ ...t, node: long(t.node) })) };
      if ('between' in p) return { ...p, name, between: [long(p.between[0]), long(p.between[1])] };
      const nodes = terminalsIn(p).map(([t, w]) => [t, long(w)]);
      return { ...p, name, ...Object.fromEntries(nodes) };
    }),
    ports: ports.map(long),
  };
  const d = drawCircuit(circuit);
  expect(touching(d)).toEqual([]);
  expectShows(d, circuit);
});

it.each(Object.entries(roomy))('%s has room for values', (_, { parts, ports }) => {
  const circuit: Circuit = {
    parts: circuitOf(parts).parts.map((p): Part =>
      p.kind === 'box' ? p : { ...p, room: 9, ...('between' in p ? { label: 'a load' } : {}) },
    ),
    ports,
    rooms: Object.fromEntries(ports.map((w) => [w, 8])),
  };
  const d = drawCircuit(circuit);
  expect(touching(d)).toEqual([]);
  expectShows(d, circuit);
  for (const p of d.parts) {
    expect(nameBox(p).x1).toBeGreaterThanOrEqual(d.left);
    expect(nameBox(p).x2).toBeLessThanOrEqual(d.left + d.width - 1);
  }
});

describe('the places', () => {
  const placesOf = (name: string): Map<string, PlacedPart> => {
    const { parts, ports } = CIRCUITS[name];
    return new Map(drawCircuit(circuitOf(parts, ports)).parts.map((p) => [p.part.name, p]));
  };

  it('put the two sides of a differential circuit around one axis', () => {
    const at = placesOf('a comparator with a clocked latch');
    const middle = (a: string, b: string): number => (at.get(a)!.x + at.get(b)!.x) / 2;
    for (const [a, b] of [
      ['M3', 'M4'],
      ['M5', 'M6'],
      ['S1', 'S2'],
      ['S3', 'S4'],
    ])
      expect(Math.abs(middle(a, b) - middle('M1', 'M2'))).toBeLessThanOrEqual(2);
    expect(Math.abs(at.get('M7')!.x - middle('M1', 'M2'))).toBeLessThanOrEqual(1);
  });

  it('turn the gates of a differential pair outwards, and those of a mirror to each other', () => {
    const at = placesOf('an LDO with its bias');
    const side = (a: string, b: string): number =>
      at.get(a)!.side * Math.sign(at.get(b)!.x - at.get(a)!.x);
    expect([side('M1', 'M2'), side('M2', 'M1')]).toEqual([-1, -1]);
    expect([side('M3', 'M5'), side('M5', 'M3')]).toEqual([1, 1]);
  });

  it('put a source at the supply above and one at ground below', () => {
    const at = placesOf('an LDO with its bias');
    const rowOf = (name: string): number => at.get(name)!.y;
    expect(rowOf('M3')).toBe(rowOf('MP'));
    expect(rowOf('M3')).toBeLessThan(rowOf('M1'));
    expect(rowOf('M1')).toBeLessThan(rowOf('MT'));
    expect(rowOf('R1')).toBeLessThan(rowOf('R2'));
    expect(at.get('R1')!.x).toBe(at.get('MP')!.x);
  });

  it('take a bias current in at the left', () => {
    const { parts, ports } = CIRCUITS['an LDO with its bias'];
    const d = drawCircuit(circuitOf(parts, ports));
    const first = d.parts.reduce((a, b) => (b.x < a.x ? b : a));
    expect(first.part.name).toBe('MB');
    expect(d.ports.find((p) => p.node === 'ib')!.side).toBe('left');
  });
});

/** Numbers from 0 to 1 that look random and are the same in each run. */
function numbers(seed: number): () => number {
  let n = seed;
  return () => (n = (n * 48271) % 2147483647) / 2147483647;
}

describe('kept places', () => {
  it.each(circuits)('leave $name as it is, wherever its parts go', ({ circuit }) => {
    const auto = drawCircuit(circuit);
    const next = numbers(auto.parts.length + 1);
    for (const far of [2, 3, 6, 10, 15, 25]) {
      const move = (v: number): number => v + Math.round((next() - 0.5) * 2 * far);
      const kept = { parts: new Map<string, KeptPlace>(), ports: new Map<string, KeptPort>() };
      for (const { part, x, y, side } of auto.parts)
        if (next() < 0.5) kept.parts.set(part.name, { x: move(x), y: move(y), side });
      for (const { node, y } of auto.ports)
        if (next() < 0.5)
          kept.ports.set(node, { side: next() < 0.5 ? 'left' : 'right', y: move(y) });
      expectShows(drawCircuit(circuit, kept), circuit);
    }
  });

  const { parts, ports } = CIRCUITS['an LDO with its bias'];
  const ldo = circuitOf(parts, ports);
  const auto = drawCircuit(ldo);
  const placeOf = (d: Drawing, name: string): KeptPlace => {
    const { x, y, side } = d.parts.find((p) => p.part.name === name)!;
    return { x, y, side };
  };

  it('move one part and leave the others where they were', () => {
    const { x, y } = placeOf(auto, 'MP');
    const parts = new Map([['MP', { x: x + 20, y: y - 12, side: 1 as const }]]);
    const moved = drawCircuit(ldo, { parts });
    expect(placeOf(moved, 'MP')).toEqual({ x: x + 20, y: y - 12, side: 1 });
    expect(moved.top).toBeLessThan(0);
    for (const { part } of auto.parts)
      if (part.name !== 'MP') expect(placeOf(moved, part.name)).toEqual(placeOf(auto, part.name));
  });

  it('stay when the circuit gets a new part, which takes a free place', () => {
    const { R2, ...before } = parts;
    const old = drawCircuit(circuitOf(before, ports));
    const kept = new Map(old.parts.map((p) => [p.part.name, placeOf(old, p.part.name)]));
    const now = drawCircuit(ldo, { parts: kept });
    expect(R2).toBeDefined();
    for (const name of kept.keys()) expect(placeOf(now, name)).toEqual(kept.get(name));
    expectShows(now, ldo);
  });

  it('put a part that is set on another one beside it', () => {
    const on = placeOf(auto, 'M3');
    const both = new Map([
      ['M3', on],
      ['M5', on],
    ]);
    const d = drawCircuit(ldo, { parts: both });
    expect(placeOf(d, 'M3')).toEqual(on);
    expect(Math.hypot(placeOf(d, 'M5').x - on.x, placeOf(d, 'M5').y - on.y)).toBeLessThan(15);
    expectShows(d, ldo);
  });

  it.each(circuits)('stay when the type of a transistor of $name is known', ({ circuit }) => {
    const is = (p: Part): p is Transistor => 'g' in p;
    for (const { name } of circuit.parts.filter(is).slice(0, 4)) {
      const open = circuit.parts.map((p) => (is(p) && p.name === name ? { ...p, kind: 'mos' } : p));
      const before = drawCircuit({ ...circuit, parts: open as Part[] });
      const now = drawAgain(circuit, before);
      expectShows(now, circuit);
      const uppers = (d: Drawing): Map<string, unknown> =>
        new Map(d.parts.map(({ part }) => [part.name, 'upper' in part && part.upper]));
      const stays = circuit.parts.every(
        (p) => JSON.stringify(placeOf(now, p.name)) === JSON.stringify(placeOf(before, p.name)),
      );
      if (!stays) {
        expect(now).toEqual(drawCircuit(circuit));
        expect(uppers(now)).not.toEqual(uppers(before));
      }
    }
  });

  it('are given up where current passes a transistor the other way', () => {
    const of = (kind: 'mos' | 'n' | 'p'): Circuit => ({
      parts: [
        { name: 'M1', kind, d: 'out', g: 'in', s: 'vdd', b: 'vdd' },
        { name: 'R1', kind: 'R', between: ['out', 'gnd'] },
      ],
      ports: ['vdd', 'in', 'out'],
    });
    const before = drawCircuit(of('mos'));
    expect(placeOf(drawAgain(of('p'), before), 'M1')).toEqual(placeOf(before, 'M1'));
    expect(drawAgain(of('n'), before)).toEqual(drawCircuit(of('n')));
  });

  it('ignore a name that the circuit does not have', () => {
    const parts = new Map([['M99', { x: 0, y: 0 }]]);
    const ports = new Map([['nowhere', { side: 'left' as const, y: 4 }]]);
    expect(drawCircuit(ldo, { parts, ports })).toEqual(auto);
  });

  it('move one port and leave the parts where they were', () => {
    for (const y of [9, auto.height + 6]) {
      const d = drawCircuit(ldo, { ports: new Map([['vout', { side: 'left', y }]]) });
      expect(d.ports.find((p) => p.node === 'vout')).toMatchObject({ side: 'left', x: d.left, y });
      expect(d.parts).toEqual(auto.parts);
      expectShows(d, ldo);
    }
  });

  it('put a port that is set on another one at the nearest free row', () => {
    const at = { side: 'right' as const, y: 12 };
    const both = new Map([
      ['vout', at],
      ['vref', at],
    ]);
    const d = drawCircuit(ldo, { ports: both });
    const rowOf = (node: string): number => d.ports.find((p) => p.node === node)!.y;
    expect(rowOf('vout')).toBe(12);
    expect(Math.abs(rowOf('vref') - 12)).toBe(2);
    expectShows(d, ldo);
  });
});

describe('a circuit with 60 transistors', () => {
  it('is drawn as it is, with a shorter search', { timeout: 60_000 }, () => {
    // Twelve amplifiers in a chain, each with its output on its own input.
    const chain = Array.from({ length: 12 }, (_, i) => {
      const [on, out] = [`n${i}`, `n${i + 1}`];
      return {
        [`MA${i}`]: `n a${i} ${on} t${i} gnd`,
        [`MB${i}`]: `n ${out} ${out} t${i} gnd`,
        [`MC${i}`]: `p a${i} a${i} vdd vdd`,
        [`MD${i}`]: `p ${out} a${i} vdd vdd`,
        [`ME${i}`]: `n t${i} ib gnd gnd`,
      };
    });
    const circuit = circuitOf(Object.assign({}, ...chain), ['vdd', 'ib', 'n0', 'n12']);
    const drawing = drawCircuit(circuit);
    expect(drawing.parts).toHaveLength(60);
    expect(faultsOf(drawing, circuit)).toEqual([]);
    expect(touching(drawing)).toEqual([]);
  });
});

describe('the check that reads a drawing', () => {
  it('finds each line that is missing', () => {
    const { parts, ports } = CIRCUITS['an LDO with its bias'];
    const d = drawCircuit(circuitOf(parts, ports));
    const right = readBack(d);
    for (const line of d.lines)
      expect(readBack({ ...d, lines: d.lines.filter((l) => l !== line) })).not.toEqual(right);
  });

  const base = { Q1: 'npn vcc in e sub', RE: 'R e gnd', RC: 'R vcc in' };
  it.each([
    ['a diode the other way round', { D1: 'D e gnd' }, { D1: 'D gnd e' }],
    ['a voltage source the other way round', { V1: 'V e gnd' }, { V1: 'V gnd e' }],
    ['another substrate', {}, { Q1: 'npn vcc in e gnd' }],
    ['the emitter and the collector exchanged', {}, { Q1: 'npn e in vcc sub' }],
    ['the terminals of a box exchanged', { X1: 'box x e in' }, { X1: 'box x in e' }],
  ])('finds %s', (_, more, other) => {
    const ports = ['vcc', 'in', 'sub'];
    const [right, wrong] = [
      { ...base, ...more },
      { ...base, ...more, ...other },
    ].map((parts) => circuitOf(parts, ports));
    expect(faultsOf(drawCircuit(right), right)).toEqual([]);
    expect(faultsOf(drawCircuit(right), wrong)).not.toEqual([]);
  });

  it('takes a line over the terminal of another node as a connection', () => {
    const resistor = (name: string, x: number): Drawing['parts'][number] => {
      const part = { name, kind: 'R', upper: `${name}a`, lower: `${name}b`, either: true } as const;
      return { part, x, y: 5, side: -1 };
    };
    const line = { node: 'a', x1: 0, y1: 3, x2: 20, y2: 3 };
    const d = {
      parts: [resistor('R1', 5), resistor('R2', 15)],
      ...{ lines: [line], dots: [], ports: [], names: [], rails: [] },
      ...{ left: 0, top: 0, width: 21, height: 11, cost: 0, crossings: [], tight: [] },
    };
    expect(terminals(d)).toEqual([['R1'], ['R1', 'R2'], ['R2']]);
    expect(terminals({ ...d, lines: [] })).toEqual([['R1'], ['R1'], ['R2'], ['R2']]);
  });
});
