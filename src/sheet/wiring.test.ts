// The DC wiring check across a hierarchy, and the currents it balances: port maps that join a
// child's wiring to its parent's, elements, imposed wires, the body's direction on a signed table,
// the format a document is refused in, and the loader's round trip. Expected numbers are worked by
// hand beside each test, or are relations between quantities the sizing reports.

import { describe, it, expect } from 'vitest';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import { makeGrid, numbersOf } from '../grid';
import { lookup } from '../lookup';
import { describe as describeItem } from './describe';
import { type LinedSheet } from './lines';
import type { FileElement, FileSheet, FileTransistor } from './file';
import { ota, settings, sizesOf, wired } from './file/circuits.fixtures';
import { linesOfFile, m1Of } from './file/file.fixtures';
import { chain } from './followers.fixtures';
import { relErr, sheet as librarySheet } from './library.fixtures';
import { NO_ANSWER_NOTE, evaluateSheet, withParams } from './index';
import { runTrial as runSheet } from './trial.fixtures';
import type { DeviceTable } from '../types';
import type { SheetResult } from './types';

const t = generateDemoDevice({
  vds: { min: 0, max: 1.8, step: 0.05 },
  vsb: { min: 0, max: 0.9, step: 0.05 },
});

const wiring = (r: { warnings: { rule: string; severity: string; message: string }[] }) =>
  r.warnings.filter((w) => w.rule === 'sheet-nodes');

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
    const from = numbersOf(col);
    const out = new Float64Array(from.length);
    for (let flat = 0; flat < from.length; flat++) {
      const i = Math.floor(flat / stride) % n;
      out[flat] = from[flat + (n - 1 - 2 * i) * stride];
    }
    quantities.set(k, out);
  }
  return { ...dev, grid: makeGrid(axes, quantities) };
}

describe("the voltages of a p-channel transistor on the direction of its table's axes", () => {
  /** A p cascode with its source on node b, 0.4 V below its body, and its drain on out. */
  const cascode = linesOfFile({
    formatVersion: 3,
    title: 'p cascode',
    ports: ['vdd', 'b', 'out', 'g'],
    imposed: { vdd: 1.8, b: 1.4, out: 0.9, g: 'find' },
    transistors: [{ ...wired('M1', 'p', 'out g b vdd'), L: 5e-7, id: 1e-5, gm_id: 10 }],
  });

  it('follow from its nodes the same on an N-style table, a signed one, and one with a signed body axis', () => {
    const signed = signedMirrorDemo(t);
    expect(Math.min(...signed.grid.axes.find((a) => a.name === 'vsb')!.values)).toBe(0);
    const [plain, ...others] = [t, signed, negateAxis(signed, 'vsb')].map((on) => {
      const r = runSheet(cascode, on);
      expect(r.nodes!.state).toBe('checked-clean');
      return { gate: r.nodes!.levels.g.level, W: m1Of(r).sizing!.W, vgs: m1Of(r).sizing!.vgs };
    });
    // The gate is one V_GS below the source at 1.4 V.
    expect(plain.gate).toBeCloseTo(1.4 - plain.vgs, 12);
    for (const at of others) {
      expect(at.gate).toBeCloseTo(plain.gate, 12);
      expect(relErr(at.W, plain.W)).toBeLessThan(1e-12);
      expect(at.vgs).toBeCloseTo(-plain.vgs, 12);
    }
  });
});

describe('the nodes of a block, joined to the nodes of the sheet around it', () => {
  /** An n-channel current sink from its port o to ground. */
  const sink: FileSheet = {
    formatVersion: 3,
    title: 'a current sink',
    params: [{ name: 'I', owner: 'spec', value: 1e-5, unit: 'A' }],
    ports: ['o', 'bias'],
    transistors: [{ ...wired('M1', 'n', 'o bias gnd gnd'), L: 1e-6, id: 'I', gm_id: 10 }],
    provides: ['M1.id'],
  };
  /** An n-channel transistor and the sink take the current of a p-channel transistor on `out`. */
  const around = (ports: Record<string, string | null>): FileSheet => ({
    formatVersion: 3,
    title: 'a sheet around the sink',
    ports: ['vdd', 'ga', 'gp', 'gk'],
    imposed: { vdd: 1.8, out: 0.9, ga: 'find', gp: 'find', gk: 'find' },
    transistors: [
      { ...wired('Ma', 'n', 'out ga gnd gnd'), L: 1e-6, id: 1e-5, gm_id: 10 },
      { ...wired('Mp', 'p', 'out gp vdd vdd'), L: 1e-6, gm_id: 10, id: 'Ma.id + k.M1.id' },
    ],
    blocks: [{ name: 'k', ref: 'sink', ports, params: { I: 1e-5 } }],
    sheets: [{ name: 'sink', sheet: sink }],
  });

  it('balance the currents of a node through a port, also with the transistor of the block', () => {
    const r = runSheet(linesOfFile(around({ o: 'out', bias: 'gk' })), t);
    const out = r.nodes!.balance.find((b) => b.wire === 'out')!;
    expect(out.branches.map((b) => b.terminal)).toEqual(['Ma.d', 'Mp.d', 'k.M1.d']);
    expect(out.residual).toBeCloseTo(0, 18);
    expect(wiring(r)).toEqual([]);
    expect(r.nodes!.state).toBe('checked-clean');
    expect(r.nodes!.levels.gk.level).toBeCloseTo(sizesOf(r).get('k.M1')!.vgs, 12);
    // The block has no wiring check of its own, because the one of the sheet covers it.
    expect(r.blocks!.find((b) => b.name === 'k')!.nodes).toBeUndefined();
  });

  it('leave the voltage of a port to set, where the block leaves it open', () => {
    const file = around({ o: 'out', bias: null });
    const { gk: _, ...imposed } = file.imposed!;
    const ports = file.ports!.filter((p) => p !== 'gk');
    const r = runSheet(linesOfFile({ ...file, ports, imposed }), t);
    expect(r.warnings.map((w) => w.message)).toContain(
      'V(bias) of k is left to set. Give it a value.',
    );
  });
});

describe('components', () => {
  const file = (over: Partial<FileSheet>): FileSheet => ({
    formatVersion: 3,
    title: 'a transistor with components',
    ...over,
  });
  const E = (name: string, kind: FileElement['kind'], a: string, b: string, value: number) => ({
    name,
    kind,
    between: [a, b] as [string, string],
    value,
  });

  /** A transistor of 10 µA whose drain is 0.25 V above the imposed node a. */
  const lifted = (imposed: Record<string, number> = {}): SheetResult =>
    runSheet(
      linesOfFile(
        file({
          ports: ['a', 'g'],
          imposed: { a: 1, g: 'find', ...imposed },
          elements: [E('Vb', 'V', 'b', 'a', 0.25)],
          transistors: [{ ...wired('M1', 'n', 'b g gnd gnd'), L: 5e-7, id: 1e-5, gm_id: 10 }],
        }),
      ),
      t,
    );

  it('reads a voltage source as a relation: V(from) - V(to) = value', () => {
    expect(lifted().nodes!.levels.b).toEqual({ level: 1.25, seed: false, via: ['Vb'] });
    // With a voltage on b too, one of the three statements has to go.
    const off = lifted({ b: 1.3 });
    expect(off.verdict?.verdict).toBe('undetermined');
    expect(off.warnings.map((w) => w.message)).toContain(
      'One of V(b), value of Vb and V(a) is one too many, because the others already give it. Remove V(b), or another one of them.',
    );
  });

  it('reports what a voltage source supplies at its node, and never raises it', () => {
    const r = lifted();
    expect(r.nodes!.balance.find((b) => b.wire === 'b')).toMatchObject({
      imposed: true,
      residual: -1e-5,
    });
    expect(wiring(r)).toEqual([]);
  });

  it('counts a current source by its direction: from `from` to `to` inside it, so the diode balances', () => {
    // The diode takes 20 µA from d, and the source brings it there from the supply.
    const reference = file({
      ports: ['vdd'],
      imposed: { vdd: 1.8 },
      elements: [E('Iref', 'I', 'vdd', 'd', 2e-5)],
      transistors: [{ ...wired('M1', 'n', 'd d gnd gnd'), L: 1e-6, gm_id: 10 }],
    });
    const r = runSheet(linesOfFile(reference), t);
    expect(m1Of(r).sizing!.id).toBeCloseTo(2e-5, 18);
    const d = r.nodes!.balance.find((b) => b.wire === 'd')!;
    expect(d.branches).toEqual([
      { terminal: 'Iref', current: 20e-6 },
      { terminal: 'M1.d', current: -m1Of(r).sizing!.id },
    ]);
    expect(d.residual).toBeCloseTo(0, 18);
    expect(r.nodes!.balance.find((b) => b.wire === 'vdd')).toMatchObject({
      imposed: true,
      residual: -20e-6,
    });
    expect(wiring(r)).toEqual([]);
  });

  /** A common-source stage of 20 µA with a resistor of 45 kΩ from the supply, and a capacitor. */
  const stage = (over: Partial<FileSheet> = {}): FileSheet =>
    file({
      ports: ['vdd', 'g'],
      imposed: { vdd: 1.8, g: 'find' },
      elements: [E('RL', 'R', 'vdd', 'out', 45e3), E('Cl', 'C', 'out', 'gnd', 1e-12)],
      transistors: [{ ...wired('M1', 'n', 'out g gnd gnd'), L: 1e-6, id: 2e-5, gm_id: 10 }],
      ...over,
    });

  it('gives a node behind a resistor the voltage that its current sets, and a capacitor no current', () => {
    const r = runSheet(linesOfFile(stage()), t);
    // 20 µA over 45 kΩ is 0.9 V below the supply.
    expect(r.nodes!.levels.out.level).toBeCloseTo(1.8 - 45e3 * 2e-5, 9);
    const out = r.nodes!.balance.find((b) => b.wire === 'out')!;
    expect(out.branches.map((b) => b.terminal)).toEqual(['M1.d', 'RL']);
    expect(out.residual).toBeCloseTo(0, 15);
    expect(wiring(r)).toEqual([]);
  });

  it('asks for the voltage behind two resistors, where nothing gives it', () => {
    const elements = [E('RL', 'R', 'up', 'out', 45e3), E('RM', 'R', 'up', 'out', 45e3)];
    const r = runSheet(
      linesOfFile(stage({ ports: ['up', 'g'], imposed: { g: 'find' }, elements })),
      t,
    );
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(r.warnings.map((w) => w.message)).toContain('V(up) is left to set. Give it a value.');
  });

  it.each([
    { on: 'M1', node: 'x' },
    { on: 'M2', node: 'out' },
  ])('sizes $on after the drop of a resistor in series with its drain', ({ on, node }) => {
    const { transistors } = ota();
    const behind = (ohms: number): SheetResult =>
      runSheet(
        linesOfFile(
          ota({
            transistors: transistors!.map((m) => (m.name === on ? { ...m, d: 'y' } : m)),
            elements: [E('Rs', 'R', node, 'y', ohms)],
          }),
        ),
        t,
        undefined,
        { settings },
      );
    for (const ohms of [1e3, 1e4]) {
      const r = behind(ohms);
      const { id, bias } = sizesOf(r).get(on)!;
      const { levels } = r.nodes!;
      expect(r.verdict?.verdict).toBe('compliant');
      expect(levels[node].level - levels.y.level).toBeCloseTo(ohms * id, 9);
      expect(bias!.vds).toBeCloseTo(levels.y.level - levels.tail.level, 9);
      expect(wiring(r)).toEqual([]);
    }
  });

  it('gives a resistor at the drain of the tail its current', () => {
    const { transistors } = ota();
    const r = runSheet(
      linesOfFile(
        ota({
          transistors: transistors!.map((m) => (m.name === 'M5' ? { ...m, d: 'y' } : m)),
          elements: [E('Rs', 'R', 'tail', 'y', 1e3)],
        }),
      ),
      t,
    );
    const y = r.nodes!.balance.find((b) => b.wire === 'y')!;
    expect(y.branches.map((b) => b.terminal)).toEqual(['M5.d', 'Rs']);
    // The tail carries 20 µA, which is 20 mV over 1 kΩ.
    expect(y.branches[1].current).toBeCloseTo(2e-5, 10);
    expect(r.nodes!.levels.tail.level - r.nodes!.levels.y.level).toBeCloseTo(0.02, 7);
    expect(wiring(r)).toEqual([]);
  });
});

describe('the current balance at imposed nodes and lone terminals', () => {
  /** One half of a pair at 10 µA on a tail transistor of 20 µA, with a source on the node between them. */
  const half = runSheet(
    linesOfFile({
      formatVersion: 3,
      title: 'one half of a pair',
      ports: ['i', 'o', 'vb'],
      imposed: { i: 0.9, o: 1.3, t: 0.35, vb: 'find' },
      transistors: [
        { ...wired('M1', 'n', 'o i t gnd'), L: 1e-6, id: 1e-5 },
        { ...wired('M2', 'n', 't vb gnd gnd'), L: 1e-6, id: 2e-5, gm_id: 10 },
      ],
    }),
    t,
  );

  it('keeps the balance at an imposed node: a voltage on the tail does not hide the missing half', () => {
    // At t, M1 brings 10 µA and M2 takes 20 µA, so the source on t supplies the other 10 µA.
    expect(half.nodes!.balance.find((b) => b.wire === 't')).toMatchObject({ imposed: true });
    const raised = wiring(half).find((w) => w.message.startsWith('node t has an imposed voltage'))!;
    expect(raised.message).toContain(
      'an ideal source supplies 10\u00a0µA (M1.s 10\u00a0µA, M2.d −20\u00a0µA;',
    );
    expect(half.nodes!.state).toBe('checked-with-findings');
  });

  it('raises nothing at a rail, where every current flows the same way', () => {
    expect(half.nodes!.balance.find((b) => b.wire === 'gnd')).toMatchObject({ imposed: true });
    expect(wiring(half).some((w) => w.message.startsWith('node gnd has an imposed voltage'))).toBe(
      false,
    );
  });

  it('leaves the verdict undetermined where an input drain of an OTA is on the wrong node', () => {
    const path = 'otas/five-transistor-ota.json';
    const run = (d: LinedSheet) => runSheet(withParams(d, { vos_target: 0.03 }), ekvTable());
    expect(run(librarySheet(path)).verdict?.verdict).toBe('compliant');
    // Both input drains are on the output, so only the diode of the mirror is left on its node.
    const r = run(
      librarySheet(path, (file) => ({
        ...file,
        transistors: file.transistors!.map((m) => (m.name === 'inr' ? { ...m, d: 'out' } : m)),
      })),
    );
    expect(r.verdict?.verdict).toBe('undetermined');
    const item = r.items!.find((i) => i.kind === 'sheet' && !i.path.length)!;
    const { lines } = describeItem(item, [], { list: r.items });
    expect(lines.join(' ')).toContain(
      'The current of ldr arrives at node mir, but nothing takes it from there. ' +
        'Correct the nodes of the transistors there, or connect the part that takes the current.',
    );
  });
});

describe('a transistor with its drain and its source on one node', () => {
  /** The OTA with a transistor of 10 µm by 1 µm from its output to its tail node. */
  const withCapacitor = (states: object = { region: 'none' }, over: Partial<FileSheet> = {}) => {
    const mc = { ...wired('Mc', 'n', 'tail out tail gnd'), L: 1e-6, W: 1e-5, ...states };
    const transistors = [...ota().transistors!, mc] as FileTransistor[];
    return linesOfFile(ota({ transistors, ...over }));
  };
  const run = (sheet: LinedSheet) => runSheet(sheet, ekvTable());
  const bare = run(linesOfFile(ota()));

  it('is a capacitor with no current, and leaves the bias of the circuit as it is', () => {
    const r = run(withCapacitor());
    expect(bare.verdict?.verdict).toBe('compliant');
    expect(r.verdict?.verdict).toBe('compliant');
    for (const [name, v] of Object.entries(bare.values))
      expect([name, r.values[name]]).toEqual([name, v]);
    expect(r.values.Mc__id).toBe(0);
    // The table gives the capacitance at V_DS = 0, and the width scales it.
    const [out, tail] = ['out', 'tail'].map((n) => r.nodes!.levels[n].level);
    const at = lookup(ekvTable(), { l: 1e-6, vgs: out - tail, vds: 0, vsb: tail }, ['cgg']);
    expect(r.values.Mc__cgg).toBeCloseTo((at.values.cgg * 10e-6) / ekvTable().meta.W!, 24);
    expect(r.items!.filter((i) => i.path[0] === 'Mc' && i.status === 'failed')).toEqual([]);
  });

  it('is the same capacitor where a simplification reads each other transistor at its V_GS', () => {
    // The gate is on an input. With drain effects ignored, no current sets the voltage of the output.
    const r = run(
      withCapacitor(
        { g: 'inn', region: 'none' },
        { simplifications: ['no-channel-length-modulation'] },
      ),
    );
    expect(r.simplified!.outcome).toBe('found');
    const read = (name: string) => r.blocks!.find((b) => b.name === name)!.simplification!.read;
    expect(read('M5')).toMatchObject({ vds: 'own-gate' });
    expect(read('Mc')).toBeNull();
  });

  it('is refused where it requires a region, or states no width', () => {
    const shorted = 'has its drain and its source on node tail, which shorts it.';
    for (const states of [{}, { region: 'none', W: undefined, id: 1e-6 }]) {
      const r = run(withCapacitor(states));
      expect(r.verdict?.verdict).toBe('undetermined');
      const item = r.items!.find((i) => i.kind === 'sheet' && !i.path.length)!;
      expect(describeItem(item, [], { list: r.items }).lines.join(' ')).toContain(shorted);
    }
  });
});

describe('a node only gates touch', () => {
  it('has a voltage that is left to set', () => {
    const file: FileSheet = {
      formatVersion: 3,
      title: 'two transistors without a bias',
      ports: ['o1', 'o2'],
      imposed: { o1: 0.9, o2: 0.9 },
      transistors: [
        { ...wired('M1', 'n', 'o1 vb gnd gnd'), L: 1e-6, id: 1e-5, gm_id: 10 },
        { ...wired('M2', 'n', 'o2 vb gnd gnd'), L: 1e-6, W: 'M1.W' },
      ],
    };
    const said = (over: Partial<FileSheet>): string[] =>
      runSheet(linesOfFile({ ...file, ...over }), t).warnings.map((w) => w.message);
    const vb = 'V(vb) is left to set. Give it a value.';
    expect(said({})).toEqual([vb]);
    // What drives the gates is outside this sheet, and the tool finds its voltage.
    const driven = { ports: ['o1', 'o2', 'vb'], imposed: { ...file.imposed, vb: 'find' } };
    expect(said(driven)).toEqual([]);
  });
});

describe('the wiring check of a point with no answer', () => {
  // One transistor with its drain on an imposed node, which one end takes past the table's 1.8 V.
  const file = (gm_id: number): FileSheet => ({
    formatVersion: 3,
    title: 'off the table',
    params: [
      {
        name: 'V_out',
        owner: 'spec',
        value: 0.9,
        unit: 'V',
        operatingRange: { min: 0.9, max: 2.5 },
      },
    ],
    ports: ['out', 'in'],
    imposed: { out: 'V_out', in: 'find' },
    transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), L: 1e-6, id: 1e-5, gm_id }],
  });

  it('is not there at a range end with no answer, and is at the other one', () => {
    const r = runSheet(linesOfFile(file(10)), t);
    expect(r.nodes?.state).toBe('checked-clean');
    const [low, high] = r.rangeEnds!;
    expect(low.nodes?.state).toBe('checked-clean');
    expect(high.verdict?.verdict).toBe('undetermined');
    expect(high.nodes).toMatchObject({ state: 'not-evaluated', notes: [NO_ANSWER_NOTE] });
    expect(wiring(high)).toEqual([]);
  });

  it('is not there for a design that is not sized', () => {
    const r = evaluateSheet(linesOfFile(file(1e3)), t);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(r.nodes?.state).toBe('not-evaluated');
    expect(wiring(r)).toEqual([]);
  });
});

it('a node voltage that the engine finds follows its gate down at a range end', () => {
  // Node s hangs one gate-source voltage below node a, and node a hangs one below the gate.
  const swept = generateDemoDevice({
    vds: { min: 0, max: 1.8, step: 0.05 },
    vsb: { min: 0, max: 1.8, step: 0.05 },
  });
  const r = runSheet(
    chain('Vg', {
      params: [{ name: 'Vg', owner: 'spec', value: 1.6, operatingRange: { min: 1.4 } }],
      imposed: { vdd: 1.8, vb: 0.55 },
    }),
    swept,
  );
  expect(r.verdict?.verdict).toBe('compliant');
  const a = r.nodes!.levels.a.level!;
  const s = r.nodes!.levels.s.level!;
  const [low] = r.rangeEnds!;
  expect(low.verdict?.verdict).toBe('compliant');
  // A gate that is 0.2 V lower takes node a down by less than 0.2 V, and node s by less again.
  const downA = a - low.solved['V(a)'];
  const downS = s - low.solved['V(s)'];
  expect(downA).toBeGreaterThan(0.1);
  expect(downA).toBeLessThan(0.2);
  expect(downS).toBeGreaterThan(0.1);
  expect(downS).toBeLessThan(downA);
  // Each node is searched between the ground and the supply, at the range end too.
  for (const ranges of [r.ranges, low.ranges])
    expect(ranges?.map((x) => [x.param, x.from, x.range])).toEqual([
      ['V(a)', 'wiring', [0, 1.8]],
      ['V(s)', 'wiring', [0, 1.8]],
    ]);
  // A supply that goes up at a range end widens the range of each node there.
  const supply = runSheet(
    chain(1.6, {
      params: [{ name: 'Vdd', owner: 'spec', value: 1.8, operatingRange: { max: 2 } }],
      imposed: { vdd: 'Vdd', vb: 0.55 },
    }),
    swept,
  );
  const high = supply.rangeEnds!.find((e) => e.name === 'Vdd=hi')!;
  expect(high.verdict?.verdict).toBe('compliant');
  expect(high.ranges?.map((x) => x.range)).toEqual([
    [0, 2],
    [0, 2],
  ]);
});
