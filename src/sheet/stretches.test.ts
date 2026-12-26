// The proof that a search has one solution, or none, reads the least and the greatest value and slope of
// each quantity over a stretch of the searched value. These tests calculate each library circuit at random
// points of random stretches, and every value and slope must lie inside what the stretch says.

import { describe, expect, it } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';
import type { DeviceTable } from '../types';
import { Calculation, type Pass } from './calculate';
import { openCircuit } from './circuit';
import { channelLookup } from './eval';
import { constrained, follower, twoNodes } from './followers.fixtures';
import { runTrial as runSheet } from './trial.fixtures';
import { loadLibrary, table } from './library.fixtures';
import type { LinedSheet } from './lines';
import { bindDeclaredPolarity } from './polarity';
import type { Range } from './span';
import { outsideAt, rangeOfRoot, rootParts, type PartsFor, type StretchReason } from './stretches';
import { outsideSpans } from './stretches.fixtures';
import { solvedValuesIn, type SheetResult } from './types';

const DEVICES: [string, () => DeviceTable][] = [
  ['the simple device', () => table],
  ['the realistic device', ekvTable],
];

/** A sheet calculated where its searches landed, with their names. */
function landed(doc: LinedSheet, on: DeviceTable): { pass: Pass; names: string[]; r: SheetResult } {
  const r = runSheet(doc, on);
  const circuit = openCircuit({
    ...bindDeclaredPolarity(doc, 'n', channelLookup(undefined, on)),
    table: on,
    resolveDevice: undefined,
  });
  const pass = new Calculation(circuit).run(solvedValuesIn(r));
  return { pass, names: circuit.graph.searched.flat(), r };
}

/** The range in which a search of a result looked. */
const searched = (r: SheetResult, name: string): Range => {
  const found = r.ranges!.find((x) => x.param === name)!;
  return found.from === 'wiring' ? found.wiring!.range : found.range;
};

describe('the parts of a range', () => {
  const partsOf = (doc: LinedSheet, name: string, on = table, use: PartsFor = 'proof') => {
    const { pass } = landed(doc, on);
    return rootParts({ pass, of: name }, [0, 0.9], use);
  };

  it('hold one root where the relation goes through zero, and none where a transistor is out of its region', () => {
    const parts = partsOf(follower(0.6), 'V(out)', ekvTable());
    const { r } = landed(follower(0.6), ekvTable());
    const [one, ...more] = parts.filter((p) => p.roots === 1);
    expect(more).toEqual([]);
    // The gate voltage minus the source voltage falls as the source voltage rises.
    expect(one.way).toBe(-1);
    expect(one.at[0]).toBeLessThan(r.values['V(out)']);
    expect(one.at[1]).toBeGreaterThan(r.values['V(out)']);
    expect(parts.map((p) => p.at[0])).toEqual([0, ...parts.slice(0, -1).map((p) => p.at[1])]);
    // At 0.9 V, the follower has no voltage from its drain to its source.
    expect(parts.at(-1)).toMatchObject({ roots: 0, outside: 'M1', at: [expect.any(Number), 0.9] });
  });

  it('keep a stretch that a region leaves out whole for a search, and divide it for a proof', () => {
    // Both roots, 0.02 V and 0.04 V, leave the current sink too little V_DS.
    const doc = constrained('(V(out) - 0.03)^2 + 0*V(in)', 1e-4);
    const rootsFor = (use: PartsFor): Range[] =>
      partsOf(doc, 'V(out)', table, use).flatMap(({ roots, at }) => (roots === 1 ? [at] : []));
    expect(rootsFor('search')).toEqual([]);
    const [a, b, ...more] = rootsFor('proof');
    expect(more).toEqual([]);
    for (const [[lo, hi], root] of [[a, 0.02] as const, [b, 0.04] as const]) {
      expect(lo).toBeLessThan(root);
      expect(hi).toBeGreaterThan(root);
    }
  });

  it('give the range that holds the one root, from where a search landed in its part', () => {
    const { pass, r } = landed(follower(0.6), table);
    const x = r.values['V(out)'];
    const [lo, hi] = rangeOfRoot({ pass, of: 'V(out)' }, [x, x], [0, 0.5])!;
    expect(lo).toBeLessThan(x);
    expect(hi).toBeGreaterThan(x);
    expect(hi - lo).toBeLessThan(1e-4);
    expect(rangeOfRoot({ pass, of: 'V(out)' }, [x, x], [0.3, 0.5])).toBeUndefined();
    expect(rangeOfRoot({ pass, of: 'V(out)' }, [0.6, 0.6], [0, 0.5])).toBeUndefined();
  });

  it.each(DEVICES)('leave a transistor out where its region check fails, on %s', (_, make) => {
    const on = make();
    const { pass } = landed(follower(0.6), on);
    /** The sheet with its source voltage required, so that nothing is searched. */
    const typed = (value: number) => constrained('V(out)', value);
    const failing: number[] = [];
    for (let v = 0.01; v < 0.9; v += 0.01) {
      const isFailing = (runSheet(typed(v), on).items ?? []).some(
        (i) => i.kind === 'requirement' && i.name === 'region' && i.status === 'failed',
      );
      if (isFailing) failing.push(v);
      expect(outsideAt(pass, new Map([['V(out)', v]])) !== undefined, `${v}`).toBe(isFailing);
    }
    // The current sink fails at the low end and the follower at the high end.
    expect(Math.min(...failing)).toBeLessThan(0.02);
    expect(Math.max(...failing)).toBeGreaterThan(0.88);
    expect(failing.length).toBeLessThan(70);
  });

  it('name the quantity whose slope takes both signs, where nothing else decides', () => {
    // (V(out) - 0.45)^2 turns at 0.45 V, where it is zero.
    const turned = constrained('(V(out) - 0.45)^2 + 0*V(in)', 0);
    const open = partsOf(turned, 'V(out)').filter((p) => p.roots === undefined);
    expect(open.length).toBeGreaterThan(0);
    for (const { at, why } of open) {
      expect((why as StretchReason).kind).toMatch(/^(both-ways|near-zero)$/);
      expect(Math.abs(at[0] - 0.45)).toBeLessThan(0.01);
    }
  });

  it('do not read a value that a later search finds', () => {
    // V(b) is not known. At 0.01 V the transistor below it is out of saturation, and that says nothing
    // about V(a).
    const doc = twoNodes({ 'V(a)^2 + V(b)^2': 0.29, '2*V(b) + V(b)^2': '0.24 + 0.8*V(a)^2' });
    const { pass } = landed(doc, table);
    const low = pass.of.run({ 'V(a)': 0.5, 'V(b)': 0.01 });
    expect(outsideAt(low, new Map([['V(a)', 0.5]]))).toBeUndefined();
    expect(
      outsideAt(
        low,
        new Map([
          ['V(a)', 0.5],
          ['V(b)', 0.01],
        ]),
      ),
    ).toBe('M4');
  });
});

describe.each(DEVICES)('a stretch of a searched value, on %s', (_, make) => {
  it('holds every value and every slope of each quantity, in each search of the library', () => {
    const on = make();
    let spans = 0;
    for (const { file, doc } of loadLibrary()) {
      const { pass, names, r } = landed(doc, on);
      const ids = [...pass.of.order.cell.keys()];
      for (const name of names) {
        if (names.some((n) => pass.trial[n] === undefined)) continue;
        const { failed, held } = outsideSpans(pass, names, name, searched(r, name), ids);
        expect(failed, file).toEqual([]);
        spans += held;
      }
    }
    expect(spans).toBeGreaterThan(2000);
  });
});
