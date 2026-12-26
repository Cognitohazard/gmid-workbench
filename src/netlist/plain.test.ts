// The circuit of a netlist as the plain list that is drawn. Each drawing is read back into its connections
// and compared with the list.

import { drawCircuit, type Part } from '@gmid/circuit-drawing';
import { faultsOf, touching } from '@gmid/circuit-drawing/readback';
import { describe, expect, it } from 'vitest';
import { circuitFromNetlist, type PlainNetlist } from './plain';

const line = (p: Part): string => {
  if ('between' in p) return [p.name, p.kind, ...p.between].join(' ');
  if ('terminals' in p)
    return [p.name, p.kind, p.text ?? '-', ...p.terminals.map((t) => `${t.name}:${t.node}`)].join(
      ' ',
    );
  const nodes = 'c' in p ? [p.c, p.b, p.e, p.s ?? ''] : [p.d, p.g, p.s, p.b];
  return [p.name, p.kind, ...nodes].join(' ').trim();
};
const listed = (n: PlainNetlist): string[] => n.parts.map(line);
const reasons = (n: PlainNetlist): string[] => n.notes.map((r) => r.reason);

/** The five transistors of an amplifier, with the given name before the model of each type. */
const ota = (n: string, p: string, x = ''): string => `.subckt ota inp inn out vdd vss ib
${x}M1 a inp t vss ${n} W=2u L=0.2u
${x}M2 out inn t vss ${n} W=2u L=0.2u
${x}M3 a a vdd vdd ${p} W=4u L=0.2u
${x}M4 out a vdd vdd ${p} W=4u L=0.2u
${x}M5 t ib vss vss ${n} W=2u
+ L=0.4u
.ends`;
const OTA_LINES = [
  'M1 n a inp t vss',
  'M2 n out inn t vss',
  'M3 p a a vdd vdd',
  'M4 p out a vdd vdd',
  'M5 n t ib vss vss',
];

const BANDGAP = `* bandgap
.subckt bgr vdd gnd en por vref
M1 x vg vdd vdd pch L=1u W=8u
M2 y vg vdd vdd pch L=1u W=8u
M3 vref vg vdd vdd pch L=1u W=8u
MPD vg en vdd vdd power_sw L=0.5u W=2u
MS vg por gnd gnd nch L=1u W=1u
XA x y vg vdd gnd opamp1
R1 y z 12k
R2 vref q 110k
Q1 gnd gnd x pnp5
Q2 gnd gnd z pnp5 m=8
Q3 gnd gnd q pnp5
.ends`;

const NETLISTS: Record<string, string> = {
  'an amplifier': `* title\n${ota('nch', 'pch')}`,
  'an amplifier of sky130 calls': ota('sky130_fd_pr__nfet_01v8', 'sky130_fd_pr__pfet_01v8', 'X'),
  'a bandgap': BANDGAP,
  'two stages, with a call of the first': `${ota('nch', 'pch')}
.subckt top vip vin vo vdd vss ib
x1 vip vin n1 vdd vss ib ota
M9 vo n1 vdd vdd pch W=9u L=0.2u
M10 vo ib vss vss nch W=9u L=0.2u
Cc n1 vo 1p
.ends`,
  'a CDL file': `.SUBCKT inv a y vdd vss
MM0 y a vss vss nch l=30n w=200n m=1 $X=1 $Y=2
MM1 y a vdd vdd pch l=30n w=400n m=1
.ENDS
.SUBCKT buf a y vdd vss
XI0 a n vdd vss / inv
XI1 n y vdd vss / inv
.ENDS`,
  'a file of LTspice': `* ldo.asc
M1 out in 0 0 NMOS l=1µ w=10µ
M2 out bias VDD VDD PMOS l=1µ w=20µ
V1 VDD 0 3.3
V2 in 0 SINE(0.6 1m 1k) AC 1
V3 bias 0 2.4
C1 out 0 1pF Rser=1
.model NMOS NMOS
.model PMOS PMOS
.lib standard.mos
.tran 1m
.backanno
.end`,
  'parts of every kind': `.subckt amp in out vdd vss
M1 out in vss vss nch W=1u L=1u
RL vdd out rpoly 10k
LS vdd x 1n
E1 x vss out vss 10
Q1 vss out vdd qpnp
J1 vdd in x jn
D1 vss in clamp
.model qpnp PNP
.ends`,
};

describe.each(Object.entries(NETLISTS))('%s', (_, text) => {
  it('is drawn as it is', () => {
    const circuit = circuitFromNetlist(text);
    const drawing = drawCircuit(circuit);
    expect(circuit.unread).toEqual([]);
    expect(drawing.parts.length).toBe(circuit.parts.length);
    expect(faultsOf(drawing, circuit)).toEqual([]);
    expect(touching(drawing)).toEqual([]);
  });
});

describe('the parts of a netlist', () => {
  it('have their nodes and the type that their model states', () => {
    const plain = circuitFromNetlist(NETLISTS['an amplifier']);
    expect(listed(plain)).toEqual(OTA_LINES);
    expect(plain.ports).toEqual(['inp', 'inn', 'out', 'vdd', 'vss', 'ib']);
    const calls = circuitFromNetlist(NETLISTS['an amplifier of sky130 calls']);
    expect(listed(calls)).toEqual(OTA_LINES.map((l) => `X${l}`));
    expect(calls.untyped).toEqual([]);
  });

  it('are bipolar transistors, diodes, elements, and a box for each of the others', () => {
    const plain = circuitFromNetlist(NETLISTS['parts of every kind']);
    expect(listed(plain)).toEqual([
      'D1 D vss in',
      'E1 box - 1:x 2:vss 3:out 4:vss',
      'J1 box jn d:vdd g:in s:x',
      'LS L vdd x',
      'M1 n out in vss vss',
      'Q1 pnp vss out vdd',
      'RL R vdd out',
    ]);
  });

  it('are those of the circuit that the caller names', () => {
    const text = NETLISTS['a CDL file'];
    expect(circuitFromNetlist(text).circuit).toBe('buf');
    expect(listed(circuitFromNetlist(text, { circuit: 'inv' }))).toEqual([
      'MM0 n y a vss vss',
      'MM1 p y a vdd vdd',
    ]);
  });
});

describe('a circuit with more than 30 transistors', () => {
  /** A chain of amplifiers, each a call, with a switch behind them that is a call of one transistor. */
  const chain = (calls: number): string => `${ota('nch', 'pch')}
.subckt switch a b en gb
M1 a en b gb power_sw W=1u L=0.2u
.ends
.subckt top in fb out vdd en ib
${Array.from({ length: calls }, (_, i) => `X${i} ${i ? `n${i}` : 'in'} fb n${i + 1} vdd 0 ib ota`).join('\n')}
XS n${calls} out en 0 switch
.ends`;

  it('is drawn with a box for each call, which has the ports on the sides that they have inside', () => {
    const [small, large] = [5, 6].map((n) => circuitFromNetlist(chain(n)));
    expect(small.parts).toHaveLength(26);
    expect(small.parts.every((p) => p.kind !== 'box')).toBe(true);
    expect(large.circuit).toBe('top');
    expect(large.parts.map((p) => p.name)).toEqual(['X0', 'X1', 'X2', 'X3', 'X4', 'X5', 'XS.M1']);
    expect(large.parts[0]).toEqual({
      name: 'X0',
      kind: 'box',
      text: 'ota',
      terminals: [
        { name: 'inp', node: 'in', side: 'left' },
        { name: 'inn', node: 'fb', side: 'left' },
        { name: 'out', node: 'n1', side: 'right' },
        { name: 'vdd', node: 'vdd', side: 'top' },
        { name: 'vss', node: 'gnd', side: 'bottom' },
        { name: 'ib', node: 'ib', side: 'left' },
      ],
    });
    const drawing = drawCircuit(large);
    expect(faultsOf(drawing, large)).toEqual([]);
    expect(touching(drawing)).toEqual([]);
  });

  it('names each model inside the boxes too, and the text of a box opens its circuit', () => {
    const text = chain(6);
    const { untyped, notes } = circuitFromNetlist(text);
    expect(notes).toEqual([]);
    expect(untyped.map((u) => [u.model, u.guess, u.parts.length])).toEqual([
      ['nch', 'n', 18],
      ['pch', 'p', 12],
      ['power_sw', undefined, 1],
    ]);
    expect(untyped[0].parts.slice(0, 3)).toEqual(['X0.M1', 'X0.M2', 'X0.M5']);
    expect(listed(circuitFromNetlist(text, { circuit: 'ota' }))).toEqual(OTA_LINES);
  });

  it('has the global nodes of a circuit inside as terminals of its box', () => {
    const row = Array.from({ length: 16 }, (_, i) => `X${i} n${i} n${i + 1} inv`).join('\n');
    const text = `.global vdd vss
.subckt pull y a
M1 y a vdd vdd pch W=1u L=1u
R1 y 0 1meg
.ends
.subckt inv a y
M0 y a vss vss nch W=1u L=1u
M2 y a vdd vdd pch W=1u L=1u
X1 y a pull
.ends
.subckt top n0 n16
${row}
.ends`;
    const plain = circuitFromNetlist(text);
    expect(plain.ports).toEqual(['n0', 'n16', 'vss', 'vdd']);
    expect(plain.parts[0]).toMatchObject({
      name: 'X0',
      terminals: [
        { name: 'a', node: 'n0', side: 'left' },
        { name: 'y', node: 'n1', side: 'right' },
        { name: 'vss', node: 'vss', side: 'bottom' },
        { name: 'vdd', node: 'vdd', side: 'top' },
        { name: 'gnd', node: 'gnd' },
      ],
    });
    const drawing = drawCircuit(plain);
    expect(faultsOf(drawing, plain)).toEqual([]);
    expect(new Set(drawing.rails.map((r) => r.node))).toEqual(new Set(['vdd', 'vss', 'gnd']));
  });

  it('has a box on the global node where a port of its circuit has the name of one', () => {
    const text = chain(6).replace(/^/, '.global vss\n');
    const plain = circuitFromNetlist(text);
    const box = plain.parts.find((p) => p.name === 'X0');
    expect(box && 'terminals' in box && box.terminals[4]).toEqual({
      name: 'vss',
      node: 'vss',
      side: 'bottom',
    });
    expect(reasons(plain)).toEqual(
      expect.arrayContaining(['vss is a global node, so ota uses it in place of its port vss.']),
    );
  });

  it('says what is wrong inside a call too', () => {
    const plain = circuitFromNetlist(chain(6).replace('M1 a inp', '@@ what\nM1 a inp'));
    expect(plain.unread.map((u) => u.text)).toEqual(['@@ what']);
  });

  it('says that two circuits call each other', () => {
    const ring = `.subckt p a b\nX1 a b q\n.ends\n.subckt q a b\nX1 a b p\n.ends\n`;
    const plain = circuitFromNetlist(ring + chain(6).replace('XS ', 'XP in out p\nXS '));
    expect(plain.circuit).toBe('top');
    expect(plain.unread.map((u) => u.reason)).toEqual(['XP.X1.X1 calls p from inside p.']);
    expect(plain.parts).toHaveLength(8);
  });
});

describe('the channel type of a model', () => {
  it('is a guess from its name, or open, where nothing states it', () => {
    const plain = circuitFromNetlist(BANDGAP);
    expect(plain.untyped).toEqual([
      { model: 'pch', guess: 'p', parts: ['M1', 'M2', 'M3'] },
      { model: 'power_sw', parts: ['MPD'] },
      { model: 'nch', guess: 'n', parts: ['MS'] },
    ]);
    expect(listed(plain)).toContain('MPD mos vg en vdd vdd');
    expect(listed(plain)).toContain('MS n vg por gnd gnd');
  });

  it('is the answer of the caller', () => {
    const facts = (model: string): { polarity: 'n' | 'p' } | undefined =>
      model === 'pch' ? undefined : { polarity: 'p' };
    const plain = circuitFromNetlist(BANDGAP, { facts });
    expect(plain.untyped.map((u) => u.model)).toEqual(['pch']);
    expect(listed(plain)).toContain('MPD p vg en vdd vdd');
    expect(listed(plain)).toContain('MS p vg por gnd gnd');
  });

  it('is that of its .model line, whatever its name', () => {
    const models = '.model nch_x PMOS\n.model q1 NPN\n';
    const plain = circuitFromNetlist(
      `${models}.subckt a d g s b\nM1 d g s b nch_x W=1u L=1u\nQ1 d g s q1\nQ2 d g s q2\nQ3 d g s b mypnp\n.ends`,
    );
    expect(plain.untyped).toEqual([]);
    expect(listed(plain)).toEqual([
      'M1 p d g s b',
      'Q1 npn d g s',
      'Q2 bipolar d g s',
      'Q3 pnp d g s b',
    ]);
  });
});

describe('a call of a bipolar transistor of a process', () => {
  const partsOf = (text: string): [string[], string[]] => {
    const plain = circuitFromNetlist(`t\n${text}`);
    return [listed(plain), reasons(plain)];
  };
  const read = (parts: string, order: string, why: string): string =>
    `The nodes of ${parts} are read as ${order}, because ${why}. ` +
    'For another order, name the ports c, b, e and s in a .subckt line.';
  const THREE = 'collector, base and emitter';
  const FOUR = 'collector, base, emitter and substrate';

  it('has its symbol, and a note states the order of its nodes', () => {
    const model = 'sky130_fd_pr__pnp_05v5_W3p40L3p40';
    const text = `XQ1 0 0 a 0 ${model} m=2\nXQ2 0 0 b 0 ${model}\nXQ3 0 0 c 0 ${model}`;
    expect(partsOf(text)).toEqual([
      ['XQ1 pnp gnd gnd a gnd', 'XQ2 pnp gnd gnd b gnd', 'XQ3 pnp gnd gnd c gnd'],
      [read('XQ1, XQ2 and 1 other', FOUR, `the file does not define ${model}`)],
    ]);
    const sized = 'X1 vcc in out npn13G2 Nx=1\nX2 vcc in out 0 npn_x w=1u l=1u';
    expect(partsOf(sized)).toEqual([
      ['X1 npn vcc in out', 'X2 npn vcc in out gnd'],
      [
        read('X1', THREE, 'the file does not define npn13G2'),
        read('X2', FOUR, 'the file does not define npn_x'),
      ],
    ]);
  });

  it('is not counted as a MOS transistor', () => {
    const { circuits } = circuitFromNetlist(
      't\nX1 a b c 0 npn_x w=1u l=1u\nX2 a b c 0 nch w=1u l=1u',
    );
    expect(circuits.map((c) => c.transistors)).toEqual([1]);
  });

  it('takes the order of the ports that the file has', () => {
    const text = '.subckt mypnp sub E B C\n.ends\nXQ1 0 out in vss mypnp';
    expect(partsOf(text)).toEqual([['XQ1 pnp vss in out gnd'], []]);
  });

  it.each([
    ['1 2 3', 'pnp out in vss', THREE],
    ['E B COLL1', 'pnp vss in out', 'emitter, base and collector'],
    ['E B COLL1 SUB', 'pnp vss in out gnd', 'emitter, base, collector and substrate'],
  ])('says what it assumes where the ports are %s', (ports, part, order) => {
    const last = ports.endsWith('SUB') ? ' 0' : '';
    const text = `.subckt mypnp ${ports}\n.ends\nXQ1 out in vss${last} mypnp`;
    expect(partsOf(text)).toEqual([
      [`XQ1 ${part}`],
      [read('XQ1', order, 'the ports of mypnp do not name them')],
    ]);
  });

  it('is not read where the call has another number of nodes than the file', () => {
    const plain = circuitFromNetlist('t\n.subckt mypnp c b e\n.ends\nXQ1 0 a b 0 mypnp\nR1 a b 1k');
    expect(listed(plain)).toEqual(['R1 R a b']);
    expect(plain.unread.map((u) => u.reason)).toEqual(['XQ1 has 4 nodes, and mypnp has 3 ports.']);
  });

  it('is opened where the file has its content', () => {
    const text = '.subckt mypnp e b c\nQ1 c b e qp\n.model qp PNP\n.ends\nXQ1 out in vss mypnp';
    expect(partsOf(text)).toEqual([['XQ1.Q1 pnp vss in out'], []]);
  });

  it('is no call of a thyristor, of a circuit with more nodes, or of what the caller knows', () => {
    const text = 'X1 a b c d esd_pnpn\nX2 a b c d e npn_mirror\nX3 a b c npn_sensor';
    const facts = (model: string): { kind: 'other' } | undefined =>
      model === 'npn_sensor' ? { kind: 'other' } : undefined;
    const { parts } = circuitFromNetlist(`t\n${text}`, { facts });
    expect(parts.map((p) => p.kind)).toEqual(['box', 'box', 'box']);
  });
});

describe('a subcircuit with ports and no content', () => {
  const ESD = '.subckt esd pad vss\n.ends';
  const INNER = 'XC a b esd\nR1 a b 1k\n.ends';
  it.each([
    ['at any depth', `${ESD}\n.subckt inner a b\n${INNER}`],
    // Another circuit of the file can have the same name.
    [
      'where another one contains it',
      `.subckt esd a b\nR3 b a 1k\n.ends\n.subckt inner a b\n${ESD}\n${INNER}`,
    ],
  ])('is drawn as a box %s', (_, before) => {
    const text = `${before}\n.subckt top out vss\nXB out vss inner\nR2 out vss 1k\n.ends`;
    const drawn = circuitFromNetlist(text, { circuit: 'top' });
    expect(drawn.unread).toEqual([]);
    expect(listed(drawn)).toEqual(
      ['XB.R1 R out vss', 'XB.XC box esd pad:out vss:vss', 'R2 R out vss'].sort(),
    );
    expect(faultsOf(drawCircuit(drawn), drawn)).toEqual([]);
  });

  it('is the transistor or the resistor that the process names', () => {
    const plain = circuitFromNetlist(`.subckt sky130_fd_pr__nfet_01v8 d g s b\n.ends
.subckt sky130_fd_pr__res_high_po_0p35 r0 r1 b\n.ends
.subckt amp in out vdd vss
XM1 out in vss vss sky130_fd_pr__nfet_01v8 W=1 L=0.15
XR1 vdd out vss sky130_fd_pr__res_high_po_0p35 L=2\n.ends`);
    expect(listed(plain)).toEqual(['XM1 n out in vss vss', 'XR1 R vdd out']);
    expect(plain.circuits.map((c) => c.transistors)).toEqual([0, 0, 1]);
  });

  it('is a transistor by the names of its ports, whatever their order is', () => {
    const plain = circuitFromNetlist(`.subckt nch_mac g d s b\n.ends
.subckt buf a y vdd vss\n.ends
.subckt amp in out vdd vss
X1 in out vss vss nch_mac w=1u l=1u
X2 in out vdd vss buf w=1u l=1u\n.ends`);
    expect(listed(plain)).toEqual(['X1 n out in vss vss', 'X2 box buf a:in y:out vdd:vdd vss:vss']);
  });
});

describe('equal parts in parallel', () => {
  const drawn = (text: string, sizes = false): [string, string | undefined, string[]][] =>
    circuitFromNetlist(`t\n${text}`, { together: true, sizes }).parts.map((p) => {
      const { value, parallel = [] } = p.kind === 'box' ? {} : p;
      return [p.name, value, [...parallel]];
    });

  it('are one part with their number, where the caller asks for it', () => {
    const lines = Array.from({ length: 8 }, (_, i) => `XQ${i + 1} 0 0 a 0 pnp5`);
    const text = lines.join('\n');
    const others = ['XQ2', 'XQ3', 'XQ4', 'XQ5', 'XQ6', 'XQ7', 'XQ8'];
    expect(drawn(text)).toEqual([['XQ1', '×8', others]]);
    expect(circuitFromNetlist(`t\n${text}`).parts).toHaveLength(8);
    expect(reasons(circuitFromNetlist(`t\n${text}`, { together: true }))).toContain(
      `XQ1 stands for ${others.join(', ')} too. They are equal and in parallel.`,
    );
  });

  it('have the shortest name, whatever the order of the lines is', () => {
    const lines = [10, 9, 2, 1].map((i) => `Q${i} 0 0 a pnp5`);
    expect(drawn(lines.join('\n'))).toEqual([['Q1', '×4', ['Q2', 'Q9', 'Q10']]]);
  });

  it('count the copies of each line', () => {
    const text = `M1 a b 0 0 nch W=2u L=1u m=3\nM2 a b 0 0 nch L=1u W=2000n
R1 a 0 1k\nR2 a 0 1k\nC1 a 0 1p\nC2 a 0 1p m=2\nD1 0 a dx\nD2 0 a dx`;
    expect(drawn(text, true)).toEqual([
      ['C1', '1p ×3', ['C2']],
      ['D1', '×2', ['D2']],
      ['M1', '2/1 ×4', ['M2']],
      ['R1', '1k ×2', ['R2']],
    ]);
  });

  it.each([
    ['another size', 'M1 a b 0 0 nch W=2u L=1u', 'M2 a b 0 0 nch W=4u L=1u'],
    ['another number of fingers', 'M1 a b 0 0 nch W=2u L=1u', 'M2 a b 0 0 nch W=2u L=1u nf=2'],
    ['another model', 'M1 a b 0 0 nch W=2u L=1u', 'M2 a b 0 0 nch_lvt W=2u L=1u'],
    ['another node', 'M1 a b 0 0 nch W=2u L=1u', 'M2 a c 0 0 nch W=2u L=1u'],
    ['another body', 'M1 a b 0 0 nch W=2u L=1u', 'M2 a b 0 c nch W=2u L=1u'],
    ['another number of fins', 'M1 a b 0 0 nch L=16n nfin=4', 'M2 a b 0 0 nch L=16n nfin=8'],
    ['another mult', 'M1 a b 0 0 nch W=2u L=1u mult=2', 'M2 a b 0 0 nch W=2u L=1u mult=8'],
    ['a line that does not close', 'I1 a 0 dc 1m sin(0 1', 'I2 a 0 dc 2m sin(0 5'],
    ['another area', 'Q1 0 0 a pnp5 2', 'Q2 0 0 a pnp5 4'],
    ['another value', 'R1 a 0 1k', 'R2 a 0 2k'],
    ['another length', 'R1 a 0 rpoly w=1u l=2u', 'R2 a 0 rpoly w=1u l=4u'],
    ['a number of copies that is not known', 'R1 a 0 1k m={n}', 'R2 a 0 1k m={n}'],
    ['one name', 'E1 a 0 b 0 2', 'E1 a 0 b 0 2'],
  ])('stay apart with %s', (_, one, other) => {
    expect(drawn(`${one}\n${other}`)).toHaveLength(2);
  });

  it('stay apart where one text has another value in each call', () => {
    const text = `.subckt r a b w=1u\nR1 a b rpoly w={w} l=1u\nR2 a b rpoly w={w} l=1u\n.ends
X1 a 0 r w=1u\nX2 a 0 r w=2u`;
    expect(drawn(text)).toEqual([
      ['X1.R1', '×2', ['X1.R2']],
      ['X2.R1', '×2', ['X2.R2']],
    ]);
    const mos = (type: string): string =>
      `.subckt ${type} d g\n.model mm ${type}\nM1 d g 0 0 mm W=1u L=1u\n.ends`;
    expect(drawn(`${mos('nmos')}\n${mos('pmos')}\nX1 a b nmos\nX2 a b pmos`)).toHaveLength(2);
  });
});

describe('the size of a part', () => {
  const valuesOf = (text: string): Record<string, string | undefined> =>
    Object.fromEntries(
      circuitFromNetlist(text, { sizes: true }).parts.map((p) => [
        p.name,
        'value' in p ? p.value : undefined,
      ]),
    );

  it('is W/L in µm with the copies, or the value, where the caller asks for it', () => {
    const text = `t
.model nx nmos
M1 a b 0 0 nx W=2u L=180n nf=2 m=3
M2 a b 0 0 nx L=1u
M3 a b 0 0 nx
R1 a 0 2.2k
R2 a 0 1k m=2
C1 a 0 {cload}
I1 b 0 10u
Q1 0 0 a pnp5 m=8
D1 a b dx
E1 b 0 a 0 10`;
    expect(valuesOf(text)).toEqual({
      ...{ M1: '2/0.18 ×3', M2: 'L=1', M3: undefined },
      ...{ R1: '2.2k', R2: '1k ×2', C1: 'cload', I1: '10µ' },
      ...{ Q1: '×8', D1: undefined, E1: undefined },
    });
    expect(circuitFromNetlist(text).parts.some((p) => 'value' in p)).toBe(false);
  });

  it('has the numbers of the netlist where their unit or the meaning of W is open, and says so', () => {
    const text = 't\nM1 a b 0 0 nx W=8 L=0.5\nM2 a b 0 0 ny W=2u L=0.5u nf=4';
    expect(valuesOf(text)).toEqual({ M1: '8/0.5', M2: '2u/0.5' });
    expect(reasons(circuitFromNetlist(text, { sizes: true }))).toEqual([
      'The unit of W and L of nx is not known, so the size has the numbers of the netlist.',
      'W of ny can be the width of one finger or of all fingers, so the size has the W of the netlist.',
    ]);
    expect(reasons(circuitFromNetlist(text))).toEqual([]);
  });

  it('counts the copies of the call that holds it', () => {
    const text = `t
.subckt inv in out
M1 out in 0 0 nch W=1u L=1u m=2
.ends
X1 a b inv m=3`;
    expect(valuesOf(text)).toEqual({ 'X1.M1': '1/1 ×6' });
  });
});

describe('what the designer has to know', () => {
  it('is which sources set a voltage, because their nodes are ports', () => {
    const plain = circuitFromNetlist(NETLISTS['a file of LTspice']);
    expect(plain.ports).toEqual(['VDD', 'in', 'bias']);
    expect(listed(plain)).toEqual(['C1 C out gnd', 'M1 n out in gnd gnd', 'M2 p out bias VDD VDD']);
    expect(reasons(plain)).toEqual(
      [
        ['V1', 'VDD'],
        ['V2', 'in'],
        ['V3', 'bias'],
      ].map(([v, w]) => `${v} sets the voltage of ${w}, so ${w} is a port.`),
    );
  });

  it('is what the list leaves out, and nothing about sizes', () => {
    const plain = circuitFromNetlist(`.include parts.inc
.subckt a in out vdd
M1 out in 0 0 nch W=5 L={l1}
R1 out out 1k
Vp in x 0
XR out vdd sub rpoly
M2 out x vdd vdd pch W=1u L=1u m=0
.ends`);
    expect(listed(plain)).toEqual(['M1 n out in gnd gnd', 'XR box rpoly 1:out 2:vdd 3:sub']);
    expect(reasons(plain)).toEqual([
      'parts.inc is not read, so a call of a subcircuit in it is drawn as a box.',
      'R1 has both ends on one node, so it is left out.',
      'M2 has zero copies, so it is left out.',
    ]);
  });

  it('is that a resistor has a third node, which its symbol does not show', () => {
    const plain = circuitFromNetlist(`.subckt a in out
XR1 in out 0 sky130_fd_pr__res_high_po_0p35 L=130
.ends`);
    expect(listed(plain)).toEqual(['XR1 R in out']);
    expect(reasons(plain)).toEqual([
      'XR1 has more than two nodes, and only the first two are drawn.',
    ]);
  });

  it('is each line that is not read, and the others are drawn', () => {
    const plain = circuitFromNetlist(`.subckt a in out vdd
M1 out in 0 0 nch W=1u L=1u
M2 out in
@@ what is this
R1 vdd out 1k
.ends`);
    expect(listed(plain)).toEqual(['M1 n out in gnd gnd', 'R1 R vdd out']);
    expect(plain.unread.map((u) => u.line)).toEqual([3, 4]);
  });

  it('is that a file has no circuit, or is for Spectre', () => {
    for (const text of ['', '* only a title', 'simulator lang=spectre\nM0 (y a 0 0) nch']) {
      const plain = circuitFromNetlist(text);
      expect([plain.parts, plain.ports, plain.circuit]).toEqual([[], [], undefined]);
      expect(drawCircuit(plain).parts).toEqual([]);
    }
    expect(circuitFromNetlist('simulator lang=spectre').unread).toHaveLength(1);
  });
});
