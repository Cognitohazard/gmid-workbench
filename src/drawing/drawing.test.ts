// The drawing of a circuit shows the circuit: each drawing is read back into nodes and compared with the
// parts and nodes that it was made from.

import { describe, expect, it } from 'vitest';
import { drawCircuit, type Drawing, type KeptPlace, type KeptPort } from '.';
import { flatOf } from '../sheet/circuit.fixtures';
import { flatCircuit, type FlatCircuit } from '../sheet/flat';
import { REFS, loadLibrary } from '../sheet/library.fixtures';
import { linesOf } from '../sheet/lines';
import { resolveSheetRefs } from '../sheet/resolve';
import { treeOf } from '../sheet/structure';
import type { SheetDoc } from '../sheet/types';
import { CIRCUITS } from './circuits.fixtures';
import type { PlacedPart } from './symbols';
import { bodiesOf, nodesOf, readBack, touching, unclear } from './readback.fixtures';

const flatOfSheet = (doc: SheetDoc): FlatCircuit =>
  flatCircuit(treeOf(linesOf(resolveSheetRefs(doc, REFS).doc)).levels.values());
const library = loadLibrary().map(({ file, doc }) => ({ name: file, flat: flatOfSheet(doc) }));
const others = Object.entries(CIRCUITS).map(([name, { parts, ports }]) => ({
  name,
  flat: flatOf(parts, ports),
}));
const circuits = [...library, ...others];

const terminals = (d: Drawing): (readonly string[])[] => readBack(d).map((n) => n.terminals);

/** The drawing shows each part once, each node as it is, and each name on the node that has it. */
function expectShows(d: Drawing, flat: FlatCircuit): void {
  const nodes = nodesOf(flat);
  expect(terminals(d)).toEqual(nodes.map((n) => n.terminals));
  readBack(d).forEach(({ names }, i) => {
    for (const name of names) expect(name).toBe(nodes[i].names[0]);
  });
  expect(unclear(d)).toEqual([]);
}

describe.each(circuits)('$name', ({ flat }) => {
  const drawing = drawCircuit(flat);

  it('reads back as the same circuit', () => {
    expectShows(drawing, flat);
    expect(drawing.undrawn).toEqual([...flat.unwired, ...flat.halfWired]);
  });

  it('has room for each name', () => {
    expect(touching(drawing)).toEqual([]);
  });

  it('ends each port at an edge, unless it is a rail', () => {
    const shown = new Set([...drawing.ports, ...drawing.rails].map((e) => e.node));
    const [top] = flat.sheets;
    const used = new Set(nodesOf(flat).flatMap((n) => n.names));
    for (const port of top?.doc.ports ?? []) if (used.has(port)) expect(shown).toContain(port);
  });

  it('shows the body of each transistor', () => {
    const bodies = bodiesOf(drawing);
    for (const { name, wires } of flat.devices)
      wires.forEach(({ b }, i) => {
        expect(bodies.get(wires.length > 1 ? `${name}[${i}]` : name)).toBe(b);
      });
  });

  it('is the same drawing each time', () => {
    expect(drawCircuit(flat)).toEqual(drawing);
  });
});

// Parts that find no row in their gap go to a free place, and long names have no room of their own there.
const { 'more parts between two nodes than there are rows': _full, ...roomy } = CIRCUITS;
it.each(Object.entries(roomy))('%s has room for long names', (_, { parts, ports }) => {
  const long = (w: string): string => (w === 'gnd' ? w : `${w}_node`);
  const longer = (entry: string): string => {
    const [kind, ...nodes] = entry.split(' ');
    return [kind, ...nodes.map((w) => (w === 'idle' ? w : long(w)))].join(' ');
  };
  const all = Object.entries(parts).map(([name, part]) => [`${name}_long`, longer(part)]);
  const flat = flatOf(Object.fromEntries(all), ports.map(long));
  const d = drawCircuit(flat);
  expect(touching(d)).toEqual([]);
  expectShows(d, flat);
});

describe('the places', () => {
  const placesOf = (name: string): Map<string, PlacedPart> => {
    const { parts, ports } = CIRCUITS[name];
    return new Map(drawCircuit(flatOf(parts, ports)).parts.map((p) => [p.part.name, p]));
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
    const d = drawCircuit(flatOf(parts, ports));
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
  it.each(circuits)('leave $name as it is, wherever its parts go', ({ flat }) => {
    const auto = drawCircuit(flat);
    const next = numbers(auto.parts.length + 1);
    for (const far of [3, 15]) {
      const move = (v: number): number => v + Math.round((next() - 0.5) * 2 * far);
      const kept = { parts: new Map<string, KeptPlace>(), ports: new Map<string, KeptPort>() };
      for (const { part, x, y, side } of auto.parts)
        if (next() < 0.5) kept.parts.set(part.name, { x: move(x), y: move(y), side });
      for (const { node, y } of auto.ports)
        if (next() < 0.5)
          kept.ports.set(node, { side: next() < 0.5 ? 'left' : 'right', y: move(y) });
      expectShows(drawCircuit(flat, kept), flat);
    }
  });

  const { parts, ports } = CIRCUITS['an LDO with its bias'];
  const ldo = flatOf(parts, ports);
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
    const old = drawCircuit(flatOf(before, ports));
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

describe('the check that reads a drawing', () => {
  it('finds each line that is missing', () => {
    const { parts, ports } = CIRCUITS['an LDO with its bias'];
    const d = drawCircuit(flatOf(parts, ports));
    const right = readBack(d);
    for (const line of d.lines)
      expect(readBack({ ...d, lines: d.lines.filter((l) => l !== line) })).not.toEqual(right);
  });

  it('takes a line over the terminal of another node as a connection', () => {
    const resistor = (name: string, x: number): Drawing['parts'][number] => {
      const part = { name, kind: 'R', upper: `${name}a`, lower: `${name}b`, either: true } as const;
      return { part, x, y: 5, side: -1 };
    };
    const line = { node: 'a', x1: 0, y1: 3, x2: 20, y2: 3 };
    const d = {
      parts: [resistor('R1', 5), resistor('R2', 15)],
      ...{ lines: [line], dots: [], ports: [], names: [], rails: [], undrawn: [] },
      ...{ left: 0, top: 0, width: 21, height: 11, cost: 0, crossings: [], tight: [] },
    };
    expect(terminals(d)).toEqual([['R1'], ['R1', 'R2'], ['R2']]);
    expect(terminals({ ...d, lines: [] })).toEqual([['R1'], ['R1'], ['R2'], ['R2']]);
  });
});
