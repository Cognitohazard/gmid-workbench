// The sheets that the tests of the sheet file read: a complete OTA with five transistors, a two-stage
// OTA that is built from blocks and carries one of them, and an amplifier that can be calculated.

import { readFileSync } from 'node:fs';
import type { FileSheet } from './form';

const textOf = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8');

export const EXAMPLES = {
  'five-transistor-ota': textOf('five-transistor-ota'),
  'two-stage-ota': textOf('two-stage-ota'),
} as const;

/** A copy of an example as data, which a test can change. */
export const example = (name: keyof typeof EXAMPLES): FileSheet =>
  JSON.parse(EXAMPLES[name]) as FileSheet;

/** A common-source stage with a current source as its load and an imposed output voltage. Each transistor
 *  states its length, its current and its gm/ID, so the tool finds the voltage of its gate. */
export const amplifier = (over: Partial<Record<keyof FileSheet, unknown>> = {}): FileSheet =>
  ({
    formatVersion: 3,
    title: 'common-source stage',
    params: [
      { name: 'VDD', owner: 'spec', value: 1.8, unit: 'V' },
      {
        name: 'V_out',
        owner: 'spec',
        value: 0.9,
        unit: 'V',
        operatingRange: { min: 0.7, max: 1.1 },
      },
      { name: 'I1', owner: 'choice', value: 2e-5, unit: 'A', range: { min: 2e-6, max: 1e-4 } },
      { name: 'gm_id_in', owner: 'choice', value: 12, unit: 'S/A', range: { min: 6, max: 18 } },
      { name: 'L_in', owner: 'choice', value: 5e-7, unit: 'm', range: { min: 1.8e-7, max: 2e-6 } },
    ],
    ports: ['vdd', 'in', 'vb', 'out'],
    imposed: { vdd: 'VDD', out: 'V_out', in: 'find', vb: 'find' },
    transistors: [
      {
        ...{ name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
        ...{ L: 'L_in', id: 'I1', gm_id: 'gm_id_in' },
      },
      {
        ...{ name: 'M2', type: 'p', d: 'out', g: 'vb', s: 'vdd', b: 'vdd' },
        ...{ L: 5e-7, id: 'I1', gm_id: 9 },
      },
    ],
    equations: [{ name: 'A0', expr: 'M1.gm/(M1.gds + M2.gds)', unit: 'V/V' }],
    checks: [{ id: 'gain', kind: 'critical', lhs: 'A0', op: '>=', rhs: 15 }],
    ...over,
  }) as FileSheet;

/** Numbers between 0 and 1 that are the same in each run. */
export function numbersFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
