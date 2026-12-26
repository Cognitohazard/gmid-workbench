// The DC-input rule (`sheet-dc-inputs`) and the assumption list a result carries. Each case is a
// small purpose-built document whose DC inputs can be read off by eye: which params a device's
// bias is built from, and what class each one was given. The expectations are those readings,
// not anything the engine computed.

import { describe, it, expect } from 'vitest';
import { withColumns } from '../demo';
import { additiveCoefficient, namesOf } from '../expr';
import {
  analyzeStructure,
  EXAMPLES,
  exprProvenance,
  runSheet,
  typedVoltages,
  validateSheet,
  type RootClass,
} from './index';
import { heldTreeOf, movedWith } from './depends';
import { structureGates } from './gate';
import { linesOf } from './lines';
import { searchOrder, treeOf } from './structure';
import type { FileSheet } from './file';
import { linesOfFile, m1Of, oneTransistor } from './file/file.fixtures';
import { heldShape, olderForm } from './lines.fixtures';
import { blockPath, holdAsConstraint, holds, rangePoints } from './types';
import { type SheetGivens, type SheetDoc, type SheetVar } from './types';
import { loadLibrary, REFS, sheet, table, notACircuit } from './library.fixtures';
import { resolveSheetRefs } from './resolve';
import { columnOf } from '../read';

/** A leaf that sizes one device with its drain bias taken from the param `vd`. */
const leaf = (givens: Partial<SheetGivens> = {}, params: SheetVar[] = []): SheetDoc =>
  olderForm({
    title: 'leaf',
    polarity: 'n',
    params: [
      { name: 'L', value: 0.5e-6, unit: 'm' },
      { name: 'I', value: 10e-6, unit: 'A' },
      { name: 'vd', value: 0.6, unit: 'V' },
      ...params,
    ],
    givens: { L: 'L', id: 'I', gm_id: '10', vds: 'vd', ...givens },
    equations: [],
    checks: [],
    provides: ['vgs', 'id'],
  });

/** The leaf with its drain-bias param `vd` amended. */
const withVd = (patch: Partial<SheetVar>): SheetDoc => {
  const d = leaf();
  d.params = d.params.map((p) => (p.name === 'vd' ? { ...p, ...patch } : p));
  return d;
};

/** A grandchild leaf biased from the top-level VDD through two override hops (top → mid → leaf). */
const overrideChain = (cls?: 'independent'): SheetDoc =>
  olderForm({
    title: 'top',
    polarity: 'n',
    params: [{ name: 'VDD', value: 1.8, unit: 'V', ...(cls ? { class: cls } : {}) }],
    equations: [],
    checks: [],
    blocks: [
      {
        name: 'mid',
        doc: {
          title: 'mid',
          polarity: 'n',
          params: [{ name: 'V_m', value: 1, unit: 'V' }],
          equations: [],
          checks: [],
          blocks: [{ name: 'leaf', doc: leaf(), params: { vd: 'V_m - 0.2' } }],
        },
        params: { V_m: 'VDD' },
      },
    ],
  });

/** The top device's drain reads `c__g__lvl`: c re-exports its child g's equation `lvl`, which is
 *  g's own voltage V_g — or, when `fed`, the top-level V_top handed down through c's param V_c. */
const reExport = (fed = false): SheetDoc => {
  const g: SheetDoc = olderForm({
    title: 'g',
    polarity: 'n',
    params: [{ name: 'V_g', value: 0.5, unit: 'V' }],
    equations: [{ name: 'lvl', expr: 'V_g + 0.1' }],
    checks: [],
    provides: ['lvl'],
  });
  const c: SheetDoc = olderForm({
    title: 'c',
    polarity: 'n',
    params: fed ? [{ name: 'V_c', value: 0.5, unit: 'V' }] : [],
    equations: [],
    checks: [],
    blocks: [{ name: 'g', doc: g, ...(fed ? { params: { V_g: 'V_c' } } : {}) }],
    provides: ['g__lvl'],
  });
  const top = leaf({ vds: 'c__g__lvl' }, fed ? [{ name: 'V_top', value: 0.4, unit: 'V' }] : []);
  return olderForm({
    ...top,
    blocks: [{ name: 'c', doc: c, ...(fed ? { params: { V_c: 'V_top' } } : {}) }],
  });
};

/** A drain biased from V_c, with a range end substituting V_lo for it. */
const rangeEndDoc = (lo: Partial<SheetVar>): SheetDoc =>
  olderForm({
    ...leaf({ vds: 'V_c' }),
    params: [
      ...leaf().params,
      { name: 'V_c', value: 0.6, unit: 'V', class: 'independent' },
      { name: 'V_lo', value: 0.3, unit: 'V', ...lo },
    ],
    operatingRange: [{ name: 'lo', set: { V_c: 'V_lo' } }],
  });

/** A pair device standing on a tail node that the engine constrains so the common mode lands on CM.
 *  */
const constrainedTail = (tail: Partial<SheetVar> = {}): SheetDoc =>
  olderForm({
    title: 't',
    polarity: 'n',
    params: [
      { name: 'CM', value: 1, unit: 'V', class: 'independent' },
      { name: 'V_out', value: 1.2, unit: 'V', class: 'assumed' },
      {
        name: 'V_tail',
        value: 0.3,
        min: 0.05,
        max: 0.8,
        unit: 'V',
        designConstraint: { lhs: 'V_tail + m__vgs', rhs: 'CM' },
        ...tail,
      },
    ],
    equations: [],
    checks: [],
    blocks: [
      {
        name: 'm',
        doc: leaf({ vsb: 'vs' }, [{ name: 'vs', value: 0, unit: 'V' }]),
        params: { vd: 'V_out - V_tail', vs: 'V_tail' },
      },
    ],
  });

/** A leaf whose source node V_s the engine constrains so that V_s + vgs lands on CM_k; its drain
 *  level is stated. */
const constrainedSource = (): SheetDoc => {
  const d = leaf({ vsb: 'V_s' }, [
    {
      name: 'V_s',
      value: 0.2,
      min: 0,
      max: 0.8,
      unit: 'V',
      designConstraint: { lhs: 'V_s + vgs', rhs: 'CM_k' },
    },
    { name: 'CM_k', value: 0.9, unit: 'V' },
  ]);
  d.params = d.params.map((p) => (p.name === 'vd' ? { ...p, class: 'independent' } : p));
  return d;
};

/** A drain V_x torn against the equation `tgt`, which reads V_up: V_x is solved, V_up decides it.
 *  */
const tornDrain = (up: Partial<SheetVar>): SheetDoc =>
  olderForm({
    ...leaf({ vds: 'V_x' }),
    params: [
      ...leaf().params,
      { name: 'V_x', value: 0.5, min: 0, max: 1.2, unit: 'V', solveFor: 'tgt' },
      { name: 'V_up', value: 0.7, unit: 'V', ...up },
    ],
    equations: [{ name: 'tgt', expr: 'V_up - 0.1' }],
  });

/** A parent embedding `child` as `k` and overriding `name` with the assumed parent voltage `V_p`. */
const overriding = (child: SheetDoc, name: string): SheetDoc =>
  olderForm({
    title: 'p',
    polarity: 'n',
    params: [{ name: 'V_p', value: 0.3, unit: 'V', class: 'assumed' }],
    equations: [],
    checks: [],
    blocks: [{ name: 'k', doc: child, params: { [name]: 'V_p' } }],
  });

const dcFindings = (doc: SheetDoc) =>
  validateSheet(doc).filter((w) => w.rule === 'sheet-dc-inputs' && w.severity === 'error');

/** The params that the transistors of a sheet are sized from, by class and in the order of the file:
 *  what each quantity that a transistor states rests on. */
const inputs = (doc: SheetDoc): Record<RootClass, string[]> => {
  const { levels } = treeOf(linesOf(doc));
  const read = [...levels.values()].flatMap(({ path, line }) =>
    Object.values(line?.states ?? {}).map(
      (x) => exprProvenance(doc, (x?.at ?? path).slice(0, -1), x?.written ?? '').roots,
    ),
  );
  const params = [...levels.values()].flatMap((lv) => lv.params.map((p) => `${lv.path}${p.name}`));
  const of = (c: RootClass) => params.filter((p) => read.some((roots) => roots[c].includes(p)));
  return {
    independent: of('independent'),
    assumed: of('assumed'),
    solved: of('solved'),
    hold: of('hold'),
    unclassified: of('unclassified'),
  };
};

/** The devices of a run that wait on themselves, each by the path of its block. */
const looped = (doc: SheetDoc, on = table): string[] =>
  (runSheet(olderForm(notACircuit(doc)), on).items ?? []).flatMap((i) =>
    i.status === 'failed' && i.cause.kind === 'not-determined' && i.cause.data.why === 'loop'
      ? [i.path.join('.')]
      : [],
  );

describe('sheet-dc-inputs — every voltage a device is biased from carries a class', () => {
  it('an unclassified voltage root is an error naming the param and the device it sizes', () => {
    const doc: SheetDoc = olderForm({
      title: 't',
      polarity: 'n',
      params: [{ name: 'V_node', value: 0.9, unit: 'V' }],
      equations: [],
      checks: [],
      blocks: [{ name: 'm', doc: leaf(), params: { vd: 'V_node - 0.1' } }],
    });
    const errs = dcFindings(doc);
    expect(errs).toHaveLength(1);
    expect(errs[0].symbol).toBe('V_node');
    expect(errs[0].message).toMatch(/"V_node"/);
    expect(errs[0].message).toMatch(/"m"/);
  });

  it('names each device that an unclassified voltage feeds', () => {
    // V_x is the drain voltage of a and of c. The drain of b is on the gate voltage that a is sized
    // to, so V_x does not feed b.
    const doc: SheetDoc = olderForm({
      title: 't',
      polarity: 'n',
      params: [{ name: 'V_x', value: 0.9, unit: 'V' }],
      equations: [],
      checks: [],
      blocks: [
        { name: 'a', doc: leaf(), params: { vd: 'V_x' } },
        { name: 'b', doc: leaf(), params: { vd: 'a__vgs' } },
        { name: 'c', doc: leaf(), params: { I: 'a__id', vd: 'V_x' } },
      ],
    });
    expect(dcFindings(doc)).toHaveLength(1);
    expect(dcFindings(doc)[0].message).toMatch(/feeds the sizing of "a", "c" but/);
  });

  it("names the sheet's own device when the root feeds the top-level givens", () => {
    const doc = leaf();
    const errs = dcFindings(doc);
    expect(errs.map((w) => w.symbol)).toEqual(['vd']);
    expect(errs[0].message).toMatch(/this sheet's own device/);
  });

  it('lists independent and assumed roots by class, and raises nothing', () => {
    const doc: SheetDoc = olderForm({
      title: 't',
      polarity: 'n',
      params: [
        { name: 'VDD', value: 1.8, unit: 'V', class: 'independent' },
        { name: 'V_out', value: 0.9, unit: 'V', class: 'assumed' },
      ],
      equations: [],
      checks: [],
      blocks: [
        { name: 'lo', doc: leaf(), params: { vd: 'V_out' } },
        { name: 'hi', doc: leaf(), params: { vd: 'VDD - V_out' } },
      ],
    });
    expect(dcFindings(doc)).toEqual([]);
    const r = inputs(doc);
    expect(r.independent).toEqual(['VDD']);
    expect(r.assumed).toEqual(['V_out']);
    expect(r.solved).toEqual([]);
  });

  it('a voltage param that reaches no device needs no class', () => {
    const doc: SheetDoc = olderForm({
      ...leaf({ vds: '0.6' }),
      // One unused, one read only by a check: neither is part of any device's bias.
      params: [...leaf().params, { name: 'V_spare', value: 1, unit: 'V' }],
      checks: [{ id: 'r', kind: 'advisory', lhs: 'vd', op: '<=', rhs: 'V_spare' }],
    });
    expect(dcFindings(doc)).toEqual([]);
    expect(typedVoltages(doc).unclassified).toEqual([]);
    expect(inputs(doc).unclassified).not.toContain('V_spare');
  });

  it('follows a grandchild back to a top-level param through two override hops', () => {
    // Unclassified: the grandchild's bias is VDD's, and the finding names that grandchild by path.
    const errs = dcFindings(overrideChain());
    expect(errs.map((w) => w.symbol)).toEqual(['VDD']);
    expect(errs[0].message).toMatch(/"mid\.leaf"/);
    // Classified: found, and the overridden params in between are not roots.
    expect(inputs(overrideChain('independent')).independent).toEqual(['VDD']);
    expect(typedVoltages(overrideChain('independent')).unclassified).toEqual([]);
  });

  it('a root the parent does not override is the child’s own, qualified by its path', () => {
    const doc: SheetDoc = olderForm({
      title: 't',
      polarity: 'n',
      params: [],
      equations: [],
      checks: [],
      blocks: [{ name: 'k', doc: leaf() }],
    });
    expect(dcFindings(doc).map((w) => w.symbol)).toEqual(['k.vd']);
  });

  it('a child param named like an object built-in is overridden only by its own key', () => {
    // The parent overrides `I` and nothing else, so the child's `constructor` voltage keeps its
    // own value and is the child's root, exactly as it is when the child stands alone.
    const child = leaf({ vds: 'constructor' }, [{ name: 'constructor', value: 0.6, unit: 'V' }]);
    const doc: SheetDoc = olderForm({
      title: 't',
      polarity: 'n',
      params: [],
      equations: [],
      checks: [],
      blocks: [{ name: 'k', doc: child, params: { I: '2e-5' } }],
    });
    expect(dcFindings(child).map((w) => w.symbol)).toEqual(['constructor']);
    expect(dcFindings(doc).map((w) => w.symbol)).toEqual(['k.constructor']);
  });
});

describe('sheet-dc-inputs — what the walk follows, and what it does not', () => {
  it('a value a range end substitutes is a DC input like the centre it replaces', () => {
    expect(dcFindings(rangeEndDoc({})).map((w) => w.symbol)).toEqual(['V_lo']);
    expect(inputs(rangeEndDoc({ class: 'independent' })).independent).toEqual(['V_c', 'V_lo']);
    // An assumed range end is reported with the result, exactly as an assumed centre would be.
    expect(runSheet(rangeEndDoc({ class: 'assumed' }), table).assumptions).toEqual(['V_lo']);
  });

  it('follows a grandchild scalar a child re-exports up to the param behind it', () => {
    // Nothing but the re-export reads V_g, so it is reached only through `c__g__lvl`.
    const errs = dcFindings(reExport());
    expect(errs.map((w) => w.symbol)).toEqual(['c.g.V_g']);
    expect(errs[0].message).toMatch(/this sheet's own device/);
  });

  it('a name it cannot place is left to the other checks, never read as the device itself', () => {
    // A child known only by reference, a key the child does not provide, and a misspelt name:
    // none of them is the top device's own quantity, so none of them is a loop through it.
    const refOnly: SheetDoc = olderForm({
      ...leaf({ vds: 'vd - c__vgs' }),
      blocks: [{ name: 'c', ref: 'somewhere/else' }],
    });
    const unprovided: SheetDoc = olderForm({
      ...leaf({ vds: 'vd - c__vth' }),
      blocks: [{ name: 'c', doc: leaf() }],
    });
    const typo: SheetDoc = leaf({ vds: 'vd - vdd_typo' });
    for (const doc of [refOnly, unprovided, typo]) expect(looped(doc)).toEqual([]);
  });

  it('before the sizing runs `w` is the table width, not the device: a given in unit widths is no loop', () => {
    // A given is evaluated before its device is sized, when `w` is still the table's
    // characterization width, so `W: 4*w` reads the table, not this device's own operating point.
    // The sheet validates clean and sizes to exactly four table widths.
    const doc: SheetDoc = olderForm(
      notACircuit({
        ...withVd({ class: 'independent' }),
        givens: { L: 'L', W: '4*w', gm_id: '10', vds: 'vd' },
      }),
    );
    expect(validateSheet(doc).filter((w) => w.severity === 'error')).toEqual([]);
    const res = runSheet(doc, table);
    expect(res.sizing?.ok, res.sizing?.error).toBe(true);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.sizing!.W / table.meta.W!).toBeCloseTo(4, 12);
  });

  it("a sizing child's provided pass-through column is that child's device", () => {
    // `foo` is none of c's params or equations, so c can only publish it from its sizing: the
    // table read at c's operating point. c's drain is the top device's own vgs, and the top
    // device's drain is c__foo: each device's sizing rests on the other's, with nothing solving the
    // loop. The first of the two fails, and the other waits on it.
    const doc: SheetDoc = olderForm({
      ...leaf({ vds: 'c__foo' }),
      blocks: [{ name: 'c', doc: { ...leaf(), provides: ['foo'] }, params: { vd: 'vgs' } }],
    });
    const gm = columnOf(table.grid, 'gm')!;
    expect(looped(doc, withColumns(table, { foo: gm }))).toEqual(['']);
  });

  it("a sizing child's provided equation or param is followed into the child, not read as its device", () => {
    // c sizes its own device from L, I and its stated vd; V_r is none of those. The top device's
    // drain reads V_r through c — by an equation `lvl = V_r + 0.1`, or by the param itself — so V_r
    // is a DC input of the top device alone, and it carries no class. Reading either key as c's
    // device would follow c's givens instead, which never reach V_r.
    const viaChild = (key: string, equations: SheetDoc['equations']): SheetDoc => {
      const c = withVd({ class: 'independent' });
      c.params.push({ name: 'V_r', value: 0.5, unit: 'V' });
      return olderForm({
        ...leaf({ vds: `c__${key}` }),
        blocks: [{ name: 'c', doc: { ...c, equations, provides: [key] } }],
      });
    };
    const expected = [{ param: 'c.V_r', devices: ['givens'] }];
    const viaEquation = viaChild('lvl', [{ name: 'lvl', expr: 'V_r + 0.1' }]);
    expect(typedVoltages(viaEquation).unclassified).toEqual(expected);
    expect(typedVoltages(viaChild('V_r', [])).unclassified).toEqual(expected);
  });
});

describe('sheet-dc-inputs — solved is derived, never authored', () => {
  it('a constrained param is solved, and the spec on the far side of the constraint is a DC input too', () => {
    expect(dcFindings(constrainedTail())).toEqual([]);
    const r = inputs(constrainedTail());
    expect(r.solved).toEqual(['V_tail']);
    expect(r.independent).toEqual(['CM']);
    expect(r.assumed).toEqual(['V_out']);
  });

  it('the far side of a design constraint is held to the same rule', () => {
    const doc = constrainedTail();
    doc.params[0] = { name: 'CM', value: 1, unit: 'V' };
    expect(dcFindings(doc).map((w) => w.symbol)).toEqual(['CM']);
  });

  it('authoring class "solved" is an error', () => {
    const doc = withVd({ class: 'solved' as never });
    const errs = dcFindings(doc);
    expect(errs.some((w) => w.location === 'vd' && /derived, never authored/.test(w.message))).toBe(
      true,
    );
  });

  it('an unknown class, or a class on an engine-solved param, is an error', () => {
    const typo = withVd({ class: 'indepedent' as never });
    // The message offers the classes an author may write, which are exactly these two.
    expect(
      dcFindings(typo).some((w) =>
        /unknown class "indepedent" — use one of "independent", "assumed"$/.test(w.message),
      ),
    ).toBe(true);
    const both = constrainedTail({ class: 'assumed' });
    expect(dcFindings(both).map((w) => w.location)).toEqual(['V_tail']);
  });

  it('a parent override of a constrained child param is no input: the constraint and its far side are', () => {
    // The engine searches k's source node V_s in its own range and ignores the override, so V_p
    // decides nothing. V_s is solved, and CM_k — the voltage the constraint aims
    // the source at — is the real input, unclassified here.
    const doc = overriding(constrainedSource(), 'V_s');
    expect(inputs(doc).solved).toEqual(['k.V_s']);
    expect(inputs(doc).assumed).toEqual([]);
    expect(typedVoltages(doc).unclassified.map((u) => u.param)).toEqual(['k.CM_k']);
  });

  it('a parent override of a torn child param is ignored: the target behind it is the input', () => {
    // A solveFor param is searched in its own range like a constrained one, whatever is wired in.
    // So V_p is no input, V_x is solved, and V_up — which the target equation reads — must be
    // classified.
    const doc = overriding(tornDrain({}), 'V_x');
    expect(inputs(doc).solved).toEqual(['k.V_x']);
    expect(inputs(doc).assumed).toEqual([]);
    expect(typedVoltages(doc).unclassified.map((u) => u.param)).toEqual(['k.V_up']);
  });
});

describe('hold — a node under a gate is stated at the nominal run and re-solved where held', () => {
  /** The leaf with its drain on node X: `vds = vd - X`, body on X, and X carrying `patch`. */
  const onNode = (patch: Partial<SheetVar>): SheetDoc =>
    olderForm(
      notACircuit(
        leaf({ vds: 'vd - X', vsb: 'X' }, [
          { name: 'X', value: 0.2, unit: 'V', min: 0, max: 0.4, ...patch },
        ]),
      ),
    );
  const errors = (doc: SheetDoc): string[] =>
    validateSheet(doc)
      .filter((w) => w.severity === 'error')
      .map((w) => w.message);

  it('classes a node under a gate `hold`: no authored class is asked for, and it is no assumption', () => {
    // X feeds the givens, so it is a DC input; the hold is what says where it comes from.
    const doc = onNode({ hold: 'X + vgs' });
    doc.params = doc.params.map((p) => (p.name === 'vd' ? { ...p, class: 'independent' } : p));
    expect(errors(doc)).toEqual([]);
    expect(inputs(doc).hold).toEqual(['X']);
    expect(typedVoltages(doc)).toEqual({ assumed: [], unclassified: [] });
  });

  it('refuses a class on a node under a gate, and a hold beside a design constraint or a solveFor', () => {
    expect(errors(onNode({ hold: 'X + vgs', class: 'assumed' }))).toContainEqual(
      expect.stringMatching(/param "X" carries hold, so its class is derived/),
    );
    const three = /param "X" carries hold and also has a design constraint or carries solveFor/;
    expect(
      errors(onNode({ hold: 'X + vgs', designConstraint: { lhs: 'X', rhs: 'vd' } })),
    ).toContainEqual(expect.stringMatching(three));
    expect(errors(onNode({ hold: 'X + vgs', solveFor: 'vgs' }))).toContainEqual(
      expect.stringMatching(three),
    );
  });

  it('needs a range to re-solve the node in', () => {
    expect(errors(onNode({ hold: 'X + vgs', min: undefined }))).toContainEqual(
      expect.stringMatching(/hold param "X" needs finite min < max/),
    );
  });

  it('accepts only a sum in which the node appears once, bare or times a number', () => {
    // The node's own term has to be there to read: once, at the top of the sum.
    const shape = /hold ".*" must be a sum of terms in which X appears exactly once/;
    for (const ok of ['X + vgs', 'vd - X + vgs', '-(2*X) + vgs', '1e-9*X'])
      expect(errors(onNode({ hold: ok })).filter((m) => shape.test(m))).toEqual([]);
    for (const bad of [
      'vgs', // the node is absent
      '(0.7 + X) - 0.7 - X', // twice, and they cancel
      'X*vgs/vgs - X', // twice
      'X + abs(X)', // once as a term, once inside a call
      'X^2', // not a term of the sum
      'min(X, 2)',
      'X/2 + vgs', // divided, not multiplied by a number
      'vd*X + vgs', // the coefficient is a param
    ])
      expect(errors(onNode({ hold: bad }))).toContainEqual(expect.stringMatching(shape));
  });

  it('refuses a range end that sets a node under a gate', () => {
    // A range end re-solves the node; an override there would be thrown away.
    const doc = onNode({ hold: 'X + vgs' });
    doc.operatingRange = [{ name: 'hi', set: { X: '0.3' } }];
    expect(errors(doc)).toContainEqual(
      expect.stringMatching(/range end "hi" sets "X", which carries hold/),
    );
  });

  it('groups nodes under a gate that depend on each other into one set, and refuses nothing', () => {
    // Two nodes each re-solved through the other's device: X through a quantity biased from Y, Y
    // through an equation that reads X. Typed, the sheet evaluates; in a corner check, the two depend on each
    // other, and a corner check settles them together by repeated sweeps.
    const doc = olderForm(
      notACircuit(
        leaf({ vds: 'vd - X', vsb: 'Y' }, [
          { name: 'X', value: 0.2, unit: 'V', min: 0, max: 0.4, hold: 'X + vgs' },
          { name: 'Y', value: 0.1, unit: 'V', min: 0, max: 0.4, hold: 'Y + r' },
        ]),
      ),
    );
    doc.equations = [{ name: 'r', expr: '2*X' }];
    doc.params = doc.params.map((p) => (p.name === 'vd' ? { ...p, class: 'independent' } : p));
    expect(errors(doc)).toEqual([]);
    const held = {
      ...doc,
      params: doc.params.map((p) => (holds(p) ? holdAsConstraint(p, '0.5') : p)),
    };
    expect(searchOrder(held)).toEqual([['X', 'Y']]);
  });
});

describe('hold — the solve order is checked on the document a range end really runs', () => {
  const errors = (doc: SheetDoc): string[] =>
    validateSheet(doc)
      .filter((w) => w.severity === 'error')
      .map((w) => w.message);
  const dev = (givens: SheetGivens, provide: string[]): SheetDoc =>
    olderForm({
      title: 'dev',
      polarity: 'n',
      params: [
        { name: 'L', value: 0.5e-6, unit: 'm' },
        { name: 'I', value: 10e-6, unit: 'A' },
        { name: 'gmT', value: 1e-4, unit: 'S' },
        { name: 'vd', value: 0.3, unit: 'V' },
        { name: 'vs', value: 0, unit: 'V' },
      ],
      givens,
      equations: [],
      checks: [],
      provides: provide,
    });
  /** A pair device under a cascode. The pair is given gm and gm/ID, so its current is a result
   *  of its sizing; the cascode carries that current. The tail is constrained to the common mode
   *  and the cascode node carries `node`. */
  const stack = (node: Partial<SheetVar>): SheetDoc =>
    olderForm(
      notACircuit({
        title: 'stack',
        polarity: 'n',
        params: [
          { name: 'CM', value: 0.9, unit: 'V', class: 'independent' },
          { name: 'CM_hi', value: 1.0, unit: 'V', class: 'independent' },
          { name: 'V_out', value: 0.9, unit: 'V', class: 'independent' },
          {
            name: 'V_tail',
            value: 0.3,
            unit: 'V',
            min: 0.1,
            max: 0.45,
            designConstraint: { lhs: 'V_tail + in__vgs', rhs: 'CM' },
          },
          { name: 'V_a', value: 0.55, unit: 'V', min: 0.46, max: 0.85, ...node },
        ],
        equations: [],
        checks: [],
        blocks: [
          {
            name: 'in',
            doc: dev({ L: 'L', gm: 'gmT', gm_id: '10', vds: 'vd', vsb: 'vs' }, ['vgs', 'id']),
            params: { vd: 'V_a - V_tail', vs: 'V_tail' },
          },
          {
            name: 'casc',
            doc: dev({ L: 'L', id: 'I', gm_id: '10', vds: 'vd', vsb: 'vs' }, ['vgs']),
            params: { I: 'in__id', vd: 'V_out - V_a', vs: 'V_a' },
          },
        ],
        operatingRange: [{ name: 'hi', set: { CM: 'CM_hi' } }],
      }),
    );

  it('reads the givens as a range end rewrites them, not as authored', () => {
    // As authored, the pair's current comes out of its sizing, which reads the tail; the cascode
    // carries that current, so its gate-source voltage would wait on the tail while the tail
    // waits on the cascode node. A range end holds the pair's width and current as numbers, so
    // there the cascode reads no tail at all: two sets of one, the node, then the tail.
    expect(errors(stack({ hold: 'V_a + casc__vgs' }))).toEqual([]);
    expect(searchOrder(stack({ hold: 'V_a + casc__vgs' }))).toEqual([['V_tail']]);
    expect(searchOrder(heldShape(stack({ hold: 'V_a + casc__vgs' })))).toEqual([
      ['V_a'],
      ['V_tail'],
    ]);
  });

  it('refuses nothing across levels: a param of the sheet and one of its block can read each other', () => {
    // The parent constrains P against the child's Q; the child constrains Q against X/2; the parent
    // wires X = P. Q stands alone in its relation, so it is calculated at each value of P. The
    // fixed-hardware form finds X from its hold instead, and Q follows from it. Neither has anything to
    // refuse.
    const doc: SheetDoc = olderForm({
      title: 'parent',
      polarity: 'n',
      params: [
        { name: 'P', value: 0.5, min: 0, max: 1, designConstraint: { lhs: 'P + c__Q', rhs: '1' } },
      ],
      equations: [],
      checks: [],
      blocks: [
        {
          name: 'c',
          params: { X: 'P' },
          doc: {
            title: 'child',
            polarity: 'n',
            provides: ['Q'],
            params: [
              { name: 'Q', value: 0.5, min: 0, max: 1, designConstraint: { lhs: 'Q', rhs: 'X/2' } },
              { name: 'X', value: 0, min: 0, max: 1, hold: 'X + B' },
              { name: 'B', value: 0.1 },
            ],
            equations: [],
            checks: [],
          },
        },
      ],
    });
    expect(errors(doc)).toEqual([]);
    expect(searchOrder(doc)).toEqual([['P']]);
    expect(searchOrder(heldShape(doc))).toEqual([['c.X'], ['P']]);
  });

  it('counts a held expression among the expressions a sheet reads', () => {
    // The cascode does not publish vgs here, so the hold names a scalar nothing provides. The
    // sheet says so the way it does for an equation or a design constraint.
    const doc = stack({ hold: 'V_a + casc__vgs' });
    doc.blocks![1].doc!.provides = [];
    expect(validateSheet(doc).map((w) => w.message)).toContainEqual(
      expect.stringMatching(/casc__vgs/),
    );
  });

  it('warns where a parent passes a value into a node its child holds', () => {
    // The wired value is honoured at the design point; a range end re-solves the node inside the
    // child, and the parent goes on reading its own number for it.
    const doc: SheetDoc = olderForm({
      title: 'p',
      polarity: 'n',
      params: [{ name: 'Xp', value: 0.25, unit: 'V', class: 'independent' }],
      equations: [],
      checks: [],
      blocks: [
        {
          name: 'k',
          params: { X: 'Xp' },
          doc: leaf({ vds: 'vd - X', vsb: 'X' }, [
            { name: 'X', value: 0.2, unit: 'V', min: 0, max: 0.4, hold: 'X + vgs' },
          ]),
        },
      ],
    });
    expect(
      validateSheet(doc)
        .filter((w) => w.severity === 'warning')
        .map((w) => w.message),
    ).toContainEqual(expect.stringMatching(/block "k" override "X" sets a node the child holds/));
  });

  it('reads no coefficient out of a source the engine cannot evaluate', () => {
    for (const src of ['X + foo[X]', 'X + "X"', 'X + (a + b)(2)'])
      expect(additiveCoefficient(src, 'X')).toBeUndefined();
    expect(additiveCoefficient('X + 100m', 'X')).toBe(1);
  });
});

describe('sheet-dc-inputs — a device may not depend on its own operating point unsolved', () => {
  it('is an error that names the transistor, and what is on the loop waits on the transistor', () => {
    // The drain-source voltage of M1 is the equation x of block c, and c reads the gate-source voltage
    // of M1.
    const half: FileSheet = {
      formatVersion: 3,
      title: 'c',
      params: [{ name: 'p', owner: 'spec', value: 0.6 }],
      equations: [{ name: 'x', expr: '1.5*p' }],
      provides: ['x'],
    };
    const file = oneTransistor(
      { L: 0.5e-6, id: 10e-6, gm_id: 10, vds: 'c.x' },
      {
        sheets: [{ name: 'half', sheet: half }],
        blocks: [{ name: 'c', ref: 'half', params: { p: 'M1.vgs' } }],
      },
    );
    const res = runSheet(linesOfFile(file), table);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.warnings.filter((w) => w.severity === 'error').map((w) => w.message)).toEqual([
      'The statements of the sheet do not determine one design. Transistor M1 depends on its own ' +
        'operating point. No statement solves this loop.',
    ]);
    expect(m1Of(res).sizing).toMatchObject({
      ok: false,
      loop: expect.arrayContaining(['M1.vgs', 'c.p']),
    });
    const onM1 = { status: 'withheld', on: [{ kind: 'device', path: ['M1'], name: 'givens' }] };
    for (const name of ['p', 'x'])
      expect(res.items?.find((i) => i.path[0] === 'c' && i.name === name)).toMatchObject(onM1);
  });

  it('is accepted when a solveFor closes it', () => {
    const closed: SheetDoc = olderForm({
      ...leaf({ vds: '1.5*vgs_est' }),
      params: [...leaf().params, { name: 'vgs_est', value: 0.6, unit: 'V', solveFor: 'vgs' }],
    });
    expect(looped(closed)).toEqual([]);
    expect(inputs(closed).solved).toEqual(['vgs_est']);
  });

  it('shows what the loop does not touch, and withholds what reads it', () => {
    // The current of A follows from its own width, so neither of the two is known. Its gm/ID, its
    // length and its drain voltage place its operating point all the same. B copies its current.
    const bias = { L: 0.5e-6, gm_id: 10, vds: 0.6 };
    const file: FileSheet = {
      formatVersion: 3,
      title: 't',
      transistors: [
        { name: 'A', type: 'n', ...bias, id: 'A.W * 1' },
        { name: 'B', type: 'n', ...bias, id: 'A.id' },
      ],
      equations: [
        { name: 'vov', expr: 'A.vgs - 0.4' },
        { name: 'twice', expr: '2*B.id' },
      ],
    };
    const res = runSheet(linesOfFile(file), table);
    const alone = runSheet(linesOfFile(oneTransistor({ ...bias, id: 10e-6 })), table);
    expect(res.items).toContainEqual(
      expect.objectContaining({
        path: ['A'],
        status: 'failed',
        cause: expect.objectContaining({ data: expect.objectContaining({ why: 'loop' }) }),
      }),
    );
    expect(res.values.vov).toBeCloseTo(alone.values.M1__vgs - 0.4, 12);
    expect(res.values).not.toHaveProperty('twice');
    const on = (name: string, path: string[] = []) => {
      const item = res.items?.find((i) => i.name === name && i.path.join() === path.join());
      return item?.status === 'withheld' ? item.on.map((r) => [...r.path, r.name].join('.')) : item;
    };
    expect(on('twice')).toEqual(['A.givens']);
    expect(on('givens', ['B'])).toEqual(['A.givens']);
  });
});

describe('sheet-dc-inputs — the solve relation is followed upstream', () => {
  it('a voltage behind a solveFor target is a DC input and must be classified', () => {
    // V_up is what actually decides where the torn V_x lands, so it needs a class like any other
    // input.
    expect(dcFindings(tornDrain({})).map((w) => w.symbol)).toEqual(['V_up']);
    const r = inputs(tornDrain({ class: 'independent' }));
    expect(r.solved).toEqual(['V_x']);
    expect(r.independent).toEqual(['V_up']);
  });
});

describe('sheet-dc-inputs — curated reference sheets', () => {
  const classes = (path: string) => {
    const r = inputs(resolveSheetRefs(sheet(path), REFS).doc);
    const sorted = (xs: string[]) => [...xs].sort();
    return {
      independent: sorted(r.independent),
      assumed: sorted(r.assumed),
      solved: sorted(r.solved),
    };
  };

  it('5T OTA: the tail node and the split of the tail current are solved; the supply, the common mode, its range ends, the output level and the programmed current are stated', () => {
    // The design constraint moves V_tail until the produced common mode equals CM_dc; the range
    // ends substitute CM_lo and CM_hi for CM_dc. The output is a high-impedance node that only the
    // feedback the application closes around the amplifier holds, and that loop is not on the
    // sheet, so V_out_dc is stated like the supply — nothing on this sheet is assumed. The two
    // mirrors add no voltage to state: the tail device's gate is the bias reference's own diode
    // drop and the load's output side sits on its diode side's gate, both read off devices that
    // are on the sheet. Nor does the pair's diode-side transistor: its width is its partner's,
    // its current is the rest of what the tail delivers, and its drain is the load's diode node,
    // one load gate-source voltage below the supply. The mirror's current error, which sets what the
    // output-side pair transistor carries, is the second solved value: it is searched until that
    // transistor takes what the mirror's output side returns, the current law at the output. The
    // programmed tail current is stated too: the netlist draws it as a current source feeding the
    // bias reference, and an element's value reads only what the designer states.
    expect(classes('otas/five-transistor-ota.json')).toEqual({
      independent: ['CM_dc', 'CM_hi', 'CM_lo', 'I_tail', 'VDD', 'V_out_dc'],
      assumed: [],
      solved: ['V_tail', 'mir_err'],
    });
  });

  it('wide-swing cascode mirror: the mirror drain and the output-branch node are solved under the drawn cascode bias; the margin is only checked', () => {
    const r = classes('mirrors-bias/wide-swing-cascode-mirror.json');
    expect(r.solved).toEqual(['k_x', 'vds_lo']);
    expect(r.independent).toContain('I_cb');
    // The margin no longer places the node: a bias branch does, and the margin is what the
    // node that results is checked against.
    expect(r.independent).not.toContain('node_margin');
  });

  it('source follower: the gate drop is solved, the supply, the input level and the bias current are stated', () => {
    // The drain bias is VDD - V_in + vgs_est, and vgs_est is solved to the device's own vgs, so
    // the supply and the input level are the voltages that reach the device. The bias current is
    // stated as well: the netlist draws it as the current source the output drives.
    expect(classes('stages/source-follower.json')).toEqual({
      independent: ['I_bias', 'VDD', 'V_in'],
      assumed: [],
      solved: ['vgs_est'],
    });
  });

  it('CS amp, resistive load: the supply is the only voltage; the drain level is derived', () => {
    // The drain bias is VDD - gm*R_load/gm_id: the supply is the one voltage it reads, and
    // nothing typed stands in for the output level. The load resistor is stated too: the netlist
    // draws it as an element, whose value reads only what the designer states.
    expect(classes('stages/cs-amp-resistive-load.json')).toEqual({
      independent: ['R_load', 'VDD'],
      assumed: [],
      solved: [],
    });
  });

  it('common gate: the supply and the input level are stated; the drain level is derived', () => {
    // The drain bias is VDD - I_bias*R_load - V_in and the body bias is V_in, so those two
    // voltages reach the device and nothing typed stands in for the output level. The load
    // resistor is stated too, as the element the netlist draws from the drain to the supply.
    expect(classes('stages/common-gate.json')).toEqual({
      independent: ['R_load', 'VDD', 'V_in'],
      assumed: [],
      solved: [],
    });
  });
});

// Two questions follow the same links, which are equations, solved relations, what a sheet sets for a
// block and what a block provides. One asks what the givens of a transistor rest on, and the other
// what moves with a param. This holds the two to one answer: does a param of the top sheet reach the
// sizing of any transistor?

/** Every `<block path>.<quantity>:<name>` whose statement reads a name that moves with `moved`. */
const forwardHits = (doc: SheetDoc, moved: string, tree = treeOf(linesOf(doc))): string[] => {
  const moves = movedWith(tree, [moved]);
  return [...tree.levels.values()].flatMap(({ path, line }) =>
    Object.entries(line?.states ?? {}).flatMap(([k, x]) =>
      namesOf(x?.written)
        .filter((n) => tree.reads(n, x?.at ?? path, false).ids.some((id) => moves.has(id)))
        .map((n) => `${blockPath(path)}.${k}:${n}`),
    ),
  );
};

/** Forward reach of a top-level param, closed once through the range points (the corners of the
 *  operating axes and the named range ends). That closure is the one deliberate asymmetry between
 *  the two: a transistor rests on the expressions that set a range point, while a move starts from
 *  the param that a range point sets. So a param named only in a `set` or an axis end reaches when
 *  the param that the point sets does. */
const forward = (doc: SheetDoc, p: string): boolean =>
  forwardHits(doc, p).length > 0 ||
  rangePoints(doc).some((e) =>
    Object.entries(e.set ?? {}).some(
      ([q, x]) => namesOf(x).includes(p) && forwardHits(doc, q).length > 0,
    ),
  );

/** Backward reach: some transistor is sized from the param, whatever its class. */
const backward = (doc: SheetDoc, p: string): boolean =>
  Object.values(inputs(doc)).flat().includes(p);

const bothWays = (doc: SheetDoc, p: string): [boolean, boolean] => [
  backward(doc, p),
  forward(doc, p),
];

describe('what a device rests on and what a param moves agree on which params reach a device', () => {
  const lib = (file: string) => resolveSheetRefs(sheet(file), REFS).doc;

  it('on every curated sheet and example, for every voltage or classed param', () => {
    const corpus = [
      ...loadLibrary().map(({ file, doc }) => ({
        name: file,
        doc: resolveSheetRefs(doc, REFS).doc,
      })),
      ...EXAMPLES.map((doc) => ({ name: doc.title, doc })),
    ];
    let pairs = 0;
    let reaching = 0;
    const disagreements: string[] = [];
    for (const { name, doc } of corpus) {
      for (const p of doc.params) {
        if (p.unit !== 'V' && p.class === undefined) continue;
        const [b, f] = bothWays(doc, p.name);
        pairs++;
        if (b && f) reaching++;
        if (b !== f) disagreements.push(`${name}: ${p.name} (backward ${b}, forward ${f})`);
      }
    }
    expect(disagreements).toEqual([]);
    // Both answers must occur, so two walks that agreed only by both saying "everything reaches"
    // (or "nothing does") still fail here. Which params reach is pinned case by case below.
    expect(reaching).toBeGreaterThan(0);
    expect(pairs - reaching).toBeGreaterThan(0);
  });

  it('names the case each kind of link has to get right', () => {
    const ota = lib('otas/five-transistor-ota.json');
    // CM_dc reaches the pair and the tail only through the design constraint that solves V_tail
    // from it.
    expect(bothWays(ota, 'CM_dc')).toEqual([true, true]);
    expect(forwardHits(ota, 'CM_dc')).toContain('tail.vds:vds_t');
    // The programmed current enters the bias reference alone. That reference is sized for its gm/ID,
    // so its gate voltage does not follow the current. A corner check keeps its size, and there the
    // current reaches the tail device through the gate voltage that the two share.
    expect(forwardHits(ota, 'I_tail')).toContain('bias.id:I_ref');
    expect(forwardHits(ota, 'I_tail')).not.toContain('tail.vgs:vgs_t');
    expect(forwardHits(ota, 'I_tail', heldTreeOf(linesOf(ota)))).toContain('tail.vgs:vgs_t');
    // The pair's two transistors hang from different nodes. The diode-side one has its drain on
    // the load's diode node, one load gate-source voltage below the supply, so the supply reaches
    // it there. Its current then decides how the tail current splits, and the split is what the
    // output-side transistor and the load's diode side are each handed — so the supply reaches
    // both of those currents through the solved share and nowhere else.
    expect(forwardHits(ota, 'VDD')).toEqual(
      expect.arrayContaining(['inr.vds:vds_i', 'in.id:I_side', 'ldr.id:I_side']),
    );
    expect(forwardHits(ota, 'mir_err')).toEqual(
      expect.arrayContaining(['in.id:I_side', 'ldr.id:I_side']),
    );
    // The diode-side one copies its partner's width and carries the rest of the tail current. The
    // inversion level typed for the output-side one sets that one's gate-source voltage, which the common mode reads, so
    // it reaches the tail node and, through it, the current the diode-side one is handed.
    expect(forwardHits(ota, 'gm_id_in')).toEqual(
      expect.arrayContaining(['in.gm_id:gm_id_i', 'tail.vds:vds_t', 'inr.id:I_side']),
    );
    // CM_lo is read by nothing but the low end of the CM_dc axis, so only the range-point closure
    // reaches it.
    expect(forwardHits(ota, 'CM_lo')).toEqual([]);
    expect(bothWays(ota, 'CM_lo')).toEqual([true, true]);
    // The simple mirror's output level is its own drain bias, read directly.
    const mirror = lib('mirrors-bias/simple-mirror.json');
    expect(bothWays(mirror, 'V_out')).toEqual([true, true]);
    expect(forwardHits(mirror, 'V_out')).toEqual(['givens.vds:V_out']);
    // The wide-swing cascode bias branch's inversion level places vds_lo (solved so that the
    // cascode's gate sits where the branch puts it), which is the reference's drain — so it
    // reaches the output device's gate through the reference's gate voltage that device copies.
    // The margin itself is only checked against the node that results, and reaches no device.
    const wide = lib('mirrors-bias/wide-swing-cascode-mirror.json');
    expect(bothWays(wide, 'I_cb')).toEqual([true, true]);
    expect(forwardHits(wide, 'gm_id_cb')).toContain('out.vgs:vgs_o');
    expect(bothWays(wide, 'node_margin')).toEqual([false, false]);
    // The inverter's input level is not a param at all: it is the NMOS's own gate-source
    // voltage, which the PMOS reads. So the NMOS's inversion level reaches the PMOS's gate, and
    // the output level both drains.
    const cmos = lib('stages/cmos-inverter-amp.json');
    expect(cmos.params.map((p) => p.name)).not.toContain('V_in');
    expect(forwardHits(cmos, 'gm_id_n')).toContain('p.vgs:vgs_d');
    expect(bothWays(cmos, 'V_out')).toEqual([true, true]);
  });

  it('on the composition shapes the library does not carry', () => {
    // Two override hops down to a grandchild's drain.
    expect(bothWays(overrideChain('independent'), 'VDD')).toEqual([true, true]);
    // A top-level voltage handed down two levels and read back up through a re-export; the top
    // device's own `vd` is not in its givens at all.
    expect(bothWays(reExport(true), 'V_top')).toEqual([true, true]);
    expect(bothWays(reExport(true), 'vd')).toEqual([false, false]);
    // A design constraint: the solved node, the spec it is solved from, and the level beside it.
    for (const p of ['CM', 'V_out', 'V_tail'])
      expect(bothWays(constrainedTail(), p)).toEqual([true, true]);
    // A solveFor: the torn drain and the voltage its target reads.
    const torn = tornDrain({ class: 'independent' });
    expect(bothWays(torn, 'V_x')).toEqual([true, true]);
    expect(bothWays(torn, 'V_up')).toEqual([true, true]);
    expect(bothWays(torn, 'vd')).toEqual([false, false]);
    // A range end: the centre directly, the range end only through the range-end closure.
    const ranged = rangeEndDoc({ class: 'independent' });
    expect(bothWays(ranged, 'V_c')).toEqual([true, true]);
    expect(forwardHits(ranged, 'V_lo')).toEqual([]);
    expect(bothWays(ranged, 'V_lo')).toEqual([true, true]);
  });

  it('an override of a constrained child param reaches nothing', () => {
    // The engine ignores the override (it searches the value in its own range), so the parent's V_p
    // reaches no device.
    expect(bothWays(overriding(constrainedSource(), 'V_s'), 'V_p')).toEqual([false, false]);
  });
});

describe('a range end moves the current a block is given, and every partner reading it', () => {
  // `src` is given its current as a share of a tail current the range end moves; `dst` is given
  // its width, takes `src__id` as its current, and has its source on a node the range end moves.
  // Its current follows src's there, so its width-first givens keep no stale operating-point spec.
  const doc = (): SheetDoc =>
    olderForm({
      title: 'a given current read by a partner',
      polarity: 'n',
      params: [
        { name: 'I_tail', value: 20e-6, unit: 'A', class: 'independent' },
        { name: 'share', value: 0.5, unit: '1', class: 'independent' },
        { name: 'V_s', value: 0.3, unit: 'V', class: 'independent' },
      ],
      equations: [],
      checks: [],
      blocks: [
        {
          name: 'src',
          doc: leaf({}, [{ name: 'I_side', value: 10e-6, unit: 'A' }]),
          params: { I: 'I_tail*share' },
        },
        {
          name: 'dst',
          doc: leaf({ gm_id: undefined, W: 'Wd', vsb: 'vs' }, [
            { name: 'Wd', value: 1e-6, unit: 'm' },
            { name: 'vs', value: 0.3, unit: 'V' },
          ]),
          params: { I: 'src__id', vs: 'V_s' },
        },
      ],
      operatingRange: [{ name: 'hi', set: { I_tail: '2*I_tail', V_s: '0.4' } }],
    });

  it("marks the block's id provide moved, so the partner's current is reached", () => {
    expect(forwardHits(doc(), 'I_tail')).toEqual(['src.id:I', 'dst.id:I']);
    expect(bothWays(doc(), 'I_tail')).toEqual([true, true]);
  });

  it('raises no width-first warning on the partner, whose current follows', () => {
    const rangeWarnings = validateSheet(doc()).filter(
      (w) => w.severity === 'warning' && /^range end "hi"/.test(w.message),
    );
    expect(rangeWarnings).toEqual([]);
  });
});

describe('SheetResult.assumptions', () => {
  it('lists exactly the assumed roots that reach a device, in document order', () => {
    const doc: SheetDoc = olderForm({
      title: 't',
      polarity: 'n',
      params: [
        { name: 'V_b', value: 0.5, unit: 'V', class: 'assumed' },
        { name: 'VDD', value: 1.2, unit: 'V', class: 'independent' },
        { name: 'V_idle', value: 0.4, unit: 'V', class: 'assumed' }, // reaches nothing
        { name: 'V_a', value: 0.6, unit: 'V', class: 'assumed' },
      ],
      equations: [],
      checks: [],
      blocks: [
        // The parent does not override the child's drain level: the child's own assumption.
        { name: 'k', doc: withVd({ class: 'assumed' }) },
        { name: 'n', doc: leaf(), params: { vd: 'VDD - V_a' } },
        { name: 'm', doc: leaf(), params: { vd: 'V_b' } },
      ],
    });
    expect(runSheet(doc, table).assumptions).toEqual(['V_b', 'V_a', 'k.vd']);
  });

  it('is empty for a sheet that assumes nothing', () => {
    const doc = leaf({ vds: '0.6' });
    expect(runSheet(doc, table).assumptions).toEqual([]);
  });

  it('the CMOS inverter assumes nothing: its output level is stated, and its input level is no DC input', () => {
    // The two drains meet at a high-impedance output held by the feedback that biases the
    // inverter at its trip point, which is not on the sheet, so V_out is stated beside the
    // supply. The input level is the NMOS's own gate-source voltage — an output of its sizing,
    // which the PMOS reads — and not a param, so it is not among the DC inputs at all.
    const doc = sheet('stages/cmos-inverter-amp.json');
    const res = runSheet(doc, table, undefined, REFS);
    expect(res.assumptions).toEqual([]);
    const r = inputs(resolveSheetRefs(doc, REFS).doc);
    expect(r.independent).toEqual(['VDD', 'V_out']);
    expect([...r.independent, ...r.assumed, ...r.solved]).not.toContain('V_in');
  });
});

/** The leaf standing on P, which is searched so that `expr` is zero. Q and R are searched too: the
 *  relation of Q reads R. The equation `rq` reads Q. */
const searchedPair = (expr: string): SheetDoc => {
  const searched = (name: string, lhs: string, rhs: string): SheetVar => ({
    name,
    value: 0.5,
    min: 0,
    max: 1,
    unit: 'V',
    designConstraint: { lhs, rhs },
  });
  return olderForm({
    ...leaf({ vsb: 'P' }, [
      searched('P', expr, '0'),
      searched('Q', 'Q*Q', 'R'),
      searched('R', 'R*R', '0.25'),
    ]),
    equations: [{ name: 'rq', expr: 'Q + 0.1' }],
  });
};

/** The solved params that the relation of `name` reads, itself left out. */
const solvedReadBy = (doc: SheetDoc, name: string): string[] =>
  analyzeStructure(doc)
    .depends[`c:${name}`].map((id) => id.slice(2))
    .filter((n) => n !== name);

describe('what the relation of a solved param reads', () => {
  it('is another solved param, directly or through an equation, and nothing behind it', () => {
    // P + vgs - Q names Q itself, and P + vgs - rq reaches it through rq = Q + 0.1. Q is searched
    // before P, so R, which the relation of Q reads, decides nothing more about P.
    for (const expr of ['P + vgs - Q', 'P + vgs - rq'])
      expect(solvedReadBy(searchedPair(expr), 'P')).toEqual(['Q']);
  });

  it('is a param with a target like one with a design constraint', () => {
    // V_x solves for tgt, which reads V_x and the searched V_up. The relation of P reads V_x.
    const doc = tornDrain({ min: 0, max: 1, designConstraint: { lhs: 'V_up^2', rhs: '0.49' } });
    doc.equations = [{ name: 'tgt', expr: 'V_up - V_x^2' }];
    doc.params.push({
      name: 'P',
      value: 0.5,
      min: 0,
      max: 1,
      unit: 'V',
      designConstraint: { lhs: 'P^2 + V_x', rhs: '1' },
    });
    expect(solvedReadBy(doc, 'P')).toEqual(['V_x']);
    expect(searchOrder(doc)).toEqual([['V_up'], ['V_x'], ['P']]);
  });

  it('is nothing where the relations of the params it names say what each one equals', () => {
    // V_up is 0.7 and V_x is V_up - 0.1, so only P is searched.
    const doc = tornDrain({ min: 0, max: 1, designConstraint: { lhs: 'V_up', rhs: '0.7' } });
    doc.params.push({
      name: 'P',
      value: 0.5,
      min: 0,
      max: 1,
      unit: 'V',
      designConstraint: { lhs: 'P + V_x', rhs: '1' },
    });
    expect(solvedReadBy(doc, 'P')).toEqual([]);
    expect(searchOrder(doc)).toEqual([['P']]);
  });

  it('is no value that an end of the operating range puts in the place of another', () => {
    // The end `lo` sets V_c to V_lo in a run of its own. The sized design reads V_c alone.
    const at = analyzeStructure(rangeEndDoc({})).relations.find((x) => x.about === 'V_c');
    expect(at?.reads).toEqual(['p:V_c']);
  });

  it('is its own param, directly or through the device, or the param is not found from it', () => {
    /** Whether the param at `path` is refused because its relation does not read it. */
    const unread = (doc: SheetDoc, path: string) =>
      structureGates(analyzeStructure(doc)).unread.has(path);
    // The bias vsb of constrainedSource is V_s, so vgs alone reads V_s through the device.
    const onSource = constrainedSource();
    expect(unread(onSource, 'V_s')).toBe(false);
    onSource.params = onSource.params.map((p) =>
      p.name === 'V_s' ? { ...p, designConstraint: { lhs: 'vgs', rhs: 'CM_k' } } : p,
    );
    expect(unread(onSource, 'V_s')).toBe(false);
    // Here the device sits on Y: Y + vgs never reads X, and X + vgs does. A parent that sets X
    // changes neither, because the relation finds X whatever the parent sets.
    const onY = (lhs: string) =>
      leaf({ vsb: 'Y' }, [
        {
          name: 'X',
          value: 0.5,
          min: 0,
          max: 1,
          unit: 'V',
          designConstraint: { lhs, rhs: '0.9' },
        },
        { name: 'Y', value: 0.2, unit: 'V' },
      ]);
    expect(unread(onY('Y + vgs'), 'X')).toBe(true);
    expect(unread(onY('X + vgs'), 'X')).toBe(false);
    expect(unread(overriding(onY('X + vgs'), 'X'), 'k.X')).toBe(false);
    expect(unread(overriding(onY('Y + vgs'), 'X'), 'k.X')).toBe(true);
  });

  it('withholds its param where it reads a name that resolves to nothing', () => {
    // k provides vgs and id, not vth, and nope names nothing. The param W_p reads neither.
    const withheld = (lhs: string): string[] => {
      const doc = overriding(constrainedSource(), 'vd');
      const searched = { value: 1, min: 0, max: 2 };
      doc.params.push(
        { name: 'P', ...searched, designConstraint: { lhs, rhs: '1' } },
        { name: 'W_p', ...searched, designConstraint: { lhs: 'W_p^2', rhs: '1' } },
      );
      return [...structureGates(analyzeStructure(doc)).withheld.keys()];
    };
    expect(withheld('P + k__vth')).toEqual(['p:P']);
    expect(withheld('P + nope')).toEqual(['p:P']);
    expect(withheld('P + pi')).toEqual([]);
  });
});

/** A block k with one transistor. Its parent sets the current and the drain-source voltage. */
const stageInBlock: FileSheet = {
  formatVersion: 3,
  title: 'a stage in a block',
  params: [
    { name: 'V_out', owner: 'spec', value: 0.9, unit: 'V' },
    { name: 'V_s', owner: 'choice', value: 0.3, unit: 'V' },
    { name: 'I_tail', owner: 'choice', value: 20e-6, unit: 'A' },
  ],
  sheets: [
    {
      name: 'stage',
      sheet: oneTransistor(
        { L: 'L', id: 'I', gm_id: 10, vds: 'vd' },
        {
          params: [
            { name: 'L', owner: 'choice', value: 0.5e-6, unit: 'm' },
            { name: 'I', owner: 'spec', value: 10e-6, unit: 'A' },
            { name: 'vd', owner: 'spec', value: 0.6, unit: 'V' },
          ],
          provides: ['M1.vgs', 'M1.id', 'vd'],
        },
      ),
    },
  ],
  blocks: [{ name: 'k', ref: 'stage', params: { vd: 'V_out - V_s', I: 'I_tail/2' } }],
};

describe('exprProvenance', () => {
  it('returns a param no givens read by its class, unclassified when it has none', () => {
    // V_spare feeds only a check, so it is no DC input — but an expression that reads it rests on
    // it.
    const spare = (cls?: 'independent'): SheetDoc =>
      olderForm({
        ...leaf({ vds: '0.6' }),
        params: [
          ...leaf().params,
          { name: 'V_spare', value: 1, unit: 'V', ...(cls ? { class: cls } : {}) },
        ],
        checks: [{ id: 'r', kind: 'advisory', lhs: 'vd', op: '<=', rhs: 'V_spare' }],
      });
    expect(typedVoltages(spare()).unclassified).toEqual([]);
    expect(exprProvenance(spare(), '', 'V_spare').roots.unclassified).toEqual(['V_spare']);
    expect(exprProvenance(spare('independent'), '', 'V_spare').roots.independent).toEqual([
      'V_spare',
    ]);
  });

  it('crosses a transistor of a block only when it reads a quantity of that transistor', () => {
    // k__vd is the drain level that the parent sets, so it ends there. The gate-source voltage comes
    // out of the sizing of k.M1. The sheet of k sizes that transistor at L and at the same drain level.
    const doc = linesOfFile(stageInBlock);
    const level = exprProvenance(doc, '', 'k__vd');
    const device = exprProvenance(doc, '', 'k__M1__vgs');
    expect(level.roots.independent).toEqual(['V_out', 'V_s']);
    expect(device.roots.independent).toEqual(['V_out', 'V_s', 'k.L']);
    expect(level.crossings.device).toEqual([]);
    expect(device.crossings.device).toEqual(['k.M1']);
  });

  it("follows a param that a parent sets to what the parent's expression reads", () => {
    const { roots } = exprProvenance(linesOfFile(stageInBlock), 'k', 'vd');
    expect(roots.independent).toEqual(['V_out', 'V_s']);
  });

  it("crosses a child's solved param, provided or read through its device", () => {
    // k publishes its constrained source node V_s, and foo. No param or equation of k is named foo,
    // so it is a column of k's table. It is read at k's operating point and so rests on the whole of
    // k's givens, whose vsb is V_s.
    const doc = overriding({ ...constrainedSource(), provides: ['foo', 'V_s'] }, 'vd');
    for (const expr of ['k__V_s', 'k__foo']) {
      const { crossings, unresolved } = exprProvenance(doc, '', expr);
      expect(crossings.solved).toEqual(['k.V_s']);
      expect(unresolved).toEqual([]);
    }
  });

  it('follows a quantity that a transistor states through its expression alone', () => {
    // The transistor states its current as I, which the parent sets to I_tail/2, so the current rests
    // on nothing else of the sizing.
    const { roots } = exprProvenance(linesOfFile(stageInBlock), '', '0.9 - k__M1__id');
    expect(roots.independent).toEqual(['I_tail']);
  });

  it("reads a param named like a quantity of the transistor as the transistor's, once it is sized", () => {
    // The sizing gives every reader the current of the transistor, so the param id is read by
    // nothing. A param that the sheet states as the quantity itself has the same value.
    const doc = withVd({ class: 'independent' });
    doc.params.push({ name: 'id', value: 1, unit: 'A', class: 'independent' });
    expect(exprProvenance(doc, '', 'id').crossings.device).toEqual(['givens']);
    doc.givens = { ...doc.givens!, id: 'id' };
    expect(exprProvenance(doc, '', 'id').roots.independent).toEqual(['id']);
    expect(exprProvenance(doc, '', 'id').crossings.device).toEqual([]);
  });

  it("reads a sized level's `w` as its device's, and a given's `w` as the table's", () => {
    // k's equation wu = w*1e6 is evaluated after k is sized, so its w is k's width, sized from the
    // current I, which the parent sets from the constrained Q.
    const Q: SheetVar = {
      name: 'Q',
      value: 1,
      min: 0.5,
      max: 2,
      unit: 'V',
      designConstraint: { lhs: 'Q', rhs: '1' },
    };
    const doc: SheetDoc = olderForm({
      title: 'p',
      polarity: 'n',
      params: [Q, { name: 'P', value: 1, unit: 'V' }],
      equations: [],
      checks: [],
      blocks: [
        {
          name: 'k',
          doc: {
            ...withVd({ class: 'independent' }),
            equations: [{ name: 'wu', expr: 'w*1e6' }],
            provides: ['wu'],
          },
          params: { I: 'Q*1e-5' },
        },
      ],
    });
    expect(exprProvenance(doc, '', 'P - k__wu').roots.solved).toEqual(['Q']);
    // Here the top device is sized from the constrained Q. The override setting k's vd from w is
    // evaluated before the top sizing, so it reads the table's width; the equation wu, after it,
    // reads the device's, whichever of the two comes first.
    const top: SheetDoc = olderForm({
      ...leaf({ id: 'Q*1e-5' }, [Q, { name: 'P', value: 1, unit: 'V' }]),
      equations: [{ name: 'wu', expr: 'w*1e6' }],
      blocks: [{ name: 'k', doc: { ...leaf(), provides: ['vd'] }, params: { vd: 'w*1e5' } }],
    });
    expect(exprProvenance(top, '', 'P + k__vd').roots.solved).toEqual([]);
    for (const expr of ['P + wu', 'P + k__vd + wu', 'P + wu + k__vd'])
      expect(exprProvenance(top, '', expr).roots.solved).toEqual(['Q']);
    // A given is evaluated before its device is sized: W = 4*w reads the table's width, so neither
    // the device's vgs nor an equation reading the sized w comes back to the device itself.
    const unit: SheetDoc = olderForm({
      ...withVd({ class: 'independent' }),
      givens: { L: 'L', W: '4*w', gm_id: '10', vds: 'vd' },
      equations: [{ name: 'wu', expr: 'w*1e6' }],
    });
    for (const expr of ['vgs + wu', 'wu + vgs'])
      expect(exprProvenance(unit, '', expr).cycles).toEqual([]);
  });

  it('ignores what a parent sets for a param that the child solves', () => {
    // The engine searches V_s and V_x each in its own range whatever the parent wires, so the
    // parent's assumed V_p decides neither.
    for (const [child, key] of [
      [constrainedSource(), 'V_s'],
      [tornDrain({}), 'V_x'],
    ] as const) {
      const doc = overriding({ ...child, provides: [key] }, key);
      expect(exprProvenance(doc, '', `k__${key}`).roots.assumed).toEqual([]);
    }
  });

  it('counts a value that an end of the operating range sets like the one it replaces', () => {
    expect(exprProvenance(rangeEndDoc({}), '', 'V_c').roots).toMatchObject({
      independent: ['V_c'],
      unclassified: ['V_lo'],
    });
  });

  it('reports a name that resolves to nothing, apart from a constant', () => {
    // k provides the gate-source voltage, the current and vd, and not the threshold voltage. Nothing
    // is named nope, and pi is a constant.
    const doc = linesOfFile(stageInBlock);
    expect(exprProvenance(doc, '', 'V_out + k__M1__vth + nope + pi').unresolved).toEqual([
      'k__M1__vth',
      'nope',
    ]);
    expect(exprProvenance(doc, 'k', 'vd + nope').unresolved).toEqual(['k.nope']);
  });

  it('reports a cycle and terminates', () => {
    // a = b and b = a: a rests on itself through b, with no solve on the way.
    const doc = linesOfFile({
      ...stageInBlock,
      equations: [
        { name: 'a', expr: 'b' },
        { name: 'b', expr: 'a' },
      ],
    });
    expect(exprProvenance(doc, '', 'a').cycles).toEqual([{ via: ['a', 'b', 'a'] }]);
  });
});
