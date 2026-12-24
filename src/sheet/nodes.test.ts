// The netlist and its DC wiring check. The check is driven first with statements written by hand,
// whose residuals, voltages and verdicts are worked out on paper beside each test; then through
// documents, where the expected numbers are relations between quantities the sizing reports
// (a residual is V_in less the device's own vgs, say), never values pasted from a run.

import { describe, it, expect } from 'vitest';
import { CONSTANTS } from '../constants';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import { REF, resistorsWithoutDcCurrent } from './flat';
import { formsOf } from './forms';
import { formatProblems, nodesProblems, sheetFormat, unwiredDevices, wiringRefusal } from './nodes';
import { openCircuit } from './circuit';
import type { Poly } from './linear';
import { quantityText } from './quantity';
import { DEFAULT_SETTINGS } from './settings';
import { wiringOf } from './ranges';
import { chooseGivers, type NodePlan } from './plan';
import { STATEMENT_KINDS, type VoltageStatement } from './voltages';
import { NO_ANSWER_NOTE, blocksOf, dofOf, nodeVoltages } from './wiring';
import { linesOf } from './lines';
import { oldFormProblems } from './oldform';
import { asRead, heldDocument } from './lines.fixtures';
import { REFS, sheet, table as libraryTable, twoWayVgs } from './library.fixtures';
import {
  configEligibility,
  exprProvenance,
  levelEligibility,
  resolveSheetRefs,
  runSheet,
  validateSheet,
  evaluateSheet,
} from './index';
import type { DeviceTable } from '../types';
import type {
  DeviceNodes,
  SheetBlock,
  SheetDoc,
  SheetElement,
  SheetGivens,
  SheetResult,
  SheetVar,
} from './types';

// ---------------------------------------------------------------------------------------------
// The check on statements written by hand
// ---------------------------------------------------------------------------------------------

/** A statement V(a) - V(b) = value, with the terms that it reads. */
interface Said extends VoltageStatement {
  readonly value: number;
}
const said = (
  a: string,
  b: string,
  value: number,
  terms: Record<string, number>,
  kind: 'element' | 'anchor' | 'ground',
  tie: string,
  label = tie,
): Said => ({
  a,
  b,
  value,
  sign: 1,
  form: new Map(Object.entries(terms)),
  kind: STATEMENT_KINDS[kind],
  inst: '',
  tie,
  label,
});
/** A component between two nodes. */
const tie = (a: string, b: string, value: number, name: string, terms = {}): Said =>
  said(a, b, value, terms, 'element', name);
/** An imposed node: V(w) - V(ref) = value. */
const held = (w: string, value: number, terms = {}): Said =>
  said(w, REF, value, terms, 'anchor', w, `levels.${w}`);

const TOL = 0.01;
/** The forms of a sheet with no names. */
const NO_FORMS = formsOf({ meaning: () => ({ kind: 'nothing' }) as never });

/** The check of a circuit with these statements only. */
function checked(all: readonly Said[]) {
  const plan: NodePlan = chooseGivers(
    {
      voltages: all,
      currents: [],
      lines: [],
      shares: [],
      laws: [],
      ids: new Map(),
      amounts: new Map(),
      sym: NO_FORMS,
    },
    () => ({ expr: '0', at: '', binds: {} }),
    Object.assign(new Set<string>(), { by: () => undefined }),
  )!;
  const valueOf = (s: VoltageStatement): number => (s as Said).value;
  const at = (w: string): number => {
    const g = plan.givers.get(w);
    if (!g?.by) return 0;
    return at(g.from as string) + (g.wire === g.by.a ? 1 : -1) * valueOf(g.by);
  };
  const blocks = blocksOf(plan, valueOf);
  const form = (s: VoltageStatement): Poly => s.form;
  return {
    plan,
    blocks,
    ...nodeVoltages(plan, blocks, TOL, at),
    dof: dofOf(plan, blocks, form, () => undefined, TOL),
  };
}

function permutations<T>(xs: readonly T[]): T[][] {
  if (xs.length <= 1) return [[...xs]];
  return xs.flatMap((x, i) =>
    permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]),
  );
}

/** What the check decided, reduced to what an order change must not move. */
const verdict = (all: readonly Said[]) => {
  const { blocks, levels, tainted, floating } = checked(all);
  return {
    blocks: blocks.map((b) => ({
      statements: b.statements.map((s) => s.label),
      loops: b.loops.map((l) => [l.by.label, Number(l.residual.toFixed(12))]),
      closes: b.error <= TOL,
    })),
    levels: Object.entries(levels).map(([k, v]) => [k, Number(v.level.toFixed(12)), v.via]),
    tainted,
    floating,
  };
};

describe('the check on statements written by hand: loops, and the voltages it reports', () => {
  it('reads three imposed nodes claiming one node at 0, 1 and 2 as one block that does not close, in every order', () => {
    // p, q, r held at 0, 1, 2; x tied to each by V(x) - V(.) = 0. The first statement in the order of
    // names gives x: it is at 0, with p. The other two are left over, and each is compared with its two
    // nodes: V(q) - V(x) = 1 and V(r) - V(x) = 2, where both statements say 0.
    const all = [
      held('p', 0),
      held('q', 1),
      held('r', 2),
      tie('x', 'p', 0, 'xp'),
      tie('x', 'q', 0, 'xq'),
      tie('x', 'r', 0, 'xr'),
    ];
    const first = verdict(all);
    expect(first.blocks).toHaveLength(1);
    expect(first.blocks[0].closes).toBe(false);
    expect(first.blocks[0].loops).toEqual([
      ['xq', 1],
      ['xr', 2],
    ]);
    // x is given by a statement of a block that does not close: it has no value.
    expect(first.tainted).toEqual(['x']);
    for (const order of permutations(all)) expect(verdict(order)).toEqual(first);
  });

  it('keeps imposed nodes at their authored voltages and trusts a node beyond them through a bridge (a, b, c)', () => {
    // Held a = 1, b = 0; a - b = 0.5; c - a = 0.25. The statement a - b is left over: the nodes are 1 V
    // apart, so it misses by 0.5 V. No loop reads c - a, so c is at 1 + 0.25.
    const w = checked([
      held('a', 1),
      held('b', 0),
      tie('a', 'b', 0.5, 'ab'),
      tie('c', 'a', 0.25, 'ca'),
    ]);
    expect(w.blocks).toHaveLength(1);
    expect(w.blocks[0].error).toBeCloseTo(0.5, 12);
    expect(w.blocks[0].statements.map((s) => s.label)).not.toContain('ca');
    expect(w.levels.a).toEqual({ level: 1, seed: true, via: [] });
    expect(w.levels.b).toEqual({ level: 0, seed: true, via: [] });
    expect(w.levels.c.level).toBeCloseTo(1.25, 12);
    expect(w.levels.c.via).toEqual(['ca']);
    expect(w.tainted).toEqual([]);
  });

  it('breaks a tie between parallel statements by name, never by the order they are written in', () => {
    // Three statements between x (held at 0) and y. The first by name gives y, and the others are left
    // over, with residual V(x) - V(y) - value. Named 0, 7.5, 15 mV in that order: y at 0 and residuals
    // -7.5 and -15 mV, so the block does not close. Named 7.5, 0, 15 mV: y at -7.5 mV and residuals
    // +7.5 and -7.5 mV, so it closes.
    const all = (a: number, b: number, c: number): Said[] => [
      held('x', 0),
      tie('x', 'y', a, 'E1'),
      tie('x', 'y', b, 'E2'),
      tie('x', 'y', c, 'E3'),
    ];
    const open = verdict(all(0, 0.0075, 0.015));
    const closed = verdict(all(0.0075, 0, 0.015));
    expect(open.blocks.map((b) => b.closes)).toEqual([false]);
    expect(closed.blocks.map((b) => b.closes)).toEqual([true]);
    for (const order of permutations(all(0, 0.0075, 0.015))) expect(verdict(order)).toEqual(open);
    for (const order of permutations(all(0.0075, 0, 0.015))) expect(verdict(order)).toEqual(closed);
  });

  it('gives a node by the statement with the fewest others on the way to ground', () => {
    // c and d are held, and c-x-y-d closes a loop. y has one statement to d, which is held, and one to
    // x, which c gives. So d gives y, and the statement between x and y is compared: 1 - 0.5 is 0.5,
    // y is at 2, and the statement says 0.5 where the nodes say -1.5.
    const w = checked([
      held('a', 0),
      held('c', 1),
      held('d', 2),
      tie('c', 'x', 0.5, 'cx'),
      tie('x', 'y', 0.5, 'xy'),
      tie('d', 'y', 0, 'dy'),
    ]);
    expect(w.plan.givers.get('y')?.by?.label).toBe('dy');
    expect(w.blocks.map((b) => b.loops.map((l) => l.by.label))).toEqual([['xy']]);
    expect(w.blocks[0].loops[0].residual).toBeCloseTo(-2, 12);
  });

  it('closes a loop within the 10 mV tolerance and opens one past it', () => {
    const closes = (miss: number): boolean =>
      verdict([held('x', 0), tie('x', 'y', 0, 'E1'), tie('x', 'y', miss, 'E2')]).blocks[0].closes;
    expect(closes(0.0095)).toBe(true);
    expect(closes(0.0105)).toBe(false);
  });

  it('reports an imposed node at its authored voltage, and reads the next node from it there', () => {
    // a and b both held at 0, a - b = 7.5 mV: closes (residual -7.5 mV), and b stays at 0. The
    // statement c - b = 0.1 then puts c at 0.1 V.
    const w = checked([
      held('a', 0),
      held('b', 0),
      tie('a', 'b', 0.0075, 'ab'),
      tie('c', 'b', 0.1, 'cb'),
    ]);
    expect(w.blocks.every((b) => b.error <= TOL)).toBe(true);
    expect(w.levels.b.level).toBe(0);
    expect(w.levels.c.level).toBeCloseTo(0.1, 12);
  });

  it('trusts a node beyond a block that closes and taints one beyond a block that does not', () => {
    // p and q held, x tied to both, d hung off x by d - x = 0.2. With p = q = 0 the block closes
    // and d sits at 0.2; with q = 1 it does not, and both x and d are left without a value.
    const all = (q: number): Said[] => [
      held('p', 0),
      held('q', q),
      tie('x', 'p', 0, 'xp'),
      tie('x', 'q', 0, 'xq'),
      tie('d', 'x', 0.2, 'dx'),
    ];
    expect(checked(all(0)).levels.d.level).toBeCloseTo(0.2, 12);
    const bad = checked(all(1));
    expect(bad.levels.d).toBeUndefined();
    expect(bad.tainted).toEqual(['d', 'x']);
  });

  it('reports a group no imposed node reaches as one floating degree of freedom', () => {
    const w = checked([held('a', 1), tie('u', 'v', 0.3, 'uv')]);
    expect(w.floating).toEqual([['u', 'v']]);
    expect(w.levels.u).toBeUndefined();
  });

  it('reads a statement from a node to itself as a loop of one: g == s states vgs = 0', () => {
    // V(g) - V(g) = 0.5: residual 0 - 0.5. Within 10 mV of zero it closes.
    const off = checked([held('g', 0), tie('g', 'g', 0.5, 'gs', { m__vgs: 1 })]);
    expect(off.blocks.map((b) => b.loops.map((l) => [l.by.label, l.residual]))).toEqual([
      [['gs', -0.5]],
    ]);
    // One real constraint, vgs = 0, proven.
    expect(off.dof).toMatchObject({ proven: 1, bound: 1 });
    const on = checked([held('g', 0), tie('g', 'g', 0.005, 'gs', { m__vgs: 1 })]);
    expect(on.blocks.every((b) => b.error <= TOL)).toBe(true);
  });
});

describe('the rank count of the wiring constraints', () => {
  it('counts a = q, b = 2q, a = p, b = 2p as ONE constraint, kept while it holds', () => {
    // Held a = q and b = 2q; a and b also stand p and 2p above ground. Two loops, rows q - p and
    // 2q - 2p, of rank one. At p = q = 0.3 both hold, so the one constraint is kept as satisfied.
    const { dof } = checked([
      said('gnd', REF, 0, {}, 'ground', '', 'gnd'),
      held('a', 0.3, { qq: 1 }),
      held('b', 0.6, { qq: 2 }),
      tie('a', 'gnd', 0.3, 'Ea', { pp: 1 }),
      tie('b', 'gnd', 0.6, 'Eb', { pp: 2 }),
    ]);
    expect(dof.proven).toBe(1);
    expect(dof.bound).toBe(1);
    expect(dof.constraints).toHaveLength(1);
    expect(dof.constraints[0].satisfied).toBe(true);
  });

  it('drops a loop whose equation reduces to zero: a symbolic identity is not a constraint', () => {
    // Two statements of the same thing between the same nodes: the row is x - x.
    const { dof } = checked([
      held('a', 0),
      tie('a', 'b', 0.4, 'one', { x: 1 }),
      tie('a', 'b', 0.4, 'two', { x: 1 }),
    ]);
    expect(dof).toMatchObject({ proven: 0, bound: 0, constraints: [] });
  });

  it('counts a row with a term it cannot read under BOUND only, naming the term', () => {
    const { dof } = checked([
      held('a', 0),
      tie('a', 'b', 0.4, 'one', { x: 1 }),
      tie('a', 'b', 0.4, 'two', { '~(odd)': 1 }),
    ]);
    expect(dof).toMatchObject({ proven: 0, bound: 1, undecided: ['odd'] });
  });

  it('counts a linear row before rows with an unreadable term: PROVEN 1, not 0', () => {
    // O1 = x + ~a, O2 = y + ~a, P = x - y. Taken in that order the two opaque rows span P and
    // nothing is proven; the linear row first is proven, and only one opaque row survives it.
    const { dof } = checked([
      held('p', 0),
      tie('p', 'q', 0, 'E0'),
      tie('p', 'q', 0, 'E1', { x: 1, '~a': 1 }),
      tie('p', 'q', 0, 'E2', { y: 1, '~a': 1 }),
      tie('p', 'q', 0, 'E3', { x: 1, y: -1 }),
    ]);
    expect(dof).toMatchObject({ proven: 1, bound: 2 });
  });
});

// ---------------------------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------------------------

// The demo device over drain and body voltage, reaching past every bias below.
const t = generateDemoDevice({
  vds: { min: 0, max: 1.8, step: 0.05 },
  vsb: { min: 0, max: 0.9, step: 0.05 },
});

const param = (name: string, value: number, extra: Partial<SheetVar> = {}): SheetVar => ({
  name,
  value,
  ...extra,
});
const vparam = (name: string, value: number): SheetVar =>
  param(name, value, { unit: 'V', class: 'independent' });
/** A one-device child: givens over its own params, publishing what a parent reads. */
const leaf = (polarity: 'n' | 'p', givens: SheetGivens, params: [string, number][]): SheetDoc => ({
  title: `${polarity} device`,
  polarity,
  params: params.map(([n, v]) => param(n, v)),
  givens,
  equations: [],
  checks: [],
  provides: ['vgs', 'id', 'gm', 'gds', 'W'],
});
const block = (
  name: string,
  doc: SheetDoc,
  params: Record<string, string>,
  nodes?: DeviceNodes | DeviceNodes[],
): SheetBlock => ({
  name,
  doc,
  params,
  ...(nodes ? { nodes } : {}),
});
const nodesWarnings = (r: { warnings: { rule: string; severity: string; message: string }[] }) =>
  r.warnings.filter((w) => w.rule === 'sheet-nodes');

/**
 * A CMOS inverter with its input HELD at V_in and each device sized at its own inversion level:
 * the gates are wired to one wire and nothing makes them agree. The p device's drain voltage is
 * passed through `p_sign`, declared a selector or not.
 */
function inverter(o: { selector?: boolean; pFactor?: string; ldSel?: string } = {}): SheetDoc {
  return {
    title: 'inverter',
    polarity: 'n',
    formatVersion: 2,
    params: [
      vparam('VDD', 1.8),
      vparam('V_in', 0.7),
      vparam('V_out', 0.9),
      param('p_sign', 1, o.selector === false ? {} : { convention: 'axis-sign' }),
    ],
    blocks: [
      block(
        'n',
        leaf('n', { L: '0.5e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
          ['I', 20e-6],
          ['vd', 0.9],
        ]),
        { vd: 'V_out' },
        {
          d: 'out',
          g: 'in',
          s: 'gnd',
          b: 'gnd',
        },
      ),
      block(
        'p',
        leaf('p', { L: '0.5e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
          ['I', 20e-6],
          ['vd', 0.9],
        ]),
        { I: o.pFactor ? `${o.pFactor}*n__id` : 'n__id', vd: o.ldSel ?? 'p_sign*(VDD - V_out)' },
        { d: 'out', g: 'in', s: 'vdd', b: 'vdd' },
      ),
    ],
    levels: { vdd: 'VDD', in: 'V_in' },
    equations: [],
    checks: [],
  };
}

const vgsOf = (r: SheetResult, name: string): number =>
  r.blocks!.find((b) => b.name === name)!.sizing!.vgs;
const idOf = (r: SheetResult, name: string): number =>
  r.blocks!.find((b) => b.name === name)!.sizing!.id;

/** A voltage as the loop warning gives it. */
const volts = (v: number): string => quantityText(v, 'V', 4);
/** A voltage difference under a volt, as the loop warning gives it. */
const millivolts = (v: number): string => `${Number((v * 1e3).toPrecision(4))}\u00a0mV`;

describe('the inverter with a held input: both gate claims, and the rank count', () => {
  it('reports the two loops through the shared gate with both claims, and the output balance as an identity', () => {
    // The sheet imposes in, vdd and gnd. What each gate says is left over, and is compared with them:
    // V(gnd) - V(in) against -n.vgs, and V(in) - V(vdd) against -p.vgs (the p device's physical vgs is
    // -p.vgs on an N-style table). The output loop V_out - VDD + (VDD - V_out) is zero.
    const r = runSheet(inverter(), t);
    const vn = vgsOf(r, 'n');
    const vp = vgsOf(r, 'p');
    expect(r.nodes!.disputes[0].chords).toEqual([
      { relation: 'n.gs', residual: expect.closeTo(vn - 0.7, 12) },
      { relation: 'p.gs', residual: expect.closeTo(vp - 1.1, 12) },
      { relation: 'p.ds', residual: expect.closeTo(0, 12) },
    ]);
    expect(r.nodes!.state).toBe('checked-with-findings');
    // Both claims of the loop that misses by the most, each with what it reads along: no value is
    // chosen for the shared gate's partner. The other loop is counted, with the statement that both
    // read. The loop through the output closes, so the message leaves out its devices' vds.
    const [raised] = nodesWarnings(r);
    expect(raised.message).toContain(
      `The gate-source voltage of transistor p puts node in ${volts(vp)} below node vdd. ` +
        `The imposed voltage of node in and the imposed voltage of node vdd put it ` +
        `${volts(1.1)} below. The difference is ${millivolts(1.1 - vp)}, ` +
        `and the limit is 10\u00a0mV. To first order, this changes the current of transistor p by `,
    );
    expect(raised.message).toContain(
      ` 1 more loop does not close. The imposed voltage of node in is in both loops. ` +
        `Derive one of these voltages from the others, `,
    );
    expect(raised.message).not.toMatch(/drain-source|disputed/);
    expect(raised.message).toMatch(/Derive one of these voltages from the others, or .*\.$/);
    expect(r.nodes!.tainted).toEqual(['out']);
  });

  it('is over-determined by two, proven, with the selector declared — and by two proven of three when it is not', () => {
    const declared = runSheet(inverter(), t).nodes!.dof;
    expect(declared).toMatchObject({ proven: 2, bound: 2 });
    // Undeclared, p_sign*(VDD - V_out) is a product of params: the drain loop becomes a row the
    // count cannot read, which lands under BOUND and never under PROVEN.
    const bare = runSheet(inverter({ selector: false }), t).nodes!.dof;
    expect(bare).toMatchObject({ proven: 2, bound: 3 });
    expect(bare.undecided[0]).toContain('p_sign*(VDD - V_out)');
  });

  it('keeps the row of a param that merely equals 1 and carries no marker', () => {
    const doc = inverter({ ldSel: 'g*(VDD - V_out)' });
    doc.params.push(param('g', 1));
    expect(runSheet(doc, t).nodes!.dof.bound).toBe(3);
  });

  it('does not read a selector distributed over a sum: p_sign*VDD - p_sign*V_out reports under BOUND', () => {
    expect(runSheet(inverter({ ldSel: 'p_sign*VDD - p_sign*V_out' }), t).nodes!.dof).toMatchObject({
      proven: 2,
      bound: 3,
    });
  });

  it('gives the same warnings and report in every order its blocks and node voltages are written in', () => {
    // The p device is given the n device's current as a number, so neither block reads the other
    // and both orders size the same design.
    const doc = inverter();
    doc.blocks![1].params = { ...doc.blocks![1].params, I: '20e-6' };
    const swapped = {
      ...doc,
      blocks: [...doc.blocks!].reverse(),
      levels: { in: 'V_in', vdd: 'VDD' },
    };
    const a = runSheet(doc, t);
    const b = runSheet(swapped, t);
    expect(nodesWarnings(b).map((w) => w.message)).toEqual(nodesWarnings(a).map((w) => w.message));
    expect(b.nodes).toEqual(a.nodes);
  });

  it('takes a declared selector from its table, and holds a typed one to a table that records no direction', () => {
    const refused = (d: SheetDoc, table = t): boolean =>
      runSheet(d, table).warnings.some(
        (w) =>
          w.rule === 'sheet-nodes' &&
          w.severity === 'error' &&
          w.message.includes('"p_sign" is an axis-sign selector'),
      );
    const flipped = (d: SheetDoc): SheetDoc => ({
      ...d,
      params: d.params.map((p) => (p.name === 'p_sign' ? { ...p, value: -1 } : p)),
    });
    // The table's vgs axis runs positive, so p_sign is +1 whatever the sheet types.
    const r = runSheet(flipped(inverter()), t);
    expect(r.values.p_sign).toBe(1);
    expect(refused(flipped(inverter()))).toBe(false);
    expect(r.warnings.find((w) => w.rule === 'sheet-selector')?.message).toMatch(
      /^p_sign is \+1, the vgs axis sign of the table its devices are sized on: .*; the sheet types −1$/,
    );
    // On a table that records no direction the typed value stands, and the check holds it to the
    // table wherever an axis reads it, even outside the root product: no sign is right there.
    const twoWay = twoWayVgs(t);
    expect(refused(inverter(), twoWay)).toBe(true);
    expect(runSheet(inverter(), twoWay).verdict?.verdict).toBe('undetermined');
    expect(refused(inverter({ ldSel: 'p_sign*VDD - p_sign*V_out' }), twoWay)).toBe(true);
  });
});

describe('the current balance', () => {
  it('sums the currents flowing INTO a node nothing holds: an n drain draws its current out, a p drain returns it', () => {
    // On the output wire: the n device's drain carries I_n out of the wire, the p device's drain
    // carries I_p into it. The balance gives the p device the current of the n device, and the 1.5
    // times that the sheet states is compared with it.
    const r = runSheet(inverter({ pFactor: '1.5' }), t);
    const out = r.nodes!.balance.find((b) => b.wire === 'out')!;
    const iN = idOf(r, 'n');
    expect(idOf(r, 'p')).toBe(iN);
    expect(out.residual).toBe(0);
    expect(out.branches).toEqual([
      { terminal: 'n.d', current: -iN },
      { terminal: 'p.d', current: iN },
    ]);
    const said = nodesWarnings(r).filter((w) => w.message.includes('currents at node'));
    expect(said.map((w) => w.message)).toEqual([
      'Transistor p states a drain current of 30\u00a0µA, and the other currents at node out give it 20\u00a0µA. The difference is 50%, and the limit is 0.1%. The sizes follow the nodes, not the stated current.',
    ]);
    expect(r.verdict?.verdict).toBe(runSheet(inverter(), t).verdict?.verdict);
  });

  it('reports a node whose currents agree, and raises nothing for it', () => {
    const r = runSheet(inverter(), t);
    expect(r.nodes!.balance.find((b) => b.wire === 'out')!.residual).toBeCloseTo(0, 18);
    expect(nodesWarnings(r).some((w) => w.message.includes('currents at node'))).toBe(false);
  });
});

describe('a resistor in series with a capacitor carries no DC current', () => {
  const MILLER = 'multistage/two-stage-miller-ota.json';
  const miller = (): SheetDoc => resolveSheetRefs(sheet(MILLER), REFS).doc;

  it('puts both of its ends at one voltage, and both nodes it is wired to still balance', () => {
    const r = runSheet(miller(), libraryTable);
    const { levels, balance } = r.nodes!;
    expect(levels.z!.level).toBe(levels.o1!.level);
    expect(levels.z!.level).toBeGreaterThan(0);
    // Without the resistor, and with Cc on o1 itself, every other node reads the same.
    const doc = miller();
    const bare = runSheet(
      {
        ...doc,
        elements: doc
          .elements!.filter((e) => e.name !== 'Rz')
          .map((e) => (e.name === 'Cc' ? { ...e, between: ['o1', 'out'] } : e)),
      },
      libraryTable,
    ).nodes!;
    const { z: _z, ...rest } = levels;
    expect(rest).toEqual(bare.levels);
    expect(balance).toEqual(bare.balance);
    expect(balance.map((b) => b.wire)).toEqual(expect.arrayContaining(['o1', 'out']));
    expect(nodesWarnings(r)).toEqual([]);
  });

  it('may read a result of the sizing, where the same resistor on a port may not', () => {
    expect(errors(validateSheet(miller()))).toEqual([]);
    const doc = miller();
    // A parent can connect the middle node of a block that has it as a port.
    const open = { ...doc, ports: [...doc.ports!, 'z'] };
    expect([...resistorsWithoutDcCurrent(linesOf(open))]).toEqual([]);
    expect(errors(validateSheet(open)).join()).toContain('component "Rz" value: "Rz" cannot');
    const parent: SheetDoc = {
      title: 'a parent that connects the middle node',
      formatVersion: 2,
      params: [],
      blocks: [{ name: 'amp', doc: open, ports: { vinp: 'vinp', vinn: 'vinn', z: 'mid' } }],
      elements: [{ name: 'Rmid', kind: 'R', between: ['mid', 'gnd'], value: 1e6 }],
      ports: ['vinp', 'vinn'],
      equations: [],
      checks: [],
    };
    expect(errors(validateSheet(parent)).join()).toContain('component "Rz" value: "Rz" cannot');
  });

  /** A transistor at 20 µA and 0.9 V under a resistor from the supply, with a capacitor at the
   *  node between them. */
  const loaded = (connect: 'nodes' | 'ports'): SheetDoc => {
    const m = leaf('n', { L: '0.5e-6', id: '20e-6', gm_id: '12', vds: '0.9', vsb: '0' }, []);
    const wired: SheetDoc = {
      ...m,
      formatVersion: 2,
      nodes: { d: 'd', g: 'g', s: 'gnd', b: 'gnd' },
      ports: ['d', 'g'],
    };
    return {
      title: 'a stage with a resistor load',
      formatVersion: 2,
      params: [vparam('VDD', 1.8), param('R', 45e3, { class: 'independent' })],
      blocks: [
        connect === 'nodes'
          ? block('m', m, {}, { d: 'x', g: 'g', s: 'gnd', b: 'gnd' })
          : { name: 'm', doc: wired, ports: { d: 'x', g: 'g' } },
      ],
      levels: { vdd: 'VDD' },
      ports: ['g'],
      elements: [
        { name: 'RL', kind: 'R', between: ['vdd', 'x'], value: 'R' },
        { name: 'CL', kind: 'C', between: ['x', 'gnd'], value: 1e-12 },
      ],
      equations: [],
      checks: [],
    };
  };

  it.each(['nodes', 'ports'] as const)(
    'does not count a resistor that feeds a transistor connected through %s',
    (connect) => {
      const doc = loaded(connect);
      expect([...resistorsWithoutDcCurrent(linesOf(doc))]).toEqual([]);
      const r = runSheet(doc, t);
      expect(nodesWarnings(r)).toEqual([]);
      expect(r.nodes!.levels.x!.level).toBeCloseTo(0.9, 12);
      // 0.9 V across 45 kΩ is the transistor's 20 µA.
      const x = r.nodes!.balance.find((b) => b.wire === 'x')!;
      expect(x.branches.find((b) => b.terminal === 'RL')!.current).toBeCloseTo(20e-6, 12);
      expect(x.residual).toBeCloseTo(0, 12);
    },
  );

  it('does not count two resistors that meet at a node with a capacitor, or a node with a voltage', () => {
    const rc = (extra: Partial<SheetDoc>): string[] => [
      ...resistorsWithoutDcCurrent(linesOf({ ...loaded('nodes'), ...extra })),
    ];
    const half = (name: string, a: string, b: string): SheetElement => ({
      name,
      kind: 'R',
      between: [a, b],
      value: 22.5e3,
    });
    const C: SheetElement = { name: 'CL', kind: 'C', between: ['mid', 'gnd'], value: 1e-12 };
    // Current runs from the supply through both halves, past the capacitor.
    expect(rc({ elements: [half('R1', 'vdd', 'mid'), half('R2', 'mid', 'x'), C] })).toEqual([]);
    // One of them alone on the capacitor's node carries nothing.
    expect(rc({ elements: [half('R1', 'vdd', 'mid'), C] })).toEqual(['R1']);
    expect(
      rc({ elements: [half('R1', 'vdd', 'mid'), C], levels: { vdd: 'VDD', mid: '0.9' } }),
    ).toEqual([]);
  });
});

/**
 * A source follower: gate held at V_in, drain held at VDD, source derived. Its drain-source and
 * body voltages are written from an estimate of its own gate-source voltage, solved or typed.
 */
function follower(solved: boolean): SheetDoc {
  return {
    title: 'follower',
    polarity: 'n',
    formatVersion: 2,
    params: [
      vparam('VDD', 1.8),
      vparam('V_in', 1.2),
      param('vgs_est', 0.5, solved ? { solveFor: 'm__vgs', min: 0.2, max: 1.5 } : {}),
    ],
    blocks: [
      block(
        'm',
        leaf('n', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd', vsb: 'vs' }, [
          ['I', 10e-6],
          ['vd', 1],
          ['vs', 0.6],
        ]),
        { vd: 'VDD - V_in + vgs_est', vs: 'V_in - vgs_est' },
        { d: 'vdd', g: 'in', s: 'out', b: 'gnd' },
      ),
    ],
    levels: { vdd: 'VDD', in: 'V_in' },
    // The output is what the follower drives: a port, whose other end is outside this sheet.
    ports: ['out'],
    equations: [],
    checks: [],
  };
}

describe('the source follower: an ideal bias, a held drain, a derived source', () => {
  it('reports the conflict with both claims and chooses no value for the source', () => {
    // Canonical tree from gnd: ref at 0, out at vsb = V_in - vgs_est, then in and vdd at their
    // levels. The chord m.gs reads V_in - (V_in - vgs_est) - vgs = vgs_est - vgs; the chord m.ds
    // reads (V_in - vgs_est) - VDD + (VDD - V_in + vgs_est) = 0.
    const r = runSheet(follower(false), t);
    const vgs = vgsOf(r, 'm');
    const chords = r.nodes!.disputes[0].chords;
    expect(chords.find((c) => c.relation === 'm.gs')!.residual).toBeCloseTo(0.5 - vgs, 12);
    expect(chords.find((c) => c.relation === 'm.ds')!.residual).toBeCloseTo(0, 12);
    const [raised] = nodesWarnings(r);
    expect(raised.message).toContain(
      `The gate-source voltage of transistor m puts node in ${millivolts(vgs)} above node out. ` +
        `The imposed voltage of node in and the source-body voltage of that device put it ` +
        `500\u00a0mV above.`,
    );
    expect(r.nodes!.levels.out).toBeUndefined();
    expect(r.nodes!.tainted).toEqual(['out']);
  });

  it('quotes the two voltages with as many digits as tell them apart', () => {
    const doc = follower(false);
    const vgs = vgsOf(runSheet(follower(true), t), 'm');
    const near = {
      ...doc,
      params: doc.params.map((p) => (p.name === 'vgs_est' ? { ...p, value: vgs + 2e-5 } : p)),
    };
    const settings = { ...DEFAULT_SETTINGS, closureTol: 1e-5 };
    const [raised] = nodesWarnings(runSheet(near, t, undefined, undefined, { settings }));
    const [, one, other] =
      /puts node in ([\d.]+)\smV above node out\. .* put it ([\d.]+)\smV above\./.exec(
        raised.message,
      )!;
    expect(Number(other) - Number(one)).toBeGreaterThan(0.01);
    expect(raised.message).toContain('and the limit is 0.01\u00a0mV.');
  });

  it('closes once the estimate is solved, derives the source, and keeps vgs - vgs_est as a satisfied constraint', () => {
    const r = runSheet(follower(true), t);
    expect(r.nodes!.state).toBe('checked-clean');
    expect(r.nodes!.levels.out.level).toBeCloseTo(1.2 - vgsOf(r, 'm'), 5);
    // Derived from the first imposed wire, gnd, along the tree edge the body relation is.
    expect(r.nodes!.levels.out.via).toEqual(['m.bs']);
    // The row vgs_est - m__vgs is not an identity — it holds because a solve makes it hold — so it
    // is kept, proven, and reported as satisfied.
    expect(r.nodes!.dof).toMatchObject({ proven: 1, bound: 1 });
    expect(r.nodes!.dof.constraints[0]).toMatchObject({ satisfied: true, proven: true });
  });
});

describe('the structure gate: a node the wiring states twice', () => {
  /** The gate's findings on the wiring, as the result carries them. */
  const wiring = (r: SheetResult) => (r.structure ?? []).filter((f) => f.why === 'wiring');
  /** The sheet's own item. */
  const sheetItem = (r: SheetResult) => r.items?.find((i) => i.kind === 'sheet' && !i.path.length);

  it('refuses the inverter before evaluation: the held input and each sized gate set one node', () => {
    // Every value the two loops read is set before anything is solved: V_in and VDD are typed and
    // each device is sized at its own typed current and gm/ID, so nothing can make them agree.
    const r = runSheet(inverter(), t);
    expect(wiring(r)).toEqual([
      expect.objectContaining({
        names: ['gnd', 'in'],
        relations: expect.arrayContaining(['levels.in', 'n.gs']),
      }),
      expect.objectContaining({
        names: ['in', 'vdd'],
        relations: ['levels.in', 'levels.vdd', 'p.gs'],
      }),
    ]);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(sheetItem(r)).toMatchObject({
      status: 'failed',
      cause: { kind: 'not-determined', data: { why: 'wiring' } },
    });
    // Nothing the evaluation computes reads a wire: the design is evaluated and shown, and the
    // wiring check still reports what it reads at it.
    expect(r.blocks!.every((b) => b.sizing?.ok)).toBe(true);
    expect(r.nodes!.dof).toMatchObject({ proven: 2 });
    // The sheet stands by no design: the point has no answer.
    expect(r.verdict?.verdict).toBe('undetermined');
    // The app and a script get the same result.
    const e = evaluateSheet(inverter(), t);
    expect(e.structure).toEqual(r.structure);
    expect(e.items?.map((i) => [i.kind, i.name, i.status])).toEqual(
      r.items?.map((i) => [i.kind, i.name, i.status]),
    );
  });

  it('names both statements and the fix', () => {
    const r = runSheet(follower(false), t);
    const [f] = wiring(r);
    expect(f.names).toEqual(['gnd', 'in', 'out']);
    expect(f.relations).toEqual(expect.arrayContaining(['levels.in', 'm.gs', 'm.bs']));
    expect(sheetItem(r)).toMatchObject({
      cause: {
        data: {
          structure: [
            expect.objectContaining({
              why: 'wiring',
              fix: expect.stringMatching(
                /^Remove .*, or write one of them in terms of the others?\.$/,
              ),
            }),
          ],
        },
      },
    });
  });

  it('names no ground among the statements', () => {
    for (const f of wiring(runSheet(inverter(), t))) expect(f.relations).not.toContain('gnd');
  });

  it('reads the design as written, not as a hold rewrites it', () => {
    // The gate is held at V_in and the device is given vgs = V_in: an identity at the design
    // point. In a corner check, its gate voltage comes from the table at the fixed width, so
    // the same loop reads two statements; the count reads the design as the author wrote it.
    const doc: SheetDoc = {
      title: 'cs',
      polarity: 'n',
      formatVersion: 2,
      params: [vparam('VDD', 1.8), vparam('V_in', 0.6), vparam('V_out', 0.9), param('I', 10e-6)],
      givens: { L: '0.5e-6', vgs: 'V_in', id: 'I', vds: 'V_out' },
      nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
      levels: { in: 'V_in', out: 'V_out' },
      equations: [],
      checks: [],
      operatingRange: [{ name: 'hi', set: { V_out: '1.0' } }],
    };
    const r = runSheet(doc, t);
    expect(r.structure).toBeUndefined();
    expect(r.rangeEnds?.map((e) => [e.name, e.verdict?.verdict, e.error])).toEqual([
      ['hi', 'compliant', undefined],
    ]);
  });

  it('leaves a node voltage that reads an assumed value to the refusal of assumed voltages', () => {
    // The follower's source written from V_out: typed, it states the source wire beside the
    // device's sized gate-source voltage; classed assumed, it is a guess the refusal of assumed
    // levels already reports, once.
    const doc = (cls: Partial<SheetVar>): SheetDoc => ({
      title: 'follower',
      polarity: 'n',
      formatVersion: 2,
      params: [vparam('VDD', 1.8), vparam('V_in', 1.2), param('V_out', 0.6, cls)],
      blocks: [
        block(
          'm',
          leaf('n', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd', vsb: 'vs' }, [
            ['I', 10e-6],
            ['vd', 1],
            ['vs', 0.6],
          ]),
          { vd: 'VDD - V_out', vs: 'V_out' },
          { d: 'vdd', g: 'in', s: 'out', b: 'gnd' },
        ),
      ],
      levels: { vdd: 'VDD', in: 'V_in' },
      ports: ['out'],
      equations: [],
      checks: [],
    });
    expect(wiring(runSheet(doc({}), t))).toHaveLength(1);
    const assumed = runSheet(doc({ unit: 'V', class: 'assumed' }), t);
    expect(assumed.structure).toBeUndefined();
    expect(sheetItem(assumed)?.status).toBe('ok');
  });

  it('counts each number written at one place as a decision of its own, whatever its value', () => {
    // One device with its gate held and its gate-source voltage given: two decisions about the
    // gate wire unless one is written in terms of the other.
    const cs = (level: string, vgs: string, V_in = 0.6): SheetDoc => ({
      title: 'cs',
      polarity: 'n',
      formatVersion: 2,
      params: [
        vparam('V_in', V_in),
        vparam('V_g', 0.6),
        vparam('V_out', 0.9),
        param('I', 10e-6),
        param('n', 25, { class: 'independent' }),
        param('x', 0.2, { class: 'independent' }),
      ],
      givens: { L: '0.5e-6', vgs, id: 'I', vds: 'V_out' },
      nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
      levels: { in: level, out: 'V_out' },
      equations: [],
      checks: [],
    });
    const twice = (level: string, vgs: string, V_in?: number) => {
      const doc = cs(level, vgs, V_in);
      expect(validateSheet(doc).filter((w) => w.severity === 'error')).toEqual([]);
      return wiring(runSheet(doc, t)).map((f) => f.relations);
    };
    // Two typed params of one value, a number against a param, two numbers that agree, two that
    // do not: each is two decisions about the gate wire.
    for (const [level, vgs] of [
      ['V_in', 'V_g'],
      ['0.6', 'V_in'],
      ['0.6', '0.6'],
      ['0.6', '0.7'],
    ])
      expect(twice(level, vgs), `${level} / ${vgs}`).toEqual([['levels.in', 'givens.gs']]);
    // One decision written twice: the level and the given read the same param. The drain's level
    // and its given vds read V_out the same way.
    expect(twice('V_in', 'V_in')).toEqual([]);
    // A named constant is no decision: written at two places it is one symbol, and cancels. A
    // number written against it is a decision of its own.
    expect(twice('10*UT', 'UT*10')).toEqual([]);
    expect(twice('10*UT', '0.2585')).toEqual([['levels.in', 'givens.gs']]);
    // A constant times a param is that param scaled: a typed decision, refused against the held
    // level whether or not the values agree, and one decision where both read it the same way.
    for (const V_in of [0.6, 25 * CONSTANTS.UT])
      expect(twice('V_in', 'n*UT', V_in), `n*UT at ${V_in}`).toEqual([['levels.in', 'givens.gs']]);
    for (const V_in of [0.6, Math.PI * 0.2])
      expect(twice('V_in', 'pi*x', V_in), `pi*x at ${V_in}`).toEqual([['levels.in', 'givens.gs']]);
    expect(twice('n*UT', 'UT*n')).toEqual([]);
    // A term of constants and numbers alone is a constant, however it is spelled.
    expect(twice('23*UT', 'k*T/q*23')).toEqual([]);
    expect(twice('23*UT', '-UT*(-23)')).toEqual([]);
    // Two spellings whose values differ in the last bit are one value.
    expect(twice('k*T*2.476/q', '2.476*UT')).toEqual([]);
    // The thermal voltage as it is usually written: a quotient of constants times a param.
    for (const V_in of [0.6, (25 * CONSTANTS.k * 300.15) / CONSTANTS.q])
      expect(twice('V_in', 'n*k*T/q', V_in), `n*k*T/q at ${V_in}`).toEqual([
        ['levels.in', 'givens.gs'],
      ]);
  });

  it('reads a table scalar as the value of the table each node voltage is evaluated on', () => {
    // The parent holds a at 10*UT on its own table; the block's device is given vgs = 10*UT on a
    // table of its own. At one temperature the two are one value; at another they are two.
    const hot = { ...t, meta: { ...t.meta, temp: 85 } };
    const doc: SheetDoc = {
      title: 'two tables',
      polarity: 'n',
      formatVersion: 2,
      params: [vparam('VDD', 1.8)],
      blocks: [
        block(
          'm',
          leaf('n', { L: '0.5e-6', id: 'I', vgs: '10*UT', vds: 'vd' }, [
            ['I', 10e-6],
            ['vd', 1.8],
          ]),
          { vd: 'VDD' },
          { d: 'vdd', g: 'a', s: 'gnd', b: 'gnd' },
        ),
      ],
      levels: { a: '10*UT', vdd: 'VDD' },
      equations: [],
      checks: [],
    };
    const on = (table: typeof t) => {
      const placed: SheetDoc = { ...doc, blocks: [{ ...doc.blocks![0], device: 'dev' }] };
      expect(validateSheet(placed).filter((w) => w.severity === 'error')).toEqual([]);
      return wiring(runSheet(placed, t, (id) => (id === 'dev' ? table : undefined)));
    };
    expect(on(t)).toEqual([]);
    expect(on(hot).map((f) => f.relations)).toEqual([expect.arrayContaining(['levels.a', 'm.gs'])]);
    // A device whose table is not resolved: its table's UT is not known, so no loop through it is
    // counted, and the block's own refusal stands alone.
    const missing: SheetDoc = { ...doc, blocks: [{ ...doc.blocks![0], device: 'missing' }] };
    expect(wiring(runSheet(missing, t, () => undefined))).toEqual([]);
  });

  it('reads a number a parent writes once as one decision, wherever the child reads it', () => {
    // The parent sets vg to 0.6 once; the child holds its gate at vg and gives its device vg.
    const child: SheetDoc = {
      title: 'cs',
      polarity: 'n',
      formatVersion: 2,
      params: [vparam('vg', 0.5), vparam('V_out', 0.9), param('I', 10e-6)],
      givens: { L: '0.5e-6', vgs: 'vg', id: 'I', vds: 'V_out' },
      nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
      levels: { in: 'vg', out: 'V_out' },
      equations: [],
      checks: [],
    };
    const doc: SheetDoc = {
      title: 'parent',
      polarity: 'n',
      formatVersion: 2,
      params: [],
      blocks: [{ name: 'a', doc: child, params: { vg: '0.6' }, ports: {} }],
      equations: [],
      checks: [],
    };
    expect(validateSheet(doc).filter((w) => w.severity === 'error')).toEqual([]);
    expect(runSheet(doc, t).structure).toBeUndefined();
  });

  it('leaves a loop a solve may close to the wiring check, which reads it at the design', () => {
    // vgs_est is solved: the loop reads it, so it is the solve's to make hold.
    const r = runSheet(follower(true), t);
    expect(wiring(r)).toEqual([]);
    expect(r.structure).toBeUndefined();
    expect(r.nodes!.dof).toMatchObject({ proven: 1 });
  });

  it('counts no identity, and no loop it cannot read as linear', () => {
    // A diode's gate and drain relations say the same thing.
    expect(
      runSheet(
        {
          title: 'diode',
          polarity: 'n',
          formatVersion: 2,
          params: [param('I', 10e-6)],
          givens: { L: '0.5e-6', id: 'I', gm_id: '10' },
          nodes: { d: 'x', g: 'x', s: 'gnd', b: 'gnd' },
          equations: [],
          checks: [],
        },
        t,
      ).structure,
    ).toBeUndefined();
    // Undeclared, p_sign*(VDD - V_out) is a product: the drain loop is not counted, the two gate
    // loops still are.
    expect(wiring(runSheet(inverter({ selector: false }), t))).toHaveLength(2);
  });
});

describe('a structural diode: the gate on the drain node', () => {
  const diodeGivens: SheetGivens = { L: '0.5e-6', id: 'I', gm_id: '10' };
  const own = (extra: Partial<SheetDoc> = {}, givens: Partial<SheetGivens> = {}): SheetDoc => ({
    title: 'diode',
    polarity: 'n',
    params: [param('I', 10e-6)],
    givens: { ...diodeGivens, ...givens },
    equations: [],
    checks: [],
    ...extra,
  });
  const wired = (
    givens: Partial<SheetGivens> = {},
    nodes: DeviceNodes = { d: 'x', g: 'x', s: 'gnd', b: 'gnd' },
  ): SheetDoc => own({ formatVersion: 2, nodes, ports: ['x'] }, givens);

  it('is sized on the vds = vgs diagonal exactly as diode: true is', () => {
    const legacy = runSheet(own({}, { diode: true }), t);
    const derived = runSheet(wired(), t);
    expect(derived.warnings.filter((w) => w.severity === 'error')).toEqual([]);
    expect(derived.sizing!.vgs).toBe(legacy.sizing!.vgs);
    expect(derived.sizing!.W).toBe(legacy.sizing!.W);
  });

  it('adds no constraint: its gate and drain relations say the same thing', () => {
    expect(runSheet(wired(), t).nodes!.dof).toMatchObject({ proven: 0, bound: 0 });
  });

  it('refuses a flag the nodes contradict, either way, and a vds beside the connection', () => {
    const errs = (d: SheetDoc): string[] =>
      validateSheet(d)
        .filter((w) => w.severity === 'error')
        .map((w) => w.message);
    expect(
      errs(wired({ diode: false })).some((m) => m.includes('but the givens say diode: false')),
    ).toBe(true);
    expect(runSheet(wired({ diode: false }), t).verdict?.verdict).toBe('undetermined');
    expect(
      errs(wired({ diode: true }, { d: 'x', g: 'y', s: 'gnd', b: 'gnd' })).some((m) =>
        m.includes('the givens say diode: true'),
      ),
    ).toBe(true);
    expect(
      errs(wired({ vds: '0.6' })).some((m) => m.includes('the nodes put the gate on the drain')),
    ).toBe(true);
  });

  it('connects a child as a diode from the parent block, and sizes it there', () => {
    const parent = (nodes: DeviceNodes, flag?: boolean): SheetDoc => ({
      title: 'parent',
      polarity: 'n',
      formatVersion: 2,
      params: [],
      ports: ['x'],
      blocks: [
        block(
          'm',
          leaf('n', { ...diodeGivens, ...(flag ? { diode: true } : {}) }, [['I', 10e-6]]),
          {},
          nodes,
        ),
      ],
      equations: [],
      checks: [],
    });
    const viaWires = runSheet(parent({ d: 'x', g: 'x', s: 'gnd', b: 'gnd' }), t);
    const viaFlag = runSheet(parent({ d: 'x', g: 'x', s: 'gnd', b: 'gnd' }, true), t);
    expect(viaWires.warnings.filter((w) => w.severity === 'error')).toEqual([]);
    expect(viaWires.blocks![0].sizing!.vgs).toBe(viaFlag.blocks![0].sizing!.vgs);
  });

  it('round-trips: the legacy flag stays a flag, the nodes stay nodes, and no flag is written into the document', () => {
    // The flag on a sheet that declares it is not a circuit: the one place it still stands alone.
    const legacy = own({ formatVersion: 2, nodes: 'none' }, { diode: true });
    expect(JSON.parse(JSON.stringify(legacy))).toEqual(legacy);
    expect(validateSheet(legacy).filter((w) => w.severity === 'error')).toEqual([]);
    const v2 = wired();
    const back = JSON.parse(JSON.stringify(v2)) as SheetDoc;
    expect(back.nodes).toEqual({ d: 'x', g: 'x', s: 'gnd', b: 'gnd' });
    expect(back.givens?.diode).toBeUndefined();
    // The structural diode is applied to a copy the evaluation reads; the authored document keeps
    // its wires as written and gains no flag.
    expect(asRead(v2).givens?.diode).toBe(true);
    expect(v2.givens?.diode).toBeUndefined();
  });

  it('passes a document with no wiring through untouched, so no library sheet moves', () => {
    const doc = own({}, { vds: '0.6' });
    expect(asRead(doc)).toEqual(doc);
  });
});

describe('the fixed-hardware rewrite keeps the wiring', () => {
  /** A wired simple mirror: a reference wired as a diode (no flag) and an output on its gate. */
  const mirror: SheetDoc = {
    title: 'mirror',
    polarity: 'n',
    formatVersion: 2,
    params: [
      vparam('V_out', 0.9),
      vparam('VDD', 1.8),
      param('I_in', 20e-6, { unit: 'A', class: 'independent' }),
      param('V_lo', 0.6, { unit: 'V', class: 'independent' }),
      param('V_hi', 1.2, { unit: 'V', class: 'independent' }),
    ],
    blocks: [
      block(
        'ref',
        leaf('n', { L: '1e-6', id: 'I', gm_id: '8' }, [['I', 20e-6]]),
        { I: 'I_in' },
        { d: 'g', g: 'g', s: 'gnd', b: 'gnd' },
      ),
    ],
    givens: { L: '1e-6', W: '4*ref__W', vgs: 'ref__vgs', vds: 'V_out' },
    nodes: { d: 'out', g: 'g', s: 'gnd', b: 'gnd' },
    // The programmed reference current, drawn as an ideal source from the supply into the diode.
    elements: [{ name: 'Iref', kind: 'I', between: ['vdd', 'g'], value: 'I_in' }],
    levels: { out: 'V_out', vdd: 'VDD' },
    operatingRange: [
      { name: 'lo', set: { V_out: 'V_lo' } },
      { name: 'hi', set: { V_out: 'V_hi' } },
    ],
    equations: [],
    checks: [],
  };

  it('keeps every nodes declaration, and the derived diode survives in a corner check', () => {
    const base = evaluateSheet(mirror, t);
    const held = heldDocument(mirror, base).doc;
    expect(held.nodes).toEqual(mirror.nodes);
    expect(held.blocks![0].nodes).toEqual(mirror.blocks![0].nodes);
    expect(held.levels).toEqual(mirror.levels);
    // Held at its width with no drain voltage stated: without the diode it would not size at all.
    const r = runSheet(mirror, t);
    for (const e of r.rangeEnds!) {
      expect(e.error).toBeUndefined();
      expect(e.verdict?.verdict).toBe('compliant');
    }
    // Rewriting the normalized document keeps the flag the wires implied.
    expect(heldDocument(mirror, base).doc.blocks![0].doc!.givens!.diode).toBe(true);
  });

  it('checks the mirror clean: the shared gate is the output device given the reference vgs', () => {
    const r = runSheet(mirror, t);
    expect(r.nodes!.state).toBe('checked-clean');
    expect(r.nodes!.dof).toMatchObject({ proven: 0, bound: 0 });
    expect(r.nodes!.levels.g.level).toBeCloseTo(vgsOf(r, 'ref'), 12);
  });
});

describe('placements of one sizing', () => {
  const pair = (second: DeviceNodes, levels: Record<string, string>): SheetDoc => ({
    title: 'pair',
    polarity: 'n',
    formatVersion: 2,
    params: [vparam('V_cm', 1), vparam('V_o', 1.3), vparam('V_o2', 1.0)],
    blocks: [
      block(
        'm',
        leaf('n', { L: '1e-6', id: 'I', gm_id: '12', vds: 'vd', vsb: 'vs' }, [
          ['I', 10e-6],
          ['vd', 0.6],
          ['vs', 0.4],
        ]),
        { vd: 'V_o - V_cm + m_vgs_cm', vs: 'V_cm - m_vgs_cm' },
        [{ d: 'o1', g: 'i1', s: 't', b: 'gnd' }, second],
      ),
    ],
    levels,
    equations: [],
    checks: [],
  });
  const withEstimate = (d: SheetDoc): SheetDoc => ({
    ...d,
    params: [...d.params, param('m_vgs_cm', 0.5, { solveFor: 'm__vgs', min: 0.2, max: 1.5 })],
  });

  it('accepts a balanced pair: both halves at one gate, drain and body voltage', () => {
    const doc = withEstimate(
      pair(
        { d: 'o2', g: 'i2', s: 't', b: 'gnd' },
        { i1: 'V_cm', i2: 'V_cm', o1: 'V_o', o2: 'V_o' },
      ),
    );
    const r = runSheet(doc, t);
    expect(r.nodes!.placements).toEqual([{ device: 'm', shared: true }]);
  });

  it('disqualifies two placements whose drains are held apart: the loop does not close, so no voltage is trusted', () => {
    // Both drains state one vds from one source, and are held 0.3 V apart: the walk cannot close,
    // the shared source is tainted, and the placements cannot be shown to share an operating point.
    const doc = withEstimate(
      pair(
        { d: 'o2', g: 'i2', s: 't', b: 'gnd' },
        { i1: 'V_cm', i2: 'V_cm', o1: 'V_o', o2: 'V_o2' },
      ),
    );
    const r = runSheet(doc, t);
    expect(r.nodes!.placements[0]).toMatchObject({ device: 'm', shared: false });
    expect(r.nodes!.placements[0].reason).toContain('no trusted voltage');
    // The comparison that did not run is said, and is no finding against the wiring.
    const said = r.warnings.filter((w) => w.rule === 'sheet-nodes');
    expect(said.filter((w) => w.severity === 'info').map((w) => w.message)).toEqual([
      'The wiring check does not compare the placements of transistor m, because the wiring ' +
        'reaches node t only through a loop that does not close. Correct that loop first.',
    ]);
    expect(r.nodes!.findings).toBe(said.filter((w) => w.severity !== 'info').length);
    expect(nodesWarnings(r).some((w) => w.message.startsWith('The wiring does not close'))).toBe(
      true,
    );
  });

  it('says that both terminals of a voltage are on one node, where the sheet still gives it a voltage', () => {
    const doc = withEstimate(
      pair({ d: 't', g: 'i2', s: 't', b: 'gnd' }, { i1: 'V_cm', i2: 'V_cm', o1: 'V_o', o2: 'V_o' }),
    );
    const r = runSheet(doc, t);
    const said = nodesWarnings(r).find((w) => w.message.startsWith('The wiring does not close'));
    expect(said?.message).toContain(
      'The drain and the source of transistor m are both on node t, but its drain-source voltage is ',
    );
    expect(said?.message).toMatch(
      /Correct the nodes, or the drain-source voltage of transistor m at placement 1\.$/,
    );
  });

  it('refuses placements the walk puts at gate voltages more than the tolerance apart, though every loop closes', () => {
    // Gates held 9 mV above and below the common mode. The source is derived from ground through
    // the body relation, at V_cm - vgs; each gate loop's residual is then +9 or -9 mV, within the
    // tolerance, so the walk closes — but the two placements read gate-source voltages 18 mV apart.
    const doc = withEstimate(
      pair(
        { d: 'o2', g: 'i2', s: 't', b: 'gnd' },
        { i1: 'V_cm + 0.009', i2: 'V_cm - 0.009', o1: 'V_o', o2: 'V_o' },
      ),
    );
    const r = runSheet(doc, t);
    expect(r.nodes!.disputes).toEqual([]);
    expect(r.nodes!.placements[0].shared).toBe(false);
    expect(
      nodesWarnings(r).some((w) =>
        w.message.includes('the placements of "m" are not at one operating point'),
      ),
    ).toBe(true);
  });

  it('refuses placements 12 mV apart: the tolerance is 10 mV, compared per terminal difference', () => {
    // Gates 6 mV either side of the common mode: each loop within tolerance, the two placements
    // 12 mV apart in vgs — past 10 mV, under any looser bound. Body voltages are the same.
    const doc = withEstimate(
      pair(
        { d: 'o2', g: 'i2', s: 't', b: 'gnd' },
        { i1: 'V_cm + 0.006', i2: 'V_cm - 0.006', o1: 'V_o', o2: 'V_o' },
      ),
    );
    const r = runSheet(doc, t);
    expect(r.nodes!.disputes).toEqual([]);
    const reason = r.nodes!.placements[0].reason!;
    expect(reason).toMatch(
      /^placement 1 sits at vgs .*\u00a0V, vds .*\u00a0V, vsb .*\u00a0V and placement 0 at vgs/,
    );
    expect(r.nodes!.placements[0].shared).toBe(false);
  });

  it('refuses, structurally, a list that mixes a diode-connected placement with one that is not', () => {
    const doc = pair({ d: 'i2', g: 'i2', s: 't', b: 'gnd' }, { i1: 'V_cm', o1: 'V_o' });
    expect(
      nodesProblems(linesOf(doc)).some(
        (w) =>
          w.severity === 'error' &&
          w.message.includes('some placements put the gate on the drain node'),
      ),
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// The format contract and the netlist's own structure
// ---------------------------------------------------------------------------------------------

const errors = (ws: { severity: string; message: string }[]): string[] =>
  ws.filter((w) => w.severity === 'error').map((w) => w.message);

describe('the format contract', () => {
  const plainDoc: SheetDoc = { title: 'x', polarity: 'n', params: [], equations: [], checks: [] };

  it('reads a document with no version in the earlier format, where every netlist key is refused by name', () => {
    const doc: SheetDoc = { ...plainDoc, levels: { a: '1' }, nodes: 'none' };
    const msgs = errors(formatProblems(doc));
    expect(msgs).toContain(
      '"levels" belongs to format version 2 — add "formatVersion": 2 to this document to use it',
    );
    expect(msgs).toContain(
      '"nodes" belongs to format version 2 — add "formatVersion": 2 to this document to use it',
    );
  });

  it('refuses the earlier gate wiring in either format, as a key it names with the migration', () => {
    const fix =
      'block "b": "wiring" is not read in any format — a block\'s device names the nodes it sits on under ' +
      '"nodes" in format version 2';
    for (const version of [{}, { formatVersion: 2 }]) {
      const doc = {
        ...plainDoc,
        ...version,
        blocks: [{ name: 'b', doc: plainDoc, wiring: { gate: 'a', source: 'b' } }],
      } as unknown as SheetDoc;
      expect(errors(formatProblems(doc))).toEqual([fix]);
      expect(errors(validateSheet(doc))).toContain(fix);
    }
  });

  it('refuses a document of an unknown version, naming its version and the ones this app reads', () => {
    const doc = { ...plainDoc, formatVersion: 3 };
    expect(errors(formatProblems(doc))[0]).toBe(
      'format version 3 is not one this app reads (it reads documents with no format version, and ' +
        'format version 2) — the document is not imported or evaluated; a stored copy is kept as it ' +
        'was stored',
    );
    expect(sheetFormat(doc).format).toBe('unknown');
    expect(sheetFormat(plainDoc)).toEqual({ format: 'earlier' });
  });
});

describe('the netlist lints', () => {
  const dev = leaf('n', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
    ['I', 1e-5],
    ['vd', 0.6],
  ]);
  const doc = (blocks: SheetBlock[], extra: Partial<SheetDoc> = {}): SheetDoc => ({
    title: 'lint',
    polarity: 'n',
    formatVersion: 2,
    params: [vparam('VDD', 1.8)],
    blocks,
    equations: [],
    checks: [],
    ...extra,
  });
  const lints = (d: SheetDoc): string[] =>
    [...oldFormProblems(linesOf(d)), ...nodesProblems(linesOf(d))].map(
      (w) => `${w.severity}: ${w.message}`,
    );

  it('names a missing terminal, an unknown key, a misspelt node and the flattening separator', () => {
    const msgs = lints(
      doc([
        block('a', dev, {}, { d: 'x', g: 'y', s: 'gnd' } as unknown as DeviceNodes),
        block('b', dev, {}, { d: 'x', g: 'y', s: 'gnd', b: 'gnd', q: 1 } as unknown as DeviceNodes),
        block('c', dev, {}, { d: '9x', g: 'a__b', s: 'gnd', b: 'gnd' }),
      ]),
    );
    expect(msgs).toContain('error: block "a": nodes names no b — every terminal sits on a node');
    expect(msgs).toContain(
      'error: block "b": nodes has unknown key "q" — a placement names d, g, s and b',
    );
    expect(msgs).toContain(
      'error: block "c": a node is named by an identifier (letters, digits, _), got "9x"',
    );
    expect(msgs).toContain(
      'error: block "c": node a__b contains "__", which joins a child\'s names to its block',
    );
  });

  it('refuses a short, warns on a gate on its own source unless it is declared off', () => {
    expect(lints(doc([block('a', dev, {}, { d: 'x', g: 'y', s: 'x', b: 'gnd' })]))).toContain(
      'error: block "a": drain and source are both on node x, which shorts the device',
    );
    const off = (intent?: 'off') =>
      lints(
        doc([
          block('a', dev, {}, { d: 'x', g: 's', s: 's', b: 'gnd', ...(intent ? { intent } : {}) }),
          block('b', dev, {}, { d: 'x', g: 's', s: 'gnd', b: 'gnd' }),
        ]),
      );
    expect(
      off().some((m) => m.startsWith('warning: block "a": gate and source are both on node s')),
    ).toBe(true);
    expect(off('off').some((m) => m.includes('gate and source are both on node'))).toBe(false);
  });

  it('refuses a node one terminal names, unless it is held or a port', () => {
    const lone = doc([
      block('a', dev, {}, { d: 'x', g: 'lone', s: 'gnd', b: 'gnd' }),
      block('b', dev, {}, { d: 'x', g: 'g2', s: 'gnd', b: 'gnd' }),
    ]);
    expect(
      lints(lone).some((m) =>
        m.startsWith('error: node lone is named by one terminal only (block "a" g)'),
      ),
    ).toBe(true);
    const ok = { ...lone, levels: { lone: 'VDD', g2: 'VDD' } };
    expect(lints(ok).some((m) => m.includes('named by one terminal only'))).toBe(false);
    const ported = { ...lone, ports: ['lone', 'g2'] };
    expect(lints(ported).some((m) => m.includes('named by one terminal only'))).toBe(false);
  });

  it('refuses gnd in levels and a voltage on a node nothing names', () => {
    const d = doc([block('a', dev, {}, { d: 'x', g: 'x', s: 'gnd', b: 'gnd' })], {
      levels: { gnd: '0', nowhere: 'VDD' },
    });
    const msgs = lints(d);
    expect(msgs).toContain('error: levels: "gnd" is the reference at 0 and is not listed');
    expect(msgs).toContain(
      'error: levels holds node nowhere, which no terminal, component or port of this sheet names',
    );
  });

  it('keeps nodes: "none" exclusive with every piece of wiring', () => {
    const d = doc([block('a', dev, {}, { d: 'x', g: 'x', s: 'gnd', b: 'gnd' })], {
      nodes: 'none',
      levels: { x: 'VDD' },
    });
    expect(
      lints(d).some((m) =>
        m.startsWith(
          'error: nodes: "none" says this sheet is not a circuit, so it carries no wiring — drop levels, block "a" nodes',
        ),
      ),
    ).toBe(true);
  });

  it('refuses a block that connects a child already connecting itself, and nodes on a document that sizes nothing', () => {
    const self: SheetDoc = {
      ...dev,
      formatVersion: 2,
      nodes: { d: 'p', g: 'p', s: 'gnd', b: 'gnd' },
    };
    expect(
      lints(doc([block('a', self, {}, { d: 'x', g: 'x', s: 'gnd', b: 'gnd' })])).some((m) =>
        m.includes('the child connects its own device'),
      ),
    ).toBe(true);
    expect(
      lints(doc([], { nodes: { d: 'x', g: 'x', s: 'gnd', b: 'gnd' } })).some((m) =>
        m.startsWith('error: "nodes" on a document names the nodes its own device sits on'),
      ),
    ).toBe(true);
  });

  it('requires an exact port map: a port left out is refused, and so is one the child does not declare', () => {
    const child: SheetDoc = { ...dev, formatVersion: 2, ports: ['in', 'out'] };
    const partial = doc([{ name: 'a', doc: child, ports: { in: 'x' } }]);
    expect(
      lints(partial).some((m) => m.includes('ports does not map the child\'s port "out"')),
    ).toBe(true);
    const extra = doc([{ name: 'a', doc: child, ports: { in: 'x', out: null, side: 'y' } }]);
    expect(
      lints(extra).some((m) =>
        m.includes('ports maps "side", which the child does not declare as a port'),
      ),
    ).toBe(true);
    const exact = doc([{ name: 'a', doc: child, ports: { in: 'x', out: null } }], {
      levels: { x: 'VDD' },
    });
    expect(lints(exact)).toEqual([]);
  });

  it('checks an analysis shape and refuses a name the sheet already uses', () => {
    const d = doc([block('a', dev, {}, { d: 'x', g: 'g', s: 'gnd', b: 'gnd' })], {
      levels: { x: 'VDD', g: 'VDD' },
      analyses: [
        { name: 'VDD', kind: 'gain', in: { g: 1 }, out: { x: 1 }, at: 1e3 },
        { name: 'z', kind: 'impedance', node: 'nowhere', at: -1, as: 'db' } as never,
      ],
    });
    const msgs = lints(d);
    expect(msgs.some((m) => m.includes('analysis "VDD": the name is already a param'))).toBe(true);
    expect(
      msgs.some((m) => m.includes('analysis "z": names node nowhere, which this sheet does not')),
    ).toBe(true);
    expect(msgs.some((m) => m.includes('analysis "z": at must be a positive frequency'))).toBe(
      true,
    );
    expect(
      msgs.some((m) => m.includes('analysis "z": as must be one of mag, real, imag, phase')),
    ).toBe(true);
  });

  it('holds an axis-sign selector to +1 or -1, read by a bias axis', () => {
    const d = doc(
      [block('a', dev, { vd: 's*(VDD - 0.9)' }, { d: 'x', g: 'x', s: 'gnd', b: 'gnd' })],
      {
        params: [
          vparam('VDD', 1.8),
          param('s', 2, { convention: 'axis-sign' }),
          param('u', 1, { convention: 'axis-sign' }),
        ],
      },
    );
    const msgs = lints(d);
    expect(
      msgs.some((m) =>
        m.includes('param "s" is an axis-sign selector, so its value is exactly +1'),
      ),
    ).toBe(true);
    expect(
      msgs.some((m) =>
        m.includes('param "u" is declared an axis-sign selector, but no bias-axis expression'),
      ),
    ).toBe(true);
  });
});

describe('the mandatory wiring rule', () => {
  const sized: SheetDoc = {
    title: 's',
    polarity: 'n',
    params: [param('I', 1e-5)],
    givens: { L: '1e-6', id: 'I', gm_id: '10', vds: '0.6' },
    equations: [],
    checks: [],
  };

  it('is raised by validation: a sized device that names no wiring is refused', () => {
    expect(errors(validateSheet(sized)).join()).toContain(
      "this sheet names no wiring for this sheet's own device",
    );
  });

  it('refuses a sheet that names no wiring for a sized device — and not one declaring nodes: "none"', () => {
    const [refusal] = wiringRefusal(sized);
    expect(refusal.severity).toBe('error');
    expect(refusal.message).toContain("this sheet names no wiring for this sheet's own device");
    expect(refusal.message).toContain('wiring needs "formatVersion": 2');
    expect(wiringRefusal({ ...sized, formatVersion: 2, nodes: 'none' })).toEqual([]);
    expect(
      wiringRefusal({ ...sized, formatVersion: 2, nodes: { d: 'x', g: 'y', s: 'gnd', b: 'gnd' } }),
    ).toEqual([]);
    // Nodes a document of the earlier format carries are not read: its device is still unwired.
    expect(wiringRefusal({ ...sized, nodes: { d: 'x', g: 'y', s: 'gnd', b: 'gnd' } })).toHaveLength(
      1,
    );
  });

  it('counts a child its block connects as connected, and names the ones that are not', () => {
    const parent: SheetDoc = {
      title: 'p',
      polarity: 'n',
      formatVersion: 2,
      params: [],
      blocks: [
        block('a', sized, {}, { d: 'x', g: 'y', s: 'gnd', b: 'gnd' }),
        block('b', sized, {}),
      ],
      equations: [],
      checks: [],
    };
    expect(unwiredDevices(parent)).toEqual(['b']);
  });
});

// ---------------------------------------------------------------------------------------------
// Where a level may be written
// ---------------------------------------------------------------------------------------------

describe('levels eligibility and the provenance of one expression', () => {
  const base = (params: SheetVar[], extra: Partial<SheetDoc> = {}): SheetDoc => ({
    title: 'e',
    polarity: 'n',
    formatVersion: 2,
    params,
    equations: [],
    checks: [],
    ...extra,
  });

  it('refuses a solved, an assumed, an unclassified and an equation-valued node voltage, each by name', () => {
    const doc = base(
      [
        vparam('VDD', 1.8),
        param('V_tail', 0.4, {
          unit: 'V',
          designConstraint: { lhs: 'V_tail', rhs: 'VDD/4' },
          min: 0,
          max: 1,
        }),
        param('V_g', 0.7, { unit: 'V', class: 'assumed' }),
        param('V_in', 0.7, { unit: 'V' }),
      ],
      { equations: [{ name: 'V_mid', expr: 'VDD/2' }] },
    );
    const refused = (e: string): string[] => {
      const v = levelEligibility(doc, '', e);
      return v.kind === 'refused' ? v.problems : [];
    };
    expect(refused('V_tail')).toContain(
      'it reads "V_tail", which is solved by the engine, so what it sets is derived',
    );
    expect(refused('V_g')).toContain(
      'it reads "V_g", which is classed assumed — a typed guess held fixed becomes a fact',
    );
    expect(refused('V_in')).toContain(
      'it reads "V_in", which carries no class — say whether it is independent',
    );
    expect(refused('V_mid')).toContain('it reads equation "V_mid"');
    expect(levelEligibility(doc, '', 'VDD')).toEqual({ kind: 'imposed' });
    expect(levelEligibility(doc, '', '1.8')).toEqual({ kind: 'imposed' });
  });

  it('tells VDD from a device quantity a parent connects in, although both rest on VDD', () => {
    // A producer sized at VDD publishes its vgs; a child's `bias` param is wired to VDD in one
    // document and to producer__vgs in the other. Both rest on VDD alone, but the second crosses a
    // device on the way, which no imposed level may.
    const producer = leaf('n', { L: '1e-6', id: '1e-5', gm_id: '10', vds: 'vd' }, [['vd', 0.6]]);
    const child: SheetDoc = {
      ...leaf('n', { L: '1e-6', id: '1e-5', gm_id: '10', vds: 'bias' }, [['bias', 0.7]]),
    };
    const parent = (bias: string): SheetDoc =>
      base([vparam('VDD', 1.8)], {
        blocks: [block('producer', producer, { vd: 'VDD' }), block('c', child, { bias })],
      });
    const a = parent('VDD');
    const b = parent('producer__vgs');
    for (const d of [a, b])
      expect(exprProvenance(d, 'c', 'bias').roots.independent).toEqual(['VDD']);
    expect(exprProvenance(a, 'c', 'bias').crossings.device).toEqual([]);
    expect(exprProvenance(b, 'c', 'bias').crossings.device).toEqual(['producer']);
    expect(levelEligibility(b, 'c', 'bias').kind).toBe('refused');
    expect(levelEligibility(a, 'c', 'bias').kind).toBe('imposed');
  });

  it('finds an independent input that only an imposed voltage reads', () => {
    const doc = base([vparam('V_ref', 0.6)]);
    expect(exprProvenance(doc, '', 'V_ref').roots.independent).toEqual(['V_ref']);
  });

  it('admits the gate of a node a hold re-solves at the hold expression, and refuses the node itself', () => {
    const casc = leaf('n', { L: '1e-6', id: '1e-5', gm_id: '10', vds: 'vd', vsb: 'vs' }, [
      ['vd', 0.4],
      ['vs', 0.5],
    ]);
    const doc = base(
      [
        vparam('VDD', 1.8),
        param('V_a', 0.5, { unit: 'V', hold: 'V_a + casc__vgs', min: 0.2, max: 1 }),
      ],
      { blocks: [block('casc', casc, { vd: 'VDD - V_a', vs: 'V_a' })] },
    );
    expect(levelEligibility(doc, '', 'V_a + casc__vgs')).toEqual({
      kind: 'ideal-bias',
      hold: 'V_a',
      device: 'casc',
    });
    expect(levelEligibility(doc, '', 'V_a+casc__vgs')).toEqual({
      kind: 'ideal-bias',
      hold: 'V_a',
      device: 'casc',
    });
    const node = levelEligibility(doc, '', 'V_a');
    expect(node.kind === 'refused' && node.problems[0]).toContain(
      'the node under a gate that a hold re-solves',
    );
    // Any other expression through a device quantity is a derived level, not a hold.
    expect(levelEligibility(doc, '', 'VDD - casc__vgs').kind).toBe('refused');
  });

  it('reports a dependency cycle a configuration reaches, and terminates', () => {
    const doc = base([], {
      equations: [
        { name: 'a', expr: 'b' },
        { name: 'b', expr: 'a' },
      ],
    });
    expect(configEligibility(doc, '', 'a').some((p) => p.startsWith('its dependencies loop'))).toBe(
      true,
    );
  });

  it('refuses a configuration or a component value that reads an analysis, directly or through an equation', () => {
    const doc = base([param('f', 1e3, { class: 'independent' })], {
      equations: [{ name: 'f2', expr: 'G * 2' }],
      analyses: [{ name: 'G', kind: 'gain', in: { a: 1 }, out: { b: 1 }, at: 'f' }],
    });
    expect(configEligibility(doc, '', 'f')).toEqual([]);
    expect(configEligibility(doc, '', 'G')).toContain('it reads analysis "G"');
    expect(configEligibility(doc, '', 'f2')).toContain('it reads analysis "G"');
    // Equations of configuration are allowed.
    const ok = base([param('f', 1e3, { class: 'independent' })], {
      equations: [{ name: 'w', expr: '2*pi*f' }],
    });
    expect(configEligibility(ok, '', 'w')).toEqual([]);
  });

  it('raises a refused node voltage as a validation error, attributed to the block it is written in', () => {
    const inner: SheetDoc = {
      ...leaf('n', { L: '1e-6', id: '1e-5', gm_id: '10', vds: 'vd' }, [['vd', 0.6]]),
      formatVersion: 2,
      params: [param('vd', 0.6), param('bias', 0.7, { unit: 'V' })],
      nodes: { d: 'x', g: 'x', s: 'gnd', b: 'gnd' },
      levels: { x: 'bias' },
    };
    const parent = base([], { blocks: [block('c', inner, {})] });
    const w = validateSheet(parent).find((x) => x.message.includes('cannot hold node x'));
    expect(w?.message.startsWith('block "c": levels "x": "bias" cannot hold node x')).toBe(true);
  });
});

describe('what the check raises, counted once', () => {
  it('counts a selector the table contradicts once, though several axes read it', () => {
    // p_sign is read by the p device's vgs and vds; the table records no direction, so the typed
    // value stands and is held to it.
    const doc = inverter({ pFactor: '1' });
    const r = evaluateSheet(doc, twoWayVgs(t));
    const raised = nodesWarnings(r);
    expect(
      raised.filter((w) => w.message.includes('"p_sign" is an axis-sign selector')),
    ).toHaveLength(1);
    expect(r.nodes!.findings).toBe(raised.length);
  });

  it("folds validation's netlist problems into the state runSheet reports", () => {
    // A level on a wire nothing names: a validation error, while the walk itself closes.
    const doc = inverter();
    doc.levels = { ...doc.levels, in: 'V_in', vdd: 'VDD', nowhere: 'VDD' };
    expect(evaluateSheet(doc, t).nodes!.findings).toBe(
      evaluateSheet(inverter(), t).nodes!.findings,
    );
    const r = runSheet(doc, t);
    expect(r.nodes!.findings).toBe(evaluateSheet(doc, t).nodes!.findings + 1);
    expect(r.nodes!.state).toBe('checked-with-findings');
  });

  it('raises a group of nodes no imposed node reaches', () => {
    // Two devices stacked on wires p, q, r: no gnd, no level, no port.
    const doc: SheetDoc = {
      title: 'float',
      polarity: 'n',
      formatVersion: 2,
      params: [],
      blocks: [
        block(
          'a',
          leaf('n', { L: '1e-6', id: 'I', gm_id: '10', diode: true }, [['I', 1e-5]]),
          {},
          { d: 'p', g: 'p', s: 'q', b: 'q' },
        ),
        block(
          'c',
          leaf('n', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
            ['I', 1e-5],
            ['vd', 0.6],
          ]),
          {},
          { d: 'q', g: 'p', s: 'r', b: 'r' },
        ),
      ],
      equations: [],
      checks: [],
    };
    const r = evaluateSheet(doc, t);
    expect(r.nodes!.floating).toEqual([['p', 'q', 'r']]);
    expect(nodesWarnings(r).map((w) => w.message)).toContain(
      'Nodes p, q and r float, because neither ground nor an imposed voltage reaches them. Impose a ' +
        'voltage on one of them, or connect one to a node that has a voltage.',
    );
  });

  it('does not walk a run with no answer: a device that did not size leaves no design to check', () => {
    const doc: SheetDoc = {
      title: 'nodrain',
      polarity: 'n',
      formatVersion: 2,
      params: [],
      blocks: [
        block(
          'a',
          leaf('n', { L: '1e-6', id: 'I', gm_id: '10' }, [['I', 1e-5]]),
          {},
          { d: 'x', g: 'x2', s: 'gnd', b: 'gnd' },
        ),
      ],
      equations: [],
      checks: [],
    };
    const r = evaluateSheet(doc, t);
    expect(r.warnings.some((w) => w.severity === 'error' && w.location?.startsWith('a'))).toBe(
      true,
    );
    expect(r.nodes).toMatchObject({ state: 'not-evaluated', notes: [NO_ANSWER_NOTE], findings: 0 });
    expect(nodesWarnings(r)).toEqual([]);
  });
});

describe('a selector is held to its table wherever it is read', () => {
  it('on a format-2 sheet that names no wiring', () => {
    const doc = inverter();
    delete doc.levels;
    doc.blocks = doc.blocks!.map(({ nodes: _n, ...b }) => b);
    const r = runSheet(doc, twoWayVgs(t));
    expect(r.nodes).toBeUndefined();
    expect(
      r.warnings.some(
        (w) => w.severity === 'error' && w.message.includes('"p_sign" is an axis-sign selector'),
      ),
    ).toBe(true);
    expect(r.verdict?.verdict).toBe('undetermined');
  });

  it("sets a child's own selector from its table, whatever the parent's override says", () => {
    // The child declares s and multiplies its drain voltage by it; the parent sets s to -1. On an
    // N-style table the child reads +1; on one that records no direction the parent's value
    // stands and is held to the table.
    // A selector is a key of format version 2: the child says so, and its block wires it.
    const child: SheetDoc = {
      ...leaf('p', { L: '0.5e-6', id: '1e-5', gm_id: '10', vds: 's*(1.8 - 0.9)' }, [['I', 1e-5]]),
      formatVersion: 2,
      params: [param('s', 1, { convention: 'axis-sign' })],
    };
    const doc: SheetDoc = {
      title: 'parent',
      polarity: 'n',
      formatVersion: 2,
      params: [],
      blocks: [block('p', child, { s: '-1' }, { d: 'o', g: 'g', s: 'gnd', b: 'gnd' })],
      ports: ['o', 'g'],
      equations: [],
      checks: [],
    };
    const said = (table: typeof t) =>
      evaluateSheet(doc, table).warnings.some((w) =>
        w.message.includes('"s" is an axis-sign selector'),
      );
    expect(said(t)).toBe(false);
    expect(
      evaluateSheet(doc, t).warnings.some((w) =>
        /block "p": s is \+1, the vgs axis sign/.test(w.message),
      ),
    ).toBe(true);
    // Set to +1, the child's device sizes on a table that records no direction, and is held to it.
    const plus = {
      ...doc,
      blocks: [block('p', child, { s: '1' }, { d: 'o', g: 'g', s: 'gnd', b: 'gnd' })],
    };
    expect(
      evaluateSheet(plus, twoWayVgs(t)).warnings.some((w) =>
        w.message.includes('"s" is an axis-sign selector'),
      ),
    ).toBe(true);
  });

  it('is read on either side of the product: (E)*p_sign and V_x*p_sign normalize like p_sign*(E)', () => {
    expect(runSheet(inverter({ ldSel: '(VDD - V_out)*p_sign' }), t).nodes!.dof).toMatchObject({
      proven: 2,
      bound: 2,
    });
    const bare = inverter({ ldSel: 'V_d*p_sign' });
    bare.params.push(param('V_d', 0.9));
    // V_d is the drain-source drop itself: the drain loop reads V_out - VDD + V_d, a proven row.
    expect(runSheet(bare, t).nodes!.dof.undecided).toEqual([]);
  });
});

describe('a region beside a diode connection stated by the nodes', () => {
  it('is refused, as beside diode: true', () => {
    const doc: SheetDoc = {
      title: 'd',
      polarity: 'n',
      formatVersion: 2,
      params: [param('I', 1e-5)],
      givens: { L: '1e-6', id: 'I', gm_id: '10', region: 'saturation' },
      nodes: { d: 'x', g: 'x', s: 'gnd', b: 'gnd' },
      equations: [],
      checks: [],
    };
    expect(
      validateSheet(doc).some(
        (w) =>
          w.severity === 'error' &&
          w.message.startsWith(
            'the givens declare a region, and the nodes put the gate on the drain',
          ),
      ),
    ).toBe(true);
  });
});

describe('which node a solved param is the voltage of, and the nodes it sits between', () => {
  const demo = generateDemoDevice({ vds: { min: 0, max: 1.8, step: 0.1 } });
  // A p device from the supply down to `x`, its drain-source voltage `VDD - V_x` (a magnitude on
  // the N-style demo table), and an n device from `x` down to ground whose drain-source voltage is
  // `V_x`. `V_y` names the gate wire's level through nothing at all.
  const doc: SheetDoc = {
    title: 'a node between a p and an n device',
    polarity: 'n',
    formatVersion: 2,
    params: [
      { name: 'VDD', value: 1.8, unit: 'V', class: 'independent' },
      { name: 'VB', value: 0.9, unit: 'V', class: 'independent' },
      { name: 'V_x', value: 0.9, unit: 'V', min: 0.1, max: 1.7, solveFor: 'n__vgs' },
      { name: 'V_y', value: 0.5, unit: 'V', min: 0, max: 1, solveFor: 'p__vgs' },
    ],
    equations: [],
    checks: [],
    levels: { vdd: 'VDD', b: 'VB' },
    blocks: [
      {
        name: 'p',
        doc: {
          title: 'p',
          polarity: 'p',
          params: [{ name: 'vd', value: 0.9 }],
          givens: { L: '1e-6', id: '1e-5', gm_id: '10', vds: 'vd' },
          equations: [],
          checks: [],
          provides: ['vgs'],
        },
        params: { vd: 'VDD - V_x' },
        nodes: { d: 'x', g: 'b', s: 'vdd', b: 'vdd' },
      },
      {
        name: 'n',
        doc: {
          title: 'n',
          polarity: 'n',
          params: [{ name: 'vd', value: 0.9 }],
          givens: { L: '1e-6', id: '1e-5', gm_id: '10', vds: 'vd' },
          equations: [],
          checks: [],
          provides: ['vgs'],
        },
        params: { vd: 'V_x' },
        nodes: { d: 'x', g: 'b', s: 'gnd', b: 'gnd' },
      },
    ],
  };

  /** What the netlist says about `solved`, with the p device on the table `onP`. */
  const wiringAt = (d: SheetDoc, onP: DeviceTable, solved: string[]) => {
    const blocks = d.blocks?.map((b) => (b.name === 'p' ? { ...b, device: 'onP' } : b));
    const asked = { doc: linesOf({ ...d, blocks }), table: demo, resolveDevice: () => onP };
    return wiringOf(openCircuit(asked), solved);
  };

  it("reads the param's node through a p device's direction, and its neighbours by polarity", () => {
    const read = wiringAt(doc, demo, ['V_x', 'V_y'])!;
    expect(read.wires.get('V_x')).toEqual({
      wires: ['x'],
      below: [{ wire: 'gnd', device: 'n' }],
      above: [{ wire: 'vdd', device: 'p' }],
    });
    // V_y is no wire's level: its relation reads a gate-source voltage the wiring never states as
    // a wire.
    expect(read.wires.has('V_y')).toBe(false);
  });

  it('reads a p device on a signed table through its axis-sign selector', () => {
    // The same p device sized on a signed PMOS export: its drain-source voltage is written through
    // a declared selector at -1, the table's axis direction, so the wiring reads the same wire.
    // Without the n device's relation, x is the level of V_x through the p device alone.
    const signed = signedMirrorDemo(demo);
    const viaP: SheetDoc = {
      ...doc,
      params: [
        ...doc.params,
        { name: 'p_sign', value: -1, unit: '1', convention: 'axis-sign', class: 'independent' },
      ],
      blocks: doc.blocks!.map((b) =>
        b.name === 'p'
          ? { ...b, params: { vd: 'p_sign*(VDD - V_x)' } }
          : { ...b, params: { vd: 'VDD - V_x' } },
      ),
    };
    const read = wiringAt(viaP, signed, ['V_x'])!;
    expect(read.wires.get('V_x')).toEqual({
      wires: ['x'],
      below: [{ wire: 'gnd', device: 'n' }],
      above: [{ wire: 'vdd', device: 'p' }],
    });
    // On an N-style table, the table sets the selector to +1 in place of the typed -1, so the node is
    // the same.
    expect(wiringAt(viaP, demo, ['V_x'])!.wires.get('V_x')?.wires).toEqual(['x']);
  });

  it('relates nothing through a device whose direction its table cannot give', () => {
    // A p device on a table whose vgs axis holds both signs: its voltages have no direction, so
    // nothing reached through it, and x is the level of V_x through the n device alone.
    const both = generateDemoDevice({ vgs: { min: -0.5, max: 1.8, step: 0.1 } });
    const read = wiringAt(doc, both, ['V_x'])!;
    expect(read.wires.get('V_x')?.wires).toEqual(['x']);
    expect(read.forms('x').length).toBeGreaterThan(0);
  });

  it('reads nothing of a sheet that names no wiring', () => {
    expect(wiringAt({ ...doc, nodes: 'none', levels: undefined }, demo, ['V_x'])).toBe(undefined);
  });
});

describe("a device's polarity: compared with the table it inherits, and assumed only with a record", () => {
  const polarityFindings = (r: SheetResult) =>
    r.warnings.filter((w) => w.rule === 'sheet-polarity');
  const undeclared = { ...t, meta: { ...t.meta, polarity: undefined } };
  /** The inverter with the n block's sheet declaring polarity as `p` gives (absent where undefined). */
  const withNPolarity = (p: unknown): SheetDoc => {
    const doc = inverter();
    const blocks = doc.blocks!.map((b) => {
      if (b.name !== 'n') return b;
      const d: Record<string, unknown> = { ...b.doc! };
      if (p === undefined) delete d.polarity;
      else d.polarity = p;
      return { ...b, doc: d as unknown as SheetDoc };
    });
    return { ...doc, blocks };
  };

  it('warns where a child naming no device declares the other polarity than its inherited table', () => {
    // The demo table declares an n-channel device; the inverter's p block names no device.
    const r = runSheet(inverter(), t);
    const found = polarityFindings(r);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'warning', location: 'p' });
    expect(found[0].message).toContain('block "p" names no device');
    expect(found[0].message).toContain('declares an n-channel device');
    expect(found[0].message).toContain('bind the block to a p-channel device');
    // Said, not acted on: every number is what a table declaring no polarity gives.
    const bare = runSheet(inverter(), undeclared);
    expect(polarityFindings(bare)).toEqual([]);
    expect(r.values).toEqual(bare.values);
    expect(r.blocks!.map((b) => b.sizing)).toEqual(bare.blocks!.map((b) => b.sizing));
  });

  it('says nothing where the child is bound to its own device', () => {
    const doc = inverter();
    const bound = {
      ...doc,
      blocks: doc.blocks!.map((b) => (b.name === 'p' ? { ...b, device: 'pdev' } : b)),
    };
    const r = runSheet(bound, t, (id) => (id === 'pdev' ? undeclared : undefined));
    expect(polarityFindings(r)).toEqual([]);
  });

  it('records a sheet that sizes a device and declares no polarity, and reads it as n', () => {
    const declared = runSheet(withNPolarity('n'), undeclared);
    const r = runSheet(withNPolarity(undefined), undeclared);
    const info = polarityFindings(r);
    expect(info).toHaveLength(1);
    expect(info[0].severity).toBe('info');
    expect(info[0].message).toMatch(
      /^block "n": this sheet declares no polarity, so its device is read as n-channel/,
    );
    // The current balance reads it as n, and says so.
    expect(r.nodes!.notes.some((m) => m.startsWith('"n" declares no polarity'))).toBe(true);
    expect(declared.nodes!.notes.some((m) => m.includes('declares no polarity'))).toBe(false);
    // The assumption is n, so every number is the declared-n one.
    expect(r.values).toEqual(declared.values);
    expect(r.nodes!.balance).toEqual(declared.nodes!.balance);
  });

  it('warns on a polarity that is neither n nor p, and records nothing for a sheet with no device', () => {
    const odd = polarityFindings(runSheet(withNPolarity('pmos'), undeclared));
    expect(odd).toHaveLength(1);
    expect(odd[0].severity).toBe('warning');
    expect(odd[0].message).toContain(`polarity reads "pmos", which is neither "n" nor "p"`);
    const noDevice: SheetDoc = { ...inverter(), blocks: [] };
    delete noDevice.polarity;
    expect(validateSheet(noDevice).filter((w) => w.rule === 'sheet-polarity')).toEqual([]);
  });

  it('is said once for the run, not again by the range ends inside it', () => {
    // The 5T OTA's two mirror-load blocks are p-channel and name no device; the library's demo
    // table declares an n-channel device. Its common-mode range ends re-evaluate the design, and
    // the binding is the same there, so they do not repeat what the run already says.
    const r = runSheet(sheet('otas/five-transistor-ota.json'), libraryTable, undefined, REFS);
    expect(polarityFindings(r).map((w) => w.location)).toEqual(['ldr', 'ld']);
    expect(r.rangeEnds?.length).toBeGreaterThan(0);
    for (const e of r.rangeEnds ?? [])
      expect(e.warnings.filter((w) => w.rule === 'sheet-polarity')).toEqual([]);
  });

  it('names a nested block by its path', () => {
    const inner = inverter();
    const outer: SheetDoc = {
      title: 'outer',
      polarity: 'n',
      formatVersion: 2,
      params: [],
      blocks: [{ name: 'inv', doc: inner }],
      equations: [],
      checks: [],
    };
    const found = polarityFindings(runSheet(outer, t));
    expect(found.map((w) => w.location)).toEqual(['inv.p']);
    expect(found[0].message).toMatch(/^block "inv": block "p" names no device/);
  });

  it('compares an undeclared child with its inherited table as n', () => {
    const p = { ...t, meta: { ...t.meta, polarity: { device: 'p' as const, signedInput: false } } };
    const r = runSheet(withNPolarity(undefined), p);
    const mismatch = polarityFindings(r).filter((w) => w.severity === 'warning');
    expect(mismatch.map((w) => w.location)).toEqual(['n']);
    expect(mismatch[0].message).toContain('declares no polarity and is read as n');
  });
});

describe('the feedback a sheet says holds a node', () => {
  const doc = sheet('otas/five-transistor-ota.json');
  const errs = (feedback: unknown): string[] =>
    validateSheet({ ...doc, feedback } as SheetDoc)
      .filter((w) => w.severity === 'error' && w.location === 'feedback')
      .map((w) => w.message);

  it('accepts an imposed node and the port the loop drives', () => {
    expect(doc.feedback).toEqual({ out: 'vinn' });
    expect(errs({ out: 'vinn' })).toEqual([]);
  });

  it('refuses a node the sheet does not hold, an input that is not a port, and the wrong shape', () => {
    expect(errs({ mir: 'vinn' })).toEqual([
      'feedback: "mir" is not a node this sheet holds — a loop outside the sheet holds a node listed in levels',
    ]);
    expect(errs({ out: 'tail' })).toEqual([
      'feedback "out": the loop drives an input, which is one of this sheet\'s ports, got "tail"',
    ]);
    expect(errs(['out'])).toEqual([
      'feedback must map each imposed node to the port the loop drives',
    ]);
  });

  it('refuses two loops on one input, and a loop that drives the node it holds', () => {
    expect(errs({ out: 'vinn', vdd: 'vinn' })).toEqual([
      'feedback: "out" and "vdd" both name vinn — one loop drives an input',
    ]);
    const outPort = { ...doc, ports: [...(doc.ports ?? []), 'out'] } as SheetDoc;
    expect(
      validateSheet({ ...outPort, feedback: { out: 'out' } } as SheetDoc)
        .filter((w) => w.severity === 'error' && w.location === 'feedback')
        .map((w) => w.message),
    ).toEqual(['feedback "out": the loop drives another port than the node it holds']);
  });

  it('accepts one loop that holds the mean of two outputs', () => {
    const { out: _, ...levels } = doc.levels!;
    const lined = { ...linesOf(doc), levels, feedback: { out: 'vinn', mir: 'vinn' } };
    const errsWith = (required: Record<string, string>): string[] =>
      nodesProblems({ ...lined, required })
        .filter((w) => w.location === 'feedback')
        .map((w) => w.message);
    expect(errsWith({ '(V(out) + V(mir))/2': '0.9' })).toEqual([]);
    expect(errsWith({ 'V(out)': '0.9', 'V(mir)': '0.9' })).toEqual([
      'feedback: "out" and "mir" both name vinn — one loop drives an input',
    ]);
  });

  it('is a key of the netlist format, refused in the earlier one', () => {
    const { formatVersion: _, ...earlier } = { ...doc, feedback: { out: 'vinn' } };
    expect(
      validateSheet(earlier as SheetDoc).some(
        (w) => w.severity === 'error' && w.message.includes('feedback'),
      ),
    ).toBe(true);
  });
});
