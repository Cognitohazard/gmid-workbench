// The rule for matched transistors, on the circuits that a designer draws. Each circuit is a list of
// lines: a name, the type, the drain, gate and source nodes, and the width.

import { describe, expect, it } from 'vitest';
import { isMirror, isPair, matchesOf, type PlacedTransistor } from './matched';

interface Drawn extends PlacedTransistor {
  name: string;
  W: number;
}

const HELD = new Set(['vdd', 'gnd']);
const held = (node: string): boolean => HELD.has(node);

const drawn = (text: string): Drawn[] =>
  text
    .trim()
    .split('\n')
    .map((line) => {
      const [name, polarity, d, g, s, W] = line.trim().split(/\s+/);
      const nodes = { d, g, s, b: polarity === 'p' ? 'vdd' : 'gnd' };
      return { name, polarity: polarity as 'n' | 'p', nodes, W: Number(W) };
    });

/** The matches by name, as "pair M1 M2". `sizes` false takes all sizes as equal, as a drawing does. */
const matches = (text: string, sizes = true): string[] => {
  const all = drawn(text);
  return matchesOf(all, held, (a, b) => (sizes ? all[b].W / all[a].W : 1)).map(
    ({ kind, a, b }) => `${kind} ${all[a].name} ${all[b].name}`,
  );
};

const TWO_STAGE = `
  M1 n x   inn tail 5
  M2 n o1  inp tail 5
  M3 p x   x   vdd  2
  M4 p o1  x   vdd  2
  M5 n tail vb gnd  4
  M6 p out o1  vdd  20
  M7 n out vb  gnd  20
  M8 n vb  vb  gnd  2`;

describe('a mirror and a pair', () => {
  const [a, b, c, p] = drawn(`
    M1 n x a tail 1
    M2 n y b tail 1
    M3 n z a tail 1
    M4 p z a tail 1`);

  it('has one gate and one source node, or one source and two gates', () => {
    expect([isMirror(a, c), isMirror(a, b), isMirror(c, p)]).toEqual([true, false, false]);
    expect([isPair(a, b, held), isPair(a, c, held), isPair(b, p, held)]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('is no pair where the two share only a supply, unless their gates cross', () => {
    const [m1, m2, m3, m4] = drawn(`
      M1 n x a gnd 1
      M2 n y b gnd 1
      M3 n q r gnd 1
      M4 n r q gnd 1`);
    expect(isPair(m1, m2, held)).toBe(false);
    expect(isPair(m3, m4, held)).toBe(true);
  });
});

describe('the matches of a circuit', () => {
  it('finds the inputs, the loads and the mirrors of a two-stage amplifier', () => {
    expect(matches(TWO_STAGE)).toEqual([
      'mirror M3 M4',
      'mirror M5 M7',
      'mirror M5 M8',
      'pair M1 M2',
      'pair M3 M4',
    ]);
  });

  it('does not match the second stage to a load, also where every size is equal', () => {
    expect(matches(TWO_STAGE, false)).toEqual(matches(TWO_STAGE));
  });

  it('follows a pair through the cascodes, the folded branch and the mirror', () => {
    const found = matches(`
      M1 n f1 inn tail 5
      M2 n f2 inp tail 5
      M3 p f1 bp  vdd  8
      M4 p f2 bp  vdd  8
      M5 p x  cp  f1   3
      M6 p out cp f2   3
      M7 n x  cn  l1   2
      M8 n out cn l2   2
      M9 n l1 x   gnd  4
      M10 n l2 x  gnd  4`);
    expect(found.filter((m) => m.startsWith('pair'))).toEqual([
      'pair M1 M2',
      'pair M3 M4',
      'pair M5 M6',
      'pair M7 M8',
      'pair M9 M10',
    ]);
  });

  it('matches two cascodes with a gate node each, above the inputs and above a mirror', () => {
    const found = matches(`
      M1 n a1 inn tail 5
      M2 n a2 inp tail 5
      M3 n x   g1 a1   2
      M4 n out g2 a2   2
      M5 p x   g3 b1   3
      M6 p out g4 b2   3
      M7 p b1  x  vdd  6
      M8 p b2  x  vdd  6`);
    expect(found).toEqual(['mirror M7 M8', 'pair M1 M2', 'pair M3 M4', 'pair M5 M6', 'pair M7 M8']);
  });

  it('gives the cascodes of a mirror its ratio', () => {
    const mirror = (W: number): string[] =>
      matches(`
        M1 n r1  g  gnd 2
        M2 n g   c  r1  1
        M3 n o1  g  gnd 8
        M4 n out c  o1  ${W}`);
    expect(mirror(4)).toEqual(['mirror M1 M3', 'mirror M2 M4']);
    expect(mirror(1)).toEqual(['mirror M1 M3']);
  });

  it('matches both sides of a second stage', () => {
    expect(
      matches(`
        M1 n o1 inn tail 5
        M2 n o2 inp tail 5
        M3 p out1 o1 vdd 9
        M4 p out2 o2 vdd 9`),
    ).toEqual(['pair M1 M2', 'pair M3 M4']);
  });

  it('matches a transistor that is drawn in parts', () => {
    expect(
      matches(`
        M1 n x inn tail 5
        M2 n y inp tail 5
        M3 n y inp tail 5
        M4 n x inn tail 5`),
    ).toEqual(['mirror M1 M4', 'mirror M2 M3', 'pair M1 M2']);
  });

  it('does not match two sides with different sizes', () => {
    expect(
      matches(`
        M1 n x inn tail 5
        M2 n y inp tail 6`),
    ).toEqual([]);
  });

  it('leaves a transistor alone that fits two others equally well', () => {
    expect(
      matches(`
        M1 n x inn tail 5
        M2 n y inp tail 5
        M3 p u ga x 2
        M4 p v gb y 2
        M5 p w gc y 2`),
    ).toEqual(['pair M1 M2', 'pair M4 M5']);
  });
});
