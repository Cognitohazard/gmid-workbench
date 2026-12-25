// The second half of the netlist reader: one circuit of a file as a flat list of parts on nodes, with
// sizes in SI units, and what it asks or notes where the file does not determine them.

import { describe, expect, it } from 'vitest';
import { standardProblems } from '../sheet/describe';
import { spiceModelFacts, type SpiceModelFacts } from '../sheet/spiceprocess';
import { spiceCircuit } from './circuit';
import { readSpice } from './read';
import type { CircuitValue, SpiceCircuit } from './types';

const NFET = 'sky130_fd_pr__nfet_01v8';
/** The models of a process that the reader does not know, as a designer would answer for them. */
const facts = (m: string): SpiceModelFacts | undefined =>
  spiceModelFacts(m) ??
  { nch: { polarity: 'n' as const, unit: 1 }, pch: { polarity: 'p' as const, unit: 1 } }[
    m.toLowerCase()
  ];

/** Open a circuit of a file written without its title line, and hold its remarks to the standard of
 *  the texts on the screen. */
function opened(body: string, name = '', known = facts): SpiceCircuit {
  const c = spiceCircuit(readSpice(`title\n${body}`), name, known)!;
  for (const r of [...c.unread, ...c.notes])
    expect(standardProblems(r.reason), r.reason).toEqual([]);
  expect(c.complete).toBe(!c.unread.length);
  return c;
}
const notes = (c: SpiceCircuit): string[] => c.notes.map((n) => n.reason);
const near = (v: CircuitValue | undefined, value: number): void => {
  expect(v?.value).toBeDefined();
  expect(v!.value! / value).toBeCloseTo(1, 9);
};

describe('the nodes of a circuit', () => {
  it('have one key for every spelling, and keep the first spelling as the name', () => {
    const c = opened('M1 Out in 0 GND nch w=1u l=1u\nM2 OUT in VDD vdd pch w=1u l=1u');
    expect(c.nodes).toEqual([
      { key: 'out', name: 'Out' },
      { key: 'in', name: 'in' },
      { key: '0', name: '0' },
      { key: 'vdd', name: 'VDD' },
    ]);
    expect(c.transistors.map((t) => t.nodes)).toEqual([
      { d: 'out', g: 'in', s: '0', b: '0' },
      { d: 'out', g: 'in', s: 'vdd', b: 'vdd' },
    ]);
  });

  it('carry the path of the calls that lead to them, and a port is the node outside', () => {
    const c = opened(
      `.subckt pair a b
M1 a mid 0 0 nch w=1u l=1u
M2 b Mid 0 0 nch w=1u l=1u
.ends
.subckt amp In Out
X1 In n1 pair
XB n1 Out pair
.ends`,
      'AMP',
    );
    expect(c.name).toBe('amp');
    expect(c.ports).toEqual(['in', 'out']);
    expect(c.nodes.map((n) => [n.key, n.name])).toEqual([
      ['in', 'In'],
      ['out', 'Out'],
      ['n1', 'n1'],
      ['x1.mid', 'X1.mid'],
      ['0', '0'],
      ['xb.mid', 'XB.mid'],
    ]);
    expect(c.transistors.map((t) => [t.name, t.nodes.d, t.nodes.g, t.line])).toEqual([
      ['X1.M1', 'in', 'x1.mid', 3],
      ['X1.M2', 'n1', 'x1.mid', 4],
      ['XB.M1', 'n1', 'xb.mid', 3],
      ['XB.M2', 'out', 'xb.mid', 4],
    ]);
  });

  it('are one node everywhere where the file makes them global, over a port of the same name', () => {
    const c = opened(
      '.global VDD\n.subckt r2 p vdd\nR1 p vdd 1k\n.ends\nX1 out vddl r2\nX2 out VDD r2\nX3 b vddl r2',
    );
    expect(c.elements.map((e) => e.between)).toEqual([
      ['out', 'vdd'],
      ['out', 'vdd'],
      ['b', 'vdd'],
    ]);
    expect(notes(c)).toEqual(['vdd is a global node, so r2 uses it in place of its port vdd.']);
  });

  it('are read from the CDL form, with a slash and with the global nets of a schematic editor', () => {
    const c = opened(
      `.SUBCKT inv A / Y
MP Y A vdd! vdd! pch W=2u L=100n
MN Y A gnd! gnd! nch W=1u L=100n
.ENDS
.SUBCKT buf A / Y
XI0 A n / inv
XI1 n Y / inv
.ENDS
XB in out / buf
.model nch nmos
.model pch pmos`,
      '',
    );
    expect(c.unread).toEqual([]);
    expect(c.transistors.map((t) => [t.name, ...Object.values(t.nodes)])).toEqual([
      ['XB.XI0.MP', 'xb.n', 'in', 'vdd!', 'vdd!'],
      ['XB.XI0.MN', 'xb.n', 'in', '0', '0'],
      ['XB.XI1.MP', 'out', 'xb.n', 'vdd!', 'vdd!'],
      ['XB.XI1.MN', 'out', 'xb.n', '0', '0'],
    ]);
  });

  it('keep a port whose name ends like that of a global net', () => {
    const c = opened('.subckt r2 p vdd!\nR1 p vdd! 1k\n.ends\nX1 out vddl r2');
    expect(c.elements.map((e) => e.between)).toEqual([['out', 'vddl']]);
  });
});

describe('the sizes of a transistor', () => {
  it('are in metres, by the unit that its process writes them in', () => {
    const [sky, gf] = opened(
      `XM1 d g s b ${NFET} L=0.5 W=2 nf=1\nXM2 d g s b pfet_03v3 L=0.28u W=10u nf=2 m=3`,
    ).transistors;
    near(sky.L, 0.5e-6);
    near(sky.W, 2e-6);
    expect([sky.polarity, sky.copies.value, sky.fingers.value]).toEqual(['n', 1, 1]);
    near(gf.L, 0.28e-6);
    near(gf.W, 10e-6);
    expect([gf.polarity, gf.copies.value, gf.fingers.value]).toEqual(['p', 3, 2]);
    expect(gf.L!.text).toBe('0.28u');
  });

  it('follow the parameters of the file, and those that a call gives', () => {
    const c = opened(`.param wn=2 ratio='wn * 4'
.subckt mir in out w1=1 l1={0.5*2}
XM1 in in 0 0 ${NFET} l={l1} w={w1}
XM2 out in 0 0 ${NFET} l=l1 w='w1*ratio'
.ends
X1 a b mir w1={wn+1}
X2 a c mir`);
    expect(c.transistors.map((t) => Number((t.W!.value! * 1e6).toFixed(6)))).toEqual([3, 24, 1, 8]);
    for (const t of c.transistors) near(t.L, 1e-6);
  });

  it('take the last value where a file gives a parameter twice, as ngspice does', () => {
    near(opened('.param w=1u\nM1 a a 0 0 nch w={w} l=1u\n.param w=3u').transistors[0].W, 3e-6);
  });

  it('take the value of a call over a .param line inside the subcircuit, as ngspice does', () => {
    const c = opened(`.subckt line p
.param r1=9k
R1 p 0 {r1}
.ends
.subckt both p r1=5k
.param r1=9k
R1 p 0 {r1}
.ends
X1 a line r1=2k
X2 a line
X3 a both r1=2k
X4 a both`);
    expect(c.elements.map((e) => e.value?.value)).toEqual([2e3, 9e3, 2e3, 9e3]);
    expect(notes(c)).toEqual([]);
  });

  it('stay without a number where a call reads a name that the subcircuit has too', () => {
    const c = opened(`.param b=7k c=4k w=3k
.subckt z p a=1k b=2k
R1 p 0 {a}
R2 p 0 {b+a}
.ends
.subckt same p a=1k c=4k
R1 p 0 {a}
.ends
.subckt own p w=1k
R1 p 0 {w}
.ends
.subckt default p w={w}
R1 p 0 {w}
.ends
X1 n z a={b}
X2 n z a={b} b={c}
X3 n z a={c}
X4 n same a={c}
X5 n own w={w}
X6 n default`);
    expect(c.elements.map((e) => [e.name, e.value?.value, e.value?.text])).toEqual([
      // ngspice reads a as 2k, the b of the subcircuit, and other simulators read it as 7k.
      ['X1.R1', undefined, 'a of X1'],
      ['X1.R2', undefined, '2000+(a of X1)'],
      ['X2.R1', undefined, 'a of X2'],
      ['X2.R2', undefined, '4000+(a of X2)'],
      ['X3.R1', 4e3, '{a}'],
      ['X3.R2', 6e3, '{b+a}'],
      ['X4.R1', 4e3, '{a}'],
      ['X5.R1', 3e3, '{w}'],
      ['X6.R1', 3e3, '{w}'],
    ]);
    expect(notes(c)).toEqual([
      'X1 sets a from a name that z has too. Use another name in one of them.',
      'X2 sets a from a name that z has too. Use another name in one of them.',
    ]);
  });

  it('are scaled by the scale option, except in a process that states its own unit', () => {
    const c = opened(`.option scale=1u\nXM1 a a 0 0 ${NFET} W=2 L=1\nM2 a a 0 0 custom w=2 l=1`);
    for (const t of c.transistors) near(t.W, 2e-6);
  });

  it('count every m on the way, and not the m that a subcircuit uses itself', () => {
    const c = opened(`.subckt cell a
M1 a a 0 0 nch w=1u l=1u m=2
.ends
.subckt own a m=1
M1 a a 0 0 nch w=1u l=1u m={m}
.ends
.subckt two a
X1 a cell m=3
.ends
X1 a two m=4
X2 a own m=5`);
    expect(c.transistors.map((t) => [t.name, t.copies.value])).toEqual([
      ['X1.X1.M1', 24],
      ['X2.M1', 5],
    ]);
  });

  it('stay without a number where the file gives none, and equal texts are equal sizes', () => {
    const c = opened(
      `XM1 a a 0 0 ${NFET} L={l1} W={2*W1} m={k*2}\nXM2 b a 0 0 ${NFET} L=l1 W={2*w1}\nXM3 c a 0 0 ${NFET} L={L1} W=3`,
    );
    const [a, b, d] = c.transistors;
    expect(a.L).toEqual({ text: 'l1' });
    expect([b.L, d.L]).toEqual([a.L, a.L]);
    expect(a.W).toEqual(b.W);
    expect(a.copies.value).toBeUndefined();
    near(d.W, 3e-6);
    expect(notes(c)).toEqual([
      'The file gives no value for k, l1 and 1 other name. Paste the lines that set them.',
    ]);
    expect(c.notes[0].missing).toEqual(['k', 'l1', 'w1']);
    expect(c.complete).toBe(true);
    expect(notes(opened('R1 a 0 {r}'))).toEqual([
      'The file gives no value for r. Paste the line that sets it.',
    ]);
    expect(notes(opened('R1 a 0 {r+s}'))).toEqual([
      'The file gives no value for r and s. Paste the lines that set them.',
    ]);
  });

  it('have the meaning that SPICE gives them, where an equation of a sheet has another', () => {
    const c = opened(`.param a=2 b=0
R1 p 0 {a > 1 || b > 1 ? 10M : 1}
R2 p 0 {a > 1 && !b ? 10MEG : 1}
R3 p 0 {!(a > 1) ? 1 : 1K}
R4 p 0 {log(a)}
R5 p 0 {!(!a > b) ? 1 : 2}`);
    const want = [1e-2, 1e7, 1e3, Math.log(2), 1];
    c.elements.forEach((e, i) => expect(e.value!.value! / want[i]).toBeCloseTo(1, 12));
  });

  it('stay without a number where SPICE and the app could calculate them differently', () => {
    const c = opened(`.param a={-2^2} b={b+1}
XM1 a a 0 0 ${NFET} L=1 W={a+5}
XM2 a a 0 0 ${NFET} L=1 W={b}
XM3 a a 0 0 ${NFET} L=1 W={agauss(1,2,3)}
XM4 a a 0 0 ${NFET} L=4k7 W={max(1,2)}`);
    expect(c.transistors.map((t) => t.W?.value === undefined)).toEqual([true, true, true, false]);
    expect(c.transistors[3].L).toEqual({ text: '4k7' });
    expect(notes(c)[0]).toBe(
      'The app cannot calculate W of XM1 from its expression. Write it as a number.',
    );
    expect(c.notes).toHaveLength(4);
  });

  it('are withheld where the process has no such size', () => {
    const c = opened('XM1 a a 0 0 nfet_03v3 L=0.28 W=10u');
    expect(c.transistors[0].L).toEqual({ text: '0.28' });
    near(c.transistors[0].W, 10e-6);
    expect(notes(c)).toEqual(['L=0.28 is no size of this process. Check the units of XM1.']);
  });

  it('give one note for each model whose sizes have the wrong unit', () => {
    const c = opened(
      [1, 2, 3, 4, 5, 6, 7, 8]
        .map((i) => `XM${i} a a 0 0 ${NFET} L=1u W=4u`)
        .concat('XM9 a a 0 0 sky130_fd_pr__pfet_01v8 L=1u W=4')
        .join('\n'),
    );
    expect(notes(c)).toEqual([
      'L=1u is no size of this process. Check the units of XM1, XM2, XM3, XM4, XM5, XM6 and 2 others.',
      'L=1u is no size of this process. Check the units of XM9.',
    ]);
  });

  it('count one transistor where only mult is given, and say so', () => {
    const c = opened(`XM1 a a 0 0 ${NFET} L=1 W=1 mult=4\nXM2 a a 0 0 ${NFET} L=1 W=1 mult=4 m=4`);
    expect(c.transistors.map((t) => t.copies.value)).toEqual([1, 4]);
    expect(notes(c)).toEqual([
      'XM1 has mult and no m, so it is one transistor. Write m for parallel copies.',
    ]);
    const two = opened(`XM1 a a 0 0 ${NFET} L=1 W=1 mult=4\nXM2 a a 0 0 ${NFET} L=1 W=1 mult=2`);
    expect(notes(two)).toEqual([
      'XM1 and XM2 have mult and no m, so each is one transistor. Write m for parallel copies.',
    ]);
  });
});

describe('what the file does not say about a model is a question', () => {
  const body = `X1 a a 0 0 fancy l=0.15 w=2 ng=2 xtra=1\nX2 b a 0 0 fancy l=0.15 w=2 ng=1\nX3 b a 0 0 FANCY l=0.3 w=2`;

  it('asks once for each model, and withholds what depends on the answer', () => {
    const c = opened(body);
    expect(c.questions).toEqual([
      { ask: 'channel', model: 'fancy', parts: ['X1', 'X2', 'X3'] },
      { ask: 'unit', model: 'fancy', parts: ['X1', 'X2', 'X3'], example: '0.15' },
      { ask: 'width', model: 'fancy', parts: ['X1'] },
    ]);
    for (const t of c.transistors) {
      expect(t.polarity).toBeUndefined();
      expect([t.L!.value, t.W!.value]).toEqual([undefined, undefined]);
    }
    expect(notes(c)).toEqual(['X1 has the parameter xtra, and the tool does not use it.']);
  });

  it('uses the answers, given as facts about the model', () => {
    const answer = (width: SpiceModelFacts['width']) => () =>
      ({ polarity: 'p', unit: 1e-6, width }) as const;
    const total = opened(body, '', answer('all-fingers'));
    expect(total.questions).toEqual([]);
    expect(total.transistors.map((t) => t.polarity)).toEqual(['p', 'p', 'p']);
    near(total.transistors[0].W, 2e-6);
    const each = opened(body, '', answer('one-finger'));
    near(each.transistors[0].W, 4e-6);
    near(each.transistors[1].W, 2e-6);
  });

  it('takes the unit that puts the length into the range of the table', () => {
    const known = (min: number, max: number) => () =>
      ({ polarity: 'n', width: 'all-fingers', lengths: [min, max] }) as const;
    const read = opened(body, '', known(0.15e-6, 2e-6));
    expect(read.questions).toEqual([]);
    near(read.transistors[0].L, 0.15e-6);
    near(read.transistors[2].W, 2e-6);
    // The length of X3 is in the range, and that of the others is not.
    const asked = opened(body, '', known(0.18e-6, 2e-6));
    expect(asked.questions.map((q) => [q.ask, q.parts])).toEqual([['unit', ['X1', 'X2']]]);
  });

  it('asks nothing that a .model line answers', () => {
    const c = opened(
      `.model mn nmos level=54\n.model mp.1 pmos level=54\nM1 a a 0 0 mn w=2u l=1u nf=2\nM2 a a 0 0 MP w=1u l=1u`,
    );
    expect(c.questions).toEqual([]);
    expect(c.transistors.map((t) => t.polarity)).toEqual(['n', 'p']);
    near(c.transistors[0].W, 2e-6);
  });

  it('takes a call on four nodes without a length and a width as another part', () => {
    const c = opened('X1 a b 0 0 block\nX2 a b 0 0 dev l=1u w=1u', '', (m) =>
      m === 'dev' ? { kind: 'other' } : undefined,
    );
    expect(c.transistors).toEqual([]);
    expect(c.others.map((o) => [o.name, o.kind, o.model, o.nodes])).toEqual([
      ['X1', 'X', 'block', ['a', 'b', '0', '0']],
      ['X2', 'X', 'dev', ['a', 'b', '0', '0']],
    ]);
  });
});

describe('the other parts of a circuit', () => {
  it('are elements with a value, where the reader knows the type', () => {
    const c = opened(`.param rl=10k
R1 a b rl
R2 a b {rl/2} m=2
R3 a b r=1k tc1=0
R4 a b rmodel w=1u l=5u
C1 a b 1pF
C2 a b cmim 2p
L1 a b 1n
XC3 a b sky130_fd_pr__cap_mim_m3_1 W=10 L=10 MF=1 m=1
XR5 a b w sky130_fd_pr__res_high_po_0p35 L=10 mult=1 m=1`);
    expect(c.elements.map((e) => [e.name, e.kind, e.value?.value, e.model])).toEqual([
      ['R1', 'R', 10e3, undefined],
      ['R2', 'R', 5e3, undefined],
      ['R3', 'R', 1e3, undefined],
      ['R4', 'R', undefined, 'rmodel'],
      ['C1', 'C', expect.closeTo(1e-12, 20), undefined],
      ['C2', 'C', expect.closeTo(2e-12, 20), 'cmim'],
      ['L1', 'L', expect.closeTo(1e-9, 18), undefined],
      ['XC3', 'C', undefined, 'sky130_fd_pr__cap_mim_m3_1'],
      ['XR5', 'R', undefined, 'sky130_fd_pr__res_high_po_0p35'],
    ]);
    expect(c.elements[1].copies.value).toBe(2);
    expect(c.elements[8]).toMatchObject({ between: ['a', 'b'], body: ['w'] });
  });

  it('are sources with their DC value, marked where an analysis moves them', () => {
    const c = opened(`V1 a 0 1.8
V2 a 0 dc 0.9 ac 1
V3 a 0 ac 1
V4 a 0 sin(0 1 1k)
V5 a 0 pwl(0, 0, {t, 1
V6 a 0
V7 a 0 0 ac 0
V8 a 0 0
I1 a 0 10u pulse(0 1u 0 1n 1n 1u 2u)
.dc v8 0 1 0.1`);
    expect(c.elements.map((e) => [e.name, e.value?.value, e.varies])).toEqual([
      ['V1', 1.8, undefined],
      ['V2', 0.9, true],
      ['V3', 0, true],
      ['V4', undefined, true],
      ['V5', undefined, true],
      ['V6', 0, undefined],
      ['V7', 0, undefined],
      ['V8', 0, true],
      ['I1', expect.closeTo(10e-6, 12), true],
    ]);
    expect(c.top).toBe(true);
  });

  it('are listed with their nodes where the reader knows no law for them', () => {
    const c = opened(`.model npn npn
D1 a b dio 2
Q1 c b e s npn 4
Q2 c b e vpnp
E1 o 0 a b 10
G1 o 0 cur='v(a)*2'
B1 o 0 v=v(a)
S1 a b c 0 sw
J1 d g s jn`);
    expect(c.others.map((o) => [o.kind, o.nodes.join(' '), o.model])).toEqual([
      ['D', 'a b', 'dio'],
      ['Q', 'c b e s', 'npn'],
      ['Q', 'c b e', 'vpnp'],
      ['E', 'o 0 a b', undefined],
      ['G', 'o 0', undefined],
      ['B', 'o 0', undefined],
      ['S', 'a b c 0', 'sw'],
      ['J', 'd g s', 'jn'],
    ]);
  });
});

describe('a call that the reader cannot open', () => {
  it('is listed, and the circuit is then not complete', () => {
    const c = opened(`.subckt a p q
R1 p q 1
.ends
.subckt loop p
X1 p loop
R1 p 0 1
.ends
X1 n a
X2 n loop
X3 n 0 a r=2`);
    expect(c.unread.map((u) => [u.line, u.reason])).toEqual([
      [6, 'X2.X1 calls loop from inside loop.'],
      [9, 'X1 has 1 node, and a has 2 ports.'],
    ]);
    expect(c.elements.map((e) => e.name)).toEqual(['X2.R1', 'X3.R1']);
    expect(notes(c)).toEqual(['X3 gives the parameter r, and a does not have it.']);
  });

  it('is not complete either where a subcircuit it opens has an unread line', () => {
    const c = opened('.subckt a p\nK1 p q\n.ends\nX1 n a\nX2 m a');
    expect(c.unread.map((u) => u.line)).toEqual([3]);
    expect(opened('.subckt a p\nK1 p q\n.ends\nR1 n 0 1').complete).toBe(true);
  });

  it('opens the first of two definitions with one name, as ngspice does, and is not complete', () => {
    const c = opened('.subckt a p\nR1 p 0 1\n.ends\n.subckt a p\nR1 p 0 2\n.ends\nX1 n a');
    expect(c.elements.map((e) => e.value?.value)).toEqual([1]);
    expect(c.unread.map((u) => u.line)).toEqual([5]);
  });

  it('is not opened where the circuit would have too many parts', () => {
    const level = (k: number): string =>
      `.subckt c${k} p\n${Array.from({ length: 10 }, (_, i) => (k ? `X${i} p c${k - 1}` : `R${i} p 0 1`)).join('\n')}\n.ends`;
    const c = opened(`${[0, 1, 2, 3, 4, 5].map(level).join('\n')}\nX1 n c5`);
    expect(c.unread.map((u) => u.reason)).toEqual(['The top level has too many parts to open.']);
    expect(c.elements).toEqual([]);
  });
});

describe('a circuit opened by itself', () => {
  it('uses the sizes that it states, and notes the call that gives others', () => {
    const text = `.subckt inv a y w1=1\nXM1 y a 0 0 ${NFET} L=1 W={w1}\n.ends\nX1 a b inv w1=3\nX2 a b inv\nX3 a b inv w1={2/2}`;
    const c = opened(text, 'inv');
    near(c.transistors[0].W, 1e-6);
    expect(notes(c)).toEqual([
      'X1 calls inv with another value of w1. The sizes here use the value in inv itself.',
    ]);
    expect(c.top).toBeUndefined();
  });

  it('notes two components with one name, which a simulator refuses', () => {
    const c = opened('R1 a 0 1\nr1 a 0 2');
    expect(c.elements).toHaveLength(2);
    expect(notes(c)).toEqual(['Two components have the name r1. Give one of them another name.']);
  });

  it('is undefined where the file has no circuit of that name', () => {
    expect(spiceCircuit(readSpice('t\nR1 a 0 1'), 'amp')).toBeUndefined();
  });
});
