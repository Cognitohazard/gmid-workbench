// A value by its address in the design, such as `M1.gm_id`, in each function that varies one or two values.

import { expect, it } from 'vitest';
import { groupDevices, sweepAtCondition } from '../corners';
import { generateDemoDevice } from '../demo';
import { addressOf, sweepSheet } from '../sheet';
import { readSheet, split } from '../sheet/file';
import { oneTransistor } from '../sheet/file/file.fixtures';
import { choiceMap, feasibleRange, worksOver } from '.';

const table = generateDemoDevice({
  lengths: [2.5e-7, 5e-7, 1e-6],
  vds: { min: 0, max: 1, step: 0.5 },
});
const [device] = groupDevices([table]);
const { sheet, design } = split(
  oneTransistor(
    { L: 5e-7, gm_id: 12 },
    { checks: [{ id: 'gain', kind: 'critical', lhs: 'M1.gm/M1.gds', op: '>=', rhs: 30 }] },
  ),
);
const ranged = {
  ...design,
  values: { ...design.values, 'M1.gm_id': { value: 12, range: { min: 5, max: 25 } } },
};
const lines = readSheet(sheet, ranged).lines!;
const [L, gm_id] = ['M1.L', 'M1.gm_id'];
const nameOf = (address: string): string =>
  lines.params.find(({ name }) => addressOf(name) === address)!.name;

it.each<[string, (...at: [string, string]) => object]>([
  ['sweepSheet', (_, at) => sweepSheet(lines, at, table)],
  [
    'sweepAtCondition',
    (_, at) => sweepAtCondition(lines, at, device, device.keys[0], () => undefined),
  ],
  ['feasibleRange', (_, at) => feasibleRange(at, lines, device, device.keys, () => undefined)],
  ['worksOver', (_, at) => worksOver(at, lines, device, device.keys, () => undefined)],
  ['choiceMap', (...at) => choiceMap(at, lines, device)],
])('%s finds a value by its address, and names it so', (_, run) => {
  const [byAddress, byName] = [run(L, gm_id), run(nameOf(L), nameOf(gm_id))];
  const text = JSON.stringify(byName);
  expect(JSON.stringify(byAddress)).toBe(
    text.replaceAll(nameOf(L), L).replaceAll(nameOf(gm_id), gm_id),
  );
  expect(text).toMatch(/"(searched|x)":[[{][^\]]*\d/);
});
