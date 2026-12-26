// The nodes of a design that only output resistances hold, on the synthetic device: which nodes these are, how
// far they move, and which transistor leaves saturation first.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo } from '../demo';
import { nodeVoltageName } from '../expr';
import type { DeviceTable } from '../types';
import { evaluateSheet } from './eval';
import type { FileSheet } from './file';
import { evaluatePartly, holdDesign, type HeldDesign } from './held';
import { loadLibrary, sheet, table } from './library.fixtures';
import type { LinedSheet } from './lines';
import { heldNodes, type HeldNodes } from './loose';
import type { SheetElement } from './types';

const devices: Record<string, DeviceTable> = { n: table, p: signedMirrorDemo(table) };
const byName = Object.assign((name: string) => devices[name], {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
});
/** The sized design of a sheet, with each gate at its voltage of the design point. */
const designOf = (doc: LinedSheet): HeldDesign => {
  const sized = evaluateSheet(doc, table, byName, { operatingPoint: true });
  return holdDesign(doc, sized, table, byName, undefined, { gatesStay: true });
};
const heldOf = (doc: LinedSheet): HeldNodes => heldNodes(designOf(doc))!;
/** A sheet without its feedback loops: the tool finds the voltage of each port that a loop drives. */
const withoutLoops = ({ feedback = {}, imposed = {}, ...file }: FileSheet): FileSheet => ({
  ...file,
  imposed: {
    ...imposed,
    ...Object.fromEntries(Object.values(feedback).map((port) => [port, 'find'])),
  },
});
const amplifiers = loadLibrary().filter(({ source }) => source.feedback);

describe('the nodes that only output resistances hold', () => {
  it('finds one node in each library amplifier without its loops, at the output', () => {
    expect(amplifiers.length).toBeGreaterThan(10);
    for (const { file } of amplifiers) {
      const { loose } = heldOf(sheet(file, withoutLoops));
      expect(loose, file).toHaveLength(1);
      expect(['out', 'outp', 'outn'], file).toContain(loose[0].node);
    }
  });

  it('finds none where the loops of the sheet hold the outputs', () => {
    for (const { file, doc } of amplifiers) expect(heldOf(doc).loose, file).toEqual([]);
  });

  it('moves the output of a common-source stage by 1 % of its current over both output conductances', () => {
    const design = designOf(sheet('stages/cs-amp-current-source-load.json', withoutLoops));
    const { nodes, loose } = heldNodes(design)!;
    const [drive, load] = ['in', 'load'].map(
      (name) => design.sized.blocks!.find((b) => b.name === name)!.point!,
    );
    const { moves, gds } = nodes.out;
    expect(loose).toEqual([{ node: 'out' }]);
    expect(Math.abs(moves[0].by)).toBeCloseTo((0.01 * drive.id) / (drive.gds + load.gds), 6);
    expect(gds).toBeCloseTo(1, 6);
  });
});

describe('the transistor that leaves saturation first', () => {
  /** The design with the current of a top-level transistor off by a share: an ideal source beside it adds that. */
  const withError = (design: HeldDesign, name: string, share: number): HeldDesign => {
    const line = design.sheet.transistors!.find((t) => t.name === name)!;
    const { d, s } = line.nodes!;
    const { id } = design.sized.blocks!.find((b) => b.name === name)!.sizing!;
    const between = line.polarity === 'p' ? [s, d] : [d, s];
    const source = { name: 'error', kind: 'I', between, value: share * id } as SheetElement;
    return {
      ...design,
      sheet: { ...design.sheet, elements: [...(design.sheet.elements ?? []), source] },
    };
  };

  /** A sheet without its loops and with other numbers for some of its params. */
  const withNumbers =
    (numbers: Readonly<Record<string, number>>) =>
    (file: FileSheet): FileSheet => ({
      ...withoutLoops(file),
      params: file.params!.map((p) => ({ ...p, value: numbers[p.name] ?? p.value })),
    });

  it.each([
    ['otas/gain-boosted-cascode-ota.json', 'casc_n', {}],
    ['otas/folded-cascode-ota.json', 'ncasc', {}],
    ['multistage/fd-telescopic-ota.json', 'cascn', {}],
    // The second stage takes a much larger error than the first one to move the output as far.
    ['multistage/two-stage-miller-ota.json', 's2', { VDD: 1.5, V_out2: 1.1 }],
  ])(
    'is at its edge in %s where the current has the error of the note',
    (file, device, numbers) => {
      const design = designOf(sheet(file, withNumbers(numbers)));
      const { nodes, loose } = heldNodes(design)!;
      const [{ node, leaves }] = loose;
      expect(leaves!.device).toBe(device);
      expect(leaves!.error).toBeLessThan(0.01);
      let last = design.sized;
      /** The headroom of the transistor at a part of that error. The search starts at the point before. */
      const roomAt = (part: number): number => {
        const levels = Object.entries(last.nodes!.levels);
        const near = Object.fromEntries(
          levels.map(([n, { level }]) => [nodeVoltageName(n), level]),
        );
        const off = withError(design, nodes[node].moves[0].device, part * leaves!.error);
        last = evaluatePartly(off, {}, undefined, { near });
        const { checks } = last.blocks!.find(({ name }) => name === device)!;
        return checks.find(({ id }) => id === 'region')!.margin;
      };
      const sign = roomAt(0.3) < roomAt(-0.3) ? 1 : -1;
      const [half, before, after] = [0.6, 0.98, 1.02].map((part) => roomAt(sign * part));
      expect(half).toBeGreaterThan(before);
      expect(before).toBeGreaterThan(0);
      expect(after).toBeLessThan(0);
    },
  );

  it('takes the same error in either half of a fully differential amplifier', () => {
    const [{ leaves }] = heldOf(sheet('multistage/fd-telescopic-ota.json', withoutLoops)).loose;
    const errorOf = (name: string): number =>
      leaves!.errors.find(({ device }) => device === name)!.error;
    expect(leaves!.errors[0].error).toBeCloseTo(leaves!.error, 9);
    for (const name of ['load', 'in'])
      expect(errorOf(name) / errorOf(`${name}_b`), name).toBeCloseTo(1, 4);
  });
});
