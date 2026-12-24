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
import { NoSpan, type Range, type Span } from './span';
import { outsideAt, rangeOfRoot, rootParts, SpanPass, type StretchReason } from './stretches';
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

/** A sequence of numbers from 0 to 1 that is the same in every run. */
function sequence(seed: number): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const still = (x: number): Span => ({ value: [x, x], slope: [0, 0] });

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
        const random = sequence(name.length);
        const [lo, hi] = searched(r, name);
        for (let i = 0; i < 4; i++) {
          const width = (hi - lo) * 2 ** -(3 + 6 * random());
          const from = lo + (hi - lo - width) * random();
          const at: Range = [from, from + width];
          const over = new SpanPass(
            pass,
            new Map([
              ...names.map((n): [string, Span] => [n, still(pass.trial[n])]),
              [name, { value: at, slope: [1, 1] }],
            ]),
          );
          const xs = [at[0], from + width * random(), at[1]];
          const passes = xs.map((x) => pass.of.run({ ...pass.trial, [name]: x }, pass));
          for (const id of ids) {
            let span: Span;
            try {
              span = over.quantity(id);
            } catch (e) {
              if (e instanceof NoSpan) continue;
              throw e;
            }
            const cell = pass.of.order.cell.get(id)!;
            const ys = passes.map((p) => p.values[cell]);
            const where = `${file} ${name} ${id} ${at.join('..')}`;
            const size = Math.max(...ys.map((y) => Math.abs(y ?? NaN)));
            // The calculation reads what a line states where the line states it, and not here.
            if (ys.every((y) => y === undefined)) {
              expect(id).toMatch(/[:.](L|vds|vsb)$/);
              continue;
            }
            expect(ys, where).not.toContain(undefined);
            spans++;
            ys.forEach((y, k) => {
              expect(y, where).toBeGreaterThanOrEqual(span.value[0] - 1e-9 * size);
              expect(y, where).toBeLessThanOrEqual(span.value[1] + 1e-9 * size);
              if (!k || xs[k] - xs[k - 1] < 1e-6) return;
              const slope = (y! - ys[k - 1]!) / (xs[k] - xs[k - 1]);
              // Each of the two values is known within about nine digits.
              const near = (1e-9 * size) / (xs[k] - xs[k - 1]) + 1e-6 * Math.abs(slope);
              expect(slope, where).toBeGreaterThanOrEqual(span.slope[0] - near);
              expect(slope, where).toBeLessThanOrEqual(span.slope[1] + near);
            });
          }
        }
      }
    }
    expect(spans).toBeGreaterThan(2000);
  });
});
