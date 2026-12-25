// Lines of a netlist that already runs: what is read from them, which table each model belongs to, the
// models at another corner, and the netlist that the export writes by them.

import { describe, expect, it } from 'vitest';
import { resolveSheetRefs, runSheet } from '../sheet';
import { REFS, atHalfMicron, wideTable } from '../sheet/library.fixtures';
import { SIMULATORS, type Simulator } from '../sheet/simulators';
import { sizedNetlist, spiceText, type SpiceTextOptions } from '../sheet/spice';
import {
  loadedFile,
  cornerNamed,
  modelsAtCorner,
  processLines,
  type ProcessLines,
  type ProcessTable,
} from './processlines';

const N: ProcessTable = { name: 'nfet_lv', polarity: 'n', lengths: [0.18e-6, 2e-6] };
const P: ProcessTable = { ...N, name: 'pfet_lv', polarity: 'p' };
const TABLES = [N, P];

const SPECTRE = [
  'M7 (net3 net1 0 0) nmos_lv_ckt l=180n w=2u nf=1 multi=1',
  'M9 (net3 net2 vdd vdd) pmos_lv_ckt l=180n w=4u nf=1 multi=1',
  'include "/pdk/mypdk/models/top.scs" section=tt',
];
const HSPICE = [
  'X1 d g s b nch_mac l=180n w=1u nf=1 multi=1',
  'X2 d g s b pch_mac l=180n w=1u nf=1 multi=1',
  ".lib '/pdk/models/top.l' tt",
];
const modelsOf = (r: ProcessLines): Record<string, string | undefined> =>
  Object.fromEntries([...r.tables].map(([name, t]) => [name, t.transistor?.model]));
const read = (
  lines: string | readonly string[],
  simulator: Simulator = 'spectre',
  tables = TABLES,
  picked = {},
): ProcessLines =>
  processLines(typeof lines === 'string' ? lines : lines.join('\n'), simulator, tables, picked);

describe('three lines of a process', () => {
  it('give the transistors and the models of each table', () => {
    const r = read(SPECTRE);
    expect(r).toMatchObject({
      missing: [],
      transistors: SPECTRE.slice(0, 2),
      models: [SPECTRE[2]],
    });
    expect(r).toMatchObject({ asked: [], choices: new Map() });
    expect(r.fault).toBeUndefined();
    expect(r.tables.get('nfet_lv')).toEqual({
      transistor: {
        model: 'nmos_lv_ckt',
        card: { letter: 'M', names: { L: 'l', W: 'w', fingers: 'nf', copies: 'multi' }, unit: 1 },
        leftOut: [],
      },
      models: SPECTRE[2],
      unread: [],
    });
    expect(modelsOf(read(HSPICE, 'hspice'))).toEqual({ nfet_lv: 'nch_mac', pfet_lv: 'pch_mac' });
    expect(modelsOf(read(HSPICE, 'ngspice'))).toEqual({ nfet_lv: 'nch_mac', pfet_lv: 'pch_mac' });
  });

  it('can be a part of them, and the rest is missing', () => {
    expect(read('')).toMatchObject({ missing: ['nfet_lv', 'pfet_lv'], models: [] });
    expect(read('').fault).toBeUndefined();
    const one = read(SPECTRE.slice(0, 1));
    expect(one).toMatchObject({ missing: ['pfet_lv'], models: [] });
    expect(one.fault).toBeUndefined();
  });

  it('keep the letter case of the parameters in Spectre, where it counts', () => {
    const line = 'NM0 (d g s b) nmos L=180n W=(2u) NF=1 M=1 \\\n  Sa=0.2u';
    const t = read(line, 'spectre', [N]).tables.get('nfet_lv')!.transistor!;
    expect(t.card.names).toEqual({ L: 'L', W: 'W', fingers: 'NF', copies: 'M' });
    expect(t.leftOut).toEqual(['sa']);
    const spice = read('M1 d g s b nmos L=180n W=2u M=1', 'hspice', [N]).tables.get('nfet_lv')!;
    expect(spice.transistor!.card.names).toEqual({ L: 'l', W: 'w', copies: 'm' });
  });

  it('are in microns where a bare length fits the table only so', () => {
    const unit = (l: string): number | undefined =>
      read(`M1 (d g s b) nmos l=${l} w=1`, 'spectre', [N]).tables.get('nfet_lv')!.transistor?.card
        .unit;
    expect(['0.18', '(0.5)', '180n', '(180n)', '1.8e-07'].map(unit)).toEqual([1e-6, 1e-6, 1, 1, 1]);
  });
});

describe('a whole netlist', () => {
  it('gives the first line of each transistor model, and each line that loads models', () => {
    const r = read(
      `// Generated for: spectre
simulator lang=spectre
global 0 vdd!
parameters wp=4u l=2u
include "/pdk/top.scs" section=tt
include "/pdk/res.scs" section=tt
subckt inv a y vdd vss
    M0 (y a vss vss) nch l=60n w=200n m=1 nf=1 \\
        sd=200n ad=9e-15
    M1 (y a vdd vdd) pch l=60n w=400n m=1 nf=1
ends inv
I0 (in out vdd! 0) inv
I1 (in out vdd! 0) inv l=60n w=1u
M2 (out in 0 0) nch l=90n w=1u m=2 nf=1
R0 (out 0) resistor r=1K
C0 (out 0) rppoly l=2u w=2u
V0 (vdd! 0) vsource dc=1.2 type=dc
simulator lang=spice
.lib 'x.l' ss
M5 d g s b nother l=1u w=1u
simulator lang=spectre
tran tran stop=1u errpreset=moderate`,
      'spectre',
      [
        { ...N, lengths: [60e-9, 1e-6] },
        { ...P, lengths: [60e-9, 1e-6] },
      ],
    );
    expect(r.transistors).toEqual([
      'M0 (y a vss vss) nch l=60n w=200n m=1 nf=1 sd=200n ad=9e-15',
      'M1 (y a vdd vdd) pch l=60n w=400n m=1 nf=1',
    ]);
    expect(r.models).toEqual([
      'include "/pdk/top.scs" section=tt',
      'include "/pdk/res.scs" section=tt',
    ]);
    expect(modelsOf(r)).toEqual({ nfet_lv: 'nch', pfet_lv: 'pch' });
    expect(r.fault).toBeUndefined();
  });

  it('is read in SPICE too, with its title and its blocks passed over', () => {
    const r = read(
      `Miller OTA test bench for gain
.option post
.lib "/pdk/top.l" tt
.subckt ota inp inn out vdd
XM1 out inp 0 0 nch l=0.18u w=1u
+ nf=1 m=1
XM2 out inn vdd vdd pch l=0.18u w=1u
.ends
X1 a b c vdd ota
X2 a b c vdd ota w=3 l=1
XC1 a b 0 0 moscap_25 l=1u w=1u
Rload out 0 1k
.end`,
      'hspice',
    );
    expect(r.transistors).toHaveLength(3);
    // A model that names no channel type can be the one of either table.
    expect(Object.fromEntries(r.choices)).toEqual({
      nfet_lv: ['nch', 'moscap_25'],
      pfet_lv: ['pch', 'moscap_25'],
    });
  });
});

describe('the model of a table', () => {
  const lines = (...models: string[]): string =>
    models.map((m, i) => `M${i} (d g s b) ${m} l=180n w=1u`).join('\n');
  const of = (models: string[], tables: ProcessTable[], picked = {}) => {
    const r = read(lines(...models), 'spectre', tables, picked);
    expect(r.asked).toEqual([...r.choices.keys()].filter((t) => modelsOf(r)[t] === undefined));
    return { models: modelsOf(r), choices: Object.fromEntries(r.choices), missing: r.missing };
  };
  const N2 = { ...N, name: 'nfet_hv' };

  it('is asked where two models have its channel type, and the answer is taken', () => {
    const two = ['nmos_lv_ckt', 'nmos_ulv_ckt', 'pmos_lv_ckt'];
    expect(of(two, TABLES)).toEqual({
      models: { nfet_lv: undefined, pfet_lv: 'pmos_lv_ckt' },
      choices: { nfet_lv: two.slice(0, 2) },
      missing: [],
    });
    expect(of(two, TABLES, { nfet_lv: 'nmos_ulv_ckt' })).toMatchObject({
      models: { nfet_lv: 'nmos_ulv_ckt', pfet_lv: 'pmos_lv_ckt' },
      choices: { nfet_lv: two.slice(0, 2) },
    });
    // An answer about a model that no line has any more does not count.
    expect(of(two, TABLES, { nfet_lv: 'gone' }).choices).toEqual({ nfet_lv: two.slice(0, 2) });
  });

  it('is asked where two tables have the channel type of one model', () => {
    expect(of(['nmos_a'], [N, N2]).choices).toEqual({ nfet_lv: ['nmos_a'], nfet_hv: ['nmos_a'] });
  });

  it('is the one with the name of the table', () => {
    expect(of(['NFET_LV', 'nfet_hv', 'nfet_x'], [N, N2]).models).toEqual({
      nfet_lv: 'NFET_LV',
      nfet_hv: 'nfet_hv',
    });
  });

  it('is asked where its name tells no channel type', () => {
    expect(of(['n18'], [N])).toMatchObject({ choices: { nfet_lv: ['n18'] }, missing: [] });
  });

  it('is asked where the only model is already the one of another table', () => {
    const r = of(['nmos_a'], [N2], { nfet_lv: 'nmos_a' });
    expect(r).toMatchObject({ models: { nfet_hv: undefined }, choices: { nfet_hv: ['nmos_a'] } });
  });
});

describe('a text that cannot be used', () => {
  const faultOf = (text: string, simulator: Simulator = 'spectre') => read(text, simulator).fault;

  it('names the line and what it has not', () => {
    const [n, p, load] = SPECTRE;
    expect(faultOf([n, p.replace('l=180n ', ''), load].join('\n'))).toEqual({
      line: 2,
      reason: 'M9 has no length l.',
    });
    expect(faultOf([n, p.replace('w=4u ', '')].join('\n'))).toEqual({
      line: 2,
      reason: 'M9 has no width w.',
    });
    expect(faultOf(`${n}\nM9 (a b c) pmos l=1u w=1u`)).toEqual({
      line: 2,
      reason: 'M9 needs four nodes and a model.',
    });
    expect(faultOf('M1 (d g s b) nmos l=lmin w=1u')).toEqual({
      line: 1,
      reason: 'The length lmin is not a number.',
    });
    expect(faultOf('M1 (d g s b) nmos l=300 w=1')).toEqual({
      line: 1,
      reason: 'The unit of the length 300 is not known. Write a length that the table has.',
    });
    expect(faultOf('\n* a\nM1 d g s b nch', 'hspice')).toEqual({
      reason: 'The text has no transistor line and no line that loads models.',
    });
    expect(faultOf('hello')).toEqual({
      reason: 'The text has no transistor line and no line that loads models.',
    });
  });

  it('is no fault where another line of the model can be used, or nothing is missing', () => {
    const bad = 'M8 (d g s b) nmos_lv_ckt l=lmin w=1u';
    expect(faultOf([bad, ...SPECTRE].join('\n'))).toBeUndefined();
    expect(read([bad, ...SPECTRE]).transistors).toEqual(SPECTRE.slice(0, 2));
    expect(faultOf([bad.replace('_lv_', '_hv_'), ...SPECTRE].join('\n'))).toBeUndefined();
  });

  it('names the word that only another simulator reads, and uses nothing', () => {
    const spice = read(HSPICE);
    expect(spice.fault).toEqual({ word: '.lib', of: ['hspice', 'ngspice'] });
    expect(spice).toMatchObject({ transistors: [], models: [] });
    for (const simulator of ['hspice', 'ngspice'] as const) {
      expect(faultOf(SPECTRE.join('\n'), simulator)).toEqual({ word: 'include', of: ['spectre'] });
      expect(faultOf('// x\nsimulator lang=spectre\nglobal 0', simulator)).toEqual({
        word: 'simulator lang=spectre',
        of: ['spectre'],
      });
    }
  });
});

describe('the models at another corner', () => {
  const at = (line: string | string[], to = 'ss'): readonly string[] | undefined =>
    modelsAtCorner([line].flat(), 'tt', to);

  it('have the name of that corner in the place of the other one', () => {
    expect(at(SPECTRE[2])).toEqual(['include "/pdk/mypdk/models/top.scs" section=ss']);
    expect(at(HSPICE[2])).toEqual([".lib '/pdk/models/top.l' ss"]);
    expect(at('.LIB "/pdk/top.l" TT')).toEqual(['.LIB "/pdk/top.l" SS']);
    expect(at(".include '/pdk/corners/tt.spice'")).toEqual([".include '/pdk/corners/ss.spice'"]);
    // The section is the corner, so a folder with the same name stays.
    expect(at(".lib '/home/tt/top.l' tt")).toEqual([".lib '/home/tt/top.l' ss"]);
    expect(at(".include '/home/tt/corners/tt.spice'")).toEqual([
      ".include '/home/tt/corners/ss.spice'",
    ]);
    expect(at(".lib '/pdk/top.l' mos_tt")).toEqual([".lib '/pdk/top.l' mos_ss"]);
    expect(at('include "/pdk/models_tt.scs"')).toEqual(['include "/pdk/models_ss.scs"']);
    expect(at(SPECTRE[2], 'TT')).toEqual([SPECTRE[2]]);
  });

  it('are not known where the corner is no word of its own', () => {
    expect(at(".lib '/pdk/top.l' mostt")).toBeUndefined();
    expect(at('include "/pdk/tt25.scs"')).toBeUndefined();
    expect(at('include "/pdk/models.scs"')).toBeUndefined();
    // A table can name no corner.
    expect(at(SPECTRE[2], '')).toBeUndefined();
    expect(modelsAtCorner([SPECTRE[2]], '', 'tt')).toBeUndefined();
  });

  it('are not known where one of several lines may be of the first corner only', () => {
    expect(at([HSPICE[2], ".lib '/pdk/top.l' res_typ"])).toBeUndefined();
    expect(at([HSPICE[2], ".include '/pdk/tt25.inc'"])).toBeUndefined();
    // A file without a section and without the corner in its name is the same at each corner.
    expect(at([".include '/pdk/design.inc'", HSPICE[2]])).toEqual([
      ".include '/pdk/design.inc'",
      ".lib '/pdk/models/top.l' ss",
    ]);
  });
});

describe('the corner that lines which load models name', () => {
  const at = (line: string | string[], ...corners: string[]): string | undefined =>
    cornerNamed([line].flat(), corners);

  it('is in the section, and otherwise in the last folder or the file name', () => {
    expect(at(SPECTRE[2])).toBe('tt');
    expect(at('.LIB "/pdk/top.l" FF')).toBe('ff');
    expect(at(".lib 'cornerMOSlv.lib' mos_tt")).toBe('tt');
    expect(at('include "/pdk/top.scs" section=top-ss')).toBe('ss');
    expect(at('include "/pdk/corners/tt.scs"')).toBe('tt');
    expect(at('include "/pdk/models_tt.scs"')).toBe('tt');
    expect(at('include "/fs/pdk/tt/top.scs"')).toBe('tt');
  });

  it('is none for a word inside another one, for a folder before the last one, and beside a section', () => {
    expect(at('include "/pdk/top.scs"')).toBeUndefined();
    expect(at('include "/pdk/top.scs" section=typ')).toBeUndefined();
    expect(at('include "/pdk/attic.scs"')).toBeUndefined();
    expect(at('include "/fs/pdk/top.scs"')).toBeUndefined();
    expect(at('include "/pdk/ff/top.scs" section=mos')).toBeUndefined();
  });

  it('is the first of the given corners, and as it is written there', () => {
    expect(at(SPECTRE[2], 'TT')).toBe('TT');
    expect(at('include "/pdk/top.scs" section=cold', '', 'Cold')).toBe('Cold');
    expect(at([SPECTRE[2], 'include "/pdk/top.scs" section=ss'], 'ss')).toBe('ss');
    // A longer name is another corner.
    expect(at('include "/pdk/top.scs" section=ss_hot', 'ss', 'ss_hot')).toBe('ss_hot');
  });
});

it('names the file and the section that a line loads', () => {
  expect(
    [SPECTRE[2], HSPICE[2], '.include /a/b/tt.spice', '.lib "C:\\pdk\\top.l" tt'].map(loadedFile),
  ).toEqual(['top.scs, tt', 'top.l, tt', 'tt.spice', 'top.l, tt']);
});

describe('the netlist written by these lines', () => {
  const table = wideTable();
  const doc = resolveSheetRefs(atHalfMicron('otas/five-transistor-ota.json'), REFS).doc;
  const net = sizedNetlist(doc, runSheet(doc, table));
  const written = (
    simulator: Simulator,
    lines: readonly string[],
    options: SpiceTextOptions = {},
    of = net,
  ): string[] => {
    const given = processLines(lines.join('\n'), simulator, TABLES);
    return spiceText(of, {
      simulator,
      model: (d) => (d.polarity === 'p' ? 'pfet_lv' : 'nfet_lv'),
      pdk: () => 'mypdk',
      lines: (d) => given.tables.get(d.polarity === 'p' ? 'pfet_lv' : 'nfet_lv'),
      temp: 27,
      ...options,
    })
      .split('\n')
      .map((l) => l.replace(/(?<=\S) +/g, ' '));
  };

  it('is in the language of Spectre', () => {
    const text = written('spectre', SPECTRE, { operatingPoint: true });
    const statements = text.filter((l) => !l.startsWith('//'));
    const size = String.raw`l=0\.5u w=[\d.]+u nf=1 multi=\d+`;
    expect(statements).toEqual([
      'simulator lang=spectre',
      'global 0',
      SPECTRE[2],
      'set1 options temp=27',
      ...[
        String.raw`Mbias \(vbn vbn 0 0\) nmos_lv_ckt`,
        String.raw`Mtail \(tail vbn 0 0\) nmos_lv_ckt`,
        String.raw`Min \(out vinn tail 0\) nmos_lv_ckt`,
        String.raw`Mldr \(mir mir vdd vdd\) pmos_lv_ckt`,
        String.raw`Minr \(mir vinp tail 0\) nmos_lv_ckt`,
        String.raw`Mld \(out mir vdd vdd\) pmos_lv_ckt`,
      ].map((l) => expect.stringMatching(new RegExp(`^${l} ${size}$`))),
      'CCL (out 0) capacitor c=2p',
      'Iiref (vdd vbn) isource dc=20u',
      'Vvdd (vdd 0) vsource dc=1.8',
      'Vvinp (vinp 0) vsource dc=1.1 mag=1',
      'Vloop_out (out_ref 0) vsource dc=900m',
      'Lloop_out (out out_loop) inductor l=1T',
      'Cloop_out (out_loop 0) capacitor c=1T',
      expect.stringMatching(/^Vvinn \(vinn_dc 0\) vsource dc=1\.1\d+$/),
      'Eloop_out (vinn vinn_dc out_loop out_ref) vcvs gain=1k',
      ...['mir', 'out', 'tail', 'vbn', 'vdd', 'vinn', 'vinp'].map((w) =>
        expect.stringMatching(new RegExp(`^nodeset ${w}=[\\d.]+m?$`)),
      ),
      'op1 dc oppoint=screen',
      'ac1 ac start=1 stop=10G dec=20',
      '',
    ]);
    const comments = text.filter((l) => l.startsWith('//'));
    expect(comments[0]).toBe('// 5T OTA, sized on characterization tables');
    expect(comments.some((l) => l.startsWith('// Mtail operating point: id='))).toBe(true);
    expect(Math.max(...comments.map((l) => l.length))).toBeLessThanOrEqual(80);
    expect(comments.join(' ')).not.toMatch(/process:|no models|spiceinit/);
  });

  it('is in SPICE for HSPICE, without the control block of ngspice', () => {
    const hspice = written('hspice', HSPICE);
    const ngspice = written('ngspice', HSPICE);
    const upTo = (lines: string[]): string[] =>
      lines.slice(0, lines.indexOf('.op')).filter((l) => !l.startsWith('*'));
    expect(upTo(hspice)).toEqual(upTo(ngspice));
    expect(hspice.slice(hspice.indexOf('.op'))).toEqual([
      '.op',
      '.ac dec 20 1 10G',
      '.meas ac av_db find vdb(out) at=1',
      '.meas ac f_unity when vdb(out)=0',
      '.end',
      '',
    ]);
    expect(hspice.join('\n')).not.toMatch(/ngspice|spiceinit|\.control/);
    expect(hspice).toContain(HSPICE[2]);
    expect(hspice.filter((l) => l.startsWith('XM'))).toHaveLength(6);
  });

  it('has another name for a node whose name is a word of the simulator', () => {
    const NAMES: Record<string, string> = { tail: 'save', vbn: 'save_2', out: 'M_PI', mir: 'To' };
    const named = JSON.parse(
      JSON.stringify(net).replace(/"(tail|vbn|out|mir)"/g, (_, w: string) => `"${NAMES[w]}"`),
    ) as typeof net;
    const text = written('spectre', SPECTRE, {}, named);
    const lines = text.filter((l) => !l.startsWith('//')).join('\n');
    expect(lines).toMatch(/^Msave \(save_3 save_2 0 0\) /m);
    expect(lines).toMatch(/^Min \(M_PI_2 vinn save_3 0\) /m);
    expect(lines).toContain('\nCCL (M_PI_2 0) capacitor');
    expect(lines).toContain('\nLloop_M_PI (M_PI_2 M_PI_loop) inductor');
    expect(lines).toMatch(/^nodeset save_3=/m);
    // Spectre reads letter case, so `To` is no word of it.
    expect(lines).toMatch(/^Mldr \(To To vdd vdd\) /m);
    expect(lines).not.toMatch(/(?<=[ (])(save|M_PI)(?=[ )=])/);
    expect(text.join(' ').replace(/ \/\/ +/g, ' ')).toMatch(
      /nodes: (M_PI is M_PI_2, save is save_3|save is save_3, M_PI is M_PI_2) in this netlist, because Spectre reserves these words/,
    );
    // SPICE has no such words, and the nodes of most sheets have none of Spectre.
    expect(written('hspice', HSPICE, {}, named).join('\n')).toMatch(/^XMsave save save_2 0 0 /m);
    expect(written('spectre', SPECTRE).join('\n')).not.toContain('nodes:');
  });

  it('has the names of the tables where no line is given', () => {
    const text = written('spectre', []);
    expect(text.join(' ').replace(/ \/\/ +/g, ' ')).toContain(
      'process: no line of mypdk names these transistors, so each has the name of its table, and no models are loaded',
    );
    expect(text).toContainEqual(
      expect.stringMatching(/^Mtail \(tail vbn 0 0\) nfet_lv l=0\.5u w=[\d.]+u m=\d+$/),
    );
    expect(text.some((l) => l.startsWith('include'))).toBe(false);
  });

  it('writes large values with the suffixes of the simulator', () => {
    const { part } = SIMULATORS.spectre;
    const value = (x: number): string =>
      part({ kind: 'R', name: 'R1', nodes: ['a', '0'], value: x })[3];
    expect([2e3, 2e6, 2e9, 2e12, 2e-3, 2e-12].map(value)).toEqual([
      'r=2k',
      'r=2M',
      'r=2G',
      'r=2T',
      'r=2m',
      'r=2p',
    ]);
    const spice = SIMULATORS.hspice.part({ kind: 'R', name: 'R1', nodes: ['a', '0'], value: 2e6 });
    expect(spice).toEqual(['R1', 'a', '0', '2meg']);
  });
});
