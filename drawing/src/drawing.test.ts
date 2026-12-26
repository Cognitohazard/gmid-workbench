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
  type Style,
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

  it('keeps each part at its place where one of them gets another name that is as wide', () => {
    const [first, ...others] = circuit.parts;
    const parts = [{ ...first, name: [...first.name].reverse().join('') }, ...others];
    const places = (d: Drawing): unknown[] => d.parts.map(({ x, y, side }) => [x, y, side]);
    expect(places(drawCircuit({ ...circuit, parts }))).toEqual(places(drawing));
  });
});

// Parts that find no row in their gap go to a free place, and a long name of a node has no room there.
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

it('has room for the name of a part that goes to a free place', () => {
  const circuit = circuitOf({
    M1: 'p b a c vdd',
    R1: 'R b c',
    MLOAD: 'p b c vdd vdd',
    R2: 'R b a',
    M2: 'n a c gnd gnd',
  });
  const d = drawCircuit(circuit);
  expect(touching(d)).toEqual([]);
  expectShows(d, circuit);
});

it('has room for the names of three grounds under one box', () => {
  const ports = ['VDDA', 'GNDA', 'GNDD', 'VSUB'];
  const X1 = 'box adc VDDA:s1:top GNDA:s3:bottom GNDD:s4:bottom VSUB:s5:bottom';
  const circuit = circuitOf({ X1 }, ports);
  const d = drawCircuit(circuit);
  expect(touching(d)).toEqual([]);
  expectShows(d, circuit);
});

it('stands further apart for wide letters than for narrow ones', () => {
  const widthWith = (letter: string): number => {
    const name = (i: number): string => letter.repeat(16) + i;
    const parts = { [name(1)]: 'n a a gnd gnd', [name(2)]: 'n b a gnd gnd', R1: 'R vdd a' };
    return drawCircuit(circuitOf(parts, ['vdd', 'b'])).width;
  };
  expect(widthWith('W')).toBeGreaterThan(widthWith('0'));
  expect(widthWith('0')).toBeGreaterThan(widthWith('l'));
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

  it.each([
    ['a current-mirror amplifier', 'in', 'in_f', 'outwards'],
    ['a fully differential folded cascode with common-mode feedback', 'M1', 'M2', 'outwards'],
    ['an equalizer with a switched resistor and a switched capacitor', 'M1', 'M2', 'outwards'],
    ['a cross-coupled pair on a tail', 'MX1', 'MX2', 'inwards'],
    ['a latch with a reset switch', 'M1', 'M2', 'inwards'],
    ['a latch with a reset switch', 'M3', 'M4', 'inwards'],
  ])('turn both gates of a pair as mirror images, in %s', (name, a, b, way) => {
    const at = placesOf(name);
    const [left, right] = [at.get(a)!, at.get(b)!].sort((p, q) => p.x - q.x);
    expect([left.side, right.side]).toEqual(way === 'outwards' ? [-1, 1] : [1, -1]);
  });

  it('lay a switch and what is in series with it down between the two halves', () => {
    const latch = placesOf('a latch with a reset switch');
    expect(latch.get('M6')!.turned).toBeTruthy();
    const xOf = (name: string): number => latch.get(name)!.x;
    expect(Math.abs(xOf('M6') - (xOf('M1') + xOf('M2')) / 2)).toBeLessThanOrEqual(2);

    const equalizer = placesOf('an equalizer with a switched resistor and a switched capacitor');
    for (const run of [
      ['R3', 'M7', 'R4'],
      ['C3', 'M8', 'C4'],
    ]) {
      const [a, middle, b] = run.map((name) => equalizer.get(name)!);
      expect([a, middle, b].every((p) => p.turned)).toBe(true);
      expect([a.y, b.y]).toEqual([middle.y, middle.y]);
      expect(Math.sign(middle.x - a.x)).toBe(Math.sign(b.x - middle.x));
    }
  });

  it('lay only the switch down, in the middle, where a cascode carries the current of its input', () => {
    const at = placesOf('a cascoded pair with a latch on its tail');
    expect([...at].flatMap(([name, p]) => (p.turned ? [name] : []))).toEqual(['S1']);
    const xOf = (name: string): number => at.get(name)!.x;
    expect(Math.abs(xOf('S1') - (xOf('M1') + xOf('M2')) / 2)).toBeLessThanOrEqual(1);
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

describe('the style', () => {
  const drawn = (name: string, style?: Style): Drawing => {
    const { parts, ports } = CIRCUITS[name];
    return drawCircuit(circuitOf(parts, ports), {}, style);
  };
  /** How far each pair stands from the axis of the first one. */
  const askew = (
    d: Drawing,
    [first, ...others]: readonly (readonly [string, string])[],
  ): number[] => {
    const x = new Map(d.parts.map((p) => [p.part.name, p.x]));
    const middle = ([a, b]: readonly [string, string]): number => (x.get(a)! + x.get(b)!) / 2;
    return others.map((pair) => Math.abs(middle(pair) - middle(first)));
  };
  const folded = 'a folded cascode with one output';
  const pairs = [
    ['in', 'inr'],
    ['pcs', 'pcs_r'],
    ['pcasc', 'pcasc_r'],
    ['ncasc', 'ncasc_r'],
    ['nmir', 'nmir_r'],
  ] as const;

  it('puts the branches of an amplifier with one output around its input pair', () => {
    expect(Math.max(...askew(drawn(folded), pairs))).toBeLessThanOrEqual(2);
    expect(Math.min(...askew(drawn(folded, { symmetry: false }), pairs))).toBeGreaterThan(8);
    const ldo = [
      ['M1', 'M2'],
      ['M3', 'M4'],
      ['M5', 'M6'],
      ['M7', 'M8'],
    ] as const;
    expect(Math.max(...askew(drawn('an LDO with its bias'), ldo))).toBeLessThanOrEqual(2);
  });

  it('does so whatever the names and the order of the parts', () => {
    const parts = Object.entries(CIRCUITS[folded].parts);
    const short = new Map(parts.map(([name], i) => [name, `M${i}`]));
    const circuit = circuitOf(
      Object.fromEntries(parts.map(([name, p]) => [short.get(name)!, p]).reverse()),
      CIRCUITS[folded].ports,
    );
    const renamed = pairs.map(([a, b]) => [short.get(a)!, short.get(b)!] as const);
    expect(Math.max(...askew(drawCircuit(circuit), renamed))).toBeLessThanOrEqual(2);
  });

  it('puts each pair of a mixer over the transistor that is its tail', () => {
    const x = new Map(drawn('a double-balanced mixer').parts.map((p) => [p.part.name, p.x]));
    for (const [a, b, tail] of [
      ['M3', 'M4', 'M1'],
      ['M5', 'M6', 'M2'],
    ])
      expect(Math.abs((x.get(a)! + x.get(b)!) / 2 - x.get(tail)!)).toBeLessThanOrEqual(2);
  });

  it.each([
    [folded, 4],
    ['a fully differential folded cascode with common-mode feedback', 14],
  ])('draws %s with at most %i crossings, and no line through a name', (name, most) => {
    const d = drawn(name);
    expect(d.crossings.length).toBeLessThanOrEqual(most);
    expect(d.tight).toEqual([]);
  });

  const row = {
    parts: { ...{ M0: 'n b b gnd gnd', M1: 'n x b gnd gnd', M2: 'n y b gnd gnd' }, R1: 'R x y' },
    ports: ['b', 'x', 'y'],
  };
  const crossed = (d: Drawing): string[] =>
    d.parts.flatMap((p) => (p.through ? [p.part.name] : []));

  it('joins the gates of a row by one line through the symbols, without a dot at a gate', () => {
    const circuit = circuitOf(row.parts, row.ports);
    const d = drawCircuit(circuit);
    const [middle] = d.parts.filter((p) => p.through);
    expect(crossed(d)).toHaveLength(1);
    const line = d.lines.find((l) => l.node === 'b' && l.y1 === middle.y && l.y2 === middle.y)!;
    expect(Math.min(line.x1, line.x2)).toBeLessThan(middle.x - 2);
    expect(Math.max(line.x1, line.x2)).toBeGreaterThan(middle.x + 2);
    expect(d.dots.filter((o) => o.y === middle.y && Math.abs(o.x - middle.x) <= 2)).toEqual([]);
    expectShows(d, circuit);
    expect(touching(d)).toEqual([]);
    expect(crossed(drawCircuit(circuit, {}, { gateLines: false }))).toEqual([]);
  });

  it('leads no line over a transistor whose body is tied to its source', () => {
    const tied = { ...row.parts, M1: 'n x b s s', M2: 'n y b s s', M0: 'n b b s s', RS: 'R s gnd' };
    const circuit = circuitOf(tied, row.ports);
    const d = drawCircuit(circuit);
    expect(crossed(d)).toEqual([]);
    expectShows(d, circuit);
  });

  it('leaves each gate on a rail apart, so that a transistor still looks connected as a diode', () => {
    const d = drawn(
      'a bandgap with an amplifier that is not known, and a switch of an unknown type',
    );
    expect(crossed(d)).toEqual(['M2']);
    for (const { part, x, y, side } of d.parts)
      if ('gate' in part && part.gate === 'gnd')
        expect(d.lines).toContainEqual({
          node: 'gnd',
          x1: x + 2 * side,
          y1: y,
          ...{ x2: x + 2 * side, y2: y + 3 },
        });
  });

  it('stays when the circuit is drawn again', () => {
    const circuit = circuitOf(row.parts, row.ports);
    const plain = drawCircuit(circuit, {}, { gateLines: false });
    const again = drawAgain(circuit, plain);
    expect([again.style, again.parts, again.lines]).toEqual([
      plain.style,
      plain.parts,
      plain.lines,
    ]);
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

  it('counts each of the equal parts that one symbol stands for', () => {
    const R1 = 'R out gnd';
    const M1 = 'p out in vdd vdd';
    const ports = ['vdd', 'in', 'out'];
    const [one, all] = [circuitOf({ M1, R1 }, ports), circuitOf({ M1, M2: M1, R1 }, ports)];
    const withM2 = one.parts.map((p) =>
      p.name === 'M1' ? ({ ...p, parallel: ['M2'] } as Part) : p,
    );
    expect(faultsOf(drawCircuit({ ...one, parts: withM2 }), all)).toEqual([]);
    expect(faultsOf(drawCircuit(one), all)).not.toEqual([]);
    expect(faultsOf(drawCircuit({ ...one, parts: withM2 }), one)).not.toEqual([]);
  });

  it('takes a line through a symbol at the height of its gate for the line of that gate', () => {
    const parts = { M1: 'n x b gnd gnd', M2: 'n y b gnd gnd', M3: 'n b b gnd gnd' };
    const circuit = circuitOf(parts, ['x', 'y', 'b']);
    const d = drawCircuit(circuit);
    const { x, y } = d.parts.find((p) => p.through)!;
    const over = (node: string, at: number): Drawing => ({
      ...d,
      lines: [...d.lines, { node, x1: x - 3, y1: at, x2: x + 3, y2: at }],
    });
    expect(faultsOf(d, circuit)).toEqual([]);
    expect(faultsOf(over('x', y), circuit)).not.toEqual([]);
    expect(faultsOf(over('b', y + 1), circuit)).not.toEqual([]);
  });

  const resistor = (name: string, x: number): Drawing['parts'][number] => {
    const part = {
      name,
      number: 0,
      kind: 'R',
      upper: `${name}a`,
      lower: `${name}b`,
      either: true,
    } as const;
    return { part, x, y: 5, side: -1 };
  };
  const empty = {
    ...{ lines: [], dots: [], ports: [], names: [], rails: [] },
    ...{ left: 0, top: 0, width: 21, height: 11, cost: 0, crossings: [], tight: [] },
  };

  it('finds a loose end right before the line of another node', () => {
    const line = (y: number, x1 = 0): Drawing['lines'][number] => ({
      node: 'a',
      x1,
      y1: y,
      x2: 20,
      y2: y,
    });
    const d = (...lines: Drawing['lines']): Drawing => ({
      ...empty,
      parts: [resistor('R1', 5)],
      lines,
    });
    expect(touching(d(line(8)))).toEqual(['R1b ends at a line of a']);
    expect(touching(d(line(9)))).toEqual([]);
    const own = { node: 'R1b', x1: 5, y1: 7, x2: 5, y2: 10 };
    expect(touching(d(line(8, 7), own))).toEqual([]);
    // The inner end of a short line at an edge is loose too.
    const short = { node: 'b', x1: 0, y1: 9, x2: 3, y2: 9 };
    const ports = [{ node: 'b', x: 0, y: 9, side: 'left' as const }];
    const beside = { node: 'a', x1: 4, y1: 8, x2: 4, y2: 10 };
    expect(touching({ ...d(short, beside), ports })).toEqual(['b ends at a line of a']);
  });

  it('takes a line over the terminal of another node as a connection', () => {
    const line = { node: 'a', x1: 0, y1: 3, x2: 20, y2: 3 };
    const d = {
      ...empty,
      parts: [resistor('R1', 5), resistor('R2', 15)],
      lines: [line],
    };
    expect(terminals(d)).toEqual([['R1'], ['R1', 'R2'], ['R2']]);
    expect(terminals({ ...d, lines: [] })).toEqual([['R1'], ['R1'], ['R2'], ['R2']]);
  });
});
