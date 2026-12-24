// A sheet file with values that are still empty. Everything that does not wait for one of them is
// calculated, and it has the number of the finished sheet. No search is tried for what waits.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apart, converted, settings } from './circuits.fixtures';
import type { FileSheet } from './form';
import { readSheet } from './read';
import type * as Currents from '../currents';
import { evaluateLines } from '../eval';
import { sheet, table } from '../library.fixtures';
import type { SheetResult } from '../types';

/** How many choices of the searches were tried: each one starts from the currents of the circuit. */
const { tried } = vi.hoisted(() => ({ tried: { count: 0 } }));
vi.mock('../currents', async (original) => {
  const own = await original<typeof Currents>();
  class FlowSystem extends own.FlowSystem {
    constructor(...of: ConstructorParameters<typeof own.FlowSystem>) {
      super(...of);
      tried.count++;
    }
  }
  return { ...own, FlowSystem };
});
beforeEach(() => void (tried.count = 0));

const calculated = (file: FileSheet): SheetResult =>
  evaluateLines(readSheet(file).lines!, table, undefined, { settings, rangePoint: 'none' });
/** A file whose choices are empty where `isEmpty` says so. */
const without = (file: FileSheet, isEmpty: (name: string, i: number) => boolean): FileSheet => ({
  ...file,
  params: file.params?.map((p, i) => {
    if (p.owner !== 'choice' || !isEmpty(p.name, i)) return p;
    const { value: _, ...rest } = p;
    return rest;
  }),
});

const OTAS = [
  'otas/five-transistor-ota',
  'otas/folded-cascode-ota',
  'otas/gain-boosted-cascode-ota',
  'otas/telescopic-cascode-ota',
  'otas/degenerated-differential-pair',
  'multistage/two-stage-cascode-comp-ota',
];

describe.each(OTAS)('%s with empty values', (path) => {
  const file = converted(path, sheet(`${path}.json`));

  it('tries no more searches than the finished sheet', () => {
    calculated(file);
    const finished = tried.count;
    tried.count = 0;
    calculated(without(file, () => true));
    expect(tried.count).toBeLessThanOrEqual(finished);
  });

  it('has the numbers of the finished sheet where it has one', () => {
    const { values } = calculated(file);
    const choices = file.params!.filter((p) => p.owner === 'choice').map((p) => p.name);
    const some = choices.filter((_, i) => i % 3 === 0);
    const far: string[] = [];
    for (const name of some) {
      const res = calculated(without(file, (x) => x === name));
      for (const [k, x] of Object.entries(res.values))
        if (Number.isFinite(x) && !(apart(x, values[k]) <= 1e-6)) far.push(`${name}: ${k}`);
    }
    expect(far).toEqual([]);
  });
});

it('finds the source of a transistor whose gm/ID is typed and whose current is empty', () => {
  const file = converted(OTAS[4], sheet(`${OTAS[4]}.json`));
  const { values } = calculated(file);
  const waiting = calculated(without(file, (name) => name === 'I_tail'));
  expect(apart(waiting.values['V(sp)'], values['V(sp)'])).toBeLessThan(1e-6);
  expect(waiting.values['in__W']).toBeUndefined();
});
