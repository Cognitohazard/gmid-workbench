// The currents at each node of a circuit, and how each balance changes with the node voltages. The
// expected rows are worked by hand from Kirchhoff's current law.

import { describe, expect, it } from 'vitest';
import { balanceChanges, currentsAt, portsFedFromOutside, type SlopeName } from './balances';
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

  it('leaves out a resistor in series with a capacitor, and names each placement of a pair', () => {
    const flat = flatOf({ pair: ['n a in t gnd', 'n b in t gnd'], rz: 'R a z idle', c: 'C z b' });
    expect([...currentsAt(flat).keys()]).toEqual(['a', 't', 'b']);
    expect(
      currentsAt(flat)
        .get('t')!
        .map((c) => c.terminal),
    ).toEqual(['pair[0].s', 'pair[1].s']);
  });
});

describe('a port that no source holds', () => {
  const fed = (parts: Record<string, string>, ports: string[], i = 1e-5): string[] => [
    ...portsFedFromOutside(flatOf(parts, ports), () => i),
  ];

  it('is fed from outside where every current of the sheet flows one way', () => {
    // The supply of a bias diode gives its current. At the gate line the current arrives and the
    // diode takes it.
    const bias = { ref: 'I vdd vb', m: 'n vb vb gnd gnd' };
    expect(fed(bias, ['vdd', 'vb'])).toEqual(['vdd']);
    // With a negative value the same source draws from the gate line, as the diode does.
    expect(fed(bias, ['vdd', 'vb'], -1e-5)).toEqual(['vdd', 'vb']);
    // The output of a mirror, for both channel types, and the gate line that only gates connect to.
    expect(fed({ m: 'n out vb gnd gnd' }, ['out', 'vb'])).toEqual(['out', 'vb']);
    expect(fed({ m: 'p out vb vdd vdd' }, ['out', 'vdd'])).toEqual(['out', 'vdd']);
  });

  it('answers the same for nodes that are no ports', () => {
    const flat = flatOf({ ref: 'I vdd vb', m: 'n vb vb gnd gnd' }, []);
    expect([...portsFedFromOutside(flat, () => 1e-5, ['vdd', 'vb'])]).toEqual(['vdd']);
  });

  it('balances where currents can arrive and leave, and where a resistor is on it', () => {
    expect(fed({ n: 'n out in gnd gnd', p: 'p out in vdd vdd' }, ['out'])).toEqual([]);
    expect(fed({ casc: 'n a vb out gnd', in: 'n out in gnd gnd' }, ['out'])).toEqual([]);
    expect(fed({ n: 'n out in gnd gnd', r: 'R vdd out' }, ['out'])).toEqual([]);
  });

  it('is an unknown with no balance where it is fed, and any other node has one', () => {
    const parts = { m: 'n out vb gnd gnd' };
    const port = changes(flatOf(parts, ['out']), ['vb']);
    expect([port.unknowns, [...port.rows.keys()]]).toEqual([['out'], []]);
    const inner = changes(flatOf(parts), ['vb']);
    expect([inner.unknowns, [...inner.rows.keys()]]).toEqual([['out'], ['out']]);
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
