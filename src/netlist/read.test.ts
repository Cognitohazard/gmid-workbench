// The first half of the netlist reader: the lines of a file as statements, words and numbers, the
// circuits that it holds, and the promise that no line of it goes missing.

import { describe, expect, it } from 'vitest';
import { standardProblems } from '../sheet/describe';
import { spiceNumberOf, statements, wordsOf } from './text';
import { readSpice } from './read';
import type { Definition, SpiceFile } from './types';

const reasons = (f: SpiceFile): [number, string][] => f.unread.map((u) => [u.line, u.reason]);
/** The reasons, each held to the standard of the texts on the screen. */
const checked = (f: SpiceFile): [number, string][] => {
  for (const u of f.unread) expect(standardProblems(u.reason), u.reason).toEqual([]);
  return reasons(f);
};

describe('the lines of a file', () => {
  it('joins the lines that continue a statement, over comments and empty lines', () => {
    const text =
      'title\nM1 d g\n* a comment\n\n+ s b nch $ the model\n+ w=1u ; the width\nR1 a b 1k // load';
    expect(statements(text)).toEqual([
      { line: 1, text: 'title' },
      { line: 2, text: 'M1 d g s b nch w=1u' },
      { line: 7, text: 'R1 a b 1k' },
    ]);
  });

  it('reads the commented header that xschem writes for the top circuit, with its own continuation', () => {
    const text =
      '** sch_path: amp.sch\n**.subckt amp inp\n*+ inn out\n*.ipin inp\nR1 inp out 1k\n**.ends';
    expect(statements(text)).toEqual([
      { line: 2, text: '**.subckt amp inp inn out' },
      { line: 5, text: 'R1 inp out 1k' },
    ]);
  });

  it('keeps an expression in one word, with or without spaces around the equals sign', () => {
    expect(wordsOf("M1 d,g s b nch W = 'a + b' L={2 * l}")).toEqual([
      { text: 'M1' },
      { text: 'd' },
      { text: 'g' },
      { text: 's' },
      { text: 'b' },
      { text: 'nch' },
      { key: 'w', text: "'a + b'" },
      { key: 'l', text: '{2 * l}' },
    ]);
    expect(wordsOf('R1 a b {r*(2}')).toBeUndefined();
  });

  it('reads the numbers of SPICE: m is milli, meg is mega, and a unit changes nothing', () => {
    const cases: [string, number | undefined][] = [
      ['1pF', 1e-12],
      ['10MEGohm', 1e7],
      ['1M', 1e-3],
      ['1.5kohm', 1500],
      ['1F', 1e-15],
      ['-.5e-3', -5e-4],
      ['3v', 3],
      // Simulators read these in different ways, or they are no number.
      ['4k7', undefined],
      ['1x', undefined],
      ['nch', undefined],
    ];
    for (const [text, value] of cases)
      if (value === undefined) expect(spiceNumberOf(text), text).toBeUndefined();
      else expect(spiceNumberOf(text), text).toBeCloseTo(value, 20);
  });
});

/** An amplifier and its testbench, as xschem writes them. */
const BENCH = `** sch_path: /home/designer/tb.sch
**.subckt tb
V1 VDD GND 1.8
V2 inp GND 0.9
x1 VDD inp out out GND amp
C1 out GND 1p
**** begin user architecture code
.lib /pdk/models/process.lib tt
.param cl = 1p
.save all
.control
op
let m1 = @m.x1.m1[gm]
.endc
**** end user architecture code
**.ends

* expanding   symbol:  amp.sym # of pins=5
.subckt amp VDD inp inn out VSS
*.ipin inp
XM1 out inp tail VSS sky130_fd_pr__nfet_01v8 L=0.5 W=2 nf=1 mult=1 m=1
XM2 n1 inn tail VSS sky130_fd_pr__nfet_01v8 L=0.5 W=2 nf=1 mult=1 m=1
R1 VDD out 10k m=1
R2 VDD n1 10k m=1
I1 tail VSS 10u
.ends

.GLOBAL GND
.end
`;

describe('the circuits of a file', () => {
  it('lists each with its ports, its transistors and what it calls, and proposes the amplifier of a testbench', () => {
    const f = readSpice(BENCH);
    expect(f.circuits).toEqual([
      { name: 'tb', top: true, ports: [], transistors: 2, calls: ['amp'] },
      { name: 'amp', ports: ['VDD', 'inp', 'inn', 'out', 'VSS'], transistors: 2, calls: [] },
    ]);
    expect(f.proposed).toBe('amp');
    const path = '/pdk/models/process.lib';
    expect(f.files).toEqual([{ line: 8, text: `.lib ${path} tt`, path, library: true }]);
    // .lib, .save, the four lines from .control to .endc, and .end.
    expect(f.unused).toBe(7);
    expect(checked(f)).toEqual([]);
  });

  it('proposes the circuit that no other calls, or the top level where it has transistors itself', () => {
    const cells =
      '.subckt inv a y vdd vss\nM1 y a vdd vdd pch w=2u l=1u\nM2 y a vss vss nch w=1u l=1u\n.ends\n' +
      '.subckt buf a y vdd vss\nX1 a n vdd vss inv\nX2 n y vdd vss inv\n.ends\n';
    expect(readSpice(`cells\n${cells}`).proposed).toBe('buf');
    const top = readSpice(`cells\n${cells}V1 vdd 0 1\nX1 a y vdd 0 buf\nM3 y y 0 0 nch w=1u l=1u`);
    expect(top.circuits.map((c) => [c.name, c.transistors])).toEqual([
      ['', 5],
      ['inv', 2],
      ['buf', 4],
    ]);
    expect(top.proposed).toBe('');
    expect(readSpice('only a title').proposed).toBeUndefined();
    // Without a transistor, it is the first circuit that has parts.
    const filter = `.subckt esd pad vss\n.ends\n.subckt rc a b\nR1 a b 1k\n.ends`;
    expect(readSpice(filter)).toMatchObject({ proposed: 'rc', candidates: [] });
  });

  it('names every circuit that the file can be about', () => {
    const circuit = (name: string, body = 'M1 p p 0 0 nch w=1u l=1u'): string =>
      `.subckt ${name} p\n${body}\n.ends\n`;
    const about = (body: string): string[] => readSpice(`t\n${body}`).candidates;
    const both = circuit('a') + circuit('b');
    // A testbench around one circuit stands for that circuit.
    expect(readSpice(BENCH).candidates).toEqual(['amp']);
    expect(about(`${both}V1 x 0 1\nX1 x a`)).toEqual(['a', 'b']);
    // One around two can be meant as a whole, and so can each of them.
    expect(about(`${both}V1 x 0 1\nX1 x a\nX2 x b`)).toEqual(['', 'a', 'b']);
    expect(about(`${both}V1 x 0 1\nX1 x a\nX2 x b\nM1 x x 0 0 nch`)).toEqual(['']);
    expect(about(circuit('a') + circuit('amp', 'X1 p a'))).toEqual(['amp']);
    expect(about(both + circuit('divider', 'R1 p 0 1k'))).toEqual(['a', 'b']);
    // Two that call each other: the one with the most transistors.
    expect(about(circuit('a', 'X1 p b') + circuit('b', 'M1 p p 0 0 nch\nX1 p a'))).toEqual(['a']);
    expect(about('R1 x 0 1k')).toEqual([]);
  });

  it('counts the commands of every simulator as lines that describe no circuit', () => {
    const f = readSpice('t\nM1 a a 0 0 nch w=1u l=1u\n.backanno\n.lin\n.protect\n.unprotect\n.END');
    expect([f.unread, f.unused, f.unusedLines]).toEqual([[], 5, [3, 4, 5, 6, 7]]);
  });

  it('finds a subcircuit defined inside another from there only', () => {
    const f = readSpice(
      'nested\n.subckt a p\n.subckt b q\nM1 q q 0 0 nch w=1u l=1u\n.ends\nX1 p b\n.ends\nX2 n a\nX3 n b',
    );
    expect(f.circuits.map((c) => [c.name, c.transistors, c.calls])).toEqual([
      ['', 1, ['a']],
      ['a', 1, ['b']],
    ]);
  });

  it('counts a circuit that calls itself once, and still returns', () => {
    const f = readSpice('loop\n.subckt a p\nM1 p p 0 0 nch w=1u l=1u\nX1 p a\n.ends');
    expect(f.circuits).toEqual([{ name: 'a', ports: ['p'], transistors: 1, calls: ['a'] }]);
    expect(f.proposed).toBe('a');
  });
});

describe('what the reader cannot use is listed with its reason', () => {
  it('names each line and says why', () => {
    const f = readSpice(`every line that is not read
M1 d g s nch w=1u l=1u
M2 d g s b x nch w=1u l=1u
M3 d g s b nch w=1u l=1u and more
R1 a
R2 a b 1k rp 2k
C1 a b {c
V1 a
Q1 c b e
E1 a
A1 [a b] d1
X4 d g / s b nch w=1u l=1u
X5
3 a b
.foo bar
.param a = 5 * 3
.ends
.if (a > 1)
R3 a b 1
.endif
,,
=
= 3
.param = 3`);
    expect(checked(f)).toEqual([
      [2, 'M1 needs four nodes and a model.'],
      [3, 'M2 needs four nodes and a model.'],
      [4, 'The word and after the parameters is not understood.'],
      [5, 'R1 needs two nodes.'],
      [6, 'R2 has more than two nodes, a value and a model.'],
      [7, 'A parenthesis, a brace or a quotation mark is not closed.'],
      [8, 'V1 needs two nodes.'],
      [9, 'Q1 needs 3 nodes and a model.'],
      [10, 'E1 needs 2 nodes.'],
      [11, 'A component of type A is not read.'],
      [12, 'A slash can stand only before the name of a subcircuit. Remove the slash.'],
      [13, 'X5 needs the name of a subcircuit.'],
      [14, 'The line does not start with the name of a component.'],
      [15, 'The statement .foo is not known.'],
      [16, 'The word * is not understood. Put an expression in quotation marks.'],
      [17, 'This line closes a subcircuit, and none is open.'],
      [
        19,
        'The line stands between .if and .endif, which are not read. Keep only the lines that apply.',
      ],
      [21, 'The line does not start with the name of a component.'],
      [22, 'The line does not start with the name of a component.'],
      [23, 'The line does not start with the name of a component.'],
      [24, 'A parameter needs a name.'],
    ]);
  });

  it('reports a component on the first line, which SPICE takes as the title', () => {
    const reason =
      'SPICE takes the first line as the title. If it is a component, put a line above it.';
    for (const first of ['M1 d g s b nch w=1u l=1u', 'R1 a b 10k', 'V1 vdd 0 1.8'])
      expect(checked(readSpice(`${first}\nR2 a 0 1k`)), first).toEqual([[1, reason]]);
    // Without a size or a value, a node that the other parts use too tells a component.
    for (const first of ['M1 out in 0 0 nx', 'M1 vdd in a a nx', 'R1 a vdd', 'X1 in A buffer'])
      expect(checked(readSpice(`${first}\nR2 a b 1k`)), first).toEqual([[1, reason]]);
    for (const first of [
      'Two stage amplifier',
      'Miller OTA version 2',
      'C2 ladder cell',
      'M1 and M2 form the pair',
      '* R1 a b 10k',
    ])
      expect(checked(readSpice(`${first}\nR2 a 0 1k`)), first).toEqual([]);
    // A file made to be included has no title: its first line is a statement.
    expect(readSpice('.subckt a p\nR1 p 0 1k\n.ends').circuits).toHaveLength(1);
  });

  it('reports a subcircuit that the file defines twice, or does not close', () => {
    const f = readSpice(
      't\n.subckt a p\nR1 p 0 1\n.ends\n.subckt A p\nR1 p 0 2\n.ends\n.subckt b p\nR1 p 0 3',
    );
    expect(checked(f)).toEqual([
      [5, 'The file defines A twice, and the first definition is used.'],
      [8, 'The subcircuit b has no .ends line. Add it after its last part.'],
    ]);
  });

  it('reports a file that a subcircuit reads its parts from, and no library of a process', () => {
    const f = readSpice(`t
.include cells.spice
.subckt a p
.include parts.spice
.include /pdk/sky130A/libs.ref/cells/spice/cells.spice
.lib models.lib tt
.ends`);
    expect(checked(f)).toEqual([
      [4, 'This line reads parts from another file. Paste them in its place.'],
    ]);
    expect(f.files.map((x) => [x.line, x.library])).toEqual([
      [2, undefined],
      [4, undefined],
      [5, true],
      [6, true],
    ]);
  });

  it('lists one line of a Spectre netlist, and reads no part of it', () => {
    const f = readSpice(`// Library name: amp
simulator lang=spectre
global 0
subckt amp in out
M0 (out in 0 0) nch w=1u l=1u
ends amp`);
    expect(checked(f)).toEqual([
      [2, 'This is a Spectre netlist, which is not read yet. Write the netlist as SPICE.'],
    ]);
    expect([f.circuits, f.proposed]).toEqual([[], undefined]);
  });

  it('lets no component go missing: each is a part or is listed', () => {
    // One line of every letter in several forms, most of them wrong for most letters.
    const forms = [
      'a b',
      'a b 1k',
      'a b c d mod',
      'a b c d e mod w=1 l=1',
      'a b c mod off',
      'a (b',
    ];
    const lines = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].flatMap((l) =>
      forms.map((f, i) => `${l}${i} ${f}`),
    );
    const f = readSpice(['every type of component', ...lines].join('\n'));
    const seen = (d: Definition): number[] => [...d.parts, ...d.unread].map((x) => x.line);
    expect(seen(f.root).sort((a, b) => a - b)).toEqual(lines.map((_, i) => i + 2));
    checked(f);
  });
});
