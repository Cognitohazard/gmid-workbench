// The nodes of a circuit: the statement that gives each voltage, the current that balances at each node,
// and what is wrong with the entries of the netlist.

import { describe, it, expect } from 'vitest';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import { flatCircuit, REF } from './flat';
import { formsOf } from './forms';
import { nodesProblems } from './nodes';
import { openCircuit } from './circuit';
import { wiringOf } from './ranges';
import { chooseGivers, type NodePlan, type Open } from './plan';
import { SheetTree } from './structure';
import { STATEMENT_KINDS, type VoltageStatement } from './voltages';
import { nodeVoltages } from './wiring';
import type { LinedSheet } from './lines';
import { ota, sizesOf, wired } from './file/circuits.fixtures';
import { amplifier, example, linesOfFile, oneTransistor } from './file/file.fixtures';
import type { FileElement, FileSheet, FileTransistor } from './file';
import { table as libraryTable } from './library.fixtures';
import { runSheet } from './index';
import type { DeviceTable } from '../types';
import type { SheetResult } from './types';

// ---------------------------------------------------------------------------------------------
// Statements written by hand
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

/** The forms of a sheet with no names. */
const NO_FORMS = formsOf({ meaning: () => ({ kind: 'nothing' }) as never });

/** A sheet that leaves nothing to the choice. */
const NOTHING_OPEN: Open = {
  finds: [],
  equal: [],
  lengths: new Map(),
  searchOf: (wire) => ({ id: `n:${wire}`, term: wire }),
  nodes: [],
  waiting: new Set(),
  rankOf: (id) => id,
  flat: flatCircuit(new SheetTree(linesOfFile(amplifier())).levels.values()),
};

/** The voltages of a circuit with these statements only. */
function checked(all: readonly Said[]) {
  const plan: NodePlan = chooseGivers(
    {
      voltages: all,
      currents: [],
      lines: [],
      laws: [],
      ids: new Map(),
      amounts: new Map(),
      sym: NO_FORMS,
      open: NOTHING_OPEN,
    },
    () => ({ expr: '0', at: '', binds: {} }),
    Object.assign(new Set<string>(), { by: () => undefined }),
  );
  const valueOf = (s: VoltageStatement): number => (s as Said).value;
  const at = (w: string): number => {
    const g = plan.givers.get(w);
    if (!g?.by) return 0;
    return at(g.from as string) + (g.wire === g.by.a ? 1 : -1) * valueOf(g.by);
  };
  return { plan, ...nodeVoltages(plan, at) };
}

describe('the statement that gives the voltage of a node', () => {
  it('is that of a source, and beyond it the statements on the way', () => {
    // Held a = 1 and b = 0, and c - a = 0.25, so c is at 1.25.
    const { levels, tainted } = checked([held('a', 1), held('b', 0), tie('c', 'a', 0.25, 'ca')]);
    expect(levels).toEqual({
      a: { level: 1, seed: true, via: [] },
      b: { level: 0, seed: true, via: [] },
      c: { level: 1.25, seed: false, via: ['ca'] },
    });
    expect(tainted).toEqual([]);
  });

  it('is the one with the fewest others on the way to ground', () => {
    // c and d are held, and c-x-y-d closes a loop. y has one statement to d, which is held, and one to
    // x, which c gives. So d gives y.
    const { plan, levels } = checked([
      held('a', 0),
      held('c', 1),
      held('d', 2),
      tie('c', 'x', 0.5, 'cx'),
      tie('x', 'y', 0.5, 'xy'),
      tie('d', 'y', 0, 'dy'),
    ]);
    expect(plan.givers.get('y')?.by?.label).toBe('dy');
    expect(levels.y!.level).toBe(2);
  });

  it('is missing for a group of nodes that no source reaches', () => {
    const { plan, levels } = checked([held('a', 1), tie('u', 'v', 0.3, 'uv')]);
    expect([...plan.givers.keys()]).toEqual(['a']);
    expect(Object.keys(levels)).toEqual(['a']);
  });
});

// ---------------------------------------------------------------------------------------------
// Sheets
// ---------------------------------------------------------------------------------------------

// The demo device over drain and body voltage, reaching past every bias below.
const t = generateDemoDevice({
  vds: { min: 0, max: 1.8, step: 0.05 },
  vsb: { min: 0, max: 0.9, step: 0.05 },
});

const nodesWarnings = (r: { warnings: { rule: string; severity: string; message: string }[] }) =>
  r.warnings.filter((w) => w.rule === 'sheet-nodes');

describe('a resistor in series with a capacitor carries no DC current', () => {
  const R = (name: string, a: string, b: string, value: number | string): FileElement => ({
    name,
    kind: 'R',
    between: [a, b],
    value,
  });
  const C = (name: string, a: string, b: string): FileElement => ({
    name,
    kind: 'C',
    between: [a, b],
    value: 1e-12,
  });
  /** The five-transistor OTA with a common-source stage behind it, and these components. */
  const twoStages = (elements: FileElement[], ports: string[] = []): FileSheet => {
    const first = ota();
    return ota({
      ports: [...first.ports!, ...ports],
      transistors: [
        ...first.transistors!,
        { ...wired('M6', 'p', 'o2 out vdd vdd'), L: 5e-7, W: 2e-5 },
        { ...wired('M7', 'n', 'o2 vb gnd gnd'), L: 5e-7, vds: 0.9 },
      ],
      elements,
    });
  };
  const miller = [C('Cc', 'z', 'o2'), R('Rz', 'out', 'z', '1/M6.gm')];
  const idle = (file: FileSheet): string[] => {
    const { levels } = new SheetTree(linesOfFile(file));
    return flatCircuit(levels.values()).elements.flatMap((e) => (e.idle ? [e.element.name] : []));
  };

  it('puts both of its ends at one voltage, and both nodes it is wired to still balance', () => {
    expect(idle(twoStages(miller))).toEqual(['Rz']);
    const r = runSheet(linesOfFile(twoStages(miller)), libraryTable);
    const { levels, balance } = r.nodes!;
    expect(levels.z!.level).toBe(levels.out!.level);
    expect(levels.z!.level).toBeGreaterThan(0);
    // Without the resistor, and with Cc on the output of the first stage, every other node reads the same.
    const bare = runSheet(linesOfFile(twoStages([C('Cc', 'out', 'o2')])), libraryTable).nodes!;
    const { z: _z, ...rest } = levels;
    const volts = (of: typeof rest) => Object.entries(of).map(([w, l]) => [w, l.level]);
    expect(volts(rest)).toEqual(volts(bare.levels));
    expect(balance).toEqual(bare.balance);
    expect(balance.map((b) => b.wire)).toEqual(expect.arrayContaining(['out', 'o2']));
    expect(nodesWarnings(r)).toEqual([]);
  });

  it('can carry one where its node with the capacitor is a port', () => {
    // A sheet around this one can connect the node.
    expect(idle(twoStages(miller, ['z']))).toEqual([]);
  });

  /** A transistor at 20 µA under a resistor from the supply, with a capacitor at its drain. */
  const loaded = (over: Partial<FileSheet> = {}): FileSheet => ({
    formatVersion: 3,
    title: 'a stage with a resistor load',
    ports: ['vdd', 'g'],
    imposed: { vdd: 1.8, g: 'find' },
    transistors: [{ ...wired('M1', 'n', 'x g gnd gnd'), L: 5e-7, id: 2e-5, gm_id: 12 }],
    elements: [R('RL', 'vdd', 'x', 45e3), C('CL', 'x', 'gnd')],
    ...over,
  });

  it('does not count a resistor that feeds a transistor', () => {
    expect(idle(loaded())).toEqual([]);
    const r = runSheet(linesOfFile(loaded()), t);
    expect(nodesWarnings(r)).toEqual([]);
    // 20 µA across 45 kΩ is 0.9 V.
    expect(r.nodes!.levels.x!.level).toBeCloseTo(0.9, 6);
    const x = r.nodes!.balance.find((b) => b.wire === 'x')!;
    expect(x.branches.find((b) => b.terminal === 'RL')!.current).toBeCloseTo(20e-6, 10);
    expect(x.residual).toBeCloseTo(0, 10);
  });

  it('does not count two resistors that meet at a node with a capacitor, or a node with a voltage', () => {
    const CL = C('CL', 'mid', 'gnd');
    const upper = R('R1', 'vdd', 'mid', 22.5e3);
    // Current runs from the supply through both halves, past the capacitor.
    expect(idle(loaded({ elements: [upper, R('R2', 'mid', 'x', 22.5e3), CL] }))).toEqual([]);
    // One of them alone on the capacitor's node carries nothing.
    expect(idle(loaded({ elements: [upper, CL] }))).toEqual(['R1']);
    expect(
      idle(loaded({ elements: [upper, CL], imposed: { vdd: 1.8, g: 'find', mid: 0.9 } })),
    ).toEqual([]);
  });
});

describe('the node that a value to find is the voltage of, and the nodes it sits between', () => {
  /** What the netlist says about the values `names`, with the p-channel transistors on the table `onP`. */
  const wiringAt = (file: FileSheet, names: string[], onP: DeviceTable = t) => {
    const transistors = file.transistors!.map((m) =>
      m.type === 'p' ? { ...m, device: 'onP' } : m,
    ) as FileTransistor[];
    const doc = linesOfFile({ ...file, transistors });
    return wiringOf(openCircuit({ doc, table: t, resolveDevice: () => onP }), names);
  };

  it('has its neighbours by the channel type of each transistor on it', () => {
    const { wires } = wiringAt(ota(), ['V(out)', 'V(tail)', 'V(nowhere)'])!;
    expect(wires.get('V(out)')).toEqual({
      wires: ['out'],
      below: [{ wire: 'tail', device: 'M2' }],
      above: [{ wire: 'vdd', device: 'M4' }],
    });
    expect(wires.get('V(tail)')).toEqual({
      wires: ['tail'],
      below: [{ wire: 'gnd', device: 'M5' }],
      above: [
        { wire: 'out', device: 'M2' },
        { wire: 'x', device: 'M1' },
      ],
    });
    expect(wires.has('V(nowhere)')).toBe(false);
  });

  it('has them also on a signed table, and on one whose gate axis holds both signs', () => {
    const both = generateDemoDevice({ vgs: { min: -0.5, max: 1.8, step: 0.1 } });
    const plain = wiringAt(ota(), ['V(out)'])!.wires;
    expect(wiringAt(ota(), ['V(out)'], signedMirrorDemo(t))!.wires).toEqual(plain);
    expect(wiringAt(ota(), ['V(out)'], both)!.wires).toEqual(plain);
  });

  it('is not there in a sheet without a node', () => {
    const file = oneTransistor({ L: 5e-7, id: 1e-5, gm_id: 10, vds: 0.9 });
    expect(wiringAt(file, ['V(out)'])?.wires.size ?? 0).toBe(0);
  });
});

describe("a transistor's channel type, compared with the table it is read from", () => {
  const polarityFindings = (r: Pick<SheetResult, 'warnings'>) =>
    r.warnings.filter((w) => w.rule === 'sheet-polarity');
  const undeclared = { ...t, meta: { ...t.meta, polarity: undefined } };
  const stage = linesOfFile(amplifier());

  it('warns where a p-channel transistor names no table and the table of the sheet is n-channel', () => {
    const r = runSheet(stage, t);
    const found = polarityFindings(r);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'warning', location: 'M2' });
    expect(found[0].message).toContain('"M2" names no table');
    expect(found[0].message).toContain('which is n-channel');
    expect(found[0].message).toContain('a p-channel table');
    // Said, not acted on: every number is what a table declaring no polarity gives.
    const bare = runSheet(stage, undeclared);
    expect(polarityFindings(bare)).toEqual([]);
    expect(r.values).toEqual(bare.values);
    expect(sizesOf(r)).toEqual(sizesOf(bare));
  });

  it('says nothing where the transistor names its own table', () => {
    const [M1, M2] = amplifier().transistors!;
    const bound = linesOfFile(
      amplifier({ transistors: [M1, { ...M2, device: 'pdev' }] as FileTransistor[] }),
    );
    const r = runSheet(bound, t, (id) => (id === 'pdev' ? undeclared : undefined));
    expect(polarityFindings(r)).toEqual([]);
  });

  it('is said once for the run, not again by the range ends inside it', () => {
    // The binding is the same at each range end, so an end does not repeat what the run says.
    const r = runSheet(stage, t);
    expect(r.rangeEnds).toHaveLength(2);
    for (const e of r.rangeEnds!) expect(polarityFindings(e)).toEqual([]);
  });

  it('names a transistor in a block by its path', () => {
    const outer: FileSheet = {
      formatVersion: 3,
      title: 'a sheet around the stage',
      blocks: [
        { name: 'amp', ref: 'stage', ports: { vdd: 'vdd', in: 'in', vb: 'vb', out: 'out' } },
      ],
      ports: ['vdd', 'in', 'vb', 'out'],
      imposed: { vdd: 1.8, out: 0.9, in: 'find', vb: 'find' },
      sheets: [{ name: 'stage', sheet: amplifier() }],
    };
    const found = polarityFindings(runSheet(linesOfFile(outer), t));
    expect(found.map((w) => w.location)).toEqual(['amp.M2']);
  });
});

it('refuses a supply that is ground, that is there twice or that is no node of the sheet', () => {
  const { blocks: _, ...file } = example('five-transistor-ota');
  const said = (...supplies: string[]): string[] =>
    nodesProblems(linesOfFile({ ...file, supplies }))
      .filter((w) => w.severity === 'error' && w.location === 'supplies')
      .map((w) => w.message);
  expect(said()).toEqual([]);
  expect(said('vdd')).toEqual([]);
  expect(said('vdd', 'vd', 'gnd', 'vdd')).toEqual([
    "The sheet has no node vd, so it can't be a supply.",
    'gnd is no supply, because it is at 0 V.',
    'The supply vdd is there twice. Remove one.',
  ]);
});

describe('the feedback a sheet says holds a node', () => {
  // The sheet of its bias block is in the library, so the block is left out here.
  const { blocks: _, ...whole } = example('five-transistor-ota');
  const file: FileSheet = whole;
  const said = (lines: LinedSheet): string[] =>
    nodesProblems(lines)
      .filter((w) => w.severity === 'error' && w.location === 'feedback')
      .map((w) => w.message);
  const errs = (feedback: Record<string, string>, over: Partial<FileSheet> = {}): string[] =>
    said(linesOfFile({ ...file, ...over, feedback }));

  it('accepts an imposed node and the port the loop drives', () => {
    expect(file.feedback).toEqual({ out: 'vinn' });
    expect(errs({ out: 'vinn' })).toEqual([]);
  });

  it('refuses a node the sheet does not hold, and an input that is not a port', () => {
    expect(errs({ mir: 'vinn' })).toEqual([
      'feedback: no statement gives the voltage of node "mir", which the loop holds — impose V(mir), or add a requirement that reads it',
    ]);
    expect(errs({ out: 'tail' })).toEqual([
      'feedback "out": the loop drives an input, which is one of this sheet\'s ports, got "tail"',
    ]);
  });

  it('refuses two loops on one input, and a loop that drives the node it holds', () => {
    expect(errs({ out: 'vinn', vdd: 'vinn' })).toEqual([
      'feedback: "out" and "vdd" both name vinn — one loop drives an input',
    ]);
    expect(errs({ out: 'out' })).toEqual([
      'feedback "out": the loop drives another port than the node it holds',
    ]);
  });

  it('accepts one loop that holds the mean of two outputs', () => {
    const errsWith = (required: Record<string, string>): string[] =>
      errs({ out: 'vinn', mir: 'vinn' }, { required });
    expect(errsWith({ '(V(out) + V(mir))/2': '0.9' })).toEqual([]);
    expect(errsWith({ 'V(out)': '0.9', 'V(mir)': '0.9' })).toEqual([
      'feedback: "out" and "mir" both name vinn — one loop drives an input',
    ]);
  });
});
