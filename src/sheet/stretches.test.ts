// The proof that a search has one solution, or none, reads the least and the greatest value and slope of
// each quantity over a stretch of the searched value. These tests calculate each library circuit at random
// points of random stretches, and every value and slope must lie inside what the stretch says.

import { describe, expect, it } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';
import type { DeviceTable } from '../types';
import { Calculation, type Pass } from './calculate';
import { openCircuit } from './circuit';
import { channelLookup } from './eval';
import { follower, twoNodes } from './followers.fixtures';
import { runSheet } from './index';
import { loadLibrary, REFS, table } from './library.fixtures';
import { linesOf } from './lines';
import { bindDeclaredPolarity } from './polarity';
import { resolveSheetRefs } from './resolve';
import type { Range } from './span';
import { outsideAt, rangeOfRoot, rootParts, type StretchReason } from './stretches';
import { outsideSpans } from './stretches.fixtures';
import { searchSets } from './structure';
import { solvedValuesIn, type SheetDoc, type SheetResult } from './types';

const DEVICES: [string, () => DeviceTable][] = [
  ['the simple device', () => table],
  ['the realistic device', ekvTable],
];

/** A sheet calculated where its searches landed, with their names. */
function landed(doc: SheetDoc, on: DeviceTable): { pass: Pass; names: string[]; r: SheetResult } {
  const r = runSheet(doc, on, undefined, REFS);
  const written = linesOf(resolveSheetRefs(doc, REFS).doc);
  const circuit = openCircuit({
    ...bindDeclaredPolarity(written, 'n', channelLookup(undefined, on)),
    table: on,
    resolveDevice: undefined,
  });
  const pass = new Calculation(circuit).run(solvedValuesIn(written, r));
  return { pass, names: searchSets(circuit.graph).flat(), r };
}

/** The range in which a search of a result looked. */
const searched = (r: SheetResult, name: string): Range => {
  const found = r.ranges!.find((x) => x.param === name)!;
  return found.from === 'wiring' ? found.wiring!.range : found.range;
};

describe('the parts of a range', () => {
  const partsOf = (doc: SheetDoc, name: string, on = table) => {
    const { pass } = landed(doc, on);
    return rootParts({ pass, of: name }, [0, 0.9]);
  };

  it('hold one root where the relation rises through zero, and none where a transistor is out of its region', () => {
    const parts = partsOf(follower(0.6), 'V_s', ekvTable());
    const { r } = landed(follower(0.6), ekvTable());
    const [one, ...more] = parts.filter((p) => p.roots === 1);
    expect(more).toEqual([]);
    expect(one.way).toBe(1);
    expect(one.at[0]).toBeLessThan(r.values.V_s);
    expect(one.at[1]).toBeGreaterThan(r.values.V_s);
    expect(parts.map((p) => p.at[0])).toEqual([0, ...parts.slice(0, -1).map((p) => p.at[1])]);
    // At 0.9 V, the follower has no voltage from its drain to its source.
    expect(parts.at(-1)).toMatchObject({ roots: 0, outside: '', at: [expect.any(Number), 0.9] });
  });

  it('give the range that holds the one root, from where a search landed in its part', () => {
    const { pass, r } = landed(follower(0.6), table);
    const x = r.values.V_s;
    const [lo, hi] = rangeOfRoot({ pass, of: 'V_s' }, [x, x], [0, 0.5])!;
    expect(lo).toBeLessThan(x);
    expect(hi).toBeGreaterThan(x);
    expect(hi - lo).toBeLessThan(1e-4);
    expect(rangeOfRoot({ pass, of: 'V_s' }, [x, x], [0.3, 0.5])).toBeUndefined();
    expect(rangeOfRoot({ pass, of: 'V_s' }, [0.6, 0.6], [0, 0.5])).toBeUndefined();
  });

  it.each(DEVICES)('leave a transistor out where its region check fails, on %s', (_, make) => {
    const on = make();
    const doc = follower(0.6);
    const { pass } = landed(doc, on);
    /** The sheet with its source voltage typed, so that nothing is searched. */
    const typed = (value: number): SheetDoc => ({
      ...doc,
      params: doc.params.map((p) =>
        p.name === 'V_s' ? { name: 'V_s', value, unit: 'V', class: 'independent' } : p,
      ),
    });
    const failing: number[] = [];
    for (let v = 0.01; v < 0.9; v += 0.01) {
      const isFailing = (runSheet(typed(v), on).items ?? []).some(
        (i) => i.kind === 'requirement' && i.name === 'region' && i.status === 'failed',
      );
      if (isFailing) failing.push(v);
      expect(outsideAt(pass, new Map([['V_s', v]])) !== undefined, `${v}`).toBe(isFailing);
    }
    // The current sink fails at the low end and the follower at the high end.
    expect(Math.min(...failing)).toBeLessThan(0.02);
    expect(Math.max(...failing)).toBeGreaterThan(0.88);
    expect(failing.length).toBeLessThan(70);
  });

  it('name the quantity whose slope takes both signs, where nothing else decides', () => {
    // (V_s - 0.45)^2 turns at 0.45 V, where it is zero.
    const doc = follower(0.6);
    const turned: SheetDoc = {
      ...doc,
      params: doc.params.map((p) =>
        p.name === 'V_s'
          ? { ...p, designConstraint: { lhs: '(V_s - 0.45)^2 + 0*vgs', rhs: '0' } }
          : p,
      ),
    };
    const open = partsOf(turned, 'V_s').filter((p) => p.roots === undefined);
    expect(open.length).toBeGreaterThan(0);
    for (const { at, why } of open) {
      expect((why as StretchReason).kind).toMatch(/^(both-ways|near-zero)$/);
      expect(Math.abs(at[0] - 0.45)).toBeLessThan(0.01);
    }
  });

  it('do not read a value that a later search finds', () => {
    // V_b is not known. Its start value of 0.05 V would put the transistor below it out of saturation, and
    // that says nothing about V_a.
    const doc = twoNodes('0.6', '0.2 + 0.4*V_a');
    const { pass } = landed(doc, table);
    const low = pass.of.run({ V_a: 0.5, V_b: 0.01 });
    expect(outsideAt(low, new Map([['V_a', 0.5]]))).toBeUndefined();
    expect(
      outsideAt(
        low,
        new Map([
          ['V_a', 0.5],
          ['V_b', 0.01],
        ]),
      ),
    ).toBe('sb');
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
