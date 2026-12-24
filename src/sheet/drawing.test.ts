// The drawing of each library circuit shows the circuit. The plain list that it is made from has the parts,
// nodes and ports of the flat circuit, and the drawing is read back into nodes and compared with the list.

import { drawCircuit } from '@gmid/circuit-drawing';
import { faultsOf, touching } from '@gmid/circuit-drawing/readback';
import { describe, expect, it } from 'vitest';
import { flatOf } from './circuit.fixtures';
import { circuitOfSheet, flatCircuit, type CircuitOfSheet, type FlatCircuit } from './flat';
import { REFS, loadLibrary } from './library.fixtures';
import { linesOf } from './lines';
import { resolveSheetRefs } from './resolve';
import { treeOf } from './structure';
import { childPath, type SheetDoc } from './types';

const flatOfSheet = (doc: SheetDoc): FlatCircuit =>
  flatCircuit(treeOf(linesOf(resolveSheetRefs(doc, REFS).doc)).levels.values());

/** The parts of a plain list, each as a line with its kind and its nodes. */
const listed = ({ parts }: CircuitOfSheet): string[] =>
  parts.map((p) => {
    const nodes = 'between' in p ? p.between : 'g' in p ? [p.d, p.g, p.s, p.b] : [];
    return [p.name, p.kind, ...nodes].join(' ');
  });
/** The same lines, from the flat circuit. */
const stated = ({ devices, elements }: FlatCircuit): string[] => [
  ...devices.flatMap(({ name, line, wires }) =>
    wires.map(({ d, g, s, b }, i) => {
      const placed = wires.length > 1 ? `${name}[${i}]` : name;
      return `${placed} ${line.polarity} ${d} ${g} ${s} ${b}`;
    }),
  ),
  ...elements.map(
    ({ sheet, element: { name, kind }, from, to }) =>
      `${childPath(sheet.inst, name)} ${kind} ${from} ${to}`,
  ),
];
/** The sheet with its components from the last to the first, each resistor and capacitor turned. */
const turned = (doc: SheetDoc): SheetDoc => ({
  ...doc,
  elements:
    doc.elements &&
    [...doc.elements].reverse().map((e) => {
      const [a, b] = e.between;
      return e.kind === 'R' || e.kind === 'C' ? { ...e, between: [b, a] as [string, string] } : e;
    }),
});

describe.each(loadLibrary())('$file', ({ doc }) => {
  it.each([
    ['as it is', doc],
    ['with its components in another order', turned(doc)],
  ])('reads back as the same circuit, %s', (_, sheet) => {
    const flat = flatOfSheet(sheet);
    const circuit = circuitOfSheet(flat);
    expect(listed(circuit)).toEqual(stated(flat));
    for (const port of [...(sheet.ports ?? []), ...flat.levels.map((l) => l.wire)])
      expect(circuit.ports).toContain(port);

    const drawing = drawCircuit(circuit);
    expect(circuit.undrawn).toEqual([]);
    expect(drawing.parts.length).toBe(circuit.parts.length);
    expect(faultsOf(drawing, circuit)).toEqual([]);
    expect(touching(drawing)).toEqual([]);
  });
});

describe('the plain list', () => {
  const flat = flatOf(
    {
      pair: ['n x inp tail well', 'n out inn tail well'],
      load: 'p out x vdd vdd',
      I1: 'I tail gnd',
      V1: 'V vdd x',
      C1: 'C out gnd',
    },
    ['inp', 'inn', 'out'],
  );
  const [sheet] = flat.sheets;
  const levels = [{ sheet, wire: 'vdd' }] as unknown as FlatCircuit['levels'];

  it('has each placement, each component and each node that something holds', () => {
    const circuit = circuitOfSheet({ ...flat, levels, sheets: [{ ...sheet, open: ['well'] }] });
    expect(listed(circuit)).toEqual([
      'pair[0] n x inp tail well',
      'pair[1] n out inn tail well',
      'load p out x vdd vdd',
      'I1 I tail gnd',
      'V1 V vdd x',
      'C1 C out gnd',
    ]);
    expect(circuit.ports).toEqual(['inp', 'inn', 'out', 'well', 'vdd']);
    expect(circuit.undrawn).toEqual([]);
  });

  it('has each node whose voltage the tool finds', () => {
    const toFind = [{ sheet, written: 'tail', wire: 'tail' }];
    const circuit = circuitOfSheet({ ...flat, toFind, sheets: [{ ...sheet, open: [] }] });
    expect(circuit.ports).toEqual(['inp', 'inn', 'out', 'tail']);
  });

  it('has a transistor whose table states no channel type, without a type', () => {
    const devices = flat.devices.map((d) =>
      d.name === 'load' ? { ...d, line: { ...d.line, polarity: undefined } } : d,
    );
    const circuit = circuitOfSheet({ ...flat, devices, sheets: [{ ...sheet, open: [] }] });
    expect(listed(circuit)).toContain('load mos out x vdd vdd');
    expect(circuit.undrawn).toEqual([]);
  });
});

describe('the transistors that a drawing cannot show', () => {
  const { doc } = loadLibrary().find((s) => s.file.includes('cs-amp-current-source'))!;
  const [first, ...rest] = doc.blocks!;
  const withFirst = (change: Partial<typeof first>): CircuitOfSheet =>
    circuitOfSheet(flatOfSheet({ ...doc, blocks: [{ ...first, ...change }, ...rest] }));

  it('are those that name too few nodes', () => {
    const { d: _, ...nodes } = first.nodes as unknown as Record<string, string>;
    const circuit = withFirst({ nodes: nodes as unknown as typeof first.nodes });
    expect(circuit.undrawn).toEqual([first.name]);
    expect(circuit.parts.map((p) => p.name)).not.toContain(first.name);
  });
});
