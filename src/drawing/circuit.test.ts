// What the drawing reads from the connections alone: the columns, the parts that lie between them, the
// supplies and the ports. Nothing marks a part by hand.

import { describe, expect, it } from 'vitest';
import { flatOf } from '../sheet/circuit.fixtures';
import { flatCircuit, type FlatCircuit } from '../sheet/flat';
import { REFS, loadLibrary } from '../sheet/library.fixtures';
import { linesOf } from '../sheet/lines';
import { resolveSheetRefs } from '../sheet/resolve';
import { treeOf } from '../sheet/structure';
import type { SheetDoc } from '../sheet/types';
import { circuitToDraw, type CircuitToDraw } from './circuit';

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
  circuitToDraw(flatOf(parts, ports));

/** The same netlist with its lines from the last to the first, and each resistor and capacitor with its
 *  two nodes the other way round. */
const turned = (parts: Record<string, string>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(parts)
      .reverse()
      .map(([name, part]) => {
        const [kind, a, b, ...rest] = part.split(' ');
        return [name, kind === 'R' || kind === 'C' ? [kind, b, a, ...rest].join(' ') : part];
      }),
  );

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
    ['a load capacitor', { ...stage, CL: 'C gnd out' }, ['CL', 'M2 M1'], []],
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

describe('the library circuits', () => {
  const flat = (doc: SheetDoc): FlatCircuit =>
    flatCircuit(treeOf(linesOf(resolveSheetRefs(doc, REFS).doc)).levels.values());
  /** The sheet with its components from the last to the first, each resistor and capacitor turned. */
  const other = (doc: SheetDoc): SheetDoc => ({
    ...doc,
    elements:
      doc.elements &&
      [...doc.elements].reverse().map((e) => {
        const [a, b] = e.between;
        return e.kind === 'R' || e.kind === 'C' ? { ...e, between: [b, a] as [string, string] } : e;
      }),
  });
  it.each(loadLibrary())('$file has the same columns in another order', ({ doc }) => {
    const [a, b] = [circuitToDraw(flat(doc)), circuitToDraw(flat(other(doc)))];
    expect(columns(b)).toEqual(columns(a));
    expect(bridges(b)).toEqual(bridges(a));
  });

  it('have the compensation resistor beside its capacitor', () => {
    const { doc } = loadLibrary().find((s) => s.file.includes('two-stage-miller'))!;
    expect(bridges(circuitToDraw(flat(doc)))).toEqual(['Cc Rz']);
    expect(bridges(circuitToDraw(flat(other(doc))))).toEqual(['Cc Rz']);
  });

  it('return a transistor that names too few nodes', () => {
    const { doc } = loadLibrary().find((s) => s.file.includes('cs-amp-current-source'))!;
    const [first, ...rest] = doc.blocks!;
    const { d: _, ...nodes } = first.nodes as unknown as Record<string, string>;
    const half = { ...first, nodes: nodes as unknown as typeof first.nodes };
    const c = circuitToDraw(flat({ ...doc, blocks: [half, ...rest] }));
    expect(c.undrawn).toEqual([first.name]);
    expect(columns(c).join()).not.toContain(first.name);
  });
});
