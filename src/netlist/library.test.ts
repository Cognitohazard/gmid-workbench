// Every circuit of the sheet library, written by the app's own netlist export and read back: the same
// transistors on the same nodes, with the same width and length, and the same elements.

import { describe, expect, it } from 'vitest';
import { REFS, loadLibrary, table } from '../sheet/library.fixtures';
import { resolveSheetRefs, runSheet } from '../sheet';
import {
  sizedNetlist,
  spiceElement,
  spiceInstance,
  spiceNode,
  spiceText,
  type NetlistDevice,
} from '../sheet/spice';
import { spiceModelFacts, type SpiceModelFacts } from '../sheet/spiceprocess';
import { spiceCircuit } from './circuit';
import { readSpice } from './read';

const SKY = (d: NetlistDevice): string =>
  d.polarity === 'p' ? 'sky130_fd_pr__pfet_01v8' : 'sky130_fd_pr__nfet_01v8';
/** The plain form of the export names its models after the channel type. */
const plain = (m: string): SpiceModelFacts => ({ polarity: m === 'pmos' ? 'p' : 'n' });

const circuits = loadLibrary().flatMap(({ file, doc }) => {
  const whole = resolveSheetRefs(doc, REFS).doc;
  const net = sizedNetlist(whole, runSheet(whole, table));
  return net.circuit ? [{ file, net }] : [];
});

describe('the library circuits, exported and read back', () => {
  it('covers the wired sheets', () => {
    expect(circuits.length).toBeGreaterThanOrEqual(37);
  });

  for (const form of ['plain', 'sky130'] as const)
    it.each(circuits)(`$file in the ${form} form`, ({ net }) => {
      const sky = form === 'sky130';
      const text = spiceText(net, sky ? { model: SKY, pdk: () => 'sky130' } : {});
      const read = readSpice(text);
      expect(read.unread).toEqual([]);
      const c = spiceCircuit(read, read.circuits[0].name, sky ? spiceModelFacts : plain)!;
      expect(c.complete).toBe(true);
      expect([c.questions, c.notes]).toEqual([[], []]);

      const parts = net.devices.flatMap((d) =>
        d.sized ? d.placements.map((p, i) => ({ d, p, name: spiceInstance(d, i) })) : [],
      );
      expect(c.transistors.map((t) => t.name)).toEqual(
        parts.map(({ name }) => `${sky ? 'X' : ''}${name}`),
      );
      parts.forEach(({ d, p }, i) => {
        const t = c.transistors[i];
        const key = (w: string): string => spiceNode(w).toLowerCase();
        expect(t.nodes).toEqual({ d: key(p.d), g: key(p.g), s: key(p.s), b: key(p.b) });
        expect(t.polarity).toBe(d.polarity);
        // The export writes six significant figures, and a wide device as copies in parallel.
        expect((t.W!.value! * t.copies.value!) / d.W!).toBeCloseTo(1, 5);
        expect(t.L!.value! / d.L!).toBeCloseTo(1, 5);
      });

      // The elements of the sheet come first, before the sources that the export adds for the supplies
      // and the inputs. Two that share a name are told apart by a number behind it.
      net.elements
        .filter((el) => el.value !== undefined)
        .forEach((el, i) => {
          const e = c.elements[i];
          expect(e.name.replace(/_\d+$/, '')).toBe(spiceElement(el).replace(/_\d+$/, ''));
          expect(e.between).toEqual(el.between.map((w) => spiceNode(w).toLowerCase()));
          expect(Math.abs(e.value!.value! - el.value!)).toBeLessThanOrEqual(
            1e-5 * Math.abs(el.value!),
          );
        });
    });
});
