// A failed search of the top-level sheet leaves no number for what it did not find, nor for
// anything that reads one: each such name is withheld with its cause, the way a composed block's
// outputs are withheld when the block fails. What the failure does not touch is evaluated and
// shown as before.

import { describe, it, expect } from 'vitest';
import { generateDemoDevice } from '../demo';
import { evaluateSheet, runSheet, withheldIn, withParams } from './index';
import { loadLibrary, table, REFS } from './library.fixtures';
import { lineText, textOf, verdictText } from './describe';
import type { FileSheet } from './file';
import { wired } from './file/circuits.fixtures';
import { linesOfFile, m1Of, oneTransistor, searching, sought } from './file/file.fixtures';
import { olderForm } from './lines.fixtures';
import type { LinedSheet } from './lines';
import type { SheetDoc, SheetResult, SheetVar } from './types';

const dev = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.3 } });

/** The lines that say how much waits on each failed item. */
const waiting = (r: SheetResult): string[] =>
  r.warnings.filter((w) => w.rule === 'sheet-follow-on').map((w) => w.message);

/** A child that sizes a device on the current it is given and provides its width. */
const child: FileSheet = {
  formatVersion: 3,
  title: 'child',
  params: [
    { name: 'L', owner: 'choice', value: 0.5e-6 },
    { name: 'I', owner: 'choice', value: 1e-5 },
  ],
  transistors: [{ name: 'M1', type: 'n', L: 'L', id: 'I', gm_id: 12, vds: 0.6 }],
  provides: ['M1.W'],
};

/**
 * A sheet whose solved `x` is searched over [0, 10] for y = x² + 1 to reach `goal`. With goal = 500 there
 * is no crossing in the range. `x` is read by y, then z; by the block `reads`; and by the check
 * `zcap`. The device, the block `apart`, the equation u and the check `upos` read none of them.
 */
const sheet = (x: number | 'find'): LinedSheet =>
  linesOfFile({
    formatVersion: 3,
    title: 'one search',
    params: [
      { name: 'L', owner: 'choice', value: 0.5e-6 },
      { name: 'I', owner: 'choice', value: 2e-5 },
      { name: 'goal', owner: 'spec', value: 500 },
      { name: 'x', owner: 'choice', value: x, range: { min: 0, max: 10 } },
    ],
    ...(x === 'find' ? { required: { y: 'goal' } } : {}),
    transistors: [{ name: 'M1', type: 'n', L: 'L', id: 'I', gm_id: 10, vds: 0.6 }],
    sheets: [{ name: 'child', sheet: child }],
    blocks: [
      { name: 'reads', ref: 'child', params: { I: 'x*1e-6' } },
      { name: 'apart', ref: 'child', params: { I: 'I/2' } },
    ],
    equations: [
      { name: 'y', expr: 'x^2 + 1' },
      { name: 'z', expr: 'y*3' },
      { name: 'u', expr: 'I*2 + apart.M1.W' },
      { name: 'wr', expr: 'reads.M1.W*2' },
    ],
    checks: [
      { id: 'zcap', kind: 'critical', lhs: 'z', op: '<=', rhs: 1000 },
      { id: 'upos', kind: 'critical', lhs: 'u', op: '>=', rhs: 0 },
    ],
  });

const check = (r: SheetResult, id: string) => r.checks.find((c) => c.id === id);

describe('a failed top-level search withholds what it did not find', () => {
  it('withholds the unknown that found no crossing, and everything that reads it, with its cause', () => {
    const res = evaluateSheet(sheet('find'), dev);
    expect(res.solve).toMatchObject({ kind: 'no-solution', unknown: 'x', because: 'no-crossing' });
    expect(res.verdict?.verdict).toBe('undetermined');
    for (const n of ['x', 'y', 'z', 'wr', 'reads__M1__W']) {
      expect(res.values[n], n).toBeUndefined();
      expect(res.withheld?.[n], n).toBe('x');
    }
    // A check that reads it is not evaluated: neither pass nor fail.
    expect(check(res, 'zcap')?.status).toBe('na');
    // The block whose override reads it is not evaluated: nothing sized, nothing provided.
    const reads = res.blocks?.find((b) => b.name === 'reads');
    expect(reads).toMatchObject({ provides: {}, checks: [] });
    expect(reads?.verdict).toBeUndefined();
    expect(reads?.sizing).toBeUndefined();
    // The failure's own message is unchanged and stays the first error.
    const first = res.warnings.find((w) => w.severity === 'error');
    expect(first?.rule).toBe('sheet-solve');
    expect(first?.cause).toBeUndefined();
  });

  it('keeps what the failure does not touch, at the numbers it reads with the search taken away', () => {
    const res = evaluateSheet(sheet('find'), dev);
    // The same sheet with x typed rather than solved: everything evaluates.
    const ref = evaluateSheet(sheet(1), dev);
    expect(ref.solve).toBeUndefined();
    for (const n of ['L', 'I', 'goal', 'u', 'apart__M1__W', 'M1__W', 'M1__vgs', 'M1__gm']) {
      expect(res.values[n], n).toBe(ref.values[n]);
      expect(withheldIn(res, n), n).toBe(false);
    }
    expect(res.sizing).toEqual(ref.sizing);
    expect(check(res, 'upos')).toEqual(check(ref, 'upos'));
    const apart = (r: SheetResult) => r.blocks?.find((b) => b.name === 'apart');
    expect(apart(res)?.sizing).toEqual(apart(ref)?.sizing);
    expect(apart(res)?.provides).toEqual(apart(ref)?.provides);
  });

  it('withholds both members of a pair that was not found, and keeps an unknown found before it', () => {
    // c is found first (c³ + c = 4.875); a and b read each other with no common answer in their ranges,
    // and a reads c. e reads only c, f reads a member. The pair is searched with b inside a: a's
    // search finds no crossing, and b, which it searched at each probe, waits on it.
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'set',
      params: [sought('c', 0, 10), sought('a', 0, 10), sought('b', 0, 20)],
      required: { 'c^3 + c': '4.875', 'a - c': 'b', 'b - 1': 'a + 0.01*a^2' },
      equations: [
        { name: 'e', expr: 'c*2' },
        { name: 'f', expr: 'a + c' },
      ],
      checks: [
        { id: 'ec', kind: 'critical', lhs: 'e', op: '<=', rhs: '10' },
        { id: 'fc', kind: 'critical', lhs: 'f', op: '<=', rhs: '100' },
      ],
    });
    const res = evaluateSheet(doc, dev);
    expect(res.solve).toMatchObject({ kind: 'no-solution', unknown: 'a', because: 'no-crossing' });
    expect(res.values.a).toBeUndefined();
    expect(res.values.b).toBeUndefined();
    expect(res.values.f).toBeUndefined();
    expect(res.withheld).toMatchObject({ a: 'a', b: 'a', f: 'a' });
    expect(check(res, 'fc')?.status).toBe('na');
    // c landed before the set failed: it, and what reads only it, stay.
    expect(res.values.c).toBeCloseTo(1.5, 6);
    expect(res.values.e).toBeCloseTo(3, 5);
    expect(withheldIn(res, 'c')).toBe(false);
    expect(check(res, 'ec')?.status).toBe('pass');
  });

  it('withholds an unknown never searched because the search before it failed', () => {
    // p fails (no crossing); q comes after it in the plan, reads p, and is never searched.
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'chain',
      params: [sought('p', 0, 1), sought('q', 0, 10)],
      required: { 'p^3 + p': '10', 'q^3/2': 'p' },
    });
    const res = evaluateSheet(doc, dev);
    expect(res.solve).toMatchObject({ kind: 'no-solution', unknown: 'p' });
    expect(res.values.p).toBeUndefined();
    expect(res.values.q).toBeUndefined();
    expect(res.withheld).toMatchObject({ p: 'p', q: 'p' });
  });

  /** A reads r, and r reads the gm of the transistor, which is sized on I. So I is found before A.
   *  `name` is a third value to find, with `left` equal to `right`. */
  const throughGm = (name: string, left: string, right: string): LinedSheet =>
    linesOfFile({
      formatVersion: 3,
      title: 'a value that waits on the transistor',
      params: [
        { name: 'I0', owner: 'spec', value: 1e-5 },
        sought('A', 0, 1),
        sought('I', 1e-6, 1e-4),
        sought(name, 0, 1),
      ],
      required: {
        '100*(A - r)^3 + 0.01*(A - r)': 0,
        '(I*1e5)^3 + I*1e5': 10,
        [left]: right,
      },
      transistors: [{ name: 'M1', type: 'n', L: 5e-7, id: 'I', gm_id: 10, vds: 0.6 }],
      equations: [{ name: 'r', expr: '0.5 + 1000*(M1.gm - 10*I0)' }],
    });

  it('finds the current of a transistor before a value that reads its gm', () => {
    const res = evaluateSheet(throughGm('B', '2*B', 'A'), dev);
    expect(res.solve).toEqual({ kind: 'settled' });
    expect(res.values.I).toBeCloseTo(2e-5, 9);
    expect(res.values.A).toBeCloseTo(0.6, 5);
    expect(res.values.B).toBeCloseTo(0.3, 5);
  });

  it('finds every value that a failed search does not reach', () => {
    // No F in [0, 1] satisfies its relation. A and I do not read F.
    const res = evaluateSheet(throughGm('F', 'F^3 + F', '40'), dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.withheld).toEqual({ F: 'F' });
    expect(res.values.A).toBeCloseTo(0.6, 5);
    expect(res.values.I).toBeCloseTo(2e-5, 9);
  });

  it('never says a solved param that was not found is not defined', () => {
    // A and B read each other through TT, and B = A² + 20 lies outside B's range for every A, so
    // neither is found. TT reads B, and has no value because B has none; B is a param of the
    // sheet, defined all along.
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'not settled',
      params: [sought('A', 0, 10), sought('B', 0, 10)],
      required: { 'A + TT': '5', 'B - A^2': '20' },
      equations: [{ name: 'TT', expr: 'B/2' }],
    });
    const res = evaluateSheet(doc, dev);
    expect(res.solve?.kind).toBe('no-solution');
    expect(res.withheld).toMatchObject({ A: 'A', B: 'A', TT: 'A' });
    expect(res.warnings.filter((w) => w.rule === 'sheet-undeclared')).toEqual([]);
  });

  it('never takes a param named after an inherited member of a plain object as imposed', () => {
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'a param named constructor',
      params: [sought('constructor', 0, 10), { name: 'k', owner: 'spec', value: 1 }],
      required: { 'constructor^3 + constructor': '10' },
      equations: [{ name: 'y', expr: 'constructor*k' }],
    });
    const res = evaluateSheet(doc, undefined, undefined, { imposed: { k: 1 } });
    expect(res.values.constructor).toBeCloseTo(2, 5);
    expect(res.values.y).toBeCloseTo(2, 5);
    expect(res.solve).toEqual({ kind: 'settled' });
  });

  it('reads an imposed param with no range at its imposed value: nothing is searched, so nothing waits', () => {
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'imposed, no range',
      params: [{ name: 'X', owner: 'choice', value: 'find' }],
      required: { X: '2' },
      equations: [{ name: 'y', expr: 'X*2' }],
    });
    const res = evaluateSheet(doc, undefined, undefined, { imposed: { X: 3 } });
    expect(res.values.X).toBe(3);
    expect(res.values.y).toBe(6);
    expect(res.withheld).toBeUndefined();
    const x = res.items?.find((i) => i.path.length === 0 && i.name === 'X');
    expect(x?.status === 'failed' ? textOf(x.cause).lines : []).not.toContain(
      'X has no range to search.',
    );
    expect(x?.status).not.toBe('failed');
  });

  it('says that nothing determines an unsearched param, where a check reads it directly', () => {
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'read directly',
      params: [
        { name: 'x', owner: 'choice', value: 'find' },
        sought('y', 0, 1),
        { name: 'k', owner: 'spec', value: 1 },
      ],
      required: { 'x^3 + x': '10', k: '2' },
      checks: [
        { id: 'cx', kind: 'critical', lhs: 'x', op: '<=', rhs: '1000' },
        { id: 'cy', kind: 'critical', lhs: 'y', op: '<=', rhs: '1000' },
      ],
    });
    for (const res of [runSheet(doc), evaluateSheet(doc)])
      expect(res.checks.map((c) => c.detail)).toEqual([
        'Not calculated, because the statements of the sheet do not determine one design.',
        'Not calculated, because no statement gives y a value.',
      ]);
  });

  it('keeps a pair found together as one beside a param that was not searched', () => {
    // A = 4 and B = 2. No statement moves z.
    const doc = linesOfFile(
      searching(
        [
          ...[sought('A', 0, 10), sought('B', 0, 10), sought('z', 0, 1)],
          { name: 'k', owner: 'spec', value: 1 },
        ],
        { P: 18, Q: 8, k: 2 },
        {
          equations: [
            { name: 'P', expr: 'A*A + B' },
            { name: 'Q', expr: 'B*B + A' },
          ],
        },
      ),
    );
    const inSet = (res: SheetResult) =>
      Object.fromEntries(
        (res.items ?? []).flatMap((i) =>
          i.kind === 'search' && i.status === 'ok' && i.attributes?.kind === 'search'
            ? [[i.name, i.attributes.nested]]
            : [],
        ),
      );
    const pair = { outer: 'A', inner: 'B' };
    expect(inSet(evaluateSheet(doc))).toEqual({ A: pair, B: pair });
  });

  it("says what follows from a refused param in the refusal's words, not a search's", () => {
    // x's relation does not read x, so the solve refuses x before any search: what reads x has no
    // value because x was refused, never because a search for it did not land.
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'refused',
      params: [sought('x', 0, 1), { name: 'k', owner: 'spec', value: 1 }],
      required: { k: '2' },
      equations: [
        { name: 'Av', expr: 'x*2' },
        { name: 'G', expr: 'Av + 1' },
      ],
      checks: [{ id: 'c', kind: 'critical', lhs: 'G', op: '>=', rhs: '0' }],
    });
    for (const res of [runSheet(doc), evaluateSheet(doc)]) {
      expect(Object.keys(res.withheld!)).toEqual(['x', 'Av', 'G']);
      expect(res.checks[0].detail).toBe('Not calculated, because no statement gives x a value.');
      // The refusal is the one error: nothing that reads x is a finding of its own.
      expect(res.warnings.filter((w) => w.severity === 'error').map((w) => w.message)).toEqual([
        'k is one too many, because the circuit already gives it. Remove k. No statement gives x, and the tool does not pick a value from the requirements yet. Give it a value, or a statement that sets it.',
      ]);
    }
    expect(waiting(runSheet(doc))).toEqual([
      '3 values and 1 requirement are not calculated, because the statements of the sheet do not determine one design.',
    ]);
    // One the solve does not refuse says nothing of a refusal: imposed, it takes its value, and with
    // no range its declaration problem is what the solve reports, in its own words.
    const imposed = evaluateSheet(doc, undefined, undefined, { imposed: { x: 0.5 } });
    expect(imposed.warnings.some((w) => /whose relation does not read/.test(w.message))).toBe(
      false,
    );
    const rangeless = linesOfFile({
      formatVersion: 3,
      title: 'no range',
      params: [{ name: 'x', owner: 'choice', value: 'find' }],
      required: { 'x^3 + x': '10' },
      equations: [
        { name: 'Av', expr: 'x*2' },
        { name: 'G', expr: 'Av + 1' },
      ],
      checks: [{ id: 'c', kind: 'critical', lhs: 'G', op: '>=', rhs: '0' }],
    });
    // Never searched, so nothing says that a search did not find it: it has no range to search.
    expect(
      evaluateSheet(rangeless)
        .warnings.filter((w) => w.severity === 'error')
        .map((w) => w.message),
    ).toEqual([
      'solved param "x" needs finite min < max — they are the range it is searched in, not slider bounds',
    ]);
    // Its own item says the same: no range to search, and how to give it one.
    const own = runSheet(rangeless).items?.find(
      (i) => i.kind === 'search' && i.name === 'x' && i.status === 'failed',
    );
    const said = own?.status === 'failed' ? textOf(own.cause) : undefined;
    expect(said?.lines).toEqual(['x has no range to search.']);
    expect(verdictText(runSheet(rangeless).verdict!).map(lineText)).toEqual([
      'The verdict is undetermined, because x has no range to search.',
    ]);
    expect(said?.fix && lineText(said.fix)).toBe(
      'Give x a range, with its minimum below its maximum.',
    );
    expect(waiting(runSheet(rangeless))).toEqual([
      '2 values and 1 requirement are not calculated, because the statements do not determine x.',
    ]);
  });

  it('says what waits on the failed search in one line, under its cause', () => {
    const res = runSheet(sheet('find'), dev);
    expect(waiting(res)).toEqual([
      '3 values, 1 requirement and 1 block are not calculated, because no value was found ' +
        'for x.',
    ]);
  });
});

describe('withheldIn — the structured guard a display blanks a field by', () => {
  it('reads the result, never the wording of a message', () => {
    const res = runSheet(sheet('find'), dev);
    expect(withheldIn(res, 'x')).toBe(true);
    // Rewording every message changes nothing.
    const reworded: SheetResult = {
      ...res,
      warnings: res.warnings.map((w) => ({ ...w, message: 'reworded' })),
    };
    expect(withheldIn(reworded, 'x')).toBe(true);
    // And a message that names the param does not blank it where the result holds its number.
    const ref = runSheet(sheet(1), dev);
    const named: SheetResult = {
      ...ref,
      warnings: [
        ...ref.warnings,
        { rule: 'sheet-solve', severity: 'error', message: 'solved param "x" did not settle' },
        { rule: 'sheet-solve', severity: 'error', message: 'constrained param "x" failed' },
      ],
    };
    expect(withheldIn(named, 'x')).toBe(false);
    expect(withheldIn(undefined, 'x')).toBe(false);
  });
});

describe('what a failed search does not touch is still searched', () => {
  const tail = loadLibrary().find((s) => s.file === 'otas/differential-pair-tail.json')!.doc;
  const kk: SheetVar = {
    name: 'kk',
    value: 0,
    min: 0,
    max: 10,
    designConstraint: { lhs: 'kk*2', rhs: '3' },
  };
  /** The tail pair at a common mode its tail node cannot reach, with kk declared before or after
   *  V_tail. */
  const withKk = (before: boolean): SheetDoc => {
    const params = withParams(tail, { CM_dc: 1.75 }).params;
    const i = params.findIndex((p) => p.name === 'V_tail');
    return {
      ...tail,
      params: before
        ? [...params.slice(0, i), kk, ...params.slice(i)]
        : [...params.slice(0, i + 1), kk, ...params.slice(i + 1)],
    };
  };

  it.each([true, false])(
    'finds a param that reads nothing unfound, declared first: %s',
    (first) => {
      const res = runSheet(withKk(first), table, undefined, REFS);
      expect(res.solve).toMatchObject({ kind: 'no-solution', unknown: 'V_tail' });
      expect(res.withheld?.V_tail).toBe('V_tail');
      expect(res.values.kk).toBeCloseTo(1.5, 6);
      expect(withheldIn(res, 'kk')).toBe(false);
    },
  );

  it('searches a later set that reads nothing unfound, and withholds one that does, by its cause', () => {
    // c is found; p reads c and has no root; q reads only c; r reads p.
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'plan',
      params: [sought('c', 0, 10), sought('p', 0, 1), sought('q', 0, 10), sought('r', 0, 10)],
      required: { 'c^3 + c': '4.875', 'p^3 + p': 'c + 10', 'q^3/9': 'c^2/0.75', 'r^3': 'p' },
    });
    const res = evaluateSheet(doc, dev);
    expect(res.solve).toMatchObject({ kind: 'no-solution', unknown: 'p' });
    expect(res.values.c).toBeCloseTo(1.5, 6);
    expect(res.values.q).toBeCloseTo(3, 5);
    expect(res.withheld).toEqual({ p: 'p', r: 'p' });
    // One failure, one message: r was never searched, as following from p.
    expect(res.warnings.filter((w) => w.rule === 'sheet-solve')).toHaveLength(1);
  });

  it('searches the rest where one declaration is malformed', () => {
    // b states no range: it cannot be searched. a reads nothing of it.
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'malformed',
      params: [
        sought('a', 0, 10),
        { name: 'b', owner: 'choice', value: 'find' },
        sought('d', 0, 10),
      ],
      required: { 'a^3 + a': '4.875', 'b^3 + b': '2', d: 'b^2 + 1' },
    });
    const res = evaluateSheet(doc, dev);
    expect(res.solve).toMatchObject({ kind: 'not-settled', why: 'malformed', unknowns: ['b'] });
    expect(res.values.a).toBeCloseTo(1.5, 6);
    expect(res.withheld).toEqual({ b: 'b', d: 'b' });
  });

  it('searches the rest where one range lies outside the wiring', () => {
    // The tail node's author's range lies above the supply: it is refused, and kk is still found.
    const doc = withKk(false);
    const refused: SheetDoc = {
      ...doc,
      params: doc.params.map((p) => (p.name === 'V_tail' ? { ...p, min: 2.5, max: 3 } : p)),
    };
    const res = runSheet(refused, table, undefined, REFS);
    expect(res.solve).toMatchObject({
      kind: 'not-settled',
      why: 'malformed',
      unknowns: ['V_tail'],
    });
    expect(res.withheld?.V_tail).toBe('V_tail');
    expect(res.values.kk).toBeCloseTo(1.5, 6);
  });
});

describe('a block whose own search fails withholds in its own report', () => {
  /** A child whose x has no root; the current of its transistor reads x, its check `xcap` reads x, and
   *  `ipos` reads only I. */
  const child: FileSheet = oneTransistor(
    { ...wired('M1', 'n', 'd g gnd gnd'), L: 0.5e-6, id: 'x*1e-5', gm_id: 10 },
    {
      params: [{ name: 'I', owner: 'spec', value: 1e-5 }, sought('x', 0, 1)],
      ports: [],
      imposed: { d: 0.6, g: 'find' },
      required: { '2*x + x^3': 10 },
      checks: [
        { id: 'xcap', kind: 'critical', lhs: 'x', op: '<=', rhs: 10 },
        { id: 'ipos', kind: 'critical', lhs: 'I', op: '>=', rhs: 0 },
      ],
      provides: ['x', 'I'],
    },
  );
  const parent = linesOfFile({
    formatVersion: 3,
    title: 'parent',
    sheets: [{ name: 's', sheet: child }],
    blocks: [{ name: 'c', ref: 's', ports: {} }],
    equations: [{ name: 'y', expr: 'c.x*2' }],
  });

  it('reports the child with no number for what its search did not find', () => {
    const res = evaluateSheet(parent, dev);
    const c = res.blocks![0];
    expect(c.solve).toMatchObject({ kind: 'no-solution', unknown: 'x' });
    // The device sized on x is not sized; the check that reads x is not evaluated; the one that
    // reads only I still is.
    expect(m1Of(c).sizing?.ok).not.toBe(true);
    expect(c.checks.find((r) => r.id === 'xcap')?.status).toBe('na');
    expect(c.checks.find((r) => r.id === 'ipos')?.status).toBe('pass');
    // The parent withholds what follows from the search as following from the block itself, and
    // reads what the search does not reach.
    expect(res.withheld).toEqual({ c__x: 'c', c__M1__W: 'c', y: 'c' });
    expect(res.values.c__I).toBe(1e-5);
    for (const w of res.warnings) if (w.cause !== undefined) expect(w.cause).toBe('c');
  });
});

describe('the verdict after a failure comes from the failure', () => {
  it('gives no answer for a pair of unknowns that was not found, its device withheld', () => {
    // a and b read each other with no common answer; the device's current reads a, so the result
    // after withholding has no device that could have been refused or read off its table. The
    // outer search of the pair finds no crossing, which proves nothing.
    const doc = linesOfFile(
      oneTransistor(
        { ...wired('M1', 'n', 'd g gnd gnd'), L: 'L', id: 'a*1e-6', gm_id: 10 },
        {
          params: [
            { name: 'L', owner: 'spec', value: 0.5e-6, operatingRange: { min: 0.4e-6 } },
            ...[sought('a', 0, 10), sought('b', 0, 10)],
          ],
          imposed: { d: 0.6, g: 'find' },
          required: { a: 'b + 1 + b^3/1000', b: 'a + 1 + a^3/1000' },
        },
      ),
    );
    const res = evaluateSheet(doc, dev);
    expect(res.solve).toMatchObject({ kind: 'no-solution' });
    expect(m1Of(res).sizing?.ok).not.toBe(true);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.rangeEnds?.[0].verdict).toBeUndefined();
  });
});

describe('a transistor waits on an equation that it reads and that has no number', () => {
  /** One transistor whose current reads the equation `name`, which reads itself. */
  const lone = (name: string): LinedSheet =>
    linesOfFile(
      oneTransistor(
        { L: 5e-7, id: `I + 0*${name}`, gm_id: 10, vds: 0.6 },
        {
          params: [{ name: 'I', owner: 'choice', value: 2e-5 }],
          equations: [{ name, expr: `2*${name}` }],
        },
      ),
    );
  const listed = (r: SheetResult): string[] => r.warnings.map((w) => w.message);

  it('names the equation, and says nothing of how the transistor is written', () => {
    const res = runSheet(lone('extra'), dev);
    expect(res.items?.find((i) => i.kind === 'device')).toMatchObject({
      status: 'withheld',
      on: [{ kind: 'value', name: 'extra', cause: 'cannot-evaluate' }],
    });
    expect(listed(res)).toEqual([
      '1 transistor is not calculated, because extra gives no number.',
      'extra gives no number. extra reads extra, which gives no number.',
    ]);
    expect(res.verdict?.verdict).toBe('undetermined');
  });

  it('reads an equation named like a function in the same way', () => {
    const max = lone('max');
    expect(listed(runSheet(max, dev))).toEqual([
      '1 transistor is not calculated, because max gives no number.',
      'max gives no number. max reads max, which gives no number.',
    ]);
  });

  it("reads the transistor's own value in an equation of the same name, and finds a loop through it", () => {
    // The width of the transistor and the temperature of its table have the names w and T. A sheet of
    // the older form reads both under the same names as its own values.
    const small = (doc: Partial<SheetDoc>): SheetDoc =>
      olderForm({
        title: 'one transistor',
        polarity: 'n',
        params: [
          { name: 'L', value: 0.5e-6 },
          { name: 'I', value: 2e-5 },
        ],
        givens: { L: 'L', id: 'I', gm_id: '10', vds: '0.6' },
        equations: [],
        checks: [],
        nodes: 'none',
        formatVersion: 2,
        ...doc,
      });
    for (const name of ['w', 'T', 'gm']) {
      const plain = runSheet(small({ equations: [{ name: 'copy', expr: name }] }), dev);
      const twice = runSheet(small({ equations: [{ name, expr: `2*${name}` }] }), dev);
      expect(twice.values[name]).toBe(2 * plain.values.copy);
    }
    // The current reads the width of the block, whose current reads w.
    const child: SheetDoc = olderForm({
      title: 'child',
      polarity: 'n',
      params: [
        { name: 'L', value: 0.5e-6 },
        { name: 'I', value: 1e-5 },
      ],
      givens: { L: 'L', id: 'I', gm_id: '12', vds: '0.6' },
      equations: [],
      checks: [],
      provides: ['W'],
    });
    const doc = small({
      equations: [{ name: 'w', expr: '2*w' }],
      blocks: [{ name: 'b', doc: child, params: { I: 'I + 0*w' } }],
      givens: { L: 'L', id: 'I + 0*b__W', gm_id: '10', vds: '0.6' },
    });
    expect(waiting(runSheet(doc, dev))).toEqual([
      '1 value, 1 requirement and 1 block are not calculated, because the statements do not determine the device of this sheet.',
    ]);
  });
});
