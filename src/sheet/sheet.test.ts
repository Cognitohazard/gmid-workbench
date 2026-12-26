// Golden suite for the leaf design-sheet evaluator. Anchors the two load-bearing
// promises: the sizing is sizeDevice verbatim (no re-inversion), and bad author input
// degrades to warnings / 'na' chips instead of throwing.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
  generateDemoDevice,
  scaleQuantities,
  signedMirrorDemo,
  withoutColumns,
  VA_PER_L,
} from '../demo';
import { PHYS } from '../constants';
import { importMostab } from '../import';
import { sizeDevice, integratedNoise, mismatch } from '../device';
import { fixTable } from '../series';
import { makeGrid } from '../grid';
import { columnOf, diodeGrid } from '../read';
import { lookup } from '../lookup';
import { foldedDemo } from '../lookup/fold.fixtures';
import { derivedFallbacks, fallbackMessage } from '../derive';
import {
  evaluateSheet,
  runSheet,
  validateSheet,
  sweepSheet,
  sweepable,
  bindingCheck,
  limitingCheck,
  tightestRequirement,
  sheetSensitivities,
  isHardCheck,
  DEFAULT_SETTINGS,
  SOLVE_SWEEPS,
  SOLVE_TOL_REL,
  SWEEP_POINTS,
  WINDOW_EDGE_STEPS,
  noiseSourcesIn,
} from './index';
import { EXAMPLES } from './examples';
import { ueffAt, demoCsvWith, importOne, withUeff } from '../import/passthrough.fixtures';
import type { DeviceTable } from '../types';
import type { SheetDoc, SheetResult, SheetVar } from './types';
import type { FileBlock, FileCheck, FileElement, FileParam, FileSheet } from './file';
import { readSheet } from './file';
import { wired } from './file/circuits.fixtures';
import { linesOfFile, m1Of, oneTransistor, searching, sought } from './file/file.fixtures';
import { notACircuit, REFS } from './library.fixtures';
import { olderForm } from './lines.fixtures';
import { describe as describeItem, lineText, standardProblems } from './describe';

// The demo device characterized over drain voltage. Every sized device states its drain voltage,
// so every document here that sizes one does — 0.6 V, unless the test is about another — and
// runs on a table that sweeps it.
const dev = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.3 } });

/** That table sliced at the stated drain voltage: what `sizeDevice`, which takes a table already
 *  reduced to [l × vgs], is handed where a sheet's answer is compared with it. */
const devAt = fixTable(dev, { vds: 0.6 });

/** What `sizeDevice` makes of boundDoc's givens on a table it can read as it stands. */
const sizeBound = (table: DeviceTable): ReturnType<typeof sizeDevice> =>
  sizeDevice({ table, L: 0.5e-6, gm: 2 * Math.PI * 10e6 * 2e-12, gm_id: 12 });

// The same device characterized over body bias as well, on a finer grid. A device is sized only
// on a table that carries what its givens use, so a sheet that puts a source above its body
// runs on this one: the cascode stands its upper device on the node between the two. The
// 0.05 V steps put every bias the shipped examples ask for on a grid node.
const devBias = generateDemoDevice({
  vds: { min: 0, max: 1.2, step: 0.05 },
  vsb: { min: 0, max: 0.9, step: 0.05 },
});

/** gm/gds on the 0.5 µm slice at a chosen vgs — used to pick a sizing target off-node. */
const lookupAt = (vgs: number): number => lookup(devAt, { l: 0.5e-6, vgs }).values.gm_gds;

/** One transistor M1 at a known operating point in its table: gm/ID = 12, L = 0.5 µm and 0.6 V from drain
 *  to source. */
const stage = (over: Partial<FileSheet> = {}, states: object = {}): FileSheet =>
  oneTransistor(
    { L: 'L', gm: '2*pi*GBW_target*CL', gm_id: 'gm_id', vds: 0.6, ...states },
    {
      params: [
        { name: 'GBW_target', owner: 'spec', value: 10e6 },
        { name: 'CL', owner: 'spec', value: 2e-12 },
        { name: 'L', owner: 'spec', value: 0.5e-6 },
        { name: 'gm_id', owner: 'spec', value: 12 },
        { name: 'vstar_floor', owner: 'spec', value: 0.15 },
      ],
      ...over,
    },
  );
/** That transistor with the voltages that `bias` states, and no others. */
const stated = (bias: object, over: Partial<FileSheet> = {}): FileSheet =>
  stage(over, { vds: undefined, ...bias });
/** The calculation of a sheet file, and what validation says of it. */
const evaluated = (file: FileSheet, ...on: [table?: DeviceTable]): SheetResult =>
  evaluateSheet(linesOfFile(file), ...on);
const ran = (file: FileSheet, ...on: [table?: DeviceTable]): SheetResult =>
  runSheet(linesOfFile(file), ...on);
const validated = (file: FileSheet) => validateSheet(linesOfFile(file));
/** The refusal of the transistor M1, in the words of the sheet, which name the transistor. */
const ofM1 = (res: Pick<SheetResult, 'blocks'>): string | undefined =>
  m1Of(res).sizing?.error?.replace('The device of this sheet', 'Transistor M1');
/** The transistor sized by its current in place of its gm. */
const byCurrent = { gm: undefined, id: 20e-6 };
/** What a sheet says of a transistor whose drain voltage nothing sets. */
const LEFT_TO_SET = 'The drain-source voltage of M1 is left to set. Give it a value.';
/** A sheet that holds `inner` as its block `name`, with what `over` adds to the sheet and `block` to the
 *  block. */
const around = (
  name: string,
  inner: FileSheet,
  over: Partial<FileSheet> = {},
  block: Partial<FileBlock> = {},
): FileSheet => ({
  formatVersion: 3,
  title: 'outer',
  sheets: [{ name: 'inner', sheet: inner }],
  blocks: [{ name, ref: 'inner', ...block }],
  ...over,
});
/** A file whose param `name` has another value. */
const withValue = (file: FileSheet, name: string, value: number): FileSheet => ({
  ...file,
  params: file.params!.map((p) => (p.name === name ? { ...p, value } : p)) as FileSheet['params'],
});

/** A minimal sheet with givens at a known in-range operating point (gm/ID = 12, L = 0.5 µm,
 *  vds = 0.6 V), declared not a circuit. */
function boundDoc(overrides: Partial<SheetDoc> = {}): SheetDoc {
  return notACircuit({
    title: 't',
    polarity: 'n',
    params: [
      { name: 'GBW_target', value: 10e6 },
      { name: 'CL', value: 2e-12 },
      { name: 'L', value: 0.5e-6 },
      { name: 'gm_id', value: 12 },
      { name: 'vstar_floor', value: 0.15 },
    ],
    givens: { L: 'L', gm: '2*pi*GBW_target*CL', gm_id: 'gm_id', vds: '0.6' },
    equations: [],
    checks: [],
    ...overrides,
  });
}

/** boundDoc sizing its device with exactly the bias `bias` states — none at all when it is
 *  empty, which leaves the drain voltage out. */
const given = (bias: Record<string, unknown>, overrides: Partial<SheetDoc> = {}): SheetDoc =>
  olderForm(
    boundDoc({
      givens: { L: 'L', gm: '2*pi*GBW_target*CL', gm_id: 'gm_id', ...bias },
      ...overrides,
    }),
  );

/** What the search of a sheet says. */
const searchSaid = (res: Pick<SheetResult, 'warnings'>): string[] =>
  res.warnings.filter((w) => w.rule === 'sheet-solve').map((w) => w.message);

/** Sheets inside one another, `levels` deep. Each finds one value that reads the one below it, and that
 *  one reads what this sheet sets for it (`input`). So each is searched again at every trial value of the
 *  one above. `goal` changes the right side of each relation. */
const nest = (
  levels: number,
  input = 'X',
  goal = (right: string): string => right,
  k = 0,
): FileSheet => {
  const inner = k < levels - 1;
  const reads = inner ? `(c${k}.X*0.5 + IN*0.3)` : '(0.2 + IN/3)';
  const file = searching(
    [{ name: 'IN', owner: 'spec', value: 0.5 }, sought('X', 0, 1)],
    { 'exp(4*X) + X^3': goal(`exp(4*${reads}*0.9) + (${reads}*0.9)^3`) },
    { title: `L${k}`, provides: ['X'] },
  );
  if (!inner) return file;
  return {
    ...file,
    sheets: [{ name: 'inner', sheet: nest(levels, input, goal, k + 1) }],
    blocks: [{ name: `c${k}`, ref: 'inner', params: { IN: input } }],
  };
};

/** A budget that a deep nest uses up in a short time. */
const fewer = { ...DEFAULT_SETTINGS, solveEvaluations: 1000 };

describe('evaluateSheet — spec-first givens', () => {
  it('sizes from a given fT through a sheet, matching sizeDevice exactly', () => {
    // The claim that a sheet can state a speed spec directly, not just gm/ID.
    const ft = 2e9;
    const ref = sizeDevice({ table: devAt, L: 0.5e-6, ft, id: 20e-6 });
    const doc = oneTransistor(
      { L: 0.5e-6, ft: 'ft_target', id: 20e-6, vds: 0.6 },
      {
        params: [{ name: 'ft_target', owner: 'spec', value: ft }],
        equations: [{ name: 'speed', expr: 'M1.ft' }],
      },
    );
    const res = evaluated(doc, dev);

    expect(m1Of(res).sizing?.ok).toBe(true);
    expect(m1Of(res).sizing?.W).toBeCloseTo(ref.W, 12);
    expect(m1Of(res).sizing?.vgs).toBeCloseTo(ref.vgs, 12);
    // The sized device meets the spec the sheet asked for.
    expect(res.values.speed / ft).toBeCloseTo(1, 9);
  });

  it('refuses two operating-point quantities in a sheet, in validate AND in eval', () => {
    // bindProblem is the single home of the rule; both sheet paths must report it, in the
    // same words, or an author gets contradictory advice from the two.
    const doc = olderForm(
      boundDoc({
        params: [{ name: 'L', value: 0.5e-6 }],
        givens: { L: 'L', ft: '2e9', gm_id: '12', vds: '0.6' },
      }),
    );

    const problems = validateSheet(doc);
    const invalid = problems.find((p) => p.rule === 'sheet-givens');
    expect(invalid?.message).toMatch(/both set the operating point/);
    // Named: exactly the two supplied, not the whole selector list.
    expect(invalid?.message).toContain('gm_id and ft');
    expect(invalid?.message).not.toContain('vstar');
    // The remedy points at the size quantities, never at another selector.
    expect(invalid?.message).toContain('{gm, id, W}');

    const res = evaluateSheet(doc, dev);
    expect(res.sizing?.ok).toBe(false);
    expect(res.sizing?.error).toBe(invalid?.message);
    expect(res.verdict?.verdict).toBe('undetermined');
  });

  it('a check restating a given spec reads as set by its own givens, not as a failure against them', () => {
    // A selector is recovered by inverting a node-sampled curve while the point re-derives it
    // from interpolated bases; between nodes those differ by ~0.1%, enough to drive a
    // spec check on the very quantity the givens set to a hard fail. Giving a gain and
    // then requiring that gain is the most natural thing an author writes, so it must not.
    const vgs = dev.grid.axes.find((a) => a.name === 'vgs') as { values: Float64Array };
    const midway = (vgs.values[40] + vgs.values[41]) / 2; // deliberately between nodes
    const target = lookupAt(midway);
    const doc = oneTransistor(
      { L: 0.5e-6, gm_gds: 'Av', id: 2e-5, vds: 0.6 },
      {
        params: [{ name: 'Av', owner: 'spec', value: target }],
        checks: [{ id: 'gain', kind: 'critical', lhs: 'M1.gm_gds', op: '>=', rhs: 'Av' }],
      },
    );
    const res = evaluated(doc, dev);

    expect(res.checks[0].status).toBe('amber'); // set by its own givens, not failed
    expect(res.verdict?.verdict).toBe('feasible');
  });

  it('names the missing column when a sheet gives a quantity the table cannot compute', () => {
    const noCgg = withoutColumns(dev, ['cgg']);
    const doc = oneTransistor({ L: 0.5e-6, ft: 2e9, id: 20e-6, vds: 0.6 });
    const res = evaluated(doc, noCgg);

    expect(m1Of(res).sizing?.ok).toBe(false);
    expect(m1Of(res).sizing?.error).toMatch(
      /ft cannot be bound on this table: it has no cgg column/,
    );
    expect(res.verdict?.verdict).toBe('undetermined');
  });
});

describe('evaluateSheet — sizing reuse', () => {
  it('reproduces sizeDevice W and vgs for the same givens (no re-inversion)', () => {
    const gm = 2 * Math.PI * 10e6 * 2e-12;
    const ref = sizeDevice({ table: devAt, L: 0.5e-6, gm, gm_id: 12 });
    const res = evaluated(stage(), dev);
    expect(m1Of(res).sizing?.ok).toBe(true);
    expect(m1Of(res).sizing?.W).toBeCloseTo(ref.W, 12);
    expect(m1Of(res).sizing?.vgs).toBeCloseTo(ref.vgs, 9);
    expect(res.values.M1__W).toBeCloseTo(ref.W, 12);
    // the operating-point bag is surfaced as flat scalars, matching sizeDevice exactly
    expect(res.values.M1__vstar).toBeCloseTo(ref.quantities.vstar, 12);
    expect(res.values.M1__ceiling).toBeCloseTo(ref.ceiling, 12);
  });
});

describe('evaluateSheet — checks', () => {
  it('flips a physical check pass<->fail across its boundary', () => {
    const check = {
      id: 'headroom',
      kind: 'critical' as const,
      lhs: 'M1.vstar',
      op: '>=' as const,
      rhs: 'vstar_floor',
    };
    // vstar = 2/12 ≈ 0.1667
    const doc = stage({ checks: [check] });
    expect(evaluated(doc, dev).checks[0].status).toBe('pass');

    const failed = evaluated(withValue(doc, 'vstar_floor', 0.2), dev).checks[0];
    expect(failed.status).toBe('fail');
    expect(failed.margin).toBeLessThan(0);
  });

  it('reports the correct signed margin for >=, <= and ==', () => {
    const doc = stage({
      params: [
        { name: 'a', owner: 'spec', value: 10 },
        { name: 'b', owner: 'spec', value: 8 },
      ],
      transistors: [],
      checks: [
        { id: 'ge', kind: 'advisory', lhs: 'a', op: '>=', rhs: 'b' }, // 10>=8  margin +2
        { id: 'le', kind: 'advisory', lhs: 'a', op: '<=', rhs: 'b' }, // 10<=8  margin -2
        { id: 'eq', kind: 'advisory', lhs: 'a', op: '==', rhs: 'b', tolPct: 10 }, // |2|>0.8 -> fail
      ],
    });
    const [ge, le, eq] = evaluated(doc, dev).checks;
    expect(ge.status).toBe('pass');
    expect(ge.margin).toBeCloseTo(2, 9);
    expect(le.status).toBe('fail');
    expect(le.margin).toBeCloseTo(-2, 9);
    expect(eq.status).toBe('fail');
  });

  it('gives a passing == check a non-negative margin so the zero line is the real boundary', () => {
    // The feasibility chart and the margin column read margin >= 0 as passing; an '==' check that
    // holds within tolPct must sit at/above zero, not below it (it once always did, being |Δ|).
    const within = stage({
      params: [
        { name: 'a', owner: 'spec', value: 10.3 },
        { name: 'b', owner: 'spec', value: 10 },
      ],
      transistors: [],
      checks: [{ id: 'eq', kind: 'critical', lhs: 'a', op: '==', rhs: 'b', tolPct: 5 }], // |Δ|=0.3 ≤ 0.5
    });
    const pass = evaluated(within, dev).checks[0];
    expect(pass.status).toBe('pass');
    expect(pass.marginPct).toBeGreaterThanOrEqual(0);

    const outside = stage({
      params: [
        { name: 'a', owner: 'spec', value: 11 },
        { name: 'b', owner: 'spec', value: 10 },
      ],
      transistors: [],
      checks: [{ id: 'eq', kind: 'critical', lhs: 'a', op: '==', rhs: 'b', tolPct: 5 }], // |Δ|=1 > 0.5
    });
    const fail = evaluated(outside, dev).checks[0];
    expect(fail.status).toBe('fail');
    expect(fail.marginPct).toBeLessThan(0);
  });

  it('marks a non-finite check side as na, never a false pass', () => {
    const doc = stage({
      params: [
        { name: 'z', owner: 'spec', value: 0 },
        { name: 'lim', owner: 'spec', value: 1 },
      ],
      transistors: [],
      checks: [{ id: 'div0', kind: 'advisory', lhs: '1/z', op: '<=', rhs: 'lim' }], // 1/0 = Inf
    });
    expect(evaluated(doc, dev).checks[0].status).toBe('na');
  });
});

describe('evaluateSheet — an assumed bias coordinate is reported, not invented', () => {
  // A table that actually sweeps body bias, so leaving vsb undeclared is a real choice.
  const bodySwept = generateDemoDevice({
    vds: { min: 0, max: 1.2, step: 0.3 },
    vsb: { min: 0, max: 0.6, step: 0.2 },
  });

  it('marks a bias axis the givens left undeclared', () => {
    // vsb = 0 is right for a device whose source sits at its bulk and wrong for a differential
    // pair, cascode or source follower. The engine cannot tell which — this sheet has no
    // nodes — so the coordinate it filled in must be distinguishable from one the author wrote.
    const res = evaluated(stage(), bodySwept);
    expect(m1Of(res).sizing?.ok).toBe(true);
    expect(m1Of(res).sizing?.bias?.vsb).toBe(0);
    expect(m1Of(res).sizing?.assumed).toContain('vsb');
  });

  it('does not mark a bias axis the givens declare', () => {
    const res = evaluated(stage({}, { vsb: 0.2 }), bodySwept);
    expect(m1Of(res).sizing?.bias?.vsb).toBeCloseTo(0.2, 12);
    expect(m1Of(res).sizing?.assumed ?? []).not.toContain('vsb');
  });

  it('sizes a body-biased device differently — which is why the assumption has to be visible', () => {
    const at = (vsb: number): number =>
      m1Of(evaluated(stage({}, { vsb }), bodySwept)).sizing?.vgs ?? NaN;
    // Same gm/ID, same L: body bias moves the gate drive it takes to get there.
    expect(Math.abs(at(0.6) - at(0))).toBeGreaterThan(1e-3);
  });
});

describe('evaluateSheet — closing a bias loop', () => {
  // A loop shaped like a real one: a param standing in for a value only the evaluated sheet
  // knows, perturbing the operating point WEAKLY. Here the loop runs through an equation rather
  // than a bias declaration — `gm/ID` is nudged by the param, and the param solves for the vstar
  // that results. The engine finds it by a one-unknown search of vstar_est - vstar_actual
  // between min and max.
  const vstar = sought('vstar_est', 0.05, 0.6);
  const loop = (
    params: FileParam[] = [vstar],
    required: FileSheet['required'] = { vstar_est: 'vstar_actual' },
  ): FileSheet =>
    oneTransistor(
      { ...wired('M1', 'n', 'd g gnd gnd'), L: 0.5e-6, id: 10e-6, gm_id: '8 + 5*vstar_est' },
      {
        params,
        required,
        imposed: { d: 0.6, g: 'find' },
        equations: [{ name: 'vstar_actual', expr: 'M1.vstar' }],
      },
    );
  /** One value `run` from -10 to 10 V that must equal an equation, with no transistor. */
  const onward = (expr: string): FileSheet =>
    searching(
      [sought('run', -10, 10, 'V')],
      { run: 'onward' },
      {
        equations: [{ name: 'onward', expr }],
      },
    );

  it('solves the param until it agrees with what it names', () => {
    const res = evaluated(loop(), dev);
    expect(res.verdict?.verdict).toBe('feasible');
    // The landed value equals the value it solves for — that IS the contract — to the search's
    // own tolerance: SOLVE_TOL_REL of the 0.55 V range, stretched by the relation's slope of about 1.
    expect(Math.abs(res.values.vstar_est - res.values.vstar_actual)).toBeLessThanOrEqual(
      2 * SOLVE_TOL_REL * 0.55,
    );
    expect(res.warnings.filter((w) => w.severity === 'error')).toHaveLength(0);
  });

  it('lands on the same point the sized device reports', () => {
    const res = evaluated(loop(), dev);
    // Independently re-size at the landed value: the engine's answer must be the true root of
    // the relation, not merely a value the search stopped at.
    const point = sizeDevice({
      table: devAt,
      L: 0.5e-6,
      id: 10e-6,
      gm_id: 8 + 5 * res.values.vstar_est,
    });
    expect(point.quantities.vstar).toBeCloseTo(res.values.vstar_est, 6);
  });

  it('fails closed when the relation reads a name that nothing defines, as not shown', () => {
    // The name is found before anything is searched: the value is not determined, never "no solution".
    const res = evaluated(loop([vstar], { vstar_est: 'no_such_value' }), dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(searchSaid(res)).toEqual([
      'Nothing defines no_such_value, which vstar_est reads. Define no_such_value, or change vstar_est.',
    ]);
  });

  it('says a relation that does not cross its target in the range found no solution there, and no more', () => {
    // run = 0.5*run + 20 has its root at 40, outside [-10, 10]. What the search saw is a relation
    // with one sign across the range, which is none, or an even number, of roots — said as such.
    const res = evaluated(onward('0.5*run + 20'), dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(searchSaid(res)).toEqual([
      'The tool found no run that meets run = onward. It is closest at run = 10\u00a0V, where run is ' +
        '10\u00a0V, and onward is 25\u00a0V. The tool read 17 values from −10\u00a0V to 10\u00a0V, the range ' +
        'of run in the sheet. Widen the range of run.',
    ]);
  });

  it('carries the outcome as data beside its message: settled, no solution, not settled', () => {
    expect(evaluated(loop(), dev).solve).toEqual({ kind: 'settled' });
    // The relation keeps one sign over the whole range: no solution in the stretch searched.
    const none = evaluated(onward('0.5*run + 20'), dev);
    // The value is no voltage of a node, so its range is its author's and the failure is no finding
    // about the design.
    expect(none.solve).toEqual({
      kind: 'no-solution',
      unknown: 'run',
      range: [-10, 10],
      message: searchSaid(none)[0],
      from: 'author',
      because: 'no-crossing',
      endsRead: true,
    });
    expect(none.verdict?.verdict).toBe('undetermined');
    // A relation that reads a name nothing defines: not determined, before any search, which is not
    // the same answer either.
    const blind = evaluated(loop([vstar], { vstar_est: 'no_such_value' }), dev);
    expect(blind.solve).toEqual({
      kind: 'not-settled',
      unknowns: ['vstar_est'],
      why: 'malformed',
      message: searchSaid(blind)[0],
    });
    // A sheet with nothing to search for has no outcome to report.
    const typed = evaluated({ ...onward('20'), params: [], required: {} }, dev);
    expect(typed.solve).toBe(undefined);
  });

  it('refuses a relation that does not depend on its value, however it got that way', () => {
    // `run = run + 1` has the same difference at every run, and `run = run` has none at any. Neither
    // singles out a value, and the first value tried is not an answer.
    for (const expr of ['run + 1', 'run']) {
      const res = evaluated(onward(expr), dev);
      expect(res.verdict?.verdict).toBe('undetermined');
      expect(res.values).not.toHaveProperty('run');
      expect(searchSaid(res)).toEqual([
        expect.stringMatching(/^run is one too many.* No statement gives run/),
      ]);
    }
  });

  it('finds the root of a loop that substitution overshoots, since a search never steps through the map', () => {
    // `flip = -2*osc + 3` has its root at 1, and a substitution step lands twice as far past it
    // on the other side every time. The relation osc - flip = 3*osc - 3 is simply searched.
    const res = evaluated(
      searching(
        [sought('osc', -10, 10)],
        { osc: 'flip' },
        {
          equations: [{ name: 'flip', expr: '-2*osc + 3' }],
        },
      ),
      dev,
    );
    expect(searchSaid(res)).toEqual([]);
    expect(res.values.osc).toBeCloseTo(1, 6);
  });

  it('finds a root at zero: the tolerance is relative to the range, not to the value', () => {
    // `flip = -flip - flip^3` has its only root at 0, where a value-relative test never closes.
    const res = evaluated(
      searching(
        [sought('flip', -1, 3)],
        { flip: 'negated' },
        {
          equations: [{ name: 'negated', expr: '-flip - flip^3' }],
        },
      ),
      dev,
    );
    expect(searchSaid(res)).toEqual([]);
    expect(Math.abs(res.values.flip)).toBeLessThanOrEqual(SOLVE_TOL_REL * 4);
  });

  it('finds the root of a loop substitution would need hundreds of passes for, quietly', () => {
    // x = k*x + 1 - k contracts at |f'| = k: 0.999 is about 16000 passes of substitution to 1e-7.
    // To a search the relation (1 - k)(x - 1) is a straight line through 1, whatever k is, and a
    // solve that lands says nothing more.
    for (const k of [0.6, 0.95, 0.999]) {
      const res = evaluated(geometric(k), dev);
      expect(res.verdict?.verdict).toBe('feasible');
      expect(res.values.x).toBeCloseTo(1, 6);
      expect(searchSaid(res)).toEqual([]);
    }
  });

  it('solves a loop inside a composed child', () => {
    // The search for a value inside a block needs nothing from the parent: it settles as the
    // block's sheet does alone.
    const child = { ...loop(), provides: ['vstar_actual'] };
    const res = evaluated(around('c', child, {}, { ports: {} }), dev);
    expect(res.blocks?.[0]?.verdict?.verdict).toBe('compliant');
    expect(res.values.c__vstar_actual).toBeCloseTo(evaluated(loop(), dev).values.vstar_est, 6);
  });

  it('bounds nested solves with one evaluation budget for the whole tree', () => {
    // Each level is searched again at every trial value of the one above it, so a nest multiplies:
    // a search costs about eight evaluations, and eight levels of them would cost 8^8. With one
    // budget the nest fails closed, quickly, and says the budget ran out rather than that any
    // level has no solution.
    const t0 = performance.now();
    const res = evaluateSheet(linesOfFile(nest(8)), dev, undefined, { settings: fewer });
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(res.verdict?.verdict).toBe('undetermined');
    const messages = searchSaid(res);
    expect(messages.length).toBeGreaterThan(0);
    for (const m of messages) {
      expect(m).toMatch(
        new RegExp(`The tool stopped at its limit of ${fewer.solveEvaluations} calculations,`),
      );
    }
  });

  it('does not let sibling solves starve each other', () => {
    // Feasibility must not depend on document order: eight siblings that each solve alone all
    // solve together.
    const res = evaluated(
      {
        formatVersion: 3,
        title: 'eight',
        sheets: [{ name: 'one', sheet: geometric(0.9) }],
        blocks: Array.from({ length: 8 }, (_, i) => ({ name: `c${i}`, ref: 'one' })),
      },
      dev,
    );
    expect(res.blocks).toHaveLength(8);
    expect(res.blocks?.every((c) => c.verdict?.verdict === 'compliant')).toBe(true);
    expect(res.verdict?.verdict).toBe('feasible');
  });

  it('puts no cap on how many values a sheet searches for', () => {
    // Five independent loops. Each is one search in its own range, and the shared budget bounds what
    // they may cost, so the count alone is nothing to refuse.
    const five = Array.from({ length: 5 }, (_, i) => i);
    const file = searching(
      five.map((i) => sought(`e${i}`, 0, 2)),
      Object.fromEntries(five.map((i) => [`e${i}`, `t${i}`])),
      { equations: five.map((i) => ({ name: `t${i}`, expr: `0.4*e${i} - 0.1*e${i}^3 + 0.7` })) },
    );
    expect(validated(file)).toEqual([]);
    const res = evaluated(file, dev);
    expect(res.solve).toEqual({ kind: 'settled' });
    for (const i of five) expect(res.values[`e${i}`]).toBeCloseTo(1, 5);
  });

  describe('in an older sheet', () => {
    const solving = (p: SheetVar): SheetDoc =>
      olderForm({
        title: 'loop',
        polarity: 'n',
        params: [p],
        equations: [{ name: 'vstar_actual', expr: '0.2' }],
        checks: [],
      });

    it('finds a capacitance-scale root, not just a volt-scale one', () => {
      // The core is SI throughout, so a solved param is as likely to be ~1e-15 F as ~1 V. The
      // tolerance scales with the stated range, so it is as tight at either end. The root of
      // c = 2e-15 - 0.5*c is 4/3 fF.
      const doc = linesOfFile(
        searching(
          [sought('c_est', 0, 1e-14)],
          { c_est: 'c_actual' },
          { equations: [{ name: 'c_actual', expr: '2e-15 - 0.5*c_est' }] },
        ),
      );
      const res = evaluateSheet(doc, dev);
      expect(res.verdict?.verdict).toBe('feasible');
      expect(Math.abs(res.values.c_est - (4 / 3) * 1e-15)).toBeLessThanOrEqual(
        SOLVE_TOL_REL * 1e-14,
      );
    });

    it('refuses a param that solves for itself', () => {
      const w = validateSheet(solving({ name: 'x', value: 1, min: 0, max: 2, solveFor: 'x' }));
      expect(w.some((v) => v.rule === 'sheet-param' && /solves for itself/.test(v.message))).toBe(
        true,
      );
    });

    it('refuses a param that solves for something with no range to search in', () => {
      // Without min and max there is nothing to search; the stored value would become a guess the
      // answer depends on, which is exactly what a solve must never have.
      for (const range of [{}, { min: 0.05 }, { min: 0.6, max: 0.05 }, { min: 0.3, max: 0.3 }]) {
        const doc = solving({ name: 'vstar_est', value: 0.3, ...range, solveFor: 'vstar_actual' });
        const message =
          'solved param "vstar_est" needs finite min < max — they are the range it is searched in, ' +
          'not slider bounds';
        expect(
          validateSheet(doc)
            .filter((w) => w.severity === 'error')
            .map((w) => w.message),
        ).toEqual([message]);
        const res = evaluateSheet(doc, dev);
        expect(res.verdict?.verdict).toBe('undetermined');
        expect(searchSaid(res)).toEqual([message]);
      }
    });

    it('warns when a parent overrides a param the child solves for', () => {
      // The child searches its own range whatever is wired in, so the override does nothing.
      // Silently dropping an explicit wiring is the surprise the unmatched-key error guards against.
      const contract = {
        ...solving({ name: 'x', value: 5, min: -10, max: 10, solveFor: 'fx' }),
        equations: [{ name: 'fx', expr: '0.5*x + 0.5' }],
        provides: ['fx'],
      };
      const res = evaluateSheet(
        olderForm({
          title: 'connected',
          polarity: 'n',
          params: [],
          equations: [],
          checks: [],
          blocks: [{ name: 'c', doc: contract, params: { x: '42' } }],
        }),
        dev,
      );
      expect(
        res.warnings.some((w) =>
          /override "x" sets a param the child SOLVES — the tool finds it from the child, so the override is ignored/.test(
            w.message,
          ),
        ),
      ).toBe(true);
      expect(res.values.c__fx).toBeCloseTo(1, 6); // solved, not 42
    });

    it('refuses a design constraint that writes the engine-only held flag', () => {
      const doc = solving({
        name: 'vstar_est',
        value: 0.3,
        min: 0.05,
        max: 0.6,
        designConstraint: { lhs: 'vstar_est', rhs: 'vstar_actual', held: true },
      });
      const errors = validateSheet(doc).filter((w) => w.severity === 'error');
      expect(errors.map((w) => `${w.rule} ${w.location}`)).toEqual(['sheet-param vstar_est']);
      expect(errors[0].message).toMatch(/carries "held", which the engine sets/);
      // Written as false it is still the engine's flag, and still refused by name.
      const unrecorded = solving({
        name: 'vstar_est',
        value: 0.3,
        min: 0.05,
        max: 0.6,
        designConstraint: { lhs: 'vstar_est', rhs: 'vstar_actual', held: false },
      });
      expect(validateSheet(unrecorded).some((w) => /carries "held"/.test(w.message))).toBe(true);
    });

    it('excludes a solved param from the sweepable set', () => {
      // It is no longer a free variable, so no sweep may drive it — whatever range it carries.
      expect(sweepable({ min: 0.1, max: 0.3 })).toBe(true);
      expect(sweepable({ min: 0.1, max: 0.3, solveFor: 'vstar_actual' })).toBe(false);
    });
  });
});

/** Root 1, where substitution would contract at exactly |f'| = k per pass. */
function geometric(k: number): FileSheet {
  return searching(
    [sought('x', -10, 10)],
    { x: 'fx' },
    {
      title: `contract ${k}`,
      equations: [{ name: 'fx', expr: `${k}*x + ${1 - k}` }],
      provides: ['fx'],
    },
  );
}

describe('evaluateSheet — degrades instead of throwing', () => {
  it('catches an out-of-range gm/ID as a failed sizing, not an exception', () => {
    const doc = withValue(stage(), 'gm_id', 1000); // far above the slice ceiling
    let res!: ReturnType<typeof evaluateSheet>;
    expect(() => (res = evaluated(doc, dev))).not.toThrow();
    expect(m1Of(res).sizing?.ok).toBe(false);
    expect(res.warnings.some((w) => w.severity === 'error')).toBe(true);
    expect(res.verdict?.verdict).toBe('undetermined');
  });

  it('skips an equation with an undeclared name and warns', () => {
    const doc = stage({ equations: [{ name: 'oops', expr: 'no_such_name * 2' }] });
    const res = evaluated(doc, dev);
    expect('oops' in res.values).toBe(false);
    // The structure gate says so before the evaluation, naming the name.
    expect(
      res.warnings.find((w) => w.rule === 'sheet-structure' && w.severity === 'warning')?.message,
    ).toMatch(/^Nothing defines no_such_name, which oops reads\./);
  });

  it('evaluates without a device: equations that read it go na, param checks still evaluate', () => {
    const doc = stage({
      checks: [{ id: 'ok', kind: 'advisory', lhs: 'gm_id', op: '<=', rhs: 20 }],
    });
    const res = evaluated(doc); // no table
    expect(m1Of(res).sizing?.ok).toBe(false);
    expect(res.warnings.some((w) => w.severity === 'error')).toBe(true); // unsolved sizing ⇒ error
    expect(res.verdict?.verdict).toBe('undetermined'); // never vacuously feasible without a successful size
    expect(res.checks[0].status).toBe('pass'); // gm_id is a param, resolvable without a device
  });
});

describe('a sheet is never feasible by default', () => {
  it('a non-finite given expression leaves the sheet undetermined even when a param-only physical check passes', () => {
    const doc = stage(
      { checks: [{ id: 'param-inv', kind: 'critical', lhs: 'gm_id', op: '<=', rhs: 20 }] }, // 12 <= 20 would pass
      { L: '1/0' }, // L is infinite, so the sizing fails
    );
    const res = evaluated(doc, dev);
    expect(m1Of(res).sizing?.ok).toBe(false);
    expect(res.warnings.some((w) => w.rule === 'sheet-givens' && w.severity === 'error')).toBe(
      true,
    );
    expect(res.verdict?.verdict).toBe('undetermined');
  });

  it('a failed spec check is non-compliant, but a failed advisory check only advises', () => {
    const base = stage({
      params: [
        { name: 'a', owner: 'spec', value: 10 },
        { name: 'lim', owner: 'spec', value: 5 },
      ],
      transistors: [],
    });
    const req = evaluated(
      { ...base, checks: [{ id: 'spec', kind: 'critical', lhs: 'a', op: '<=', rhs: 'lim' }] },
      dev,
    );
    expect(req.checks[0].status).toBe('fail');
    expect(req.verdict?.verdict).toBe('non-compliant');
    const soft = evaluated(
      { ...base, checks: [{ id: 'soft', kind: 'advisory', lhs: 'a', op: '<=', rhs: 'lim' }] },
      dev,
    );
    expect(soft.checks[0].status).toBe('fail');
    expect(soft.verdict?.verdict).toBe('feasible'); // advisory checks never block
  });

  it('runSheet folds a validation error (non-finite param) into feasibility', () => {
    const { params, ...rest } = linesOfFile(stage({ transistors: [] }));
    const res = runSheet({ ...rest, params: [{ ...params[0], value: Number.NaN }] }, dev);
    expect(res.warnings.some((w) => w.rule === 'sheet-param')).toBe(true);
    expect(res.verdict?.verdict).toBe('undetermined');
  });
});

describe('validateSheet', () => {
  it('flags a non-finite param and a wrong givens arity', () => {
    const doc = olderForm(
      boundDoc({
        params: [{ name: 'x', value: Number.NaN }],
        givens: { L: 'L', gm: '1', gm_id: '1', id: '1', vds: '0.6' }, // three of three
      }),
    );
    const w = validateSheet(doc);
    expect(w.some((x) => x.rule === 'sheet-param')).toBe(true);
    expect(w.some((x) => x.rule === 'sheet-givens')).toBe(true);
  });
});

describe('validateSheet — every sized device states its drain voltage', () => {
  const NO_DRAIN =
    'The device of this sheet cannot be sized. The sheet states no drain-source voltage. The ' +
    'engine sizes a transistor at one drain-source voltage. Give vds, or mark the device as ' +
    'diode-connected.';
  const about = { kind: 'entry', field: 'vds', problem: 'no-drain' };
  /** A sheet that sizes nothing itself and composes `blocks`. */
  const composing = (blocks: NonNullable<SheetDoc['blocks']>): SheetDoc =>
    olderForm({
      title: 'p',
      polarity: 'n',
      params: [],
      equations: [],
      checks: [],
      blocks,
    });
  const onGivens = (doc: SheetDoc) => validateSheet(doc).filter((w) => w.rule === 'sheet-givens');

  it('is reported on the givens with no table in hand — as a warning, the sizing being what refuses', () => {
    expect(validateSheet(given({}))).toEqual([
      { rule: 'sheet-givens', severity: 'warning', message: NO_DRAIN, location: 'givens', about },
    ]);
  });

  it('is met by a vds or by a diode connection, and by nothing else', () => {
    expect(validateSheet(given({ vds: '0.6' }))).toEqual([]);
    expect(validateSheet(given({ diode: true }))).toEqual([]);
    // A body bias says nothing about the drain, and a connection switched off is no connection.
    expect(validateSheet(given({ vsb: '0' })).map((w) => w.message)).toEqual([NO_DRAIN]);
    expect(validateSheet(given({ diode: false })).map((w) => w.message)).toEqual([NO_DRAIN]);
    // A blank drain voltage states nothing.
    expect(validateSheet(given({ vds: '  ' })).map((w) => w.message)).toEqual([NO_DRAIN]);
    expect(evaluateSheet(given({ vds: '' }), dev).sizing?.needs).toEqual(['vds']);
  });

  it('takes only a literal true for a diode connection', () => {
    // A document read as plain JSON can carry the flag as a string. It is not a connection: the
    // device is not sized on the diagonal, and validation says the flag is malformed.
    const quoted = given({ diode: 'false' as unknown as boolean });
    expect(validateSheet(quoted).map((w) => [w.severity, w.message])).toEqual([
      ['warning', NO_DRAIN],
      ['error', 'given diode must be true or false'],
    ]);
    const res = evaluateSheet(quoted, dev);
    expect(res.sizing?.ok).toBe(false);
    expect(res.sizing?.needs).toEqual(['vds']);
    // Beside a stated drain voltage the string is ignored by the sizing, not read as a diode.
    const both = evaluateSheet(given({ vds: '0.6', diode: 'true' as unknown as boolean }), dev);
    expect(both.sizing?.bias).toEqual({ vds: 0.6, vsb: 0 });
  });

  it('names the block whose givens leave it out, and no other', () => {
    const doc = composing([
      { name: 'in', doc: given({ vds: '0.6' }) },
      { name: 'load', doc: given({}) },
      { name: 'ref', doc: given({ diode: true }) },
    ]);
    expect(onGivens(doc)).toEqual([
      {
        rule: 'sheet-givens',
        severity: 'warning',
        message: `block "load": ${NO_DRAIN}`,
        location: 'load.givens',
        about,
      },
    ]);
  });

  it('names a nested block by its path', () => {
    const doc = composing([{ name: 'stage', doc: composing([{ name: 'load', doc: given({}) }]) }]);
    expect(onGivens(doc)).toEqual([
      {
        rule: 'sheet-givens',
        severity: 'warning',
        message: `block "stage": block "load": ${NO_DRAIN}`,
        location: 'stage.load.givens',
        about,
      },
    ]);
  });

  it('reports the sheet’s own givens and a block’s separately', () => {
    const doc: SheetDoc = { ...given({}), blocks: [{ name: 'load', doc: given({}) }] };
    expect(onGivens(doc).map((w) => w.location)).toEqual(['givens', 'load.givens']);
  });

  it('says nothing about a sheet or a block that sizes no device', () => {
    const bare = composing([]);
    expect(onGivens(bare)).toEqual([]);
    expect(onGivens(composing([{ name: 'k', doc: bare }]))).toEqual([]);
  });

  it('leaves the refusing to the sizing, which fails the run closed on the same words', () => {
    const res = runSheet(given({}), dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.sizing?.error).toBe(NO_DRAIN);
    expect(res.sizing?.needs).toEqual(['vds']);
    // Validation and the sizing say it in the same words at the same place; the run carries it
    // once, as the sizing's error.
    expect(validateSheet(given({})).map((w) => [w.severity, w.message])).toEqual([
      ['warning', NO_DRAIN],
    ]);
    expect(res.warnings.map((w) => [w.severity, w.message])).toEqual([
      [
        'info',
        '1 requirement is not calculated, because the device of this sheet cannot be sized.',
      ],
      ['error', NO_DRAIN],
    ]);
  });
});

describe('the shipped example', () => {
  it('runs on the demo device with a mix of pass and fail', () => {
    const res = runSheet(EXAMPLES[0], devBias);
    expect(res.sizing?.ok).toBe(true);
    const statuses = res.checks.map((r) => r.status);
    expect(statuses).toContain('pass');
    expect(statuses).toContain('fail'); // headroom fails at the default gm/ID = 12
  });
});

describe('the noise & matching example', () => {
  const ex = EXAMPLES.find((e) => e.title === 'NMOS noise & matching')!;

  it('its author formulas reproduce the core noise/mismatch oracles (no drift from the trusted impls)', () => {
    const res = runSheet(ex, devBias);
    expect(res.sizing?.ok).toBe(true);
    const v = res.values;
    // Integrated input noise == core integratedNoise on the thermal PSD — which the
    // sizing already reports at the SIZED width — and the intensive flicker corner fco.
    // (svth·fco == svfl, so the flicker term matches too.)
    const expectedVn = integratedNoise(v.svth, v.fco, v.f_lo, v.f_hi, v.ef);
    expect(v.vn_int / expectedVn).toBeCloseTo(1, 12);
    // Input offset == core Pelgrom mismatch().sigmaVos at the sized geometry.
    const m = mismatch(v.W, v.L, v.gm_id, { avth: v.avt, abeta: v.abeta });
    expect(v.sigma_vos / m.sigmaVos).toBeCloseTo(1, 12);
  });

  it('vn_int matches an INDEPENDENT numerical integral of the input PSD (not the closed form)', () => {
    // The cross-check above shares the analytic closed form, so it cannot catch a wrong band
    // integral. Anchor it with a numerical quadrature of S(f) = svth_w + svfl_w/f over the band
    // (log-grid trapezoid — the 1/f tail spans decades), a genuinely separate computation path.
    const v = runSheet(ex, devBias).values;
    const svth_w = v.svth; // already reported at the sized width
    const svfl_w = v.svfl;
    const N = 40000;
    const r = Math.log(v.f_hi / v.f_lo) / N;
    let integral = 0;
    for (let i = 0; i < N; i++) {
      const fa = v.f_lo * Math.exp(i * r);
      const fb = v.f_lo * Math.exp((i + 1) * r);
      integral += 0.5 * (svth_w + svfl_w / fa + (svth_w + svfl_w / fb)) * (fb - fa);
    }
    expect(v.vn_int / Math.sqrt(integral)).toBeCloseTo(1, 4);
  });

  it('sweeping gm/ID opens a bounded feasible window: noise binds the low end, headroom the high end', () => {
    const sw = sweepSheet(ex, 'gm_id', devBias, 13);
    const margins = (id: string) =>
      sw.checks.find((r) => r.id === id)!.marginPct.filter((x): x is number => x != null);
    const noise = margins('noise-spec');
    const head = margins('headroom');
    // noise margin IMPROVES as gm/ID rises (more gm ⇒ less integrated thermal noise) ...
    expect(noise.at(-1)!).toBeGreaterThan(noise[0]!);
    // ... while the headroom margin DEGRADES (V* = 2/(gm/ID) shrinks).
    expect(head.at(-1)!).toBeLessThan(head[0]!);
    // A bounded window: non-compliant at both ends, feasible in the middle.
    expect(sw.verdicts[0]).toBe('non-compliant');
    expect(sw.verdicts.at(-1)).toBe('non-compliant');
    expect(sw.verdicts).toContain('feasible');
  });
});

describe('a param or equation named like a quantity the sizing publishes', () => {
  // The sizing merges what it publishes into its level's scope after the params are seeded, so a
  // param of such a name holds the author's number on a table that lacks the quantity and the
  // device's on one that carries it. `T` is every table's temperature; `gamma` follows `sth`.
  const named = (params: SheetVar[], equations: SheetDoc['equations'] = []): SheetDoc =>
    olderForm(
      boundDoc({
        params: [...boundDoc().params, ...params],
        equations: [{ name: 'seen', expr: 'gamma*T' }, ...equations],
      }),
    );
  const said = (doc: SheetDoc): string[] =>
    validateSheet(doc)
      .filter((w) => w.rule === 'sheet-collision')
      .map((w) => `${w.severity} ${w.location}`);

  it('warns, because the sizing overwrites the param where a device is sized', () => {
    const doc = named([
      { name: 'T', value: 350 },
      { name: 'gamma', value: 3 },
    ]);
    expect(said(doc)).toEqual(['warning T', 'warning gamma']);
    expect(validateSheet(doc).find((w) => w.location === 'gamma')?.message).toBe(
      'param "gamma": the sizing publishes a quantity named gamma, which overwrites this param ' +
        'where a device is sized; rename it',
    );
    // What it guards against: on a table that stores the demo's gamma column the sizing's 1.0
    // replaces the author's 3, and the table's 300.15 K the author's 350 K.
    const res = evaluateSheet(doc, dev);
    expect(res.values.gamma).toBe(1);
    expect(res.values.T).toBeCloseTo(300.15, 9);
  });

  it('warns on an equation of such a name too, and not on a param that is the same-named given', () => {
    expect(said(named([], [{ name: 'ro', expr: '1/gds' }]))).toEqual(['warning ro']);
    // The transistor states gm_id by the param `gm_id`: the sizing writes back the number it was handed.
    expect(said(olderForm(boundDoc()))).toEqual([]);
    // A level that sizes no device publishes nothing over its params; gamma is still a constant's
    // name, which the param shadows.
    const bare = { ...named([{ name: 'gamma', value: 3 }]), givens: undefined };
    expect(said(bare)).toEqual(['warning gamma']);
    expect(validateSheet(bare).find((w) => w.location === 'gamma')?.message).toMatch(
      /^param "gamma" has the name of the constant gamma/,
    );
  });
});

describe('a sheet that reads γ against gm without gmb is told', () => {
  const rows = (exprs: string[]): FileSheet =>
    stage({ equations: exprs.map((expr, i) => ({ name: `r${i}`, expr })) });
  const said = (doc: FileSheet) =>
    validated(doc)
      .filter((w) => w.rule === 'sheet-noise-form')
      .map((w) => [w.severity, w.location, w.symbol]);

  it('warns on the 4kTγ/gm idiom, at the sheet’s own level and through a block’s names', () => {
    expect(said(rows(['4*k*T*M1.gamma/M1.gm', 'sqrt(2*4*k*T*amp.M1.gamma/amp.M1.gm)']))).toEqual([
      ['warning', 'r0', 'M1__gamma'],
      ['warning', 'r1', 'amp__M1__gamma'],
    ]);
    expect(
      validated(rows(['4*k*T*M1.gamma/M1.gm'])).find((w) => w.rule === 'sheet-noise-form'),
    ).toMatchObject({
      message:
        'equation "r0" reads M1__gamma against M1__gm without M1__gmb, which is the thermal floor ' +
        'without body effect, low by 1 + gmb/gm in power on a table that carries gmb — read ' +
        'M1__svth_m or M1__vnth_m, or include M1__gmb',
    });
  });

  it('is silent where the row carries the body effect or reads a noise figure', () => {
    expect(
      said(
        rows([
          '4*k*T*M1.gamma*(M1.gm+M1.gmb)/M1.gm^2',
          'M1.svth_m*M1.gm/(4*k*T)',
          'M1.gamma*M1.vnth_m',
          '2*k*T*M1.gamma/C_x',
          'amp.M1.gamma*M1.gm',
        ]),
      ),
    ).toEqual([]);
  });
});

describe('thermal noise from the table when it carries it, and the result says which', () => {
  // sth doubled and the demo's own gamma column dropped, so the measured γ is 2 and cannot pass
  // for the default; and the same table with no thermal noise at all.
  const measured = scaleQuantities(withoutColumns(dev, ['gamma']), { sth: 2 });
  const bare = withoutColumns(dev, ['gamma', 'sth']);
  const doc = stage({
    equations: [
      { name: 'vn', expr: 'M1.vnth_m' },
      { name: 'sv_own', expr: '4*k*T*M1.gamma*(M1.gm+M1.gmb)/M1.gm^2' },
    ],
  });

  it('reads vnth_m off the stored noise, and so does an author formula reading gamma', () => {
    const res = ran(doc, measured);
    expect(m1Of(res).sizing?.noise).toBe('measured');
    const v = res.values;
    expect(v.M1__gamma).toBeCloseTo(2, 6);
    expect(v.vn / v.M1__vnth).toBeCloseTo(1, 6);
    // The author's formula divides by the sizing's honoured gm, the namespace keys by the gm the
    // point re-derives: the two differ by the interpolation residual (~0.1 %), not by γ.
    expect(v.sv_own / v.M1__svth_m).toBeCloseTo(1, 2);
  });

  it('falls back to the γ = 1 estimate on a table without it, and says so', () => {
    const res = ran(doc, bare);
    expect(m1Of(res).sizing?.noise).toBe('estimated');
    expect(res.values).not.toHaveProperty('M1__gamma');
    const { M1__gm: gm, M1__gmb: gmb } = res.values;
    const estimate = Math.sqrt(4 * PHYS.k * PHYS.T * (gm + gmb)) / gm;
    expect(res.values.vn / estimate).toBeCloseTo(1, 2);
    // The estimate is γ's own fallback, carried beside the noise source.
    expect(m1Of(res).sizing?.fallbacks?.map((f) => [f.quantity, f.missing])).toEqual([
      ['gamma', ['sth']],
    ]);
    expect(m1Of(ran(doc, dev)).sizing?.noise).toBe('column');
    expect(m1Of(ran(doc, dev)).sizing).not.toHaveProperty('fallbacks');
  });

  it('carries the fallback forms a table without gmb forces beside the noise source, once per device', () => {
    const noGmb = withoutColumns(bare, ['gmb']);
    const res = ran(doc, noGmb);
    expect(m1Of(res).sizing?.noise).toBe('estimated');
    expect(m1Of(res).sizing?.fallbacks?.map((f) => [f.quantity, f.missing, f.form])).toEqual([
      ['gamma', ['sth'], '1.0'],
      ['svth_m', ['gmb'], '4*k*T*gamma/gm'],
      ['vnth_m', ['gmb'], 'sqrt(4*k*T*gamma/gm)'],
    ]);
    // The figure is that form: no body-effect term.
    expect(res.values.vn / Math.sqrt((4 * PHYS.k * PHYS.T) / res.values.M1__gm)).toBeCloseTo(1, 2);
    // Said on the report, not repeated as a warning of the run.
    const said = m1Of(res).sizing!.fallbacks!.map(fallbackMessage);
    expect(res.warnings.filter((w) => said.some((m) => w.message.includes(m)))).toEqual([]);
    // And where the table has the column, nothing is owed.
    expect(m1Of(ran(doc, measured)).sizing).not.toHaveProperty('fallbacks');
  });

  it('lists each sized device of a composed tree with its own table’s answer', () => {
    const tree: FileSheet = {
      formatVersion: 3,
      title: 'tree',
      sheets: [{ name: 'stage', sheet: stage({ provides: ['M1.vnth_m'] }) }],
      blocks: [
        { name: 'a', ref: 'stage' },
        { name: 'b', ref: 'stage', device: 'bare' },
      ],
    };
    const res = runSheet(linesOfFile(tree), measured, (id) => (id === 'bare' ? bare : undefined));
    expect(noiseSourcesIn(res)).toEqual([
      { device: 'a.M1', source: 'measured', fallbacks: [] },
      { device: 'b.M1', source: 'estimated', fallbacks: derivedFallbacks(bare.grid) },
    ]);
  });
});

// The five-transistor OTA on the sky130 tables the generator writes (data/pdk is not committed,
// so this runs only where the tables have been generated). Simulated, the OTA's input-referred
// thermal floor is 24.26 nV/√Hz, and the nfet's own effective γ at the pair's bias point is 1.90
// where the pfet's at the load's is 0.92, both against gm alone. The γ = 1 estimate, body effect
// counted, reads 22.2 nV/√Hz; reading the tables' own thermal noise has to land near the
// simulation.
const SKY130 = fileURLToPath(new URL('../../data/pdk/sky130', import.meta.url));
const skyTable = (name: string): string =>
  join(SKY130, `sky130_fd_pr__${name}__tt__27C.mostab.csv`);
describe.skipIf(!existsSync(skyTable('nfet_01v8')) || !existsSync(skyTable('pfet_01v8')))(
  'the five-transistor OTA on sky130 reads its noise from the tables',
  () => {
    const load = (name: string): DeviceTable => {
      const r = importMostab(readFileSync(skyTable(name)));
      if (!r.ok) throw new Error(`${name} did not import`);
      return r.dataset.tables[0];
    };

    it('lands its input-referred thermal density near the simulated floor', () => {
      const nfet = load('nfet_01v8');
      const pfet = load('pfet_01v8');
      const doc = JSON.parse(
        readFileSync(
          fileURLToPath(new URL('../../sheets/otas/five-transistor-ota.json', import.meta.url)),
          'utf8',
        ),
      ) as SheetDoc;
      // The load mirror on the pfet table, which is exported signed (tools/verify/README.md).
      const load_ = new Set(['ldr', 'ld']);
      doc.blocks = doc.blocks?.map((b) => (load_.has(b.name) ? { ...b, device: 'pfet' } : b));
      doc.params = doc.params.map((q) => (q.name === 'ld_sign' ? { ...q, value: -1 } : q));
      // The bias reference is a library sheet the 5T composes by reference.
      const res = runSheet(doc, nfet, (id) => (id === 'pfet' ? pfet : undefined), REFS);
      expect(res.verdict?.verdict).toBe('feasible');
      expect(new Set(noiseSourcesIn(res).map((d) => d.source))).toEqual(new Set(['measured']));
      const v = res.values;
      expect(v.vn_in).toBeGreaterThan(23.3e-9);
      expect(v.vn_in).toBeLessThan(25.3e-9);
      // Each device type at its own bias point, as an effective γ against kT/gm.
      const gammaOf = (block: string): number =>
        (v[`${block}__vnth_m`] ** 2 * v[`${block}__gm`]) / (4 * PHYS.k * PHYS.T);
      expect(gammaOf('in')).toBeGreaterThan(1.8);
      expect(gammaOf('in')).toBeLessThan(2.1);
      expect(gammaOf('ld')).toBeGreaterThan(0.8);
      expect(gammaOf('ld')).toBeLessThan(1);
    });
  },
);

describe('sweepSheet — feasibility curve', () => {
  it('traces a check margin across a parameter range and bounds the feasible window', () => {
    const doc = structuredClone(EXAMPLES[0]);
    const sw = sweepSheet(doc, 'gm_id', devBias, 21);

    expect(sw.x.length).toBe(21);
    expect(sw.x[0]).toBeCloseTo(6, 9); // the example's gm/ID slider spans 6..18
    expect(sw.x[20]).toBeCloseTo(18, 9);
    // Parallel, in order: the authored checks, then the region check the engine adds.
    expect(sw.checks.map((r) => r.id)).toEqual([...doc.checks.map((r) => r.id), 'region']);

    // V* ≈ 2/(gm/ID) falls as gm/ID rises, so the headroom margin shrinks monotonically and
    // crosses zero — the whole point of the view (the efficiency↔headroom trade made visible).
    const head = sw.checks.find((r) => r.id === 'headroom')!;
    const finite = head.marginPct.filter((m): m is number => m != null);
    expect(finite[0]).toBeGreaterThan(finite.at(-1)!);
    expect(Math.max(...finite)).toBeGreaterThan(0); // passes at the low-gm/ID end
    expect(Math.min(...finite)).toBeLessThan(0); // fails at the high-gm/ID end

    // A bounded feasible window exists: some samples close, some do not, and the highest
    // gm/ID (least headroom) is non-compliant.
    expect(sw.verdicts).toContain('feasible');
    expect(sw.verdicts.at(-1)).toBe('non-compliant');
  });

  it('returns an empty sweep for an unbounded or unknown parameter', () => {
    const doc = structuredClone(EXAMPLES[0]);
    expect(sweepSheet(doc, 'CL', dev).x).toEqual([]); // CL has no min/max → not sweepable
    expect(sweepSheet(doc, 'no_such_param', dev).x).toEqual([]);
  });

  it('gives no number for a sheet in a format that this app does not read', () => {
    const doc = { ...structuredClone(EXAMPLES[0]), formatVersion: 99 } as unknown as SheetDoc;
    const { x, checks, values, verdicts } = sweepSheet(doc, 'gm_id', devBias, 3);
    expect(x).toHaveLength(3);
    expect(verdicts).toEqual(Array(3).fill('undetermined'));
    const numbers = [...checks.map((c) => c.marginPct), ...values.map((v) => v.y)].flat();
    expect(numbers.filter((v) => v !== null)).toEqual([]);
  });
});

describe('composition — blocks and the scalars they provide', () => {
  const cascode = EXAMPLES.find((e) => e.title.startsWith('NMOS cascode'))!;

  it('evaluates children first, exposes provides as name__key, and reports each child', () => {
    const res = runSheet(cascode, devBias);
    expect(res.sizing?.ok).toBe(true);
    expect(res.blocks).toHaveLength(1);
    const cs = res.blocks![0];
    expect(cs.name).toBe('cs');
    expect(cs.verdict?.verdict).toBe('compliant');
    // the provided scalars are visible in the parent scope as cs__*
    expect(res.values['cs__av0']).toBeCloseTo(cs.provides.av0, 12);
    // the parent's author math composed them: Av == av0 · cs__av0 (the cascode gain)
    expect(res.values.Av).toBeCloseTo(res.values.av0 * res.values['cs__av0'], 9);
    // and the parent sized its OWN device from the child's current (the series stack)
    expect(res.values.id).toBeCloseTo(cs.provides.id, 15);
  });

  it('a leaf reports no children', () => {
    expect(runSheet(EXAMPLES[0], devBias).blocks).toBeUndefined();
  });

  it('a child that cannot size leaves the parent undetermined, attributed to the block', () => {
    // No gate voltage of the table gives a gm/ID of 999, so the transistor cannot be sized.
    const bad = oneTransistor({ L: 0.5e-6, id: 20e-6, gm_id: 999, vds: 0.6 });
    const res = ran(around('c', bad), dev);
    expect(res.blocks![0].verdict?.verdict).toBe('undetermined');
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.warnings.some((w) => w.message.includes('transistor c.M1 is 999\u00a0S/A'))).toBe(
      true,
    );
  });

  it('sweeping the shared choice bounds a feasible window over the whole tree', () => {
    const sw = sweepSheet(cascode, 'gm_id', devBias, 13);
    expect(sw.verdicts[0]).toBe('non-compliant'); // gain too low at low gm/ID
    expect(sw.verdicts.at(-1)).toBe('non-compliant'); // headroom gone at high gm/ID
    expect(sw.verdicts).toContain('feasible');
    const gain = sw.checks
      .find((r) => r.id === 'gain-spec')!
      .marginPct.filter((x): x is number => x != null);
    expect(gain.at(-1)!).toBeGreaterThan(gain[0]!); // gain improves with gm/ID
  });

  it('a child sizes against the device its block names (resolver), or inherits the parent table', () => {
    const child = oneTransistor({ L: 0.5e-6, id: 20e-6, gm_id: 10, vds: 0.6 });
    const parent = (device?: string) =>
      linesOfFile(around('k', child, {}, device ? { device } : {}));
    const wide = generateDemoDevice({ W: 40e-6, vds: { min: 0, max: 1.2, step: 0.3 } });
    const resolve = (id: string) => (id === 'wide' ? wide : undefined);
    expect(runSheet(parent('wide'), dev, resolve).blocks![0].verdict?.verdict).toBe('compliant'); // resolved
    expect(runSheet(parent(undefined), dev, resolve).blocks![0].verdict?.verdict).toBe('compliant'); // inherited

    // A named device the resolver cannot supply fails closed with a clear, attributed message.
    const missing = runSheet(parent('missing'), dev, resolve);
    expect(missing.blocks![0].verdict?.verdict).toBe('undetermined');
    expect(missing.verdict?.verdict).toBe('undetermined');
    expect(
      missing.warnings.some(
        (w) =>
          w.severity === 'error' &&
          w.message ===
            'Block k is not calculated, because no table of missing is loaded. Load a table of missing.',
      ),
    ).toBe(true);

    // A resolver that says how it names a binding has the message in its words.
    const named = Object.assign((id: string) => resolve(id), {
      nameOf: (id: string) => `the ${id} device`,
    });
    const said = runSheet(parent('missing'), dev, named).warnings.map((w) => w.message);
    expect(said).toContain(
      'Block k is not calculated, because no table of the missing device is loaded. ' +
        'Load a table of the missing device.',
    );
    expect(said.some((m) => m.includes('of missing'))).toBe(false);
  });

  it('a named-but-unresolved device fails even a child without a transistor closed (not vacuously feasible)', () => {
    // The regression this guards: without the unresolved-device branch, a child with no transistor
    // is vacuously feasible, so the parent reads feasible while its child's named device silently does
    // not exist. A transistor in the child would fail on the sizing regardless.
    const bare: FileSheet = { formatVersion: 3, title: 'k0' };
    const parent = around('k', bare, {}, { device: 'missing' });
    const res = runSheet(linesOfFile(parent), dev, () => undefined);
    expect(res.blocks![0].verdict?.verdict).toBe('undetermined');
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.warnings.some((w) => /no table of missing is loaded/.test(w.message))).toBe(true);
  });

  it('fails closed on a broken param override (no silent fallback to the child default)', () => {
    const child = oneTransistor(
      { L: 0.5e-6, id: 'I_bias', gm_id: 12, vds: 0.6 },
      {
        params: [{ name: 'I_bias', owner: 'spec', value: 20e-6 }],
        provides: ['M1.id'],
      },
    );
    const parent = around(
      'c',
      child,
      {
        params: [{ name: 'I_budget', owner: 'spec', value: 30e-6 }],
        equations: [{ name: 'echo', expr: 'c.M1.id' }],
      },
      { params: { I_bias: 'I_budgett' } }, // typo ⇒ unresolvable
    );
    const res = ran(parent, dev);
    expect(res.warnings.find((w) => w.location === 'block "c" param I_bias')?.message).toBe(
      'Block c is not calculated, because its parent sheet gives it no value for I_bias. The ' +
        'parent sheet does not define I_budgett. Define I_budgett in the parent sheet.',
    );
    expect(res.blocks![0].verdict?.verdict).toBe('undetermined'); // the wiring broke, so the child is not calculated
    expect(res.verdict?.verdict).toBe('undetermined');
    // the child's provides are withheld, so dependent parent math is `na`, not a stale number
    expect('c__M1__id' in res.values).toBe(false);
    expect('echo' in res.values).toBe(false);
  });
});

describe('pass-through columns reach the sheet scope', () => {
  // A column the importer does not recognize (`ueff`) is carried through as a quantity, and the
  // sheet format promises it is readable like any other — not rescaled, so at w0.
  const extra = withUeff();
  const sized = (over: Partial<FileSheet> = {}): FileSheet =>
    oneTransistor({ L: 0.5e-6, gm_id: 12, id: 20e-6, vds: 0.6 }, over);
  const atSizing = (res: SheetResult): number =>
    ueffAt({ l: 0.5e-6, vds: 0.6, vgs: m1Of(res).sizing!.vgs });
  const noted = (res: SheetResult, rule: string): string[] =>
    res.warnings.filter((w) => w.rule === rule).map((w) => w.message);

  it('a sized sheet reads the column in its own equations, at w0', () => {
    const res = ran(
      sized({
        equations: [
          { name: 'U', expr: 'M1.ueff' },
          { name: 'U_scaled', expr: 'M1.ueff*M1.W/M1.w0' },
        ],
        provides: ['M1.ueff'],
      }),
      extra,
    );
    expect(m1Of(res).sizing?.ok).toBe(true);
    expect(noted(res, 'sheet-undeclared')).toEqual([]);
    expect(res.values.U).toBeCloseTo(atSizing(res), 12);
    expect(res.values.U_scaled / res.values.U).toBeCloseTo(m1Of(res).sizing!.W / extra.meta.W!, 12);
    expect(res.verdict?.verdict).toBe('feasible');
    // The sizing says which of its numbers are read at w0, so a reader need not know the table.
    expect(m1Of(res).sizing?.passthrough).toEqual(['ueff']);
  });

  it('a child provides the column to its parent, which reads child.M1.ueff', () => {
    const parent = around('cs', sized({ provides: ['M1.ueff'] }), {
      equations: [{ name: 'U_twice', expr: '2*cs.M1.ueff' }],
      checks: [{ id: 'mobility', kind: 'critical', lhs: 'U_twice', op: '<=', rhs: 1 }],
    });
    const res = ran(parent, extra);
    expect(res.warnings.filter((w) => /ueff/.test(w.message))).toEqual([]);
    const [child] = res.blocks!;
    const { sizing } = m1Of(child);
    expect(sizing?.ok).toBe(true);
    expect(res.values.cs__M1__ueff / ueffAt({ l: 0.5e-6, vds: 0.6, vgs: sizing!.vgs })).toBeCloseTo(
      1,
      6,
    );
    expect(res.values.U_twice).toBe(2 * res.values.cs__M1__ueff);
    expect(res.checks[0].status).toBe('pass');
    expect(res.verdict?.verdict).toBe('feasible');
  });

  it('a child bound to a named device provides that device’s column', () => {
    // The parent has no table of its own: the column can only have come from the bound one.
    const parent = around('cs', sized({ provides: ['M1.ueff'] }), {}, { device: 'extra' });
    const res = runSheet(linesOfFile(parent), undefined, (id) =>
      id === 'extra' ? extra : undefined,
    );
    expect(m1Of(res.blocks![0]).sizing?.ok).toBe(true);
    expect(res.values.cs__M1__ueff).toBeCloseTo(
      ueffAt({ l: 0.5e-6, vds: 0.6, vgs: m1Of(res.blocks![0]).sizing!.vgs }),
      12,
    );
  });

  it('a column with the name of a constant is read as table.<name>, and the constant keeps its name', () => {
    // A param of the sheet and a column of a transistor can't share a name, because the column is read
    // through the transistor.
    const table = importOne(demoCsvWith({ k: () => 1, ueff: ueffAt, mob: () => 2 }));
    const res = ran(
      sized({
        params: [{ name: 'ueff', owner: 'spec', value: 3e-15 }],
        equations: [
          { name: 'kT', expr: 'k*T' },
          { name: 'U', expr: 'ueff' },
          { name: 'K_col', expr: 'M1.table.k' },
          { name: 'U_col', expr: 'M1.ueff' },
          { name: 'M', expr: 'M1.mob' },
        ],
      }),
      table,
    );
    expect(m1Of(res).sizing?.ok).toBe(true);
    expect(res.values.kT).toBeCloseTo(PHYS.k * PHYS.T, 30);
    expect(res.values.U).toBe(3e-15);
    expect(res.values.K_col).toBe(1);
    expect(res.values.U_col).toBeCloseTo(atSizing(res), 12);
    expect(res.values.M).toBe(2);
    expect(noted(res, 'sheet-undeclared')).toEqual([]);
    expect(noted(res, 'sheet-provide-coverage')).toEqual([]);
    expect(noted(res, 'sheet-passthrough')).toEqual([
      `transistor "M1": the table's "k" column is read as "M1.table.k": "k" is an expression constant, which keeps its meaning`,
    ]);
    // The sizing lists each column under the name that it is read by.
    expect([...(m1Of(res).sizing?.passthrough ?? [])].sort()).toEqual(['mob', 'table__k', 'ueff']);
    // An advisory note, not a failure: the sheet still means what it says.
    expect(res.verdict?.verdict).toBe('feasible');
  });

  describe('of the transistor of an older sheet', () => {
    const sizedDoc = (overrides: Partial<SheetDoc> = {}): SheetDoc =>
      olderForm(
        boundDoc({
          params: [
            { name: 'L', value: 0.5e-6 },
            { name: 'Ib', value: 20e-6 },
          ],
          givens: { L: 'L', gm_id: '12', id: 'Ib', vds: '0.6' },
          ...overrides,
        }),
      );

    it('a column never displaces a name the sheet already means something by: it is read as table__<name>', () => {
      // A column called `k` would otherwise replace Boltzmann's constant for every equation after
      // the sizing, and one called like a param would silently replace the param — on this table
      // and no other. Each stays readable under its affixed name, and the sheet is told which.
      const table = importOne(demoCsvWith({ k: () => 1, ueff: ueffAt, mob: () => 2 }));
      const res = runSheet(
        sizedDoc({
          params: [
            { name: 'L', value: 0.5e-6 },
            { name: 'Ib', value: 20e-6 },
            { name: 'ueff', value: 3e-15 },
          ],
          equations: [
            { name: 'kT', expr: 'k*T' },
            { name: 'U', expr: 'ueff' },
            { name: 'K_col', expr: 'table__k' },
            { name: 'U_col', expr: 'table__ueff' },
            { name: 'M', expr: 'mob' },
          ],
        }),
        table,
      );
      expect(res.sizing?.ok).toBe(true);
      expect(res.values.kT).toBeCloseTo(PHYS.k * PHYS.T, 30);
      expect(res.values.U).toBe(3e-15);
      expect(res.values.K_col).toBe(1);
      expect(res.values.U_col).toBeCloseTo(
        ueffAt({ l: 0.5e-6, vds: 0.6, vgs: res.sizing!.vgs }),
        12,
      );
      // A column whose name collides with nothing keeps it, and draws no note.
      expect(res.values.M).toBe(2);
      expect(noted(res, 'sheet-undeclared')).toEqual([]);
      // Validation does not take table__k for a block called `table` that is missing.
      expect(noted(res, 'sheet-provide-coverage')).toEqual([]);
      expect(noted(res, 'sheet-passthrough')).toEqual([
        `the table's "k" column is read as "table__k": "k" is an expression constant, which keeps its meaning`,
        `the table's "ueff" column is read as "table__ueff": the sheet already defines "ueff", which keeps its meaning`,
      ]);
      // The sizing lists each column under the name the sheet reads it by — the panel's
      // "at w0, not scaled" line shows these.
      expect([...(res.sizing?.passthrough ?? [])].sort()).toEqual([
        'mob',
        'table__k',
        'table__ueff',
      ]);
      // An advisory note, not a failure: the sheet still means what it says.
      expect(res.verdict?.verdict).toBe('feasible');
    });

    it("an equation's name is the sheet's too, and a column is left out only where its affixed name is taken as well", () => {
      // An equation is written after the sizing, so a column of its name would be read by the
      // expressions before it and replaced for the ones after: it is affixed like a param's.
      const table = importOne(demoCsvWith({ ueff: ueffAt, kappa: () => 5 }));
      const res = runSheet(
        sizedDoc({
          params: [
            { name: 'L', value: 0.5e-6 },
            { name: 'Ib', value: 20e-6 },
            { name: 'kappa', value: 1 },
            { name: 'table__kappa', value: 2 },
          ],
          equations: [
            { name: 'ueff', expr: '7' },
            { name: 'U_col', expr: 'table__ueff' },
          ],
        }),
        table,
      );
      expect(res.values.ueff).toBe(7);
      expect(res.values.U_col).toBeCloseTo(
        ueffAt({ l: 0.5e-6, vds: 0.6, vgs: res.sizing!.vgs }),
        12,
      );
      expect(res.values.kappa).toBe(1);
      expect(res.values.table__kappa).toBe(2);
      expect(noted(res, 'sheet-passthrough')).toEqual([
        `the table's "ueff" column is read as "table__ueff": the sheet already defines "ueff", which keeps its meaning`,
        `the table's "kappa" column is not read: the sheet already defines both "kappa" and ` +
          `"table__kappa" — rename the column in the export to read it`,
      ]);
      expect(res.sizing?.passthrough).toEqual(['table__ueff']);
    });

    it('a child provides its affixed column to its parent, which reads child__table__k', () => {
      const table = importOne(demoCsvWith({ k: () => 1 }));
      const parent = olderForm({
        title: 'parent',
        polarity: 'n',
        params: [],
        equations: [{ name: 'K', expr: 'cs__table__k' }],
        checks: [],
        blocks: [{ name: 'cs', doc: sizedDoc({ provides: ['table__k'] }) }],
      });
      const res = runSheet(parent, table);
      expect(res.values.K).toBe(1);
      expect(res.warnings.filter((w) => /table__k/.test(w.message)).map((w) => w.rule)).toEqual([
        'sheet-passthrough',
      ]);
    });

    it('refuses a block named table, whose provides would read like an affixed column', () => {
      const parent = olderForm(
        notACircuit({
          title: 'p',
          params: [],
          equations: [],
          checks: [],
          blocks: [{ name: 'table', doc: sizedDoc({ provides: ['gm'] }) }],
        }),
      );
      expect(validateSheet(parent).filter((w) => w.severity === 'error')).toEqual([
        expect.objectContaining({
          rule: 'sheet-block',
          location: 'table',
          message:
            'block name "table" is reserved: a table column whose own name the sheet already uses ' +
            'is read as "table__<column>", and a block of this name would provide names of the same form',
        }),
      ]);
      const renamed = { ...parent, blocks: [{ ...parent.blocks![0], name: 'tbl' }] };
      expect(validateSheet(renamed).filter((w) => w.severity === 'error')).toEqual([]);
    });
  });
});

describe('validateSheet — hand-tuned assumptions about a device operating point', () => {
  // A transistor whose stated vds comes from a param of the sheet.
  const withCheck = (lhs: string, vds = 'guess'): FileSheet =>
    oneTransistor(
      { L: 0.5e-6, id: 10e-6, gm_id: 10, vds },
      {
        params: [
          { name: 'guess', owner: 'choice', value: 0.7 },
          { name: 'V_node', owner: 'spec', value: 0.9 },
        ],
        checks: [{ id: 'check', kind: 'advisory', lhs, op: '<=', rhs: 0.05 }],
      },
    );
  const assumptionsOf = (d: Parameters<typeof validateSheet>[0]): string[] =>
    validateSheet(d)
      .filter((w) => w.rule === 'sheet-assumption')
      .map((w) => w.message);
  const assumptionFindings = (file: FileSheet): string[] => assumptionsOf(linesOfFile(file));

  it('flags a param that biases a block while a check asserts it equals that block’s own vgs', () => {
    const w = assumptionFindings(withCheck('abs(M1.vgs - guess)'));
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/"guess" biases block "M1" \(vds\)/);
    // The bias IS the assumption and it is tied to vgs, so this is the diode identity.
    expect(w[0]).toMatch(/diode-connected/);
  });

  it('does NOT flag a headroom advisory check that merely mentions both names', () => {
    // The discriminator: this asserts nothing about the two being equal. Before the abs(...)
    // requirement this shape produced a false finding on a third of the library.
    expect(assumptionFindings(withCheck('V_node - M1.vdsat'))).toEqual([]);
    // Nor does an abs() elsewhere in the same expression create a pairing.
    expect(assumptionFindings(withCheck('abs(M1.vdsat) - V_node + guess'))).toEqual([]);
  });

  it('calls a compound bias expression a node voltage, not a diode connection', () => {
    const w = assumptionFindings(withCheck('abs(M1.vgs - guess)', 'V_node - guess'));
    expect(w).toHaveLength(1);
    expect(w[0]).not.toMatch(/diode-connected/);
    expect(w[0]).toMatch(/node voltage/);
  });

  it('a scaled or offset bias is not a diode either — the identity must be the bare param', () => {
    // `2*guess` and `guess - 0.1` say the drop is NOT the vgs, and "declare the connection"
    // would change those designs. Counting free names (one) cannot see that; only the bare
    // identifier earns the diode advice.
    for (const bias of ['2*guess', 'guess - 0.1', 'guess*1.0']) {
      const w = assumptionFindings(withCheck('abs(M1.vgs - guess)', bias));
      expect(w).toHaveLength(1);
      expect(w[0]).not.toMatch(/diode-connected/);
    }
  });

  it('sees the call, not the letters: a space before the paren does not hide the pattern', () => {
    // The parser treats `abs (x)` and `abs(x)` identically, so a literal "abs(" scan let a
    // one-space reformat silently switch the lint off.
    expect(assumptionFindings(withCheck('abs (M1.vgs - guess)'))).toHaveLength(1);
    // …and a name merely ENDING in abs is not a call.
    expect(assumptionFindings(withCheck('fabs(M1.vgs - guess)'))).toEqual([]);
  });

  it('does not flag a declared bias paired with a symmetric headroom check', () => {
    // `abs(bias - dev__vdsat) <= margin` is the format docs' own recommended shape: a real
    // declared bias plus a margin check. Only a LEVEL the assumption could stand in for — vgs,
    // vth — closes the round trip; a saturation margin does not.
    expect(assumptionFindings(withCheck('abs(V_node - M1.vdsat)', 'V_node'))).toEqual([]);
  });

  it('is advisory — a sheet carrying the pattern still validates without errors', () => {
    expect(validated(withCheck('abs(M1.vgs - guess)')).some((w) => w.severity === 'error')).toBe(
      false,
    );
  });

  describe('with the class of a param', () => {
    // A child whose given vds comes from a parent param, and which provides its own vgs back.
    const classed = (lhs: string, biasExpr = 'guess'): SheetDoc =>
      olderForm({
        title: 'p',
        polarity: 'n',
        params: [
          { name: 'guess', value: 0.7 },
          { name: 'V_node', value: 0.9 },
        ],
        equations: [],
        checks: [{ id: 'check', kind: 'advisory', lhs, op: '<=', rhs: '0.05' }],
        blocks: [
          {
            name: 'k',
            doc: {
              title: 'c',
              polarity: 'n',
              params: [
                { name: 'L', value: 0.5e-6 },
                { name: 'id', value: 10e-6 },
                { name: 'gm_id', value: 10 },
                { name: 'vd', value: 0.7 },
              ],
              givens: { L: 'L', id: 'id', gm_id: 'gm_id', vds: 'vd' },
              equations: [],
              checks: [],
              provides: ['vgs', 'vdsat'],
            },
            params: { vd: biasExpr },
          },
        ],
      });
    it('an estimate already classed "assumed" raises no assumption finding', () => {
      // The author has said in the sheet's own words that this level is typed rather than solved,
      // and the check tying it back is how that assumption is checked — so there is no advice left
      // to give. The run lists the param among its assumptions instead; no finding repeats it.
      // A compound bias (a node written as a difference), so this is not the diode case below.
      const doc = classed('abs(k__vgs - guess)', 'V_node - guess');
      doc.params[0] = { ...doc.params[0], class: 'assumed' };
      expect(validateSheet(doc).filter((x) => x.symbol === 'guess')).toEqual([]);
      // `guess` reaches k's drain through the override, so it is one of the run's assumptions.
      expect(runSheet(doc, devBias).assumptions).toEqual(['guess']);
    });

    it('a diode-connected estimate keeps its advice even when classed "assumed"', () => {
      // The class says the value is typed; the diode advice says it need not exist at all — the
      // connection can be declared and the table read on its diagonal. That fix outranks the label.
      const doc = classed('abs(k__vgs - guess)');
      doc.params[0] = { ...doc.params[0], class: 'assumed' };
      const w = assumptionsOf(doc);
      expect(w).toHaveLength(1);
      expect(w[0]).toMatch(/diode-connected/);
    });

    it('the diode advice on an "assumed" estimate does not depend on which check comes first', () => {
      // The first check sums three names in one abs — a loop of drops, not the diode identity — so on
      // an assumed param it earns nothing. The second compares exactly the bare drain bias and the
      // block's own vgs: the diode identity, whose advice the class does not suppress. One warning,
      // naming the second check.
      const doc = classed('abs(k__vgs - guess - V_node)');
      doc.checks.push({
        id: 'diode-check',
        kind: 'advisory',
        lhs: 'abs(k__vgs - guess)',
        op: '<=',
        rhs: '0.05',
      });
      doc.params[0] = { ...doc.params[0], class: 'assumed' };
      const w = assumptionsOf(doc);
      expect(w).toHaveLength(1);
      expect(w[0]).toMatch(/check "diode-check"/);
      expect(w[0]).toMatch(/diode-connected/);
    });

    it('an estimate classed "independent" keeps the assumption advice — the class contradicts it', () => {
      const doc = classed('abs(k__vgs - guess)', 'V_node - guess');
      doc.params[0] = { ...doc.params[0], class: 'independent' };
      expect(assumptionsOf(doc)).toHaveLength(1);
    });
  });
});

describe('validateSheet — composition', () => {
  /** A transistor that provides the named results to the sheet around it. */
  const providing = (...names: string[]): FileSheet => stage({ provides: names });

  it('flags a separator in a block name, a duplicate name, and a stray override', () => {
    const file: FileSheet = {
      formatVersion: 3,
      title: 't',
      sheets: [
        {
          name: 'c',
          sheet: { formatVersion: 3, title: 'c', params: [{ name: 'L', owner: 'spec', value: 1 }] },
        },
      ],
      blocks: [
        { name: 'a__b', ref: 'c' },
        { name: 'x', ref: 'c', params: { nope: 1 } },
        { name: 'x', ref: 'c' },
      ],
    };
    const { lines, findings } = readSheet(file);
    expect(findings.map((f) => f.message)).toEqual([
      "a__b can't be a name, because __ is not allowed in one. Write a_b, for example.",
      'Entry 2 of blocks and entry 3 of blocks both have the name x. Rename one.',
    ]);
    expect(validateSheet(lines!).some((x) => x.rule === 'sheet-block-param')).toBe(true);
  });

  it('distinguishes an undeclared child scalar from a name whose block does not exist', () => {
    const file = around('kid', providing('M1.gm'), {
      equations: [
        { name: 'a', expr: 'kid.M1.gm' }, // provided — fine
        { name: 'b', expr: 'kid.M1.gds' }, // the block exists but does not provide it
        { name: 'c', expr: 'kdi.M1.gm' }, // no such block: a transposed block name
      ],
    });
    const w = validated(file).filter((x) => x.rule === 'sheet-provide-coverage');
    expect(w.map((x) => x.symbol)).toEqual(['kid__M1__gds', 'kdi__M1__gm']);
    expect(w.map((x) => x.message)).toEqual([
      'b reads kid__M1__gds, and block kid does not provide M1__gds. ' +
        'Add M1__gds to the values that kid provides, or change b.',
      'c reads kdi__M1__gm, and the sheet has no block named kdi. ' +
        'Correct the name of the block, or change c.',
    ]);
  });

  it('says so when a sheet with no transistor claims to expose a name that does not exist', () => {
    const file = around('kid', providing('M1.gds'), {
      params: [{ name: 'L', owner: 'spec', value: 1e-6 }],
      equations: [{ name: 'Rout', expr: '1/kid.M1.gds' }],
      // L and Rout are declared right here and T comes from the table metadata; R_out is a typo for the
      // equation and exposes nothing.
      provides: ['Rout', 'L', 'T', 'R_out'],
    });
    const w = validated(file).filter((x) => x.rule === 'sheet-provide-coverage');
    expect(w.map((x) => x.location)).toEqual(['R_out']);
    expect(w[0].message).toMatch(/nothing of that name exists to expose/);
  });

  it('lets a sheet that sizes a device name any table quantity it exposes', () => {
    // Sizing publishes the whole table at the operating point, and a table may carry columns
    // no static list knows about — so a sizing sheet's provides are taken at their word. The
    // upward half of the check still catches a parent reading a name the child never provides.
    const file = providing('M1.gds', 'M1.W', 'M1.some_foundry_column');
    expect(validated(file).filter((x) => x.rule === 'sheet-provide-coverage')).toEqual([]);
  });

  it('follows a grandchild re-export through both separators', () => {
    const file = around('m', around('g', providing('M1.id'), { provides: ['g.M1.id'] }), {
      equations: [
        { name: 'a', expr: 'm.g.M1.id' }, // re-exported all the way up — resolves
        { name: 'b', expr: 'm.g.M1.gm' }, // the grandchild provides id only
      ],
    });
    const w = validated(file).filter((x) => x.rule === 'sheet-provide-coverage');
    expect(w.map((x) => x.symbol)).toEqual(['m__g__M1__gm']);
  });

  it('recurses into a child and attributes its structural error to the block', () => {
    const child: FileSheet = {
      formatVersion: 3,
      title: 'c',
      params: [{ name: 'p', owner: 'spec', value: Number.NaN }], // non-finite param ⇒ child error
      equations: [{ name: 'q', expr: '2*p' }],
    };
    const w = validateSheet(readSheet(around('kid', child)).lines!);
    expect(w.some((x) => x.rule === 'sheet-param' && x.message.includes('block "kid":'))).toBe(
      true,
    );
  });

  describe('of names that a sheet file refuses, and of a block by reference', () => {
    it('warns when a parent param/equation name collides with a child-provided scalar', () => {
      const child: SheetDoc = {
        title: 'c',
        polarity: 'n',
        params: [{ name: 'L', value: 1e-6 }],
        equations: [],
        checks: [],
        provides: ['av0'],
      };
      const doc = olderForm({
        title: 't',
        polarity: 'n',
        params: [{ name: 'cs__av0', value: 1 }], // collides with the injected cs__av0
        equations: [{ name: 'cs__id', expr: '1' }], // child provides only av0, so this does NOT collide
        checks: [],
        blocks: [{ name: 'cs', doc: child }],
      });
      const w = validateSheet(doc);
      expect(w.some((x) => x.rule === 'sheet-collision' && /cs__av0/.test(x.message))).toBe(true);
      expect(w.some((x) => x.rule === 'sheet-collision' && /cs__id/.test(x.message))).toBe(false);
    });

    it("does not ask for a value that the block provides, such as a constant's name", () => {
      // The name k is the Boltzmann constant, so the block has no value of its own to give for it.
      const doc = olderForm({
        title: 't',
        polarity: 'n',
        params: [],
        equations: [{ name: 'a', expr: 'kid__k' }],
        checks: [],
        blocks: [{ name: 'kid', doc: olderForm(boundDoc({ provides: ['gm', 'k'] })) }],
      });
      expect(validateSheet(doc).filter((x) => x.rule === 'sheet-provide-coverage')).toEqual([]);
    });

    it('says nothing about names under a ref-only block, whose provides arrive at resolution', () => {
      const doc = olderForm({
        title: 't',
        polarity: 'n',
        params: [],
        equations: [{ name: 'a', expr: 'later__gm + later__whatever' }],
        checks: [],
        blocks: [{ name: 'later', ref: 'stages/cs-amp-resistive-load' }],
      });
      expect(validateSheet(doc).filter((x) => x.rule === 'sheet-provide-coverage')).toEqual([]);
    });
  });
});

describe('table temperature in the sheet scope', () => {
  const file: FileSheet = {
    formatVersion: 3,
    title: 't',
    equations: [{ name: 'tk', expr: 'T' }],
  };

  it('seeds T from the table so temperature-aware author math tracks the data', () => {
    const hot = { ...dev, meta: { ...dev.meta, temp: 125 } };
    expect(evaluated(file, hot).values.tk).toBeCloseTo(398.15, 12);
  });

  it('falls back to the 27 °C engine default without a table (or at default temp)', () => {
    expect(evaluated(file).values.tk).toBeCloseTo(300.15, 12);
    expect(evaluated(file, dev).values.tk).toBeCloseTo(300.15, 12);
  });

  it('a same-named author param deliberately wins over the seeded constant', () => {
    const own: FileSheet = { ...file, params: [{ name: 'T', owner: 'spec', value: 42 }] };
    const hot = { ...dev, meta: { ...dev.meta, temp: 125 } };
    expect(evaluated(own, hot).values.tk).toBe(42);
  });
});

describe('fail-closed hardening', () => {
  it('a non-finite tolPct reads na (never pass) and the validator names it', () => {
    const doc = olderForm({
      title: 't',
      polarity: 'n',
      params: [
        { name: 'a', value: 1000 },
        { name: 'b', value: 1 },
      ],
      equations: [],
      checks: [{ id: 'eq', kind: 'spec', lhs: 'a', op: '==', rhs: 'b', tolPct: NaN }],
    });
    const res = evaluateSheet(doc);
    expect(res.checks[0].status).toBe('na');
    expect(res.verdict?.verdict).toBe('undetermined');
    const pre = validateSheet(doc);
    expect(pre.some((w) => w.rule === 'sheet-tol' && w.severity === 'error')).toBe(true);
  });

  it('snaps a floating-point-noise margin to zero: a spec parked on its boundary reads amber deterministically', () => {
    // 0.1 + 0.2 overshoots 0.3 by ~5.5e-17 in doubles; without the snap this check's
    // verdict is a coin flip on the rounding direction of the two sides.
    const doc: FileSheet = {
      formatVersion: 3,
      title: 't',
      params: [{ name: 'x', owner: 'spec', value: 0.3 }],
      equations: [{ name: 'y', expr: '0.1 + 0.2' }],
      checks: [{ id: 'parked', kind: 'critical', lhs: 'x', op: '>=', rhs: 'y' }],
    };
    const res = evaluated(doc);
    expect(res.checks[0].margin).toBe(0);
    expect(res.checks[0].status).toBe('amber');
    expect(res.verdict?.verdict).toBe('feasible');
  });

  it('an equation that computes non-finite from resolved inputs is an error, unless only an advisory requirement reads it', () => {
    const doc = (checks: FileSheet['checks']): FileSheet => ({
      formatVersion: 3,
      title: 't',
      params: [{ name: 'x', owner: 'spec', value: -1 }],
      equations: [{ name: 'bad', expr: 'sqrt(x)' }],
      checks,
    });
    const read = (d: FileSheet) => {
      const res = evaluated(d);
      const w = res.warnings.find((q) => q.rule === 'sheet-nonfinite');
      return [w?.severity, res.verdict?.verdict];
    };
    const g = { id: 'g', lhs: 'bad', op: '>=', rhs: '0' } as const;
    expect(read(doc([]))).toEqual(['error', 'undetermined']);
    expect(read(doc([{ ...g, kind: 'critical' }]))).toEqual(['error', 'undetermined']);
    expect(read(doc([{ ...g, kind: 'advisory' }]))).toEqual(['warning', 'feasible']);
    // One critical requirement that reads it is enough to make it decide.
    expect(
      read(
        doc([
          { ...g, kind: 'advisory' },
          { ...g, id: 'h', kind: 'critical' },
        ]),
      ),
    ).toEqual(['error', 'undetermined']);
    // So is any other expression that reads it, the drain voltage of a simplification among them.
    // A component that only has its name does not read it.
    const advised = doc([{ ...g, kind: 'advisory' }]);
    const vds = { name: 'no-channel-length-modulation', vds: 'bad' } as const;
    expect(read({ ...advised, simplifications: [vds] })).toEqual(['error', 'undetermined']);
    const named = { kind: 'R', name: 'bad', value: 1, between: ['a', 'gnd'] } as FileElement;
    expect(read({ ...advised, ports: ['a'], imposed: { a: 1 }, elements: [named] })).toEqual([
      'warning',
      'feasible',
    ]);
  });

  it('an unphysical given (negative gm) fails closed instead of sizing a negative width', () => {
    const doc = stage({}, { gm: '0 - 1e-3' });
    const res = evaluated(doc, dev);
    expect(m1Of(res).sizing?.ok).toBe(false);
    expect(res.values.M1__W).toBeUndefined();
    expect(res.verdict?.verdict).toBe('undetermined');
  });

  it('sweeping a param whose stored default is non-finite does not poison the sweep', () => {
    const doc = olderForm({
      title: 't',
      polarity: 'n',
      params: [{ name: 'k', value: NaN, min: 1, max: 2 }],
      equations: [],
      checks: [{ id: 'r', kind: 'spec', lhs: 'k', op: '>=', rhs: '0.5' }],
    });
    const sw = sweepSheet(doc, 'k', undefined, 3);
    expect(sw.x).toHaveLength(3);
    expect(sw.verdicts).toEqual(Array(3).fill('feasible'));
  });
});

describe('bias declared in the givens (vds/vsb)', () => {
  // A demo table with a live vds axis — sizing must collapse it to a point first.
  const dev3 = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.3 } });

  it('a declared vds slices the table at that point and is reported', () => {
    const doc = stated({ vds: '0.6' });
    const res = evaluated(doc, dev3);
    expect(m1Of(res).sizing?.ok).toBe(true);
    expect(m1Of(res).sizing?.bias).toEqual({ vds: 0.6, vsb: 0 });
    // equals sizing on a hand-sliced table
    const ref = sizeBound(fixTable(dev3, { vds: 0.6 }));
    expect(m1Of(res).sizing?.W).toBeCloseTo(ref.W, 12);
    expect(res.values.M1__gds).toBeCloseTo(ref.quantities.gds, 15);
  });

  it('the declaration accepts an expression over params', () => {
    const doc = stated(
      { vds: 'vds_op' },
      { params: [...stage().params!, { name: 'vds_op', owner: 'spec', value: 0.6 }] },
    );
    const res = evaluated(doc, dev3);
    expect(m1Of(res).sizing?.ok).toBe(true);
    expect(m1Of(res).sizing?.bias).toEqual({ vds: 0.6, vsb: 0 });
  });

  it('an undeclared vds leaves the transistor without numbers, and the sheet says what to set', () => {
    const res = evaluated(stated(byCurrent), dev3); // no drain voltage stated
    expect(m1Of(res).sizing).toBeUndefined();
    expect(res.warnings.map((w) => w.message)).toEqual([LEFT_TO_SET]);
    expect(res.verdict?.verdict).toBe('undetermined');
  });

  it('an undeclared body bias (vsb) defaults to 0 — the body-grounded case sizes cleanly', () => {
    // A table with BOTH a vds and a vsb axis; declare only vds and let vsb default.
    const dev4 = generateDemoDevice({
      vds: { min: 0, max: 1.2, step: 0.3 },
      vsb: { min: 0, max: 0.6, step: 0.2 },
    });
    const doc = stated({ vds: '0.6' });
    const res = evaluated(doc, dev4);
    expect(m1Of(res).sizing?.ok).toBe(true);
    expect(m1Of(res).sizing?.bias).toEqual({ vds: 0.6, vsb: 0 });
    expect(m1Of(res).sizing?.needs).toBeUndefined();
  });

  it('records the undeclared body bias as assumed whatever the table holds of it', () => {
    // The same default — the source at the body — on a table that sweeps vsb, one taken at a
    // single vsb = 0, and one with no vsb column: the same assumption, recorded the same way on
    // each, at the point the device was read, and the same numbers.
    const doc = stated({ vds: '0.6' });
    const swept = generateDemoDevice({
      vds: { min: 0, max: 1.2, step: 0.3 },
      vsb: { min: 0, max: 0.6, step: 0.2 },
    });
    const single = generateDemoDevice({
      vds: { min: 0, max: 1.2, step: 0.3 },
      vsb: { min: 0, max: 0, step: 0.2 },
    });
    const runs = [swept, single, dev3].map((t) => evaluated(doc, t));
    for (const r of runs) {
      expect(m1Of(r).sizing?.ok).toBe(true);
      expect(m1Of(r).sizing?.bias).toEqual({ vds: 0.6, vsb: 0 });
      expect(m1Of(r).sizing?.assumed).toEqual(['vsb']);
    }
    expect(m1Of(runs[1]).sizing?.W).toBe(m1Of(runs[2]).sizing?.W);
    expect(m1Of(runs[0]).sizing?.W).toBeCloseTo(m1Of(runs[2]).sizing!.W, 12);
    // A declared body bias is not assumed, on any of them.
    const declared = stated({ vds: '0.6', vsb: '0' });
    for (const t of [swept, single, dev3])
      expect(m1Of(evaluated(declared, t)).sizing?.assumed).toBeUndefined();
  });

  it('an undeclared vsb fails closed (not a silent clamp) when the table never characterizes 0', () => {
    // A back-biased-only table: the vsb sweep starts above 0, so "body-grounded" is unavailable.
    const dev4 = generateDemoDevice({
      vds: { min: 0, max: 1.2, step: 0.3 },
      vsb: { min: 0.2, max: 0.6, step: 0.2 },
    });
    const doc = stated({ vds: '0.6' });
    const res = evaluated(doc, dev4);
    expect(m1Of(res).sizing?.ok).toBe(false);
    expect(m1Of(res).sizing?.needs).toEqual(['vsb']);
    expect(m1Of(res).sizing?.error).toMatch(
      /The table holds source-body voltages from 0\.2\u00a0V to 0\.6\u00a0V\. Give vsb a value that the table holds\.$/,
    );
    expect(res.verdict?.verdict).toBe('undetermined');
  });

  it('a declaration the table cannot honor (no vds sweep) refuses the device, with the reason', () => {
    const doc = stated({ vds: '0.6' });
    const res = evaluated(doc, generateDemoDevice()); // sweeps only l and vgs: no vds axis
    // Not sized on the table as it stands: that would answer for whatever drain voltage the
    // table happened to be taken at, under a report that says 0.6 V.
    expect(m1Of(res).sizing?.ok).toBe(false);
    expect(m1Of(res).sizing?.bias).toBeUndefined();
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(m1Of(res).sizing?.error).toMatch(/The table has no column for the drain-source voltage/);
    expect(m1Of(res).sizing?.error).toMatch(
      /The sheet asks for a drain-source voltage of 0\.6\u00a0V/,
    );
    // A failed sizing like any other: one error on the givens, carrying the same words.
    expect(res.warnings.filter((w) => w.severity === 'error')).toEqual([
      {
        rule: 'sheet-givens',
        severity: 'error',
        message: ofM1(res),
        location: 'M1.givens',
      },
    ]);
    // And nothing is read off the table as it is any more.
    expect(res.warnings.some((w) => /as-is/.test(w.message))).toBe(false);
  });

  it('a device where gm/ID has several gate voltages is sized, and the sheet says so', () => {
    const doc = oneTransistor({ L: 1.8e-7, id: 1e-5, gm_id: 20, vds: 0.6 });
    const res = evaluated(doc, foldedDemo(0.3, { vds: { min: 0, max: 1.2, step: 0.3 } }));
    expect(m1Of(res).sizing?.ok).toBe(true);
    expect(res.warnings).toEqual([
      {
        rule: 'sheet-givens',
        severity: 'warning',
        message: expect.stringMatching(/gives gm\/ID = 20\u00a01\/V at 3 gate voltages/),
        location: 'M1.givens',
      },
    ]);
    expect(evaluated(doc, dev).warnings).toEqual([]);
  });

  it('an out-of-hull declaration is a read beyond the table: the device is not sized', () => {
    const doc = stated({ vds: '5' });
    const res = evaluated(doc, dev3);
    expect(m1Of(res).sizing?.ok).toBe(false);
    const vds = dev3.grid.axes.find((a) => a.name === 'vds')!.values;
    expect(m1Of(res).sizing?.outside).toEqual([
      { device: 'givens', quantity: 'vds', asked: 5, held: [vds[0], vds[vds.length - 1]] },
    ]);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.warnings.filter((w) => w.severity === 'error').map((w) => w.message)).toEqual([
      ofM1(res)
        ?.replace('Load a table', 'Change M1.vds, or load a table')
        .replace('the device of this sheet', 'transistor M1'),
    ]);
    expect(m1Of(res).sizing?.error).toMatch(
      /^The device of this sheet asks for a drain-source voltage of 5\u00a0V\. The table holds drain-source voltages from 0\u00a0V to 1\.2\u00a0V\./,
    );
  });

  it('a child fails closed on its own undeclared bias — the parent never lends it one', () => {
    const res = evaluated(around('cs', stated(byCurrent, { provides: ['M1.id'] })), dev3);
    expect(res.blocks?.[0].verdict?.verdict).toBe('undetermined');
    expect(m1Of(res.blocks![0]).sizing).toBeUndefined();
    expect(res.verdict?.verdict).toBe('undetermined');
    // The one error is the child's, under its block's name.
    expect(res.warnings.filter((w) => w.severity === 'error').map((w) => w.message)).toEqual([
      LEFT_TO_SET.replace('M1', 'cs.M1'),
    ]);
  });

  it('a child that declares its own vds sizes cleanly through composition', () => {
    const res = evaluated(around('cs', stated({ vds: 0.6 }, { provides: ['M1.id'] })), dev3);
    expect(res.blocks?.[0].verdict?.verdict).toBe('compliant');
    expect(m1Of(res.blocks![0]).sizing?.bias).toEqual({ vds: 0.6, vsb: 0 });
    expect(res.values.cs__M1__id).toBeGreaterThan(0);
  });
});

describe('a device is sized only on a table that carries what its givens use', () => {
  // The rule, branch by branch. For each of vds, vsb and L that the givens state:
  //  - the table SWEEPS the axis: read where the given says, as before;
  //  - the table has the axis with ONE value: that is where it was taken, and the device is
  //    sized there when the given states that value and refused when it states another;
  //  - the table has NO such axis: a missing vsb column is a body-grounded characterization
  //    (vsb = 0), a missing vds column says nothing at all.
  // A refusal is a failed sizing — an error on the givens and a report that is not ok — never
  // numbers with a warning beside them.
  //
  // The drain voltage is always stated, as `vds` or as a diode connection: a device whose givens
  // state neither is not calculated on any of those tables, and the sheet asks for its drain voltage.
  const errorsOf = (res: SheetResult): string[] =>
    res.warnings.filter((w) => w.severity === 'error').map((w) => w.message);
  /** Refused: not sized, fails closed, and the one error is the sizing's own reason. */
  const expectRefused = (res: SheetResult, ...says: RegExp[]): void => {
    expect(m1Of(res).sizing?.ok).toBe(false);
    expect(Number.isNaN(m1Of(res).sizing?.W)).toBe(true);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(errorsOf(res)).toEqual([ofM1(res)]);
    for (const re of says) expect(m1Of(res).sizing?.error).toMatch(re);
  };
  /** Sized with nothing said about it — no warning, no error, no note. */
  const expectSilent = (res: SheetResult): void => {
    expect(m1Of(res).sizing?.ok, m1Of(res).sizing?.error).toBe(true);
    expect(res.warnings).toEqual([]);
  };

  // One table per shape. A sweep written with min = max generates an axis with a single node —
  // the shape a file holding one drain voltage (or one body bias) on every row imports to. The
  // tables that are about the body bias sweep the drain voltage, so a device can state one.
  const VDS = { min: 0, max: 1.2, step: 0.3 };
  const noVds = generateDemoDevice();
  const vdsSwept = generateDemoDevice({ vds: VDS });
  const vdsOnce = generateDemoDevice({ vds: { min: 0.6, max: 0.6, step: 0.1 } });
  const vsbOnce = generateDemoDevice({ vds: VDS, vsb: { min: 0.3, max: 0.3, step: 0.1 } });
  const vsbZero = generateDemoDevice({ vds: VDS, vsb: { min: 0, max: 0, step: 0.1 } });
  const bothSwept = generateDemoDevice({ vds: VDS, vsb: { min: 0, max: 0.6, step: 0.3 } });

  it('the fixtures have the shapes the cases below name', () => {
    const axes = (t: DeviceTable): string =>
      t.grid.axes.map((a) => `${a.name}×${a.values.length}`).join(' ');
    expect(axes(noVds)).toBe('l×4 vgs×121');
    expect(axes(vdsOnce)).toBe('l×4 vds×1 vgs×121');
    expect(axes(vsbOnce)).toBe('l×4 vds×5 vsb×1 vgs×121');
    expect(axes(vsbZero)).toBe('l×4 vds×5 vsb×1 vgs×121');
    expect(axes(vdsSwept)).toBe('l×4 vds×5 vgs×121');
    expect(axes(bothSwept)).toBe('l×4 vds×5 vsb×3 vgs×121');
  });

  describe('a drain voltage the givens do not state', () => {
    // Neither a `vds` nor a diode connection. What the table holds makes no difference: a sweep
    // cannot be collapsed without a value, and a table taken at one drain voltage, or with no
    // vds column, would answer from a point nobody wrote down.
    it('leaves the transistor without numbers on every table, in the same words', () => {
      for (const extra of [{}, { vsb: 0 }, { diode: false }, { vsb: 0.3 }])
        for (const table of [vdsSwept, vdsOnce, noVds]) {
          const res = evaluated(stated({ ...byCurrent, ...extra }), table);
          expect(m1Of(res).sizing).toBeUndefined();
          expect('M1__W' in res.values).toBe(false);
          expect(errorsOf(res)).toEqual([LEFT_TO_SET]);
          expect(res.verdict?.verdict).toBe('undetermined');
        }
    });

    it('is stated by a vds or by a diode connection, and the device then sizes', () => {
      expectSilent(evaluated(stated({ vds: '0.6' }), vdsSwept));
      const diode = evaluated(stated({ diode: true }), vdsSwept);
      expect(m1Of(diode).sizing?.ok, m1Of(diode).sizing?.error).toBe(true);
      expect(m1Of(diode).sizing?.needs).toBeUndefined();
    });

    describe('in an older sheet, where the report of the transistor asks for it', () => {
      const expectRefused = (res: SheetResult, says: RegExp): void => {
        expect(res.sizing?.ok).toBe(false);
        expect(res.verdict?.verdict).toBe('undetermined');
        expect(errorsOf(res)).toEqual([res.sizing?.error]);
        expect(res.sizing?.error).toMatch(says);
      };
      for (const [shape, table] of [
        ['sweeps vds', vdsSwept],
        ['was taken at one drain voltage', vdsOnce],
        ['has no vds column', noVds],
      ] as const) {
        it(`is not sized on a table that ${shape}, and the report asks for vds`, () => {
          const res = evaluateSheet(given({}), table);
          expectRefused(res, /The sheet states no drain-source voltage/);
          // What to state, both ways of stating it.
          expect(res.sizing?.error).toMatch(/Give vds, or mark the device as diode-connected\.$/);
          expect('W' in res.values).toBe(false);
          // Asked for, so the fix can be offered in place — and not a refusal of the table, which
          // is a verdict only a stated drain voltage can earn.
          expect(res.sizing?.needs).toEqual(['vds']);
          expect(res.sizing?.unswept).toBeUndefined();
        });
      }

      it('says the same on every table, in the words validation uses', () => {
        const said = [vdsSwept, vdsOnce, noVds].map(
          (t) => evaluateSheet(given({}), t).sizing?.error,
        );
        expect(new Set(said).size).toBe(1);
        expect(validateSheet(given({})).map((w) => w.message)).toEqual([said[0]]);
      });

      it('is still unstated beside a body bias, or a diode connection switched off', () => {
        for (const extra of [{ vsb: '0' }, { diode: false }]) {
          const res = evaluateSheet(given(extra), vdsSwept);
          expectRefused(res, /The sheet states no drain-source voltage/);
          expect(res.sizing?.needs).toEqual(['vds']);
        }
      });

      it('keeps an axis that still needs declaring on offer beside a refusal', () => {
        // These givens leave the drain voltage out, and ask for a body bias the table has no sweep
        // for. No declaration would make the table answer, so the refusal is the error; the axis to
        // declare still rides along for the in-place fixer — whatever the table holds on it.
        for (const table of [vdsSwept, vdsOnce, noVds]) {
          const res = evaluateSheet(given({ vsb: '0.3' }), table);
          expectRefused(res, /The sheet asks for a source-body voltage of 0\.3\u00a0V/);
          expect(res.sizing?.unswept).toEqual(['vsb']);
          expect(res.sizing?.needs).toEqual(['vds']);
        }
      });
    });
  });

  describe('an axis the table sweeps', () => {
    it('is read where the given says, exactly as before', () => {
      const res = evaluated(stated({ vds: '0.6', vsb: '0.3' }), bothSwept);
      expectSilent(res);
      expect(m1Of(res).sizing?.bias).toEqual({ vds: 0.6, vsb: 0.3 });
      // The same numbers as the table sliced by hand at that point.
      const ref = sizeBound(fixTable(bothSwept, { vds: 0.6, vsb: 0.3 }));
      expect(m1Of(res).sizing?.W).toBe(ref.W);
      expect(m1Of(res).sizing?.vgs).toBe(ref.vgs);
    });

    it('does not size a device at a value past the swept range: one record, one error', () => {
      const res = evaluated(stated({ vds: '0.6', vsb: '0.9' }), bothSwept);
      expect(m1Of(res).sizing?.ok).toBe(false);
      expect(m1Of(res).sizing?.bias).toBeUndefined();
      expect(m1Of(res).sizing?.outside).toEqual([
        { device: 'givens', quantity: 'vsb', asked: 0.9, held: [0, 0.6] },
      ]);
      expect(errorsOf(res)).toEqual([
        ofM1(res)
          ?.replace('Load a table', 'Change M1.vsb, or load a table')
          .replace('the device of this sheet', 'transistor M1'),
      ]);
      expect(m1Of(res).sizing?.error).toMatch(
        /asks for a source-body voltage of 0\.9\u00a0V\. The table holds source-body voltages from 0\u00a0V to 0\.6\u00a0V\./,
      );
    });
  });

  describe('an axis the table has with a single value', () => {
    it('sizes a device given that value, silently, on the table as it stands', () => {
      const res = evaluated(stated({ vds: '0.6' }), vdsOnce);
      expectSilent(res);
      // Nothing was sliced: the given drain voltage is the one the table holds. The body bias the
      // givens leave out is reported at the point the table was read (it has no vsb column), as
      // assumed; and the answer is the one the sizer gives on that same table, read as it stands.
      expect(m1Of(res).sizing?.bias).toEqual({ vsb: 0 });
      expect(m1Of(res).sizing?.assumed).toEqual(['vsb']);
      const ref = sizeBound(vdsOnce);
      expect(m1Of(res).sizing?.W).toBe(ref.W);
      expect(m1Of(res).sizing?.vgs).toBe(ref.vgs);

      // The same on the body-bias axis: only the swept drain voltage is sliced.
      const body = evaluated(stated({ vds: '0.6', vsb: '0.3' }), vsbOnce);
      expectSilent(body);
      expect(m1Of(body).sizing?.bias).toEqual({ vds: 0.6 });
    });

    it('takes float rounding for the value it was aiming at', () => {
      // 0.4 + 0.2 is one ULP above 0.6, and 0.1 + 0.2 one above 0.3.
      expect(0.4 + 0.2).not.toBe(0.6);
      expectSilent(evaluated(stated({ vds: '0.4 + 0.2' }), vdsOnce));
      expectSilent(evaluated(stated({ vds: '0.6', vsb: '0.1 + 0.2' }), vsbOnce));
    });

    it('refuses a device given any other value', () => {
      expectRefused(
        evaluated(stated({ vds: '0.9' }), vdsOnce),
        /The sheet asks for a drain-source voltage of 0\.9\u00a0V/,
        /The table holds only one drain-source voltage, 0\.6\u00a0V\./,
      );
      // A source tied to its body is no better off on a table taken with the body biased.
      expectRefused(
        evaluated(stated({ vds: '0.6', vsb: '0' }), vsbOnce),
        /The sheet asks for a source-body voltage of 0\u00a0V/,
        /The table holds only one source-body voltage, 0\.3\u00a0V\./,
      );
      // Close is not equal: a millivolt away is a different operating point, and so is ten
      // nanovolts — the allowance is float rounding, nothing wider.
      expectRefused(
        evaluated(stated({ vds: '0.601' }), vdsOnce),
        /The sheet asks for a drain-source voltage of 0\.601\u00a0V/,
      );
      expectRefused(
        evaluated(stated({ vds: '0.6 + 1e-8' }), vdsOnce),
        /only one drain-source voltage, 0\.6\u00a0V\. The sheet asks for a drain-source voltage 10\u00a0nV above it\. State the drain-source voltage that the table holds, 0\.6\u00a0V\./,
      );
    });

    it('quotes the value the author wrote, not the float it rounded to', () => {
      expect(String(0.1 + 0.2)).toBe('0.30000000000000004');
      const res = evaluated(stated({ vds: '0.1 + 0.2' }), vdsOnce);
      expectRefused(
        res,
        /The sheet asks for a drain-source voltage of 0\.3\u00a0V/,
        /Load a table that holds a drain-source voltage of 0\.3\u00a0V\.$/,
      );
    });

    it('holds a signed axis to its signed value', () => {
      // A PMOS export keeps its swept axes signed: taken at vds = -0.6, it answers for -0.6.
      const pmos = signedMirrorDemo(vdsOnce);
      expect([...pmos.grid.axes.find((a) => a.name === 'vds')!.values]).toEqual([-0.6]);
      expectSilent(evaluated(stated({ vds: '-0.6' }), pmos));
      expectSilent(evaluated(stated({ vds: '-(0.4 + 0.2)' }), pmos));
      expectRefused(
        evaluated(stated({ vds: '0.6' }), pmos),
        /The sheet asks for a drain-source voltage of 0\.6\u00a0V/,
        /The table holds only one drain-source voltage, −0\.6\u00a0V\./,
      );
    });

    it('takes a zero reached through volt-scale arithmetic for zero', () => {
      // A supply expression cancels to zero only up to rounding at the size of its terms, which
      // is larger than rounding at zero itself.
      expect(Math.abs(3.3 - 1.1 * 3)).toBeGreaterThan(Number.EPSILON);
      const body = (vsb: string): FileSheet => stated({ vds: '0.6', vsb });
      expectSilent(evaluated(body('3.3 - 1.1*3'), vsbZero));
      expectSilent(evaluated(body('3.3 - 1.1*3'), vdsSwept));
      // A microvolt is not rounding.
      expectRefused(
        evaluated(body('1e-6'), vsbZero),
        /The sheet asks for a source-body voltage of 1\u00a0µV/,
      );
      expectRefused(
        evaluated(body('1e-6'), vdsSwept),
        /The sheet asks for a source-body voltage of 1\u00a0µV/,
      );
    });

    it('asks for a body bias the givens leave out when the table was taken away from the default', () => {
      // Left out, vsb takes its default — a source at the body. A table taken at vsb = 0.3 on
      // every row does not answer for that, and sizing on it as it stands would put the device
      // at a body bias nobody wrote down. So the author states it, and deleting a correct
      // `vsb` line can never turn a refusal into a result.
      const res = evaluated(stage({}), vsbOnce);
      expect(m1Of(res).sizing?.ok).toBe(false);
      expect(res.verdict?.verdict).toBe('undetermined');
      expect(m1Of(res).sizing?.needs).toEqual(['vsb']);
      expect(errorsOf(res)).toEqual([ofM1(res)]);
      expect(m1Of(res).sizing?.error).toMatch(/The sheet states no source-body voltage/);
      expect(m1Of(res).sizing?.error).toMatch(
        /The table holds only one source-body voltage, 0\.3\u00a0V\. Give vsb a value that the table holds\.$/,
      );
      // A declaration answers it, so it is not a refusal: stated where the table was taken, the
      // device sizes; stated at the body, the table cannot give it.
      expect(m1Of(res).sizing?.unswept).toBeUndefined();
      expectSilent(evaluated(stated({ vds: '0.6', vsb: '0.3' }), vsbOnce));
      expectRefused(
        evaluated(stated({ vds: '0.6', vsb: '0' }), vsbOnce),
        /The table holds only one source-body voltage, 0\.3\u00a0V\./,
      );
      // A table taken AT the default needs nothing said.
      expectSilent(evaluated(stage({}), vsbZero));

      // Beside a drain voltage that is also left out, the drain voltage is what the sheet asks for.
      expect(errorsOf(evaluated(stated(byCurrent), vsbOnce))).toEqual([LEFT_TO_SET]);
    });
  });

  describe('a table with no vsb column', () => {
    it('is taken as characterized with the source at the body: vsb = 0 sizes silently', () => {
      const res = evaluated(stated({ vds: '0.6', vsb: '0' }), vdsSwept);
      expectSilent(res);
      // Only the drain voltage was sliced, and the answer is the one a device that says nothing
      // about its body gets.
      expect(m1Of(res).sizing?.bias).toEqual({ vds: 0.6 });
      expect(m1Of(res).sizing?.W).toBe(m1Of(evaluated(stage({}), vdsSwept)).sizing?.W);
      // An expression that rounds to a few ULP off zero is still a source at the body.
      expect(0.3 - (0.1 + 0.2)).not.toBe(0);
      expectSilent(evaluated(stated({ vds: '0.6', vsb: '0.3 - (0.1 + 0.2)' }), vdsSwept));
    });

    it('refuses a device whose source sits above its body', () => {
      expectRefused(
        evaluated(stated({ vds: '0.6', vsb: '0.3' }), vdsOnce),
        /The sheet asks for a source-body voltage of 0\.3\u00a0V/,
        /The table has no column for the source-body voltage, so it holds only 0\u00a0V/,
      );
      // The drain sweep being there does not stand in for the body sweep.
      expectRefused(
        evaluated(stated({ vds: '0.6', vsb: '0.3' }), vdsSwept),
        /The sheet asks for a source-body voltage of 0\.3\u00a0V/,
        /The table has no column for the source-body voltage, so it holds only 0\u00a0V/,
      );
    });
  });

  describe('a table with no vds column', () => {
    it('refuses a device given a drain voltage — there is no default to take it at', () => {
      const res = evaluated(stated({ vds: '0.6' }), noVds);
      expectRefused(
        res,
        /The sheet asks for a drain-source voltage of 0\.6\u00a0V/,
        /The table has no column for the drain-source voltage\./,
      );
      expect(m1Of(res).sizing?.unswept).toEqual(['vds']);
      expect(m1Of(res).sizing?.needs).toBeUndefined();
      // Zero is a drain voltage like any other: nothing says the table was taken there.
      expectRefused(
        evaluated(stated({ vds: '0' }), noVds),
        /The sheet asks for a drain-source voltage of 0\u00a0V/,
        /The table has no column for the drain-source voltage\./,
      );
    });

    it('sizes no device at all: stated, the drain voltage is refused; left out, it is asked for', () => {
      // So no design sheet sizes a device from such a table. The sizer on its own still does —
      // it is handed a table and reads it as it stands.
      for (const extra of [{ vds: '0.6' }, { diode: true }])
        expect(m1Of(evaluated(stated(extra), noVds)).sizing?.ok).toBe(false);
      for (const extra of [{}, { vsb: '0' }])
        expect(m1Of(evaluated(stated(extra), noVds)).sizing).toBeUndefined();
      expect(sizeBound(noVds).W).toBeGreaterThan(0);
    });

    it('refuses a diode connection, which is read along a sweep the table does not have', () => {
      expectRefused(
        evaluated(stated({ diode: true }), noVds),
        /diode connection/,
        /The table has no column for the drain-source voltage\./,
      );
      // One characterized drain voltage is one point of the diagonal, not the diagonal.
      expectRefused(
        evaluated(stated({ diode: true }), vdsOnce),
        /diode connection/,
        /The table holds only one drain-source voltage, 0\.6\u00a0V\./,
      );
      // With the sweep, the same givens size.
      expect(m1Of(evaluated(stated({ diode: true }), vdsSwept)).sizing?.ok).toBe(true);
    });
  });

  it('says everything the table lacks in one refusal', () => {
    const res = evaluated(stated({ vds: '0.6', vsb: '0.3' }), noVds);
    expectRefused(
      res,
      /Load a table that holds a drain-source voltage of 0\.6\u00a0V and a source-body voltage of 0\.3\u00a0V\.$/,
    );
    // The device's item carries the sweeps the table lacks, so its text says so.
    const device = res.items?.find((i) => i.kind === 'device');
    expect(device).toMatchObject({
      status: 'failed',
      cause: { kind: 'cannot-evaluate', data: { why: 'no-sweep', name: 'vds, vsb' } },
    });
    expect(describeItem(device!).lines).toEqual([
      'Transistor M1 cannot be sized.',
      'The table has no column for the drain-source voltage.',
      'The sheet asks for a drain-source voltage of 0.6\u00a0V.',
      'The table has no column for the source-body voltage, so it holds only 0\u00a0V.',
      'The sheet asks for a source-body voltage of 0.3\u00a0V.',
    ]);
  });

  describe('the length', () => {
    const oneLength = generateDemoDevice({ lengths: [0.5e-6], vds: VDS });

    it('on a table taken at one length: that length sizes silently, any other is refused', () => {
      expect(oneLength.grid.axes.find((a) => a.name === 'l')?.values).toHaveLength(1);
      const at = (L: number): SheetResult => evaluated(withValue(stage(), 'L', L), oneLength);
      const same = at(0.5e-6);
      expectSilent(same);
      expect(m1Of(same).sizing?.W).toBe(m1Of(evaluated(stage({}), dev)).sizing?.W);
      expectRefused(
        at(1e-6),
        /The sheet asks for a length of 1\u00a0µm/,
        /The table holds only one length, 500\u00a0nm\./,
      );
    });

    it('on a table that sweeps length: a length past the range is not sized', () => {
      const res = evaluated(withValue(stage(), 'L', 5e-6), dev);
      expect(m1Of(res).sizing?.ok).toBe(false);
      expect(m1Of(res).sizing?.outside?.map((r) => [r.quantity, r.asked])).toEqual([['l', 5e-6]]);
      // The finding also names the input that sets the length.
      expect(errorsOf(res)).toEqual([
        'Transistor M1 asks for a length of 5\u00a0µm. The table holds lengths from ' +
          '0.18\u00a0µm to 2\u00a0µm. Change L, or load a table of transistor M1 that ' +
          'holds a length of 5\u00a0µm.',
      ]);
    });

    it('sizes on the length nodes it reads, and judges and quotes the length against them all', () => {
      // The engine cuts a table to the one or two length nodes a length reads before it slices
      // the bias axes. A length off the table is judged and quoted against the table's whole
      // range — not the single node the cut kept — and the numbers are the uncut table's.
      const lengths = dev.grid.axes.find((a) => a.name === 'l')!.values;
      expect(lengths.length).toBeGreaterThan(2);
      const lo = lengths[0];
      const hi = lengths[lengths.length - 1];
      const at = (L: number): SheetResult => evaluated(withValue(stage(), 'L', L), dev);
      const direct = (L: number) =>
        sizeDevice({ table: devAt, L, gm: 2 * Math.PI * 10e6 * 2e-12, gm_id: 12 });
      for (const L of [hi * 2.5, lo / 2]) {
        const res = at(L);
        expect(m1Of(res).sizing?.outside).toEqual([
          { device: 'givens', quantity: 'l', asked: L, held: [lo, hi] },
        ]);
        // The sizer, which still reads it at the edge, records the same read in the same shape.
        expect(direct(L).outside).toEqual([
          { device: '', quantity: 'l', asked: L, held: [lo, hi] },
        ]);
      }
      // Between two nodes, and on one: no record, and the uncut table's numbers to the bit.
      for (const L of [0.77e-6, 0.5e-6]) {
        const res = at(L);
        expect(m1Of(res).sizing?.outside).toBeUndefined();
        expect(res.warnings.some((w) => /L range/.test(w.message))).toBe(false);
        expect(m1Of(res).sizing?.W).toBe(direct(L).W);
        expect(m1Of(res).sizing?.vgs).toBe(direct(L).vgs);
        expect(res.values.M1__gm_gds).toBe(direct(L).quantities.gm_gds);
      }
    });

    it('on a table with no length axis: the sizing fails in the lookup, as it always has', () => {
      // Nothing on such a table records a length — no axis, and no metadata the importer reads
      // — so there is no value to hold the given against. The lookup has always refused it.
      const noLength = fixTable(dev, { l: 0.5e-6 });
      expect(noLength.grid.axes.map((a) => a.name)).toEqual(['vds', 'vgs']);
      const res = evaluated(stage({}), noLength);
      expect(m1Of(res).sizing?.ok).toBe(false);
      expect(res.verdict?.verdict).toBe('undetermined');
      expect(m1Of(res).sizing?.error).toMatch(/This table has no length sweep/);
    });
  });

  describe('in a composed sheet', () => {
    // Two devices on one table. `pair` stands on a node the parent names; `load` is tied to
    // its body. Only the first uses the body-bias sweep.
    const device = (source: string | number): FileSheet =>
      oneTransistor(
        { L: 0.5e-6, id: 'I', gm_id: 12, vds: 0.6, vsb: source },
        {
          title: 'device',
          params: [
            { name: 'I', owner: 'spec', value: 20e-6 },
            { name: 'V_s', owner: 'spec', value: 0 },
          ],
          provides: ['M1.id', 'M1.vstar'],
        },
      );
    const tail = (value: number, over: object = {}): FileParam[] => [
      { name: 'V_tail', owner: 'spec', value, unit: 'V', ...over },
    ];
    const composed = (over: Partial<FileSheet> = {}): FileSheet => ({
      formatVersion: 3,
      title: 'pair on a tail node',
      sheets: [
        { name: 'lifted', sheet: device('V_s') },
        { name: 'grounded', sheet: device(0) },
      ],
      params: tail(0.3),
      checks: [
        { id: 'pair-headroom', kind: 'critical', lhs: 'pair.M1.vstar', op: '>=', rhs: 0.1 },
        { id: 'load-headroom', kind: 'critical', lhs: 'load.M1.vstar', op: '>=', rhs: 0.1 },
      ],
      blocks: [
        { name: 'pair', ref: 'lifted', params: { V_s: 'V_tail' } },
        { name: 'load', ref: 'grounded' },
      ],
      ...over,
    });

    it('a refused block fails the sheet closed and is named; the other block still sizes', () => {
      const res = ran(composed(), vdsSwept);
      expect(res.verdict?.verdict).toBe('undetermined');
      const [pair, load] = res.blocks!;
      expect(pair.verdict?.verdict).toBe('undetermined');
      expect(m1Of(pair).sizing?.ok).toBe(false);
      expect(load.verdict?.verdict).toBe('compliant');
      expect(m1Of(load).sizing?.ok).toBe(true);
      // One error, in the sizing's words, naming the transistor of the block.
      const refused =
        'Transistor pair.M1 cannot be sized. The table has no column for the source-body voltage, so ' +
        'it holds only 0\u00a0V. The sheet asks for a source-body voltage of 0.3\u00a0V. Load a table ' +
        'that holds a source-body voltage of 0.3\u00a0V.';
      expect(errorsOf(res)).toEqual([refused]);
      expect(m1Of(pair).sizing?.error).toBe(
        refused.replace('Transistor pair.M1', 'The device of this sheet'),
      );
      // What the refused block would have provided is withheld, so the check that reads it has
      // nothing to judge — it is not passed on a stale or invented number.
      expect('pair__M1__vstar' in res.values).toBe(false);
      expect(res.checks.find((c) => c.id === 'pair-headroom')?.status).toBe('na');
      expect(res.checks.find((c) => c.id === 'load-headroom')?.status).toBe('pass');
    });

    it('the same sheet runs on a table that carries the sweep', () => {
      const res = ran(composed(), bothSwept);
      expect(errorsOf(res)).toEqual([]);
      expect(res.verdict?.verdict).toBe('feasible');
      expect(res.blocks?.map((b) => m1Of(b).sizing?.bias)).toEqual([
        { vds: 0.6, vsb: 0.3 },
        { vds: 0.6, vsb: 0 },
      ]);
    });

    it('a sheet that does not use the missing sweep still runs on that table', () => {
      const res = ran(composed({ params: tail(0) }), vdsSwept);
      expect(res.warnings.filter((w) => w.rule === 'sheet-givens')).toEqual([]);
      expect(res.verdict?.verdict).toBe('feasible');
    });

    it('at a range end that asks for the missing sweep, the sized design has no answer', () => {
      // Sized with the tail node at the body, where the table answers. The claimed range then
      // lifts the node: that end asks the table for a body bias it does not carry, so it is
      // neither a pass nor a failure — and the end that stays at the body is still answered.
      const doc = composed({
        params: tail(0, { operatingRange: { min: 0, max: 0.3 } }),
      });
      const res = ran(doc, vdsSwept);
      expect(errorsOf(res)).toEqual([]);
      expect(res.designPoint?.verdict).toBe('compliant');
      expect(res.verdict?.verdict).toBe('undetermined');
      const [down, up] = res.rangeEnds!;
      expect(up.verdict?.verdict).toBe('undetermined');
      expect(up.error).toMatch(
        /^Transistor pair\.M1 cannot be sized\..*asks for a source-body voltage of 0\.3\u00a0V/,
      );
      expect(down.verdict?.verdict).toBe('compliant');
      expect(down.error).toBeUndefined();
      expect(res.rangeEnds?.map((e) => e.verdict?.verdict)).toEqual(['compliant', 'undetermined']);

      // On a table with the sweep both ends are answered.
      const full = ran(doc, bothSwept);
      expect(full.rangeEnds?.map((e) => e.verdict?.verdict)).toEqual(['compliant', 'compliant']);
    });

    it('holds a block to the table that block is bound to', () => {
      const onItsOwn = (doc: FileSheet): FileSheet => ({
        ...doc,
        blocks: doc.blocks!.map((b) => (b.name === 'pair' ? { ...b, device: 'own' } : b)),
      });
      const resolveTo =
        (t: DeviceTable) =>
        (id: string): DeviceTable | undefined =>
          id === 'own' ? t : undefined;
      // The sheet's table has the body-bias sweep; the pair's own table does not.
      const lacking = runSheet(linesOfFile(onItsOwn(composed())), bothSwept, resolveTo(vdsSwept));
      expect(lacking.blocks?.map((b) => m1Of(b).sizing?.ok)).toEqual([false, true]);
      expect(m1Of(lacking.blocks![0]).sizing?.unswept).toEqual(['vsb']);
      expect(errorsOf(lacking)).toEqual([ofM1(lacking.blocks![0])?.replace('M1', 'pair.M1')]);
      // The block's device carries the sweep its own table lacks, and names the part in the
      // block's own list as in its parent's.
      const pair = lacking.items?.find(
        (i) => i.kind === 'device' && i.path.join('.') === 'pair.M1',
      );
      expect(pair).toMatchObject({
        status: 'failed',
        cause: { kind: 'cannot-evaluate', data: { why: 'no-sweep', name: 'vsb' } },
      });
      const own = lacking.blocks?.[0].items?.find((i) => i.kind === 'device');
      for (const [item, within] of [
        [pair, []],
        [own, ['pair']],
      ] as const)
        expect(describeItem(item!, within).lines).toEqual([
          'Transistor pair.M1 cannot be sized.',
          'The table has no column for the source-body voltage, so it holds only 0\u00a0V.',
          'The sheet asks for a source-body voltage of 0.3\u00a0V.',
        ]);
      // The other way round, the sheet's table would refuse it and the pair's own answers.
      const carried = runSheet(linesOfFile(onItsOwn(composed())), vdsSwept, resolveTo(bothSwept));
      expect(errorsOf(carried)).toEqual([]);
      expect(carried.verdict?.verdict).toBe('feasible');
    });

    const olderDevice = (source: string): SheetDoc => ({
      title: 'device',
      polarity: 'n',
      params: [
        { name: 'L', value: 0.5e-6 },
        { name: 'I', value: 20e-6 },
        { name: 'V_s', value: 0 },
      ],
      givens: { L: 'L', id: 'I', gm_id: '12', vds: '0.6', vsb: source },
      equations: [],
      checks: [],
      provides: ['id', 'vstar'],
    });
    const olderComposed = (over: Partial<SheetDoc> = {}): SheetDoc =>
      notACircuit(
        olderForm({
          title: 'pair on a tail node',
          polarity: 'n',
          params: [{ name: 'V_tail', value: 0.3, unit: 'V', class: 'independent' }],
          equations: [],
          checks: [
            { id: 'pair-headroom', kind: 'physical', lhs: 'pair__vstar', op: '>=', rhs: '0.1' },
            { id: 'load-headroom', kind: 'physical', lhs: 'load__vstar', op: '>=', rhs: '0.1' },
          ],
          blocks: [
            { name: 'pair', doc: olderDevice('V_s'), params: { V_s: 'V_tail' } },
            { name: 'load', doc: olderDevice('0') },
          ],
          ...over,
        }),
      );

    it('says a device was not sized where that is why a constrained node did not evaluate', () => {
      // The engine searches the tail node in its range. Everywhere in it the pair's source sits
      // above its body, which this table cannot answer for — so no range would do, and the
      // solver's message carries the refusal as its reason.
      const constrainedTail = olderComposed({
        params: [
          {
            name: 'V_tail',
            value: 0.3,
            unit: 'V',
            min: 0.2,
            max: 0.4,
            designConstraint: { lhs: 'pair__vstar', rhs: '0.15' },
          },
        ],
      });
      const solve = (res: SheetResult): string[] =>
        res.warnings
          .filter((w) => w.rule === 'sheet-solve' && w.severity === 'error')
          .map((w) => w.message);
      const [said, ...rest] = solve(runSheet(constrainedTail, vdsSwept));
      expect(rest).toEqual([]);
      expect(said).toMatch(
        /^The engine searched V_tail from 0\.2\u00a0V to 0\.4\u00a0V\. .* At V_tail = 0\.2\u00a0V, 0\.3\u00a0V and 0\.4\u00a0V, transistor pair cannot be sized\. The table has no column for the source-body voltage/,
      );
      // With the device sized, an end that does not evaluate is stepped past: sqrt(V_tail - 0.3)
      // first evaluates at 0.3, and reads 0.1 at V_tail = 0.31.
      const stepped = runSheet(
        olderComposed({
          params: [
            {
              name: 'V_tail',
              value: 0.3,
              unit: 'V',
              min: 0.2,
              max: 0.4,
              designConstraint: { lhs: 'sqrt(V_tail - 0.3)', rhs: '0.1' },
            },
          ],
        }),
        bothSwept,
      );
      expect(solve(stepped)).toEqual([]);
      expect(stepped.values.V_tail).toBeCloseTo(0.31, 5);
    });

    it('gives no answer where an imposed node would be followed onto a body bias the table lacks', () => {
      // A device whose source node is held under its gate: sized with the node at the body, and
      // re-solved at each range end with the gate where the sizing put it. Less current lowers
      // the gate-source voltage, so the node rises — off the one body bias this table was
      // taken at. Stepping in from the top of the range finds nothing but the body itself
      // that evaluates — which shows nothing about the rest of the range, so the solve says it did
      // not settle, and why: a device was not sized anywhere above it. The end is unanswered
      // rather than failed.
      const follower = olderForm(
        notACircuit({
          title: 'follower',
          polarity: 'n',
          params: [
            { name: 'L', value: 0.5e-6 },
            { name: 'I', value: 20e-6, unit: 'A' },
            { name: 'X', value: 0, unit: 'V', min: 0, max: 0.4, hold: 'X + vgs' },
          ],
          givens: { L: 'L', id: 'I', gm_id: '12', vds: '0.6', vsb: 'X' },
          equations: [],
          checks: [],
          operatingRange: [{ name: 'less-current', set: { I: '5e-6' } }],
        }),
      );
      const res = runSheet(follower, vdsSwept);
      expect(errorsOf(res)).toEqual([]);
      expect(res.designPoint?.verdict).toBe('compliant');
      expect(res.verdict?.verdict).toBe('undetermined');
      const [end] = res.rangeEnds!;
      expect(end.verdict?.verdict).toBe('undetermined');
      const solve = end.warnings.filter((w) => w.rule === 'sheet-solve' && w.severity === 'error');
      expect(solve.map((w) => w.message)).toEqual([
        expect.stringMatching(
          /^The hold on X gives a number only at X = 0\u00a0V\. .* Above 0\u00a0V, the device of this sheet cannot be sized\. The table has no column for the source-body voltage/,
        ),
      ]);
      expect(end.error).toBe(solve[0].message);
      // On a table with the sweep the same end is answered.
      expect(runSheet(follower, bothSwept).rangeEnds?.[0].verdict?.verdict).toBe('compliant');
    });

    it('gives no answer at a range end with a refused device, whatever else failed there', () => {
      // With the tail node up at the high end, the pair is refused AND the load, held at its width, is asked for a thousand
      // times its current — more than its table reaches. Alone, that second failure is a read
      // beyond the table, itself no answer. Beside a device that was never sized the refusal is
      // what the run reports, whichever order the blocks are written in.
      const [pair, load] = composed().blocks!;
      const driven: FileBlock = { ...load, params: { I: 'I_load' } };
      const doc = (blocks: FileBlock[], up: number): FileSheet =>
        composed({
          params: [
            {
              name: 'I_load',
              owner: 'spec',
              value: 20e-6,
              unit: 'A',
              operatingRange: { min: 20e-6, max: 20e-3 },
            },
          ],
          // The tail node rises to `up` at the high end of the current.
          equations: [{ name: 'V_tail', expr: `${up}*(I_load - 20e-6)/(20e-3 - 20e-6)` }],
          blocks,
        });
      for (const blocks of [
        [pair, driven],
        [driven, pair],
      ]) {
        const highEnd = (up: number) => {
          const res = ran(doc(blocks, up), vdsSwept);
          expect(errorsOf(res)).toEqual([]);
          return res.rangeEnds!.find((e) => e.name === 'I_load=hi')!;
        };
        const loadOnly = highEnd(0);
        expect(loadOnly.verdict?.verdict).toBe('undetermined');
        expect(loadOnly.error).toMatch(
          /^Transistor load\.M1 asks for a drain current of 20\u00a0mA\. The table holds drain currents from/,
        );
        const both = highEnd(0.3);
        expect(both.verdict?.verdict).toBe('undetermined');
        expect(both.error).toMatch(
          /^Transistor pair\.M1 cannot be sized\..*asks for a source-body voltage of 0\.3\u00a0V/,
        );
        expect(both.error).not.toMatch(/drain current/);
      }
    });
  });
});

describe('composition semantics (ratified)', () => {
  /** A minimal providing leaf: sizes at a fixed current and exposes its outputs. */
  const leaf: FileSheet = oneTransistor(
    { L: 0.5e-6, id: 'I_bias', gm_id: 12, vds: 0.6 },
    {
      title: 'leaf',
      params: [{ name: 'I_bias', owner: 'spec', value: 20e-6 }],
      provides: ['M1.id', 'M1.gm', 'M1.W'],
    },
  );
  const a: FileBlock = { name: 'a', ref: 'leaf' };
  const b: FileBlock = { name: 'b', ref: 'leaf', params: { I_bias: 'a.M1.id / 2' } };
  const holding = (blocks: FileBlock[]): FileSheet => ({
    formatVersion: 3,
    title: 'p',
    sheets: [{ name: 'leaf', sheet: leaf }],
    blocks,
  });

  it('a LATER sibling may reference an EARLIER sibling provide (document order)', () => {
    const doc = holding([a, b]);
    const res = ran(doc, dev);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values.b__M1__id).toBeCloseTo(res.values.a__M1__id / 2, 12);
    // the ratified direction produces no validator noise
    expect(validated(doc).some((w) => w.rule === 'sheet-block-param')).toBe(false);
  });

  it('a block can read a block that the file lists after it', () => {
    const doc = holding([b, a]);
    const res = evaluated(doc, dev);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values.a__M1__id).toBeCloseTo(20e-6, 12);
    expect(res.values.b__M1__id).toBeCloseTo(10e-6, 12);
    expect(validated(doc).filter((w) => w.rule === 'sheet-block-param')).toEqual([]);
  });

  it('a child reads the width of the device that its parent sizes', () => {
    const doc: FileSheet = {
      ...oneTransistor({ L: 0.5e-6, id: 20e-6, gm_id: 12, vds: 0.6 }),
      sheets: [{ name: 'leaf', sheet: leaf }],
      blocks: [{ name: 'c', ref: 'leaf', params: { I_bias: 'M1.W * 1e-3' } }],
    };
    const res = evaluated(doc, dev);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values.c__M1__id).toBeCloseTo(res.values.M1__W * 1e-3, 15);
  });

  it('duplicate block names are skipped fail-closed even via the unvalidated entrypoint', () => {
    const olderLeaf = (I: string): SheetDoc => ({
      title: 'leaf',
      polarity: 'n',
      params: [
        { name: 'I_bias', value: 20e-6 },
        { name: 'L', value: 0.5e-6 },
        { name: 'gm_id', value: 12 },
      ],
      givens: { L: 'L', id: I, gm_id: 'gm_id', vds: '0.6' },
      equations: [],
      checks: [],
      provides: ['id', 'gm', 'W'],
    });
    const doc = olderForm({
      title: 'p',
      polarity: 'n',
      params: [],
      equations: [],
      checks: [],
      blocks: [
        { name: 'a', doc: olderLeaf('I_bias') },
        { name: 'a', doc: olderLeaf('I_bias / 2') },
      ],
    });
    const res = evaluateSheet(doc, dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.blocks?.[1].verdict?.verdict).toBe('undetermined');
    // the first block's provides are intact, not overwritten by the duplicate
    expect(res.values.a__id).toBeCloseTo(20e-6, 18);
  });

  it('re-exporting a grandchild provide is warning-free; a stray separator key still warns', () => {
    const top = (...provides: string[]): FileSheet => around('m', around('g', leaf, { provides }));
    const said = (file: FileSheet) => validated(file).filter((w) => w.rule === 'sheet-provide');
    expect(said(top('g.M1.id'))).toHaveLength(0);
    expect(ran(top('g.M1.id'), dev).values.m__g__M1__id).toBeCloseTo(20e-6, 18);
    // a separator key that matches nothing injectable is still flagged
    expect(said(top('x.y'))).not.toEqual([]);
  });

  it('a composed sweep traces descendant HARD checks with path-prefixed ids', () => {
    const example = EXAMPLES.find((e) => e.title === 'NMOS cascode (gain-boosted output)')!;
    const cascode: SheetDoc = {
      ...example,
      blocks: example.blocks!.map((b) => ({
        ...b,
        doc: { ...b.doc!, givens: { ...b.doc!.givens!, region: 'saturation' as const } },
      })),
    };
    const sw = sweepSheet(cascode, 'gm_id', devBias, 5);
    const ids = sw.checks.map((r) => r.id);
    expect(ids).toContain('cs-headroom'); // top-level check, untouched
    expect(ids).toContain('cs.region'); // the child's own physical check, path-prefixed
    const child = sw.checks.find((r) => r.id === 'cs.region')!;
    expect(child.marginPct.filter((m) => m !== null).length).toBeGreaterThan(0);
  });
});

describe('a block beside one that spends the whole budget', () => {
  // Where a sheet and its blocks read each other, each is searched again at every probe of the one above
  // it, and the product can spend the whole budget. A block that has nothing to do with them must not be
  // told that it has no solution, because an author would go and rewrite a sheet that is fine.
  const easy = searching(
    [sought('x', 0, 2)],
    { x: 'fx' },
    { equations: [{ name: 'fx', expr: '0.1*x^3 + 1' }], provides: ['fx'] },
  );
  /** A sheet with these blocks: the eater, which spends the budget, and the easy one, which lands in
   *  a handful of probes. */
  const root = (blocks: [name: string, ref: 'eater' | 'easy'][]): SheetResult =>
    evaluateSheet(
      linesOfFile({
        formatVersion: 3,
        title: 'root',
        sheets: [
          { name: 'eater', sheet: nest(7) },
          { name: 'easy', sheet: easy },
        ],
        blocks: blocks.map(([name, ref]) => ({ name, ref })),
      }),
      dev,
      undefined,
      { settings: fewer },
    );

  it('is found, before and after it', () => {
    const res = root([
      ['first', 'easy'],
      ['eater', 'eater'],
      ['again', 'easy'],
    ]);
    const alone = evaluated(easy, dev).values.x;
    expect(alone).toBeCloseTo(1.15347, 5);
    expect([res.values.first__fx, res.values.again__fx]).toEqual([
      expect.closeTo(alone, 5),
      expect.closeTo(alone, 5),
    ]);
    expect(res.values).not.toHaveProperty('eater__X');
    const said = searchSaid(res);
    expect(said.length).toBeGreaterThan(0);
    for (const m of said)
      expect(m).toMatch(/^block "eater": .*The tool stopped at its limit of \d+ calculations/);
  });
});

describe('a composed child read back from its tree', () => {
  // The params of a block are found again at each trial value of a parent param that they read. The
  // values found follow from the params they read alone, so where those stand as they did before, the
  // values are read back instead of searched for. Without that, a nest of four spends the whole
  // budget.
  it('settles a nest that re-asks its children the same questions, every level verified', () => {
    const res = evaluated(nest(4), dev);
    expect(res.solve).toEqual({ kind: 'settled' });
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.warnings.filter((w) => w.rule === 'sheet-solve')).toEqual([]);
    let blocks = res.blocks;
    for (let k = 0; k < 3; k++) {
      expect(blocks![0].solve).toEqual({ kind: 'settled' });
      blocks = blocks![0].blocks;
    }
  });
});

describe('duplicate check ids', () => {
  it('are a validation error — results are keyed by id, so one would shadow the other', () => {
    // Two checks named "same": indexTreeResults Map.set-collapses them, the sweep charts one
    // curve where two exist, and bindingCheck can name the WRONG worst check.
    const file: FileSheet = {
      formatVersion: 3,
      title: 'dup',
      params: [{ name: 'a', owner: 'spec', value: 1 }],
      checks: [
        { id: 'same', kind: 'critical', lhs: 'a', op: '>=', rhs: 100 },
        { id: 'same', kind: 'critical', lhs: 'a', op: '>=', rhs: 1 },
      ],
    };
    expect(
      validated(file).some(
        (w) => w.severity === 'error' && /duplicate check id "same"/.test(w.message),
      ),
    ).toBe(true);
    expect(ran(file).verdict?.verdict).toBe('undetermined');
  });
});

describe('bindingCheck — naming the cause of one verdict', () => {
  const ex = EXAMPLES.find((e) => e.title === 'NMOS noise & matching')!;
  // Force the noise spec check to fail hard, and the matching one to fail harder.
  const at = (o: Record<string, number>): SheetDoc => ({
    ...ex,
    params: ex.params.map((p) => (o[p.name] !== undefined ? { ...p, value: o[p.name] } : p)),
  });

  it('names the worst-margin failing hard check, ignoring advisory checks', () => {
    const res = runSheet(at({ vn_target: 1e-12, vos_target: 1e-9 }), devBias);
    expect(res.verdict?.verdict).toBe('non-compliant');
    const b = bindingCheck(res);
    const named = res.checks.find((r) => r.id === b?.id);
    expect(named?.status).toBe('fail');
    expect(isHardCheck(named!.kind)).toBe(true);
    // It is the WORST one, not merely a failing one.
    const worst = Math.min(
      ...res.checks
        .filter((r) => isHardCheck(r.kind) && r.status === 'fail')
        .map((r) => r.marginPct),
    );
    expect(b?.marginPct).toBe(worst);
  });

  it('is undefined when no hard check fails — never a feasibility verdict of its own', () => {
    expect(bindingCheck(runSheet(ex, devBias))).toBeUndefined();
    // A tree with no checks at all is the degenerate case, not an error.
    expect(bindingCheck({ checks: [] })).toBeUndefined();
  });

  it('attributes a block check by its block path, and outranks a milder top-level one', () => {
    const child: FileSheet = {
      formatVersion: 3,
      title: 'c',
      params: [{ name: 'x', owner: 'spec', value: 1 }],
      // Fails by 90%: the worst check in the tree, and it lives below the top sheet.
      checks: [{ id: 'child-floor', kind: 'critical', lhs: 'x', op: '>=', rhs: 10 }],
    };
    const parent = around('k', child, {
      params: [{ name: 'y', owner: 'spec', value: 9 }],
      // Fails by only 10%, so a walk that stopped at the top would name this one.
      checks: [{ id: 'top-floor', kind: 'critical', lhs: 'y', op: '>=', rhs: 10 }],
    });
    const b = bindingCheck(ran(parent, dev));
    expect(b?.id).toBe('k.child-floor');
    expect(b?.marginPct).toBeCloseTo(-0.9, 6);
  });
});

describe('override and bias reporting fail closed (adversarial review regressions)', () => {
  it('a misspelled child override key fails the composition closed, never the child default', () => {
    const child = oneTransistor(
      { L: 0.5e-6, id: 'I_bias', gm_id: 12, vds: 0.6 },
      { params: [{ name: 'I_bias', owner: 'spec', value: 20e-6 }], provides: ['M1.id'] },
    );
    const doc = around(
      'cs',
      child,
      { params: [{ name: 'I_tail', owner: 'spec', value: 40e-6 }] },
      { params: { I_bais: 'I_tail / 2' } }, // typo: I_bais
    );
    const res = ran(doc, dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.blocks?.[0].verdict?.verdict).toBe('undetermined');
    expect(res.values.cs__M1__id).toBeUndefined(); // provides withheld, not the 20µA default
    expect(
      res.warnings.some(
        (w) => w.rule === 'sheet-block-param' && w.severity === 'error' && /I_bais/.test(w.message),
      ),
    ).toBe(true);
    // and the validator names it statically as an error too
    expect(
      validated(doc).some((w) => w.rule === 'sheet-block-param' && w.severity === 'error'),
    ).toBe(true);
  });

  it('an out-of-range given bias reports what was asked and what the table holds, no bias', () => {
    const dev3 = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.3 } });
    const doc = stated({ vds: 5 });
    const res = evaluated(doc, dev3);
    expect(m1Of(res).sizing?.ok).toBe(false);
    // Nothing was sized at the table's edge, so no slice coordinate is reported as used.
    expect(m1Of(res).sizing?.bias).toBeUndefined();
    expect(m1Of(res).sizing?.outside).toEqual([
      { device: 'givens', quantity: 'vds', asked: 5, held: [0, 1.2] },
    ]);
    // Nothing the device would have published is in scope.
    expect(res.values.M1__W).toBeUndefined();
    expect(res.withheld?.M1__W).toBe('M1');
  });
});

describe('diode-connected givens', () => {
  const diodeDoc = (states: object = {}): FileSheet =>
    oneTransistor({ L: 0.5e-6, id: 10e-6, gm_id: 10, diode: true, ...states });

  it('lands on the vds = vgs diagonal, matching a fixed slice taken at the answer', () => {
    const res = ran(diodeDoc(), devBias);
    expect(m1Of(res).sizing?.ok).toBe(true);
    const vgs = m1Of(res).sizing!.vgs;
    // Re-size the SAME device with vds pinned to the drop the diagonal produced. If the fold is
    // right the two agree; a diagonal that silently used some other vds would not.
    const fixed = ran(diodeDoc({ diode: undefined, vds: vgs }), devBias);
    expect(m1Of(fixed).sizing?.ok).toBe(true);
    const rel = (a: number, b: number): number => Math.abs(a - b) / Math.max(Math.abs(b), 1e-30);
    expect(rel(m1Of(fixed).sizing!.vgs, vgs)).toBeLessThan(1e-3);
    expect(rel(m1Of(fixed).sizing!.W, m1Of(res).sizing!.W)).toBeLessThan(1e-3);
  });

  it('reports no single vds coordinate, because the diagonal has none', () => {
    // The applied vds moves with vgs across the fold, so one number in the report would be a
    // coordinate that is true nowhere. It must not be silently invented either.
    const res = ran(diodeDoc(), devBias);
    expect(m1Of(res).sizing?.bias?.vds).toBeUndefined();
    expect(m1Of(res).sizing?.assumed ?? []).not.toContain('vds');
  });

  it('reports the coordinate it SAMPLED at, and says so when the diagonal had to clamp', () => {
    // Where the vgs sweep runs past the characterized vds range the fold reads the table's edge.
    // Reporting the raw vgs there would name an operating point the quantities beside it were
    // never measured at — a silent repair, which is precisely what this project does not do.
    const wide = makeGrid(
      [
        { name: 'vds', values: new Float64Array([0.2, 0.5, 0.8]) },
        { name: 'vgs', values: new Float64Array([0.2, 0.5, 0.8, 1.1]) },
      ],
      new Map([
        ['gm', Float64Array.from({ length: 12 }, (_, k) => [0.2, 0.5, 0.8][Math.floor(k / 4)])],
      ]),
    );
    const fold = diodeGrid(wide);
    expect(fold.clamped).toBe(true);
    const vds = columnOf(fold.grid, 'vds')!;
    const gm = columnOf(fold.grid, 'gm')!;
    // At vgs = 1.1 the axis stops at 0.8: both the coordinate and the data say 0.8.
    expect(vds[3]).toBeCloseTo(0.8, 12);
    expect(gm[3]).toBeCloseTo(0.8, 12);
    // And a table whose vds covers the whole vgs sweep does not claim a clamp.
    const covered = makeGrid(
      [
        { name: 'vds', values: new Float64Array([0.2, 0.5, 0.8, 1.1]) },
        { name: 'vgs', values: new Float64Array([0.2, 0.5, 0.8, 1.1]) },
      ],
      new Map([['gm', new Float64Array(16)]]),
    );
    expect(diodeGrid(covered).clamped).toBe(false);
  });

  it('refuses a diode only where the device settles off the characterized diagonal', () => {
    // A table whose vds axis starts at 0.1 V while its vgs sweep starts lower: the diagonal is
    // clamped below 0.1 V, and only a diode whose drop lands there is read beyond the table.
    const late = generateDemoDevice({
      vds: { min: 0.1, max: 1.2, step: 0.05 },
      vsb: { min: 0, max: 0.9, step: 0.05 },
    });
    expect(diodeGrid(late.grid).clamped).toBe(true);
    const at = (v: number): SheetResult =>
      ran(diodeDoc({ gm_id: undefined, vgs: v, id: 1e-9 }), late);
    const inside = at(0.5);
    expect(m1Of(inside).sizing?.ok).toBe(true);
    expect(m1Of(inside).sizing?.outside).toBeUndefined();

    const below = at(0.05);
    expect(m1Of(below).sizing?.ok).toBe(false);
    const [rec] = m1Of(below).sizing!.outside!;
    expect(rec.quantity).toBe('vds');
    expect(rec.asked).toBeCloseTo(0.05, 12);
    expect(rec.held[0]).toBeCloseTo(0.1, 12);
    expect(rec.held[1]).toBeCloseTo(1.2, 12);
    expect(below.verdict?.verdict).toBe('undetermined');
  });

  it('refuses a drain voltage beside the connection, because the connection gives it', () => {
    const res = ran(diodeDoc({ vds: 0.5 }), devBias);
    expect(m1Of(res).sizing).toBeUndefined();
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.warnings.filter((w) => w.severity === 'error').map((w) => w.message)).toEqual([
      'One of gm/ID of M1, the drain-source voltage of M1 and L of M1 is one too many, because the ' +
        'others already give it. Remove gm/ID of M1, or another one of them.',
    ]);

    // The givens of an older sheet name the two statements.
    const errs = validateSheet(given({ diode: true, vds: '0.5' })).filter(
      (w) => w.severity === 'error',
    );
    expect(errs).toHaveLength(1);
    expect(errs[0].message).toMatch(/both a diode connection and a vds/);
  });

  it('refuses the device when the table has no vds sweep to read the diagonal from', () => {
    // The connection is read where vds = vgs. A table with no vds column has no diagonal at all,
    // and one taken at a single drain voltage meets it at one gate voltage only — neither can
    // answer, and the table as it stands would be a different connection.
    const oneDrain = generateDemoDevice({ vds: { min: 0.9, max: 0.9, step: 0.1 } });
    expect(oneDrain.grid.axes.find((a) => a.name === 'vds')?.values).toHaveLength(1);
    for (const table of [withoutColumns(fixTable(dev, { vds: 0.9 }), []), oneDrain]) {
      const res = ran(diodeDoc(), table);
      expect(m1Of(res).sizing?.ok).toBe(false);
      expect(res.verdict?.verdict).toBe('undetermined');
      expect(m1Of(res).sizing?.error).toMatch(/A diode connection reads it/);
      expect(m1Of(res).sizing?.error).toMatch(
        /Load a table that holds a sweep of the drain-source voltage\.$/,
      );
      expect(res.warnings.some((w) => w.severity === 'error' && w.message === ofM1(res))).toBe(
        true,
      );
      expect(res.warnings.some((w) => /as-is/.test(w.message))).toBe(false);
    }
  });
});

describe('a value to find — a one-unknown search inside the stated range', () => {
  const mk = (
    expr: string,
    [left, right]: [left: string, right: string | number] = ['y', 'goal'],
    [min, max] = [0, 10],
    goal = 5,
  ): FileSheet =>
    searching(
      [sought('x', min, max), { name: 'goal', owner: 'spec', value: goal }],
      { [left]: right },
      { equations: [{ name: 'y', expr }] },
    );

  // Precision below is SOLVE_TOL_REL x the range's span (1e-6 x 10): the root lands anywhere
  // inside the final bracket, so 4 digits is what a volt-scale range honestly guarantees.
  it('inverts an increasing relation to the root, from no starting guess at all', () => {
    const res = evaluated(mk('2*x + 1'), dev);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values.x).toBeCloseTo(2, 4);
  });

  it('handles a DECREASING relation identically — the search only needs a sign change', () => {
    const res = evaluated(mk('9 - x'), dev);
    expect(res.values.x).toBeCloseTo(4, 4);
  });

  it('accepts a correct root written in RESIDUAL form (a right side of 0)', () => {
    // The residual scale is the relation's range over the searched range, not the left side at the
    // root. Scaling by the left side rejected every relation whose left side IS the residual (it vanishes at
    // the root).
    const res = evaluated(mk('2*x + x^3 - 7', ['y - goal', 0]), dev);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values.x).toBeCloseTo(2, 4);
  });

  it('closes on a root at ZERO — the width test is span-relative, not iterate-relative', () => {
    // A width test relative to |lo|,|hi| never fires when the root is 0 (the ratio stays ~1
    // while the width shrinks); a symmetric node whose answer is 0 V is not exotic. The goal of 0
    // puts the root at x = 0, deliberately off the first midpoint.
    const res = evaluated(mk('2*x + x^3', ['y', 'goal'], [-10, 9.5], 0), dev);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values.x).toBeCloseTo(0, 4);
  });

  it('still refuses a jump riding a large DC offset', () => {
    // Scaling the residual by the left side (~1e6 here) would call a 10-unit step "converged".
    const file = mk('1e6 + (x < 3 ? 0 : 10) + x', ['y', 'goal'], [0, 10], 1000008);
    const res = evaluated(file, dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(searchSaid(res)).toEqual([
      expect.stringMatching(/ The difference changes its sign at x = 3 without reaching zero\./),
    ]);
  });

  it('fails closed when the range does not straddle the target', () => {
    // Without the cube the relation is solved by algebra, which proves that no x is in the range.
    const res = evaluated(mk('x^3 + x + 20'), dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(searchSaid(res)).toEqual([
      expect.stringMatching(/^The tool found no x that meets y = goal\. It is closest at x = 0, /),
    ]);
    expect(evaluated(mk('x + 20'), dev).verdict?.verdict).toBe('infeasible');
  });

  it('refuses a JUMP: the bracket closes but nothing in it produces the target', () => {
    // A discontinuity steps across the target; the search converges to the step, and shipping
    // that point would size the design at an operating point that does not exist.
    const res = evaluated(mk('(x < 3 ? 0 : 10) + x/1000'), dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(searchSaid(res)).toEqual([
      expect.stringMatching(/ The difference changes its sign at x = 3 without reaching zero\./),
    ]);
  });

  it('steps in from a range end where the relation does not evaluate, and finds the root there', () => {
    // sqrt(x - 1) does not evaluate below x = 1, so the low end of [0, 10] says the design has no
    // operating point there, not that the search failed. The search halves its way in to the
    // nearest point that evaluates and searches what is left: sqrt(x - 1) = 0.5 at x = 1.25.
    const res = evaluated(mk('sqrt(x - 1)', ['y', 0.5]), dev);
    expect(res.warnings.filter((w) => w.rule === 'sheet-solve')).toEqual([]);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values.x).toBeCloseTo(1.25, 4);
  });

  it('reports the range it actually searched, and where the relation gives no number', () => {
    // No x in [0, 10] gives sqrt(x - 1) = 5, and below 1 there is no number.
    const res = evaluated(mk('sqrt(x - 1)', ['y', 5]), dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(searchSaid(res)).toEqual([
      'The tool found no x that meets y = 5. It is closest at x = 10, where y is 3. The tool read 16 ' +
        'values from 0 to 10, the range of x in the sheet. Below 1, y gives no number. Widen the range of x.',
    ]);
  });

  it('is not sweepable, and its range is the search range rather than slider bounds', () => {
    const { params } = linesOfFile(mk('2*x + 1'));
    expect(params.map((p) => [p.name, sweepable({ min: 0, max: 1, ...p })])).toEqual([
      ['x', false],
      ['goal', true],
    ]);
  });

  /** Two relations on one sheet. `z` is written first, so the order of the file is the wrong solve
   *  order. The cubes keep the algebra from solving them without a search. */
  const pair = (required: FileSheet['required']): FileSheet =>
    searching(
      [sought('z', 0, 10), sought('x', 0, 10), { name: 'goal', owner: 'spec', value: 13 }],
      required,
      {
        equations: [
          { name: 'a', expr: '2*x + x^3 + 1' },
          { name: 'b', expr: 'a + z + z^3' },
        ],
      },
    );

  it('solves two relations one after the other when one of them reads the value of the other', () => {
    // a = 2x + x^3 + 1 = 13 gives x = 2. b = a + z + z^3 = 43 then gives z = 3. The second relation
    // reads x through a, the first reads no z, so x is found first whatever the order of the file.
    const file = pair({ b: 43, a: 'goal' });
    expect(validated(file).filter((w) => w.severity === 'error')).toEqual([]);
    const res = evaluated(file, dev);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values.x).toBeCloseTo(2, 4);
    expect(res.values.z).toBeCloseTo(3, 4);
    expect(res.values.b).toBeCloseTo(43, 4);
  });

  it('settles two values that depend on each other, to the closed form', () => {
    // x must equal 1 + 0.01*y, and y must equal 2 + 0.01*x, so each reads the other. Together
    // x = (1 + 0.02)/(1 - 0.0001) and y = 2 + 0.01*x. A single pass of one search each leaves x
    // fitted against a y that then moved by about 0.01.
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'pair',
      params: [sought('x', 0, 4), sought('y', 0, 4)],
      required: { x: '1 + 0.01*y', y: 'fy' },
      equations: [{ name: 'fy', expr: '2 + 0.01*x' }],
    });
    expect(validateSheet(doc).filter((w) => w.severity === 'error')).toEqual([]);
    const res = evaluateSheet(doc, dev);
    expect(res.warnings.filter((w) => w.rule === 'sheet-solve')).toEqual([]);
    expect(res.verdict?.verdict).toBe('feasible');
    const x = 1.02 / 0.9999;
    expect(Math.abs(res.values.x - x)).toBeLessThanOrEqual(1e-5);
    expect(Math.abs(res.values.y - (2 + 0.01 * x))).toBeLessThanOrEqual(1e-5);
  });

  /** x - (c*x - s*y + 1) and y - (s*x + c*y + 1), with c = 0.9 cos 1.35 and s = 0.9 sin 1.35, and
   *  where `z` is set, a third param z = 1 + 0.001*y that y reads by 0.001*z. Each one-unknown
   *  search moves its own unknown by s/(1 - c), about 1.1 times the other's last move, so repeated
   *  sweeps grow instead of settling. */
  const C = 0.9 * Math.cos(1.35);
  const S = 0.9 * Math.sin(1.35);
  const rotating = (z: boolean): FileSheet =>
    searching(
      ['x', 'y', ...(z ? ['z'] : [])].map((name) => sought(name, -1000, 1000, 'V')),
      { x: 'fx', y: 'fy', ...(z ? { z: 'fz' } : {}) },
      {
        equations: [
          { name: 'fx', expr: `${C}*x - ${S}*y + 1` },
          { name: 'fy', expr: `${S}*x + ${C}*y + 1${z ? ' + 0.001*z' : ''}` },
          ...(z ? [{ name: 'fz', expr: '0.5*z + 0.5 + 0.0005*y' }] : []),
        ],
      },
    );

  it('finds a pair that repeated sweeps cannot settle by a search inside a search, and says so', () => {
    // The pair has one answer, x = (1 - c - s)/((1 - c)^2 + s^2) and y = (1 - c + s)/((1 - c)^2 +
    // s^2). For each x, y's relation has one root, and x's relation read there is linear in x, so
    // the outer search brackets it. Each relation holds to its tolerance, 1e-6 of its 2 kV range.
    const res = evaluated(rotating(false), dev);
    expect(res.warnings.filter((w) => w.rule === 'sheet-solve')).toEqual([]);
    expect(res.verdict?.verdict).toBe('feasible');
    const det = (1 - C) ** 2 + S ** 2;
    const [x, y] = [(1 - C - S) / det, (1 - C + S) / det];
    const tol = SOLVE_TOL_REL * 2000;
    expect(Math.abs(res.values.x - (C * res.values.x - S * res.values.y + 1))).toBeLessThan(tol);
    expect(Math.abs(res.values.y - (S * res.values.x + C * res.values.y + 1))).toBeLessThan(tol);
    expect(Math.abs(res.values.x - x)).toBeLessThan(10 * tol);
    expect(Math.abs(res.values.y - y)).toBeLessThan(10 * tol);
    // Both search items carry the pair: x outside, y inside, as the document lists them.
    const nested = res.items
      ?.filter((i) => i.kind === 'search')
      .map((i) => (i.status === 'ok' && i.attributes?.kind === 'search' ? i.attributes : i));
    expect(nested).toEqual([
      expect.objectContaining({ settledInSet: false, nested: { outer: 'x', inner: 'y' } }),
      expect.objectContaining({ settledInSet: false, nested: { outer: 'x', inner: 'y' } }),
    ]);
  });

  it('reports a set of three too strongly dependent to settle, naming them and the last move', () => {
    // A set of more than two is settled by repeated sweeps. These grow by about a fifth in each
    // sweep instead of settling, so they are still inside their ranges after the last one.
    // Outcome 3: the members did not settle, never a value presented as an answer.
    const res = evaluated(rotating(true), dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(searchSaid(res)).toEqual([
      expect.stringMatching(
        new RegExp(
          `^x, y and z depend on one another, and the tool could not settle them\\. After ` +
            `${SOLVE_SWEEPS} passes they still move\\. [xyz] moved by \\S+\\sV in the last one\\.$`,
        ),
      ),
    ]);
  });

  /** A relation of a sheet over one of its block: P + c.Q = 1 above, Q = A/2 below, and the sheet sets A.
   *  The cubes are zero at P = 2/3 and at Q = 1/3 or 0.4. */
  const nested = (input: string, over: Partial<FileSheet> = {}): FileSheet => {
    const child = searching([sought('Q', 0, 1), { name: 'A', owner: 'spec', value: 0 }], {
      Q: 'A/2 + (Q - A/2)^3',
    });
    return around(
      'c',
      { ...child, provides: ['Q'] },
      {
        params: [sought('P', 0, 1), { name: 'A0', owner: 'spec', value: 0.8 }],
        required: { 'P + c.Q + (P + c.Q - 1)^3': 1 },
        ...over,
      },
      { params: { A: input } },
    );
  };

  it("solves a relation of a block inside its parent's when the child does not read the parent", () => {
    // A = 0.8 is fixed, so Q = 0.4 whatever P is, and P = 1 - Q = 0.6: a triangular pair.
    const res = evaluated(nested('A0'), dev);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values.c__Q).toBeCloseTo(0.4, 4);
    expect(res.values.P).toBeCloseTo(0.6, 4);
  });

  it('solves relations of a sheet and of its block that depend on each other, across levels', () => {
    // Wire A = P and the child's Q = P/2 reads the parent's unknown while the parent's
    // P = 1 - Q reads the child's. Q is found again at every trial value of P, which is exact:
    // P + P/2 = 1, so P = 2/3 and Q = 1/3. Nothing is refused, in validation or in evaluation.
    const doc = nested('P');
    expect(validated(doc).filter((w) => w.severity === 'error')).toEqual([]);
    const res = evaluated(doc, dev);
    expect(res.warnings.filter((w) => w.severity === 'error')).toEqual([]);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values.P).toBeCloseTo(2 / 3, 5);
    expect(res.values.c__Q).toBeCloseTo(1 / 3, 5);
  });

  it('solves the parent and child on a sheet that claims a range, too', () => {
    // A range claim sends the base run down a different path, and each range end solves both again.
    const file = nested('P');
    const A0: FileParam = { name: 'A0', owner: 'spec', value: 0.8, operatingRange: { max: 0.9 } };
    const res = ran({ ...file, params: [file.params![0], A0] }, dev);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values.P).toBeCloseTo(2 / 3, 5);
    expect(res.rangeEnds?.map((e) => [e.name, e.verdict?.verdict, e.solved.P])).toEqual([
      ['A0=lo', 'compliant', expect.closeTo(2 / 3, 5)],
      ['A0=hi', 'compliant', expect.closeTo(2 / 3, 5)],
    ]);
  });

  it('names the missing name a relation reads, and does not call it no solution', () => {
    // x is fitted through b, so it waits on z, and the relation of z reads a name nothing provides.
    // Nothing is searched: z is not determined, and x, which reads it, is withheld with it.
    const file = pair({ 'z + nope': 1, b: 'goal' });
    const res = evaluated(file, dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(searchSaid(res)).toEqual([
      'Nothing defines nope, which z + nope reads. Define nope, or change z + nope.',
    ]);
    expect(Object.keys(res.withheld ?? {})).toEqual(expect.arrayContaining(['z', 'x']));
  });

  it('finds a pair whose member reads its own param only through the other, by solving the other at each probe', () => {
    // x is constrained by y = T, but y = fe - x + 1 = 0.5*e + 1 does not move with x while e
    // stands still: it reads x only through e. A search of x with e held finds a relation that
    // does not depend on x. The pair is searched as a search inside a search: e = 2x at each probe
    // of x, so y = x + 1 = 5 gives x = 4 and e = 8.
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'both',
      params: [sought('x', 0, 10), { name: 'T', owner: 'spec', value: 5 }, sought('e', 0, 20)],
      required: { y: 'T', e: 'fe' },
      equations: [
        { name: 'fe', expr: '0.5*e + x' },
        { name: 'y', expr: 'fe - x + 1' },
      ],
    });
    const res = evaluateSheet(doc, dev);
    expect(res.warnings.filter((w) => w.rule === 'sheet-solve')).toEqual([]);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values.x).toBeCloseTo(4, 5);
    expect(res.values.e).toBeCloseTo(8, 5);
  });

  describe('in an older sheet', () => {
    const constrained = (
      constraint: object,
      bounds: { min?: number; max?: number } = { min: 0, max: 10 },
    ): SheetDoc =>
      olderForm({
        title: 'p',
        polarity: 'n',
        params: [
          { name: 'x', value: 1, ...bounds, ...constraint },
          { name: 'T', value: 5 },
        ],
        equations: [{ name: 'y', expr: '2*x + 1' }],
        checks: [],
      });

    it('fails closed on a HALF-WRITTEN design constraint instead of silently freezing the param', () => {
      // {lhs} without {rhs} fails the constrained() shape guard: without this check the param would be
      // neither swept nor solved — stuck at its authored value with the sheet reading feasible.
      const doc = constrained({ designConstraint: { lhs: 'y' } });
      expect(
        validateSheet(doc).some(
          (w) =>
            w.severity === 'error' && /design constraint needs both lhs and rhs/.test(w.message),
        ),
      ).toBe(true);
      const res = evaluateSheet(doc, dev);
      expect(res.verdict?.verdict).toBe('undetermined');
      expect(
        res.warnings.some((w) => /design constraint needs both lhs and rhs/.test(w.message)),
      ).toBe(true);
    });

    it('validation refuses a missing range and a constrained param that also carries solveFor', () => {
      const constraint = { designConstraint: { lhs: 'y', rhs: 'T' } };
      const refused = (doc: SheetDoc, by: RegExp) =>
        validateSheet(doc).some((w) => w.severity === 'error' && by.test(w.message));
      expect(refused(constrained(constraint, {}), /the range it is searched in/)).toBe(true);
      const both = constrained({ ...constraint, solveFor: 'y' });
      expect(refused(both, /keep one relation/)).toBe(true);
    });
  });
});

describe('values to find — what the search guarantees', () => {
  /** One value x to find on [lo, hi] whose relation is y = goal, with y the expression given. */
  const one = (expr: string, goal: number, lo: number, hi: number): FileSheet =>
    searching(
      [sought('x', lo, hi), { name: 'goal', owner: 'spec', value: goal }],
      { y: 'goal' },
      { equations: [{ name: 'y', expr }] },
    );
  /** Plain bisection of f on [lo, hi] until the bracket is `width` wide, the midpoint returned —
   *  the method the search replaced, written out so the two can be compared. */
  const bisect = (f: (x: number) => number, lo: number, hi: number, width: number): number => {
    const up = f(lo) < 0;
    while (hi - lo > width) {
      const mid = (lo + hi) / 2;
      if (f(mid) < 0 === up) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };

  it('lands where bisection does, to the tolerance, on a curved relation', () => {
    // x^3 + x = 3 has one real root; the search's interpolation steps and halving bisection both
    // close on it, the search in far fewer probes. Both answers sit within the final bracket of
    // SOLVE_TOL_REL x the 4-wide range around the same root.
    const res = evaluated(one('x^3 + x', 3, -1, 3), dev);
    expect(res.verdict?.verdict).toBe('feasible');
    const ref = bisect((x) => x ** 3 + x - 3, -1, 3, SOLVE_TOL_REL * 4);
    expect(Math.abs(res.values.x - ref)).toBeLessThanOrEqual(2 * SOLVE_TOL_REL * 4);
    // The closed form (Cardano) agrees with both.
    const q = 1.5;
    const root =
      Math.cbrt(q + Math.sqrt(q * q + 1 / 27)) + Math.cbrt(q - Math.sqrt(q * q + 1 / 27));
    expect(Math.abs(res.values.x - root)).toBeLessThanOrEqual(SOLVE_TOL_REL * 4);
  });

  it("resolves a small current in a wide range to its own precision, not the range's", () => {
    // A current searched from 1 nA to 1 mA with its root at 5 nA. A tolerance of 1e-6 of the span
    // is 1 nA, a fifth of the root. A range clear of zero is resolved relative to the root, so
    // each form of the relation lands within 1e-6 of 5 nA, curved or straight.
    const root = 5e-9;
    const forms: [string, (x: number) => number][] = [
      ['x^2', (x) => x * x],
      ['sqrt(x)', Math.sqrt],
      ['ln(x)', Math.log],
      ['1e3*x + 1e9*x^2', (x) => 1e3 * x + 1e9 * x * x],
    ];
    for (const [expr, f] of forms) {
      const res = evaluated(one(expr, f(root), 1e-9, 1e-3), dev);
      expect([expr, searchSaid(res)]).toEqual([expr, []]);
      expect(Math.abs(res.values.x / root - 1), expr).toBeLessThanOrEqual(SOLVE_TOL_REL);
    }
  });

  it('accepts a root that its relation resolves only to its own rounding', () => {
    // x is 100 fA added to 2 mA, so a step of 1e-6 of x moves the relation by less than one unit
    // in the last place. Its slope there reads zero. A crossing a few units wide is still the
    // root, read within the relation's rounding, and never a step that proves no solution.
    const r = 1e-13;
    for (let k = -8; k <= 8; k++) {
      const T = (2e-3 + r) * 1.1 * (1 + k * 1.3e-16);
      const res = evaluated(one('(2e-3 + x)*1.1', T, 1e-15, 1e-3), dev);
      expect([k, searchSaid(res)]).toEqual([k, []]);
      expect([k, res.verdict?.verdict]).toEqual([k, 'feasible']);
    }
  });

  it('finds the current of a device before a param that reads its gm, where a param of the sheet is also named gm', () => {
    // The relation exp(20*A) = exp(10 + 50*M1.gm) reads the gm of the transistor, which is 10 x I and
    // not the typed value `gm`. So I is found first, at 2e-5 A, although A comes first in the file, and A
    // is 0.5 + 50*2e-4/20 = 0.5005.
    const file = oneTransistor(
      { ...wired('M1', 'n', 'd g gnd gnd'), L: 0.5e-6, id: 'I', gm_id: 10 },
      {
        params: [
          { name: 'gm', owner: 'spec', value: 1 },
          sought('A', 0, 1),
          sought('I', 1e-6, 1e-4),
        ],
        imposed: { d: 0.6, g: 'find' },
        required: { 'exp(20*A)': 'exp(10 + 50*M1.gm)', 'I*1e5': 2 },
      },
    );
    const res = evaluated(file, dev);
    expect(res.solve).toEqual({ kind: 'settled' });
    expect(res.values.I).toBeCloseTo(2e-5, 9);
    expect(Math.abs(res.values.A - 0.5005)).toBeLessThanOrEqual(SOLVE_TOL_REL);
  });

  it("settles a dependent pair to its root in the param's terms, even on a steep relation", () => {
    // a: exp(20a) = exp(10 + 0.7b), b: b = 0.3 + 0.01*a, so a = 0.5 + 0.035b and the pair's
    // root is a = (0.5 + 0.035*0.3)/(1 - 0.035*0.01). After two sweeps a still sits about 2.5e-6
    // of its range off that root, which only the tolerance — SOLVE_TOL_REL of the range by the
    // slope — sends round a third sweep: three times looser and the set stops there, short of the
    // 1e-6 a must land within. A tolerance in the relation's units (a fraction of the
    // exponential's spread across the range) let a stop percent-level away.
    const file = searching([sought('a', 0, 1), sought('b', 0, 1)], {
      'exp(20*a)': 'exp(10 + 0.7*b)',
      b: '0.3 + 0.01*a',
    });
    const res = evaluated(file, dev);
    expect(searchSaid(res)).toEqual([]);
    expect(res.verdict?.verdict).toBe('feasible');
    const a = (0.5 + 0.035 * 0.3) / (1 - 0.035 * 0.01);
    expect(Math.abs(res.values.a - a)).toBeLessThanOrEqual(SOLVE_TOL_REL);
    expect(Math.abs(res.values.b - (0.3 + 0.01 * a))).toBeLessThanOrEqual(SOLVE_TOL_REL);
  });

  it('finds a pair in which each value moves the other by a fifth of its own move', () => {
    // a = 0.05 + k(b - 0.5) and b = 0.95 + k(a - 0.5) with k = 0.2236.
    const k = 0.2236;
    const file = searching([sought('a', 0, 1), sought('b', 0, 1)], {
      a: `0.05 + ${k}*(b - 0.5)`,
      b: `0.95 + ${k}*(a - 0.5)`,
    });
    const res = evaluated(file, dev);
    expect(searchSaid(res)).toEqual([]);
    expect(res.verdict?.verdict).toBe('feasible');
    const a = (0.05 + 0.45 * k - 0.5 * k * k) / (1 - k * k);
    expect(Math.abs(res.values.a - a)).toBeLessThanOrEqual(2 * SOLVE_TOL_REL);
    expect(Math.abs(res.values.b - (0.95 + k * (a - 0.5)))).toBeLessThanOrEqual(2 * SOLVE_TOL_REL);
  });

  it('reads the slope at an exact root from just beside it, not from the bracket around it', () => {
    // The relation 100(A - B)^3 + 0.01(A - B) is hit exactly at A = B = 0.5 by the first halving of
    // the search, while the bracket still spans half the range. Across it the slope is 25, and at the
    // root it is 0.01. B then moves by 1e-4. By the slope at the root, that leaves A far outside its
    // tolerance, and A is searched again. By the slope across the bracket, A would pass where it is.
    const file = searching(
      ['A', 'B', 'C'].map((name) => sought(name, 0, 1)),
      {
        '100*(A - B)^3 + 0.01*(A - B)': 0,
        '2*B': '1.0002 + 0.001*(C - 0.5)',
        '2*C': '1 + 0.001*(A - 0.5)',
      },
    );
    const res = evaluated(file, dev);
    expect(res.solve).toEqual({ kind: 'settled' });
    expect(res.values.B).toBeCloseTo(0.5001, 6);
    expect(Math.abs(res.values.A - res.values.B)).toBeLessThanOrEqual(2 * SOLVE_TOL_REL);
  });

  it('settles a solvable set the same way whichever member the document lists first', () => {
    // Each set has one answer inside every range, and in each some member finds nothing on the
    // first sweep while members it reads still sit at the middle of their ranges: a = 2b - 1.5
    // has no root with b at 0.5; V's relation none with s at 0.5 (a tail node and split shaped
    // like the 5T's); sqrt(b - 0.7) does not evaluate at all with b at 0.5; and in the set of
    // three, c = 3a - 0.2 has none with a at 0.5 either. A member that finds nothing is searched
    // again once others have landed, so every order settles, and settles to the rule: each
    // member's relation, read from the result, within SOLVE_TOL_REL of its range (every relation
    // here has a slope of 1 in its own param).
    /** Each value with its range, and the two sides of its relation. */
    type Row = [name: string, min: number, max: number, left: string, right: string | number];
    type Case = [Row[], Record<string, (v: Record<string, number>) => number>];
    const cases: Case[] = [
      [
        [
          ['a', 0, 1, 'a', '2*b - 1.5'],
          ['b', 0, 1, 'b', '0.8 + 0.001*a'],
        ],
        { a: (v) => v.a - (2 * v.b - 1.5), b: (v) => v.b - (0.8 + 0.001 * v.a) },
      ],
      [
        [
          ['V', 0.1, 0.8, 'V + 0.5*(s - 0.5)*10', '0.9'],
          ['s', 0, 1, 's', '0.6 + 0.01*V'],
        ],
        { V: (v) => v.V + 5 * (v.s - 0.5) - 0.9, s: (v) => v.s - (0.6 + 0.01 * v.V) },
      ],
      [
        [
          ['a', 0, 1, 'sqrt(b - 0.7) + a', '0.4'],
          ['b', 0, 1, 'b', '0.8 + 0.01*a'],
        ],
        { a: (v) => Math.sqrt(v.b - 0.7) + v.a - 0.4, b: (v) => v.b - (0.8 + 0.01 * v.a) },
      ],
      [
        [
          ['a', 0, 1, 'a', '2*b - 1.5'],
          ['b', 0, 1, 'b', '0.8 + 0.001*a + 0.001*c'],
          ['c', 0, 1, 'c', '3*a - 0.2'],
        ],
        {
          a: (v) => v.a - (2 * v.b - 1.5),
          b: (v) => v.b - (0.8 + 0.001 * v.a + 0.001 * v.c),
          c: (v) => v.c - (3 * v.a - 0.2),
        },
      ],
    ];
    const orders = <T>(xs: T[]): T[][] =>
      xs.length <= 1
        ? [xs]
        : xs.flatMap((x, i) =>
            orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r]),
          );
    for (const [params, relation] of cases)
      for (const order of orders(params)) {
        const r = evaluated(
          searching(
            order.map(([name, min, max]) => sought(name, min, max)),
            Object.fromEntries(order.map(([, , , left, right]) => [left, right])),
          ),
          dev,
        );
        const label = order.map(([name]) => name).join('');
        expect([label, searchSaid(r)]).toEqual([label, []]);
        expect([label, r.verdict?.verdict]).toEqual([label, 'feasible']);
        for (const [name, min, max] of order)
          expect([
            label,
            name,
            Math.abs(relation[name](r.values)) <= SOLVE_TOL_REL * (max - min),
          ]).toEqual([label, name, true]);
      }
  });

  it('finds a pair whose inner member has a root over part of the outer range only, in either document order', () => {
    // a = 2b - 1.5 and b = 0.8 + 0.1a have one answer inside both ranges (a = 0.125, b = 0.8125).
    // With b outside, a's relation has a root only for b from 0.75 to 1: the low end of b's range
    // gives no number, and the search steps in from it to where a is found. With a outside, b is
    // found at every probe. Both orders land on the answer.
    const [a, b] = [sought('a', 0, 1), sought('b', 0, 1)];
    for (const params of [
      [a, b],
      [b, a],
    ]) {
      const res = evaluated(searching(params, { a: '2*b - 1.5', b: '0.8 + 0.1*a' }), dev);
      expect(searchSaid(res)).toEqual([]);
      expect(res.verdict?.verdict).toBe('feasible');
      expect(Math.abs(res.values.a - 0.125)).toBeLessThan(1e-5);
      expect(Math.abs(res.values.b - 0.8125)).toBeLessThan(1e-5);
    }
  });

  it('names the member that was outside where the pair was found with the roles swapped', () => {
    // Neither is a node voltage nor in volts, so s goes outside first. V's relation has a root only
    // for s from about 0.52 to 0.66, and the first probes of s miss it, so s's search finds nothing.
    // With V outside, s is found at every probe. The cubes keep the algebra out.
    const res = evaluated(
      searching([sought('s', 0, 1), sought('V', 0.1, 0.8)], {
        '2*s + s^3/100': '1.2 + 0.02*V + V^3/1000',
        'V + 0.5*(s - 0.5)*10 + (V^3 + s^3)/100': 0.9,
      }),
      dev,
    );
    expect(res.verdict?.verdict).toBe('feasible');
    const items = (res.items ?? []).filter((i) => i.kind === 'search');
    expect(items).toHaveLength(2);
    for (const i of items)
      expect(i).toMatchObject({ attributes: { nested: { outer: 'V', inner: 's' } } });
    expect(describeItem(items[0]).lines).toContain(
      'At each value of V that it tried, it searched for s.',
    );
  });

  /** Two values from 0 to 10 whose relations no pair of values meets, so the search inside finds nothing at
   *  each trial value of the one outside, and no more with the roles swapped. */
  const never = (over: Partial<FileSheet> = {}): FileSheet =>
    searching(
      [sought('A', 0, 10), sought('B', 0, 10)],
      { 'A + B + (A^3 + B^3)/1000': 50, 'B - A + (B^3 - A^3)/1000': 30 },
      over,
    );

  it('says where and why the inner search of a pair found nothing, and never calls it no solution', () => {
    const res = evaluated(never(), dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    const a = res.items?.find((i) => i.kind === 'search' && i.name === 'A');
    expect(a).toMatchObject({
      status: 'failed',
      cause: {
        kind: 'cannot-evaluate',
        data: { unevaluable: { member: { nested: { inner: 'B' } }, at: { where: 'nowhere' } } },
      },
    });
    const at =
      a?.status === 'failed' && a.cause.kind === 'cannot-evaluate'
        ? a.cause.data.unevaluable?.at
        : undefined;
    const points = at?.where === 'nowhere' ? at.points : [];
    expect(points.map((p) => p.x)).toEqual([0, 5, 10]);
    for (const p of points)
      expect(p.failed).toEqual([
        {
          ref: { kind: 'search', path: [], name: 'B' },
          cause: expect.objectContaining({ kind: 'none-in-range' }),
        },
      ]);
    expect(a && describeItem(a).lines).toEqual([
      'The tool could not calculate the circuit at any A that it tried, from 0 to 10.',
      'At A = 5, the tool found no B that meets A + B + (A^3 + B^3)/1000 = 50.',
      'At B = 10, A + B + (A^3 + B^3)/1000 is 16.1.',
      'A and B depend on each other, so each try of A takes a whole search for B.',
      'The tool also searched the pair with B outside and A inside, and found nothing that way either.',
    ]);
    expect(res.items?.find((i) => i.kind === 'search' && i.name === 'B')).toMatchObject({
      status: 'withheld',
      on: [{ kind: 'search', name: 'A', cause: 'cannot-evaluate' }],
    });
  });

  it('names the inner search, not an equation that fails at its last trial value, as what stopped the outer one', () => {
    // TT gives no number at the high end of either range, where the inner search ends. The outer
    // relation does not read TT: what stops it is that no value inside meets the other relation.
    const TT = { name: 'TT', expr: 'sqrt(5 - A) + sqrt(5 - B)' };
    const res = evaluated(never({ equations: [TT] }), dev);
    const outer = res.items?.find((i) => i.kind === 'search' && i.status === 'failed');
    const at =
      outer?.status === 'failed' && outer.cause.kind === 'cannot-evaluate'
        ? outer.cause.data.unevaluable?.at
        : undefined;
    const points = at?.where === 'nowhere' ? at.points : [];
    expect(points).toHaveLength(3);
    const inner = outer?.name === 'A' ? 'B' : 'A';
    for (const p of points) expect(p.failed.map((f) => f.ref.name)).toEqual([inner]);
    expect(outer && describeItem(outer).lines.join(' ')).not.toMatch(/TT/);
  });

  it('takes a root that sits on an end of the range, a rounding error to the wrong side, as the root', () => {
    // x + 0.2 - 0.3 reads 5.6e-17 at x = 0.1, the same sign as at the other end: the sign test
    // alone calls that no solution. Within its tolerance of zero by the slope there, it is the root.
    const res = evaluated(one('x + 0.2', 0.3, 0.1, 1), dev);
    expect(searchSaid(res)).toEqual([]);
    expect(res.values.x).toBe(0.1);
  });

  it('refuses a jump however large one end of the range reads', () => {
    // A step of 2e-3 across the target, with the far end reading 1e3: a tolerance scaled by the
    // relation's range would call the step a root. Beside the step the relation is flat, so the
    // slope just outside the final bracket gives no room for its height.
    const res = evaluated(one('(x < 0.5 ? -0.001 : 0.001) + (x > 0.99 ? 1000 : 0)', 0, 0, 1), dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(searchSaid(res)).toEqual([
      expect.stringMatching(/ The difference changes its sign at x = 0\.5 without reaching zero\./),
    ]);
  });

  it('tells a symmetric relation from one that does not depend on its param by its middle', () => {
    // (x - 0.5)^2 + 0.01 reads 0.26 at both ends, to the last bit, but 0.01 at the middle. So it depends on
    // x, and it is never reported as not depending on it. The middle comes closest, so a wider range is no
    // help.
    const [said] = searchSaid(evaluated(one('(x - 0.5)^2 + 0.01', 0, 0, 1), dev));
    expect(said).toBe(
      'The tool found no x that meets y = goal. It is closest at x = 0.5, where y is 0.01, and goal is 0. ' +
        'The tool read 17 values from 0 to 1, the range of x in the sheet.',
    );
  });

  it('takes a root on either end of the range, whichever reads nearer zero', () => {
    // min(1e4(1.0000001 - x), 1e-4 + 0.01x) reads 1e-4 at x = 0 and 1e-3 at x = 1, the same sign,
    // but it is steep at x = 1 and its root lies 1e-7 beyond it: within the tolerance there. The
    // end reading the smaller value is not the one that holds the root.
    const res = evaluated(one('min(1e4*(1.0000001 - x), 1e-4 + 0.01*x)', 0, 0, 1), dev);
    expect(searchSaid(res)).toEqual([]);
    expect(res.values.x).toBe(1);
  });

  it('accepts a root beside a kink, where one side of the crossing is ten times shallower', () => {
    // y = x - r above the kink at 0.3 and 0.1(x - 0.3) + (0.3 - r) below it, with the root r
    // 0.2 of a tolerance above the kink. Read only on the shallow side, the slope beside the
    // crossing would leave the root no room and call the kink a step; read on both sides, the
    // steep one is the relation's own.
    const r = 0.3 + 0.2e-6;
    const res = evaluated(one(`x < 0.3 ? 0.1*(x - 0.3) + (0.3 - ${r}) : (x - ${r})`, 0, 0, 1), dev);
    expect(searchSaid(res)).toEqual([]);
    expect(Math.abs(res.values.x - r)).toBeLessThanOrEqual(SOLVE_TOL_REL);
  });

  it('steps round a stretch that does not evaluate on either side, or over two, and finds the root', () => {
    // Each relation changes sign across [0, 1] and does not evaluate on the stretches named. The
    // first: the search's first probe lands in (0.8, 0.87), and only the half toward x = 0 still
    // changes sign, with the root at 0.3. The other two have the root between two stretches; the
    // halving from the first probe steps over the gap that holds it, and the search between the
    // two points it found then lands in it.
    const NaN_ = 'sqrt(-1)';
    const holes = (stretches: [number, number][], expr: string): string =>
      `${stretches.map(([a, b]) => `(x > ${a} and x < ${b})`).join(' or ')} ? ${NaN_} : (${expr})`;
    for (const [stretches, expr, root] of [
      [[[0.8, 0.87]], 'x < 0.3 ? (x - 0.3)/0.3 : 0.2*(x - 0.3)/0.7', 0.3],
      [
        [
          [0.2, 0.3],
          [0.45, 0.55],
        ],
        'x < 0.4 ? (x - 0.4)/0.4 : (x - 0.4)/0.6',
        0.4,
      ],
      [
        [
          [0.45, 0.55],
          [0.7, 0.8],
        ],
        'x < 0.6 ? (x - 0.6)/0.6 : (x - 0.6)/0.4',
        0.6,
      ],
    ] as [[number, number][], string, number][]) {
      const res = evaluated(one(holes(stretches, expr), 0, 0, 1), dev);
      expect([root, searchSaid(res)]).toEqual([root, []]);
      expect([root, Math.abs(res.values.x - root) <= SOLVE_TOL_REL]).toEqual([root, true]);
    }
  });

  it('says it could not follow a crossing inside a stretch that does not evaluate, naming the stretch', () => {
    // The root 0.45 lies inside (0.4, 0.5), where the relation does not evaluate. The sign change
    // across the range is evidence of a root, so this is not no solution; the search could not
    // reach it, and says between which points it lies.
    const res = evaluated(one('x > 0.4 and x < 0.5 ? sqrt(-1) : (x - 0.45)', 0, 0, 1), dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(searchSaid(res)).toEqual([
      expect.stringMatching(
        /between 0\.4 and 0\.5 meets y = goal\. The tool could not calculate the circuit at the values that it tried there\. At x = \S+, y gives no number\./,
      ),
    ]);
  });

  it('accepts a kink less than a tolerance from a range end, where only its shallow side can be read', () => {
    // The kink sits 0.8 of a tolerance below x = 1 and the root 0.2 above the kink, on the steep
    // side; below the kink the relation is five times shallower. The bracket closes against the
    // end, so beside it only the shallow side can be read, and that slope alone would call the
    // crossing a step. Halving the bracket a few more times brings the reading within tolerance,
    // as it never would beside a step.
    const k = 1 - 0.8e-6;
    const r = k + 0.2e-6;
    const res = evaluated(
      one(`x < ${k} ? 0.2*(x - ${k}) + (${k} - ${r}) : (x - ${r})`, 0, 0, 1),
      dev,
    );
    expect(searchSaid(res)).toEqual([]);
    expect(Math.abs(res.values.x - r)).toBeLessThanOrEqual(SOLVE_TOL_REL);
  });

  it('refuses a step right at either end of the range, where one side of the bracket lies outside it', () => {
    for (const expr of ['x < 3e-7 ? -0.5 : 1', 'x < 0.9999997 ? -1 : 0.5']) {
      const res = evaluated(one(expr, 0, 0, 1), dev);
      expect(res.verdict?.verdict).toBe('undetermined');
      expect(searchSaid(res)).toEqual([
        expect.stringMatching(
          / The difference changes its sign at x = \S+ without reaching zero\./,
        ),
      ]);
    }
  });

  it('claims no proof where a range holds an even number of roots', () => {
    // Two roots, 0.51 and 0.55. The search reads x = 0.5 and x = 0.5625, and the relation has one sign at both.
    const res = evaluated(one('(x - 0.51)*(x - 0.55)', 0, 0, 1), dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    const [said] = searchSaid(res);
    expect(said).toMatch(/ It is closest at x = 0\.5, where y is 5e-4, and goal is 0\./);
    expect(said).not.toMatch(/no solution|prove/);
  });

  it('reports a range that evaluates only between its probes as not shown, never as no solution', () => {
    // The relation evaluates only on [0.3003, 0.3004], with a root at 0.30035. The ends and the middle all
    // fail, which shows nothing about the stretch between them.
    const res = evaluated(
      one('x >= 0.3003 and x <= 0.3004 ? x - 0.30035 : sqrt(-1)', 0, 0, 1),
      dev,
    );
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(searchSaid(res)).toEqual([
      expect.stringMatching(
        /^The tool could not calculate the circuit at any x that it tried, from 0 to 1\./,
      ),
    ]);
  });

  it('prints the relation as the sheet writes it', () => {
    const res = evaluated(one('x', 0, 0, 1), dev);
    expect(res.warnings).toEqual([]);
    const file = { ...one('x', 0, 0, 1), required: { '2*x^3 + x': 'goal/2 + 5' } };
    expect(searchSaid(evaluated(file, dev))[0]).toContain(
      'no x that meets 2*x^3 + x = goal/2 + 5.',
    );
  });

  it('refuses a relation that does not move with the value to find', () => {
    // goal - 1 never reads x, and x - x cancels it. Whatever they read is the same at every x, so a
    // search would land on an end of the range and call it found.
    for (const expr of ['goal', 'x - x + goal']) {
      const res = evaluated(one(expr, 1, 0, 1), dev);
      expect(res.verdict?.verdict).toBe('undetermined');
      expect(res.values).not.toHaveProperty('x');
      expect(searchSaid(res)).toEqual([
        expect.stringMatching(/^y is one too many.* No statement gives x/),
      ]);
    }
  });
});

describe('a solve reads only a child whose own solve landed', () => {
  /** A block whose value Q its own relation sets from its input A, inside a sheet that searches for P. */
  const inside = (setsQ: Record<string, string>, relation: string): FileSheet => {
    const child = searching([{ name: 'A', owner: 'spec', value: 0 }, sought('Q', 0, 1)], setsQ);
    return around(
      'c',
      { ...child, provides: ['Q'] },
      { params: [sought('P', 0, 1)], required: { [relation]: 0 } },
      { params: { A: 'P' } },
    );
  };

  it('steps round a band where a child does not solve, and finds the root beyond it', () => {
    // The child solves Q = 0.5 except for A in (0.45, 0.55), where it has no solution and so
    // publishes nothing. The parent's relation changes sign across [0, 1] with its root at
    // P = 0.8; the search's first halving lands on 0.5, inside the band. A sign change is evidence
    // of a root, so the search halves from that point toward each end to where the relation
    // evaluates again, keeps the half that still changes sign, and lands on 0.8.
    const file = inside(
      { '2*Q + (Q - 0.5)^3': 'A > 0.45 and A < 0.55 ? 10 : 1' },
      '(P < 0.8 ? (P - 0.8)/0.8 : (P - 0.8)/0.2) + c.Q - 0.5',
    );
    const res = evaluated(file, dev);
    expect(res.warnings.filter((w) => w.severity === 'error')).toEqual([]);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(Math.abs(res.values.P - 0.8)).toBeLessThanOrEqual(SOLVE_TOL_REL);
  });

  it('reports the budget, not no solution, when it runs out inside the last probe a decision rests on', () => {
    // P + 1 has no root in [0, 1], and the search's last probe reads the slope beside the far end
    // to see whether that end is a root. The child chain under P is cheap everywhere (each level's
    // root sits exactly at its low end) except within 0.1 of P = 1, where it nests a real solve
    // eight levels deep — so that one probe runs the budget out inside the child, which then
    // publishes nothing. That probe says nothing about the far end, and the search says the budget
    // ran out; it does not report the no-root it had nearly shown.
    const child = nest(8, 'IN > 0 ? IN + X : 0', (right) => `IN > 0 ? ${right} : 1`);
    const said = searchSaid(
      evaluated(
        around(
          'c',
          child,
          { params: [sought('P', 0, 1)], required: { 'P + 1 + 0*c.X': 0 } },
          { params: { IN: 'P > 0.9 and P < 1 ? P : 0' } },
        ),
        dev,
      ),
    );
    expect(said.length).toBeGreaterThan(0);
    for (const m of said) {
      expect(m).toMatch(/The tool stopped at its limit of \d+ calculations/);
      expect(m).not.toMatch(/found no /);
    }
  });

  it('reports a budget that runs out in a nested chain as the budget, at every level', () => {
    // Eight levels, each solving X with a relation that reads its child's X. The nesting multiplies
    // past the shared budget. Every level says that the engine reached its limit, and none says that
    // it found no solution, though the children it read stopped publishing when they ran out. The
    // child's input carries a trace of the parent's own input, so no child input recurs from one
    // search to the next, and no answer found before is read back.
    const res = evaluated(nest(8, 'X + IN/1000'), dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    // The levels below each ran out inside the top's probes; the top's own X was not found, so the
    // block that reads it is not evaluated in the result, and what its probes said of it is not
    // reported — what is left is the top's failure, which says the budget.
    const solve = res.warnings.filter((w) => w.rule === 'sheet-solve').map((w) => w.message);
    expect(solve).toHaveLength(1);
    for (const m of solve) {
      expect(m).toMatch(/The tool stopped at its limit of \d+ calculations/);
      expect(m).not.toMatch(/found no solution|could not be followed/);
    }
    expect(res.solve).toMatchObject({ kind: 'not-settled', why: 'budget' });
    expect(res.withheld).toMatchObject({ X: 'X', c0__X: 'X' });
    expect(res.blocks?.[0]).toMatchObject({ name: 'c0', provides: {}, checks: [] });
  });

  it('finds the real root where a failed child would have shown it phantom ones', () => {
    // The child solves Q = A/2 + 0.8 in [0, 1], which has no solution for A > 0.4. The parent's
    // relation c.Q + (P < 0.4 ? P/2 - 1 : (0.6 - P)(0.8 - P) - 1) has a real root at P = 0.2 and
    // two more at 0.6 and 0.8 that exist only on the numbers a failed child solve left behind. The
    // failed child publishes nothing, so the parent's relation does not evaluate there, the search
    // steps in from that end, and lands on 0.2.
    const file = inside(
      { 'Q + (Q - A/2 - 0.8)^3': 'A/2 + 0.8' },
      'c.Q + (P < 0.4 ? P/2 - 1 : (0.6 - P)*(0.8 - P) - 1)',
    );
    const res = evaluated(file, dev);
    expect(res.warnings.filter((w) => w.severity === 'error')).toEqual([]);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values.P).toBeCloseTo(0.2, 5);
    expect(res.values.c__Q).toBeCloseTo(0.9, 5);
  });
});

describe('givens region — the region a device must operate in', () => {
  /** M1 at gm/ID `gmId` with its drain at `vds`, stating `region`, or none where it is undefined.
   *  `vd` adds to the param that sets the drain voltage. */
  const device = (
    region: unknown,
    vds: number,
    gmId = 12,
    extra: Partial<FileSheet> = {},
    vd: object = {},
  ): FileSheet =>
    oneTransistor(
      { L: 0.5e-6, id: 10e-6, gm_id: gmId, vds: 'V_d', region },
      { params: [{ name: 'V_d', owner: 'spec', value: vds, unit: 'V', ...vd }], ...extra },
    );
  /** The drain voltage as a choice that a sweep moves. */
  const SWEPT = { owner: 'choice', range: { min: 0.05, max: 1.2 } };
  const region = (res: Pick<SheetResult, 'blocks'>) =>
    m1Of(res).checks.find((c) => c.id === 'region');
  /** What a reader is shown for the region check of the transistor at `path`. */
  const shown = (res: SheetResult, ...path: string[]) => {
    if (!path.length) path = ['M1'];
    const item = res.items?.find(
      (i) => i.kind === 'requirement' && i.name === 'region' && i.path.join() === path.join(),
    );
    const text = describeItem(item!);
    for (const l of [...text.segments, ...(text.fix ? [text.fix] : [])])
      expect(standardProblems(l)).toEqual([]);
    return { lines: text.lines, fix: text.fix && lineText(text.fix) };
  };

  it('adds a physical check that |vds| clears vdsat, read from the sizing, and it passes in saturation', () => {
    const res = ran(device('saturation', 0.6), dev);
    const r = region(res);
    expect(r).toMatchObject({
      kind: 'physical',
      op: '>=',
      text: 'abs(vds) >= vdsat',
      status: 'pass',
    });
    expect(r?.lhsValue).toBe(0.6);
    expect(r?.rhsValue).toBe(res.values.M1__vdsat);
    expect(r?.margin).toBeCloseTo(0.6 - res.values.M1__vdsat, 12);
    expect(res.verdict?.verdict).toBe('feasible');
    // Only the transistor's own check list carries it; the sheet has none.
    expect(res.checks).toEqual([]);
  });

  it('does not size a device whose drain voltage points against the table’s vds axis', () => {
    // A table whose vds axis starts above zero, as a coarse export's does: a drain stated below the
    // source lies beyond what the table holds — the device is reverse-biased, drain and source the
    // other way round, which the table does not characterize. It is not sized, in either region,
    // and the point has no answer.
    const above = generateDemoDevice({ vds: { min: 0.05, max: 1.2, step: 0.05 } });
    for (const which of ['saturation', 'triode']) {
      const res = ran(device(which, -0.5), above);
      expect([which, m1Of(res).sizing?.outside?.map((r) => [r.quantity, r.asked])]).toEqual([
        which,
        [['vds', -0.5]],
      ]);
      expect(region(res)?.status).toBe('na');
      expect(res.verdict?.verdict).toBe('undetermined');
    }
    // The same magnitude the right way round is the ordinary comparison.
    expect(region(ran(device('saturation', 0.5), above))?.status).toBe('pass');
    // The drain voltage of a p-channel transistor has the sign of its table, so on a signed PMOS export
    // the design may write it with a sign or without.
    const signed = signedMirrorDemo(above);
    const pmos = (vds: number): FileSheet => {
      const file = device('saturation', vds);
      return { ...file, transistors: [{ ...file.transistors![0], type: 'p' }] };
    };
    for (const vds of [-0.5, 0.5]) {
      const res = ran(pmos(vds), signed);
      expect(m1Of(res).sizing?.bias?.vds).toBe(-0.5);
      expect(region(res)?.status).toBe('pass');
    }
  });

  it('fails, and the design with it, where the given drain voltage pushes the device out of saturation', () => {
    const res = ran(device('saturation', 0.1), dev);
    const r = region(res);
    expect(r?.status).toBe('fail');
    expect(r?.margin).toBeCloseTo(0.1 - res.values.M1__vdsat, 12);
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(bindingCheck(res)?.id).toBe('M1.region');
  });

  it('checks a switch the other way: |vds| at or under vdsat in triode', () => {
    // At gm/ID 4 the device is in strong inversion, with a vdsat far above the 50 mV it is asked
    // to drop.
    const res = ran(device('triode', 0.05, 4), dev);
    const r = region(res);
    expect(r).toMatchObject({ op: '<=', text: 'abs(vds) <= vdsat', status: 'pass' });
    expect(r?.margin).toBeCloseTo(res.values.M1__vdsat - 0.05, 12);
    expect(res.verdict?.verdict).toBe('feasible');
    // The same switch asked to sit in saturation fails.
    expect(region(ran(device('saturation', 0.05, 4), dev))?.status).toBe('fail');
  });

  it('gives no verdict on a drain voltage a short table does not hold', () => {
    // This table's vds axis starts at 0.3 V. Read at 0.3 V the device would pass; at the 0.05 V
    // the design asks for, the table says nothing. The device is not sized and the region check
    // reads na — neither the pass the edge would give nor a failure nobody measured.
    const short = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.3 } });
    const res = ran(device('saturation', 0.05), short);
    expect(m1Of(res).sizing?.outside).toEqual([
      { device: 'givens', quantity: 'vds', asked: 0.05, held: [0.3, 1.2] },
    ]);
    expect(region(res)?.status).toBe('na');
    expect(res.verdict?.verdict).toBe('undetermined');
  });

  it('reads the magnitude of a signed drain voltage', () => {
    // A signed-export PMOS sweeps vds negative; -0.6 V is as far from saturation's edge as 0.6.
    const signed = signedMirrorDemo(dev);
    const res = ran(device('saturation', -0.6), signed);
    expect(region(res)?.lhsValue).toBe(0.6);
    expect(region(res)?.status).toBe('pass');
  });

  it('reads na on a table with no vdsat column, which a hard check fails closed on', () => {
    // An na hard check leaves the design undetermined, as any physical check that cannot be read
    // does; the run itself raises no error.
    const res = ran(device('saturation', 0.6), withoutColumns(dev, ['vdsat']));
    const r = region(res);
    expect(r?.status).toBe('na');
    expect(r?.detail).toBe('the table has no vdsat column');
    expect(res.warnings.filter((w) => w.severity === 'error')).toEqual([]);
    expect(res.verdict?.verdict).toBe('undetermined');
    // The side the check does have is shown, and the missing one is the one that is named.
    expect(r?.lhsValue).toBe(0.6);
    expect(shown(res)).toEqual({
      lines: [
        'The engine cannot test the region of transistor M1.',
        'vdsat of transistor M1 gives no number.',
      ],
      fix: undefined,
    });
  });

  it('requires saturation of a device that states no region, exactly as one that states it', () => {
    for (const vds of [0.6, 0.1]) {
      const stated = ran(device('saturation', vds), dev);
      const omitted = ran(device(undefined, vds), dev);
      expect(region(omitted), String(vds)).toEqual({ ...region(stated), byDefault: true });
      expect(omitted.verdict?.verdict, String(vds)).toBe(stated.verdict?.verdict);
    }
    expect(ran(device(undefined, 0.6), dev).verdict?.verdict).toBe('feasible');
    expect(ran(device(undefined, 0.1), dev).verdict?.verdict).toBe('non-compliant');
  });

  it('says that saturation is the default where a sheet that states no region fails on it', () => {
    const omitted = shown(ran(device(undefined, 0.1), dev));
    expect(omitted.lines[0]).toBe('The region check of transistor M1 fails.');
    expect(omitted.lines.at(-1)).toBe(
      'The sheet states no region for transistor M1, so the tool requires saturation.',
    );
    expect(omitted.fix).toBe(
      'Set region of transistor M1 to triode or none if the design does not need saturation.',
    );
    // A sheet that states saturation asked for it, so nothing is said about a default.
    const stated = shown(ran(device('saturation', 0.1), dev));
    expect(stated.lines).toEqual(omitted.lines.slice(0, -1));
    expect(stated.fix).toBeUndefined();
  });

  it('leaves a sheet that states no region undetermined on a table with no vdsat column, with both ways out', () => {
    const table = withoutColumns(dev, ['vdsat']);
    const res = ran(device(undefined, 0.6), table);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(shown(res)).toEqual({
      lines: [
        'The engine cannot test the region of transistor M1.',
        'vdsat of transistor M1 gives no number.',
        'The sheet states no region for transistor M1, so the tool requires saturation.',
      ],
      fix: 'Load a table that holds a column for vdsat, or set region of transistor M1 to none.',
    });
    expect(ran(device('none', 0.6), table).verdict?.verdict).toBe('feasible');
  });

  it('adds no check where the sheet states that it requires no region', () => {
    for (const vds of [0.6, 0.1]) {
      const res = ran(device('none', vds), dev);
      expect(region(res), String(vds)).toBeUndefined();
      expect(res.verdict?.verdict, String(vds)).toBe('feasible');
    }
    const swept = device('none', 0.6, 12, {}, SWEPT);
    expect(sweepSheet(linesOfFile(swept), 'V_d', dev, 3).checks).toEqual([]);
  });

  it('adds no check to a diode-connected device, by its flag or by its wires alone', () => {
    const params: FileParam[] = [
      { name: 'L', owner: 'choice', value: 0.5e-6, range: { min: 0.2e-6, max: 1e-6 } },
    ];
    const flagged = oneTransistor({ L: 'L', id: 10e-6, gm_id: 12, diode: true }, { params });
    const wired = oneTransistor(
      { d: 'g', g: 'g', s: 'gnd', b: 'gnd', L: 'L', gm_id: 12 },
      {
        params,
        ports: ['g'],
        elements: [{ kind: 'I', name: 'I1', between: ['gnd', 'g'], value: 10e-6, testbench: true }],
      },
    );
    for (const doc of [flagged, wired]) {
      const res = ran(doc, dev);
      expect(m1Of(res).sizing?.ok).toBe(true);
      expect(region(res)).toBeUndefined();
      expect(res.verdict?.verdict).toBe('feasible');
      expect(sweepSheet(linesOfFile(doc), 'L', dev, 3).checks).toEqual([]);
    }
  });

  it('requires saturation of a device in a block, and names the block', () => {
    const res = ran(around('m1', device(undefined, 0.1)), dev);
    expect(res.verdict?.verdict).toBe('non-compliant');
    const { lines, fix } = shown(res, 'm1', 'M1');
    expect(lines[0]).toBe('The region check of transistor m1.M1 fails.');
    expect(lines.at(-1)).toBe(
      'The sheet states no region for transistor m1.M1, so the tool requires saturation.',
    );
    expect(fix).toBe(
      'Set region of transistor m1.M1 to triode or none if the design does not need saturation.',
    );
  });

  it('tells a range end and a sweep that leave the default region why', () => {
    const doc = device(undefined, 0.6, 12, {}, { operatingRange: { min: 0.1, max: 0.6 } });
    const res = ran(doc, dev);
    expect(res.designPoint?.verdict).toBe('compliant');
    expect(res.verdict?.verdict).toBe('non-compliant');
    const [end] = res.rangeEnds!;
    expect(end.verdict?.verdict).toBe('non-compliant');
    const failed = end.items!.find((i) => i.kind === 'requirement' && i.name === 'region')!;
    expect(describeItem(failed).lines.at(-1)).toMatch(/^The sheet states no region for /);
    const swept = linesOfFile(device(undefined, 0.6, 12, {}, SWEPT));
    const curve = sweepSheet(swept, 'V_d', dev, 5).checks.find((c) => c.id === 'M1.region');
    expect(curve?.marginPct.map((m) => (m ?? NaN) > 0)).toEqual([false, true, true, true, true]);
  });

  it('rides a sweep and a range end like an authored physical check', () => {
    const swept = linesOfFile(device('saturation', 0.6, 12, {}, SWEPT));
    const sw = sweepSheet(swept, 'V_d', dev, 5);
    const curve = sw.checks.find((c) => c.id === 'M1.region');
    expect(curve?.kind).toBe('physical');
    expect(curve?.marginPct.map((m) => (m ?? NaN) > 0)).toEqual([false, true, true, true, true]);
    // Held at the design point's hardware, a drain moved to 0.1 V takes the device out of
    // saturation there: that end does not comply, and the region check is why.
    const doc = device('saturation', 0.6, 12, {}, { operatingRange: { min: 0.1, max: 0.6 } });
    const res = ran(doc, dev);
    expect(res.designPoint?.verdict).toBe('compliant');
    expect(res.verdict?.verdict).toBe('non-compliant');
    const [end] = res.rangeEnds!;
    expect(end.verdict?.verdict).toBe('non-compliant');
    expect(region(end)?.status).toBe('fail');
  });

  it('validation refuses another word, and a region beside a diode connection', () => {
    const errors = (doc: FileSheet): string[] =>
      validated(doc)
        .filter((w) => w.severity === 'error')
        .map((w) => w.message);
    for (const which of ['saturation', 'triode', 'none', undefined])
      expect(errors(device(which, 0.6))).toEqual([]);
    expect(readSheet(device('linear', 0.6)).findings.map((f) => f.message)).toEqual([
      'region of transistor M1 is linear. It takes saturation, triode or none.',
    ]);
    const diode = (states: object) =>
      oneTransistor({ L: 0.5e-6, id: 10e-6, gm_id: 12, diode: true, ...states });
    expect(errors(diode({ region: 'saturation' }))).toEqual([
      expect.stringMatching(/a region is stated, and the gate is on the drain/),
    ]);
    // Evaluated anyway, the region reads na — a hard check that cannot be read — never a pass.
    expect(region(evaluated(diode({ region: 'saturation' }), dev))?.status).toBe('na');
    // `none` asks for nothing, so it is allowed where the question does not arise.
    expect(errors(diode({ region: 'none' }))).toEqual([]);
  });

  describe('of the transistor of an older sheet, whose checks are the checks of the sheet', () => {
    /** A device at gm/ID `gmId` with its drain at `vds`, stating `region`, or none where it is
     *  undefined. */
    const device = (
      region: unknown,
      vds: string,
      gmId = '12',
      extra: Partial<SheetDoc> = {},
    ): SheetDoc =>
      olderForm(
        boundDoc({
          params: [
            { name: 'L', value: 0.5e-6 },
            { name: 'I', value: 10e-6 },
            { name: 'V_d', value: Number(vds), class: 'independent', unit: 'V' },
          ],
          givens: {
            L: 'L',
            id: 'I',
            gm_id: gmId,
            vds: 'V_d',
            ...(region !== undefined ? { region: region as 'saturation' } : {}),
          },
          ...extra,
        }),
      );
    /** What a reader is shown for the region check of the block at `path`, or of the sheet itself. */
    const shown = (res: SheetResult, ...path: string[]) => {
      const item = res.items?.find(
        (i) => i.kind === 'requirement' && i.name === 'region' && i.path.join() === path.join(),
      );
      const text = describeItem(item!);
      for (const l of [...text.segments, ...(text.fix ? [text.fix] : [])])
        expect(standardProblems(l)).toEqual([]);
      return { lines: text.lines, fix: text.fix && lineText(text.fix) };
    };

    it('reads a positive drain voltage on a signed PMOS export as a reversed device', () => {
      const above = generateDemoDevice({ vds: { min: 0.05, max: 1.2, step: 0.05 } });
      const signed = signedMirrorDemo(above);
      const pmos = (vds: string) => device('saturation', vds, '12', { polarity: 'p' });
      expect(runSheet(pmos('-0.5'), signed).checks[0].status).toBe('pass');
      const reversed = runSheet(pmos('0.5'), signed);
      expect(reversed.sizing?.outside?.map((r) => r.quantity)).toEqual(['vds']);
      expect(reversed.verdict?.verdict).toBe('undetermined');
    });

    it('refuses an authored check named region wherever the engine adds one', () => {
      const errors = (doc: SheetDoc): string[] =>
        validateSheet(doc)
          .filter((w) => w.severity === 'error')
          .map((w) => w.message);
      const checks: SheetDoc['checks'] = [
        { id: 'region', kind: 'advisory', lhs: '1', op: '>=', rhs: '0' },
      ];
      for (const which of ['saturation', undefined])
        expect(errors(device(which, '0.6', '12', { checks }))).toEqual([
          expect.stringMatching(/^check id "region" is the id of the check/),
        ]);
      expect(errors(device('none', '0.6', '12', { checks }))).toEqual([]);
      const plainDiode = { L: 'L', id: 'I', gm_id: '12', diode: true };
      expect(errors(device(undefined, '0.6', '12', { checks, givens: plainDiode }))).toEqual([]);
    });

    /** A requirement that a sheet writes itself, under the name of the engine's check. */
    const ownRegion: SheetDoc['checks'] = [
      { id: 'region', kind: 'spec', lhs: 'vgs', op: '>=', rhs: '5' },
    ];

    it('says why a check of the sheet cannot have the name of the check the engine adds, and the fix', () => {
      const old = device(undefined, '0.6', '12', { checks: ownRegion });
      const res = runSheet(old, dev);
      expect(res.verdict?.verdict).toBe('undetermined');
      expect(shown(res)).toEqual({
        lines: [
          'Check region has the scripting name of a check that the engine adds.',
          'That check tests the region of the device of this sheet.',
        ],
        fix: 'Give check region a different scripting name.',
      });
      const parent = olderForm(
        boundDoc({
          params: [],
          givens: undefined,
          blocks: [{ name: 'm1', doc: { ...old, formatVersion: undefined, nodes: undefined } }],
        }),
      );
      expect(shown(runSheet(parent, dev), 'm1')).toEqual({
        lines: [
          'Check m1.region has the scripting name of a check that the engine adds.',
          'That check tests the region of transistor m1.',
        ],
        fix: 'Give check m1.region a different scripting name.',
      });
    });
  });

  /** A requirement that a sheet writes itself, under the name of the engine's check. */
  const ownRegion: FileSheet['checks'] = [
    { id: 'region', kind: 'critical', lhs: 'M1.vgs', op: '>=', rhs: 5 },
  ];

  it('describes a check of the sheet named region as the sheet writes it, beside the one of the engine', () => {
    // The engine's check belongs to the transistor, so the two names don't meet.
    for (const which of ['none', undefined]) {
      const res = ran(device(which, 0.6, 12, { checks: ownRegion }), dev);
      expect(res.verdict?.verdict).toBe('non-compliant');
      const item = res.items?.find(
        (i) => i.kind === 'requirement' && i.name === 'region' && !i.path.length,
      );
      const { lines, fix } = describeItem(item!);
      expect(lines[0]).toBe('region fails.');
      expect(lines[1]).toMatch(
        /^The gate-source voltage of transistor M1 is 0\.\d+\u00a0V, and region requires at least 5\u00a0V\.$/,
      );
      expect(fix).toBeUndefined();
    }
  });
});

describe('operating range — the sized design asked at each range end, apart from feasibility', () => {
  // The idiom of a common-mode input: x is an internal value that the relation sets, y = 2x + x^3/100 + 1
  // the output, T the typed specification, and its operating range the two ends to check. The cube keeps
  // the relation a search.
  const at = (x: number): number => 2 * x + x ** 3 / 100 + 1;
  type Mk = { ends?: { min?: number; max?: number }; floor?: number } & Partial<FileSheet>;
  const mk = ({ ends = { min: at(1), max: at(3) }, floor = 0.5, ...over }: Mk = {}): FileSheet =>
    searching(
      [
        sought('x', 0, 10),
        { name: 'goal', owner: 'spec', value: at(2), operatingRange: ends },
        // The range ends off the landing point of the low end (x = 1): a sweep sample exactly on a bound
        // would turn on the tolerance of the search.
        { name: 'x_floor', owner: 'choice', value: floor, range: { min: 0, max: 1.6 } },
      ],
      { y: 'goal' },
      {
        equations: [{ name: 'y', expr: '2*x + x^3/100 + 1' }],
        checks: [{ id: 'node-floor', kind: 'critical', lhs: 'x', op: '>=', rhs: 'x_floor' }],
        ...over,
      },
    );
  /** A low end that no x from 0 to 10 reaches, since y is at least 1. */
  const unreached = { min: 0.5, max: at(3) };

  it('searches again at each range end and reports where it landed', () => {
    const res = ran(mk(), dev);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values.x).toBeCloseTo(2, 4);
    expect(res.rangeEnds?.map((e) => e.name)).toEqual(['goal=lo', 'goal=hi']);
    expect(res.rangeEnds?.map((e) => e.verdict?.verdict)).toEqual(['compliant', 'compliant']);
    expect(res.rangeEnds?.[0].solved.x).toBeCloseTo(1, 4);
    expect(res.rangeEnds?.[1].solved.x).toBeCloseTo(3, 4);
  });

  it('the report says WHICH point was checked, and never fabricates a landing', () => {
    const ok = evaluated(mk(), dev);
    expect(ok.rangeEnds?.[0].set).toEqual({ goal: at(1) }); // the value of that end
    expect(ok.rangeEnds?.[0].warnings).toEqual([]);
    const bad = evaluated(mk({ ends: unreached }), dev);
    expect(bad.rangeEnds?.[0].solved).toEqual({}); // a bracket end is not a landing
  });

  it('a check failing ONLY at a range end makes the sheet non-compliant, and is named with its end', () => {
    const res = evaluated(mk({ floor: 1.5 }), dev); // x = 2 passes, and x = 1 at the low end fails
    expect(res.checks.every((r) => r.status === 'pass' || r.status === 'amber')).toBe(true);
    // The design meets its spec where it was sized, and not at one end of the range it claims. The
    // sheet follows the worst of the two.
    expect(res.designPoint).toEqual({ verdict: 'compliant', failed: [] });
    expect(res.verdict).toMatchObject({
      verdict: 'non-compliant',
      decidedBy: [{ rangeEnd: 'goal=lo' }],
      failed: [{ kind: 'requirement', name: 'node-floor', end: 'goal=lo' }],
    });
    expect(res.rangeEnds?.map((e) => e.verdict?.verdict)).toEqual(['non-compliant', 'compliant']);
    // Nothing binds where the design was sized...
    expect(bindingCheck(res)).toBeUndefined();
    // ...and the run of the range end names what fails there.
    expect(bindingCheck(res.rangeEnds![0])?.id).toBe('node-floor');
  });

  it('a range end the bracket cannot reach is no answer, with the solver reason verbatim', () => {
    const res = evaluated(mk({ ends: unreached }), dev);
    // The search did not land, so nothing was measured at that end: not a failure of the design,
    // and never a pass.
    expect(res.designPoint?.verdict).toBe('compliant');
    expect(res.verdict).toMatchObject({
      verdict: 'undetermined',
      decidedBy: [{ rangeEnd: 'goal=lo' }],
      failed: [{ kind: 'search', name: 'x', end: 'goal=lo' }],
    });
    expect(res.rangeEnds?.map((e) => e.verdict?.verdict)).toEqual(['undetermined', 'compliant']);
    expect(res.rangeEnds?.[0].error).toMatch(/^The tool found no x that meets y = goal\./);
    // no failing CHECK anywhere — the cause is the search, so there is no check to name
    expect(bindingCheck(res)).toBeUndefined();
    // the failed range end does not leak error warnings into the base result
    expect(res.warnings.filter((w) => w.severity === 'error')).toEqual([]);
  });

  it('a range end where a hard requirement gives no number never charts a non-negative margin', () => {
    // A critical requirement without a number contributes no margin, and a passing one beside it must
    // not paint the end at its margin. sqrt(6 - goal) is a number at the design point and at the low
    // end, and none at the high end, where the goal is 7.27.
    const file = mk({
      checks: [
        { id: 'node-floor', kind: 'critical', lhs: 'x', op: '>=', rhs: 'x_floor' },
        { id: 'na-at-hi', kind: 'critical', lhs: 'sqrt(6 - goal)', op: '>=', rhs: '0' },
      ],
    });
    const res = evaluated(file, dev);
    expect(res.verdict?.verdict).toBe('undetermined');
    const sw = sweepSheet(linesOfFile(file), 'x_floor', dev, 2, undefined, undefined, {
      range: 'checked',
    });
    const hiCurve = sw.checks.find((r) => r.id === 'goal=hi@');
    // A critical requirement that gives no number leaves the end undetermined, not failing: the curve
    // has a gap there, and never a non-negative margin.
    expect(res.rangeEnds?.[1].verdict?.verdict).toBe('undetermined');
    expect(hiCurve!.marginPct).toEqual([null, null]);
  });

  it("a range end's error prefers the SOLVER's message over whatever error landed last", () => {
    // The search of a block fails at the range end, and there an equation of the sheet gives no number
    // either. "Last error" alone would report the consequence (the equation) instead of the cause.
    const child = searching(
      [sought('x', 0, 10), { name: 'P', owner: 'spec', value: 5 }],
      { y: 'P' },
      { equations: [{ name: 'y', expr: '2*x + x^3/100 + 1' }], provides: ['x'] },
    );
    const parent = around(
      'amp',
      child,
      {
        params: [{ name: 'T_in', owner: 'spec', value: 5, operatingRange: { max: 45 } }],
        equations: [{ name: 'bad', expr: 'sqrt(41 - T_in)' }],
      },
      { params: { P: 'T_in' } },
    );
    const res = evaluated(parent, dev);
    const end = res.rangeEnds?.find((e) => e.name === 'T_in=hi');
    expect(end?.verdict?.verdict).toBe('undetermined');
    expect(end?.error).toMatch(/^block "amp": The tool found no x that meets y = P\./);
  });

  it('a snapped zero reads amber for EVERY operator — == included', () => {
    // 1.010005 == 1 at tolPct 1 sits ~5e-6 OUTSIDE its band: genuinely failing, inside
    // the snap. Reading it full pass would silently hide the miss; amber says "on the
    // boundary". Clearly outside the snap still fails.
    const checked = (check: object): string =>
      evaluated(
        searching(
          [],
          {},
          {
            checks: [{ id: 'one', kind: 'critical', rhs: '1', ...check } as FileCheck],
          },
        ),
        dev,
      ).checks[0].status;
    expect(checked({ lhs: '1.010005', op: '==', tolPct: 1 })).toBe('amber');
    expect(checked({ lhs: '1.02', op: '==', tolPct: 1 })).toBe('fail');
    // The inequality face of the same coin: a sub-snap genuine shortfall reads amber.
    expect(checked({ lhs: '0.999995', op: '>=' })).toBe('amber');
  });

  it("a composed child's range ends are ignored, and validation says so", () => {
    // The low end of the block would have no answer.
    const res = ran(around('amp', { ...mk({ ends: unreached }), provides: ['y'] }), dev);
    expect(res.verdict?.verdict).toBe('feasible'); // the child's base run is feasible; its range ends never ran
    expect(res.blocks?.[0].verdict?.verdict).toBe('compliant');
    expect(res.warnings.some((w) => /not evaluated in composition/.test(w.message))).toBe(true);
  });

  it('a swept sample agrees with the same values evaluated alone, at its range ends too', () => {
    const lines = linesOfFile(mk());
    const sw = sweepSheet(lines, 'x_floor', dev, 3, undefined, undefined, { range: 'checked' }); // samples 0, 0.8, 1.6
    // Base x = 2 clears every floor swept. At 1.6 the low end (x = 1) falls below it, so that sample
    // is non-compliant, and its check is named with the end.
    expect(sw.verdicts).toEqual(['feasible', 'feasible', 'non-compliant']);
    expect(sw.failing).toEqual([[], [], ['goal=lo@node-floor']]);
    // Without the ends each sample is the design point alone, in the words of one point.
    expect(sweepSheet(lines, 'x_floor', dev, 3).verdicts).toEqual(Array(3).fill('compliant'));
    expect(sw.complete).toEqual([true, true, true]);
    const alone = evaluated(mk({ floor: 1.6 }), dev);
    expect(alone.verdict?.verdict).toBe('non-compliant');
    expect(alone.rangeEnds?.map((e) => e.verdict?.verdict)).toEqual(['non-compliant', 'compliant']);
    const loCurve = sw.checks.find((r) => r.id === 'goal=lo@');
    expect(loCurve).toBeDefined();
    expect(loCurve!.marginPct[2]).toBeLessThan(0); // where the sized design stops complying there
    expect(loCurve!.marginPct[0]).toBeGreaterThan(0);
  });

  it('a range end with no answer leaves a gap in its curve, never a failure', () => {
    const lines = linesOfFile(mk({ ends: unreached }));
    const sw = sweepSheet(lines, 'x_floor', dev, 2, undefined, undefined, { range: 'checked' });
    expect(sw.checks.find((r) => r.id === 'goal=lo@')!.marginPct).toEqual([null, null]);
  });

  describe('in an older sheet, which lists its range ends by name', () => {
    const mk = (over: Partial<SheetDoc> = {}): SheetDoc =>
      olderForm({
        title: 'e',
        polarity: 'n',
        params: [
          { name: 'x', value: 1, min: 0, max: 10, designConstraint: { lhs: 'y', rhs: 'T' } },
          { name: 'T', value: 5 },
          { name: 'T_lo', value: 3 },
          { name: 'T_hi', value: 7 },
          // max deliberately OFF the lo range end's landing point (x = 1): a sweep sample exactly on
          // a bound would coin-flip on the constraint's ~1e-5 landing tolerance.
          { name: 'x_floor', value: 0.5, min: 0, max: 1.6 },
        ],
        equations: [{ name: 'y', expr: '2*x + 1' }],
        checks: [{ id: 'node-floor', kind: 'physical', lhs: 'x', op: '>=', rhs: 'x_floor' }],
        operatingRange: [
          { name: 'lo', set: { T: 'T_lo' } },
          { name: 'hi', set: { T: 'T_hi' } },
        ],
        ...over,
      });

    it('never throws on malformed range ends — half-written or mistyped shapes degrade', () => {
      // evaluate's contract is never-throw; curated JSON bypasses the sanitizer, so a
      // half-written range end (no set) or a mistyped range ends field must not TypeError.
      expect(() =>
        evaluateSheet(mk({ operatingRange: [{ name: 'lo' } as never] }), dev),
      ).not.toThrow();
      expect(() => evaluateSheet(mk({ operatingRange: 'garbage' as never }), dev)).not.toThrow();
      const res = evaluateSheet(mk({ operatingRange: 'garbage' as never }), dev);
      expect(res.rangeEnds).toBeUndefined(); // degrades to a plain evaluation
    });

    it('set expressions evaluate against the BASE result, not just params', () => {
      const doc = mk({
        operatingRange: [{ name: 'lo', set: { T: 'y - 2' } }], // base y = 5 → range end T = 3
      });
      const res = evaluateSheet(doc, dev);
      expect(res.rangeEnds?.[0].solved.x).toBeCloseTo(1, 4);
    });

    it('a set expression that does not resolve is no answer at that end, by name', () => {
      const doc = mk({ operatingRange: [{ name: 'lo', set: { T: 'nonsense_name' } }] });
      const res = evaluateSheet(doc, dev);
      expect(res.designPoint?.verdict).toBe('compliant');
      expect(res.verdict?.verdict).toBe('undetermined');
      expect(res.rangeEnds?.map((e) => e.verdict?.verdict)).toEqual(['undetermined']);
      expect(res.rangeEnds?.[0].error).toMatch(/did not evaluate to a finite number/);
    });

    it('a structurally broken sheet is undetermined at every swept sample', () => {
      // The evaluator tolerates a check id the validator refuses, so the sample itself completes.
      // The sweep must give the verdict that runSheet gives for the same document.
      const doc = mk({
        checks: [{ id: 'node.floor', kind: 'physical', lhs: 'x', op: '>=', rhs: 'x_floor' }],
      });
      const sw = sweepSheet(doc, 'x_floor', dev, 3);
      expect(sw.verdicts).toEqual(Array(3).fill('undetermined'));
    });

    it('block names reserve the check-path separators — a collision would shadow check results', () => {
      // Check outcomes are keyed `${blockPath}.${checkId}` and `${rangeEnd}@${checkId}` in one map;
      // a block named across either separator could silently shadow a range-end-qualified id.
      const child = olderForm({ title: 'c', polarity: 'n', params: [], equations: [], checks: [] });
      for (const name of ['a@b', 'a.b']) {
        const doc = olderForm({
          title: 'p',
          polarity: 'n',
          params: [],
          equations: [],
          checks: [],
          blocks: [{ name, doc: child }],
        });
        const hit = validateSheet(doc).some(
          (w) => w.severity === 'error' && /tree-keyed check ids/.test(w.message),
        );
        expect(hit, name).toBe(true);
      }
    });

    it('validateSheet rejects malformed range ends and reserves the @ separator', () => {
      const errs = (doc: SheetDoc): string[] =>
        validateSheet(doc)
          .filter((w) => w.severity === 'error')
          .map((w) => w.message);
      expect(
        errs(
          mk({
            operatingRange: [
              { name: 'lo', set: { T: 'T_lo' } },
              { name: 'lo', set: { T: 'T_hi' } },
            ],
          }),
        ).join(),
      ).toMatch(/duplicate range end name/);
      expect(errs(mk({ operatingRange: [{ name: 'a@b', set: { T: 'T_lo' } }] })).join()).toMatch(
        /must not contain/,
      );
      expect(errs(mk({ operatingRange: [{ name: 'lo', set: {} }] })).join()).toMatch(
        /sets nothing/,
      );
      expect(errs(mk({ operatingRange: [{ name: 'lo', set: { nope: 'T_lo' } }] })).join()).toMatch(
        /not a param/,
      );
      expect(errs(mk({ operatingRange: [{ name: 'lo', set: { x: 'T_lo' } }] })).join()).toMatch(
        /the engine solves/,
      );
      expect(
        errs(mk({ operatingRange: [{ name: 'lo', set: { T: 'T_lo +* 2' } }] })).join(),
      ).toMatch(/does not parse/);
      expect(
        errs(
          mk({ checks: [{ id: 'a@b', kind: 'physical', lhs: 'x', op: '>=', rhs: '0' }] }),
        ).join(),
      ).toMatch(/tree-keyed check ids/);
      expect(
        errs(
          mk({ checks: [{ id: 'a.b', kind: 'physical', lhs: 'x', op: '>=', rhs: '0' }] }),
        ).join(),
      ).toMatch(/tree-keyed check ids/);
    });
  });
});

describe('rawMargin — the honest distance beside the snapped one', () => {
  it('survives the near-zero snap', () => {
    const doc: FileSheet = {
      formatVersion: 3,
      title: 'snap',
      params: [{ name: 'a', owner: 'spec', value: 1 }],
      checks: [{ id: 'r', kind: 'critical', lhs: 'a', op: '>=', rhs: 'a + 1e-9' }],
    };
    const r = evaluated(doc).checks[0];
    // The verdict reads the boundary it is parked on; a DERIVATIVE would read zero slope from
    // that and conclude the check cannot be moved.
    expect(r.margin).toBe(0);
    expect(r.status).toBe('amber');
    expect(r.rawMargin).toBeCloseTo(-1e-9, 15);
    expect(r.rawMargin).not.toBe(0);
  });

  it('is NaN wherever the margin is', () => {
    const doc: FileSheet = {
      formatVersion: 3,
      title: 'na',
      checks: [{ id: 'r', kind: 'critical', lhs: 'nope', op: '>=', rhs: '0' }],
    };
    const r = evaluated(doc).checks[0];
    expect(r.status).toBe('na');
    expect(Number.isNaN(r.rawMargin)).toBe(true);
  });
});

describe('tightestRequirement — what a design that holds says of its specification', () => {
  const doc = (childRhs: number): FileSheet =>
    oneTransistor(
      // The transistor clears saturation by about 2 %.
      { L: 0.5e-6, id: 10e-6, gm_id: 12, vds: 0.196 },
      {
        checks: [
          { id: 'spec-a', kind: 'critical', lhs: 1, op: '>=', rhs: 0.5 },
          { id: 'spec-b', kind: 'critical', lhs: 1, op: '>=', rhs: 0.8 },
          // Tighter than either requirement, but advisory: never named.
          { id: 'advice', kind: 'advisory', lhs: 1, op: '>=', rhs: 0.99 },
        ],
        sheets: [
          {
            name: 'inner',
            sheet: {
              formatVersion: 3,
              title: 'c',
              checks: [{ id: 'child-spec', kind: 'critical', lhs: 1, op: '>=', rhs: childRhs }],
            },
          },
        ],
        blocks: [{ name: 'c', ref: 'inner' }],
      },
    );

  it('names the tightest requirement of the sheet, past tighter limits and advice', () => {
    const res = evaluated(doc(0.1), dev);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(limitingCheck(res)?.id).toBe('M1.region');
    expect(tightestRequirement(res)?.id).toBe('spec-b');
  });

  it("names a block's requirement by its path where it is tighter than every one of the sheet's", () => {
    // A reader that names only the sheet's own requirements can then tell that it must name none:
    // calling spec-b the tightest here would be a wrong claim.
    const res = evaluated(doc(0.9), dev);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(tightestRequirement(res)?.id).toBe('c.child-spec');
  });
});

describe('limitingCheck — the check closest to breaking', () => {
  const doc = (childRhs: number, topRhs: number): FileSheet =>
    around(
      'c',
      {
        formatVersion: 3,
        title: 'c',
        checks: [{ id: 'tightest', kind: 'critical', lhs: 1, op: '>=', rhs: childRhs }],
      },
      {
        checks: [
          { id: 'loose', kind: 'critical', lhs: 1, op: '>=', rhs: topRhs },
          // Tighter than either hard check, and advisory — it must never be named.
          { id: 'advice', kind: 'advisory', lhs: 1, op: '>=', rhs: 0.999 },
        ],
      },
    );

  it('names the tightest hard check on a FEASIBLE tree, where nothing is failing', () => {
    const res = evaluated(doc(0.99, 0.5));
    expect(res.verdict?.verdict).toBe('feasible');
    expect(bindingCheck(res)).toBeUndefined(); // no check to blame — nothing failed
    // Path-keyed exactly as bindingCheck would name it.
    expect(limitingCheck(res)?.id).toBe('c.tightest');
  });

  it('agrees with bindingCheck once a check fails', () => {
    const res = evaluated(doc(0.99, 2));
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(bindingCheck(res)?.id).toBe('loose');
    expect(limitingCheck(res)?.id).toBe('loose');
  });

  it('looks past the boundary tautology a range end parks on', () => {
    // A range end lands the design exactly on the limit its own check compares against, so that
    // check reads margin 0 by construction. Naming it as the limiter there would be true and
    // useless — it would be the answer forever, hiding every check that can actually move.
    const res = evaluated({
      formatVersion: 3,
      title: 'range end',
      params: [{ name: 'a', owner: 'spec', value: 1, operatingRange: { min: 0.5, max: 1 } }],
      checks: [
        { id: 'range', kind: 'critical', lhs: 'a', op: '>=', rhs: 0.5 },
        { id: 'tight', kind: 'critical', lhs: 'a', op: '>=', rhs: 0.49 },
      ],
    });
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.rangeEnds![0].checks.find((r) => r.id === 'range')!.margin).toBe(0);
    // Asked of the range end's own run. The base run is a different question with its own
    // answer: there `range` (1 vs 0.5, 100%) is tighter than `tight` (1 vs 0.49, 104%).
    const lim = limitingCheck(res.rangeEnds![0])!;
    expect(lim.id).toBe('tight');
    expect(lim.marginPct).toBeCloseTo(0.01 / 0.49, 9);
    expect(limitingCheck(res)?.id).toBe('range');
  });

  it('never names a check from a range end whose search found nothing', () => {
    // Such an end's checks were evaluated wherever its search stopped — a design point the
    // engine never landed on. Naming a check measured there points the designer at a
    // phantom. The end's own `error` is the finding; its checks are not outcomes.
    const res = evaluated(
      searching(
        // y is from 1 to 31 over the range of x, so the low end of 0.5 is out of reach.
        [
          sought('x', 0, 10),
          { name: 'goal', owner: 'spec', value: 5, operatingRange: { min: 0.5, max: 5 } },
        ],
        { y: 'goal' },
        {
          equations: [{ name: 'y', expr: '2*x + x^3/100 + 1' }],
          checks: [{ id: 'ceiling', kind: 'critical', lhs: 'x', op: '<=', rhs: 10.5 }],
        },
      ),
      dev,
    );
    expect(res.rangeEnds![0].error).toMatch(/^The tool found no x that meets y = goal\./);
    // The check reads x, which the end's search did not find: it is not evaluated there.
    expect(res.rangeEnds![0].checks[0].status).toBe('na');
    expect(limitingCheck(res)?.id).toBe('ceiling');
    expect(bindingCheck(res)).toBeUndefined();
  });

  it('has nothing to name when every hard check is na', () => {
    const res = evaluated({
      formatVersion: 3,
      title: 'x',
      checks: [{ id: 'r', kind: 'critical', lhs: 'nope', op: '>=', rhs: '0' }],
    });
    expect(limitingCheck(res)).toBeUndefined();
  });
});

describe('sheetSensitivities — which choice moves which margin', () => {
  /** margin = 2a - rhs, so d(margin)/da is exactly 2 and a difference scheme must reproduce it. */
  const linear = (over: object = {}, rhs = 1, extra: Partial<FileSheet> = {}): FileSheet => ({
    formatVersion: 3,
    title: 'lin',
    params: [{ name: 'a', owner: 'choice', value: 1, range: { min: 0, max: 10 }, ...over }],
    checks: [{ id: 'r', kind: 'critical', lhs: '2*a', op: '>=', rhs }],
    ...extra,
  });
  const slopes = (file: FileSheet) => sheetSensitivities(linesOfFile(file));

  it('reproduces an analytic slope exactly', () => {
    const s = slopes(linear());
    expect(s).toHaveLength(1);
    expect(s[0].param).toBe('a');
    expect(s[0].step).toBeCloseTo(0.01, 12); // 1% of the value
    expect(s[0].error).toBeUndefined();
    const r = s[0].checks[0];
    expect(r.id).toBe('r');
    expect(r.baseStatus).toBe('pass');
    expect(r.baseMargin).toBeCloseTo(1, 12);
    expect(r.dMarginPerUnit).toBeCloseTo(2, 9);
    expect(r.deltaPlus).toBeCloseTo(0.02, 9);
    expect(r.deltaMinus).toBeCloseTo(-0.02, 9);
  });

  it('treats a FAILING hard check as an ordinary point — that is where direction is wanted', () => {
    const s = slopes(linear({}, 100));
    expect(s[0].error).toBeUndefined();
    expect(s[0].checks[0].baseStatus).toBe('fail');
    expect(s[0].checks[0].baseMargin).toBeCloseTo(-98, 9);
    expect(s[0].checks[0].dMarginPerUnit).toBeCloseTo(2, 9);
  });

  it('switches to a one-sided difference for a choice sitting on its bound', () => {
    const s = slopes(linear({ value: 0.5, range: { min: 0.5, max: 10 } }));
    expect(s[0].step).toBeCloseTo(0.005, 12);
    const r = s[0].checks[0];
    expect(r.dMarginPerUnit).toBeCloseTo(2, 9); // second-order one-sided: exact on a line
    expect(r.deltaPlus).toBeCloseTo(0.01, 9);
    expect(Number.isNaN(r.deltaMinus)).toBe(true); // no probe below the bound was taken
  });

  it('leans the other way for a choice sitting on its UPPER bound', () => {
    const s = slopes(linear({ value: 10 })); // max is 10
    expect(s[0].step).toBeCloseTo(0.1, 12);
    const r = s[0].checks[0];
    expect(r.dMarginPerUnit).toBeCloseTo(2, 9);
    expect(r.deltaMinus).toBeCloseTo(-0.2, 9);
    expect(Number.isNaN(r.deltaPlus)).toBe(true);
  });

  it('says so when the step does not fit inside the bounds at all', () => {
    // Neither direction has room for the two probes a second-order difference needs.
    const s = slopes(linear({ value: 1, range: { min: 0.995, max: 1.005 } }));
    expect(s[0].error).toBe(
      'A step of 0.01 does not fit in the range of a, from 0.995 to 1.005. Widen that range.',
    );
    expect(s[0].checks).toEqual([]);
  });

  it('reports one-sided deltas and NO slope across an equality check cusp', () => {
    // margin = tol*|rhs| - |lhs - rhs| peaks where the check is satisfied, so both directions
    // move it DOWN and a central difference averages them to a flat 0 — the one number that is
    // certainly wrong.
    const s = slopes({
      ...linear(),
      checks: [{ id: 'eq', kind: 'critical', lhs: 'a', op: '==', rhs: '1', tolPct: 10 }],
    });
    const r = s[0].checks[0];
    expect(Number.isNaN(r.dMarginPerUnit)).toBe(true);
    expect(r.deltaPlus).toBeCloseTo(-0.01, 9);
    expect(r.deltaMinus).toBeCloseTo(-0.01, 9);
  });

  it('records a probe that is not complete, and fabricates nothing from it', () => {
    // sqrt of a negative headroom at a + h: the equation is non-finite from resolved inputs, which
    // is an error-severity diagnostic, so that side of the difference does not exist.
    const s = slopes(linear({}, 1, { equations: [{ name: 'q', expr: 'sqrt(1.005 - a)' }] }));
    expect(s[0].error).toMatch(/is not complete, so it is not used/);
    expect(s[0].error).toContain('a = 1.01');
    const r = s[0].checks[0];
    expect(Number.isNaN(r.deltaPlus)).toBe(true);
    expect(Number.isNaN(r.dMarginPerUnit)).toBe(true);
    expect(r.deltaMinus).toBeCloseTo(-0.02, 9); // the surviving side is still reported
  });

  it('re-checks the range ends only for a check that lives on one', () => {
    // Every range end costs each probe another full evaluation of the whole sheet, so a readout
    // about a check at the top must not pay for range ends nobody asked about. Naming a
    // range-end-keyed check is how a caller opts in — and then the range-end outcomes are keyed
    // exactly as bindingCheck names them.
    const file = linear({}, 1, {
      params: [
        { name: 'a', owner: 'choice', value: 1, range: { min: 0, max: 10 } },
        { name: 'T', owner: 'spec', value: 2, operatingRange: { min: 1, max: 2 } },
      ],
      checks: [{ id: 'r', kind: 'critical', lhs: 'T*a', op: '>=', rhs: 1 }],
    });
    // Unasked: the range-end runs never happen, so nothing range-end-keyed is reported at all —
    // never a row of NaNs standing in for a measurement that was deliberately skipped.
    expect(slopes(file)[0].checks.map((r) => r.id)).toEqual(['r']);

    const byId = new Map(
      sheetSensitivities(linesOfFile(file), undefined, undefined, {
        check: 'T=lo@r',
      })[0].checks.map((r) => [r.id, r]),
    );
    expect(byId.get('r')!.dMarginPerUnit).toBeCloseTo(2, 9);
    // T is 1 at its low end, so the margin moves half as much there.
    expect(byId.get('T=lo@r')!.dMarginPerUnit).toBeCloseTo(1, 9);
  });

  it('answers for a check at one range end while another range end has no answer', () => {
    // y = k*x + 1 must equal the goal, so x = (goal - 1)/k. At the low end the goal is 3: x = 2/k, and
    // the margin of the floor there is 2/k - 1.5, whose slope in k at k = 2 is -2/k^2 = -0.5. The high
    // end asks for 100, which x in [0, 10] cannot produce: no answer there. That is no reason to
    // refuse the readout about the low end — its checks were measured.
    const file = searching(
      [
        sought('x', 0, 10),
        { name: 'goal', owner: 'spec', value: 5, operatingRange: { min: 3, max: 100 } },
        { name: 'k', owner: 'choice', value: 2, range: { min: 1, max: 4 } },
      ],
      { y: 'goal' },
      {
        equations: [{ name: 'y', expr: 'k*x + 1' }],
        checks: [{ id: 'node-floor', kind: 'critical', lhs: 'x', op: '>=', rhs: 1.5 }],
      },
    );
    const res = evaluated(file);
    // A requirement that fails at one end decides, while the other end is undetermined.
    expect(res.verdict).toMatchObject({
      verdict: 'non-compliant',
      decidedBy: [{ rangeEnd: 'goal=lo' }],
    });
    expect(res.rangeEnds?.map((e) => e.verdict?.verdict)).toEqual([
      'non-compliant',
      'undetermined',
    ]);

    const slopeOf = (check: string) =>
      sheetSensitivities(linesOfFile(file), undefined, undefined, { check })[0];
    const lo = slopeOf('goal=lo@node-floor');
    expect(lo.error).toBeUndefined();
    const floor = lo.checks.find((r) => r.id === 'goal=lo@node-floor')!;
    expect(floor.dMarginPerUnit).toBeCloseTo(-0.5, 3);
    // Pointed at the end that has no answer, it says so in those words — the sheet itself
    // evaluates, so "the sheet does not evaluate" would be false.
    expect(slopeOf('goal=hi@node-floor').error).toMatch(
      /^Range end .+ is not calculated at these values, so its checks have no slope\. ./,
    );
  });

  it('probes the author choices by default and never a value to find', () => {
    const lines = linesOfFile(
      searching(
        [
          { name: 'a', owner: 'choice', value: 1 },
          { name: 'spec', owner: 'spec', value: 1 },
          sought('e', 0, 2),
        ],
        { e: 't' },
        {
          equations: [{ name: 't', expr: '0.4*e - 0.1*e^3 + 0.7' }],
          checks: [{ id: 'r', kind: 'critical', lhs: '2*a', op: '>=', rhs: '1' }],
        },
      ),
    );
    expect(sheetSensitivities(lines).map((s) => s.param)).toEqual(['a']);
    // Asked for by name, it is still refused — with the reason, not silently.
    const asked = sheetSensitivities(lines, undefined, undefined, { params: ['e', 'ghost'] });
    expect(asked[0].error).toMatch(
      /^The engine solves e, so the value stored for it has no effect\./,
    );
    expect(asked[1].error).toBe('The sheet has no value named ghost.');
    expect(asked.every((s) => s.checks.length === 0)).toBe(true);
  });

  it('scales a zero-valued choice from its range, and refuses to invent one without a range', () => {
    const bounded = slopes(linear({ value: 0, range: { min: -1, max: 1 } }, -1));
    expect(bounded[0].step).toBeCloseTo(0.02, 12); // 1% of the span
    expect(bounded[0].checks[0].dMarginPerUnit).toBeCloseTo(2, 9);

    const unbounded = slopes(linear({ value: 0, range: undefined }, -1));
    expect(unbounded[0].error).toBe(
      'a is zero and has no range, so the size of a small step is not known. Give a a range.',
    );
    expect(unbounded[0].checks).toEqual([]);

    const told = sheetSensitivities(
      linesOfFile(linear({ value: 0, range: undefined }, -1)),
      undefined,
      undefined,
      { absStep: 0.01 },
    );
    expect(told[0].checks[0].dMarginPerUnit).toBeCloseTo(2, 9);
  });

  it('refuses to differentiate a doc that does not validate', () => {
    const s = slopes({
      ...linear(),
      checks: [
        { id: 'r', kind: 'critical', lhs: '2*a', op: '>=', rhs: '1' },
        { id: 'r', kind: 'critical', lhs: '2*a', op: '>=', rhs: '2' }, // duplicate id
      ],
    });
    expect(s[0].error).toMatch(/does not validate/);
    expect(s[0].checks).toEqual([]);
  });
});

describe('a given gate-source voltage in a sheet', () => {
  // The mirror needs a device whose current actually depends on the drain: the demo swept over
  // vds, here on a finer grid than the module's `dev`.
  const devVds = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.05 } });
  /** Early voltage of the demo model at the length these sheets use. */
  const VA = VA_PER_L * 1e-6;

  /** A mirror reference: diode-connected, sized at a current, publishing its gate voltage. */
  const reference = oneTransistor(
    { L: 1e-6, id: 20e-6, gm_id: 10, diode: true },
    { title: 'ref', provides: ['M1.W', 'M1.vgs'] },
  );

  /** A K:1 mirror whose output device states `partner` as its second quantity. */
  const mirror = (partner: object): FileSheet => ({
    ...oneTransistor({ L: 1e-6, W: 'K*ref.M1.W', vds: 0.9, ...partner }),
    title: 'mirror',
    params: [{ name: 'K', owner: 'spec', value: 3 }],
    equations: [{ name: 'ratio', expr: 'M1.id/(K*20e-6)' }],
    sheets: [{ name: 'reference', sheet: reference }],
    blocks: [{ name: 'ref', ref: 'reference' }],
  });

  it('sizes the output device at the reference gate voltage, not at a target it re-solves', () => {
    const res = ran(mirror({ vgs: 'ref.M1.vgs' }), devVds);

    expect(m1Of(res).sizing?.ok).toBe(true);
    // The two devices are on one wire: the sized gate voltage IS the reference's, exactly —
    // not "within an inversion level of it".
    expect(m1Of(res).sizing!.vgs).toBeCloseTo(res.values.ref__M1__vgs, 15);
    expect(m1Of(res).sizing!.W).toBeCloseTo(3 * res.values.ref__M1__W, 15);
    // vgs is a SELECTOR, never a bias axis: the sizing must not have sliced the vgs axis away.
    expect(Object.keys(m1Of(res).sizing?.bias ?? {})).not.toContain('vgs');
    expect(res.warnings.filter((w) => w.severity === 'error')).toEqual([]);

    // The demo device's channel-length modulation multiplies id by (1 + vds/VA), so two devices
    // on one gate differ only by that factor: I_out/(K·I_in) = (1 + V_out/VA)/(1 + V_ref/VA),
    // with VA = VA_PER_L·L. The reference is diode-connected, so its own drain sits at its gate
    // voltage. `ratio` is already normalised by K, so K itself drops out.
    const expected = (1 + 0.9 / VA) / (1 + res.values.ref__M1__vgs / VA);
    // Not exact, and the residual is the grid's, not the tie's: the reference's width is read
    // off the diode diagonal, a column that is not linear in vgs, so a solved gate voltage
    // between two nodes carries an interpolation error into the width — measured at ~2e-5 here,
    // bounded an order above it. The correction itself is ~5%, so this holds the ratio to well
    // under a thousandth of it.
    //
    // What this does NOT establish is that a shared gate differs from a shared gm/ID. The demo
    // model's channel-length modulation multiplies id and gm alike, so it cancels out of the
    // ratio and both forms land on one gate voltage; separating them needs a device whose gm/ID
    // moves with the drain, which is device.test.ts's algebraic oracle. What is established
    // here is the sheet plumbing and the mirror arithmetic standing on it.
    expect(Math.abs(res.values.ratio / expected - 1)).toBeLessThan(1e-4);
    expect(expected).toBeGreaterThan(1.04); // the check is not vacuous: a real 4%+ correction
  });

  it('does not size a bound gate voltage past the table, and withholds what reads it', () => {
    // The demo sweeps vgs to 1.2 V. A request for 1.5 V is a read beyond the table: the device is
    // not sized at the edge, no vgs is reported as if it were the one asked for, and an equation
    // that reads the device is withheld with the device as its cause.
    const doc = oneTransistor(
      { L: 0.5e-6, W: 4e-6, vgs: 1.5, vds: 0.6 },
      { equations: [{ name: 'v_read', expr: 'M1.vgs' }] },
    );
    const res = ran(doc, dev);

    expect(m1Of(res).sizing?.ok).toBe(false);
    expect(m1Of(res).sizing?.outside?.map((r) => [r.quantity, r.asked])).toEqual([['vgs', 1.5]]);
    expect(m1Of(res).sizing!.outside![0].held[1]).toBeCloseTo(1.2, 12);
    expect(res.values.M1__vgs).toBeUndefined();
    expect(res.values.v_read).toBeUndefined();
    expect(res.withheld?.v_read).toBe('M1');
    expect(res.verdict?.verdict).toBe('undetermined');
  });

  it('refuses a gate voltage paired with another operating-point quantity', () => {
    const refused = (partner: object): string[] => {
      const res = ran(mirror(partner), devVds);
      expect(m1Of(res).sizing).toBeUndefined();
      expect(res.verdict?.verdict).toBe('undetermined');
      return res.warnings.filter((w) => w.severity === 'error').map((w) => w.message);
    };
    // Two selectors over-determine the gate voltage, whichever two they are.
    expect(refused({ W: undefined, vgs: 'ref.M1.vgs', gm_id: 10 })).toEqual([
      expect.stringMatching(
        /One of the gate-source voltage of M1, gm\/ID of M1, .* is one too many, because the others already give it\./,
      ),
    ]);
    // And a gate voltage on top of already-complete width-first givens is a third quantity.
    expect(refused({ vgs: 'ref.M1.vgs', gm_id: 10 })).toEqual([
      expect.stringMatching(/ is one too many, because the others already give it\./),
    ]);

    // The givens of an older sheet name the rule that they break.
    const says = (givens: SheetDoc['givens']) =>
      validateSheet(olderForm(boundDoc({ params: [], givens }))).map((w) => w.message);
    expect(says({ L: '1e-6', vgs: '0.6', gm_id: '10', vds: '0.9' })).toContainEqual(
      expect.stringMatching(/both set the operating point/),
    );
    expect(says({ L: '1e-6', W: '4e-6', vgs: '0.6', gm_id: '10', vds: '0.9' })).toContainEqual(
      expect.stringMatching(/EXACTLY two/),
    );
  });

  it('is legal alongside a diode connection: the connection picks the axis, the given vgs the point', () => {
    // A diode connection collapses vds onto the vds = vgs diagonal; naming vgs then picks the
    // point ON that diagonal. Two independent statements, both true — unlike a declared vds,
    // which would name the same coordinate twice.
    const states = { L: 0.5e-6, W: 4e-6, vgs: 0.7 };
    const doc = oneTransistor({ ...states, diode: true });
    expect(validated(doc)).toEqual([]);
    const res = ran(doc, devVds);
    expect(m1Of(res).sizing?.ok).toBe(true);
    expect(m1Of(res).sizing!.vgs).toBeCloseTo(0.7, 12);

    // The connection is not decorative here: it put the drain at 0.7 V, so the current carries
    // the demo's (1 + vds/VA) factor with VA = VA_PER_L·0.5 µm = 2.5 V. Against the same device
    // held at vds = 0 that is exactly 1 + 0.7/2.5 = 1.28x the current.
    const atZero = ran(oneTransistor({ ...states, vds: 0 }), devVds);
    expect(m1Of(res).sizing!.id / m1Of(atZero).sizing!.id).toBeCloseTo(
      1 + 0.7 / (VA_PER_L * 0.5e-6),
      9,
    );

    // A stated vds is still refused — the ruling is about vgs only.
    const twice = ran(oneTransistor({ ...states, diode: true, vds: 0.5 }), devVds);
    expect(m1Of(twice).sizing).toBeUndefined();
    expect(twice.verdict?.verdict).toBe('undetermined');
  });
});

describe('a sheet that reads the table’s temperature with no device sized on it says what it assumed', () => {
  // A table whose file declared no temperature reads at 27 °C (TableMeta.filled). A device sized
  // on it carries that note on its sizing; a sheet whose own math reads T with no device of its
  // own sized there would read the default silently, so it says so itself.
  const filled: DeviceTable = { ...dev, meta: { ...dev.meta, temp: 27, filled: ['temp'] } };
  const budget = (extra: Partial<FileSheet> = {}): FileSheet => ({
    formatVersion: 3,
    title: 'a kT/C budget',
    params: [{ name: 'C', owner: 'spec', value: 1e-12, unit: 'F' }],
    equations: [{ name: 'vn_kTC', expr: 'sqrt(k*T/C)', unit: 'V' }],
    ...extra,
  });
  const notes = (r: SheetResult): string[] =>
    r.warnings.filter((w) => w.rule === 'sheet-table-temperature').map((w) => w.message);

  it('notes the 27 °C a sheet’s own equation reads, naming what reads it', () => {
    const r = evaluated(budget(), filled);
    expect(notes(r)).toEqual([
      expect.stringMatching(
        /^equation "vn_kTC" reads the table's temperature \(T or U_T\), and no device here is sized on that table to say so: T is read as 27\u00a0°C because the table has no # temp: header/,
      ),
    ]);
    expect(r.warnings.find((w) => w.rule === 'sheet-table-temperature')?.severity).toBe('warning');
  });

  it('says nothing on a table that states its temperature, or a sheet that shadows T', () => {
    expect(notes(evaluated(budget(), dev))).toEqual([]);
    const shadowed = budget({
      params: [
        { name: 'C', owner: 'spec', value: 1e-12, unit: 'F' },
        { name: 'T', owner: 'spec', value: 350, unit: 'K' },
      ],
    });
    expect(notes(evaluated(shadowed, filled))).toEqual([]);
  });

  it('leaves the note to the sizing where the sheet sizes a device on that table', () => {
    const sized = budget({
      transistors: [{ name: 'M1', type: 'n', L: 1e-6, id: 1e-5, gm_id: 10, vds: 0.6 }],
    });
    const r = evaluated(sized, filled);
    expect(notes(r)).toEqual([]);
    expect(m1Of(r).sizing?.fallbacks?.some((f) => f.quantity === 'T')).toBe(true);
  });
});

describe('a block whose inputs failed', () => {
  /** One transistor, its current an input, providing its width and current. */
  const leg = (gmId: number): FileSheet =>
    oneTransistor(
      { L: 0.5e-6, id: 'I', gm_id: gmId, vds: 0.6 },
      {
        params: [{ name: 'I', owner: 'spec', value: 10e-6 }],
        checks: [{ id: 'small', kind: 'critical', lhs: 'M1.W', op: '<=', rhs: 1 }],
        provides: ['M1.W', 'M1.id'],
      },
    );
  const LEG = { name: 'leg', sheet: leg(10) };
  /** A leg at a gm/ID that no gate voltage of the table gives, so its transistor has no size. */
  const BAD = { name: 'bad', sheet: leg(999) };
  const OUTSIDE = 'transistor m.M1 is outside its table.';
  /** m fails; a reads m's output; b reads a's; the sheet's own math reads b's. */
  const chain = (): FileSheet => ({
    formatVersion: 3,
    title: 'chain',
    sheets: [BAD, LEG],
    blocks: [
      { name: 'm', ref: 'bad' },
      { name: 'a', ref: 'leg', params: { I: 'm.M1.id' } },
      { name: 'b', ref: 'leg', params: { I: 'a.M1.id' } },
    ],
    equations: [{ name: 'Wb', expr: 'b.M1.W' }],
    checks: [{ id: 'wb', kind: 'critical', lhs: 'Wb', op: '<=', rhs: 1 }],
  });

  it('does not size a block on its own defaults when an override failed', () => {
    const res = ran(chain(), dev);
    for (const name of ['a', 'b']) {
      const r = res.blocks!.find((x) => x.name === name)!;
      expect(r.verdict?.verdict, name).toBe(undefined);
      expect(m1Of(r).sizing, name).toBeUndefined();
      expect(
        r.checks.map((c) => c.status),
        name,
      ).toEqual(['na']);
      expect(Object.keys(r.provides), name).not.toContain('M1__W');
      expect(Object.keys(r.provides), name).not.toContain('M1__id');
    }
    // Nothing was sized for a or b, so nothing about their sizing is reported.
    expect(res.warnings.some((w) => /transistor [ab]\.M1/i.test(w.message))).toBe(false);
    expect(res.checks.find((c) => c.id === 'wb')?.status).toBe('na');
  });

  it('names the transistor every downstream finding follows from, and says so first', () => {
    const res = ran(chain(), dev);
    // Everything that reads m, through a and b too, is withheld on its transistor.
    expect(new Set(Object.values(res.withheld ?? {}))).toEqual(new Set(['m.M1']));
    expect(res.withheld).toMatchObject({ a__M1__W: 'm.M1', b__M1__W: 'm.M1', Wb: 'm.M1' });
    // The one error is that of m.M1: what follows from it is no finding of its own.
    const root = res.warnings.filter((w) => w.severity === 'error');
    expect(root.map((w) => w.message)).toEqual([
      expect.stringMatching(/^gm\/ID of transistor m\.M1 is 999\u00a0S\/A\./),
    ]);
    // The line ahead of the rest says how much follows from it, and names m.M1.
    const waiting = res.warnings.filter((w) => w.rule === 'sheet-follow-on');
    expect(res.warnings.slice(0, waiting.length)).toEqual(waiting);
    expect(waiting.map((w) => w.message)).toEqual([
      `1 value, 3 requirements and 2 blocks are not calculated, because ${OUTSIDE}`,
    ]);
  });

  it('carries the cause up the tree by block path', () => {
    const res = ran(
      {
        formatVersion: 3,
        title: 'top',
        sheets: [{ name: 'chain', sheet: { ...chain(), provides: ['Wb'] } }, LEG],
        blocks: [
          { name: 'amp', ref: 'chain' },
          { name: 'c', ref: 'leg', params: { I: 'amp.Wb*1e-3' } },
        ],
      },
      dev,
    );
    // amp's output Wb is withheld because amp's own m was: what reads it, inside amp or beside it,
    // traces to amp.m.M1.
    expect(res.withheld).toMatchObject({
      amp__Wb: 'amp.m.M1',
      c__M1__W: 'amp.m.M1',
      c__M1__id: 'amp.m.M1',
    });
    const waiting = res.warnings.filter((x) => x.rule === 'sheet-follow-on');
    expect(waiting).toHaveLength(1);
    expect(waiting[0].message).toMatch(/because transistor amp\.m\.M1 is outside its table\.$/);
  });

  it('follows a device that did not size through what reads its quantities', () => {
    // The sheet's own transistor takes its current from m, which is withheld: the sizing fails as a
    // consequence, and so does every equation and check that reads the width it never had.
    const doc: FileSheet = {
      ...oneTransistor({ L: 0.5e-6, id: 'm.M1.id', gm_id: 10, vds: 0.6 }),
      sheets: [BAD],
      blocks: [{ name: 'm', ref: 'bad' }],
      equations: [{ name: 'Wx', expr: 'M1.W' }],
      checks: [{ id: 'w', kind: 'critical', lhs: 'Wx', op: '<=', rhs: 1 }],
    };
    const res = ran(doc, dev);
    expect(res.withheld).toMatchObject({ M1__W: 'm.M1', Wx: 'm.M1' });
    // Neither the transistor nor what reads its width is a finding of its own.
    expect(res.warnings.filter((w) => w.severity === 'error').map((w) => w.location)).toEqual([
      'm.M1.givens',
    ]);
    // The width is declared (a quantity of the device) and has no value: the check says where that
    // follows from, rather than calling a declared name undefined.
    expect(res.warnings.some((w) => /not define/.test(w.message))).toBe(false);
    expect(res.checks.find((c) => c.id === 'w')?.detail).toBe(`Not calculated, because ${OUTSIDE}`);
  });

  it("does not blame a device's own failure on a child's, rolled up before it", () => {
    // The block w reports a sizing that failed; this sheet's transistor then fails on its own (a
    // misspelt name). What reads that transistor's width follows from it, not from w.
    const doc: FileSheet = {
      ...oneTransistor({ L: 0.5e-6, id: 1e-6, gm_id: 'typo', vds: 0.6 }),
      sheets: [BAD],
      blocks: [{ name: 'w', ref: 'bad' }],
      equations: [{ name: 'Wp', expr: 'M1.W' }],
    };
    const res = ran(doc, dev);
    expect(res.warnings.filter((w) => w.rule === 'sheet-follow-on')[0].message).toBe(
      '1 value and 1 requirement are not calculated, because transistor M1 cannot be sized.',
    );
    expect(res.withheld).toMatchObject({ w__M1__W: 'w.M1', M1__W: 'M1', Wp: 'M1' });
    // The transistor's own failure says which statement gives no number, and why.
    expect(res.warnings.find((w) => w.location === 'M1.given gm_id')?.message).toBe(
      'Transistor M1 cannot be sized, because gm_id gives no number. gm_id reads typo, ' +
        'and the sheet does not define typo. Define typo, or change gm_id of transistor M1.',
    );
  });

  it('blames a misspelt name on nobody, even beside a withheld one', () => {
    const doc: FileSheet = {
      formatVersion: 3,
      title: 'typo',
      sheets: [BAD, LEG],
      blocks: [
        { name: 'm', ref: 'bad' },
        { name: 'a', ref: 'leg', params: { I: 'typo + m.M1.id' } },
      ],
    };
    const res = ran(doc, dev);
    expect(res.withheld).toMatchObject({ a__M1__W: 'a', a__M1__id: 'a' });
    expect(res.warnings.find((w) => w.location === 'block "a" param I')?.message).toBe(
      'Block a is not calculated, because its parent sheet gives it no value for I. The parent ' +
        'sheet does not define typo. Define typo in the parent sheet.',
    );
  });

  it('a block whose override fails on its own is the cause of what reads it', () => {
    const doc: FileSheet = {
      formatVersion: 3,
      title: 'own',
      sheets: [LEG],
      blocks: [
        { name: 'a', ref: 'leg', params: { I: 'sqrt(-1)' } },
        { name: 'b', ref: 'leg', params: { I: 'a.M1.id' } },
      ],
    };
    const res = ran(doc, dev);
    const errors = res.warnings.filter((w) => w.rule === 'sheet-block-param');
    expect(errors.map((w) => [w.location, w.message])).toEqual([
      [
        'a',
        'Block a is not calculated, because its parent sheet gives it no value for I. The ' +
          'expression for I takes the square root of -1, which is negative. Change the ' +
          'expression for I in the parent sheet.',
      ],
    ]);
    expect(res.withheld).toMatchObject({ a__M1__W: 'a', b__M1__W: 'a' });
  });

  /** A transistor whose current and its factor are solved params with no range: its solve is refused. */
  const unranged = olderForm({
    title: 'm',
    polarity: 'n',
    params: [
      { name: 'I', value: 10e-6, designConstraint: { lhs: 'W', rhs: '1e-6' } },
      { name: 'K', value: 1, designConstraint: { lhs: 'vgs', rhs: '0.5' } },
    ],
    givens: { L: '0.5e-6', id: 'I*K', gm_id: '10', vds: '0.6' },
    equations: [],
    checks: [],
  });
  it('says a refused solve once, naming every param it refuses', () => {
    const res = runSheet(olderForm(notACircuit(unranged)), dev);
    const said = res.warnings.filter((w) => /Give .* a range, with its minimum/.test(w.message));
    expect(said).toHaveLength(1);
    expect(said[0].message).toMatch(/Give I and K a range,/);
    expect(res.solve).toMatchObject({ kind: 'not-settled', unknowns: ['I', 'K'] });
  });
});

describe('solving a length for a width', () => {
  /** A bias sheet whose diode is held at a width and solved for the length that gives its drop. */
  const bias = (drop: number): SheetResult =>
    ran(
      {
        formatVersion: 3,
        title: 'diode at a set drop, at a set width',
        params: [
          { name: 'I_cbias', owner: 'spec', value: 1.6e-6 },
          { name: 'W_diode', owner: 'choice', value: 0.5e-6 },
          sought('L_d', 0.18e-6, 2e-6),
        ],
        ports: ['g'],
        imposed: { g: drop },
        transistors: [
          { ...wired('M1', 'n', 'g g gnd gnd'), L: 'L_d', id: 'I_cbias', W: 'W_diode' },
        ],
      },
      devBias,
    );

  it('re-solves the length when the drop moves, with the width held', () => {
    const lo = bias(0.45);
    const hi = bias(0.55);
    for (const r of [lo, hi]) {
      expect(r.verdict?.verdict).toBe('feasible');
      expect(r.solve).toEqual({ kind: 'settled' });
      expect(Math.abs(r.values.M1__W / 0.5e-6 - 1)).toBeLessThan(1e-4);
      expect(r.values.M1__L).toBe(r.values.L_d);
    }
    // A larger drop at the same current and width needs a longer device.
    expect(hi.values.L_d).toBeGreaterThan(lo.values.L_d);
  });

  it('says so when the length the drop needs lies past the table', () => {
    const r = bias(0.7);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(r.solve).toMatchObject({ kind: 'no-solution', unknown: 'L_d' });
  });
});

describe('where a swept choice passes', () => {
  /** A sheet with one knob, x in [0, 10], and the checks given on y = x. */
  const knob = (checks: FileSheet['checks'], equations = [{ name: 'y', expr: 'x' }]) =>
    linesOfFile({
      formatVersion: 3,
      title: 'window',
      params: [{ name: 'x', owner: 'choice', value: 5, range: { min: 0, max: 10 } }],
      equations,
      checks,
    });
  /** The spacing between two of the sweep's samples, divided as often as an edge is halved. */
  const pinned = 10 / (SWEEP_POINTS - 1) / 2 ** WINDOW_EDGE_STEPS;

  it('pins each edge between samples, on its passing side, and names the check that closes it', () => {
    const doc = knob([
      { id: 'floor', kind: 'critical', lhs: 'y', op: '>=', rhs: 2.3 },
      { id: 'ceiling', kind: 'critical', lhs: 'y', op: '<=', rhs: 7.77 },
    ]);
    const s = sweepSheet(doc, 'x', undefined, SWEEP_POINTS, undefined, undefined, {
      windows: true,
    });
    expect(s.windows).toHaveLength(1);
    const [w] = s.windows!;
    expect(w.lo).toBeGreaterThanOrEqual(2.3);
    expect(w.lo - 2.3).toBeLessThanOrEqual(pinned);
    expect(w.hi).toBeLessThanOrEqual(7.77);
    expect(7.77 - w.hi).toBeLessThanOrEqual(pinned);
    expect(w.below).toEqual(['floor']);
    expect(w.above).toEqual(['ceiling']);
  });

  it('reports each stretch apart, and leaves an edge at the end of the range unnamed', () => {
    const doc = knob([{ id: 'gap', kind: 'critical', lhs: 'abs(y - 5)', op: '>=', rhs: 1.5 }]);
    const s = sweepSheet(doc, 'x', undefined, SWEEP_POINTS, undefined, undefined, {
      windows: true,
    });
    expect(s.windows?.map((w) => [w.below, w.above])).toEqual([
      [undefined, ['gap']],
      [['gap'], undefined],
    ]);
    const [a, b] = s.windows!;
    expect(a.lo).toBe(0);
    expect(3.5 - a.hi).toBeLessThanOrEqual(pinned);
    expect(b.lo - 6.5).toBeLessThanOrEqual(pinned);
    expect(b.hi).toBe(10);
  });

  it('names no check where the design stops standing rather than failing one', () => {
    const doc = knob(
      [{ id: 'room', kind: 'critical', lhs: 'r', op: '>=', rhs: 0 }],
      [{ name: 'r', expr: 'sqrt(5 - x)' }],
    );
    const s = sweepSheet(doc, 'x', undefined, SWEEP_POINTS, undefined, undefined, {
      windows: true,
    });
    expect(s.windows).toHaveLength(1);
    expect(5 - s.windows![0].hi).toBeLessThanOrEqual(pinned);
    expect(s.windows![0].above).toEqual([]);
  });

  it('is found only when asked for, so a scan of many choices pays nothing for it', () => {
    const doc = knob([{ id: 'floor', kind: 'critical', lhs: 'y', op: '>=', rhs: 2.3 }]);
    expect(sweepSheet(doc, 'x').windows).toBeUndefined();
  });
});
