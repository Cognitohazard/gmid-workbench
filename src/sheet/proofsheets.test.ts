// Proofs that a node voltage has no solution, on library sheets at a low supply and on small circuits. The text names the
// voltage at which the circuit comes closest, and this can lie between the ends of the range.

import { describe, expect, it } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';
import { makeGrid } from '../grid';
import { columnOf } from '../read';
import type { DeviceTable } from '../types';
import { briefLine, lineText, textOf } from './describe';
import { evaluateSheet } from './eval';
import { readSheet } from './file';
import { ota } from './file/circuits.fixtures';
import { runSheet, withParams } from './index';
import { sheet, table } from './library.fixtures';
import { inRegionsOf, type Item, type SearchData } from './states';
import type { SheetResult } from './types';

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

/** A library sheet with some other values. */
const withValues = (path: string, values: Record<string, number>): SheetResult =>
  evaluateSheet(withParams(sheet(`${path}.json`), values), table, undefined, {
    rangePoint: 'none',
  });

/** A library sheet at a supply voltage. */
const atSupply = (path: string, vdd: number): SheetResult => withValues(path, { VDD: vdd });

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

it.each<[string, () => SheetResult]>([
  ['a fully differential two-stage OTA', () => atSupply('multistage/fd-two-stage-ota', 0.9)],
  ['a two-stage OTA', () => atSupply('multistage/two-stage-miller-ota', 0.9)],
  ['a current-mirror OTA', () => atSupply('otas/current-mirror-ota', 0.9)],
  ['a common-source stage', () => atSupply('stages/cs-amp-resistive-load', 0.6)],
  ['a pair of searches', foldedCascode],
  // The drain of the input transistor is at its source at the end of the range, where it has no size.
  ['a transistor at 0 V of its drain-source voltage', nearSupply],
  // The relation reads the typed current of M1 and nothing else of it, and M1 still needs its gate voltage.
  ['a typed current below its part', () => withResistor(4)],
  ['a balance that is closest to zero between the ends', () => twoWays(3e3, ekvTable())],
])('is shown for %s', (_, run) => {
  expect(run().verdict?.verdict).toBe('no-operating-point');
});

/** A library sheet with one value that leaves no node voltage with every transistor in its region. */
const outOfRegion = (path: string, name: string, value: number, devices: readonly string[]) =>
  [`${path} at ${name} = ${value} V`, devices, () => withValues(path, { [name]: value })] as const;

it.each<readonly [string, readonly string[], () => SheetResult]>([
  outOfRegion('otas/telescopic-cascode-ota', 'VDD', 1.2, ['casc_p']),
  outOfRegion('otas/telescopic-cascode-ota', 'CM_dc', 1.21, ['in', 'inr']),
  outOfRegion('otas/gain-boosted-cascode-ota', 'CM_dc', 1.52, ['in', 'inr']),
  outOfRegion('otas/five-transistor-ota', 'V_out_dc', 0.45, ['in']),
  outOfRegion('otas/five-transistor-ota', 'VDD', 0.9, ['inr', 'ld']),
  outOfRegion('otas/differential-pair-tail', 'V_out_dc', 0.45, ['in', 'in_b']),
  outOfRegion('otas/degenerated-differential-pair', 'CM_dc', 0.575, ['tail']),
  outOfRegion('otas/folded-cascode-ota', 'V_out_dc', 1.44, ['pcasc']),
  outOfRegion('mirrors-bias/cascode-current-mirror', 'V_out', 0.55, ['out_casc']),
  outOfRegion('mirrors-bias/wide-swing-cascode-mirror', '__V___0028out___0029', 0.3, ['out_casc']),
  ['a typed current above its part', ['M4'], () => withResistor(6)],
])('names the transistors that are out of their region: %s', (_, devices, run) => {
  const { verdict, items } = run();
  expect(verdict?.verdict).toBe('non-compliant');
  const stopped = items!.find((i) => i.kind === 'search' && i.status === 'failed') as Extract<
    Item,
    { status: 'failed' }
  >;
  const { data } = stopped.cause as { data: SearchData };
  expect(inRegionsOf(data)?.outside.map(({ device }) => device)).toEqual(devices);
});

describe('a balance that is closest to zero between the ends of its range', () => {
  /** What the item of V(b) says of the point where it came closest. */
  const closest = (r: SheetResult): string | undefined => {
    const item = r.items!.find(({ name }) => name === 'V(b)') as Extract<
      Item,
      { status: 'failed' }
    >;
    const { brief } = textOf(item.cause, item);
    return brief && lineText(briefLine(brief)).replace(/\s/g, ' ');
  };

  it('has to miss by more than the error of the tables there, and not only at the ends', () => {
    expect(twoWays(2440, ekvTable()).verdict?.verdict).toBe('compliant');
    const r = twoWays(2440, atVds(0, 0.2, 0.6, 1.8));
    expect(r.verdict?.verdict).toBe('borderline');
    expect(closest(r)).toBe('current out of node a 205 µA / 208 µA −2 % at V(b) = 1.28 V');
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
    expect(closest(r)).toContain('at V(b) = 1.68 V');
  });
});
