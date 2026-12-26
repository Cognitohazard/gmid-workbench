// A new sheet from a netlist: an LDO with its test bench, then the forms that a netlist can have, and
// at last the promise that every text gives a sheet that reads, or a reason.

import { drawCircuit } from '@gmid/circuit-drawing';
import { faultsOf } from '@gmid/circuit-drawing/readback';
import { describe, expect, it } from 'vitest';
import { CONSTANT_LABELS } from '../../constants';
import { circuitFromNetlist } from '../../netlist';
import { REFS, loadLibrary, table } from '../library.fixtures';
import { resolveSheetRefs } from '..';
import { runTrial as runSheet } from '../trial.fixtures';
import { countStatements } from '../count';
import { standardProblems } from '../describe';
import { sizedNetlist, spiceText } from '../spice';
import type { SpiceModelFacts } from '../spiceprocess';
import { numbersFrom } from './file.fixtures';
import type { FileElement, FileSheet, FileSized } from './form';
import { otherFingers, otherFingersText, sheetFromNetlist, type FromNetlist } from './fromnetlist';
import { LDO } from './fromnetlist.fixtures';
import { outsideWords } from './outside';
import { readSheet, readText } from './read';
import { writeSheet } from './write';

/** The sheet of a netlist. It reads without a finding, and the text of it gives the same sheet. */
function sheetOf(result: FromNetlist): FileSheet {
  const file = result.file!;
  expect(readSheet(file).findings).toEqual([]);
  expect(readText(writeSheet(file)).file).toEqual(file);
  for (const { reason } of result.notes) expect(standardProblems(reason), reason).toEqual([]);
  return file;
}
const sheet = (text: string, circuit?: string): FileSheet =>
  sheetOf(sheetFromNetlist(text, circuit === undefined ? {} : { circuit }));

const sized = (file: FileSheet): FileSized[] => file.transistors as FileSized[];
/** Each transistor on one line: its name, its nodes, and its width where a tie gives it. */
const lines = (file: FileSheet): string[] =>
  sized(file).map((t) =>
    [t.name, t.type, t.d, t.g, t.s, t.b, ...(t.W === undefined ? [] : [`W=${String(t.W)}`])].join(
      ' ',
    ),
  );
const valueOf = (file: FileSheet, name: string): unknown =>
  file.params?.find((p) => p.name === name)?.value;
const reasons = (r: FromNetlist): string[] => r.notes.map((n) => n.reason);

const MODELS = '.model nch nmos\n.model pch pmos';

describe('an LDO with its test bench', () => {
  const result = sheetFromNetlist(LDO);
  const file = sheetOf(result);

  it('has the circuit of the test bench, and no question', () => {
    expect([result.circuit, file.title]).toEqual(['ldo', 'ldo']);
    expect([result.questions, result.notes, result.unread]).toEqual([[], [], []]);
    expect(result.circuits.map((c) => c.name)).toEqual(['ldo_bench', 'ldo']);
  });

  it('has each transistor on its nodes, with the ties of its mirrors and its pairs', () => {
    expect(lines(file)).toEqual([
      'M0 n IB IB gnd gnd',
      'M9 n net1 IB gnd gnd W=4*M0.W',
      'M1 n net2 VFB net1 gnd',
      'M2 n net3 VREF net1 gnd W=M1.W',
      'M3 p net2 net2 VIN VIN',
      'M4 p net3 net3 VIN VIN W=M3.W',
      'M5 p VG net2 VIN VIN W=2*M3.W',
      'M6 p net4 net3 VIN VIN W=2*M4.W',
      'M7 n net4 net4 gnd gnd',
      'M8 n VG net4 gnd gnd W=M7.W',
      'MP p VOUT VG VIN VIN',
    ]);
  });

  it('has the lengths of the netlist, one for all transistors that match', () => {
    expect(sized(file).map((t) => t.L)).toEqual([
      ...['L_M0', 'L_M0', 'L_M1', 'L_M1', 'L_M3', 'L_M3', 'L_M3', 'L_M3', 'L_M7', 'L_M7', 'L_MP'],
    ]);
    expect(['L_M0', 'L_M1', 'L_M3', 'L_M7', 'L_MP'].map((n) => valueOf(file, n))).toEqual([
      1e-6, 5e-7, 5e-7, 5e-7, 1.5e-7,
    ]);
  });

  it('leaves the gm/ID and the two resistors open, and reports the widths apart', () => {
    for (const t of sized(file)) expect(t.gm_id).toBeUndefined();
    expect(file.params!.filter((p) => p.value === undefined)).toEqual([
      { name: 'R1', owner: 'choice', unit: 'ohm' },
      { name: 'R2', owner: 'choice', unit: 'ohm' },
    ]);
    expect(result.stated.M9).toEqual({ model: 'sky130_fd_pr__nfet_01v8', W: 4e-6, nf: 4 });
    expect(result.stated.MP).toEqual({ model: 'sky130_fd_pr__pfet_01v8', W: 2e-3, nf: 400 });
  });

  it('has the finger widths of the netlist, one for all transistors that match', () => {
    expect(file.Wf).toBeUndefined();
    expect(sized(file).map((t) => t.Wf)).toEqual([
      ...['Wf_M0', 'Wf_M0', 'Wf_M1', 'Wf_M1', 'Wf_M3', 'Wf_M3', 'Wf_M3', 'Wf_M3', 'Wf_M7', 'Wf_M7'],
      'Wf_MP',
    ]);
    expect(['Wf_M0', 'Wf_M1', 'Wf_M3', 'Wf_M7', 'Wf_MP'].map((n) => valueOf(file, n))).toEqual([
      1e-6, 4e-6, 4e-6, 2e-6, 5e-6,
    ]);
  });

  it('takes the sources as voltages, and the other parts of the test bench with their mark', () => {
    expect(file.ports).toEqual(['VIN', 'VOUT', 'VREF', 'IB']);
    expect(file.imposed).toEqual({ VIN: 'Vin', VREF: 'Vref' });
    expect(file.elements).toEqual([
      { name: 'R1', kind: 'R', between: ['VFB', 'VOUT'], value: 'R1' },
      { name: 'R2', kind: 'R', between: ['VFB', 'gnd'], value: 'R2' },
      { name: 'Ibias', kind: 'I', between: ['VIN', 'IB'], value: 'Ibias', testbench: true },
      { name: 'Iload', kind: 'I', between: ['VOUT', 'gnd'], value: 'Iload', testbench: true },
      { name: 'C1', kind: 'C', between: ['VOUT', 'net1_tb'], value: 'C1', testbench: true },
      { name: 'R1_tb', kind: 'R', between: ['net1_tb', 'gnd'], value: 'R1_tb', testbench: true },
    ]);
    expect(file.params!.filter((p) => p.owner === 'spec')).toEqual([
      { name: 'Vin', owner: 'spec', value: 1.8, unit: 'V' },
      { name: 'Vref', owner: 'spec', value: 0.9, unit: 'V' },
      { name: 'Ibias', owner: 'spec', value: 5e-6, unit: 'A' },
      { name: 'Iload', owner: 'spec', value: 0.01, unit: 'A' },
      { name: 'C1', owner: 'spec', value: 4.7e-6, unit: 'F' },
      { name: 'R1_tb', owner: 'spec', value: 0.02, unit: 'ohm' },
    ]);
  });
});

/** An amplifier with five transistors, with a parameter for the width of its inputs. */
const OTA = `.subckt ota inp inn out vdd vss ib wi=2u
M1 x inn tail vss nch W=wi L=0.5u
M2 out inp tail vss nch W=wi L=0.5u
M3 x x vdd vdd pch W=4u L=1u
M4 out x vdd vdd pch W=4u L=1u
M5 ib ib vss vss nch W=1u L=1u
M6 tail ib vss vss nch W=1u L=1u m=2
.ends
${MODELS}`;
/** The source that the sheet has at the port `ib` where nothing else brings the bias current. */
const BIAS = { name: 'I_ib', kind: 'I', between: ['gnd', 'ib'], value: 'I_ib', testbench: true };

describe('a test bench', () => {
  const bench = (text: string): FileSheet => sheet(`title\n${text}\n${OTA}`);

  it('gives the circuit the values of its call', () => {
    const text = `V1 vdd 0 1.8\nX1 a b c vdd 0 d ota wi=6u m=3\nV2 a 0 1\n${OTA}`;
    const { stated } = sheetFromNetlist(`title\n${text}`);
    expect([stated.M1.W, stated.M6.W]).toEqual([18e-6, 6e-6]);
  });

  it('holds a node by a chain of sources, and drops those of 0 V', () => {
    const file = bench(`.param vdd=1.8
Vdd vdd 0 {vdd}
Vss 0 vss 0.5
Vcm cm 0 {vdd/2}
Vac inp cm 0 AC 1
Vos inn inp 1m
Iref vdd ib 10u
X1 inp inn out vdd vss ib ota`);
    expect(file.imposed).toEqual({ inp: 'Vcm', inn: 'Vcm + Vos', vdd: 'Vdd', vss: '-Vss' });
    expect(file.params!.filter((p) => p.unit === 'V').map((p) => [p.name, p.value])).toEqual([
      ['Vcm', 0.9],
      ['Vos', 1e-3],
      ['Vdd', 1.8],
      ['Vss', 0.5],
    ]);
  });

  it('keeps the name of a source of 0 V that moves an input', () => {
    const file = bench(`V1 vdd 0 1.8\nV2 inp 0 0 AC 1\nX1 inp out out vdd 0 ib ota`);
    expect(file.imposed).toEqual({ inp: 'V2', vdd: 'V1', vss: 0 });
    expect(valueOf(file, 'V2')).toBe(0);
  });

  it('joins two ports on one node by a source of 0 V, also through a current probe', () => {
    const calls = [
      'X1 inp out out vdd 0 ib ota\nCL out 0 1p',
      'X1 inp o o vdd 0 ib ota\nCL o 0 1p',
      'V9 out fb 0\nX1 inp fb out vdd 0 ib ota\nCL fb 0 1p',
    ];
    for (const call of calls) {
      const file = bench(`V1 vdd 0 1.8\nV2 inp 0 1\n${call}`);
      expect(file.elements).toEqual([
        { name: 'V_inn_out', kind: 'V', between: ['inn', 'out'], value: 0, testbench: true },
        { name: 'CL', kind: 'C', between: ['out', 'gnd'], value: 'CL', testbench: true },
        BIAS,
      ]);
    }
  });

  it('takes an inductor as a wire at DC, and says so', () => {
    const result = sheetFromNetlist(
      `title\nV1 vdd 0 1.8\nV2 inp 0 1\nL1 out fb 1G\nC1 fb 0 1G\nX1 inp fb out vdd 0 ib ota\n${OTA}`,
    );
    expect(sheetOf(result).elements).toEqual([
      { name: 'L1', kind: 'V', between: ['out', 'inn'], value: 0, testbench: true },
      { name: 'C1', kind: 'C', between: ['inn', 'gnd'], value: 'C1', testbench: true },
      BIAS,
    ]);
    expect(reasons(result)).toEqual([
      'L1 is a wire at DC, so the sheet has a source of 0 V in its place.',
    ]);
  });

  it('keeps the source of a node that only the test bench has', () => {
    const file = bench(
      `V1 vdd 0 1.8\nV2 inp 0 1\nVt term 0 0.9\nRL out term 10k\nX1 inp inn out vdd 0 ib ota`,
    );
    expect(file.elements).toEqual([
      { name: 'RL', kind: 'R', between: ['out', 'term'], value: 'RL', testbench: true },
      { name: 'Vt', kind: 'V', between: ['term', 'gnd'], value: 'Vt', testbench: true },
      BIAS,
    ]);
    expect(file.imposed).toEqual({ inp: 'V2', vdd: 'V1', vss: 0 });
  });

  it('has ground at a port that the circuit joins to ground', () => {
    const { file } = sheetFromNetlist(`title
V1 vdd 0 1.8
V2 in 0 0.7
R1 vdd a 1k
C1 a in 1p
X1 in vdd a a follower
.subckt follower in vdd e f
M1 vdd in f 0 nch W=1u L=1u
V0 0 e 0
.ends
${MODELS}`);
    expect([file!.ports, file!.imposed]).toEqual([
      ['in', 'vdd', 'f'],
      { in: 'V2', vdd: 'V1', f: 0 },
    ]);
    expect(file!.elements!.map((e) => [e.name, 'between' in e && e.between])).toEqual([
      ['R1', ['vdd', 'gnd']],
      ['C1', ['gnd', 'in']],
    ]);
  });

  it('without ground has its reference at the wells, and its sources count from there', () => {
    const file = bench('V1 vdd vss 1.8\nV2 inp vss 1\nX1 inp inn out vdd vss ib ota');
    expect([file.imposed, file.elements]).toEqual([{ inp: 'V2', vdd: 'V1', vss: 0 }, [BIAS]]);
  });

  it('gives the voltages of the ports, and a source of the circuit stays with the circuit', () => {
    const file = sheet(`title
Vdd vdd 0 1.8
Vin in 0 0.5
X1 in out vb vdd biased
.subckt biased in out vb vdd
Vb vdd vb 0.7
Vs in in2 0.1
Vc c 0 0.9
Ve e c 0.2
M1 x in2 0 0 nch W=1u L=1u
M2 y c x 0 nch W=1u L=1u
M3 out e y 0 nch W=1u L=1u
M4 out vb vdd vdd pch W=1u L=1u
.ends
${MODELS}`);
    expect(file.imposed).toEqual({ in: 'Vin', vdd: 'Vdd', c: 'Vc', e: 'Vc + Ve' });
    expect(file.elements).toEqual([
      { name: 'Vb', kind: 'V', between: ['vdd', 'vb'], value: 'Vb' },
      { name: 'Vs', kind: 'V', between: ['in', 'in2'], value: 'Vs' },
    ]);
  });

  it('counts copies in parallel', () => {
    const file = bench(
      `V1 vdd 0 1.8\nR1 out 0 10k m=4\nC1 out 0 1p m=4\nX1 inp inn out vdd 0 ib ota`,
    );
    expect([valueOf(file, 'R1'), valueOf(file, 'C1')]).toEqual([2500, 4e-12]);
  });

  it('is left out where it has another circuit in it, and a note says so', () => {
    const result = sheetFromNetlist(
      `title\nV1 vdd 0 1.8\nX1 a b c vdd 0 d ota\nX2 c b e vdd 0 f ota\n${OTA}`,
      { circuit: 'ota' },
    );
    const file = sheetOf(result);
    expect([file.elements, file.imposed]).toEqual([[BIAS], { vss: 0 }]);
    expect(reasons(result)).toEqual([
      'The test bench has more than one circuit, so the sheet has ota alone.',
      'No node is at ground, so the sheet takes vss as 0 V.',
    ]);
  });
});

describe('a circuit by itself', () => {
  it('has its reference at the wells of the n-channel transistors', () => {
    const result = sheetFromNetlist(OTA);
    expect(sheetOf(result).imposed).toEqual({ vss: 0 });
    expect(reasons(result)).toEqual(['No node is at ground, so the sheet takes vss as 0 V.']);
  });

  it('has a bias current to set at a port with a diode', () => {
    const file = sheet(OTA);
    expect(file.elements).toEqual([BIAS]);
    expect(file.params!.at(-1)).toEqual({ name: 'I_ib', owner: 'spec', unit: 'A' });
    const { left, tooMany } = countStatements(readSheet(file).lines!);
    const places = left.map(({ at }) => `${at.list}/${at.name}`);
    expect(tooMany).toEqual([]);
    expect(places).toContain('params/I_ib');
    expect(places).not.toContain('imposed/ib');
    // At a p-channel diode the current leaves the circuit. The name of the source is a free one.
    const mirror = sheet(`.subckt bias ib out vdd
M1 ib ib vdd vdd pch W=1u L=1u
M2 out ib vdd vdd pch W=1u L=1u
I_ib out 0 1u
.ends
${MODELS}`);
    expect(mirror.elements!.at(-1)).toMatchObject({ name: 'I_ib_2', between: ['ib', 'gnd'] });
  });

  it('has a bias current at the input of a wide-swing mirror, below any number of cascodes', () => {
    for (const cascodes of [1, 2]) {
      const stack = (top: string, bottom: string, at: string): string =>
        cascodes === 1
          ? `MC${at} ${top} vc ${bottom} 0 nch W=1u L=1u`
          : `MC${at} ${top} vc c${at} 0 nch W=1u L=1u\nMD${at} c${at} vd ${bottom} 0 nch W=1u L=1u`;
      const file = sheet(`.subckt mirror ib vc vd out
${stack('ib', 'a', '1')}
M1 a ib 0 0 nch W=4u L=1u
${stack('out', 'b', '2')}
M2 b ib 0 0 nch W=4u L=1u
.ends
${MODELS}`);
      expect(file.elements).toEqual([BIAS]);
      const { lines } = readSheet(file);
      expect(outsideWords(file, lines!).ofElement(file.elements![0] as FileElement)).toBe(
        'bias current',
      );
      const { left, tooMany } = countStatements(lines!);
      expect(tooMany).toEqual([]);
      const places = left.map(({ at }) => `${at.list}/${at.name}`);
      expect(places).toContain('params/I_ib');
      expect(places).not.toContain('imposed/ib');
    }
  });

  it('has no bias current at an output without its load', () => {
    // An open drain, and a common-source stage that drives the gate of the next stage.
    for (const next of ['', 'M2 y out 0 0 nch W=1u L=1u\nM3 y y vdd vdd pch W=1u L=1u']) {
      const file = sheet(`.subckt stage in out vdd
M1 out in 0 0 nch W=1u L=1u
${next}
.ends
${MODELS}`);
      expect(file.elements).toBeUndefined();
    }
  });

  it('has no such source where a part brings the current, or where no diode takes it', () => {
    const at = 'M5 ib ib vss vss nch W=1u L=1u';
    for (const lines of [
      `${at}\nR1 vdd ib 10k`,
      `${at}\nI1 vdd ib 10u`,
      `${at}\nI1 ib vdd -10u`,
      `${at}\nM7 ib x vdd vdd pch W=2u L=1u`,
      `${at}\nQ1 ib x vdd bjt`,
      'M5 y ib vss vss nch W=1u L=1u\nM7 y y vdd vdd pch W=2u L=1u',
    ]) {
      const { elements = [] } = sheet(OTA.replace(at, lines));
      expect(elements.filter((e) => 'testbench' in e)).toEqual([]);
    }
  });

  it('on the top level has its sources as given values, and its other parts as choices', () => {
    const file = sheet(`common source
VDD vdd 0 3
VIN in 0 0.7 AC 1
RD vdd out 10k
RS s 0 {rs}
M1 out in s 0 nch W=10u L=1u
${MODELS}`);
    expect(file.imposed).toEqual({ vdd: 'VDD', in: 'VIN' });
    expect(file.params!.map((p) => [p.name, p.owner, p.value])).toEqual([
      ['VDD', 'spec', 3],
      ['VIN', 'spec', 0.7],
      ['RD', 'choice', 10000],
      ['RS', 'choice', undefined],
      ['L_M1', 'choice', 1e-6],
      ['Wf', 'choice', 1e-5],
    ]);
    expect(file.elements!.some((e) => e.testbench)).toBe(false);
  });

  it('opens its subcircuits, with a name that the sheet can have for each part and node', () => {
    const file = sheet(`.subckt inv a y vdd! wn=1u
Mn y a gnd! gnd! nch W=wn L=100n
XMp y a vdd! vdd! pch W='2*wn' L=100n
.ends
.subckt buf in<0> out+ out- vdd!
X1 in<0> out- vdd! inv
X2 out- out+ vdd! inv wn=4u
R$1 out+ 2 10k
R_1 2 out- 10k
.ends
${MODELS}`);
    expect(file.ports).toEqual(['in_0', 'out_p', 'out_n', 'vdd']);
    expect(lines(file)).toEqual([
      'X1_Mn n out_n in_0 gnd gnd',
      'X1_Mp p out_n in_0 vdd vdd',
      'X2_Mn n out_p out_n gnd gnd',
      'X2_Mp p out_p out_n vdd vdd',
    ]);
    expect(file.elements!.map((e) => [e.name, 'between' in e && e.between])).toEqual([
      ['R_1', ['out_p', 'n2']],
      ['R_1_2', ['n2', 'out_n']],
    ]);
  });

  it('gives each part, node and value a name that an equation can read', () => {
    const file = sheet(`.subckt b in-1 or 2 vdd!
M-1 or in-1 0 0 nch W=1u L=1u
XM#a__b or 2 vdd! vdd! pch W=2u L=1u
R(x) or 0 10k
C1.5 or 0 1p
.ends
${MODELS}`);
    expect(file.transistors!.map((t) => t.name)).toEqual(['M_1', 'M_a_b']);
    expect(file.elements!.map((e) => e.name)).toEqual(['R_x', 'C1_5']);
    expect(file.ports).toEqual(['in_1', 'nor', 'n2', 'vdd']);
  });

  it('gives no name twice', () => {
    const file = sheet(`.subckt b in out
M1 out in 0 0 nch W=1u L=1u
L_M1 out x 1n
C1 in x 1p
XC1 in 0 cap_mim_m3_1 W=5 L=5
.ends
${MODELS}`);
    expect(file.elements!.map((e) => e.name)).toEqual(['L_M1', 'C1', 'C1_2']);
    expect(file.params!.map((p) => p.name)).toEqual(['C1', 'C1_2', 'L_M1_2', 'Wf']);
    expect(sized(file)[0].L).toBe('L_M1_2');
  });

  it('tells each new name that the netlist does not suggest', () => {
    const result = sheetFromNetlist(`V1 vdd 0 1.8
V2 in 0 1
X1 in q vdd b
R9 vdd k 1k
.subckt b in out vdd
XM1 out in 0 0 nch W=1u L=1u
M1 out in 0 0 nch W=1u L=1u
R1 q out 1k
R2 q a-b 1k
R3 a_b 0 1k
.ends
${MODELS}`);
    expect(reasons(result)).toEqual([
      'Node k is k_2 in the sheet, because k means the Boltzmann constant in an equation.',
      'M1 is M1_2 in the sheet, because another part has the name M1.',
      'Node q is q_2 in the sheet, because q means the elementary charge in an equation.',
      'Node a_b is a_b_2 in the sheet, because another node has the name a_b.',
    ]);
    expect(result.notes.map((n) => n.text)).toEqual([
      'R9 vdd k 1k',
      'M1 out in 0 0 nch W=1u L=1u',
      'R1 q out 1k',
      'R3 a_b 0 1k',
    ]);
    const constants = Object.keys(CONSTANT_LABELS);
    const resistors = constants.map((c, i) => `R${i} ${c} 0 1k`);
    const all = sheetFromNetlist(
      ['title', 'M1 a a 0 0 nch W=1u L=1u', ...resistors, MODELS].join('\n'),
    );
    sheetOf(all);
    expect(reasons(all).map((r) => r.replace(/.* means /, ''))).toEqual(
      expect.arrayContaining(['π in an equation.', 'the temperature in an equation.']),
    );
    expect(reasons(all)).toHaveLength(constants.length);
  });

  it('names the model of each transistor only where a type has several', () => {
    const file = sheet(`.subckt a x y vdd
M1 x y 0 0 nch W=1u L=1u
M2 y x 0 0 nlow W=1u L=1u
M3 x y vdd vdd pch W=1u L=1u
.ends
.model nlow nmos
${MODELS}`);
    expect(sized(file).map((t) => t.device)).toEqual(['nch', 'nlow', undefined]);
  });

  it('gives each transistor the table of its model, where the tables are known', () => {
    const { file } = sheetFromNetlist(LDO, {
      device: (model, type) => `${type} table of ${model.slice(-9)}`,
    });
    const devices = sized(file!).map((t) => t.device);
    expect(devices).toHaveLength(11);
    expect([...new Set(devices)]).toEqual(['n table of nfet_01v8', 'p table of pfet_01v8']);
  });

  it('ties a mirror to its diode, or else to its smallest transistor', () => {
    const mirror = (diode: string): string[] =>
      lines(
        sheet(`.subckt a r g o vdd
M1 o g 0 0 nch W=8u L=1u
M2 r ${diode} 0 0 nch W=2u L=1u
M3 g ${diode} 0 0 nch W=2u L=1u m=2
.ends
${MODELS}`),
      ).map((l) => l.split('W=')[1]);
    expect(mirror('g')).toEqual(['2*M3.W', '0.5*M3.W', undefined]);
    expect(mirror('r')).toEqual([undefined, undefined, '2*M2.W']);
  });

  it('ties the stage behind two followers whose wells are at their outputs', () => {
    const followers = (
      wells: [string, string],
    ): string => `.subckt buffer inp inn outp outn vdd vss ib
M1 vdd inp outp ${wells[0]} nch W=8u L=0.5u
M2 vdd inn outn ${wells[1]} nch W=8u L=0.5u
M3 outp ib vss vss nch W=2u L=1u
M4 outn ib vss vss nch W=2u L=1u
M5 vdd outp x vss nch W=4u L=0.5u
M6 vdd outn x vss nch W=4u L=0.5u
M7 x ib vss vss nch W=4u L=1u
M8 ib ib vss vss nch W=2u L=1u
.ends
${MODELS}`;
    for (const wells of [
      ['outp', 'outn'],
      ['vss', 'vss'],
    ] as const)
      expect(sized(sheet(`title\n${followers([...wells])}`)).map((t) => t.W)).toEqual([
        undefined,
        'M1.W',
        'M8.W',
        'M8.W',
        undefined,
        'M5.W',
        '2*M8.W',
        undefined,
      ]);
  });

  it('ties the four switches of a double-balanced mixer, and the two sides of a degenerated pair', () => {
    const mixer = `.subckt mixer rfp rfn lop lon ifp ifn vb vdd vss
M1 a rfp s1 vss nch W=8u L=0.5u
M2 b rfn s2 vss nch W=8u L=0.5u
RS s1 s2 100
M3 ifp lop a vss nch W=4u L=0.2u
M4 ifn lon a vss nch W=4u L=0.2u
M5 ifp lon b vss nch W=4u L=0.2u
M6 ifn lop b vss nch W=4u L=0.2u
M7 s1 vb vss vss nch W=2u L=1u
M8 s2 vb vss vss nch W=2u L=1u
R1 vdd ifp 1k
R2 vdd ifn 1k
.ends
${MODELS}`;
    expect(sized(sheet(`title\n${mixer}`)).map((t) => t.W)).toEqual([
      ...[undefined, 'M1.W'],
      ...[undefined, 'M3.W', 'M4.W', 'M3.W'],
      ...[undefined, 'M7.W'],
    ]);
  });

  it('ties no two transistors that share a supply only, also behind a source', () => {
    const stages = (rail: string): unknown[] =>
      sized(
        sheet(`.subckt a in1 in2 out1 out2 vdd
L1 vdd rail 1n
M1 out1 in1 ${rail} vdd pch W=4u L=1u
M2 out2 in2 ${rail} vdd pch W=4u L=1u
M3 rail in1 0 0 nch W=1u L=1u
.ends
${MODELS}`),
      ).map((t) => t.W);
    expect(stages('vdd')).toEqual([undefined, undefined, undefined]);
    expect(stages('rail')).toEqual([undefined, undefined, undefined]);
  });

  it('ties no two stages of an amplifier that only have loads of one value', () => {
    const widths = (lines: string): unknown[] =>
      sized(sheet(`.subckt a a b vdd vb bias out\n${lines}\n.ends\n${MODELS}`)).map((t) => t.W);
    const stage = (i: number, to: string, load = 'R'): string => `
M${i} x${i} g${i} 0 0 nch W=4u L=1u
${load}${i} vdd x${i} 1k
C${i} x${i} ${to} 1p
RB${i} g${i} bias 100k`;
    expect(widths(stage(1, 'g2') + stage(2, 'out'))).toEqual([undefined, undefined]);
    expect(widths(stage(1, 'g2', 'L') + stage(2, 'out', 'L'))).toEqual([undefined, undefined]);
    expect(widths(stage(1, 'g2') + stage(2, 'g3') + stage(3, 'out'))).toEqual(
      Array(3).fill(undefined),
    );
    const followers = `
M1 vdd a x 0 nch W=4u L=1u
R1 x 0 1k
M2 vdd b y 0 nch W=4u L=1u
R2 y 0 1k`;
    expect(widths(followers)).toEqual([undefined, undefined]);
  });

  it('ties two transistors whose width and length are names without a value', () => {
    const result = sheetFromNetlist(`.subckt a x y inn inp tail
M1 x inn tail 0 nch W={w1} L={l1}
M2 y inp tail 0 nch W={w1} L={l1}
.ends
${MODELS}`);
    const file = sheetOf(result);
    expect(sized(file).map((t) => [t.L, t.W])).toEqual([
      ['L_M1', undefined],
      ['L_M1', 'M1.W'],
    ]);
    expect(file.params).toEqual([{ name: 'L_M1', owner: 'choice', unit: 'm' }]);
    expect(result.stated.M1).toEqual({ model: 'nch', nf: 1 });
    expect(reasons(result)).toEqual([
      'The file gives no value for l1 and w1. Paste the lines that set them.',
    ]);
  });
});

describe('the finger width of a netlist', () => {
  /** A pair and a mirror, with the width and the fingers of each transistor. */
  const pairOnMirror = (m1: string, m2: string, m5: string, m6: string): string =>
    `.subckt a x y inn inp ib vss
M1 x inn tail vss nch L=0.5u ${m1}
M2 y inp tail vss nch L=0.5u ${m2}
M5 ib ib vss vss nch L=1u ${m5}
M6 tail ib vss vss nch L=1u ${m6}
.ends
${MODELS}`;
  const PAIR = 'W=8u nf=2';
  const fingers = (file: FileSheet): unknown[] => [file.Wf, ...sized(file).map((t) => t.Wf)];
  const none = [undefined, undefined, undefined, undefined];

  it('is that of the sheet where all transistors have one', () => {
    const file = sheet(pairOnMirror(PAIR, PAIR, 'W=4u', 'W=16u nf=4 m=2'));
    expect(fingers(file)).toEqual(['Wf', ...none]);
    expect(file.params).toContainEqual({ name: 'Wf', owner: 'choice', value: 4e-6, unit: 'm' });
  });

  it('is that of the first of the transistors that a tie joins, and one that differs has its own', () => {
    const file = sheet(pairOnMirror(PAIR, PAIR, 'W=2u nf=2', 'W=4u nf=2'));
    expect(fingers(file)).toEqual([undefined, 'Wf_M1', 'Wf_M1', 'Wf_M5', 'Wf_M6']);
    expect(['Wf_M1', 'Wf_M5', 'Wf_M6'].map((n) => valueOf(file, n))).toEqual([4e-6, 1e-6, 2e-6]);
  });

  it('stays out where the netlist does not determine it', () => {
    const file = sheet(pairOnMirror(PAIR, PAIR, 'W={w}', 'W=4u nf={n}'));
    expect(fingers(file)).toEqual([undefined, 'Wf_M1', 'Wf_M1', undefined, undefined]);
  });

  const withTables = (text: string, ...widths: number[]): FromNetlist =>
    sheetFromNetlist(text, { facts: () => ({ kind: 'mos', fingers: widths }) });
  const text = pairOnMirror(PAIR, PAIR, 'W=1u', 'W=5u nf=1 m=4');

  it('stays out where no table has it, and a warning says so', () => {
    const warnings = (result: FromNetlist): string[] =>
      result.otherFingers.map((o) =>
        `${o.model}: ${otherFingersText(o)}`.replaceAll('\u00a0', ' '),
      );
    const result = withTables(text, 1e-6, 4.0001e-6);
    expect(fingers(sheetOf(result))).toEqual([undefined, 'Wf_M1', 'Wf_M1', 'Wf_M5', undefined]);
    expect(warnings(result)).toEqual([
      'nch: 5 µm in the netlist, 1 µm and 4 µm in its tables. ' +
        'Load tables for fingers of 5 µm, or draw fingers of about 1 µm or 4 µm.',
    ]);
    // It goes once a table with that width is loaded.
    const now = (...widths: number[]) =>
      otherFingers(sheetOf(result), result.stated, () => widths).map((o) => o.model);
    expect(now(1e-6)).toEqual(['nch']);
    expect(now(1e-6, 5e-6)).toEqual([]);
    const many = withTables(pairOnMirror('W=2u', 'W=3u', 'W=4u', 'W=4u'), 1e-6);
    expect(fingers(sheetOf(many))).toEqual([undefined, ...none]);
    expect(warnings(many)).toEqual([
      'nch: 2 µm to 4 µm in the netlist, 1 µm in its tables. ' +
        'Load tables for fingers of 2 µm to 4 µm, or draw fingers of about 1 µm.',
    ]);
    const without = withTables(text);
    expect(fingers(sheetOf(without))).toEqual([undefined, ...none]);
    expect(warnings(without)).toEqual([
      'nch: 1 µm to 5 µm in the netlist, and it has no table. ' +
        'Load tables for fingers of 1 µm to 5 µm.',
    ]);
  });

  it('is that of a near table, or of one that no other number of fingers brings nearer', () => {
    const found = (size: string, ...widths: number[]): [unknown, number] => {
      const result = withTables(pairOnMirror('W=1u', 'W=1u', 'W=1u', size), ...widths);
      const file = sheetOf(result);
      const name = sized(file).at(-1)!.Wf ?? file.Wf;
      return [
        name === undefined ? undefined : valueOf(file, String(name)),
        result.otherFingers.length,
      ];
    };
    // The netlist that the tool writes draws 25.2 µm as 24 fingers of 1.05 µm, and 1.4 µm as one finger.
    expect(found('W=1.05u m=24', 1e-6)).toEqual([1e-6, 0]);
    expect(found('W=1.4u', 1e-6)).toEqual([1e-6, 0]);
    expect(found('W=1.4u m=4', 1e-6)).toEqual([undefined, 1]);
    expect(found('W=0.4u', 1e-6)).toEqual([undefined, 1]);
    expect(found('W=8u nf=2', 1e-6, 3.5e-6, 5e-6)).toEqual([3.5e-6, 0]);
  });

  it('gives the number of fingers with the width of the netlist', () => {
    const wide = { ...table, meta: { ...table.meta, W: 4e-6 } };
    const result = sheetFromNetlist(`.subckt a out in vdd
M1 out in 0 0 nch L=0.5u W=8u nf=2 m=3
R1 vdd out 1k
.ends
.model nch nmos`);
    expect(result.stated.M1).toEqual({ model: 'nch', W: 24e-6, nf: 6 });
    const file = sheetOf(result);
    const { lines } = readSheet({
      ...file,
      imposed: { vdd: 1.2, in: 0.5 },
      transistors: [{ ...sized(file)[0], W: result.stated.M1.W }],
    });
    expect(runSheet(lines!, wide).values.M1__nf).toBeCloseTo(6, 9);
  });
});

describe('the drawing of a netlist', () => {
  /** The parts of a sheet without its test bench, each with its nodes. */
  const inSheet = ({ transistors = [], elements = [] }: FileSheet): string[] => [
    ...transistors.map((t) => [t.name, t.d, t.g, t.s, t.b].join(' ')),
    ...elements
      .filter((e) => !e.testbench)
      .map((e) => [e.name, ...('between' in e ? e.between : Object.values(e.nodes))].join(' ')),
  ];
  const others = `.subckt mix in out vdd
M1 out in 0 0 nch W=1u L=1u
M2 vdd in out vdd pch W=1u L=1u
M3 out out vdd vdd pch W=1u L=1u m=0
Vp x out 0
R1 x y 1k
R2 y y 1k
C1 y 0 1p
D1 0 in clamp
Q1 0 in x pnp
X1 in out 0 sense
.ends
${MODELS}`;

  it.each([
    ['an amplifier', OTA],
    ['an LDO with its test bench', LDO],
    ['parts of every kind', others],
  ])('has the parts and the nodes of its sheet: %s', (_, text) => {
    const file = sheet(text);
    const circuit = circuitFromNetlist(text);
    const drawn = circuit.parts.map((p) => {
      const nodes =
        'between' in p
          ? p.between
          : 'terminals' in p
            ? p.terminals.map((t) => t.node)
            : 'c' in p
              ? [p.c, p.b, p.e]
              : [p.d, p.g, p.s, p.b];
      return [p.name.replace(/^X([MR])/, '$1'), ...nodes].join(' ');
    });
    expect(drawn.sort()).toEqual(inSheet(file).sort());
    expect([...circuit.ports].sort()).toEqual([...file.ports!].sort());
    expect(faultsOf(drawCircuit(circuit), circuit)).toEqual([]);
  });
});

describe('a part that is no transistor in use', () => {
  const result = sheetFromNetlist(`.subckt a in out vdd vss
M1 out in vss vss nch W=1u L=1u
M2 vdd in out vdd pch W=1u L=1u
M3 vss vss vss vss nch W=1u L=1u
M4 out vss vss vss nch W=3u L=1u m=2
M5 out in out vss nch W=1u L=1u
D1 vss in clamp
Q1 vdd in out npn
X1 in out 0 sense
R1 out out 1k
.ends
${MODELS}`);
  const file = sheetOf(result);

  it('is left out where all its ends are on one node', () => {
    expect(reasons(result)).toEqual([
      'M2 has its drain at its body, so its drain and its source are exchanged.',
      'M3 has its drain, gate and source on one node, so it is left out.',
      'M5 has its drain and its source on one node, so it is a capacitor.',
      'R1 has both ends on one node, so it is left out.',
    ]);
  });

  it('has a transistor without a current with the sizes of the netlist', () => {
    expect(sized(file).slice(-2)).toEqual([
      {
        ...{ name: 'M4', type: 'n', d: 'out', g: 'vss', s: 'vss', b: 'vss' },
        ...{ region: 'none', L: 'L_M4', Wf: 'Wf_M4', W: 'W_M4' },
      },
      {
        ...{ name: 'M5', type: 'n', d: 'out', g: 'in', s: 'out', b: 'vss' },
        ...{ region: 'none', L: 'L_M5', Wf: 'Wf_M5', W: 'W_M5' },
      },
    ]);
    expect([valueOf(file, 'W_M4'), valueOf(file, 'W_M5')]).toEqual([6e-6, 1e-6]);
  });

  it('does not change the ties of the others', () => {
    const more = `MC1 vdd x vdd vdd pch W=4u L=1u
MC2 vss ib vss vss nch W=1u L=1u
MD tail inp tail vss nch W=2u L=0.5u
M1 x inn`;
    const widths = (text: string): Record<string, unknown> =>
      Object.fromEntries(sized(sheet(text)).map((t) => [t.name, t.W]));
    expect(widths(OTA.replace('M1 x inn', more))).toEqual({
      ...{ MC1: 'W_MC1', MC2: 'W_MC2', MD: 'W_MD' },
      ...widths(OTA),
    });
  });

  it('is left out where it has zero copies', () => {
    const none = sheetFromNetlist(`.subckt a in out vdd
M1 out in 0 0 nch W=1u L=1u
M2 g g vdd vdd pch W=1u L=1u m=0
M3 out g vdd vdd pch W=1u L=1u
R1 out 0 1k m=0
D1 0 in clamp m=0
.ends
${MODELS}`);
    const sheet = sheetOf(none);
    expect(lines(sheet)).toEqual(['M1 n out in gnd gnd', 'M3 p out g vdd vdd']);
    expect(sheet.elements).toBeUndefined();
    expect(reasons(none)).toEqual(
      ['M2', 'R1', 'D1'].map((n) => `${n} has zero copies, so it is left out.`),
    );
  });

  it('is an unsupported component where the sheet has no law for it', () => {
    expect(file.elements).toEqual([
      {
        ...{ name: 'D1', kind: 'unsupported', model: 'clamp' },
        nodes: { anode: 'vss', cathode: 'in' },
      },
      {
        ...{ name: 'Q1', kind: 'unsupported', model: 'npn' },
        nodes: { c: 'vdd', b: 'in', e: 'out' },
      },
      {
        ...{ name: 'X1', kind: 'unsupported', model: 'sense' },
        nodes: { 1: 'in', 2: 'out', 3: 'gnd' },
      },
    ]);
  });

  it('has the names of the ports where the file gives them', () => {
    const { file: named } = sheetFromNetlist(`.subckt esd pad vss
.ends
.subckt amp in out vdd vss
XE in vss esd
M1 out in vss vss nch W=1u L=1u
M2 out in vdd vdd pch W=1u L=1u
.ends
${MODELS}`);
    expect(named!.elements).toEqual([
      { name: 'XE', kind: 'unsupported', model: 'esd', nodes: { pad: 'in', vss: 'vss' } },
    ]);
  });
});

describe('a model that the file and the tool do not know', () => {
  const text = `.subckt amp in out vdd
XM1 out in 0 0 core_n l=0.18 w=4 nf=2
XM2 out out vdd vdd core_p l=0.18 w=8 nf=2
.ends`;

  it('gives a question for what is not known, and no sheet', () => {
    const open = sheetFromNetlist(text);
    expect(open.file).toBeUndefined();
    expect(open.questions.map((q) => [q.ask, q.model, q.parts])).toEqual([
      ['channel', 'core_n', ['XM1']],
      ['unit', 'core_n', ['XM1']],
      ['width', 'core_n', ['XM1']],
      ['channel', 'core_p', ['XM2']],
      ['unit', 'core_p', ['XM2']],
      ['width', 'core_p', ['XM2']],
    ]);
  });

  it('gives the sheet when the answers come', () => {
    const facts = (model: string): SpiceModelFacts => ({
      polarity: model === 'core_p' ? 'p' : 'n',
      unit: 1e-6,
      width: 'one-finger',
    });
    const result = sheetFromNetlist(text, { facts });
    expect(lines(sheetOf(result))).toEqual(['M1 n out in gnd gnd', 'M2 p out out vdd vdd']);
    expect(result.stated).toEqual({
      M1: { model: 'core_n', W: 8e-6, nf: 2 },
      M2: { model: 'core_p', W: 16e-6, nf: 2 },
    });
  });
});

describe('any text', () => {
  it('gives a sheet of each library circuit, whose ties hold for its sizes', () => {
    const facts = (m: string): SpiceModelFacts => ({ polarity: m === 'pmos' ? 'p' : 'n' });
    let ties = 0;
    for (const { file: name, doc } of loadLibrary()) {
      const whole = resolveSheetRefs(doc, REFS).doc;
      const net = sizedNetlist(whole, runSheet(whole, table));
      if (!net.circuit) continue;
      const result = sheetFromNetlist(spiceText(net), { facts });
      const file = sheetOf(result);
      expect([name, result.questions, result.unread]).toEqual([name, [], []]);
      expect(file.transistors).toHaveLength(
        net.devices.reduce((n, d) => n + (d.sized ? d.placements.length : 0), 0),
      );
      const widthOf = (t: string): number => result.stated[t].W!;
      for (const t of sized(file)) {
        const [, times = '1', of] = /^(?:([\d.e-]+)\*)?(\w+)\.W$/.exec(String(t.W ?? '')) ?? [];
        if (of === undefined) continue;
        ties++;
        expect(widthOf(t.name) / widthOf(of), `${name} ${t.name}`).toBeCloseTo(Number(times), 4);
      }
    }
    expect(ties).toBeGreaterThan(30);
  });

  it('gives a sheet that reads, or a reason, however it is damaged', () => {
    const next = numbersFrom(7);
    const pick = (n: number): number => Math.floor(next() * n);
    const seeds = [LDO, `title\nV1 vdd 0 1\nX1 a b c vdd 0 d ota\nL1 b c 1\n${OTA}`];
    let made = 0;
    for (let i = 0; i < 400; i++) {
      const damaged = seeds[i % seeds.length].split('\n');
      for (let k = 0; k <= pick(4); k++) {
        const at = pick(damaged.length);
        const words = damaged[at].split(' ');
        const other = damaged[pick(damaged.length)].split(' ');
        const way = pick(4);
        if (way === 0) damaged.splice(at, 1);
        else if (way === 1) damaged.splice(at, 0, damaged[pick(damaged.length)]);
        else if (way === 2) words.splice(pick(words.length), 1);
        else words[pick(words.length)] = other[pick(other.length)];
        if (way > 1) damaged[at] = words.join(' ');
      }
      const result = sheetFromNetlist(damaged.join('\n'));
      if (result.file) {
        sheetOf(result);
        made++;
      } else expect(result.questions.length + result.unread.length).toBeGreaterThan(0);
    }
    expect(made).toBeGreaterThan(200);
  });

  it('without a circuit gives no sheet', () => {
    for (const text of ['', 'only a title', '* a comment', '.end'])
      expect(sheetFromNetlist(text).file).toBeUndefined();
    expect(sheetFromNetlist(OTA, { circuit: 'other' }).file).toBeUndefined();
  });
});
