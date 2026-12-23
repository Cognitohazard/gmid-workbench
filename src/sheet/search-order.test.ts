// The order the full circuit searches a sheet's own solved params in: the structural analysis's
// sets (searchOrder), at the design point and in a corner check. The analysis reads a
// device one quantity at a time, so a relation that reads a device's gate voltage does not read
// its current or width; the four sheets below are the library sheets where that splits a group a
// whole-device reading joined.

import { describe, expect, it } from 'vitest';
import { evaluateSheet, runSheet, validateSheet } from './index';
import { linesOf } from './lines';
import { asRead, heldDocument } from './lines.fixtures';
import { loadLibrary, REFS, sheet, table } from './library.fixtures';
import { resolvedSheet } from './resolve';
import { analyzeStructure, searchOrder } from './structure';
import type { Item } from './states';
import { engineSolved, holds, type SheetDoc } from './types';

/** How the engine found each of the sheet's own solved params that it found: by one search of its
 *  own, in a pair by a search inside a search, or in a larger set settled by repetition. */
type FoundBy = 'alone' | 'nested' | 'set';
const settled = (items: readonly Item[] | undefined): Record<string, FoundBy> =>
  Object.fromEntries(
    (items ?? []).flatMap((i) =>
      i.kind === 'search' && !i.path.length && i.status === 'ok' && i.attributes?.kind === 'search'
        ? [
            [
              i.name,
              i.attributes.nested ? 'nested' : i.attributes.settledInSet ? 'set' : 'alone',
            ] as const,
          ]
        : [],
    ),
  );

/** What `settled` reads for those of `names` the sets say: a pair is nested, a larger set settled
 *  by repetition, and anything else searched alone. */
const expected = (sets: string[][], names: readonly string[]): Record<string, FoundBy> =>
  Object.fromEntries(
    names.map((n) => {
      const size = sets.find((s) => s.includes(n))?.length ?? 1;
      return [n, size === 2 ? 'nested' : size > 2 ? 'set' : 'alone'];
    }),
  );

/** The document the engine evaluates at the design point: resolved, diodes read from the wires. */
const evaluated = (doc: SheetDoc): SheetDoc => asRead(resolvedSheet(doc, REFS).doc);

/** The analysis's sets cut to the sheet's own params: those the engine solves, and in a
 *  corner check the holds too. */
function ownSets(doc: SheetDoc, mode: 'size' | 'verify'): string[][] {
  const own = new Set(
    doc.params.filter((p) => engineSolved(p) || (mode === 'verify' && holds(p))).map((p) => p.name),
  );
  return analyzeStructure(doc, { refs: REFS, mode })
    .sets.map((s) => s.params.map((p) => p.slice(2)).filter((p) => own.has(p)))
    .filter((s) => s.length > 0);
}

describe('the full circuit searches in the structural analysis order', () => {
  it.each([
    ['multistage/fd-telescopic-ota.json', [['V_a'], ['V_s'], ['V_b']]],
    ['otas/current-mirror-ota.json', [['V_nmir'], ['V_tail', 'out_share']]],
    [
      'otas/folded-cascode-ota.json',
      [['V_fold'], ['V_c'], ['V_bp'], ['V_tail', 'V_fold_r', 'V_c_r', 'out_share']],
    ],
    [
      'otas/telescopic-cascode-ota.json',
      [['V_a'], ['V_b'], ['V_tail', 'V_ar', 'V_br', 'out_share']],
    ],
  ])('%s: searches one at a time what reads no other', (path, sets) => {
    const doc = sheet(path);
    expect(ownSets(doc, 'size')).toEqual(sets);
    expect(searchOrder(linesOf(evaluated(doc)))).toEqual(sets);
    // What the engine searched: each param alone or with its set, as the sets say.
    const found = settled(runSheet(doc, table, undefined, REFS).items);
    expect(found).toEqual(expected(sets, sets.flat()));
  });

  it('every library sheet, at the design point and held: the sets are the analysis’s own', () => {
    for (const { file, doc } of loadLibrary()) {
      const res = runSheet(doc, table, undefined, REFS);
      const design = ownSets(doc, 'size');
      expect(searchOrder(linesOf(evaluated(doc))), file).toEqual(design);
      const found = settled(res.items);
      expect(found, file).toEqual(expected(design, Object.keys(found)));
      // Each range end evaluates the design held, read as the analysis reads it in verify mode.
      const held = heldDocument(evaluated(doc), res).doc;
      const heldSets = ownSets(doc, 'verify');
      expect(searchOrder(linesOf(held)), file).toEqual(heldSets);
      for (const e of res.rangeEnds ?? []) {
        const atEnd = settled(e.items);
        expect(atEnd, `${file} ${e.name}`).toEqual(expected(heldSets, Object.keys(atEnd)));
      }
      // Every param the engine solves is in one set: none is left to be searched outside the
      // order.
      for (const d of [evaluated(doc), held])
        expect(searchOrder(linesOf(d)).flat().sort(), file).toEqual(
          d.params
            .filter(engineSolved)
            .map((p) => p.name)
            .sort(),
        );
    }
  }, 60_000);

  it('takes a relation that reads a name nothing places to read every solved param', () => {
    // z's relation reads `nope`, which nothing on the sheet places: the evaluation could find it
    // anywhere, a column of a device's table say, so z is not searched ahead of x, which it may
    // wait on. The analysis alone, which reads `nope` as nothing, would search z first.
    const doc: SheetDoc = {
      title: 'pair',
      polarity: 'n',
      params: [
        { name: 'z', value: 1, min: 0, max: 10, designConstraint: { lhs: 'z + nope', rhs: '1' } },
        { name: 'x', value: 1, min: 0, max: 10, designConstraint: { lhs: 'b', rhs: 'T' } },
        { name: 'T', value: 5 },
      ],
      equations: [
        { name: 'a', expr: '2*x + 1' },
        { name: 'b', expr: 'a + z' },
      ],
      checks: [],
    };
    expect(ownSets(doc, 'size')).toEqual([['z'], ['x']]);
    expect(searchOrder(linesOf(doc))).toEqual([['z', 'x']]);
    // Through an equation it reads, too.
    const through: SheetDoc = {
      ...doc,
      params: doc.params.map((p) =>
        p.name === 'z' ? { ...p, designConstraint: { lhs: 'z + c', rhs: '1' } } : p,
      ),
      equations: [...doc.equations, { name: 'c', expr: 'nope * 2' }],
    };
    expect(searchOrder(linesOf(through))).toEqual([['z', 'x']]);
  });

  it('orders a param the analysis places in no set by what it reads', () => {
    // Y's relation does not read Y, so Y and X, which both pin X, lie outside the well-determined
    // part. A reads X, so X is searched before A, not after it: A lands at 3. Y is not searched:
    // validation refuses its relation, and the engine refuses Y in the same words.
    const doc: SheetDoc = {
      title: 'leftover',
      polarity: 'n',
      params: [
        { name: 'A', value: 0, min: 0, max: 10, designConstraint: { lhs: 'A + X', rhs: '5' } },
        { name: 'Y', value: 0, min: 0, max: 10, designConstraint: { lhs: 'X', rhs: '2' } },
        { name: 'X', value: 0, min: 0, max: 10, designConstraint: { lhs: 'X', rhs: '2' } },
      ],
      equations: [],
      checks: [],
    };
    expect(searchOrder(linesOf(doc))).toEqual([['X'], ['A'], ['Y']]);
    const res = evaluateSheet(doc);
    expect(res.values.A).toBeCloseTo(3, 5);
    expect(res.values.X).toBeCloseTo(2, 5);
    expect(res.values.Y).toBeUndefined();
    expect(res.verdict?.verdict).toBe('undetermined');
    // Y is refused before any search, in validation's words, on its own item.
    expect(
      res.verdict?.failed.map((f) => [
        f.kind,
        f.cause.kind === 'not-determined' ? f.cause.data.names : [],
      ]),
    ).toEqual([['search', ['Y']]]);
    expect(res.structure).toBeUndefined();
    expect(
      validateSheet(doc).some((w) => w.severity === 'error' && /does not read Y/.test(w.message)),
    ).toBe(true);
  });

  it('reads a sheet name that is also a constant’s as the sheet’s, and warns of it', () => {
    // T is the constant 300.15 K, but this sheet defines an equation T, which the evaluator reads
    // first: A reads B through it, and B reads A, so the two are one set.
    const doc: SheetDoc = {
      title: 'shadow',
      polarity: 'n',
      params: [
        { name: 'A', value: 0, min: 0, max: 10, designConstraint: { lhs: 'A + T', rhs: '5' } },
        { name: 'B', value: 0, min: 0, max: 10, designConstraint: { lhs: 'B - A', rhs: '-2' } },
      ],
      equations: [{ name: 'T', expr: 'B/10' }],
      checks: [],
    };
    expect(searchOrder(linesOf(doc))).toEqual([['A', 'B']]);
    const res = evaluateSheet(doc);
    // A + (A - 2)/10 = 5.
    expect(res.values.A).toBeCloseTo(52 / 11, 5);
    expect(res.values.B).toBeCloseTo(30 / 11, 5);
    expect(res.solve?.kind).toBe('settled');
    expect(
      validateSheet(doc)
        .filter((w) => w.rule === 'sheet-collision')
        .map((w) => [w.severity, w.location, w.message]),
    ).toEqual([
      [
        'warning',
        'T',
        expect.stringMatching(/^equation "T" has the name of the constant T \(300\.15\)/),
      ],
    ]);
    // A constant's name the sheet does not define is still the constant.
    const plain: SheetDoc = {
      ...doc,
      params: [{ name: 'A', value: 0, min: 0, max: 400, designConstraint: { lhs: 'A', rhs: 'T' } }],
      equations: [],
    };
    expect(validateSheet(plain).filter((w) => w.severity === 'error')).toEqual([]);
    expect(evaluateSheet(plain).values.A).toBeCloseTo(300.15, 3);
  });

  it('takes a parent relation that reads a block’s solved param resting on an unplaced name to read every solved param', () => {
    // The block solves Q from a relation that reads `nope`; P reads Q. P is therefore not searched
    // ahead of R, which it may wait on through whatever `nope` turns out to be.
    const doc: SheetDoc = {
      title: 'parent',
      polarity: 'n',
      params: [
        { name: 'P', value: 0, min: 0, max: 1, designConstraint: { lhs: 'P + c__Q', rhs: '1' } },
        { name: 'R', value: 0, min: 0, max: 2, designConstraint: { lhs: 'R + P', rhs: '2' } },
      ],
      equations: [],
      checks: [],
      blocks: [
        {
          name: 'c',
          doc: {
            title: 'child',
            polarity: 'n',
            provides: ['Q'],
            params: [
              {
                name: 'Q',
                value: 0,
                min: 0,
                max: 1,
                designConstraint: { lhs: 'Q + nope', rhs: '0.5' },
              },
            ],
            equations: [],
            checks: [],
          },
        },
      ],
    };
    expect(ownSets(doc, 'size')).toEqual([['P'], ['R']]);
    expect(searchOrder(linesOf(doc))).toEqual([['P', 'R']]);
  });
});
