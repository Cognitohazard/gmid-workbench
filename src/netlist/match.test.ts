// The match of two circuits on bare parts: what each kind of mistake costs, and when it gives up.

import { describe, expect, it } from 'vitest';
import { matchTransistors, type Match, type MatchInput, type MatchPart } from './match';

/** `n g d s b`, one part a line. */
const parts = (text: string): MatchPart[] =>
  text
    .trim()
    .split('\n')
    .map((l) => {
      const [kind, g, d, s, b] = l.trim().split(' ');
      return { kind: kind as 'n' | 'p', nodes: [g, d, s, b] };
    });
const match = (sheet: string, netlist: string, more: Partial<MatchInput> = {}): Match | undefined =>
  matchTransistors({
    sheet: parts(sheet),
    netlist: parts(netlist),
    open: new Set(),
    names: [],
    fixed: [],
    ...more,
  });
const partners = (m: Match | undefined): (number | undefined)[][] =>
  (m?.found ?? []).map((a) => a.map((p) => p?.to));

/** A five-transistor OTA with its bias diode: bias, tail, two inputs, a diode load and its mirror. */
const OTA = `
  n vb vb gnd gnd
  n vb tail gnd gnd
  n inp mir tail gnd
  n inn out tail gnd
  p mir mir vdd vdd
  p mir out vdd vdd`;

describe('the match of two circuits', () => {
  it('needs no name', () => {
    const m = match(
      OTA,
      OTA.replace(/\b(\w+)$/gm, '$1').replace(/ (inp|inn|out|mir|tail|vb)/g, ' x_$1'),
    );
    expect(m!.cost).toBe(0);
    expect(partners(m)).toEqual([[0, 1, 2, 3, 4, 5]]);
  });

  it('exchanges drain and source where the netlist draws them so', () => {
    const m = match(OTA, OTA.replace('n vb tail gnd', 'n vb gnd tail'));
    expect(m!.cost).toBe(0);
    expect(m!.found[0].map((p) => p!.swapped)).toEqual([false, true, false, false, false, false]);
  });

  it('counts a terminal on a wrong node as two', () => {
    expect(match(OTA, OTA.replace('p mir out', 'p tail out'))!.cost).toBe(2);
    // On a node that the sheet does not have, it is one: no second node of the sheet is there.
    expect(match(OTA, OTA.replace('p mir out', 'p new out'))!.cost).toBe(1);
  });

  it('counts a transistor with no partner, and allows one in four', () => {
    const lines = OTA.trim().split('\n');
    const one = match(OTA, lines.slice(1).join('\n'));
    expect(one!.cost).toBe(2.5);
    expect(one!.found[0][0]).toBeUndefined();
    expect(match(OTA, lines.slice(2).join('\n'))).toBeUndefined();
  });

  it('does not count a transistor that only the netlist has', () => {
    expect(match(OTA, `${OTA}\n n en vb gnd gnd`)!.cost).toBe(0);
  });

  it('takes two exchanged names before two exchanged transistors', () => {
    const names = ['inp', 'inn', 'out', 'vdd'].map((w) => [w, w] as const);
    const m = match(OTA, OTA.replace('inp', 'x').replace('inn', 'inp').replace(' x ', ' inn '), {
      names,
    });
    expect(m!.cost).toBeCloseTo(0.8, 9);
    expect(partners(m)).toEqual([[0, 1, 2, 3, 4, 5]]);
  });

  it('lets an open port of a block be a node that the sheet has elsewhere', () => {
    const sheet = 'n a b gnd gnd\n n vb c gnd gnd\n n vb vb gnd gnd';
    const netlist = 'n vb b gnd gnd\n n vb c gnd gnd\n n vb vb gnd gnd';
    expect(match(sheet, netlist)!.cost).toBe(1);
    expect(match(sheet, netlist, { open: new Set(['a']) })!.cost).toBe(0);
  });

  it('gives every assignment that fits equally well', () => {
    const pair = 'n g1 d1 s gnd\n n g2 d2 s gnd';
    expect(partners(match(pair, pair))).toEqual([
      [0, 1],
      [1, 0],
    ]);
    expect(partners(match(pair, pair, { fixed: [[0, 1]] }))).toEqual([[1, 0]]);
    expect(partners(match(pair, pair, { names: [['g2', 'g1']] }))).toEqual([[1, 0]]);
  });

  it('takes two parts in parallel as one answer, because they can be exchanged', () => {
    const twice = 'n g d s gnd\n n g s d gnd';
    expect(match(twice, twice)!.found).toHaveLength(1);
  });

  it('keeps the pairs of the designer whatever they cost', () => {
    const m = match(OTA, OTA, { fixed: [[1, 0]] });
    expect(m!.found[0][1]!.to).toBe(0);
    expect(m!.cost).toBeGreaterThan(0);
  });

  it('is undefined for another circuit', () => {
    const pmos = OTA.replace(/^ *([np])/gm, (_, k: string) => (k === 'n' ? 'p' : 'n'));
    expect(match(OTA, pmos)).toBeUndefined();
    // Two transistors that share a gate against two that share nothing.
    expect(match('n g a gnd gnd\n n g g gnd gnd', 'n a b c d\n n e f h i')).toBeUndefined();
  });

  it('gives up after a count of steps, so a large array has no answer and takes no time', () => {
    const array = Array.from({ length: 40 }, (_, i) => `n g${i} d${i} s gnd`).join('\n');
    expect(match(array, array)).toBeUndefined();
    const named = Array.from({ length: 40 }, (_, i) => [`g${i}`, `g${i}`] as const);
    expect(match(array, array, { names: named })!.found).toHaveLength(1);
  });
});
