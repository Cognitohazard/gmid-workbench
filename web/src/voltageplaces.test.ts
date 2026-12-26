// The places of the view Voltages: nothing covers anything else, and the scale stays the same everywhere.

import { describe, expect, it } from 'vitest';
import type { Saturation } from './filevalues';
import { withSpaces } from './filevalues.fixtures';
import {
  placesOf,
  type Measure,
  type PlacedBox,
  type PlacedPicture,
  type Rect,
} from './voltageplaces';
import type { NodeLabel, VoltageBox, VoltagePicture } from './voltages';

/** Every letter as wide as the others. */
const measure: Measure = (text, kind) => text.length * (kind === 'note' ? 6 : 7);

const saturated = (vdsat: number, margin: number): Saturation => ({
  vdsat,
  region: { is: 'saturation', margin, isOutside: margin < 0 },
});
const transistor = (
  name: string,
  slots: [from: number, to: number],
  [upper, lower]: [number, number],
  saturation: Saturation | undefined = saturated(0.1, upper - lower - 0.1),
): VoltageBox => ({
  kind: 'transistor',
  ...{ name, from: slots[0], to: slots[1], upper, lower, isSourceUp: false },
  ...(saturation ? { saturation } : {}),
});
const picture = (
  boxes: VoltageBox[],
  labels: NodeLabel[] = [],
  over: Partial<VoltagePicture> = {},
): VoltagePicture => ({
  slots: Array.from({ length: Math.max(...boxes.map((b) => b.to)) + 1 }, () => ({ isBias: false })),
  ...{ boxes, labels, links: [], low: 0, high: 1.8 },
  ...over,
});
const one = (p: VoltagePicture, width = 700): PlacedPicture => {
  const all = placesOf(p, width, measure);
  expect(all).toHaveLength(1);
  return all[0];
};

const meets = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const isInside = (a: Rect, b: Rect): boolean =>
  a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const wordsIn = (b: PlacedBox): string[] =>
  b.text.lines.map((l) => withSpaces(l.map((p) => p.text).join(' ')));

describe('the scale', () => {
  it('gives each volt the same height, and marks the two ends', () => {
    const { boxes, ticks } = one(
      picture([
        transistor('a', [0, 0], [1.8, 1.2]),
        transistor('b', [0, 0], [1.2, 0.05]),
        transistor('c', [0, 0], [0.05, 0]),
      ]),
    );
    const perVolt = boxes.map(
      (b) =>
        b.h / Math.abs((b.box as { upper: number }).upper - (b.box as { lower: number }).lower),
    );
    for (const h of perVolt) expect(h).toBeCloseTo(perVolt[0], 9);
    expect(ticks.map((t) => t.text)).toEqual(['0.0', '0.3', '0.6', '0.9', '1.2', '1.5', '1.8']);
    expect(ticks[0].y).toBeCloseTo(boxes[2].y + boxes[2].h, 9);
    expect(ticks.at(-1)!.y).toBeCloseTo(boxes[0].y, 9);
  });

  it('goes below ground to a negative supply', () => {
    const { ticks } = one(
      picture([transistor('a', [0, 0], [0.9, -0.9])], [], { low: -0.9, high: 0.9 }),
    );
    expect(ticks[0].text).toBe('−0.9');
    expect(ticks.map((t) => t.text)).toContain('0.0');
  });

  it('gets room for a branch whose supply has no voltage', () => {
    const unknown: VoltageBox = {
      kind: 'unknown',
      ...{ from: 1, to: 1, upper: Infinity, lower: 0.9, names: ['Iref'], nodes: ['vsup'] },
    };
    const { boxes } = one(picture([transistor('a', [0, 0], [0.9, 0]), unknown], [], { high: 0.9 }));
    expect(boxes[1].h).toBeGreaterThan(40);
    expect(boxes[1].y + boxes[1].h).toBeCloseTo(boxes[0].y, 9);
  });
});

describe('a transistor', () => {
  it('has V_DSAT at its source', () => {
    const up = { ...transistor('p', [1, 1], [1.8, 1.2]), isSourceUp: true } as VoltageBox;
    const [n, p] = one(picture([transistor('n', [0, 0], [0.6, 0]), up])).boxes;
    expect(n.filled!.y + n.filled!.h).toBeCloseTo(n.y + n.h, 9);
    expect(p.filled!.y).toBeCloseTo(p.y, 9);
    expect(n.filled!.h).toBeCloseTo(n.h / 6, 9);
  });

  it('shows the voltage that it is short of, beyond its drain', () => {
    const [tail] = one(
      picture([transistor('tail', [0, 0], [0.1, 0], saturated(0.13, -0.03))]),
    ).boxes;
    expect(tail.isFail).toBe(true);
    expect(tail.text.isFail).toBe(true);
    expect(tail.filled!.h).toBeCloseTo(tail.h, 9);
    expect(tail.missing!.y + tail.missing!.h).toBeCloseTo(tail.y, 9);
    expect(tail.missing!.h).toBeCloseTo(0.3 * tail.h, 9);
  });

  it('is not red exactly at the edge, where its check passes', () => {
    const edge: Saturation = {
      vdsat: 0.2,
      region: { is: 'saturation', margin: -1e-16, isOutside: false },
    };
    const [box] = one(picture([transistor('M1', [0, 0], [0.2, 0], edge)])).boxes;
    expect([box.isFail, box.text.isFail, box.missing]).toEqual([false, false, undefined]);
    expect(wordsIn(box).join(' ')).toMatch(/^M1 0 /);
  });

  it.each<[string, Saturation | undefined, string[]]>([
    ['its headroom', saturated(0.1, 0.8), ['M1 800 mV']],
    [
      'how far it is in triode',
      { vdsat: 1, region: { is: 'triode', margin: 0.1, isOutside: false } },
      ['M1', 'triode, 100 mV inside'],
    ],
    [
      'how far it is outside triode',
      { vdsat: 0.4, region: { is: 'triode', margin: -0.5, isOutside: true } },
      ['M1', '500 mV outside triode'],
    ],
    ['triode where the sheet asks for no region', { vdsat: 1.1 }, ['M1', 'triode, 200 mV inside']],
    ['only its name where the sheet asks for no region', { vdsat: 0.2 }, ['M1']],
    ['that the table has no V_DSAT', {}, ['M1', 'V_DSAT not in table']],
    ['that a switch is off', { isOff: true }, ['M1', 'off']],
  ])('says %s', (_, saturation, words) => {
    const [box] = one(picture([transistor('M1', [0, 0], [0.9, 0], saturation)]), 700).boxes;
    expect(wordsIn(box).join(' ')).toBe(words.join(' '));
  });

  it('is not red where a switch that is off has the higher voltage at its source', () => {
    const [box] = one(picture([transistor('M1', [0, 0], [0.4, 0.6], { isOff: true })])).boxes;
    expect([box.isFail, box.text.isFail, box.filled]).toEqual([false, false, undefined]);
  });

  it('hatches its number where the calculation has none', () => {
    const unsized = { ...transistor('M1', [0, 0], [0.9, 0]), saturation: undefined } as VoltageBox;
    const [box] = one(picture([unsized])).boxes;
    expect(box.text.isWaiting).toBe(true);
    expect(box.filled).toBeUndefined();
  });
});

describe('the texts', () => {
  const crowded = picture(
    [
      transistor('M1', [0, 0], [1.8, 1.0]),
      transistor('M2', [0, 0], [1.0, 0.98]),
      transistor('M3', [0, 0], [0.98, 0.96]),
      transistor('M4', [0, 0], [0.96, 0]),
      transistor('M5', [1, 1], [1.8, 0.3]),
      transistor('M6', [0, 1], [0.0, -0.3]),
    ],
    [
      { node: 'x', volts: 1.0, slot: 0 },
      { node: 'y', volts: 0.98, slot: 0 },
      { node: 'z', volts: 0.96, slot: 0 },
      { node: 'out', volts: 0.3, slot: 1 },
    ],
    { low: -0.3 },
  );

  it('stand beside a box that is too low, each with a line to it', () => {
    const { boxes } = one(crowded);
    const beside = boxes.filter((b) => b.text.leader);
    expect(beside.map((b) => wordsIn(b)[0].split(' ')[0])).toEqual(['M2', 'M3']);
    for (const b of beside) {
      expect(b.text.x).toBeGreaterThan(b.x + b.w);
      expect(b.text.leader![0]).toBeCloseTo(b.x + b.w, 9);
      expect(b.text.leader![1]).toBeCloseTo(b.y + b.h / 2, 9);
    }
    for (const b of boxes.filter((x) => !x.text.leader)) expect(isInside(b.text, b)).toBe(true);
  });

  it('never cover each other, nor another box', () => {
    const { boxes, labels, width } = one(crowded);
    const texts = [...boxes.map((b) => b.text), ...labels];
    texts.forEach((a, i) => {
      for (const b of texts.slice(i + 1)) expect(meets(a, b)).toBe(false);
      expect(a.x + a.w).toBeLessThanOrEqual(width);
    });
    for (const { text } of boxes.filter((b) => b.text.leader))
      expect(boxes.some((b) => meets(text, b))).toBe(false);
  });

  it('move the names of nodes at almost one voltage apart, each with a line to its voltage', () => {
    const { boxes, labels } = one(crowded);
    const [x, y, z, out] = labels;
    expect([y.y - x.y, z.y - y.y]).toEqual([15, 15].map((d) => expect.closeTo(d, 9)));
    expect(x.leader?.[3]).toBeCloseTo(boxes[1].y, 9);
    expect(y.leader).toBeUndefined();
    expect(z.leader?.[3]).toBeCloseTo(boxes[3].y, 9);
    expect(out.leader).toBeUndefined();
  });
});

describe('the width', () => {
  const slots = [false, false, true].map((isBias) => ({ isBias }));
  const mixed = picture(
    [
      transistor('M1', [0, 0], [1.8, 0]),
      transistor('M2', [1, 1], [1.8, 0]),
      {
        kind: 'diode',
        name: 'M6',
        from: 2,
        to: 2,
        upper: 0.6,
        lower: 0,
        words: 'diode, gate bias of M5',
      },
    ],
    [{ node: 'vb', volts: 0.6, slot: 2 }],
    { slots },
  );

  it('moves the bias branches into a picture of their own where not all of them fit', () => {
    expect(placesOf(mixed, 500, measure)).toHaveLength(1);
    const [signal, bias] = placesOf(mixed, 200, measure);
    expect([signal.isBias, bias.isBias]).toEqual([false, true]);
    expect(signal.boxes).toHaveLength(2);
    expect(bias.labels.map((l) => l.name)).toEqual(['vb']);
    expect(bias.ticks).toEqual(signal.ticks);
    for (const p of [signal, bias]) expect(p.width).toBeLessThanOrEqual(200);
  });

  it('is what the branches need where they do not fit alone', () => {
    const [signal] = placesOf(mixed, 60, measure);
    expect(signal.width).toBeGreaterThan(60);
    for (const b of signal.boxes) expect(isInside(b.text, b)).toBe(true);
  });
});
