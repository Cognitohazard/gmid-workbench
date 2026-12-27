// The boxes of the view Voltages: which part stands where, between which voltages, and with which headroom.

import { drawCircuit, headroomOf, sheetFile, type Circuit } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { libraryEntries, table, wholeFile } from '../../src/sheet/library.fixtures';
import { canvasCircuit } from './canvas';
import type { CircuitVoltages } from './filevalues';
import { opened, ota, shown, switches, triodeTable, wired } from './filevalues.fixtures';
import { bottom, branchesOf, pictureOf, reasonsOf, top, type VoltageBox } from './voltages';

type FileSheet = sheetFile.FileSheet;

const nameOf = (b: VoltageBox): string => (b.kind === 'unknown' ? b.names.join('+') : b.name);
const spanOf = (b: VoltageBox): string => (b.from === b.to ? `${b.from}` : `${b.from}-${b.to}`);
/** The parts of each slot from the top to the bottom, each with the slots that it stands in. */
const placesIn = (boxes: readonly VoltageBox[]): string[] =>
  boxes.map((b) => `${spanOf(b)} ${nameOf(b)}`);

/** A circuit whose parts stand on the canvas in the order of the list. */
const inOrder = (parts: Circuit['parts'], ports: string[] = []) =>
  branchesOf({ parts, ports: ['vdd', ...ports] }, (name) =>
    parts.findIndex((p) => p.name === name),
  );
const mos = (name: string, kind: 'n' | 'p', nodes: string) => {
  const { d, g, s, b } = wired(name, kind, nodes);
  return { name, kind, d, g, s, b };
};
/** The voltages of a picture by the names of the nodes. */
const at = (
  volts: Record<string, number>,
  over: Partial<CircuitVoltages> = {},
): CircuitVoltages => ({
  voltageOf: (node) => (node === 'gnd' ? 0 : volts[node]),
  currentOf: () => undefined,
  saturationOf: () => undefined,
  ...over,
});

const branchesOfFile = ({ counted, rows }: ReturnType<typeof opened>) => {
  const drawn = drawCircuit(canvasCircuit(counted.lines, rows));
  const x = new Map(drawn.parts.map((p) => [p.part.name, p.x]));
  return branchesOf(sheetFile.circuitOf(counted.lines), (part) => x.get(part));
};
const pictureOfFile = (file: FileSheet, on = table) => {
  const calculated = shown(file, on);
  return pictureOf(branchesOfFile(calculated), calculated.values.voltages);
};

/** The sheets of the library as files, each at its design point only. */
const library = libraryEntries().map(({ path }): [string, FileSheet] => {
  const { metadata: _, ...file } = wholeFile(path);
  return [path, file];
});

describe('the branches of each library circuit', () => {
  it.each(library)('add up to the voltage between their ends: %s', (_, file) => {
    const calculated = shown(file, table);
    const { values, result } = calculated;
    const { voltageOf } = values.voltages;
    const branches = branchesOfFile(calculated);
    const { boxes, slots } = pictureOf(branches, values.voltages);

    const known = new Map(boxes.map((b) => [nameOf(b), b]));
    for (const { parts } of branches.branches) {
      const own = parts.map((p) => known.get(p.name));
      // A supply that nothing in the sheet reads has no voltage.
      if (own.some((b) => !b || b.kind === 'unknown')) continue;
      const across = own.reduce((sum, b) => sum + b!.upper - b!.lower, 0);
      const [first, last] = [parts[0].upper, parts.at(-1)!.lower];
      expect(across).toBeCloseTo(voltageOf(first)! - voltageOf(last)!, 12);
    }
    // Each part stands in the picture one time, and in slots that are there.
    const names = branches.branches.flatMap((b) => b.parts.map((p) => p.name));
    const drawn = boxes.flatMap((b) => (b.kind === 'unknown' ? b.names : [b.name]));
    expect(drawn.toSorted()).toEqual(names.toSorted());
    expect(boxes.every((b) => b.from <= b.to && b.to < slots.length)).toBe(true);

    // The headroom in a box is the one of the verdict line.
    const headrooms = new Map(headroomOf(result).map((h) => [h.device, h.here?.headroom]));
    for (const b of boxes)
      if (b.kind === 'transistor' && b.saturation?.region?.is === 'saturation')
        expect(b.saturation.region.margin).toBe(headrooms.get(b.name));
    // A current source has its current, also inside a block.
    for (const b of boxes) if (b.kind === 'source') expect(b.current).toBeGreaterThanOrEqual(0);
  });
});

describe('the places of the branches', () => {
  const pair = [
    mos('M1', 'n', 'x inp tail gnd'),
    mos('M2', 'n', 'out inn tail gnd'),
    mos('M3', 'p', 'x x vdd vdd'),
    mos('M4', 'p', 'out x vdd vdd'),
    mos('M5', 'n', 'tail vb gnd gnd'),
  ];
  const VOLTS = { vdd: 1.8, x: 1.2, out: 0.9, tail: 0.3, vb: 0.6 };

  it('draws a shared part across its branches, and the bias branches last', () => {
    const bias = [
      { name: 'Ib', kind: 'I', between: ['vdd', 'vb'] } as const,
      mos('M6', 'n', 'vb vb gnd gnd'),
    ];
    const branches = inOrder([...bias, ...pair], ['inp', 'inn', 'out', 'vb']);
    expect(branches.slots.map((s) => s.isBias)).toEqual([false, false, true]);
    expect(placesIn(pictureOf(branches, at(VOLTS)).boxes)).toEqual([
      ...['0 M3', '0 M1', '0-1 M5', '1 M4', '1 M2', '2 Ib', '2 M6'],
    ]);
  });

  it('puts the branches of a folded cascode beside each other, though the canvas does not', () => {
    const parts = [
      ...[mos('P1', 'p', 'fa vbp vdd vdd'), mos('C1', 'p', 'oa vcp fa vdd')],
      mos('N1', 'n', 'oa oa gnd gnd'),
      ...[mos('P2', 'p', 'fb vbp vdd vdd'), mos('C2', 'p', 'ob vcp fb vdd')],
      mos('N2', 'n', 'ob oa gnd gnd'),
      ...[mos('I2', 'n', 'fb inp tail gnd'), mos('I1', 'n', 'fa inn tail gnd')],
      mos('T', 'n', 'tail vb gnd gnd'),
    ];
    const volts = { vdd: 1.8, fa: 1.5, fb: 1.4, oa: 0.7, ob: 0.9, tail: 0.3 };
    const branches = inOrder(parts, ['inp', 'inn', 'vbp', 'vcp', 'vb', 'ob']);
    expect(branches.links).toEqual([]);
    expect(placesIn(pictureOf(branches, at(volts)).boxes)).toEqual([
      ...['0-1 P1', '0 C1', '0 N1', '1 I1', '1-2 T'],
      ...['2-3 P2', '2 I2', '3 C2', '3 N2'],
    ]);
  });

  it('leads a line to a branch that has no place beside its own', () => {
    // Three branches join at the node fa, and only two of them can stand beside the one in the middle.
    const parts = [
      ...[mos('P1', 'p', 'fa vbp vdd vdd'), mos('C1', 'p', 'oa vcp fa vdd')],
      mos('N1', 'n', 'oa oa gnd gnd'),
      ...[mos('I1', 'n', 'fa i1 gnd gnd'), mos('I2', 'n', 'fa i2 gnd gnd')],
      ...[{ name: 'R1', kind: 'R', between: ['vdd', 'z'] } as const, mos('Z', 'n', 'z i1 gnd gnd')],
      mos('I3', 'n', 'fa i3 gnd gnd'),
    ];
    const branches = inOrder(parts, ['vbp', 'vcp', 'i1', 'i2', 'i3']);
    expect(branches.links).toEqual([{ node: 'fa', from: 2, to: 4 }]);
    const picture = pictureOf(branches, at({ vdd: 1.8, fa: 1.5, oa: 0.7, z: 0.9 }));
    expect(picture.links).toEqual([{ node: 'fa', from: 2, to: 4, volts: 1.5 }]);
    expect(placesIn(picture.boxes)).toContain('0-2 P1');
  });

  it('leaves out what carries no direct current', () => {
    const branches = inOrder(
      [
        ...pair,
        { name: 'CL', kind: 'C', between: ['out', 'gnd'] },
        { name: 'Rz', kind: 'R', between: ['out', 'z'] },
        { name: 'Cz', kind: 'C', between: ['z', 'x'] },
        { name: 'Vs', kind: 'V', between: ['vdd', 'gnd'] },
        mos('MC', 'n', 'gnd out gnd gnd'),
      ],
      ['inp', 'inn', 'vb'],
    );
    expect(placesIn(pictureOf(branches, at(VOLTS)).boxes)).toEqual([
      ...['0 M3', '0 M1', '0-1 M5', '1 M4', '1 M2'],
    ]);
  });

  it('names a part whose currents are not known', () => {
    const terminals = ['x', 'vb', 'vdd'].map((node, i) => ({ name: `${i + 1}`, node }));
    const branches = inOrder([...pair, { name: 'XA', kind: 'box', terminals }], ['inp', 'inn']);
    expect(branches.unplaced).toEqual(['XA']);
    expect(branches.branches.flatMap((b) => b.parts.map((p) => p.name))).not.toContain('XA');
  });

  it('hatches up to the next voltage that is known, also into a shared part', () => {
    const { x: _, tail: __, ...volts } = VOLTS;
    const branches = inOrder(pair, ['inp', 'inn', 'vb']);
    const { boxes, labels } = pictureOf(branches, at(volts));
    expect(placesIn(boxes)).toEqual(['0 M3+M1+M5', '1 M4', '1 M2+M5']);
    expect(boxes.map((b) => [top(b), bottom(b)])).toEqual([
      [1.8, 0],
      [1.8, 0.9],
      [0.9, 0],
    ]);
    expect(boxes[0]).toMatchObject({ nodes: ['x', 'tail'] });
    expect(labels.map((l) => l.node)).toEqual(['out']);
  });
});

describe('what a box says', () => {
  it('gives the reason of a voltage that is not known, one time for the nodes that share it', () => {
    const { inp: _, ...imposed } = ota().imposed!;
    const { values } = shown({ ...ota(), imposed } as FileSheet);
    expect(reasonsOf(['tail', 'out'], values)).toEqual(['V(tail), V(out): waits for V(inp)']);
  });

  it('names what a diode-connected transistor is for', () => {
    const branches = inOrder([
      { name: 'Ib', kind: 'I', between: ['vdd', 'vc'] },
      mos('Mc', 'n', 'vc vc m gnd'),
      mos('Mb', 'n', 'm m gnd gnd'),
      ...[1, 2, 3, 4].map((i) => mos(`M${i}`, 'n', `o${i} vc gnd gnd`)),
    ]);
    const { boxes } = pictureOf(branches, at({ vdd: 1.8, vc: 1.2, m: 0.6 }));
    const words = boxes.flatMap((b) => (b.kind === 'diode' ? [b.words] : []));
    expect(words).toEqual(['diode, gate bias of M1, M2 and 2 more', 'diode, in series under Mc']);
  });

  it('gives the margin of a transistor that must be in triode, and the current of a source', () => {
    const { boxes } = pictureOfFile({
      ...ota(),
      params: [...ota().params!, { name: 'I_x', owner: 'choice', value: 5e-6, unit: 'A' }],
      transistors: [
        ...ota().transistors!,
        { ...wired('Mq', 'n', 'q inp gnd gnd'), region: 'triode', L: 5e-7, id: '2*I_x' },
      ],
      imposed: { ...ota().imposed, q: 0.05 },
      elements: [{ name: 'Ix', kind: 'I', between: ['vdd', 'q'], value: '2*I_x' }],
    } as FileSheet);
    const box = (name: string) => boxes.find((b) => nameOf(b) === name)!;
    expect(box('Ix')).toMatchObject({ kind: 'source', current: 1e-5 });
    const q = box('Mq');
    if (q.kind !== 'transistor') throw new Error('Mq is a transistor');
    const { vdsat, region } = q.saturation!;
    expect(region?.is).toBe('triode');
    expect(region?.margin).toBeCloseTo(vdsat! - (q.upper - q.lower), 9);
  });

  it('has the same headroom for a switch in both drawings, and the nodes of its current', () => {
    const boxOf = (input: number, first: string) => {
      const { boxes } = pictureOfFile(switches(input, { first, bidirectional: true }), triodeTable);
      const box = boxes.find((b) => nameOf(b) === 'M1')!;
      if (box.kind !== 'transistor') throw new Error('M1 is a transistor');
      const { upper, lower, flows, saturation } = box;
      return { upper, lower, flows, region: saturation?.region };
    };
    for (const input of [0.6, 0.4]) {
      const [drawn, other] = ['in ck out gnd', 'out ck in gnd'].map((d) => boxOf(input, d));
      expect(drawn.upper).toBeGreaterThan(drawn.lower);
      expect(drawn.region).toMatchObject({ is: 'triode' });
      expect(drawn.region!.margin).toBeGreaterThan(0);
      expect(other.region!.margin).toBeCloseTo(drawn.region!.margin!, 9);
      expect([other.upper, other.lower]).toEqual([
        expect.closeTo(drawn.upper, 9),
        expect.closeTo(drawn.lower, 9),
      ]);
      // One of the two drawings has the current against it.
      const against = { from: 'out', to: 'in' };
      expect([drawn.flows, other.flows]).toEqual(
        input > 0.5 ? [undefined, { from: 'in', to: 'out' }] : [against, undefined],
      );
    }
  });
});
