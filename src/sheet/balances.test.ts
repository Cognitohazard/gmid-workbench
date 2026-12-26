// The currents at each node of a circuit, and how each balance changes with the node voltages. The
// expected rows are worked by hand from Kirchhoff's current law.

import { describe, expect, it } from 'vitest';
import {
  balanceChanges,
  currentsAt,
  freeNodes,
  nodeRules,
  nodesWithoutCurrent,
  type SlopeName,
} from './balances';
import { flatOf } from './circuit.fixtures';
import type { FlatCircuit } from './flat';
import { atomPoly, canon, normalizeSrc, type Poly } from './linear';

const ALL: ReadonlySet<SlopeName> = new Set(['gm', 'gds', 'gmb']);

/** The balances of `flat` with sources on the nodes `held`, for tables with the slopes `has`. */
const changes = (
  flat: FlatCircuit,
  held: readonly string[],
  lines: readonly Poly[] = [],
  has: ReadonlySet<SlopeName> = ALL,
) => balanceChanges({ flat, held: new Set(held), lines, currentOf: () => 1e-5 }, () => has);

/** Its rows with each entry written out: `{ out: { out: '1*gds(m)' } }`. */
function rowsOf(...args: Parameters<typeof changes>): Record<string, Record<string, string>> {
  const { rows } = changes(...args);
  return Object.fromEntries(
    [...rows].map(([row, r]) => [row, Object.fromEntries([...r].map(([w, p]) => [w, canon(p)]))]),
  );
}

describe('the currents at each node', () => {
  it('lists each drain and source, and each end of a resistor and a source, with its direction', () => {
    const flat = flatOf({
      n: 'n out in gnd gnd',
      p: 'p out bias vdd vdd',
      r: 'R out x',
      i: 'I x gnd',
      c: 'C out gnd',
    });
    const at = Object.fromEntries(
      [...currentsAt(flat)].map(([w, cs]) => [w, cs.map((c) => `${c.into} ${c.terminal}`)]),
    );
    expect(at).toEqual({
      out: ['-1 n.d', '1 p.d', '-1 r'],
      gnd: ['1 n.s', '1 i'],
      vdd: ['-1 p.s'],
      x: ['1 r', '-1 i'],
    });
  });

  it('leaves out a resistor in series with a capacitor, and names each transistor of a pair', () => {
    const flat = flatOf({ Ma: 'n a in t gnd', Mb: 'n b in t gnd', rz: 'R a z idle', c: 'C z b' });
    expect([...currentsAt(flat).keys()]).toEqual(['a', 't', 'b']);
    expect(
      currentsAt(flat)
        .get('t')!
        .map((c) => c.terminal),
    ).toEqual(['Ma.s', 'Mb.s']);
  });
});

describe('the nodes without a direct current', () => {
  const without = (parts: Record<string, string>, ports?: string[]): string[] =>
    [...nodesWithoutCurrent(flatOf({ m: 'n d g gnd gnd', rl: 'R vdd d', ...parts }, ports))].sort();

  it('are those that resistors join to the circuit at one node, behind a gate', () => {
    expect(without({ r1: 'R g d' })).toEqual(['g']);
    expect(without({ r1: 'R g d', r2: 'R d g' })).toEqual(['g']);
    expect(without({ r1: 'R g x', r2: 'R x d' })).toEqual(['g', 'x']);
  });

  it('are none where a current passes the resistors', () => {
    expect(without({ r1: 'R g d', r2: 'R g gnd' })).toEqual([]);
    // A current runs from the drain to ground past x, and none runs from x to the gate.
    expect(without({ r1: 'R g x', r2: 'R x d', r3: 'R x gnd' })).toEqual(['g']);
    expect(without({ r1: 'R g d', i: 'I g gnd' })).toEqual([]);
    expect(without({ r1: 'R g d', x: 'X g' })).toEqual([]);
  });
});

describe('a node between the known voltages of a circuit', () => {
  /** The node that lets `wire` pass the known voltages on each side, with the source or the part that
   *  takes it there. Ground, the supply and the gate bias are known. */
  const free = (
    parts: Record<string, string>,
    wire: string,
    { value = 1e-5, ports = [] }: { value?: number; ports?: string[] } = {},
  ): Record<string, string | undefined> => {
    const flat = flatOf(parts, ports);
    const currentOf = (): number | undefined => (Number.isNaN(value) ? undefined : value);
    const freeFrom = freeNodes(flat, currentOf, () => 1);
    const keeps = (w: string) => ['gnd', 'vdd', 'in'].includes(w) || undefined;
    const at = (side: 'below' | 'above'): string | undefined => {
      const x = freeFrom(wire, side, keeps);
      return x && [x.wire, x.source?.element.name ?? x.part ?? []].flat().join(' ');
    };
    return { below: at('below'), above: at('above') };
  };
  const pair = { m: 'n x in tail gnd', load: 'p x x vdd vdd' };

  it('is kept there by the transistors on the way to them', () => {
    expect(free({ ...pair, sink: 'n tail in gnd gnd' }, 'tail')).toEqual({});
    const cascode = { c: 'n y in a gnd', m: 'n a in tail gnd', sink: 'n tail in gnd gnd' };
    expect(free({ ...cascode, load: 'p y in vdd vdd' }, 'a')).toEqual({});
  });

  it('is free where only a current source takes its current, there or further on', () => {
    expect(free({ ...pair, i: 'I tail gnd' }, 'tail')).toEqual({ below: 'tail i' });
    const cascode = { c: 'n y in a gnd', load: 'p y in vdd vdd', m: 'n a in tail gnd' };
    expect(free({ ...cascode, i: 'I tail gnd' }, 'a')).toEqual({ below: 'tail i' });
    // Turned round, the source brings current, and nothing takes it.
    expect(free({ ...pair, i: 'I tail gnd' }, 'tail', { value: -1e-5 })).toEqual({ below: 'tail' });
  });

  it('is kept by resistors, unless a source pushes current past them', () => {
    const follower = { m: 'n vdd in out gnd', r: 'R out mid', s: 'R mid gnd' };
    expect(free(follower, 'out')).toEqual({});
    expect(free({ ...follower, i: 'I mid gnd' }, 'out')).toEqual({ below: 'mid i' });
    expect(free({ ...follower, i: 'I vdd mid' }, 'out')).toEqual({});
    // A source with no known value can push either way. The transistor still keeps the node below vdd.
    expect(free({ ...follower, i: 'I vdd out' }, 'out', { value: NaN })).toEqual({
      below: 'out i',
    });
    expect(free({ r: 'R vdd out', s: 'R out gnd', i: 'I vdd out' }, 'out')).toEqual({
      above: 'out i',
    });
  });

  it('is free where a part that is not supported is on it, there or further on', () => {
    const parts = { ...pair, sink: 'n tail in gnd gnd', q: 'X tail b gnd' };
    expect(free(parts, 'tail')).toEqual({ below: 'tail q', above: 'tail q' });
    expect(free({ ...pair, q: 'X tail b gnd' }, 'x')).toEqual({ below: 'tail q' });
  });

  it('is free where nothing brings current to it, and where something outside can', () => {
    expect(free({ m: 'n vdd g gnd gnd' }, 'g')).toEqual({ below: 'g', above: 'g' });
    const divided = { r: 'R port g', m: 'n vdd g gnd gnd' };
    expect(free(divided, 'g', { ports: ['port'] })).toEqual({
      below: 'port',
      above: 'port',
    });
    // Two transistors that join the same two nodes in both directions.
    expect(free({ a: 'n p in q gnd', b: 'n q in p gnd' }, 'p')).toEqual({ below: 'p', above: 'p' });
  });
});

describe('a port that no source holds', () => {
  const fed = (parts: Record<string, string>, ports: string[], i = 1e-5): string[] => {
    const rules = nodeRules(flatOf(parts, ports), () => i);
    return ports.filter((w) => rules.get(w)?.rule === 'fed');
  };

  it('is fed from outside where every current of the sheet flows one way', () => {
    // The supply of a bias diode gives its current. At the gate line the current arrives and the
    // diode takes it.
    const bias = { ref: 'I vdd vb', m: 'n vb vb gnd gnd' };
    expect(fed(bias, ['vdd', 'vb'])).toEqual(['vdd']);
    // With a negative value the same source draws from the gate line, as the diode does.
    expect(fed(bias, ['vdd', 'vb'], -1e-5)).toEqual(['vdd', 'vb']);
    // The output of a mirror, for both channel types. No current reaches its gate line.
    expect(fed({ m: 'n out vb gnd gnd' }, ['out', 'vb'])).toEqual(['out']);
    expect(fed({ m: 'p out vb vdd vdd' }, ['out', 'vdd'])).toEqual(['out', 'vdd']);
  });

  it('balances where currents can arrive and leave, and where a resistor is on it', () => {
    expect(fed({ n: 'n out in gnd gnd', p: 'p out in vdd vdd' }, ['out'])).toEqual([]);
    expect(fed({ casc: 'n a vb out gnd', in: 'n out in gnd gnd' }, ['out'])).toEqual([]);
    // A resistor to ground can carry the current of the transistor.
    expect(fed({ n: 'p out in vdd vdd', r: 'R out gnd' }, ['out'])).toEqual([]);
  });

  it('is fed from outside through a resistor too', () => {
    // The source of a follower can only bring current, so the port behind the resistor takes it.
    const follower = { m: 'n vdd in s gnd', r: 'R s out' };
    expect(fed(follower, ['out'])).toEqual(['out']);
    // An input that reaches a gate through a resistor.
    expect(fed({ m: 'n gnd g gnd gnd', r: 'R in g' }, ['in'])).toEqual(['in']);
  });

  it('is an unknown with no balance where it is fed, and any other node has one', () => {
    const parts = { m: 'n out vb gnd gnd' };
    const port = changes(flatOf(parts, ['out']), ['vb']);
    expect([port.unknowns, [...port.rows.keys()]]).toEqual([['out'], []]);
    const inner = changes(flatOf(parts), ['vb']);
    expect([inner.unknowns, [...inner.rows.keys()]]).toEqual([['out'], ['out']]);
  });
});

describe('how the currents of a node are read', () => {
  const rules = (parts: Record<string, string>, ports: string[] = []): Record<string, string> =>
    Object.fromEntries(
      [...nodeRules(flatOf(parts, ports), () => 1e-5)].map(([w, r]) => [w, r.rule]),
    );

  it('is stuck where all currents flow one way and nothing carries them on', () => {
    // A tail node with no tail transistor.
    expect(rules({ a: 'n gnd ia t gnd', b: 'n gnd ib t gnd' })).toEqual({
      gnd: 'held',
      t: 'stuck',
    });
    // The same node with a tail, and with a resistor to ground.
    expect(rules({ a: 'n gnd ia t gnd', tail: 'n t vb gnd gnd' }).t).toBe('balanced');
    expect(rules({ a: 'n gnd ia t gnd', r: 'R t gnd' }).t).toBe('balanced');
    // A current source that brings current to a source terminal.
    expect(rules({ a: 'n gnd ia t gnd', i: 'I gnd t' }).t).toBe('stuck');
    expect(rules({ a: 'n gnd ia t gnd', i: 'I t gnd' }).t).toBe('balanced');
  });

  it('is fed at the end of a resistor that nothing else is on, and at a port behind one', () => {
    const open = { a: 'n gnd ia s gnd', r: 'R s x' };
    expect(rules(open)).toEqual({ gnd: 'held', s: 'balanced', x: 'fed' });
    expect(rules(open, ['x'])).toEqual({ gnd: 'held', s: 'balanced', x: 'fed' });
  });
});

describe('how each balance changes with the node voltages', () => {
  it('writes a cascode and its load as an analog designer does', () => {
    // At x: gds of `in`, and the cascode seen from its source. At out: the cascode and the resistor.
    const flat = flatOf({ in: 'n x vin gnd gnd', casc: 'n out vb x gnd', load: 'R vdd out' });
    expect(rowsOf(flat, ['vin', 'vb', 'vdd'])).toEqual({
      x: { x: '1*gds(casc) + 1*gds(in) + 1*gm(casc) + 1*gmb(casc)', out: '-1*gds(casc)' },
      out: { out: '1*1/load + 1*gds(casc)', x: '-1*gds(casc) + -1*gm(casc) + -1*gmb(casc)' },
    });
  });

  it('gives a p-channel transistor the signs of an n-channel one', () => {
    const flat = flatOf({ m: 'p d g s b' });
    expect(rowsOf(flat, ['b'])).toEqual({
      d: { g: '1*gm(m)', d: '1*gds(m)', s: '-1*gds(m) + -1*gm(m) + -1*gmb(m)' },
      s: { g: '-1*gm(m)', d: '-1*gds(m)', s: '1*gds(m) + 1*gm(m) + 1*gmb(m)' },
    });
  });

  it('gives a diode the sum of gm and gds, and leaves out a slope that a table lacks', () => {
    const flat = flatOf({ m: 'n a a gnd gnd' });
    expect(rowsOf(flat, [])).toEqual({ a: { a: '1*gds(m) + 1*gm(m)' } });
    expect(rowsOf(flat, [], [], new Set(['gm']))).toEqual({ a: { a: '1*gm(m)' } });
  });

  it('gives a voltage source a current of its own and a row, and each added line a row', () => {
    const flat = flatOf({ v: 'V a b', r: 'R b gnd' });
    const mean = normalizeSrc('(a + b)/2 - 0.9', atomPoly);
    const { unknowns } = changes(flat, [], [mean]);
    expect(unknowns).toEqual(expect.arrayContaining(['a', 'b', 'i(v)']));
    expect(rowsOf(flat, [], [mean])).toEqual({
      a: { 'i(v)': '1' },
      b: { 'i(v)': '-1', b: '1*1/r' },
      'v(v)': { a: '1', b: '-1' },
      'line(0)': { a: '0.5', b: '0.5' },
    });
  });
});

describe('a statement about currents', () => {
  it('changes with the voltages as the balance that it repeats', () => {
    const flat = flatOf({
      Ma: 'n a in t gnd',
      Mb: 'n b in t gnd',
      load: 'p a bias vdd vdd',
      rt: 'R t gnd',
      va: 'V a c',
      rc: 'R c gnd',
    });
    const held = new Set(['in', 'bias', 'vdd', 'b']);
    const of = (loose: readonly string[], ...lines: string[]) =>
      balanceChanges(
        {
          flat,
          held,
          loose: new Set(loose),
          lines: lines.map(
            (src) => new Map(src.split(' ').map((t) => [t.slice(1), t[0] === '-' ? -1 : 1])),
          ),
          currentOf: () => 1e-5,
        },
        () => ALL,
      ).rows;
    // The currents that leave each node: the drain of an n-channel transistor takes its current, and
    // the drain of a p-channel one brings it.
    const plain = of([]);
    const said = of(['a', 't'], '+i(Ma) -i(load) +i(va)', '-i(Ma) -i(Mb) +i(rt)');
    expect(said.has('a')).toBe(false);
    expect(said.get('line(0)')).toEqual(plain.get('a'));
    expect(said.get('line(1)')).toEqual(plain.get('t'));
    // A source whose voltage isn't known to stay says nothing.
    expect(plain.has('v(va)')).toBe(true);
    expect(of(['i(va)']).has('v(va)')).toBe(false);
  });
});
