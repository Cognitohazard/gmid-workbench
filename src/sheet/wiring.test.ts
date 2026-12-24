// The DC wiring check across a hierarchy, and the currents it balances: port maps that join a
// child's wiring to its parent's, elements, imposed wires, the body's direction on a signed table,
// the format a document is refused in, and the loader's round trip. Expected numbers are worked by
// hand beside each test, or are relations between quantities the sizing reports.

import { describe, it, expect } from 'vitest';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import { makeGrid } from '../grid';
import { lookup } from '../lookup';
import { carriedBlockWiring, carriedConvention, carriedDocWiring, nodesProblems } from './nodes';
import { sanitizeSheet } from './load';
import { describe as describeItem } from './describe';
import { EARLIER_FORMAT_NOTE } from './wiring';
import { buildSheetRefIndex } from './resolve';
import { asRead, heldDocument, unwired } from './lines.fixtures';
import { linesOf } from './lines';
import { treeOf } from './structure';
import {
  REFS,
  atHalfMicron,
  loadLibrary,
  notACircuit,
  relErr,
  sheet as librarySheet,
  table as libraryTable,
  twoWayVgs,
} from './library.fixtures';
import { aggregateConditionRuns, groupDevices, runConditions } from '../corners';
import { sizedVerdictOf } from './states';
import {
  NO_ANSWER_NOTE,
  evaluateSheet,
  levelEligibility,
  resolvedSheet,
  runSheet,
  outsideIn,
  validateSheet,
  withParams,
} from './index';
import { whyUnmeasured } from './eval';
import type { DeviceTable } from '../types';
import type {
  DeviceNodes,
  SheetBlock,
  SheetDoc,
  SheetGivens,
  SheetResult,
  SheetVar,
} from './types';
import { DEFAULT_SETTINGS } from './settings';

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
  extra: Partial<SheetBlock> = {},
): SheetBlock => ({
  name,
  doc,
  params,
  ...(nodes ? { nodes } : {}),
  ...extra,
});
const wiring = (r: { warnings: { rule: string; severity: string; message: string }[] }) =>
  r.warnings.filter((w) => w.rule === 'sheet-nodes');
const idOf = (r: SheetResult, path: string[]): number => {
  let at: { blocks?: SheetResult['blocks']; sizing?: SheetResult['sizing'] } = r;
  for (const name of path) at = at.blocks!.find((b) => b.name === name)!;
  return at.sizing!.id;
};

/** A table with one more axis read back to front and negated — a signed export's convention. */
function negateAxis(dev: DeviceTable, name: string): DeviceTable {
  const axes = dev.grid.axes.map((a) =>
    a.name === name
      ? { name, values: new Float64Array([...a.values].map((v) => -v).reverse()) }
      : a,
  );
  const dim = dev.grid.axes.findIndex((a) => a.name === name);
  const shape = dev.grid.shape;
  const stride = shape.slice(dim + 1).reduce((a, b) => a * b, 1);
  const n = shape[dim];
  const quantities = new Map<string, Float64Array>();
  for (const [k, col] of dev.grid.quantities) {
    if (dev.grid.axes.some((a) => a.name === k)) continue;
    const out = new Float64Array(col.length);
    for (let flat = 0; flat < col.length; flat++) {
      const i = Math.floor(flat / stride) % n;
      out[flat] = col[flat + (n - 1 - 2 * i) * stride];
    }
    quantities.set(k, out);
  }
  return { ...dev, grid: makeGrid(axes, quantities) };
}

describe("the body relation takes its direction from the table's own vsb axis", () => {
  /** A p cascode with its source on wire b (held at V_b), its body on vdd, its drain on out — every
   *  wire held, so the walk closes exactly when each relation has the right sign. */
  const pcasc = (sp: number, vsb: string): SheetDoc => ({
    title: 'p cascode',
    polarity: 'n',
    formatVersion: 2,
    params: [
      vparam('VDD', 1.8),
      vparam('V_b', 1.4),
      vparam('V_out', 0.9),
      param('sp', sp, { convention: 'axis-sign' }),
    ],
    blocks: [
      block(
        'c',
        leaf('p', { L: '0.5e-6', id: '10e-6', gm_id: '10', vds: 'vd', vsb: 'vs' }, [
          ['vd', -0.5],
          ['vs', 0.4],
        ]),
        { vd: 'sp*(V_b - V_out)', vs: vsb },
        { d: 'out', g: 'g', s: 'b', b: 'vdd' },
        { device: 'p' },
      ),
    ],
    levels: { vdd: 'VDD', b: 'V_b', out: 'V_out' },
    ports: ['g'],
    equations: [],
    checks: [],
  });
  const on = (p: DeviceTable) => (id: string) => (id === 'p' ? p : undefined);

  it('closes a p device on a signed table whose vsb axis is a magnitude (vgs, vds negative, vsb positive)', () => {
    // V(vdd) - V(b) = +vsb = VDD - V_b = 0.4 V: the body above the source. Read with the vgs axis's
    // sign it was -0.4 V, an 0.8 V miss.
    const signed = signedMirrorDemo(t);
    expect(Math.min(...signed.grid.axes.find((a) => a.name === 'vsb')!.values)).toBe(0);
    const r = runSheet(pcasc(-1, 'VDD - V_b'), t, on(signed));
    expect(r.nodes!.disputes).toEqual([]);
    expect(r.nodes!.dof).toMatchObject({ proven: 0, bound: 0 });
  });

  it('closes the same device on an N-style table and on one whose vsb axis is signed too', () => {
    expect(runSheet(pcasc(1, 'VDD - V_b'), t, on(t)).nodes!.disputes).toEqual([]);
    // A vsb axis holding negative values follows the vgs one: vsb = sp*(VDD - V_b) = -0.4 V, and
    // V(vdd) - V(b) = -vsb.
    const allSigned = negateAxis(signedMirrorDemo(t), 'vsb');
    const r = runSheet(pcasc(-1, 'sp*(VDD - V_b)'), t, on(allSigned));
    expect(r.nodes!.disputes).toEqual([]);
  });

  it('reports the miss when the body voltage disagrees with the imposed nodes', () => {
    // vsb stated 0.1 V short of VDD - V_b: one loop misses by 0.1 V.
    const r = runSheet(pcasc(-1, 'VDD - V_b - 0.1'), t, on(signedMirrorDemo(t)));
    expect(r.nodes!.closureError).toBeCloseTo(0.1, 9);
  });
});

/** A child that wires its own n current sink: drain on its port o, gate on its port bias, source
 *  and body on its port sx. */
const sink: SheetDoc = {
  ...leaf('n', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
    ['I', 10e-6],
    ['vd', 0.9],
  ]),
  formatVersion: 2,
  nodes: { d: 'o', g: 'bias', s: 'sx', b: 'sx' },
  ports: ['o', 'bias', 'sx'],
};
/** A parent: an n device and a p device carrying twice its current on `out`, and the sink child
 *  carrying the n device's current on `out` too, joined through its ports. */
const withSink = (
  ports: Record<string, string | null> | undefined,
  extra: Partial<SheetBlock> = {},
): SheetDoc => ({
  title: 'parent',
  polarity: 'n',
  formatVersion: 2,
  params: [vparam('VDD', 1.8), vparam('V_out', 0.9)],
  blocks: [
    block(
      'a',
      leaf('n', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
        ['I', 10e-6],
        ['vd', 0.9],
      ]),
      { vd: 'V_out' },
      { d: 'out', g: 'ga', s: 'gnd', b: 'gnd' },
    ),
    block(
      'p',
      leaf('p', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
        ['I', 20e-6],
        ['vd', 0.9],
      ]),
      { I: '2*a__id', vd: 'VDD - V_out' },
      { d: 'out', g: 'gp', s: 'vdd', b: 'vdd' },
    ),
    {
      name: 'k',
      doc: sink,
      params: { I: 'a__id', vd: 'V_out' },
      ...(ports ? { ports } : {}),
      ...extra,
    },
  ],
  levels: { vdd: 'VDD' },
  ports: ['gp'],
  equations: [],
  checks: [],
});

describe("a child that connects itself joins its parent's walk through its ports", () => {
  it("balances the parent's node through the port map and reads the child's device", () => {
    // On out: a draws I, p returns 2I, k (through its port o) draws I — zero.
    const r = runSheet(withSink({ o: 'out', bias: 'ga', sx: 'gnd' }), t);
    const out = r.nodes!.balance.find((b) => b.wire === 'out')!;
    expect(out.branches.map((b) => b.terminal)).toEqual(['a.d', 'k.d', 'p.d']);
    expect(out.residual).toBeCloseTo(0, 18);
    expect(wiring(r)).toEqual([]);
    expect(r.nodes!.state).toBe('checked-clean');
    // The child runs no walk of its own: the parent's covers it, its gate on ga beside a's.
    const k = r.blocks!.find((b) => b.name === 'k')!;
    expect(k.nodes).toBeUndefined();
    expect(r.nodes!.levels.ga.level).toBeCloseTo(r.blocks![0].sizing!.vgs, 12);
  });

  it("flattens a port left open to the child's own node, never reported as floating", () => {
    // bias mapped to null: the child's gate sits on k__bias, one gate, a declared port.
    const r = runSheet(withSink({ o: 'out', bias: null, sx: 'gnd' }), t);
    expect(r.nodes!.levels.k__bias).toBeDefined();
    expect(wiring(r).some((w) => w.message.includes('float'))).toBe(false);
  });

  it('refuses a child that connects itself and declares ports when the block maps none, and a block with both maps', () => {
    const unmapped = nodesProblems(linesOf(withSink(undefined)));
    expect(
      unmapped.some(
        (w) =>
          w.severity === 'error' &&
          w.message.startsWith(
            'block "k": the child connects itself and declares ports "o", "bias", "sx"',
          ),
      ),
    ).toBe(true);
    const both = nodesProblems(
      linesOf(
        withSink(
          { o: 'out', bias: 'ga', sx: 'gnd' },
          { nodes: { d: 'out', g: 'ga', s: 'gnd', b: 'gnd' } },
        ),
      ),
    );
    expect(both.some((w) => w.message.startsWith('block "k": carries both nodes and ports'))).toBe(
      true,
    );
  });

  it('composes the stage-2 current-source load by reference, through its ports, end to end', () => {
    // The load is the library's shape: a mirror output, given its width and its gate-source
    // voltage (a composing amplifier passes a bias reference's width times the ratio, and that
    // reference's vgs), its current read off the table and provided. It wires its own device and
    // holds its drain at vx; the parent maps its ports onto out2 and vb2, holds out2 at V_out2,
    // overrides vx with V_out2, and gives the p stage the load's current. Two statements hold out2
    // at one level — one loop, an identity once the override is read — and out2's currents
    // balance: the load sets the current, and the p stage, carrying ld2__id, returns it.
    const load: SheetDoc = {
      title: 'Stage-2 current-source load',
      polarity: 'n',
      formatVersion: 2,
      params: [
        param('Wx', 3e-6),
        param('vgsx', 0.61, { unit: 'V', class: 'independent' }),
        param('Lx', 0.5e-6),
        param('vx', 0.9, { unit: 'V', class: 'independent' }),
      ],
      givens: { L: 'Lx', W: 'Wx', vgs: 'vgsx', vds: 'vx' },
      nodes: { d: 'out', g: 'vb', s: 'gnd', b: 'gnd' },
      levels: { out: 'vx' },
      ports: ['out', 'vb'],
      equations: [],
      checks: [],
      provides: ['id', 'gds', 'vdsat'],
    };
    const amp: SheetDoc = {
      title: 'two-stage output',
      polarity: 'n',
      formatVersion: 2,
      params: [vparam('VDD', 1.8), vparam('V_out2', 0.9), param('W_ld', 6e-6), vparam('V_bn', 0.6)],
      blocks: [
        {
          name: 'ld2',
          ref: 'multistage/stage2-current-source-load',
          params: { Wx: 'W_ld', vgsx: 'V_bn', vx: 'V_out2' },
          ports: { out: 'out2', vb: 'vb2' },
        },
        block(
          's2',
          leaf('p', { L: '0.5e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
            ['I', 60e-6],
            ['vd', 0.9],
          ]),
          { I: 'ld2__id', vd: 'VDD - V_out2' },
          { d: 'out2', g: 'g2', s: 'vdd', b: 'vdd' },
        ),
      ],
      levels: { vdd: 'VDD', out2: 'V_out2' },
      ports: ['g2', 'vb2'],
      equations: [],
      checks: [],
    };
    const refs = buildSheetRefIndex([{ path: 'multistage/stage2-current-source-load', doc: load }]);
    const r = runSheet(amp, t, undefined, refs);
    expect(r.warnings.filter((w) => w.severity === 'error')).toEqual([]);
    expect(r.nodes!.state).toBe('checked-clean');
    const out2 = r.nodes!.balance.find((b) => b.wire === 'out2')!;
    expect(out2).toMatchObject({ imposed: true });
    expect(out2.branches.map((b) => b.terminal)).toEqual(['ld2.d', 's2.d']);
    expect(out2.residual).toBeCloseTo(0, 18);
    expect(r.nodes!.dof).toMatchObject({ proven: 0 });
    // The load's gate wire, a port of the parent, is derived from the load's own vgs.
    expect(r.nodes!.levels.vb2.level).toBeCloseTo(r.blocks![0].sizing!.vgs, 12);
  });

  it('keeps three child node voltages mapped onto one node as three relations, one verdict in every order', () => {
    // Children p, q, r each hold their port o — at 0, 1 and 2 — and the parent maps every o onto x.
    // Three anchors on x, keyed by the sheet that states each: x is held at p's 0 (the first key);
    // the chords read 0 - 0 + 1 and 0 - 0 + 2.
    const child = (level: string): SheetDoc => ({
      title: 'held port',
      polarity: 'n',
      formatVersion: 2,
      params: [],
      equations: [],
      checks: [],
      levels: { o: level },
      ports: ['o'],
    });
    const kids: SheetBlock[] = [
      { name: 'p', doc: child('0'), ports: { o: 'x' } },
      { name: 'q', doc: child('1'), ports: { o: 'x' } },
      { name: 'r', doc: child('2'), ports: { o: 'x' } },
    ];
    const order = (blocks: SheetBlock[]): SheetDoc => ({
      title: 'three',
      polarity: 'n',
      formatVersion: 2,
      params: [],
      blocks,
      equations: [],
      checks: [],
    });
    const verdicts = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ].map((ix) => evaluateSheet(order(ix.map((i) => kids[i]))).nodes!);
    expect(verdicts[0].disputes[0].chords).toEqual([
      { relation: 'q.levels.o', residual: 1 },
      { relation: 'r.levels.o', residual: 2 },
    ]);
    expect(verdicts[0].levels.x).toEqual({ level: 0, seed: true, via: [] });
    for (const v of verdicts) expect(v).toEqual(verdicts[0]);
  });
});

describe('components', () => {
  /** Held a at 1 V; a voltage element puts b 0.25 V above it; b optionally held as well. */
  const vdoc = (bHeld?: string): SheetDoc => ({
    title: 'V',
    polarity: 'n',
    formatVersion: 2,
    params: [],
    elements: [{ name: 'Vb', kind: 'V', between: ['b', 'a'], value: 0.25 }],
    levels: { a: '1', ...(bHeld ? { b: bHeld } : {}) },
    equations: [],
    checks: [],
  });

  it('reads a voltage source as a relation: V(from) - V(to) = value', () => {
    const r = evaluateSheet(vdoc());
    expect(r.nodes!.levels.b).toEqual({ level: 1.25, seed: false, via: ['Vb'] });
    // b held at 1.3 V: the source says V(a) - V(b) = -0.25, and the nodes say 1 - 1.3 = -0.3.
    const off = evaluateSheet(vdoc('1.3'));
    expect(off.nodes!.disputes[0].chords).toEqual([
      { relation: 'Vb', residual: expect.closeTo(-0.05, 12) },
    ]);
  });

  /** A diode on bias_d fed — or not — by an ideal source from the held supply: the shape a
   *  programmed reference current is drawn in. */
  const reference = (drawn: boolean): SheetDoc => ({
    title: 'reference',
    polarity: 'n',
    formatVersion: 2,
    params: [vparam('VDD', 1.8), param('I_tail', 20e-6, { unit: 'A', class: 'independent' })],
    blocks: [
      block(
        'bias',
        leaf('n', { L: '1e-6', id: 'I', gm_id: '10', diode: true }, [['I', 20e-6]]),
        { I: 'I_tail' },
        { d: 'bias_d', g: 'bias_d', s: 'gnd', b: 'gnd' },
      ),
    ],
    ...(drawn
      ? {
          elements: [
            {
              name: 'Iref',
              kind: 'I' as const,
              between: ['vdd', 'bias_d'] as [string, string],
              value: 'I_tail',
            },
          ],
        }
      : {}),
    levels: { vdd: 'VDD' },
    equations: [],
    checks: [],
  });

  it('counts a current source by its direction: from `from` to `to` inside it, so the diode balances', () => {
    // On bias_d: the diode's drain draws I_tail, the element delivers I_tail: zero. On vdd the
    // element takes I_tail out of the held supply — a rail, reported and not raised.
    const r = runSheet(reference(true), t);
    const d = r.nodes!.balance.find((b) => b.wire === 'bias_d')!;
    expect(d.branches).toEqual([
      { terminal: 'Iref', current: 20e-6 },
      { terminal: 'bias.d', current: -idOf(r, ['bias']) },
    ]);
    expect(d.residual).toBeCloseTo(0, 18);
    expect(r.nodes!.balance.find((b) => b.wire === 'vdd')).toMatchObject({
      imposed: true,
      residual: -20e-6,
    });
    expect(wiring(r)).toEqual([]);
  });

  it("reports the programmed current as missing when nothing draws it: one terminal's residual is its whole current", () => {
    const r = runSheet(reference(false), t);
    const d = r.nodes!.balance.find((b) => b.wire === 'bias_d')!;
    expect(d.residual).toBeCloseTo(-idOf(r, ['bias']), 18);
    expect(
      wiring(r).some((w) => w.message.startsWith('the currents at node bias_d do not balance')),
    ).toBe(true);
  });

  /** A common-source stage: its input a port, its drain on out, a resistor load from the held
   *  supply. */
  const csStage = (R: string, out: 'derived' | 'floating'): SheetDoc => ({
    title: 'cs',
    polarity: 'n',
    formatVersion: 2,
    params: [
      vparam('VDD', 1.8),
      vparam('V_out', 0.9),
      vparam('V_in', 0.7),
      param('R', 1, { class: 'independent' }),
    ],
    blocks: [
      block(
        'm',
        leaf('n', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
          ['I', 20e-6],
          ['vd', 0.9],
        ]),
        { vd: 'V_out' },
        out === 'derived'
          ? { d: 'out', g: 'in', s: 'gnd', b: 'gnd' }
          : { d: 'out', g: 'in', s: 'sx', b: 'sx' },
      ),
    ],
    elements: [
      { name: 'RL', kind: 'R', between: ['vdd', 'out'], value: R },
      { name: 'Cl', kind: 'C', between: ['out', 'gnd'], value: 1e-12 },
    ],
    levels: { vdd: 'VDD' },
    ports: out === 'floating' ? ['in', 'sx'] : ['in'],
    equations: [],
    checks: [],
  });

  it("counts a resistor through its ends' voltages, and a capacitor as nothing at DC", () => {
    // out sits at V_out = 0.9 V (the device's vds over ground), so RL carries (1.8 - 0.9)/R into
    // out. With R = 0.9/I the device's drain current is exactly what the resistor delivers.
    const base = runSheet(csStage('45000', 'derived'), t);
    const I = idOf(base, ['m']);
    const r = runSheet(csStage(String(0.9 / I), 'derived'), t);
    const out = r.nodes!.balance.find((b) => b.wire === 'out')!;
    expect(out.branches.map((b) => b.terminal)).toEqual(['RL', 'm.d']);
    expect(out.residual).toBeCloseTo(0, 15);
    expect(wiring(r)).toEqual([]);
  });

  it('gives a node behind a resistor the voltage that the current of the balance sets', () => {
    // The device's source on a port: only the resistor joins out to an imposed wire. It carries the
    // current of the device, so out is one drop below the supply.
    const r = runSheet(csStage('45000', 'floating'), t);
    expect(r.nodes!.levels.out.level).toBeCloseTo(1.8 - 45000 * idOf(r, ['m']), 12);
    expect(r.nodes!.balance.find((b) => b.wire === 'out')!.residual).toBeCloseTo(0, 18);
  });

  it.each([
    { on: 'inr', node: 'mir', half: '(1 - mir_err)/2' },
    { on: 'in', node: 'out', half: '(1 + mir_err)/2' },
  ])(
    'sizes $on after the drop of a resistor in series with its drain, also where its vds leaves the drop out',
    ({ on, node, half }) => {
      const ota = resolvedSheet(atHalfMicron('otas/five-transistor-ota.json'), REFS).doc;
      const withRs = (ohms: number, states: boolean): SheetResult =>
        runSheet(
          {
            ...ota,
            blocks: ota.blocks?.map((b) =>
              b.name === on
                ? {
                    ...b,
                    nodes: { ...(b.nodes as DeviceNodes), d: 'x' },
                    params: {
                      ...b.params,
                      ...(states && { vds_i: `${b.params?.vds_i} - ${ohms}*tail__id*${half}` }),
                    },
                  }
                : b,
            ),
            elements: [{ name: 'Rs', kind: 'R', between: [node, 'x'], value: ohms }],
          },
          libraryTable,
        );
      for (const ohms of [1e3, 1e4]) {
        const [left, stated] = [withRs(ohms, false), withRs(ohms, true)];
        const { mir_err, V_tail } = stated.values;
        expect(relErr(left.values.V_tail, V_tail)).toBeLessThan(1e-9);
        expect(Math.abs((left.values.mir_err as number) - (mir_err as number))).toBeLessThan(1e-9);
        expect(relErr(idOf(left, [on]), idOf(stated, [on]))).toBeLessThan(1e-9);
        expect(left.verdict?.verdict).toBe(stated.verdict?.verdict);
        expect(wiring(stated)).toEqual([]);
        // The drop is about 10 mV per kilohm, and the wiring closes within 10 mV.
        expect(wiring(left).map((w) => /component (\w+)/.exec(w.message)?.[1])).toEqual(
          ohms > 1e3 ? ['Rs'] : [],
        );
      }
    },
  );

  it('gives a resistor at the drain of the tail its current, where the sheet puts both of its ends at V_tail', () => {
    const ota = resolvedSheet(atHalfMicron('otas/five-transistor-ota.json'), REFS).doc;
    const withRs: SheetDoc = {
      ...ota,
      blocks: ota.blocks?.map((b) =>
        b.name === 'tail' ? { ...b, nodes: { ...(b.nodes as DeviceNodes), d: 'x' } } : b,
      ),
      elements: [{ name: 'Rs', kind: 'R', between: ['tail', 'x'], value: 1e3 }],
    };
    const [without, off] = [ota, withRs].map((doc) => runSheet(doc, libraryTable));
    // The typed voltages leave out the drop, so the sizes are the ones with no resistor.
    const widths = (r: SheetResult) => r.blocks?.map((b) => b.sizing?.W);
    expect(widths(off)).toEqual(widths(without));
    expect(off.verdict?.verdict).toBe(without.verdict?.verdict);
    const atX = off.nodes!.balance.find((b) => b.wire === 'x')!;
    expect(atX.branches).toEqual([
      { terminal: 'Rs', current: idOf(off, ['tail']) },
      { terminal: 'tail.d', current: -idOf(off, ['tail']) },
    ]);
    // The tail carries 19 µA, which is 19 mV over 1 kΩ.
    expect(idOf(off, ['tail'])).toBeCloseTo(19e-6, 8);
    expect(wiring(without)).toEqual([]);
    expect(wiring(off).map((w) => w.message)).toEqual([
      expect.stringContaining('Component Rs puts node tail 19\u00a0mV above node x.'),
    ]);
  });

  it('leaves a resistor node unbalanced, with a note, when an end has no trusted voltage', () => {
    // Two resistors to one more port share the current, and no imposed wire reaches the port.
    const doc = csStage('45000', 'floating');
    const r = runSheet(
      {
        ...doc,
        ports: [...doc.ports!, 'up'],
        elements: ['RL', 'RM'].map((name) => ({
          name,
          kind: 'R',
          between: ['up', 'out'],
          value: 45000,
        })),
      },
      t,
    );
    expect(r.nodes!.balance.find((b) => b.wire === 'out')).toBeUndefined();
    expect(r.nodes!.notes).toContain(
      'Node out is not balanced: resistor RM has an end with no trusted voltage, so its current is unknown.',
    );
  });

  it('reports what a voltage source supplies at its node, and never raises it', () => {
    // A device's drain on a wire a voltage element sets above ground: the element takes the current.
    const doc: SheetDoc = {
      title: 'vsrc',
      polarity: 'n',
      formatVersion: 2,
      params: [vparam('V_in', 0.7)],
      blocks: [
        block(
          'm',
          leaf('n', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
            ['I', 20e-6],
            ['vd', 0.9],
          ]),
          { vd: '0.9' },
          { d: 'o', g: 'in', s: 'gnd', b: 'gnd' },
        ),
      ],
      elements: [{ name: 'Vo', kind: 'V', between: ['o', 'gnd'], value: 0.9 }],
      ports: ['in'],
      equations: [],
      checks: [],
    };
    const r = runSheet(doc, t);
    expect(r.nodes!.balance.find((b) => b.wire === 'o')).toMatchObject({ imposed: true });
    expect(wiring(r)).toEqual([]);
  });
});

describe('the current balance at imposed nodes and lone terminals', () => {
  /** One drawn input device on a tail device that carries twice its current. */
  const half = (levels: Record<string, string>): SheetDoc => ({
    title: 'half',
    polarity: 'n',
    formatVersion: 2,
    params: [
      vparam('V_cm', 0.9),
      vparam('V_o', 1.3),
      param('vgs_cm', 0.5, { solveFor: 'm__vgs', min: 0.2, max: 1.5 }),
    ],
    blocks: [
      block(
        'm',
        leaf('n', { L: '1e-6', id: 'I', gm_id: '12', vds: 'vd', vsb: 'vs' }, [
          ['I', 10e-6],
          ['vd', 0.6],
          ['vs', 0.4],
        ]),
        { vd: 'V_o - V_cm + vgs_cm', vs: 'V_cm - vgs_cm' },
        { d: 'o1', g: 'i', s: 't', b: 'gnd' },
      ),
      block(
        'tail',
        leaf('n', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
          ['I', 20e-6],
          ['vd', 0.4],
        ]),
        { I: '2*m__id', vd: 'V_cm - vgs_cm' },
        { d: 't', g: 'vb', s: 'gnd', b: 'gnd' },
      ),
    ],
    levels: { i: 'V_cm', o1: 'V_o', ...levels },
    ports: ['vb'],
    equations: [],
    checks: [],
  });

  it('keeps the balance at an imposed node: holding the tail does not hide the half the tail delivers', () => {
    // At t: m returns I, tail draws 2I; the source holding t supplies 2I - I = I.
    const free = runSheet(half({}), t);
    const level = free.nodes!.levels.t.level;
    const r = runSheet(half({ t: String(level) }), t);
    expect(idOf(r, ['m'])).toBeCloseTo(1e-5, 15);
    expect(r.nodes!.balance.find((b) => b.wire === 't')).toMatchObject({ imposed: true });
    const raised = wiring(r).find((w) => w.message.startsWith('node t has an imposed voltage'))!;
    // Currents read with an SI prefix: I = 10 µA.
    expect(raised.message).toContain(
      'an ideal source supplies 10\u00a0µA (m.s 10\u00a0µA, tail.d −20\u00a0µA;',
    );
    expect(r.nodes!.state).toBe('checked-with-findings');
  });

  it('raises nothing at a rail, where every current flows the same way', () => {
    const r = runSheet(half({}), t);
    expect(r.nodes!.balance.find((b) => b.wire === 'gnd')).toMatchObject({ imposed: true });
    expect(wiring(r).some((w) => w.message.startsWith('node gnd has an imposed voltage'))).toBe(
      false,
    );
  });

  it('balances a node one source terminal sits on: its whole current has nowhere to go', () => {
    // One drawn input device, body on its own source, no tail device: t carries m's current alone.
    const lone: SheetDoc = {
      title: 'lone',
      polarity: 'n',
      formatVersion: 2,
      params: [
        vparam('V_cm', 0.9),
        vparam('V_o', 1.3),
        param('vgs_cm', 0.5, { solveFor: 'm__vgs', min: 0.2, max: 1.5 }),
      ],
      blocks: [
        block(
          'm',
          leaf('n', { L: '1e-6', id: 'I', gm_id: '12', vds: 'vd' }, [
            ['I', 10e-6],
            ['vd', 0.6],
          ]),
          { vd: 'V_o - V_cm + vgs_cm' },
          { d: 'o1', g: 'i', s: 't', b: 't' },
        ),
      ],
      levels: { i: 'V_cm', o1: 'V_o' },
      equations: [],
      checks: [],
    };
    const r = runSheet(lone, t);
    expect(r.nodes!.balance.find((b) => b.wire === 't')!.residual).toBeCloseTo(idOf(r, ['m']), 18);
    expect(
      wiring(r).some((w) => w.message.startsWith('the currents at node t do not balance')),
    ).toBe(true);
    // No statement can repair it, so the verdict rests on it.
    expect(r.verdict?.verdict).toBe('undetermined');
    const [sheetItem] = r.items!;
    expect(sheetItem).toMatchObject({
      status: 'failed',
      cause: { kind: 'not-determined', data: { why: 'netlist', names: ['t'] } },
    });
  });

  it('names a transistor that is not sized, whose current the nodes pass on to the others', () => {
    // The tail has no V_DS. The input pair reads its current, and each transistor above states the
    // current of another one.
    const doc = structuredClone(librarySheet('multistage/fd-telescopic-ota.json'));
    const tail = doc.blocks!.find((b) => b.name === 'tail')!.doc as SheetDoc;
    delete (tail.givens as SheetGivens & { vds?: string }).vds;
    const r = runSheet(doc, ekvTable(), undefined, REFS);
    expect(r.verdict?.verdict).toBe('undetermined');
    const failed = r.items!.filter((i) => i.status === 'failed' && i.kind === 'device');
    expect(failed.map((i) => i.path)).toEqual([['tail']]);
    // Each current is read from the tail, and none from itself.
    const { currents } = treeOf(linesOf(resolvedSheet(doc, REFS).doc)).nodes!;
    expect(Object.values(currents.get('d:in.id')!.binds)).toEqual(['d:tail.id']);
    for (const [id, how] of currents) expect(Object.values(how.binds)).not.toContain(id);
  });

  it('leaves the verdict undetermined where an input drain of an OTA is on the wrong node', () => {
    const doc = structuredClone(librarySheet('otas/five-transistor-ota.json'));
    doc.params.find((p) => p.name === 'vos_target')!.value = 0.03;
    const run = (d: SheetDoc) => runSheet(d, ekvTable(), undefined, REFS);
    expect(run(doc).verdict?.verdict).toBe('feasible');
    // Both input drains are on the output, so only the diode of the mirror is left on its node.
    (doc.blocks!.find((b) => b.name === 'inr')!.nodes as DeviceNodes).d = 'out';
    const r = run(doc);
    expect(r.verdict?.verdict).toBe('undetermined');
    const item = r.items!.find((i) => i.kind === 'sheet' && !i.path.length)!;
    const { lines, fixText } = describeItem(item, [], { list: r.items });
    expect(lines.join(' ')).toContain(
      'The current of transistor ldr arrives at node mir, but nothing takes it from there.',
    );
    expect(fixText).toBe(
      'Correct the nodes of the transistors there, or connect the part that takes the current.',
    );
  });
});

describe("the ideal bias is held on its device's gate node only", () => {
  const casc = (levels: Record<string, string>, nodes: DeviceNodes): SheetDoc => ({
    title: 'casc',
    polarity: 'n',
    formatVersion: 2,
    params: [
      vparam('VDD', 1.8),
      vparam('V_out', 1.2),
      param('V_a', 0.5, { unit: 'V', hold: 'V_a + casc__vgs', min: 0.2, max: 1 }),
    ],
    blocks: [
      block(
        'in',
        leaf('n', { L: '1e-6', id: 'I', gm_id: '12', vds: 'vd' }, [
          ['I', 20e-6],
          ['vd', 0.5],
        ]),
        { vd: 'V_a' },
        { d: 'x', g: 'vin', s: 'gnd', b: 'gnd' },
      ),
      block(
        'casc',
        leaf('n', { L: '1e-6', id: 'I', gm_id: '12', vds: 'vd', vsb: 'vs' }, [
          ['I', 20e-6],
          ['vd', 0.7],
          ['vs', 0.5],
        ]),
        { vd: 'V_out - V_a', vs: 'V_a' },
        nodes,
      ),
    ],
    levels,
    ports: ['out', 'vin', 'vbn'],
    equations: [],
    checks: [],
  });
  const refused = (d: SheetDoc): string[] =>
    validateSheet(d)
      .filter((w) => w.severity === 'error' && w.message.includes('may hold only'))
      .map((w) => w.message);

  it('admits the hold expression on the gate node, and refuses it on the node under the gate', () => {
    expect(
      refused(casc({ vbn: 'V_a + casc__vgs' }, { d: 'out', g: 'vbn', s: 'x', b: 'gnd' })),
    ).toEqual([]);
    expect(refused(casc({ x: 'V_a + casc__vgs' }, { d: 'out', g: 'vbn', s: 'x', b: 'x' }))).toEqual(
      [
        'levels "x": "V_a + casc__vgs" is the gate voltage the hold on V_a keeps fixed for "casc", so it ' +
          'may hold only that device\'s gate node — "casc" has its gate on node vbn',
      ],
    );
  });

  it("admits it on every placement's gate node of a device placed twice", () => {
    // A pair placed twice on a tail node V_s that a hold re-solves under the gates: both gate wires
    // may be held at V_s + in__vgs; the tail wire may not.
    const pairDoc = (levels: Record<string, string>): SheetDoc => ({
      title: 'pair',
      polarity: 'n',
      formatVersion: 2,
      params: [
        vparam('V_o', 1.3),
        param('V_s', 0.4, { unit: 'V', hold: 'V_s + in__vgs', min: 0.1, max: 0.9 }),
      ],
      blocks: [
        block(
          'in',
          leaf('n', { L: '1e-6', id: 'I', gm_id: '12', vds: 'vd', vsb: 'vs' }, [
            ['I', 10e-6],
            ['vd', 0.9],
            ['vs', 0.4],
          ]),
          { vd: 'V_o - V_s', vs: 'V_s' },
          [
            { d: 'o1', g: 'vinp', s: 't', b: 'gnd' },
            { d: 'o2', g: 'vinn', s: 't', b: 'gnd' },
          ],
        ),
      ],
      levels: { o1: 'V_o', o2: 'V_o', ...levels },
      ports: ['t'],
      equations: [],
      checks: [],
    });
    expect(refused(pairDoc({ vinp: 'V_s + in__vgs', vinn: 'V_s + in__vgs' }))).toEqual([]);
    const r = runSheet(pairDoc({ vinp: 'V_s + in__vgs', vinn: 'V_s + in__vgs' }), t);
    expect(r.nodes!.placements).toEqual([{ device: 'in', shared: true }]);
    expect(refused(pairDoc({ t: 'V_s + in__vgs' }))).toEqual([
      'levels "t": "V_s + in__vgs" is the gate voltage the hold on V_s keeps fixed for "in", so it may ' +
        'hold only that device\'s gate nodes — "in" has its gates on nodes vinp, vinn',
    ]);
  });

  it('admits nothing for a hold that balances currents', () => {
    const doc: SheetDoc = {
      title: 'bal',
      polarity: 'n',
      formatVersion: 2,
      params: [param('I_bias', 20e-6, { hold: 'I_bias - p__id', min: 1e-6, max: 1e-4 })],
      blocks: [
        block(
          'p',
          leaf('p', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
            ['I', 20e-6],
            ['vd', 0.9],
          ]),
          {},
        ),
      ],
      equations: [],
      checks: [],
    };
    expect(levelEligibility(doc, '', 'I_bias - p__id').kind).toBe('refused');
  });
});

describe('a transistor with its drain and its source on one node', () => {
  const ota = withParams(librarySheet('otas/five-transistor-ota.json'), { vos_target: 0.03 });
  /** The OTA with a transistor of 10 µm by 1 µm from its output, at 0.9 V, to its tail node. */
  const withCapacitor = (
    givens: Partial<SheetGivens> = { region: 'none' },
    simplifications?: SheetDoc['simplifications'],
  ): SheetDoc => ({
    ...structuredClone(ota),
    ...(simplifications ? { simplifications } : {}),
    blocks: [
      ...structuredClone(ota.blocks!),
      {
        name: 'mc',
        doc: {
          title: 'Capacitor',
          polarity: 'n',
          params: [vparam('V_c', 0)],
          givens: { L: '1e-6', W: '10e-6', vgs: 'V_c', vds: '0', ...givens },
          equations: [],
          checks: [],
          provides: ['cgg', 'id'],
        },
        params: { V_c: 'V_out_dc - V_tail' },
        nodes: { d: 'tail', g: 'out', s: 'tail', b: 'gnd' },
      },
    ],
  });
  const run = (doc: SheetDoc) => runSheet(doc, ekvTable(), undefined, REFS);
  const bare = run(ota);

  it('is a capacitor with no current, and leaves the bias of the circuit as it is', () => {
    const r = run(withCapacitor());
    expect(r.verdict?.verdict).toBe(bare.verdict?.verdict);
    for (const [name, v] of Object.entries(bare.values))
      expect([name, r.values[name]]).toEqual([name, v]);
    expect(r.values.mc__id).toBe(0);
    // The table gives the capacitance at V_DS = 0, and the width scales it.
    const V_tail = r.values.V_tail;
    const at = lookup(ekvTable(), { l: 1e-6, vgs: 0.9 - V_tail, vds: 0, vsb: V_tail }, ['cgg']);
    expect(r.values.mc__cgg).toBeCloseTo((at.values.cgg * 10e-6) / ekvTable().meta.W!, 24);
    expect(r.items!.filter((i) => i.path[0] === 'mc' && i.status === 'failed')).toEqual([]);
  });

  it('is the same capacitor where a simplification reads each other transistor at its V_GS', () => {
    const { blocks } = run(withCapacitor({ region: 'none' }, ['no-channel-length-modulation']));
    const read = (name: string) => blocks!.find((b) => b.name === name)!.simplification!.read;
    expect(read('tail')).toMatchObject({ vds: 'own-gate' });
    expect(read('mc')).toBeNull();
  });

  it('is refused where it requires a region, or states no width', () => {
    const shorted = 'has its drain and its source on node tail, which shorts it.';
    for (const givens of [
      {},
      { region: 'none', W: undefined, id: '1e-6' },
    ] as Partial<SheetGivens>[]) {
      const r = run(withCapacitor(givens));
      expect(r.verdict?.verdict).toBe('undetermined');
      const item = r.items!.find((i) => i.kind === 'sheet' && !i.path.length)!;
      expect(describeItem(item, [], { list: r.items }).lines.join(' ')).toContain(shorted);
    }
  });
});

describe('a node only gates touch', () => {
  it('is a warning: nothing on the sheet sets its voltage', () => {
    const doc: SheetDoc = {
      title: 'nobias',
      polarity: 'n',
      formatVersion: 2,
      params: [vparam('V_o', 0.9)],
      blocks: [
        block(
          'a',
          leaf('n', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
            ['I', 10e-6],
            ['vd', 0.9],
          ]),
          { vd: 'V_o' },
          { d: 'o1', g: 'vb', s: 'gnd', b: 'gnd' },
        ),
        block(
          'b',
          leaf('n', { L: '1e-6', W: 'w', vgs: 'vg', vds: 'vd' }, [
            ['w', 1e-6],
            ['vg', 0.6],
            ['vd', 0.9],
          ]),
          { w: 'a__W', vg: 'a__vgs', vd: 'V_o' },
          { d: 'o2', g: 'vb', s: 'gnd', b: 'gnd' },
        ),
      ],
      levels: { o1: 'V_o', o2: 'V_o' },
      equations: [],
      checks: [],
    };
    expect(nodesProblems(linesOf(doc)).map((w) => `${w.severity}: ${w.message}`)).toContain(
      'warning: Only gates connect to node vb, so nothing sets its voltage. Impose a voltage on it, ' +
        'make it a port, or connect the device that drives it.',
    );
    expect(
      nodesProblems(linesOf({ ...doc, ports: ['vb'] })).some((w) =>
        w.message.includes('Only gates connect'),
      ),
    ).toBe(false);
  });
});

describe('the format a document is refused in', () => {
  const v3 = {
    title: 'future',
    polarity: 'n',
    formatVersion: 3,
    params: [],
    equations: [],
    checks: [],
    givens: { L: '1e-6', id: '1e-5', gm_id: '10', vds: '0.6', diode: true },
    wires3: { x: 1 },
  } as unknown as SheetDoc;

  it('is opened with that reason and not evaluated, with no other finding', () => {
    const r = runSheet(v3, t);
    expect(r.values).toEqual({});
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(r.warnings.map((w) => w.rule)).toEqual(['sheet-format']);
    expect(validateSheet(v3).map((w) => w.message)).toEqual([r.warnings[0].message]);
    expect(evaluateSheet(v3, t).values).toEqual({});
  });

  it('stops a composed child in that format at its block', () => {
    const parent: SheetDoc = {
      title: 'p',
      polarity: 'n',
      params: [],
      equations: [],
      checks: [],
      blocks: [{ name: 'f', doc: v3 }],
    };
    const r = evaluateSheet(parent, t);
    expect(
      r.warnings.some((w) =>
        w.message.startsWith('block "f": format version 3 is not one this app reads'),
      ),
    ).toBe(true);
  });
});

describe('a point with no answer is not walked', () => {
  // One device with its drain on an imposed wire. Moved past the table's drain axis (1.8 V), the
  // device is read at the axis end, a point that is not the one asked about: no answer, so the
  // walk does not read it. An end whose setting does not evaluate has no run at all.
  const doc: SheetDoc = {
    title: 'off the table',
    polarity: 'n',
    formatVersion: 2,
    params: [param('I', 1e-5), vparam('V_out', 0.9), vparam('V_far', 2.5)],
    givens: { L: '1e-6', id: 'I', gm_id: '10', vds: 'V_out' },
    nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
    levels: { out: 'V_out' },
    ports: ['in'],
    equations: [],
    checks: [],
    operatingRange: [
      { name: 'far', set: { V_out: 'V_far' } },
      { name: 'unset', set: { V_out: 'V_far/0' } },
    ],
  };

  it('reports a range end with no answer as not evaluated, with no wiring finding', () => {
    const r = runSheet(doc, t);
    expect(r.nodes?.state).toBe('checked-clean');
    const [far, unset] = r.rangeEnds!;
    for (const e of [far, unset]) {
      expect(e.verdict?.verdict).toBe('undetermined');
      expect(e.nodes).toMatchObject({ state: 'not-evaluated', notes: [NO_ANSWER_NOTE] });
      expect(wiring(e)).toEqual([]);
    }
  });

  it('walks a sized design asked about elsewhere only where its run completed', () => {
    const base = evaluateSheet(doc, t);
    const far = withParams(heldDocument({ ...doc, operatingRange: [] }, base).doc, {
      V_out: 2.5,
    });
    const asHeld = evaluateSheet(far, t, undefined, { cornerCheck: true });
    expect(asHeld.nodes?.state).toBe('not-evaluated');
    expect(wiring(asHeld)).toEqual([]);
    expect(asHeld.nodes?.levels).toEqual({});
    // Read as a sized run, a device read beyond its table is not sized either, so it is not
    // walked: the point is undetermined whichever way it is asked.
    const asSized = evaluateSheet(far, t);
    expect(asSized.verdict?.verdict).toBe('undetermined');
    expect(asSized.nodes?.state).toBe('not-evaluated');
    expect(wiring(asSized)).toEqual([]);
  });

  it('reports a sized run that did not stand as not evaluated', () => {
    const r = evaluateSheet({ ...doc, givens: { ...doc.givens!, gm_id: '1e3' } }, t);
    expect(r.warnings.some((w) => w.severity === 'error')).toBe(true);
    expect(r.nodes?.state).toBe('not-evaluated');
    expect(wiring(r)).toEqual([]);
  });

  it('leaves the library ends that are undetermined unwalked: the current-mirror OTA at the high CM_dc end', () => {
    const r = runSheet(librarySheet('otas/current-mirror-ota.json'), libraryTable, undefined, REFS);
    const hi = r.rangeEnds!.find((e) => e.name === 'CM_dc=hi')!;
    expect(hi.verdict?.verdict).toBe('undetermined');
    expect(hi.nodes?.state).toBe('not-evaluated');
    expect(wiring(hi)).toEqual([]);
  });
});

describe('the loader: restore, save, reload', () => {
  type Loader = (v: unknown, depth?: number, lost?: string[]) => SheetDoc | undefined;
  // The loader the app and a script share.
  const loader = async (): Promise<Loader> => sanitizeSheet;
  const stored = {
    title: 'x',
    polarity: 'n',
    formatVersion: 2,
    params: [
      { name: 'p_sign', value: 1, convention: 'axis-sign' },
      { name: 'VDD', value: 1.8, class: 'independent' },
    ],
    givens: { L: '1e-6', id: '1e-5', gm_id: '10', vds: 'p_sign*(VDD - 0.9)' },
    nodes: { d: 'o', g: 'o', s: 'gnd', b: 'gnd' },
    levels: { o: 'VDD' },
    ports: ['o'],
    elements: [{ name: 'R1', kind: 'R', between: ['o', 'gnd'], value: 1e3 }],
    analyses: [{ name: 'G', kind: 'gain', in: { o: 1 }, out: { o: 1 }, at: 1e3 }],
    blocks: [
      {
        name: 'b',
        doc: {
          title: 'c',
          polarity: 'n',
          formatVersion: 2,
          params: [],
          equations: [],
          checks: [],
          ports: ['a'],
        },
        ports: { a: null },
      },
    ],
    equations: [],
    checks: [],
  };

  it('keeps every format-2 key and the selector marker through restore, save and reload', async () => {
    const sanitize = await loader();
    const lost: string[] = [];
    const restored = sanitize(JSON.parse(JSON.stringify(stored)), 0, lost);
    expect(lost).toEqual([]);
    const reloaded = sanitize(JSON.parse(JSON.stringify(restored)), 0, []);
    expect(reloaded).toEqual(restored);
    for (const k of ['formatVersion', 'nodes', 'levels', 'ports', 'elements', 'analyses'] as const)
      expect(reloaded?.[k], k).toEqual(stored[k]);
    expect(reloaded?.params[0]).toEqual({ name: 'p_sign', value: 1, convention: 'axis-sign' });
    expect(reloaded?.blocks?.[0].ports).toEqual({ a: null });
  });

  it("keeps an earlier block's gate wiring as stored, so validation names the migration it needs", async () => {
    const sanitize = await loader();
    const earlier = {
      title: 'e',
      polarity: 'n',
      params: [],
      equations: [],
      checks: [],
      blocks: [
        {
          name: 'b',
          doc: { title: 'c', polarity: 'n', params: [], equations: [], checks: [] },
          wiring: { gate: 'V_g', source: '0' },
        },
      ],
    };
    // Nothing is lost on the way through — with a loss collector (an import) or without (a restore).
    const lost: string[] = [];
    const imported = sanitize(JSON.parse(JSON.stringify(earlier)), 0, lost);
    expect(lost).toEqual([]);
    const restored = sanitize(JSON.parse(JSON.stringify(earlier)));
    expect(restored).toEqual(imported);
    expect(restored?.blocks?.[0]).toEqual(earlier.blocks[0]);
    expect(validateSheet(restored!).map((w) => w.message)).toContain(
      'block "b": "wiring" is not read in any format — a block\'s device names the nodes it sits on under ' +
        '"nodes" in format version 2',
    );
  });

  it('keeps a document of an unknown format exactly as stored, and records why an import refuses it', async () => {
    const sanitize = await loader();
    const v3 = { ...stored, formatVersion: 3, wires3: { x: 1 } };
    const restored = sanitize(JSON.parse(JSON.stringify(v3)));
    expect(restored).toEqual(v3);
    const lost: string[] = [];
    sanitize(JSON.parse(JSON.stringify(v3)), 0, lost);
    expect(lost).toEqual([
      'formatVersion: format version 3 is not one this app reads (it reads documents with no format ' +
        'version, and format version 2) — the document is not imported or evaluated; a stored copy is ' +
        'kept as it was stored',
    ]);
    expect(sanitize(JSON.parse(JSON.stringify(restored)))).toEqual(v3);
  });
});

describe('carrying the netlist through a loader', () => {
  const raw = {
    formatVersion: 2,
    nodes: { d: 'o', g: 'i', s: 'gnd', b: 'gnd' },
    levels: { i: 'V_in' },
    elements: [{ name: 'R1', kind: 'R', between: ['o', 'vdd'], value: 1e3 }],
    ports: ['o'],
    analyses: [{ name: 'G', kind: 'gain', in: { i: 1 }, out: { o: 1 }, at: 1e3 }],
    feedback: { o: 'i' },
  };

  it('keeps every netlist key as written', () => {
    const lost: string[] = [];
    expect(carriedDocWiring(raw, lost)).toEqual(raw);
    expect(lost).toEqual([]);
  });

  it('records a piece it cannot carry instead of dropping it silently', () => {
    const lost: string[] = [];
    const out = carriedDocWiring(
      { nodes: { d: 'o', g: 'i', s: 'gnd', b: 'gnd', x: 1 }, levels: [], feedback: { o: 2 } },
      lost,
    );
    expect(out.nodes).toEqual({ d: 'o', g: 'i', s: 'gnd', b: 'gnd' });
    expect(lost).toEqual(['nodes.x', 'levels', 'feedback.o']);
    const blockLost: string[] = [];
    expect(
      carriedBlockWiring(
        { nodes: [{ d: 'a', g: 'a', s: 'gnd', b: 'gnd' }], ports: { p: 3 } },
        'blocks[0].',
        blockLost,
      ),
    ).toEqual({
      nodes: [{ d: 'a', g: 'a', s: 'gnd', b: 'gnd' }],
      ports: {},
    });
    expect(blockLost).toEqual(['blocks[0].ports.p']);
    const paramLost: string[] = [];
    expect(carriedConvention({ convention: 'axis-sign' }, 'params[0].', paramLost)).toEqual({
      convention: 'axis-sign',
    });
    expect(carriedConvention({ convention: 'sign' }, 'params[0].', paramLost)).toEqual({});
    expect(paramLost).toEqual(['params[0].convention']);
  });
});

describe('edges the tests above leave open', () => {
  it('admits no ideal bias for a hold that balances currents, though it reads a gate-source voltage', () => {
    // A current balance (it reads p__id) that also mentions p__vgs: still a balance, so it holds no
    // wire, and as a level it crosses a device.
    const doc: SheetDoc = {
      title: 'bal',
      polarity: 'n',
      formatVersion: 2,
      params: [
        param('I_bias', 20e-6, { hold: 'I_bias - p__id*(1 + 0*p__vgs)', min: 1e-6, max: 1e-4 }),
      ],
      blocks: [
        block(
          'p',
          leaf('p', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
            ['I', 20e-6],
            ['vd', 0.9],
          ]),
          {},
        ),
      ],
      equations: [],
      checks: [],
    };
    expect(levelEligibility(doc, '', 'I_bias - p__id*(1 + 0*p__vgs)').kind).toBe('refused');
  });

  it('names a stated current that is a few per cent off: the limit is 0.1 %', () => {
    const doc: SheetDoc = {
      title: 'five',
      polarity: 'n',
      formatVersion: 2,
      params: [vparam('VDD', 1.8), vparam('V_o', 0.9)],
      blocks: [
        block(
          'a',
          leaf('n', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
            ['I', 10e-6],
            ['vd', 0.9],
          ]),
          { vd: 'V_o' },
          { d: 'o', g: 'g', s: 'gnd', b: 'gnd' },
        ),
        block(
          'p',
          leaf('p', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
            ['I', 10e-6],
            ['vd', 0.9],
          ]),
          { I: '1.05*a__id', vd: 'VDD - V_o' },
          { d: 'o', g: 'gp', s: 'vdd', b: 'vdd' },
        ),
      ],
      levels: { vdd: 'VDD' },
      ports: ['g', 'gp'],
      equations: [],
      checks: [],
    };
    const r = runSheet(doc, t);
    // The balance gives p the current of a, and the current that the sheet copies to p is compared.
    expect(idOf(r, ['p'])).toBe(idOf(r, ['a']));
    expect(wiring(r).map((w) => w.message)).toEqual([
      'Transistor p states a drain current of 10.5\u00a0µA, and the other currents at node o give it 10\u00a0µA. The difference is 5%, and the limit is 0.1%. The sizes follow the nodes, not the stated current.',
    ]);
    // A current that gives no number is named, because it can't be compared.
    const { blocks, ...rest } = doc;
    const unread = runSheet(
      {
        ...rest,
        blocks: blocks!.map((b) =>
          b.name === 'p' ? { ...b, params: { ...b.params, I: 'ratio*a__id' } } : b,
        ),
      },
      t,
    );
    expect(idOf(unread, ['p'])).toBe(idOf(r, ['a']));
    expect(wiring(unread).map((w) => w.message)).toEqual([
      'The wiring check does not compare the current of transistor p, because its id gives no number. The sheet does not define ratio.',
    ]);
  });

  it("reads a selector's value as the walk's own sheet was evaluated, through a parent's override", () => {
    // A parent sets its wired child's selector; the child's wiring joins the parent's walk. On a
    // table that records no direction the parent's value stands there and is held to the table;
    // on an N-style table the table's +1 is read, whatever the parent sets.
    const child: SheetDoc = {
      title: 'child',
      polarity: 'n',
      formatVersion: 2,
      params: [vparam('VDD', 1.8), param('p_sign', 1, { convention: 'axis-sign' })],
      blocks: [
        block(
          'p',
          leaf('p', { L: '0.5e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
            ['I', 1e-5],
            ['vd', 0.9],
          ]),
          { vd: 'p_sign*(VDD - 0.9)' },
          { d: 'o', g: 'g', s: 'vdd', b: 'vdd' },
        ),
      ],
      levels: { vdd: 'VDD' },
      ports: ['o', 'g'],
      equations: [],
      checks: [],
    };
    const parent = (sel: string): SheetDoc => ({
      title: 'parent',
      polarity: 'n',
      formatVersion: 2,
      params: [],
      equations: [],
      checks: [],
      blocks: [{ name: 'c', doc: child, params: { p_sign: sel }, ports: { o: null, g: null } }],
    });
    const refused = (d: SheetDoc, table = t): boolean =>
      evaluateSheet(d, table).warnings.some((w) =>
        w.message.includes('"p_sign" is an axis-sign selector'),
      );
    expect(refused(parent('1'), twoWayVgs(t))).toBe(true);
    expect(refused(parent('-1'))).toBe(false);
    expect(refused(parent('1'))).toBe(false);
  });

  it('does not raise a group that reaches a port as floating', () => {
    // Drain and gate on ports, source and body on x: nothing held, but the ports connect outside.
    const doc: SheetDoc = {
      title: 'ported',
      polarity: 'n',
      formatVersion: 2,
      params: [],
      blocks: [
        block(
          'm',
          leaf('n', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
            ['I', 1e-5],
            ['vd', 0.6],
          ]),
          {},
          { d: 'o', g: 'i', s: 'x', b: 'x' },
        ),
      ],
      ports: ['o', 'i', 'x'],
      equations: [],
      checks: [],
    };
    const r = evaluateSheet(doc, t);
    expect(r.nodes!.floating).toEqual([['i', 'o', 'x']]);
    expect(wiring(r).some((w) => w.message.includes('float'))).toBe(false);
  });

  it('sets a selector typed against its table to the table, so its device is sized and walked', () => {
    // p_sign = -1 on an N-style table would put the p device's stated drain voltage past what the
    // table holds; the table's own direction (+1) is read instead.
    const doc: SheetDoc = {
      title: 'inv',
      polarity: 'n',
      formatVersion: 2,
      params: [
        vparam('VDD', 1.8),
        vparam('V_in', 0.7),
        vparam('V_out', 0.9),
        param('p_sign', -1, { convention: 'axis-sign' }),
      ],
      blocks: [
        block(
          'n',
          leaf('n', { L: '0.5e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
            ['I', 20e-6],
            ['vd', 0.9],
          ]),
          { vd: 'V_out' },
          { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
        ),
        block(
          'p',
          leaf('p', { L: '0.5e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
            ['I', 20e-6],
            ['vd', 0.9],
          ]),
          { I: 'n__id', vd: 'p_sign*(VDD - V_out)' },
          { d: 'out', g: 'in', s: 'vdd', b: 'vdd' },
        ),
      ],
      levels: { vdd: 'VDD', in: 'V_in' },
      equations: [],
      checks: [],
    };
    const r = evaluateSheet(doc, t);
    expect(r.values.p_sign).toBe(1);
    expect(r.nodes!.state).not.toBe('not-evaluated');
    expect(r.warnings.some((w) => w.message.includes('"p_sign" is an axis-sign selector'))).toBe(
      false,
    );
  });
});

describe('a key of format version 2 is read only in a document of format version 2', () => {
  const doc = (extra: Partial<SheetDoc>): SheetDoc => ({
    title: 'diode by its nodes',
    polarity: 'n',
    params: [param('I', 1e-5)],
    givens: { L: '1e-6', id: 'I', gm_id: '10' },
    nodes: { d: 'x', g: 'x', s: 'gnd', b: 'gnd' },
    equations: [],
    checks: [],
    ...extra,
  });

  it('reads no wiring of a document in the earlier format: no structural diode, and no walk', () => {
    const earlier = doc({});
    // Validation refuses the key; nothing else half-reads it.
    expect(validateSheet(earlier).some((w) => w.rule === 'sheet-format')).toBe(true);
    expect(asRead(earlier)).toEqual(earlier);
    const r = evaluateSheet(earlier, t);
    expect(r.nodes).toMatchObject({ state: 'not-evaluated', notes: [EARLIER_FORMAT_NOTE] });
    expect(wiring(r)).toEqual([]);
  });

  it('reads the same nodes in format version 2: a diode, sized and walked', () => {
    const v2 = doc({ formatVersion: 2 });
    expect(asRead(v2).givens?.diode).toBe(true);
    const r = evaluateSheet(v2, t);
    expect(r.sizing?.ok).toBe(true);
    expect(r.nodes?.state).toMatch(/^checked-/);
  });
});

describe('one wiring pass, on the tree once it has settled', () => {
  // A child that wires itself, connected through its block's port map (empty: it declares no
  // ports), so its wiring joins its parent's walk — the one walk of the tree.
  const child = (gm_id: string): SheetDoc => ({
    title: 'cs',
    polarity: 'n',
    formatVersion: 2,
    params: [param('I', 1e-5), param('g', 10), vparam('V_d', 0.9), vparam('V_g', 0.6)],
    givens: { L: '1e-6', id: 'I', gm_id, vds: 'V_d' },
    nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
    levels: { out: 'V_d', in: 'V_g' },
    equations: [],
    checks: [],
    provides: ['vgs', 'id', 'gm', 'W'],
  });

  it("walks a child's wiring in its parent's walk at the settled point, and not at a range end with no answer", () => {
    const parent: SheetDoc = {
      title: 'parent',
      polarity: 'n',
      formatVersion: 2,
      params: [vparam('VD', 0.9)],
      // The gate wire is left unrecorded: held at V_g, it would be set twice, by the level and by the
      // device's typed gm/ID, and the sheet would stand by no design to hold at the range end.
      blocks: [
        {
          name: 'a',
          doc: { ...child('10'), levels: { out: 'V_d' }, ports: ['in'] },
          params: { V_d: 'VD' },
          ports: { in: null },
        },
      ],
      equations: [],
      checks: [],
      operatingRange: [{ name: 'hi', set: { VD: '2.5' } }],
    };
    expect(validateSheet(parent).filter((w) => w.severity === 'error')).toEqual([]);
    const r = evaluateSheet(parent, t);
    expect(r.nodes?.state).toMatch(/^checked-/);
    expect(r.nodes!.levels.a__out.level).toBeCloseTo(0.9, 12);
    // The child runs no walk of its own; its levels reach the parent's.
    expect(r.blocks![0].nodes).toBeUndefined();
    expect(r.blocks![0].wiringValues).toBeDefined();
    // Past the 1.8 V drain axis the end has no answer: the child's drain was read at the axis end.
    const [hi] = r.rangeEnds!;
    expect(hi.verdict?.verdict).toBe('undetermined');
    expect(hi.nodes).toMatchObject({ state: 'not-evaluated', notes: [NO_ANSWER_NOTE] });
    expect(wiring(hi)).toEqual([]);
  });

  it('does not walk a child at the probe a failed solve stopped on', () => {
    const parent = (spec: number): SheetDoc => ({
      title: 'parent',
      polarity: 'n',
      formatVersion: 2,
      params: [
        {
          name: 'gx',
          value: 10,
          min: 5,
          max: 20,
          designConstraint: { lhs: 'a__vgs', rhs: 'Spec' },
        },
        param('Spec', spec),
      ],
      blocks: [{ name: 'a', doc: child('g'), params: { g: 'gx' }, ports: {} }],
      equations: [],
      checks: [],
    });
    const landed = runSheet(parent(0.6), t);
    expect(landed.warnings.some((w) => w.severity === 'error')).toBe(false);
    expect(landed.nodes?.state).toBe('checked-clean');
    // No gate-source voltage in the search range reaches 5 V: the solve finds no solution.
    const failed = runSheet(parent(5), t);
    expect(failed.warnings.some((w) => /^No value of gx /.test(w.message))).toBe(true);
    expect(failed.nodes?.state).toBe('not-evaluated');
    expect(wiring(failed)).toEqual([]);
  });

  it('does not walk a library child composed by reference when its parent finds no answer', () => {
    const parent: SheetDoc = {
      title: 'uses a 5T',
      polarity: 'n',
      formatVersion: 2,
      params: [
        {
          name: 'gi',
          value: 10,
          min: 6,
          max: 16,
          designConstraint: { lhs: 'ota__Rout', rhs: 'Spec' },
        },
        param('Spec', 1e12),
      ],
      blocks: [
        {
          name: 'ota',
          ref: 'otas/five-transistor-ota',
          params: { gm_id_in: 'gi' },
          ports: { vinp: null, vinn: null },
        },
      ],
      equations: [],
      checks: [],
    };
    expect(validateSheet(parent).filter((w) => w.severity === 'error')).toEqual([]);
    const r = runSheet(parent, libraryTable, undefined, REFS);
    expect(r.warnings.filter((w) => w.rule === 'sheet-nodes' && w.severity === 'error')).toEqual(
      [],
    );
    expect(r.warnings.some((w) => /^No value of gi /.test(w.message))).toBe(true);
    expect(r.nodes?.state).toBe('not-evaluated');
    expect(wiring(r)).toEqual([]);
  });
});

describe('a parent that composes a child stating wiring states its own and maps the child’s ports', () => {
  // A child's wiring is checked only as part of its parent's walk: a parent with no wiring of its
  // own, or one declaring nodes: "none", would leave the child's ports connected to nothing.
  const child: SheetDoc = {
    title: 'cs',
    polarity: 'n',
    formatVersion: 2,
    params: [param('I', 1e-5), vparam('V_d', 0.9)],
    givens: { L: '1e-6', id: 'I', gm_id: '10', vds: 'V_d' },
    nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
    levels: { out: 'V_d' },
    ports: ['in'],
    equations: [],
    checks: [],
    provides: ['vgs'],
  };
  const parent = (over: Partial<SheetDoc> = {}, b: Partial<SheetBlock> = {}): SheetDoc => ({
    title: 'parent',
    polarity: 'n',
    formatVersion: 2,
    params: [],
    blocks: [{ name: 'a', doc: child, ...b }],
    equations: [],
    checks: [],
    ...over,
  });
  /** The refusals of this rule (a child's own lints, such as a wire one terminal names, aside). */
  const refusals = (d: SheetDoc): string[] =>
    validateSheet(d)
      .filter((w) => w.rule === 'sheet-nodes' && w.message.includes('the child states wiring'))
      .map((w) => w.message);

  it('refuses a parent that states no wiring, naming the child and its unmapped ports', () => {
    expect(refusals(parent())).toEqual([
      'block "a": the child states wiring and this sheet states none, so the child\'s wiring ' +
        "would be checked against nothing — a child's wiring is checked as part of its parent's: " +
        'connect it through the block\'s ports, mapping its port "in" to a node here (or to null ' +
        'for one left open)',
    ]);
    // In the earlier format, which has no wiring, the message says what the fix needs.
    const { formatVersion: _v, ...earlier } = parent();
    expect(refusals(earlier)).toContainEqual(
      expect.stringMatching(
        /^block "a": the child states wiring and this sheet states none, .*; wiring needs "formatVersion": 2$/,
      ),
    );
  });

  it('refuses a parent that declares nodes: "none" though it contains the child’s circuit', () => {
    expect(refusals(parent({ nodes: 'none' }))).toEqual([
      'block "a": the child states wiring, so this sheet contains a circuit and cannot declare ' +
        'nodes: "none" — state this sheet\'s wiring instead: connect it through the block\'s ports, ' +
        'mapping its port "in" to a node here (or to null for one left open)',
    ]);
    // A port map does not make "none" true: the child's circuit is still this sheet's.
    expect(refusals(parent({ nodes: 'none' }, { ports: { in: 'x' } }))).toEqual([
      'block "a": the child states wiring, so this sheet contains a circuit and cannot declare ' +
        'nodes: "none" — state this sheet\'s wiring instead',
    ]);
  });

  it('admits the parent once it maps the ports, and a child that declares none through an empty map', () => {
    expect(refusals(parent({}, { ports: { in: null } }))).toEqual([]);
    const { ports: _p, ...portless } = child;
    const refused = refusals({ ...parent(), blocks: [{ name: 'a', doc: portless }] });
    expect(refused).toEqual([
      expect.stringContaining(
        "connect it through the block's ports (an empty map, {}, where it declares none)",
      ),
    ]);
    expect(refusals({ ...parent(), blocks: [{ name: 'a', doc: portless, ports: {} }] })).toEqual(
      [],
    );
  });

  it('judges a child composed by reference once it is resolved: runSheet validates the resolved document', () => {
    const refs = buildSheetRefIndex([{ path: 'lib/cs', doc: child }]);
    const byRef = parent({}, {});
    byRef.blocks = [{ name: 'a', ref: 'lib/cs' }];
    // Unresolved, the block carries no child to judge.
    expect(refusals(byRef)).toEqual([]);
    // Resolved, the same rule refuses it, and the run is not feasible.
    const r = runSheet(byRef, t, undefined, refs);
    expect(
      r.warnings
        .filter((w) => w.rule === 'sheet-nodes' && w.severity === 'error')
        .map((w) => w.message),
    ).toEqual([
      expect.stringMatching(/^Block a: the child states wiring and this sheet states none/),
    ]);
    expect(r.verdict?.verdict).toBe('undetermined');
    const mapped = { ...byRef, blocks: [{ name: 'a', ref: 'lib/cs', ports: { in: null } }] };
    expect(
      runSheet(mapped, t, undefined, refs).warnings.filter((w) => w.severity === 'error'),
    ).toEqual([]);
  });

  it('walks a child under a refused parent in no walk at all: the refusal is the report', () => {
    // The child joins its parent's walk, which a parent with no wiring does not run.
    const r = runSheet(parent(), t);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(r.nodes).toBeUndefined();
    expect(r.blocks![0].nodes).toBeUndefined();
  });

  it('keeps a child its block’s nodes connect a device of the parent’s walk', () => {
    const { nodes: _n, levels: _l, ports: _p, ...bare } = child;
    const d = parent(
      { levels: { out: 'V_o' }, params: [vparam('V_o', 0.9)], ports: ['in'] },
      { doc: bare, params: { V_d: 'V_o' }, nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' } },
    );
    expect(validateSheet(d).filter((w) => w.severity === 'error')).toEqual([]);
    const r = runSheet(d, t);
    expect(r.nodes?.state).toMatch(/^checked-/);
    expect(r.nodes?.balance.flatMap((b) => b.branches.map((x) => x.terminal))).toContain('a.d');
    expect(r.nodes!.levels.out.level).toBeCloseTo(0.9, 12);
  });
});

describe('a child result read back from its tree is walked as the settled tree has it', () => {
  // Every probe of a parent search evaluates every block again, and a block whose inputs the probe
  // did not move is read back from what the tree evaluated earlier instead. The result read back
  // is shared by the reports of every probe that read it; each report keeps its own wiring entry,
  // so the walk of the settled tree must come out exactly as if each child had been evaluated
  // there afresh. A document with the solved params fixed where they landed evaluates every child
  // once, with nothing read back, and is the reference.

  /** `table` behind a getter that counts how often its metadata is read: once per evaluation of a
   *  document sized on it, which is how a test sees a child evaluated or read back. */
  const counted = (table: DeviceTable): { table: DeviceTable; reads: () => number } => {
    let n = 0;
    const wrapped: DeviceTable = {
      id: table.id,
      grid: table.grid,
      get meta() {
        n++;
        return table.meta;
      },
    };
    return { table: wrapped, reads: () => n };
  };

  /** The same document with every solved param fixed at the value `res` landed it on. */
  const fixedAt = (doc: SheetDoc, res: SheetResult): SheetDoc => ({
    ...doc,
    params: doc.params.map((p) => {
      if (!p.designConstraint && !p.solveFor) return p;
      const { designConstraint: _c, solveFor: _s, ...rest } = p;
      return { ...rest, value: res.values[p.name] };
    }),
  });

  /** Everything a block report says, the walk's findings included. */
  const reportOf = (r: SheetResult, name: string): string =>
    JSON.stringify(r.blocks!.find((b) => b.name === name));
  /** The findings attributed to one block, in order. */
  const saidOf = (r: SheetResult, name: string): string[] =>
    r.warnings.filter((w) => w.message.startsWith(`block "${name}"`)).map((w) => w.message);

  it('a composed sheet: a child the search never moves is evaluated once and walked as fresh', () => {
    const cs = (gm_id: string): SheetDoc => ({
      title: 'cs',
      polarity: 'n',
      formatVersion: 2,
      params: [param('I', 1e-5), param('g', 10), vparam('V_d', 0.9), vparam('V_g', 0.6)],
      givens: { L: '1e-6', id: 'I', gm_id, vds: 'V_d' },
      nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
      levels: { out: 'V_d', in: 'V_g' },
      equations: [],
      checks: [],
      provides: ['vgs', 'id', 'gm', 'W'],
    });
    const parent: SheetDoc = {
      title: 'parent',
      polarity: 'n',
      formatVersion: 2,
      params: [
        {
          name: 'gx',
          value: 10,
          min: 5,
          max: 20,
          designConstraint: { lhs: 'a__vgs', rhs: 'Spec' },
        },
        param('Spec', 0.6),
      ],
      blocks: [
        { name: 'a', doc: cs('g'), params: { g: 'gx' }, ports: {} },
        { name: 'b', doc: cs('12'), device: 'still', ports: {} },
      ],
      equations: [],
      checks: [],
    };
    expect(validateSheet(parent).filter((w) => w.severity === 'error')).toEqual([]);
    const top = counted(t);
    const still = counted(t);
    const r = evaluateSheet(parent, top.table, (id) => (id === 'still' ? still.table : undefined));
    expect(r.solve).toEqual({ kind: 'settled' });
    // The parent probed many times. No probe moves the inputs of `b`, so its table is read as often
    // as where the same values are typed and nothing is searched, and one time more: before a search,
    // the circuit is calculated once to find each transistor that is beyond its table already.
    const once = counted(t);
    const ref = evaluateSheet(fixedAt(parent, r), t, (id) =>
      id === 'still' ? once.table : undefined,
    );
    expect(top.reads()).toBeGreaterThan(5);
    expect(still.reads()).toBe(once.reads() + 1);
    // `b` is biased off its own gate level, so the walk its wiring joins — the parent's — has a
    // finding against it: said once, on the settled tree, however many probes read the result back.
    expect(r.nodes?.state).toBe('checked-with-findings');
    expect(wiring(r)).toHaveLength(1);
    expect(wiring(r)[0].message).toMatch(
      /^The wiring does not close, .* The gate-source voltage of transistor b puts node /,
    );
    for (const name of ['a', 'b']) {
      expect(reportOf(r, name)).toBe(reportOf(ref, name));
      expect(saidOf(r, name)).toEqual(saidOf(ref, name));
    }
    expect(JSON.stringify(r.nodes)).toBe(JSON.stringify(ref.nodes));
  });

  it('the flattened two-stage sheets: every block, the referenced load included, as fresh', () => {
    for (const path of [
      'multistage/two-stage-miller-ota.json',
      'multistage/two-stage-cascode-comp-ota.json',
    ]) {
      const doc = resolvedSheet(librarySheet(path), REFS).doc;
      // The output load is composed by reference through its port map, with no nodes of its
      // block: its wiring joins the parent's walk (it is flattened), and its inputs do not move
      // with the solved tail.
      const ld2 = doc.blocks!.find((b) => b.name === 'ld2')!;
      expect(ld2.nodes).toBeUndefined();
      // The bias leg reads nothing the search moves; it is bound to a counted copy of the table.
      const bound: SheetDoc = {
        ...doc,
        blocks: doc.blocks!.map((b) => (b.name === 'bias' ? { ...b, device: 'bias' } : b)),
      };
      const top = counted(libraryTable);
      const bias = counted(libraryTable);
      const r = evaluateSheet(bound, top.table, (id) => (id === 'bias' ? bias.table : undefined));
      expect(r.solve).toEqual({ kind: 'settled' });
      expect(top.reads()).toBeGreaterThan(20);
      const once = counted(libraryTable);
      const ref = evaluateSheet(fixedAt(bound, r), libraryTable, (id) =>
        id === 'bias' ? once.table : undefined,
      );
      // One time more than with no search, for the calculation before it.
      expect(bias.reads()).toBe(once.reads() + 1);
      expect(r.blocks!.find((b) => b.name === 'ld2')!.wiringValues).toBeDefined();
      for (const b of bound.blocks!) {
        expect([path, b.name, reportOf(r, b.name)]).toEqual([path, b.name, reportOf(ref, b.name)]);
        expect(saidOf(r, b.name)).toEqual(saidOf(ref, b.name));
      }
      expect(JSON.stringify(r.nodes)).toBe(JSON.stringify(ref.nodes));
    }
  });
});

describe('a selector on a sheet that is not a circuit', () => {
  it('takes its value from the table: p_sign reads +1 on an N-style table', () => {
    const at = (v: number, table = t) =>
      runSheet(
        notACircuit({
          title: 'one device in no circuit',
          polarity: 'p',
          params: [param('p_sign', v, { unit: '1', convention: 'axis-sign' })],
          givens: { L: '0.5e-6', id: '10e-6', gm_id: '12', vds: 'p_sign*0.6' },
          equations: [],
          checks: [],
        }),
        table,
      );
    const selectorErrors = (r: SheetResult) =>
      r.warnings.filter(
        (w) => w.severity === 'error' && w.message.includes('"p_sign" is an axis-sign selector'),
      );
    expect(selectorErrors(at(1))).toEqual([]);
    // Typed -1, it still reads +1 from the table, and the result says so.
    const flipped = at(-1);
    expect(selectorErrors(flipped)).toEqual([]);
    expect(flipped.values.p_sign).toBe(1);
    expect(flipped.selectors).toMatchObject([
      { name: 'p_sign', from: 'table', value: 1, declared: -1 },
    ]);
    // On a table that records no direction the typed value stands, and is held to the table.
    const unread = at(1, twoWayVgs(t));
    expect(selectorErrors(unread)).toHaveLength(1);
    expect(unread.verdict?.verdict).toBe('undetermined');
  });
});

describe("both seams count the netlist's structural findings in the wiring verdict", () => {
  it('gives runSheet and a condition run the same state for a node only gates touch', () => {
    // Each drain's imposed level is the parent's VO, which its given vds reads too: one decision.
    const leafOf = (): SheetDoc =>
      leaf('n', { L: '1e-6', id: 'I', gm_id: '10', vds: 'vd' }, [
        ['I', 1e-5],
        ['vd', 0.9],
      ]);
    const doc: SheetDoc = {
      title: 'two gates on one node',
      polarity: 'n',
      formatVersion: 2,
      params: [vparam('VDD', 1.8), vparam('VO', 0.9)],
      blocks: [
        block('a', leafOf(), { vd: 'VO' }, { d: 'o1', g: 'g', s: 'gnd', b: 'gnd' }),
        // A mirror copy of a, given its gate-source voltage and width: two devices sized each at
        // its own gm/ID would set the shared gate twice.
        block(
          'b',
          leaf('n', { L: '1e-6', vgs: 'vg', W: 'wd', vds: 'vd' }, [
            ['vg', 0.6],
            ['wd', 1e-6],
            ['vd', 0.9],
          ]),
          { vg: 'a__vgs', wd: 'a__W', vd: 'VO' },
          { d: 'o2', g: 'g', s: 'gnd', b: 'gnd' },
        ),
      ],
      levels: { o1: 'VO', o2: 'VO' },
      equations: [],
      checks: [],
    };
    expect(validateSheet(doc).map((w) => w.message)).toEqual([
      expect.stringMatching(/^Only gates connect to node g, so nothing sets its voltage/),
    ]);
    const direct = runSheet(doc, t);
    const tt = { ...t, id: { device: t.id.device, condition: { corner: 'tt', temp: 27 } } };
    const [device] = groupDevices([tt]);
    const [run] = runConditions(doc, device, [{ corner: 'tt', temp: 27 }], () => undefined);
    expect(run.state).toBe('evaluated');
    if (run.state !== 'evaluated') return;
    expect(direct.nodes).toMatchObject({ state: 'checked-with-findings', findings: 1 });
    expect(run.result.nodes).toEqual(direct.nodes);
  });
});

describe('an ideal bias on the node a child that connects itself names through its port map', () => {
  // The cascode wires itself and is connected through its ports; the parent holds the node under
  // its gate, so the gate's wire may be held at the hold expression — the wire the port map names.
  const casc: SheetDoc = {
    title: 'casc',
    polarity: 'n',
    formatVersion: 2,
    params: [param('I', 1e-5), vparam('V_d', 1.2), vparam('V_s', 0.3)],
    givens: { L: '1e-6', id: 'I', gm_id: '10', vds: 'V_d - V_s', vsb: 'V_s' },
    nodes: { d: 'd', g: 'g', s: 's', b: 'gnd' },
    ports: ['d', 'g', 's'],
    equations: [],
    checks: [],
    provides: ['vgs', 'id'],
  };
  const parent = (levels: Record<string, string>): SheetDoc => ({
    title: 'p',
    polarity: 'n',
    formatVersion: 2,
    params: [
      vparam('V_out', 1.2),
      { name: 'V_x', value: 0.3, min: 0.1, max: 0.8, unit: 'V', hold: 'V_x + c__vgs' },
    ],
    blocks: [
      {
        name: 'c',
        doc: casc,
        params: { V_d: 'V_out', V_s: 'V_x' },
        ports: { d: 'out', g: 'vcasc', s: 'x' },
      },
    ],
    levels,
    ports: ['x'],
    equations: [],
    checks: [],
  });

  it('admits the voltage on that node', () => {
    expect(validateSheet(parent({ out: 'V_out', vcasc: 'V_x + c__vgs' }))).toEqual([]);
  });

  it('refuses it elsewhere, naming the gate node the port map gives', () => {
    const errs = validateSheet(parent({ out: 'V_x + c__vgs', vcasc: 'V_out' })).filter(
      (w) => w.severity === 'error',
    );
    expect(errs.map((w) => w.message)).toContain(
      'levels "out": "V_x + c__vgs" is the gate voltage the hold on V_x keeps fixed for "c", so it ' +
        'may hold only that device\'s gate node — "c" has its gate on node vcasc',
    );
  });
});

describe('the corners and the wiring check read one classification', () => {
  // A drain bias the design assumes: the sizing stands, and the claim cannot be made.
  const assumedDrain: SheetDoc = {
    title: 'assumed drain',
    polarity: 'n',
    formatVersion: 2,
    params: [param('I', 1e-5), { name: 'V_d', value: 0.6, unit: 'V', class: 'assumed' }],
    givens: { L: '1e-6', id: 'I', gm_id: '10', vds: 'V_d' },
    nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
    ports: ['in', 'out'],
    equations: [],
    checks: [],
  };
  const tt = { corner: 'tt', temp: 27 };
  const ss = { corner: 'ss', temp: 27 };
  const [device] = groupDevices([
    { ...t, id: { device: t.id.device, condition: tt } },
    { ...t, id: { device: t.id.device, condition: ss } },
  ]);

  it('walks a centre sized under an assumed voltage, which is still undetermined', () => {
    const [sized] = runConditions(assumedDrain, device, [tt], () => undefined);
    expect(sized.state).toBe('evaluated');
    if (sized.state !== 'evaluated') return;
    expect(sized.result.assumptions).toEqual(['V_d']);
    expect(sized.result.nodes?.state).toBe('checked-clean');
    expect(sized.points[0].verdict?.verdict).toBe('undetermined');
    expect(
      sized.points[0].verdict?.failed.map((f) => [
        f.name,
        f.cause.kind,
        (f.cause.data as { why?: string }).why,
      ]),
    ).toEqual([['V_d', 'not-determined', 'assumed-level']]);
  });

  it('reports a condition declined before anything ran as not evaluated, as a declined range end is', () => {
    const [, held] = runConditions(assumedDrain, device, [tt, ss], () => undefined, undefined, tt);
    expect(held.state).toBe('not-evaluated');
    if (held.state !== 'not-evaluated') return;
    expect(held.points[0].verdict?.verdict).toBe(undefined);
    expect(held.nodes).toMatchObject({ state: 'not-evaluated', notes: [NO_ANSWER_NOTE] });
    // Declined before anything was calculated, so there is no verdict to give beside it.
    expect(held.points[0].verdict).toBeUndefined();
  });
});

describe('the range a solved node voltage is searched in is the circuit’s own where the wiring reads one', () => {
  // A follower on a sink: `m` sits between the supply and the node `x`, its gate on the imposed wire
  // `g`; `sink` sits between `x` and ground. `V_x` is solved so that the gate sits at `VG`. The
  // wiring puts `x` between ground (below, through the sink) and the supply (above, through `m`),
  // both held, so its range reads [0, VDD] before anything is solved. With `load`, `m`'s drain is
  // instead the node of a p diode from the supply — a wire a device sets, which moves with the
  // operating point. `tw` sweeps the body bias to the supply, so every end of the wiring's range
  // is read on the table; `t` stops it at 0.9 V.
  const tw = generateDemoDevice({
    vds: { min: 0, max: 1.8, step: 0.05 },
    vsb: { min: 0, max: 1.8, step: 0.05 },
  });
  const follower = (
    range: [number, number],
    o: { VG?: number; load?: boolean; ends?: SheetDoc['operatingRange'] } = {},
  ): SheetDoc => ({
    title: 'a follower on a sink',
    polarity: 'n',
    formatVersion: 2,
    params: [
      vparam('VDD', 1.8),
      vparam('VG', o.VG ?? 1.2),
      param('I', 10e-6, { unit: 'A', class: 'independent' }),
      param('V_x', 0.5, {
        unit: 'V',
        min: range[0],
        max: range[1],
        designConstraint: { lhs: 'V_x + m__vgs', rhs: 'VG' },
      }),
    ],
    equations: [],
    checks: [],
    levels: { vdd: 'VDD', g: 'VG' },
    ports: ['b'],
    blocks: [
      ...(o.load
        ? [
            block(
              'ld',
              leaf('p', { L: '0.5e-6', id: 'Id', gm_id: '10', diode: true }, [['Id', 1e-5]]),
              { Id: 'I' },
              { d: 'y', g: 'y', s: 'vdd', b: 'vdd' },
            ),
          ]
        : []),
      block(
        'm',
        leaf('n', { L: '0.5e-6', id: 'Id', gm_id: '10', vds: 'vd', vsb: 'vs' }, [
          ['Id', 1e-5],
          ['vd', 1],
          ['vs', 0.5],
        ]),
        { Id: 'I', vd: o.load ? 'VDD - abs(ld__vgs) - V_x' : 'VDD - V_x', vs: 'V_x' },
        { d: o.load ? 'y' : 'vdd', g: 'g', s: 'x', b: 'gnd' },
      ),
      block(
        'sink',
        // These tests are about where the node is found, which may be too low for the sink to stay
        // in saturation.
        leaf('n', { L: '0.5e-6', id: 'Id', gm_id: '10', vds: 'vd', region: 'none' }, [
          ['Id', 1e-5],
          ['vd', 0.5],
        ]),
        { Id: 'I', vd: 'V_x' },
        { d: 'x', g: 'b', s: 'gnd', b: 'gnd' },
      ),
    ],
    ...(o.ends ? { operatingRange: o.ends } : {}),
  });
  const notes = (r: { warnings: SheetResult['warnings'] }, loc = 'V_x'): string[] =>
    r.warnings.filter((w) => w.rule === 'sheet-range' && w.location === loc).map((w) => w.message);
  const errors = (r: SheetResult): string[] =>
    r.warnings.filter((w) => w.severity === 'error').map((w) => w.message);
  const W = '[0\u00a0V, 1.8\u00a0V] between node gnd below and node vdd above';

  it('searches the author’s range first, then the rest of the wiring’s, and says so', () => {
    // The node lands where the gate sits at VG: V_x + vgs(gm/ID 10) + BODY_FACTOR·V_x = 1.2 on
    // the demo model, near 0.49 V — inside the author's range, so that search finds it.
    const r = runSheet(follower([0.1, 0.8]), tw);
    expect(r.verdict?.verdict).toBe('feasible');
    expect(r.values.V_x).toBeGreaterThan(0.1);
    expect(r.ranges).toEqual([
      {
        param: 'V_x',
        range: [0, 1.8],
        from: 'wiring',
        author: [0.1, 0.8],
        wires: ['x'],
        wiring: { range: [0, 1.8], below: 'gnd', above: 'vdd' },
        note: expect.any(String),
      },
    ]);
    expect(notes(r)).toEqual([
      'solved param "V_x" is searched in the author\'s range [0.1\u00a0V, 0.8\u00a0V], then — where that ' +
        `holds no root the circuit allows — in the range node x can take, ${W}`,
    ]);
    // Where the author's range holds the root, the answer is the one it alone gives, to the last
    // digit: the same document with no wiring lands in the same place.
    const bare = evaluateSheet(
      {
        ...follower([0.1, 0.8]),
        nodes: 'none',
        levels: undefined,
        ports: undefined,
        blocks: follower([0.1, 0.8]).blocks!.map(({ nodes: _n, ...b }) => b),
      },
      tw,
    );
    expect(bare.ranges?.[0].from).toBe('author');
    expect(r.values.V_x).toBe(bare.values.V_x);
  });

  it('uses a root the wiring’s range holds and the author’s does not, and says where it landed', () => {
    // At VG = 0.67 V the node sits near 0.05 V, below the author's 0.1 V. The author's range picks
    // which root is meant; it does not bound the answer.
    const r = runSheet(follower([0.1, 0.8], { VG: 0.67 }), tw);
    const free = runSheet(follower([0, 0.8], { VG: 0.67 }), tw);
    expect(r.verdict?.verdict).toBe('feasible');
    expect(r.values.V_x).toBeLessThan(0.1);
    expect(Math.abs(r.values.V_x - free.values.V_x)).toBeLessThan(1e-5);
    expect(r.ranges?.[0].outside).toBe(r.values.V_x);
    expect(notes(r)[0]).toMatch(
      /— it landed at \d+(\.\d+)?\u00a0mV, outside the author's range \[0\.1\u00a0V, 0\.8\u00a0V\]: min\/max pick which root is meant where there are several, and do not bound the answer$/,
    );
    // The same at a checked point: the range end lowers the gate, and the node follows it down.
    const held = runSheet(
      follower([0.1, 0.8], { ends: [{ name: 'lo', set: { VG: '0.67' } }] }),
      tw,
    );
    expect(held.rangeEnds?.[0].verdict?.verdict).toBe('compliant');
    expect(held.rangeEnds?.[0].solved.V_x).toBeLessThan(0.1);
    expect(held.rangeEnds?.[0].ranges?.[0].outside).toBe(held.rangeEnds?.[0].solved.V_x);
  });

  it('searches an author’s range wider than the wiring’s as written, and drops a root the circuit rules out', () => {
    const r = runSheet(follower([-0.5, 2.5]), tw);
    expect(r.verdict?.verdict).toBe('feasible');
    expect(r.ranges?.[0]).toMatchObject({ range: [0, 1.8], from: 'wiring', author: [-0.5, 2.5] });
    expect(notes(r)).toEqual([
      'solved param "V_x" is searched in the author\'s range [−0.5\u00a0V, 2.5\u00a0V], then — where that ' +
        `holds no root the circuit allows — in the range node x can take, ${W}`,
    ]);
    // At VG = 0.4 V the author's range holds a root below ground, where the wiring cannot put the
    // node: it is dropped, the wiring's range is searched, and it holds no crossing — not proved
    // to hold no solution, so the design is undetermined.
    const below = runSheet(follower([-0.5, 2.5], { VG: 0.4 }), tw);
    expect(below.solve).toMatchObject({ kind: 'no-solution', range: [0, 1.8], endsRead: true });
    expect(below.verdict?.verdict).toBe('undetermined');
  });

  it('refuses a root that a search in a block finds beyond the nodes around it', () => {
    // A block searches the author's range alone. This relation puts the node at 2 V, above its supply.
    const child = follower([0, 2.5]);
    child.params = child.params.map((p) =>
      p.name === 'V_x' ? { ...p, designConstraint: { lhs: 'V_x*V_x', rhs: '4' } } : p,
    );
    const inside = runSheet(
      {
        title: 'a parent',
        formatVersion: 2,
        params: [],
        equations: [],
        checks: [],
        blocks: [{ name: 'f', doc: child, params: {}, ports: { b: null } }],
      },
      tw,
    );
    expect(inside.items?.find((i) => i.name === 'V_x')).toMatchObject({
      path: ['f'],
      status: 'failed',
      cause: { kind: 'not-determined', data: { why: 'beyond-wires', beyond: { wires: [0, 1.8] } } },
    });
    expect(inside.blocks?.[0].solved ?? {}).not.toHaveProperty('V_x');
    expect(inside.verdict?.verdict).toBe('undetermined');
  });

  it('refuses an author’s range wholly outside the wiring’s, and searches one touching it', () => {
    const r = runSheet(follower([2, 2.5]), tw);
    const message =
      'solved param "V_x": its range [2\u00a0V, 2.5\u00a0V] lies outside the range node x can take, ' +
      '[0\u00a0V, 1.8\u00a0V] between node gnd below and node vdd above — the circuit cannot put the node ' +
      "at any voltage that range allows. Move min/max inside the wiring's range";
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(r.solve).toEqual({ kind: 'not-settled', unknowns: ['V_x'], why: 'malformed', message });
    // The blocks whose overrides read V_x are not evaluated, and say so as following from it.
    expect(errors(r)[0]).toBe(message);
    expect(r.warnings.filter((w) => w.severity === 'error' && w.cause === undefined)).toHaveLength(
      1,
    );
    expect(r.withheld?.V_x).toBe('V_x');
    expect(notes(r)).toEqual([]);
    expect(whyUnmeasured(r)).toBe(message);
    // Touching it at one point leaves nothing of the author's range to search first: the search
    // runs over the wiring's range, and the landing is noted as outside the author's.
    const touching = runSheet(follower([1.8, 2.5]), tw);
    expect(touching.verdict?.verdict).toBe('feasible');
    expect(touching.ranges?.[0].outside).toBe(touching.values.V_x);
  });

  it('keeps the author’s range, and reads no solution as undetermined, where no range is read', () => {
    const r = runSheet(follower([0.6, 0.8], { load: true }), tw);
    const why =
      'the node above it, y (through "m"), is set by a device and moves with the operating ' +
      'point, so the walk places it only once the design is solved';
    expect(r.ranges?.[0]).toMatchObject({ range: [0.6, 0.8], from: 'author', wires: ['x'], why });
    expect(notes(r)).toEqual([
      `solved param "V_x" is searched in the author's range [0.6\u00a0V, 0.8\u00a0V]: no range is read from ` +
        `the wiring for node x — ${why}`,
    ]);
    expect(r.solve).toMatchObject({ kind: 'no-solution', from: 'author', because: 'no-crossing' });
    expect(errors(r)[0]).toMatch(
      /^No value of V_x from 0\.6\u00a0V to 0\.8\u00a0V makes .* Widen the search range of V_x\.$/,
    );
    expect(r.verdict?.verdict).toBe('undetermined');
  });

  it('reads no crossing anywhere in the wiring’s range, both ends read, as not proved: undetermined', () => {
    // At VG = 0.4 V the gate would need the node below ground; the wiring puts it at or above.
    const r = runSheet(follower([-0.5, 0.8], { VG: 0.4 }), tw);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(r.solve).toMatchObject({
      kind: 'no-solution',
      range: [0, 1.8],
      from: 'wiring',
      because: 'no-crossing',
      endsRead: true,
    });
    const [message] = errors(r);
    expect(message).toMatch(/^No value of V_x makes the left side equal to the right side\./);
    expect(message).toContain(
      'The search range on the sheet, from −0.5\u00a0V to 0.8\u00a0V, holds no solution. The engine ' +
        'then searched the physical range. The engine searched from 0\u00a0V to 1.8\u00a0V, the whole ' +
        'range node x can take.',
    );
    expect(message).toContain('This is not a proof.');
    // Finding no crossing is not shown to be no solution, so the verdict is undetermined.
    expect(whyUnmeasured(r)).toBe(message);
    // The condition runs read the same centre: undetermined, not infeasible.
    const tt = { corner: 'tt', temp: 27 };
    const [device] = groupDevices([{ ...tw, id: { device: tw.id.device, condition: tt } }]);
    const runs = runConditions(follower([-0.5, 0.8], { VG: 0.4 }), device, [tt], () => undefined);
    expect(runs[0].points[0]).toEqual({ verdict: runs[0].result?.designPoint });
    expect(runs[0].result?.verdict?.verdict).toBe('undetermined');
    expect(aggregateConditionRuns(runs).verdict?.verdict).toBe('undetermined');
    // And at a checked point: the range end lowers the gate as far.
    const held = runSheet(
      follower([0.1, 0.8], { ends: [{ name: 'low', set: { VG: '0.4' } }] }),
      tw,
    );
    expect(held.designPoint?.verdict).toBe('compliant');
    expect(held.rangeEnds?.[0].verdict?.verdict).toBe('no-operating-point');
    // Only these sizes were checked, so the sheet is non-compliant and never infeasible.
    expect(held.verdict).toMatchObject({
      verdict: 'non-compliant',
      decidedBy: [{ rangeEnd: 'low' }],
      failed: [{ kind: 'search', name: 'V_x', end: 'low', cause: { kind: 'no-solution' } }],
    });
    // Held, the follower is sized from its width and its current, and its table shows the gate
    // voltage rising with the node through both its drain and its body: proved, no operating point.
    expect(sizedVerdictOf(held.rangeEnds?.[0].items ?? []).verdict).toBe('no-operating-point');
    expect(held.rangeEnds?.[0].error).toContain(
      'It is above zero at both ends, so no solution exists.',
    );
  });

  it('names the last of two failed searches as the solve outcome, whichever failed first', () => {
    // V_x finds no crossing over the wiring's range, both ends read; Z, which reads nothing of
    // V_x, finds none in its author's range. Neither is shown to have no solution, so the point
    // has no answer and the verdict is undetermined, in either order; the outcome is the last.
    const base = follower([-0.5, 0.8], { VG: 0.4 });
    const z = param('Z', 0.5, { min: 0, max: 1, designConstraint: { lhs: 'Z*Z', rhs: '-1' } });
    for (const [params, last, from] of [
      [[...base.params, z], 'Z', 'author'],
      [[z, ...base.params], 'V_x', 'wiring'],
    ] as const) {
      const r = runSheet({ ...base, params: [...params] }, tw);
      expect(r.solve).toMatchObject({ kind: 'no-solution', unknown: last, from, endsRead: true });
      const failed = (r.items ?? []).filter(
        (i) => i.kind === 'search' && i.path.length === 0 && i.status === 'failed',
      );
      expect(failed.map((i) => [i.name, i.status === 'failed' ? i.cause.kind : '']).sort()).toEqual(
        [
          ['V_x', 'no-crossing'],
          ['Z', 'none-in-range'],
        ],
      );
      expect(r.verdict?.verdict).toBe('undetermined');
    }
  });

  it('is undetermined where an end of that search reads a device beyond its table', () => {
    // On `t` the body bias stops at 0.9 V, so at the top of the wiring's range `m` is asked
    // beyond the table: it is not sized there, the search steps in, and finding no crossing in
    // what is left says nothing about the stretch it could not read.
    const r = runSheet(follower([-0.5, 0.8], { VG: 0.4 }), t);
    expect(r.solve).toMatchObject({ kind: 'no-solution', from: 'wiring', endsRead: false });
    expect(errors(r)[0]).toContain(
      'The range node x can take is from 0\u00a0V to 1.8\u00a0V. Above 0.9\u00a0V, transistor m is outside ' +
        'its table.',
    );
    expect(r.verdict?.verdict).toBe('undetermined');
    // The other end too: a table whose drain sweep stops at 1.2 V has no `m` at V_x = 0.
    const short = generateDemoDevice({
      vds: { min: 0, max: 1.2, step: 0.05 },
      vsb: { min: 0, max: 1.8, step: 0.05 },
    });
    const lo = runSheet(follower([-0.5, 0.8], { VG: 0.4 }), short);
    expect(lo.solve).toMatchObject({ kind: 'no-solution', endsRead: false });
    expect(lo.verdict?.verdict).toBe('undetermined');
  });

  it('keeps a root it finds on the table, though an end of the range is beyond it', () => {
    // The same follower with its gate at 1.2 V: the top of the wiring's range still asks `m` for a
    // body bias past the table's 0.9 V, and the root, near V_x = 0.5 V, lies on the table. The
    // search steps in from that end and lands on the root, which is a valid answer.
    const r = runSheet(follower([-0.5, 0.8], { VG: 1.2 }), t);
    expect(r.solve).toEqual({ kind: 'settled' });
    expect(outsideIn(r)).toEqual([]);
    expect(r.verdict?.verdict).toBe('feasible');
    expect(r.values.V_x + r.values.m__vgs).toBeCloseTo(1.2, 5);
  });

  it('is undetermined where the search stepped past a stretch a block’s own solve fails in', () => {
    // `V_x` reads a block whose own solve finds `k = 2·vin` only up to k = kmax: above
    // V_x = kmax/2 the block publishes nothing, the relation does not evaluate, and the search
    // steps in. What lies past that step is unread, so no crossing short of it is no finding.
    const doc = (kmax: number): SheetDoc => {
      const d = follower([-0.5, 0.8], { VG: 0.05 });
      return {
        ...d,
        params: d.params.map((p) =>
          p.name === 'V_x'
            ? { ...p, designConstraint: { lhs: 'V_x + m__vgs - c__k', rhs: 'VG' } }
            : p,
        ),
        blocks: [
          block(
            'c',
            {
              title: 'a block with its own solve',
              polarity: 'n',
              params: [
                param('vin', 0.3),
                param('k', 0.2, {
                  min: 0,
                  max: kmax,
                  designConstraint: { lhs: 'k', rhs: '2*vin' },
                }),
              ],
              equations: [],
              checks: [],
              provides: ['k'],
            },
            { vin: 'V_x' },
          ),
          ...(d.blocks ?? []),
        ],
      };
    };
    const cut = runSheet(doc(0.5), tw);
    expect(cut.solve).toMatchObject({ kind: 'no-solution', from: 'wiring', endsRead: false });
    expect(cut.verdict?.verdict).toBe('undetermined');
    // With the block's range wide enough the root is there to find.
    const whole = runSheet(doc(2), tw);
    expect(whole.verdict?.verdict).toBe('feasible');
    expect(whole.values.V_x).toBeGreaterThan(0.25);
  });

  it('bounds a node under a gate only by what holds it there, never by where a moving neighbour sat', () => {
    // Two stacked followers: `u` is the source of `top`, `l` the source of `m`, both solved. The
    // range end lowers both gates, and both nodes fall far below where the design point put them;
    // each is bounded by where the other can land — its own range — and finds its root. That low,
    // the devices leave saturation, which this test allows.
    const nl = (vsb: boolean) =>
      leaf(
        'n',
        {
          L: '0.5e-6',
          id: 'Id',
          gm_id: '10',
          vds: 'vd',
          region: 'none',
          ...(vsb ? { vsb: 'vs' } : {}),
        },
        [
          ['Id', 1e-5],
          ['vd', 0.5],
          ['vs', 0.2],
        ],
      );
    const stacked: SheetDoc = {
      title: 'two stacked followers',
      polarity: 'n',
      formatVersion: 2,
      params: [
        vparam('VDD', 1.8),
        vparam('VG', 1.2),
        vparam('VG2', 1.5),
        param('I', 10e-6, { unit: 'A', class: 'independent' }),
        param('V_u', 0.9, {
          unit: 'V',
          min: 0,
          max: 1.8,
          designConstraint: { lhs: 'V_u + top__vgs', rhs: 'VG2' },
        }),
        param('V_l', 0.4, {
          unit: 'V',
          min: 0,
          max: 1.8,
          designConstraint: { lhs: 'V_l + m__vgs', rhs: 'VG' },
        }),
      ],
      equations: [],
      checks: [],
      levels: { vdd: 'VDD', g: 'VG', g2: 'VG2' },
      ports: ['b'],
      blocks: [
        block(
          'top',
          nl(false),
          { Id: 'I', vd: 'VDD - V_u' },
          { d: 'vdd', g: 'g2', s: 'u', b: 'u' },
        ),
        block('m', nl(false), { Id: 'I', vd: 'V_u - V_l' }, { d: 'u', g: 'g', s: 'l', b: 'l' }),
        block('sink', nl(false), { Id: 'I', vd: 'V_l' }, { d: 'l', g: 'b', s: 'gnd', b: 'gnd' }),
      ],
      operatingRange: [{ name: 'low', set: { VG: '0.75', VG2: '0.9' } }],
    };
    const r = runSheet(stacked, tw);
    expect(r.values.V_l).toBeGreaterThan(0.5);
    const [low] = r.rangeEnds!;
    expect(low.verdict?.verdict).toBe('compliant');
    expect(low.solved.V_l).toBeLessThan(0.2);
    expect(low.ranges?.find((x) => x.param === 'V_u')?.wiring).toEqual({
      range: [0, 1.8],
      below: 'l',
      above: 'vdd',
    });
    // A supply range end moves a diode's node with it: a wire a device sets bounds nothing at a
    // checked point, so the node is searched in its author's range and lands where the supply puts it.
    const supply = runSheet(
      follower([0.1, 1.7], { load: true, ends: [{ name: 'hi', set: { VDD: '2.2', VG: '2.1' } }] }),
      tw,
    );
    // The diode's node sat near 1.19 V at the design point; at the higher supply the node under
    // it lands above that.
    expect(supply.nodes?.levels.y.level).toBeLessThan(1.2);
    expect(supply.rangeEnds?.[0].verdict?.verdict).toBe('compliant');
    expect(supply.rangeEnds?.[0].solved.V_x).toBeGreaterThan(1.2);
    expect(supply.rangeEnds?.[0].ranges?.[0].from).toBe('author');
  });

  it('bounds a node by a gate held at its hold’s value in a corner check', () => {
    // `c` cascodes `m`: its source `a` is a node under a gate (`V_a`, held at `V_a + c__vgs`), its
    // gate wire `vbn` held at that hold. The diode `bd` hangs from `vbn` down to `w`, solved so the
    // diode's gate sits at vbn. At the design point `vbn` reads a device's quantity and places
    // nothing; in a corner check it is held at the hold's value, which bounds `w` above.
    const nleaf = (g: SheetGivens, ps: [string, number][]) => leaf('n', g, ps);
    const doc: SheetDoc = {
      title: 'a node under a diode from an ideal bias',
      polarity: 'n',
      formatVersion: 2,
      params: [
        vparam('VDD', 1.8),
        param('I', 10e-6, { unit: 'A', class: 'independent' }),
        param('V_a', 0.5, { unit: 'V', min: 0.1, max: 1.0, hold: 'V_a + c__vgs' }),
        param('V_w', 0.3, {
          unit: 'V',
          min: 0.05,
          max: 1.0,
          designConstraint: { lhs: 'V_w + bd__vgs', rhs: 'V_a + c__vgs' },
        }),
      ],
      equations: [],
      checks: [],
      levels: { vdd: 'VDD', vbn: 'V_a + c__vgs' },
      ports: ['in', 'b'],
      blocks: [
        block(
          'c',
          nleaf({ L: '0.5e-6', id: 'Id', gm_id: '10', vds: 'vd', vsb: 'vs' }, [
            ['Id', 1e-5],
            ['vd', 1],
            ['vs', 0.5],
          ]),
          { Id: 'I', vd: 'VDD - V_a', vs: 'V_a' },
          { d: 'vdd', g: 'vbn', s: 'a', b: 'gnd' },
        ),
        block(
          'm',
          nleaf({ L: '0.5e-6', id: 'Id', gm_id: '10', vds: 'vd' }, [
            ['Id', 1e-5],
            ['vd', 0.5],
          ]),
          { Id: 'I', vd: 'V_a' },
          { d: 'a', g: 'in', s: 'gnd', b: 'gnd' },
        ),
        block(
          'bd',
          nleaf({ L: '0.5e-6', id: 'Id', gm_id: '10', diode: true, vsb: 'vs' }, [
            ['Id', 1e-5],
            ['vs', 0.3],
          ]),
          { Id: 'I', vs: 'V_w' },
          { d: 'vbn', g: 'vbn', s: 'w', b: 'gnd' },
        ),
        block(
          'sink',
          nleaf({ L: '0.5e-6', id: 'Id', gm_id: '10', vds: 'vd' }, [
            ['Id', 1e-5],
            ['vd', 0.3],
          ]),
          { Id: 'I', vd: 'V_w' },
          { d: 'w', g: 'b', s: 'gnd', b: 'gnd' },
        ),
      ],
      operatingRange: [{ name: 'same', set: { VDD: '1.8' } }],
    };
    const r = runSheet(doc, tw);
    expect(r.ranges?.find((x) => x.param === 'V_w')?.from).toBe('author');
    const end = r.rangeEnds![0];
    const vw = end.ranges?.find((x) => x.param === 'V_w');
    expect(vw?.wiring).toEqual({ range: [0, r.holdValues!.V_a], below: 'gnd', above: 'vbn' });
  });
});

describe('wiring changes no number', () => {
  /** Expects the same result, each number within 1e-9 of its value. */
  const same = (got: unknown, want: unknown, at: string): void => {
    if (typeof got === 'number' && typeof want === 'number' && Number.isFinite(want))
      expect(Math.abs(got - want), at).toBeLessThanOrEqual(1e-9 * Math.max(Math.abs(want), 1e-6));
    else if (got && want && typeof got === 'object' && typeof want === 'object') {
      expect(Object.keys(got), at).toEqual(Object.keys(want));
      for (const [k, v] of Object.entries(got))
        same(v, (want as Record<string, unknown>)[k], `${at} ${k}`);
    } else expect(got, at).toEqual(want);
  };

  // A transistor of a wired sheet reads the voltages between its nodes and the balance of its currents,
  // and one of a sheet with no netlist reads what its line states. Where a search makes the two agree,
  // they differ by what its tolerance leaves, so the searches run to a tolerance below the comparison.
  it('gives every library sheet the same values and checks with its netlist as without it', () => {
    const settings = { ...DEFAULT_SETTINGS, solveTolRel: 1e-11, solveSweeps: 20 };
    for (const { file, doc } of loadLibrary()) {
      const run = (d: SheetDoc) =>
        runSheet(d, libraryTable, () => libraryTable, REFS, { settings });
      const wired = run(doc);
      const bare = run(unwired(doc));
      same(wired.values, bare.values, file);
      same(wired.checks, bare.checks, file);
    }
  });
});

describe('every checked point of the library searches a range holding the root its author’s range finds', () => {
  // The same document with its wiring taken away searches every solved param in its author's
  // range alone, as the engine did before the wiring gave it a range. Wherever that search lands
  // at a checked point, the range the wired document searches there must hold the landing: a bound
  // the wire can cross would be the wiring claiming the circuit cannot go where it does go.
  const tt = { corner: 'tt', temp: 27 };
  const ss = { corner: 'ss', temp: -40 };
  const [device] = groupDevices([
    { ...libraryTable, id: { device: libraryTable.id.device, condition: tt } },
    {
      ...libraryTable,
      id: { device: libraryTable.id.device, condition: ss },
      grid: {
        ...libraryTable.grid,
        quantities: new Map(
          [...libraryTable.grid.quantities].map(([k, col]) => [
            k,
            k === 'id' || k === 'gm' ? Float64Array.from(col, (v) => v * 0.8) : col,
          ]),
        ),
      },
    },
  ]);
  it('at every range end and at another condition', () => {
    const outside: string[] = [];
    let compared = 0;
    for (const { file, doc: raw } of loadLibrary()) {
      if (!raw.params.some((p) => p.designConstraint || p.solveFor || p.hold)) continue;
      const doc = resolvedSheet(raw, REFS).doc;
      const compare = (
        where: string,
        ranges: readonly { param: string; from: string; range: [number, number] }[] | undefined,
        landed: Record<string, number> | undefined,
      ): void => {
        for (const r of ranges ?? []) {
          const x = landed?.[r.param];
          if (r.from !== 'wiring' || x === undefined || !Number.isFinite(x)) continue;
          compared++;
          if (x < r.range[0] - 1e-9 || x > r.range[1] + 1e-9)
            outside.push(`${file} ${where} ${r.param}: ${x} outside [${r.range}]`);
        }
      };
      const wired = runSheet(doc, libraryTable, undefined, REFS);
      const bare = evaluateSheet(unwired(doc), libraryTable, undefined);
      wired.rangeEnds?.forEach((e, i) =>
        compare(`end ${e.name}`, e.ranges, bare.rangeEnds?.[i]?.solved),
      );
      const [, w2] = runConditions(doc, device, [tt, ss], () => device, REFS, tt);
      const [, b2] = runConditions(unwired(doc), device, [tt, ss], () => device, REFS, tt);
      if (w2?.result && b2?.result) {
        const solvedOf = (res: SheetResult): Record<string, number> =>
          Object.fromEntries(
            (res.ranges ?? []).map((x) => [x.param, res.values[x.param]] as [string, number]),
          );
        compare(
          'ss@-40',
          w2.result.ranges,
          whyUnmeasured(b2.result) ? undefined : solvedOf(b2.result),
        );
        w2.result.rangeEnds?.forEach((e, i) =>
          compare(`ss@-40 end ${e.name}`, e.ranges, b2.result?.rangeEnds?.[i]?.solved),
        );
      }
    }
    expect(outside).toEqual([]);
    // Not vacuous: the library does have checked points whose range the wiring gives.
    expect(compared).toBeGreaterThan(20);
  });
});
