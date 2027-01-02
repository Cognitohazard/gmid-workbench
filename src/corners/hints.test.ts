// What the tool says of a design beside its table errors: which nodes only output resistances hold, which
// required voltages have moved at another condition, and which typed values fix the design only weakly.

import { describe, expect, it } from 'vitest';
import { scaleQuantities, signedMirrorDemo } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import type { FileSheet } from '../sheet/file';
import { wired } from '../sheet/file/circuits.fixtures';
import { linesOfFile, ratioMirror, sought } from '../sheet/file/file.fixtures';
import { sheet, table, wholeFile } from '../sheet/library.fixtures';
import { ADD_FEEDBACK, fixOf, nodeWithoutLoop } from '../sheet/describe';
import type { LinedSheet } from '../sheet/lines';
import type { DeviceTable } from '../types';
import { shiftedThreshold, TYPICAL } from './conditions.fixtures';
import {
  groupDevices,
  runConditions,
  solvedAgain,
  type ConditionKey,
  type DeviceLookup,
} from './index';
import { tableErrors } from './tableerror';

const SLOW: ConditionKey = { corner: 'ss', temp: 27 };
/** An n-channel and a p-channel device that differ from the typical ones at SLOW as `slower` says. */
const benchWith = (
  slower: Partial<Record<'n' | 'p', (t: DeviceTable) => DeviceTable>>,
  typical = table,
) => {
  const channels = { n: typical, p: signedMirrorDemo(typical) };
  const device = (type: 'n' | 'p') => {
    const of = (t: DeviceTable, condition: ConditionKey) => ({
      ...t,
      id: { device: type, condition },
    });
    const slow = slower[type]?.(channels[type]) ?? channels[type];
    return groupDevices([of(channels[type], TYPICAL), of(slow, SLOW)])[0];
  };
  const devices = { n: device('n'), p: device('p') };
  const deviceOf: DeviceLookup = Object.assign((name: string) => devices[name as 'n' | 'p'], {
    byPolarity: (type: 'n' | 'p') => [type],
    nameOf: (name: string) => name,
  });
  return { n: devices.n, deviceOf };
};
const current =
  (by: number) =>
  (t: DeviceTable): DeviceTable =>
    scaleQuantities(t, { id: by, gm: by, gds: by, gmb: by });

const STAGE = 'stages/cs-amp-current-source-load.json';
const openStage = (more: object = {}): LinedSheet =>
  sheet(STAGE, ({ feedback: _, imposed, ...file }: FileSheet) => ({
    ...file,
    imposed: { ...imposed, in: 'find' },
    ...more,
  }));

describe('the hints about a node that only output resistances hold', () => {
  // 1 % less current in the load: about 17 mV at the output of the stage.
  const { n, deviceOf } = benchWith({ p: current(0.98) });
  const errorsOf = (doc: LinedSheet, key: ConditionKey) =>
    tableErrors(doc, n, key, deviceOf, TYPICAL);

  it('are about the design point, and about the voltage at another condition', () => {
    const doc = openStage();
    const [typical] = errorsOf(doc, TYPICAL);
    expect(typical.held!.loose).toEqual([{ node: 'out' }]);
    expect(typical).not.toHaveProperty('moved');
    const [slow] = errorsOf(doc, SLOW);
    expect(slow).not.toHaveProperty('held');
    const [, checked] = runConditions(doc, n, [TYPICAL, SLOW], deviceOf, TYPICAL);
    const to = checked.result!.nodes!.levels.out.level;
    expect(Math.abs(to - 0.9)).toBeGreaterThan(0.02);
    expect(slow.moved).toEqual([{ node: 'out', from: expect.closeTo(0.9, 6) as number, to }]);
  });

  it('say nothing of a latch that is in its other state at the other condition', () => {
    const inverter = (n: string, p: string, on: string, W: string) => [
      { ...wired(n, 'n', `${on} gnd gnd`), L: 5e-7, W, region: 'none' },
      { ...wired(p, 'p', `${on} vdd vdd`), L: 5e-7, W: 2e-3, region: 'none' },
    ];
    const latch = linesOfFile({
      formatVersion: 3,
      title: 'Latch',
      // A width of 48 km has V(a) at 0.9 V too, with V(b) at 0 V.
      params: [sought('Wn', 1e-7, 1e-3, 'm')],
      imposed: { vdd: 1.2 },
      transistors: [...inverter('M1', 'M3', 'a b', 'Wn'), ...inverter('M2', 'M4', 'b a', 'M1.W')],
      required: { 'V(a)': 0.9 },
      checks: [{ id: 'state', kind: 'critical', lhs: 'V(a) - V(b)', op: '>=', rhs: 0.3 }],
    } as FileSheet);
    const bench = benchWith({ n: current(0.8), p: current(0.9) }, ekvTable());
    const [, slow] = runConditions(latch, bench.n, [TYPICAL, SLOW], bench.deviceOf, TYPICAL);
    expect(slow.result!.nodes!.levels.a.level).toBeGreaterThan(1.1);
    const [errors] = tableErrors(latch, bench.n, SLOW, bench.deviceOf, TYPICAL);
    expect(errors).not.toHaveProperty('moved');
  });

  it('are about a voltage that moved until a transistor is in triode too', () => {
    // The output conductance of the load is large there, so a small error hardly moves the output any more.
    const bench = benchWith({ p: (t) => scaleQuantities(current(1.05)(t), { gds: 10 }) });
    const doc = openStage();
    const [, fast] = runConditions(doc, bench.n, [TYPICAL, SLOW], bench.deviceOf, TYPICAL);
    const { level } = fast.result!.nodes!.levels.out;
    const [{ moved }] = tableErrors(doc, bench.n, SLOW, bench.deviceOf, TYPICAL);
    expect(moved!.map(({ node, to }) => [node, to])).toEqual([['out', level]]);
  });

  it('go where a feedback loop of the sheet holds the node', () => {
    const doc = sheet(STAGE);
    expect(errorsOf(doc, TYPICAL)[0].held!.loose).toEqual([]);
    expect(errorsOf(doc, SLOW)[0]).not.toHaveProperty('moved');
  });

  it('say nothing of a required V_GS of a diode, which moves with the threshold', () => {
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'Diode',
      imposed: { vdd: 1.8 },
      transistors: [
        {
          ...{ name: 'M1', type: 'n', d: 'g', g: 'g', s: 'gnd', b: 'gnd' },
          L: 5e-7,
          region: 'none',
        },
      ],
      elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'g'], value: 1e-5 }],
      required: { 'V(g)': 0.6 },
    } as Partial<FileSheet> as FileSheet);
    const bench = benchWith({ n: (t) => shiftedThreshold(t, 0.06) });
    const run = (key: ConditionKey) => tableErrors(doc, bench.n, key, bench.deviceOf, TYPICAL)[0];
    const [, slow] = runConditions(doc, bench.n, [TYPICAL, SLOW], bench.deviceOf, TYPICAL);
    expect(slow.result!.nodes!.levels.g.level).toBeCloseTo(0.66, 2);
    expect(run(SLOW)).not.toHaveProperty('moved');
    expect(run(TYPICAL).held!.loose).toEqual([]);
  });

  it('advise feedback where the node of a sized design has no solution at another condition', () => {
    // The load gives a fifth less current, which the output can't make up for.
    const bench = benchWith({ p: current(0.8) });
    const fixesOf = (doc: LinedSheet) => {
      const [, slow] = runConditions(doc, bench.n, [TYPICAL, SLOW], bench.deviceOf, TYPICAL);
      const { designPoint } = slow.result!;
      const { verdict, failed } = designPoint!;
      const fixes = failed.map((f) => fixOf(f.cause, f));
      return { verdict, node: nodeWithoutLoop(designPoint!), fixes };
    };
    const missing = { verdict: 'undetermined', fixes: [ADD_FEEDBACK] };
    expect(fixesOf(openStage())).toEqual({ ...missing, node: 'out' });
    expect(fixesOf(sheet(STAGE)).fixes).not.toContainEqual(ADD_FEEDBACK);
    // In a cascode stage, the voltages of two nodes have no solution together.
    const cascode = 'stages/cascode-cs-amp.json';
    const open = sheet(cascode, ({ feedback, imposed, ...file }: FileSheet) => ({
      ...file,
      imposed: { ...imposed, [feedback!.out]: 'find' },
    }));
    expect(fixesOf(open)).toEqual({ ...missing, node: 'out' });
    // The node of a block has no row in the sheet that holds the block.
    const { feedback: _, imposed: __, ...stage } = wholeFile('stages/cs-amp-current-source-load');
    const ports = { in: 'in', vbp: 'vbp', vdd: 'vdd' };
    const parent = linesOfFile({
      formatVersion: 3,
      title: 'Parent',
      imposed: { vdd: 1.8, in: 'find', vbp: 'find' },
      blocks: [{ name: 'a', ref: 'stage', ports }],
      sheets: [{ name: 'stage', sheet: { ...stage, ports: Object.keys(ports) } }],
      params: [],
    });
    expect(fixesOf(parent)).toEqual({ ...missing, node: undefined });
  });
});

describe('a design that is calculated again for its hints', () => {
  it('keeps the one of two transistors that fit which meets the requirement', () => {
    // At this V_DS, the transistor has the typed r_out in saturation and in triode, and it is smaller in triode.
    const doc = linesOfFile({
      ...{ formatVersion: 3, title: 'one transistor' },
      imposed: { d: 0.4, g: 'find' },
      transistors: [{ ...wired('M1', 'n', 'd g gnd gnd'), L: 1.8e-7, id: 2e-5, ro: 3e4 }],
      checks: [{ id: 'room', kind: 'critical', lhs: 'M1.vds - M1.vdsat', op: '>=', rhs: 0.1 }],
    } as FileSheet);
    const { n, deviceOf } = benchWith({}, ekvTable());
    const { result } = runConditions(doc, n, [TYPICAL], deviceOf, TYPICAL)[0];
    const { res } = solvedAgain(doc, result!, n, TYPICAL, deviceOf, undefined).own;
    const [own, again] = [result!, res].map((r) => r.transistors![0].values!);
    expect(result!.verdict!.verdict).toBe('compliant');
    expect(own.vgs).toBeCloseTo(0.393, 3);
    expect(again.vgs).toBeCloseTo(own.vgs, 9);
    expect(again.W / own.W).toBeCloseTo(1, 9);
  });
});

describe('the hint about typed values that fix the design only weakly', () => {
  it('is about the design point, because the sizes are chosen there', () => {
    const { n, deviceOf } = benchWith({});
    const { sheet: source, design } = ratioMirror(2.02e-5);
    const doc = linesOfFile(source, design);
    const [typical] = tableErrors(doc, n, TYPICAL, deviceOf, TYPICAL);
    expect(typical.weak!.map(({ name }) => name)).toEqual(['V(g)']);
    expect(tableErrors(doc, n, SLOW, deviceOf, TYPICAL)[0]).not.toHaveProperty('weak');
  });
});
