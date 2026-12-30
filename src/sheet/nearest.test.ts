// The other requirements of a design that misses a required voltage by less than the error of the tables. They are
// calculated with the nearest voltage that its circuit gives.

import { describe, expect, it } from 'vitest';
import { groupDevices, missedChecks, runConditions } from '../corners';
import { signedMirrorDemo } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import { briefLine, briefOf, lineText, noPointLine, textOf } from './describe';
import { evaluateSheet } from './eval';
import type { FileElement, FileSheet } from './file';
import { wired } from './file/circuits.fixtures';
import { linesOfFile } from './file/file.fixtures';
import { comparedWithTable } from './borderline';
import { heldIn, type Item } from './states';
import { failsOf, noErrors } from './tableerror';

const table = ekvTable();
const [n] = groupDevices([table]);
const [p] = groupDevices([signedMirrorDemo(table)]);
const byName = Object.assign((name: string) => ({ n, p })[name], {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
  nameOf: (name: string) => name,
});

const sized = (name: string, nodes: string, over: object = {}) =>
  ({
    ...wired(name, 'n', nodes),
    L: 5e-7,
    W: 5e-6,
    region: 'none',
    ...over,
  }) as (FileSheet['transistors'] & object)[number];
const resistor = (name: string, to: string, value: number): FileElement => ({
  ...{ name, kind: 'R', value },
  between: ['vdd', to],
});
const atLeast = (lhs: string, rhs: number, kind: 'critical' | 'advisory' = 'critical') =>
  ({ id: lhs, kind, lhs, op: '>=', rhs }) as const;

/** Two amplifiers in series, each with a resistor as its load. The first one takes V(x) up to the supply, and M2
 *  then takes V(out) down to 215.4 mV. With the error of the table, V(out) can be 215.2 mV. */
const stages = (over: Partial<FileSheet> = {}): Partial<FileSheet> => ({
  imposed: { vdd: 1.8, in: 'find' },
  transistors: [sized('M1', 'x in gnd gnd'), sized('M2', 'out x gnd gnd')],
  elements: [resistor('R1', 'x', 1e4), resistor('R2', 'out', 1e3)],
  required: { 'V(out)': 0.2152 },
  equations: [
    { name: 'gm1', expr: 'M1.gm', unit: 'S' },
    { name: 'gm2', expr: 'M2.gm', unit: 'S' },
  ],
  ...over,
});
const linesOf = (sheet: Partial<FileSheet>) =>
  linesOfFile({ formatVersion: 3, title: 'Two stages', ...sheet });

const failedIn = (items: readonly Item[] = []) =>
  items.flatMap((i) => (i.status === 'failed' ? [i] : []));
const bodyOf = (i: Extract<Item, { status: 'failed' }>): string =>
  textOf(i.cause, i).body.map(lineText).join(' ').replaceAll('\u00a0', ' ');

function run(sheet: Partial<FileSheet>) {
  const runs = runConditions(linesOf(sheet), n, n.keys, byName, n.keys[0]);
  const { result, points } = runs[0];
  const failed = failedIn(result!.items);
  const line = noPointLine(points[0].verdict!);
  return {
    ...{ runs, result: result!, points, failed },
    verdict: points[0].verdict!.verdict,
    said: failed.map(bodyOf).join(' '),
    line: line && lineText(line).replaceAll('\u00a0', ' '),
  };
}

const NEAR = 'no operating point found with V(out) = 0.215 V, but the table error allows one';

describe('a requirement beside a required voltage that is just missed', () => {
  it('makes the design non-compliant where it clearly fails, and names the voltage', () => {
    const { runs, result, points, failed, verdict, said } = run(
      stages({ checks: [atLeast('gm2', 1)] }),
    );
    expect(verdict).toBe('non-compliant');
    expect(points[0].verdict!.notCompared).toBeUndefined();
    const gm2 = failed.find((i) => i.name === 'gm2')!;
    const { at, lhs } = failsOf(gm2)!;
    expect(at).toMatchObject({ path: [], name: 'V(out)', value: 0.2152, unit: 'V' });
    expect(at!.nearest).toBeGreaterThan(0.2154);
    expect(at!.nearest).toBeLessThan(0.2155);
    // The same circuit at a V(out) that it gives has this gm.
    const there = run(stages({ required: { 'V(out)': at!.nearest! } })).result.values;
    expect(lhs).toBeCloseTo(there.gm2, 9);
    expect(said).toContain('gm2 is calculated at V(out) = 0.2154 V.');
    expect(said).toContain(
      'The circuit gives V(out) down to 0.2154 V. The table error allows 0.2152 V.',
    );
    const brief = lineText(briefLine(briefOf(gm2.cause, gm2)!)).replaceAll('\u00a0', ' ');
    expect(brief).toContain('at V(out) = 0.2154 V');
    expect(missedChecks(runs).map((m) => m.ref.name)).toEqual(['gm2']);
    // The number is none of the design, so its check has none.
    expect(result.checks.map((c) => [c.id, c.status])).toEqual([['gm2', 'na']]);
    expect(result.values).not.toHaveProperty('gm2');
  });

  it('leaves the design borderline where it holds', () => {
    const { verdict, result, line, said } = run(stages({ checks: [atLeast('gm2', 1e-9)] }));
    expect(verdict).toBe('borderline');
    expect(line).toBe(NEAR);
    expect(said).toContain('The circuit gives V(out) down to 0.2154 V.');
    // Nothing says what the gm of the design is.
    expect(result.items!.find((i) => i.kind === 'requirement')!.status).toBe('withheld');
  });

  it('leaves it borderline where the miss of the voltage can explain its own', () => {
    // At 215.4 mV, M2 has 1.2831 mS, and 0.2 mV more change it by about 1 µS.
    expect(run(stages({ checks: [atLeast('gm2', 1.2835e-3)] })).verdict).toBe('borderline');
    expect(run(stages({ checks: [atLeast('gm2', 1.29e-3)] })).verdict).toBe('non-compliant');
  });

  it('leaves it borderline where the error of the table can take the voltage further inside', () => {
    // V(out) is 10 µV below the end, and the error moves the end by up to 0.4 mV. M1.gm / M1.gds is 82.6 at the end, and
    // 0.3 mV further inside it is 2 less.
    const atLeastGain = (rhs: number) =>
      stages({
        required: { 'V(out)': 0.2154 },
        equations: [{ name: 'a1', expr: 'M1.gm / M1.gds', unit: '1' }],
        checks: [atLeast('a1', rhs)],
      });
    expect(run(atLeastGain(84)).verdict).toBe('borderline');
    const { verdict, failed } = run(atLeastGain(86));
    expect(verdict).toBe('non-compliant');
    expect(failsOf(failed.find((i) => i.name === 'a1')!)!.tableError!.error).toBeGreaterThan(1.5);
  });

  it('leaves it borderline where its number turns close to the end', () => {
    // M1 is off at the end, and V(out) is 0.01 mV below it. The current of M1 is 4 nA at 0.006 mV inside, and 15 nA at
    // 0.024 mV inside. `part` has its largest value of 0.25 there. The error moves the end by up to 0.4 mV.
    const atLeastPart = (peak: number, rhs: number) =>
      stages({
        required: { 'V(out)': 0.2154 },
        equations: [{ name: 'part', expr: `M1.id * ${peak} / (M1.id + ${peak})^2`, unit: '1' }],
        checks: [atLeast('part', rhs)],
      });
    for (const peak of [4e-9, 15e-9]) {
      expect(run(atLeastPart(peak, 0.2)).verdict).toBe('borderline');
      expect(run(atLeastPart(peak, 0.4)).verdict).toBe('non-compliant');
    }
  });

  it('keeps the voltage on a table that is off by its error, and finds the input again', () => {
    // M2 has a length between two stored ones, so its current has an error. At V(out) = 0.232 V, V(x) and the input
    // follow from that current, and the error of M1.gm is more than twice the one with the same input.
    const between = (rhs: number) =>
      stages({
        transistors: [
          sized('M1', 'x in gnd gnd', { W: 1e-5 }),
          sized('M2', 'out x gnd gnd', { W: 1.5e-6, L: 3.5e-7 }),
        ],
        elements: [resistor('R1', 'x', 4e4), resistor('R2', 'out', 2e3)],
        required: { 'V(out)': 0.2312 },
        checks: [atLeast('gm1', rhs)],
      });
    expect(run(between(3.5e-4)).verdict).toBe('borderline');
    expect(run(between(1e-3)).verdict).toBe('non-compliant');
  });

  it('is judged there too where it has a number at the required voltage', () => {
    // With 1.5 V, M2 needs a V(x) of 1.5002 V for a V(out) of 0.22978 V, and M2.gm follows from it. The circuit gives
    // V(out) down to 0.229836 V, where M2.gm is 1.3721 mS.
    const atSupply = (rhs: number) =>
      stages({
        imposed: { vdd: 1.5, in: 'find' },
        required: { 'V(out)': 0.22978 },
        checks: [atLeast('gm2', rhs)],
      });
    const near = run(atSupply(1.3735e-3));
    expect(near.verdict).toBe('borderline');
    expect(near.failed.map((i) => [i.name, i.cause.kind])).toEqual([
      ['V(x)', 'impossible'],
      ['gm2', 'fails'],
    ]);
    expect(near.said).toContain('The circuit gives V(out) down to 0.2298 V.');
    expect(near.said).toMatch(/The table error allows (5\d|60) µV less\./);
    expect(near.said).toContain('gm2 misses by less than the error of the table.');
    const clear = run(atSupply(1.385e-3));
    expect(clear.verdict).toBe('non-compliant');
    expect(clear.said).toContain('gm2 is calculated at V(out) = 0.2298 V.');
  });

  it('decides nothing where it is advisory', () => {
    const { verdict, failed } = run(stages({ checks: [atLeast('gm2', 1, 'advisory')] }));
    expect(verdict).toBe('borderline');
    expect(failed.map((i) => i.name)).toEqual(['V(out)']);
  });

  it('can be the region of a transistor', () => {
    const transistors = [
      sized('M1', 'x in gnd gnd'),
      sized('M2', 'out x gnd gnd', { region: 'saturation' }),
    ];
    const { verdict, said } = run(stages({ transistors }));
    expect(verdict).toBe('non-compliant');
    expect(said).toContain('The region check of transistor M2 fails.');
    expect(said).toContain('The region check of transistor M2 is calculated at V(out) = 0.2154 V.');
  });

  it('names the input that would have to pass a supply for a nearer voltage', () => {
    // M2 as a switch takes V(out) down towards V(s), and further with a higher gate. The length has a large error.
    const pair = (name: string, nodes: string) => sized(name, nodes, { L: 7e-7 });
    const load = (nodes: string) => ({ ...sized('', ''), ...wired('', 'p', nodes) });
    const ota: Partial<FileSheet> = {
      ports: ['inn'],
      imposed: { vdd: 1.8, inp: 0.9 },
      supplies: ['vdd'],
      transistors: [
        pair('M1', 'x inp s gnd'),
        pair('M2', 'out inn s gnd'),
        { ...load('x x vdd vdd'), name: 'M3' },
        { ...load('out x vdd vdd'), name: 'M4' },
      ],
      elements: [{ name: 'I1', kind: 'I', value: 2e-5, between: ['s', 'gnd'] }],
      feedback: { out: 'inn' },
      required: { 'V(out)': 0.332 },
      equations: [{ name: 'gm1', expr: 'M1.gm', unit: 'S' }],
      checks: [atLeast('gm1', 1)],
    };
    const { verdict, said } = run(ota);
    expect(verdict).toBe('non-compliant');
    expect(said).toContain('The circuit gives V(out) down to 0.335 V with V(inn) up to 1.8 V.');
    expect(said).toContain('gm1 is calculated at V(out) = 0.335 V.');
  });

  it('is judged at an end of the operating range too', () => {
    // With 1.79 V, V(out) goes down to 215.8 mV.
    const { points, result } = run(
      stages({
        params: [
          {
            name: 'VDD',
            owner: 'spec',
            value: 1.8,
            unit: 'V',
            operatingRange: { min: 1.79, max: 1.8 },
          },
        ],
        ports: ['in'],
        imposed: { vdd: 'VDD' },
        feedback: { out: 'in' },
        required: { 'V(out)': 0.2156 },
        checks: [atLeast('gm1', 1)],
      } as Partial<FileSheet>),
    );
    expect(points.map((x) => x.verdict!.verdict)).toEqual(Array(3).fill('non-compliant'));
    const placeOf = (items?: readonly Item[]) =>
      failsOf(failedIn(items).find((i) => i.name === 'gm1')!)!.at?.nearest;
    expect(placeOf(result.items)).toBeUndefined();
    const [low, high] = result.rangeEnds!;
    expect(placeOf(low.items)).toBeCloseTo(0.2158, 4);
    expect(placeOf(high.items)).toBeUndefined();
  });
});

describe('the other requirements beside a required value, where nothing tells how far they are', () => {
  const NOT_CALCULATED = 'The other requirements are not calculated.';

  it('are not calculated beside a current', () => {
    const { verdict, said } = run(
      stages({ required: { 'M2.id': 1.5848e-3 }, checks: [atLeast('gm2', 1)] }),
    );
    expect(verdict).toBe('borderline');
    expect(said).toContain(NOT_CALCULATED);
  });

  it('are not calculated beside two voltages that are missed together', () => {
    const { transistors, elements } = stages();
    const sheet = stages({
      imposed: { vdd: 1.8, in: 'find', in2: 'find' },
      transistors: [...transistors!, sized('M3', 'x2 in2 gnd gnd'), sized('M4', 'o2 x2 gnd gnd')],
      elements: [...elements!, resistor('R3', 'x2', 1e4), resistor('R4', 'o2', 1e3)],
      required: { 'V(out)': 0.2152, 'V(o2)': 0.2152 },
      checks: [atLeast('gm2', 1)],
    });
    const { verdict, failed, said } = run(sheet);
    expect(verdict).toBe('borderline');
    expect(failed.map((i) => i.name).sort()).toEqual(['V(o2)', 'V(out)']);
    expect(said).toContain(NOT_CALCULATED);
  });

  it('are not calculated where the calculation of the errors gives no answer', () => {
    const sheet = linesOf(stages({ checks: [atLeast('gm2', 1)] }));
    const tables = Object.assign(() => table, { byPolarity: () => ['n'] });
    const res = evaluateSheet(sheet, table, tables, { rangePoint: 'none' });
    expect(res.verdict).toMatchObject({ verdict: 'borderline', notCompared: true });
    const compared = comparedWithTable(sheet, res, false, () => noErrors('no-answer'));
    expect(compared.verdict!.verdict).toBe('borderline');
    expect(compared.verdict!.notCompared).toBeUndefined();
    const [miss] = failedIn(compared.items);
    expect(heldIn(miss.cause)[0].nearest).toBeNull();
    expect(bodyOf(miss)).toContain(NOT_CALCULATED);
  });
});
