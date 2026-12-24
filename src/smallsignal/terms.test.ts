// The small-signal terms of each part, and the capacitances between the terminals of a transistor.

import { describe, expect, it } from 'vitest';
import { fallbackMessage } from '../derive';
import type { Terminal } from '../sheet/types';
import {
  capacitanceOn,
  capacitancesOf,
  componentTerms,
  transistorTerms,
  type Capacitances,
  type Quantities,
} from './terms';

const TOTALS = { cgg: 45e-15, cdd: 7e-15, css: 35e-15 };
const WITH_GATE = { ...TOTALS, cgd: 2.4e-15, cgs: 40e-15 };
/** A transistor in saturation. The charge at the drain follows the source the other way. */
const FULL = { ...WITH_GATE, cdg: 17e-15, csg: 25e-15, cds: -18e-15, csd: -0.02e-15 };

const setOf = (q: Quantities): Capacitances => {
  const caps = capacitancesOf(q);
  if ('missing' in caps) throw new Error(`no ${caps.missing}`);
  return caps;
};
/** The same table from an export that writes dQ_x/dV_y between two terminals. */
const negated = (q: Quantities): Quantities =>
  Object.fromEntries(
    Object.entries(q).map(([k, v]) => [k, k in TOTALS || v === undefined ? v : -v]),
  );

describe('the capacitances of a transistor', () => {
  it.each([
    ['nine columns', FULL, []],
    ['the columns to the gate alone', WITH_GATE, ['cdg', 'csg', 'cds', 'csd']],
  ])('add up to zero in each row and each column, with %s', (_, q, assumed) => {
    const caps = setOf(q);
    expect(caps.assumed).toEqual(assumed);
    const c = (x: string, y: string) => caps.between[`c${x}${y}` as 'cgd'];
    for (const x of 'dgsb') {
      const others = [...'dgsb'].filter((y) => y !== x);
      const row = others.reduce((sum, y) => sum + c(x, y), 0);
      const column = others.reduce((sum, y) => sum + c(y, x), 0);
      expect(Math.abs(row - c(x, x)) / TOTALS.cgg).toBeLessThan(1e-15);
      expect(Math.abs(column - c(x, x)) / TOTALS.cgg).toBeLessThan(1e-15);
    }
  });

  it('take the charge of the drain and the source from the gate columns where the table has no others', () => {
    const { between } = setOf(WITH_GATE);
    expect([between.cdg, between.csg]).toEqual([between.cgd, between.cgs]);
    expect([between.cds, between.csd]).toEqual([0, 0]);
  });

  it('are the same from an export that writes the other sign', () => {
    expect(setOf(negated(FULL))).toEqual(setOf(FULL));
    expect(setOf(FULL).between.cds).toBe(-18e-15);
  });

  it('name the first column that the table lacks', () => {
    expect(capacitancesOf(TOTALS)).toEqual({ missing: 'cgd' });
    expect(capacitancesOf({ ...FULL, cgg: NaN })).toEqual({ missing: 'cgg' });
  });
});

describe('the capacitance of the terminals on one node', () => {
  const has =
    (q: Quantities) =>
    (column: string): boolean =>
      Object.hasOwn(q, column);
  const on = (terminals: string, q: Quantities) =>
    capacitanceOn([...terminals] as Terminal[], has(q));

  it('is the sum over them of the matrix, for each way to join them', () => {
    const { between } = setOf(FULL);
    for (const terminals of [
      'g',
      'd',
      's',
      'b',
      'dg',
      'gs',
      'ds',
      'sb',
      'gb',
      'dgs',
      'dsb',
      'gsb',
    ]) {
      const whole = [...terminals].flatMap((x) =>
        [...terminals].map((y) => between[`c${x}${y}` as 'cgg']),
      );
      // Two different terminals have the capacitance between them with the other sign.
      const sum = [...terminals].reduce((all, x) => all + 2 * between[`c${x}${x}` as 'cgg'], 0);
      const entry = sum - whole.reduce((all, c) => all + c, 0);
      for (const q of [FULL, negated(FULL)])
        expect(Math.abs(on(terminals, q).of(q)! - entry) / entry, terminals).toBeLessThan(1e-12);
    }
  });

  it('says the sum as it is calculated, with the columns that it reads', () => {
    expect(on('dg', FULL)).toMatchObject({
      text: 'cgg + cdd - cgd - cdg',
      columns: ['cgg', 'cdd', 'cgd', 'cdg'],
      fallbacks: [],
    });
    expect(on('dg', WITH_GATE).text).toBe('cgg + cdd - 2*cgd');
    expect(on('gs', WITH_GATE).text).toBe('cgg + css - 2*cgs');
    // Nothing stands for CDS and CSD, so the sum leaves them out.
    expect(on('ds', WITH_GATE).text).toBe('cdd + css');
    expect(on('ds', WITH_GATE).fallbacks.map(({ form }) => form)).toEqual(['0', '0']);
  });

  it('reads what the other terminals have where the body is one of them', () => {
    expect(on('dsb', FULL)).toMatchObject({ text: 'cgg', columns: ['cgg'] });
    expect(on('b', FULL).text).toBe('cgg + cdd + css - cgd - cgs - cdg - cds - csg - csd');
    const [well] = on('dsb', FULL).fallbacks;
    expect(fallbackMessage(well)).toBe(
      'the capacitance of the well is read as 0 because no table holds it — the capacitance of the ' +
        'node leaves it out',
    );
  });

  it('has no number where the table lacks a column that nothing stands for', () => {
    const { cdd: _, ...bare } = WITH_GATE;
    expect(on('dg', bare).of(bare)).toBeUndefined();
    expect(on('g', bare).of(bare)).toBe(TOTALS.cgg);
  });
});

describe('the terms of a part', () => {
  const g = { gm: 1e-3, gds: 1e-5, gmb: 2e-4 };
  const named = (on: string, q: Quantities, caps?: Capacitances) => {
    const [d, gate, s, b] = on.split(' ');
    return transistorTerms('M1', { d, g: gate, s, b }, q, caps?.between).map((t) => t.quantity);
  };

  it('are three conductances from the drain to the source, and a charge at each terminal', () => {
    const terms = transistorTerms('M1', { d: 'd', g: 'g', s: 's', b: 'b' }, g);
    const channel = { part: 'M1', outOf: 'd', into: 's', minus: 's', c: 0 };
    expect(terms).toEqual([
      { ...channel, quantity: 'gm', plus: 'g', g: 1e-3 },
      { ...channel, quantity: 'gds', plus: 'd', g: 1e-5 },
      { ...channel, quantity: 'gmb', plus: 'b', g: 2e-4 },
    ]);
    expect(named('d g s b', g, setOf(FULL)).slice(3)).toEqual([
      'cgd',
      'cgs',
      'cgb',
      'cdg',
      'cds',
      'cdb',
      'csg',
      'csd',
      'csb',
    ]);
  });

  it('leave out what the wiring gives no voltage or no way to flow', () => {
    // The body is on the source, so nothing follows gmb. A transistor used as a capacitor has no channel
    // current, and a resistor between one node and itself carries none.
    expect(named('d g s s', g)).toEqual(['gm', 'gds']);
    expect(named('gnd g gnd gnd', g, setOf(FULL))).toEqual(['cgd', 'cgs', 'cgb']);
    expect(componentTerms('R1', 'R', ['a', 'a'], 1e3)).toEqual([]);
  });

  it('have no number where the table does not give the conductance', () => {
    const [, , gmb] = transistorTerms('M1', { d: 'd', g: 'g', s: 's', b: 'b' }, { gm: 1, gds: 1 });
    expect(gmb.g).toBeNaN();
  });

  it('are one conductance for a resistor and one capacitance for a capacitor', () => {
    const between = { outOf: 'a', into: 'b', plus: 'a', minus: 'b' };
    expect(componentTerms('R1', 'R', ['a', 'b'], 2e3)).toEqual([
      { part: 'R1', quantity: 'R', ...between, g: 5e-4, c: 0 },
    ]);
    expect(componentTerms('C1', 'C', ['a', 'b'], 2e-12)).toEqual([
      { part: 'C1', quantity: 'C', ...between, g: 0, c: 2e-12 },
    ]);
  });
});
