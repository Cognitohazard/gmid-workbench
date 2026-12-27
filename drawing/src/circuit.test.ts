// What the drawing reads from the connections alone: the columns, the parts that lie between them, the
// supplies and the ports. Nothing marks a part by hand.

import { describe, expect, it } from 'vitest';
import { circuitToDraw, partsIn, railsIn, sidesOf, type CircuitToDraw } from './circuit';
import { circuitOf } from './circuits.fixtures';

const runs = (all: readonly { readonly name: string }[][]): string[] =>
  all.map((run) => run.map((p) => p.name).join(' ')).sort();
const columns = (c: CircuitToDraw): string[] => runs(c.columns.map((x) => [...x.parts]));
/** The parts that lie between two columns. Such a run has no upper end, so its names are sorted. */
const bridges = (c: CircuitToDraw): string[] =>
  c.bridges
    .map((run) =>
      run
        .map((p) => p.name)
        .sort()
        .join(' '),
    )
    .sort();
const draw = (parts: Record<string, string>, ports: string[]): CircuitToDraw =>
  circuitToDraw(circuitOf(parts, ports));

/** The same netlist with its lines from the last to the first, and each resistor and capacitor with its
 *  two nodes the other way round. */
const turned = (parts: Record<string, string>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(parts)
      .reverse()
      .map(([name, part]) => {
        const [kind, a, b, ...rest] = part.split(' ');
        return [name, /^[RLC]$/.test(kind) ? [kind, b, a, ...rest].join(' ') : part];
      }),
  );

describe('the parts without direct current in a drawing', () => {
  it.each(['V a b', 'I a b', 'D a b'])('are none on either side of %s', (part) => {
    const parts = {
      R1: 'R in a',
      X1: part,
      R2: 'R b c',
      R3: 'R c gnd',
      R4: 'R c d',
      C1: 'C d gnd',
    };
    const { passed, idle } = partsIn(circuitOf(parts, ['in']));
    expect(passed.map(({ name }) => name)).toEqual(['R1', 'X1', 'R2', 'R3']);
    expect(idle.map(({ name }) => name)).toEqual(['R4', 'C1']);
  });

  it('are the resistors behind a node that only capacitors join besides', () => {
    const parts = { R1: 'R in a', R2: 'R a b', C1: 'C a gnd', C2: 'C b gnd', V1: 'V in gnd' };
    const { passed, idle } = partsIn(circuitOf(parts));
    expect(passed.map(({ name }) => name)).toEqual(['V1']);
    expect(idle.map(({ name }) => name)).toEqual(['R1', 'R2', 'C1', 'C2']);
  });
});

describe('the columns of a circuit', () => {
  const stage = { M1: 'n out in gnd gnd', M2: 'p out vb vdd vdd' };
  const cases: [string, Record<string, string>, string[], string[]][] = [
    ['a load resistor', { M1: stage.M1, RL: 'R out vdd' }, ['RL M1'], []],
    ['a source resistor', { M1: 'n out in s gnd', M2: stage.M2, RS: 'R gnd s' }, ['M2 M1 RS'], []],
    [
      'a divider at an output with a pass transistor',
      { MP: 'p out in vdd vdd', R2: 'R gnd fb', R1: 'R fb out', M1: 'n x fb gnd gnd' },
      ['M1', 'MP R1 R2'],
      [],
    ],
    ['a feedback resistor', { ...stage, RF: 'R in out' }, ['M2 M1'], ['RF']],
    ['a protection diode', { ...stage, D1: 'D gnd out' }, ['D1', 'M2 M1'], []],
    ['a load inductor', { M1: stage.M1, L1: 'L out vdd' }, ['L1 M1'], []],
    ['a load box', { M1: stage.M1, X1: 'box rpoly out vdd' }, ['X1 M1'], []],
    ['a box as feedback', { ...stage, X1: 'box rpoly in out' }, ['M2 M1'], ['X1']],
    ['a load of an unknown type', { M1: stage.M1, M2: 'mos out vb vdd vdd' }, ['M2 M1'], []],
    [
      'a bipolar follower and its current source',
      { Q1: 'npn vdd in out', Q2: 'pnp gnd out e', I1: 'I vdd e', I2: 'I out gnd' },
      ['I1 Q2', 'Q1 I2'],
      [],
    ],
    ['a load capacitor', { ...stage, CL: 'C gnd out' }, ['CL', 'M2 M1'], []],
    [
      'a switch between the two sides of a latch',
      {
        M1: 'n q qb gnd gnd',
        M2: 'n qb q gnd gnd',
        M3: 'p q qb vdd vdd',
        M4: 'p qb q vdd vdd',
        M5: 'n q rst qb gnd',
      },
      ['M3 M1', 'M4 M2'],
      ['M5'],
    ],
    ['a capacitor between two nodes', { ...stage, CC: 'C in out' }, ['M2 M1'], ['CC']],
    [
      'a resistor between two outputs',
      { ...stage, M3: 'n o2 in gnd gnd', M4: 'p o2 vb vdd vdd', RD: 'R o2 out' },
      ['M2 M1', 'M4 M3'],
      ['RD'],
    ],
  ];
  it.each(cases)('with %s', (_, parts, upright, lying) => {
    for (const netlist of [parts, turned(parts)]) {
      const c = draw(netlist, ['vdd', 'in', 'out', 'vb']);
      expect(columns(c)).toEqual(upright);
      expect(bridges(c)).toEqual(lying);
    }
  });

  it('put a tail source under the middle of its pair', () => {
    const c = draw(
      {
        M1: 'n a inp t gnd',
        M2: 'n b inn t gnd',
        MT: 'n t vb gnd gnd',
        M3: 'p a a vdd vdd',
        M4: 'p b a vdd vdd',
      },
      ['vdd', 'inp', 'inn', 'vb'],
    );
    const tail = c.columns.find((x) => x.parts[0].name === 'MT')!;
    expect(runs(tail.between.map((x) => [...x.parts]))).toEqual(['M3 M1', 'M4 M2']);
  });

  it('tell a bias column from a stage', () => {
    const c = draw(
      { I1: 'I vdd vb', MB: 'n vb vb gnd gnd', M1: 'n out vb gnd gnd', M2: 'p out in vdd vdd' },
      ['vdd', 'in', 'out'],
    );
    expect(c.columns.map((x) => [x.parts[0].name, x.bias])).toEqual([
      ['I1', true],
      ['M2', false],
    ]);
  });

  it('take a mirror that a current from outside feeds for bias', () => {
    const c = draw({ MB: 'n ib ib gnd gnd', M1: 'n out ib gnd gnd', M2: 'p out in vdd vdd' }, [
      'vdd',
      'in',
      'ib',
      'out',
    ]);
    expect(c.columns.filter((x) => x.bias).map((x) => x.parts[0].name)).toEqual(['MB']);
    expect([...c.ports]).toEqual([
      ['in', { input: true }],
      ['ib', { input: true }],
      ['out', { input: false }],
    ]);
  });
});

describe('the body of a transistor', () => {
  const stated = (parts: Record<string, string>, ports: string[]): string[] =>
    draw(parts, ports).columns.flatMap((c) =>
      c.parts.flatMap((p) => (p.body === undefined ? [] : [`${p.name} ${p.body}`])),
    );
  const inverter = { M2: 'p out in vdd vdd', M1: 'n out in vss vss' };
  it('has no word at the only supply or the only ground, whatever their names', () => {
    expect(stated(inverter, ['in', 'out', 'vdd', 'vss'])).toEqual([]);
  });
  it('has its node anywhere else', () => {
    const more = { M3: 'n out x y vss', M4: 'n y in gnd gnd', M5: 'n vdd out x well' };
    expect(
      stated({ ...inverter, ...more }, ['in', 'out', 'vdd', 'vss', 'well', 'x']).sort(),
    ).toEqual(['M1 vss', 'M3 vss', 'M4 gnd', 'M5 well']);
  });
});

describe('the boxes beside the columns', () => {
  const amplifier = { X1: 'box opamp in fb out vdd gnd', R1: 'R out fb', R2: 'R fb gnd' };
  it('are those with other than two nodes, or with a side for a node', () => {
    const buffer = { X2: 'box buffer out:A:left load:Y:right', C1: 'C load gnd' };
    const c = draw({ ...amplifier, ...buffer }, ['vdd', 'in']);
    expect(c.boxes.map((b) => b.name)).toEqual(['X1', 'X2']);
    expect(columns(c)).toEqual(['C1', 'R1 R2']);
  });
  it('leave their output a signal, also where it has a load', () => {
    const sides = 'box opamp in:INP:left fb:INN:left out:OUT:right vdd:VDD:top gnd:GND:bottom';
    for (const parts of [amplifier, { ...amplifier, X1: sides }]) {
      const c = draw(parts, ['vdd', 'in', 'out']);
      expect(c.supplies.has('out')).toBe(false);
      expect(c.ports.get('out')).toEqual({ input: false });
      expect(c.supplies.has('vdd')).toBe(parts.X1 === sides);
    }
  });
  it('make a supply of a port that they take in at the top', () => {
    const block = { X1: 'box ota in:IN:left out:OUT:right vdd:VDD:top gnd:GND:bottom' };
    const c = draw(block, ['in', 'out', 'vdd']);
    expect([...c.supplies]).toEqual(['vdd']);
    expect([...c.ports]).toEqual([
      ['in', { input: true }],
      ['out', { input: false }],
    ]);
  });
  it('leave a port at the top a signal where a gate, a drain or the side of a box is on it too', () => {
    const block = { X1: 'box ota en:EN:top vdd:VDD:top out:OUT:right' };
    for (const more of [
      { M1: 'n out en gnd gnd' },
      { M1: 'n en out gnd gnd' },
      { X2: 'box ota en:IN:left vdd:VDD:top' },
    ] as Record<string, string>[]) {
      const c = draw({ ...block, ...more }, ['en', 'vdd', 'out']);
      expect([...c.supplies]).toEqual(['vdd']);
      expect([...c.ports.keys()]).toContain('en');
    }
  });
});

describe('the nodes that something outside connects to', () => {
  it('are a second supply, and a negative one', () => {
    const c = draw(
      {
        M1: 'n out in s vss',
        RS: 'R s vss',
        RL: 'R out vdd',
        M2: 'p x out vio vio',
        I1: 'I x vss',
      },
      ['vdd', 'vio', 'vss', 'in', 'out'],
    );
    expect([...c.supplies]).toEqual(['vdd', 'vio']);
    expect([...c.grounds]).toEqual(['gnd', 'vss']);
  });

  it('are a supply with a MOS capacitor on it', () => {
    const parts = {
      M1: 'n out in gnd gnd',
      M2: 'p out vb vdd vdd',
      MC1: 'p vdd out vdd vdd',
      MC2: 'n gnd out gnd gnd',
    };
    const c = draw(parts, ['in', 'vb', 'out', 'vdd']);
    expect([...c.supplies]).toEqual(['vdd']);
    expect([...c.grounds]).toEqual(['gnd']);
    expect(c.ports.get('out')).toEqual({ input: false });
  });

  it('are no supply where only a MOS capacitor has its body there', () => {
    const parts = {
      M1: 'n out in gnd gnd',
      M2: 'p x in vdd vdd',
      M3: 'n x x gnd gnd',
      MC1: 'p out gnd out out',
      MC2: 'p in x in in',
    };
    const c = draw(parts, ['in', 'out', 'vdd']);
    expect([...c.supplies]).toEqual(['vdd']);
    expect([...c.ports]).toEqual([
      ['in', { input: true }],
      ['out', { input: false }],
    ]);
  });

  it('have a side on a box that stands for the circuit', () => {
    const parts = { M1: 'n out in vss vss', M2: 'p out ib vdd vdd', MB: 'p ib ib vdd vdd' };
    const ports = ['in', 'out', 'ib', 'vdd', 'vss', 'spare'];
    expect(Object.fromEntries(sidesOf(circuitOf(parts, ports)))).toEqual({
      in: 'left',
      out: 'right',
      ib: 'left',
      vdd: 'top',
      vss: 'bottom',
      spare: 'left',
    });
  });

  it('are signals at an emitter, and rails at the emitters of a mirror', () => {
    const loads = { R1: 'R vcc a', R2: 'R vcc b' };
    const pair = { ...loads, Q1: 'npn a inp e', Q2: 'npn b inn e' };
    const mirror = { ...loads, Q1: 'npn a a e', Q2: 'npn b a e' };
    const ports = ['vcc', 'inp', 'inn', 'a', 'b', 'e'];
    expect([...draw(pair, ports).grounds]).toEqual(['gnd']);
    expect(draw(pair, ports).ports.get('e')).toEqual({ input: true });
    expect([...draw(mirror, ports).grounds]).toEqual(['gnd', 'e']);
    const above = { Q1: 'pnp a a e', Q2: 'pnp b a e', R1: 'R a gnd', R2: 'R b gnd' };
    expect([...draw(above, ports).supplies]).toEqual(['e']);
    // An amplifier can set the base too. A base that comes from outside is a signal, as in a pair where
    // each side has two outputs.
    const split = { ...loads, Q1: 'npn a x e', Q2: 'npn b x e' };
    expect([...draw({ ...split, X1: 'box opamp a b x' }, ports).grounds]).toEqual(['gnd', 'e']);
    expect([...draw(split, [...ports, 'x']).grounds]).toEqual(['gnd']);
  });

  it('are an output at the emitter or the source of a follower', () => {
    for (const follower of ['npn vcc x out', 'n vcc x out gnd']) {
      const c = draw({ T1: follower, Q2: 'npn x in gnd', RC: 'R vcc x' }, ['vcc', 'in', 'out']);
      expect([...c.grounds]).toEqual(['gnd']);
      expect([...c.ports]).toEqual([
        ['in', { input: true }],
        ['out', { input: false }],
      ]);
    }
  });

  it('are no supply where a resistor only takes the current of an output to ground', () => {
    const c = draw({ M1: 'p out in vdd vdd', RL: 'R out gnd', RP: 'R vdd pull' }, [
      'vdd',
      'in',
      'out',
      'pull',
    ]);
    expect([...c.supplies]).toEqual(['vdd']);
    expect([...c.grounds]).toEqual(['gnd']);
    expect([...c.ports.keys()]).toEqual(['in', 'out', 'pull']);
  });

  it('are a supply over two loads, also with a switch between the outputs', () => {
    const latch = {
      M1: 'n x y t gnd',
      M2: 'n y x t gnd',
      MT: 'n t clk gnd gnd',
      R1: 'R vdd x',
      R2: 'R vdd y',
      M6: 'n x rst y gnd',
    };
    const c = draw(latch, ['vdd', 'clk', 'rst', 'x', 'y']);
    expect([...c.supplies]).toEqual(['vdd']);
    expect(c.bridges.map((run) => run.map((p) => p.name))).toEqual([['M6']]);
  });

  it('are a supply with only loads or only bodies on them, for the search for two halves too', () => {
    const stages = circuitOf(
      { M1: 'n x a gnd gnd', M2: 'p y x s well', R1: 'R vcc x', R2: 'R s vcc', R3: 'R y gnd' },
      ['vcc', 'a', 'y', 'well'],
    );
    const nodes = ['vcc', 'gnd', 'well', 'x', 'y', 's', 'a'];
    expect(nodes.filter(railsIn(stages))).toEqual(['vcc', 'gnd', 'well']);
  });

  it('are supplies, inputs and outputs by what is connected to them', () => {
    const c = draw({ M1: 'n a in s gnd', RL: 'R a vcc', M2: 'n vcc a out gnd', I1: 'I out gnd' }, [
      'vcc',
      'in',
      's',
      'out',
    ]);
    expect([...c.supplies]).toEqual(['vcc']);
    expect([...c.ports].map(([w, p]) => [w, p.input])).toEqual([
      ['in', true],
      ['s', true],
      ['out', false],
    ]);
  });
});
