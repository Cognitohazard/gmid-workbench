// The two halves of a differential circuit, on the circuits that a designer draws. Each line of a circuit has
// a name, a type and the nodes. These are the drain, the gate and the source of a transistor, or two ends.

import { describe, expect, it } from 'vitest';
import { halvesOf, type Halves } from './halves';
import { terminalsIn, type Part } from './parts';

const HELD = new Set(['vdd', 'gnd']);
const partsOf = (text: string): Part[] =>
  text
    .trim()
    .split('\n')
    .map((line) => {
      const [name, kind, d, g, s] = line.trim().split(/\s+/);
      return (
        s === undefined
          ? kind === 'box'
            ? { name, kind, terminals: [{ name: '1', node: d }] }
            : { name, kind, between: [d, g] }
          : { name, kind, d, g, s, b: kind === 'p' ? 'vdd' : 'gnd' }
      ) as Part;
    });

/** The same list in another order, which `seed` gives. */
function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let x = seed * 7919 + 1;
  for (let i = out.length - 1; i > 0; i--) {
    x = (x * 48271) % 2147483647;
    const k = x % (i + 1);
    [out[i], out[k]] = [out[k], out[i]];
  }
  return out;
}

/** The same circuit with other names for the nodes that are no supply. */
function renamed(parts: readonly Part[], seed: number): Part[] {
  const nodes = [...new Set(parts.flatMap((p) => terminalsIn(p).map(([, w]) => w)))];
  const names = shuffled(
    nodes.map((_, i) => `n${i}`),
    seed,
  );
  const to = new Map(nodes.map((w, i) => [w, HELD.has(w) ? w : names[i]]));
  return parts.map((p): Part => {
    if ('between' in p) return { ...p, between: [to.get(p.between[0])!, to.get(p.between[1])!] };
    if ('terminals' in p)
      return { ...p, terminals: p.terminals.map((t) => ({ ...t, node: to.get(t.node)! })) };
    const own = terminalsIn(p).map(([t, w]) => [t, to.get(w)!]);
    return { ...p, ...Object.fromEntries(own) };
  });
}

/** Whether each node goes to one other node, or stays, in all the pairs of two halves. */
function isOneSwap(parts: readonly Part[], mates: Halves['mates']): boolean {
  type Way = readonly (readonly [string, string])[];
  const to = new Map<string, string>();
  const fits = (way: Way): boolean =>
    way.every(([x, y]) => (to.get(x) ?? y) === y && (to.get(y) ?? x) === x);
  /** The ways in which the ends of two parts can swap. */
  let left = mates.map(([a, b]): Way[] => {
    const [p, q] = [new Map(terminalsIn(parts[a])), new Map(terminalsIn(parts[b]))];
    if (p.has('g')) {
      const [d1, s1, d2, s2] = [p.get('d')!, p.get('s')!, q.get('d')!, q.get('s')!];
      // Two transistors between the same two nodes lead from one half to the other.
      if (d1 === d2 && s1 === s2) return [[[d1, s1]]];
      // Two transistors can share a gate node while their drains swap, and one drain can be at a supply.
      return [
        [[d1, d2] as const, [s1, s2] as const].filter((pair) => !pair.some((w) => HELD.has(w))),
      ];
    }
    const [own, [x, y]] = [[...p.values()], [...q.values()]];
    return [
      [[own[0], x] as const, [own[1], y] as const],
      [[own[0], y] as const, [own[1], x] as const],
    ].filter((way) => way.every(([v, w]) => HELD.has(v) === HELD.has(w)));
  });
  for (let count = -1; count !== left.length;) {
    count = left.length;
    left = left.filter((ways) => {
      const open = ways.filter(fits);
      if (open.length !== 1) return true;
      for (const [x, y] of open[0]) to.set(x, y).set(y, x);
      return false;
    });
  }
  return left.every((ways) => ways.some(fits));
}

/** The halves as texts, such as `M1=M2 M3=M4 | RS`: the parts that swap, and each run between the two. The
 *  parts are read in 20 orders and with other names for the nodes, which all have to give one result. */
function halves(text: string, equal?: (a: string, b: string) => boolean): string[] {
  const all = partsOf(text);
  const found = Array.from({ length: 20 }, (_, seed) => {
    const parts = renamed(shuffled(all, seed), seed);
    const name = (i: number): string => parts[i].name;
    const place = new Map(all.map((p, i) => [p.name, i]));
    const inOrder = (names: string[]): string[] =>
      names.sort((a, b) => place.get(a)! - place.get(b)!);
    return halvesOf(parts, (node) => HELD.has(node), equal && ((a, b) => equal(name(a), name(b))))
      .map(({ mates, crossing }) => {
        expect(isOneSwap(parts, mates)).toBe(true);
        const pairs = mates.map((pair) => inOrder(pair.map(name)).join('='));
        const runs = crossing.map(({ parts: run }) => {
          const names = run.map(name);
          return (names[0] > names[names.length - 1] ? names.reverse() : names).join('-');
        });
        const order = (s: string): number => place.get(s.split('=')[0])!;
        pairs.sort((a, b) => order(a) - order(b));
        return [pairs.join(' '), ...(runs.length ? [runs.sort().join(' ')] : [])].join(' | ');
      })
      .sort();
  });
  for (const other of found) expect(other).toEqual(found[0]);
  return found[0];
}

const inLines = (circuit: string): string => circuit.replaceAll(', ', '\n');

/** The inputs of an amplifier with their tail current. */
const INPUTS = `
  M1 n x a t
  M2 n y b t
  MT n t vb gnd`;
const RESISTORS = `
  R1 R vdd x
  R2 R vdd y`;

describe('the halves of a circuit', () => {
  it('are the inputs and the loads of an amplifier, also with one output', () => {
    const ota = `${INPUTS}
      M3 p x x vdd
      M4 p y x vdd`;
    expect(halves(ota)).toEqual(['M1=M2 M3=M4']);
    // A second stage and its Miller capacitor stay out.
    const twoStages = `${ota}
      M6 p out y vdd
      M7 n out vb gnd
      CC C y out`;
    expect(halves(twoStages)).toEqual(['M1=M2 M3=M4']);
  });

  it('are there in a buffer, whose output comes back to a gate of the pair', () => {
    const buffer = `
      M1 n x a t
      M2 n y y t
      MT n t vb gnd
      M3 p x x vdd
      M4 p y x vdd`;
    expect(halves(buffer)).toEqual(['M1=M2 M3=M4']);
  });

  it('are the two sides of a memory cell, whose sources are at the supplies', () => {
    const cell = `
      M1 n q p gnd
      M2 n p q gnd
      M3 p q p vdd
      M4 p p q vdd
      M5 n bl wl q
      M6 n br wl p`;
    expect(halves(cell)).toEqual(['M1=M2 M3=M4 M5=M6']);
  });

  it.each([
    ['a gate at ground', 'M1 p x gnd t, M2 p y b t, MT p t vb vdd, M3 n x x gnd, M4 n y x gnd'],
    [
      'a drain at the supply',
      'M1 n vdd a t, M2 n y b t, MT n t vb gnd, M3 p y vb vdd, M4 p z y vdd',
    ],
  ])('are there in a pair with %s', (_, circuit) => {
    expect(halves(inLines(circuit))[0]).toContain('M1=M2');
  });

  it('have diode loads that match beside cross-coupled ones', () => {
    const loads = `${INPUTS}
      M3 p x x vdd
      M4 p y y vdd
      M5 p x y vdd
      M6 p y x vdd`;
    expect(halves(loads)).toEqual(['M1=M2 M3=M4 M5=M6']);
  });

  it('have the output that agrees best, whatever the names are', () => {
    // Of two mirrors at one output, the one that leads on to a load like that of the other side.
    const outputs = (left: string, right: string): string => `${INPUTS}
      M3 p x x vdd
      M4 p y y vdd
      M5 p ${left} x vdd
      M6 p ${right} x vdd
      M7 p o y vdd
      M8 n ${left} ${left} gnd
      M9 n o ${left} gnd
      R1 R ${right} gnd`;
    expect(halves(outputs('u', 'v'))).toEqual(halves(outputs('v', 'u')));
    // An extra load tells two equal outputs apart.
    const followers = `${INPUTS}${RESISTORS}
      M5 n vdd x o1
      R5 R o1 gnd
      M6 n vdd y o2
      R6 R o2 gnd
      M7 n vdd y o3
      R7 R o3 gnd
      C6 C o2 gnd`;
    expect(halves(followers)).toEqual(['M1=M2 R1=R2 M5=M7 R5=R7']);
  });

  it('go on to a part that agrees on one node alone where no other one can be meant', () => {
    const own = `${INPUTS}
      M3 p x c1 u
      M4 p y c2 v
      M5 p u d1 vdd
      M6 p v d2 vdd`;
    expect(halves(own)).toEqual(['M1=M2 M3=M4 M5=M6']);
    const second = `
      M7 p x c3 w
      M8 p y c4 z`;
    expect(halves(own + second)).toEqual(['M1=M2']);
  });

  it('have one source resistor between them, or one each', () => {
    const one = `${RESISTORS}
      M1 n x a s1
      M2 n y b s2
      RS R s1 s2
      M5 n s1 vb gnd
      M6 n s2 vb gnd`;
    expect(halves(one)).toEqual(['R1=R2 M1=M2 M5=M6 | RS']);
    const two = `${RESISTORS}
      M1 n x a s1
      M2 n y b s2
      RA R s1 t
      RB R s2 t
      MT n t vb gnd`;
    expect(halves(two)).toEqual(['R1=R2 M1=M2 RA=RB']);
  });

  it('are joined by a divider alone, where the inputs have their sources at ground', () => {
    const pseudo = `
      M1 n x a gnd
      M2 n y b gnd
      M3 p x cm vdd
      M4 p y cm vdd
      RA R x cm
      RB R y cm`;
    expect(halves(pseudo)).toEqual(['M1=M2 M3=M4 RA=RB']);
    // A gate or a capacitor on one side takes no current, and a resistor does.
    const one = (part: string): string[] => halves(`${pseudo}\n${part}`);
    expect(one('M5 n o x gnd')).toEqual(['M1=M2 M3=M4 RA=RB']);
    expect(one('C5 C x gnd')).toEqual(['M1=M2 M3=M4 RA=RB']);
    expect(one('R5 R x gnd')).toEqual([]);
  });

  it('have a transistor between them that is a resistor for their sources', () => {
    const degenerated = `${RESISTORS}
      M1 n x a s1
      M2 n y b s2
      M3 n s1 vc s2
      M5 n s1 vb gnd
      M6 n s2 vb gnd`;
    expect(halves(degenerated)).toEqual(['R1=R2 M1=M2 M5=M6 | M3']);
  });
  it('have two such transistors, also where both have their drains on one side', () => {
    const sources = `
      M1 n x a s1
      M2 n y b s2
      I1 I s1 gnd
      I2 I s2 gnd${RESISTORS}`;
    const linear = 'M1=M2 I1=I2 R1=R2 M3=M4';
    expect(halves(`${sources}\nM3 n s1 a s2\nM4 n s2 b s1`)).toEqual([linear]);
    expect(halves(`${sources}\nM3 n s1 a s2\nM4 n s1 b s2`)).toEqual([linear]);
  });

  it('have the switches between them, alone or in a branch', () => {
    const latch = `
      M1 n x y t
      M2 n y x t
      M3 p x y vdd
      M4 p y x vdd
      MT n t clk gnd
      M6 n x rst y`;
    expect(halves(latch)).toEqual(['M1=M2 M3=M4 | M6']);
    const equalizer = `${RESISTORS}
      M1 n x a s1
      M2 n y b s2
      M5 n s1 vb gnd
      M6 n s2 vb gnd
      R3 R s1 r1
      M7 n r1 c1 r2
      R4 R r2 s2
      C3 C s1 k1
      M8 n k1 c2 k2
      C4 C k2 s2`;
    expect(halves(equalizer)).toEqual(['R1=R2 M1=M2 M5=M6 R3=R4 C3=C4 | C3-M8-C4 R3-M7-R4']);
  });

  it.each([
    [
      'three switches in series, a resistor in the middle',
      'S1 n x en m, R3 R m k, S2 n k en y',
      'S1-R3-S2',
    ],
    ['a switch and its complement', 'S1 n x en y, S2 p x enb y', 'S1 S2'],
    ['two resistors of one value', 'R3 R x m, R4 R m y', 'R3-R4'],
  ])('have %s between them', (_, circuit, runs) => {
    expect(halves(`${INPUTS}${RESISTORS}\n${inLines(circuit)}`)[0].split(' | ')[1]).toBe(runs);
  });
  it.each([
    ['one diode', 'D1 D x y'],
    ['a switch that one side drives', 'S1 n x a k, S2 n k en m, S3 n m b2 y'],
    ['two switches that short both sides to one node', 'S1 n x en m, S2 n y en m'],
    ['two current sources in series', 'I1 I x m, I2 I y m'],
  ])('do not have %s between them', (_, circuit) => {
    const [found] = halves(`${INPUTS}${RESISTORS}\n${inLines(circuit)}`);
    expect(found).toContain('M1=M2');
    expect(found).not.toContain('|');
  });
  it('do not have two resistors of unlike values between them', () => {
    const circuit = `${INPUTS}${RESISTORS}
      R3 R x m
      R4 R m y`;
    expect(halves(circuit, (a, b) => !/R[34]/.test(a + b))).toEqual(['M1=M2 R1=R2']);
  });

  it('swap each node with one other node, also where a part fits in two ways', () => {
    // The nodes on both sides of the switches are all alike, up to the capacitors.
    const capacitors = `${INPUTS}${RESISTORS}
      RA R a cm
      RB R b cm
      C1 C a x
      C2 C b y
      C3 C a y
      C4 C b x`;
    expect(halves(capacitors)).toEqual(['M1=M2 R1=R2 RA=RB C1=C2 C3=C4 | RA-RB']);
    const chopper = `${INPUTS}${RESISTORS}
      SX n x rst y
      S1 n p phi x
      S2 n q phi y
      S3 n p phib y
      S4 n q phib x
      M5 n u p w
      M6 n v q w
      M7 n w vb gnd
      R3 R vdd u
      R4 R vdd v
      F1 n vdd u f
      F2 n vdd v g
      F3 n f vb gnd
      F4 n g vb gnd
      C1 C f v
      C2 C g u
      S5 n i phi f
      S6 n j phi g
      S7 n i phib g
      S8 n j phib f`;
    // The switches of one half can pair up in two ways, so the names of the nodes choose there.
    for (let seed = 0; seed < 20; seed++) {
      const parts = renamed(shuffled(partsOf(chopper), seed), seed);
      const found = halvesOf(parts, (node) => HELD.has(node));
      expect(found.every(({ mates }) => isOneSwap(parts, mates))).toBe(true);
      expect(found[0].mates).toHaveLength(11);
    }
  });

  it('are found for each of two amplifiers', () => {
    const second = `
      M3 n u c w
      M4 n v d w
      M5 n w vb gnd`;
    expect(halves(`${INPUTS}${second}`)).toEqual(['M1=M2', 'M3=M4']);
  });

  it('are found in each of three equal amplifiers with a resistor to one load', () => {
    const three = [1, 2, 3].map(
      (i) => `
      A${i} n p${i} ref t${i}
      B${i} n q${i} o${i} t${i}
      T${i} n t${i} vb gnd
      C${i} p p${i} p${i} vdd
      D${i} p q${i} p${i} vdd
      P${i} p o${i} q${i} vdd
      R${i} R o${i} load`,
    );
    expect(halves(three.join(''))).toEqual(['A1=B1 C1=D1', 'A2=B2 C2=D2', 'A3=B3 C3=D3']);
  });

  it('are found once in parts that stand twice on the same nodes', () => {
    const twice = `${INPUTS}${RESISTORS}
      M3 n x a t
      R3 R y vdd
      C1 C x y
      C2 C y x`;
    expect(halves(twice)).toEqual(['M1=M2 R1=R2 | C1 C2']);
  });

  it.each([
    ['a part that joins nothing', 'M9 n x x x'],
    ['a branch that a box can load', 'S1 n x en m, S2 n m en y, X1 box m'],
    ['switches in series with one beside them', 'S1 n x en m, S2 n m en2 y, S3 n x en m'],
  ])('are there with %s', (_, circuit) => {
    expect(halves(`${INPUTS}${RESISTORS}\n${inLines(circuit)}`)).toEqual(['M1=M2 R1=R2']);
  });

  it.each([2, 5, 12])('are found over %i inputs of which switches choose one', (count) => {
    const inputs = Array.from(
      { length: count },
      (_, i) => `
      A${i} n p${i} a t
      B${i} n q${i} b t
      C${i} n x g${i} p${i}
      D${i} n y g${i} q${i}`,
    );
    const pairs = inputs.map((_, i) => `A${i}=B${i} C${i}=D${i}`);
    expect(halves(`MT n t vb gnd${RESISTORS}${inputs.join('')}`)).toEqual([
      ['R1=R2', ...pairs].join(' '),
    ]);
  });

  it.each([2, 3, 4, 6])('are found in a pair of %i equal cells in parallel', (count) => {
    const cells = Array.from(
      { length: count },
      (_, i) => `
      A${i} n p${i} a t
      B${i} n q${i} b t
      C${i} n x vc p${i}
      D${i} n y vc q${i}`,
    );
    const parts = partsOf(`MT n t vb gnd${RESISTORS}${cells.join('')}`);
    const [first, ...others] = halvesOf(parts, (node) => HELD.has(node));
    expect(others).toEqual([]);
    expect(first.mates).toHaveLength(2 * count + 1);
    // A transistor of one cell and its cascode go to one cell of the other half.
    const mate = new Map(first.mates.flatMap(([a, b]) => [[a, b] as const, [b, a] as const]));
    const other = (name: string): string =>
      parts[mate.get(parts.findIndex((p) => p.name === name))!].name;
    for (let i = 0; i < count; i++) {
      expect(other(`A${i}`)).toMatch(/^B/);
      expect(other(`C${i}`)).toBe(other(`A${i}`).replace('B', 'D'));
    }
  });

  it.each([
    [2, ''],
    [3, ''],
    [6, ''],
    [3, 'inverters of its own for '],
    [5, 'inverters of its own for '],
  ])(
    'join each of %i bits of a capacitor converter with the same bit, with %seach',
    (count, own) => {
      const bits = Array.from({ length: count }, (_, i) => i);
      const bit = (i: number): string => `
      CP${i} C x p${i}
      CN${i} C y q${i}
      SA${i} n p${i} d${i} ref
      SB${i} n p${i} e${i} gnd
      SC${i} n q${i} d${i} gnd
      SD${i} n q${i} e${i} ref${
        own &&
        `
      NI${i} n e${i} d${i} gnd
      PI${i} p e${i} d${i} vdd`
      }`;
      const latch = `
      M1 n u x t
      M2 n v y t
      MT n t vb gnd
      M3 p u v vdd
      M4 p v u vdd`;
      const pairs = bits.map((i) => `CP${i}=CN${i} SA${i}=SD${i} SB${i}=SC${i}`);
      expect(halves(latch + bits.map(bit).join(''))).toContain(['M1=M2 M3=M4', ...pairs].join(' '));
    },
  );

  it('are found in a circuit with many equal branches', () => {
    const cells = Array.from(
      { length: 256 },
      (_, i) => `
      C${i} C x k${i}
      S${i} n k${i} d${i} l${i}
      D${i} C y l${i}`,
    );
    const [first, ...others] = halvesOf(partsOf(`${INPUTS}${RESISTORS}${cells.join('')}`), (node) =>
      HELD.has(node),
    );
    expect(first.mates).toHaveLength(258);
    expect(others).toEqual([]);
  });

  it('are found beside a long string of resistors with a comparator and a switch at each tap', () => {
    const levels = Array.from(
      { length: 200 },
      (_, i) => `
      RS${i} R r${i} r${i + 1}
      MA${i} n x${i} in t${i}
      MB${i} n y${i} r${i} t${i}
      MT${i} n t${i} vb gnd
      MC${i} p x${i} x${i} vdd
      MD${i} p y${i} x${i} vdd
      MS${i} n bus d${i} r${i}`,
    ).join('');
    const amplifier = `
      M1 n x inp zp
      M2 n y inn zn
      R1 R zp z
      R2 R zn z
      MZ n z vb gnd
      R3 R x vdd
      R4 R y vdd`;
    const parts = partsOf(levels + amplifier);
    const found = halvesOf(parts, (node) => HELD.has(node)).map(({ mates }) =>
      mates.flatMap((pair) => pair.map((i) => parts[i].name)).sort(),
    );
    expect(found).toHaveLength(201);
    expect(found).toContainEqual(['M1', 'M2', 'R1', 'R2', 'R3', 'R4']);
  });

  it('can have halves of their own, as in a double-balanced mixer', () => {
    const mixer = `${RESISTORS}
      M1 n x lp s1
      M2 n y ln s1
      M3 n x ln s2
      M4 n y lp s2
      M5 n s1 a t
      M6 n s2 b t
      MT n t vb gnd`;
    expect(halves(mixer)).toEqual(['M1=M2', 'M3=M4', 'R1=R2 M1=M4 M2=M3 M5=M6']);
    // The search starts at the inductor between the outputs here, and not at the sources.
    expect(halves(`${mixer}\nL1 L x y`)).toEqual([
      'M1=M2',
      'M3=M4',
      'R1=R2 M1=M4 M2=M3 M5=M6 | L1',
    ]);
  });

  it('do not have halves of their own in branches that share the tail with the other half', () => {
    const latched = `${RESISTORS}
      M1 n p a t
      M2 n q b t
      M3 n x vc p
      M4 n y vc q
      M5 n x y t
      M6 n y x t
      MT n t vb gnd`;
    expect(halves(latched)).toEqual(['R1=R2 M1=M2 M3=M4 M5=M6']);
  });

  it('have no cascode between them that carries the current of one input', () => {
    const cascode = `
      M1 n p a t
      M2 n x b t
      MT n t vb gnd
      M3 n x vc p
      R1 R vdd x`;
    expect(halves(cascode)).toEqual(['M1=M2']);
  });

  it('are the two sides of a folded cascode, also below a mirror with the gates at one output', () => {
    const cascode = `
      M1 n f1 a t
      M2 n f2 b t
      MT n t vb gnd
      M3 p f1 g vdd
      M4 p f2 g vdd
      M5 p g vc f1
      M6 p y vc f2
      M7 n g vd g1
      M8 n y vd g2
      M9 n g1 vb gnd
      M10 n g2 vb gnd`;
    expect(halves(cascode)).toEqual(['M1=M2 M3=M4 M5=M6 M7=M8 M9=M10']);
  });

  it('are joined at the sources, also where the output of an op amp goes back to one input', () => {
    const amplifier = `
      M1 n x o p
      M2 n y b q
      P1 p x x vdd
      P2 p y x vdd
      P3 p o y vdd
      N3 n o vb gnd
      CC C y o
      RA R p u
      RB R q v`;
    const own = 'IA I p gnd, IB I q gnd';
    expect(halves(inLines(`${amplifier}, ${own}, S1 n u e v, S2 p u f v`))).toEqual([
      'M1=M2 P1=P2 RA=RB IA=IB | S1 S2',
    ]);
    expect(halves(inLines(`${amplifier}, RC R u t, RD R v t, MT n t vb gnd`))).toEqual([
      'M1=M2 P1=P2 RA=RB RC=RD',
    ]);
  });

  it('are joined over a resistor or a switch in the lead of each source', () => {
    const rest = `MT n t vb gnd${RESISTORS}`;
    const inputs = 'M1 n x a p, M2 n y b q';
    expect(halves(inLines(`${inputs}, SA n p e t, SB n q e t, ${rest}`))).toEqual([
      'M1=M2 SA=SB R1=R2',
    ]);
    const buffer = 'M1 n x a p, M2 n y y q';
    expect(halves(inLines(`${buffer}, RA R p t, RB R q t, ${rest}`))).toEqual([
      'M1=M2 RA=RB R1=R2',
    ]);
    expect(halves(inLines(`${buffer}, SA n p e t, SB n q e t, ${rest}`))).toEqual([
      'M1=M2 SA=SB R1=R2',
    ]);
  });

  it('go on to a second stage of which one side alone has a load', () => {
    const branch = (i: number): string =>
      `A${i} n u${i} x p${i}, RA${i} R p${i} gnd, HA${i} R vdd u${i}, ` +
      `B${i} n v${i} y q${i}, RB${i} R q${i} gnd, HB${i} R vdd v${i}`;
    const stages = `${INPUTS}${RESISTORS}, ${branch(1)}, ${branch(2)}, RL R u1 w, CL C w gnd`;
    const all = 'M1=M2 R1=R2 A1=B1 RA1=RB1 HA1=HB1 A2=B2 RA2=RB2 HA2=HB2';
    const found = (between: string): string[] =>
      halves(inLines(`${stages}, ${between}`))
        .flatMap((h) => h.split(' | ')[0].split(' '))
        .sort();
    expect(found('RT R u1 v1')).toEqual(all.split(' ').sort());
    expect(found('RC R u1 m, RD R v1 m')).toEqual([...all.split(' '), 'RC=RD'].sort());
  });

  it('are the inputs of an amplifier with a resistor from its output to one of them', () => {
    const amplifier = `
      MT n t vb gnd
      M3 p x x vdd
      M4 p y y vdd
      M5 p z x vdd
      M6 p o y vdd
      M7 n z z gnd
      M8 n o z gnd
      RI R in a
      RF R o a`;
    const rest = 'M3=M4 M5=M6 M7=M8';
    expect(halves(inLines(`M1 n x a t, M2 n y b t, ${amplifier}`))).toEqual([`M1=M2 ${rest}`]);
    const sources = 'M1 n x a p, M2 n y b q, RA R p t, RB R q t';
    expect(halves(inLines(`${sources}, ${amplifier}`))).toEqual([`M1=M2 RA=RB ${rest}`]);
  });

  it('are found from a resistor between them where the types of the transistors are unknown', () => {
    const amplifier = `
      M1 mos x a t
      M2 mos y b t
      MT mos t vb gnd
      P1 mos x p vdd
      P2 mos y p vdd
      RA R x p
      RB R y p
      P3 mos o y vdd
      N3 mos o vb gnd
      RC R y z
      CC C z o`;
    expect(halves(inLines(amplifier))).toEqual(['M1=M2 P1=P2 RA=RB']);
  });

  it('can have two opposed diodes between them, and no current source', () => {
    const joints = (circuit: string): (readonly string[])[] =>
      halvesOf(partsOf(inLines(circuit)), (node) => HELD.has(node)).flatMap(({ joined }) =>
        joined.map(({ nodes }) => [...nodes].sort()),
      );
    expect(halves(inLines(`${INPUTS}${RESISTORS}, D1 D x y, D2 D y x`))).toEqual([
      'M1=M2 R1=R2 D1=D2',
    ]);
    expect(joints(`${INPUTS}${RESISTORS}, D1 D x y, D2 D y x`)).toEqual([['x', 'y']]);
    const ground = 'M1 n x a gnd, M2 n y b gnd, D1 D x y, D2 D y x, RL R y gnd';
    expect(halves(inLines(`${ground}${RESISTORS}`))).toEqual([]);
    const sources = 'M1 n x a p, M2 n y b q, IA I p m, IB I q m, MT n m vb gnd';
    expect(halves(inLines(`${sources}${RESISTORS}`))).toEqual([]);
  });

  it.each([
    [3, 2],
    [2, 1],
  ])('are found where one side has %i cells in parallel and the other one %i', (...counts) => {
    const cells = ['a', 'b'].flatMap((g, side) =>
      Array.from(
        { length: counts[side] },
        (_, i) => `
        ${g}M${i} n ${g}${i} ${g} t
        ${g}C${i} n ${'xy'[side]} vc ${g}${i}`,
      ),
    );
    const [{ opposite }] = halvesOf(partsOf(`MT n t vb gnd${RESISTORS}${cells.join('')}`), (node) =>
      HELD.has(node),
    );
    for (const [from, to] of opposite) expect(opposite.get(to)).toBe(from);
  });

  it('are found in each of two pairs in parallel, with the nodes where a current comes in', () => {
    const pair = (i: number): string => `
      M${i}1 n x a p${i}
      M${i}2 n y b q${i}
      MT${i}1 n p${i} vb gnd
      MT${i}2 n q${i} vb gnd
      RA${i} R p${i} m${i}
      S${i} n m${i} e n${i}
      RB${i} R n${i} q${i}`;
    const parts = partsOf(`${RESISTORS}${pair(1)}${pair(2)}`);
    const [found, ...more] = halvesOf(parts, (node) => HELD.has(node));
    expect(more).toEqual([]);
    const ends = [
      ['p1', 'q1'],
      ['p2', 'q2'],
    ];
    expect(found.crossing.map(({ between }) => [...between].sort()).sort()).toEqual(ends);
    expect(found.joined.map(({ nodes }) => [...nodes].sort()).sort()).toEqual(ends);
    for (const [x, y] of ends) expect(found.opposite.get(x)).toBe(y);
    for (const { between, parts: run } of found.crossing)
      expect(terminalsIn(parts[run[0]]).map(([, node]) => node)).toContain(between[0]);
  });

  it.each([
    ['a mirror with several outputs', 'M0 n g g gnd, M1 n x g gnd, M2 n y g gnd, M3 n z g gnd'],
    ['three equal inputs', 'M1 n x a t, M2 n x b t, M3 n x c t, MT n t vb gnd'],
    ['a NAND gate', 'M1 p y a vdd, M2 p y b vdd, M3 n y a m, M4 n m b gnd'],
    ['a NOR gate', 'M1 n y a gnd, M2 n y b gnd, M3 p y a m, M4 p m b vdd'],
    ['two inverters in a chain', 'M1 n y x gnd, M2 p y x vdd, M3 n z y gnd, M4 p z y vdd'],
    [
      'a ring of three inverters',
      'M1 n y x gnd, M2 p y x vdd, M3 n z y gnd, M4 p z y vdd, M5 n x z gnd, M6 p x z vdd',
    ],
    [
      'two stages of a chain with feedback',
      'M1 n x a gnd, R1 R vdd x, C1 C x g, RB R g vb, M2 n y g gnd, R2 R vdd y, RF R x y',
    ],
    [
      'an inverter that drives a transimpedance amplifier of three inverters',
      'N1 n x a gnd, P1 p x a vdd, N2 n u x gnd, P2 p u x vdd, N3 n v u gnd, P3 p v u vdd, ' +
        'N4 n y v gnd, P4 p y v vdd, RF R x y',
    ],
    [
      'two stages of a chain with a resistor before each gate',
      'N1 n x a gnd, P1 p x a vdd, RA R in a, N2 n u x gnd, P2 p u x vdd, N3 n v u gnd, P3 p v u vdd, ' +
        'RB R v b, N4 n y b gnd, P4 p y b vdd, RF R x y',
    ],
    [
      'two stages behind a power switch',
      'M1 n x a gnd, L1 p x vb v, M2 n y b gnd, L2 p y vb v, MP p v en vdd',
    ],
    [
      'two source followers in a chain',
      'M1 n vdd a p, I1 I p gnd, C1 C p b, M2 n vdd b q, I2 I q gnd, RF R p q',
    ],
    [
      'two source followers behind a power switch',
      'M1 p gnd a x, L1 p x vb v, M2 p gnd b y, L2 p y vb v, MP p v en vdd',
    ],
    [
      'two stages of a chain with one supply filter',
      'C1 C in i, RA R i a, RC R i vb, M1 n x a gnd, R1 R f x, C2 C x j, RB R j b, RD R j vb, ' +
        'M2 n y b gnd, R2 R f y, RV R vdd f',
    ],
    ['a beta multiplier', 'M1 n x x gnd, M2 n y x s, R1 R s gnd, M3 p x y vdd, M4 p y y vdd'],
    [
      'a class-AB output',
      'M1 n o n gnd, M2 p o p vdd, M3 n p va n, M4 p n vb p, M5 p p vc vdd, M6 n n vd gnd',
    ],
    [
      'two amplifiers with a coupling capacitor',
      'M1 n x a gnd, M2 n y b gnd, R1 R vdd x, R2 R vdd y, C1 C x y',
    ],
    [
      'two amplifiers with a capacitor each to one node',
      'M1 n x a gnd, M2 n y b gnd, R1 R vdd x, R2 R vdd y, C1 C x m, C2 C y m',
    ],
    ['two diodes on one tail', 'M1 n a a t, M2 n b b t, MT n t vb gnd, R1 R vdd a, R2 R vdd b'],
    ['a pair of an unknown type', 'M1 mos x a t, M2 mos y b t, MT mos t vb gnd'],
    [
      'the taps of a divider',
      'RA R out f1, RB R f1 f2, RC R f2 f3, RD R f3 gnd, S1 n fb b1 f1, S2 n fb b2 f2, S3 n fb b3 f3',
    ],
    [
      'an R-2R ladder',
      'R0 R n1 gnd, R1 R n1 n2, R2 R n2 n3, R3 R n3 ref, A1 R n1 s1, A2 R n2 s2, A3 R n3 s3, ' +
        'S1 p s1 b1 vdd, T1 n s1 b1 gnd, S2 p s2 b2 vdd, T2 n s2 b2 gnd, S3 p s3 b3 vdd, T3 n s3 b3 gnd',
    ],
  ])('are not in %s', (_, circuit) => {
    expect(halves(inLines(circuit))).toEqual([]);
  });

  it('leave out two parts that are not equal, and keep the rest', () => {
    const cascoded = `
      M1 n u a t
      M2 n v b t
      M3 n x c1 u
      M4 n y c2 v
      MT n t vb gnd${RESISTORS}`;
    expect(halves(cascoded)).toEqual(['M1=M2 M3=M4 R1=R2']);
    const isEqual = (a: string, b: string): boolean => !/M[34]/.test(a + b);
    expect(halves(cascoded, isEqual)).toEqual(['M1=M2']);
  });
});
