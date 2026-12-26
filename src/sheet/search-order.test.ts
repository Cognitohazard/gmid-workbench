// The order the full circuit searches a sheet's own solved params in: the structural analysis's
// sets (searchOrder), at the design point and in a corner check. The analysis reads a
// device one quantity at a time, so a relation that reads a device's gate voltage does not read
// its current or width; the five sheets below are the library sheets where that splits a group a
// whole-device reading joined.

import { describe, expect, it } from 'vitest';
import { evaluateSheet, runSheet, validateSheet } from './index';
import type { FileSheet } from './file';
import { wired } from './file/circuits.fixtures';
import { linesOfFile, sought } from './file/file.fixtures';
import { olderForm } from './lines.fixtures';
import { signedMirrorDemo } from '../demo';
import { cornerCheckDoc } from './coverage';
import { ldo } from './ldo.fixtures';
import { loadedAt, loadLibrary, sheet, table } from './library.fixtures';
import type { LinedSheet } from './lines';
import { analyzeStructure, searchOrder } from './structure';
import type { Item } from './states';
import type { DeviceTable } from '../types';
import { PATH_SEP } from './types';
import { columnOf } from '../read';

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

/** The analysis's sets cut to the sheet's own params that the engine searches. */
const ownSets = (doc: LinedSheet): string[][] =>
  analyzeStructure(doc)
    .sets.map((s) => s.params.map((p) => p.slice(2)).filter((p) => !p.includes(PATH_SEP)))
    .filter((s) => s.length > 0);

describe('the full circuit searches in the structural analysis order', () => {
  it.each([
    ['multistage/fd-telescopic-ota.json', undefined, [['V(bn)'], ['V(an)'], ['V(tail)']]],
    ['multistage/two-stage-miller-ota.json', undefined, [['V(tail)']]],
    ['otas/current-mirror-ota.json', undefined, [['V(tail)']]],
    [
      'otas/folded-cascode-ota.json',
      undefined,
      [['V(fold)'], ['V(c)'], ['V(cr)'], ['V(foldr)'], ['V(tail)']],
    ],
    [
      'otas/telescopic-cascode-ota.json',
      undefined,
      [['V(b)'], ['V(br)'], ['V(a)'], ['V(ar)'], ['V(tail)']],
    ],
    // A current that does not scale with the tail current leaves a pair, or a larger set.
    [
      'otas/telescopic-cascode-ota.json',
      'x',
      [['V(b)'], ['V(br)'], ['V(a)'], ['V(tail)', 'V(ar)']],
    ],
  ])('%s (loaded node: %s): searches one at a time what reads no other', (path, node, sets) => {
    const doc = sheet(path, (f) => (node ? loadedAt(node, f) : f));
    expect(ownSets(doc)).toEqual(sets);
    expect(searchOrder(doc)).toEqual(sets);
    // What the engine searched: each param alone or with its set, as the sets say.
    const found = settled(runSheet({ ...doc, operatingAxes: [] }, table).items);
    expect(found).toEqual(expected(sets, sets.flat()));
  });

  it('puts three node voltages that read each other in one set, after what reads no other', () => {
    const doc = sheet('otas/telescopic-cascode-ota.json', (f) => loadedAt('br', f));
    const sets = [['V(b)'], ['V(a)'], ['V(tail)', 'V(br)', 'V(ar)']];
    expect(ownSets(doc)).toEqual(sets);
    expect(searchOrder(doc)).toEqual(sets);
  });

  it('searches the tail node alone where a resistor with no current joins two gates', () => {
    const path = 'otas/five-transistor-ota.json';
    // The gate of the tail transistor takes its voltage from the bias block through 1 MΩ.
    const doc = sheet(path, (f) => ({
      ...f,
      transistors: f.transistors!.map((t) => (t.name === 'tail' ? { ...t, g: 'vbt' } : t)),
      elements: [
        ...(f.elements ?? []),
        { name: 'R_g', kind: 'R', between: ['vbn', 'vbt'], value: 1e6 },
      ],
    }));
    expect(ownSets(doc)).toEqual([['V(tail)']]);
    const [plain, biased] = [sheet(path), doc].map((d) =>
      runSheet({ ...d, operatingAxes: [] }, table),
    );
    expect(biased.values['V(tail)']).toBe(plain.values['V(tail)']);
    expect(biased.values.mir_err).toBe(plain.values.mir_err);
  });

  it('finds two values that read each other in each order, and under each pair of names', () => {
    // From 0 to 1, the relation of the second value has two solutions, so its search finds none of them.
    // The first value has one solution there.
    for (const [first, second] of [
      ['a', 'b'],
      ['b', 'a'],
    ]) {
      const file = (names: string[]) =>
        linesOfFile({
          formatVersion: 3,
          title: 'pair',
          params: names.map((name) => sought(name, 0, 1)),
          equations: [
            { name: 'r', expr: `${first} - ${second}*${second}` },
            { name: 's', expr: `${second} - 0.9*${first}` },
          ],
          required: { r: 0.1, s: 0.02 },
        });
      for (const names of [
        [first, second],
        [second, first],
      ]) {
        const doc = file(names);
        expect(searchOrder(doc).map((set) => [...set].sort())).toEqual([['a', 'b']]);
        const r = runSheet(doc, table);
        expect(r.solve).toEqual({ kind: 'settled' });
        expect(r.values[first]).toBeCloseTo(0.115324, 5);
        expect(r.values[second]).toBeCloseTo(0.123792, 5);
      }
    }
  });

  it('calculates each node voltage that follows from the one that is searched', () => {
    expect(searchOrder(ldo)).toEqual([['V(net1)']]);
    const p = signedMirrorDemo(table);
    const r = runSheet(ldo, table, (name) => (name === 'p' ? p : table));
    expect(r.solve).toEqual({ kind: 'settled' });
    expect(settled(r.items)).toEqual({ 'V(net1)': 'alone' });
    const { M1__vgs, M2__vgs, M4__vgs, M5__id, M8__id } = r.values;
    const at = (node: string): number => r.values[`V(${node})`];
    // Kirchhoff's current law at the gate of the pass transistor, and the voltages around the pair.
    expect(M5__id / M8__id).toBeCloseTo(1, 5);
    expect(at('net1') + M2__vgs).toBeCloseTo(0.9, 5);
    expect(1.8 - at('net3')).toBeCloseTo(Math.abs(M4__vgs), 9);
    expect(at('VOUT')).toBeCloseTo(((at('net1') + M1__vgs) * 1.5) / 0.9, 9);
    // The mirror splits the tail current: the two sides carry what its transistors carry.
    expect(r.values.M1__id + r.values.M2__id).toBeCloseTo(r.values.M9__id, 12);
    expect(r.warnings.filter((w) => w.severity !== 'info')).toEqual([]);
  });

  it('every library sheet, at the design point and at fixed sizes: the sets are those of the analysis', () => {
    for (const { file, doc } of loadLibrary()) {
      const res = runSheet(doc, table);
      const design = ownSets(doc);
      expect(searchOrder(doc), file).toEqual(design);
      const found = settled(res.items);
      expect(found, file).toEqual(expected(design, design.flat()));
      // Each range end evaluates the design at its sizes. The voltages then follow from the sizes, all at
      // once, so none is found by a search inside a search.
      const fixed = cornerCheckDoc(doc, res).doc;
      const fixedSets = ownSets(fixed);
      expect(searchOrder(fixed), file).toEqual(fixedSets);
      for (const e of res.rangeEnds ?? []) {
        const atEnd = settled(e.items);
        expect(Object.values(atEnd), `${file} ${e.name}`).not.toContain('nested');
        expect(e.items?.filter((i) => i.kind === 'search' && i.status !== 'ok')).toEqual([]);
      }
    }
  }, 60_000);

  it('finds a param before a relation that reads a column of the table that the param sets', () => {
    // The relation of z reads `rate`, a column that the table passes through. It is a quantity of the
    // transistor of the sheet, whose length is x, so x is found first although z is declared first.
    const l = columnOf(table.grid, 'l')!;
    const passed: DeviceTable = {
      ...table,
      grid: {
        ...table.grid,
        quantities: new Map([...table.grid.quantities, ['rate', l.map((v) => v * 1e6)]]),
      },
      passthrough: new Set(['rate']),
    };
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'pair',
      params: [sought('z', 0, 10), sought('x', 0.2, 2)],
      imposed: { d: 0.6, g: 'find' },
      transistors: [{ ...wired('M1', 'n', 'd g gnd gnd'), L: 'x*1e-6', id: 1e-5, gm_id: 10 }],
      equations: [
        { name: 'cube', expr: 'z^3 + z - M1.rate' },
        { name: 'square', expr: 'x^2 + x' },
      ],
      required: { cube: 0, square: 0.75 },
    });
    const res = evaluateSheet(doc, passed);
    expect(res.solve).toEqual({ kind: 'settled' });
    expect(res.values.x).toBeCloseTo(0.5, 6);
    expect(res.values.z ** 3 + res.values.z).toBeCloseTo(0.5, 5);
    // Without the column nothing places the name. z has no number, and x does not wait on it.
    const without = evaluateSheet(doc, table);
    expect(without.withheld?.z).toBeDefined();
    expect(without.values.x).toBeCloseTo(0.5, 6);
  });

  it('orders a param the analysis places in no set by what it reads', () => {
    // Y's relation does not read Y, so Y and X, which both pin X, lie outside the well-determined
    // part. A reads X, so X is searched before A, not after it: A lands at 3. Y is not searched:
    // validation refuses its relation, and the engine refuses Y in the same words.
    const doc = olderForm({
      title: 'leftover',
      polarity: 'n',
      params: [
        { name: 'A', value: 0, min: 0, max: 10, designConstraint: { lhs: 'A + X', rhs: '5' } },
        { name: 'Y', value: 0, min: 0, max: 10, designConstraint: { lhs: 'X', rhs: '2' } },
        { name: 'X', value: 0, min: 0, max: 10, designConstraint: { lhs: '2*X', rhs: '4' } },
      ],
      equations: [],
      checks: [],
    });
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
    // first: A reads B through it.
    const file: FileSheet = {
      formatVersion: 3,
      title: 'shadow',
      params: [sought('A', 0, 10), sought('B', 0, 10)],
      equations: [{ name: 'T', expr: 'B/10' }],
      required: { 'A + T': 5, 'B - A': -2 },
    };
    const doc = linesOfFile(file);
    const res = evaluateSheet(doc);
    // A + (A - 2)/10 = 5.
    expect(res.values.A).toBeCloseTo(52 / 11, 5);
    expect(res.values.B).toBeCloseTo(30 / 11, 5);
    expect(res.verdict?.verdict).toBe('feasible');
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
    const plain = linesOfFile({
      formatVersion: 3,
      title: 'constant',
      params: [sought('A', 0, 400)],
      required: { A: 'T' },
    });
    expect(validateSheet(plain).filter((w) => w.severity === 'error')).toEqual([]);
    expect(evaluateSheet(plain).values.A).toBeCloseTo(300.15, 3);
  });
});
