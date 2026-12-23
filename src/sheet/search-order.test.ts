// The order the full circuit searches a sheet's own solved params in: the structural analysis's
// sets (searchOrder), at the design point and in a corner check. The analysis reads a
// device one quantity at a time, so a relation that reads a device's gate voltage does not read
// its current or width; the five sheets below are the library sheets where that splits a group a
// whole-device reading joined.

import { describe, expect, it } from 'vitest';
import { evaluateSheet, runSheet, validateSheet } from './index';
import { asRead, heldDocument, heldShape } from './lines.fixtures';
import { loadLibrary, REFS, sheet, table } from './library.fixtures';
import { resolvedSheet } from './resolve';
import { analyzeStructure, searchOrder } from './structure';
import type { Item } from './states';
import type { DeviceTable } from '../types';
import { engineSolved, PATH_SEP, type SheetDoc } from './types';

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

/** The analysis's sets cut to the sheet's own params that the engine searches. */
const ownSets = (doc: SheetDoc): string[][] =>
  analyzeStructure(doc)
    .sets.map((s) => s.params.map((p) => p.slice(2)).filter((p) => !p.includes(PATH_SEP)))
    .filter((s) => s.length > 0);

/** The params that the engine solves by calculating what their relation says they equal. */
const calculated = (doc: SheetDoc): string[] =>
  analyzeStructure(doc).relations.flatMap((x) =>
    x.kind === 'constraint' && x.determines !== null && !x.about.includes(PATH_SEP)
      ? [x.about]
      : [],
  );

describe('the full circuit searches in the structural analysis order', () => {
  it.each([
    ['multistage/fd-telescopic-ota.json', [['V_a'], ['V_s'], ['V_b']]],
    ['multistage/two-stage-miller-ota.json', [['V_tail'], ['out_share']]],
    ['otas/current-mirror-ota.json', [['V_tail'], ['out_share']]],
    [
      'otas/folded-cascode-ota.json',
      [['V_fold'], ['V_c'], ['V_tail', 'V_fold_r', 'V_c_r', 'out_share']],
    ],
    [
      'otas/telescopic-cascode-ota.json',
      [['V_a'], ['V_b'], ['V_tail', 'V_ar', 'V_br', 'out_share']],
    ],
  ])('%s: searches one at a time what reads no other', (path, sets) => {
    const doc = sheet(path);
    expect(ownSets(evaluated(doc))).toEqual(sets);
    expect(searchOrder(evaluated(doc))).toEqual(sets);
    // What the engine searched: each param alone or with its set, as the sets say.
    const found = settled(runSheet(doc, table, undefined, REFS).items);
    expect(found).toEqual(expected(sets, sets.flat()));
  });

  it('every library sheet, at the design point and held: the sets are the analysis’s own', () => {
    for (const { file, doc } of loadLibrary()) {
      const res = runSheet(doc, table, undefined, REFS);
      const design = ownSets(evaluated(doc));
      expect(searchOrder(evaluated(doc)), file).toEqual(design);
      const found = settled(res.items);
      expect(found, file).toEqual(expected(design, Object.keys(found)));
      // Each range end evaluates the design held, which has the shape that validation reads.
      const held = heldDocument(evaluated(doc), res).doc;
      const heldSets = ownSets(heldShape(evaluated(doc)));
      expect(searchOrder(held), file).toEqual(heldSets);
      for (const e of res.rangeEnds ?? []) {
        const atEnd = settled(e.items);
        expect(atEnd, `${file} ${e.name}`).toEqual(expected(heldSets, Object.keys(atEnd)));
      }
      // Every param the engine solves is calculated or in one set: none is left to be searched
      // outside the order.
      for (const d of [evaluated(doc), held])
        expect([...searchOrder(d).flat(), ...calculated(d)].sort(), file).toEqual(
          d.params
            .filter(engineSolved)
            .map((p) => p.name)
            .sort(),
        );
    }
  }, 60_000);

  it('finds a param before a relation that reads a column of the table that the param sets', () => {
    // The relation of z reads `rate`, a column that the table passes through. It is a quantity of the
    // transistor of the sheet, whose length is x, so x is found first although z is declared first.
    const l = table.grid.quantities.get('l') as Float64Array;
    const passed: DeviceTable = {
      ...table,
      grid: {
        ...table.grid,
        quantities: new Map([...table.grid.quantities, ['rate', l.map((v) => v * 1e6)]]),
      },
      passthrough: new Set(['rate']),
    };
    const doc: SheetDoc = {
      title: 'pair',
      polarity: 'n',
      params: [
        { name: 'z', value: 1, min: 0, max: 10, designConstraint: { lhs: '2*z', rhs: 'rate' } },
        { name: 'x', value: 1, min: 0.2, max: 2, designConstraint: { lhs: '2*x', rhs: '1' } },
      ],
      givens: { L: 'x*1e-6', id: '1e-5', gm_id: '10', vds: '0.6' },
      equations: [],
      checks: [],
    };
    const res = evaluateSheet(doc, passed);
    expect(res.solve).toEqual({ kind: 'settled' });
    expect(res.values.x).toBeCloseTo(0.5, 6);
    expect(res.values.z).toBeCloseTo(0.25, 6);
    // Without the column nothing places the name. z has no number, and x does not wait on it.
    const without = evaluateSheet(doc, table);
    expect(without.withheld?.z).toBeDefined();
    expect(without.values.x).toBeCloseTo(0.5, 6);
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
        { name: 'X', value: 0, min: 0, max: 10, designConstraint: { lhs: '2*X', rhs: '4' } },
      ],
      equations: [],
      checks: [],
    };
    expect(searchOrder(doc)).toEqual([['X'], ['A'], ['Y']]);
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
      validateSheet(doc).some(
        (w) => w.severity === 'error' && /^Nothing determines Y/.test(w.message),
      ),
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
    expect(searchOrder(doc)).toEqual([['A', 'B']]);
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
});
