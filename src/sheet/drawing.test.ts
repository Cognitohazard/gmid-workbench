// The drawing of each library circuit shows the circuit: it is read back into nodes and compared with the
// parts and nodes of the sheet.

import { drawCircuit } from '@gmid/circuit-drawing';
import { faultsOf, touching } from '@gmid/circuit-drawing/readback';
import { describe, expect, it } from 'vitest';
import { circuitOfSheet, flatCircuit, type CircuitOfSheet } from './flat';
import { REFS, loadLibrary } from './library.fixtures';
import { linesOf } from './lines';
import { resolveSheetRefs } from './resolve';
import { treeOf } from './structure';
import type { SheetDoc } from './types';

const circuitOf = (doc: SheetDoc): CircuitOfSheet =>
  circuitOfSheet(flatCircuit(treeOf(linesOf(resolveSheetRefs(doc, REFS).doc)).levels.values()));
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
    const circuit = circuitOf(sheet);
    const drawing = drawCircuit(circuit);
    expect(circuit.undrawn).toEqual([]);
    expect(drawing.parts.length).toBe(circuit.parts.length);
    expect(faultsOf(drawing, circuit)).toEqual([]);
    expect(touching(drawing)).toEqual([]);
  });
});

describe('the transistors that a drawing cannot show', () => {
  const { doc } = loadLibrary().find((s) => s.file.includes('cs-amp-current-source'))!;
  const [first, ...rest] = doc.blocks!;
  const withFirst = (change: Partial<typeof first>): CircuitOfSheet =>
    circuitOf({ ...doc, blocks: [{ ...first, ...change }, ...rest] });

  it('are those that name too few nodes', () => {
    const { d: _, ...nodes } = first.nodes as unknown as Record<string, string>;
    const circuit = withFirst({ nodes: nodes as unknown as typeof first.nodes });
    expect(circuit.undrawn).toEqual([first.name]);
    expect(circuit.parts.map((p) => p.name)).not.toContain(first.name);
  });
});
