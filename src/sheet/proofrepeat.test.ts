// A proof is repeated on shifted tables to see how far the error of the tables moves its miss. The repeat
// calculates only a part of the circuit, and goes to one end of the range alone. So a repeat on the same
// table has to give the miss of the search itself. Otherwise that difference would count as an error.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';
import { makeGrid } from '../grid';
import { columnOf } from '../read';
import type { DeviceTable } from '../types';
import { lineText, textOf } from './describe';
import { evaluateSheet } from './eval';
import { readSheet } from './file';
import { ota } from './file/circuits.fixtures';
import { runSheet, withParams } from './index';
import { sheet, table } from './library.fixtures';
import type * as Margin from './proofmargin';
import type { Item } from './states';
import type { SheetResult } from './types';

/** The miss of each search with a proof, and the one that its repeat gives on the table as it is. */
const repeats = vi.hoisted(() => [] as { miss: number; again: number | 'unproved' | undefined }[]);
vi.mock('./proofmargin', async (original) => {
  const own = await original<typeof Margin>();
  const withinTableError: typeof Margin.withinTableError = (miss, devices, again) => {
    if (devices.length) {
      const shift = { axis: 'none', by: 'near' } as const;
      repeats.push({ miss, again: again({ shift, devices: devices.map((d) => d.device) }) });
    }
    return own.withinTableError(miss, devices, again);
  };
  return { ...own, withinTableError };
});
beforeEach(() => void repeats.splice(0));

/** The five-transistor OTA with a resistor as its tail and typed voltages, so the resistor gives the current
 *  of both sides, and M1.id [µA] takes its part of the 10 µA. The table holds each V_DS up to its supply. */
const withResistor = (id: number): SheetResult => {
  const file = ota({
    params: [],
    required: { 'M1.id': id * 1e-6, 'V(tail)': 0.2 },
    transistors: ota().transistors!.flatMap((t) => {
      const { gm_id: _g, W: _W, ...rest } = t as unknown as Record<string, unknown>;
      return t.name === 'M5' ? [] : [t.name === 'M1' || t.name === 'M2' ? rest : t];
    }),
    ports: ['vdd', 'inp', 'inn'],
    imposed: { vdd: 1.5, inp: 0.9, inn: 0.9 },
    elements: [{ name: 'R_t', kind: 'R', between: ['tail', 'gnd'], value: 2e4 }],
  });
  return evaluateSheet(readSheet(file).lines!, table, undefined, { rangePoint: 'none' });
};

/** A library sheet at a supply voltage. */
const atSupply = (path: string, vdd: number): SheetResult => {
  const doc = withParams(sheet(`${path}.json`), { VDD: vdd });
  return evaluateSheet(doc, table, undefined, { rangePoint: 'none' });
};

/** The five-transistor OTA with its input close to the supply, on the realistic device. */
const nearSupply = (): SheetResult => {
  const doc = sheet('otas/five-transistor-ota.json');
  return runSheet(withParams(doc, { CM_dc: 1.75 }), ekvTable());
};

/** The folded cascode at 1.2 V, where one search is inside another. */
const foldedCascode = (): SheetResult =>
  runSheet(withParams(sheet('otas/folded-cascode-ota.json'), { VDD: 1.2 }), table);

/** The realistic device with only these stored V_DS. */
function atVds(...kept: number[]): DeviceTable {
  const full = ekvTable();
  const { axes, shape, quantities } = full.grid;
  const k = axes.findIndex(({ name }) => name === 'vds');
  const stride = shape.slice(k + 1).reduce((a, b) => a * b, 1);
  const isKept = [...axes[k].values].map((v) => kept.some((x) => Math.abs(v - x) < 1e-9));
  const some = (_: number, i: number): boolean => isKept[Math.floor(i / stride) % shape[k]];
  const grid = makeGrid(
    axes.map((a, i) => (i === k ? { ...a, values: a.values.filter((_, v) => isKept[v]) } : a)),
    new Map([...quantities.keys()].map((name) => [name, columnOf(full.grid, name)!.filter(some)])),
  );
  return { ...full, grid };
}

/** A PMOS and an NMOS that both feed node a, at 0.5 V, with their gates at node b. As V(b) rises, the PMOS gives
 *  less and the NMOS more, so their sum is least at a voltage between. The resistor R_a takes the current. */
const twoWays = (Ra: number, device: DeviceTable): SheetResult => {
  const on = { g: 'b', L: 5e-7, region: 'none' };
  const file = ota({
    transistors: [
      { name: 'M0', type: 'p', d: 'a', s: 'vdd', b: 'vdd', W: 8e-6, ...on },
      { name: 'M1', type: 'n', d: 'vdd', s: 'a', b: 'a', W: 2e-6, ...on },
    ],
    elements: [
      { name: 'R_a', kind: 'R', between: ['a', 'gnd'], value: Ra },
      { name: 'R_b', kind: 'R', between: ['b', 'vdd'], value: 3e5 },
      { name: 'R_x', kind: 'R', between: ['a', 'b'], value: 'r_x' },
    ],
    params: [
      { name: 'r_x', owner: 'choice', value: 'find', unit: 'Ohm', range: { min: 1e3, max: 1e8 } },
    ],
    ports: ['vdd'],
    imposed: { vdd: 1.8 },
    required: { 'V(a)': 0.5 },
  });
  return evaluateSheet(readSheet(file).lines!, device, undefined, { rangePoint: 'none' });
};

/** Each repeat gave the miss of its search. */
const expectSame = (): void => {
  expect(repeats.length).toBeGreaterThan(0);
  for (const { miss, again } of repeats) expect(again).toBeCloseTo(miss, 9);
};

it.each<[string, () => SheetResult]>([
  ['a fully differential two-stage OTA', () => atSupply('multistage/fd-two-stage-ota', 0.9)],
  ['a two-stage OTA', () => atSupply('multistage/two-stage-miller-ota', 0.9)],
  ['a current-mirror OTA', () => atSupply('otas/current-mirror-ota', 0.9)],
  ['a telescopic OTA', () => atSupply('otas/telescopic-cascode-ota', 1.2)],
  ['a common-source stage', () => atSupply('stages/cs-amp-resistive-load', 0.6)],
  ['a pair of searches', foldedCascode],
  // The drain of the input transistor is at its source at the end of the range, where it has no size.
  ['a transistor at 0 V of its drain-source voltage', nearSupply],
  // The relation reads the typed current of M1 and nothing else of it, and M1 still needs its gate voltage.
  ['a typed current below its part', () => withResistor(4)],
  ['a typed current above its part', () => withResistor(6)],
  ['a balance that is closest to zero between the ends', () => twoWays(3e3, ekvTable())],
])('is the same proof on the same table, for %s', (_, run) => {
  expect(run().verdict?.verdict).toBe('no-operating-point');
  expectSame();
});

describe('a balance that is closest to zero between the ends of its range', () => {
  /** What the item of V(b) says of the point where it came closest. */
  const closest = (r: SheetResult): string | undefined => {
    const item = r.items!.find(({ name }) => name === 'V(b)') as Extract<
      Item,
      { status: 'failed' }
    >;
    const text = textOf(item.cause, item).body.map(lineText);
    return text.find((line) => line.startsWith('It is closest'))?.replace(/\s/g, ' ');
  };

  it('has to miss by more than the error of the tables there, and not only at the ends', () => {
    expect(twoWays(2440, ekvTable()).verdict?.verdict).toBe('compliant');
    const r = twoWays(2440, atVds(0, 0.2, 0.6, 1.8));
    expect(r.verdict?.verdict).toBe('borderline');
    expect(closest(r)).toContain('at V(b) = 1.28 V, where 1.02 times as much');
  });

  it('leaves a design on each side of it, with two values of the open resistor, and the goal chooses one', () => {
    const { verdict, values, warnings } = twoWays(2200, ekvTable());
    expect(verdict?.verdict).toBe('compliant');
    expect(values['V(b)']).toBeCloseTo(1.2165, 4);
    expect(warnings.map(({ message }) => message.replace(/\s/g, ' ')).join()).toContain(
      '1.36 V meets V(a) too.',
    );
  });

  it('is read where the proof divided its range too', () => {
    const r = twoWays(3e5, ekvTable());
    expect(r.verdict?.verdict).toBe('no-operating-point');
    expect(closest(r)).toContain('at V(b) = 1.69 V');
  });
});
